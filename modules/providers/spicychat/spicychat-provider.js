import { t as clLocaleLabel } from '../../i18n.js';
import { t as clLocaleText } from '../../i18n.js';
import { attachLocalComparison, onlineCard, reviewOnlineImport } from '../smart-import.js';
// SpicyChat Online provider: native Character Library browse, preview and permitted imports.
// Public read-only endpoints, no account session, no hidden definition extraction.
import { ProviderBase } from '../provider-interface.js';
import { BrowseView } from '../browse-view.js';
import CoreAPI from '../../core-api.js';
import { assignGalleryId, importFromPng, fetchWithProxy, finishBrowseImport } from '../provider-utils.js';
import { searchSpicyCharacters, fetchSpicyDetail, parseSpicyDetail, spicyPublicCardFields, isSpicyImportable } from './spicychat-api.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[ch]);
const msg = value => String(value || '').trim();
const safeId = value => /^[a-z0-9_-]{4,128}$/i.test(String(value || ''));

function buildCard(detail) {
    const id = String(detail.id);
    return {
        spec: 'chara_card_v2',
        spec_version: '2.0',
        data: {
            name: detail.name || 'Unnamed',
            description: detail.description || '',
            personality: detail.personality || '',
            scenario: detail.scenario || '',
            first_mes: detail.firstMessage || '',
            mes_example: detail.examples || '',
            system_prompt: detail.systemPrompt || '',
            post_history_instructions: detail.postHistory || '',
            creator_notes: detail.tagline || '',
            creator: detail.creator || '',
            character_version: '',
            tags: detail.tags || [],
            alternate_greetings: detail.alternateGreetings || [],
            extensions: {
                spicychat: {
                    id, path: id, pageName: detail.name,
                    linkedAt: new Date().toISOString(), tagline: detail.tagline || '',
                },
            },
        },
    };
}

class SpicyChatBrowseView extends BrowseView {
    constructor(provider) {
        super(provider);
        this.page = 1;
        this.query = '';
        this.sort = 'trending';
        this.nsfw = false;
        this.hideHidden = CoreAPI.getSetting?.('spicyHideHiddenDefinitions') === true;
        this.tagInclude = new Set();
        this.tagExclude = new Set();
        this.tagFacets = [];
        this.tagSearch = '';
        this.hits = [];
        this.ids = new Set();
        this.hasMore = true;
        this.loading = false;
        this.token = 0;
        this.active = false;
        this.selected = null;
        this.detailToken = 0;
    }

    get previewModalId() { return 'spicyCharModal'; }
    getSearchInputId(mode) { return mode === 'character' ? 'spicySearch' : null; }
    getSettingsConfig() {
        return {
            browseSortOptions: [
                { value: 'trending', get label() { return clLocaleLabel("ui.trending-ddfe68ad"); } },
                { value: 'rating', get label() { return clLocaleLabel("ui.top-rated-820691a9"); } },
                { value: 'popular', get label() { return clLocaleLabel("ui.popular-2a7deddb"); } },
                { value: 'newest', get label() { return clLocaleLabel("ui.newest-f286119e"); } },
            ],
            followingSortOptions: [], viewModes: [],
        };
    }
    applyDefaults(defaults) {
        if (this.getSettingsConfig().browseSortOptions.some(option => option.value === defaults.sort)) {
            this.sort = defaults.sort;
        }
    }

    get mobileFilterIds() { return { sort: 'spicySort', tags: 'spicyTagsSummary', refresh: 'spicyRefresh' }; }

    _getImageGridIds() { return ['spicyGrid']; }
    _extractProviderIds(char, ids) {
        const link = this.provider.getLinkInfo(char);
        if (link) ids.add(link.id);
    }

    isInLocalLibrary(hit) {
        return !!(hit?.id && this._lookup.byProviderId.has(String(hit.id)));
    }

    _cardPossibleTier(card, name) {
        const creator = card.dataset.spicyCreator;
        const key = name.toLowerCase().trim() + '|' + creator;
        return {
            show: !!(name && creator && this._lookup.byNameAndCreator?.has(key)),
            tier: 'high',
            tooltip: clLocaleText("ui.possible-match-same-name-and-creator-61216e34"),
        };
    }

    refreshInLibraryBadges() {
        const grid = document.getElementById('spicyGrid');
        if (!grid) return;
        for (const card of grid.querySelectorAll('.browse-card.in-library')) {
            if (this.isInLocalLibrary({ id: card.dataset.spicyId })) continue;
            card.classList.remove('in-library');
            card.querySelector('.browse-feature-badge.in-library')?.remove();
        }
        super.refreshInLibraryBadges(card => this.isInLocalLibrary({ id: card.dataset.spicyId }));
    }

