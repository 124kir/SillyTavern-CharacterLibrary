import { t as clLocaleLabel } from '../../i18n.js';
import { markupText as clLocaleMarkup } from '../../i18n.js';
import { t as clLocaleText } from '../../i18n.js';
import { attachLocalComparison, onlineCard, reviewOnlineImport, publicCardFields } from '../smart-import.js';
// Pygmalion Browse View - Online tab UI for pygmalion.chat character browsing
//
// Grid-based browse with search, sort, NSFW toggle.
// Preview modal fetches full character detail via Connect RPC API.

import { BrowseView } from '../browse-view.js';
import CoreAPI from '../../core-api.js';
import { IMG_PLACEHOLDER, formatNumber, BROWSE_PURIFY_CONFIG, skeletonLines, deferRender, deferCall, isMobileMode, finishBrowseImport, renderBrowseError } from '../provider-utils.js';
import {
    searchCharacters,
    fetchCharacterDetail,
    fetchCharactersByOwner,
    getAvatarUrl,
    getCharacterPageUrl,
    getGalleryImages,
    getFollowedUsers,
    toggleFollowUser,
    stripHtml,
    PYGMALION_SITE_BASE,
    CL_HELPER_PLUGIN_BASE,
    checkPluginAvailable,
    getTokenTTL,
} from './pygmalion-api.js';

const {
    onElement: on, showToast, escapeHtml, safePurify, debugLog, getSetting, setSetting,
    formatRichText, debounce,
    apiRequest, cleanupCreatorNotesContainer,
    renderCreatorNotesSecure, renderCardHtmlSecure,
    getProviderExcludeTags,
    renderLoadingState,
    renderSkeletonGrid,
} = CoreAPI;

// ========================================
// STATE
// ========================================

let pygCharacters = [];
let pygCurrentSearch = '';
let pygSortMode = 'downloads';
let pygSortDescending = true;
let pygNsfwEnabled = false;
let pygCurrentPage = 0;
let pygTotalItems = 0;
let pygHasMore = true;
let pygIsLoading = false;
let pygLoadToken = 0;
let pygGridRenderedCount = 0;

let pygSelectedChar = null;
let delegatesInitialized = false;

let pygIncludeTags = new Set();
let pygExcludeTags = new Set();
let pygKnownTags = new Set();
let pygFilterHideOwned = false;
let pygFilterHidePossible = false;

// View mode: 'browse' or 'following'
let pygViewMode = 'browse';
let pygToken = null;
let pygFollowedUsers = [];
let pygFollowingCharacters = [];
let pygFollowingLoading = false;
let pygFollowingSort = 'newest';
let _returnToFollowing = false;

// Auth state
let pygPluginAvailable = false;
let pygAutoRefreshTimer = null;
let pygLoginInProgress = false;

const PAGE_SIZE = 48;

// Well-known tags seeded from popular characters
const SEED_TAGS = [
    'Female', 'Male', 'Human', 'Non-Human', 'Anime', 'Original', 'Original Character',
    'Ali:Chat', 'minimALIstic', 'Adventure', 'Horror', 'Yandere', 'Scenario', 'Fun',
    'Magical', 'Monster Girl', 'Monster Boy', 'Furry', 'Robot', 'Elf', 'Demon', 'Deity',
    'Video Game', 'Extrovert', 'Introvert', 'Kuudere', 'Deredere', 'Gimmick', 'Joke',
    'Knight', 'Wizard', 'Meme', 'W++',
];
for (const t of SEED_TAGS) pygKnownTags.add(t);

let view; // module-scoped BrowseView instance reference (set once in constructor)

// ========================================
// LIBRARY LOOKUP
// ========================================

function isCharInLocalLibrary(hit) {
    return !!hit.id && view._lookup.byProviderId.has(String(hit.id));
}

function isCharPossibleMatchObj(h) {
    if (isCharInLocalLibrary(h)) return false;
    const owner = h.owner || {};
    return view.isCharPossibleMatch(h.displayName || h.name || '', owner.username || owner.displayName || '');
}

// ========================================
// TAG CLAMPING
// ========================================

function applyTagsClamp(tagsEl) {
    if (!tagsEl) return;

    const existingToggle = tagsEl.querySelector('.browse-tags-more');
    if (existingToggle) existingToggle.remove();
    tagsEl.querySelectorAll('.browse-tag-hidden').forEach(tag => tag.classList.remove('browse-tag-hidden'));
    tagsEl.classList.remove('browse-tags-collapsed', 'browse-tags-expanded');

    const tags = Array.from(tagsEl.querySelectorAll('.browse-tag'));
    if (!tags.length) return;

    tagsEl.classList.add('browse-tags-collapsed');

    const maxHeightValue = getComputedStyle(tagsEl).getPropertyValue('--browse-tags-max-height').trim();
    const maxHeight = parseFloat(maxHeightValue) || tagsEl.clientHeight || 64;

    let overflowIndex = -1;
    for (let i = 0; i < tags.length; i++) {
        const tag = tags[i];
        const tagBottom = tag.offsetTop + tag.offsetHeight;
        if (tagBottom > maxHeight + 2) {
            overflowIndex = i;
            break;
        }
    }

    if (overflowIndex === -1) {
        tagsEl.classList.remove('browse-tags-collapsed');
        return;
    }

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'browse-tag browse-tags-more';
    toggle.textContent = '...';
    toggle.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const isCollapsed = tagsEl.classList.contains('browse-tags-collapsed');
        if (isCollapsed) {
            tagsEl.classList.remove('browse-tags-collapsed');
            tagsEl.classList.add('browse-tags-expanded');
            tagsEl.querySelectorAll('.browse-tag-hidden').forEach(tag => tag.classList.remove('browse-tag-hidden'));
            tagsEl.appendChild(toggle);
        } else {
            applyTagsClamp(tagsEl);
        }
    });

    const insertIndex = Math.max(overflowIndex - 1, 0);
    tagsEl.insertBefore(toggle, tags[insertIndex]);
    for (let i = insertIndex; i < tags.length; i++) {
        tags[i].classList.add('browse-tag-hidden');
    }
}

// ========================================
// CARD RENDERING
// ========================================

function createPygCard(hit) {
    const name = hit.displayName || 'Unknown';
    const desc = stripHtml(hit.description || '');
    const avatarUrl = hit.avatarUrl ? getAvatarUrl(hit.avatarUrl) : '/img/ai4.png';
    const tags = (hit.tags || []).slice(0, 3);
    const owner = hit.owner || {};
    const creator = owner.username || owner.displayName || '';
    const inLibrary = isCharInLocalLibrary(hit);
    const possibleTier = inLibrary ? null : view.getPossibleMatchTier(hit.displayName || hit.name || '', creator);
    const possibleMatch = !!possibleTier?.show;

    const badges = [];
    if (inLibrary) {
        badges.push('<span data-cl-i18n-title="ui.in-your-library" class="browse-feature-badge in-library" title="In Your Library"><i class="fa-solid fa-check"></i></span>');
    } else if (possibleMatch) {
        badges.push(`<span class="browse-feature-badge possible-library pl-${possibleTier.tier}" title="${possibleTier.tooltip}"><i class="fa-solid fa-check"></i></span>`);
    }

    const galleryCount = (hit.altAvatars?.length || 0) + (hit.altImages?.length || 0);
    if (galleryCount > 0) {
        badges.push(`<span class="browse-feature-badge" title="${clLocaleMarkup("ui.gallery-images-976fec14", [(galleryCount)])}"><i class="fa-solid fa-images"></i></span>`);
    }

    const createdDate = hit.approvedAt
        ? new Date(parseInt(hit.approvedAt, 10) * 1000).toLocaleDateString()
        : '';
    const dateInfo = createdDate ? `<span class="browse-card-date"><i class="fa-solid fa-clock"></i> ${createdDate}</span>` : '';

    const cardClass = inLibrary ? 'browse-card in-library' : possibleMatch ? 'browse-card possible-library' : 'browse-card';

    return `
        <div class="${cardClass}" data-pyg-id="${escapeHtml(hit.id || '')}" ${desc ? `title="${escapeHtml(desc)}"` : ''}>
            <div class="browse-card-image">
                <img data-src="${escapeHtml(avatarUrl)}" src="${IMG_PLACEHOLDER}" alt="${escapeHtml(name)}" decoding="async" fetchpriority="low" onerror="this.dataset.failed='1';this.src='/img/ai4.png'">
                ${hit.isSensitive ? '<span data-cl-i18n-text="ui.nsfw" class="browse-nsfw-badge">NSFW</span>' : ''}
                ${badges.length > 0 ? `<div class="browse-feature-badges">${badges.join('')}</div>` : ''}
            </div>
            <div class="browse-card-body">
                <div class="browse-card-name">${escapeHtml(name)}</div>
                ${creator ? `<span class="browse-card-creator-link" data-author="${escapeHtml(creator)}" data-owner-id="${escapeHtml(owner.id || '')}" title="${clLocaleMarkup("ui.click-to-see-all-characters-by-adeb0408", [(escapeHtml(creator))])}">${escapeHtml(creator)}</span>` : ''}
                <div class="browse-card-tags">
                    ${tags.map(t => `<span class="browse-card-tag" title="${escapeHtml(t)}">${escapeHtml(t)}</span>`).join('')}
                </div>
            </div>
            <div class="browse-card-footer">
                <span data-cl-i18n-title="ui.downloads" class="browse-card-stat" title="Downloads"><i class="fa-solid fa-download"></i> ${formatNumber(hit.downloads || 0)}</span>
                <span data-cl-i18n-title="ui.stars-35c3ae25" class="browse-card-stat" title="Stars"><i class="fa-solid fa-star"></i> ${formatNumber(hit.stars || 0)}</span>
                <span data-cl-i18n-title="ui.chats" class="browse-card-stat" title="Chats"><i class="fa-solid fa-comments"></i> ${formatNumber(hit.chatCount || 0)}</span>
                ${dateInfo}
            </div>
        </div>
    `;
}

function observeNewCards() {
    const grid = document.getElementById('pygGrid');
    if (!grid) return;
    pygmalionBrowseView.observeImages(grid);
}

// ========================================
// GRID RENDERING
// ========================================

function renderGrid(characters, append = false) {
    const grid = document.getElementById('pygGrid');
    if (!grid) return;

    if (!append) {
        grid.innerHTML = '';
        pygGridRenderedCount = 0;
    }

    const startIdx = pygGridRenderedCount;
    const html = characters.slice(startIdx).map(c => createPygCard(c)).join('');
    grid.insertAdjacentHTML('beforeend', html);
    pygGridRenderedCount = characters.length;

    observeNewCards();
    updateLoadMore();
}

function updateLoadMore() {
    // Pyg allows loading more even when current list is empty (client-side filters may hide all results on a page)
    pygmalionBrowseView.updateLoadMoreVisibility('pygLoadMore', pygHasMore, true);
}

// ========================================
// SEARCH / LOAD
// ========================================

async function loadCharacters(append = false) {
    if (append && pygIsLoading) return;
    const thisToken = ++pygLoadToken;
    pygIsLoading = true;

    const grid = document.getElementById('pygGrid');
    const loadMoreBtn = document.getElementById('pygLoadMoreBtn');

    if (!append && grid) {
        renderSkeletonGrid(grid);
    }

    if (loadMoreBtn) {
        loadMoreBtn.disabled = true;
        loadMoreBtn.innerHTML = ("<i class=\"fa-solid fa-spinner fa-spin\"></i>" + " " + clLocaleMarkup("ui.loading", []) + "");
    }

    try {
        await ensureFreshPygToken();

        let data;

        const mergedExclude = [...pygExcludeTags];
        for (const t of getProviderExcludeTags('pygmalion')) {
            if (!mergedExclude.includes(t)) mergedExclude.push(t);
        }

        if (pygAuthorOwnerId) {
            // Dedicated owner API for author filter
            data = await fetchCharactersByOwner(pygAuthorOwnerId, pygAuthorSort, pygCurrentPage, pygToken || undefined);
        } else {
            data = await searchCharacters({
                query: pygCurrentSearch,
                orderBy: pygSortMode,
                orderDescending: pygSortDescending,
                includeSensitive: pygNsfwEnabled,
                token: pygNsfwEnabled ? pygToken : undefined,
                pageSize: PAGE_SIZE,
                page: pygCurrentPage,
                tagsNamesInclude: [...pygIncludeTags],
                tagsNamesExclude: mergedExclude,
            });
        }

        if (thisToken !== pygLoadToken) return;
        if (!delegatesInitialized) return;

        let hits = data?.characters || [];
        pygTotalItems = parseInt(data?.totalItems || '0', 10);
        const totalPages = Math.ceil(pygTotalItems / PAGE_SIZE);

        // Client-side: strict tag filtering (API does substring matching, so "Male" matches "Female")
        // Only apply in search mode (author mode API doesn't support tags anyway)
        const strictTagFilter = pygIncludeTags.size > 0 && !pygAuthorOwnerId;
        if (strictTagFilter) {
            const requiredTags = Array.from(pygIncludeTags).map(t => t.toLowerCase());
            hits = hits.filter(h => {
                if (!h.tags || !Array.isArray(h.tags)) return false;
                const charTags = h.tags.map(t => t.toLowerCase());
                return requiredTags.every(rt => charTags.includes(rt));
            });
            debugLog('[PygBrowse] Client-side filtered hits:', hits.length);
        }

        // Collect tags from results
        collectTagsFromResults(hits);

        // Client-side: hide owned / possible match characters
        if (pygFilterHideOwned) {
            hits = hits.filter(h => !isCharInLocalLibrary(h));
        }
        if (pygFilterHidePossible) {
            hits = hits.filter(h => !isCharPossibleMatchObj(h));
        }

        // Auto-fetch when client-side filters remove too many results
        const hasClientFilters = pygFilterHideOwned || pygFilterHidePossible || strictTagFilter;
        if (hasClientFilters && pygCurrentPage < totalPages - 1) {
            let autoFetches = 0;
            while (hits.length < PAGE_SIZE && pygCurrentPage < totalPages - 1 && autoFetches < 3 && delegatesInitialized) {
                autoFetches++;
                pygCurrentPage++;
                let moreData;
                if (pygAuthorOwnerId) {
                    moreData = await fetchCharactersByOwner(pygAuthorOwnerId, pygAuthorSort, pygCurrentPage, pygToken || undefined);
                } else {
                    moreData = await searchCharacters({
                        query: pygCurrentSearch,
                        orderBy: pygSortMode,
                        orderDescending: pygSortDescending,
                        includeSensitive: pygNsfwEnabled,
                        token: pygNsfwEnabled ? pygToken : undefined,
                        pageSize: PAGE_SIZE,
                        page: pygCurrentPage,
                        tagsNamesInclude: [...pygIncludeTags],
                        tagsNamesExclude: mergedExclude,
                    });
                }
                if (thisToken !== pygLoadToken || !delegatesInitialized) return;
                let moreHits = moreData?.characters || [];
                if (strictTagFilter) {
                    const requiredTags = Array.from(pygIncludeTags).map(t => t.toLowerCase());
                    moreHits = moreHits.filter(h => {
                        if (!h.tags || !Array.isArray(h.tags)) return false;
                        const charTags = h.tags.map(t => t.toLowerCase());
                        return requiredTags.every(rt => charTags.includes(rt));
                    });
                }
                collectTagsFromResults(moreHits);
                if (pygFilterHideOwned) {
                    moreHits = moreHits.filter(h => !isCharInLocalLibrary(h));
                }
                if (pygFilterHidePossible) {
                    moreHits = moreHits.filter(h => !isCharPossibleMatchObj(h));
                }
                hits = hits.concat(moreHits);
            }
            if (autoFetches > 0) {
                debugLog(`[PygBrowse] Auto-fetched ${autoFetches} extra page(s) to compensate for client-side filters`);
            }
        }

        if (append) {
            pygCharacters = pygCharacters.concat(hits);
        } else {
            pygCharacters = hits;
        }

        pygHasMore = pygCurrentPage < totalPages - 1;

        renderGrid(pygCharacters, append);

        if (!append && pygCharacters.length === 0) {
            const msg = pygHasMore ? 'No valid characters found on this page (API fuzzy match filtered out) — try loading more' : 'No characters found';
            grid.innerHTML = `
                <div style="grid-column: 1 / -1; padding: 40px; text-align: center; color: var(--text-muted);">
                    <i class="fa-solid fa-search" style="font-size: 2rem; opacity: 0.5;"></i>
                    <p style="margin-top: 12px;">${msg}</p>
                </div>
            `;
        }

        debugLog('[PygBrowse] Loaded', hits.length, 'characters, page', pygCurrentPage, '/', totalPages, 'total:', pygTotalItems);

    } catch (err) {
        if (thisToken !== pygLoadToken) return;
        if (err.authFailed && pygNsfwEnabled) {
            console.warn('[PygBrowse] Auth failed during NSFW search, attempting re-login:', err.message);
            // Try auto-login before falling back to SFW
            const recovered = await attemptTokenRecovery();
            if (recovered) {
                debugLog('[PygBrowse] Token recovered, retrying with NSFW');
                setTimeout(() => loadCharacters(false), 0);
            } else {
                pygNsfwEnabled = false;
                updateNsfwToggle();
                showToast(clLocaleText("ui.pygmalion-token-expired-please-re-authenticate-8dd26819"), 'warning', 5000);
                openPygTokenModal();
                setTimeout(() => loadCharacters(false), 0);
            }
        } else {
            console.error('[PygBrowse] Search error:', err);
            showToast(clLocaleText("ui.pygmalion-search-failed-cabe291b", { p0: (err.message) }), 'error');
            if (!append && grid) {
                renderBrowseError(grid, {
                    provider: 'pygmalion',
                    error: err,
                    message: clLocaleText("ui.search-failed-d5060a8a", { p0: (err.message) }),
                    flags: { token: !!pygToken, nsfw: pygNsfwEnabled },
                    retry: () => loadCharacters(false),
                });
            }
        }
    } finally {
        if (thisToken === pygLoadToken) {
            pygIsLoading = false;
            if (loadMoreBtn) {
                loadMoreBtn.disabled = false;
                loadMoreBtn.innerHTML = ("<i class=\"fa-solid fa-plus\"></i>" + " " + clLocaleMarkup("ui.load-more", []) + "");
            }
        }
    }
}

