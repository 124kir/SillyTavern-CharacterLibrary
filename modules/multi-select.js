import { t as clLocaleText } from './i18n.js';


import * as CoreAPI from './core-api.js';

let isInitialized = false;

const MultiSelect = {
    enabled: false,
    selectedCharacters: new Map(), // avatar -> character object

    enable() {
        this.enabled = true;
        document.body.classList.add('multi-select-mode');

        document.getElementById('multiSelectToggleBtn')?.classList.add('active');

        this.updateToolbar();
        CoreAPI.debugLog('[MultiSelect] Mode enabled');
    },

    disable() {
        this.enabled = false;
        this.selectedCharacters.clear();
        document.body.classList.remove('multi-select-mode');

        document.querySelectorAll('.char-card.selected').forEach(card => {
            card.classList.remove('selected');
        });

        document.getElementById('multiSelectToggleBtn')?.classList.remove('active');

        this.updateToolbar();
        CoreAPI.debugLog('[MultiSelect] Mode disabled');
    },

    toggle(char, cardElement) {
        if (!this.enabled) return;

        const avatar = char.avatar;

        if (this.selectedCharacters.has(avatar)) {
            this.selectedCharacters.delete(avatar);
            cardElement?.classList.remove('selected');
        } else {
            this.selectedCharacters.set(avatar, char);
            cardElement?.classList.add('selected');
        }

        this.updateToolbar();
    },

    selectAll() {
        if (!this.enabled) return;

        const filteredCharacters = CoreAPI.getCurrentCharacters();
        this.selectedCharacters.clear();

        filteredCharacters.forEach(char => {
            if (char?.avatar) {
                this.selectedCharacters.set(char.avatar, char);
            }
        });

        document.querySelectorAll('.char-card').forEach(card => {
            const avatar = card.dataset.avatar;
            if (!avatar) return;
            if (this.selectedCharacters.has(avatar)) {
                card.classList.add('selected');
            } else {
                card.classList.remove('selected');
            }
        });

        this.updateToolbar();
    },

    clearSelection() {
        this.selectedCharacters.clear();
        document.querySelectorAll('.char-card.selected').forEach(card => {
            card.classList.remove('selected');
        });
        this.updateToolbar();
    },

    getSelected() {
        return Array.from(this.selectedCharacters.values());
    },

    getCount() {
        return this.selectedCharacters.size;
    },

    updateToolbar() {
        const toolbar = document.getElementById('multiSelectToolbar');
        const countEl = document.getElementById('multiSelectCount');

        if (!toolbar) return;

        if (this.enabled) {
            toolbar.classList.remove('hidden');
            if (countEl) {
                countEl.textContent = this.selectedCharacters.size;
            }
            const compare = document.getElementById('multiSelectCompareBtn');
            if (compare) compare.hidden = this.getCount() !== 2;
            updateFavoriteToggleState();
        } else {
            toolbar.classList.add('hidden');
        }
    },

    isSelected(avatar) {
        return this.selectedCharacters.has(avatar);
    }
};

function areAllSelectedFavorited() {
    const selected = MultiSelect.getSelected();
    if (selected.length === 0) return false;

    return selected.every(char => {
        return char.fav === true || char.fav === 'true' ||
               char.data?.extensions?.fav === true || char.data?.extensions?.fav === 'true';
    });
}

function updateFavoriteToggleState() {
    const btn = document.getElementById('multiSelectFavToggleBtn');
    if (!btn) return;

    const selected = MultiSelect.getSelected();
    if (selected.length === 0) {
        // No selection - show default "Favorite" state
        btn.innerHTML = "<i class=\"fa-solid fa-star\"></i><span data-cl-i18n-text=\"ui.favorite\">Favorite</span>";
        btn.title = clLocaleText("ui.add-all-to-favorites-8f8f9a7d");
        btn.classList.remove('ms-btn-ghost');
        return;
    }

    const allFavorited = areAllSelectedFavorited();

    if (allFavorited) {
        // All are favorited - show "Unfavorite" state
        btn.innerHTML = "<i class=\"fa-regular fa-star\"></i><span data-cl-i18n-text=\"ui.unfavorite-7595075f\">Unfavorite</span>";
        btn.title = clLocaleText("ui.remove-all-from-favorites-3f64beb9");
        btn.classList.add('ms-btn-ghost');
    } else {
        // Some or none are favorited - show "Favorite" state
        btn.innerHTML = "<i class=\"fa-solid fa-star\"></i><span data-cl-i18n-text=\"ui.favorite\">Favorite</span>";
        btn.title = clLocaleText("ui.add-all-to-favorites-8f8f9a7d");
        btn.classList.remove('ms-btn-ghost');
    }
}