    renderFilterBar() {
        return "<div class=\"browse-sort-container\"><select data-cl-i18n-aria-label=\"ui.spicychat-sorting-de96bb73\" id=\"spicySort\" class=\"glass-select\" aria-label=\"SpicyChat sorting\"><option data-cl-i18n-text=\"ui.trending-ddfe68ad\" value=\"trending\">Trending</option><option data-cl-i18n-text=\"ui.top-rated-820691a9\" value=\"rating\">Top Rated</option><option data-cl-i18n-text=\"ui.popular-2a7deddb\" value=\"popular\">Popular</option><option data-cl-i18n-text=\"ui.newest-f286119e\" value=\"newest\">Newest</option></select></div>" +
            '<div class="browse-tags-dropdown-container" style="position:relative">' +
            "<button data-cl-i18n-text=\"ui.tags\" type=\"button\" id=\"spicyTagsSummary\" class=\"glass-btn\" aria-controls=\"spicyTagsPanel\"><i class=\"fa-solid fa-tags\"></i> Tags</button>" +
            '<div id="spicyTagsPanel" class="dropdown-menu browse-tags-dropdown hidden" style="position:absolute;z-index:100;right:0;min-width:260px;max-height:360px;overflow:auto;background:var(--glass-bg, #222);padding:10px;border:1px solid var(--glass-border, #555)">' +
            "<input data-cl-i18n-aria-label=\"ui.find-spicychat-tags-d5edf775\" data-cl-i18n-placeholder=\"ui.find-tags\" id=\"spicyTagSearch\" type=\"search\" placeholder=\"Find tags...\" class=\"glass-input\" autocomplete=\"off\" aria-label=\"Find SpicyChat tags\" style=\"width:100%\">" +
            '<div id="spicyTagOptions" style="max-height:260px;overflow:auto"></div>' +
            "<button data-cl-i18n-text=\"ui.clear-tags-9d20d2ba\" id=\"spicyTagClear\" type=\"button\" class=\"glass-btn\">Clear tags</button>" +
            "<div data-cl-i18n-text=\"ui.click-tag-include-exclude-off-include-2ea1bbe1\" class=\"settings-hint\">Click tag: include → exclude → off. Include matches any selected tag.</div>" +
            '</div></div>' +
            "<label data-cl-i18n-text=\"ui.include-nsfw-8c69bc60\" class=\"glass-btn nsfw-toggle\" style=\"display:inline-flex;align-items:center;gap:6px\"><input id=\"spicyNsfw\" type=\"checkbox\">Include NSFW</label>" +
            "<label data-cl-i18n-text=\"ui.hide-hidden-definitions-905120e5\" class=\"glass-btn\" style=\"display:inline-flex;align-items:center;gap:6px\"><input id=\"spicyHideHidden\" type=\"checkbox\">Hide hidden definitions</label>" +
            "<button data-cl-i18n-title=\"ui.refresh\" id=\"spicyRefresh\" type=\"button\" class=\"glass-btn icon-only\" title=\"Refresh\"><i class=\"fa-solid fa-rotate-right\"></i></button>";
    }

    renderView() {
        return '<div class="browse-section" id="spicyBrowseSection">' +
          '<div class="browse-search-bar"><div class="browse-search-input-wrapper">' +
          "<i class=\"fa-solid fa-search\"></i><input data-cl-i18n-placeholder=\"ui.search-spicychat-characters-92c62298\" id=\"spicySearch\" type=\"search\" placeholder=\"Search SpicyChat characters...\" autocomplete=\"off\" maxlength=\"140\">" +
          "<button data-cl-i18n-aria-label=\"ui.search\" id=\"spicySubmit\" class=\"browse-search-submit\" type=\"button\" aria-label=\"Search\"><i class=\"fa-solid fa-arrow-right\"></i></button>" +
          '</div></div>' +
          '<div id="spicyStatus" class="browse-error-banner" role="status" aria-live="polite" style="padding:8px 16px;display:none"></div>' +
          '<div id="spicyGrid" class="browse-grid"></div>' +
          "<div class=\"browse-load-more\" id=\"spicyLoadMore\" style=\"display:none\"><button data-cl-i18n-text=\"ui.load-more\" id=\"spicyMoreBtn\" class=\"glass-btn\" type=\"button\"><i class=\"fa-solid fa-plus\"></i> Load More</button></div>" +
          '</div>';
    }

