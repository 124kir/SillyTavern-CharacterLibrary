import { t as clLocaleText } from '../i18n.js';
import { bindText, t } from '../i18n.js';
import { createDiscoveryAdapters, discoveryAvatar } from './discovery-adapters.js';
import { DiscoverySearch, DISCOVERY_LIMIT, withDiscoveryDeadline } from './discovery-search.js';
import { DiscoveryImportQueue } from './discovery-import-queue.js';
import { createImportJournal, importJobState } from './import-journal.js';
import { FinderView } from './finder-view.js';
import { loadBookmarks, toggleBookmark, getCachedBookmarks } from '../saved-for-later.js';
import { generateSideBySideDiff } from '../card-updates.js';
import { onlineCard, openLocalComparison, publicCardFields } from './smart-import.js';

const WINDOW_SIZE = 24;
const tagsFrom = value => [...new Set(value.split(',').map(tag => tag.trim()).filter(Boolean))];
const keyOf = row => row.provider + ':' + row.id;
const controls = { spicychat:'spicyImport', chartavern:'ctImportBtn', botbooru:'botbooruDownloadBtn' };
const fields = {
    name:"collection.field.name", author:"collection.field.creator", tags:"ui.tags", visibility:"ui.definition-visibility-1907ba50", version:"smart.field.character_version",
    summary:"ui.listing-or-creator-notes-3da6aa6d", definition:"ui.definition-0719f35f", personality:"smart.field.personality", scenario:"smart.field.scenario",
    greeting:"ui.first-message-50a68ffe", alternates:"smart.field.alternate_greetings", examples:"ui.example-dialogue-cdcef46e",
};
const textFields = new Set(['summary','definition','personality','scenario','greeting','alternates','examples']);

function el(tag, text, className) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
}
function button(label, action, disabled = false, focusKey = label) {
    const node = el('button', label, 'action-btn secondary');
    node.type = 'button';
    node.disabled = disabled;
    node.dataset.discoveryFocus = focusKey;
    node.addEventListener('click', action);
    return node;
}
function describeError(message, status) {
    if (status === 429) return t('discovery.error.rate-limit');
    if (status === 401 || status === 403) return t('discovery.error.denied', { status:String(status) });
    if (status >= 400) return t('discovery.error.failed-http', { status:String(status) });
    return message || t('discovery.error.failed');
}

export class DiscoveryView {
    id = 'discovery';
    get name() { return t('ui.universal-discovery'); }
    icon = 'fa-solid fa-compass';
    windows = new Map();
    picks = new Map();
    owned = new Map();
    edited = false;
    savedReady = false;
    savedError = '';
    active = false;

    constructor(providers, api) {
        this.api = api;
        this.sources = createDiscoveryAdapters(providers, api);
        this.byId = new Map(this.sources.map(source => [source.id, source]));
        this.search = new DiscoverySearch(this.sources, { onChange: () => this.paintResults() });
        this.journal = createImportJournal(api);
        this.queue = new DiscoveryImportQueue({
            owner: () => window.getLibraryAnalysisContext?.()?.scope ?? this.importScope ?? null,
            run: (item, onWriteStart, context) => this.import(item, onWriteStart, context),
            onChange: () => { this.paintQueue(); this.paintResults(); this.refreshPreviewImport(); },
        });
        this.updateLibrary = () => { this.indexLibrary(); this.paintResults(); this.refreshPreviewImport(); };
        this.updateLanguage = () => {
            this.localizedControls.forEach(update => update());
            this.paintQueue();
            this.paintResults();
        };
        this.updateBookmarks = () => { this.savedReady = true; this.savedError = ''; this.paintResults(); };
    }

    get browseView() { return this; }
    getSearchModes() { return ['character']; }
    getSearchPlaceholder() { return t("ui.search-selected-catalogs-f384398d"); }
    getSearchModeLabel() { return t('ui.character-3dbc743c'); }
    getSearchInputId() { return 'discoveryQuery'; }
    performSearch(_mode, query) {
        this.panel.querySelector('#discoveryQuery').value = query;
        this.form.requestSubmit();
    }
    refreshInLibraryBadges() { if (this.active) this.updateLibrary(); }
    disconnectImageObserver() {}
    reconnectImageObserver() {}
    closeDropdowns() {}
    renderFilterBar() { return ''; }
    renderView() { return '<div id="discoveryMount" class="browse-section"></div>'; }

    activate(container) {
        if (this.active && this.panel?.isConnected) return;
        this.active = true;
        if (!this.panel) this.build();
        container.querySelector('#discoveryMount').append(this.panel);
        document.addEventListener('cl:languagechange', this.updateLanguage);
        document.addEventListener('cl-characters-loaded', this.updateLibrary);
        window.addEventListener('cl-bookmarks-changed', this.updateBookmarks);
        this.indexLibrary();
        this.updateLanguage();
        void this.readBookmarks();
        void this.restoreImports();
    }

    deactivate() {
        this.active = false;
        this.search.cancel();
        this.finder?.engine.cancel();
        this.queue.pause();
        this.closePreview();
        this.compareController?.abort();
        if (this.compareDialog?.open) this.compareDialog.close();
        clearTimeout(this.wake);
        document.removeEventListener('cl:languagechange', this.updateLanguage);
        document.removeEventListener('cl-characters-loaded', this.updateLibrary);
        this.localCompareController?.abort();
        window.removeEventListener('cl-bookmarks-changed', this.updateBookmarks);
    }