// ========================================
// TAGS FILTER
// ========================================

function collectTagsFromResults(characters) {
    for (const char of characters) {
        if (!Array.isArray(char.tags)) continue;
        for (const tag of char.tags) {
            if (tag) pygKnownTags.add(tag);
        }
    }
}

function getSortedTagList() {
    return [...pygKnownTags].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
}

function renderPygTagsList(filter = '') {
    const container = document.getElementById('pygTagsList');
    if (!container) return;

    const allTags = getSortedTagList();
    const filtered = filter
        ? allTags.filter(t => t.toLowerCase().includes(filter.toLowerCase()))
        : allTags;

    if (filtered.length === 0) {
        container.innerHTML = '<div data-cl-i18n-text="ui.no-matching-tags" class="browse-tags-empty">No matching tags</div>';
        return;
    }

    container.innerHTML = filtered.map(tagName => {
        const included = pygIncludeTags.has(tagName);
        const excluded = pygExcludeTags.has(tagName);
        const stateClass = included ? 'state-include' : excluded ? 'state-exclude' : 'state-neutral';
        const stateIcon = included ? '<i class="fa-solid fa-plus"></i>' : excluded ? '<i class="fa-solid fa-minus"></i>' : '';
        const stateTitle = included ? 'Included — click to exclude' : excluded ? 'Excluded — click to reset' : 'Click to include';
        return `
            <div class="browse-tag-filter-item" data-tag-name="${escapeHtml(tagName)}">
                <button class="browse-tag-state-btn ${stateClass}" title="${stateTitle}">${stateIcon}</button>
                <span class="tag-label">${escapeHtml(tagName)}</span>
            </div>
        `;
    }).join('');

    container.querySelectorAll('.browse-tag-filter-item').forEach(item => {
        const tagName = item.dataset.tagName;
        const stateBtn = item.querySelector('.browse-tag-state-btn');

        item.addEventListener('click', () => {
            if (pygIncludeTags.has(tagName)) {
                pygIncludeTags.delete(tagName);
                pygExcludeTags.add(tagName);
            } else if (pygExcludeTags.has(tagName)) {
                pygExcludeTags.delete(tagName);
            } else {
                pygIncludeTags.add(tagName);
            }
            cyclePygTagState(stateBtn, tagName);
            updatePygTagsButton();
            if (pygViewMode === 'following') {
                renderPygFollowing();
            } else {
                pygCurrentPage = 0;
                loadCharacters(false);
            }
        });
    });
}

function cyclePygTagState(btn, tagName) {
    btn.className = 'browse-tag-state-btn';
    if (pygIncludeTags.has(tagName)) {
        btn.classList.add('state-include');
        btn.innerHTML = '<i class="fa-solid fa-plus"></i>';
        btn.title = clLocaleText("ui.included-click-to-exclude-de27c162");
    } else if (pygExcludeTags.has(tagName)) {
        btn.classList.add('state-exclude');
        btn.innerHTML = '<i class="fa-solid fa-minus"></i>';
        btn.title = clLocaleText("ui.excluded-click-to-reset-15ecc830");
    } else {
        btn.classList.add('state-neutral');
        btn.innerHTML = '';
        btn.title = clLocaleText("ui.click-to-include-3f78c5a8");
    }
}

function updatePygTagsButton() {
    const btn = document.getElementById('pygTagsBtn');
    const label = document.getElementById('pygTagsBtnLabel');
    if (!btn) return;

    const count = pygIncludeTags.size + pygExcludeTags.size;
    if (count > 0) {
        btn.classList.add('has-filters');
        if (label) label.innerHTML = `Tags <span class="tag-count">(${count})</span>`;
    } else {
        btn.classList.remove('has-filters');
        if (label) label.textContent = clLocaleText("ui.tags");
    }
}

function updatePygFiltersButton() {
    const btn = document.getElementById('pygFiltersBtn');
    if (!btn) return;
    const count = [pygFilterHideOwned, pygFilterHidePossible, !pygSortDescending].filter(Boolean).length;
    btn.classList.toggle('has-filters', count > 0);
    const span = btn.querySelector('span');
    if (span) span.textContent = count > 0 ? clLocaleText("ui.features-a644e97c", { p0: (count) }) : clLocaleText("ui.features");
}

// ========================================
// PREVIEW MODAL
// ========================================

let pygDetailFetchToken = 0;

function smartCard(hit) {
    const detail = hit._fullDetail || hit;
    const definition = detail.personality;
    const fields = publicCardFields({
        name:definition?.name || hit.displayName, creator:detail.owner?.username || detail.owner?.displayName,
        description:definition?.persona, scenario:definition?.scenario, first_mes:definition?.greeting,
        alternate_greetings:definition?.alternateGreetings, mes_example:definition?.mesExample,
    });
    return onlineCard('pygmalion', hit.id, fields, { avatarUrl:hit.avatarUrl ? getAvatarUrl(hit.avatarUrl) : null });
}

function openPreviewModal(hit) {
    pygSelectedChar = hit;

    const modal = document.getElementById('pygCharModal');
    if (!modal) return;
    attachLocalComparison(modal, 'pygImportBtn', () => smartCard(hit));
    CoreAPI.resetBrowseSectionCollapseState(modal);

    const name = hit.displayName || hit.personality?.name || 'Unknown';
    const owner = hit.owner || {};
    const creator = owner.username || owner.displayName || 'Unknown';
    const avatarUrl = hit.avatarUrl ? getAvatarUrl(hit.avatarUrl) : '/img/ai4.png';
    const pygUrl = getCharacterPageUrl(hit.id);
    const inLibrary = isCharInLocalLibrary(hit);
    const possibleMatch = !inLibrary && view.isCharPossibleMatch(hit.name || '', creator);

    try {
        const tagline = stripHtml(hit.description || '');
        const tags = hit.tags || [];
        const downloads = formatNumber(hit.downloads || 0);
        const stars = formatNumber(hit.stars || 0);
        const views = formatNumber(hit.views || 0);
        const chats = formatNumber(hit.chatCount || 0);

        const createdDate = hit.approvedAt
            ? new Date(parseInt(hit.approvedAt, 10) * 1000).toLocaleDateString()
            : '';

        // Header
        const avatarImg = document.getElementById('pygCharAvatar');
        if (avatarImg) {
            avatarImg.src = avatarUrl;
            avatarImg.onerror = () => { avatarImg.src = '/img/ai4.png'; };
            BrowseView.adjustPortraitPosition(avatarImg);
        }
        const nameEl = document.getElementById('pygCharName');
        if (nameEl) nameEl.textContent = name;
        const creatorEl = document.getElementById('pygCharCreator');
        if (creatorEl) {
            creatorEl.textContent = creator;
            creatorEl.href = '#';
            creatorEl.title = clLocaleText("ui.click-to-see-all-characters-by-adeb0408", { p0: (creator) });
            creatorEl.dataset.ownerId = owner.id || '';
        }
        // External profile link
        const creatorExternal = document.getElementById('pygCreatorExternal');
        if (creatorExternal) {
            creatorExternal.href = creator ? `${PYGMALION_SITE_BASE}/user/${encodeURIComponent(creator)}` : '#';
        }
        const openBtn = document.getElementById('pygOpenInBrowserBtn');
        if (openBtn) openBtn.href = pygUrl;

        // Tagline
        const taglineSection = document.getElementById('pygCharTaglineSection');
        const taglineEl = document.getElementById('pygCharTagline');
        if (taglineSection) {
            if (tagline) {
                taglineSection.style.display = 'block';
                if (taglineEl) taglineEl.textContent = tagline;
            } else {
                taglineSection.style.display = 'none';
            }
        }

        // Stats
        const downloadsEl = document.getElementById('pygCharDownloads');
        if (downloadsEl) downloadsEl.textContent = downloads;
        const starsEl = document.getElementById('pygCharStars');
        if (starsEl) starsEl.textContent = stars;
        const viewsEl = document.getElementById('pygCharViews');
        if (viewsEl) viewsEl.textContent = views;
        const chatsEl = document.getElementById('pygCharChats');
        if (chatsEl) chatsEl.textContent = chats;
        const dateEl = document.getElementById('pygCharDate');
        if (dateEl) dateEl.textContent = createdDate || clLocaleText("ui.unknown");

        // Source
        const sourceEl = document.getElementById('pygCharSource');
        const sourceSection = document.getElementById('pygCharSourceStat');
        if (sourceSection) {
            if (hit.source) {
                sourceSection.style.display = 'flex';
                if (sourceEl) sourceEl.textContent = hit.source;
            } else {
                sourceSection.style.display = 'none';
            }
        }

        // Gallery count
        const galleryImages = getGalleryImages(hit);
        const galleryStat = document.getElementById('pygCharGalleryStat');
        const galleryCountEl = document.getElementById('pygCharGalleryCount');
        if (galleryStat) {
            if (galleryImages.length > 0) {
                galleryStat.style.display = 'flex';
                if (galleryCountEl) galleryCountEl.textContent = String(galleryImages.length);
            } else {
                galleryStat.style.display = 'none';
            }
        }
        renderPygGalleryGrid(galleryImages);

        // Greetings stat
        const greetingsStat = document.getElementById('pygCharGreetingsStat');
        const greetingsCount = document.getElementById('pygCharGreetingsCount');
        const altGreetings = Array.isArray(hit.personality?.alternateGreetings) ? hit.personality.alternateGreetings.filter(Boolean) : [];
        if (greetingsStat) {
            if (altGreetings.length > 0) {
                greetingsStat.style.display = 'flex';
                if (greetingsCount) greetingsCount.textContent = String(altGreetings.length + 1);
            } else {
                greetingsStat.style.display = 'none';
            }
        }

        // Tags
        const tagsEl = document.getElementById('pygCharTags');
        if (tagsEl) {
            tagsEl.innerHTML = tags.map(t => `<span class="browse-tag">${escapeHtml(t)}</span>`).join('');
            requestAnimationFrame(() => applyTagsClamp(tagsEl));
        }

        // Populate definition sections from full character detail (if available)
        const p = hit.personality || {};
        populateDefinitionSections(name, p, altGreetings);

        // Import button state
        const importBtn = document.getElementById('pygImportBtn');
        if (importBtn) {
            if (inLibrary) {
                importBtn.innerHTML = ("<i class=\"fa-solid fa-check\"></i>" + " " + clLocaleMarkup("ui.in-library-c6672811", []) + "");
                importBtn.classList.add('secondary');
                importBtn.classList.remove('primary', 'warning');
            } else if (possibleMatch) {
                importBtn.innerHTML = ("<i class=\"fa-solid fa-download\"></i>" + " " + clLocaleMarkup("ui.import-possible-match-6c8c9a87", []) + "");
                importBtn.classList.add('warning');
                importBtn.classList.remove('primary', 'secondary');
            } else {
                importBtn.innerHTML = ("<i class=\"fa-solid fa-download\"></i>" + " " + clLocaleMarkup("ui.import", []) + "");
                importBtn.classList.add('primary');
                importBtn.classList.remove('secondary', 'warning');
            }
            importBtn.disabled = false;
        }
    } catch (err) {
        console.error('[PygBrowse] Error populating preview modal:', err);
    }

    // Skeletons only when we know the network wait is coming (no inline personality).
    if (!hit.personality) {
        const _descSection = document.getElementById('pygCharDescriptionSection');
        const _descEl = document.getElementById('pygCharDescription');
        const _firstMsgSection = document.getElementById('pygCharFirstMsgSection');
        const _firstMsgEl = document.getElementById('pygCharFirstMsg');
        const _examplesSection = document.getElementById('pygCharExamplesSection');
        const _examplesEl = document.getElementById('pygCharExamples');
        if (_descSection && _descEl) { _descSection.style.display = 'block'; _descEl.innerHTML = skeletonLines(3); }
        if (_firstMsgSection && _firstMsgEl) { _firstMsgSection.style.display = 'block'; _firstMsgEl.innerHTML = skeletonLines(4); }
        if (_examplesSection && _examplesEl) { _examplesSection.style.display = 'block'; _examplesEl.innerHTML = skeletonLines(3); }
    }

    modal.classList.remove('hidden');
    const charBody = modal.querySelector('.browse-char-body');
    if (charBody) charBody.scrollTop = 0;

    // Search results don't include personality - always fetch full detail
    if (!hit.personality) {
        const fetchToken = ++pygDetailFetchToken;
        fetchAndPopulateDetails(hit, fetchToken);
    }
}

