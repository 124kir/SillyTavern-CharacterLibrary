import { t as clLocaleLabel } from '../../i18n.js';
import { markupText as clLocaleMarkup } from '../../i18n.js';
import { t as clLocaleText } from '../../i18n.js';
import { attachLocalComparison, onlineCard, reviewOnlineImport } from '../smart-import.js';
﻿// DatacatBrowseView -- DataCat browse/search UI for the Online tab
//
// Data sources:
//   - DataCat API: recent browse, creator browse, faceted tag filtering
//   - JanitorAI MeiliSearch: text search + sort (activated via janny_* sort modes)
//   - Extraction: cloud-browser extraction for JanitorAI-only characters

import { BrowseView } from '../browse-view.js';
import CoreAPI from '../../core-api.js';
import { IMG_PLACEHOLDER, formatNumber, BROWSE_PURIFY_CONFIG, skeletonLines, deferRender, deferCall, isMobileMode, finishBrowseImport, renderBrowseError } from '../provider-utils.js';
import {
    DATACAT_API_BASE,
    resolveDatacatAvatarUrl,
    stripHtml,
    resolveTagNames,
    checkDcPluginAvailable,
    initDcSession,
    fetchDatacatCharacter,
    fetchDatacatDownload,
    fetchDatacatCreator,
    fetchDatacatCreatorCharacters,
    fetchRecentPublic,
    fetchFreshCharacters,
    fetchFacetedTags,
    submitExtraction,
    fetchExtractionStatus,
    searchMeiliJanny,
    fetchHampterCharacters,
    JANNY_TAG_MAP,
    pickRecoveryVariant,
    stripDatacatMarkers,
} from './datacat-api.js';
// Saucepan lives in its own provider now; DataCat only needs these two for its
// saucepan-SOURCED rows (creator listing + open_definition lock state).
import { fetchSaucepanCompanion, fetchSaucepanCompanionsOfUser } from '../saucepan/saucepan-api.js';
import { isJanitorBridgeAvailable } from '../janitor-bridge.js';

const {
    onElement: on,
    showToast,
    escapeHtml,
    debugLog,
    getSetting,
    setSetting,
    formatRichText,
    safePurify,
    renderCreatorNotesSecure,
    renderCardHtmlSecure,
    cleanupCreatorNotesContainer,
    getProviderExcludeTags,
    renderLoadingState,
    renderSkeletonGrid,
    openGalleryInfoModal,
} = CoreAPI;

// ========================================
// STATE
// ========================================

let datacatCharacters = [];
let datacatCurrentOffset = 0;
let datacatHasMore = true;
let datacatIsLoading = false;
let datacatLoadToken = 0;
let datacatSelectedChar = null;
let datacatGridRenderedCount = 0;

// Browse mode: 'recent' (default) or 'creator'
let datacatBrowseMode = 'recent';

// Creator browsing state
let datacatCreatorId = null;
let datacatCreatorName = '';
// Source of the active creator filter:
//   'datacat'  -> uses DataCat's /api/creators/{uuid}/characters
//   'saucepan' -> lists the author's companions via the Saucepan provider's API
//                 (saucepan creators are not present in DataCat's creator DB)
let datacatCreatorSource = 'datacat';
let saucepanCreatorHandle = '';
// When browsing a saucepan creator, the API returns the entire list in one
// shot, so we cache it here and paginate client-side via `loadCharacters`.
let _saucepanCreatorFullList = [];
let _returnToFollowing = false;
let datacatSortMode = 'recent';
let datacatCreatorSortMode = 'chat_count';

let datacatFilterHideOwned = false;
let datacatFilterHidePossible = false;
let datacatFilterHideJanitor = false;
let datacatFilterHideSaucepan = false;

// Fresh endpoint pagination
let datacatFreshLimit24 = 80;
let datacatFreshLimitWeek = 20;
const FRESH_PAGE_INCREMENT = 20;

// NSFW filter (client-side)
let datacatNsfwEnabled = false;

// Faceted tag filtering
let datacatActiveTagIds = new Set();
let datacatTagGroups = [];
let datacatTags = [];
let datacatTagsLoaded = false;
let datacatTagsLoading = false;

// View mode: 'browse' or 'following'
let datacatViewMode = 'browse';

// Following state
let datacatFollowedCreators = [];
let datacatFollowingCharacters = [];
let datacatFollowingLoading = false;
let datacatFollowingRequest = 0;
let datacatFollowingSort = 'newest';
let datacatFollowingDisplayLimit = 60;
let datacatFollowingFiltered = [];
const datacatFollowingOffsets = new Map();
const FOLLOWING_PAGE_SIZE = 20;

let view; // module-scoped BrowseView instance reference (set once in constructor)

const PAGE_SIZE = 80;

// MeiliSearch (JanitorAI) state
let meiliCurrentPage = 1;
let meiliTotalPages = 0;
let datacatSearchQuery = ''; // native feed text search (recent-public &search=, matches creator names too)
let meiliSearchQuery = '';

// Shared JanitorAI tag filter state (used by both MeiliSearch and Hampter modes)
let jannyActiveTagIds = new Set();

// Hampter (JanitorAI) state
let hampterCurrentPage = 1;
let hampterTotalPages = 0;
let hampterSearchQuery = '';

// Extraction state
let extractionPollTimer = null;
let extractionTargetUrl = null;
let extractionTargetId = null;
let extractionStartTime = null;

// ========================================
// FIELD HELPERS (handle camelCase/snake_case from different endpoints)
// ========================================

function getCharId(hit) {
    return hit?.characterId || hit?.character_id || hit?.id || '';
}

function getCreatorId(hit) {
    return hit?.creatorId || hit?.creator_id || '';
}

function getCreatorName(hit) {
    return hit?.creatorName || hit?.creator_name || '';
}

function getChatCount(hit) {
    return parseInt(hit?.chatCount || hit?.chat_count, 10) || 0;
}

function getMsgCount(hit) {
    return parseInt(hit?.messageCount || hit?.message_count, 10) || 0;
}

function getTotalTokens(hit) {
    return parseInt(
        hit?.totalTokens
            || hit?.total_tokens
            || hit?.token_counts?.total_tokens
            || hit?.tokenCounts?.total_tokens,
        10
    ) || 0;
}

function getCreatedDate(hit) {
    const raw = hit?.createdAt || hit?.created_at;
    return raw ? new Date(raw).toLocaleDateString() : '';
}

function isNsfw(hit) {
    return !!(hit?.isNsfw || hit?.is_nsfw);
}

// ========================================
// LOCAL LIBRARY LOOKUP
// ========================================

function isCharInLocalLibrary(dcChar) {
    const id = getCharId(dcChar);
    return !!id && view._lookup.byProviderId.has(getSourceKind(dcChar) + ':' + id);
}

function isCharPossibleMatchObj(c) {
    if (isCharInLocalLibrary(c)) return false;
    return view.isCharPossibleMatch(c.name || '', getCreatorName(c));
}

/**
 * Map a hit's primary_content_source_kind to a normalized source id.
 * DataCat marks Saucepan items explicitly; everything else (including the
 * absence of the field on legacy rows) is treated as JanitorAI.
 * @returns {'janitor'|'saucepan'}
 */
function getSourceKind(hit) {
    return hit?.primary_content_source_kind === 'saucepan' ? 'saucepan' : 'janitor';
}

// ========================================
// CARD RENDERING
// ========================================

function createDatacatCard(hit) {
    const name = hit.name || 'Unknown';
    const desc = stripHtml(hit.description) || '';
    // Grid cards render ~150px; request a thumbnail so janitorai originals dont decode full-size
    const avatarUrl = resolveDatacatAvatarUrl(hit, { width: 400 }) || '/img/ai4.png';
    const charId = getCharId(hit);
    const creatorName = getCreatorName(hit);
    const inLibrary = isCharInLocalLibrary(hit);
    const possibleTier = inLibrary ? null : view.getPossibleMatchTier(hit.name || '', creatorName);
    const possibleMatch = !!possibleTier?.show;

    // Tags are only present on creator endpoint items, not recent-public
    const tags = resolveTagNames(hit.tags || []).slice(0, 3);

    const badges = [];
    if (inLibrary) {
        badges.push('<span data-cl-i18n-title="ui.in-your-library" class="browse-feature-badge in-library" title="In Your Library"><i class="fa-solid fa-check"></i></span>');
    } else if (possibleMatch) {
        badges.push(`<span class="browse-feature-badge possible-library pl-${possibleTier.tier}" title="${possibleTier.tooltip}"><i class="fa-solid fa-check"></i></span>`);
    }

    const sourceBadges = [];
    const sourceKind = getSourceKind(hit);
    // Source badges are only meaningful in DataCat-native sort modes where
    // hits can mix sources (recent / freshest / etc). In single-source sort
    // modes (janny_*, hampter_*) every card is the same source
    // so the J/S badge is just visual noise. The Following timeline always
    // mixes sources, so badges are always shown there.
    const isSingleSourceMode = !hit._followedCreatorSource && (
        isJannySortMode(datacatSortMode)
        || isHampterSortMode(datacatSortMode)
    );
    if (!isSingleSourceMode) {
        if (sourceKind === 'saucepan') {
            sourceBadges.push('<span data-cl-i18n-title="ui.source-saucepan" class="browse-feature-badge source-saucepan" title="Source: Saucepan">S</span>');
        } else if (sourceKind === 'janitor') {
            sourceBadges.push('<span data-cl-i18n-title="ui.source-janitorai" class="browse-feature-badge source-janitor" title="Source: JanitorAI">J</span>');
        }
    }

    const nsfwBadge = isNsfw(hit) ? '<span data-cl-i18n-text="ui.nsfw" class="browse-nsfw-badge">NSFW</span>' : '';

    const createdDate = getCreatedDate(hit);
    const dateInfo = createdDate ? `<span class="browse-card-date"><i class="fa-solid fa-clock"></i> ${createdDate}</span>` : '';

    // Footer stats differ by source
    const chatCount = getChatCount(hit);
    const msgCount = getMsgCount(hit);
    const totalTokens = getTotalTokens(hit);

    let statsHtml;
    if (chatCount || msgCount) {
        statsHtml = `
            <span data-cl-i18n-title="ui.chats" class="browse-card-stat" title="Chats"><i class="fa-solid fa-comments"></i> ${formatNumber(chatCount)}</span>
            <span data-cl-i18n-title="ui.messages" class="browse-card-stat" title="Messages"><i class="fa-solid fa-envelope"></i> ${formatNumber(msgCount)}</span>
        `;
    } else if (totalTokens) {
        const scorerTotal = hit.scorerBaseTotal;
        statsHtml = `<span data-cl-i18n-title="ui.total-tokens" class="browse-card-stat" title="Total Tokens"><i class="fa-solid fa-text-width"></i> ${formatNumber(totalTokens)}</span>`;
        if (scorerTotal != null && scorerTotal > 0) {
            statsHtml += `<span data-cl-i18n-title="ui.quality-score-350ac998" class="browse-card-stat" title="Quality Score"><i class="fa-solid fa-star"></i> ${Math.round(scorerTotal)}</span>`;
        }
    } else {
        statsHtml = '';
    }

    const cardClass = inLibrary ? 'browse-card in-library' : possibleMatch ? 'browse-card possible-library' : 'browse-card';

    return `
        <div class="${cardClass}" data-datacat-id="${escapeHtml(String(charId))}" data-datacat-source="${getSourceKind(hit)}" ${desc ? `title="${escapeHtml(desc)}"` : ''}>
            <div class="browse-card-image">
                <img data-src="${escapeHtml(avatarUrl)}" src="${IMG_PLACEHOLDER}" alt="${escapeHtml(name)}" decoding="async" fetchpriority="low" onerror="this.dataset.failed='1';this.src='/img/ai4.png'">
                ${nsfwBadge}
                ${sourceBadges.length > 0 ? `<div class="browse-feature-badges browse-feature-badges-tl">${sourceBadges.join('')}</div>` : ''}
                ${badges.length > 0 ? `<div class="browse-feature-badges">${badges.join('')}</div>` : ''}
            </div>
            <div class="browse-card-body">
                <div class="browse-card-name">${escapeHtml(name)}</div>
                ${creatorName ? `<span class="browse-card-creator-link" data-creator-id="${escapeHtml(getCreatorId(hit))}" data-author="${escapeHtml(creatorName)}" title="${clLocaleMarkup("ui.click-to-see-all-characters-by-adeb0408", [(escapeHtml(creatorName))])}">${escapeHtml(creatorName)}</span>` : ''}
                <div class="browse-card-tags">
                    ${tags.map(t => `<span class="browse-card-tag" title="${escapeHtml(t)}">${escapeHtml(t)}</span>`).join('')}
                </div>
            </div>
            <div class="browse-card-footer">
                ${statsHtml}
                ${dateInfo}
            </div>
        </div>
    `;
}

// ========================================
// IMAGE OBSERVER
// ========================================

function observeNewCards() {
    const grid = document.getElementById('datacatGrid');
    if (grid) datacatBrowseView.observeImages(grid);
}

// ========================================
// GRID RENDERING
// ========================================

let datacatAutoTopUps = 0; // chained top-up fetches since the last user-initiated load
let datacatTopUpVisible = 0; // visible cards accumulated across those chained fetches

// Single owner of the per-mode pagination advance; the Load More button, infinite scroll,
// and the thin-page top-up chain all route through here. Offset modes (creator + the default
// recents) have no pre-increment: their offset advances at response time by the rows the server
// actually returned, because datacat clamps limit server-side (asked 80, returns 50) and a fixed
// PAGE_SIZE stride was silently skipping the 30 rows between clamp and stride on every page.
function advanceDatacatPage() {
    if (datacatBrowseMode === 'creator') {
        // response-time offset advance
    } else if (isHampterSortMode(datacatSortMode)) {
        hampterCurrentPage++;
    } else if (isJannySortMode(datacatSortMode)) {
        meiliCurrentPage++;
    } else {
        const parsed = parseSortMode(datacatSortMode);
        // Mirrors isFreshMode: tag-filtered or searched fresh sorts load via the offset endpoint,
        // so growing the fresh limits for them advanced nothing (the old stall) - they ride the offset
        if (parsed && datacatActiveTagIds.size === 0 && !datacatSearchQuery) {
            if (parsed.window === '24h') datacatFreshLimit24 += FRESH_PAGE_INCREMENT;
            else datacatFreshLimitWeek += FRESH_PAGE_INCREMENT;
        }
    }
    return loadCharacters(true);
}

function renderGrid(characters, append = false) {
    const grid = document.getElementById('datacatGrid');
    if (!grid) return;

    if (!append) {
        grid.innerHTML = '';
        datacatGridRenderedCount = 0;
    }

    let filtered = datacatNsfwEnabled
        ? characters
        : characters.filter(c => !isNsfw(c));

    if (datacatFilterHideOwned) {
        filtered = filtered.filter(c => !isCharInLocalLibrary(c));
    }
    if (datacatFilterHidePossible) {
        filtered = filtered.filter(c => !isCharPossibleMatchObj(c));
    }
    if (datacatFilterHideJanitor) {
        filtered = filtered.filter(c => getSourceKind(c) !== 'janitor');
    }
    if (datacatFilterHideSaucepan) {
        filtered = filtered.filter(c => getSourceKind(c) !== 'saucepan');
    }

    // Client-side: persistent exclude tags from settings
    const dcPersistentExclude = getProviderExcludeTags('datacat');
    if (dcPersistentExclude.length > 0) {
        const lowerExclude = dcPersistentExclude.map(t => t.toLowerCase());
        filtered = filtered.filter(c => {
            const names = resolveTagNames(c.tags || []).map(n => n.toLowerCase());
            return !lowerExclude.some(et => names.includes(et));
        });
    }



    const startIdx = append ? datacatGridRenderedCount : 0;
    const html = filtered.slice(startIdx).map(c => createDatacatCard(c)).join('');
    grid.insertAdjacentHTML('beforeend', html);
    datacatGridRenderedCount = filtered.length;

    observeNewCards();
    updateLoadMore();
}

function updateLoadMore() {
    datacatBrowseView.updateLoadMoreVisibility('datacatLoadMore', datacatHasMore, datacatCharacters.length > 0);
}

// ========================================
// LOAD CHARACTERS
// ========================================