    async readBookmarks() {
        try { await loadBookmarks(); this.updateBookmarks(); }
        catch (error) {
            this.savedReady = false;
            this.savedError = error.message;
            this.paintResults();
        }
    }

    build() {
        this.panel = el('section', null, 'cl-discovery');
        this.panel.innerHTML = `
            <header class="cl-discovery-heading"><h2 data-cl-i18n-text="ui.universal-discovery">Universal Discovery</h2>
            <p data-cl-i18n-text="ui.search-public-catalogs-your-library-stays-on">Search public catalogs. Your library stays on this device.</p>
            <div><button data-cl-i18n-text="ui.ai-character-finder" type="button" class="action-btn secondary" data-finder-toggle aria-expanded="false" aria-controls="characterFinder">AI Character Finder</button></div></header>
            <form class="cl-discovery-form">
                <div class="cl-discovery-query">
                    <label data-cl-i18n-text="ui.search-characters-2" class="cl-discovery-field">Search characters
                        <input data-cl-i18n-placeholder="ui.name-theme-or-keyword" class="glass-input" id="discoveryQuery" name="query" type="search" maxlength="140" autocomplete="off" placeholder="Name, theme or keyword">
                    </label>
                    <button data-cl-i18n-text="ui.search" type="submit" class="action-btn primary">Search</button>
                    <button data-cl-i18n-text="ui.cancel" type="button" class="action-btn secondary" data-cancel-search>Cancel</button>
                </div>
                <fieldset class="cl-discovery-sources"><legend data-cl-i18n-text="ui.catalogs">Catalogs</legend></fieldset>
                <details class="cl-discovery-filters">
                    <summary data-cl-i18n-text="ui.filters-and-sorting">Filters and sorting</summary>
                    <div class="cl-discovery-common">
                        <label data-cl-i18n-text="ui.tags-comma-separated" class="cl-discovery-field">Tags, comma separated
                            <input class="glass-input" name="tags" maxlength="320">
                        </label>
                        <label data-cl-i18n-text="ui.author-name-loaded-results" class="cl-discovery-field">Author name (loaded results)
                            <input class="glass-input" name="author" maxlength="100">
                        </label>
                        <label data-cl-i18n-text="ui.hide-exact-library-matches"><input name="hideOwned" type="checkbox"> Hide exact library matches</label>
                        <label data-cl-i18n-text="ui.allow-mature-listings-where-supported"><input name="mature" type="checkbox"> Allow mature listings where supported</label>
                        <label data-cl-i18n-text="ui.require-a-public-definition"><input name="publicOnly" type="checkbox"> Require a public definition</label>
                    </div>
                    <div class="cl-discovery-source-filters"></div>
                </details>
            </form>
            <p class="cl-discovery-note" role="status"></p>
            <div class="cl-discovery-compare-bar"></div>
            <div class="cl-discovery-results"></div>
            <details class="cl-discovery-queue" id="discoveryImportQueue" open>
                <summary data-cl-i18n-text="ui.import-queue">Import queue <span data-queue-count></span></summary>
                <p data-cl-i18n-text="ui.jobs-run-in-order-in-this-tab">Jobs run in order in this tab. Leaving Discovery pauses remaining jobs.</p>
                <div class="cl-discovery-actions" data-queue-actions></div><ol data-queue-jobs></ol>
                <p data-queue-status aria-live="polite"></p>
            </details>`;
        this.form = this.panel.querySelector('form');
        this.finder = new FinderView(this);
        this.form.before(this.finder.mount);
        this.note = this.panel.querySelector('.cl-discovery-note');
        this.results = this.panel.querySelector('.cl-discovery-results');
        this.compareBar = this.panel.querySelector('.cl-discovery-compare-bar');
        this.queueEl = this.panel.querySelector('.cl-discovery-queue');
        this.localizedControls = [];
        this.sourceControls();
        this.form.addEventListener('submit', event => { event.preventDefault(); this.submit(); });
        this.form.addEventListener('input', event => {
            if (['author','hideOwned'].includes(event.target.name)) this.windows.clear();
            else {
                if (this.edited) return;
                this.edited = this.search.states.size > 0;
                if (this.edited) this.search.cancel({ notify:false });
            }
            this.paintResults();
        });
        this.panel.querySelector('[data-cancel-search]').onclick = () => this.search.cancel();
    }

    sourceControls() {
        const disabled = this.api.getSetting('disabledProviders') || [];
        for (const source of this.sources) {
            const label = el('label');
            const choice = el('input');
            choice.name = 'source';
            choice.type = 'checkbox';
            choice.value = source.id;
            choice.checked = !disabled.includes(source.id);
            label.append(choice, ' ' + source.name);
            if (source.provider.beta) label.append(' ', bindText(el('span'), 'finder.experimental'));
            this.form.querySelector('.cl-discovery-sources').append(label);
            const section = el('fieldset', null, 'cl-discovery-source-filter');
            const tagsHelp = el('small');
            this.localizedControls.push(() => { tagsHelp.textContent = t("ui.tags-2") + source.tagsHelp + '.'; });
            section.append(el('legend', source.name), tagsHelp);
            if (!source.globalMature) section.append(bindText(el('small'), "ui.public-search-is-sfw-only"));
            if (!source.publicFilter) section.append(bindText(el('small'), "ui.no-public-definition-search-filter"));
            const sort = el('select', null, 'glass-select');
            sort.name = source.id + '-sort';
            for (const key of Object.keys(source.sorts)) {
                const option = el('option');
                option.value = key;
                this.localizedControls.push(() => { option.textContent = source.sorts[key]; });
                sort.append(option);
            }
            const sortLabel = el('label', null, 'cl-discovery-field');
            sortLabel.append(bindText(el('span'), "ui.sort"), sort);
            section.append(sortLabel);
            for (const key of Object.keys(source.options)) {
                const input = el('input');
                input.name = source.id + '-' + key;
                input.type = key === 'minimumTokens' ? 'number' : key === 'excludeTags' ? 'text' : 'checkbox';
                if (input.type !== 'checkbox') input.className = 'glass-input';
                input.min = '1';
                input.max = '100000';
                input.maxLength = 320;
                const checkbox = input.type === 'checkbox';
                const field = el('label', null, checkbox ? null : 'cl-discovery-field');
                const caption = document.createTextNode('');
                this.localizedControls.push(() => { caption.data = (checkbox ? ' ' : '') + source.options[key]; });
                if (checkbox) field.append(input, caption);
                else field.append(caption, input);
                section.append(field);
            }
            this.panel.querySelector('.cl-discovery-source-filters').append(section);
        }
    }

