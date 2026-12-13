import CoreAPI from './core-api.js';
import { localizeExtensionRoot, number, t } from './i18n.js';
import { DEFAULT_THRESHOLD, analyzeCleanup, decisions, filterCleanup, isProtected, reasons } from './library-cleanup-engine.js';
import { isLibraryAnalysisCurrent, loadLibraryFingerprints, prepareLibraryAnalysis } from './library-fingerprints.js';
import { createLibraryReadJob } from './library-job.js';
import { readLocalCard } from './library-quality.js';
import { createSafeProfileFile } from './profile-cas-store.js';
import { contentHash, localizedPassport, projectCard } from './smart-summary-core.js';
import { createSummaryStorage } from './smart-summary-storage.js';

const pageSize = 40, batchLimit = 100;
const endpoint = '/plugins/cl-helper/library-cleanup-trash';
const selection = new Set();
let dialog, detail, confirmation, opener, scan, context, store, rows = [], visible = [], page = 0, stale = false, busy = false;
let saved = new Map(), byAvatar = new Map(), preview, trashOffset = 0, trashNext = null, view = 'review';
const $ = name => dialog.querySelector('[data-cleanup="' + name + '"]');
const tr = (key, values) => t('cleanup.' + key, values);
const create = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
};
const button = (label, action) => {
    const node = create('button', label, 'action-btn secondary');
    node.type = 'button';
    node.onclick = action;
    return node;
};
const tagged = (tag, key, attrs = '') => '<' + tag + ' data-cl-i18n="' + key + '" ' + attrs + '></' + tag + '>';
const text = key => tagged('span', 'cleanup.' + key);
const control = (name, key = name) => tagged('button', 'cleanup.' + key, 'type="button" class="action-btn secondary" data-cleanup="' + name + '"');
const input = (name, markup) => '<label>' + text(name) + markup + '</label>';
const message = (key, values) => { $('status').textContent = key ? tr(key, values) : ''; };
const validScope = () => context && isLibraryAnalysisCurrent(context);
const usable = row => Boolean(row.revision && !isProtected(row, saved));
const currentChoice = row => saved.get(row.avatar)?.[1] === row.revision ? saved.get(row.avatar)[2]
    : saved.get(row.avatar)?.[2] === 'keep' ? 'keep' : 'pending';