async function loadCharacters(append = false) {
    if (append && datacatIsLoading) return;
    if (!append) { datacatAutoTopUps = 0; datacatTopUpVisible = 0; }
    const thisToken = ++datacatLoadToken;
    datacatIsLoading = true;
    let visibleNew = Infinity; // error paths must never trigger the top-up chain

    const grid = document.getElementById('datacatGrid');
    const loadMoreBtn = document.getElementById('datacatLoadMoreBtn');

    if (!append) {
        updateDatacatSortNotice();
        if (grid) renderSkeletonGrid(grid);
    }

    if (loadMoreBtn) {
        loadMoreBtn.disabled = true;
        loadMoreBtn.innerHTML = ("<i class=\"fa-solid fa-spinner fa-spin\"></i>" + " " + clLocaleMarkup("ui.loading", []) + "");
    }

    try {
        let list = [];
        let total = 0;
        let partial = false;

        if (datacatBrowseMode === 'creator' && datacatCreatorId) {
            if (datacatCreatorSource === 'saucepan') {
                // Saucepan endpoint returns the full author list in one shot.
                // Fetch once on the initial load, then paginate client-side.
                if (!append) {
                    let full = _saucepanCreatorFullList;
                    if (!full || full.length === 0) {
                        const data = await fetchSaucepanCompanionsOfUser(saucepanCreatorHandle);
                        full = data?.characters || [];
                    } else {
                        // Re-sort the cached list (sortCreatorResults mutates in place)
                        full = full.slice();
                    }
                    sortCreatorResults(full, datacatCreatorSortMode);
                    _saucepanCreatorFullList = full;
                    list = full.slice(0, PAGE_SIZE);
                    total = full.length;
                } else {
                    list = (_saucepanCreatorFullList || []).slice(
                        datacatCharacters.length,
                        datacatCharacters.length + PAGE_SIZE,
                    );
                    total = (_saucepanCreatorFullList || []).length;
                }
            } else {
                const data = await fetchDatacatCreatorCharacters(datacatCreatorId, {
                    limit: PAGE_SIZE,
                    offset: datacatCurrentOffset,
                    sortBy: datacatCreatorSortMode
                });
                list = data?.list || [];
                total = data?.total || 0;
                sortCreatorResults(list, datacatCreatorSortMode);
            }
        } else if (isJannySortMode(datacatSortMode)) {
            if (!append) meiliCurrentPage = 1;
            const data = await searchMeiliJanny({
                search: meiliSearchQuery,
                page: meiliCurrentPage,
                limit: PAGE_SIZE,
                sort: datacatSortMode,
                nsfw: datacatNsfwEnabled,
                includeTags: jannyActiveTagIds,
            });
            list = data?.characters || [];
            total = data?.totalHits || 0;
            meiliTotalPages = data?.totalPages || 0;
        } else if (isHampterSortMode(datacatSortMode)) {
            if (!append) hampterCurrentPage = 1;
            const hampterSort = datacatSortMode.replace('hampter_', '');
            const fetchOpts = {
                sort: hampterSort,
                page: hampterCurrentPage,
                search: hampterSearchQuery,
                nsfw: datacatNsfwEnabled,
                authToken: (await window.datacatJanitoraiGetToken?.()) || '',
                // Browsing is an explicit user action, so a Cloudflare block here may spend a
                // clearance-refresh tab. Update checks and other background work never do.
                allowClearance: true,
            };
            let data;
            try {
                // The userscript bridge (if installed) carries this past Cloudflare; otherwise the
                // direct fetch is best-effort and usually blocked. See fetchHampterCharacters.
                data = await fetchHampterCharacters(fetchOpts);
            } catch (err) {
                // A 401 despite a token means it was rejected mid-session; refresh once and retry before giving up.
                if (err?.code === 'HAMPTER_TOKEN_EXPIRED') {
                    const fresh = (await window.datacatJanitoraiForceRefresh?.()) || '';
                    if (!fresh) throw err;
                    data = await fetchHampterCharacters({ ...fetchOpts, authToken: fresh });
                } else {
                    throw err;
                }
            }
            list = data?.characters || [];
            total = data?.total || 0;
            hampterTotalPages = total > 0 ? Math.ceil(total / (data?.pageSize || 34)) : 0;
        } else {
            const tagIds = [...datacatActiveTagIds];
            const parsed = parseSortMode(datacatSortMode);
            // Search and tags both force the offset endpoint (fresh has neither); keep this
            // in lockstep with isFreshMode below and the fresh gate in advanceDatacatPage
            const useRecent = !parsed || tagIds.length > 0 || !!datacatSearchQuery;
            if (useRecent) {
                const data = await fetchRecentPublic({
                    limit: PAGE_SIZE,
                    offset: datacatCurrentOffset,
                    tagIds: tagIds.length > 0 ? tagIds : undefined,
                    search: datacatSearchQuery || undefined,
                    // recent-public honors only sortBy=score, so Score sorts survive tag/search
                    // filtering; the other fresh sorts fall back to newest-first on this path
                    sortBy: parsed?.sortBy === 'score' ? 'score' : undefined
                });
                list = data.characters;
                total = data.totalCount ?? (append ? datacatCurrentOffset : 0) + list.length;
                partial = data.partial;
                if (partial && !list.length) throw Object.assign(new Error(clLocaleText('datacat.partial-page')), { code:'partial-response' });
            } else {
                const is24h = parsed.window === '24h';
                const data = await fetchFreshCharacters({
                    sortBy: parsed.sortBy,
                    limit24: is24h ? datacatFreshLimit24 : 0,
                    limitWeek: is24h ? 0 : datacatFreshLimitWeek,
                });
                if (data) {
                    list = is24h ? data.last24h : data.thisWeek;
                    total = list.length;
                }
            }
        }

        if (thisToken !== datacatLoadToken) return;
        if (!delegatesInitialized) return;

        const freshParsed = parseSortMode(datacatSortMode);
        const isFreshMode = datacatBrowseMode !== 'creator' && freshParsed && datacatActiveTagIds.size === 0 && !datacatSearchQuery;
        const isMeili = isJannySortMode(datacatSortMode);
        const isHampter = isHampterSortMode(datacatSortMode);

        // Creator mode fetches by offset regardless of any lingering browse sort, so it must route
        // here first like the fetch branch above does (sort-keyed routing used to send creator
        // appends through stale meili/hampter page math when such a sort was left selected)
        const isOffsetMode = datacatBrowseMode === 'creator' || (!isMeili && !isHampter && !isFreshMode);

        if (isOffsetMode) {
            if (append) {
                const existingIds = new Set(datacatCharacters.map(c => getCharId(c)));
                datacatCharacters = datacatCharacters.concat(list.filter(c => {
                    const id = getCharId(c);
                    return !id || !existingIds.has(id);
                }));
            } else {
                datacatCharacters = list;
            }
            // Advance by what actually arrived, not by PAGE_SIZE: the server clamps the limit
            datacatCurrentOffset = (append ? datacatCurrentOffset : 0) + list.length;
            datacatHasMore = datacatCurrentOffset < total;
        } else if (isMeili) {
            if (append) {
                const existingIds = new Set(datacatCharacters.map(c => getCharId(c)));
                datacatCharacters = datacatCharacters.concat(list.filter(c => {
                    const id = getCharId(c);
                    return !id || !existingIds.has(id);
                }));
            } else {
                datacatCharacters = list;
            }
            datacatHasMore = meiliCurrentPage < meiliTotalPages;
        } else if (isHampter) {
            if (append) {
                const existingIds = new Set(datacatCharacters.map(c => getCharId(c)));
                datacatCharacters = datacatCharacters.concat(list.filter(c => {
                    const id = getCharId(c);
                    return !id || !existingIds.has(id);
                }));
            } else {
                datacatCharacters = list;
            }
            datacatHasMore = hampterCurrentPage < hampterTotalPages;
        } else {
            // Fresh mode: the endpoint returns a cumulative top-N list, replace wholesale
            datacatCharacters = list;
            const activeLimit = freshParsed.window === '24h' ? datacatFreshLimit24 : datacatFreshLimitWeek;
            datacatHasMore = list.length >= activeLimit;
        }

        const renderedBefore = append ? datacatGridRenderedCount : 0;
        renderGrid(datacatCharacters, append);
        visibleNew = datacatGridRenderedCount - renderedBefore;
        if (partial) showToast(clLocaleText('datacat.partial-page'), 'warning');

        if (!append && datacatCharacters.length === 0) {
            const emptyMsg = datacatBrowseMode === 'creator'
                ? 'No characters found for this creator'
                : 'No characters found';
            grid.innerHTML = `
                <div style="grid-column: 1 / -1; padding: 40px; text-align: center; color: var(--text-muted);">
                    <i class="fa-solid fa-cat" style="font-size: 2rem; opacity: 0.5;"></i>
                    <p style="margin-top: 12px;">${emptyMsg}</p>
                </div>
            `;
        }

        debugLog('[DatacatBrowse] Loaded', list.length, 'characters, offset', datacatCurrentOffset, '/', total, 'mode:', datacatBrowseMode);

    } catch (err) {
        if (thisToken !== datacatLoadToken) return;
        console.error('[DatacatBrowse] Load error:', err);
        const isHampterBlocked = err?.code === 'HAMPTER_BLOCKED' && isHampterSortMode(datacatSortMode);
        const isHampterLoginGated = err?.code === 'HAMPTER_LOGIN_REQUIRED' && isHampterSortMode(datacatSortMode);
        const isHampterTokenExpired = err?.code === 'HAMPTER_TOKEN_EXPIRED' && isHampterSortMode(datacatSortMode);
        const isInlineNotice = isHampterBlocked || isHampterLoginGated || isHampterTokenExpired;
        if (!isInlineNotice) {
            showToast(clLocaleText("ui.datacat-load-failed-a3f17968", { p0: (err.message) }), 'error');
        }
        if (isHampterTokenExpired) {
            // Stale JanitorAI token: stop cleanly on load-more, prompt a re-paste on a fresh load.
            if (append) {
                hampterCurrentPage = Math.max(1, hampterCurrentPage - 1);
                hampterTotalPages = hampterCurrentPage;
                datacatHasMore = false;
                updateLoadMore();
            }
            showToast(clLocaleText("ui.your-janitorai-session-expired-re-paste-fef30c01"), 'warning', 8000);
            if (append) return;
        }
        if (isHampterLoginGated && append) {
            // JanitorAI login-gates page 2+ anonymously; end pagination cleanly instead of erroring.
            hampterCurrentPage = Math.max(1, hampterCurrentPage - 1);
            hampterTotalPages = hampterCurrentPage;
            datacatHasMore = false;
            updateLoadMore();
            showToast(clLocaleText("ui.janitorai-serves-only-the-first-page-1423aa81"), 'info', 7000);
            return;
        }
        if (isHampterBlocked && append) {
            // Cloudflare block; roll the page back so the next Load More refetches it.
            hampterCurrentPage = Math.max(1, hampterCurrentPage - 1);
            showToast(isJanitorBridgeAvailable()
                ? clLocaleText("ui.cloudflare-blocked-this-page-load-your-2ec9f20b")
                : clLocaleText("ui.cloudflare-blocked-this-page-load-install-28f222f8"), 'warning', 6000);
            return;
        }
        if (!append && grid) {
            if (isHampterLoginGated || isHampterTokenExpired) {
                const expired = isHampterTokenExpired;
                grid.innerHTML = `
                    <div style="grid-column: 1 / -1; padding: 40px; text-align: center; color: var(--text-muted); max-width: 560px; margin: 0 auto;">
                        <i class="fa-solid fa-user-lock" style="font-size: 2rem; color: #f5a623;"></i>
                        <p style="margin-top: 12px; color: var(--text-primary);"><strong>${expired ? clLocaleMarkup("ui.your-janitorai-session-expired-7f60400c", []) : clLocaleMarkup("ui.janitorai-requires-an-account-for-2e0dfb2c", [])}</strong></p>
                        <p style="margin-top: 8px;">${expired
                            ? clLocaleMarkup("ui.janitorai-tokens-last-about-3-a7a94954", [])
                            : clLocaleMarkup("ui.the-hampter-sorts-show-the-973d6030", [])}</p>
                        <button data-cl-i18n-text="ui.retry" class="glass-btn" style="margin-top: 12px;" id="datacatRetryBtn">
                            <i class="fa-solid fa-redo"></i> Retry
                        </button>
                    </div>
                `;
            } else if (isHampterBlocked) {
                // The bridge can only replay a LIVE cf_clearance cookie; a connected userscript
                // that still gets 403'd means the pass expired and a site visit refreshes it.
                const bridgeUp = isJanitorBridgeAvailable();
                grid.innerHTML = `
                    <div style="grid-column: 1 / -1; padding: 40px; text-align: center; color: var(--text-muted); max-width: 560px; margin: 0 auto;">
                        <i class="fa-solid fa-shield-halved" style="font-size: 2rem; color: #f5a623;"></i>
                        <p style="margin-top: 12px; color: var(--text-primary);"><strong data-cl-i18n-text="ui.cloudflare-blocked-this-request-35d20588">Cloudflare blocked this request</strong></p>
                        <p style="margin-top: 8px;">${bridgeUp
                            ? clLocaleMarkup("ui.the-userscript-is-connected-but-3cf7a483", ["<a href=\"https://janitorai.com\" target=\"_blank\" rel=\"noopener\" style=\"color: var(--accent);\">janitorai.com</a>"])
                            : clLocaleMarkup("ui.janitorai-s-hampter-sort-orders-a2d1166d", [`<strong data-cl-i18n-text="ui.userscript-name">userscript</strong>`])}</p>
                        ${bridgeUp ? '' : "<p style=\"margin-top: 12px;\"><a data-cl-i18n-text=\"ui.how-to-set-up-the-userscript-1c453f1a\" href=\"#\" id=\"datacatHampterHelpLink\" style=\"color: var(--accent);\">How to set up the userscript &rarr;</a></p>"}
                        <button data-cl-i18n-text="ui.retry" class="glass-btn" style="margin-top: 12px;" id="datacatRetryBtn">
                            <i class="fa-solid fa-redo"></i> Retry
                        </button>
                    </div>
                `;
            } else {
                renderBrowseError(grid, {
                    provider: 'datacat',
                    error: err,
                    message: clLocaleText("ui.load-failed-3d24a10f", { p0: (err.message) }),
                    view: `browse/${datacatSortMode}`,
                    flags: { nsfw: datacatNsfwEnabled },
                    retry: () => loadCharacters(false),
                });
            }
            const retryBtn = document.getElementById('datacatRetryBtn');
            if (retryBtn) retryBtn.addEventListener('click', () => loadCharacters(false));
            document.getElementById('datacatHampterHelpLink')?.addEventListener('click', (e) => {
                e.preventDefault();
                openGalleryInfoModal('providers', 'helpDatacatHampter');
            });
        }
    } finally {
        if (thisToken === datacatLoadToken) {
            datacatIsLoading = false;
            if (loadMoreBtn) {
                loadMoreBtn.disabled = false;
                loadMoreBtn.innerHTML = ("<i class=\"fa-solid fa-plus\"></i>" + " " + clLocaleMarkup("ui.load-more", []) + "");
            }
        }
    }

    // Client-side filters (NSFW-off, hide-owned/possible/source, excludes) can shrink a raw page
    // to a sliver, which reads as the infinite scroll stalling at the bottom. Chain fetches until
    // a full page of VISIBLE cards has landed for this user action, capped like chub's loop.
    if (Number.isFinite(visibleNew) && thisToken === datacatLoadToken && delegatesInitialized
        && datacatViewMode === 'browse' && datacatHasMore
        && (append || datacatCharacters.length > 0)) {
        datacatTopUpVisible += visibleNew;
        if (datacatTopUpVisible < PAGE_SIZE && datacatAutoTopUps < 3) {
            datacatAutoTopUps++;
            // Chained fetches bypass _triggerLoadMore, so drive the loading bar ourselves
            // (the next render's updateLoadMore restores it to hidden/end)
            datacatBrowseView._setScrollIndicator('loading');
            advanceDatacatPage();
        }
    }
}

// ========================================
// FACETED TAG SYSTEM
// ========================================

async function loadFacetedTags() {
    if (datacatTagsLoaded || datacatTagsLoading) return;
    datacatTagsLoading = true;
    const container = document.getElementById('datacatTagsList');
    if (container) container.innerHTML = '<div data-cl-i18n-text="ui.loading-tags" class="browse-tags-loading"><i class="fa-solid fa-spinner fa-spin"></i> Loading tags...</div>';
    try {
        const data = await fetchFacetedTags({ activeTagIds: [...datacatActiveTagIds] });
        if (!data) {
            if (container) container.innerHTML = '<div data-cl-i18n-text="ui.failed-to-load-tags" class="browse-tags-empty">Failed to load tags</div>';
            return;
        }
        datacatTagGroups = data.groups || [];
        datacatTags = data.tags || [];
        datacatTagsLoaded = true;
        renderTagsList(document.getElementById('datacatTagsSearchInput')?.value || '');
        debugLog('[DatacatBrowse] Faceted tags loaded:', datacatTagGroups.length, 'groups,', datacatTags.length, 'tags');
    } catch (e) {
        console.error('[DatacatBrowse] Failed to load faceted tags:', e);
        if (container) container.innerHTML = '<div data-cl-i18n-text="ui.failed-to-load-tags" class="browse-tags-empty">Failed to load tags</div>';
    } finally {
        datacatTagsLoading = false;
    }
}

async function refreshTagCounts() {
    try {
        const data = await fetchFacetedTags({ activeTagIds: [...datacatActiveTagIds] });
        if (!data) return;
        datacatTags = data.tags || [];
        renderTagsList(document.getElementById('datacatTagsSearchInput')?.value || '');
    } catch (e) {
        debugLog('[DatacatBrowse] Tag count refresh failed:', e);
    }
}

function renderTagsList(filter = '') {
    const container = document.getElementById('datacatTagsList');
    if (!container) return;

    if (datacatTags.length === 0) {
        container.innerHTML = '<div data-cl-i18n-text="ui.no-tags-available" class="browse-tags-empty">No tags available</div>';
        return;
    }

    const filterLower = filter.toLowerCase();
    const matchesFilter = (tag) => {
        if (!filter) return true;
        const name = (tag.name || tag.slug || '').toLowerCase();
        const slug = (tag.slug || '').toLowerCase();
        return name.includes(filterLower) || slug.includes(filterLower);
    };

    const buildRow = (tag) => {
        const active = datacatActiveTagIds.has(tag.id);
        const stateClass = active ? 'state-include' : 'state-neutral';
        const stateIcon = active ? '<i class="fa-solid fa-plus"></i>' : '';
        const stateTitle = active ? 'Active: click to remove' : 'Click to filter';
        const countStr = tag.count != null ? ` (${formatNumber(tag.count)})` : '';
        const cleanName = (tag.name || tag.slug || '').replace(/^[\p{Emoji_Presentation}\p{Emoji}\uFE0F\u200D]+\s*/u, '').trim() || tag.name;
        return `
            <div class="browse-tag-filter-item" data-tag-id="${tag.id}">
                <button class="browse-tag-state-btn ${stateClass}" title="${stateTitle}">${stateIcon}</button>
                <span class="tag-label">${escapeHtml(cleanName)}${countStr}</span>
            </div>
        `;
    };

    const groupIds = new Set(datacatTagGroups.map(g => g.id));
    const sortedGroups = [...datacatTagGroups].sort((a, b) => (a.display_order || 0) - (b.display_order || 0));

    let html = '';
    for (const group of sortedGroups) {
        const groupTags = datacatTags
            .filter(t => t.groupId === group.id && matchesFilter(t))
            .sort((a, b) => (b.count || 0) - (a.count || 0));
        if (groupTags.length === 0) continue;
        html += `<div class="dropdown-section-title">${escapeHtml(group.name)}</div>`;
        html += groupTags.map(buildRow).join('');
    }

    // The catalog is ~76k tags and everything outside the curated groups is ungrouped, so the
    // tail renders through the same chunked window the library tag popup uses: only a slice
    // is in the DOM and scrolling near the bottom appends the next one. Active tags pin first.
    const ungrouped = datacatTags
        .filter(t => !groupIds.has(t.groupId) && matchesFilter(t))
        .sort((a, b) => {
            const aActive = datacatActiveTagIds.has(a.id) ? 0 : 1;
            const bActive = datacatActiveTagIds.has(b.id) ? 0 : 1;
            if (aActive !== bActive) return aActive - bActive;
            return (b.count || 0) - (a.count || 0);
        });

    if (!html && ungrouped.length === 0) {
        container.innerHTML = '<div data-cl-i18n-text="ui.no-matching-tags" class="browse-tags-empty">No matching tags</div>';
        return;
    }

    if (ungrouped.length > 0) {
        html += "<div data-cl-i18n-text=\"ui.all-tags-53e1c8c8\" class=\"dropdown-section-title\">All Tags</div>";
    }
    container.innerHTML = html;

    const CHUNK = 250;
    let renderedCount = 0;
    const appendChunk = () => {
        const end = Math.min(renderedCount + CHUNK, ungrouped.length);
        if (end <= renderedCount) return;
        container.insertAdjacentHTML('beforeend', ungrouped.slice(renderedCount, end).map(buildRow).join(''));
        renderedCount = end;
    };
    appendChunk();
    container.onscroll = () => {
        if (renderedCount >= ungrouped.length) return;
        if (container.scrollTop + container.clientHeight >= container.scrollHeight - 200) appendChunk();
    };

    // Delegated so chunk appends dont re-bind and every row shares one handler
    container.onclick = (e) => {
        const item = e.target.closest('.browse-tag-filter-item');
        if (!item || !container.contains(item)) return;
        const tagId = Number(item.dataset.tagId);
        const tag = datacatTags.find(t => t.id === tagId);
        const group = tag ? datacatTagGroups.find(g => g.id === tag.groupId) : null;

        if (datacatActiveTagIds.has(tagId)) {
            datacatActiveTagIds.delete(tagId);
        } else {
            if (group?.exclusive) {
                for (const otherTag of datacatTags.filter(t => t.groupId === group.id)) {
                    datacatActiveTagIds.delete(otherTag.id);
                }
            }
            datacatActiveTagIds.add(tagId);
        }

        cycleTagState(item.querySelector('.browse-tag-state-btn'), datacatActiveTagIds.has(tagId));
        updateTagsButton();
        datacatCurrentOffset = 0;
        loadCharacters(false);
        refreshTagCounts();
    };
}

function cycleTagState(btn, active) {
    btn.className = 'browse-tag-state-btn';
    if (active) {
        btn.classList.add('state-include');
        btn.innerHTML = '<i class="fa-solid fa-plus"></i>';
        btn.title = clLocaleText("ui.active-click-to-remove-b41d6b92");
    } else {
        btn.classList.add('state-neutral');
        btn.innerHTML = '';
        btn.title = clLocaleText("ui.click-to-filter-2dddef49");
    }
}

function updateTagsButton() {
    const btn = document.getElementById('datacatTagsBtn');
    const label = document.getElementById('datacatTagsBtnLabel');
    if (!btn) return;

    const count = isJannyTagMode()
        ? jannyActiveTagIds.size
        : datacatActiveTagIds.size;
    if (count > 0) {
        btn.classList.add('has-filters');
        if (label) label.innerHTML = `Tags <span class="tag-count">(${count})</span>`;
    } else {
        btn.classList.remove('has-filters');
        if (label) label.textContent = clLocaleText("ui.tags");
    }
}

// ========================================
// JANITORAI TAG SYSTEM (MeiliSearch + Hampter modes)
// ========================================

function isJannyTagMode() {
    return isJannySortMode(datacatSortMode);
}

function updateTagsVisibility() {
    const btn = document.getElementById('datacatTagsBtn');
    if (!btn) return;
    // Hampter does have tag params (the janitorai provider sends them), but datacat's hampter
    // mode never wired a picker for them, so it stays hidden here.
    const hide = datacatViewMode === 'following' || isHampterSortMode(datacatSortMode);
    btn.style.display = hide ? 'none' : '';
    if (hide) {
        const dropdown = document.getElementById('datacatTagsDropdown');
        if (dropdown) dropdown.classList.add('hidden');
    }
}

function updateSourceFilterVisibility() {
    const section = document.getElementById('datacatFilterSourceSection');
    if (!section) return;
    // Source filters only meaningful in DataCat-native sort modes (mixed sources).
    // Single-source modes (janny_*, hampter_*) make these filters useless.
    // Following view always mixes sources from followed creators, so always show.
    if (datacatViewMode === 'following') {
        section.style.display = '';
        return;
    }
    const isSingleSourceMode = isJannySortMode(datacatSortMode)
        || isHampterSortMode(datacatSortMode);
    section.style.display = isSingleSourceMode ? 'none' : '';
}

const JANNY_ALL_TAGS = Object.entries(JANNY_TAG_MAP)
    .map(([id, name]) => ({ id: Number(id), name }))
    .sort((a, b) => a.name.localeCompare(b.name));

function renderJannyTagsList(filter = '') {
    const container = document.getElementById('datacatTagsList');
    if (!container) return;

    const filtered = filter
        ? JANNY_ALL_TAGS.filter(t => t.name.toLowerCase().includes(filter.toLowerCase()))
        : JANNY_ALL_TAGS;

    if (filtered.length === 0) {
        container.innerHTML = '<div data-cl-i18n-text="ui.no-matching-tags" class="browse-tags-empty">No matching tags</div>';
        return;
    }

    container.innerHTML = filtered.map(tag => {
        const included = jannyActiveTagIds.has(tag.id);
        const stateClass = included ? 'state-include' : 'state-neutral';
        const stateIcon = included ? '<i class="fa-solid fa-plus"></i>' : '';
        const stateTitle = included ? 'Included: click to remove' : 'Click to include';
        return `
            <div class="browse-tag-filter-item" data-tag-id="${tag.id}">
                <button class="browse-tag-state-btn ${stateClass}" title="${stateTitle}">${stateIcon}</button>
                <span class="tag-label">${escapeHtml(tag.name)}</span>
            </div>
        `;
    }).join('');

    container.querySelectorAll('.browse-tag-filter-item').forEach(item => {
        const tagId = Number(item.dataset.tagId);
        item.addEventListener('click', () => {
            if (jannyActiveTagIds.has(tagId)) {
                jannyActiveTagIds.delete(tagId);
            } else {
                jannyActiveTagIds.add(tagId);
            }
            const btn = item.querySelector('.browse-tag-state-btn');
            cycleTagState(btn, jannyActiveTagIds.has(tagId));
            updateTagsButton();
            if (isHampterSortMode(datacatSortMode)) hampterCurrentPage = 1;
            if (isJannySortMode(datacatSortMode)) meiliCurrentPage = 1;
            datacatCurrentOffset = 0;
            loadCharacters(false);
        });
    });
}

// ========================================
// SORT OPTIONS
// ========================================

const FRESH_SORT_LABELS = [
    { value: 'fresh', get label() { return clLocaleLabel("ui.freshest-6d697a5a"); } },
    { value: 'score', get label() { return clLocaleLabel("ui.score-ea5b1d31"); } },
    { value: 'chat_count', get label() { return clLocaleLabel("ui.chat-count-15d26108"); } },
    { value: 'messages_per_chat', get label() { return clLocaleLabel("ui.msg-chat-c8cad2fb"); } },
    { value: 'first_published', get label() { return clLocaleLabel("ui.first-published-40833f39"); } },
];

const CREATOR_SORT_OPTIONS = [
    { value: 'chat_count', get label() { return clLocaleLabel("ui.most-messages-14f38601"); } },
    { value: 'newest', get label() { return clLocaleLabel("ui.newest-687de836"); } },
    { value: 'oldest', get label() { return clLocaleLabel("ui.oldest-0cd893d5"); } },
];

function isJannySortMode(mode) {
    return mode?.startsWith('janny_');
}

function isHampterSortMode(mode) {
    return mode?.startsWith('hampter_');
}

function parseSortMode(mode) {
    if (mode === 'recent') return null;
    if (isJannySortMode(mode)) return null;
    if (isHampterSortMode(mode)) return null;
    if (mode.endsWith('_week')) return { sortBy: mode.slice(0, -5), window: 'week' };
    if (mode.endsWith('_24h')) return { sortBy: mode.slice(0, -4), window: '24h' };
    return { sortBy: mode, window: '24h' };
}

const JANNY_SORT_OPTIONS = [
    { value: 'janny_newest', get label() { return clLocaleLabel("ui.newest-687de836"); } },
    { value: 'janny_oldest', get label() { return clLocaleLabel("ui.oldest-0cd893d5"); } },
    { value: 'janny_tokens_desc', get label() { return clLocaleLabel("ui.most-tokens-654c6052"); } },
    { value: 'janny_tokens_asc', get label() { return clLocaleLabel("ui.least-tokens-7fb71882"); } },
    { value: 'janny_relevant', get label() { return clLocaleLabel("ui.relevance-902b2ccd"); } },
];