// ========================================
// TOOLBAR INJECTION
// ========================================

function injectMultiSelectToolbar() {
    if (document.getElementById('multiSelectToolbar')) return;

    const toolbarHtml = `
    <div id="multiSelectToolbar" class="multi-select-toolbar hidden">
        <div class="multi-select-left">
            <div class="multi-select-badge">
                <i class="fa-solid fa-layer-group"></i>
                <span id="multiSelectCount">0</span>
            </div>
            <span data-cl-i18n-text="ui.characters-selected-327b44f0" class="multi-select-label">characters selected</span>
        </div>

        <div class="multi-select-actions">
            <button data-cl-i18n-title="ui.select-all-filtered-characters-8b855897" id="multiSelectAllBtn" class="ms-btn ms-btn-ghost" title="Select all filtered characters">
                <i class="fa-solid fa-check-double"></i>
                <span data-cl-i18n-text="ui.select-all">Select All</span>
            </button>

            <div class="ms-divider"></div>

            <button data-cl-i18n-title="ui.edit-tags-on-selected-characters-f7cb9d71" id="multiSelectBatchTagBtn" class="ms-btn" title="Edit tags on selected characters">
                <i class="fa-solid fa-tags"></i>
                <span data-cl-i18n-text="ui.tags">Tags</span>
            </button>
            <button type="button" data-cl-i18n-title="smart.compare.title" data-cl-i18n-aria-label="smart.compare.title" id="multiSelectCompareBtn" class="ms-btn" hidden>
                <i class="fa-solid fa-code-compare" aria-hidden="true"></i>
                <span data-cl-i18n-text="smart.compare.title">Smart Compare</span>
            </button>
            <button data-cl-i18n-title="ui.toggle-favorites-0398fab9" id="multiSelectFavToggleBtn" class="ms-btn" title="Toggle favorites">
                <i class="fa-solid fa-star"></i>
                <span data-cl-i18n-text="ui.favorite">Favorite</span>
            </button>
            <button data-cl-i18n-title="ui.export-all-selected-characters-609204e3" id="multiSelectExportBtn" class="ms-btn" title="Export all selected characters">
                <i class="fa-solid fa-download"></i>
                <span data-cl-i18n-text="ui.export">Export</span>
            </button>
            <button data-cl-i18n-title="ui.check-selected-characters-for-updates-from-d0bbc419" id="multiSelectCheckUpdatesBtn" class="ms-btn" title="Check selected characters for updates from linked providers">
                <i class="fa-solid fa-arrows-rotate"></i>
                <span data-cl-i18n-text="ui.updates-e4a3c395">Updates</span>
            </button>
            <button data-cl-i18n-title="ui.add-selected-characters-to-a-playlist-53099fba" id="multiSelectPlaylistBtn" class="ms-btn" title="Add selected characters to a playlist">
                <i class="fa-solid fa-list-ul"></i>
                <span data-cl-i18n-text="ui.playlist-ed4a7047">Playlist</span>
            </button>

            <div class="ms-divider"></div>

            <button data-cl-i18n-title="ui.delete-all-selected-characters-fb35dae7" id="multiSelectDeleteBtn" class="ms-btn ms-btn-danger" title="Delete all selected characters">
                <i class="fa-solid fa-trash"></i>
                <span data-cl-i18n-text="ui.delete">Delete</span>
            </button>
        </div>

        <div class="multi-select-right">
            <button data-cl-i18n-title="ui.exit-multi-select-mode-esc-a4a71869" id="multiSelectExitBtn" class="ms-btn ms-btn-exit" title="Exit multi-select mode (Esc)">
                <i class="fa-solid fa-arrow-right-from-bracket"></i>
            </button>
        </div>
    </div>`;

    const galleryContent = document.querySelector('.gallery-content');
    if (galleryContent) {
        galleryContent.insertAdjacentHTML('beforebegin', toolbarHtml);
    } else {
        // Fallback: insert after header
        const header = document.querySelector('header.topbar');
        if (header) {
            header.insertAdjacentHTML('afterend', toolbarHtml);
        } else {
            document.body.insertAdjacentHTML('afterbegin', toolbarHtml);
        }
    }

    // Setup event listeners
    document.getElementById('multiSelectAllBtn')?.addEventListener('click', () => MultiSelect.selectAll());
    document.getElementById('multiSelectExitBtn')?.addEventListener('click', () => MultiSelect.disable());

    document.getElementById('multiSelectBatchTagBtn')?.addEventListener('click', () => {
        const batchTagging = CoreAPI.getModule('batch-tagging');
        if (batchTagging?.openModal) {
            batchTagging.openModal();
        }
    });

    // Bulk actions - delegate to context-menu module
    document.getElementById('multiSelectCompareBtn')?.addEventListener('click', async () => {
        const pair = MultiSelect.getSelected();
        if (pair.length === 2) (await import('./smart-compare.js')).openSmartCompare(...pair);
    });
    document.getElementById('multiSelectFavToggleBtn')?.addEventListener('click', () => {
        const contextMenu = CoreAPI.getModule('context-menu');
        const allFavorited = areAllSelectedFavorited();
        contextMenu?.bulkToggleFavorites?.(!allFavorited);
    });

    document.getElementById('multiSelectExportBtn')?.addEventListener('click', () => {
        const batchTransfer = CoreAPI.getModule('batch-transfer');
        batchTransfer?.openExportChooser?.();
    });

    document.getElementById('multiSelectDeleteBtn')?.addEventListener('click', () => {
        const contextMenu = CoreAPI.getModule('context-menu');
        contextMenu?.bulkDelete?.();
    });

    document.getElementById('multiSelectCheckUpdatesBtn')?.addEventListener('click', () => {
        const cardUpdates = CoreAPI.getModule('card-updates');
        if (cardUpdates?.checkSelectedCharacters) {
            cardUpdates.checkSelectedCharacters();
        }
    });

    document.getElementById('multiSelectPlaylistBtn')?.addEventListener('click', () => {
        const avatars = Array.from(MultiSelect.selectedCharacters.keys());
        if (avatars.length) CoreAPI.openPlaylistPicker(avatars);
    });
}

