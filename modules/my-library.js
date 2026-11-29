import CoreAPI from './core-api.js';
import { compileCollection, previewCollection } from './collection-rules.js';
import { createCollectionStorage } from './collection-storage.js';
import { evaluateLocalTag } from './collection-local-tags.js';
import { initBookmarks, loadBookmarks, toggleBookmark, providerName, attachBookmarkPreview, makeBookmark } from './saved-for-later.js';

const storage = createCollectionStorage(CoreAPI);
const esc = CoreAPI.escapeHtml;
const fields = {
    name: ['Name', 'contains', 'not_contains', 'equals', 'starts_with', 'is_empty', 'is_not_empty'],
    listingName: ['Listing name', 'contains', 'not_contains', 'equals', 'starts_with', 'is_empty', 'is_not_empty'],
    creator: ['Author', 'contains', 'not_contains', 'equals', 'starts_with', 'is_empty', 'is_not_empty'],
    creatorNotes: ['Creator notes', 'contains', 'not_contains', 'is_empty', 'is_not_empty'],
    version: ['Version', 'contains', 'is_empty', 'is_not_empty'],
    tags: ['Card tag', 'includes', 'excludes'],
    localTags: ['Local ST tag (connected host)', 'includes', 'excludes'],
    favorite: ['Favorite', 'is_true', 'is_false'],
    providerLink: ['Source link', 'is_linked', 'is_not_linked', 'linked_to', 'not_linked_to'],
    dateAdded: ['Date added', 'before', 'after', 'in_the_last'],
    dateCreated: ['Date created', 'before', 'after', 'in_the_last'],
    playlist: ['Playlist ID', 'in', 'not_in', 'in_any', 'not_in_any'],
    nameOverride: ['Name override', 'has_override', 'no_override', 'set_to_card', 'set_to_listing'],
    tokens: ['Estimated tokens', 'more_than', 'less_than', 'equals'],
    textLength: ['Text length (loaded cards)', 'more_than', 'less_than', 'equals'],
};
const noValue = new Set(['is_empty', 'is_not_empty', 'is_true', 'is_false', 'is_linked', 'is_not_linked', 'in_any', 'not_in_any', 'has_override', 'no_override', 'set_to_card', 'set_to_listing']);
const labels = { is_true: 'is favorite', is_false: 'is not favorite', is_linked: 'is linked', is_not_linked: 'is not linked', linked_to: 'linked to', not_linked_to: 'not linked to', includes: 'includes', excludes: 'excludes', not_contains: 'does not contain', is_empty: 'is empty', is_not_empty: 'is not empty', in_the_last: 'in the last (days)', more_than: 'greater than', less_than: 'less than', starts_with: 'starts with' };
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
const evaluateRule = (character, rule) => rule.field === 'localTags' ? evaluateLocalTag(CoreAPI.getSTContext(), character, rule) : window.evaluateCollectionRule(character, rule);
const predicate = item => compileCollection(item.rules, item.mode, evaluateRule);
const text = value => esc(String(value ?? ''));
function close() { root?.classList.add('hidden'); }
function notice(error) { CoreAPI.showToast(error?.message || String(error), 'error', 6000); }
function options(values, chosen) { return values.map(([value, label]) => `<option value="${text(value)}"${value === chosen ? ' selected' : ''}>${text(label)}</option>`).join(''); }