const HAMPTER_SORT_OPTIONS = [
    { value: 'hampter_latest', get label() { return clLocaleLabel("ui.latest-cc9acf8a"); } },
    { value: 'hampter_trending', get label() { return clLocaleLabel("ui.trending-7874fd3b"); } },
    { value: 'hampter_trending24', get label() { return clLocaleLabel("ui.trending-24h-5d419967"); } },
    { value: 'hampter_popular', get label() { return clLocaleLabel("ui.popular-42e18227"); } },
    { value: 'hampter_relevance', get label() { return clLocaleLabel("ui.relevance-902b2ccd"); } },
];

// Derived from the same lists the dropdown is built from, so a retired sort cannot linger here.
// applyDefaults writes a persisted sort straight into datacatSortMode, and a value retired since
// the user saved it would otherwise reach parseSortMode and be sent upstream as a literal sortBy.
function isKnownSortMode(mode) {
    if (mode === 'recent') return true;
    if (FRESH_SORT_LABELS.some(o => mode === `${o.value}_24h` || mode === `${o.value}_week`)) return true;
    if (HAMPTER_SORT_OPTIONS.some(o => o.value === mode)) return true;
    return JANNY_SORT_OPTIONS.some(o => o.value === mode);
}

function buildSortOptionsHtml(selected) {
    let html = `<option data-cl-i18n-text="ui.recent-d3096230" value="recent" ${selected === 'recent' ? 'selected' : ''}>🆕 Recent</option>`;
    html += "<optgroup data-cl-i18n-label=\"ui.last-24-hours-2f577776\" label=\"Last 24 Hours\">";
    for (const o of FRESH_SORT_LABELS) {
        const val = `${o.value}_24h`;
        html += `<option value="${val}" ${val === selected ? 'selected' : ''}>${o.label}</option>`;
    }
    html += '</optgroup><optgroup label="This Week">';
    for (const o of FRESH_SORT_LABELS) {
        const val = `${o.value}_week`;
        html += `<option value="${val}" ${val === selected ? 'selected' : ''}>${o.label}</option>`;
    }
    html += '</optgroup>';
    html += '<optgroup label="JanitorAI (Hampter)">';
    for (const o of HAMPTER_SORT_OPTIONS) {
        html += `<option value="${o.value}" ${o.value === selected ? 'selected' : ''}>${o.label}</option>`;
    }
    html += '</optgroup>';
    html += '<optgroup label="JanitorAI (MeiliSearch)">';
    for (const o of JANNY_SORT_OPTIONS) {
        html += `<option value="${o.value}" ${o.value === selected ? 'selected' : ''}>${o.label}</option>`;
    }
    html += '</optgroup>';
    return html;
}

function updateSortOptions() {
    const el = document.getElementById('datacatSortSelect');
    if (!el) return;
    const isCreator = datacatBrowseMode === 'creator';
    if (isCreator) {
        const current = datacatCreatorSortMode;
        el.innerHTML = CREATOR_SORT_OPTIONS.map(o =>
            `<option value="${o.value}" ${o.value === current ? 'selected' : ''}>${o.label}</option>`
        ).join('');
    } else {
        el.innerHTML = buildSortOptionsHtml(datacatSortMode);
    }
    el._customSelect?.refresh();
}

function updateDatacatSortNotice() {
    const notice = document.getElementById('datacatSortNotice');
    if (!notice) return;
    const preset = parseSortMode(datacatSortMode);
    const filtered = datacatBrowseMode !== 'creator' && (datacatActiveTagIds.size > 0 || datacatSearchQuery);
    const message = preset && filtered
        ? clLocaleText(preset.sortBy === 'score' ? 'ui.datacat-sort-score-no-period' : 'ui.datacat-sort-newest-with-filters')
        : '';
    notice.textContent = message;
    notice.classList.toggle('hidden', !message);
}

function sortCreatorResults(list, mode) {
    if (mode === 'chat_count') {
        list.sort((a, b) => getMsgCount(b) - getMsgCount(a) || getChatCount(b) - getChatCount(a));
    } else if (mode === 'newest') {
        list.sort((a, b) => {
            const da = new Date(a.createdAt || a.created_at || 0);
            const db = new Date(b.createdAt || b.created_at || 0);
            return db - da;
        });
    } else if (mode === 'oldest') {
        list.sort((a, b) => {
            const da = new Date(a.createdAt || a.created_at || 0);
            const db = new Date(b.createdAt || b.created_at || 0);
            return da - db;
        });
    }
}

// ========================================
// CREATOR BROWSING
// ========================================

async function browseCreator(creatorId, opts = {}) {
    if (!creatorId) return;
    const source = opts.source === 'saucepan' ? 'saucepan' : 'datacat';
    datacatBrowseMode = 'creator';
    datacatCreatorId = creatorId;
    datacatCreatorSource = source;
    saucepanCreatorHandle = source === 'saucepan' ? (opts.handle || '') : '';
    _saucepanCreatorFullList = [];
    datacatCurrentOffset = 0;
    datacatCharacters = [];
    datacatHasMore = true;
    datacatGridRenderedCount = 0;

    const banner = document.getElementById('datacatCreatorBanner');
    const bannerName = document.getElementById('datacatCreatorBannerName');

    if (source === 'saucepan') {
        // Saucepan creators aren't on DataCat - skip the creator profile lookup.
        datacatCreatorName = opts.name || saucepanCreatorHandle || creatorId;
    } else {
        const creator = await fetchDatacatCreator(creatorId);
        if (creator) {
            datacatCreatorName = creator.userName || creatorId;
        } else {
            datacatCreatorName = creatorId;
        }
    }
    view._cdRef = { creatorId, source, name: datacatCreatorName, handle: saucepanCreatorHandle };

    if (banner && bannerName) {
        bannerName.textContent = datacatCreatorName;
        banner.classList.remove('hidden');
        window.pushOverlayGuard?.();
    }

    updateFollowButton(creatorId, source);

    datacatCreatorSortMode = 'chat_count';
    const creatorSortEl = document.getElementById('datacatCreatorSortSelect');
    if (creatorSortEl) creatorSortEl.value = 'chat_count';

    updateSortOptions();

    loadCharacters(false);
}

function clearCreatorFilter() {
    datacatBrowseMode = 'recent';
    datacatCreatorId = null;
    datacatCreatorName = '';
    datacatCreatorSource = 'datacat';
    saucepanCreatorHandle = '';
    _saucepanCreatorFullList = [];
    datacatCharacters = [];
    datacatCurrentOffset = 0;
    datacatFreshLimit24 = 80;
    datacatFreshLimitWeek = 20;
    datacatHasMore = true;
    datacatGridRenderedCount = 0;

    const banner = document.getElementById('datacatCreatorBanner');
    if (banner) banner.classList.add('hidden');

    const followBtn = document.getElementById('datacatFollowCreatorBtn');
    if (followBtn) followBtn.style.display = 'none';

    if (_returnToFollowing) {
        _returnToFollowing = false;
        switchDatacatViewMode('following');
        return;
    }

    updateSortOptions();

    loadCharacters(false);
}

// ========================================
// SEARCH
// ========================================

function updateSearchPlaceholder() {
    const input = document.getElementById('datacatSearchInput');
    if (!input) return;
    input.placeholder = clLocaleText("ui.search-characters-or-paste-a-url-f598d92f");
}

function doSearch() {
    const input = document.getElementById('datacatSearchInput');
    const val = (input?.value || '').trim();
    if (!val) {
        // Clear MeiliSearch query if in janny mode and search is emptied
        if (isJannySortMode(datacatSortMode) && meiliSearchQuery) {
            meiliSearchQuery = '';
            meiliCurrentPage = 1;
            datacatCurrentOffset = 0;
            loadCharacters(false);
        }
        // Clear Hampter query if in hampter mode and search is emptied
        if (isHampterSortMode(datacatSortMode) && hampterSearchQuery) {
            hampterSearchQuery = '';
            hampterCurrentPage = 1;
            loadCharacters(false);
        }
        // Clear native feed query if search is emptied
        if (!isJannySortMode(datacatSortMode) && !isHampterSortMode(datacatSortMode)
            && datacatSearchQuery) {
            datacatSearchQuery = '';
            datacatCurrentOffset = 0;
            loadCharacters(false);
        }
        return;
    }

    // UUID -> browse creator
    const uuidMatch = val.match(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i);
    if (uuidMatch) {
        browseCreator(val);
        return;
    }

    // DataCat URL -> browse creator or look up character
    try {
        const url = new URL(val.startsWith('http') ? val : `https://${val}`);
        if (/datacat\.run$/i.test(url.hostname)) {
            const charMatch = url.pathname.match(/\/characters?\/(?:[^/]+\/)*([a-f0-9-]{36})/i);
            if (charMatch) {
                fetchCharacterAndOpenPreview(charMatch[1]);
                return;
            }
            const creatorMatch = url.pathname.match(/\/creators?\/([a-f0-9-]{36})/i);
            if (creatorMatch) {
                browseCreator(creatorMatch[1]);
                return;
            }
        }

        // JanitorAI URL -> look up on DataCat, offer extraction if not found
        if (/^(www\.)?janitorai\.com$/i.test(url.hostname) || /^(www\.)?jannyai\.com$/i.test(url.hostname)) {
            const charMatch = url.pathname.match(/\/characters\/([a-f0-9-]{36})/i);
            if (charMatch) {
                lookupExternalCharacter(charMatch[1], val, 'janitor');
                return;
            }
        }

        // Saucepan URL -> look up on DataCat, offer extraction if not found
        if (/^(www\.)?saucepan\.ai$/i.test(url.hostname)) {
            const charMatch = url.pathname.match(/\/companion\/([a-f0-9-]{36})/i);
            if (charMatch) {
                lookupExternalCharacter(charMatch[1], val, 'saucepan');
                return;
            }
        }
    } catch { /* not a URL */ }

    // Text search in Hampter mode
    if (isHampterSortMode(datacatSortMode)) {
        hampterSearchQuery = val;
        hampterCurrentPage = 1;
        loadCharacters(false);
        return;
    }

    // Text search in MeiliSearch mode
    if (isJannySortMode(datacatSortMode)) {
        meiliSearchQuery = val;
        meiliCurrentPage = 1;
        datacatCurrentOffset = 0;
        loadCharacters(false);
        return;
    }

    // Native text search on the DataCat feed (covers character and creator names)
    datacatSearchQuery = val;
    datacatCurrentOffset = 0;
    loadCharacters(false);
}

// Resolve a creator name against the live feed: recent-public's search matches creator names
// too (verified 2026-07-15), so this works with no cards loaded. Exact name match preferred.
async function resolveCreatorFromFeed(name) {
    try {
        const data = await fetchRecentPublic({ limit: 50, offset: 0, search: name, minTotalTokens: 0 });
        const rows = data?.characters || [];
        const lower = name.toLowerCase();
        return rows.find(c => getCreatorName(c).toLowerCase() === lower)
            || rows.find(c => getCreatorName(c).toLowerCase().includes(lower))
            || null;
    } catch {
        return null;
    }
}

async function performDatacatCreatorSearch() {
    const input = document.getElementById('datacatCreatorSearchInput');
    const query = input?.value.trim();
    if (!query) {
        showToast(clLocaleText("ui.please-enter-a-creator-name-or-9fcb3c33"), 'warning');
        return;
    }
    input.value = '';

    // URL detection
    try {
        const u = new URL(query.startsWith('http') ? query : `https://${query}`);
        if (/datacat\.run$/i.test(u.hostname)) {
            const creatorMatch = u.pathname.match(/\/creators?\/([a-f0-9-]{36})/i);
            if (creatorMatch) {
                browseCreator(creatorMatch[1]);
                return;
            }
        }
    } catch { /* not a URL */ }

    const lowerQuery = query.toLowerCase();

    // Helper: route to saucepan creator browse if the matched hit is a
    // saucepan card (their author IDs are not in DataCat's creator DB).
    const routeFromHit = (hit) => {
        const creatorId = getCreatorId(hit);
        if (!creatorId) return false;
        if (getSourceKind(hit) === 'saucepan') {
            const handle = getCreatorName(hit);
            browseCreator(creatorId, { source: 'saucepan', handle, name: handle });
        } else {
            browseCreator(creatorId);
        }
        return true;
    };

    // Scan followed creators
    const followMatch = datacatFollowedCreators.find(c => c.name?.toLowerCase() === lowerQuery);
    if (followMatch) {
        browseCreator(followMatch.id);
        return;
    }

    // Scan currently loaded browse characters
    const browseMatch = datacatCharacters.find(c => getCreatorName(c).toLowerCase() === lowerQuery);
    if (browseMatch && routeFromHit(browseMatch)) return;

    // Scan following timeline characters
    const followingMatch = datacatFollowingCharacters.find(c => getCreatorName(c).toLowerCase() === lowerQuery);
    if (followingMatch && routeFromHit(followingMatch)) return;

    // Partial match fallback
    const partialFollow = datacatFollowedCreators.find(c => c.name?.toLowerCase().includes(lowerQuery));
    if (partialFollow) {
        browseCreator(partialFollow.id);
        return;
    }

    const partialBrowse = datacatCharacters.find(c => getCreatorName(c).toLowerCase().includes(lowerQuery));
    if (partialBrowse && routeFromHit(partialBrowse)) return;

    const partialFollowing = datacatFollowingCharacters.find(c => getCreatorName(c).toLowerCase().includes(lowerQuery));
    if (partialFollowing && routeFromHit(partialFollowing)) return;

    // Server-side: the feed search covers creator names, so unloaded creators resolve too
    const feedHit = await resolveCreatorFromFeed(query);
    if (feedHit && routeFromHit(feedHit)) return;

    showToast(clLocaleText("ui.creator-not-found-try-pasting-a-5a0953e4"), 'warning');
}

async function fetchCharacterAndOpenPreview(characterId) {
    const grid = document.getElementById('datacatGrid');
    if (grid) {
        renderLoadingState(grid, 'Looking up character...', 'browse-loading');
    }

    try {
        const character = await fetchDatacatCharacter(characterId);
        if (character) {
            openPreviewModal(character);
        } else {
            showToast(clLocaleText("ui.character-not-found-on-datacat-b1f7c708"), 'error');
        }
        clearCreatorFilter();
    } catch (e) {
        showToast(clLocaleText("ui.failed-to-look-up-character-7358349f", { p0: (e.message) }), 'error');
        clearCreatorFilter();
    }
}

// ========================================
// EXTERNAL SOURCE LOOKUP + EXTRACTION (JanitorAI, Saucepan)
// ========================================

const EXTRACT_SOURCES = {
    janitor: {
        label: 'JanitorAI',
        icon: 'fa-solid fa-cat',
        urlBase: 'https://janitorai.com/characters/',
        notFoundCopy: 'JanitorAI character',
    },
    saucepan: {
        label: 'Saucepan',
        icon: 'fa-solid fa-bowl-food',
        urlBase: 'https://saucepan.ai/companion/',
        notFoundCopy: 'Saucepan character',
    },
};

async function lookupExternalCharacter(charId, originalUrl, source = 'janitor') {
    const grid = document.getElementById('datacatGrid');
    if (grid) {
        renderLoadingState(grid, 'Looking up character on DataCat...', 'browse-loading');
    }

    // Hide creator banner, load more, etc.
    const banner = document.getElementById('datacatCreatorBanner');
    if (banner) banner.classList.add('hidden');
    const loadMoreEl = document.getElementById('datacatLoadMore');
    if (loadMoreEl) loadMoreEl.style.display = 'none';

    try {
        const character = await fetchDatacatCharacter(charId, source);
        if (character) {
            openPreviewModal(character);
            clearCreatorFilter();
            return;
        }
    } catch { /* not found */ }

    showExtractionPanel(charId, originalUrl, source);
}

function showExtractionPanel(charId, originalUrl, source = 'janitor') {
    const grid = document.getElementById('datacatGrid');
    if (!grid) return;

    const cfg = EXTRACT_SOURCES[source] || EXTRACT_SOURCES.janitor;
    const sourceUrl = originalUrl || `${cfg.urlBase}${charId}`;
    const shortId = charId.substring(0, 8);

    grid.innerHTML = `
        <div class="datacat-extract-panel" style="grid-column: 1 / -1;">
            <div class="datacat-extract-icon">
                <i class="${cfg.icon}"></i>
            </div>
            <h3 data-cl-i18n-text="ui.character-not-on-datacat-33131afc">Character Not on DataCat</h3>
            <p data-cl-i18n-text="ui.hasn-t-been-extracted-yet-datacat-099e445c" class="datacat-extract-desc">
                ${clLocaleMarkup("ui.this-a798960d", [(cfg.notFoundCopy)])}<code>${escapeHtml(shortId)}...</code>) hasn't been extracted yet.
                DataCat can retrieve its definition using a cloud browser instance.
            </p>
            <p data-cl-i18n-text="ui.extraction-typically-takes-15-60-seconds-b27b74c5" class="datacat-extract-note">
                <i class="fa-solid fa-circle-info"></i>
                Extraction typically takes 15-60 seconds. A public account is used by default.
            </p>
            <div class="datacat-extract-actions">
                <button data-cl-i18n-text="ui.extract-character" id="datacatExtractBtn" class="action-btn primary" data-url="${escapeHtml(sourceUrl)}" data-id="${escapeHtml(charId)}" data-source="${escapeHtml(source)}">
                    <i class="fa-solid fa-cloud-arrow-down"></i> Extract Character
                </button>
                <a href="${escapeHtml(sourceUrl)}" target="_blank" class="action-btn secondary">
                    <i class="fa-solid fa-external-link"></i> ${clLocaleMarkup("ui.view-on-cda3c77d", [(cfg.label)])}
                </a>
            </div>
            <div id="datacatExtractProgress" class="datacat-extract-progress hidden"></div>
        </div>
    `;

    const extractBtn = document.getElementById('datacatExtractBtn');
    if (extractBtn) {
        extractBtn.addEventListener('click', () => {
            startExtraction(extractBtn.dataset.url, extractBtn.dataset.id, extractBtn.dataset.source || 'janitor');
        });
    }
}

async function startExtraction(janitorUrl, janitorId, source = 'janitor') {
    const extractBtn = document.getElementById('datacatExtractBtn');
    const progressEl = document.getElementById('datacatExtractProgress');
    if (!extractBtn || !progressEl) return;

    extractBtn.disabled = true;
    extractBtn.innerHTML = ("<i class=\"fa-solid fa-spinner fa-spin\"></i>" + " " + clLocaleMarkup("ui.submitting-4e78055d", []) + "");
    progressEl.classList.remove('hidden');
    progressEl.innerHTML = `
        <div class="datacat-extract-status">
            <i class="fa-solid fa-spinner fa-spin"></i>
            <span data-cl-i18n-text="ui.submitting-extraction-request-d9e18e8b">Submitting extraction request...</span>
        </div>
    `;

    extractionTargetUrl = janitorUrl;
    extractionTargetId = janitorId;
    extractionStartTime = Date.now();

    try {
        const result = await submitExtraction(janitorUrl, { publicFeed: getSetting('datacatPublicFeed') === true });

        if (result.queued || result.started) {
            extractBtn.innerHTML = ("<i class=\"fa-solid fa-hourglass-half\"></i>" + " " + clLocaleMarkup("ui.extracting-f065fc61", []) + "");
            const position = result.queued ? ` (queue position: ${result.queuePosition || 1})` : '';
            updateExtractionProgress('pending', result.queued ? `Queued for extraction${position}` : 'Extraction started, waiting for completion...');
            startExtractionPolling(janitorId, source);
        } else if (result.requiresLogin) {
            extractBtn.disabled = false;
            extractBtn.innerHTML = ("<i class=\"fa-solid fa-cloud-arrow-down\"></i>" + " " + clLocaleMarkup("ui.extract-character", []) + "");
            updateExtractionProgress('error', 'DataCat has no valid session. The extraction service may be temporarily unavailable.');
        } else if (result.error || result.errorCode) {
            extractBtn.disabled = false;
            extractBtn.innerHTML = ("<i class=\"fa-solid fa-cloud-arrow-down\"></i>" + " " + clLocaleMarkup("ui.retry", []) + "");
            updateExtractionProgress('error', result.message || result.error || 'Extraction failed');
        } else {
            extractBtn.disabled = false;
            extractBtn.innerHTML = ("<i class=\"fa-solid fa-cloud-arrow-down\"></i>" + " " + clLocaleMarkup("ui.retry", []) + "");
            updateExtractionProgress('error', 'Unexpected response from DataCat');
        }
    } catch (e) {
        extractBtn.disabled = false;
        extractBtn.innerHTML = ("<i class=\"fa-solid fa-cloud-arrow-down\"></i>" + " " + clLocaleMarkup("ui.retry", []) + "");
        updateExtractionProgress('error', `Failed to submit: ${e.message}`);
    }
}

function humanizeExtractionError(msg) {
    if (!msg) return 'Extraction failed';
    if (/CHARACTER_NOT_FOUND_OR_SET_TO_PRIVATE/i.test(msg)) return 'Character not found or privated';
    if (/WORKER.?ERROR/i.test(msg)) return msg.replace(/WORKER.?ERROR\s*\(?/i, '').replace(/\)$/, '').trim() || 'Extraction failed';
    return msg;
}

function updateExtractionProgress(status, message) {
    const progressEl = document.getElementById('datacatExtractProgress');
    if (!progressEl) return;

    let icon, colorClass;
    switch (status) {
        case 'pending':
            icon = 'fa-solid fa-spinner fa-spin';
            colorClass = 'datacat-extract-pending';
            break;
        case 'success':
            icon = 'fa-solid fa-check-circle';
            colorClass = 'datacat-extract-success';
            break;
        case 'error':
            icon = 'fa-solid fa-exclamation-circle';
            colorClass = 'datacat-extract-error';
            break;
        default:
            icon = 'fa-solid fa-circle-info';
            colorClass = '';
    }

    const elapsed = extractionStartTime ? Math.round((Date.now() - extractionStartTime) / 1000) : 0;
    const elapsedText = elapsed > 0 && status === 'pending' ? ` <span class="datacat-extract-elapsed">${clLocaleMarkup("ui.s-355d0e59", [(elapsed)])}</span>` : '';

    progressEl.innerHTML = `
        <div class="datacat-extract-status ${colorClass}">
            <i class="${icon}"></i>
            <span>${escapeHtml(message)}${elapsedText}</span>
        </div>
    `;
}

