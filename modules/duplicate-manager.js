import { createLibraryReadJob } from './library-job.js';
import { isLibraryAnalysisCurrent, loadLibraryFingerprints, prepareLibraryAnalysis } from './library-fingerprints.js';
import { t as clLocaleText } from './i18n.js';
import { bindText, number, option, t } from './i18n.js';
import CoreAPI from './core-api.js';
import { scanCards } from './library-quality-engine.js';
import { readLocalCard } from './library-quality.js';
import { inspectProviderLinks } from './library-quality-links.js';
import { canonicalJson } from './library-quality-duplicates.js';
import { categories, indexDuplicateReview, primaryRules, suggestPrimary, summarizeReviewCard } from './duplicate-review-engine.js';
import { chosenPrimary, MAX_BATCH_CARDS, prepareReview, prepareUndo, QUARANTINE_ID, readReview, reviewStatus, saveReview } from './duplicate-review-storage.js';
import { getAllPlaylists, loadPlaylists, showDuplicateQuarantine } from './playlists.js';
import { comparisonRows, compareTokens, estimateCardTokens, localTokenCounts, publicCardFields, renderFields, renderTokens, sourceKey } from './providers/smart-import.js';

const PAGE_SIZE = 24, MEMBER_PAGE_SIZE = 12;
const actionKey = action => 'duplicate.action.' + action;
const fmt = value => number(value);
const add = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
};
const button = (label, handler, kind = 'secondary') => {
    const node = add('button', label, 'action-btn ' + kind);
    node.type = 'button';
    node.onclick = handler;
    return node;
};
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const known = (doc, avatar) => Object.hasOwn(doc.quarantine, avatar);
const selectionKey = item => item.id ?? item.avatar;

let modal, snapshot, scan, comparison, result, preview, activeGroup, activePair, filterTimer, opener;
let listScroll = 0, returnControl;
let busy = false, stale = false, page = 0, memberPage = 0, view = 'matches';
let rowsByAvatar = new Map(), statuses = new Map(), counts = new Map(), filtered = [];
let manualReview = new Set();
const selected = new Set(), selectedPrimary = new Map();
const $ = id => modal.querySelector('#dm' + id);