    renderModals() {
        return "<div data-cl-i18n-aria-label=\"ui.spicychat-character-preview-6c368554\" id=\"spicyCharModal\" class=\"modal-overlay hidden\" role=\"dialog\" aria-modal=\"true\" aria-label=\"SpicyChat character preview\">" +
          '<div class="modal-glass browse-char-modal">' +
          '<div class="modal-header">' +
          "<div class=\"browse-char-header-info\"><img data-cl-i18n-title=\"ui.view-full-size-avatar-40239be5\" data-cl-i18n-aria-label=\"ui.view-full-size-avatar-40239be5\" id=\"spicyCharAvatar\" src=\"/img/ai4.png\" alt=\"\" class=\"browse-char-avatar\" role=\"button\" tabindex=\"0\" title=\"View full-size avatar\" aria-label=\"View full-size avatar\" style=\"cursor:zoom-in\">" +
          "<div><h2 data-cl-i18n-text=\"ui.character-3dbc743c\" id=\"spicyCharName\">Character</h2><p class=\"browse-char-meta\" id=\"spicyCharAuthor\"></p></div></div>" +
          "<div class=\"modal-controls\"><a data-cl-i18n-text=\"ui.open\" id=\"spicyOpenOriginal\" target=\"_blank\" rel=\"noopener noreferrer\" class=\"action-btn secondary\"><i class=\"fa-solid fa-external-link\"></i> Open</a>" +
          "<button data-cl-i18n-text=\"ui.checking\" id=\"spicyImport\" type=\"button\" class=\"action-btn primary\" disabled>Checking...</button>" +
          "<button data-cl-i18n-aria-label=\"ui.close\" id=\"spicyClose\" type=\"button\" class=\"close-btn\" aria-label=\"Close\">&times;</button></div></div>" +
          '<div class="browse-char-body">' +
          '<div class="browse-char-tagline"><div id="spicyCharTagline" class="browse-tagline-text"></div></div>' +
          "<div class=\"browse-char-meta-grid\"><div class=\"browse-char-stats\"><div data-cl-i18n-text=\"ui.messages-462bbae6\" class=\"browse-stat\"><i class=\"fa-solid fa-message\"></i> <span id=\"spicyCharMessages\">0</span> messages</div>" +
          "<div data-cl-i18n-text=\"ui.loading-definition-status-0d2783b4\" class=\"browse-stat\" id=\"spicyCharVisibility\">Loading definition status...</div></div><div id=\"spicyCharTags\" class=\"browse-char-tags\"></div></div>" +
          '<div id="spicyDetailStatus" role="status" aria-live="polite" style="padding:10px 0"></div>' +
          "<div class=\"browse-char-section\"><h3 data-cl-i18n-text=\"smart.field.description\" class=\"browse-section-title\">Description</h3><div id=\"spicyCharDescription\" class=\"scrolling-text\"></div></div>" +
          "<div class=\"browse-char-section\"><h3 data-cl-i18n-text=\"smart.field.scenario\" class=\"browse-section-title\">Scenario</h3><div id=\"spicyCharScenario\" class=\"scrolling-text\"></div></div>" +
          "<div class=\"browse-char-section\"><h3 data-cl-i18n-text=\"ui.first-message\" class=\"browse-section-title\">First Message</h3><div id=\"spicyCharFirstMessage\" class=\"scrolling-text first-message-preview\"></div></div>" +
          "<div class=\"browse-char-section\"><h3 data-cl-i18n-text=\"ui.example-dialogues-37f275ec\" class=\"browse-section-title\">Example Dialogues</h3><div id=\"spicyCharExamples\" class=\"scrolling-text\"></div></div>" +
          '</div></div></div>';
    }

    init() {
        super.init();
        this.buildLocalLibraryLookup();
        const grid = document.getElementById('spicyGrid');
        if (grid) {
            grid.addEventListener('click', e => {
                const card = e.target.closest('.browse-card[data-spicy-id]');
                if (!card) return;
                const hit = this.hits.find(h => h.id === card.dataset.spicyId);
                if (hit) void this.openPreview(hit);
            });
            this.observeImages(grid);
        }
        document.getElementById('spicySubmit')?.addEventListener('click', () => this.newSearch());
        document.getElementById('spicySearch')?.addEventListener('keydown', e => {
            if (e.key === 'Enter') { e.preventDefault(); this.newSearch(); }
        });
        document.getElementById('spicySort')?.addEventListener('change', () => this.newSearch());
        document.getElementById('spicyNsfw')?.addEventListener('change', () => this.newSearch());
        document.getElementById('spicyHideHidden')?.addEventListener('change', e => {
            this.hideHidden = e.target.checked;
            CoreAPI.setSetting?.('spicyHideHiddenDefinitions', this.hideHidden);
            this.newSearch();
        });
        const tagsButton = document.getElementById('spicyTagsSummary');
        if (tagsButton) {
            tagsButton.addEventListener('click', () => {
                document.getElementById('spicyTagsPanel')?.classList.toggle('hidden');
            });
            this._registerDropdownDismiss([{ dropdownId: 'spicyTagsPanel', buttonId: 'spicyTagsSummary' }]);
        }
        document.getElementById('spicyTagSearch')?.addEventListener('input', e => {
            this.tagSearch = e.target.value.trim().toLocaleLowerCase();
            this.renderTagOptions();
        });
        document.getElementById('spicyTagClear')?.addEventListener('click', () => {
            this.tagInclude.clear();
            this.tagExclude.clear();
            this.renderTagOptions();
            this.newSearch();
        });
        document.getElementById('spicyRefresh')?.addEventListener('click', () => this.newSearch());
        document.getElementById('spicyMoreBtn')?.addEventListener('click', () => { void this.loadMore(); });
        this.wirePreview();
    }