function startExtractionPolling(janitorId, source = 'janitor') {
    stopExtractionPolling();

    let elapsedTimer = setInterval(() => {
        const progressEl = document.getElementById('datacatExtractProgress');
        if (!progressEl || !extractionStartTime) { clearInterval(elapsedTimer); return; }
        const statusEl = progressEl.querySelector('.datacat-extract-elapsed');
        if (statusEl) {
            const elapsed = Math.round((Date.now() - extractionStartTime) / 1000);
            statusEl.textContent = clLocaleText("ui.s-355d0e59", { p0: (elapsed) });
        }
    }, 1000);

    extractionPollTimer = setInterval(async () => {
        try {
            const status = await fetchExtractionStatus();
            if (!status) return;

            const completedEntry = status.history?.find(h => {
                const historyId = String(h.characterId || '').trim();
                return historyId === janitorId;
            });

            if (completedEntry) {
                clearInterval(elapsedTimer);
                stopExtractionPolling();

                if (completedEntry.success !== false && completedEntry.status !== 'error') {
                    updateExtractionProgress('success', 'Extraction complete! Loading character...');
                    // Fetch the now-available character
                    setTimeout(() => fetchExtractedCharacter(janitorId, source), 1000);
                } else {
                    const errMsg = humanizeExtractionError(completedEntry.error || completedEntry.message);
                    updateExtractionProgress('error', errMsg);
                    const extractBtn = document.getElementById('datacatExtractBtn');
                    if (extractBtn) {
                        extractBtn.disabled = false;
                        extractBtn.innerHTML = ("<i class=\"fa-solid fa-cloud-arrow-down\"></i>" + " " + clLocaleMarkup("ui.retry", []) + "");
                    }
                }
                return;
            }

            // Still in progress: update status text
            if (status.inProgress) {
                const phase = status.inProgress.status || 'processing';
                const phaseNames = {
                    opening_page: 'Opening character page',
                    preparing: 'Preparing extraction',
                    initiating: 'Initiating extraction',
                    pulling: 'Pulling character data',
                    post_extract: 'Finalizing',
                    complete: 'Completing',
                };
                const phaseName = phaseNames[phase] || phase.replace(/_/g, ' ');
                updateExtractionProgress('pending', phaseName + '...');
            } else if (status.queueLength > 0) {
                updateExtractionProgress('pending', `Waiting in queue (${status.queueLength} ahead)...`);
            }
        } catch (e) {
            debugLog('[DatacatBrowse] Extraction poll error:', e);
        }
    }, 3000);
}

function stopExtractionPolling() {
    if (extractionPollTimer) {
        clearInterval(extractionPollTimer);
        extractionPollTimer = null;
    }
}

function clearExtractionState() {
    stopExtractionPolling();
    extractionTargetUrl = null;
    extractionTargetId = null;
    extractionStartTime = null;
}

async function fetchExtractedCharacter(janitorId, source = 'janitor') {
    try {
        const character = await fetchDatacatCharacter(janitorId, source);
        if (character) {
            character._fullCharacter = character;
            openPreviewModal(character);
            return;
        }
        // Might need a brief delay for DataCat indexing
        await new Promise(r => setTimeout(r, 2000));
        const retry = await fetchDatacatCharacter(janitorId, source);
        if (retry) {
            retry._fullCharacter = retry;
            openPreviewModal(retry);
            return;
        }
        updateExtractionProgress('success', 'Extraction complete, but the character could not be loaded yet. Try searching again in a moment.');
    } catch (e) {
        updateExtractionProgress('error', `Character extracted but failed to load: ${e.message}`);
    }
}

// ========================================
// MODAL EXTRACTION (extract from preview modal)
// ========================================

function updateInlineExtractionCTA(state, detail) {
    const cta = document.querySelector('.datacat-modal-extract-cta');
    if (!cta) return;
    const iconWrap = cta.querySelector('.datacat-modal-extract-icon-wrap');
    const message = cta.querySelector('.datacat-modal-extract-message');
    const hint = cta.querySelector('.datacat-modal-extract-hint');
    const btn = cta.querySelector('.datacat-modal-extract-btn');

    cta.classList.remove('extracting', 'success', 'error');

    if (state === 'submitting') {
        cta.classList.add('extracting');
        if (iconWrap) iconWrap.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin datacat-modal-extract-icon"></i>';
        if (message) message.textContent = clLocaleText("ui.submitting-extraction-request-d9e18e8b");
        if (hint) hint.textContent = '';
        if (btn) btn.style.display = 'none';
    } else if (state === 'extracting') {
        cta.classList.add('extracting');
        if (iconWrap) iconWrap.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin datacat-modal-extract-icon"></i>';
        if (message) message.textContent = clLocaleText("ui.extraction-in-progress-c15b5fd8");
        if (hint) hint.textContent = detail || '';
        if (btn) btn.style.display = 'none';
    } else if (state === 'progress') {
        if (message) message.textContent = detail || clLocaleText("ui.extracting-f065fc61");
    } else if (state === 'done') {
        cta.classList.add('success');
        if (iconWrap) iconWrap.innerHTML = '<i class="fa-solid fa-circle-check datacat-modal-extract-icon"></i>';
        if (message) message.textContent = clLocaleText("ui.extraction-complete-be12bab5");
        if (hint) hint.textContent = clLocaleText("ui.loading-character-04962981");
        if (btn) btn.style.display = 'none';
    } else if (state === 'error') {
        cta.classList.add('error');
        if (iconWrap) iconWrap.innerHTML = '<i class="fa-solid fa-triangle-exclamation datacat-modal-extract-icon"></i>';
        if (message) message.textContent = detail || clLocaleText("ui.extraction-failed-eac14eb0");
        if (hint) hint.textContent = clLocaleText("ui.try-again-or-check-back-later-37f31c9b");
        if (btn) { btn.disabled = false; btn.style.display = ''; btn.innerHTML = ("<i class=\"fa-solid fa-cloud-arrow-down\"></i>" + " " + clLocaleMarkup("ui.retry", []) + ""); }
    }
}

async function startModalExtraction(charId, source = 'janitor') {
    const importBtn = document.getElementById('datacatImportBtn');
    if (!importBtn) return;

    const cfg = EXTRACT_SOURCES[source] || EXTRACT_SOURCES.janitor;
    const sourceUrl = `${cfg.urlBase}${charId}`;

    importBtn.disabled = true;
    importBtn.innerHTML = ("<i class=\"fa-solid fa-spinner fa-spin\"></i>" + " " + clLocaleMarkup("ui.submitting-4e78055d", []) + "");
    updateInlineExtractionCTA('submitting');

    extractionTargetUrl = sourceUrl;
    extractionTargetId = charId;
    extractionStartTime = Date.now();

    try {
        const result = await submitExtraction(sourceUrl, { publicFeed: getSetting('datacatPublicFeed') === true });

        if (result.queued || result.started) {
            importBtn.innerHTML = ("<i class=\"fa-solid fa-spinner fa-spin\"></i>" + " " + clLocaleMarkup("ui.extracting-f065fc61", []) + "");
            const position = result.queued ? ` (${result.queuePosition || 1})` : '';
            updateInlineExtractionCTA('extracting', position.trim() ? `Queue position${position}` : '');
            startModalExtractionPolling(charId, source);
        } else if (result.requiresLogin) {
            importBtn.disabled = false;
            importBtn.innerHTML = ("<i class=\"fa-solid fa-cloud-arrow-down\"></i>" + " " + clLocaleMarkup("ui.extract-7c8c252c", []) + "");
            updateInlineExtractionCTA('error', 'Session unavailable');
            showToast(clLocaleText("ui.datacat-has-no-valid-session-the-06bef724"), 'error');
        } else {
            importBtn.disabled = false;
            importBtn.innerHTML = ("<i class=\"fa-solid fa-cloud-arrow-down\"></i>" + " " + clLocaleMarkup("ui.retry", []) + "");
            updateInlineExtractionCTA('error', result.message || result.error || 'Extraction failed');
            showToast(result.message || result.error || clLocaleText("ui.extraction-failed-eac14eb0"), 'error');
        }
    } catch (e) {
        importBtn.disabled = false;
        importBtn.innerHTML = ("<i class=\"fa-solid fa-cloud-arrow-down\"></i>" + " " + clLocaleMarkup("ui.retry", []) + "");
        updateInlineExtractionCTA('error', e.message);
        showToast(clLocaleText("ui.failed-to-submit-extraction-506d7e6d", { p0: (e.message) }), 'error');
    }
}

function startModalExtractionPolling(charId, source = 'janitor') {
    stopExtractionPolling();

    const importBtn = document.getElementById('datacatImportBtn');

    let elapsedTimer = setInterval(() => {
        if (!importBtn || !extractionStartTime) { clearInterval(elapsedTimer); return; }
        const elapsed = Math.round((Date.now() - extractionStartTime) / 1000);
        if (importBtn.disabled) {
            const phase = importBtn.dataset.extractPhase || 'Extracting';
            const label = `${phase}... (${elapsed}s)`;
            updateInlineExtractionCTA('progress', label);
        }
    }, 1000);

    extractionPollTimer = setInterval(async () => {
        try {
            const status = await fetchExtractionStatus();
            if (!status) return;

            const completedEntry = status.history?.find(h => {
                const historyId = String(h.characterId || '').trim();
                return historyId === charId;
            });

            if (completedEntry) {
                clearInterval(elapsedTimer);
                clearExtractionState();

                if (completedEntry.success !== false && completedEntry.status !== 'error') {
                    if (importBtn) importBtn.innerHTML = ("<i class=\"fa-solid fa-check-circle\"></i>" + " " + clLocaleMarkup("ui.done-loading-17644244", []) + "");
                    updateInlineExtractionCTA('done');
                    showToast(clLocaleText("ui.extraction-complete-loading-character-64d8d8a6"), 'success');
                    await new Promise(r => setTimeout(r, 1000));
                    try {
                        const character = await fetchDatacatCharacter(charId, source);
                        if (character) {
                            character._fullCharacter = character;
                            openPreviewModal(character);
                            return;
                        }
                        await new Promise(r => setTimeout(r, 2000));
                        const retry = await fetchDatacatCharacter(charId, source);
                        if (retry) {
                            retry._fullCharacter = retry;
                            openPreviewModal(retry);
                            return;
                        }
                        showToast(clLocaleText("ui.character-extracted-but-not-yet-available-106dab37"), 'warning');
                    } catch (e) {
                        showToast(clLocaleText("ui.extracted-but-failed-to-load-491ae525", { p0: (e.message) }), 'error');
                    }
                    if (importBtn) {
                        importBtn.disabled = false;
                        importBtn.innerHTML = ("<i class=\"fa-solid fa-cloud-arrow-down\"></i>" + " " + clLocaleMarkup("ui.retry", []) + "");
                    }
                    updateInlineExtractionCTA('error', 'Extracted but failed to load');
                } else {
                    const errMsg = humanizeExtractionError(completedEntry.error || completedEntry.message);
                    showToast(errMsg, 'error');
                    if (importBtn) {
                        importBtn.disabled = false;
                        importBtn.innerHTML = ("<i class=\"fa-solid fa-cloud-arrow-down\"></i>" + " " + clLocaleMarkup("ui.retry", []) + "");
                    }
                    updateInlineExtractionCTA('error', errMsg);
                }
                return;
            }

            if (status.inProgress) {
                const phase = status.inProgress.status || 'processing';
                const phaseNames = {
                    opening_page: 'Opening page',
                    preparing: 'Preparing',
                    initiating: 'Initiating',
                    pulling: 'Pulling data',
                    post_extract: 'Finalizing',
                    complete: 'Completing',
                };
                if (importBtn) importBtn.dataset.extractPhase = phaseNames[phase] || phase.replace(/_/g, ' ');
            } else if (status.queueLength > 0 && importBtn) {
                importBtn.dataset.extractPhase = `Queue (${status.queueLength})`;
            }
        } catch (e) {
            debugLog('[DatacatBrowse] Modal extraction poll error:', e);
        }
    }, 3000);
}

// ========================================
// FOLLOWING (local creator follow)
// ========================================

function loadFollowedCreators() {
    const saved = getSetting('datacatFollowedCreators');
    // Back-compat: pre-source entries default to 'datacat'.
    datacatFollowedCreators = Array.isArray(saved)
        ? saved.map(c => ({ ...c, source: c.source || 'datacat' }))
        : [];
}

function saveFollowedCreators() {
    setSetting('datacatFollowedCreators', datacatFollowedCreators);
    datacatFollowingOffsets.clear();
    datacatFollowingCharacters = [];
    datacatFollowingFiltered = [];
    datacatFollowingRequest++;
    datacatFollowingLoading = false;
    if (datacatViewMode === 'following' && document.getElementById('datacatFollowingGrid')) {
        void loadFollowingCharacters(true);
    }
}

function isCreatorFollowed(creatorId, source = 'datacat') {
    return datacatFollowedCreators.some(c => c.id === creatorId && (c.source || 'datacat') === source);
}

function followCreator(creatorId, creatorName, source = 'datacat') {
    if (isCreatorFollowed(creatorId, source)) return;
    datacatFollowedCreators.push({ id: creatorId, name: creatorName || creatorId, source });
    saveFollowedCreators();
    updateFollowButton(creatorId, source);
    showToast(clLocaleText("ui.followed-94cdcc57", { p0: (creatorName || 'creator') }), 'success');
}

function unfollowCreator(creatorId, source = 'datacat') {
    const idx = datacatFollowedCreators.findIndex(c => c.id === creatorId && (c.source || 'datacat') === source);
    if (idx === -1) return;
    const name = datacatFollowedCreators[idx].name;
    datacatFollowedCreators.splice(idx, 1);
    saveFollowedCreators();
    updateFollowButton(creatorId, source);
    showToast(clLocaleText("ui.unfollowed-c5acf82c", { p0: (name || 'creator') }), 'info');
}

function updateFollowButton(creatorId, source = datacatCreatorSource) {
    const btn = document.getElementById('datacatFollowCreatorBtn');
    if (!btn) return;

    if (datacatBrowseMode !== 'creator' || datacatCreatorId !== creatorId) return;
    if (datacatCreatorSource !== source) return;

    if (isCreatorFollowed(creatorId, source)) {
        btn.classList.add('active');
        btn.innerHTML = '<i class="fa-solid fa-heart"></i> <span data-cl-i18n-text="ui.following">Following</span>';
        btn.title = clLocaleText("ui.unfollow-this-creator-c88cabaf");
    } else {
        btn.classList.remove('active');
        btn.innerHTML = '<i class="fa-regular fa-heart"></i> <span data-cl-i18n-text="ui.follow">Follow</span>';
        btn.title = clLocaleText("ui.follow-this-creator-2ab623c0");
    }
    btn.style.display = '';
}

async function switchDatacatViewMode(mode) {
    datacatViewMode = mode;

    document.querySelectorAll('.datacat-view-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.datacatView === mode);
    });

    updateSourceFilterVisibility();
    updateTagsVisibility();

    const browseSection = document.getElementById('datacatBrowseSection');
    const followingSection = document.getElementById('datacatFollowingSection');

    const browseSortEl = document.getElementById('datacatSortSelect');
    const followingSortEl = document.getElementById('datacatFollowingSortSelect');
    const bsTarget = browseSortEl?._customSelect?.container || browseSortEl;
    const fsTarget = followingSortEl?._customSelect?.container || followingSortEl;

    if (mode === 'browse') {
        browseSection?.classList.remove('hidden');
        followingSection?.classList.add('hidden');

        if (bsTarget) bsTarget.classList.remove('hidden');
        if (fsTarget) fsTarget.classList.add('hidden');

        if (datacatCharacters.length === 0) {
            loadCharacters(false);
        }

    } else if (mode === 'following') {
        browseSection?.classList.add('hidden');
        followingSection?.classList.remove('hidden');

        if (bsTarget) bsTarget.classList.add('hidden');
        if (fsTarget) fsTarget.classList.remove('hidden');

        if (datacatFollowingCharacters.length === 0) {
            loadFollowingCharacters();
        } else {
            renderFollowing();
        }
    }
}

function loadMoreFollowingCharacters() {
    if (datacatFollowingLoading) return;
    if (datacatFollowingDisplayLimit < datacatFollowingFiltered.length) {
        datacatFollowingDisplayLimit += 60;
        renderFollowing(true);
    } else if (datacatFollowingOffsets.size) {
        datacatFollowingDisplayLimit += 60;
        return loadFollowingCharacters(false, true);
    }
}

async function loadFollowingCharacters(forceRefresh = false, append = false) {
    const grid = document.getElementById('datacatFollowingGrid');
    if (!grid || datacatFollowingLoading) return;
    datacatFollowingLoading = true;
    const request = ++datacatFollowingRequest;
    const isCurrent = () => request === datacatFollowingRequest && grid.isConnected;
    const button = document.getElementById('datacatFollowingLoadMoreBtn');

    if (!append) {
        if (forceRefresh) datacatFollowingDisplayLimit = 60;
        datacatFollowingCharacters = [];
        datacatFollowingFiltered = [];
        datacatFollowingOffsets.clear();
        renderSkeletonGrid(grid);
        datacatBrowseView.updateLoadMoreVisibility('datacatFollowingLoadMore', false, false);
    }
    if (button) button.disabled = true;

    try {
        loadFollowedCreators();
        const disabled = new Set(getSetting('disabledProviders') || []);
        const allowed = creator => !datacatBrowseView.followingOnly || !disabled.has(creator.source);
        if (!datacatFollowedCreators.some(allowed)) {
            renderFollowingEmpty('no_follows');
            return;
        }

        const authors = datacatFollowedCreators.filter(allowed).filter(creator => !append
            || creator.source !== 'saucepan' && datacatFollowingOffsets.has(String(creator.id)));
        const keyOf = card => getSourceKind(card) + ':' + getCharId(card);
        const existing = new Set(datacatFollowingCharacters.map(keyOf));
        const failed = [];
        const batchSize = 3;

        for (let i = 0; i < authors.length; i += batchSize) {
            const batch = authors.slice(i, i + batchSize);
            const results = await Promise.allSettled(batch.map(async creator => {
                if (creator.source === 'saucepan') {
                    const { characters } = await fetchSaucepanCompanionsOfUser(creator.name);
                    return { characters, nextOffset:null };
                }
                const offset = datacatFollowingOffsets.get(String(creator.id)) ?? 0;
                const data = await fetchDatacatCreatorCharacters(creator.id, {
                    limit:FOLLOWING_PAGE_SIZE, offset, sortBy:'newest',
                });
                const characters = data?.list ?? [];
                const next = offset + characters.length;
                const nextOffset = characters.length === FOLLOWING_PAGE_SIZE && (!data.total || next < data.total) ? next : null;
                return { characters, nextOffset };
            }));
            if (!isCurrent()) return;

            for (const [index, result] of results.entries()) {
                const creator = batch[index];
                if (result.status === 'rejected') {
                    failed.push(result.reason);
                    continue;
                }
                const { characters, nextOffset } = result.value;
                if (creator.source !== 'saucepan') {
                    const id = String(creator.id);
                    if (nextOffset === null) datacatFollowingOffsets.delete(id);
                    else datacatFollowingOffsets.set(id, nextOffset);
                }
                for (const hit of characters) {
                    const key = keyOf(hit);
                    if (!getCharId(hit) || existing.has(key)) continue;
                    existing.add(key);
                    datacatFollowingCharacters.push({
                        ...hit,
                        _followedCreatorName:creator.name,
                        _followedCreatorId:creator.id,
                        _followedCreatorSource:creator.source,
                    });
                }
            }
        }

        if (failed.length && !datacatFollowingCharacters.length) throw failed[0];
        if (failed.length) showToast(clLocaleText("ui.following-partial", { count:failed.length }), 'warning');
        if (datacatFollowingCharacters.length) renderFollowing();
        else renderFollowingEmpty('empty');
    } catch (error) {
        if (isCurrent()) renderBrowseError(grid, {
            provider:'datacat',
            error,
            title:clLocaleText("ui.error-loading-timeline-4161029a"),
            view:'timeline',
            flags:{ nsfw:datacatNsfwEnabled },
            retry:() => loadFollowingCharacters(true),
        });
    } finally {
        if (request === datacatFollowingRequest) {
            datacatFollowingLoading = false;
            if (button) button.disabled = false;
        }
    }
}

function renderFollowingEmpty(reason) {
    const grid = document.getElementById('datacatFollowingGrid');
    if (!grid) return;

    if (reason === 'no_follows') {
        grid.innerHTML = `
            <div class="chub-timeline-empty">
                <i class="fa-solid fa-user-plus"></i>
                <h3 data-cl-i18n-text="ui.no-followed-creators-2">No Followed Creators</h3>
                <p data-cl-i18n-text="ui.browse-characters-and-follow-creators-from-93c35e8d">Browse characters and follow creators from their banner to see their characters here.</p>
            </div>
        `;
    } else {
        grid.innerHTML = `
            <div class="chub-timeline-empty">
                <i class="fa-solid fa-inbox"></i>
                <h3 data-cl-i18n-text="ui.no-characters-yet">No Characters Yet</h3>
                <p data-cl-i18n-text="ui.creators-you-follow-haven-t-posted-18acf835">Creators you follow haven't posted characters yet.</p>
            </div>
        `;
    }
}

function sortFollowingCharacters(characters) {
    const sorted = [...characters];
    switch (datacatFollowingSort) {
        case 'newest':
            return sorted.sort((a, b) => {
                const da = new Date(a.createdAt || a.created_at || 0);
                const db = new Date(b.createdAt || b.created_at || 0);
                return db - da;
            });
        case 'oldest':
            return sorted.sort((a, b) => {
                const da = new Date(a.createdAt || a.created_at || 0);
                const db = new Date(b.createdAt || b.created_at || 0);
                return da - db;
            });
        case 'name_asc':
            return sorted.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
        case 'name_desc':
            return sorted.sort((a, b) => (b.name || '').localeCompare(a.name || ''));
        case 'chat_count':
            return sorted.sort((a, b) => getChatCount(b) - getChatCount(a));
        default:
            return sorted;
    }
}

function _handleFollowingCardClick(e) {
    const authorLink = e.target.closest('.browse-card-creator-link');
    if (authorLink) {
        e.stopPropagation();
        const creatorId = authorLink.dataset.creatorId;
        if (creatorId) {
            switchDatacatViewMode('browse');
            const card = authorLink.closest('.browse-card');
            const charId = card?.dataset?.datacatId;
            const hit = charId ? datacatFollowingCharacters.find(c => String(getCharId(c)) === charId
                && getSourceKind(c) === card.dataset.datacatSource) : null;
            if (hit && getSourceKind(hit) === 'saucepan') {
                browseCreator(creatorId, { source: 'saucepan', handle: getCreatorName(hit), name: getCreatorName(hit) });
            } else {
                browseCreator(creatorId);
            }
        }
        return;
    }
    const card = e.target.closest('.browse-card');
    if (!card) return;
    const charId = card.dataset.datacatId;
    if (!charId) return;
    const hit = datacatFollowingCharacters.find(c => String(getCharId(c)) === charId
        && getSourceKind(c) === card.dataset.datacatSource);
    if (hit) openPreviewModal(hit);
}

