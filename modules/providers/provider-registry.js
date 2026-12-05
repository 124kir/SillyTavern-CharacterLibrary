// Provider Registry - manages external source providers for the Online tab

import { invalidateSharedBaseLookup } from './browse-view.js';
import { createLibrarySourceIndex } from './library-source-index.js';

/** @type {Map<string, import('./provider-interface.js').ProviderBase>} */
const providers = new Map();
const sourceIndex = createLibrarySourceIndex(() => providers.values());
let sourcesReady = false;

/** @type {string|null} */
let activeProviderId = null;
let discovery;

const LOCAL_FOLLOWING_ID = 'local';
let followingSourceId = LOCAL_FOLLOWING_ID;
let activeFollowingProvider = null;

function getFollowingSources(catalogs = getViewProviders()) {
    const native = catalogs.filter(provider => provider.id !== 'datacat' && provider.browseView?.supportsFollowingManager);
    const sources = native.map(provider => ({ id:provider.id, label:provider.name, provider }));
    const datacat = providers.get('datacat');
    if (datacat?.browseView && catalogs.some(provider => provider.id === 'datacat' || provider.id === 'saucepan')) {
        sources.unshift({ id:LOCAL_FOLLOWING_ID, label:'DataCat / Saucepan', provider:datacat });
    }
    return sources;
}

function getFollowingSource(sources = getFollowingSources()) {
    return sources.find(source => source.id === followingSourceId) ?? sources[0];
}

const following = {
    id:'creator-following',
    icon:'fa-solid fa-user-group',
    get name() { return globalThis.clTranslateUi?.('ui.following') ?? 'Following'; },
    get browseView() { return (activeFollowingProvider ?? getFollowingSource()?.provider)?.browseView; },
    renderFilterBar() { return getFollowingSource()?.provider.renderFilterBar() ?? ''; },
    renderView() {
        const sources = getFollowingSources();
        const source = getFollowingSource(sources);
        if (!source) return '';
        const picker = sources.length > 1 ? `<div class="browse-section">
            <label for="creatorFollowingSource" data-cl-i18n-text="ui.following-source">Following source</label>
            <select id="creatorFollowingSource" class="glass-select">${sources.map(entry =>
                `<option value="${entry.id}"${entry === source ? ' selected' : ''}>${entry.label}</option>`).join('')}</select>
        </div>` : '';
        return picker + source.provider.renderView();
    },
    async activate(container, options) {
        const source = getFollowingSource();
        if (!source) return;
        const { provider } = source;
        activeFollowingProvider = provider;
        const picker = container.querySelector('#creatorFollowingSource');
        if (picker) picker.onchange = () => {
            if (activeProviderId !== this.id || picker.value === source.id) return;
            if (!getFollowingSources().some(item => item.id === picker.value)) return;
            this.deactivate();
            followingSourceId = picker.value;
            const filters = document.getElementById('onlineFilterContent');
            if (filters) delete filters.dataset.renderedProvider;
            delete container.dataset.renderedProvider;
            void activateProvider(this.id, container, filters);
        };
        if (source.id === LOCAL_FOLLOWING_ID) {
            await provider.browseView.activate(container, { ...options, followingOnly:true });
        } else {
            const saved = coreAPI?.getSetting?.('providerDefaults')?.[provider.id];
            const view = provider.id === 'chub' ? 'timeline' : 'following';
            const sorts = provider.browseView.getSettingsConfig?.()?.followingSortOptions ?? [];
            const sort = saved?.view === view && sorts.some(option => option.value === saved.sort)
                ? saved.sort : sorts[0]?.value;
            await provider.activate(container, { ...options, defaults:{ ...saved, view, sort } });
        }
        if (getActiveProvider()?.browseView !== provider.browseView) provider.deactivate();
    },
    deactivate() {
        const provider = activeFollowingProvider;
        activeFollowingProvider = null;
        provider?.deactivate();
    },
};

/** Bumped per activateProvider call so a switch during an in-activate await can be detected. */
let _activationGen = 0;

/** @type {Object|null} CoreAPI reference, set during init */
let coreAPI = null;

// ========================================
// REGISTRATION
// ========================================

/**
 * Register a provider instance. Call this during module loading, before init.
 * @param {import('./provider-interface.js').ProviderBase} provider
 */