    wirePreview() {
        const modal = document.getElementById('spicyCharModal');
        if (modal && !modal.dataset.spicyWired) {
            modal.dataset.spicyWired = '1';
            // Reuse Character Library's full-size image viewer, like CharacterTavern.
            // Only a real selected character avatar can open the viewer (never the placeholder).
            const avatar = modal.querySelector('#spicyCharAvatar');
            const openAvatar = event => {
                event.stopPropagation();
                const source = this.selected?.detail?.avatar || this.selected?.hit?.avatar;
                if (!source) return;
                try {
                    const url = new URL(source);
                    if (url.protocol !== 'https:') return;
                    // SpicyChat CDN thumbnails can include ?class=avatar256x256.
                    // The full-resolution URL omits that resize option.
                    if (url.hostname === 'cdn.nd-api.com') url.searchParams.delete('class');
                    BrowseView.openAvatarViewer(url.href, avatar.src);
                } catch (error) {
                    console.warn('[SpicyChat] Cannot open full-size avatar:', error?.message || error);
                }
            };
            avatar?.addEventListener('click', openAvatar);
            avatar?.addEventListener('keydown', event => {
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    openAvatar(event);
                }
            });
            modal.querySelector('#spicyClose')?.addEventListener('click', () => this.closePreview());
            modal.addEventListener('click', e => { if (e.target === modal) this.closePreview(); });
            modal.querySelector('#spicyImport')?.addEventListener('click', () => { void this.importSelected(); });
        }
    }

    activate(container, options = {}) {
        this.active = true;
        if (options.domRecreated) {
            this.query = '';
            this.sort = 'trending';
            this.nsfw = false;
            this.tagFacets = [];
            this.tagInclude.clear();
            this.tagExclude.clear();
            this.tagSearch = '';
            this.hits = [];
            this.ids.clear();
            this.page = 1;
            this.hasMore = true;
            this.loading = false;
        }
        super.activate(container, options);
        this.buildLocalLibraryLookup();
        const input = document.getElementById('spicySearch');
        if (input) input.value = this.query;
        const sort = document.getElementById('spicySort');
        if (sort) sort.value = this.sort;
        const nsfw = document.getElementById('spicyNsfw');
        if (nsfw) nsfw.checked = this.nsfw;
        const hide = document.getElementById('spicyHideHidden');
        if (hide) hide.checked = this.hideHidden;
        this.renderTagOptions();
        if (!this.hits.length) void this.loadPage(true);
        else {
            this.renderGrid();
        }
    }

    deactivate() {
        this.active = false;
        this.token++;
        this.loading = false;
        this.closePreview();
        super.deactivate();
        this.disconnectImageObserver();
    }

    closePreview() {
        this.detailToken++;
        this.selected = null;
        document.getElementById('spicyCharModal')?.classList.add('hidden');
    }

    canLoadMore() { return this.active && this.hasMore && !this.loading; }
    loadMore() { return this.loadPage(false); }

    newSearch() {
        this.query = document.getElementById('spicySearch')?.value?.trim() || '';
        this.sort = document.getElementById('spicySort')?.value || 'trending';
        this.nsfw = document.getElementById('spicyNsfw')?.checked === true;
        this.hideHidden = document.getElementById('spicyHideHidden')?.checked === true;
        void this.loadPage(true);
    }

    renderTagOptions() {
        const list = document.getElementById('spicyTagOptions');
        const summary = document.getElementById('spicyTagsSummary');
        if (summary) {
            const count = this.tagInclude.size + this.tagExclude.size;
            summary.classList.toggle('has-filters', count > 0);
            summary.textContent = count ? clLocaleText("ui.tags-497aa3b0") + count + ')' : clLocaleText("ui.tags");
        }
        if (!list) return;
        list.replaceChildren();
        // Preserve selected tags even when the current facet page has no matching entries.
        const known = new Map(this.tagFacets.map(t => [t.name, t.count]));
        for (const tag of [...this.tagInclude, ...this.tagExclude]) if (!known.has(tag)) known.set(tag, null);
        const matches = [...known.entries()].filter(([tag]) => tag.toLocaleLowerCase().includes(this.tagSearch))
            .sort(([a], [b]) => {
                const activeA = this.tagInclude.has(a) || this.tagExclude.has(a);
                const activeB = this.tagInclude.has(b) || this.tagExclude.has(b);
                return Number(activeB) - Number(activeA) || a.localeCompare(b);
            });
        if (!matches.length) {
            const empty = document.createElement('div');
            empty.textContent = clLocaleText("ui.no-tags-in-current-results-0edff2d2");
            empty.style.padding = '10px';
            list.appendChild(empty);
        }
        for (const [tag, count] of matches) {
            const state = this.tagInclude.has(tag) ? 'include' : this.tagExclude.has(tag) ? 'exclude' : 'off';
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'glass-btn';
            button.style.cssText = 'width:100%;display:flex;justify-content:space-between;gap:8px;text-align:left;margin:3px 0';
            button.setAttribute('aria-pressed', state !== 'off' ? 'true' : 'false');
            const mark = state === 'include' ? '+ ' : state === 'exclude' ? '− ' : '';
            button.textContent = mark + tag + (count == null ? '' : ' (' + count + ')');
            button.title = state === 'include' ? clLocaleText("ui.included-click-to-exclude-dae6169b") : state === 'exclude' ? clLocaleText("ui.excluded-click-to-clear-7af7db9f") : clLocaleText("ui.click-to-include-3f78c5a8");
            button.addEventListener('click', event => {
                // Updating facets replaces this button before the document click handler runs.
                event.stopPropagation();
                if (state === 'off') { this.tagInclude.add(tag); this.tagExclude.delete(tag); }
                else if (state === 'include') { this.tagInclude.delete(tag); this.tagExclude.add(tag); }
                else { this.tagInclude.delete(tag); this.tagExclude.delete(tag); }
                this.renderTagOptions();
                this.newSearch();
            });
            list.appendChild(button);
        }
    }

    status(text) {
        const el = document.getElementById('spicyStatus');
        if (!el) return;
        el.textContent = text || '';
        el.style.display = text ? 'block' : 'none';
    }

    async loadPage(reset = false) {
        if (!this.active || (!reset && (this.loading || !this.hasMore))) return;
        const token = ++this.token;
        const requestedPage = reset ? 1 : this.page;
        if (reset) {
            this.page = 1;
            this.hits = [];
            this.ids.clear();
            this.hasMore = true;
            document.getElementById('spicyGrid')?.replaceChildren();
        }
        this.loading = true;
        const more = document.getElementById('spicyMoreBtn');
        if (more) more.disabled = true;
        this.status('Loading SpicyChat characters...');
        try {
            const result = await searchSpicyCharacters({
                query: this.query, page: requestedPage, perPage: 24,
                nsfw: this.nsfw, sort: this.sort,
                hideHidden: this.hideHidden,
                includeTags: [...this.tagInclude], excludeTags: [...this.tagExclude],
            });
            if (token !== this.token || !this.active) return;
            this.tagFacets = result.tagFacets || [];
            this.renderTagOptions();
            for (const hit of result.hits) {
                if (!this.nsfw && hit.isNsfw) continue;
                if (this.ids.has(hit.id)) continue;
                this.ids.add(hit.id);
                this.hits.push(hit);
            }
            this.page = requestedPage + 1;
            this.hasMore = requestedPage * result.perPage < result.found && requestedPage < 100 && result.hits.length > 0;
            this.renderGrid();
            this.status(result.found ? 'Found ' + result.found.toLocaleString() + ' SpicyChat characters' +
                (this.hideHidden ? ' with public definitions' : '') : 'No characters found');
        } catch (error) {
            if (token !== this.token || !this.active) return;
            this.status('SpicyChat search error: ' + (error?.message || error));
            console.warn('[SpicyChat] Search failed', error);
        } finally {
            if (token === this.token) {
                this.loading = false;
                if (more) more.disabled = false;
                this.updateLoadMoreVisibility('spicyLoadMore', this.hasMore, this.hits.length > 0);
            }
        }
    }

    renderGrid() {
        const grid = document.getElementById('spicyGrid');
        if (!grid) return;
        const existing = new Set([...grid.querySelectorAll('[data-spicy-id]')].map(node => node.dataset.spicyId));
        const fragment = document.createDocumentFragment();
        for (const hit of this.hits) {
            if (existing.has(hit.id)) continue;
            const card = document.createElement('div');
            card.className = 'browse-card';
            card.dataset.spicyId = hit.id;
            card.dataset.spicyCreator = (hit.creator || '').toLowerCase().trim();
            card.tabIndex = 0;
            card.setAttribute('role', 'button');
            card.setAttribute('aria-label', (clLocaleText("ui.preview") + " ") + hit.name);
            card.addEventListener('keydown', e => {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); void this.openPreview(hit); }
            });
            const imageBox = document.createElement('div');
            imageBox.className = 'browse-card-image';
            const img = document.createElement('img');
            img.src = '/img/ai4.png';
            img.alt = hit.name;
            img.loading = 'lazy';
            if (hit.avatar) img.dataset.src = hit.avatar;
            imageBox.appendChild(img);
            if (hit.isNsfw) {
                const badge = document.createElement('span');
                badge.className = 'browse-nsfw-badge';
                badge.textContent = 'NSFW';
                imageBox.appendChild(badge);
            }
            card.appendChild(imageBox);
            const body = document.createElement('div');
            body.className = 'browse-card-body';
            const name = document.createElement('div');
            name.className = 'browse-card-name';
            name.textContent = hit.name;
            body.appendChild(name);
            const creator = document.createElement('div');
            creator.className = 'browse-card-creator';
            creator.textContent = hit.creator ? '@' + hit.creator : '';
            body.appendChild(creator);
            const tags = document.createElement('div');
            tags.className = 'browse-card-tags';
            for (const tag of hit.tags.slice(0, 3)) {
                const label = document.createElement('span');
                label.className = 'browse-card-tag';
                label.textContent = tag;
                tags.appendChild(label);
            }
            body.appendChild(tags);
            card.appendChild(body);
            const footer = document.createElement('div');
            footer.className = 'browse-card-footer';
            const messages = document.createElement('span');
            messages.className = 'browse-card-stat';
            messages.textContent = Number(hit.messages || 0).toLocaleString() + (" " + clLocaleText("ui.messages-462bbae6"));
            footer.appendChild(messages);
            card.appendChild(footer);
            fragment.appendChild(card);
        }
        grid.appendChild(fragment);
        this.refreshInLibraryBadges();
        this.observeImages(grid);
        this.updateLoadMoreVisibility('spicyLoadMore', this.hasMore, this.hits.length > 0);
    }

    smartCard(selected) {
        const { hit, detail, raw } = selected;
        return onlineCard('spicychat', hit.id, {
            name:hit.name, creator:hit.creator, ...spicyPublicCardFields(raw, detail),
        }, { avatarUrl:detail?.avatar || hit.avatar, allowImport:isSpicyImportable(detail) });
    }

    async openPreview(hit) {
        this.closeDropdowns();
        this.selected = { hit, detail: null };
        const token = ++this.detailToken;
        const modal = document.getElementById('spicyCharModal');
        if (!modal) return;
        window.clAttachBookmarkPreview?.(modal, { provider:'spicychat', id:hit.id, name:hit.name, author:hit.creator });
        attachLocalComparison(modal, 'spicyImport', () => this.smartCard(this.selected || { hit }));
        const set = (id, text) => {
            const node = document.getElementById(id);
            if (node) node.textContent = text || '';
        };
        const avatar = document.getElementById('spicyCharAvatar');
        if (avatar) avatar.src = hit.avatar || '/img/ai4.png';
        set('spicyCharName', hit.name);
        set('spicyCharAuthor', hit.creator ? 'by @' + hit.creator : '');
        set('spicyCharTagline', hit.title || '');
        set('spicyCharMessages', Number(hit.messages || 0).toLocaleString());
        set('spicyCharVisibility', 'Loading public definition...');
        set('spicyCharDescription', '');
        set('spicyCharScenario', '');
        set('spicyCharFirstMessage', '');
        set('spicyCharExamples', '');
        set('spicyDetailStatus', 'Loading character details...');
        const tags = document.getElementById('spicyCharTags');
        if (tags) tags.textContent = hit.tags.join(' · ');
        const open = document.getElementById('spicyOpenOriginal');
        if (open) open.href = hit.url;
        const importBtn = document.getElementById('spicyImport');
        if (importBtn) { importBtn.disabled = true; importBtn.textContent = clLocaleText("ui.checking"); }
        modal.classList.remove('hidden');
        try {
            const raw = await fetchSpicyDetail(hit.id);
            if (token !== this.detailToken) return;
            const detail = parseSpicyDetail(raw, hit);
            this.selected.detail = detail;
            this.selected.raw = raw;
            set('spicyCharVisibility', detail.definitionVisible ? 'Public definition' : 'Definition hidden by creator');
            set('spicyCharTagline', detail.tagline || '');
            set('spicyCharDescription', detail.definitionVisible
                ? (detail.description || detail.personality || 'No description provided')
                : 'The creator did not make the character definition public.');
            set('spicyCharScenario', detail.scenario);
            set('spicyCharFirstMessage', detail.firstMessage);
            set('spicyCharExamples', detail.examples);
            set('spicyDetailStatus', isSpicyImportable(detail)
                ? 'Full public definition available. You can import this character.'
                : 'Import disabled: the complete character definition or greeting is unavailable.');
            if (tags) tags.textContent = detail.tags.join(' · ');
            if (importBtn) {
                importBtn.disabled = !isSpicyImportable(detail);
                importBtn.textContent = isSpicyImportable(detail) ? clLocaleText("ui.import-to-sillytavern-9c56a5a8") : clLocaleText("ui.import-unavailable-9c7ad146");
            }
        } catch (error) {
            if (token !== this.detailToken) return;
            set('spicyCharVisibility', 'Details unavailable');
            set('spicyCharDescription', 'Character details could not be retrieved. The public listing remains available.');
            set('spicyDetailStatus', 'Unable to load details: ' + (error?.message || error));
            if (importBtn) { importBtn.disabled = true; importBtn.textContent = clLocaleText("ui.import-unavailable-9c7ad146"); }
        }
    }

    async importSelected() {
        if (document.getElementById('spicyCharModal')?.hasAttribute?.('data-discovery-preview')) return;
        const selected = this.selected;
        if (!selected?.detail || !isSpicyImportable(selected.detail)) return;
        const btn = document.getElementById('spicyImport');
        if (btn?.disabled) return;
        if (btn) { btn.disabled = true; btn.textContent = clLocaleText("ui.importing-89a91ff8"); }
        try {
            if (!await reviewOnlineImport(this.smartCard(selected))) return;
            if (this.selected !== selected) return;
            const provider = CoreAPI.getProvider('spicychat');
            const result = await provider.importCharacter(selected.detail.id, selected.hit);
            if (!result?.success) throw new Error(result?.error || 'Import failed');
            const mediaUrls = result.embeddedMediaUrls || [];
            const galleryPageUrls = result.galleryPageUrls || [];
            // Original CharacterTavern lifecycle refreshes the live library,
            // builds lookup keys and stamps the badge after successful import.
            await finishBrowseImport({
                view: this,
                summaryArgs: {
                    mediaCharacters: [{
                        name: result.characterName,
                        avatar: result.fileName,
                        avatarUrl: result.avatarUrl,
                        mediaUrls,
                        galleryPageUrls,
                        galleryId: result.galleryId,
                        cardData: result.cardData,
                    }],
                },
                showSummary: (mediaUrls.length > 0 || galleryPageUrls.length > 0)
                    && CoreAPI.getSetting('importMediaAction') !== 'none',
                closePreview: () => { if (this.selected === selected) this.closePreview(); },
                importBtn: this.selected === selected ? btn : null,
                characterName: result.characterName,
                avatarFileName: result.fileName,
                markImported: () => this.refreshInLibraryBadges(),
            });
        } catch (error) {
            CoreAPI.showToast?.((clLocaleText("ui.spicychat-import-failed-259e63ed") + " ") + (error?.message || error), 'error');
        } finally {
            if (btn && this.selected === selected) { btn.disabled = false; btn.textContent = clLocaleText("ui.import-to-sillytavern-9c56a5a8"); }
        }
    }
}