function setup() {
    if (modal) return;
    for (const file of ['./duplicate-manager.css', './providers/smart-import.css']) {
        const css = add('link');
        css.rel = 'stylesheet';
        css.href = new URL(file, import.meta.url).href;
        document.head.append(css);
    }
    modal = add('div', null, 'cl-modal');
    modal.id = 'duplicateManagerModal';
    modal.innerHTML = `
        <div class="cl-modal-content dm-dialog" role="dialog" aria-modal="true" aria-labelledby="dmTitle">
          <header class="cl-modal-header"><h2 data-cl-i18n-text="ui.duplicate-manager" id="dmTitle">Duplicate Manager</h2><button data-cl-i18n-aria-label="ui.close" class="cl-modal-close" id="dmClose" aria-label="Close"><i class="fa-solid fa-xmark"></i></button></header>
          <div class="cl-modal-body dm-body">
            <p id="dmNotice" class="dm-notice" tabindex="-1" role="status" hidden></p>
            <section id="dmMain">
              <div class="dm-toolbar dm-scan"><button data-cl-i18n-text="ui.scan-library" id="dmScan" class="action-btn primary">Scan library</button><button data-cl-i18n-text="ui.cancel-scan" id="dmCancel" class="action-btn secondary" disabled hidden>Cancel scan</button><label data-cl-i18n-text="ui.include-similar-text"><input id="dmSimilar" type="checkbox"> Include similar text</label></div>
              <div class="dm-progress"><span data-cl-i18n-text="ui.ready-to-scan-local-cards" id="dmProgress" role="status">Ready to scan local cards.</span><progress data-cl-i18n-aria-label="ui.scan-progress" id="dmBar" max="1" value="0" aria-label="Scan progress" hidden></progress></div>
              <section id="dmOverview" hidden><p id="dmTotals" class="dm-totals"></p><p id="dmReviewProgress" class="dm-status"></p><details id="dmCategorySummary"><summary data-cl-i18n-text="ui.match-categories">Match categories</summary><div data-cl-i18n-aria-label="ui.match-categories" id="dmCategories" class="dm-categories" aria-label="Match categories"></div></details></section>
              <div class="dm-toolbar dm-nav"><button data-cl-i18n-text="ui.matches" id="dmMatches" class="action-btn secondary" aria-pressed="true">Matches</button><button data-cl-i18n-text="ui.duplicate-quarantine" id="dmQuarantine" class="action-btn secondary" aria-pressed="false">Duplicate Quarantine</button><button data-cl-i18n-text="ui.reload-saved-review" id="dmReload" class="action-btn secondary">Reload saved review</button></div>
              <details id="dmRules" class="dm-rules"><summary data-cl-i18n-text="ui.primary-card-rules">Primary card rules</summary><div class="dm-toolbar"><label data-cl-i18n-text="ui.first-priority">First priority <select data-cl-i18n-aria-label="ui.first-priority" id="dmPriority" aria-label="First priority"></select></label><button data-cl-i18n-text="ui.save-rules" id="dmSaveRules" class="action-btn secondary">Save rules</button></div><div id="dmRuleList" class="dm-rule-list"></div></details>
              <div id="dmFilters" class="dm-toolbar"><label data-cl-i18n-text="ui.category">Category <select id="dmCategory"></select></label><label data-cl-i18n-text="ui.review-status">Review status <select id="dmState"><option data-cl-i18n-text="ui.needs-review" value="pending">Needs review</option><option data-cl-i18n-text="ui.needs-manual-review" value="manual">Needs manual review</option><option data-cl-i18n-text="ui.all-decisions" value="all">All decisions</option><option data-cl-i18n-text="ui.confirmed-duplicates" value="confirm">Confirmed duplicates</option><option data-cl-i18n-text="ui.rejected-matches" value="reject">Rejected matches</option><option data-cl-i18n-text="ui.keep-both" value="keep">Keep both</option><option data-cl-i18n-text="ui.quarantined" value="complete">Quarantined</option></select></label><input data-cl-i18n-placeholder="ui.find-a-card" data-cl-i18n-aria-label="ui.find-a-card" id="dmQuery" type="search" placeholder="Find a card" aria-label="Find a card"></div>
              <p id="dmQuarantineHelp" class="dm-help" data-cl-i18n="duplicate.quarantine.help" hidden></p>
              <details class="dm-batch" id="dmBatch"><summary><span data-cl-i18n="duplicate.batch.actions"></span> <strong id="dmSelected" role="status"></strong></summary>
                <div class="dm-toolbar"><button data-cl-i18n-text="ui.select-all-in-filter" id="dmSelectFilter" class="action-btn secondary">Select all in filter</button><button data-cl-i18n-text="ui.select-category" id="dmSelectCategory" class="action-btn secondary">Select category</button><button data-cl-i18n-text="ui.clear-selection" id="dmClear" class="action-btn secondary">Clear selection</button></div>
                <div class="dm-toolbar"><label data-cl-i18n-text="ui.batch-action">Batch action <select id="dmAction"></select></label><button data-cl-i18n-text="ui.preview-batch" id="dmPreview" class="action-btn primary">Preview batch</button><button data-cl-i18n-text="ui.undo-last-batch" id="dmUndo" class="action-btn secondary">Undo last batch</button><button data-cl-i18n-text="ui.view-as-playlist" id="dmOpenPlaylist" class="action-btn secondary" hidden>View as playlist</button></div>
              </details>
              <div id="dmList" class="dm-list"></div>
              <div class="dm-toolbar dm-paging"><button data-cl-i18n-text="ui.previous" id="dmPrev" class="action-btn secondary">Previous</button><span id="dmPage"></span><button data-cl-i18n-text="ui.next" id="dmNext" class="action-btn secondary">Next</button></div>
            </section>
            <section id="dmDetails" hidden></section>
            <section id="dmPlan" hidden></section>
          </div>
        </div>`;
    document.body.append(modal);
    $('Close').onclick = close;
    $('Batch').open = !matchMedia('(max-width: 600px)').matches;
    $('Scan').onclick = runScan;
    $('Cancel').onclick = () => scan?.abort();
    $('Reload').onclick = reload;
    $('Matches').onclick = () => setView('matches');
    $('Quarantine').onclick = () => setView('quarantine');
    $('OpenPlaylist').onclick = () => { close(); window.openPlaylistCollection?.(QUARANTINE_ID); };
    $('Category').replaceChildren(option('duplicate.categories.all', 'all'),
        ...Object.keys(categories).map(key => option('duplicate.categories.' + key, key)));
    $('Category').onchange = $('State').onchange = resetPage;
    $('Query').oninput = () => { clearTimeout(filterTimer); filterTimer = setTimeout(resetPage, 100); };
    $('SelectFilter').onclick = () => selectEntries(filtered);
    $('SelectCategory').onclick = () => selectEntries(matching(false));
    $('Clear').onclick = () => { selected.clear(); render(); };
    $('Preview').onclick = startPreview;
    $('Undo').onclick = () => {
        try {
            const plan = prepareUndo(snapshot.doc);
            if (plan) showPlan(plan, 'undo');
        } catch (error) { notice(error.message); }
    };
    $('Prev').onclick = () => turnPage(-1);
    $('Next').onclick = () => turnPage(1);
    $('SaveRules').onclick = saveRules;
    setView('matches');
    document.addEventListener('cl-library-change', () => {
        if (!result || stale) return;
        stale = true;
        renderButtons();
        notice(t("ui.results-are-from-the-last-scan-and"));
    });
    window.registerOverlay?.({ id:modal.id, tier:7, close });
}

function notice(text = '') {
    $('Notice').textContent = text;
    $('Notice').hidden = !text;
}

function close() {
    if (busy) return;
    scan?.abort();
    comparison?.abort();
    preview = null;
    if ($('Main').hidden) pane('Main');
    modal.classList.remove('visible');
    CoreAPI.restoreOverlayLauncherFocus(opener);
}

export async function openDuplicateManager() {
    setup();
    opener = document.activeElement;
    modal.classList.add('visible');
    await reload();
    if (modal.classList.contains('visible')) $('Close').focus({ preventScroll:true });
}

async function reload() {
    if (busy) return;
    busy = true;
    renderButtons();
    try {
        updateSnapshot(await readReview());
        notice();
    } catch (error) {
        snapshot = null;
        refreshStatuses();
        notice(error.message + (" " + clLocaleText("ui.batch-actions-are-unavailable-a8576d8f")));
    } finally {
        busy = false;
        render();
    }
}

