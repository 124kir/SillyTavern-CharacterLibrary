
import CoreAPI from './core-api.js';
import { indexLibraryForRecommendations } from './recommendation-metadata.js';
import { discover, normalize } from './recommendation-ranking.js';
import { createRecommendationProfile, defaultPreferences, recordFeedback, validatePreferences } from './recommendation-profile.js';

const escape = value => CoreAPI.escapeHtml(String(value ?? ''));
const split = value => value.split(',').map(item => item.trim()).filter(Boolean);
const cardName = card => CoreAPI.getCharacterName(card) || card.avatar;
let root;
let store;
let profile = defaultPreferences();
let job;
let openCardJob;
let epoch = 0;
let writing = false;
let draftAnchors = [];
let draftExcluded = [];
const selected = new Set();
const role = name => root.querySelector('[data-role="' + name + '"]');
const field = name => root.querySelector('[name="' + name + '"]');
const active = () => root?.classList.contains('visible');

function build() {
    document.body.insertAdjacentHTML('beforeend', `
        <div id="clPersonalDiscovery" class="cl-modal">
            <section class="cl-modal-content cl-personal" role="dialog" aria-modal="true" aria-labelledby="clPersonalTitle">
                <header class="cl-personal-header">
                    <div><h2 id="clPersonalTitle"><i class="fa-solid fa-compass" aria-hidden="true"></i> Discover for You</h2>
                    <p>Find characters in your library using card metadata and preferences you choose.</p></div>
                    <button type="button" data-action="close" aria-label="Close Discover for You">×</button>
                </header>
                <div class="cl-personal-body">
                    <div class="cl-personal-actions">
                        <button type="button" data-action="refresh">Refresh feed</button>
                        <button type="button" data-action="ai">AI Recommender</button>
                        <button type="button" data-action="library">My Library</button>
                        <button type="button" data-action="saved">Saved for Later</button>
                    </div>
                    <form class="cl-personal-search" data-role="search" role="search">
                        <label>Search your library<input type="search" name="query" maxlength="1000" placeholder="e.g. lighthouse mystery"></label>
                        <label>Required tags<input name="tags" maxlength="1000" placeholder="Comma-separated"></label>
                        <label>Authors<input name="authors" maxlength="1000" placeholder="Comma-separated"></label>
                        <button class="action-btn primary" type="submit">Find locally</button>
                    </form>
                    <details data-role="prefs">
                        <summary>Recommendation preferences</summary>
                        <p>Saved for this SillyTavern profile in this browser. Favorites are optional. More and Less change tag weights. Not interested hides the selected card.</p>
                        <form data-role="preferences">
                            <div class="cl-personal-fields">
                                <label>Preferred tags<input name="preferred" maxlength="1000"></label>
                                <label>Excluded tags<input name="excluded" maxlength="1000"></label>
                                <label>Favorite authors<input name="preferredAuthors" maxlength="1000"></label>
                                <label>Diversity<input type="range" name="diversity" min="0" max="1" step="0.1"></label>
                            </div>
                            <label class="cl-personal-check"><input type="checkbox" name="favorites"> Use my favorites for recommendations</label>
                            <label>Find a card to use as an example or exclude<input type="search" name="card" maxlength="100"></label>
                            <div data-role="picker"></div>
                            <div data-role="chosen"></div>
                            <div data-role="feedback"></div>
                            <div class="cl-personal-actions">
                                <button type="submit" class="action-btn primary">Save preferences</button>
                                <button type="button" data-action="discard">Discard edits</button>
                                <button type="button" data-action="clear">Clear feedback</button>
                                <button type="button" data-action="reset">Reset preferences</button>
                            </div>
                        </form>
                    </details>
                    <div class="cl-personal-actions">
                        <button type="button" data-action="undo" disabled>Undo feedback</button>
                        <button type="button" data-action="playlist" disabled>Save selected to playlist</button>
                        <button type="button" data-action="cancel" hidden>Cancel ranking</button>
                    </div>
                    <p data-role="status" role="status" aria-live="polite" tabindex="-1"></p>
                    <div data-role="shelves"></div>
                    <section class="cl-personal-online">
                        <h3>Discover Online</h3>
                        <p>Review a public query in Universal Discovery, then choose Search to send it to the selected catalogs.</p>
                        <form data-role="online"><label>Public search query<input name="publicQuery" type="search" maxlength="240" required></label>
                        <button type="submit">Review in Universal Discovery</button></form>
                    </section>
                </div>
            </section>
        </div>`);
    root = document.getElementById('clPersonalDiscovery');
    window.registerOverlay?.({ id: root.id, tier: 5, close, visible: active });
    root.addEventListener('click', event => {
        if (event.target === root) close();
        const button = event.target.closest('button[data-action]');
        if (button) void act(button).catch(error => notice(error.message));
    });
    root.addEventListener('change', event => {
        if (!event.target.matches('[data-pick]')) return;
        const id = event.target.value;
        if (event.target.checked) selected.add(id);
        else selected.delete(id);
        updateSelection();
    });
    field('card').addEventListener('input', paintPicker);
    root.addEventListener('pointerdown', event => event.stopPropagation());
    role('search').addEventListener('submit', event => { event.preventDefault(); void refresh(); });
    role('preferences').addEventListener('submit', event => {
        event.preventDefault();
        void persist(preferences => {
            Object.assign(preferences, {
                tags: split(field('preferred').value),
                excludedTags: split(field('excluded').value),
                authors: split(field('preferredAuthors').value),
                anchors: draftAnchors,
                excludedCards: draftExcluded,
                useFavorites: field('favorites').checked,
                diversity: Number(field('diversity').value),
            });
        }, true).catch(error => notice(error.message));
    });
    role('online').addEventListener('submit', event => {
        event.preventDefault();
        const query = field('publicQuery').value.trim();
        if (query && window.openDiscoveryReview?.(query)) close();
        else notice('Enter a public search query and make sure Universal Discovery is available.');
    });
    root.addEventListener('keydown', event => {
        if (event.key !== 'Tab') return;
        const controls = [...root.querySelectorAll('button:not([disabled]), input:not([disabled]), summary')]
            .filter(element => element.getClientRects().length);
        if (event.shiftKey && document.activeElement === controls[0]) {
            event.preventDefault();
            controls.at(-1)?.focus();
        } else if (!event.shiftKey && document.activeElement === controls.at(-1)) {
            event.preventDefault();
            controls[0]?.focus();
        }
    });
    window.addEventListener('storage', event => {
        if (!active() || !store || (event.key !== null && event.key !== store.key)) return;
        try {
            profile = store.read();
            paintFeedback();
            void refresh();
        } catch (error) {
            notice(error.message);
        }
    });
    document.addEventListener('cl-characters-loaded', () => { if (active()) void refresh(); });
}