    submit() {
        const data = new FormData(this.form);
        const chosen = data.getAll('source');
        const filters = {};
        const sources = [];
        const tags = tagsFrom(data.get('tags'));
        const publicOnly = data.has('publicOnly');
        const mature = data.has('mature');
        const invalid = tags => tags.length > 12 || tags.some(tag => tag.length > 80 || /^-/.test(tag));
        this.notice = null;
        this.skipped = [];
        this.matureLimited = false;
        if (invalid(tags)) {
            this.notice = { key: "ui.enter-up-to-12-tags-of-ec898c3f" };
            return this.paintResults();
        }
        for (const id of chosen) {
            const source = this.byId.get(id);
            if (publicOnly && !source.publicFilter) {
                this.skipped.push(source.name);
                continue;
            }
            const excludeTags = tagsFrom(data.get(id + '-excludeTags') || '');
            if (invalid(excludeTags) || excludeTags.some(tag => tags.includes(tag))) {
                this.notice = { key: "ui.check-excluded-tags-for-use-up-8f780670", values: { p0: source.name } };
                return this.paintResults();
            }
            filters[id] = {
                tags, excludeTags, mature: mature && source.globalMature, publicOnly,
                sort: data.get(id + '-sort'),
                minimumTokens: Number(data.get(id + '-minimumTokens')) || undefined,
                hasLorebook: data.has(id + '-hasLorebook') || undefined,
                isOC: data.has(id + '-isOC') || undefined,
                hideAi: data.has(id + '-hideAi') || undefined,
            };
            sources.push(id);
        }
        this.matureLimited = mature && sources.includes('botbooru');
        this.edited = false;
        this.windows.clear();
        this.indexLibrary();
        if (!chosen.length) this.notice = { key: "ui.select-at-least-one-catalog" };
        this.search.search({ sources, query: data.get('query').trim(), filters });
    }

    indexLibrary() {
        if (globalThis.ProviderRegistry?.probeLibrarySource) return;
        for (const source of this.sources) {
            const ids = new Set();
            for (const char of this.api.getAllCharacters()) {
                const link = source.provider.getLinkInfo(char);
                if (!link) continue;
                const id = source.linkKey(link);
                if (id != null) ids.add(String(id));
            }
            this.owned.set(source.id, ids);
        }
    }

    isOwned(item) {
        const source = globalThis.ProviderRegistry?.probeLibrarySource?.(item.provider, item.provider === 'chartavern' ? { fullPath: item.id } : { id: item.id });
        return source ? source.state === 'confirmed' : this.owned.get(item.provider)?.has(item.id);
    }

    paintResults() {
        if (!this.active || !this.results) return;
        const focused = this.panel.contains(document.activeElement) ? document.activeElement.dataset.discoveryFocus : null;
        const states = this.search.snapshot();
        this.panel.querySelector('[data-cancel-search]').disabled = !states.some(s => ['loading','queued'].includes(s.status));
        const messages = [this.notice && t(this.notice.key, this.notice.values), this.edited ? t("ui.search-again-to-apply-your-changes-50a0effa") : ''];
        if (this.skipped?.length) messages.push(t("ui.skipped-cannot-search-by-public-definition-0b06990b", { p0: this.skipped.join(", ") }));
        if (this.matureLimited) messages.push(t("ui.botbooru-remains-sfw-in-public-search-e2e1e219"));
        if (!states.length && !messages.some(Boolean)) messages.push(t("ui.select-catalogs-and-press-search-2e7540c3"));
        if (this.savedError) messages.push(t("ui.saved-for-later-is-unavailable-use-cfb0afc4"));
        this.note.textContent = messages.filter(Boolean).join(' ');
        const author = this.form.elements.author.value.trim().toLocaleLowerCase();
        const hide = this.form.elements.hideOwned.checked;
        const bookmarks = new Set(getCachedBookmarks().map(keyOf));
        const groups = document.createDocumentFragment();
        if (this.savedError) groups.append(button(t("ui.retry-saved-list"), () => this.readBookmarks()));
        for (const state of states) groups.append(this.group(state, { author, hide, bookmarks }));
        this.results.replaceChildren(groups);
        this.finder?.paintResults(bookmarks);
        this.paintCompareBar();
        this.scheduleWake();
        if (focused && !this.panel.contains(document.activeElement)) this.restoreFocus(focused);
    }