function init() {
    const css = create('link');
    css.rel = 'stylesheet';
    css.href = new URL('./library-cleanup.css', import.meta.url);
    document.head.append(css);
    dialog = create('dialog', null, 'lc-dialog');
    dialog.id = 'libraryCleanup';
    dialog.setAttribute('aria-labelledby', 'lcTitle');
    dialog.innerHTML = `
      <header class="lc-bar">${tagged('h2','cleanup.title','id="lcTitle"')}${control('close')}</header>
      <nav class="lc-bar">${control('review')}${control('trash')}</nav>
      <p data-cleanup="status" role="status" aria-live="polite"></p>
      <section data-cleanup="review-panel">
        <p data-cl-i18n="cleanup.intro"></p>
        <div class="lc-bar">${control('scan')}${control('cancel-scan')}<progress data-cleanup="progress" data-cl-i18n-aria-label="cleanup.progress" hidden></progress></div>
        <p data-cleanup="stats"></p>
        <div class="lc-bar">
          ${input('threshold','<input data-cleanup="threshold" type="number" min="0" max="100" step="1" value="' + DEFAULT_THRESHOLD + '">')}
          ${input('similarity-threshold','<input data-cleanup="similarity-threshold" type="number" min="50" max="100" step="1" value="62">')}
          ${input('reason','<select data-cleanup="reason"></select>')}
          ${input('decision','<select data-cleanup="decision"></select>')}
          ${input('search','<input data-cleanup="search" type="search" autocomplete="off">')}
        </div>
        <div class="lc-bar">${control('select-page')}${control('select-all')}${control('clear')}
          <span data-cleanup="count"></span></div>
        <div class="lc-bar">${decisions.map(key => control(key)).join('')}${control('archive')}</div>
        <div data-cleanup="results" class="lc-results"></div>
        <div class="lc-bar lc-pages">${control('prev')}<span data-cleanup="page"></span>${control('next')}</div>
      </section>
      <section data-cleanup="trash-panel" hidden>
        <p data-cl-i18n="cleanup.trash-intro"></p>
        <div class="lc-bar">${control('reload-trash')}${control('back-trash')}${control('more-trash')}</div>
        <div data-cleanup="trash-results" class="lc-results"></div>
      </section>`;
    detail = create('dialog', null, 'lc-dialog lc-detail');
    detail.id = 'libraryCleanupDetail';
    detail.setAttribute('aria-label', tr('details'));
    confirmation = create('dialog', null, 'lc-dialog lc-confirmation');
    confirmation.id = 'libraryCleanupConfirmation';
    confirmation.setAttribute('aria-labelledby', 'lcConfirmTitle');
    document.body.append(dialog, detail, confirmation);
    for (const [overlay, tier] of [[confirmation,0], [detail,1], [dialog,7]]) {
        window.registerOverlay?.({ id:overlay.id, tier, close:element => element.close(), visible:element => element.open });
    }
    dialog.addEventListener('close', () => {
        scan?.abort();
        CoreAPI.restoreOverlayLauncherFocus(opener);
    });
    detail.addEventListener('close', () => preview?.abort());
    document.addEventListener('cl-library-change', () => {
        if (stale || !context || validScope()) return;
        stale = true;
        selection.clear();
        if (dialog.open) { message('stale'); render(); }
    });
    $('close').onclick = () => dialog.close();
    $('review').onclick = () => setView('review');
    $('trash').onclick = () => setView('trash');
    $('scan').onclick = () => void run();
    $('cancel-scan').onclick = () => scan?.abort();
    for (const name of ['threshold','reason','decision','search']) $(name).oninput = () => applyFilters(true);
    $('prev').onclick = () => { page--; render(); };
    $('next').onclick = () => { page++; render(); };
    $('select-page').onclick = () => choose(visible.slice(page * pageSize, (page + 1) * pageSize));
    $('select-all').onclick = () => choose(visible);
    $('clear').onclick = () => { selection.clear(); render(); };
    for (const decision of decisions) $(decision).onclick = () => void saveDecision([...selection], decision);
    $('archive').onclick = () => void archive();
    $('reload-trash').onclick = () => void loadTrash(trashOffset);
    $('back-trash').onclick = () => void loadTrash(Math.max(0, trashOffset - 30));
    $('more-trash').onclick = () => { if (trashNext != null) void loadTrash(trashNext); };
}

window.getLibraryCleanupSnapshot = () => validScope() && !stale ? {
    avatars:rows.filter(row=>row.score>=DEFAULT_THRESHOLD && !isProtected(row,saved)).map(row=>row.avatar),
} : null;

export function openLibraryCleanup() {
    if (!dialog) init();
    if (dialog.open) return;
    if (context?.scope !== window.getLibraryAnalysisContext?.()?.scope) {
        rows = [];
        context = null;
        byAvatar.clear();
        selection.clear();
        saved.clear();
        message();
    }
    opener = document.activeElement;
    localizeExtensionRoot(dialog);
    fillSelect('reason', ['', ...reasons], key => key ? tr('reason.' + key) : tr('all'));
    fillSelect('decision', ['', 'pending', ...decisions], key => key ? tr(key) : tr('all'));
    dialog.showModal();
    setView('review');
    applyFilters(true);
    $('scan').focus();
}

function fillSelect(name, values, label) {
    const select = $(name), current = select.value;
    select.replaceChildren(...values.map(value => new Option(label(value), value)));
    if (values.includes(current)) select.value = current;
}

function setView(next) {
    view = next;
    $('review').setAttribute('aria-pressed', String(next === 'review'));
    $('trash').setAttribute('aria-pressed', String(next === 'trash'));
    $('review-panel').hidden = next !== 'review';
    $('trash-panel').hidden = next !== 'trash';
    if (next === 'trash') void loadTrash(0);
    else if (stale) message('stale');
    else if (!busy && !scan) message();
    render();
}

function createStore(scope) {
    return createSafeProfileFile(CoreAPI, {
        name:'_cl_cleanup.json', scope, label:tr('title'),
        empty:() => ({version:1,decisions:[]}),
        validate:doc => {
            if (doc?.version !== 1 || !Array.isArray(doc.decisions) ||
                doc.decisions.some(entry => !Array.isArray(entry) || entry.length !== 3 || typeof entry[0] !== 'string' ||
                    typeof entry[1] !== 'string' || !/^[a-f0-9]{64}$/.test(entry[1]) || !decisions.includes(entry[2])) ||
                new Map(doc.decisions.map(entry => [entry[0], entry])).size !== doc.decisions.length) throw new Error(tr('save-failed'));
            return doc;
        },
    });
}
const decisionMap = doc => new Map(doc.decisions.map(entry => [entry[0], entry]));

