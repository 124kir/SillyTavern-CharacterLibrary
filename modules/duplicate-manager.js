import CoreAPI from './core-api.js';
import { scanCards } from './library-quality-engine.js';
import { readLocalCard } from './library-quality.js';
import { inspectProviderLinks } from './library-quality-links.js';
import { canonicalJson } from './library-quality-duplicates.js';
import { categories, indexDuplicateReview, primaryRules, suggestPrimary, summarizeReviewCard } from './duplicate-review-engine.js';
import { chosenPrimary, decisions, MAX_BATCH_CARDS, prepareReview, prepareUndo, QUARANTINE_ID, readReview, reviewStatus, saveReview } from './duplicate-review-storage.js';
import { getAllPlaylists, loadPlaylists, showDuplicateQuarantine } from './playlists.js';
import { comparisonRows, compareTokens, estimateCardTokens, localTokenCounts, publicCardFields, renderFields, renderTokens, sourceKey } from './providers/smart-import.js';

const PAGE_SIZE = 24, MEMBER_PAGE_SIZE = 12;
const actions = { ...decisions, confirm:'Confirm duplicates', reject:'Reject matches', quarantine:'Add to quarantine', remove:'Remove from quarantine', undo:'Undo last batch' };
const stateLabels = { pending:'Pending', partial:'Partly reviewed', ...decisions };
const fmt = value => value.toLocaleString();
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
          <header class="cl-modal-header"><h2 id="dmTitle">Duplicate Manager</h2><button class="cl-modal-close" id="dmClose" aria-label="Close"><i class="fa-solid fa-xmark"></i></button></header>
          <div class="cl-modal-body dm-body">
            <p id="dmNotice" class="dm-notice" role="status" hidden></p>
            <section id="dmMain">
              <div class="dm-toolbar"><button id="dmScan" class="action-btn primary">Scan library</button><button id="dmCancel" class="action-btn secondary" disabled>Cancel scan</button><label><input id="dmSimilar" type="checkbox"> Include similar text</label></div>
              <div class="dm-progress"><span id="dmProgress" role="status">Ready to scan local cards.</span><progress id="dmBar" max="1" value="0" aria-label="Scan progress" hidden></progress></div>
              <section id="dmOverview" hidden><p id="dmTotals" class="dm-totals"></p><p id="dmReviewProgress" class="dm-status"></p><details id="dmCategorySummary"><summary>Match categories</summary><div id="dmCategories" class="dm-categories" aria-label="Match categories"></div></details></section>
              <div class="dm-toolbar dm-nav"><button id="dmMatches" class="action-btn secondary" aria-pressed="true">Matches</button><button id="dmQuarantine" class="action-btn secondary" aria-pressed="false">Duplicate Quarantine</button><button id="dmReload" class="action-btn secondary">Reload saved review</button></div>
              <details id="dmRules" class="dm-rules"><summary>Primary card rules</summary><div class="dm-toolbar"><label>First priority <select id="dmPriority" aria-label="First priority"></select></label><button id="dmSaveRules" class="action-btn secondary">Save rules</button></div><div id="dmRuleList" class="dm-rule-list"></div></details>
              <div id="dmFilters" class="dm-toolbar"><label>Category <select id="dmCategory"></select></label><label>Review status <select id="dmState"><option value="pending">Needs review</option><option value="manual">Needs manual review</option><option value="all">All decisions</option><option value="confirm">Confirmed duplicates</option><option value="reject">Rejected matches</option><option value="keep">Keep both</option><option value="complete">Quarantined</option></select></label><input id="dmQuery" type="search" placeholder="Find a card" aria-label="Find a card"></div>
              <div class="dm-batch">
                <div class="dm-toolbar"><button id="dmSelectFilter" class="action-btn secondary">Select all in filter</button><button id="dmSelectCategory" class="action-btn secondary">Select category</button><button id="dmClear" class="action-btn secondary">Clear selection</button><strong id="dmSelected"></strong></div>
                <div class="dm-toolbar"><label>Batch action <select id="dmAction"></select></label><button id="dmPreview" class="action-btn primary">Preview batch</button><button id="dmUndo" class="action-btn secondary">Undo last batch</button><button id="dmOpenPlaylist" class="action-btn secondary" hidden>View as playlist</button></div>
              </div>
              <div id="dmList" class="dm-list"></div>
              <div class="dm-toolbar dm-paging"><button id="dmPrev" class="action-btn secondary">Previous</button><span id="dmPage"></span><button id="dmNext" class="action-btn secondary">Next</button></div>
            </section>
            <section id="dmDetails" hidden></section>
            <section id="dmPlan" hidden></section>
          </div>
        </div>`;
    document.body.append(modal);
    $('Close').onclick = close;
    $('CategorySummary').open = !matchMedia('(max-width: 600px)').matches;
    $('Scan').onclick = runScan;
    $('Cancel').onclick = () => scan?.abort();
    $('Reload').onclick = reload;
    $('Matches').onclick = () => setView('matches');
    $('Quarantine').onclick = () => setView('quarantine');
    $('OpenPlaylist').onclick = () => { close(); window.openPlaylistCollection?.(QUARANTINE_ID); };
    $('Category').replaceChildren(new Option('All categories', 'all'),
        ...Object.entries(categories).map(([key, label]) => new Option(label, key)));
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
    $('Prev').onclick = () => { page--; render(); };
    $('Next').onclick = () => { page++; render(); };
    $('SaveRules').onclick = saveRules;
    setView('matches');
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
    pane('Main');
    modal.classList.remove('visible');
    opener?.focus();
}

export async function openDuplicateManager() {
    setup();
    opener = document.activeElement;
    modal.classList.add('visible');
    await reload();
    $('Close').focus();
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
        notice(error.message + ' Batch actions are unavailable.');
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
        ? `${fmt(done)} of ${fmt(groups.length)} groups reviewed · ${fmt(manualReview.size)} need manual review`
        : 'Saved review is unavailable';
}

function renderRules() {
    const enabled = snapshot.doc.rules;
    const order = [...enabled, ...Object.keys(primaryRules).filter(key => !enabled.includes(key))];
    const choices = order.map(key => {
        const label = add('label'), input = add('input');
        input.type = 'checkbox';
        input.value = key;
        input.checked = enabled.includes(key);
        label.append(input, document.createTextNode(' ' + primaryRules[key]));
        return label;
    });
    $('Priority').replaceChildren(...order.map(key => new Option(primaryRules[key], key)));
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
    $('SelectCategory').hidden = view !== 'matches';
    $('OpenPlaylist').hidden = view !== 'quarantine';
    const available = view === 'matches' ? ['confirm', 'reject', 'keep', 'quarantine'] : ['remove'];
    $('Action').replaceChildren(...available.map(action => new Option(actions[action], action)));
    resetPage();
}

function resetPage() { page = 0; render(); }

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
    const owner = scan = new AbortController();
    const { signal } = owner;
    notice();
    const chars = CoreAPI.getAllCharacters().slice();
    const includeSimilar = $('Similar').checked;
    $('Bar').hidden = false;
    $('Bar').max = Math.max(1, chars.length);
    $('Bar').value = 0;
    $('Progress').textContent = 'Reading local cards…';
    renderButtons();
    try {
        await loadPlaylists();
        const memberships = localPlaylistIndex(getAllPlaylists());
        const tagsFor = localTagIndex();
        const providers = CoreAPI.getAllProviders();
        const loaded = await scanCards(chars, {
            signal, inspect:() => [],
            async load(item, readSignal) {
                const card = await readReviewCard(item, readSignal);
                const links = card.card ? inspectProviderLinks(card.card, providers).links : [];
                const sources = links.flatMap(link => {
                    const id = sourceKey(link.providerId, link);
                    return id ? [{ provider:link.providerId, id }] : [];
                });
                return { card:item, checks:{...card, links:sources, playlistIds:memberships.get(item.avatar), tags:tagsFor(item.avatar)} };
            },
            summarize: (item, checks) => item && summarizeReviewCard(item, { ...checks, includeSimilar, estimateTokens:estimateCardTokens }),
            onProgress(done, total) {
                if (done !== total && done % 25) return;
                $('Bar').value = done;
                $('Progress').textContent = `Reading cards · ${fmt(done)} of ${fmt(total)}`;
            },
        });
        signal.throwIfAborted();
        const rows = loaded.results.map(({ item, summary }) => summary || {
            avatar:item.avatar, name:item.name || item.avatar, revision:null, issue:'Card could not be read.',
        });
        const indexed = await indexDuplicateReview(rows, {
            includeSimilar, signal,
            onProgress(phase, done, total) {
                $('Bar').value = done;
                $('Progress').textContent = `${phase} · ${fmt(done)} of ${fmt(total)}`;
            },
        });
        signal.throwIfAborted();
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
        $('Totals').textContent = `${fmt(result.groups.length)} groups · ${fmt(matched.size)} cards · ${fmt(matches)} matches by category`;
        renderCategories();
        stale = false;
        selected.clear();
        selectedPrimary.clear();
        refreshStatuses();
        page = 0;
        $('Scan').textContent = 'Rescan library';
        $('Progress').textContent = `Scan complete · ${fmt(rows.length)} cards · ${fmt(result.insufficient.length)} with insufficient data`;
    } catch (error) {
        $('Progress').textContent = signal.aborted ? 'Scan cancelled · Previous results retained' : 'Scan stopped · ' + error.message;
    } finally {
        scan = null;
        $('Bar').hidden = true;
        render();
    }
}

function renderCategories() {
    $('Overview').hidden = false;
    $('Categories').replaceChildren(...Object.entries(categories).map(([key, label]) => {
        const count = counts.get(key);
        const total = key === 'insufficient' ? result.insufficient.length : count?.groups || 0;
        const node = button(label + ' · ' + fmt(total), () => {
            if (view !== 'matches') setView('matches');
            $('Category').value = key;
            resetPage();
        }, 'secondary small');
        node.title = count ? `${fmt(count.groups)} groups · ${fmt(count.matches)} matches` : label;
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
    $('Page').textContent = `${fmt(filtered.length)} ${view === 'matches' && $('Category').value !== 'insufficient' ? 'groups' : 'cards'} · ${fmt(page + 1)} / ${fmt(total)}`;
    updateSelected();
    const results = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(item => item.members ? groupRow(item) : cardRow(item));
    if (!results.length) results.push(add('p', view === 'quarantine' ? 'No cards in quarantine.'
        : result ? 'No groups match these filters.' : 'Scan the local library to review matches.', 'dm-empty'));
    $('List').replaceChildren(...results);
    renderButtons();
}

function updateSelected() {
    const inside = filtered.reduce((total, item) => total + Number(selected.has(selectionKey(item))), 0);
    const outside = selected.size - inside;
    $('Selected').textContent = selected.size
        ? `${fmt(selected.size)} selected${outside ? ' · ' + fmt(outside) + ' outside filter' : ''}` : '';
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

function groupRow(group) {
    const row = add('article', null, 'dm-row');
    const body = add('div', null, 'dm-row-main');
    const names = [...new Set(group.members.slice(0, 2).map(member => member.name))].join(' / ');
    const status = statuses.get(group.id);
    const completed = snapshot ? group.members.filter(member => known(snapshot.doc, member.avatar)).length : 0;
    const description = `${categories[group.category]} · ${fmt(group.members.length)} cards · ${fmt(group.matches)} matches`;
    const state = manualReview.has(group.id) ? 'Needs manual review' : stateLabels[status];
    body.append(add('h3', names), add('p', description), add('span', state + (completed ? ` · ${fmt(completed)} quarantined` : ''), 'dm-status'));
    const open = button('Review group', () => openGroup(group), 'secondary small');
    open.disabled = !!scan;
    row.append(checkbox(group.id, 'Select ' + names), body, open);
    return row;
}

function cardRow(card) {
    const row = add('article', null, 'dm-row dm-card-row');
    const body = add('div', null, 'dm-row-main');
    body.append(add('h3', card.name), add('p', view === 'quarantine' ? card.avatar : card.issue));
    if (view === 'quarantine' && card.revision && card.revision !== snapshot?.doc.quarantine[card.avatar]) {
        body.append(add('span', 'Card changed since adding to quarantine', 'dm-status'));
    }
    if (view === 'quarantine') row.append(checkbox(card.avatar, 'Select ' + card.name));
    row.append(body);
    return row;
}

function pane(name) {
    for (const id of ['Main', 'Details', 'Plan']) $(id).hidden = id !== name;
    if (name !== 'Main') $(name).querySelector('h3')?.focus();
    else $('Scan').focus({ preventScroll:true });
}

function title(text) {
    const heading = add('h3', text, 'dm-section-title');
    heading.tabIndex = -1;
    return heading;
}

function openGroup(group) {
    activeGroup = group;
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
    const heading = title(categories[group.category]);
    const back = button('Back to matches', () => { comparison?.abort(); pane('Main'); });
    const evidence = add('ul', null, 'dm-evidence');
    evidence.append(...group.evidence.map(reason => add('li', reason)));
    const primaryPanel = add('section', null, 'dm-primary');
    const label = explicit ? 'Chosen primary' : 'Suggested primary';
    primaryPanel.append(add('h4', label + ' · ' + primary.name));
    primaryPanel.append(add('p', explicit ? 'The choice is saved when you confirm this group or add its copies to quarantine.' : suggestion.reasons.join(' · ')));
    if (suggestion.conflicts.length) primaryPanel.append(add('p', 'Manual review · ' + suggestion.conflicts.join(' · '), 'dm-status'));
    const control = add('div', null, 'dm-toolbar');
    const toggle = button(selected.has(group.id) ? 'Deselect group' : 'Select group', () => {
        if (selected.has(group.id)) selected.delete(group.id);
        else selected.add(group.id);
        render();
        renderGroup();
    });
    toggle.disabled = !snapshot || stale;
    control.append(toggle, back);
    const list = add('div', null, 'dm-list');
    const maxPages = Math.ceil(group.members.length / MEMBER_PAGE_SIZE);
    for (const item of group.members.slice(memberPage * MEMBER_PAGE_SIZE, (memberPage + 1) * MEMBER_PAGE_SIZE)) {
        const row = add('article', null, 'dm-member');
        const body = add('div', null, 'dm-row-main');
        const facts = [item.avatar];
        if (item.version) facts.push('Version ' + item.version);
        if (item.tokens != null) facts.push('~' + fmt(item.tokens) + ' tokens');
        if (item.avatar === primary.avatar) facts.push(label);
        else if (item.revision && item.revision === primary.revision) facts.push(categories.png);
        else if (item.cardHash && item.cardHash === primary.cardHash) facts.push(categories.json);
        else if (item.definition && item.definition === primary.definition) facts.push(categories.definition);
        if (snapshot && known(snapshot.doc, item.avatar)) facts.push('Quarantined');
        body.append(add('h4', item.name), add('p', facts.join(' · ')));
        row.append(body);
        if (item.avatar !== primary.avatar) {
            const controls = add('div', null, 'dm-toolbar');
            const makePrimary = button('Make primary', () => {
                selectedPrimary.set(group.id, item.avatar);
                activePair = null;
                renderGroup();
            }, 'secondary small');
            makePrimary.disabled = !snapshot || stale || known(snapshot.doc, item.avatar);
            controls.append(button('Compare', () => compare(primary, item, true), 'secondary small'), makePrimary);
            row.append(controls);
        } else if (!explicit) {
            const chooseSuggested = button('Choose as primary', () => {
                selectedPrimary.set(group.id, item.avatar);
                renderGroup();
            }, 'secondary small');
            chooseSuggested.disabled = !snapshot || stale || known(snapshot.doc, item.avatar);
            row.append(chooseSuggested);
        }
        list.append(row);
    }
    const pager = add('div', null, 'dm-toolbar dm-paging');
    const prev = button('Previous cards', () => { memberPage--; renderGroup(); });
    const next = button('Next cards', () => { memberPage++; renderGroup(); });
    prev.disabled = memberPage === 0;
    next.disabled = memberPage + 1 === maxPages;
    if (maxPages > 1) pager.append(prev, add('span', `${memberPage + 1} / ${maxPages}`), next);
    const target = add('section', null, 'dm-comparison');
    target.id = 'dmComparison';
    $('Details').replaceChildren(heading, control, evidence, primaryPanel, list, pager, target);
    if (activePair && activePair[0].avatar === primary.avatar) void compare(...activePair);
}

async function compare(left, right, reveal = false) {
    comparison?.abort();
    const owner = comparison = new AbortController();
    activePair = [left, right];
    const target = $('Comparison');
    target.replaceChildren(add('p', 'Reading the selected cards…'));
    if (reveal) target.scrollIntoView({ block:'nearest' });
    try {
        const pair = await Promise.all([left, right].map(row => readReviewCard(row, owner.signal)));
        owner.signal.throwIfAborted();
        if (pair[0].fileHash !== left.revision || pair[1].fileHash !== right.revision) {
            stale = true;
            renderButtons();
            throw new Error('A card changed since scanning. Rescan the library before applying a batch.');
        }
        if (pair.some(item => !item.card)) throw new Error('Definition data is unavailable for this comparison.');
        const labels = { left:'Primary', right:'Other card' };
        const primary = pair[0].card, other = { fields:publicCardFields(pair[1].card.data || pair[1].card, {}, { complete:true }) };
        const differences = comparisonRows(primary, other);
        const note = card => card.data?.extensions?.depth_prompt ?? card.data?.depth_prompt ?? null;
        const local = note(primary), remote = note(pair[1].card);
        differences.push({ key:'depth_prompt', label:'Character note', local, online:remote, different:canonicalJson(local) !== canonicalJson(remote) });
        const only = add('input');
        only.type = 'checkbox';
        only.checked = true;
        const toggle = add('label');
        toggle.append(only, document.createTextNode(' Show only differences'));
        const fields = add('div'), tokenView = add('details');
        const update = exact => {
            const expanded = tokenView.open;
            tokenView.replaceChildren(add('summary', 'Token counts'));
            renderTokens(tokenView, compareTokens(primary, other, undefined, exact), labels);
            tokenView.open = expanded;
        };
        only.onchange = () => renderFields(fields, differences, only.checked, null, labels);
        target.replaceChildren(add('h4', left.avatar + ' / ' + right.avatar), toggle, fields, tokenView);
        only.onchange();
        update(null);
        const counts = await localTokenCounts(primary, other, owner.signal).catch(() => null);
        if (counts && !owner.signal.aborted) update(counts);
    } catch (error) {
        if (!owner.signal.aborted) target.replaceChildren(add('p', error.message));
    }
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
        if (plan.cards.length > MAX_BATCH_CARDS) throw new Error('Select groups with at most ' + fmt(MAX_BATCH_CARDS) + ' cards per batch.');
        showPlan(plan, action);
    } catch (error) {
        notice(error.message);
    } finally {
        busy = false;
        renderButtons();
    }
}

function showPlan(plan, action) {
    preview = { plan, action };
    const info = add('p', `${fmt(plan.groups)} groups · ${fmt(plan.affected.length)} affected cards`, 'dm-totals');
    const revision = add('p', `${fmt(plan.cards.length)} card revisions will be checked before saving.`);
    const buttons = add('div', null, 'dm-toolbar');
    const ok = button('Apply batch', () => {
        if (preview?.plan === plan) void apply(plan, action);
    }, 'primary');
    ok.disabled = !plan.changes;
    buttons.append(ok, button('Back to review', () => { preview = null; pane('Main'); }));
    const content = $('Plan');
    content.replaceChildren(title(actions[action]), info, revision, buttons);
    if (plan.skipped.length) {
        const reasons = new Map();
        for (const skip of plan.skipped) reasons.set(skip.reason, (reasons.get(skip.reason) || 0) + 1);
        const list = add('ul');
        list.append(...[...reasons].slice(0, 12).map(([reason, total]) => add('li', fmt(total) + ' · ' + reason)));
        content.append(add('p', fmt(plan.skipped.length) + ' skipped'), list);
    }
    if (plan.affected.length) {
        const names = add('ul', null, 'dm-plan-names');
        names.append(...plan.affected.slice(0, 16).map(avatar => add('li', avatar)));
        if (plan.affected.length > 16) names.append(add('li', fmt(plan.affected.length - 16) + ' more cards'));
        content.append(names);
    }
    if (action === 'quarantine' || action === 'remove') content.append(add('p', 'This changes membership in the virtual playlist.'));
    pane('Plan');
}

async function apply(plan, action) {
    if (!snapshot || busy || scan) return;
    const current = snapshot;
    busy = true;
    $('Plan').inert = true;
    renderButtons();
    notice('Checking the batch and saving review…');
    try {
        const outcome = await saveReview(CoreAPI, current, plan);
        if (outcome.status === 'saved') {
            updateSnapshot(outcome.snapshot);
            if (action !== 'rules') {
                selected.clear();
                selectedPrimary.clear();
            }
            notice(action === 'rules' ? 'Primary card rules saved.'
                : `Saved · ${fmt(plan.groups)} groups · ${fmt(plan.affected.length)} cards · ${fmt(plan.skipped.length)} skipped · 0 conflicts · 0 failed`);
        } else if (outcome.status === 'conflict') {
            stale = outcome.cards.length > 0;
            const changes = stale ? fmt(outcome.cards.length) + ' changed cards. Rescan to review current revisions.'
                : 'The saved review changed. Reload it before creating a new plan.';
            if (!stale) { snapshot = null; refreshStatuses(); }
            notice('0 saved · ' + fmt(plan.skipped.length) + ' skipped · 0 failed · Conflict · ' + changes);
        } else {
            if (outcome.status === 'unknown') { snapshot = null; refreshStatuses(); }
            const failure = `0 saved · ${fmt(plan.skipped.length)} skipped · 0 conflicts · Batch failed. `;
            notice((outcome.status === 'failed' ? failure : 'Batch result unknown. ') + outcome.message);
        }
    } catch (error) {
        snapshot = null;
        refreshStatuses();
        notice('Batch result could not be verified. Reload saved review. ' + error.message);
    } finally {
        busy = false;
        $('Plan').inert = false;
        preview = null;
        pane('Main');
        render();
    }
}