export function registerProvider(provider) {
    if (!provider?.id) {
        console.error('[ProviderRegistry] Cannot register provider without id');
        return;
    }
    if (providers.has(provider.id)) {
        console.warn(`[ProviderRegistry] Provider "${provider.id}" already registered, replacing`);
    }
    providers.set(provider.id, provider);
    sourcesReady = false;
    coreAPI?.debugLog(`[ProviderRegistry] Registered provider: ${provider.name} (${provider.id})`);
}

/**
 * Opt a newly-added disabledByDefault provider out for installs that predate it.
 *
 * Settings load is `{ ...DEFAULT_SETTINGS, ...saved }`, so a persisted disabledProviders
 * array wins wholesale over the default, and getViewProviders gates on that array alone
 * (disabledByDefault is never consulted at runtime). Without this, every existing install
 * gets the new provider switched ON, and its enableWarning never fires because that only
 * runs on a disabled to enabled flip.
 *
 * "Has this install seen the provider" is derived from providerOrder + disabledProviders,
 * both of which are written from a UI built over getAllProviders(), so they name every
 * provider that existed at the last save. A provider in neither is genuinely new here,
 * which is what keeps a deliberately-enabled provider from being switched back off.
 */
function reconcileNewDisabledByDefault() {
    const order = coreAPI?.getSetting?.('providerOrder');
    const disabled = coreAPI?.getSetting?.('disabledProviders');
    // Nothing persisted yet: DEFAULT_SETTINGS already carries the right list.
    if (!Array.isArray(disabled) || (!Array.isArray(order) && !disabled.length)) return;

    const seen = new Set([...(Array.isArray(order) ? order : []), ...disabled]);
    const next = [...disabled];
    for (const provider of providers.values()) {
        if (!provider.disabledByDefault || seen.has(provider.id)) continue;
        next.push(provider.id);
        coreAPI?.debugLog?.(`[ProviderRegistry] New disabled-by-default provider, opting out: ${provider.id}`);
    }
    if (next.length !== disabled.length) coreAPI?.setSetting?.('disabledProviders', next);
}

/**
 * Initialize all registered providers with the CoreAPI reference.
 * Called once during app startup after CoreAPI is available.
 * @param {Object} api - CoreAPI object
 */
export async function initProviders(api) {
    coreAPI = api;
    for (const [id, provider] of providers) {
        try {
            await provider.init(api);
            if (provider.browseView) provider.browseView.provider = provider;
            coreAPI.debugLog(`[ProviderRegistry] Initialized provider: ${id}`);
        } catch (err) {
            console.error(`[ProviderRegistry] Failed to init provider "${id}":`, err);
        }
    }
    reconcileNewDisabledByDefault();
    try {
        const { DiscoveryView } = await import('./discovery-view.js');
        discovery = new DiscoveryView(getAllProviders(), api);
        discovery.invalidateBrowseLookup = invalidateBrowseLookupBase;
    } catch (error) {
        console.error('[ProviderRegistry] Discovery initialization failed:', error);
    }
    initRecoveryBannerDismiss();
}

// ========================================
// PROVIDER ACCESS
// ========================================

/**
 * Get a provider by ID.
 * @param {string} id
 * @returns {import('./provider-interface.js').ProviderBase|undefined}
 */
export function getProvider(id) {
    return providers.get(id);
}

/**
 * Get all registered providers.
 * @returns {import('./provider-interface.js').ProviderBase[]}
 */
export function getAllProviders() {
    return [...providers.values()];
}

/**
 * Get providers that have a browsable view, respecting saved order.
 * @returns {import('./provider-interface.js').ProviderBase[]}
 */
export function getViewProviders() {
    const disabledSet = new Set(coreAPI?.getSetting?.('disabledProviders') || []);
    const all = getAllProviders().filter(p => p.hasView && !disabledSet.has(p.id));
    const savedOrder = coreAPI?.getSetting?.('providerOrder');
    if (!Array.isArray(savedOrder) || savedOrder.length === 0) return all;

    const byId = new Map(all.map(p => [p.id, p]));
    const ordered = [];
    for (const id of savedOrder) {
        const p = byId.get(id);
        if (p) {
            ordered.push(p);
            byId.delete(id);
        }
    }
    // Append any providers not in saved order (newly added)
    for (const p of byId.values()) ordered.push(p);
    return ordered;
}

/**
 * Get the currently active provider (the one visible in the Online tab).
 * @returns {import('./provider-interface.js').ProviderBase|null}
 */