async function run() {
    if (scan || busy) return;
    const similarity = Number($('similarity-threshold').value);
    const similarityThreshold = similarity >= 50 && similarity <= 100 ? similarity / 100 : 0.62;
    const job = scan = createLibraryReadJob('cleanup');
    const { signal } = job;
    const progress = $('progress');
    render();
    progress.hidden = false;
    progress.removeAttribute('value');
    message('reading');
    try {
        const scope = await prepareLibraryAnalysis();
        signal.throwIfAborted();
        if (!scope) throw new Error(tr('helper'));
        job.owner = scope.scope;
        const nextStore = createStore(scope.scope);
        const [fingerprints, doc] = await Promise.all([
            loadLibraryFingerprints(scope, 'cleanup', signal, (done, total) => {
                progress.max = Math.max(total, 1);
                progress.value = done;
            }),
            nextStore.read(),
        ]);
        if (!fingerprints) throw new Error(tr('helper'));
        const chars = new Map(CoreAPI.getAllCharacters().map(char => [char.avatar, char]));
        const inputs = [];
        for (const fingerprint of fingerprints.values()) {
            const char = chars.get(fingerprint.avatar);
            const name = char?.name || fingerprint.avatar;
            const activity = Number(char?.date_last_chat);
            inputs.push({ ...fingerprint, name, activity:Number.isFinite(activity) && activity > 0 ? activity : null,
                search:(name + ' ' + fingerprint.avatar).toLocaleLowerCase() });
        }
        const nextSaved = decisionMap(doc);
        const result = await analyzeCleanup(inputs, nextSaved, { signal, similarityThreshold, onProgress(phase, index, total) {
            if (phase === 'compare' && index === 0 || phase === 'index' && index === 0) message('comparing');
            progress.max = Math.max(total, 1);
            progress.value = index;
        } });
        if (!isLibraryAnalysisCurrent(scope)) throw new Error(tr('stale'));
        store = nextStore;
        context = scope;
        rows = result.rows;
        byAvatar = new Map(rows.map(row => [row.avatar, row]));
        saved = nextSaved;
        selection.clear();
        stale = false;
        applyFilters(true);
        message(rows.length ? 'complete' : 'empty-library');
        document.dispatchEvent(new Event('cl-review-change'));
    } catch (error) {
        $('status').textContent = signal.aborted ? tr('cancelled') : tr('scan-failed', { error:error.message });
    } finally {
        scan = null;
        progress.hidden = true;
        render();
    }
}

function applyFilters(reset = false) {
    if (reset) {
        page = 0;
        selection.clear();
    }
    const value = Number($('threshold').value);
    const minimum = Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : DEFAULT_THRESHOLD;
    // Keep stale decisions out of actionable filters. A saved Keep remains protective.
    const activeChoices = new Map();
    for (const [avatar, entry] of saved) {
        if (entry[2] === 'keep' || byAvatar.get(avatar)?.revision === entry[1]) activeChoices.set(avatar, entry);
    }
    visible = filterCleanup(rows, {
        minimum, reason:$('reason').value, decision:$('decision').value, query:$('search').value, saved:activeChoices,
    });
    if (selection.size) {
        const eligible = new Set(visible.filter(usable).map(row => row.avatar));
        for (const avatar of selection) if (!eligible.has(avatar)) selection.delete(avatar);
    }
    render();
}

function choose(list) {
    for (const row of list) if (usable(row)) selection.add(row.avatar);
    render();
}

function render() {
    const eligible = !stale && !busy && !scan && Boolean(context);
    const pageCount = Math.max(1, Math.ceil(visible.length / pageSize));
    page = Math.max(0, Math.min(page, pageCount - 1));
    $('scan').disabled = !!scan || busy;
    $('cancel-scan').hidden = !scan;
    $('similarity-threshold').disabled = !!scan || busy;
    $('trash').disabled = !!scan || busy;
    $('review').disabled = busy;
    $('prev').disabled = page === 0;
    $('next').disabled = page + 1 === pageCount;
    $('page').textContent = tr('paging', { page:number(page + 1), total:number(pageCount), shown:number(visible.length) });
    $('count').textContent = tr('selected', { count:number(selection.size) });
    $('select-page').disabled = $('select-all').disabled = !eligible || !visible.length;
    $('clear').disabled = !selection.size || !eligible;
    for (const decision of decisions) $(decision).disabled = !eligible || !selection.size;
    $('archive').disabled = !eligible || !selection.size || selection.size > batchLimit ||
        [...selection].some(avatar => currentChoice(byAvatar.get(avatar)) !== 'candidate');
    if (view !== 'review') return;
    const start = page * pageSize;
    $('results').replaceChildren(...visible.slice(start, start + pageSize).map(row => renderRow(row, eligible)));
    if (!visible.length && rows.length) $('results').append(create('p',tr('no-match')));
    countRows();
}