function renderPygGalleryGrid(galleryImages) {
    const section = document.getElementById('pygCharGallerySection');
    const grid = document.getElementById('pygCharGalleryGrid');
    const label = document.getElementById('pygCharGalleryLabel');
    if (!section || !grid) return;
    if (galleryImages.length > 0) {
        section.style.display = 'block';
        if (label) label.textContent = `(${galleryImages.length})`;
        grid.innerHTML = galleryImages.map(img =>
            `<div class="browse-gallery-cell"><img data-cl-i18n-alt="ui.gallery-image-ad79a321" data-cl-i18n-title="ui.gallery-image-ad79a321" class="browse-gallery-thumb" src="${escapeHtml(img.url)}" alt="Gallery image" title="Gallery image" loading="lazy" onload="this.parentElement.classList.add('loaded')" onerror="this.parentElement.classList.add('load-failed')"></div>`
        ).join('');
    } else {
        section.style.display = 'none';
        grid.innerHTML = '';
    }
}

function populateDefinitionSections(name, p, altGreetings) {
    // RAF defer so safePurify doesnt block the modal-open paint frame.
    requestAnimationFrame(() => {
        // Creator's Notes - hide the section when empty, like every other section here.
        const creatorNotesSection = document.getElementById('pygCharCreatorNotesSection');
        const creatorNotesEl = document.getElementById('pygCharCreatorNotes');
        if (creatorNotesEl) {
            if (p.characterNotes && p.characterNotes.trim()) {
                if (creatorNotesSection) creatorNotesSection.style.display = 'block';
                if (!creatorNotesEl.querySelector('iframe')) creatorNotesEl.innerHTML = skeletonLines(3);
                deferCall(creatorNotesEl, () => renderCreatorNotesSecure(p.characterNotes, name, creatorNotesEl));
            } else {
                if (creatorNotesSection) creatorNotesSection.style.display = 'none';
                cleanupCreatorNotesContainer(creatorNotesEl);
                creatorNotesEl.innerHTML = '';
            }
        }

        // Description (persona)
        const descSection = document.getElementById('pygCharDescriptionSection');
        const descEl = document.getElementById('pygCharDescription');
        if (descSection) {
            if (p.persona) {
                descSection.style.display = 'block';
                if (descEl) deferCall(descEl, () => renderCardHtmlSecure(p.persona, name, descEl));
            } else {
                descSection.style.display = 'none';
            }
        }

        // First Message
        const firstMsgSection = document.getElementById('pygCharFirstMsgSection');
        const firstMsgEl = document.getElementById('pygCharFirstMsg');
        if (firstMsgSection) {
            if (p.greeting) {
                firstMsgSection.style.display = 'block';
                if (firstMsgEl) deferRender(firstMsgEl, () => safePurify(formatRichText(p.greeting, name, true), BROWSE_PURIFY_CONFIG));
            } else {
                firstMsgSection.style.display = 'none';
            }
        }
    });

    // Alternate Greetings
    const altSection = document.getElementById('pygCharAltGreetingsSection');
    const altEl = document.getElementById('pygCharAltGreetings');
    const altCountEl = document.getElementById('pygCharAltGreetingsCount');
    if (altSection) {
        if (altGreetings.length > 0) {
            altSection.style.display = 'block';
            if (altCountEl) altCountEl.textContent = `(${altGreetings.length})`;
            CoreAPI.setBrowseAltGreetings(altGreetings);
            if (altEl) {
                const buildPreview = (text) => {
                    const cleaned = (text || '').replace(/\s+/g, ' ').trim();
                    if (!cleaned) return 'No content';
                    return cleaned.length > 90 ? `${cleaned.slice(0, 87)}...` : cleaned;
                };
                altEl.innerHTML = altGreetings.map((greeting, idx) => {
                    const label = `#${idx + 1}`;
                    const preview = escapeHtml(buildPreview(greeting));
                    return `
                        <details class="browse-alt-greeting" data-greeting-idx="${idx}">
                            <summary>
                                <span class="browse-alt-greeting-index">${label}</span>
                                <span class="browse-alt-greeting-preview">${preview}</span>
                                <span class="browse-alt-greeting-chevron"><i class="fa-solid fa-chevron-down"></i></span>
                            </summary>
                            <div class="browse-alt-greeting-body"></div>
                        </details>
                    `;
                }).join('');
                altEl.querySelectorAll('details.browse-alt-greeting').forEach(details => {
                    details.addEventListener('toggle', function onToggle() {
                        if (!details.open) return;
                        const body = details.querySelector('.browse-alt-greeting-body');
                        if (body && !body.dataset.rendered) {
                            const idx = parseInt(details.dataset.greetingIdx, 10);
                            if (altGreetings[idx] != null) {
                                deferRender(body, () => safePurify(formatRichText(altGreetings[idx], name, true), BROWSE_PURIFY_CONFIG));
                            }
                            body.dataset.rendered = '1';
                        }
                    }, { once: true });
                });
            }
        } else {
            altSection.style.display = 'none';
            CoreAPI.setBrowseAltGreetings([]);
        }
    }

    // Second RAF: alt-greetings above is cheap sync, but mes_example is another safePurify heavy field.
    requestAnimationFrame(() => {
        const examplesSection = document.getElementById('pygCharExamplesSection');
        const examplesEl = document.getElementById('pygCharExamples');
        if (examplesSection) {
            if (p.mesExample) {
                examplesSection.style.display = 'block';
                if (examplesEl) deferRender(examplesEl, () => safePurify(formatRichText(p.mesExample, name, true), BROWSE_PURIFY_CONFIG));
            } else {
                examplesSection.style.display = 'none';
            }
        }
    });
}

async function fetchAndPopulateDetails(hit, stalenessToken) {
    if (!hit.id) return;

    try {
        await ensureFreshPygToken();
        const data = await fetchCharacterDetail(hit.id, undefined, pygToken || undefined);
        if (stalenessToken !== pygDetailFetchToken) return;
        if (!data?.character) return;

        const char = data.character;
        const name = char.personality?.name || char.displayName || 'Unknown';

        // Store full data on selected char for import
        if (pygSelectedChar?.id === hit.id) {
            pygSelectedChar._fullDetail = char;
        }

        const p = char.personality || {};
        const altGreetings = Array.isArray(p.alternateGreetings) ? p.alternateGreetings.filter(Boolean) : [];
        populateDefinitionSections(name, p, altGreetings);

        // Update gallery count with full data
        const galleryImages = getGalleryImages(char);
        const galleryStat = document.getElementById('pygCharGalleryStat');
        const galleryCountEl = document.getElementById('pygCharGalleryCount');
        if (galleryStat && galleryImages.length > 0) {
            galleryStat.style.display = 'flex';
            if (galleryCountEl) galleryCountEl.textContent = String(galleryImages.length);
        }
        renderPygGalleryGrid(galleryImages);

        // Update greetings stat
        const greetingsStat = document.getElementById('pygCharGreetingsStat');
        const greetingsCount = document.getElementById('pygCharGreetingsCount');
        if (greetingsStat && altGreetings.length > 0) {
            greetingsStat.style.display = 'flex';
            if (greetingsCount) greetingsCount.textContent = String(altGreetings.length + 1);
        }

        // Update source
        const sourceEl = document.getElementById('pygCharSource');
        const sourceStat = document.getElementById('pygCharSourceStat');
        if (sourceStat && char.source) {
            sourceStat.style.display = 'flex';
            if (sourceEl) sourceEl.textContent = char.source;
        }

    } catch (err) {
        debugLog('[PygBrowse] Detail fetch error:', err);
        if (stalenessToken === pygDetailFetchToken) {
            const descEl = document.getElementById('pygCharDescription');
            if (descEl) descEl.innerHTML = '<em data-cl-i18n-text="ui.could-not-load-character-definition-the-character" style="color: var(--text-secondary, #888)">Could not load character definition. The character can still be imported with basic info.</em>';
        }
    }
}

function cleanupPygCharModal() {
    BrowseView.closeAvatarViewer();
    CoreAPI.setBrowseAltGreetings(null);
    const sectionIds = [
        'pygCharDescription',
        'pygCharFirstMsg',
        'pygCharAltGreetings',
        'pygCharExamples',
        'pygCharTags',
        'pygCharGalleryGrid',
    ];
    for (const id of sectionIds) {
        const el = document.getElementById(id);
        if (el) el.innerHTML = '';
    }
    const notesEl = document.getElementById('pygCharCreatorNotes');
    if (notesEl) cleanupCreatorNotesContainer(notesEl);
}

function closePreviewModal() {
    pygDetailFetchToken++;
    cleanupPygCharModal();
    const modal = document.getElementById('pygCharModal');
    if (modal) modal.classList.add('hidden');
    pygSelectedChar = null;
}

// ========================================
// IMPORT
// ========================================

async function importCharacter(charData) {
    if (!charData?.id) return;

    const importBtn = document.getElementById('pygImportBtn');
    if (importBtn) {
        importBtn.disabled = true;
        importBtn.innerHTML = ("<i class=\"fa-solid fa-spinner fa-spin\"></i>" + " " + clLocaleMarkup("ui.checking", []) + "");
    }

    try {
        const provider = CoreAPI.getProvider('pygmalion');
        if (!provider?.importCharacter) throw new Error('Pygmalion provider not available');


        // Pre-import duplicate check
        if (!await reviewOnlineImport(smartCard(charData))) return;

        if (importBtn) importBtn.innerHTML = ("<i class=\"fa-solid fa-spinner fa-spin\"></i>" + " " + clLocaleMarkup("ui.importing-89a91ff8", []) + "");

        // Use full detail if fetched, otherwise pass search hit
        const fullChar = charData._fullDetail || charData;
        const result = await provider.importCharacter(charData.id, fullChar);
        if (!result.success) throw new Error(result.error || 'Import failed');

        const hasGallery = result.hasGallery;
        const mediaUrls = result.embeddedMediaUrls || [];
        const galleryPageUrls = result.galleryPageUrls || [];
        const showSummary = (hasGallery || mediaUrls.length > 0 || galleryPageUrls.length > 0)
            && getSetting('importMediaAction') !== 'none';

        const summaryArgs = {
            galleryCharacters: hasGallery ? [{
                name: result.characterName,
                fullPath: result.fullPath,
                provider: provider,
                linkInfo: { id: result.providerCharId, fullPath: result.fullPath },
                url: getCharacterPageUrl(result.providerCharId),
                avatar: result.fileName,
                galleryId: result.galleryId
            }] : [],
            mediaCharacters: (mediaUrls.length > 0 || galleryPageUrls.length > 0) ? [{
                name: result.characterName,
                avatar: result.fileName,
                avatarUrl: result.avatarUrl,
                mediaUrls: mediaUrls,
                galleryPageUrls: galleryPageUrls,
                galleryId: result.galleryId,
                cardData: result.cardData
            }] : []
        };

        await finishBrowseImport({
            view,
            summaryArgs,
            showSummary,
            closePreview: closePreviewModal,
            importBtn,
            characterName: result.characterName,
            avatarFileName: result.fileName,
            markImported: () => markCardAsImported(charData.id),
        });

    } catch (err) {
        console.error('[PygBrowse] Import failed:', err);
        showToast(clLocaleText("ui.import-failed-6b6cfa63", { p0: (err.message) }), 'error');
        if (importBtn) {
            importBtn.disabled = false;
            importBtn.innerHTML = ("<i class=\"fa-solid fa-download\"></i>" + " " + clLocaleMarkup("ui.import", []) + "");
        }
    }
}

function markCardAsImported(charId) {
    for (const gridId of ['pygGrid', 'pygFollowingGrid']) {
        const grid = document.getElementById(gridId);
        if (!grid) continue;
        const card = grid.querySelector(`[data-pyg-id="${CSS.escape(String(charId))}"]`);
        if (!card) continue;
        card.classList.add('in-library');
        card.classList.remove('possible-library');
        let badgesEl = card.querySelector('.browse-feature-badges');
        if (!badgesEl) {
            const imgWrap = card.querySelector('.browse-card-image');
            if (imgWrap) {
                imgWrap.insertAdjacentHTML('beforeend', '<div class="browse-feature-badges"></div>');
                badgesEl = imgWrap.querySelector('.browse-feature-badges');
            }
        }
        if (badgesEl) {
            badgesEl.querySelector('.possible-library')?.remove();
            if (!badgesEl.querySelector('.in-library')) {
                badgesEl.insertAdjacentHTML('afterbegin', '<span data-cl-i18n-title="ui.in-your-library" class="browse-feature-badge in-library" title="In Your Library"><i class="fa-solid fa-check"></i></span>');
            }
        }
    }
}

// ========================================
// AUTHOR FILTER
// ========================================

let pygAuthorFilter = null;
let pygAuthorOwnerId = null;
let pygAuthorSort = 'approved_at';