function updateSnapshot(next) {
    snapshot = next;
    showDuplicateQuarantine(next.doc.quarantine);
    refreshStatuses();
    renderRules();
}

function refreshStatuses() {
    const groups = result?.groups || [];
    let done = 0;
    statuses = new Map();
    manualReview = new Set();
    for (const group of groups) {
        const state = snapshot ? reviewStatus(snapshot.doc, group) : 'pending';
        statuses.set(group.id, state);
        if (state === 'pending' || state === 'partial') {
            if (!group.exact || suggestPrimary(group, snapshot?.doc.rules).conflicts.length) manualReview.add(group.id);
        } else done++;
    }
    $('ReviewProgress').textContent = snapshot
        ? clLocaleText("ui.of-groups-reviewed-need-manual-review-cc68437e", { p0: (fmt(done)), p1: (fmt(groups.length)), p2: (fmt(manualReview.size)) })
        : t("ui.saved-review-is-unavailable");
}

function renderRules() {
    const enabled = snapshot.doc.rules;
    const order = [...enabled, ...Object.keys(primaryRules).filter(key => !enabled.includes(key))];
    const choices = order.map(key => {
        const label = add('label'), input = add('input');
        input.type = 'checkbox';
        input.value = key;
        input.checked = enabled.includes(key);
        label.append(input, ' ', bindText(add('span'), 'duplicate.rule.' + key));
        return label;
    });
    $('Priority').replaceChildren(...order.map(key => option('duplicate.rule.' + key, key)));
    $('RuleList').replaceChildren(...choices);
}

async function saveRules() {
    if (!snapshot || busy) return;
    const first = $('Priority').value;
    const checked = Array.from($('RuleList').querySelectorAll(':checked'), item => item.value);
    const rules = [...checked.filter(key => key === first), ...checked.filter(key => key !== first)];
    const doc = { ...snapshot.doc, rules };
    await apply({ doc, cards:[], groups:0, affected:[], skipped:[] }, 'rules');
}

function setView(next) {
    view = next;
    selected.clear();
    $('Matches').setAttribute('aria-pressed', String(view === 'matches'));
    $('Quarantine').setAttribute('aria-pressed', String(view === 'quarantine'));
    $('Filters').hidden = view !== 'matches';
    $('QuarantineHelp').hidden = view !== 'quarantine';
    $('SelectCategory').hidden = view !== 'matches';
    $('OpenPlaylist').hidden = view !== 'quarantine';
    const available = view === 'matches' ? ['confirm', 'reject', 'keep', 'quarantine'] : ['remove'];
    $('Action').replaceChildren(...available.map(action => option(actionKey(action), action)));
    resetPage();
}

function resetPage() { page = 0; render(); }

function turnPage(offset) {
    page += offset;
    render();
    const first = $('List').querySelector('.dm-open, input:not(:disabled)');
    first?.focus({ preventScroll:true });
    $('List').scrollIntoView({ block:'start' });
}

function readReviewCard(item, signal) {
    return readLocalCard(item, signal, true, 32 * 1024 * 1024);
}

function localPlaylistIndex(playlists) {
    const index = new Map();
    for (const list of playlists) {
        if (list.virtual || !Array.isArray(list.characters)) continue;
        for (const avatar of list.characters) {
            if (!index.has(avatar)) index.set(avatar, []);
            index.get(avatar).push(list.uid);
        }
    }
    return index;
}

function localTagIndex() {
    const context = CoreAPI.getSTContext();
    const tagNames = new Map((Array.isArray(context?.tags) ? context.tags : []).map(tag => [tag.id, tag.name]));
    return avatar => (Array.isArray(context?.tagMap?.[avatar]) ? context.tagMap[avatar] : [])
        .map(id => tagNames.get(id)).filter(Boolean);
}