    group(state, { author, hide, bookmarks }) {
        const source = this.byId.get(state.id);
        const group = el('section', null, 'cl-discovery-group');
        group.dataset.source = source.id;
        const header = el('div', null, 'cl-discovery-group-header');
        header.append(el('h3', source.name));
        const items = state.items.filter(item => (!hide || !this.isOwned(item)) && (!author || item.author.toLocaleLowerCase().includes(author)));
        const index = Math.min(this.windows.get(source.id) || 0, Math.max(0, Math.ceil(items.length / WINDOW_SIZE) - 1));
        const start = index * WINDOW_SIZE;
        const end = Math.min(start + WINDOW_SIZE, items.length);
        const count = items.length ? t("ui.of-shown-loaded-b5c769ec", { p0: start + 1, p1: end, p2: items.length, p3: state.items.length }) : t("ui.loaded-f4c4ba7f", { p0: state.items.length });
        header.append(el('span', count, 'cl-discovery-count'));
        group.append(header);
        let status = { loading:t("ui.searching-aca9c73a"), queued:t("ui.waiting-to-search-91726b02"), cancelled:t("ui.search-cancelled-4c9e23e0") }[state.status] || '';
        if (state.status === 'error') {
            status = describeError(state.error, state.statusCode);
            if (state.retryAt > Date.now()) status += t("ui.retry-after-16c15bb0", { p0: new Date(state.retryAt).toLocaleTimeString(document.documentElement.lang) });
        } else if (!status && !state.items.length) status = t("ui.no-results-5428b36d");
        else if (!status && !items.length) status = t("ui.no-loaded-results-match-the-local-10c50fb9");
        if (state.capped) status += ' ' + t("ui.search-limit-reached-up-to-results-01c4b8d3", { p0: DISCOVERY_LIMIT });
        if (status) {
            const line = el('p', status.trim(), 'cl-discovery-source-status');
            line.setAttribute('role', 'status');
            group.append(line);
        }
        const grid = el('div', null, 'cl-discovery-grid');
        for (const item of items.slice(start, end)) grid.append(this.card(item, source, bookmarks.has(keyOf(item))));
        group.append(grid);
        const pagination = el('div', null, 'cl-discovery-actions');
        if (index > 0) pagination.append(button(t("ui.previous-loaded"), () => this.showWindow(source.id, index - 1), false, source.id + '-prev'));
        if (end < items.length) pagination.append(button(t("ui.next-loaded"), () => this.showWindow(source.id, index + 1), false, source.id + '-next'));
        if (state.status === 'error' && !this.edited) pagination.append(button(t("ui.retry-source"), () => this.search.retry(source.id), state.retryAt > Date.now(), source.id + '-retry'));
        if (state.hasMore && state.status === 'ready' && !this.edited) pagination.append(button(t("ui.load-next-page"), () => {
            if (end === items.length && end > 0 && end % WINDOW_SIZE === 0) this.windows.set(source.id, index + 1);
            this.search.loadMore(source.id);
        }, false, source.id + '-more'));
        group.append(pagination);
        return group;
    }

    showWindow(id, index) {
        this.windows.set(id, index);
        this.paintResults();
    }

    restoreFocus(key) {
        const root = this.finder && !this.finder.mount.hidden ? this.finder.mount : this.panel;
        root.querySelector('[data-discovery-focus="' + CSS.escape(key) + '"]:not(:disabled)')?.focus({ preventScroll: true });
    }

    card(item, source, saved) {
        const card = el('article', null, 'cl-discovery-card');
        card.dataset.result = item.id;
        const key = keyOf(item);
        const owned = this.isOwned(item);
        card.append(el('h4', item.name || t("ui.unnamed-character")));
        card.append(el('p', item.author ? (clLocaleText("ui.by-0d5228c8") + " ") + item.author : t("ui.author-unknown"), 'cl-discovery-author'));
        const possible = item.author && source.provider.browseView?.isCharPossibleMatch(item.name, item.author);
        const badge = owned ? t("ui.in-library") : possible ? t("smart.match.possible") : '';
        const definition = item.publicDefinition === true ? t("ui.public-definition") : item.publicDefinition === false ? t("ui.hidden-definition") : t("ui.definition-status-unknown");
        card.append(el('p', [badge, saved ? t('ui.saved') : '', definition].filter(Boolean).join(' · '), 'cl-discovery-badges'));
        if (item.intro) card.append(el('p', String(item.intro).slice(0, 220), 'cl-discovery-intro'));
        if (item.tags?.length) card.append(el('p', item.tags.slice(0, 6).join(' · '), 'cl-discovery-tags'));
        const actions = el('div', null, 'cl-discovery-actions');
        actions.append(button(t("ui.preview"), () => this.preview(item), !source.canPreview, key + '-preview'));
        const bookmark = button(saved ? t("ui.saved") : t("ui.save-2"), async () => {
            bookmark.disabled = true;
            try { await toggleBookmark(item, !saved); }
            catch (error) { this.api.showToast(error.message, 'error'); }
            finally { bookmark.disabled = !this.savedReady; this.restoreFocus(key + '-save'); }
        }, !this.savedReady, key + '-save');
        bookmark.setAttribute('aria-pressed', String(saved));
        bookmark.setAttribute('aria-label', saved ? t("ui.remove-from-saved-for-later") : t("ui.save-for-later"));
        actions.append(bookmark);
        const pick = this.picks.get(item.provider);
        const selected = pick && keyOf(pick) === key;
        const compare = button(selected ? t("ui.selected") : t("ui.compare-2"), () => this.selectComparison(item), false, key + '-compare');
        compare.setAttribute('aria-pressed', String(!!selected));
        actions.append(compare, button(t("ui.compare-with-local"), event => this.compareLocal(item, event.currentTarget),
            false, key + '-compare-local'));
        const queued = this.queue.jobs.some(job => job.key === key);
        actions.append(button(queued ? t("ui.in-queue") : t("ui.queue-import"), () => this.addToQueue(item),
            owned || queued || !source.canImport || item.importable === false, key + '-queue'));
        card.append(actions);
        return card;
    }