async function refresh() {
    const generation = ++renderGeneration;
    try {
        const [data, , saved] = await Promise.all([storage.read(), window.playlistsLoadPlaylists?.(), loadBookmarks().then(items => { bookmarksError = null; return items; }).catch(error => { bookmarksError = error; return []; })]);
        if (generation !== renderGeneration) return;
        collections = data.collections;
        bookmarks = saved;
        manualOrder = data.manualOrder || []; manualPins = data.manualPins || {};
        render();
    } catch (error) {
        if (generation !== renderGeneration) return;
        root.querySelector('.cl-library-body').innerHTML = `<div class="cl-library-empty" role="alert">Could not load collections: ${text(error.message)}. No data was changed. <button data-action="reload">Retry</button> <button data-action="saved">Open Saved for Later</button></div>`;
    }
}
function shelf(item, kind, count) {
    const icon = kind === 'manual' && /^(?:fa-solid|fa-regular|fa-brands) fa-[a-z0-9-]+$/.test(item.icon || '') ? item.icon : 'fa-solid ' + (icons.includes(item.icon) ? item.icon : kind === 'manual' ? 'fa-folder' : 'fa-wand-magic-sparkles');
    const color = /^#[0-9a-f]{6}$/i.test(item.color || '') ? item.color : '#8c7af0';
    return `<article class="cl-library-card" style="--collection-color:${color}"><button class="cl-library-card-main" data-action="open-${kind}" data-id="${text(item.uid || item.id)}"><i class="${icon}"></i><span><strong>${text(item.name)}</strong><small>${kind === 'manual' ? 'Manual · Playlist' : 'Dynamic'} · ${count} cards</small></span></button>${kind === 'dynamic' ? `<div class="cl-library-card-actions"><button data-action="pin" data-id="${text(item.id)}" title="${item.pinned ? 'Unpin' : 'Pin'}" aria-label="${item.pinned ? 'Unpin' : 'Pin'}">${item.pinned ? '★' : '☆'}</button><button data-action="up" data-id="${text(item.id)}" title="Move up" aria-label="Move up">↑</button><button data-action="down" data-id="${text(item.id)}" title="Move down" aria-label="Move down">↓</button><button data-action="edit" data-id="${text(item.id)}" title="Edit" aria-label="Edit">✎</button><button data-action="delete" data-id="${text(item.id)}" title="Delete" aria-label="Delete">×</button></div>` : `<div class="cl-library-card-actions"><button data-action="pin-manual" data-id="${text(item.uid)}" aria-label="${manualPins[item.uid] ? 'Unpin' : 'Pin'}">${manualPins[item.uid] ? '★' : '☆'}</button><button data-action="up-manual" data-id="${text(item.uid)}" aria-label="Move up">↑</button><button data-action="down-manual" data-id="${text(item.uid)}" aria-label="Move down">↓</button></div>`}</article>`;
}
function render() {
    const all = chars();
    const favorites = all.filter(c => window.evaluateCollectionRule(c, { field: 'favorite', operator: 'is_true' })).length;
    const recent = all.filter(c => window.evaluateCollectionRule(c, { field: 'dateAdded', operator: 'in_the_last', value: '30' })).length;
    const manual = (window.playlistsGetAll?.() || []).slice();
    const orderIndex = new Map(manualOrder.map((id, index) => [id, index]));
    manual.sort((a, b) => Number(!!manualPins[b.uid]) - Number(!!manualPins[a.uid]) || (orderIndex.get(a.uid) ?? Infinity) - (orderIndex.get(b.uid) ?? Infinity));
    const avatars = new Set(all.map(c => c.avatar));
    const query = root.querySelector('[data-role="search"]')?.value || '';
    const term = query.trim().toLowerCase();
    const dynamic = collections.filter(c => c.name.toLowerCase().includes(term)).sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned));
    const visibleManual = manual.filter(c => c.name.toLowerCase().includes(term));
    const cards = dynamic.map(item => {
        let count = 0;
        try { count = previewCollection(all, predicate(item), 0).count; } catch { return `<div class="cl-library-empty">${text(item.name)}: invalid rule</div>`; }
        return shelf(item, 'dynamic', count);
    }).join('');
    root.querySelector('.cl-library-body').innerHTML = `<div class="cl-library-intro"><div><h3>Your characters, your way</h3><p>Browse playlists and collections that update as your library changes.</p><button class="glass-btn" type="button" data-action="personal">Discover for You</button></div><label><input type="checkbox" data-role="startup" ${CoreAPI.getSetting('clStartMyLibrary') ? 'checked' : ''}> Open My Library at startup</label></div>
        <div class="cl-library-stats"><button data-action="all"><strong>${all.length}</strong><span>Characters</span></button><button data-action="favorites"><strong>${favorites}</strong><span>Favorites</span></button><button data-action="recent"><strong>${recent}</strong><span>Added in 30 days</span></button></div>
        <div class="cl-library-toolbar">${window.libraryQualityHasResults?.() ? '<button class="glass-btn" data-action="quality" title="Results are from the last scan and may be out of date">Last Quality results</button>' : ''}<button class="glass-btn" data-action="saved">Saved for Later · ${bookmarksError ? 'unavailable' : bookmarks.length}</button><input type="search" data-role="search" placeholder="Search collections" value="${text(query)}"><button class="glass-btn" data-action="create">+ Dynamic collection</button><button class="glass-btn" data-action="manage">Manage playlists</button></div>
        <h3>Dynamic collections</h3><div class="cl-library-shelves">${cards || '<div class="cl-library-empty">No collections found. Create one using your favorite filters.</div>'}</div>
        <h3>Manual collections <small>Playlists</small></h3><div class="cl-library-shelves">${visibleManual.map(item => shelf(item, 'manual', (item.characters || []).filter(avatar => avatars.has(avatar)).length)).join('') || '<div class="cl-library-empty">No playlists found. Create a playlist to organize cards manually.</div>'}</div>`;
    root.querySelector('[data-role="search"]').addEventListener('input', e => {
        const position = e.target.selectionStart;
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
    const choices = field === 'providerLink' ? (CoreAPI.getAllProviders?.() || []).map(p => [p.id, p.name]) : field === 'playlist' ? (window.playlistsGetAll?.() || []).map(p => [p.uid, p.name]) : null;
    const type = ['before', 'after'].includes(op) ? 'date' : ['in_the_last', 'more_than', 'less_than'].includes(op) || (['tokens','textLength'].includes(field) && op === 'equals') ? 'number' : 'text';
    const valueControl = choices && !noValue.has(op) ? '<select data-rule="value" aria-label="Value">' + options([['','Select…'], ...choices], rule.value || '') + '</select>' : '<input type="' + type + '" data-rule="value" aria-label="Value" placeholder="Value" value="' + text(rule.value || '') + '" ' + (noValue.has(op) ? 'disabled' : '') + '>';
    return `<div class="cl-rule"><select data-rule="field" aria-label="Field">${options(Object.entries(fields).map(([k,v]) => [k,v[0]]), field)}</select><select data-rule="operator" aria-label="Condition">${options(allowed.slice(1).map(o => [o, labels[o] || o.replaceAll('_', ' ')]), op)}</select>${valueControl}<button type="button" data-action="remove-rule" aria-label="Remove rule">×</button></div>`;
}
function formRules() {
    return Array.from(root.querySelectorAll('.cl-rule'), el => ({ field: el.querySelector('[data-rule="field"]').value, operator: el.querySelector('[data-rule="operator"]').value, value: el.querySelector('[data-rule="value"]').value }));
}
function preview() {
    const result = root.querySelector('[data-role="preview"]');
    if (!result) return;
    try {
        const mode = root.querySelector('[data-role="mode"]').value;
        const match = compileCollection(formRules(), mode, evaluateRule);
        const found = previewCollection(chars(), match, 5);
        result.textContent = `${found.count} matching cards${found.preview.length ? ': ' + found.preview.map(c => c.name || c.data?.name || 'Unnamed').join(', ') : ''}`;
    } catch (error) { result.textContent = error.message; }
}
function showForm(item = null) {
    editing = item?.id || null;
    editingSnapshot = item ? JSON.stringify(item) : null;
    const saved = item || { name: '', mode: 'and', icon: icons[0], color: '#8c7af0', rules: [{ field: 'name', operator: 'contains', value: '' }] };
    root.querySelector('.cl-library-body').innerHTML = `<div class="cl-library-form"><button data-action="back">← My Library</button><h3>${item ? 'Edit' : 'New'} dynamic collection</h3><label>Name<input data-role="name" maxlength="100" value="${text(saved.name)}"></label><div class="cl-library-form-row"><label>Icon<select data-role="icon">${options(icons.map(x => [x,x.slice(3).replaceAll('-', ' ')]), saved.icon)}</select></label><label>Color<input type="color" data-role="color" value="${/^#[0-9a-f]{6}$/i.test(saved.color || '') ? saved.color : '#8c7af0'}"></label><label>Match<select data-role="mode">${options([['and','All rules (AND)'],['or','Any rule (OR)']], saved.mode)}</select></label></div><p>Local ST tags are separate from card tags and require a connected host.</p><label>Use existing filter preset<select data-role="preset"><option value="">Choose preset…</option></select></label><div data-role="rules">${saved.rules.map(row).join('')}</div><button data-action="add-rule">+ Add rule</button><p class="cl-library-preview" data-role="preview" aria-live="polite"></p><button class="glass-btn" data-action="save">Save collection</button></div>`;
    root.querySelector('.cl-library-form').addEventListener('input', preview);
    root.querySelector('.cl-library-form').addEventListener('change', e => {
        const ruleEl = e.target.closest('.cl-rule');
        if (ruleEl && e.target.dataset.rule === 'field') ruleEl.outerHTML = row({ field: e.target.value });
        if (ruleEl && e.target.dataset.rule === 'operator') { const current = { field: ruleEl.querySelector('[data-rule="field"]').value, operator: e.target.value, value: ruleEl.querySelector('[data-rule="value"]').value }; ruleEl.outerHTML = row(current); }
        preview();
    });
    window.getCollectionFilterPresets?.().then(presets => {
        const select = root.querySelector('[data-role="preset"]');
        if (!select) return;
        select.innerHTML = options([['','Choose preset…'], ...presets.map(p => [p.uid,p.name])], '');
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
    preview();
}
async function mutate(fn) { await storage.change(fn); await refresh(); }
async function action(button) {
    const what = button.dataset.action;
    const item = collections.find(x => x.id === button.dataset.id);
    if (what === 'close') return close();
    if (what === 'reload' || what === 'back') return refresh();
    if (what === 'quality') { close(); return window.openLibraryQualityResults?.(); }
    if (what === 'saved') return showSaved();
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
        if (!await CoreAPI.showConfirm({ title: 'Delete collection?', message: `Delete “${item.name}”? Characters will not be deleted.`, confirmLabel: 'Delete', danger: true })) return;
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
    if (what === 'all') { close(); return window.openCollectionFilter(() => true, 'All characters'); }
    if (what === 'favorites' || what === 'recent') { const rule = what === 'favorites' ? { field:'favorite',operator:'is_true' } : { field:'dateAdded',operator:'in_the_last',value:'30' }; close(); return window.openCollectionFilter(compileCollection([rule], 'and', window.evaluateCollectionRule), what === 'favorites' ? 'Favorites' : 'Recently added'); }
    if (what === 'open-dynamic' && item) { close(); return window.openCollectionFilter(predicate(item), item.name, item.id); }
    if (what === 'open-manual') { const playlist = window.playlistsGetPlaylist?.(button.dataset.id); if (!playlist) throw new Error('Playlist no longer exists'); close(); return window.openPlaylistCollection(playlist.uid); }
}
export async function openMyLibrary() {
    if (!root) return;
    root.classList.remove('hidden');
    await refresh();
}
export async function openSavedForLater() {
    if (!root) return;
    root.classList.remove('hidden');
    try { await showSaved(); }
    catch (error) { notice(error); await refresh(); }
}
export function init() {
    if (root) return;
    initBookmarks();
    window.clAttachBookmarkPreview = attachBookmarkPreview;
    document.head.insertAdjacentHTML('beforeend', `<link rel="stylesheet" href="${new URL('./my-library.css', import.meta.url).href}">`);
    root = document.createElement('div'); root.id = 'myLibraryOverlay'; root.className = 'modal-overlay hidden';
    root.innerHTML = `<section class="cl-library-modal" role="dialog" aria-modal="true" aria-labelledby="myLibraryTitle"><header><div><span>CHARACTER LIBRARY</span><h2 id="myLibraryTitle">My Library</h2></div><button data-action="close" aria-label="Close">×</button></header><div class="cl-library-body"></div></section>`;
    document.body.append(root);
    root.addEventListener('click', e => { if (e.target === root) return close(); const button = e.target.closest('[data-action]'); if (button) Promise.resolve(action(button)).catch(notice); });
    document.getElementById('myLibraryBtn')?.addEventListener('click', openMyLibrary);
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !root.classList.contains('hidden')) close(); });
    document.addEventListener('cl-source-presence-changed', () => {
        if (!root.classList.contains('hidden') && root.querySelector('.cl-library-saved')) renderSaved();
    });
    const start = () => { if (CoreAPI.getSetting('clStartMyLibrary')) openMyLibrary(); };
    if (window.clLibraryReady) start(); else window.addEventListener('cl-library-ready', start, { once: true });
}
export default { init };
function localBookmarks() {
    const found = new Set();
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
    root.querySelector('.cl-library-body').innerHTML = `<div class="cl-library-saved"><button data-action="back">← My Library</button><h3>Saved for Later</h3><p>Saved locally. Opening this list does not contact catalogs.</p><div class="cl-library-toolbar"><input type="search" data-role="saved-search" placeholder="Search name or author" value="${text(savedQuery)}"><select data-role="saved-provider" aria-label="Filter by source">${options([['','All sources'],['spicychat','SpicyChat'],['chartavern','CharacterTavern'],['botbooru','Botbooru']], savedProvider)}</select></div><div class="cl-library-saved-list">${visible.map(item => `<article><div><strong>${text(item.name || 'Unnamed')}</strong><small>${text(item.author || 'Unknown author')} · ${text(providerName(item.provider))} · ${text(new Date(item.addedAt).toLocaleDateString())} ${local.has(item.provider + '\0' + item.id) ? ' · In library' : ''}</small></div><div><a href="${text(item.url)}" target="_blank" rel="noopener noreferrer">Source</a> <button data-action="import-saved" data-provider="${text(item.provider)}" data-id="${text(item.id)}">Preview &amp; import</button> <button data-action="remove-saved" data-provider="${text(item.provider)}" data-id="${text(item.id)}">Remove</button></div></article>`).join('') || '<div class="cl-library-empty">No saved cards match. Save a card from a supported online catalog.</div>'}</div></div>`;
    root.querySelector('[data-role="saved-search"]').addEventListener('input', e => { savedQuery = e.target.value; const pos = e.target.selectionStart; renderSaved(); const input = root.querySelector('[data-role="saved-search"]'); input?.focus(); input?.setSelectionRange(pos,pos); });
    root.querySelector('[data-role="saved-provider"]').addEventListener('change', e => { savedProvider = e.target.value; renderSaved(); });
}