function filterByAuthor(authorName, ownerId) {
    closePreviewModal();
    pygAuthorFilter = authorName;
    pygAuthorOwnerId = ownerId || null;
    view._cdRef = { ownerId: pygAuthorOwnerId, name: authorName };
    pygCurrentSearch = '';
    pygCurrentPage = 0;

    const input = document.getElementById('pygSearchInput');
    if (input) input.value = '';

    const clearBtn = document.getElementById('pygClearSearchBtn');
    if (clearBtn) clearBtn.classList.add('hidden');

    const banner = document.getElementById('pygAuthorBanner');
    const bannerName = document.getElementById('pygAuthorBannerName');
    if (banner) {
        banner.classList.remove('hidden');
        window.pushOverlayGuard?.();
        if (bannerName) bannerName.textContent = authorName;
    }

    // Reset author sort to newest
    pygAuthorSort = 'approved_at';
    const authorSortEl = document.getElementById('pygAuthorSortSelect');
    if (authorSortEl) authorSortEl.value = 'approved_at';

    // Update follow button
    updatePygFollowButton(ownerId);

    loadCharacters(false);
}

function clearAuthorFilter() {
    pygAuthorFilter = null;
    pygAuthorOwnerId = null;
    pygCurrentSearch = '';
    pygCurrentPage = 0;

    const input = document.getElementById('pygSearchInput');
    if (input) input.value = '';
    const clearBtn = document.getElementById('pygClearSearchBtn');
    if (clearBtn) clearBtn.classList.add('hidden');
    const banner = document.getElementById('pygAuthorBanner');
    if (banner) banner.classList.add('hidden');

    const followBtn = document.getElementById('pygFollowAuthorBtn');
    if (followBtn) followBtn.style.display = 'none';

    if (_returnToFollowing) {
        _returnToFollowing = false;
        switchPygViewMode('following');
        return;
    }

    loadCharacters(false);
}

function updateNsfwToggle() {
    const btn = document.getElementById('pygNsfwToggle');
    if (!btn) return;

    if (pygNsfwEnabled) {
        btn.classList.add('active');
        btn.innerHTML = '<i class="fa-solid fa-fire"></i> <span data-cl-i18n-text="ui.nsfw-on">NSFW On</span>';
        btn.title = clLocaleText("ui.nsfw-content-enabled-requires-auth-token-ef53f84e");
    } else {
        btn.classList.remove('active');
        btn.innerHTML = '<i class="fa-solid fa-shield-halved"></i> <span data-cl-i18n-text="ui.sfw-only">SFW Only</span>';
        btn.title = clLocaleText("ui.showing-sfw-only-click-to-include-e6368d52");
    }

    // Grey out if no token
    btn.style.opacity = pygToken ? '' : '0.5';
}

// ========================================
// VIEW MODE SWITCHING
// ========================================

async function switchPygViewMode(mode) {
    loadPygToken();
    pygViewMode = mode;

    document.querySelectorAll('.pyg-view-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.pygView === mode);
    });

    const browseSection = document.getElementById('pygBrowseSection');
    const followingSection = document.getElementById('pygFollowingSection');

    const browseSortEl = document.getElementById('pygSortSelect');
    const followingSortEl = document.getElementById('pygFollowingSortSelect');

    const bsTarget = browseSortEl?._customSelect?.container || browseSortEl;
    const fsTarget = followingSortEl?._customSelect?.container || followingSortEl;

    if (mode === 'browse') {
        browseSection?.classList.remove('hidden');
        followingSection?.classList.add('hidden');

        if (bsTarget) bsTarget.classList.remove('browse-filter-hidden');
        if (fsTarget) fsTarget.classList.add('browse-filter-hidden');

        const grid = document.getElementById('pygGrid');
        if (grid) {
            renderSkeletonGrid(grid);
        }

        pygCharacters = [];
        pygCurrentPage = 0;
        loadCharacters(false);

    } else if (mode === 'following') {
        browseSection?.classList.add('hidden');
        followingSection?.classList.remove('hidden');

        if (bsTarget) bsTarget.classList.add('browse-filter-hidden');
        if (fsTarget) fsTarget.classList.remove('browse-filter-hidden');

        if (pygFollowingCharacters.length === 0) {
            loadPygFollowingTimeline();
        } else {
            renderPygFollowing();
        }
    }
}

// ========================================
// FOLLOWING TIMELINE
// ========================================

async function loadPygFollowingTimeline(forceRefresh = false) {
    await ensureFreshPygToken();
    if (!pygToken) {
        renderPygFollowingEmpty('login');
        return;
    }

    if (pygFollowingLoading) return;
    pygFollowingLoading = true;

    const grid = document.getElementById('pygFollowingGrid');
    const loadMoreContainer = document.getElementById('pygFollowingLoadMore');

    if (forceRefresh) {
        pygFollowingCharacters = [];
        pygFollowedUsers = [];
    }

    if (grid) {
        renderSkeletonGrid(grid);
    }

    let shouldRetry = false;
    try {
        // Fetch all followed users (paginated)
        if (pygFollowedUsers.length === 0) {
            let page = 0;
            let hasMore = true;
            const allUsers = [];

            while (hasMore) {
                const resp = await getFollowedUsers(pygToken, { pageNumber: page, pageSize: 50 });
                const users = resp.users || [];
                allUsers.push(...users);
                hasMore = users.length >= 50;
                page++;
                if (page > 20) break; // safety cap
            }

            pygFollowedUsers = allUsers;
            debugLog('[PygFollowing] Following', allUsers.length, 'users');
        }

        if (pygFollowedUsers.length === 0) {
            renderPygFollowingEmpty('no_follows');
            pygFollowingLoading = false;
            return;
        }

        // Fetch characters from each followed user (batched)
        const existingIds = new Set(pygFollowingCharacters.map(c => c.id));
        const BATCH_SIZE = 5;

        for (let i = 0; i < pygFollowedUsers.length; i += BATCH_SIZE) {
            const batch = pygFollowedUsers.slice(i, i + BATCH_SIZE);
            const promises = batch.map(async (user) => {
                try {
                    const userId = user.id || user.userId;
                    if (!userId) return [];
                    const data = await fetchCharactersByOwner(userId, 'approved_at', 0, pygToken || undefined);
                    return (data?.characters || []).map(c => ({
                        ...c,
                        _followedAuthor: user.username || user.displayName || '',
                        _followedAuthorId: userId,
                    }));
                } catch (e) {
                    debugLog('[PygFollowing] Error fetching from user:', e.message);
                    return [];
                }
            });

            const results = await Promise.all(promises);
            for (const chars of results) {
                for (const c of chars) {
                    if (!existingIds.has(c.id)) {
                        existingIds.add(c.id);
                        pygFollowingCharacters.push(c);
                    }
                }
            }
        }

        debugLog('[PygFollowing] Total characters from followed authors:', pygFollowingCharacters.length);

        if (pygFollowingCharacters.length === 0) {
            renderPygFollowingEmpty('empty');
            pygFollowingLoading = false;
            return;
        }

        renderPygFollowing();

    } catch (err) {
        console.error('[PygFollowing] Error loading timeline:', err);

        if (err.authFailed) {
            const recovered = await attemptTokenRecovery();
            if (recovered) {
                debugLog('[PygFollowing] Token recovered, retrying');
                shouldRetry = true;
            } else {
                showToast(clLocaleText("ui.pygmalion-token-expired-please-re-authenticate-70b79404"), 'warning', 5000);
                openPygTokenModal();
                renderPygFollowingEmpty('login');
            }
        } else {
            if (grid) {
                renderBrowseError(grid, {
                    provider: 'pygmalion',
                    error: err,
                    title: clLocaleText("ui.error-loading-timeline-4161029a"),
                    view: 'timeline',
                    flags: { token: !!pygToken, nsfw: pygNsfwEnabled },
                    retry: () => loadPygFollowingTimeline(true),
                });
            }
        }
    } finally {
        pygFollowingLoading = false;
        pygmalionBrowseView.updateLoadMoreVisibility('pygFollowingLoadMore', false, true);
    }

    if (shouldRetry) {
        loadPygFollowingTimeline(true);
    }
}

function renderPygFollowingEmpty(reason) {
    const grid = document.getElementById('pygFollowingGrid');
    if (!grid) return;

    if (reason === 'login') {
        grid.innerHTML = `
            <div class="chub-timeline-empty">
                <i class="fa-solid fa-key"></i>
                <h3 data-cl-i18n-text="ui.token-required">Token Required</h3>
                <p data-cl-i18n-text="ui.add-your-pygmalion-session-token-to-75fe4228">Add your Pygmalion session token to see new characters from authors you follow.</p>
                <button data-cl-i18n-text="ui.add-token" class="action-btn primary" id="pygFollowingLoginBtn">
                    <i class="fa-solid fa-key"></i> Add Token
                </button>
            </div>
        `;
        document.getElementById('pygFollowingLoginBtn')?.addEventListener('click', () => openPygTokenModal());
    } else if (reason === 'no_follows') {
        grid.innerHTML = `
            <div class="chub-timeline-empty">
                <i class="fa-solid fa-user-plus"></i>
                <h3 data-cl-i18n-text="ui.no-followed-authors">No Followed Authors</h3>
                <p data-cl-i18n-text="ui.follow-some-character-creators-to-see-d4ba4edd">Follow some character creators to see their new characters here!</p>
                <a data-cl-i18n-text="ui.find-authors-on-pygmalion-f5295115" href="https://pygmalion.chat" target="_blank" class="action-btn primary">
                    <i class="fa-solid fa-external-link"></i> Find Authors on Pygmalion
                </a>
            </div>
        `;
    } else {
        grid.innerHTML = `
            <div class="chub-timeline-empty">
                <i class="fa-solid fa-inbox"></i>
                <h3 data-cl-i18n-text="ui.no-characters-yet">No Characters Yet</h3>
                <p data-cl-i18n-text="ui.authors-you-follow-haven-t-posted-309fec07">Authors you follow haven't posted characters yet.</p>
            </div>
        `;
    }
}

function sortPygFollowingCharacters(characters) {
    const sorted = [...characters];
    switch (pygFollowingSort) {
        case 'newest':
            return sorted.sort((a, b) => (parseInt(b.approvedAt || '0', 10)) - (parseInt(a.approvedAt || '0', 10)));
        case 'oldest':
            return sorted.sort((a, b) => (parseInt(a.approvedAt || '0', 10)) - (parseInt(b.approvedAt || '0', 10)));
        case 'name_asc':
            return sorted.sort((a, b) => (a.displayName || '').localeCompare(b.displayName || ''));
        case 'name_desc':
            return sorted.sort((a, b) => (b.displayName || '').localeCompare(a.displayName || ''));
        case 'downloads':
            return sorted.sort((a, b) => (b.downloads || 0) - (a.downloads || 0));
        case 'stars':
            return sorted.sort((a, b) => (b.stars || 0) - (a.stars || 0));
        default:
            return sorted;
    }
}

function _handleFollowingCardClick(e) {
    const creatorLink = e.target.closest('.browse-card-creator-link');
    if (creatorLink) {
        e.stopPropagation();
        const author = creatorLink.dataset.author;
        const ownerId = creatorLink.dataset.ownerId;
        if (author) {
            switchPygViewMode('browse');
            filterByAuthor(author, ownerId);
        }
        return;
    }
    const card = e.target.closest('.browse-card');
    if (card) {
        const charId = card.dataset.pygId;
        const hit = pygFollowingCharacters.find(c => c.id === charId);
        if (hit) openPreviewModal(hit);
    }
}

function renderPygFollowing() {
    const grid = document.getElementById('pygFollowingGrid');
    if (!grid) return;

    // Client-side tag + hide-owned filtering
    const includeTags = [...pygIncludeTags];
    const excludeTags = [...pygExcludeTags];
    for (const t of getProviderExcludeTags('pygmalion')) {
        if (!excludeTags.includes(t)) excludeTags.push(t);
    }
    const anyFilterActive = pygFilterHideOwned || pygFilterHidePossible || includeTags.length > 0 || excludeTags.length > 0;

    let filtered;
    if (anyFilterActive) {
        filtered = pygFollowingCharacters.filter(c => {
            if (pygFilterHideOwned && isCharInLocalLibrary(c)) return false;
            if (pygFilterHidePossible && isCharPossibleMatchObj(c)) return false;
            if (includeTags.length > 0 || excludeTags.length > 0) {
                const charTags = (c.tags || []).map(t => t.toLowerCase());
                if (includeTags.length > 0 && !includeTags.every(t => charTags.includes(t.toLowerCase()))) return false;
                if (excludeTags.length > 0 && excludeTags.some(t => charTags.includes(t.toLowerCase()))) return false;
            }
            return true;
        });
    } else {
        filtered = pygFollowingCharacters.slice();
    }

    let sorted = sortPygFollowingCharacters(filtered);

    // NSFW filter
    if (!pygNsfwEnabled) {
        sorted = sorted.filter(c => !c.isSensitive);
    }

    if (sorted.length === 0 && pygFollowingCharacters.length > 0) {
        grid.innerHTML = `
            <div class="chub-timeline-empty">
                <i class="fa-solid fa-filter"></i>
                <h3 data-cl-i18n-text="ui.no-matching-characters">No Matching Characters</h3>
                <p data-cl-i18n-text="ui.no-characters-match-your-current-filters-try">No characters match your current filters. Try adjusting them.</p>
            </div>
        `;
        return;
    }

    grid.innerHTML = sorted.map(c => createPygCard(c)).join('');
    observeNewFollowingCards();
}

function observeNewFollowingCards() {
    const grid = document.getElementById('pygFollowingGrid');
    if (!grid) return;
    pygmalionBrowseView.observeImages(grid);
}

// ========================================
// TOKEN MANAGEMENT
// ========================================

function loadPygToken() {
    pygToken = getSetting('pygmalionToken') || null;

    if (!pygToken && pygNsfwEnabled) {
        pygNsfwEnabled = false;
    }
    updateNsfwToggle();
    updateLoginUI();
}

function savePygToken(token) {
    pygToken = token || null;
    setSetting('pygmalionToken', pygToken);
    updateLoginUI();
}

async function openPygTokenModal() {
    loadPygToken();

    pygPluginAvailable = await checkPluginAvailable(apiRequest);
    updateLoginUI();

    // Populate stored credentials if any
    const emailInput = document.getElementById('pygLoginEmail');
    if (emailInput && getSetting('pygmalionRememberCredentials')) {
        emailInput.value = getSetting('pygmalionEmail') || '';
    }

    const modal = document.getElementById('pygLoginModal');
    if (modal) {
        modal.classList.remove('hidden');
        window.pushOverlayGuard?.();
    }
}

function closePygTokenModal() {
    const modal = document.getElementById('pygLoginModal');
    if (modal) modal.classList.add('hidden');
}