function renderFollowing(append = false) {
    const grid = document.getElementById('datacatFollowingGrid');
    if (!grid) return;

    let source = datacatFollowingCharacters;

    let filtered = datacatNsfwEnabled
        ? source
        : source.filter(c => !isNsfw(c));

    if (datacatFilterHideOwned) {
        filtered = filtered.filter(c => !isCharInLocalLibrary(c));
    }
    if (datacatFilterHidePossible) {
        filtered = filtered.filter(c => !isCharPossibleMatchObj(c));
    }
    if (datacatFilterHideJanitor) {
        filtered = filtered.filter(c => getSourceKind(c) !== 'janitor');
    }
    if (datacatFilterHideSaucepan) {
        filtered = filtered.filter(c => getSourceKind(c) !== 'saucepan');
    }

    const dcPersistentExclude = getProviderExcludeTags('datacat');
    if (dcPersistentExclude.length > 0) {
        const lowerExclude = dcPersistentExclude.map(t => t.toLowerCase());
        filtered = filtered.filter(c => {
            const names = resolveTagNames(c.tags || []).map(n => n.toLowerCase());
            return !lowerExclude.some(et => names.includes(et));
        });
    }

    const sorted = sortFollowingCharacters(filtered);
    datacatFollowingFiltered = sorted;

    if (sorted.length === 0 && datacatFollowingCharacters.length > 0) {
        grid.innerHTML = `
            <div class="chub-timeline-empty">
                <i class="fa-solid fa-filter"></i>
                <h3 data-cl-i18n-text="ui.no-matching-characters">No Matching Characters</h3>
                <p data-cl-i18n-text="ui.no-characters-match-your-current-nsfw-e9ba3b64">No characters match your current NSFW filter setting.</p>
            </div>
        `;
        const hasMore = datacatFollowingOffsets.size > 0;
        datacatBrowseView.updateLoadMoreVisibility('datacatFollowingLoadMore', hasMore, hasMore);
        return;
    }

    if (append) {
        const existingCount = grid.querySelectorAll('.browse-card').length;
        const newSlice = sorted.slice(existingCount, datacatFollowingDisplayLimit);
        if (newSlice.length > 0) {
            grid.insertAdjacentHTML('beforeend', newSlice.map(c => createDatacatCard(c)).join(''));
            datacatBrowseView.observeImages(grid);
        }
    } else {
        const page = sorted.slice(0, datacatFollowingDisplayLimit);
        grid.innerHTML = page.map(c => createDatacatCard(c)).join('');
        datacatBrowseView.observeImages(grid);
    }

    const hasMore = datacatFollowingDisplayLimit < sorted.length || datacatFollowingOffsets.size > 0;
    datacatBrowseView.updateLoadMoreVisibility('datacatFollowingLoadMore', hasMore, sorted.length > 0);
}

// ========================================
// PREVIEW MODAL
// ========================================

let datacatDetailFetchToken = 0;
let datacatDetailFetchPromise = null;
let datacatLastCreatorNotes = '';

function openPreviewModal(hit) {
    datacatSelectedChar = hit;

    // Ensure modal DOM exists and event listeners are wired even when called
    // from outside the Online tab (e.g. "Open on DataCat" from the link modal
    // before user has visited DataCat browse this session).
    view.injectModals();
    ensureModalEventsAttached();

    const modal = document.getElementById('datacatCharModal');
    if (!modal) return;
    attachLocalComparison(modal, 'datacatImportBtn', () => onlineCard('datacat', getCharId(hit), { name:hit.name, creator:hit.creator_name }, { avatarUrl:resolveDatacatAvatarUrl(hit) }));
    CoreAPI.resetBrowseSectionCollapseState(modal);

    const charId = getCharId(hit);
    const name = hit.name || 'Unknown';
    // Modal header renders ~150px; a thumbnail avoids decoding the full janitorai original on open
    const avatarUrl = resolveDatacatAvatarUrl(hit, { width: 600 }) || '/img/ai4.png';
    const tags = resolveTagNames(hit.tags || []);
    const creatorName = getCreatorName(hit) || 'Unknown';
    const inLibrary = isCharInLocalLibrary(hit);
    const possibleTier = inLibrary ? null : view.getPossibleMatchTier(hit.name || '', creatorName);
    const possibleMatch = !!possibleTier?.show;

    const chatCount = getChatCount(hit);
    const msgCount = getMsgCount(hit);
    const totalTokens = getTotalTokens(hit);
    const createdDate = getCreatedDate(hit) || 'Unknown';

    // Header. Clear the previous card's painted image first: an img keeps showing its old
    // content until the new src decodes, and slow hampter avatars make that stale for seconds.
    const avatarImg = document.getElementById('datacatCharAvatar');
    if (avatarImg.getAttribute('src') !== avatarUrl) avatarImg.removeAttribute('src');
    avatarImg.src = avatarUrl;
    // Full-res (no width param) for the avatar viewer; the square itself stays a thumbnail
    avatarImg.dataset.full = resolveDatacatAvatarUrl(hit, { preferOriginal: true }) || avatarUrl;
    avatarImg.onerror = () => { avatarImg.src = '/img/ai4.png'; };
    BrowseView.adjustPortraitPosition(avatarImg);
    document.getElementById('datacatCharName').textContent = name;
    document.getElementById('datacatCharCreator').textContent = creatorName;
    const openBtn = document.getElementById('datacatOpenInBrowserBtn');
    if (openBtn) {
        if (getSourceKind(hit) === 'saucepan') {
            openBtn.href = `https://saucepan.ai/companion/${charId}`;
            openBtn.title = clLocaleText("ui.open-on-saucepan");
        } else {
            openBtn.href = `${DATACAT_API_BASE}/characters/${charId}`;
            openBtn.title = clLocaleText("ui.open-on-datacat");
        }
    }

    // Stats (adapt to available data)
    const chatsEl = document.getElementById('datacatCharChats');
    const msgsEl = document.getElementById('datacatCharMessages');
    const tokensEl = document.getElementById('datacatCharTokens');
    const dateEl = document.getElementById('datacatCharDate');

    if (chatsEl) chatsEl.textContent = formatNumber(chatCount);
    if (msgsEl) msgsEl.textContent = formatNumber(msgCount);
    if (tokensEl) tokensEl.textContent = formatNumber(totalTokens);
    if (dateEl) dateEl.textContent = createdDate;

    // Tags
    const tagsEl = document.getElementById('datacatCharTags');
    tagsEl.innerHTML = tags.map(t => `<span class="browse-tag">${escapeHtml(t)}</span>`).join('');

    // Skeleton until fetch resolves source; painting twice rebuilds the iframe and flashes.
    const creatorNotesSection = document.getElementById('datacatCharCreatorNotesSection');
    const creatorNotesEl = document.getElementById('datacatCharCreatorNotes');
    datacatLastCreatorNotes = '';
    if (creatorNotesSection && creatorNotesEl) {
        cleanupCreatorNotesContainer(creatorNotesEl);
        creatorNotesSection.style.display = 'block';
        creatorNotesEl.innerHTML = skeletonLines(2);
    }

    // Definition sections: all hidden, single loading indicator shown
    const defLoading = document.getElementById('datacatCharDefinitionLoading');
    if (defLoading) defLoading.style.display = 'block';
    const descSection = document.getElementById('datacatCharDescriptionSection');
    const descEl = document.getElementById('datacatCharDescription');
    const scenarioSection = document.getElementById('datacatCharScenarioSection');
    const scenarioEl = document.getElementById('datacatCharScenario');
    const mesExampleSection = document.getElementById('datacatCharMesExampleSection');
    const mesExampleEl = document.getElementById('datacatCharMesExample');
    const firstMsgSection = document.getElementById('datacatCharFirstMsgSection');
    const firstMsgEl = document.getElementById('datacatCharFirstMsg');
    // Body sections stay hidden until fetch resolves; defLoading covers the wait.
    if (descSection) descSection.style.display = 'none';
    if (scenarioSection) scenarioSection.style.display = 'none';
    if (mesExampleSection) mesExampleSection.style.display = 'none';
    if (firstMsgSection) firstMsgSection.style.display = 'none';

    // Hide alt greetings + greetings stat until download data arrives
    const altGreetingsSection = document.getElementById('datacatCharAltGreetingsSection');
    if (altGreetingsSection) altGreetingsSection.style.display = 'none';
    const greetingsStat = document.getElementById('datacatCharGreetingsStat');
    if (greetingsStat) greetingsStat.style.display = 'none';
    CoreAPI.setBrowseAltGreetings([]);

    // Hide linked-lorebooks section + stat until detail fetch reveals scripts
    const lorebooksSection = document.getElementById('datacatCharLorebooksSection');
    if (lorebooksSection) lorebooksSection.style.display = 'none';
    const lorebookStat = document.getElementById('datacatCharLorebookStat');
    if (lorebookStat) lorebookStat.style.display = 'none';
    const lorebooksList = document.getElementById('datacatCharLorebooksList');
    if (lorebooksList) lorebooksList.innerHTML = '';

    // Hide gallery until detail fetch reveals saucepan portraits
    const gallerySection = document.getElementById('datacatCharGallerySection');
    if (gallerySection) gallerySection.style.display = 'none';
    const galleryGrid = document.getElementById('datacatCharGalleryGrid');
    if (galleryGrid) galleryGrid.innerHTML = '';
    const galleryLabel = document.getElementById('datacatCharGalleryLabel');
    if (galleryLabel) galleryLabel.textContent = '';

    // Import button - neutral loading state until definition fetch resolves
    const importBtn = document.getElementById('datacatImportBtn');
    delete importBtn.dataset.extractId;
    delete importBtn.dataset.extractPhase;
    if (inLibrary) {
        importBtn.innerHTML = ("<i class=\"fa-solid fa-check\"></i>" + " " + clLocaleMarkup("ui.in-library-c6672811", []) + "");
        importBtn.classList.add('secondary');
        importBtn.classList.remove('primary', 'warning');
        importBtn.disabled = false;
    } else {
        importBtn.innerHTML = ("<i class=\"fa-solid fa-circle-notch fa-spin\"></i>" + " " + clLocaleMarkup("ui.loading", []) + "");
        importBtn.classList.remove('primary', 'secondary', 'warning');
        importBtn.classList.add('secondary');
        importBtn.disabled = true;
    }

    modal.classList.remove('hidden');
    const charBody = modal.querySelector('.browse-char-body');
    if (charBody) charBody.scrollTop = 0;

    // Fetch full details in background
    const fetchToken = ++datacatDetailFetchToken;
    datacatDetailFetchPromise = fetchAndPopulateDetails(hit, fetchToken);
}

async function fetchAndPopulateDetails(hit, token) {
    const charId = getCharId(hit);
    const name = hit.name || 'Unknown';
    const isSaucepanHit = getSourceKind(hit) === 'saucepan';

    // For Saucepan hits, fetch companion detail in parallel to learn whether
    // the definition is publicly open. The search/listing endpoint omits
    // `open_definition`, so this is the only way to surface a lock warning.
    const saucepanDetailPromise = isSaucepanHit
        ? fetchSaucepanCompanion(charId).catch(() => null)
        : Promise.resolve(null);

    function renderLockedDefBanner() {
        return `
            <div class="datacat-modal-locked-banner">
                <i class="fa-solid fa-lock"></i>
                <div>
                    <strong data-cl-i18n-text="ui.locked-definition-d8566613">Locked Definition</strong>
                    <p data-cl-i18n-text="ui.this-saucepan-companion-s-definition-is-6864d11f">This Saucepan companion's definition is not publicly available. Extraction may not retrieve the full character body.</p>
                </div>
            </div>
        `;
    }

    function showExtractionCTA(message, { locked = false } = {}) {
        const source = isSaucepanHit ? 'saucepan' : 'janitor';
        const cfg = EXTRACT_SOURCES[source];
        // Unextracted cards have no body fields, so skeletons left from modal-open never resolve.
        const hideIds = ['datacatCharScenarioSection', 'datacatCharFirstMsgSection', 'datacatCharMesExampleSection'];
        for (const id of hideIds) {
            const el = document.getElementById(id);
            if (el) el.style.display = 'none';
        }
        // No extraction means hit.description is all the creator-blurb we'll ever get.
        const immediateDesc = (hit.description || '').trim();
        const ctaNotesSection = document.getElementById('datacatCharCreatorNotesSection');
        const ctaNotesEl = document.getElementById('datacatCharCreatorNotes');
        if (ctaNotesSection && ctaNotesEl) {
            if (immediateDesc) {
                ctaNotesSection.style.display = 'block';
                datacatLastCreatorNotes = immediateDesc;
                if (!ctaNotesEl.querySelector('iframe')) ctaNotesEl.innerHTML = skeletonLines(3);
                deferCall(ctaNotesEl, () => renderCreatorNotesSecure(immediateDesc, name, ctaNotesEl));
            } else {
                ctaNotesSection.style.display = 'none';
                cleanupCreatorNotesContainer(ctaNotesEl);
            }
        }
        const descSection = document.getElementById('datacatCharDescriptionSection');
        const descEl = document.getElementById('datacatCharDescription');
        if (descSection) descSection.style.display = 'block';
        if (descEl) descEl.innerHTML = `
            ${locked ? renderLockedDefBanner() : ''}
            <div class="datacat-modal-extract-cta">
                <div class="datacat-modal-extract-icon-wrap">
                    <i class="fa-solid fa-wand-magic-sparkles datacat-modal-extract-icon"></i>
                </div>
                <p class="datacat-modal-extract-message">${escapeHtml(message)}</p>
                <p class="datacat-modal-extract-hint">${clLocaleMarkup("ui.use-datacat-s-extraction-service-to-8bf58145", [(cfg.label)])}</p>
                <button data-cl-i18n-text="ui.extract-character" class="action-btn primary datacat-modal-extract-btn" data-extract-id="${escapeHtml(String(charId))}" data-extract-source="${source}">
                    <i class="fa-solid fa-cloud-arrow-down"></i> Extract Character
                </button>
            </div>
        `;
        const inlineBtn = descEl?.querySelector('.datacat-modal-extract-btn');
        if (inlineBtn) inlineBtn.addEventListener('click', () => startModalExtraction(charId, source));
        const importBtn = document.getElementById('datacatImportBtn');
        if (importBtn) {
            importBtn.disabled = false;
            importBtn.innerHTML = ("<i class=\"fa-solid fa-cloud-arrow-down\"></i>" + " " + clLocaleMarkup("ui.extract-7c8c252c", []) + "");
            importBtn.classList.remove('primary', 'secondary', 'warning');
            importBtn.classList.add('primary');
            importBtn.dataset.extractId = charId;
            importBtn.dataset.extractSource = source;
        }
    }

    // Start download fetch early (runs in parallel with character fetch)
    const hitSource = getSourceKind(hit);
    const downloadPromise = fetchDatacatDownload(charId, hitSource).catch(() => null);

    try {
        const character = hit._fullCharacter || await fetchDatacatCharacter(charId, hitSource);

        if (token !== datacatDetailFetchToken) return;

        // Hide the loading indicator
        const defLoading = document.getElementById('datacatCharDefinitionLoading');
        if (defLoading) defLoading.style.display = 'none';

        if (!character) {
            const saucepanDetail = await saucepanDetailPromise;
            const lockedDef = isSaucepanHit && saucepanDetail && saucepanDetail.open_definition === false;
            showExtractionCTA(isSaucepanHit
                ? 'This Saucepan character has not been extracted to DataCat yet.'
                : 'Character definition is hidden or unavailable.',
                { locked: lockedDef });
            return;
        }

        // Store full data on the selected char for import
        if (datacatSelectedChar && getCharId(datacatSelectedChar) === charId) {
            datacatSelectedChar._fullCharacter = character;
        }

        // The listing row only knew the 640px card variant; upgrade the avatar viewer to the
        // true original now that the detail payload is here.
        const detailAvatarImg = document.getElementById('datacatCharAvatar');
        if (detailAvatarImg) {
            const fullRes = resolveDatacatAvatarUrl(character, { preferOriginal: true });
            if (fullRes) detailAvatarImg.dataset.full = fullRes;
        }

        // Update creator name if available (MeiliSearch hits lack it)
        const charCreatorName = character.creator_name || character.creatorName || '';
        if (charCreatorName) {
            const creatorEl = document.getElementById('datacatCharCreator');
            if (creatorEl) creatorEl.textContent = charCreatorName;
            if (datacatSelectedChar && getCharId(datacatSelectedChar) === charId) {
                datacatSelectedChar.creator_name = charCreatorName;
            }
        }

        // Only Saucepan repair variants overload description with the body; janitor variants mirror the row blurb and must never paint as the body.
        const recoveredVariant = pickRecoveryVariant(character);
        const charIsSaucepan = getSourceKind(character) === 'saucepan' || getSourceKind(hit) === 'saucepan';
        const v2Data = character?.chara_card_v2_json?.data || null;
        const saucepanBody = charIsSaucepan
            ? (recoveredVariant?.description || v2Data?.description || character.description || '')
            : '';
        const personality = charIsSaucepan
            ? saucepanBody
            : (character.personality || recoveredVariant?.personality || stripDatacatMarkers(v2Data?.description) || '');
        const scenario = recoveredVariant?.scenario || character.scenario || v2Data?.scenario || '';
        const firstMessage = recoveredVariant?.first_message || character.first_message || v2Data?.first_mes || '';
        const canPaintBody = !!recoveredVariant || !charIsSaucepan || !!saucepanBody;

        // Resolve Saucepan lock state if we have detail data. When the
        // character is on DataCat but the definition is locked AND we have
        // no recovered variant, the body sections are empty: surface a
        // banner so the user understands why.
        const saucepanDetail = await saucepanDetailPromise;
        const saucepanLocked = isSaucepanHit && saucepanDetail && saucepanDetail.open_definition === false;
        const showLockedBanner = saucepanLocked && !recoveredVariant;

        const descSection = document.getElementById('datacatCharDescriptionSection');
        if (descSection) {
            const descEl = document.getElementById('datacatCharDescription');
            if (personality && canPaintBody) {
                descSection.style.display = 'block';
                if (descEl) {
                    // locked banner stays app-side; the definition body renders in the contained iframe
                    cleanupCreatorNotesContainer(descEl);
                    descEl.innerHTML = showLockedBanner ? renderLockedDefBanner() : '';
                    const descBody = document.createElement('div');
                    descEl.appendChild(descBody);
                    renderCardHtmlSecure(personality, name, descBody);
                }
            } else if (showLockedBanner) {
                descSection.style.display = 'block';
                if (descEl) descEl.innerHTML = renderLockedDefBanner();
            } else {
                descSection.style.display = 'none';
                if (descEl) descEl.innerHTML = '';
            }
        }

        const scenarioSection = document.getElementById('datacatCharScenarioSection');
        const scenarioEl = document.getElementById('datacatCharScenario');
        if (scenarioSection && scenario && canPaintBody) {
            scenarioSection.style.display = 'block';
            if (scenarioEl) deferRender(scenarioEl, () => safePurify(formatRichText(scenario, name, true), BROWSE_PURIFY_CONFIG));
        } else if (scenarioSection) {
            scenarioSection.style.display = 'none';
        }

        const firstMsgSection = document.getElementById('datacatCharFirstMsgSection');
        const firstMsgEl = document.getElementById('datacatCharFirstMsg');
        if (firstMsgSection && firstMessage && canPaintBody) {
            firstMsgSection.style.display = 'block';
            if (firstMsgEl) {
                deferRender(firstMsgEl, () => safePurify(formatRichText(firstMessage, name, true), BROWSE_PURIFY_CONFIG));
                firstMsgEl.dataset.fullContent = firstMessage;
            }
        } else if (firstMsgSection) {
            firstMsgSection.style.display = 'none';
        }

        // Silently update stats values if full character has better data
        const chatsEl = document.getElementById('datacatCharChats');
        const msgsEl = document.getElementById('datacatCharMessages');
        const tokensEl = document.getElementById('datacatCharTokens');
        const fullChatCount = getChatCount(character);
        const fullMsgCount = getMsgCount(character);
        const fullTokens = getTotalTokens(character);
        if (chatsEl && fullChatCount) chatsEl.textContent = formatNumber(fullChatCount);
        if (msgsEl && fullMsgCount) msgsEl.textContent = formatNumber(fullMsgCount);
        if (tokensEl && fullTokens) tokensEl.textContent = formatNumber(fullTokens);

        // Refresh creator notes only if content changed (avoids iframe rebuild flash).
        // Source field differs by row kind: JanitorAI puts the blurb in
        // `character.description`; Saucepan puts the body there and exposes
        // the actual blurb via `companion_snapshot.full_description` (with
        // formatting markers) or the V2 mapping in `chara_card_v2_json.data`.
        const fullCreatorNotes = (charIsSaucepan
            ? (character?.companion_snapshot?.full_description
                || character?.intercepted_chat_data?.companion_snapshot?.full_description
                || v2Data?.creator_notes
                || '')
            : (character.description || '')).trim();
        const creatorNotesSection = document.getElementById('datacatCharCreatorNotesSection');
        const creatorNotesEl = document.getElementById('datacatCharCreatorNotes');
        if (fullCreatorNotes && fullCreatorNotes !== datacatLastCreatorNotes) {
            datacatLastCreatorNotes = fullCreatorNotes;
            if (creatorNotesSection) creatorNotesSection.style.display = 'block';
            if (creatorNotesEl) {
                if (!creatorNotesEl.querySelector('iframe')) creatorNotesEl.innerHTML = skeletonLines(3);
                deferCall(creatorNotesEl, () => renderCreatorNotesSecure(fullCreatorNotes, name, creatorNotesEl));
            }
        } else if (!fullCreatorNotes && !datacatLastCreatorNotes) {
            if (creatorNotesSection) creatorNotesSection.style.display = 'none';
            if (creatorNotesEl) creatorNotesEl.innerHTML = '';
        }

        // Update tags only if they differ from what's already rendered
        if (character.tags?.length) {
            const tagsEl = document.getElementById('datacatCharTags');
            if (tagsEl) {
                const fullTags = resolveTagNames(character.tags);
                const newHtml = fullTags.map(t => `<span class="browse-tag">${escapeHtml(t)}</span>`).join('');
                if (tagsEl.innerHTML !== newHtml) tagsEl.innerHTML = newHtml;
            }
        }

        // Linked lorebooks (external, metadata-only). DataCat stores attached
        // lorebooks/scripts on `character.scripts[]`. Their entries are not
        // reachable through cl-helper, so this is a heads-up surface only
        renderDatacatLorebooks(character.scripts);

        // Saucepan portraits gallery
        const portraits = character?.companion_snapshot?.portraits;
        if (Array.isArray(portraits) && portraits.length > 0) {
            const gallerySection = document.getElementById('datacatCharGallerySection');
            const galleryGrid = document.getElementById('datacatCharGalleryGrid');
            const galleryLabel = document.getElementById('datacatCharGalleryLabel');
            if (gallerySection && galleryGrid) {
                gallerySection.style.display = 'block';
                if (galleryLabel) galleryLabel.textContent = `(${portraits.length})`;
                galleryGrid.innerHTML = portraits.map(p => {
                    const url = p?.image?.highres_url;
                    if (!url) return '';
                    const title = p?.description || p?.name || 'Gallery image';
                    return `<div class="browse-gallery-cell"><img class="browse-gallery-thumb" src="${escapeHtml(url)}" alt="${escapeHtml(title)}" title="${escapeHtml(title)}" loading="lazy" onload="this.parentElement.classList.add('loaded')" onerror="this.parentElement.classList.add('load-failed')"></div>`;
                }).join('');
            }
        }

        // Enable import button now that full character data is confirmed
        const importBtn = document.getElementById('datacatImportBtn');
        if (importBtn && !importBtn.dataset.extractId) {
            const inLibrary = isCharInLocalLibrary(hit);
            if (inLibrary) {
                importBtn.innerHTML = ("<i class=\"fa-solid fa-check\"></i>" + " " + clLocaleMarkup("ui.in-library-c6672811", []) + "");
                importBtn.classList.add('secondary');
                importBtn.classList.remove('primary', 'warning');
            } else {
                const creatorName = character.creator_name || character.creatorName || hit.creator_name || '';
                const possibleMatch = view.isCharPossibleMatch(name, creatorName);
                if (possibleMatch) {
                    importBtn.innerHTML = ("<i class=\"fa-solid fa-download\"></i>" + " " + clLocaleMarkup("ui.import-possible-match-6c8c9a87", []) + "");
                    importBtn.classList.add('warning');
                    importBtn.classList.remove('primary', 'secondary');
                } else {
                    importBtn.innerHTML = ("<i class=\"fa-solid fa-download\"></i>" + " " + clLocaleMarkup("ui.import", []) + "");
                    importBtn.classList.add('primary');
                    importBtn.classList.remove('secondary', 'warning');
                }
            }
            importBtn.disabled = false;
        }

        // Fetch download data for alternate greetings and example messages
        downloadPromise.then(downloadData => {
            if (token !== datacatDetailFetchToken) return;
            const d = downloadData?.data;

            // /download is authoritative for the body fields when available.
            // The character endpoint sometimes carries a short synopsis that
            // DataCat scraped from JanitorAI's listing page in the
            // `personality` slot - using that as the Description gives the
            // preview content that doesn't match what gets imported. Import
            // already prefers /download via buildV2FromDownload, so this
            // mirrors that behavior.
            //
            // Exception: Saucepan with a recovery variant. The recovered
            // variant is the only authoritative source for repaired cards;
            // /download returns empty fields in that case.
            const useRecoveryAsAuthority = charIsSaucepan && !!recoveredVariant;
            const needSaucepanFallback = charIsSaucepan && !recoveredVariant;
            if (d) {
                const dlDesc = d.personality || d.description || '';
                const shouldOverwriteDesc = !useRecoveryAsAuthority
                    && dlDesc
                    && (needSaucepanFallback || !personality || dlDesc !== personality);
                if (shouldOverwriteDesc) {
                    const ds = document.getElementById('datacatCharDescriptionSection');
                    const de = document.getElementById('datacatCharDescription');
                    if (ds) ds.style.display = 'block';
                    if (de) {
                        cleanupCreatorNotesContainer(de);
                        de.innerHTML = showLockedBanner ? renderLockedDefBanner() : '';
                        const deBody = document.createElement('div');
                        de.appendChild(deBody);
                        renderCardHtmlSecure(dlDesc, name, deBody);
                    }
                }
                if (d.scenario && !useRecoveryAsAuthority && (needSaucepanFallback || !scenario || d.scenario !== scenario)) {
                    const ss = document.getElementById('datacatCharScenarioSection');
                    const se = document.getElementById('datacatCharScenario');
                    if (ss) ss.style.display = 'block';
                    if (se) deferRender(se, () => safePurify(formatRichText(d.scenario, name, true), BROWSE_PURIFY_CONFIG));
                }
                if (d.first_mes && !useRecoveryAsAuthority && (needSaucepanFallback || !firstMessage || d.first_mes !== firstMessage)) {
                    const fs = document.getElementById('datacatCharFirstMsgSection');
                    const fe = document.getElementById('datacatCharFirstMsg');
                    if (fs) fs.style.display = 'block';
                    if (fe) {
                        deferRender(fe, () => safePurify(formatRichText(d.first_mes, name, true), BROWSE_PURIFY_CONFIG));
                        fe.dataset.fullContent = d.first_mes;
                    }
                }
            }

            // Example messages - only present in the download payload
            const mesExample = d?.mes_example || '';
            const mesSection = document.getElementById('datacatCharMesExampleSection');
            const mesEl = document.getElementById('datacatCharMesExample');
            if (mesExample && mesSection && mesEl) {
                mesSection.style.display = 'block';
                deferRender(mesEl, () => safePurify(formatRichText(mesExample, name, true), BROWSE_PURIFY_CONFIG));
                mesEl.dataset.fullContent = mesExample;
            } else if (mesSection) {
                mesSection.style.display = 'none';
            }

            renderAltGreetings(d?.alternate_greetings, name);
        });
    } catch (err) {
        debugLog('[DatacatBrowse] Detail fetch error:', err);
        if (token === datacatDetailFetchToken) {
            const defLoading = document.getElementById('datacatCharDefinitionLoading');
            if (defLoading) defLoading.style.display = 'none';
            showExtractionCTA('Could not load character definition.');
        }
    }
}