    async cancelImports() {
        const queued = this.queue.jobs.filter(job => job.state === 'queued');
        this.queue.cancelRemaining();
        try {
            for (const job of queued) await this.journal.cancelWaiting(job.owner, job.id);
        } catch {
            this.queueError = t('discovery.journal.unavailable');
            this.paintQueue();
        }
    }

    async restoreImports() {
        try {
            const state = await this.journal.read();
            if (!this.active) return;
            this.importScope = state.scope;
            this.queue.jobs = this.queue.jobs.filter(job => job.owner === state.scope);
            for (const entry of [...state.jobs].reverse().sort((a,b) => Number(a.phase === 'completed') - Number(b.phase === 'completed'))) {
                const source = this.byId.get(entry.provider);
                if (!source || ['media-completed','skipped','updated','linked','cancelled'].includes(entry.phase)) continue;
                this.queue.add({ provider:entry.provider, id:entry.source, name:entry.source, raw:{} },
                    { id:entry.id, owner:state.scope, state:importJobState(entry.phase) });
            }
            this.queueError = state.recovered ? t('discovery.journal.recovered') : '';
        } catch {
            this.queueError = t('discovery.journal.unavailable');
        }
        this.paintQueue();
        this.paintResults();
    }

    async addToQueue(item) {
        try {
            if (this.queue.jobs.length >= 50) throw new Error('Queue full');
            const state = await this.journal.read(this.importScope);
            this.importScope = state.scope;
            const entry = await this.journal.enqueue(state.scope, item);
            if (!this.queue.add(item, { id:entry.id, owner:state.scope,
                state:entry.phase === 'waiting' || entry.phase === 'cancelled' ? 'queued' : importJobState(entry.phase) })) {
                this.api.showToast(t('ui.the-queue-is-full-or-already-contains'), 'warning');
            }
        } catch {
            this.api.showToast(t('discovery.journal.unavailable'), 'warning');
        }
    }

    sourceProbe(item) {
        const link = item.provider === 'chartavern' ? { fullPath:item.id } : { id:item.id };
        return globalThis.ProviderRegistry?.probeLibrarySource?.(item.provider, link);
    }

    async verifyImport(item, entry, owner) {
        const source = this.sourceProbe(item);
        if (!source || source.conflicts.length || source.matches.length !== 1) return null;
        const avatar = source.matches[0].avatar;
        if (entry.avatar && avatar !== entry.avatar) return null;
        const response = await this.api.apiRequest('/plugins/cl-helper/library-import-proof', 'POST',
            { scope:owner, operation:entry.id, avatar });
        if (!response?.ok) return null;
        const proof = await response.json();
        if (!proof.matches) return null;
        return { avatar, revision:proof.revision };
    }

    async reconcileImport(job) {
        if (job.busy) return;
        job.busy = true;
        this.paintQueue();
        try {
            const { jobs } = await this.journal.read(job.owner);
            const entry = jobs.find(row => row.id === job.id);
            if (!entry || !['writing','written','completed','media','partial'].includes(entry.phase)) {
                throw new Error('This write cannot be reconciled automatically');
            }
            await this.api.refreshCharacters(true);
            const proof = await this.verifyImport(job.item, entry, job.owner);
            if (!proof) throw new Error('Could not confirm the saved card');
            if (['writing','written'].includes(entry.phase)) {
                await this.journal.reconcile(job.owner, job.id, entry.attempt, entry.phase, proof.revision, proof.avatar);
            }
            job.state = ['media','partial'].includes(entry.phase) ? 'partial' : 'imported';
            job.message = '';
        } catch {
            job.message = t('discovery.journal.unconfirmed');
        } finally {
            job.busy = false;
            this.paintQueue();
        }
    }

    async downloadImportMedia(job) {
        if (job.busy) return;
        job.busy = true;
        this.paintQueue();
        try {
            const locks = globalThis.navigator?.locks;
            if (!locks) throw new Error('Media lock unavailable');
            await locks.request('character-library:import-media:' + job.owner, { ifAvailable:true }, async lock => {
                if (!lock) throw new Error('Media download already running');
                const { jobs } = await this.journal.read(job.owner);
                const entry = jobs.find(row => row.id === job.id);
                if (!entry || !['completed','media','partial'].includes(entry.phase)) throw new Error('Import media unavailable');
                await this.api.refreshCharacters(true);
                const proof = await this.verifyImport(job.item, entry, job.owner);
                if (!proof || proof.revision !== entry.revision) throw new Error('Saved card changed');
                const char = this.api.getAllCharacters().find(candidate => candidate.avatar === proof.avatar);
                if (!char) throw new Error('Confirmed card unavailable');
                if (entry.phase === 'completed' && job.mediaDone) return;
                await this.journal.media(job.owner, job.id, entry.attempt, 'media');
                const controller = new AbortController();
                job.mediaController = controller;
                job.state = 'partial';
                job.message = t('discovery.journal.media-running');
                this.paintQueue();
                const result = await this.api.downloadCharacterMedia(char, this.api.getGalleryFolderName(char), {
                    phases:['embedded','providerGallery','extGallery'], lorebookUrls:[],
                    signal:controller.signal,
                });
                const done = result && !result.aborted && !result.incomplete && !result.totals?.errors;
                await this.journal.media(job.owner, job.id, entry.attempt, done ? 'media-completed' : 'partial');
                job.state = done ? 'imported' : 'partial';
                job.mediaDone = !!done;
                job.message = done ? t('discovery.journal.media-done') : t('discovery.journal.media-partial');
            });
        } catch {
            job.message = t('discovery.journal.media-partial');
        } finally {
            job.mediaController = null;
            job.busy = false;
            this.paintQueue();
        }
    }