let countedRows, countedDecisions;
function countRows() {
    if (countedRows === rows && countedDecisions === saved) return;
    countedRows = rows;
    countedDecisions = saved;
    let flagged = 0, current = 0, unavailable = 0, protectedCount = 0;
    for (const row of rows) {
        if (row.score >= DEFAULT_THRESHOLD) flagged++;
        if (row.summary?.state === 'current') current++;
        if (!row.local) unavailable++;
        if (isProtected(row, saved)) protectedCount++;
    }
    $('stats').textContent = rows.length ? tr('stats', {
        cards:number(rows.length), flagged:number(flagged), current:number(current),
        unavailable:number(unavailable), protected:number(protectedCount),
    }) : '';
}

function renderRow(row, enabled) {
    const item = create('article', null, 'lc-row');
    item.dataset.avatar = row.avatar;
    const checkbox = create('input');
    checkbox.type = 'checkbox';
    checkbox.setAttribute('aria-label', tr('select-card', { name:row.name }));
    checkbox.checked = selection.has(row.avatar);
    checkbox.disabled = !enabled || !usable(row);
    checkbox.onchange = () => {
        if (checkbox.checked) selection.add(row.avatar);
        else selection.delete(row.avatar);
        renderActions();
    };
    const info = create('div', null, 'lc-row-info');
    const heading = create('h3', row.name);
    const signalText = row.signals.map(signal => tr('reason.' + signal.code)).join(' · ');
    const badges = [
        tr('priority', { score:row.score }), tr('confidence.' + row.reviewConfidence),
        tr('summary.' + (row.summary?.state ?? 'unavailable')), tr(currentChoice(row)),
        ...(isProtected(row, saved) ? [tr('protected')] : []),
    ];
    info.append(heading, create('p', badges.join(' · '), 'lc-meta'), create('p', signalText || tr('no-signal')));
    const actions = create('div', null, 'lc-bar');
    actions.append(button(tr('details'), () => void showDetail(row)));
    const matches = [...new Set(row.signals.flatMap(signal => signal.match ? [signal.match] : []))];
    for (const avatar of matches) actions.append(button(tr('compare') + (matches.length > 1 ? ' · ' + byAvatar.get(avatar).name : ''),
        () => void showDetail(row, byAvatar.get(avatar))));
    if (isProtected(row, saved) && saved.get(row.avatar)?.[2] === 'keep') {
        actions.append(button(tr('clear-keep'), () => void saveDecision([row.avatar], 'pending')));
    }
    item.append(checkbox, info, actions);
    return item;
}

function renderActions() {
    const eligible = !stale && !busy && !scan && Boolean(context);
    $('clear').disabled = !selection.size || !eligible;
    $('count').textContent = tr('selected', { count:number(selection.size) });
    for (const decision of decisions) $(decision).disabled = !eligible || !selection.size;
    $('archive').disabled = !eligible || !selection.size || selection.size > batchLimit ||
        [...selection].some(avatar => currentChoice(byAvatar.get(avatar)) !== 'candidate');
}

async function saveDecision(avatars, decision) {
    if (!avatars.length || stale || scan || busy || !validScope()) return;
    busy = true;
    message('saving');
    render();
    try {
        const { value } = await store.change(doc => {
            const map = decisionMap(doc);
            for (const avatar of avatars) {
                const row = byAvatar.get(avatar);
                if (decision === 'pending') {
                    if (map.get(avatar)?.[2] === 'keep') map.delete(avatar);
                    continue;
                }
                if (!row || !usable(row) || isProtected(row, map)) throw new Error(tr('changed'));
                map.set(avatar, [avatar, row.revision, decision]);
            }
            doc.decisions = [...map.values()];
        });
        saved = decisionMap(value);
        applyFilters();
        message('saved', { count:number(avatars.length) });
        document.dispatchEvent(new Event('cl-review-change'));
    } catch { message('save-failed'); }
    finally { busy = false; render(); }
}