export function getOnlineViews() {
    const views = getViewProviders();
    if (getFollowingSources(views).length) {
        views.push(following);
    }
    if (discovery) views.push(discovery);
    return views;
}

export function getActiveProvider() {
    if (activeProviderId === following.id) return following;
    if (discovery && activeProviderId === discovery.id) return discovery;
    return activeProviderId ? providers.get(activeProviderId) ?? null : null;
}

/**
 * Get the active provider's ID.
 * @returns {string|null}
 */
export function getActiveProviderId() {
    return activeProviderId;
}

// ========================================
// ACTIVATION / DEACTIVATION
// ========================================

/**
 * Switch the Online tab to a specific provider. Deactivates the previous one.
 * Called by the Online tab's provider selector UI.
 * @param {string} providerId
 * @param {HTMLElement} container - the provider content area
 * @param {HTMLElement} [filterContainer] - the filter bar area
 */
export async function activateProvider(providerId, container, filterContainer) {
    const gen = ++_activationGen;
    const prev = getActiveProvider();
    const switching = prev && prev.id !== providerId;
    if (switching) {
        try { prev.deactivate(); } catch (e) { console.error('[ProviderRegistry] deactivate error:', e); }
    }

    const provider = getOnlineViews().find(view => view.id === providerId);
    if (!provider) {
        console.error(`[ProviderRegistry] Provider "${providerId}" not found`);
        return;
    }

    activeProviderId = providerId;

    // Render filter bar - re-render when switching to a different provider
    if (filterContainer) {
        const renderedId = filterContainer.dataset.renderedProvider;
        if (renderedId !== providerId) {
            const filterHtml = provider.renderFilterBar();
            filterContainer.innerHTML = filterHtml || '';
            filterContainer.dataset.renderedProvider = providerId;
        }
    }

    // Render view - re-render when switching to a different provider
    const renderedId = container.dataset.renderedProvider;
    const domRecreated = renderedId !== providerId;
    if (domRecreated) {
        const viewHtml = provider.renderView();
        container.innerHTML = viewHtml || '';
        container.dataset.renderedProvider = providerId;
    }

    // Update provider selector pills if present
    updateProviderSelector(providerId);

    try {
        const providerDefaults = coreAPI?.getSetting?.('providerDefaults') || {};
        const defaults = providerDefaults[providerId] || null;
        await provider.activate(container, { domRecreated, defaults });
    } catch (err) {
        console.error(`[ProviderRegistry] activate error for "${providerId}":`, err);
    }

    // A newer switch landed while activate awaited (login RTTs): the continuation just
    // re-armed a provider that was already deactivated, so undo it. Skipped when the newer
    // call activated this SAME provider, its activation is the current one.
    if (gen !== _activationGen) {
        if (activeProviderId !== providerId && (!provider.browseView || getActiveProvider()?.browseView !== provider.browseView)) {
            try { provider.deactivate(); } catch (e) { console.error('[ProviderRegistry] stale-activation deactivate error:', e); }
        }
        return;
    }

    // Show recovery banner if extensions are still being recovered (ST lazy loading)
    updateRecoveryBanner();
}

/**
 * Deactivate the current provider (e.g. when leaving the Online tab).
 */
export function deactivateCurrentProvider() {
    const provider = getActiveProvider();
    if (provider) {
        try { provider.deactivate(); } catch (e) { console.error('[ProviderRegistry] deactivate error:', e); }
    }
    hideRecoveryBanner();
}

// ========================================
// GENERIC QUERIES - works across all providers
// ========================================

/**
 * Find which provider owns a character by checking each provider's getLinkInfo.
 * Returns the first match.
 * @param {Object} char - character object
 * @returns {{ provider: import('./provider-interface.js').ProviderBase, linkInfo: import('./provider-interface.js').ProviderLinkInfo }|null}
 */
export function getCharacterProvider(char) {
    for (const provider of providers.values()) {
        const linkInfo = provider.getLinkInfo(char);
        if (linkInfo) {
            return { provider, linkInfo };
        }
    }
    return null;
}

/**
 * Get link info for a character from any provider.
 * @param {Object} char
 * @returns {import('./provider-interface.js').ProviderLinkInfo|null}
 */
export function getLinkInfo(char) {
    return getCharacterProvider(char)?.linkInfo ?? null;
}

// Which extensions namespace owns the tagline. Real provider id when linked, 'cl' when unlinked. cl is the pseudo-provider for the no-real-provider state.
export function getActiveTaglineNamespace(char) {
    return getCharacterProvider(char)?.provider?.id ?? 'cl';
}