function updateLoginUI() {
    // Plugin status
    const pluginOk = document.getElementById('pygPluginStatusOk');
    const pluginMissing = document.getElementById('pygPluginStatusMissing');
    const loginForm = document.getElementById('pygLoginForm');
    const loginBtn = document.getElementById('pygLoginBtn');

    if (pluginOk) pluginOk.style.display = pygPluginAvailable ? '' : 'none';
    if (pluginMissing) pluginMissing.style.display = pygPluginAvailable ? 'none' : '';
    if (loginForm) loginForm.classList.toggle('pyg-login-disabled', !pygPluginAvailable);
    if (loginBtn) loginBtn.disabled = !pygPluginAvailable || pygLoginInProgress;

    // Auto-expand manual token section when plugin unavailable
    const manualSection = document.querySelector('.pyg-manual-token-section');
    if (manualSection && !pygPluginAvailable) manualSection.open = true;

    // Login button state
    if (loginBtn) {
        loginBtn.innerHTML = pygLoginInProgress
            ? ("<i class=\"fa-solid fa-spinner fa-spin\"></i>" + " " + clLocaleMarkup("ui.logging-in-fdc871a3", []) + "")
            : ("<i class=\"fa-solid fa-sign-in-alt\"></i>" + " " + clLocaleMarkup("ui.log-in", []) + "");
    }

    // Token status area
    const statusArea = document.getElementById('pygTokenStatus');
    if (statusArea) {
        if (pygToken) {
            const ttl = getTokenTTL(pygToken);
            let ttlText;
            if (ttl === Infinity) {
                ttlText = 'no expiry';
            } else if (ttl <= 0) {
                ttlText = "<span data-cl-i18n-text=\"ui.expired-989159a2\" style=\"color: var(--cl-error-bright);\">expired</span>";
            } else {
                const min = Math.floor(ttl / 60);
                ttlText = min > 0 ? `${min}m remaining` : `${ttl}s remaining`;
            }
            statusArea.innerHTML = `
                <i class="fa-solid fa-check-circle" style="color: var(--cl-success-bright);"></i>
                <strong data-cl-i18n-text="ui.authenticated-2f077c9a">Authenticated</strong> ${clLocaleMarkup("ui.token-981d23b6", [(ttlText)])}
            `;
            statusArea.style.display = '';
        } else {
            statusArea.style.display = 'none';
        }
    }

}

// ========================================
// LOGIN / AUTO-REFRESH
// ========================================

async function loginWithCredentials(email, password) {
    if (pygLoginInProgress) return;
    // Password login rides cl-helper (/pyg-login); pasting a token is the no-cl-helper path. The
    // login modal already disables this path when its own probe says missing, so this mostly guards
    // the two probes disagreeing.
    if (!(await CoreAPI.ensureFeatureClHelper('pygmalion', 'login'))) return;
    pygLoginInProgress = true;
    updateLoginUI();

    try {
        const resp = await apiRequest(`${CL_HELPER_PLUGIN_BASE}/pyg-login`, 'POST', {
            username: email,
            password: password,
        });

        if (resp.status === 201) {
            const data = await resp.json();
            const token = data?.result?.id_token;
            if (!token) throw new Error('Login succeeded but no token in response');

            savePygToken(token);

            // Always remember credentials when logging in via this modal
            setSetting('pygmalionEmail', email);
            setSetting('pygmalionPassword', password);
            setSetting('pygmalionRememberCredentials', true);

            scheduleTokenRefresh(token, email, password);

            pygNsfwEnabled = getSetting('pygmalionNsfw') === true;
            updateNsfwToggle();

            showToast(clLocaleText("ui.logged-in-to-pygmalion-efae4e0f"), 'success');
            closePygTokenModal();

            pygFollowedUserIds = null;
            pygFollowedUsers = [];
            pygFollowingCharacters = [];
        } else if (resp.status === 422) {
            showToast(clLocaleText("ui.invalid-email-or-password-c4633c2a"), 'error');
        } else if (resp.status === 502) {
            showToast(clLocaleText("ui.pygmalion-auth-server-unreachable-7c44e04a"), 'error');
        } else {
            const text = await resp.text().catch(() => '');
            showToast(clLocaleText("ui.login-failed-77998912", { p0: (resp.status), p1: (text || 'Unknown error') }), 'error');
        }
    } catch (err) {
        console.error('[PygAuth] Login error:', err);
        showToast(clLocaleText("ui.login-error-0a8a2ad4", { p0: (err.message) }), 'error');
    } finally {
        pygLoginInProgress = false;
        updateLoginUI();
    }
}

function scheduleTokenRefresh(token, email, password) {
    clearTokenRefresh();

    const ttl = getTokenTTL(token);
    if (ttl === Infinity || ttl <= 0) return;

    // Re-login at 80% of lifetime (~48 min for 1h tokens)
    const refreshIn = Math.max(60, Math.floor(ttl * 0.8)) * 1000;
    debugLog('[PygAuth] Token refresh scheduled in', Math.floor(refreshIn / 1000), 'seconds');

    pygAutoRefreshTimer = setTimeout(async () => {
        debugLog('[PygAuth] Auto-refreshing token...');
        try {
            const resp = await apiRequest(`${CL_HELPER_PLUGIN_BASE}/pyg-login`, 'POST', {
                username: email,
                password: password,
            });

            if (resp.status === 201) {
                const data = await resp.json();
                const newToken = data?.result?.id_token;
                if (newToken) {
                    savePygToken(newToken);
                    scheduleTokenRefresh(newToken, email, password);
                    debugLog('[PygAuth] Token refreshed successfully');
                }
            } else {
                console.warn('[PygAuth] Token refresh failed:', resp.status);
            }
        } catch (e) {
            console.warn('[PygAuth] Token refresh error:', e);
        }
    }, refreshIn);
}

function clearTokenRefresh() {
    if (pygAutoRefreshTimer) {
        clearTimeout(pygAutoRefreshTimer);
        pygAutoRefreshTimer = null;
    }
}

/**
 * Attempt to recover from an expired token using stored credentials.
 * Unlike tryAutoLogin(), this is called reactively on auth failure
 * and always attempts re-login regardless of current token state.
 * @returns {Promise<boolean>} true if a new valid token was obtained
 */
async function attemptTokenRecovery() {
    if (!getSetting('pygmalionRememberCredentials')) return false;

    const email = getSetting('pygmalionEmail');
    const password = getSetting('pygmalionPassword');
    if (!email || !password) return false;

    if (!pygPluginAvailable) {
        pygPluginAvailable = await checkPluginAvailable(apiRequest);
        if (!pygPluginAvailable) return false;
    }

    debugLog('[PygAuth] Attempting token recovery...');

    try {
        const resp = await apiRequest(`${CL_HELPER_PLUGIN_BASE}/pyg-login`, 'POST', {
            username: email,
            password: password,
        });

        if (resp.status === 201) {
            const data = await resp.json();
            const token = data?.result?.id_token;
            if (token) {
                savePygToken(token);
                scheduleTokenRefresh(token, email, password);
                debugLog('[PygAuth] Token recovery successful');
                return true;
            }
        }
    } catch (e) {
        debugLog('[PygAuth] Token recovery failed:', e.message);
    }
    return false;
}

// Pyg id_tokens live 60 minutes, so the persisted token is usually stale by the next session,
// and the server rejects stale auth with a 500 (not 401), invisible to the authFailed recovery.
// Refresh before sending instead of burning a doomed request; without stored credentials the
// stale token is unusable, so stop sending it (same UX the reactive recovery-failure path has).
async function ensureFreshPygToken() {
    if (!pygToken || getTokenTTL(pygToken) > 60) return;
    await tryAutoLogin();
    if (pygToken && getTokenTTL(pygToken) > 60) return;
    pygToken = null;
    if (pygNsfwEnabled) {
        pygNsfwEnabled = false;
        updateNsfwToggle();
        showToast(clLocaleText("ui.pygmalion-token-expired-please-re-authenticate-8dd26819"), 'warning', 5000);
        openPygTokenModal();
    }
}

// The init-time load's freshness gate and activate's own call can overlap; share one login request
let pygAutoLoginInFlight = null;

function tryAutoLogin() {
    if (!pygAutoLoginInFlight) {
        pygAutoLoginInFlight = doAutoLogin().finally(() => { pygAutoLoginInFlight = null; });
    }
    return pygAutoLoginInFlight;
}

/**
 * Auto-login with stored credentials if plugin available and no valid token.
 * Called on activate() - runs silently, no toasts on failure.
 */
async function doAutoLogin() {
    if (pygToken && getTokenTTL(pygToken) > 60) return;
    if (!getSetting('pygmalionRememberCredentials')) return;

    const email = getSetting('pygmalionEmail');
    const password = getSetting('pygmalionPassword');
    if (!email || !password) return;

    pygPluginAvailable = await checkPluginAvailable(apiRequest);
    if (!pygPluginAvailable) return;

    debugLog('[PygAuth] Attempting auto-login with stored credentials...');

    try {
        const resp = await apiRequest(`${CL_HELPER_PLUGIN_BASE}/pyg-login`, 'POST', {
            username: email,
            password: password,
        });

        if (resp.status === 201) {
            const data = await resp.json();
            const token = data?.result?.id_token;
            if (token) {
                savePygToken(token);
                scheduleTokenRefresh(token, email, password);

                if (!pygNsfwEnabled && getSetting('pygmalionNsfw') === true) {
                    pygNsfwEnabled = true;
                    updateNsfwToggle();
                    // Reload with persisted NSFW preference if initial load was SFW-only
                    pygCurrentPage = 0;
                    loadCharacters(false);
                }

                debugLog('[PygAuth] Auto-login successful');
            }
        }
    } catch (e) {
        debugLog('[PygAuth] Auto-login failed:', e.message);
    }
}

// ========================================
// FOLLOW AUTHOR
// ========================================

let pygIsFollowingCurrentAuthor = false;
let pygFollowedUserIds = null; // Set<string> - cached followed user IDs

async function fetchPygFollowedUserIds() {
    await ensureFreshPygToken();
    if (!pygToken) return new Set();

    try {
        let page = 0;
        const ids = new Set();
        let hasMore = true;

        while (hasMore) {
            const resp = await getFollowedUsers(pygToken, { pageNumber: page, pageSize: 50 });
            const users = resp.users || [];
            for (const u of users) {
                if (u.id) ids.add(u.id);
            }
            hasMore = users.length >= 50;
            page++;
            if (page > 20) break;
        }

        pygFollowedUserIds = ids;
        debugLog('[PygFollow] Cached', ids.size, 'followed user IDs');
        return ids;
    } catch (e) {
        console.error('[PygFollow] Error fetching followed users:', e);
        return new Set();
    }
}

async function updatePygFollowButton(ownerId) {
    const followBtn = document.getElementById('pygFollowAuthorBtn');
    if (!followBtn) return;

    if (!pygToken || !ownerId) {
        followBtn.style.display = 'none';
        return;
    }

    followBtn.style.display = '';
    followBtn.disabled = true;
    followBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>';

    try {
        if (!pygFollowedUserIds) {
            await fetchPygFollowedUserIds();
        }
        pygIsFollowingCurrentAuthor = pygFollowedUserIds?.has(ownerId) || false;
    } catch (e) {
        debugLog('[PygFollow] Could not check follow status:', e);
        pygIsFollowingCurrentAuthor = false;
    }

    followBtn.disabled = false;
    if (pygIsFollowingCurrentAuthor) {
        followBtn.innerHTML = '<i class="fa-solid fa-heart"></i> <span data-cl-i18n-text="ui.following">Following</span>';
        followBtn.classList.add('following');
        followBtn.title = clLocaleText("ui.unfollow-this-author-ff945899");
    } else {
        followBtn.innerHTML = '<i class="fa-solid fa-heart"></i> <span data-cl-i18n-text="ui.follow">Follow</span>';
        followBtn.classList.remove('following');
        followBtn.title = clLocaleText("ui.follow-this-author-bf9cef01");
    }
}

async function togglePygFollowAuthor() {
    if (!pygToken) {
        showToast(clLocaleText("ui.login-required-to-follow-authors-44503801"), 'warning');
        openPygTokenModal();
        return;
    }

    if (!pygAuthorOwnerId) {
        showToast(clLocaleText("ui.cannot-determine-author-id-03b88e49"), 'warning');
        return;
    }

    const followBtn = document.getElementById('pygFollowAuthorBtn');
    if (followBtn) {
        followBtn.disabled = true;
        followBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>';
    }

    try {
        let result;
        try {
            await ensureFreshPygToken();
            result = await toggleFollowUser(pygToken, pygAuthorOwnerId);
        } catch (e) {
            if (e.authFailed) {
                showToast(clLocaleText("ui.pygmalion-token-expired-please-re-authenticate-8dd26819"), 'warning', 5000);
                openPygTokenModal();
            } else {
                showToast(clLocaleText("ui.follow-failed-227e8cb3", { p0: (e.message) }), 'error');
            }
            if (followBtn) {
                followBtn.disabled = false;
                followBtn.innerHTML = pygIsFollowingCurrentAuthor
                    ? '<i class="fa-solid fa-heart"></i> <span data-cl-i18n-text="ui.following">Following</span>'
                    : '<i class="fa-solid fa-heart"></i> <span data-cl-i18n-text="ui.follow">Follow</span>';
            }
            return;
        }
        pygIsFollowingCurrentAuthor = result.isFollowing ?? !pygIsFollowingCurrentAuthor;

        // Update cached set
        if (pygFollowedUserIds) {
            if (pygIsFollowingCurrentAuthor) {
                pygFollowedUserIds.add(pygAuthorOwnerId);
            } else {
                pygFollowedUserIds.delete(pygAuthorOwnerId);
            }
        }

        if (pygIsFollowingCurrentAuthor) {
            showToast(clLocaleText("ui.now-following-4485e2c3", { p0: (pygAuthorFilter) }), 'success');
            if (followBtn) {
                followBtn.innerHTML = '<i class="fa-solid fa-heart"></i> <span data-cl-i18n-text="ui.following">Following</span>';
                followBtn.classList.add('following');
            }
        } else {
            showToast(clLocaleText("ui.unfollowed-c5acf82c", { p0: (pygAuthorFilter) }), 'info');
            if (followBtn) {
                followBtn.innerHTML = '<i class="fa-solid fa-heart"></i> <span data-cl-i18n-text="ui.follow">Follow</span>';
                followBtn.classList.remove('following');
            }
        }

        // Invalidate following timeline cache
        pygFollowingCharacters = [];
        pygFollowedUsers = [];

        if (followBtn) followBtn.disabled = false;
    } catch (e) {
        console.error('[PygFollow] Error:', e);
        showToast(clLocaleText("ui.follow-action-failed-9f169bcb", { p0: (e.message) }), 'error');

        if (followBtn) {
            followBtn.disabled = false;
            followBtn.innerHTML = pygIsFollowingCurrentAuthor
                ? '<i class="fa-solid fa-heart"></i> <span data-cl-i18n-text="ui.following">Following</span>'
                : '<i class="fa-solid fa-heart"></i> <span data-cl-i18n-text="ui.follow">Follow</span>';
        }
    }
}

