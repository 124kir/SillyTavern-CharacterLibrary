import { t as clLocaleText } from './i18n.js';
import CoreAPI from './core-api.js';
import { createSafeProfileFile } from './profile-cas-store.js';

const FILE = '_cl_saved_for_later.json';
const names = { spicychat: 'SpicyChat', chartavern: 'CharacterTavern', botbooru: 'Botbooru' };
let cache = [];
let loaded = false;
let observer;
let pending = false;
const key = item => `${item.provider}\u0000${item.id}`;

/** Only public identifiers and short display fields are accepted; API payloads are not stored. */
export function makeBookmark(provider, id, name, author, addedAt = new Date().toISOString()) {
    id = String(id ?? '').trim();
    let url;
    if (provider === 'spicychat' && /^[a-z0-9_-]{4,128}$/i.test(id)) url = `https://spicychat.ai/chatbot/${id}`;
    else if (provider === 'botbooru' && /^\d{1,20}$/.test(id)) url = `https://botbooru.com/character/${id}`;
    else if (provider === 'chartavern') {
        const parts = id.split('/');
        if (parts.length !== 2 || parts.some(p => !p || p.length > 200 || /[?#\\]/.test(p))) throw new Error('Invalid CharacterTavern ID');
        let decoded;
        try { decoded = parts.map(decodeURIComponent); } catch { throw new Error('Invalid CharacterTavern ID'); }
        if (decoded.some(p => !p || p === '.' || p === '..' || /[\/?#\\]/.test(p))) throw new Error('Invalid CharacterTavern ID');
        id = decoded.join('/');
        url = `https://character-tavern.com/character/${decoded.map(encodeURIComponent).join('/')}`;
    } else throw new Error('Unsupported source or invalid character ID');
    if (typeof addedAt !== 'string' || !Number.isFinite(Date.parse(addedAt))) throw new Error('Invalid bookmark date');
    return { provider, id, url, name: String(name ?? '').trim().slice(0, 200), author: String(author ?? '').trim().slice(0, 200), addedAt };
}
function validate(data) {
    if (!data || data.version !== 1 || !Array.isArray(data.bookmarks)) throw new Error('Invalid saved list; nothing was changed');
    const seen = new Set();
    for (const item of data.bookmarks) {
        const canonical = makeBookmark(item.provider, item.id, item.name, item.author, item.addedAt);
        if (Object.keys(item).sort().join(',') !== Object.keys(canonical).sort().join(',') || Object.keys(canonical).some(k => canonical[k] !== item[k])) throw new Error('Invalid saved list; nothing was changed');
        if (seen.has(key(item))) throw new Error('Duplicate saved item; nothing was changed');
        seen.add(key(item));
    }
    return data;
}
const file = createSafeProfileFile(CoreAPI, { name:FILE, empty:() => ({version:1,bookmarks:[]}), validate, label:'bookmark' });
async function read() { return file.read(); }
async function change(mutator) {
    const saved = await file.change(doc => mutator(doc.bookmarks));
    cache = saved.value.bookmarks; loaded = true;
    window.dispatchEvent(new Event('cl-bookmarks-changed'));
    return cache;
}
export function getCachedBookmarks() { return cache.slice(); }
export async function loadBookmarks() { const data = await read(); cache = data.bookmarks; loaded = true; return cache.slice(); }
export async function toggleBookmark(item, desired) {
    const safe = makeBookmark(item.provider, item.id, item.name, item.author, item.addedAt);
    const shouldSave = desired === undefined ? !cache.some(existing => key(existing) === key(safe)) : !!desired;
    await change(items => { const i = items.findIndex(existing => key(existing) === key(safe)); if (!shouldSave && i >= 0) items.splice(i, 1); else if (shouldSave && i < 0) items.push(safe); });
}
export const providerName = provider => names[provider] || provider;
function forCard(card) {
    let provider, id;
    if (card.dataset.spicyId) [provider, id] = ['spicychat', card.dataset.spicyId];
    else if (card.dataset.ctPath) [provider, id] = ['chartavern', card.dataset.ctPath];
    else if (card.dataset.postId) [provider, id] = ['botbooru', card.dataset.postId];
    else return null;
    const name = card.querySelector('.botbooru-card-name-text, .browse-card-name')?.textContent || '';
    const author = card.querySelector('.browse-card-creator-link, .browse-card-creator')?.textContent || card.dataset.bookmarkAuthor || '';
    try { return makeBookmark(provider, id, name, author); } catch { return null; }
}
function paint(button, item) {
    const saved = cache.some(value => key(value) === key(item));
    const icon = saved ? '★' : '☆';
    if (button.textContent !== icon) button.textContent = icon;
    button.title = saved ? clLocaleText("ui.remove-from-saved-for-later") : clLocaleText("ui.save-for-later");
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-pressed', String(saved));
}
function attach(card) {
    const item = forCard(card);
    if (!item) return;
    let button = card.querySelector(':scope > .cl-save-bookmark');
    if (!button) {
        button = document.createElement('button'); button.type = 'button'; button.className = 'cl-save-bookmark';
        button.addEventListener('click', async event => {
            event.preventDefault(); event.stopPropagation();
            button.disabled = true;
            try { await toggleBookmark(forCard(card)); } catch (error) { CoreAPI.showToast(error.message, 'error', 6000); }
            finally { button.disabled = false; }
        });
        card.append(button);
    }
    paint(button, item);
}
function scanCards() {
    pending = false;
    if (!loaded) return;
    document.querySelectorAll('#onlineView .browse-card[data-spicy-id], #onlineView .browse-card[data-ct-path], #onlineView .browse-card[data-post-id]').forEach(attach);
}
function schedule() { if (!pending) { pending = true; requestAnimationFrame(scanCards); } }
export function initBookmarks() {
    const area = document.getElementById('onlineView');
    if (!area || observer) return;
    observer = new MutationObserver(schedule);
    observer.observe(area, { childList: true, subtree: true });
    window.addEventListener('cl-bookmarks-changed', schedule);
    CoreAPI.onViewEnter('online', () => loadBookmarks().then(schedule).catch(error => CoreAPI.showToast(error.message, 'error', 6000)));
}
export function attachBookmarkPreview(modal, raw) {
    const controls = modal?.querySelector('.modal-controls');
    if (!controls) return;
    let item; try { item = makeBookmark(raw.provider, raw.id, raw.name, raw.author); } catch { return; }
    let button = controls.querySelector('.cl-save-preview');
    if (!button) {
        button = document.createElement('button'); button.type = 'button'; button.className = 'action-btn secondary cl-save-preview';
        button.addEventListener('click', async event => {
            event.preventDefault(); event.stopPropagation(); button.disabled = true;
            try { await toggleBookmark(button._bookmark); paint(button, button._bookmark); }
            catch (error) { CoreAPI.showToast(error.message, 'error', 6000); }
            finally { button.disabled = false; }
        });
        controls.prepend(button);
    }
    button._bookmark = item;
    if (loaded) paint(button, item);
    else loadBookmarks().then(() => paint(button, button._bookmark)).catch(error => CoreAPI.showToast(error.message, 'error', 6000));
}