async function runScan() {
    if (scan || busy) return;
    const owner = scan = createLibraryReadJob('deduplication');
    const { signal } = owner;
    notice();
    const includeSimilar = $('Similar').checked;
    $('Bar').hidden = false;
    $('Bar').max = Math.max(1, CoreAPI.getAllCharacters().length);
    $('Bar').value = 0;
    bindText($('Progress'), 'ui.reading-local-cards');
    renderButtons();
    try {
        const context = await prepareLibraryAnalysis();
        signal.throwIfAborted();
        owner.owner = context?.scope ?? null;
        const chars = CoreAPI.getAllCharacters().slice();
        const fingerprints = await loadLibraryFingerprints(context, 'review', signal, (done, total) => {
            $('Bar').value = done;
            bindText($('Progress'), 'duplicate.scan.reading', { done, total });
        });
        await loadPlaylists();
        const memberships = localPlaylistIndex(getAllPlaylists());
        const tagsFor = localTagIndex();
        const providers = CoreAPI.getAllProviders();
        const loaded = await scanCards(chars, {
            signal, inspect:() => [],
            async load(item, readSignal) {
                const cached = fingerprints?.get(item.avatar);
                if (cached?.state === 'stale') return { card: item, checks: { stale: true } };
                const card = cached?.review ? { card: { ...item, data: { ...item.data, extensions: item.data?.extensions ?? item.extensions } } }
                    : await readReviewCard(item, readSignal);
                const links = card.card ? inspectProviderLinks(card.card, providers).links : [];
                const sources = links.flatMap(link => {
                    const id = sourceKey(link.providerId, link);
                    return id ? [{ provider:link.providerId, id, externalId: link.id == null ? '' : String(link.id) }] : [];
                });
                return { card:item, checks:{...card, cached:cached?.review, links:sources, playlistIds:memberships.get(item.avatar), tags:tagsFor(item.avatar)} };
            },
            summarize(item, checks) {
                if (!item || checks.stale) return null;
                const { cached, links, tags, playlistIds } = checks;
                if (cached) return {
                    ...cached, sources: [...new Set(links.map(link => JSON.stringify([link.provider, link.id])))].sort(),
                    sourceIds: Object.fromEntries(links.map(link => [JSON.stringify([link.provider, link.id]), link.externalId])),
                    tags: [...new Set(tags.filter(tag => typeof tag === 'string'))].sort(), playlists: [...new Set(playlistIds ?? [])].sort(),
                };
                return summarizeReviewCard(item, { ...checks, includeSimilar, estimateTokens: estimateCardTokens });
            },
            onProgress(done, total) {
                if (done !== total && done % 25) return;
                $('Bar').value = done;
                bindText($('Progress'), 'duplicate.scan.reading', { done, total });
            },
        });
        signal.throwIfAborted();
        const rows = loaded.results.map(({ item, summary }) => summary || {
            avatar:item.avatar, name:item.name || item.avatar, revision:null, issue:t("ui.card-could-not-be-read"),
        });
        const indexed = await indexDuplicateReview(rows, {
            includeSimilar, signal,
            onProgress(phase, done, total) {
                owner.progress = { phase, done, total };
                $('Bar').value = owner.progress.done;
                bindText($('Progress'), 'duplicate.scan.phase', { phase, done, total });
            },
        });
        signal.throwIfAborted();
        if (!isLibraryAnalysisCurrent(context)) throw new Error(t('ui.results-are-from-the-last-scan-and'));
        Object.assign(owner, { state:'completed', result:{ cards:rows.length }, resumable:false });
        result = indexed;
        rowsByAvatar = new Map(rows.map(row => [row.avatar, row]));
        counts = new Map();
        const matched = new Set();
        let matches = 0;
        for (const group of result.groups) {
            const breakdown = group.matchCounts || { [group.category]:group.matches };
            for (const [category, amount] of Object.entries(breakdown)) {
                if (!amount) continue;
                const count = counts.get(category) || { groups:0, matches:0 };
                counts.set(category, count);
                count.groups++;
                count.matches += amount;
            }
            matches += group.matches;
            for (const row of group.members) matched.add(row.avatar);
        }
        bindText($('Totals'), 'duplicate.scan.totals', { groups:result.groups.length, cards:matched.size, matches });
        renderCategories();
        stale = false;
        selected.clear();
        selectedPrimary.clear();
        refreshStatuses();
        page = 0;
        bindText($('Scan'), 'ui.rescan-library');
        bindText($('Progress'), 'duplicate.scan.complete', { count:owner.result.cards, insufficient:result.insufficient.length });
    } catch (error) {
        owner.state = signal.aborted ? 'cancelled' : 'failed';
        if (owner.state === 'cancelled') bindText($('Progress'), 'ui.scan-cancelled-previous-results-retained');
        else { owner.error = error.message; bindText($('Progress'), 'duplicate.scan.stopped', { reason:owner.error }); }
    } finally {
        scan = null;
        $('Bar').hidden = true;
        render();
    }
}

function renderCategories() {
    $('Overview').hidden = false;
    $('Categories').replaceChildren(...Object.keys(categories).map(key => {
        const label = t('duplicate.categories.' + key);
        const count = counts.get(key);
        const total = key === 'insufficient' ? result.insufficient.length : count?.groups || 0;
        const node = button(label + ' · ' + fmt(total), () => {
            if (view !== 'matches') setView('matches');
            $('Category').value = key;
            resetPage();
        }, 'secondary small');
        node.title = count ? clLocaleText("ui.groups-matches-e3b89e2f", { p0: (fmt(count.groups)), p1: (fmt(count.matches)) }) : label;
        node.disabled = !total;
        return node;
    }));
}


function matching(query = true) {
    const term = query ? $('Query').value.trim().toLowerCase() : '';
    if (view === 'quarantine') {
        return Object.keys(snapshot?.doc.quarantine || {}).map(avatar => rowsByAvatar.get(avatar) || { avatar, name:avatar });
    }
    if (!result) return [];
    const category = $('Category').value;
    const matchesTerm = row => !term || row.name.toLowerCase().includes(term) || row.avatar.toLowerCase().includes(term);
    if (category === 'insufficient') return result.insufficient.filter(matchesTerm);
    const state = $('State').value;
    return result.groups.filter(group => {
        if (category !== 'all' && group.category !== category && !group.matchCounts?.[category]) return false;
        const current = statuses.get(group.id);
        if (state === 'complete') {
            if (!snapshot || !group.members.some(row => known(snapshot.doc, row.avatar))) return false;
        } else if (state === 'manual') {
            if (!manualReview.has(group.id)) return false;
        } else if (state !== 'all' && state !== current && !(state === 'pending' && current === 'partial')) return false;
        return !term || group.members.some(matchesTerm);
    });
}