// ========================================
// EVENT WIRING
// ========================================

let modalEventsAttached = false;

function initPygView() {
    if (delegatesInitialized) return;
    delegatesInitialized = true;

    // Search
    on('pygSearchBtn', 'click', () => {
        const val = document.getElementById('pygSearchInput')?.value.trim() || '';
        pygCurrentSearch = val;
        pygCurrentPage = 0;

        // Clear author filter on new search
        if (pygAuthorFilter) {
            pygAuthorFilter = null;
            pygAuthorOwnerId = null;
            const banner = document.getElementById('pygAuthorBanner');
            if (banner) banner.classList.add('hidden');
        }

        const clearBtn = document.getElementById('pygClearSearchBtn');
        if (clearBtn) clearBtn.classList.toggle('hidden', !val);

        loadCharacters(false);
    });

    const searchInput = document.getElementById('pygSearchInput');
    if (searchInput) {
        searchInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                document.getElementById('pygSearchBtn')?.click();
            }
        });
    }

    on('pygClearSearchBtn', 'click', clearAuthorFilter);
    on('pygClearAuthorBtn', 'click', clearAuthorFilter);
    on('pygFollowAuthorBtn', 'click', togglePygFollowAuthor);

    // Sort (browse mode)
    const sortSelect = document.getElementById('pygSortSelect');
    if (sortSelect) {
        CoreAPI.initCustomSelect?.(sortSelect);
        sortSelect.addEventListener('change', () => {
            pygSortMode = sortSelect.value;
            pygCurrentPage = 0;
            loadCharacters(false);
        });
    }

    // Sort (following mode)
    const followingSortSelect = document.getElementById('pygFollowingSortSelect');
    if (followingSortSelect) {
        const wasHidden = followingSortSelect.classList.contains('browse-filter-hidden');
        CoreAPI.initCustomSelect?.(followingSortSelect);
        if (wasHidden && followingSortSelect._customSelect?.container) {
            followingSortSelect._customSelect.container.classList.add('browse-filter-hidden');
        }
        followingSortSelect.addEventListener('change', () => {
            pygFollowingSort = followingSortSelect.value;
            renderPygFollowing();
        });
    }

    // Sort (author filter)
    const authorSortSelect = document.getElementById('pygAuthorSortSelect');
    if (authorSortSelect) {
        CoreAPI.initCustomSelect?.(authorSortSelect);
        authorSortSelect.addEventListener('change', () => {
            pygAuthorSort = authorSortSelect.value;
            pygCurrentPage = 0;
            loadCharacters(false);
        });
    }

    // View mode toggle (Browse/Following)
    document.querySelectorAll('.pyg-view-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const newMode = btn.dataset.pygView;
            if (newMode === pygViewMode) return;

            if (newMode === 'following') {
                loadPygToken();
                if (!pygToken) {
                    showToast(clLocaleText("ui.session-token-required-for-following-click-51bd55fb"), 'warning');
                    openPygTokenModal();
                    return;
                }
            }

            switchPygViewMode(newMode);
            _returnToFollowing = false;
        });
    });

    // NSFW toggle
    on('pygNsfwToggle', 'click', () => {
        loadPygToken();
        if (!pygToken) {
            showToast(clLocaleText("ui.session-token-required-for-nsfw-content-2f2453b6"), 'warning');
            openPygTokenModal();
            return;
        }
        pygNsfwEnabled = !pygNsfwEnabled;
        setSetting('pygmalionNsfw', pygNsfwEnabled);
        updateNsfwToggle();
        if (pygViewMode === 'following') {
            renderPygFollowing();
        } else {
            pygCurrentPage = 0;
            loadCharacters(false);
        }
    });

    // Refresh
    on('pygRefreshBtn', 'click', () => {
        if (pygViewMode === 'following') {
            loadPygFollowingTimeline(true);
        } else {
            pygCurrentPage = 0;
            loadCharacters(false);
        }
    });

    // ── Tags dropdown ──
    const tagsDropdown = document.getElementById('pygTagsDropdown');
    const filtersDropdown = document.getElementById('pygFiltersDropdown');

    on('pygTagsBtn', 'click', (e) => {
        e.stopPropagation();
        CoreAPI.closeAllTopbarDropdowns();
        if (filtersDropdown) filtersDropdown.classList.add('hidden');
        if (tagsDropdown) tagsDropdown.classList.toggle('hidden');
    });

    if (tagsDropdown) tagsDropdown.addEventListener('click', (e) => e.stopPropagation());

    renderPygTagsList();

    const tagSearchInput = document.getElementById('pygTagsSearchInput');
    if (tagSearchInput) {
        const debouncedFilter = debounce((val) => renderPygTagsList(val), 200);
        tagSearchInput.addEventListener('input', () => debouncedFilter(tagSearchInput.value));
    }

    on('pygTagsClearBtn', 'click', () => {
        pygIncludeTags.clear();
        pygExcludeTags.clear();
        renderPygTagsList(document.getElementById('pygTagsSearchInput')?.value || '');
        updatePygTagsButton();
        if (pygViewMode === 'following') {
            renderPygFollowing();
        } else {
            pygCurrentPage = 0;
            loadCharacters(false);
        }
    });

    // ── Features dropdown ──
    on('pygFiltersBtn', 'click', (e) => {
        e.stopPropagation();
        CoreAPI.closeAllTopbarDropdowns();
        if (tagsDropdown) tagsDropdown.classList.add('hidden');
        if (filtersDropdown) filtersDropdown.classList.toggle('hidden');
    });

    if (filtersDropdown) filtersDropdown.addEventListener('click', (e) => e.stopPropagation());

    on('pygFilterHideOwned', 'change', () => {
        const el = document.getElementById('pygFilterHideOwned');
        if (el) pygFilterHideOwned = el.checked;
        updatePygFiltersButton();
        if (pygViewMode === 'following') {
            renderPygFollowing();
        } else {
            pygCurrentPage = 0;
            loadCharacters(false);
        }
    });

    on('pygFilterHidePossible', 'change', () => {
        const el = document.getElementById('pygFilterHidePossible');
        if (el) pygFilterHidePossible = el.checked;
        updatePygFiltersButton();
        if (pygViewMode === 'following') {
            renderPygFollowing();
        } else {
            pygCurrentPage = 0;
            loadCharacters(false);
        }
    });

    on('pygFilterSortDir', 'change', () => {
        const el = document.getElementById('pygFilterSortDir');
        if (el) {
            pygSortDescending = !el.checked;
            window.saveCatalogSort?.(el.id, el.checked ? 'asc' : 'desc');
        }
        updatePygFiltersButton();
        if (pygViewMode === 'following') {
            renderPygFollowing();
        } else {
            pygCurrentPage = 0;
            loadCharacters(false);
        }
    });

    // Close dropdowns when clicking outside
    pygmalionBrowseView._registerDropdownDismiss([
        { dropdownId: 'pygTagsDropdown', buttonId: 'pygTagsBtn' },
        { dropdownId: 'pygFiltersDropdown', buttonId: 'pygFiltersBtn' }
    ]);

    // Load More
    on('pygLoadMoreBtn', 'click', () => {
        if (pygHasMore && !pygIsLoading) {
            pygCurrentPage++;
            loadCharacters(true);
        }
    });

    // Grid card click (browse)
    const grid = document.getElementById('pygGrid');
    if (grid) {
        grid.addEventListener('click', (e) => {
            // Creator link
            const creatorLink = e.target.closest('.browse-card-creator-link');
            if (creatorLink) {
                e.stopPropagation();
                const author = creatorLink.dataset.author;
                const ownerId = creatorLink.dataset.ownerId;
                if (author) filterByAuthor(author, ownerId);
                return;
            }

            // Card click → open preview
            const card = e.target.closest('.browse-card');
            if (card) {
                const charId = card.dataset.pygId;
                const hit = pygCharacters.find(c => c.id === charId);
                if (hit) openPreviewModal(hit);
            }
        });
    }

    // Grid card click (following)
    const followingGrid = document.getElementById('pygFollowingGrid');
    if (followingGrid) {
        followingGrid.addEventListener('click', _handleFollowingCardClick);
    }

    // ── Preview modal events (attached once - persist across provider switches)
    if (!modalEventsAttached) {
        modalEventsAttached = true;

        const pygOverlay = document.getElementById('pygCharModal');
        BrowseView.wireTitleScroll(document.getElementById('pygCharName'), pygOverlay, pygOverlay?.querySelector('.browse-char-modal'));

        on('pygCharClose', 'click', () => closePreviewModal());
        on('pygImportBtn', 'click', () => { if (pygSelectedChar) importCharacter(pygSelectedChar); });

        // Creator name → in-app author filter
        const creatorLink = document.getElementById('pygCharCreator');
        if (creatorLink) {
            creatorLink.addEventListener('click', (e) => {
                e.preventDefault();
                const name = creatorLink.textContent.trim();
                const ownerId = creatorLink.dataset.ownerId;
                if (name && name !== 'Unknown') {
                    closePreviewModal();
                    filterByAuthor(name, ownerId);
                }
            });
        }

        // Avatar click → full-size viewer (desktop only at event time; mobile has its own handler)
        const avatar = document.getElementById('pygCharAvatar');
        if (avatar) {
            avatar.style.cursor = 'pointer';
            avatar.addEventListener('click', () => {
                if (isMobileMode()) return;
                const src = avatar.src;
                if (src && src !== '/img/ai4.png') {
                    BrowseView.openAvatarViewer(src, '/img/ai4.png');
                }
            });
        }

        // Backdrop click (preview)
        const modalOverlay = document.getElementById('pygCharModal');
        if (modalOverlay) {
            modalOverlay.addEventListener('click', (e) => {
                if (e.target === modalOverlay) closePreviewModal();
            });
        }

        const pygGalleryGrid = document.getElementById('pygCharGalleryGrid');
        if (pygGalleryGrid) {
            pygGalleryGrid.addEventListener('click', (e) => {
                if (e.target.classList.contains('browse-gallery-thumb')) {
                    const thumbs = [...pygGalleryGrid.querySelectorAll('.browse-gallery-thumb')];
                    const urls = thumbs.map(t => t.src);
                    const idx = thumbs.indexOf(e.target);
                    BrowseView.openAvatarViewer(e.target.src, null, urls, idx);
                }
            });
        }

        // ── Login modal events ──
        on('pygLoginClose', 'click', closePygTokenModal);

        const loginOverlay = document.getElementById('pygLoginModal');
        if (loginOverlay) {
            loginOverlay.addEventListener('click', (e) => {
                if (e.target === loginOverlay) closePygTokenModal();
            });
        }

        // Email/password login
        on('pygLoginBtn', 'click', () => {
            const email = document.getElementById('pygLoginEmail')?.value.trim();
            const password = document.getElementById('pygLoginPassword')?.value;
            if (!email || !password) {
                showToast(clLocaleText("ui.please-enter-both-email-and-password-38529be7"), 'warning');
                return;
            }
            loginWithCredentials(email, password);
        });

        // Enter key submits login form
        for (const id of ['pygLoginEmail', 'pygLoginPassword']) {
            const el = document.getElementById(id);
            if (el) {
                el.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter') {
                        e.preventDefault();
                        document.getElementById('pygLoginBtn')?.click();
                    }
                });
            }
        }

        window.registerOverlay?.({ id: 'pygCharModal', tier: 7, close: () => closePreviewModal() });
        window.registerOverlay?.({ id: 'pygLoginModal', tier: 6, close: () => closePygTokenModal() });
        window.registerOverlay?.({ id: 'pygAuthorBanner', tier: 9, close: () => clearAuthorFilter() });
    }
}

// ========================================
// BROWSE VIEW CLASS
// ========================================

class PygmalionBrowseView extends BrowseView {

    constructor(provider) {
        super(provider);
        view = this;
    }

    _extractProviderIds(char, idSet) {
        const pygData = (char.data?.extensions || char.extensions)?.pygmalion;
        if (pygData?.id) idSet.add(String(pygData.id));
    }

    // -- Following Manager --

    get supportsFollowingManager() { return true; }

    async getFollowedCreators() {
        if (!pygToken) return [];
        // Use already-loaded user list if available
        if (pygFollowedUsers.length > 0) {
            return pygFollowedUsers.map(u => ({
                id: u.id || u.userId,
                name: u.displayName || u.username || 'Unknown',
                username: u.username,
                avatar: u.profilePicture || u.avatarUrl || '',
            }));
        }
        // Fall back to fetching IDs only (no display names available from cache)
        const ids = await fetchPygFollowedUserIds();
        return [...ids].map(id => ({
            id,
            name: id,
        }));
    }

    getCreatorAvatarUrl(creator) {
        return creator.avatar ? getAvatarUrl(creator.avatar) : '';
    }

    async followCreator(query) {
        if (!pygToken) {
            showToast(clLocaleText("ui.login-required-to-follow-users-on-b554e580"), 'warning');
            return null;
        }
        const trimmed = query.trim();
        if (!trimmed) return null;

        // Pygmalion requires userId UUID to follow
        const uuidMatch = trimmed.match(/^[0-9a-f-]{36}$/i);
        if (!uuidMatch) {
            showToast(clLocaleText("ui.enter-a-pygmalion-user-id-uuid-240a1684"), 'info');
            return null;
        }

        try {
            await ensureFreshPygToken();
            const result = await toggleFollowUser(pygToken, trimmed);
            if (result.isFollowing) {
                if (pygFollowedUserIds) pygFollowedUserIds.add(trimmed);
                showToast(clLocaleText("ui.followed-user-c053cfbc"), 'success');
                return { id: trimmed, name: trimmed };
            }
            return null;
        } catch (e) {
            if (e.authFailed) {
                showToast(clLocaleText("ui.token-expired-please-re-authenticate-27852594"), 'warning');
            } else {
                showToast(clLocaleText("ui.failed-c0554638", { p0: (e.message) }), 'error');
            }
            return null;
        }
    }

    async unfollowCreator(id) {
        if (!pygToken) return false;
        try {
            await ensureFreshPygToken();
            const result = await toggleFollowUser(pygToken, id);
            if (!result.isFollowing) {
                if (pygFollowedUserIds) pygFollowedUserIds.delete(id);
                // Clear cached following data so it reloads
                pygFollowedUsers = pygFollowedUsers.filter(u => (u.id || u.userId) !== id);
                showToast(clLocaleText("ui.unfollowed-user-c5fc4446"), 'info');
                return true;
            }
            return false;
        } catch (e) {
            showToast(clLocaleText("ui.failed-c0554638", { p0: (e.message) }), 'error');
            return false;
        }
    }