    selectComparison(item) {
        const current = this.picks.get(item.provider);
        if (current && keyOf(current) === keyOf(item)) this.picks.delete(item.provider);
        else if (this.picks.has(item.provider) || this.picks.size < 2) this.picks.set(item.provider, item);
        else this.api.showToast(t("ui.remove-a-selection-to-compare-a-different"), 'info');
        this.paintResults();
    }

    paintCompareBar() {
        const bar = this.compareBar;
        bar.replaceChildren(el('span', t('discovery.queue.compare')));
        for (const item of this.picks.values()) {
            bar.append(button(this.byId.get(item.provider).name + ': ' + item.name + ' ×', () => this.selectComparison(item), false, keyOf(item) + '-remove'));
        }
        if (this.picks.size) bar.append(button(t("ui.compare-selected"), () => this.compare(), this.picks.size !== 2));
        if (this.queue.jobs.length) bar.append(button(clLocaleText("ui.import-queue-914e4c3b") + this.queue.jobs.length + ')', () => {
            this.queueEl.open = true;
            const summary = this.queueEl.querySelector('summary');
            summary.focus();
            summary.scrollIntoView({ block:'center' });
        }));
    }

    async compare() {
        const picks = [...this.picks.values()];
        if (picks.length !== 2 || this.compareDialog?.open) return;
        const dialog = this.compareDialog ??= el('dialog', null, 'cl-discovery-dialog');
        document.body.append(dialog);
        const close = button(t("ui.close"), () => dialog.close());
        const content = el('div', null, 'cl-discovery-diff');
        const heading = el('h2', t("ui.compare-public-cards"));
        heading.id = 'discoveryCompareHeading';
        dialog.setAttribute('aria-labelledby', heading.id);
        const title = el('header', null, 'cl-discovery-group-header');
        title.append(heading, close);
        dialog.replaceChildren(title, content);
        const controller = new AbortController();
        this.compareController = controller;
        dialog.addEventListener('close', () => controller.abort(), { once: true });
        dialog.showModal();
        content.append(el('p', t("ui.loading-public-details")));
        const results = await Promise.allSettled(picks.map(item => {
            const request = new AbortController();
            const abort = () => request.abort();
            controller.signal.addEventListener('abort', abort, { once:true });
            return withDiscoveryDeadline(request, 15000, signal => this.byId.get(item.provider).details(item, signal))
                .finally(() => controller.signal.removeEventListener('abort', abort));
        }));
        if (controller.signal.aborted || !dialog.open) return;
        this.paintComparison(content, picks, results);
    }

    paintComparison(content, picks, results) {
        const publicFields = results.map((result, index) => result.status === 'fulfilled'
            ? result.value.fields : { name:picks[index].name, author:picks[index].author || undefined, tags:picks[index].tags });
        content.replaceChildren();
        const headers = el('div', null, 'cl-discovery-diff-cols');
        for (const [i, item] of picks.entries()) {
            const col = el('div');
            col.append(el('strong', this.byId.get(item.provider).name), el('p', item.name));
            if (results[i].status === 'rejected') col.append(el('p', (clLocaleText("ui.public-details-unavailable-00e32b14") + " ") + describeError(results[i].reason.message, results[i].reason.status)));
            headers.append(col);
        }
        content.append(headers);
        for (const [field, label] of Object.entries(fields)) {
            const [left, right] = publicFields.map(values => values[field]);
            const display = [left, right].map(value => Array.isArray(value) ? value.join(field === 'tags' ? ', ' : '\n\n') : value);
            const unknown = left === undefined || right === undefined;
            const same = JSON.stringify(left) === JSON.stringify(right);
            const comparison = unknown ? t("ui.unknown-on-one-or-both-sides-077385dd") : same ? t("ui.same") : t("ui.different-8db94ed3");
            const section = el('section', null, 'cl-discovery-diff-row');
            section.append(el('h3', t(label) + ' · ' + comparison));
            const columns = el('div', null, 'cl-discovery-diff-cols');
            const diff = !unknown && !same && textFields.has(field) && display.every(value => value.length <= 2000)
                ? generateSideBySideDiff(display[0], display[1]) : null;
            for (const [i, value] of display.entries()) {
                const col = el('div');
                if (textFields.has(field) && value !== undefined) col.append(el('small', clLocaleText("ui.characters-b7c3cf1e", { p0: (value.length.toLocaleString()) })));
                const body = el('div', value === undefined ? t("ui.unknown") : value || clLocaleText("ui.absent"), 'cl-discovery-field-value');
                if (diff && value) body.innerHTML = i ? diff.remoteHtml : diff.localHtml;
                col.append(body);
                columns.append(col);
            }
            section.append(columns);
            content.append(section);
        }
    }