function renderDatacatLorebooks(scripts) {
    const section = document.getElementById('datacatCharLorebooksSection');
    const listEl = document.getElementById('datacatCharLorebooksList');
    const countEl = document.getElementById('datacatCharLorebooksCount');
    const stat = document.getElementById('datacatCharLorebookStat');

    if (!section || !listEl) return;

    const lorebooks = Array.isArray(scripts)
        ? scripts.filter(s => s && s.type === 'lorebook' && s.id)
        : [];

    if (lorebooks.length === 0) {
        section.style.display = 'none';
        listEl.innerHTML = '';
        if (countEl) countEl.textContent = '';
        if (stat) stat.style.display = 'none';
        return;
    }

    // Not downloadable = fully private OR listed-but-content-locked (is_code_public false).
    const lockedCount = lorebooks.filter(s => s.is_public === false || s.is_code_public === false).length;
    const allLocked = lockedCount === lorebooks.length;
    const noneDownloadable = lockedCount === 0
        ? null
        : (allLocked
            ? 'These lorebooks are private or content-locked by their creator and cannot be downloaded through Character Library.'
            : 'Some of these lorebooks are private or content-locked and cannot be downloaded through Character Library.');

    if (stat) {
        stat.style.display = 'flex';
        const label = lorebooks.length === 1 ? 'lorebook' : 'lorebooks';
        stat.innerHTML = `<i class="fa-solid fa-book"></i> <span id="datacatCharLorebookCount">${lorebooks.length}</span> ${label}`;
        stat.title = noneDownloadable || clLocaleText("ui.public-lorebooks-are-downloaded-as-f553fb7a");
    }
    if (countEl) countEl.textContent = `(${lorebooks.length})`;

    const note = document.getElementById('datacatCharLorebooksNote');
    const noteText = document.getElementById('datacatCharLorebooksNoteText');
    if (note && noteText) {
        if (!noneDownloadable) {
            note.style.display = 'none';
        } else {
            note.style.display = '';
            noteText.textContent = noneDownloadable;
        }
    }

    section.style.display = 'block';
    listEl.innerHTML = lorebooks.map(s => {
        const title = escapeHtml(s.title || 'Untitled lorebook');
        const author = s.user_name ? `<span class="datacat-lorebook-author">${clLocaleMarkup("ui.by-7e9c3142", [(escapeHtml(s.user_name))])}</span>` : '';
        const desc = (s.description || '').trim();
        const descHtml = desc ? `<div class="datacat-lorebook-desc">${escapeHtml(desc)}</div>` : '';
        const visibility = s.is_public === false
            ? "<span data-cl-i18n-text=\"ui.private-04d9f223\" data-cl-i18n-title=\"ui.not-publicly-browsable-on-datacat\" class=\"datacat-lorebook-meta-item datacat-lorebook-private\" title=\"Not publicly browsable on DataCat\"><i class=\"fa-solid fa-lock\"></i> Private</span>"
            : (s.is_code_public === false
                ? "<span data-cl-i18n-title=\"ui.entries-are-hidden-by-the-creator-a1bc76c4\" data-cl-i18n-text=\"ui.content-locked-1e28611e\" class=\"datacat-lorebook-meta-item datacat-lorebook-private\" title=\"Entries are hidden by the creator; the lorebook cannot be downloaded\"><i class=\"fa-solid fa-lock\"></i> Content locked</span>"
                : '');
        const meta = visibility ? `<div class="datacat-lorebook-meta">${visibility}</div>` : '';
        return `
            <div class="datacat-lorebook-row">
                <div class="datacat-lorebook-row-main">
                    <div class="datacat-lorebook-title-line">
                        <i class="fa-solid fa-book"></i>
                        <span class="datacat-lorebook-title">${title}</span>
                        ${author}
                    </div>
                    ${descHtml}
                    ${meta}
                </div>
            </div>
        `;
    }).join('');
}

