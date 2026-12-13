import { markupText as clLocaleMarkup } from './i18n.js';
import { t as clLocaleText } from './i18n.js';
import { t } from './i18n.js';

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
                    <div><h2 data-cl-i18n-text="ui.discover-for-you" id="clPersonalTitle"><i class="fa-solid fa-compass" aria-hidden="true"></i> Discover for You</h2>
                    <p data-cl-i18n-text="ui.find-characters-in-your-library-using-card">Find characters in your library using card metadata and preferences you choose.</p></div>
                    <button data-cl-i18n-aria-label="ui.close-discover-for-you" type="button" data-action="close" aria-label="Close Discover for You">×</button>
                </header>
                <div class="cl-personal-body">
                    <div class="cl-personal-actions">
                        <button data-cl-i18n-text="ui.refresh-feed" type="button" data-action="refresh">Refresh feed</button>
                        <button data-cl-i18n-text="ui.ai-recommender" type="button" data-action="ai">AI Recommender</button>
                        <button data-cl-i18n-text="ui.my-library" type="button" data-action="library">My Library</button>
                        <button data-cl-i18n-text="ui.saved-for-later" type="button" data-action="saved">Saved for Later</button>
                    </div>
                    <form class="cl-personal-search" data-role="search" role="search">
                        <label data-cl-i18n-text="ui.search-your-library">Search your library<input data-cl-i18n-placeholder="ui.e-g-lighthouse-mystery" type="search" name="query" maxlength="1000" placeholder="e.g. lighthouse mystery"></label>
                        <label data-cl-i18n-text="ui.required-tags">Required tags<input data-cl-i18n-placeholder="ui.comma-separated" name="tags" maxlength="1000" placeholder="Comma-separated"></label>
                        <label data-cl-i18n-text="ui.authors">Authors<input data-cl-i18n-placeholder="ui.comma-separated" name="authors" maxlength="1000" placeholder="Comma-separated"></label>
                        <button data-cl-i18n-text="ui.find-locally" class="action-btn primary" type="submit">Find locally</button>
                    </form>
                    <details data-role="prefs">
                        <summary data-cl-i18n-text="ui.recommendation-preferences">Recommendation preferences</summary>
                        <p data-cl-i18n-text="ui.saved-for-this-sillytavern-profile-in-this">Saved for this SillyTavern profile in this browser. Favorites are optional. More and Less change tag weights. Not interested hides the selected card.</p>
                        <form data-role="preferences">
                            <div class="cl-personal-fields">
                                <label data-cl-i18n-text="ui.preferred-tags">Preferred tags<input name="preferred" maxlength="1000"></label>
                                <label data-cl-i18n-text="ui.excluded-tags">Excluded tags<input name="excluded" maxlength="1000"></label>
                                <label data-cl-i18n-text="ui.favorite-authors">Favorite authors<input name="preferredAuthors" maxlength="1000"></label>
                                <label data-cl-i18n-text="ui.diversity">Diversity<input type="range" name="diversity" min="0" max="1" step="0.1"></label>
                            </div>
                            <label data-cl-i18n-text="ui.use-my-favorites-for-recommendations" class="cl-personal-check"><input type="checkbox" name="favorites"> Use my favorites for recommendations</label>
                            <label data-cl-i18n-text="ui.find-a-card-to-use-as-an">Find a card to use as an example or exclude<input type="search" name="card" maxlength="100"></label>
                            <div data-role="picker"></div>
                            <div data-role="chosen"></div>
                            <div data-role="feedback"></div>
                            <div class="cl-personal-actions">
                                <button data-cl-i18n-text="ui.save-preferences" type="submit" class="action-btn primary">Save preferences</button>
                                <button data-cl-i18n-text="ui.discard-edits" type="button" data-action="discard">Discard edits</button>
                                <button data-cl-i18n-text="ui.clear-feedback" type="button" data-action="clear">Clear feedback</button>
                                <button data-cl-i18n-text="ui.reset-preferences" type="button" data-action="reset">Reset preferences</button>
                            </div>
                        </form>
                    </details>
                    <div class="cl-personal-actions">
                        <button data-cl-i18n-text="ui.undo-feedback" type="button" data-action="undo" disabled>Undo feedback</button>
                        <button data-cl-i18n-text="ui.save-selected-to-playlist" type="button" data-action="playlist" disabled>Save selected to playlist</button>
                        <button data-cl-i18n-text="ui.cancel-ranking" type="button" data-action="cancel" hidden>Cancel ranking</button>
                    </div>
                    <p data-role="status" role="status" aria-live="polite" tabindex="-1"></p>
                    <div data-role="shelves"></div>
                    <section class="cl-personal-online">
                        <h3 data-cl-i18n-text="ui.discover-online">Discover Online</h3>
                        <p data-cl-i18n-text="ui.review-a-public-query-in-universal-discovery">Review a public query in Universal Discovery, then choose Search to send it to the selected catalogs.</p>
                        <form data-role="online"><label data-cl-i18n-text="ui.public-search-query">Public search query<input name="publicQuery" type="search" maxlength="240" required></label>
                        <button data-cl-i18n-text="ui.review-in-universal-discovery" type="submit">Review in Universal Discovery</button></form>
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
        else notice(t("ui.enter-a-public-search-query-and-make"));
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
    const refreshVisible = () => { if (active()) void refresh(); };
    document.addEventListener('cl-characters-loaded', refreshVisible);
    document.addEventListener('cl-library-change', refreshVisible);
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
        ? feedback.length + (" " + clLocaleText("ui.feedback-actions-latest-edd2f554") + " ") + feedbackLabel(last.kind) + ' · ' + (CoreAPI.getCharacterByAvatar(last.id)?.name || last.id)
        : t("ui.no-feedback-recorded");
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
        `<div class="cl-personal-choice"><span>${escape(cardName(char))}</span><button data-cl-i18n-text="ui.use-as-example" type="button" data-action="pick-anchor" data-id="${escape(char.avatar)}">Use as example</button><button data-cl-i18n-text="ui.exclude-card" type="button" data-action="pick-excluded" data-id="${escape(char.avatar)}">Exclude card</button></div>`
    ).join('') || (query ? '<p data-cl-i18n-text="ui.no-cards-match-that-name">No cards match that name.</p>' : '');
}