    browseCreatorFromManager(creator) {
        switchPygViewMode('browse');
        _returnToFollowing = true;
        filterByAuthor(creator.name || creator.id, creator.id);
    }

    get previewModalId() { return 'pygCharModal'; }
    get hasModeToggle() { return true; }

    getSettingsConfig() {
        return {
            browseSortOptions: [
                { value: 'downloads', get label() { return clLocaleLabel("ui.downloads"); } },
                { value: 'stars', get label() { return clLocaleLabel("ui.stars-35c3ae25"); } },
                { value: 'views', get label() { return clLocaleLabel("ui.views-de84283b"); } },
                { value: 'approved_at', get label() { return clLocaleLabel("ui.newest-f286119e"); } },
                { value: 'token_count', get label() { return clLocaleLabel("ui.tokens-726934ea"); } },
                { value: 'display_name', get label() { return clLocaleLabel("smart.field.name"); } },
            ],
            followingSortOptions: [
                { value: 'newest', get label() { return clLocaleLabel("ui.newest-created-99410245"); } },
                { value: 'oldest', get label() { return clLocaleLabel("ui.oldest-first"); } },
                { value: 'name_asc', get label() { return clLocaleLabel("ui.name-a-z-aa3c75d2"); } },
                { value: 'name_desc', get label() { return clLocaleLabel("ui.name-z-a-058e9db5"); } },
                { value: 'downloads', get label() { return clLocaleLabel("ui.most-downloads-37446481"); } },
                { value: 'stars', get label() { return clLocaleLabel("ui.most-stars-237e15eb"); } },
            ],
            viewModes: [
                { value: 'browse', get label() { return clLocaleLabel("ui.browse-d64fe04c"); } },
                { value: 'following', get label() { return clLocaleLabel("ui.following"); } },
            ],
        };
    }

    closePreview() {
        closePreviewModal();
    }

    get mobileFilterIds() {
        return {
            sort: 'pygSortSelect',
            tags: 'pygTagsBtn',
            filters: 'pygFiltersBtn',
            nsfw: 'pygNsfwToggle',
            refresh: 'pygRefreshBtn',
            timelineSort: 'pygFollowingSortSelect',
            modeBrowseSelector: '.pyg-view-btn[data-pyg-view="browse"]',
            modeFollowSelector: '.pyg-view-btn[data-pyg-view="following"]',
            modeBtnClass: 'pyg-view-btn',
        };
    }

    // ── Filter Bar ──────────────────────────────────────────

    renderFilterBar() {
        return `
            <!-- Mode Toggle -->
            <div class="chub-view-toggle">
                <button data-cl-i18n-title="ui.browse-all-characters-463497e9" class="pyg-view-btn active" data-pyg-view="browse" title="Browse all characters">
                    <i class="fa-solid fa-compass"></i> <span data-cl-i18n-text="ui.browse-d64fe04c">Browse</span>
                </button>
                <button data-cl-i18n-title="ui.new-from-followed-authors-requires-token-20b67401" class="pyg-view-btn" data-pyg-view="following" title="New from followed authors (requires token)">
                    <i class="fa-solid fa-users"></i> <span data-cl-i18n-text="ui.following">Following</span>
                </button>
            </div>

            <!-- Sort (Browse mode) -->
            <div class="browse-sort-container">
                <select data-cl-i18n-title="ui.sort-order-799585ae" id="pygSortSelect" class="glass-select" title="Sort order">
                    <option data-cl-i18n-text="ui.downloads-ace50212" value="downloads" selected>⬇️ Downloads</option>
                    <option data-cl-i18n-text="ui.stars-58adfb8b" value="stars">⭐ Stars</option>
                    <option data-cl-i18n-text="ui.views-d77acb77" value="views">👁️ Views</option>
                    <option data-cl-i18n-text="ui.newest-687de836" value="approved_at">🆕 Newest</option>
                    <option data-cl-i18n-text="ui.tokens-19bc5e49" value="token_count">📝 Tokens</option>
                    <option data-cl-i18n-text="ui.name-b9a3be6f" value="display_name">🔤 Name</option>
                </select>

                <!-- Sort (Following mode) -->
                <select data-cl-i18n-title="ui.sort-following-timeline-6fc12aa9" id="pygFollowingSortSelect" class="glass-select browse-filter-hidden" title="Sort following timeline">
                    <option data-cl-i18n-text="ui.newest-created-e685009a" value="newest" selected>🆕 Newest Created</option>
                    <option data-cl-i18n-text="ui.oldest-first-5262783a" value="oldest">🕐 Oldest First</option>
                    <option data-cl-i18n-text="ui.name-a-z-b6a70c26" value="name_asc">📝 Name A-Z</option>
                    <option data-cl-i18n-text="ui.name-z-a-73e66f73" value="name_desc">📝 Name Z-A</option>
                    <option data-cl-i18n-text="ui.most-downloads-255b059e" value="downloads">📥 Most Downloads</option>
                    <option data-cl-i18n-text="ui.most-stars-b1a1d1cb" value="stars">⭐ Most Stars</option>
                </select>
            </div>

            <!-- Tags Dropdown -->
            <div class="browse-tags-dropdown-container" style="position: relative;">
                <button data-cl-i18n-title="ui.tag-filters-1b5ae2db" id="pygTagsBtn" class="glass-btn" title="Tag filters">
                    <i class="fa-solid fa-tags"></i> <span data-cl-i18n-text="ui.tags" id="pygTagsBtnLabel">Tags</span>
                </button>
                <div id="pygTagsDropdown" class="dropdown-menu browse-tags-dropdown hidden">
                    <div class="browse-tags-search-row">
                        <input data-cl-i18n-placeholder="ui.search-tags-cfb5bae7" type="search" id="pygTagsSearchInput" placeholder="Search tags..." autocomplete="one-time-code">
                        <button data-cl-i18n-title="ui.clear-all-tag-filters" id="pygTagsClearBtn" class="glass-btn icon-only" title="Clear all tag filters">
                            <i class="fa-solid fa-rotate-left"></i>
                        </button>
                    </div>
                    <div class="browse-tags-list" id="pygTagsList"></div>
                </div>
            </div>

            <!-- Feature Filters -->
            <div class="browse-more-filters" style="position: relative;">
                <button data-cl-i18n-title="ui.additional-filters-993bd546" id="pygFiltersBtn" class="glass-btn" title="Additional filters">
                    <i class="fa-solid fa-sliders"></i> <span data-cl-i18n-text="ui.features">Features</span>
                </button>
                <div id="pygFiltersDropdown" class="dropdown-menu browse-features-dropdown hidden" style="width: 240px;">
                    <div data-cl-i18n-text="ui.sort-32f3bd74" class="dropdown-section-title">Sort:</div>
                    <label data-cl-i18n-text="ui.ascending-order-4a91ea9b" class="filter-checkbox"><input type="checkbox" id="pygFilterSortDir"> <i class="fa-solid fa-arrow-up-short-wide"></i> Ascending Order</label>
                    <hr style="margin: 8px 0; border-color: var(--glass-border);">
                    <div data-cl-i18n-text="ui.library-a357c0f3" class="dropdown-section-title">Library:</div>
                    <label data-cl-i18n-text="ui.hide-owned-characters-116f50ea" class="filter-checkbox"><input type="checkbox" id="pygFilterHideOwned"> <i class="fa-solid fa-check"></i> Hide Owned Characters</label>
                    <label data-cl-i18n-text="ui.hide-possible-matches-0a3e7870" class="filter-checkbox"><input type="checkbox" id="pygFilterHidePossible"> <i class="fa-solid fa-check" style="color: #f0a500;"></i> Hide Possible Matches</label>
                </div>
            </div>

            <!-- NSFW toggle (requires auth token for sensitive content) -->
            <button data-cl-i18n-title="ui.showing-sfw-only-click-to-include-e6368d52" id="pygNsfwToggle" class="glass-btn nsfw-toggle" title="Showing SFW only - click to include NSFW (requires auth token)" style="opacity: 0.5;">
                <i class="fa-solid fa-shield-halved"></i> <span data-cl-i18n-text="ui.sfw-only">SFW Only</span>
            </button>

            <!-- Refresh -->
            <button data-cl-i18n-title="ui.refresh" id="pygRefreshBtn" class="glass-btn icon-only" title="Refresh">
                <i class="fa-solid fa-sync"></i>
            </button>
        `;
    }

    // ── Main View ───────────────────────────────────────────

    renderView() {
        return `
            <!-- Browse Section -->
            <div id="pygBrowseSection" class="browse-section">
                <div class="browse-search-bar">
                    <div class="browse-search-input-wrapper">
                        <i class="fa-solid fa-search"></i>
                        <input data-cl-i18n-placeholder="ui.search-pygmalion-characters-130e7c9e" type="search" id="pygSearchInput" placeholder="Search Pygmalion characters..." autocomplete="one-time-code">
                        <button data-cl-i18n-title="ui.clear-search" id="pygClearSearchBtn" class="browse-search-clear hidden" title="Clear search">
                            <i class="fa-solid fa-xmark"></i>
                        </button>
                        <button id="pygSearchBtn" class="browse-search-submit">
                            <i class="fa-solid fa-arrow-right"></i>
                        </button>
                    </div>
                </div>

                <div id="pygAuthorBanner" class="browse-author-banner hidden">
                    <div class="browse-author-banner-content">
                        <i class="fa-solid fa-user"></i>
                        <span data-cl-i18n-text="ui.showing-characters-by-3fd1e033">Showing characters by <strong data-cl-i18n-text="smart.field.creator" id="pygAuthorBannerName">Author</strong></span>
                    </div>
                    <div class="browse-author-banner-actions">
                        <select data-cl-i18n-title="ui.sort-author-s-characters-decb81b8" id="pygAuthorSortSelect" class="glass-select" title="Sort author's characters">
                            <option data-cl-i18n-text="ui.newest-created-e685009a" value="approved_at" selected>🆕 Newest Created</option>
                            <option data-cl-i18n-text="ui.most-downloads-255b059e" value="downloads">📥 Most Downloads</option>
                            <option data-cl-i18n-text="ui.top-rated-2d1d11e2" value="stars">⭐ Top Rated</option>
                            <option data-cl-i18n-text="ui.most-views-6e6034b2" value="views">👁️ Most Views</option>
                        </select>
                        <button data-cl-i18n-title="ui.follow-this-author-bf9cef01" id="pygFollowAuthorBtn" class="glass-btn" title="Follow this author" style="display: none;">
                            <i class="fa-solid fa-heart"></i> <span data-cl-i18n-text="ui.follow">Follow</span>
                        </button>
                        <button data-cl-i18n-title="ui.clear-author-filter" id="pygClearAuthorBtn" class="glass-btn icon-only" title="Clear author filter">
                            <i class="fa-solid fa-times"></i>
                        </button>
                    </div>
                </div>

                <!-- Results Grid -->
                <div id="pygGrid" class="browse-grid"></div>

                <!-- Load More -->
                <div class="browse-load-more" id="pygLoadMore" style="display: none;">
                    <button data-cl-i18n-text="ui.load-more" id="pygLoadMoreBtn" class="glass-btn">
                        <i class="fa-solid fa-plus"></i> Load More
                    </button>
                </div>
            </div>

            <!-- Following Section -->
            <div id="pygFollowingSection" class="browse-section hidden">
                <div class="chub-timeline-header">
                    <div class="chub-timeline-header-left">
                        <h3 data-cl-i18n-text="ui.timeline"><i class="fa-solid fa-clock"></i> Timeline</h3>
                        <p data-cl-i18n-text="ui.new-characters-from-authors-you-follow-abfc4af5">New characters from authors you follow</p>
                    </div>
                    <div class="chub-timeline-header-right">
                        <button data-cl-i18n-title="ui.manage-followed-creators" data-cl-i18n-text="ui.manage" class="follow-mgr-toggle-btn glass-btn" id="pygmalionFollowMgrToggle"
                                title="Manage followed creators">
                            <i class="fa-solid fa-users-gear"></i> Manage
                        </button>
                    </div>
                </div>
                ${this.renderFollowingManagerPanel()}
                <div id="pygFollowingGrid" class="browse-grid"></div>
                <div class="browse-load-more" id="pygFollowingLoadMore" style="display: none;">
                    <button data-cl-i18n-text="ui.load-more" id="pygFollowingLoadMoreBtn" class="glass-btn">
                        <i class="fa-solid fa-plus"></i> Load More
                    </button>
                </div>
            </div>
        `;
    }

    // ── Modals ──────────────────────────────────────────────

    renderModals() {
        return this._renderLoginModal() + this._renderPreviewModal();
    }

    _renderLoginModal() {
        return `
    <div id="pygLoginModal" class="modal-overlay hidden">
        <div class="modal-glass browse-login-modal">
            <div class="modal-header">
                <h2 data-cl-i18n-text="ui.pygmalion-authentication-7ca49139"><i class="fa-solid fa-key"></i> Pygmalion Authentication</h2>
                <button class="close-btn" id="pygLoginClose">&times;</button>
            </div>
            <div class="browse-login-body">
                <p class="browse-login-info">
                    <i class="fa-solid fa-check-circle" style="color: var(--cl-success-bright);"></i>
                    <strong data-cl-i18n-text="ui.browsing-and-downloading-public-characters-works-without">Browsing and downloading public characters works without logging in!</strong>
                </p>
                <p data-cl-i18n-text="ui.log-in-to-enable-nsfw-content-2e03a304" class="browse-login-info">
                    <i class="fa-solid fa-key" style="color: var(--accent);"></i>
                    <strong data-cl-i18n-text="ui.optional">Optional:</strong> Log in to enable NSFW content, follow authors, and access your Following timeline.
                </p>

                <!-- Token status -->
                <div id="pygTokenStatus" class="pyg-auth-status" style="display:none;"></div>

                <!-- Login form (requires cl-helper plugin) -->
                <div class="pyg-login-section">
                    <div class="pyg-plugin-status">
                        <span data-cl-i18n-text="ui.cl-helper-plugin-detected" id="pygPluginStatusOk" style="display:none;">
                            <i class="fa-solid fa-plug-circle-check" style="color: var(--cl-success-bright);"></i> cl-helper plugin detected
                        </span>
                        <span data-cl-i18n-text="ui.cl-helper-plugin-not-found-see" id="pygPluginStatusMissing" style="display:none;">
                            <i class="fa-solid fa-plug-circle-xmark" style="color: var(--cl-warning-bright-darker);"></i>
                            cl-helper plugin not found — see <a data-cl-i18n-text="ui.setup-instructions" href="https://github.com/Sillyanonymous/SillyTavern-CharacterLibrary#cl-helper-plugin-not-detected" target="_blank" style="color: var(--accent);">setup instructions</a>
                        </span>
                    </div>

                    <div id="pygLoginForm" class="browse-login-form">
                        <div class="form-group">
                            <label data-cl-i18n-text="ui.email-2" for="pygLoginEmail">Email</label>
                            <input type="email" id="pygLoginEmail" class="glass-input" placeholder="your-email@example.com" autocomplete="email">
                        </div>
                        <div class="form-group" style="margin-top: 8px;">
                            <label data-cl-i18n-text="ui.password-2" for="pygLoginPassword">Password</label>
                            <input data-cl-i18n-placeholder="ui.your-pygmalion-password" type="password" id="pygLoginPassword" class="glass-input" placeholder="Your Pygmalion password" autocomplete="current-password">
                        </div>

                        <div class="browse-login-actions" style="margin-top: 15px; display: flex; gap: 8px; justify-content: flex-start;">
                            <button data-cl-i18n-text="ui.log-in" id="pygLoginBtn" class="glass-btn" disabled style="color: var(--cl-success-bright); border-color: rgba(var(--cl-success-bright-rgb), 0.4);">
                                <i class="fa-solid fa-sign-in-alt"></i> Log In
                            </button>
                            <a data-cl-i18n-title="ui.go-to-pygmalion-website-ce3db1b7" data-cl-i18n-text="ui.website-b30aaac5" href="https://pygmalion.chat" target="_blank" class="glass-btn" title="Go to Pygmalion Website">
                                <i class="fa-solid fa-external-link"></i> Website
                            </a>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    </div>`;
    }