function selectEntries(list) {
    for (const item of list) selected.add(selectionKey(item));
    render();
}

function renderButtons() {
    $('Scan').disabled = !!scan || busy;
    $('Similar').disabled = !!scan || busy;
    $('Cancel').disabled = !scan;
    $('Cancel').hidden = !scan;
    $('Reload').disabled = busy;
    $('Close').disabled = busy;
    $('Main').inert = busy;
    $('SaveRules').disabled = !snapshot || !!scan;
    const selectable = !scan && snapshot && !stale && (view === 'quarantine' || $('Category').value !== 'insufficient');
    $('SelectFilter').disabled = !selectable || !filtered.length;
    $('SelectCategory').disabled = !selectable || !result?.groups.length;
    $('Preview').disabled = !selectable || !selected.size;
    $('Clear').hidden = !selected.size;
    $('Undo').disabled = !!scan || !snapshot?.doc.undo || stale;
    $('OpenPlaylist').disabled = !Object.keys(snapshot?.doc.quarantine || {}).length;
}

function render() {
    filtered = matching();
    const total = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    page = Math.min(total - 1, Math.max(0, page));
    $('Prev').disabled = page === 0;
    $('Next').disabled = page === total - 1;
    $('Page').dataset.count = String(filtered.length);
    bindText($('Page'), view === 'matches' && $('Category').value !== 'insufficient'
        ? 'duplicate.page.groups' : 'duplicate.page.cards', { count:filtered.length, page:page + 1, pages:total });
    updateSelected();
    const results = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(item => item.members ? groupRow(item) : cardRow(item));
    if (!results.length) results.push(add('p', view === 'quarantine' ? t("ui.no-cards-in-quarantine")
        : result ? t("ui.no-groups-match-these-filters") : t("ui.scan-the-local-library-to-review-matches"), 'dm-empty'));
    $('List').replaceChildren(...results);
    renderButtons();
}

function updateSelected() {
    const inside = filtered.reduce((total, item) => total + Number(selected.has(selectionKey(item))), 0);
    const outside = selected.size - inside;
    const indicator = $('Selected');
    indicator.hidden = !selected.size;
    if (selected.size) bindText(indicator, outside ? 'duplicate.batch.selection.outside' : 'duplicate.batch.selection', { count:selected.size, outside });
}

function checkbox(key, label) {
    const input = add('input');
    input.type = 'checkbox';
    input.checked = selected.has(key);
    input.disabled = !snapshot || !!scan || stale;
    input.setAttribute('aria-label', label);
    input.onchange = () => {
        if (input.checked) selected.add(key);
        else selected.delete(key);
        updateSelected();
        renderButtons();
    };
    return input;
}

function portrait(card) {
    const img = add('img', null, 'dm-portrait');
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.src = CoreAPI.getCharacterAvatarStThumbUrl(card.avatar);
    img.addEventListener('error', () => {
        img.src = CoreAPI.getCharacterAvatarUrl(card.avatar);
        img.addEventListener('error', () => { img.src = '/img/ai4.png'; }, { once:true });
    }, { once:true });
    return img;
}

function matchBadge(group) {
    const badge = add('span', null, 'dm-badge');
    badge.dataset.match = group.exact ? 'exact' : 'possible';
    const icon = add('i', null, group.exact ? 'fa-solid fa-fingerprint' : 'fa-solid fa-magnifying-glass');
    icon.setAttribute('aria-hidden', 'true');
    badge.append(icon, bindText(add('span'), group.exact ? 'duplicate.match.exact' : 'duplicate.match.possible'));
    return badge;
}

function groupRow(group) {
    const row = add('article', null, 'dm-row');
    const body = add('div', null, 'dm-row-main');
    const names = [...new Set(group.members.slice(0, 2).map(member => member.name))].join(' / ');
    const status = statuses.get(group.id);
    const completed = snapshot ? group.members.filter(member => known(snapshot.doc, member.avatar)).length : 0;
    const description = bindText(add('p'), 'duplicate.group.summary', {
        category:t('duplicate.categories.' + group.category), cards:group.members.length, matches:group.matches,
    });
    const state = manualReview.has(group.id) ? t('ui.needs-manual-review') : t('duplicate.state.' + status);
    const statusLine = add('div', null, 'dm-row-status');
    statusLine.append(matchBadge(group), add('span', state + (completed ? ' ' + t('ui.quarantined-f9bd52b3', { p0:completed }) : ''), 'dm-status'));
    body.append(add('h3', names), description, statusLine);
    const avatars = add('div', null, 'dm-portraits');
    avatars.append(...group.members.slice(0, 2).map(portrait));
    const open = button(t('ui.review-group'), () => openGroup(group), 'secondary small dm-open');
    open.disabled = !!scan;
    row.dataset.group = group.id;
    row.append(checkbox(group.id, t('duplicate.select.name', { name:names })), avatars, body, open);
    return row;
}

function cardRow(card) {
    const row = add('article', null, 'dm-row dm-card-row');
    const body = add('div', null, 'dm-row-main');
    body.append(add('h3', card.name), add('p', view === 'quarantine' ? card.avatar : card.issue));
    if (view === 'quarantine' && card.revision && card.revision !== snapshot?.doc.quarantine[card.avatar]) {
        body.append(add('span', t("ui.card-changed-since-adding-to-quarantine"), 'dm-status'));
    }
    if (view === 'quarantine') row.append(checkbox(card.avatar, t('duplicate.select.name', { name:card.name })));
    row.append(portrait(card), body);
    return row;
}