function injectMultiSelectToggle() {
    const filterArea = document.getElementById('filterArea');
    const gallerySyncContainer = filterArea?.querySelector('.gallery-sync-container');

    if (!filterArea || !gallerySyncContainer) {
        console.warn('[MultiSelect] Could not find filter area or gallery sync container');
        return;
    }

    if (document.getElementById('multiSelectToggleBtn')) return;

    const toggleHtml = `
    <button data-cl-i18n-title="ui.multi-select-mode-space-to-toggle-d77718a1" id="multiSelectToggleBtn" class="glass-btn icon-only" title="Multi-select mode (Space to toggle, Esc to exit)">
        <i class="fa-solid fa-object-group"></i>
    </button>`;

    gallerySyncContainer.insertAdjacentHTML('afterend', toggleHtml);

    document.getElementById('multiSelectToggleBtn')?.addEventListener('click', () => {
        const btn = document.getElementById('multiSelectToggleBtn');
        if (MultiSelect.enabled) {
            MultiSelect.disable();
            btn?.classList.remove('active');
        } else {
            MultiSelect.enable();
            btn?.classList.add('active');
        }
    });
}



function setupKeyboardShortcuts() {
    document.addEventListener('keydown', (e) => {
        // Ignore if typing in input/textarea
        if (e.target.matches('input, textarea, [contenteditable]')) return;
        // Only activate in Characters view
        if (CoreAPI.getCurrentView() !== 'characters') return;

        if (e.key === ' ' || e.code === 'Space') {
            e.preventDefault();

            if (MultiSelect.enabled) {
                MultiSelect.disable();
            } else {
                MultiSelect.enable();
            }
        }
    });
}

function init() {
    if (isInitialized) {
        console.warn('[MultiSelect] Already initialized');
        return;
    }

    injectMultiSelectToolbar();
    injectMultiSelectToggle();
    setupKeyboardShortcuts();

    // Tier 10 - mode toggle, closes after all modals/dropdowns
    window.registerOverlay?.({
        id: 'multiSelectToolbar',
        tier: 10,
        close: () => MultiSelect.disable(),
        visible: () => MultiSelect.enabled,
    });

    window.MultiSelect = MultiSelect;
    window.handleCardClickForMultiSelect = function(char, cardElement) {
        if (MultiSelect.enabled) {
            MultiSelect.toggle(char, cardElement);
            return true;
        }
        return false;
    };

    isInitialized = true;
    CoreAPI.debugLog('[MultiSelect] Module initialized');
}

export default {
    init
};