function addFields(target, fields) {
    for (const [label, raw] of fields) {
        const value = Array.isArray(raw) ? raw.join('\n') : raw;
        if (typeof value !== 'string' || !value.trim()) continue;
        target.append(create('h4', label), create('p', value.slice(0, 12000), 'lc-text'));
    }
}

async function previewCard(row, target, signal) {
    target.append(create('h3', row.name));
    const local = create('section');
    const body = create('section');
    target.append(local, body);
    local.append(create('p', row.avatar), create('p', tr('priority', { score:row.score }) + ' · ' + tr('confidence.' + row.reviewConfidence)));
    for (const evidence of row.signals) {
        local.append(create('p', tr('reason.' + evidence.code) + (evidence.points ? ' · +' + evidence.points : '') +
            (evidence.match ? ' · ' + (byAvatar.get(evidence.match)?.name ?? evidence.match) : '') +
            (evidence.subjective ? ' · ' + tr('similarity', { percent:Math.round(evidence.similarity * 100) }) : '')));
    }
    if (row.local?.malformed?.length) local.append(create('p',tr('fields-invalid', { fields:row.local.malformed.join(', ') })));
    if (row.local?.missing?.length) local.append(create('p',tr('fields-empty', { fields:row.local.missing.join(', ') })));
    local.append(create('p', row.activity ? tr('activity', { date:new Date(row.activity).toLocaleDateString(document.documentElement.lang) }) : tr('activity-unknown')));
    try {
        const loaded = await readLocalCard(row, signal, true, 32 * 1024 * 1024);
        signal.throwIfAborted();
        if (!loaded.card) throw new Error();
        if (loaded.fileHash !== row.revision) body.append(create('p', tr('changed')));
        const fields = projectCard(loaded.card);
        const original = loaded.card.data ?? loaded.card;
        const details = create('details');
        details.open = true;
        details.append(create('summary', tr('fields')));
        addFields(details, [...Object.entries(fields), ['mes_example', original.mes_example]]);
        body.append(details);

        const summaryDetail = create('details');
        summaryDetail.open = true;
        summaryDetail.append(create('summary','Smart Summary'));
        body.append(summaryDetail);
        try {
            const storage = await createSummaryStorage(CoreAPI, row.avatar, context.scope,
                (url, options) => fetch(url, { ...options, signal }));
            const record = await storage.read();
            signal.throwIfAborted();
            if (!record) { summaryDetail.append(create('p',tr('summary.missing'))); return; }
            const current = record.hash === await contentHash(loaded.card) && record.formatVersion === 1 && record.promptVersion === 1;
            signal.throwIfAborted();
            const notes = [tr('summary.' + (current ? 'current' : 'stale'))];
            if (record.manual) notes.push(tr('manual'));
            if (record.truncated) notes.push(tr('truncated'));
            summaryDetail.append(create('p',notes.join(' · ')));
            addFields(summaryDetail, Object.entries(localizedPassport(record,document.documentElement.lang)));
            if (current && loaded.fileHash === row.revision) {
                local.append(create('p',tr('interpretation', { confidence:tr('confidence.' + row.summaryConfidence) })));
                for (const dimension of ['concept','personality','dialogue','plot','coherence','template']) {
                    local.append(create('p',row.summary?.hints?.includes(dimension) ? tr('hint.' + dimension)
                        : tr('hint.unknown', { dimension:tr('dimension.' + dimension) })));
                }
                local.append(create('p',tr('originality')));
            }
        } catch { if (!signal.aborted) summaryDetail.append(create('p',tr('summary.unavailable'))); }
    } catch { if (!signal.aborted) body.append(create('p',tr('card-unavailable'))); }
}

async function showDetail(row, compare) {
    if (detail.open) return;
    preview = new AbortController();
    const header = create('header',null,'lc-bar');
    header.append(create('h2',tr(compare ? 'compare' : 'details')), button(tr('close'), () => detail.close()));
    if (compare) header.append(button(t('smart.compare.title'), async () => {
        (await import('./smart-compare.js')).openSmartCompare(row, compare);
    }));
    const columns = create('div',null,compare ? 'lc-columns' : '');
    detail.replaceChildren(header,columns);
    detail.setAttribute('aria-label',tr(compare ? 'compare' : 'details'));
    detail.showModal();
    await Promise.all((compare ? [row,compare] : [row]).map(card => {
        const section = create('section');
        columns.append(section);
        return previewCard(card,section,preview.signal);
    }));
}