/**
 * Get all characters linked to ANY provider.
 * @param {Array} allCharacters
 * @returns {Array<{char: Object, provider: import('./provider-interface.js').ProviderBase, linkInfo: import('./provider-interface.js').ProviderLinkInfo}>}
 */
export function getAllLinkedCharacters(allCharacters) {
    const results = [];
    for (const char of allCharacters) {
        const match = getCharacterProvider(char);
        if (match) {
            results.push({ char, provider: match.provider, linkInfo: match.linkInfo });
        }
    }
    return results;
}

/**
 * Find which provider can handle a given URL.
 * @param {string} url
 * @returns {import('./provider-interface.js').ProviderBase|null}
 */
export function getProviderForUrl(url, { accept } = {}) {
    const disabledSet = new Set(coreAPI?.getSetting?.('disabledProviders') || []);
    // `accept` lets a caller add "and it must also parse": two providers can claim one host
    // (janitorai + janny both claim janitorai.com) with different path shapes, so one may
    // recognise a URL the other cannot name. Keep scanning past a rejecter to the next claimant.
    const claims = (provider) => provider.canHandleUrl(url) && (!accept || accept(provider));
    let disabledMatch = null;
    for (const provider of providers.values()) {
        if (!claims(provider)) continue;
        if (!disabledSet.has(provider.id)) return provider;
        if (!disabledMatch) disabledMatch = provider;
    }
    // A disabled provider still answers when nothing enabled claims the host, because turning a
    // provider off is about the browse selector, not about refusing to recognise its links.
    return disabledMatch;
}

// ========================================
// PROVIDER SELECTOR UI
// ========================================

/**
 * Build the provider selector dropdown HTML. Only shown when 2+ providers
 * have a browsable view. Renders a native `<select>` that library.js will
 * convert into a styled custom dropdown via `initCustomSelect()`.
 *
 * @param {string} activeId - currently active provider ID
 * @returns {string} HTML string (empty if ≤1 view provider)
 */
export function renderProviderSelector(activeId) {
    const vps = getOnlineViews();
    if (vps.length < 2) return '';

    const options = vps.map(p => {
        const selected = p.id === activeId ? ' selected' : '';
        const iconUrl = activeId === discovery?.id ? '' : p.iconUrl || '';
        const status = p.deprecated ? ' data-deprecated="true"' : (p.beta ? ' data-beta="true"' : '');
        const label = p.id === discovery?.id ? ' data-cl-i18n="ui.universal-discovery"'
            : p.id === following.id ? ' data-cl-i18n="ui.following"' : '';
        return `<option value="${p.id}"${selected}${label} data-icon-url="${iconUrl}"${status}>${p.name}</option>`;
    }).join('');

    return `<select id="providerSelect" class="glass-select">${options}</select>`;
}

/**
 * Update active state on existing provider selector.
 * @param {string} activeId
 */
function updateProviderSelector(activeId) {
    const select = document.getElementById('providerSelect');
    if (select && select.value !== activeId) {
        select.value = activeId;
        select.dispatchEvent(new Event('change', { bubbles: true }));
    }
}

/**
 * Attach change handler to the provider selector dropdown. Called once after
 * the selector HTML has been injected into the DOM and initCustomSelect() runs.
 * @param {Function} onSwitch - callback(providerId) when user picks a provider
 */
export function initProviderSelector(onSwitch) {
    const select = document.getElementById('providerSelect');
    if (!select) return;

    select.addEventListener('change', () => {
        const id = select.value;
        if (id && id !== activeProviderId) {
            onSwitch(id);
        }
    });

    // Convert to styled dropdown
    coreAPI?.initCustomSelect?.(select);
}

// ========================================
// BROWSE LIBRARY LOOKUP DISPATCHERS
// ========================================

function ensureSourceIndex() {
    if (!sourcesReady) {
        sourceIndex.reset(coreAPI?.getAllCharacters?.() ?? []);
        sourcesReady = true;
    }
}

export function getProviderLibraryIds(provider) {
    ensureSourceIndex();
    return sourceIndex.browseIds(provider);
}

export function probeLibrarySource(providerId, link) {
    ensureSourceIndex();
    const provider = providers.get(providerId);
    return provider ? sourceIndex.probe(provider, link) : { state: 'unknown', matches: [], conflicts: [] };
}

export function updateLibrarySourceCard(char) {
    if (sourcesReady) sourceIndex.upsert(char);
}