class SpicyChatProvider extends ProviderBase {
    constructor() {
        super();
        this.view = new SpicyChatBrowseView(this);
        this.importingIds = new Set();
        this.api = null;
    }
    get id() { return 'spicychat'; }
    get name() { return 'SpicyChat'; }
    get icon() { return 'fa-solid fa-pepper-hot'; }
    get beta() { return true; }
    get disabledByDefault() { return true; }
    get enableWarning() {
        return 'Experimental SpicyChat provider. Searches public listings and only imports characters whose complete definitions are public. No account login.';
    }
    get browseView() { return this.view; }
    get hasView() { return true; }
    async init(api) { await super.init(api); this.api = api; }
    renderFilterBar() { return this.view.renderFilterBar(); }
    renderView() { return this.view.renderView(); }
    renderModals() { return this.view.renderModals(); }
    activate(container, options = {}) { this.view.activate(container, options); }
    deactivate() { this.view.deactivate(); }
    get supportsImport() { return true; }

    getLinkInfo(char) {
        const info = char?.data?.extensions?.spicychat ?? char?.extensions?.spicychat;
        const id = [info?.id, info?.path].find(safeId);
        return id == null ? null : { providerId: this.id, id: String(id), fullPath: String(id) };
    }

    setLinkInfo(char, linkInfo) {
        if (!linkInfo) {
            if (char.data?.extensions) delete char.data.extensions.spicychat;
            if (char.extensions) delete char.extensions.spicychat;
            return;
        }

        const id = String(linkInfo.id || linkInfo.fullPath || '');
        if (!safeId(id)) throw new Error('Invalid SpicyChat character ID');
        char.data ??= {};
        char.data.extensions ??= { ...char.extensions };
        const previous = char.data.extensions.spicychat || {};
        const fallback = char.data.extensions.cl || {};
        char.data.extensions.spicychat = {
            ...previous,
            id,
            path: id,
            pageName: previous.pageName ?? fallback.pageName ?? linkInfo.pageName ?? '',
            tagline: previous.tagline ?? fallback.tagline ?? linkInfo.tagline ?? '',
            linkedAt: previous.linkedAt ?? new Date().toISOString(),
        };
    }