function notice(message = '') {
    role('status').textContent = message;
}

function hydrateForm() {
    field('preferred').value = profile.tags.join(', ');
    field('excluded').value = profile.excludedTags.join(', ');
    field('preferredAuthors').value = profile.authors.join(', ');
    field('favorites').checked = profile.useFavorites;
    field('diversity').value = profile.diversity;
    field('card').value = '';
    draftAnchors = [...profile.anchors];
    draftExcluded = [...profile.excludedCards];
    paintPicker();
    paintChosen();
    paintFeedback();
}

function paintFeedback() {
    const { feedback } = profile;
    const last = feedback.at(-1);
    role('feedback').textContent = last
        ? feedback.length + ' feedback actions. Latest: ' + feedbackLabel(last.kind) + ' · ' + (CoreAPI.getCharacterByAvatar(last.id)?.name || last.id)
        : 'No feedback recorded.';
    for (const action of ['undo', 'clear']) root.querySelector('[data-action="' + action + '"]').disabled = !last;
}

function paintPicker() {
    const query = normalize(field('card').value);
    const matches = [];
    if (query) for (const char of CoreAPI.getAllCharacters()) {
        if (!normalize(cardName(char)).includes(query)) continue;
        matches.push(char);
        if (matches.length === 8) break;
    }
    role('picker').innerHTML = matches.map(char =>
        `<div class="cl-personal-choice"><span>${escape(cardName(char))}</span><button type="button" data-action="pick-anchor" data-id="${escape(char.avatar)}">Use as example</button><button type="button" data-action="pick-excluded" data-id="${escape(char.avatar)}">Exclude card</button></div>`
    ).join('') || (query ? '<p>No cards match that name.</p>' : '');
}