function confirmAction(title, description, items) {
    const heading = create('h2',title);
    heading.id = 'lcConfirmTitle';
    const list = create('ul');
    for (const name of items) list.append(create('li', name));
    const form = create('form',null,'lc-bar');
    form.method = 'dialog';
    const cancel = create('button',tr('close'),'action-btn secondary');
    cancel.value = 'cancel';
    cancel.autofocus = true;
    const confirm = create('button',title,'action-btn primary');
    confirm.value = 'confirm';
    form.append(cancel,confirm);
    confirmation.replaceChildren(heading,create('p',description),list,form);
    confirmation.returnValue = 'cancel';
    confirmation.showModal();
    cancel.focus();
    return new Promise(resolve => confirmation.addEventListener('close',
        () => resolve(confirmation.returnValue === 'confirm'), { once:true }));
}

async function trashRequest(scope, action, data = {}) {
    const response = await CoreAPI.apiRequest(endpoint, 'POST', { scope, action, ...data }, { cache:'no-store' });
    if (!response?.ok) throw new Error(tr('trash-failed'));
    return response.json();
}

async function archive() {
    if ($('archive').disabled || !validScope()) return;
    const cards = [...selection].map(avatar => byAvatar.get(avatar));
    if (!await confirmAction(tr('archive'), tr('archive-confirm'), cards.map(row => row.name + ' · ' + row.avatar))) return;
    if (!validScope() || stale || cards.some(row => !usable(row) || currentChoice(row) !== 'candidate')) { message('changed'); return; }
    busy = true;
    render();
    try {
        const { outcomes } = await trashRequest(context.scope, 'archive', { cards:cards.map(({ avatar, revision }) => ({ avatar, revision })) });
        showOutcomes(outcomes);
    } catch { message('trash-uncertain'); }
    finally {
        stale = true;
        selection.clear();
        busy = false;
        render();
        void prepareLibraryAnalysis().catch(() => {});
    }
}

async function loadTrash(offset) {
    if (busy) return;
    const scope = window.getLibraryAnalysisContext?.()?.scope;
    if (!scope) { message('helper'); return; }
    busy = true;
    render();
    $('trash-results').replaceChildren();
    $('reload-trash').disabled = $('back-trash').disabled = $('more-trash').disabled = true;
    try {
        const { batches, next } = await trashRequest(scope, 'list', { offset });
        trashOffset = offset;
        trashNext = next;
        for (const batch of batches) {
            if (!batch.cards.length) continue;
            const group = create('details');
            const date = new Date(batch.date).toLocaleString(document.documentElement.lang);
            group.append(create('summary',tr('batch', { date, count:number(batch.cards.length) })));
            const list = create('ul');
            for (const avatar of batch.cards) {
                const item = create('li');
                item.append(create('span',avatar), button(tr('restore'), () => void restore(scope,batch.id,[avatar])));
                list.append(item);
            }
            group.append(button(tr('restore-all'), () => void restore(scope,batch.id,batch.cards)),list);
            $('trash-results').append(group);
        }
        if (!$('trash-results').childElementCount) $('trash-results').append(create('p',tr('trash-empty')));
        $('back-trash').disabled = offset === 0;
        $('more-trash').disabled = next == null;
    } catch { message('trash-failed'); }
    finally { busy = false; $('reload-trash').disabled = false; render(); }
}

async function restore(scope, batch, avatars) {
    if (busy || !await confirmAction(tr('restore'), tr('restore-confirm'), avatars)) return;
    if (scope !== window.getLibraryAnalysisContext?.()?.scope) { message('changed'); return; }
    busy = true;
    render();
    try {
        const { outcomes } = await trashRequest(scope, 'restore', { batch, cards:avatars.map(avatar => ({ avatar })) });
        showOutcomes(outcomes);
    } catch { message('trash-uncertain'); }
    finally {
        stale = true;
        busy = false;
        await loadTrash(trashOffset);
        void prepareLibraryAnalysis().catch(() => {});
    }
}

function showOutcomes(outcomes) {
    const ok = outcomes.filter(item => ['restored','archived'].includes(item.state)).length;
    const rejected = outcomes.filter(item => !['restored','archived'].includes(item.state));
    message('outcomes', { ok:number(ok), rejected:number(rejected.length) });
    if (rejected.length) {
        const list = create('ul');
        for (const item of rejected) list.append(create('li',item.avatar + ' · ' + tr('outcome.' + item.state)));
        $('status').append(list);
    }
}