function pane(name) {
    const scroller = modal.querySelector('.dm-body');
    if (name !== 'Main' && !$('Main').hidden) listScroll = scroller.scrollTop;
    for (const id of ['Main', 'Details', 'Plan']) $(id).hidden = id !== name;
    if (name === 'Main') {
        scroller.scrollTop = listScroll;
        const row = activeGroup && $('List').querySelector('[data-group="' + CSS.escape(activeGroup.id) + '"] .dm-open');
        (row || (returnControl?.getClientRects().length && !returnControl.disabled ? returnControl : $('Close'))).focus({ preventScroll:true });
    } else {
        scroller.scrollTop = 0;
        $(name).querySelector('h3')?.focus({ preventScroll:true });
    }
}

function title(text) {
    const heading = add('h3', text, 'dm-section-title');
    heading.tabIndex = -1;
    return heading;
}

function openGroup(group) {
    activeGroup = group;
    const groupPage = Math.floor(filtered.indexOf(group) / PAGE_SIZE);
    if (groupPage >= 0 && page !== groupPage) { page = groupPage; render(); }
    memberPage = 0;
    activePair = null;
    renderGroup();
    pane('Details');
}

function renderGroup() {
    comparison?.abort();
    const group = activeGroup;
    const suggestion = suggestPrimary(group, snapshot?.doc.rules);
    const explicit = snapshot && chosenPrimary(snapshot.doc, group, selectedPrimary);
    const primary = group.members.find(row => row.avatar === explicit) || suggestion.row;
    const heading = title(t('duplicate.categories.' + group.category));
    const back = button(t("ui.back-to-matches"), () => { comparison?.abort(); pane('Main'); });
    const evidence = add('ul', null, 'dm-evidence');
    evidence.append(...group.evidence.map(reason => add('li', reason === 'Conflicting source identifiers'
        ? t('smart.match.sourceConflict') : reason)));
    const primaryPanel = add('section', null, 'dm-primary');
    const label = explicit ? t("ui.chosen-primary") : t("ui.suggested-primary");
    const identity = add('div', null, 'dm-row-main');
    identity.append(add('div', label, 'dm-status'), add('h4', primary.name),
        add('p', explicit ? t('ui.the-choice-is-saved-when-you-confirm') : suggestion.reasons.join(' · ')));
    if (suggestion.conflicts.length) identity.append(add('p', t('ui.manual-review-c52850af') + ' ' + suggestion.conflicts.join(' · '), 'dm-status'));
    primaryPanel.append(portrait(primary), identity);
    const control = add('div', null, 'dm-toolbar');
    const toggle = button(selected.has(group.id) ? t("ui.deselect-group") : t("ui.select-group"), () => {
        if (selected.has(group.id)) selected.delete(group.id);
        else selected.add(group.id);
        render();
        toggle.textContent = selected.has(group.id) ? t('ui.deselect-group') : t('ui.select-group');
    });
    toggle.disabled = !snapshot || stale;
    const index = filtered.indexOf(group);
    const previous = button(t('duplicate.group.previous'), () => openGroup(filtered[index - 1]));
    const following = button(t('duplicate.group.next'), () => openGroup(filtered[index + 1]));
    previous.disabled = index <= 0;
    following.disabled = index < 0 || index + 1 >= filtered.length;
    control.append(back, previous, following, toggle);
    const decision = add('div', null, 'dm-toolbar dm-decision');
    const select = add('select');
    select.setAttribute('aria-label', t('duplicate.group.decision'));
    select.append(...['confirm', 'reject', 'keep', 'quarantine'].map(action => option(actionKey(action), action)));
    const review = button(t('duplicate.group.preview'), () => {
        try {
            const plan = prepareReview(snapshot.doc, [group], select.value, { selected:selectedPrimary });
            checkBatchSize(plan);
            showPlan(plan, select.value, group);
        } catch (error) { notice(error.message); }
    }, 'primary');
    review.disabled = select.disabled = !snapshot || stale;
    decision.append(select, review);
    const list = add('div', null, 'dm-list');
    const maxPages = Math.ceil(group.members.length / MEMBER_PAGE_SIZE);
    for (const item of group.members.slice(memberPage * MEMBER_PAGE_SIZE, (memberPage + 1) * MEMBER_PAGE_SIZE)) {
        const row = add('article', null, 'dm-member');
        const body = add('div', null, 'dm-row-main');
        const facts = [item.avatar];
        if (item.version) facts.push('Version ' + item.version);
        if (item.tokens != null) facts.push('~' + fmt(item.tokens) + ' tokens');
        if (item.avatar === primary.avatar) facts.push(label);
        else if (item.revision && item.revision === primary.revision) facts.push(t('duplicate.categories.png'));
        else if (item.cardHash && item.cardHash === primary.cardHash) facts.push(t('duplicate.categories.json'));
        else if (item.definition && item.definition === primary.definition) facts.push(t('duplicate.categories.definition'));
        if (snapshot && known(snapshot.doc, item.avatar)) facts.push('Quarantined');
        body.append(add('h4', item.name), add('p', facts.join(' · ')));
        if (item.avatar === primary.avatar) row.classList.add('dm-member-primary');
        row.append(portrait(item), body);
        if (item.avatar !== primary.avatar) {
            const controls = add('div', null, 'dm-toolbar');
            const makePrimary = button(t("ui.make-primary"), () => {
                selectedPrimary.set(group.id, item.avatar);
                activePair = null;
                renderGroup();
            }, 'secondary small');
            makePrimary.disabled = !snapshot || stale || known(snapshot.doc, item.avatar);
            controls.append(button(t("ui.compare"), () => compare(primary, item, true), 'secondary small'), makePrimary);
            row.append(controls);
        } else if (!explicit) {
            const chooseSuggested = button(t("ui.choose-as-primary"), () => {
                selectedPrimary.set(group.id, item.avatar);
                renderGroup();
            }, 'secondary small');
            chooseSuggested.disabled = !snapshot || stale || known(snapshot.doc, item.avatar);
            row.append(chooseSuggested);
        }
        list.append(row);
    }
    const pager = add('div', null, 'dm-toolbar dm-paging');
    const prev = button(t("ui.previous-cards"), () => { memberPage--; renderGroup(); });
    const next = button(t("ui.next-cards"), () => { memberPage++; renderGroup(); });
    prev.disabled = memberPage === 0;
    next.disabled = memberPage + 1 === maxPages;
    if (maxPages > 1) pager.append(prev, add('span', `${memberPage + 1} / ${maxPages}`), next);
    const target = add('section', null, 'dm-comparison');
    target.id = 'dmComparison';
    const titleLine = add('div', null, 'dm-title-line');
    titleLine.append(heading, matchBadge(group));
    $('Details').replaceChildren(titleLine, control, evidence, primaryPanel, decision, list, pager, target);
    if (activePair && activePair[0].avatar === primary.avatar) void compare(...activePair);
}

