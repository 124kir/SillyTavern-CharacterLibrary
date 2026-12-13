import { markupText as clLocaleMarkup, t as clLocaleText } from './i18n.js';
import CoreAPI from './core-api.js';
import { compileCollection, previewCollection } from './collection-rules.js';
import { createCollectionStorage } from './collection-storage.js';
import { evaluateLocalTag } from './collection-local-tags.js';
import { smartCriteria } from './library-intelligence-engine.js';
import { collectionCoverage, evaluateIntelligenceRule, refreshIntelligenceRules } from './intelligence-catalog.js';
import { initBookmarks, loadBookmarks, toggleBookmark, providerName, attachBookmarkPreview, makeBookmark } from './saved-for-later.js';

const storage = () => createCollectionStorage(CoreAPI,{scope:window.getLibraryAnalysisContext?.()?.scope});
const esc = CoreAPI.escapeHtml;
const fields = {
    name: ['collection.field.name', 'contains', 'not_contains', 'equals', 'starts_with', 'is_empty', 'is_not_empty'],
    listingName: ['collection.field.listingName', 'contains', 'not_contains', 'equals', 'starts_with', 'is_empty', 'is_not_empty'],
    creator: ['collection.field.creator', 'contains', 'not_contains', 'equals', 'starts_with', 'is_empty', 'is_not_empty'],
    creatorNotes: ['collection.field.creatorNotes', 'contains', 'not_contains', 'is_empty', 'is_not_empty'],
    version: ['collection.field.version', 'contains', 'is_empty', 'is_not_empty'],
    tags: ['collection.field.tags', 'includes', 'excludes'],
    localTags: ['collection.field.localTags', 'includes', 'excludes'],
    favorite: ['collection.field.favorite', 'is_true', 'is_false'],
    providerLink: ['collection.field.providerLink', 'is_linked', 'is_not_linked', 'linked_to', 'not_linked_to'],
    dateAdded: ['collection.field.dateAdded', 'before', 'after', 'in_the_last'],
    dateCreated: ['collection.field.dateCreated', 'before', 'after', 'in_the_last'],
    playlist: ['collection.field.playlist', 'in', 'not_in', 'in_any', 'not_in_any'],
    nameOverride: ['collection.field.nameOverride', 'has_override', 'no_override', 'set_to_card', 'set_to_listing'],
    tokens: ['collection.field.tokens', 'more_than', 'less_than', 'equals'],
    textLength: ['collection.field.textLength', 'more_than', 'less_than', 'equals'],
    intelligence: ['li.criterion','equals'],
};
const noValue = new Set(['is_empty', 'is_not_empty', 'is_true', 'is_false', 'is_linked', 'is_not_linked', 'in_any', 'not_in_any', 'has_override', 'no_override', 'set_to_card', 'set_to_listing']);
const icons = ['fa-layer-group', 'fa-star', 'fa-bookmark', 'fa-heart', 'fa-wand-magic-sparkles', 'fa-folder', 'fa-moon', 'fa-dragon'];
let root;
let collections = [];
let editing = null;
let editingSnapshot = null;
let renderGeneration = 0;
let bookmarks = [];
let savedQuery = '';
let savedProvider = '';
let manualOrder = [];
let manualPins = {};
let bookmarksError = null;
const chars = () => CoreAPI.getAllCharacters();
const evaluateRule = (character, rule) => rule.field === 'intelligence' ? evaluateIntelligenceRule(character,rule)
    : rule.field === 'localTags' ? evaluateLocalTag(CoreAPI.getSTContext(), character, rule) : window.evaluateCollectionRule(character, rule);
const smartValues = rules => rules.filter(rule=>rule.field==='intelligence').map(rule=>rule.value);
const pendingSmart = rules => smartValues(rules).some(value=>!collectionCoverage(value));
const predicate = item => compileCollection(item.rules, item.mode, evaluateRule);
const text = value => esc(String(value ?? ''));
let openedFrom;
let collectionQuery = '';
function reveal() {
    if (!root.classList.contains('hidden')) return;
    openedFrom = document.activeElement;
    root.classList.remove('hidden');
    root.querySelector('[data-action="close"]').focus();
}
function close() {
    if (!root || root.classList.contains('hidden')) return;
    root.classList.add('hidden');
    CoreAPI.restoreOverlayLauncherFocus(openedFrom);
}
const errorKeys = new Map([
    ["Invalid collection rule mode", 'collection.error.invalid-mode'],
    ["Add at least one rule", 'collection.error.empty-rules'],
    ["Unsupported collection rule", 'collection.error.unsupported-rule'],
    ["Collection rule requires a value", 'collection.error.missing-value'],
    ["Invalid numeric value", 'collection.error.invalid-number'],
    ["Invalid day count", 'collection.error.invalid-days'],
    ["Invalid date", 'collection.error.invalid-date'],
    ["This preset contains unsupported or chat-related rules", 'collection.error.unsupported-preset'],
    ["Saved item no longer exists", 'collection.error.missing-bookmark'],
    ["Enter a collection name", 'collection.error.missing-name'],
    ["Collection no longer exists", 'collection.error.missing-collection'],
    ["Collection changed in another session; reopen it before editing", 'collection.error.edit-conflict'],
    ["Collection changed in another session; reopen before deleting", 'collection.error.delete-conflict'],
    ["Playlist no longer exists", 'collection.error.missing-playlist'],
    ["Invalid collection storage; nothing was changed", 'collection.error.invalid-storage'],
    ["Invalid saved list; nothing was changed", 'collection.error.invalid-bookmarks'],
    ["Duplicate saved item; nothing was changed", 'collection.error.duplicate-bookmarks'],
]);
function errorText(error) {
    const original = error?.message || String(error);
    const key = errorKeys.get(original);
    return key ? clLocaleText(key) : original;
}
function notice(error) { CoreAPI.showToast(errorText(error), 'error', 6000); }
function options(values, chosen) { return values.map(([value, label]) => `<option value="${text(value)}"${value === chosen ? ' selected' : ''}>${text(label)}</option>`).join(''); }