    _renderPreviewModal() {
        return `
    <div id="pygCharModal" class="modal-overlay hidden">
        <div class="modal-glass browse-char-modal">
            <div class="modal-header">
                <div class="browse-char-header-info">
                    <img id="pygCharAvatar" src="/img/ai4.png" alt="" class="browse-char-avatar">
                    <div>
                        <h2 data-cl-i18n-text="ui.character-name" id="pygCharName">Character Name</h2>
                        <p data-cl-i18n-text="ui.by-0d5228c8" class="browse-char-meta">
                            by <a data-cl-i18n-title="ui.click-to-see-all-characters-by-this" data-cl-i18n-text="ui.creator" id="pygCharCreator" class="browse-meta-identity" href="#" title="Click to see all characters by this author">Creator</a>
                            <a data-cl-i18n-title="ui.open-author-s-pygmalion-profile" id="pygCreatorExternal" href="#" target="_blank" class="creator-external-link" title="Open author's Pygmalion profile"><i class="fa-solid fa-external-link"></i></a>
                        </p>
                    </div>
                </div>
                <div class="modal-controls">
                    <a data-cl-i18n-title="ui.open-on-pygmalion" data-cl-i18n-text="ui.open" id="pygOpenInBrowserBtn" href="#" target="_blank" class="action-btn secondary" title="Open on Pygmalion">
                        <i class="fa-solid fa-external-link"></i> Open
                    </a>
                    <button data-cl-i18n-title="ui.download-to-sillytavern" data-cl-i18n-text="ui.import" id="pygImportBtn" class="action-btn primary" title="Download to SillyTavern">
                        <i class="fa-solid fa-download"></i> Import
                    </button>
                    <button class="close-btn" id="pygCharClose">&times;</button>
                </div>
            </div>
            <div class="browse-char-body">
                <div class="browse-char-tagline" id="pygCharTaglineSection" style="display: none;">
                    <i class="fa-solid fa-quote-left"></i>
                    <div id="pygCharTagline" class="browse-tagline-text"></div>
                </div>

                <div class="browse-char-meta-grid">
                    <div class="browse-char-stats">
                        <div data-cl-i18n-text="ui.downloads-1182c122" class="browse-stat">
                            <i class="fa-solid fa-download"></i>
                            <span id="pygCharDownloads">0</span> downloads
                        </div>
                        <div data-cl-i18n-text="ui.stars-33454007" class="browse-stat">
                            <i class="fa-solid fa-star"></i>
                            <span id="pygCharStars">0</span> stars
                        </div>
                        <div data-cl-i18n-text="ui.views-d4b1d6d7" class="browse-stat">
                            <i class="fa-solid fa-eye"></i>
                            <span id="pygCharViews">0</span> views
                        </div>
                        <div data-cl-i18n-text="ui.chats-7827098c" class="browse-stat">
                            <i class="fa-solid fa-comments"></i>
                            <span id="pygCharChats">0</span> chats
                        </div>
                        <div class="browse-stat">
                            <i class="fa-solid fa-calendar"></i>
                            <span data-cl-i18n-text="ui.unknown" id="pygCharDate">Unknown</span>
                        </div>
                        <div class="browse-stat" id="pygCharSourceStat" style="display: none;">
                            <i class="fa-solid fa-tag"></i>
                            <span id="pygCharSource"></span>
                        </div>
                        <div data-cl-i18n-text="ui.images-e1f303da" class="browse-stat" id="pygCharGalleryStat" style="display: none;">
                            <i class="fa-solid fa-images"></i>
                            <span id="pygCharGalleryCount">0</span> images
                        </div>
                        <div data-cl-i18n-text="ui.greetings-a3661db7" class="browse-stat" id="pygCharGreetingsStat" style="display: none;">
                            <i class="fa-solid fa-comment-dots"></i>
                            <span id="pygCharGreetingsCount">0</span> greetings
                        </div>
                    </div>
                    <div class="browse-char-tags" id="pygCharTags"></div>
                </div>

                <!-- Creator's Notes -->
                <div class="browse-char-section" id="pygCharCreatorNotesSection" style="display: none;">
                    <h3 data-cl-i18n-title="ui.click-to-expand" data-cl-i18n-text="ui.creator-s-notes" class="browse-section-title" data-section="pygCharCreatorNotes" data-label="Creator's Notes" data-icon="fa-solid fa-feather-pointed" title="Click to expand">
                        <i class="fa-solid fa-feather-pointed"></i> Creator's Notes
                    </h3>
                    <div id="pygCharCreatorNotes" class="scrolling-text"></div>
                </div>

                <!-- Description (Persona) -->
                <div class="browse-char-section" id="pygCharDescriptionSection" style="display: none;">
                    <h3 data-cl-i18n-title="ui.click-to-expand" data-cl-i18n-text="smart.field.description" class="browse-section-title" data-section="pygCharDescription" data-label="Description" data-icon="fa-solid fa-scroll" title="Click to expand">
                        <i class="fa-solid fa-scroll"></i> Description
                    </h3>
                    <div id="pygCharDescription" class="scrolling-text"></div>
                </div>

                <!-- Example Dialogs -->
                <div class="browse-char-section browse-section-collapsed" id="pygCharExamplesSection" style="display: none;">
                    <h3 data-cl-i18n-title="ui.click-to-expand" data-cl-i18n-text="ui.example-dialogs" class="browse-section-title" data-section="pygCharExamples" data-label="Example Dialogs" data-icon="fa-solid fa-comments" title="Click to expand">
                        <i class="fa-solid fa-comments"></i> Example Dialogs
                        <span data-cl-i18n-title="ui.toggle-inline" class="browse-section-inline-toggle" title="Toggle inline"><i class="fa-solid fa-chevron-down"></i></span>
                    </h3>
                    <div id="pygCharExamples" class="scrolling-text"></div>
                </div>

                <!-- First Message -->
                <div class="browse-char-section" id="pygCharFirstMsgSection" style="display: none;">
                    <h3 data-cl-i18n-title="ui.click-to-expand" data-cl-i18n-text="ui.first-message" class="browse-section-title" data-section="pygCharFirstMsg" data-label="First Message" data-icon="fa-solid fa-message" title="Click to expand">
                        <i class="fa-solid fa-message"></i> First Message
                    </h3>
                    <div id="pygCharFirstMsg" class="scrolling-text first-message-preview"></div>
                </div>

                <!-- Alternate Greetings -->
                <div class="browse-char-section" id="pygCharAltGreetingsSection" style="display: none;">
                    <h3 data-cl-i18n-title="ui.click-to-expand" data-cl-i18n-text="ui.alternate-greetings" class="browse-section-title" data-section="browseAltGreetings" data-label="Alternate Greetings" data-icon="fa-solid fa-comments" title="Click to expand">
                        <i class="fa-solid fa-comments"></i> Alternate Greetings <span class="browse-section-count" id="pygCharAltGreetingsCount"></span>
                    </h3>
                    <div id="pygCharAltGreetings" class="browse-alt-greetings-list"></div>
                </div>

                <!-- Gallery -->
                <div class="browse-char-section" id="pygCharGallerySection" style="display: none;">
                    <h3 data-cl-i18n-title="ui.click-to-expand" data-cl-i18n-text="ui.gallery" class="browse-section-title" data-section="pygCharGalleryGrid" data-label="Gallery" data-icon="fa-solid fa-images" title="Click to expand">
                        <i class="fa-solid fa-images"></i> Gallery <span class="browse-section-count" id="pygCharGalleryLabel"></span>
                    </h3>
                    <div id="pygCharGalleryGrid" class="browse-gallery-grid"></div>
                </div>
            </div>
        </div>
    </div>`;
    }

    // ── Lifecycle ───────────────────────────────────────────

    _getImageGridIds() {
        return ['pygGrid', 'pygFollowingGrid'];
    }

    canLoadMore() { return pygHasMore && !pygIsLoading && pygViewMode === 'browse'; }

    loadMore() {
        pygCurrentPage++;
        loadCharacters(true);
    }

    init() {
        super.init();
        pygFollowingSort = this.savedSort('pygFollowingSortSelect', pygFollowingSort);
        const direction = document.getElementById('pygFilterSortDir');
        if (direction) {
            direction.checked = CoreAPI.getSetting('catalogLastSort')?.[direction.id] === 'asc';
            pygSortDescending = !direction.checked;
        }
        const following = document.getElementById('pygFollowingSortSelect');
        if (following) following.value = pygFollowingSort;
        this.buildLocalLibraryLookup();
        loadPygToken();

        // Restore persisted NSFW preference (only if token exists)
        if (pygToken && getSetting('pygmalionNsfw') === true) {
            pygNsfwEnabled = true;
        }

        initPygView();
        const grid = document.getElementById('pygGrid');
        if (grid) this.observeImages(grid);
        loadCharacters(false);
    }

    getSearchInputId(mode) {
        return mode === 'character' ? 'pygSearchInput' : null;
    }

    applyDefaults(defaults) {
        if (defaults.view === 'following') {
            pygViewMode = 'following';
            document.querySelectorAll('.pyg-view-btn').forEach(btn =>
                btn.classList.toggle('active', btn.dataset.pygView === 'following')
            );
            const browseSection = document.getElementById('pygBrowseSection');
            const followingSection = document.getElementById('pygFollowingSection');
            browseSection?.classList.add('hidden');
            followingSection?.classList.remove('hidden');
            const bs = document.getElementById('pygSortSelect');
            const fs = document.getElementById('pygFollowingSortSelect');
            const bsTarget = bs?._customSelect?.container || bs;
            const fsTarget = fs?._customSelect?.container || fs;
            if (bsTarget) bsTarget.classList.add('browse-filter-hidden');
            if (fsTarget) fsTarget.classList.remove('browse-filter-hidden');
        }
        if (defaults.sort) {
            if (pygViewMode === 'browse') {
                pygSortMode = defaults.sort;
                const el = document.getElementById('pygSortSelect');
                if (el) el.value = defaults.sort;
            } else {
                pygFollowingSort = defaults.sort;
                const el = document.getElementById('pygFollowingSortSelect');
                if (el) el.value = defaults.sort;
            }
        }
        if (defaults.hideOwned) {
            pygFilterHideOwned = true;
            const el = document.getElementById('pygFilterHideOwned');
            if (el) el.checked = true;
        }
        if (defaults.hidePossible) {
            pygFilterHidePossible = true;
            const el = document.getElementById('pygFilterHidePossible');
            if (el) el.checked = true;
        }
        if (defaults.hideOwned || defaults.hidePossible) updatePygFiltersButton();
    }

    async activate(container, options = {}) {
        if (options.domRecreated) {
            pygCurrentSearch = '';
            pygCharacters = [];
            pygCurrentPage = 0;
            pygHasMore = true;
            pygIsLoading = false;
            pygFollowingLoading = false;
            pygGridRenderedCount = 0;
            pygAuthorFilter = null;
            pygAuthorOwnerId = null;
            pygAuthorSort = 'approved_at';
            pygIncludeTags.clear();
            pygExcludeTags.clear();
            pygFilterHideOwned = false;
            pygFilterHidePossible = false;
            pygSortDescending = true;
            pygViewMode = 'browse';
            pygFollowingCharacters = [];
            pygFollowedUsers = [];
        }
        const wasInitialized = this._initialized;
        super.activate(container, options);

        loadPygToken();
        await tryAutoLogin();

        if (wasInitialized && this._initialized && !options.domRecreated) {
            delegatesInitialized = true;
            this.buildLocalLibraryLookup();
            this.reconnectImageObserver();

            if (pygViewMode === 'browse') {
                if (pygCharacters.length === 0) {
                    loadCharacters(false);
                }
            } else if (pygViewMode === 'following') {
                if (pygFollowingCharacters.length === 0) {
                    loadPygFollowingTimeline();
                } else {
                    renderPygFollowing();
                }
            }
        }

        if (options.domRecreated && pygViewMode === 'following') {
            loadPygFollowingTimeline();
        }
    }

    // ── Library Lookup (BrowseView contract) ────────────────

    refreshInLibraryBadges() {
        super.refreshInLibraryBadges(card => {
            const charId = card.dataset.pygId;
            if (!charId) return false;
            const hit = pygCharacters.find(c => c.id === charId) || pygFollowingCharacters.find(c => c.id === charId);
            return hit ? isCharInLocalLibrary(hit) : isCharInLocalLibrary({ id: charId });
        });
    }

    deactivate() {
        pygDetailFetchToken++;
        delegatesInitialized = false;
        // Reset following-tab in-flight flag so a stuck flag from a hung fetch
        // can't block the next view re-entry from kicking off a fresh load.
        pygFollowingLoading = false;
        super.deactivate();
        this.disconnectImageObserver();
    }
}

const pygmalionBrowseView = new PygmalionBrowseView(null);

window.openPygmalionCharPreview = function(hit) {
    openPreviewModal(hit);
};

window.openPygmalionTokenModal = function() {
    openPygTokenModal();
};

export default pygmalionBrowseView;