async function compare(left, right, reveal = false) {
    comparison?.abort();
    const owner = comparison = new AbortController();
    activePair = [left, right];
    const target = $('Comparison');
    target.replaceChildren(add('p', t("ui.reading-the-selected-cards")));
    if (reveal) target.scrollIntoView({ block:'nearest' });
    try {
        const pair = await Promise.all([left, right].map(row => readReviewCard(row, owner.signal)));
        owner.signal.throwIfAborted();
        if (pair[0].fileHash !== left.revision || pair[1].fileHash !== right.revision) {
            stale = true;
            renderButtons();
            throw new Error(t("ui.a-card-changed-since-scanning-rescan-the"));
        }
        if (pair.some(item => !item.card)) throw new Error(t("ui.definition-data-is-unavailable-for-this-comparison"));
        const labels = { left:t('duplicate.comparison.primary'), right:t('duplicate.comparison.other') };
        const primary = pair[0].card, other = { fields:publicCardFields(pair[1].card.data || pair[1].card, {}, { complete:true }) };
        const differences = comparisonRows(primary, other);
        const note = card => card.data?.extensions?.depth_prompt ?? card.data?.depth_prompt ?? null;
        const local = note(primary), remote = note(pair[1].card);
        differences.push({ key:'depth_prompt', label:t("ui.character-note"), local, online:remote, different:canonicalJson(local) !== canonicalJson(remote) });
        const only = add('input');
        only.type = 'checkbox';
        only.checked = true;
        const toggle = add('label');
        toggle.append(only, ' ', bindText(add('span'), 'duplicate.comparison.only'));
        const fields = add('div'), tokenView = add('details');
        const update = exact => {
            const expanded = tokenView.open;
            tokenView.replaceChildren(add('summary', t("ui.token-counts")));
            renderTokens(tokenView, compareTokens(primary, other, undefined, exact), labels);
            tokenView.open = expanded;
        };
        only.onchange = () => renderFields(fields, differences, only.checked, null, labels);
        const heading = bindText(add('h4'), 'duplicate.comparison.title', { left:left.name, right:right.name });
        heading.tabIndex = -1;
        const analyze = button(t('smart.compare.title'), async () => {
            (await import('./smart-compare.js')).openSmartCompare(left, right);
        });
        target.replaceChildren(heading, analyze, toggle, fields, tokenView);
        if (reveal) heading.focus({ preventScroll:true });
        only.onchange();
        update(null);
        const counts = await localTokenCounts(primary, other, owner.signal).catch(() => null);
        if (counts && !owner.signal.aborted) update(counts);
    } catch (error) {
        if (!owner.signal.aborted) target.replaceChildren(add('p', error.message));
    }
}

function checkBatchSize(plan) {
    if (plan.cards.length > MAX_BATCH_CARDS) throw new Error(t('duplicate.batch.limit', { count:MAX_BATCH_CARDS }));
}