export function applyLibrarySourceChanges(changes, chars) {
    if (!changes || changes.some(change => change.type === 'reset')) { sourcesReady = false; return; }
    if (!sourcesReady) return;
    const changed = new Set(changes.map(change => change.avatar));
    for (const change of changes) {
        if (change.previousAvatar) sourceIndex.remove(change.previousAvatar);
        if (change.type === 'removed') sourceIndex.remove(change.avatar);
    }
    for (const char of chars) if (changed.has(char.avatar)) sourceIndex.upsert(char);
}

export function rebuildAllBrowseLookups() {
    sourcesReady = false;
    invalidateSharedBaseLookup();
    for (const p of providers.values()) {
        p.browseView?.rebuildLocalLibraryLookup();
    }
}

/** Mark the shared In-Library base stale without rebuilding (lazy rebuild on next use). */
export function invalidateBrowseLookupBase(keepSources = false) {
    if (!keepSources) sourcesReady = false;
    invalidateSharedBaseLookup();
}

export function refreshActiveBrowseBadges() {
    getActiveProvider()?.browseView?.refreshInLibraryBadges();
}

// ========================================
// RECOVERY BANNER
// ========================================

let recoveryBannerDismissed = false;

function updateRecoveryBanner() {
    const el = document.getElementById('browseRecoveryBanner');
    if (!el) return;
    if (coreAPI?.isExtensionsRecoveryInProgress?.() && !recoveryBannerDismissed) {
        el.classList.remove('hidden');
    } else {
        el.classList.add('hidden');
    }
}

export function updateRecoveryProgress(done, total) {
    const el = document.getElementById('browseRecoveryBanner');
    if (!el) return;
    const span = el.querySelector('.recovery-progress');
    if (span) span.textContent = ` (${done}/${total})`;
}

export function hideRecoveryBanner() {
    const el = document.getElementById('browseRecoveryBanner');
    if (el) el.classList.add('hidden');
}

function initRecoveryBannerDismiss() {
    document.querySelector('.browse-recovery-dismiss')?.addEventListener('click', () => {
        recoveryBannerDismissed = true;
        hideRecoveryBanner();
    });
}

// ========================================
// BROWSE IMAGE OBSERVER DISPATCHERS
// ========================================

export function disconnectActiveBrowseImageObserver() {
    const provider = getActiveProvider();
    provider?.browseView?.disconnectImageObserver();
}

export function reconnectActiveBrowseImageObserver() {
    const provider = getActiveProvider();
    provider?.browseView?.reconnectImageObserver();
}

// ========================================
// MOBILE INTEGRATION HELPERS
// ========================================

export function getPreviewModalIds() {
    const ids = [];
    for (const provider of providers.values()) {
        const id = provider.browseView?.previewModalId;
        if (id) ids.push(id);
    }
    return ids;
}

export function closeActivePreviewModal() {
    getActiveProvider()?.browseView?.closePreview();
}

export function closeActiveBrowseDropdowns() {
    getActiveProvider()?.browseView?.closeDropdowns();
}

export function getActiveMobileFilterIds() {
    return getActiveProvider()?.browseView?.mobileFilterIds ?? null;
}

export function activeProviderHasModeToggle() {
    return getActiveProvider()?.browseView?.hasModeToggle ?? false;
}

// ========================================
// DEFAULT EXPORT
// ========================================

export default {
    registerProvider,
    initProviders,
    getProvider,
    getAllProviders,
    getViewProviders,
    getOnlineViews,
    getActiveProvider,
    getActiveProviderId,
    activateProvider,
    deactivateCurrentProvider,
    getCharacterProvider,
    getLinkInfo,
    getActiveTaglineNamespace,
    getAllLinkedCharacters,
    getProviderForUrl,
    renderProviderSelector,
    initProviderSelector,
    rebuildAllBrowseLookups,
    getProviderLibraryIds,
    probeLibrarySource,
    updateLibrarySourceCard,
    applyLibrarySourceChanges,
    invalidateBrowseLookupBase,
    refreshActiveBrowseBadges,
    hideRecoveryBanner,
    updateRecoveryProgress,
    disconnectActiveBrowseImageObserver,
    reconnectActiveBrowseImageObserver,
    getPreviewModalIds,
    closeActivePreviewModal,
    closeActiveBrowseDropdowns,
    getActiveMobileFilterIds,
    activeProviderHasModeToggle
};