    smartCard(item, data, avatarUrl, metadata, complete = false) {
        return onlineCard(item.provider, item.id, publicCardFields(data, {
            name:item.name, creator:item.author || undefined, tags:item.tags,
        }, { complete }), { avatarUrl:avatarUrl || discoveryAvatar(item), metadata, allowImport:item.importable !== false });
    }

    async compareLocal(item, button) {
        if (this.localCompareController) return;
        const controller = new AbortController();
        this.localCompareController = controller;
        button.disabled = true;
        try {
            let result;
            try {
                result = await withDiscoveryDeadline(controller, 15000,
                    signal => this.byId.get(item.provider).details(item, signal));
            } catch (error) {
                if (!this.active || error.name === 'AbortError') return;
                this.api.showToast(describeError(error.message, error.status), 'warning');
            }
            if (this.active) await openLocalComparison(this.smartCard(item, result?.comparisonFields, undefined, undefined, result?.complete));
        } finally {
            this.localCompareController = null;
            button.disabled = false;
            this.restoreFocus(keyOf(item) + '-compare-local');
        }
    }

    preview(item) {
        const source = this.byId.get(item.provider);
        const view = source.provider.browseView;
        if (!view) return;
        this.closePreview();
        view.injectModals();
        view.buildLocalLibraryLookup();
        const modal = document.getElementById(view.previewModalId);
        if (!modal) return;
        modal.dataset.discoveryPreview = '';
        const original = modal.querySelector('#' + controls[item.provider]);
        const add = button(t("ui.queue-import"), () => this.addToQueue(item));
        add.classList.add('cl-discovery-preview-action');
        original?.before(add);
        const observer = new MutationObserver(() => {
            if (modal.classList.contains('hidden')) this.finishPreview();
        });
        observer.observe(modal, { attributes:true, attributeFilter:['class'] });
        this.previewState = { item, modal, view, add, observer, focus:keyOf(item) + '-preview' };
        this.refreshPreviewImport();
        Promise.resolve(source.provider.openPreview(item.raw, { discovery: true })).catch(error => {
            this.api.showToast(error.message, 'error');
            this.closePreview();
        });
        modal.querySelector('.close-btn')?.focus({ preventScroll:true });
    }

    refreshPreviewImport() {
        if (!this.previewState) return;
        const { item, add } = this.previewState;
        const owned = this.isOwned(item);
        const queued = this.queue.jobs.some(job => job.key === keyOf(item));
        add.disabled = owned || queued || item.importable === false;
        add.textContent = owned ? t("ui.in-library") : queued ? t("ui.in-queue") : t("ui.queue-import");
    }

    finishPreview() {
        const state = this.previewState;
        if (!state) return;
        this.previewState = null;
        state.observer.disconnect();
        state.add.remove();
        delete state.modal.dataset.discoveryPreview;
        if (this.active) this.restoreFocus(state.focus);
    }

    closePreview() {
        this.previewState?.view.closePreview();
        this.finishPreview();
    }

    paintQueue() {
        if (!this.active || !this.queueEl) return;
        const focused = this.queueEl.contains(document.activeElement) ? document.activeElement.dataset.discoveryFocus : null;
        const queue = this.queue;
        const remaining = queue.jobs.some(job => job.state === 'queued');
        bindText(this.queueEl.querySelector('[data-queue-count]'), 'discovery.queue.count', { count:queue.jobs.length });
        this.queueEl.querySelector('[data-queue-actions]').replaceChildren(
            button(queue.paused ? t('discovery.queue.resume') : t('discovery.queue.start'), () => queue.start(), (!queue.paused && queue.running) || !remaining, 'queue-start'),
            button(t('discovery.queue.pause'), () => queue.pause(), !queue.running || queue.paused),
            button(t('discovery.queue.cancel'), () => this.cancelImports(), !remaining && !queue.running),
            button(t('discovery.queue.clear'), () => queue.clearFinished(), !queue.jobs.some(job => ['failed','imported','linked','updated','skipped','cancelled'].includes(job.state))),
        );
        const list = this.queueEl.querySelector('[data-queue-jobs]');
        list.replaceChildren(...queue.jobs.map(job => {
            const line = el('li');
            line.dataset.state = job.state;
            line.append(el('strong', job.item.name), el('span', this.byId.get(job.item.provider).name + ' · ' +
                t('discovery.job.' + job.state)));
            if (job.message) line.append(el('span', job.message));
            if (job.state === 'uncertain') {
                line.append(button(t('discovery.journal.verify'), () => this.reconcileImport(job), job.busy, job.key + '-verify'));
            }
            if ((job.state === 'imported' || job.state === 'partial') && !job.mediaDone) {
                line.append(button(t(job.state === 'partial' ? 'discovery.journal.media-resume' : 'discovery.journal.media-start'),
                    () => this.downloadImportMedia(job), job.busy, job.key + '-media'));
            }
            if (job.mediaController) {
                line.append(button(t('discovery.queue.cancel'), () => job.mediaController?.abort(), false, job.key + '-media-cancel'));
            }
            if (job.state === 'failed') {
                const wait = (job.retryAt || 0) > Date.now();
                line.append(button(wait ? (clLocaleText("ui.retry-after-eb02d4f5") + " ") + new Date(job.retryAt).toLocaleTimeString() : t('discovery.queue.retry'), () => queue.retry(job), wait, job.key + '-retry'));
            }
            return line;
        }));
        this.queueEl.querySelector('[data-queue-status]').textContent = queue.running
            ? (queue.paused ? t('discovery.queue.paused') : t('discovery.queue.running')) : this.queueError || '';
        if (focused && !this.panel.contains(document.activeElement)) this.restoreFocus(focused);
        this.scheduleWake();
    }