async function refresh() {
    const generation = ++renderGeneration;
    try {
        const [data, , saved] = await Promise.all([storage().read(), window.playlistsLoadPlaylists?.(), loadBookmarks().then(items => { bookmarksError = null; return items; }).catch(error => { bookmarksError = error; return []; })]);
        if (generation !== renderGeneration) return;
        collections = data.collections;
        bookmarks = saved;
        manualOrder = data.manualOrder || []; manualPins = data.manualPins || {};
        render();
        void refreshIntelligenceRules(collections.flatMap(item=>smartValues(item.rules))).catch(()=>{});
    } catch (error) {
        if (generation !== renderGeneration) return;
        root.querySelector('.cl-library-body').innerHTML = `<div class="cl-library-empty" role="alert">${clLocaleMarkup("ui.could-not-load-collections-no-data-95462ac5", [(text(errorText(error)))])} <button data-cl-i18n-text="ui.retry" data-action="reload">Retry</button> <button data-cl-i18n-text="ui.open-saved-for-later" data-action="saved">Open Saved for Later</button></div>`;
    }
}
function shelf(item, kind, count) {
    const icon = kind === 'manual' && /^(?:fa-solid|fa-regular|fa-brands) fa-[a-z0-9-]+$/.test(item.icon || '') ? item.icon : 'fa-solid ' + (icons.includes(item.icon) ? item.icon : kind === 'manual' ? 'fa-folder' : 'fa-wand-magic-sparkles');
    const color = /^#[0-9a-f]{6}$/i.test(item.color || '') ? item.color : '#8c7af0';
    return `<article class="cl-library-card" style="--collection-color:${color}"><button class="cl-library-card-main" data-action="open-${kind}" data-id="${text(item.uid || item.id)}"><i class="${icon}"></i><span><strong>${text(item.name)}</strong><small>${kind === 'manual' ? clLocaleText('collection.kind.manual') : clLocaleText('collection.kind.dynamic')} · ${text(clLocaleText('collection.card-count', { count: String(count) }))}</small></span></button>${kind === 'dynamic' ? `<div class="cl-library-card-actions"><button data-action="pin" data-id="${text(item.id)}" title="${item.pinned ? clLocaleText('collection.unpin') : clLocaleText('collection.pin')}" aria-label="${item.pinned ? clLocaleText('collection.unpin') : clLocaleText('collection.pin')}">${item.pinned ? '★' : '☆'}</button><button data-cl-i18n-title="ui.move-up" data-cl-i18n-aria-label="ui.move-up" data-action="up" data-id="${text(item.id)}" title="Move up" aria-label="Move up">↑</button><button data-cl-i18n-title="ui.move-down" data-cl-i18n-aria-label="ui.move-down" data-action="down" data-id="${text(item.id)}" title="Move down" aria-label="Move down">↓</button><button data-cl-i18n-title="ui.edit" data-cl-i18n-aria-label="ui.edit" data-action="edit" data-id="${text(item.id)}" title="Edit" aria-label="Edit">✎</button><button data-cl-i18n-title="ui.delete" data-cl-i18n-aria-label="ui.delete" data-action="delete" data-id="${text(item.id)}" title="Delete" aria-label="Delete">×</button></div>` : `<div class="cl-library-card-actions"><button data-action="pin-manual" data-id="${text(item.uid)}" aria-label="${manualPins[item.uid] ? clLocaleText('collection.unpin') : clLocaleText('collection.pin')}">${manualPins[item.uid] ? '★' : '☆'}</button><button data-cl-i18n-aria-label="ui.move-up" data-action="up-manual" data-id="${text(item.uid)}" aria-label="Move up">↑</button><button data-cl-i18n-aria-label="ui.move-down" data-action="down-manual" data-id="${text(item.uid)}" aria-label="Move down">↓</button></div>`}</article>`;
}
const librarySearchText = value => String(value ?? '').normalize('NFKC').toLowerCase().trim();