function paintChosen() {
    const items = (ids, action) => ids.map(id => {
        const char = CoreAPI.getCharacterByAvatar(id);
        const name = char ? cardName(char) : id;
        return `<button type="button" data-action="${action}" data-id="${escape(id)}" aria-label="Remove ${escape(name)}">${escape(name)} ×</button>`;
    }).join(' ');
    role('chosen').innerHTML = `<p>Example cards ${items(draftAnchors, 'drop-anchor') || ' · None'}</p><p>Excluded cards ${items(draftExcluded, 'drop-excluded') || ' · None'}</p>`;
}

const feedbackLabel = kind => ({ more: 'More like this', less: 'Less like this', hide: 'Not interested' })[kind];

function renderCard({ card, reasons }) {
    const { id, name, creator } = card;
    return `<article class="cl-personal-card">
        <div class="cl-personal-card-head">
            <img src="${escape(CoreAPI.getCharacterAvatarStThumbUrl(id))}" loading="lazy" alt="">
            <div><button type="button" data-action="open-card" data-id="${escape(id)}">${escape(name)}</button>
            ${creator ? '<span>' + escape(creator) + '</span>' : ''}</div>
            <label><input type="checkbox" value="${escape(id)}" data-pick ${selected.has(id) ? 'checked' : ''} aria-label="Select ${escape(name)} for playlist"></label>
        </div>
        <p>${escape(reasons.join(' · '))}</p>
        <div class="cl-personal-feedback">${['more', 'less', 'hide'].map(kind => `<button type="button" data-action="${kind}" data-id="${escape(id)}">${feedbackLabel(kind)}</button>`).join('')}</div>
    </article>`;
}

function renderFeed(result) {
    const shelf = (title, rows, empty, note = '') => `<section class="cl-personal-shelf"><h3>${title}</h3>${note ? '<p>' + escape(note) + '</p>' : ''}${rows.length
        ? '<div class="cl-personal-grid">' + rows.map(renderCard).join('') + '</div>'
        : '<p class="cl-personal-empty">' + empty + '</p>'}</section>`;
    role('shelves').innerHTML = result.search
        ? shelf('Local search results', result.search, 'No matching cards. Try another query or change your filters.')
        : shelf('Recommended for You', result.recommended, 'Choose preferred tags, authors, or favorites to get recommendations.') +
          shelf('Because You Liked', result.related, 'Choose an example card or enable favorites.', result.anchor ? 'Similar to ' + result.anchor.name : '') +
          shelf('Hidden Gems', result.gems, 'No additional matches outside the shelves above and your favorites.') +
          shelf('Something Different', result.different, 'No other eligible cards to explore.');
}

async function refresh(message = '') {
    job?.abort();
    const controller = new AbortController();
    job = controller;
    const { signal } = controller;
    const cancel = root.querySelector('[data-action="cancel"]');
    cancel.hidden = false;
    notice('Ranking your library…');
    try {
        const input = { query: field('query').value.trim(), tags: split(field('tags').value), authors: split(field('authors').value), signal };
        const index = await indexLibraryForRecommendations(CoreAPI.getAllCharacters(), signal);
        const result = await discover(index, profile, input);
        signal.throwIfAborted();
        const focused = document.activeElement;
        const replacingFocus = role('shelves').contains(focused);
        renderFeed(result);
        notice(message || (index.rows.length ? '' : 'Your library is empty. Add characters to see suggestions.'));
        if (replacingFocus) {
            const replacement = [...role('shelves').querySelectorAll('button[data-id]')].find(button =>
                button.dataset.id === focused.dataset.id && button.dataset.action === focused.dataset.action);
            (replacement || (message ? role('status') : field('query'))).focus({ preventScroll: true });
        }
    } catch (error) {
        if (!signal.aborted) notice(error.message);
    } finally {
        if (job === controller) {
            job = null;
            cancel.hidden = true;
        }
    }
}

function updateSelection() {
    const button = root.querySelector('[data-action="playlist"]');
    button.disabled = !selected.size;
    button.textContent = selected.size ? `Save ${selected.size} to playlist` : 'Save selected to playlist';
}

async function persist(edit, updateForm = false, reset = false) {
    if (!store) throw new Error('Preferences are unavailable. Reopen Discover for You and try again.');
    if (writing) return;
    const generation = epoch;
    writing = true;
    notice('Saving preferences…');
    try {
        const next = reset ? await store.reset() : await store.change(edit);
        if (generation !== epoch || !active()) return;
        profile = next;
        if (updateForm) hydrateForm();
        else paintFeedback();
        await refresh(reset ? 'Preferences reset.' : 'Saved for this browser.');
    } finally {
        writing = false;
    }
}