    getCharacterUrl(linkInfo) {
        const id = linkInfo?.id || linkInfo?.fullPath;
        return safeId(id) ? 'https://spicychat.ai/chatbot/' + encodeURIComponent(id) : null;
    }

    getListingName(hit) { return hit?.name || null; }
    canHandleUrl(url) {
        try {
            const u = new URL(url);
            return u.origin === 'https://spicychat.ai' && /^\/(chatbot|chat)\/[\w-]+\/?$/.test(u.pathname)
                && safeId(u.pathname.split('/')[2]);
        } catch { return false; }
    }
    parseUrl(url) { return this.canHandleUrl(url) ? new URL(url).pathname.split('/')[2] : null; }
    openLinkUI(char) { window.openProviderLinkModal?.(char); }
    get supportsInAppPreview() { return true; }
    async buildPreviewObject(_char, link) {
        if (!safeId(link?.id)) return null;
        const id = String(link.id);
        const raw = await fetchSpicyDetail(id);
        const detail = parseSpicyDetail(raw, { id });
        return { ...detail, id, title: detail.tagline };
    }
    openPreview(hit, { discovery = false } = {}) {
        if (discovery) {
            this.view.injectModals();
            this.view.wirePreview();
            return this.view.openPreview(hit);
        }
        const original = this.view.hits.find(item => item.id === hit?.id);
        if (original) return this.view.openPreview(original);
        return this.view.openPreview(hit);
    }
    async fetchMetadata(id) {
        const raw = await fetchSpicyDetail(id, { refresh: true });
        return { id, name: typeof raw.name === 'string' ? raw.name.trim() : '', tagline: parseSpicyDetail(raw, { id }).tagline };
    }