function localLibraryMatch(card, terms, getName) {
    const name = librarySearchText(getName(card));
    const author = librarySearchText(card.creator || card.data?.creator);
    const tags = Array.isArray(card.tags) ? card.tags : card.data?.tags;
    const searchable = name + ' ' + author + ' ' + librarySearchText(Array.isArray(tags) ? tags.join(' ') : '');
    return terms.every(term => searchable.includes(term));
}

function searchLocalLibraryCards(cards, query, getName, limit = 12) {
    const term = librarySearchText(query);
    if (!term) return { count:0, cards:[] };
    const exact = [], partial = [];
    let count = 0;
    const terms = term.split(/\s+/);
    for (const card of cards) {
        if (!card.avatar || !localLibraryMatch(card, terms, getName)) continue;
        count++;
        const bucket = librarySearchText(getName(card)).startsWith(term) ? exact : partial;
        if (bucket.length < limit) bucket.push(card);
    }
    return { count, cards:exact.concat(partial).slice(0, limit) };
}

const libraryCardName = card => CoreAPI.getCharacterName(card, card.name || card.avatar);

function renderLocalLibraryResults(all, query) {
    if (!librarySearchText(query)) return '';
    const hits = searchLocalLibraryCards(all, query, libraryCardName);
    const rows = hits.cards.map(card => {
        const creator = card.creator || card.data?.creator || '';
        return '<article class="cl-library-card" style="--collection-color:#8c7af0">'
            + '<button class="cl-library-card-main" data-action="open-local-card" data-id="' + text(card.avatar) + '">'
            + '<i class="fa-solid fa-id-card" aria-hidden="true"></i><span><strong>' + text(libraryCardName(card))
            + '</strong>' + (creator ? '<small>' + text(creator) + '</small>' : '') + '</span></button></article>';
    }).join('');
    return '<h3>' + text(clLocaleText('collection.local-search.cards', { count:hits.count })) + '</h3>'
        + '<div class="cl-library-shelves">' + (rows || '<div class="cl-library-empty">' + text(clLocaleText('collection.local-search.empty')) + '</div>') + '</div>'
        + (hits.count > hits.cards.length ? '<button class="glass-btn" data-action="open-local-results">'
            + text(clLocaleText('collection.local-search.show-all')) + '</button>' : '');
}