async function act(button) {
    const { action, id } = button.dataset;
    if (action === 'close') return close();
    if (action === 'cancel') {
        job?.abort();
        root.querySelector('[data-action="cancel"]').hidden = true;
        return notice('Ranking cancelled.');
    }
    if (action === 'refresh') {
        role('search').reset();
        return refresh();
    }
    if (action === 'ai') {
        const query = field('query').value.trim();
        close();
        return window.openRecommender?.(query);
    }
    if (action === 'library' || action === 'saved') {
        close();
        return action === 'library' ? window.openMyLibrary?.() : window.openSavedForLater?.();
    }
    if (action === 'playlist') {
        await CoreAPI.openPlaylistPicker([...selected]);
        document.getElementById('playlistPickerSearch')?.focus();
        return;
    }
    if (action === 'open-card') {
        const char = CoreAPI.getCharacterByAvatar(id);
        if (!char) return notice('This card is no longer in the library.');
        openCardJob?.abort();
        const controller = new AbortController();
        openCardJob = controller;
        try {
            const { openLocalCharacterCard } = await import('./library-quality.js');
            return await openLocalCharacterCard(char, controller.signal);
        } catch (error) {
            if (!controller.signal.aborted) throw error;
        } finally {
            if (openCardJob === controller) openCardJob = null;
        }
    }
    if (action === 'discard') return hydrateForm();
    if (action.startsWith('pick-') || action.startsWith('drop-')) {
        const onAnchor = action.endsWith('anchor');
        const current = onAnchor ? draftAnchors : draftExcluded;
        const next = action.startsWith('pick-') ? [...new Set([...current, id])] : current.filter(value => value !== id);
        validatePreferences(onAnchor ? { anchors: next } : { excludedCards: next });
        if (onAnchor) draftAnchors = next;
        else draftExcluded = next;
        return paintChosen();
    }
    if (action === 'undo') return persist(item => { item.feedback.pop(); });
    if (action === 'reset' || action === 'clear') {
        const reset = action === 'reset';
        if (!await CoreAPI.showConfirm({
            title: reset ? 'Reset recommendation preferences?' : 'Clear recommendation feedback?',
            message: reset ? 'This clears your preferences and feedback in this browser.' : 'This removes all More, Less and Not interested actions.',
            confirmLabel: reset ? 'Reset preferences' : 'Clear feedback',
        })) return;
        return persist(item => { item.feedback = []; }, reset, reset);
    }
    if (['more', 'less', 'hide'].includes(action)) {
        if (action === 'hide') {
            selected.delete(id);
            updateSelection();
        }
        await persist(item => recordFeedback(item, id, action));
    }
}

let opener;
function close() {
    if (!active()) return;
    epoch++;
    job?.abort();
    openCardJob?.abort();
    root.classList.remove('visible');
    if (opener?.getClientRects().length) opener.focus();
    else document.getElementById('moreOptionsBtn')?.focus();
}

export async function openPersonalDiscovery(query = '') {
    if (!root) build();
    if (active()) return;
    const generation = ++epoch;
    opener = document.activeElement;
    selected.clear();
    updateSelection();
    role('shelves').replaceChildren();
    role('search').reset();
    if (typeof query === 'string') field('query').value = query;
    role('online').reset();
    role('prefs').open = false;
    store = null;
    profile = defaultPreferences();
    hydrateForm();
    root.classList.add('visible');
    root.querySelector('[data-action="close"]').focus();
    notice('Loading local preferences…');
    try {
        const response = await CoreAPI.apiRequest('/users/me', 'GET', null, { cache: 'no-store', redirect: 'error' });
        if (!response.ok) throw new Error('Could not identify the SillyTavern profile.');
        const { handle, created } = await response.json();
        if (generation !== epoch) return;
        if (typeof handle !== 'string' || !handle.trim()) throw new Error('Could not identify the SillyTavern profile.');
        store = createRecommendationProfile(JSON.stringify([handle, created ?? null]));
        profile = store.read();
        hydrateForm();
    } catch {
        if (generation !== epoch) return;
        return refresh('Local search is available. Preferences could not be loaded for this profile.');
    }
    return refresh();
}