function paintChosen() {
    const items = (ids, action) => ids.map(id => {
        const char = CoreAPI.getCharacterByAvatar(id);
        const name = char ? cardName(char) : id;
        return `<button type="button" data-action="${action}" data-id="${escape(id)}" aria-label="${clLocaleMarkup("ui.remove-0a1d8b2c", [(escape(name))])}">${escape(name)} ×</button>`;
    }).join(' ');
    role('chosen').innerHTML = `<p>${clLocaleMarkup("ui.example-cards-2cec0d34", [(items(draftAnchors, 'drop-anchor') || ' · None')])}</p><p>${clLocaleMarkup("ui.excluded-cards-74cee3ab", [(items(draftExcluded, 'drop-excluded') || ' · None')])}</p>`;
}

const feedbackLabel = kind => ({ more: 'More like this', less: 'Less like this', hide: 'Not interested' })[kind];

function renderCard({ card, reasons }) {
    const { id, name, creator } = card;
    return `<article class="cl-personal-card">
        <div class="cl-personal-card-head">
            <img src="${escape(CoreAPI.getCharacterAvatarStThumbUrl(id))}" loading="lazy" alt="">
            <div><button type="button" data-action="open-card" data-id="${escape(id)}">${escape(name)}</button>
            ${creator ? '<span>' + escape(creator) + '</span>' : ''}</div>
            <label><input type="checkbox" value="${escape(id)}" data-pick ${selected.has(id) ? 'checked' : ''} aria-label="${escape(clLocaleText('ui.select-for-playlist', { name }))}"></label>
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
    notice(t("ui.ranking-your-library"));
    try {
        const input = { query: field('query').value.trim(), tags: split(field('tags').value), authors: split(field('authors').value), signal };
        const index = await indexLibraryForRecommendations(CoreAPI.getAllCharacters(), signal);
        const result = await discover(index, profile, input);
        signal.throwIfAborted();
        const focused = document.activeElement;
        const replacingFocus = role('shelves').contains(focused);
        renderFeed(result);
        notice(message || (index.rows.length ? '' : t("ui.your-library-is-empty-add-characters-to")));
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
    button.textContent = selected.size ? clLocaleText("ui.save-to-playlist-2d196d8e", { p0: (selected.size) }) : t("ui.save-selected-to-playlist");
}

async function persist(edit, updateForm = false, reset = false) {
    if (!store) throw new Error('Preferences are unavailable. Reopen Discover for You and try again.');
    if (writing) return;
    const generation = epoch;
    writing = true;
    notice(t("ui.saving-preferences"));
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
        return notice(t("ui.ranking-cancelled"));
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
        if (!char) return notice(t("ui.this-card-is-no-longer-in-the"));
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
            title: reset ? clLocaleText("ui.reset-recommendation-preferences-18094baa") : clLocaleText("ui.clear-recommendation-feedback-785b3e37"),
            message: reset ? clLocaleText("ui.this-clears-your-preferences-and-feedback-34e1d840") : clLocaleText("ui.this-removes-all-more-less-and-4a2676ec"),
            confirmLabel: reset ? clLocaleText("ui.reset-preferences") : clLocaleText("ui.clear-feedback"),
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
    notice(t("ui.loading-local-preferences"));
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
        return refresh(t("ui.local-search-is-available-preferences-could-not"));
    }
    return refresh();
}