function render() {
    const all = chars();
    const favorites = all.filter(c => window.evaluateCollectionRule(c, { field: 'favorite', operator: 'is_true' })).length;
    const recent = all.filter(c => window.evaluateCollectionRule(c, { field: 'dateAdded', operator: 'in_the_last', value: '30' })).length;
    const manual = (window.playlistsGetAll?.() || []).slice();
    const orderIndex = new Map(manualOrder.map((id, index) => [id, index]));
    manual.sort((a, b) => Number(!!manualPins[b.uid]) - Number(!!manualPins[a.uid]) || (orderIndex.get(a.uid) ?? Infinity) - (orderIndex.get(b.uid) ?? Infinity));
    const avatars = new Set(all.map(c => c.avatar));
    const query = collectionQuery;
    const term = librarySearchText(query);
    const dynamic = collections.filter(c => librarySearchText(c.name).includes(term)).sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned));
    const visibleManual = manual.filter(c => librarySearchText(c.name).includes(term));
    const cards = dynamic.map(item => {
        let count;
        try { count = pendingSmart(item.rules) ? '—' : previewCollection(all, predicate(item), 0).count; } catch { return `<div class="cl-library-empty">${clLocaleMarkup("ui.invalid-rule-49967ed1", [(text(item.name))])}</div>`; }
        return shelf(item, 'dynamic', count);
    }).join('');
    root.querySelector('.cl-library-body').innerHTML = `<div class="cl-library-intro"><button data-cl-i18n-text="ui.discover-for-you" class="glass-btn" type="button" data-action="personal">Discover for You</button><button type="button" class="glass-btn" data-action="intelligence" data-cl-i18n="li.title">Library Intelligence</button><label data-cl-i18n-text="ui.open-my-library-at-startup"><input type="checkbox" data-role="startup" ${CoreAPI.getSetting('clStartMyLibrary') ? 'checked' : ''}> Open My Library at startup</label></div>
        <div class="cl-library-stats"><button data-action="all"><strong>${all.length}</strong><span data-cl-i18n-text="ui.characters">Characters</span></button><button data-action="favorites"><strong>${favorites}</strong><span data-cl-i18n-text="ui.favorites">Favorites</span></button><button data-action="recent"><strong>${recent}</strong><span data-cl-i18n-text="ui.added-in-30-days">Added in 30 days</span></button></div>
        <div class="cl-library-toolbar">${window.libraryQualityHasResults?.() ? '<button data-cl-i18n-title="ui.results-are-from-the-last-scan-and" data-cl-i18n-text="ui.last-quality-results" class="glass-btn" data-action="quality" title="Results are from the last scan and may be out of date">Last Quality results</button>' : ''}<button class="glass-btn" data-action="saved">${clLocaleMarkup("ui.saved-for-later-216ddedd", [(bookmarksError ? text(clLocaleText('collection.unavailable')) : bookmarks.length)])}</button><input data-cl-i18n-placeholder="collection.local-search.input" data-cl-i18n-aria-label="collection.local-search.input" aria-label="${text(clLocaleText('collection.local-search.input'))}" type="search" data-role="search" placeholder="${text(clLocaleText('collection.local-search.input'))}" value="${text(query)}"><button data-cl-i18n-text="ui.dynamic-collection" class="glass-btn" data-action="create">+ Dynamic collection</button><button data-cl-i18n-text="ui.manage-playlists-2" class="glass-btn" data-action="manage">Manage playlists</button></div>
        ${renderLocalLibraryResults(all, query)}
        <h3 data-cl-i18n-text="ui.dynamic-collections">Dynamic collections</h3><div class="cl-library-shelves">${cards || '<div data-cl-i18n-text="ui.no-collections-found-create-one-using-your" class="cl-library-empty">No collections found. Create one using your favorite filters.</div>'}</div>
        <h3 data-cl-i18n-text="ui.manual-collections">Manual collections <small data-cl-i18n-text="ui.playlists">Playlists</small></h3><div class="cl-library-shelves">${visibleManual.map(item => shelf(item, 'manual', (item.characters || []).filter(avatar => avatars.has(avatar)).length)).join('') || '<div data-cl-i18n-text="ui.no-playlists-found-create-a-playlist-to" class="cl-library-empty">No playlists found. Create a playlist to organize cards manually.</div>'}</div>`;
    root.querySelector('[data-role="search"]').addEventListener('input', e => {
        const position = e.target.selectionStart;
        collectionQuery = e.target.value;
        render();
        const replacement = root.querySelector('[data-role="search"]');
        replacement.focus(); replacement.setSelectionRange(position, position);
    });
    root.querySelector('[data-role="startup"]').addEventListener('change', e => CoreAPI.setSetting('clStartMyLibrary', e.target.checked));
}
function row(rule = { field: 'name', operator: 'contains', value: '' }) {
    const allowed = fields[rule.field] || fields.name;
    const field = fields[rule.field] ? rule.field : 'name';
    const op = allowed.includes(rule.operator) ? rule.operator : allowed[1];
    const smartOptions = smartCriteria.map(value=>[value,clLocaleText('li.facet.'+value)]);
    if (field==='intelligence' && rule.value && !smartCriteria.includes(rule.value)) smartOptions.push([rule.value,
        rule.value.startsWith('query:') ? clLocaleText('li.saved-query') : rule.value.split(':').slice(2).join(':')]);
    const choices = field === 'intelligence' ? smartOptions : field === 'providerLink' ? (CoreAPI.getAllProviders?.() || []).map(p => [p.id, p.name]) : field === 'playlist' ? (window.playlistsGetAll?.() || []).map(p => [p.uid, p.name]) : null;
    const type = ['before', 'after'].includes(op) ? 'date' : ['in_the_last', 'more_than', 'less_than'].includes(op) || (['tokens','textLength'].includes(field) && op === 'equals') ? 'number' : 'text';
    const chosen = rule.value || (field==='intelligence' ? smartCriteria[0] : '');
    const valueControl = choices && !noValue.has(op) ? '<select data-cl-i18n-aria-label="ui.value" data-rule="value" aria-label="Value">' + options([['',clLocaleText('collection.select')], ...choices], chosen) + '</select>' : '<input type="' + type + '" data-rule="value" data-cl-i18n-aria-label="ui.value" data-cl-i18n-placeholder="ui.value" aria-label="Value" placeholder="Value" value="' + text(rule.value || '') + '" ' + (noValue.has(op) ? 'disabled' : '') + '>';
    return `<div class="cl-rule"><select data-cl-i18n-aria-label="ui.field" data-rule="field" aria-label="Field">${options(Object.entries(fields).map(([k,v]) => [k,clLocaleText(v[0])]), field)}</select><select data-cl-i18n-aria-label="ui.condition" data-rule="operator" aria-label="Condition">${options(allowed.slice(1).map(o => [o, clLocaleText('collection.operator.' + o)]), op)}</select>${valueControl}<button data-cl-i18n-aria-label="ui.remove-rule" type="button" data-action="remove-rule" aria-label="Remove rule">×</button></div>`;
}
function formRules() {
    return Array.from(root.querySelectorAll('.cl-rule'), el => ({ field: el.querySelector('[data-rule="field"]').value, operator: el.querySelector('[data-rule="operator"]').value, value: el.querySelector('[data-rule="value"]').value }));
}
function preview() {
    const result = root.querySelector('[data-role="preview"]');
    if (!result) return;
    try {
        const mode = root.querySelector('[data-role="mode"]').value;
        const rules = formRules();
        const match = compileCollection(rules, mode, evaluateRule);
        if (pendingSmart(rules)) { result.textContent = clLocaleText('li.waiting-rule'); return; }
        const found = previewCollection(chars(), match, 5);
        result.textContent = clLocaleText("ui.matching-cards-4ace89d6", { p0: (found.count), p1: (found.preview.length ? ': ' + found.preview.map(c => c.name || c.data?.name || clLocaleText('collection.unnamed')).join(', ') : '') });
    } catch (error) { result.textContent = errorText(error); }
}
function showForm(item = null, draft = null) {
    editing = item?.id || null;
    editingSnapshot = item ? JSON.stringify(item) : null;
    const saved = item || draft || { name: '', mode: 'and', icon: icons[0], color: '#8c7af0', rules: [{ field: 'name', operator: 'contains', value: '' }] };
    root.querySelector('.cl-library-body').innerHTML = `<div class="cl-library-form"><button data-cl-i18n-text="ui.my-library-2" data-action="back">← My Library</button><h3>${text(item ? clLocaleText('collection.edit-title') : clLocaleText('collection.new-title'))}</h3><label data-cl-i18n-text="ui.name">Name<input data-role="name" maxlength="100" value="${text(saved.name)}"></label><div class="cl-library-form-row"><label data-cl-i18n-text="ui.icon">Icon<select data-role="icon">${options(icons.map(x => [x,x.slice(3).replaceAll('-', ' ')]), saved.icon)}</select></label><label data-cl-i18n-text="ui.color">Color<input type="color" data-role="color" value="${/^#[0-9a-f]{6}$/i.test(saved.color || '') ? saved.color : '#8c7af0'}"></label><label data-cl-i18n-text="ui.match">Match<select data-role="mode">${options([['and',clLocaleText('collection.all-rules')],['or',clLocaleText('collection.any-rule')]], saved.mode)}</select></label></div><p data-cl-i18n-text="ui.local-st-tags-are-separate-from-card">Local ST tags are separate from card tags and require a connected host.</p><label data-cl-i18n-text="ui.use-existing-filter-preset">Use existing filter preset<select data-role="preset"><option data-cl-i18n-text="ui.choose-preset" value="">Choose preset…</option></select></label><div data-role="rules">${saved.rules.map(row).join('')}</div><button data-cl-i18n-text="ui.add-rule" data-action="add-rule">+ Add rule</button><p class="cl-library-preview" data-role="preview" aria-live="polite"></p><button data-cl-i18n-text="ui.save-collection" class="action-btn primary" data-action="save">Save collection</button></div>`;
    const updatePreview = () => {
        preview();
        const values = smartValues(formRules());
        if (values.length) void refreshIntelligenceRules(values).catch(()=>{});
    };
    root.querySelector('.cl-library-form').addEventListener('input', updatePreview);
    root.querySelector('.cl-library-form').addEventListener('change', e => {
        const ruleEl = e.target.closest('.cl-rule');
        if (ruleEl && e.target.dataset.rule === 'field') ruleEl.outerHTML = row({ field: e.target.value });
        if (ruleEl && e.target.dataset.rule === 'operator') { const current = { field: ruleEl.querySelector('[data-rule="field"]').value, operator: e.target.value, value: ruleEl.querySelector('[data-rule="value"]').value }; ruleEl.outerHTML = row(current); }
        updatePreview();
    });
    window.getCollectionFilterPresets?.().then(presets => {
        const select = root.querySelector('[data-role="preset"]');
        if (!select) return;
        select.innerHTML = options([['',clLocaleText('ui.choose-preset')], ...presets.map(p => [p.uid,p.name])], '');
        select.addEventListener('change', () => {
            const preset = presets.find(p => p.uid === select.value);
            if (!preset) return;
            try {
                compileCollection(preset.rules, 'and', evaluateRule);
                root.querySelector('[data-role="rules"]').innerHTML = preset.rules.map(row).join('');
                root.querySelector('[data-role="mode"]').value = 'and'; preview();
            } catch { notice(new Error('This preset contains unsupported or chat-related rules')); }
        });
    }).catch(notice);
    updatePreview();
}