    async fetchRemoteCard(link) {
        const id = link?.id || link?.fullPath;
        const raw = await fetchSpicyDetail(id, { refresh: true });
        const detail = parseSpicyDetail(raw, { id });
        if (!detail.definitionVisible) return null;

        const card = buildCard(detail);
        // The API does not distinguish omitted or empty fields from an intentional clear.
        const unavailable = new Set([
            'creator_notes', 'character_book', 'nickname', 'group_only_greetings',
            'depth_prompt.prompt', 'depth_prompt.depth', 'depth_prompt.role',
        ]);
        for (const [field, value] of Object.entries(card.data)) {
            if (!value || (Array.isArray(value) && value.length === 0)) unavailable.add(field);
        }
        const name = typeof raw.name === 'string' ? raw.name.trim() : '';
        if (!name) unavailable.add('name');
        if (!detail.definition) unavailable.add('description');
        card._listingName = name;
        card._unavailableFields = unavailable;
        return card;
    }
    async importCharacter(id, hit = {}, options = {}) {
        id = String(id ?? '').trim();
        if (this.importingIds.has(id)) return { success: false, error: 'This SpicyChat card is already being imported' };
        this.importingIds.add(id);
        try {
            options.signal?.throwIfAborted();
            const raw = await fetchSpicyDetail(id, { refresh: true, signal: options.signal });
            const detail = parseSpicyDetail(raw, { id: String(id), ...hit });
            if (!isSpicyImportable(detail)) {
                throw new Error('The creator has not published a complete character definition and greeting');
            }
            const card = buildCard(detail);
            assignGalleryId(card, options, this.api);
            let imageBuffer = null;
            if (detail.avatar) {
                try {
                    const image = await fetchWithProxy(detail.avatar, { signal: options.signal });
                    const mime = image.headers.get('content-type') || '';
                    if (!mime.toLowerCase().startsWith('image/')) throw new Error('Avatar is not an image');
                    const contentLength = Number(image.headers.get('content-length'));
                    if (contentLength > 8 * 1024 * 1024) throw new Error('Avatar too large');
                    imageBuffer = await image.arrayBuffer();
                    if (imageBuffer.byteLength > 8 * 1024 * 1024) throw new Error('Avatar too large');
                } catch (error) {
                    console.warn('[SpicyChat] Avatar unavailable, using placeholder:', error?.message);
                }
            }
            options.signal?.throwIfAborted();
            return await importFromPng({
                provider: this, signal: options.signal,
                characterCard: card, imageBuffer,
                fileName: 'spicy_' + String(id).replace(/[^\w-]/g, '') + '.png',
                characterName: detail.name,
                providerCharId: detail.id,
                fullPath: detail.id,
                avatarUrl: detail.avatar, publicFields:spicyPublicCardFields(raw, detail), api: this.api, beforeWrite: options.beforeWrite, onWriteStart: options.onWriteStart, onCardWritten: options.onCardWritten, operationId: options.operationId, writeTimeout: options.writeTimeout,
            });
        } catch (error) {
            console.error('[SpicyChat] Import error:', error);
            return { success: false, error: error?.message || String(error), status: error?.status, retryAfter: error?.retryAfter };
        } finally {
            this.importingIds.delete(id);
        }
    }
}
export default new SpicyChatProvider();