    scheduleWake() {
        clearTimeout(this.wake);
        const now = Date.now();
        const times = [...this.search.states.values(), ...this.queue.jobs].map(item => item.retryAt).filter(at => at > now);
        if (times.length) this.wake = setTimeout(() => { this.paintResults(); this.paintQueue(); },
            Math.min(2147483647, Math.min(...times) - now + 20));
    }

    async import(item, onWriteStart, { signal, job } = {}) {
        const owner = job.owner;
        const initial = await this.journal.begin(owner, job.id);
        let phase = initial.phase;
        let avatar;
        let decision;
        const checkpoint = async (next, evidence) => {
            await this.journal.checkpoint(owner, job.id, initial.attempt, next, evidence);
            phase = next;
            job.progress.phase = next;
            this.paintQueue();
        };
        const finish = async (state, message) => {
            await checkpoint(state);
            return { state, message };
        };
        const already = () => this.isOwned(item);
        const ensureSourceAvailable = () => {
            const probe = this.sourceProbe(item);
            if (probe && (probe.conflicts.length || probe.state === 'unknown')) throw new Error(t('discovery.journal.source-conflict'));
        };

        // A cancelled or unconfirmed write is never reissued by a download retry.
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(new DOMException('Download timed out', 'TimeoutError')), 90000);
        const downloadSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
        try {
            await this.api.refreshCharacters(true);
            downloadSignal.throwIfAborted();
            this.indexLibrary();
            ensureSourceAvailable();
            if (already()) return await finish('skipped', t("ui.already-in-your-library-1fcd2dcf"));
            const source = this.byId.get(item.provider);
            const result = await source.provider.importCharacter(item.id, item.raw, {
                discovery:true, signal:downloadSignal, operationId:job.id,
                beforeWrite: async (data, prepared = {}) => {
                    clearTimeout(timer);
                    downloadSignal.throwIfAborted();
                    await checkpoint('checking');
                    this.indexLibrary();
                    ensureSourceAvailable();
                    if (already()) {
                        decision = { state:'skipped', message:t("ui.already-linked-664a1012") };
                        throw new Error(decision.message);
                    }
                    const metadata = data.extensions?.[item.provider];
                    const online = this.smartCard(item, prepared.publicFields, prepared.avatarUrl, metadata,
                        item.provider === 'chartavern' && !!prepared.publicFields);
                    const { findImportCandidates } = await import('./smart-import-content.js');
                    const found = await findImportCandidates(online);
                    if (!found) decision = { state:'skipped', message:t('ui.duplicate-review-cancelled-6d4aed29') };
                    if (found?.length) {
                        downloadSignal.throwIfAborted();
                        await checkpoint('reviewing');
                        const { choice } = await this.api.showPreImportDuplicateWarning(online, found);
                        if (choice === 'linked') decision = { state:'linked', message:t("ui.source-linked-to-the-selected-local-5bcbf4b7") };
                        else if (choice === 'updated') decision = { state:'updated', message:t("ui.selected-local-fields-updated-f00a6fed") };
                        else if (choice !== 'import') decision = { state:'skipped', message:choice === 'already-linked'
                            ? t("ui.already-linked-664a1012") : t("ui.duplicate-review-cancelled-6d4aed29") };
                    }
                    if (decision) throw new Error(decision.message);
                    downloadSignal.throwIfAborted();
                    await checkpoint('preparing');
                    await this.api.refreshCharacters(true);
                    this.indexLibrary();
                    ensureSourceAvailable();
                    if (already()) {
                        decision = { state:'skipped', message:t("ui.already-linked-664a1012") };
                        throw new Error(decision.message);
                    }
                },
                onWriteStart: async () => {
                    onWriteStart();
                    await checkpoint('writing');
                },
                onCardWritten: async fileName => {
                    avatar = fileName;
                    await checkpoint('written', { avatar });
                },
                writeTimeout:30000,
            });
            if (decision) return await finish(decision.state, decision.message);
            if (!result?.success) {
                if (phase === 'writing' || phase === 'written' || phase === 'reviewing') {
                    return { state:'uncertain', message:t('discovery.journal.unconfirmed') };
                }
                await checkpoint(downloadSignal.aborted && signal?.aborted ? 'cancelled' : 'failed');
                return { state:'failed', message:describeError(result?.error, result?.status),
                    status:result?.status, retryAfter:result?.retryAfter };
            }
            await this.api.fetchAndAddCharacter(result.fileName, { signal:AbortSignal.timeout(15000) });
            this.invalidateBrowseLookup();
            this.indexLibrary();
            const proof = await this.verifyImport(item, { id:job.id, avatar }, owner);
            if (!proof) return { state:'uncertain', message:t('discovery.journal.unconfirmed') };
            await checkpoint('completed', proof);
            return { state:'imported' };
        } catch (error) {
            if (['writing','written','reviewing'].includes(phase)) return { state:'uncertain', message:t('discovery.journal.unconfirmed') };
            await checkpoint(signal?.aborted ? 'cancelled' : 'failed');
            return { state:signal?.aborted ? 'cancelled' : 'failed', message:error.message };
        } finally { clearTimeout(timer); }
    }
}