async function startPreview() {
    if (!snapshot || busy || scan || stale) return;
    const action = $('Action').value;
    busy = true;
    notice();
    renderButtons();
    await tick();
    try {
        const selections = view === 'matches' ? result.groups.filter(group => selected.has(group.id)) : [];
        let removals = [];
        if (view === 'quarantine') {
            const avatars = [...selected];
            if (avatars.length > MAX_BATCH_CARDS) throw new Error('Select at most ' + fmt(MAX_BATCH_CARDS) + ' cards per batch.');
            const read = await scanCards(avatars, {
                inspect:() => [], summarize:card => card,
                async load(avatar) {
                    const existing = rowsByAvatar.get(avatar);
                    if (existing?.revision) return { card:{ avatar, revision:existing.revision } };
                    const current = await readReviewCard({ avatar });
                    return { card:{ avatar, revision:current.image === 'missing' ? null : current.fileHash ?? undefined } };
                },
            });
            removals = read.results.map(({ item, summary }) => summary || { avatar:item });
        }
        const plan = prepareReview(snapshot.doc, selections, action, { selected:selectedPrimary, removals });
        checkBatchSize(plan);
        showPlan(plan, action);
    } catch (error) {
        notice(error.message);
    } finally {
        busy = false;
        renderButtons();
    }
}

function showPlan(plan, action, group = null) {
    preview = { plan };
    if (!group) {
        activeGroup = null;
        returnControl = action === 'undo' ? $('Undo') : $('Preview');
    }
    const info = add('p', clLocaleText("ui.groups-affected-cards-3dbc5f79", { p0: (fmt(plan.groups)), p1: (fmt(plan.affected.length)) }), 'dm-totals');
    const revision = add('p', clLocaleText("ui.card-revisions-will-be-checked-before-d93a2b2f", { p0: (fmt(plan.cards.length)) }));
    const buttons = add('div', null, 'dm-toolbar');
    const ok = button(t(group ? 'duplicate.group.apply' : 'ui.apply-batch'), () => {
        if (preview?.plan === plan) void apply(plan, action, group);
    }, 'primary');
    ok.disabled = !plan.changes;
    buttons.append(button(t('ui.back-to-review'), () => { preview = null; pane(group ? 'Details' : 'Main'); }), ok);
    const content = $('Plan');
    content.replaceChildren(title(t(actionKey(action))), info, revision);
    if (plan.skipped.length) {
        const reasons = new Map();
        for (const skip of plan.skipped) reasons.set(skip.reason, (reasons.get(skip.reason) || 0) + 1);
        const list = add('ul');
        list.append(...[...reasons].slice(0, 12).map(([reason, total]) => add('li', fmt(total) + ' · ' + reason)));
        content.append(add('p', fmt(plan.skipped.length) + (" " + clLocaleText("discovery.job.skipped"))), list);
    }
    if (plan.affected.length) {
        const names = add('ul', null, 'dm-plan-names');
        names.append(...plan.affected.slice(0, 16).map(avatar => {
            const name = rowsByAvatar.get(avatar)?.name;
            return add('li', name && name !== avatar ? name + ' · ' + avatar : avatar);
        }));
        if (plan.affected.length > 16) names.append(add('li', fmt(plan.affected.length - 16) + (" " + clLocaleText("ui.more-cards-e21dc4b4"))));
        content.append(names);
    }
    if (action === 'quarantine' || action === 'remove') content.append(add('p', t("ui.this-changes-membership-in-the-virtual-playlist")));
    content.append(buttons);
    pane('Plan');
}

async function apply(plan, action, group = null) {
    if (!snapshot || busy || scan) return;
    const current = snapshot;
    const following = group ? filtered[filtered.indexOf(group) + 1] : null;
    let saved = false;
    busy = true;
    $('Plan').inert = true;
    renderButtons();
    notice(t("ui.checking-the-batch-and-saving-review"));
    try {
        const outcome = await saveReview(CoreAPI, current, plan);
        if (outcome.status === 'saved') {
            saved = true;
            updateSnapshot(outcome.snapshot);
            if (group) {
                selected.delete(group.id);
                selectedPrimary.delete(group.id);
            } else if (action !== 'rules') {
                selected.clear();
                selectedPrimary.clear();
            }
            notice(action === 'rules' ? t("ui.primary-card-rules-saved")
                : clLocaleText("ui.saved-groups-cards-skipped-0-conflicts-2ef9d6e0", { p0: (fmt(plan.groups)), p1: (fmt(plan.affected.length)), p2: (fmt(plan.skipped.length)) }));
        } else if (outcome.status === 'conflict') {
            stale = outcome.cards.length > 0;
            const changes = stale ? fmt(outcome.cards.length) + ' changed cards. Rescan to review current revisions.'
                : t("ui.the-saved-review-changed-reload-it-before");
            if (!stale) { snapshot = null; refreshStatuses(); }
            notice((clLocaleText("ui.0-saved-e1ec0ce0") + " ") + fmt(plan.skipped.length) + (" " + clLocaleText("ui.skipped-0-failed-conflict-6f3fb56a") + " ") + changes);
        } else {
            if (outcome.status === 'unknown') { snapshot = null; refreshStatuses(); }
            const failure = `0 saved · ${fmt(plan.skipped.length)} skipped · 0 conflicts · Batch failed. `;
            notice((outcome.status === 'failed' ? failure : (clLocaleText("ui.batch-result-unknown-994a9e19") + " ")) + outcome.message);
        }
    } catch (error) {
        snapshot = null;
        refreshStatuses();
        notice((clLocaleText("ui.batch-result-could-not-be-verified-28968671") + " ") + error.message);
    } finally {
        busy = false;
        $('Plan').inert = false;
        preview = null;
        render();
        if (saved && following && filtered.includes(following)) openGroup(following);
        else if ($('Main').hidden) {
            pane('Main');
            if (!saved && !$('Notice').hidden) $('Notice').focus();
        }
    }
}