function renderAltGreetings(greetings, charName) {
    const section = document.getElementById('datacatCharAltGreetingsSection');
    const listEl = document.getElementById('datacatCharAltGreetings');
    const countEl = document.getElementById('datacatCharAltGreetingsCount');

    if (!section || !listEl) return;

    const greetingsStat = document.getElementById('datacatCharGreetingsStat');
    const greetingsCountEl = document.getElementById('datacatCharGreetingsCount');

    if (!Array.isArray(greetings) || greetings.length === 0) {
        section.style.display = 'none';
        listEl.innerHTML = '';
        if (countEl) countEl.textContent = '';
        if (greetingsStat) greetingsStat.style.display = 'none';
        CoreAPI.setBrowseAltGreetings([]);
        return;
    }

    if (greetingsStat) greetingsStat.style.display = 'flex';
    if (greetingsCountEl) greetingsCountEl.textContent = String(greetings.length + 1);

    const buildPreview = (text) => {
        const cleaned = (text || '').replace(/\s+/g, ' ').trim();
        if (!cleaned) return 'No content';
        return cleaned.length > 90 ? `${cleaned.slice(0, 87)}...` : cleaned;
    };

    section.style.display = 'block';
    listEl.innerHTML = greetings.map((greeting, idx) => {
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

    listEl.querySelectorAll('details.browse-alt-greeting').forEach(details => {
        details.addEventListener('toggle', function onToggle() {
            if (!details.open) return;
            const body = details.querySelector('.browse-alt-greeting-body');
            if (body && !body.dataset.rendered) {
                const idx = parseInt(details.dataset.greetingIdx, 10);
                if (greetings[idx] != null) {
                    deferRender(body, () => safePurify(formatRichText(greetings[idx], charName, true), BROWSE_PURIFY_CONFIG));
                }
                body.dataset.rendered = '1';
            }
        }, { once: true });
    });

    if (countEl) countEl.textContent = `(${greetings.length})`;
    CoreAPI.setBrowseAltGreetings(greetings);
}

function cleanupDatacatCharModal() {
    BrowseView.closeAvatarViewer();
    CoreAPI.setBrowseAltGreetings(null);
    const sectionIds = [
        'datacatCharDescription',
        'datacatCharScenario',
        'datacatCharFirstMsg',
        'datacatCharAltGreetings',
        'datacatCharTags',
        'datacatCharGalleryGrid',
    ];
    for (const id of sectionIds) {
        const el = document.getElementById(id);
        if (el) el.innerHTML = '';
    }
    const notesEl = document.getElementById('datacatCharCreatorNotes');
    if (notesEl) cleanupCreatorNotesContainer(notesEl);
}

function closePreviewModal() {
    datacatDetailFetchToken++;
    datacatDetailFetchPromise = null;
    cleanupDatacatCharModal();
    clearExtractionState();
    const modal = document.getElementById('datacatCharModal');
    if (modal) modal.classList.add('hidden');
    datacatSelectedChar = null;
}

// ========================================
// IMPORT
// ========================================

async function importCharacter(charData) {
    const charId = getCharId(charData);
    if (!charId) return;

    const importBtn = document.getElementById('datacatImportBtn');
    if (importBtn) {
        importBtn.disabled = true;
        importBtn.innerHTML = ("<i class=\"fa-solid fa-spinner fa-spin\"></i>" + " " + clLocaleMarkup("ui.checking", []) + "");
    }

    try {
        const provider = CoreAPI.getProvider('datacat');
        if (!provider?.importCharacter) throw new Error('DataCat provider not available');

        if (datacatDetailFetchPromise) {
            try { await datacatDetailFetchPromise; } catch { /* ignore */ }
        }

        const character = charData._fullCharacter;
        if (!character) {
            showToast(clLocaleText("ui.character-definition-not-available-try-extracting-696a8527"), 'warning');
            if (importBtn) {
                importBtn.disabled = false;
                importBtn.innerHTML = ("<i class=\"fa-solid fa-download\"></i>" + " " + clLocaleMarkup("ui.import", []) + "");
            }
            return;
        }
        const charName = character.chat_name || character.name || charData.name || '';
        const charCreator = character.creator_name || charData.creatorName || charData.creator_name || '';

        if (!await reviewOnlineImport(onlineCard('datacat', charId, { name:charName, creator:charCreator }, { avatarUrl:resolveDatacatAvatarUrl(character) || resolveDatacatAvatarUrl(charData), metadata:{ sourceKind:character.sourceKind || character.source_kind } }))) return;

        if (importBtn) importBtn.innerHTML = ("<i class=\"fa-solid fa-spinner fa-spin\"></i>" + " " + clLocaleMarkup("ui.importing-89a91ff8", []) + "");

        const result = await provider.importCharacter(charId, character);
        if (!result.success) throw new Error(result.error || 'Import failed');

        const mediaUrls = result.embeddedMediaUrls || [];
        const galleryPageUrls = result.galleryPageUrls || [];
        const hasGallery = !!result.hasGallery;
        const showSummary = (hasGallery || mediaUrls.length > 0 || galleryPageUrls.length > 0)
            && getSetting('importMediaAction') !== 'none';

        const summaryArgs = {
            galleryCharacters: hasGallery ? [{
                name: result.characterName,
                provider,
                linkInfo: { providerId: 'datacat', id: result.providerCharId },
                url: `https://datacat.run/characters/${result.providerCharId}`,
                avatar: result.fileName,
                galleryId: result.galleryId,
                cardData: result.cardData
            }] : [],
            mediaCharacters: (mediaUrls.length > 0 || galleryPageUrls.length > 0) ? [{
                characterName: result.characterName,
                name: result.characterName,
                fileName: result.fileName,
                avatar: result.fileName,
                galleryId: result.galleryId,
                mediaUrls,
                galleryPageUrls,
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
            markImported: () => markCardAsImported(charId),
        });

    } catch (err) {
        console.error('[DatacatBrowse] Import failed:', err);
        showToast(clLocaleText("ui.import-failed-6b6cfa63", { p0: (err.message) }), 'error');
        if (importBtn) {
            importBtn.disabled = false;
            importBtn.innerHTML = ("<i class=\"fa-solid fa-download\"></i>" + " " + clLocaleMarkup("ui.import", []) + "");
        }
    }
}

function markCardAsImported(charId) {
    for (const gridId of ['datacatGrid', 'datacatFollowingGrid']) {
        const grid = document.getElementById(gridId);
        if (!grid) continue;
        const card = grid.querySelector(`[data-datacat-id="${CSS.escape(String(charId))}"]`);
        if (!card) continue;
        card.classList.add('in-library');
        card.classList.remove('possible-library');
        // Use :not(-tl) so we don't grab the top-left source badge container,
        // which shares the .browse-feature-badges base class.
        let badgesEl = card.querySelector('.browse-feature-badges:not(.browse-feature-badges-tl)');
        if (!badgesEl) {
            const imgWrap = card.querySelector('.browse-card-image');
            if (imgWrap) {
                imgWrap.insertAdjacentHTML('beforeend', '<div class="browse-feature-badges"></div>');
                badgesEl = imgWrap.querySelector('.browse-feature-badges:not(.browse-feature-badges-tl)');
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
// NSFW TOGGLE
// ========================================

function updateNsfwToggle() {
    const btn = document.getElementById('datacatNsfwToggle');
    if (!btn) return;

    if (datacatNsfwEnabled) {
        btn.classList.add('active');
        btn.innerHTML = '<i class="fa-solid fa-fire"></i> <span data-cl-i18n-text="ui.nsfw-on">NSFW On</span>';
        btn.title = clLocaleText("ui.nsfw-content-enabled-click-to-show-e8d381c8");
    } else {
        btn.classList.remove('active');
        btn.innerHTML = '<i class="fa-solid fa-shield-halved"></i> <span data-cl-i18n-text="ui.sfw-only">SFW Only</span>';
        btn.title = clLocaleText("ui.showing-sfw-only-click-to-include-4510c1e0");
    }
}

function updateDatacatFiltersButtonState() {
    const btn = document.getElementById('datacatFiltersBtn');
    if (!btn) return;
    const count = [datacatFilterHideOwned, datacatFilterHidePossible, datacatFilterHideJanitor, datacatFilterHideSaucepan].filter(Boolean).length;
    btn.classList.toggle('has-filters', count > 0);
    btn.innerHTML = count > 0
        ? `<i class="fa-solid fa-sliders"></i> ${clLocaleMarkup("ui.features-a644e97c", [(count)])}`
        : '<i class="fa-solid fa-sliders"></i> <span data-cl-i18n-text="ui.features">Features</span>';
}

// ========================================
// EVENT WIRING
// ========================================

let delegatesInitialized = false;
let modalEventsAttached = false;

function initDatacatView() {
    datacatNsfwEnabled = getSetting('datacatNsfw') === true;

    if (delegatesInitialized) return;
    delegatesInitialized = true;

    const sortEl = document.getElementById('datacatSortSelect');
    if (sortEl) CoreAPI.initCustomSelect?.(sortEl);

    const followingSortEl = document.getElementById('datacatFollowingSortSelect');
    if (followingSortEl) CoreAPI.initCustomSelect?.(followingSortEl);

    const creatorSortEl = document.getElementById('datacatCreatorSortSelect');
    if (creatorSortEl) {
        creatorSortEl.value = datacatCreatorSortMode;
        CoreAPI.initCustomSelect?.(creatorSortEl);
    }

    // Grid card click --> open preview (delegation)
    const grid = document.getElementById('datacatGrid');
    if (grid) {
        grid.addEventListener('click', (e) => {
            const authorLink = e.target.closest('.browse-card-creator-link');
            if (authorLink) {
                e.stopPropagation();
                const creatorId = authorLink.dataset.creatorId;
                if (creatorId) {
                    const card = authorLink.closest('.browse-card');
                    const charId = card?.dataset?.datacatId;
                    const hit = charId ? datacatCharacters.find(c => String(getCharId(c)) === charId) : null;
                    if (hit && getSourceKind(hit) === 'saucepan') {
                        browseCreator(creatorId, { source: 'saucepan', handle: getCreatorName(hit), name: getCreatorName(hit) });
                    } else {
                        browseCreator(creatorId);
                    }
                }
                return;
            }

            const card = e.target.closest('.browse-card');
            if (!card) return;
            const charId = card.dataset.datacatId;
            if (!charId) return;
            const hit = datacatCharacters.find(c => String(getCharId(c)) === charId);
            if (!hit) return;
            // Saucepan and DataCat hits both go through the preview modal.
            // For saucepan items not yet on DataCat, fetchAndPopulateDetails
            // will surface the inline extraction CTA when the lookup fails.
            openPreviewModal(hit);
        });
    }

    // Search
    on('datacatSearchInput', 'keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            doSearch();
        }
    });
    on('datacatSearchInput', 'input', (e) => {
        const clearBtn = document.getElementById('datacatClearSearchBtn');
        const val = (e.target.value || '').trim();
        if (clearBtn) clearBtn.classList.toggle('hidden', !val);
    });
    on('datacatSearchBtn', 'click', () => doSearch());

    // Creator search handlers
    on('datacatCreatorSearchInput', 'keypress', (e) => {
        if (e.key === 'Enter') performDatacatCreatorSearch();
    });
    on('datacatCreatorSearchBtn', 'click', () => performDatacatCreatorSearch());
    on('datacatClearSearchBtn', 'click', () => {
        const input = document.getElementById('datacatSearchInput');
        const clearBtn = document.getElementById('datacatClearSearchBtn');
        if (input) input.value = '';
        if (clearBtn) clearBtn.classList.add('hidden');
        if (datacatBrowseMode === 'creator') clearCreatorFilter();
        if (isHampterSortMode(datacatSortMode) && hampterSearchQuery) {
            hampterSearchQuery = '';
            hampterCurrentPage = 1;
            loadCharacters(false);
        }
        if (isJannySortMode(datacatSortMode) && meiliSearchQuery) {
            meiliSearchQuery = '';
            meiliCurrentPage = 1;
            datacatCurrentOffset = 0;
            loadCharacters(false);
        }
        if (!isJannySortMode(datacatSortMode) && !isHampterSortMode(datacatSortMode)
            && datacatSearchQuery) {
            datacatSearchQuery = '';
            datacatCurrentOffset = 0;
            loadCharacters(false);
        }
    });

    // Load More
    on('datacatLoadMoreBtn', 'click', () => {
        datacatAutoTopUps = 0;
        datacatTopUpVisible = 0;
        advanceDatacatPage();
    });

    on('datacatFollowingLoadMoreBtn', 'click', loadMoreFollowingCharacters);

    // NSFW toggle
    on('datacatNsfwToggle', 'click', () => {
        datacatNsfwEnabled = !datacatNsfwEnabled;
        setSetting('datacatNsfw', datacatNsfwEnabled);
        updateNsfwToggle();
        if (datacatViewMode === 'following') {
            renderFollowing();
        } else {
            renderGrid(datacatCharacters, false);
        }
    });
    updateNsfwToggle();

    updateSourceFilterVisibility();

    // Filters dropdown toggle
    on('datacatFiltersBtn', 'click', (e) => {
        e.stopPropagation();
        CoreAPI.closeAllTopbarDropdowns();
        document.getElementById('datacatTagsDropdown')?.classList.add('hidden');
        document.getElementById('datacatFiltersDropdown')?.classList.toggle('hidden');
    });

    // Filter checkboxes
    const dcFilterCheckboxes = [
        { id: 'datacatFilterHideOwned', setter: (v) => datacatFilterHideOwned = v, getter: () => datacatFilterHideOwned },
        { id: 'datacatFilterHidePossible', setter: (v) => datacatFilterHidePossible = v, getter: () => datacatFilterHidePossible },
        { id: 'datacatFilterHideJanitor', setter: (v) => datacatFilterHideJanitor = v, getter: () => datacatFilterHideJanitor },
        { id: 'datacatFilterHideSaucepan', setter: (v) => datacatFilterHideSaucepan = v, getter: () => datacatFilterHideSaucepan },
    ];
    dcFilterCheckboxes.forEach(({ id, getter }) => {
        const cb = document.getElementById(id);
        if (cb) cb.checked = getter();
    });
    updateDatacatFiltersButtonState();

    dcFilterCheckboxes.forEach(({ id, setter }) => {
        document.getElementById(id)?.addEventListener('change', (e) => {
            setter(e.target.checked);
            updateDatacatFiltersButtonState();
            if (datacatViewMode === 'following') {
                renderFollowing();
            } else {
                renderGrid(datacatCharacters, false);
            }
        });
    });

    // Sort mode
    on('datacatSortSelect', 'change', () => {
        const el = document.getElementById('datacatSortSelect');
        if (!el) return;
        if (datacatBrowseMode === 'creator') {
            datacatCreatorSortMode = el.value;
            const bannerSort = document.getElementById('datacatCreatorSortSelect');
            if (bannerSort) bannerSort.value = el.value;
        } else {
            datacatSortMode = el.value;
            datacatFreshLimit24 = 80;
            datacatFreshLimitWeek = 20;
            meiliCurrentPage = 1;
            hampterCurrentPage = 1;
            hampterSearchQuery = '';
        }
        datacatCurrentOffset = 0;
        updateSearchPlaceholder();
        updateTagsVisibility();
        updateTagsButton();
        // Refresh open tag dropdown so it shows the right tag set for the new mode
        const tagDropdown = document.getElementById('datacatTagsDropdown');
        if (tagDropdown && !tagDropdown.classList.contains('hidden')) {
            if (isJannyTagMode()) renderJannyTagsList();
            else loadFacetedTags();
        }
        updateSourceFilterVisibility();
        loadCharacters(false);
    });

    // Creator banner sort
    on('datacatCreatorSortSelect', 'change', () => {
        const el = document.getElementById('datacatCreatorSortSelect');
        if (!el) return;
        datacatCreatorSortMode = el.value;
        const mainSort = document.getElementById('datacatSortSelect');
        if (mainSort) mainSort.value = el.value;
        datacatCurrentOffset = 0;
        loadCharacters(false);
    });

    // Refresh
    on('datacatRefreshBtn', 'click', () => {
        if (datacatViewMode === 'following') {
            datacatFollowingCharacters = [];
            datacatFollowingDisplayLimit = 60;
            loadFollowingCharacters(true);
        } else {
            datacatCurrentOffset = 0;
            datacatFreshLimit24 = 80;
            datacatFreshLimitWeek = 20;
            hampterCurrentPage = 1;
            loadCharacters(false);
        }
    });

    // Clear creator filter
    on('datacatClearCreatorBtn', 'click', () => clearCreatorFilter());
    // Tags dropdown toggle
    on('datacatTagsBtn', 'click', () => {
        document.getElementById('datacatFiltersDropdown')?.classList.add('hidden');
        const dropdown = document.getElementById('datacatTagsDropdown');
        if (!dropdown) return;
        dropdown.classList.toggle('hidden');
        if (!dropdown.classList.contains('hidden')) {
            const searchInput = document.getElementById('datacatTagsSearchInput');
            if (searchInput) searchInput.value = '';
            if (isJannyTagMode()) {
                renderJannyTagsList();
            } else if (datacatTagsLoaded) {
                // Re-render on every open: the search box was just cleared, and a stale DOM
                // from the last filtered render would otherwise linger (this is also what
                // surfaces active-tag pinning after toggles)
                renderTagsList('');
            } else {
                loadFacetedTags();
            }
            // Focus search after a tick (avoid immediately blurring on open)
            setTimeout(() => searchInput?.focus(), 50);
        }
    });
    on('datacatTagsClearBtn', 'click', () => {
        const searchInput = document.getElementById('datacatTagsSearchInput');
        if (searchInput) searchInput.value = '';
        if (isJannyTagMode()) {
            jannyActiveTagIds.clear();
            renderJannyTagsList();
        } else {
            datacatActiveTagIds.clear();
            renderTagsList();
            refreshTagCounts();
        }
        updateTagsButton();
        datacatCurrentOffset = 0;
        loadCharacters(false);
    });

    // Tags search input: filter the current rendered list
    on('datacatTagsSearchInput', 'input', () => {
        const searchInput = document.getElementById('datacatTagsSearchInput');
        const filter = searchInput?.value || '';
        if (isJannyTagMode()) {
            renderJannyTagsList(filter);
        } else {
            renderTagsList(filter);
        }
    });

    // Dropdown dismiss (click outside)
    datacatBrowseView._registerDropdownDismiss([
        { dropdownId: 'datacatTagsDropdown', buttonId: 'datacatTagsBtn' },
        { dropdownId: 'datacatFiltersDropdown', buttonId: 'datacatFiltersBtn' },
    ]);

    // View mode toggle (Browse / Following)
    document.querySelectorAll('.datacat-view-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const mode = btn.dataset.datacatView;
            if (mode === 'browse' && datacatBrowseView.followingOnly) return;
            if (mode && mode !== datacatViewMode) {
                switchDatacatViewMode(mode);
                _returnToFollowing = false;
            }
        });
    });

    // Follow button in creator banner
    on('datacatFollowCreatorBtn', 'click', () => {
        if (!datacatCreatorId) return;
        const src = datacatCreatorSource;
        if (isCreatorFollowed(datacatCreatorId, src)) {
            unfollowCreator(datacatCreatorId, src);
        } else {
            followCreator(datacatCreatorId, datacatCreatorName, src);
        }
    });

    // Following sort
    on('datacatFollowingSortSelect', 'change', () => {
        const el = document.getElementById('datacatFollowingSortSelect');
        if (!el) return;
        datacatFollowingSort = el.value;
        datacatFollowingDisplayLimit = 60;
        renderFollowing();
    });

    // Following grid card click --> open preview (delegation)
    const followingGrid = document.getElementById('datacatFollowingGrid');
    if (followingGrid) {
        followingGrid.addEventListener('click', _handleFollowingCardClick);
    }


    // ---- Preview modal events (only attach once) ----
    ensureModalEventsAttached();
}

function ensureModalEventsAttached() {
    if (modalEventsAttached) return;
    if (!document.getElementById('datacatCharModal')) return;
    modalEventsAttached = true;

    const datacatOverlay = document.getElementById('datacatCharModal');
    BrowseView.wireTitleScroll(document.getElementById('datacatCharName'), datacatOverlay, datacatOverlay?.querySelector('.browse-char-modal'));

    on('datacatCharClose', 'click', () => closePreviewModal());

    const datacatGalleryGrid = document.getElementById('datacatCharGalleryGrid');
    if (datacatGalleryGrid) {
        datacatGalleryGrid.addEventListener('click', (e) => {
            if (e.target.classList.contains('browse-gallery-thumb')) {
                const thumbs = [...datacatGalleryGrid.querySelectorAll('.browse-gallery-thumb')];
                const urls = thumbs.map(t => t.src);
                const idx = thumbs.indexOf(e.target);
                BrowseView.openAvatarViewer(e.target.src, null, urls, idx);
            }
        });
    }

    const creatorLink = document.getElementById('datacatCharCreator');
    if (creatorLink) {
        creatorLink.addEventListener('click', (e) => {
            e.preventDefault();
            const creatorId = getCreatorId(datacatSelectedChar);
            if (creatorId) {
                closePreviewModal();
                if (datacatSelectedChar && getSourceKind(datacatSelectedChar) === 'saucepan') {
                    const handle = getCreatorName(datacatSelectedChar);
                    browseCreator(creatorId, { source: 'saucepan', handle, name: handle });
                } else {
                    browseCreator(creatorId);
                }
            }
        });
    }

    // Desktop only at event time; on mobile bail before stopPropagation so the delegated tap runs
    const avatar = document.getElementById('datacatCharAvatar');
    if (avatar) {
        avatar.addEventListener('click', (e) => {
            if (isMobileMode()) return;
            e.stopPropagation();
            if (!avatar.src || avatar.src.endsWith('/img/ai4.png')) return;
            BrowseView.openAvatarViewer(avatar.dataset.full || avatar.src, avatar.src);
        });
    }

    on('datacatImportBtn', 'click', () => {
        const importBtn = document.getElementById('datacatImportBtn');
        const extractId = importBtn?.dataset.extractId;
        if (extractId) {
            const extractSource = importBtn?.dataset.extractSource || 'janitor';
            startModalExtraction(extractId, extractSource);
        } else if (datacatSelectedChar) {
            importCharacter(datacatSelectedChar);
        }
    });

    const modalOverlay = document.getElementById('datacatCharModal');
    if (modalOverlay) {
        modalOverlay.addEventListener('click', (e) => {
            if (e.target === modalOverlay) closePreviewModal();
        });
    }

    window.registerOverlay?.({ id: 'datacatCharModal', tier: 7, close: () => closePreviewModal() });
    window.registerOverlay?.({ id: 'datacatCreatorBanner', tier: 9, close: () => clearCreatorFilter() });
}

// ========================================
// EXPOSE openDatacatCharPreview ON WINDOW
// ========================================

window.openDatacatCharPreview = function(char) {
    openPreviewModal(char);
};

// ========================================
// BROWSE VIEW CLASS
// ========================================

const datacatBrowseView = new (class DatacatBrowseView extends BrowseView {

    constructor(provider) {
        super(provider);
        view = this;
    }

    _extractProviderIds(char, idSet) {
        const extensions = char.data?.extensions || char.extensions;
        const dc = extensions?.datacat;
        if (dc?.id) idSet.add((dc.sourceKind === 'saucepan' ? 'saucepan:' : 'janitor:') + dc.id);
        if (extensions?.janitorai?.id) idSet.add('janitor:' + extensions.janitorai.id);
        if (extensions?.saucepan?.id) idSet.add('saucepan:' + extensions.saucepan.id);
    }

    // -- Following Manager --

    get supportsFollowingManager() { return true; }

    getSaucepanSubscription(handle, creatorId) {
        loadFollowedCreators();
        return datacatFollowedCreators.find(creator => creator.source === 'saucepan'
            && (creatorId ? String(creator.id) === String(creatorId) : creator.name?.toLowerCase() === handle.toLowerCase()));
    }

    toggleSaucepanSubscription(handle, creatorId) {
        if (!handle) return;
        const current = this.getSaucepanSubscription(handle, creatorId);
        if (current) unfollowCreator(current.id, 'saucepan');
        else if (creatorId) followCreator(creatorId, handle, 'saucepan');
    }

    async getFollowedCreators() {
        return datacatFollowedCreators.map((c, i) => ({
            id: c.id,
            name: c.name,
            source: c.source || 'datacat',
            handle: (c.source === 'saucepan') ? c.name : undefined,
            followedAt: i,
        }));
    }

    _renderManagerCreatorCard(creator, index) {
        const html = super._renderManagerCreatorCard(creator, index);
        const source = creator.source || 'datacat';
        // DataCat-tracked creators are JanitorAI creators (DataCat indexes JanitorAI),
        // so display them with the Janitor badge for consistency with the timeline.
        const badge = source === 'saucepan'
            ? '<span data-cl-i18n-title="ui.source-saucepan" class="browse-feature-badge source-saucepan" title="Source: Saucepan">S</span>'
            : '<span data-cl-i18n-title="ui.source-janitorai" class="browse-feature-badge source-janitor" title="Source: JanitorAI">J</span>';
        // Inject the source badge inside the meta line, before the existing meta children.
        return html.replace(
            '<div class="follow-mgr-card-meta">',
            `<div class="follow-mgr-card-meta"><span class="follow-mgr-source-badge">${badge}</span>`
        );
    }

    async followCreator(query) {
        if (!query) return null;
        const raw = query.trim();

        // Saucepan URL or @handle pattern
        const saucepanUrlMatch = raw.match(/saucepan\.ai\/@?([A-Za-z0-9_.-]+)/i);
        const atHandleMatch = raw.match(/^@([A-Za-z0-9_.-]+)$/);
        if (saucepanUrlMatch || atHandleMatch) {
            const handle = (saucepanUrlMatch?.[1] || atHandleMatch?.[1] || '').trim();
            if (!handle) return null;
            // Saucepan stores handle as both display name and lookup key; id = author_id
            // Try fetching to resolve author_id
            try {
                const data = await fetchSaucepanCompanionsOfUser(handle);
                const list = data?.characters || [];
                if (list.length === 0) {
                    showToast(clLocaleText("ui.saucepan-creator-not-found-or-has-bd9da013", { p0: (handle) }), 'warning');
                    return null;
                }
                const authorId = list[0]?.creator_id;
                if (!authorId) {
                    showToast(clLocaleText("ui.could-not-resolve-saucepan-creator-id-ae293af6"), 'warning');
                    return null;
                }
                if (isCreatorFollowed(authorId, 'saucepan')) {
                    showToast(clLocaleText("ui.already-following-this-creator-8a28b2c8"), 'info');
                    return null;
                }
                followCreator(authorId, handle, 'saucepan');
                return { id: authorId, name: handle };
            } catch (e) {
                debugLog('[DatacatFollowing] Saucepan follow lookup failed:', e.message);
                showToast(clLocaleText("ui.failed-to-look-up-saucepan-creator-2ee1bdc9"), 'error');
                return null;
            }
        }

        let creatorId = raw;

        // Extract UUID from DataCat creator URL
        const urlMatch = creatorId.match(/creators?\/([0-9a-f-]{36})/i);
        if (urlMatch) creatorId = urlMatch[1];

        if (isCreatorFollowed(creatorId, 'datacat')) {
            showToast(clLocaleText("ui.already-following-this-creator-8a28b2c8"), 'info');
            return null;
        }

        // UUID format: try API lookup
        if (/^[0-9a-f-]{36}$/i.test(creatorId)) {
            const creator = await fetchDatacatCreator(creatorId);
            if (creator) {
                const name = creator.userName || creatorId;
                followCreator(creatorId, name, 'datacat');
                return { id: creatorId, name };
            }
        }

        // Client-side name search across known data
        const lowerQ = raw.toLowerCase();
        const sources = [
            ...datacatFollowedCreators.map(c => ({ id: c.id, name: c.name, source: c.source || 'datacat' })),
            ...datacatCharacters.map(c => ({ id: getCreatorId(c), name: getCreatorName(c), source: getSourceKind(c) === 'saucepan' ? 'saucepan' : 'datacat' })),
            ...datacatFollowingCharacters.map(c => ({ id: getCreatorId(c), name: getCreatorName(c), source: getSourceKind(c) === 'saucepan' ? 'saucepan' : 'datacat' })),
        ];
        const exact = sources.find(c => c.name?.toLowerCase() === lowerQ);
        const match = exact || sources.find(c => c.name?.toLowerCase().includes(lowerQ));

        if (match && match.id && !isCreatorFollowed(match.id, match.source)) {
            followCreator(match.id, match.name, match.source);
            return { id: match.id, name: match.name };
        }

        // Server-side: the feed search covers creator names, so unloaded creators resolve too
        const feedHit = await resolveCreatorFromFeed(raw);
        if (feedHit) {
            const id = getCreatorId(feedHit);
            if (id) {
                const name = getCreatorName(feedHit);
                const source = getSourceKind(feedHit) === 'saucepan' ? 'saucepan' : 'datacat';
                if (isCreatorFollowed(id, source)) {
                    showToast(clLocaleText("ui.already-following-this-creator-8a28b2c8"), 'info');
                    return null;
                }
                followCreator(id, name, source);
                return { id, name };
            }
        }

        showToast(clLocaleText("ui.creator-not-found-try-pasting-a-476f680f"), 'warning');
        return null;
    }

    async unfollowCreator(id) {
        const entry = datacatFollowedCreators.find(c => c.id === id);
        unfollowCreator(id, entry?.source || 'datacat');
        return true;
    }

    browseCreatorFromManager(creator) {
        switchDatacatViewMode('browse');
        _returnToFollowing = true;
        const source = creator.source || 'datacat';
        if (source === 'saucepan') {
            browseCreator(creator.id, { source: 'saucepan', handle: creator.handle || creator.name, name: creator.name });
        } else {
            browseCreator(creator.id);
        }
    }

    getFollowingManagerSortOptions() {
        return [
            { value: 'name_asc', get label() { return clLocaleLabel("ui.name-a-z-aa3c75d2"); } },
            { value: 'name_desc', get label() { return clLocaleLabel("ui.name-z-a-058e9db5"); } },
            { value: 'recent', get label() { return clLocaleLabel("ui.recently-added-2a4fab7e"); } },
        ];
    }

    get previewModalId() { return 'datacatCharModal'; }

    getSettingsConfig() {
        return {
            browseSortOptions: [
                { value: 'recent', get label() { return clLocaleLabel("ui.recent-d42602ad"); } },
                { value: 'fresh_24h', get label() { return clLocaleLabel("ui.freshest-24h-e61d8c65"); } },
                { value: 'score_24h', get label() { return clLocaleLabel("ui.score-24h-ecd76fbf"); } },
                { value: 'chat_count_24h', get label() { return clLocaleLabel("ui.chat-count-24h-af19fa5b"); } },
                { value: 'messages_per_chat_24h', get label() { return clLocaleLabel("ui.msg-chat-24h-ba306acb"); } },
                { value: 'first_published_24h', get label() { return clLocaleLabel("ui.first-published-24h-c921659f"); } },
                { value: 'fresh_week', get label() { return clLocaleLabel("ui.freshest-week-5d41ea35"); } },
                { value: 'score_week', get label() { return clLocaleLabel("ui.score-week-76d4a0b4"); } },
                { value: 'chat_count_week', get label() { return clLocaleLabel("ui.chat-count-week-1a0e9b67"); } },
                { value: 'messages_per_chat_week', get label() { return clLocaleLabel("ui.msg-chat-week-8cb0ead6"); } },
                { value: 'first_published_week', get label() { return clLocaleLabel("ui.first-published-week-e2435fb8"); } },
            ],
            followingSortOptions: [
                { value: 'newest', get label() { return clLocaleLabel("ui.newest-created-99410245"); } },
                { value: 'oldest', get label() { return clLocaleLabel("ui.oldest-first"); } },
                { value: 'name_asc', get label() { return clLocaleLabel("ui.name-a-z-aa3c75d2"); } },
                { value: 'name_desc', get label() { return clLocaleLabel("ui.name-z-a-058e9db5"); } },
                { value: 'chat_count', get label() { return clLocaleLabel("ui.most-messages-59d6fce9"); } },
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

    get hasModeToggle() { return !this.followingOnly; }

    get mobileFilterIds() {
        return {
            sort: this.followingOnly && datacatViewMode === 'following' ? 'datacatFollowingSortSelect' : 'datacatSortSelect',
            timelineSort: 'datacatFollowingSortSelect',
            tags: datacatViewMode === 'following' ? null : 'datacatTagsBtn',
            filters: 'datacatFiltersBtn',
            nsfw: 'datacatNsfwToggle',
            refresh: 'datacatRefreshBtn',
            modeBrowseSelector: '.datacat-view-btn[data-datacat-view="browse"]',
            modeFollowSelector: '.datacat-view-btn[data-datacat-view="following"]',
        };
    }

    // -- Filter Bar --

    renderFilterBar() {
        return `
            <!-- Mode Toggle -->
            <div class="chub-view-toggle">
                <button data-cl-i18n-title="ui.browse-all-characters-463497e9" class="datacat-view-btn active" data-datacat-view="browse" title="Browse all characters">
                    <i class="fa-solid fa-compass"></i> <span data-cl-i18n-text="ui.browse-d64fe04c">Browse</span>
                </button>
                <button data-cl-i18n-title="ui.characters-from-creators-you-follow-d0490663" class="datacat-view-btn" data-datacat-view="following" title="Characters from creators you follow">
                    <i class="fa-solid fa-users"></i> <span data-cl-i18n-text="ui.following">Following</span>
                </button>
            </div>

            <!-- Sort -->
            <div id="datacatSortContainer" class="browse-sort-container">
                <select data-cl-i18n-title="ui.sort-order-799585ae" id="datacatSortSelect" class="glass-select" title="Sort order">
                    ${buildSortOptionsHtml(datacatSortMode)}
                </select>
                <select data-cl-i18n-title="ui.sort-following-timeline-6fc12aa9" id="datacatFollowingSortSelect" class="glass-select hidden" title="Sort following timeline">
                    <option data-cl-i18n-text="ui.newest-created-e685009a" value="newest" selected>🆕 Newest Created</option>
                    <option data-cl-i18n-text="ui.oldest-first-5262783a" value="oldest">🕐 Oldest First</option>
                    <option data-cl-i18n-text="ui.name-a-z-b6a70c26" value="name_asc">📝 Name A-Z</option>
                    <option data-cl-i18n-text="ui.name-z-a-73e66f73" value="name_desc">📝 Name Z-A</option>
                    <option data-cl-i18n-text="ui.most-messages-14f38601" value="chat_count">💬 Most Messages</option>
                </select>
            </div>

            <!-- Tags -->
            <div class="browse-tags-dropdown-container" style="position: relative;">
                <button data-cl-i18n-title="ui.tag-filters-1b5ae2db" id="datacatTagsBtn" class="glass-btn" title="Tag filters">
                    <i class="fa-solid fa-tags"></i> <span data-cl-i18n-text="ui.tags" id="datacatTagsBtnLabel">Tags</span>
                </button>
                <div id="datacatTagsDropdown" class="dropdown-menu browse-tags-dropdown hidden">
                    <div class="browse-tags-search-row">
                        <input data-cl-i18n-placeholder="ui.search-tags-cfb5bae7" type="search" id="datacatTagsSearchInput" placeholder="Search tags..." autocomplete="one-time-code">
                        <button data-cl-i18n-title="ui.clear-all-tag-filters" id="datacatTagsClearBtn" class="glass-btn icon-only" title="Clear all tag filters">
                            <i class="fa-solid fa-rotate-left"></i>
                        </button>
                    </div>
                    <div class="browse-tags-list" id="datacatTagsList"></div>
                </div>
            </div>

            <!-- Filters -->
            <div class="browse-more-filters" style="position: relative;">
                <button data-cl-i18n-title="ui.filter-by-character-features-053d043c" id="datacatFiltersBtn" class="glass-btn" title="Filter by character features">
                    <i class="fa-solid fa-sliders"></i> <span data-cl-i18n-text="ui.features">Features</span>
                </button>
                <div id="datacatFiltersDropdown" class="dropdown-menu browse-features-dropdown hidden" style="width: 240px;">
                    <div data-cl-i18n-text="ui.library-a357c0f3" class="dropdown-section-title">Library:</div>
                    <label data-cl-i18n-text="ui.hide-owned-characters-116f50ea" class="filter-checkbox"><input type="checkbox" id="datacatFilterHideOwned"> <i class="fa-solid fa-check"></i> Hide Owned Characters</label>
                    <label data-cl-i18n-text="ui.hide-possible-matches-0a3e7870" class="filter-checkbox"><input type="checkbox" id="datacatFilterHidePossible"> <i class="fa-solid fa-check" style="color: #f0a500;"></i> Hide Possible Matches</label>
                    <div id="datacatFilterSourceSection">
                        <div data-cl-i18n-text="ui.source-75479284" class="dropdown-section-title">Source:</div>
                        <label data-cl-i18n-text="ui.hide-janitorai-c3abdabd" class="filter-checkbox"><input type="checkbox" id="datacatFilterHideJanitor"> <i class="fa-solid fa-cat"></i> Hide JanitorAI</label>
                        <label data-cl-i18n-text="ui.hide-saucepan-6af0b8d6" class="filter-checkbox"><input type="checkbox" id="datacatFilterHideSaucepan"> <i class="fa-solid fa-bowl-food"></i> Hide Saucepan</label>
                    </div>
                </div>
            </div>

            <!-- NSFW toggle -->
            <button data-cl-i18n-title="ui.toggle-nsfw-content-37b1c187" id="datacatNsfwToggle" class="glass-btn nsfw-toggle" title="Toggle NSFW content">
                <i class="fa-solid fa-shield-halved"></i> <span data-cl-i18n-text="ui.sfw-only">SFW Only</span>
            </button>

            <!-- Refresh -->
            <button data-cl-i18n-title="ui.refresh" id="datacatRefreshBtn" class="glass-btn icon-only" title="Refresh">
                <i class="fa-solid fa-sync"></i>
            </button>
        `;
    }

    // -- Main View --

    renderView() {
        return `
            <!-- Browse Section -->
            <div id="datacatBrowseSection" class="browse-section">
                <div class="browse-search-bar">
                    <div class="browse-search-input-wrapper">
                        <i class="fa-solid fa-search"></i>
                        <input data-cl-i18n-placeholder="ui.paste-a-datacat-or-janitorai-character-614a389d" type="search" id="datacatSearchInput" placeholder="Paste a DataCat or JanitorAI character URL..." autocomplete="one-time-code">
                        <button data-cl-i18n-title="ui.clear-search" id="datacatClearSearchBtn" class="browse-search-clear hidden" title="Clear search">
                            <i class="fa-solid fa-xmark"></i>
                        </button>
                        <button id="datacatSearchBtn" class="browse-search-submit">
                            <i class="fa-solid fa-arrow-right"></i>
                        </button>
                    </div>
                    <div class="browse-creator-search">
                        <div class="browse-creator-search-wrapper">
                            <i class="fa-solid fa-user"></i>
                            <input data-cl-i18n-placeholder="ui.creator-name-or-url-b6723c82" type="search" id="datacatCreatorSearchInput" placeholder="Creator name or URL..." autocomplete="one-time-code">
                            <button data-cl-i18n-title="ui.search-by-creator-9c923379" id="datacatCreatorSearchBtn" class="browse-search-submit" title="Search by creator">
                                <i class="fa-solid fa-arrow-right"></i>
                            </button>
                        </div>
                    </div>
                </div>

                <!-- Creator Banner -->
                <div id="datacatCreatorBanner" class="browse-author-banner hidden">
                    <div class="browse-author-banner-content">
                        <i class="fa-solid fa-cat"></i>
                        <span data-cl-i18n-text="ui.browsing-characters-by-47f9e743">Browsing characters by <strong data-cl-i18n-text="ui.creator" id="datacatCreatorBannerName">Creator</strong></span>
                    </div>
                    <div class="browse-author-banner-actions">
                        <select data-cl-i18n-title="ui.sort-creator-s-characters" id="datacatCreatorSortSelect" class="glass-select" title="Sort creator's characters">
                            ${CREATOR_SORT_OPTIONS.map(o => `<option value="${o.value}">${o.label}</option>`).join('')}
                        </select>
                        <button data-cl-i18n-title="ui.follow-this-creator-2ab623c0" id="datacatFollowCreatorBtn" class="glass-btn" title="Follow this creator" style="display: none;">
                            <i class="fa-regular fa-heart"></i> <span data-cl-i18n-text="ui.follow">Follow</span>
                        </button>
                        <button data-cl-i18n-title="ui.clear-creator-filter" id="datacatClearCreatorBtn" class="glass-btn icon-only" title="Clear creator filter">
                            <i class="fa-solid fa-times"></i>
                        </button>
                    </div>
                </div>

                <!-- Results Grid -->
                <p id="datacatSortNotice" class="hidden" role="status"></p>
                <div id="datacatGrid" class="browse-grid"></div>

                <!-- Load More -->
                <div class="browse-load-more" id="datacatLoadMore" style="display: none;">
                    <button data-cl-i18n-text="ui.load-more" id="datacatLoadMoreBtn" class="glass-btn">
                        <i class="fa-solid fa-plus"></i> Load More
                    </button>
                </div>
            </div>

            <!-- Following Section -->
            <div id="datacatFollowingSection" class="browse-section hidden">
                <div class="chub-timeline-header">
                    <div class="chub-timeline-header-left">
                        <h3 data-cl-i18n-text="ui.timeline"><i class="fa-solid fa-clock"></i> Timeline</h3>
                        <p data-cl-i18n-text="ui.new-characters-from-creators-you-follow-1707bdab">New characters from creators you follow</p>
                    </div>
                    <div class="chub-timeline-header-right">
                        <button data-cl-i18n-title="ui.manage-followed-creators" data-cl-i18n-text="ui.manage" class="follow-mgr-toggle-btn glass-btn" id="datacatFollowMgrToggle"
                                title="Manage followed creators">
                            <i class="fa-solid fa-users-gear"></i> Manage
                        </button>
                    </div>
                </div>
                ${this.renderFollowingManagerPanel()}
                <div id="datacatFollowingGrid" class="browse-grid"></div>
                <div class="browse-load-more" id="datacatFollowingLoadMore" style="display: none;">
                    <button data-cl-i18n-text="ui.load-more" id="datacatFollowingLoadMoreBtn" class="glass-btn">
                        <i class="fa-solid fa-plus"></i> Load More
                    </button>
                </div>
            </div>
        `;
    }

    // -- Modals --

    renderModals() {
        return `
    <div id="datacatCharModal" class="modal-overlay hidden">
        <div class="modal-glass browse-char-modal">
            <div class="modal-header">
                <div class="browse-char-header-info">
                    <img id="datacatCharAvatar" src="/img/ai4.png" alt="" class="browse-char-avatar" decoding="async">
                    <div>
                        <h2 data-cl-i18n-text="ui.character-name" id="datacatCharName">Character Name</h2>
                        <p data-cl-i18n-text="ui.by-0d5228c8" class="browse-char-meta">
                            by <a data-cl-i18n-title="ui.click-to-browse-this-creator-s-characters" data-cl-i18n-text="ui.creator" id="datacatCharCreator" href="#" class="creator-link browse-meta-identity" title="Click to browse this creator's characters">Creator</a>
                        </p>
                    </div>
                </div>
                <div class="modal-controls">
                    <a data-cl-i18n-title="ui.open-on-datacat" data-cl-i18n-text="ui.open" id="datacatOpenInBrowserBtn" href="#" target="_blank" class="action-btn secondary" title="Open on DataCat">
                        <i class="fa-solid fa-external-link"></i> Open
                    </a>
                    <button data-cl-i18n-title="ui.download-to-sillytavern" data-cl-i18n-text="ui.import" id="datacatImportBtn" class="action-btn primary" title="Download to SillyTavern">
                        <i class="fa-solid fa-download"></i> Import
                    </button>
                    <button class="close-btn" id="datacatCharClose">&times;</button>
                </div>
            </div>
            <div class="browse-char-body">
                <div class="browse-char-meta-grid">
                    <div class="browse-char-stats">
                        <div data-cl-i18n-text="ui.chats-7827098c" class="browse-stat">
                            <i class="fa-solid fa-comments"></i>
                            <span id="datacatCharChats">0</span> chats
                        </div>
                        <div data-cl-i18n-text="ui.messages-462bbae6" class="browse-stat">
                            <i class="fa-solid fa-envelope"></i>
                            <span id="datacatCharMessages">0</span> messages
                        </div>
                        <div data-cl-i18n-text="ui.tokens-77a66397" class="browse-stat">
                            <i class="fa-solid fa-text-width"></i>
                            <span id="datacatCharTokens">0</span> tokens
                        </div>
                        <div data-cl-i18n-text="ui.greetings-a3661db7" class="browse-stat" id="datacatCharGreetingsStat" style="display: none;">
                            <i class="fa-solid fa-comment-dots"></i>
                            <span id="datacatCharGreetingsCount">0</span> greetings
                        </div>
                        <div data-cl-i18n-text="ui.lorebook-2" class="browse-stat" id="datacatCharLorebookStat" style="display: none;">
                            <i class="fa-solid fa-book"></i>
                            <span id="datacatCharLorebookCount">0</span> lorebook
                        </div>
                        <div class="browse-stat">
                            <i class="fa-solid fa-calendar"></i>
                            <span data-cl-i18n-text="ui.unknown" id="datacatCharDate">Unknown</span>
                        </div>
                    </div>
                    <div class="browse-char-tags" id="datacatCharTags"></div>
                </div>

                <!-- Creator's Notes -->
                <div class="browse-char-section" id="datacatCharCreatorNotesSection" style="display: none;">
                    <h3 data-cl-i18n-title="ui.click-to-expand" data-cl-i18n-text="ui.creator-s-notes" class="browse-section-title" data-section="datacatCharCreatorNotes" data-label="Creator's Notes" data-icon="fa-solid fa-feather-pointed" title="Click to expand">
                        <i class="fa-solid fa-feather-pointed"></i> Creator's Notes
                    </h3>
                    <div id="datacatCharCreatorNotes" class="scrolling-text"></div>
                </div>

                <!-- Definition loading indicator -->
                <div id="datacatCharDefinitionLoading" class="browse-char-section" style="display: none;">
                    <div data-cl-i18n-text="ui.loading-character-definition" style="color: var(--text-secondary, #888); padding: 8px 0;"><i class="fa-solid fa-spinner fa-spin"></i> Loading character definition...</div>
                </div>

                <!-- Description (personality field) -->
                <div class="browse-char-section" id="datacatCharDescriptionSection" style="display: none;">
                    <h3 data-cl-i18n-title="ui.click-to-expand" data-cl-i18n-text="smart.field.description" class="browse-section-title" data-section="datacatCharDescription" data-label="Description" data-icon="fa-solid fa-scroll" title="Click to expand">
                        <i class="fa-solid fa-scroll"></i> Description
                    </h3>
                    <div id="datacatCharDescription" class="scrolling-text"></div>
                </div>

                <!-- Scenario -->
                <div class="browse-char-section" id="datacatCharScenarioSection" style="display: none;">
                    <h3 data-cl-i18n-title="ui.click-to-expand" data-cl-i18n-text="smart.field.scenario" class="browse-section-title" data-section="datacatCharScenario" data-label="Scenario" data-icon="fa-solid fa-theater-masks" title="Click to expand">
                        <i class="fa-solid fa-theater-masks"></i> Scenario
                    </h3>
                    <div id="datacatCharScenario" class="scrolling-text"></div>
                </div>

                <!-- Example Messages -->
                <div class="browse-char-section browse-section-collapsed" id="datacatCharMesExampleSection" style="display: none;">
                    <h3 data-cl-i18n-title="ui.click-to-expand" data-cl-i18n-text="ui.example-messages" class="browse-section-title" data-section="datacatCharMesExample" data-label="Example Messages" data-icon="fa-solid fa-comments" title="Click to expand">
                        <i class="fa-solid fa-comments"></i> Example Messages
                        <span data-cl-i18n-title="ui.toggle-inline" class="browse-section-inline-toggle" title="Toggle inline"><i class="fa-solid fa-chevron-down"></i></span>
                    </h3>
                    <div id="datacatCharMesExample" class="scrolling-text"></div>
                </div>

                <!-- First Message -->
                <div class="browse-char-section" id="datacatCharFirstMsgSection" style="display: none;">
                    <h3 data-cl-i18n-title="ui.click-to-expand" data-cl-i18n-text="ui.first-message" class="browse-section-title" data-section="datacatCharFirstMsg" data-label="First Message" data-icon="fa-solid fa-message" title="Click to expand">
                        <i class="fa-solid fa-message"></i> First Message
                    </h3>
                    <div id="datacatCharFirstMsg" class="scrolling-text first-message-preview"></div>
                </div>

                <!-- Alternate Greetings -->
                <div class="browse-char-section" id="datacatCharAltGreetingsSection" style="display: none;">
                    <h3 data-cl-i18n-title="ui.click-to-expand" data-cl-i18n-text="ui.alternate-greetings" class="browse-section-title" data-section="browseAltGreetings" data-label="Alternate Greetings" data-icon="fa-solid fa-comments" title="Click to expand">
                        <i class="fa-solid fa-comments"></i> Alternate Greetings <span class="browse-section-count" id="datacatCharAltGreetingsCount"></span>
                    </h3>
                    <div id="datacatCharAltGreetings" class="browse-alt-greetings-list"></div>
                </div>

                <!-- Linked Lorebooks (public lorebooks are imported as character_book; private ones are metadata only) -->
                <div class="browse-char-section" id="datacatCharLorebooksSection" style="display: none;">
                    <h3 data-cl-i18n-text="ui.linked-lorebooks-fa17b3c7" data-cl-i18n-title="ui.click-to-expand" class="browse-section-title" data-section="datacatCharLorebooks" data-label="Linked Lorebooks" data-icon="fa-solid fa-book" title="Click to expand">
                        <i class="fa-solid fa-book"></i> Linked Lorebooks <span class="browse-section-count" id="datacatCharLorebooksCount"></span>
                    </h3>
                    <div id="datacatCharLorebooks">
                        <p class="datacat-lorebooks-note" id="datacatCharLorebooksNote" style="display: none;">
                            <i class="fa-solid fa-circle-info"></i>
                            <span id="datacatCharLorebooksNoteText"></span>
                        </p>
                        <div id="datacatCharLorebooksList" class="datacat-lorebooks-list"></div>
                    </div>
                </div>

                <!-- Gallery (Saucepan portraits) -->
                <div class="browse-char-section" id="datacatCharGallerySection" style="display: none;">
                    <h3 data-cl-i18n-title="ui.click-to-expand" data-cl-i18n-text="ui.gallery" class="browse-section-title" data-section="datacatCharGalleryGrid" data-label="Gallery" data-icon="fa-solid fa-images" title="Click to expand">
                        <i class="fa-solid fa-images"></i> Gallery <span class="browse-section-count" id="datacatCharGalleryLabel"></span>
                    </h3>
                    <div id="datacatCharGalleryGrid" class="browse-gallery-grid"></div>
                </div>
            </div>
        </div>
    </div>`;
    }

    // -- Lifecycle --

    _getImageGridIds() { return ['datacatGrid', 'datacatFollowingGrid']; }

    canLoadMore() {
        if (datacatViewMode === 'following') {
            return !datacatFollowingLoading && (datacatFollowingDisplayLimit < datacatFollowingFiltered.length
                || datacatFollowingOffsets.size > 0);
        }
        return datacatHasMore && !datacatIsLoading && datacatViewMode === 'browse';
    }

    loadMore() {
        if (datacatViewMode === 'following') return loadMoreFollowingCharacters();
        datacatAutoTopUps = 0;
        datacatTopUpVisible = 0;
        return advanceDatacatPage();
    }

    init() {
        super.init();
        datacatFollowingSort = this.savedSort('datacatFollowingSortSelect', datacatFollowingSort);
        const following = document.getElementById('datacatFollowingSortSelect');
        if (following) following.value = datacatFollowingSort;
        loadFollowedCreators();
        this.buildLocalLibraryLookup();
        initDatacatView();
        const grid = document.getElementById('datacatGrid');
        if (grid) {
            this.observeImages(grid);
            // Show spinner immediately so the user doesn't see a blank grid
            // while the async cl-helper / session checks below are in flight.
            renderSkeletonGrid(grid);
        }

        // Check cl-helper, auto-init session (with persistence), then load
        checkDcPluginAvailable().then(async ok => {
            if (!grid?.isConnected) return;
            if (!ok) {
                const g = document.getElementById('datacatGrid');
                if (g) g.innerHTML = `
                    <div style="grid-column: 1 / -1; padding: 40px; text-align: center; color: var(--text-muted);">
                        <i class="fa-solid fa-plug-circle-xmark" style="font-size: 2rem; color: var(--cl-warning-bright-darker);"></i>
                        <p data-cl-i18n-text="ui.server-plugin-is-required-for-datacat-2afbb135 ui.the-section" style="margin-top: 12px;">The <strong>cl-helper</strong> server plugin is required for DataCat browsing.</p>
                        <p data-cl-i18n-text="ui.copy-the-a1ae8629 ui.folder-into-your-sillytavern-73372c47 ui.directory-and-restart-st-186a648b" style="margin-top: 8px; font-size: 0.85em;">Copy the <code>extras/cl-helper</code> folder into your SillyTavern <code>plugins/</code> directory and restart ST.</p>
                        <p style="margin-top: 8px;"><a data-cl-i18n-text="ui.setup-instructions-e28a4d9b" href="https://github.com/Sillyanonymous/SillyTavern-CharacterLibrary#cl-helper-plugin-not-detected" target="_blank" style="color: var(--accent);">Setup instructions</a></p>
                    </div>
                `;
                return;
            }

            const bootstrapDcSession = async () => {
                const g = document.getElementById('datacatGrid');
                if (g) renderSkeletonGrid(g);
                const savedToken = getSetting('datacatToken') || null;
                const token = await initDcSession(savedToken);
                if (!grid?.isConnected) return;
                if (token) {
                    if (token !== savedToken) setSetting('datacatToken', token);
                    loadCharacters(false);
                } else {
                    renderBrowseError(document.getElementById('datacatGrid'), {
                        provider: 'datacat',
                        error: new Error('Failed to initialize a DataCat session (cl-helper /dc-init returned no token)'),
                        message: clLocaleText("ui.failed-to-initialize-a-datacat-session-3a5fd1a3"),
                        retry: bootstrapDcSession,
                    });
                }
            };
            await bootstrapDcSession();
        });
    }

    getSearchModes() { return ['character', 'creator']; }
    getSearchInputId(mode) {
        return mode === 'creator' ? 'datacatCreatorSearchInput' : 'datacatSearchInput';
    }

    applyDefaults(defaults) {
        if (defaults.view === 'following') {
            switchDatacatViewMode('following');
        }
        if (defaults.sort) {
            if (datacatViewMode === 'browse') {
                // A default saved before a sort was retired would otherwise be written back here
                // unchecked and then sent upstream verbatim as sortBy.
                if (isKnownSortMode(defaults.sort)) {
                    datacatSortMode = defaults.sort;
                    const el = document.getElementById('datacatSortSelect');
                    if (el) el.value = defaults.sort;
                }
            } else {
                datacatFollowingSort = defaults.sort;
                const el = document.getElementById('datacatFollowingSortSelect');
                if (el) el.value = defaults.sort;
            }
        }
        if (defaults.hideOwned) {
            datacatFilterHideOwned = true;
            const el = document.getElementById('datacatFilterHideOwned');
            if (el) el.checked = true;
        }
        if (defaults.hidePossible) {
            datacatFilterHidePossible = true;
            const el = document.getElementById('datacatFilterHidePossible');
            if (el) el.checked = true;
        }
        if (defaults.hideOwned || defaults.hidePossible) updateDatacatFiltersButtonState();
    }

    activate(container, options = {}) {
        this.followingOnly = options.followingOnly === true;
        if (options.domRecreated) {
            datacatBrowseMode = 'recent';
            datacatSelectedChar = null;
            datacatCharacters = [];
            datacatCurrentOffset = 0;
            datacatSearchQuery = '';
            datacatFreshLimit24 = 80;
            datacatFreshLimitWeek = 20;
            datacatHasMore = true;
            datacatIsLoading = false;
            datacatFollowingRequest++;
            datacatFollowingLoading = false;
            datacatGridRenderedCount = 0;
            datacatCreatorId = null;
            datacatCreatorName = '';
            datacatActiveTagIds.clear();
            datacatTagsLoaded = false;
            datacatViewMode = 'browse';
            datacatFollowingCharacters = [];
            datacatFollowingFiltered = [];
            datacatFollowingOffsets.clear();
            datacatFollowingDisplayLimit = 60;
        }
        const wasInitialized = this._initialized;
        super.activate(container, this.followingOnly ? { ...options, defaults:null } : options);

        // Eager background load so the tag picker is ready before its first open
        // (guarded internally, so re-entries are free)
        if (this.followingOnly) {
            for (const button of document.querySelectorAll('.datacat-view-btn')) {
                button.classList.toggle('hidden', button.dataset.datacatView === 'browse');
            }
            if (datacatBrowseMode !== 'creator') void switchDatacatViewMode('following');
        } else {
            loadFacetedTags();
        }

        if (wasInitialized && this._initialized) {
            delegatesInitialized = true;
            this.buildLocalLibraryLookup();
            this.reconnectImageObserver();
            updateSearchPlaceholder();
            updateTagsVisibility();
        }

    }

    // -- Library Lookup (BrowseView contract) --

    refreshInLibraryBadges() {
        super.refreshInLibraryBadges(card => {
            return isCharInLocalLibrary({
                characterId:card.dataset.datacatId,
                primary_content_source_kind:card.dataset.datacatSource,
            });
        });
    }

    deactivate() {
        datacatDetailFetchToken++;
        delegatesInitialized = false;
        clearExtractionState();
        super.deactivate();
        this.disconnectImageObserver();
    }
})();

export default datacatBrowseView;