export async function openIntelligenceCollection(value,name) {
    if (!root || !window.getLibraryAnalysisContext?.()?.scope) throw new Error(clLocaleText('li.profile-unavailable'));
    reveal();
    showForm(null,{ name:String(name || '').slice(0,100), mode:'and', icon:icons[0], color:'#8c7af0',
        rules:[{field:'intelligence',operator:'equals',value}] });
}

async function openIntelligence() {
    const { showLibraryIntelligence } = await import('./library-intelligence.js');
    const openRule = async (value,name) => {
        await refreshIntelligenceRules([value]);
        if (!collectionCoverage(value)) throw new Error(clLocaleText('li.waiting-rule'));
        close();
        window.closeSmartSearch?.();
        window.openCollectionFilter(predicate({mode:'and',rules:[{field:'intelligence',operator:'equals',value}]}),name);
    };
    showLibraryIntelligence(root.querySelector('.cl-library-body'),{
        back:refresh,openRule,
        openAll:()=>{close();window.closeSmartSearch?.();window.openCollectionFilter(()=>true,clLocaleText('ui.all-characters-25aed6a4'));},
        create:openIntelligenceCollection,
        quality:async()=>{close();(await import('./library-quality.js')).openModal();},
        duplicates:async()=>{close();await (await import('./duplicate-manager.js')).openDuplicateManager();},
        cleanup:async()=>{close();(await import('./library-cleanup.js')).openLibraryCleanup();},
        search:()=>{
            close();
            const toggle=document.getElementById('smartSearchToggle');
            if (toggle?.getAttribute('aria-expanded')!=='true') toggle?.click();
            else document.querySelector('#smartSearchPanel input[type=search]')?.focus();
        },
        bulk:async()=>{
            const {queryIntelligence}=await import('./intelligence-index.js');
            const {intelligenceCards}=await import('./intelligence-catalog.js');
            const [[,avatars]]=await queryIntelligence('collections',['no-summary'],intelligenceCards(),{now:Date.now()});
            close();
            await (await import('./smart-summary-bulk.js')).openBulkSummary({avatars});
        },
        openCard:async avatar=>{
            const char=chars().find(card=>card.avatar===avatar);
            if (!char) throw new Error(clLocaleText('ui.character-not-found'));
            close(); await (await import('./library-quality.js')).openLocalCharacterCard(char);
        },
        openAvatars:(avatars,name)=>{const set=new Set(avatars);close();window.closeSmartSearch?.();window.openCollectionFilter(card=>set.has(card.avatar),name);},
    });
}
async function mutate(fn) { await storage().change(fn); await refresh(); }
async function action(button) {
    const what = button.dataset.action;
    const item = collections.find(x => x.id === button.dataset.id);
    if (what === 'close') return close();
    if (what === 'reload' || what === 'back') {
        const restore = button.closest('.cl-library-saved') ? 'saved' : 'create';
        await refresh();
        root.querySelector('[data-action="' + restore + '"]')?.focus();
        return;
    }
    if (what === 'open-local-card') {
        const card = chars().find(candidate => candidate.avatar === button.dataset.id);
        if (!card) throw new Error(clLocaleText('ui.character-not-found'));
        const {openLocalCharacterCard} = await import('./library-quality.js');
        close();
        try { await openLocalCharacterCard(card); }
        catch (error) { reveal(); throw error; }
        return;
    }
    if (what === 'open-local-results') {
        const query = collectionQuery.trim();
        const terms = librarySearchText(query).split(/\s+/);
        close();
        return window.openCollectionFilter(card => localLibraryMatch(card, terms, libraryCardName), query);
    }
    if (what === 'intelligence') return openIntelligence();
    if (what === 'quality') { close(); return window.openLibraryQualityResults?.(); }
    if (what === 'saved') {
        await showSaved();
        root.querySelector('.cl-library-saved [data-action="back"]')?.focus();
        return;
    }
    if (what === 'remove-saved' || what === 'import-saved') {
        const saved = bookmarks.find(x => x.provider === button.dataset.provider && x.id === button.dataset.id);
        if (!saved) throw new Error('Saved item no longer exists');
        if (what === 'remove-saved') { await toggleBookmark(saved, false); return showSaved(); }
        close(); return window.openSavedImport(saved);
    }
    if (what === 'personal') { close(); return window.openPersonalDiscovery?.(); }
    if (what === 'manage') { close(); return window.openPlaylistManager?.(); }
    if (what === 'create') return showForm();
    if (what === 'edit' && item) return showForm(item);
    if (what === 'add-rule') { root.querySelector('[data-role="rules"]').insertAdjacentHTML('beforeend', row()); return preview(); }
    if (what === 'remove-rule') { button.closest('.cl-rule').remove(); return preview(); }
    if (what === 'save') {
        const name = root.querySelector('[data-role="name"]').value.trim();
        if (!name) throw new Error('Enter a collection name');
        const mode = root.querySelector('[data-role="mode"]').value;
        const rules = formRules();
        compileCollection(rules, mode, evaluateRule);
        if (smartValues(rules).length && !window.getLibraryAnalysisContext?.()?.scope) throw new Error(clLocaleText('li.profile-unavailable'));
        const icon = root.querySelector('[data-role="icon"]').value;
        const color = root.querySelector('[data-role="color"]').value;
        await mutate(items => {
            if (editing) {
                const existing = items.find(x => x.id === editing);
                if (!existing) throw new Error('Collection no longer exists');
                if (JSON.stringify(existing) !== editingSnapshot) throw new Error('Collection changed in another session; reopen it before editing');
                Object.assign(existing, { name, mode, rules, icon, color });
            } else items.push({ id: crypto.randomUUID(), name, mode, rules, icon, color, pinned: false });
        });
        if (editing && window.getActiveCollectionId?.() === editing) { const updated = collections.find(x => x.id === editing); if (updated) window.setCollectionFilter(predicate(updated), updated.name, updated.id); }
        editing = null; editingSnapshot = null; return;
    }
    if (what === 'delete' && item) {
        if (!await CoreAPI.showConfirm({ title: clLocaleText("ui.delete-collection-77fdce4f"), message: clLocaleText("ui.delete-characters-will-not-be-deleted-8994dde3", { p0: (item.name) }), confirmLabel: clLocaleText("ui.delete"), danger: true })) return;
        await mutate(items => { const index = items.findIndex(x => x.id === item.id); if (index < 0) throw new Error('Collection no longer exists'); if (JSON.stringify(items[index]) !== JSON.stringify(item)) throw new Error('Collection changed in another session; reopen before deleting'); items.splice(index, 1); });
        if (window.getActiveCollectionId?.() === item.id) window.clearCollectionFilter();
        return;
    }
    if (['pin-manual', 'up-manual', 'down-manual'].includes(what)) {
        const uid = button.dataset.id;
        const playlists = window.playlistsGetAll?.() || [];
        if (!playlists.some(p => p.uid === uid)) throw new Error('Playlist no longer exists');
        return mutate((_items, doc) => {
            const ids = [...(doc.manualOrder || [])];
            for (const p of playlists) if (!ids.includes(p.uid)) ids.push(p.uid);
            if (what === 'pin-manual') {
                doc.manualPins ||= {};
                doc.manualPins[uid] = !doc.manualPins[uid];
            } else {
                const index = ids.indexOf(uid), next = index + (what === 'up-manual' ? -1 : 1);
                if (next >= 0 && next < ids.length) [ids[index], ids[next]] = [ids[next], ids[index]];
            }
            doc.manualOrder = ids;
        });
    }
    if (['pin', 'up', 'down'].includes(what) && item) return mutate(items => {
        const index = items.findIndex(x => x.id === item.id);
        if (index < 0) throw new Error('Collection no longer exists');
        if (what === 'pin') items[index].pinned = !items[index].pinned;
        else { const next = index + (what === 'up' ? -1 : 1); if (next >= 0 && next < items.length) [items[index], items[next]] = [items[next], items[index]]; }
    });
    if (what === 'all') { close(); return window.openCollectionFilter(() => true, clLocaleText('ui.all-characters-25aed6a4')); }
    if (what === 'favorites' || what === 'recent') { const rule = what === 'favorites' ? { field:'favorite',operator:'is_true' } : { field:'dateAdded',operator:'in_the_last',value:'30' }; close(); return window.openCollectionFilter(compileCollection([rule], 'and', window.evaluateCollectionRule), what === 'favorites' ? clLocaleText('ui.favorites') : clLocaleText('ui.recently-added-2a4fab7e')); }
    if (what === 'open-dynamic' && item) {
        const values=smartValues(item.rules);
        if (values.length) {
            await refreshIntelligenceRules(values);
            if (pendingSmart(item.rules)) throw new Error(clLocaleText('li.waiting-rule'));
            window.closeSmartSearch?.();
        }
        close(); return window.openCollectionFilter(predicate(item), item.name, item.id);
    }
    if (what === 'open-manual') { const playlist = window.playlistsGetPlaylist?.(button.dataset.id); if (!playlist) throw new Error('Playlist no longer exists'); close(); return window.openPlaylistCollection(playlist.uid); }
}
export async function openMyLibrary() {
    if (!root) return;
    reveal();
    await refresh();
}
export async function openSavedForLater() {
    if (!root) return;
    reveal();
    try { await showSaved(); }
    catch (error) { notice(error); await refresh(); }
}
export function init() {
    if (root) return;
    initBookmarks();
    window.clAttachBookmarkPreview = attachBookmarkPreview;
    document.head.insertAdjacentHTML('beforeend', `<link rel="stylesheet" href="${new URL('./my-library.css', import.meta.url).href}"><link rel="stylesheet" href="${new URL('./library-intelligence.css', import.meta.url).href}">`);
    root = document.createElement('div'); root.id = 'myLibraryOverlay'; root.className = 'modal-overlay hidden';
    root.innerHTML = `<section class="cl-library-modal" role="dialog" aria-modal="true" aria-labelledby="myLibraryTitle"><header><h2 data-cl-i18n-text="ui.my-library" id="myLibraryTitle">My Library</h2><button data-cl-i18n-aria-label="ui.close" data-action="close" aria-label="Close">×</button></header><div class="cl-library-body"></div></section>`;
    document.body.append(root);
    root.addEventListener('click', e => { if (e.target === root) return close(); const button = e.target.closest('[data-action]'); if (button) Promise.resolve(action(button)).catch(notice); });
    document.getElementById('myLibraryBtn')?.addEventListener('click', openMyLibrary);
    window.registerOverlay?.({ id:root.id, tier:7, close });
    document.addEventListener('cl-tag-references-change', async () => {
        try {
            const active = window.getActiveCollectionId?.();
            if (active) {
                const data = await storage().read();
                const current = data.collections.find(item => item.id === active);
                if (current && window.getActiveCollectionId?.() === active) {
                    window.setCollectionFilter(predicate(current), current.name, current.id);
                }
            }
            if (!root.classList.contains('hidden') && !root.querySelector('.cl-library-form')) await refresh();
        } catch (error) { notice(error); }
    });
    document.addEventListener('cl-source-presence-changed', () => {
        if (!root.classList.contains('hidden') && root.querySelector('.cl-library-saved')) renderSaved();
    });
    document.addEventListener('cl-library-change', event => {
        if (root.classList.contains('hidden') || !root.querySelector('.cl-library-toolbar')) return;
        if (event.detail.changes.some(change => !['updated', 'unavailable'].includes(change.type))) render();
    });
    document.addEventListener('cl-intelligence-rules', () => {
        const active=collections.find(item=>item.id===window.getActiveCollectionId?.());
        if (active && smartValues(active.rules).length) window.setCollectionFilter(predicate(active),active.name,active.id);
        if (root.classList.contains('hidden')) return;
        if (root.querySelector('.cl-library-form')) preview();
        else if (root.querySelector('.cl-library-toolbar')) render();
    });
    const start = () => { if (CoreAPI.getSetting('clStartMyLibrary')) openMyLibrary(); };
    if (window.clLibraryReady) start(); else window.addEventListener('cl-library-ready', start, { once: true });
}
export default { init };
function localBookmarks() {
    const found = new Set();
    if (window.ProviderRegistry?.probeLibrarySource) {
        for (const item of bookmarks) {
            const link = item.provider === 'chartavern' ? { fullPath:item.id } : { id:item.id };
            if (window.ProviderRegistry.probeLibrarySource(item.provider, link)?.state === 'confirmed') {
                found.add(item.provider + '\0' + item.id);
            }
        }
        return found;
    }
    for (const c of chars()) for (const source of ['spicychat', 'chartavern', 'botbooru']) {
        const link = window.ProviderRegistry?.getProvider(source)?.getLinkInfo(c);
        if (!link) continue;
        try { const item = makeBookmark(source, source === 'chartavern' ? link.fullPath : link.id, '', ''); found.add(item.provider + '\0' + item.id); } catch { /* unknown legacy format */ }
    }
    return found;
}
async function showSaved() {
    bookmarks = await loadBookmarks();
    renderSaved();
}
function renderSaved() {
    const local = localBookmarks();
    const term = savedQuery.trim().toLowerCase();
    const visible = bookmarks.filter(x => (!savedProvider || x.provider === savedProvider) && (!term || (x.name + ' ' + x.author).toLowerCase().includes(term)));
    root.querySelector('.cl-library-body').innerHTML = `<div class="cl-library-saved"><button data-cl-i18n-text="ui.my-library-2" data-action="back">← My Library</button><h3 data-cl-i18n-text="ui.saved-for-later">Saved for Later</h3><p data-cl-i18n-text="ui.saved-locally-opening-this-list-does-not">Saved locally. Opening this list does not contact catalogs.</p><div class="cl-library-toolbar"><input data-cl-i18n-placeholder="ui.search-name-or-author" data-cl-i18n-aria-label="ui.search-name-or-author" aria-label="Search name or author" type="search" data-role="saved-search" placeholder="Search name or author" value="${text(savedQuery)}"><select data-cl-i18n-aria-label="ui.filter-by-source" data-role="saved-provider" aria-label="Filter by source">${options([['',clLocaleText('collection.all-sources')],['spicychat','SpicyChat'],['chartavern','CharacterTavern'],['botbooru','Botbooru']], savedProvider)}</select></div><div class="cl-library-saved-list">${visible.map(item => `<article><div><strong>${text(item.name || clLocaleText('collection.unnamed'))}</strong><small>${text(item.author || clLocaleText('collection.unknown-author'))} · ${text(providerName(item.provider))} · ${text(new Date(item.addedAt).toLocaleDateString(document.documentElement.lang))} ${local.has(item.provider + '\0' + item.id) ? ' · ' + text(clLocaleText('ui.in-library')) : ''}</small></div><div><a data-cl-i18n-text="ui.source" href="${text(item.url)}" target="_blank" rel="noopener noreferrer">Source</a> <button data-cl-i18n-text="ui.preview-import" data-action="import-saved" data-provider="${text(item.provider)}" data-id="${text(item.id)}">Preview &amp; import</button> <button data-cl-i18n-text="ui.remove" data-action="remove-saved" data-provider="${text(item.provider)}" data-id="${text(item.id)}">Remove</button></div></article>`).join('') || '<div data-cl-i18n-text="ui.no-saved-cards-match-save-a-card" class="cl-library-empty">No saved cards match. Save a card from a supported online catalog.</div>'}</div></div>`;
    root.querySelector('[data-role="saved-search"]').addEventListener('input', e => { savedQuery = e.target.value; const pos = e.target.selectionStart; renderSaved(); const input = root.querySelector('[data-role="saved-search"]'); input?.focus(); input?.setSelectionRange(pos,pos); });
    root.querySelector('[data-role="saved-provider"]').addEventListener('change', e => { savedProvider = e.target.value; renderSaved(); });
}
