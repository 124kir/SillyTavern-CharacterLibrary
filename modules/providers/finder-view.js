import { t as clLocaleText } from '../i18n.js';
import { bindText, option as localizedOption, t } from '../i18n.js';
import { getLlmSettings } from '../core-api.js';
import { connectionForReview, customReviewSelection, reviewRequest } from '../recommendation-review.js';
import { normalize } from '../recommendation-ranking.js';
import { FINDER_FIELDS, PLAN_LISTS } from './finder-plan.js';
import { FINDER_LIMITS, FinderSearch, finderKey } from './finder-search.js';

const meters = {
    rounds:'Rounds', requests:'Catalog requests', candidates:'Candidates', details:'Detail checks', ai:'AI calls',
    input:'Input allowance', output:'Reserved output tokens', seconds:'Active seconds',
};
const statuses = { m:'Matches', p:'Partly matches', x:'Conflict', unknown:'Unknown' };
const kinds = { required:'Required', desired:'Preferred', excluded:'Excluded' };
const listedModels = new Set(['openai','openrouter']);

function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
}
function option(select, value, label) {
    const entry = node('option', label);
    entry.value = value;
    select.append(entry);
}

export class FinderView {
    constructor(discovery) {
        this.discovery = discovery;
        this.engine = new FinderSearch(discovery.sources, {
            cooldowns:discovery.search.cooldowns, onChange:run => this.paint(run),
        });
        this.mount = node('section', undefined, 'cl-finder');
        this.mount.id = 'characterFinder';
        this.mount.hidden = true;
        this.mount.innerHTML = [
            '<h3 data-cl-i18n-text="ui.ai-character-finder">AI Character Finder</h3>',
            '<form class="cl-finder-setup">',
            '<fieldset><legend data-cl-i18n="finder.step.setup">1. Search setup</legend>',
            '<label data-cl-i18n-text="ui.describe-the-character" class="cl-discovery-field">Describe the character<textarea id="finderQuery" class="glass-input" name="query" rows="4" maxlength="1200" required></textarea></label>',
            '<div class="cl-finder-columns">',
            '<label data-cl-i18n-text="ui.ai-model" class="cl-discovery-field">AI model<select class="glass-select" name="model" required></select></label>',
            '<label data-cl-i18n-text="ui.search-depth" class="cl-discovery-field">Search depth<select class="glass-select" name="depth"><option data-cl-i18n-text="ui.quick">Quick</option><option data-cl-i18n-text="ui.balanced" selected>Balanced</option><option data-cl-i18n-text="ui.deep">Deep</option></select></label>',
            '</div>',
            '<fieldset class="cl-finder-sources" data-finder-sources><legend data-cl-i18n-text="ui.catalogs">Catalogs</legend></fieldset>',
            '<p data-finder-connection></p>',
            '<div class="cl-discovery-actions"><button data-cl-i18n-text="ui.prepare-plan" class="action-btn primary" type="submit">Prepare plan</button>',
            '<button data-cl-i18n-text="ui.refine-and-keep-results" class="action-btn secondary" type="submit" name="refine" hidden>Refine and keep results</button></div>',
            '</fieldset></form>',
            '<p data-finder-error role="alert"></p>',
            '<div class="cl-discovery-actions"><strong data-finder-stage role="status"></strong>',
            '<button data-cl-i18n-text="ui.cancel-finder-search" type="button" data-finder-cancel class="action-btn secondary" hidden>Cancel Finder search</button></div>',
            '<form class="cl-finder-plan" hidden><fieldset><legend data-cl-i18n="finder.step.plan">2. Review the search plan</legend>',
            '<div class="cl-finder-columns" data-finder-plan-fields></div>',
            '<p data-cl-i18n-text="ui.each-round-uses-the-reviewed-catalog-queries">Each round uses the reviewed catalog queries, alternatives or search terms. A later round may instead load the next page.</p>',
            '<button data-cl-i18n-text="ui.confirm-catalog-search" class="action-btn primary" type="submit">Confirm catalog search</button>',
            '</fieldset></form>',
            '<p data-finder-note></p>',
            '<div data-finder-progress hidden><h4 data-cl-i18n="finder.step.results">3. Search progress and results</h4><dl data-finder-meters class="cl-finder-meters"></dl>',
            '<p data-finder-counts></p><ul data-finder-failures></ul>',
            '<details><summary data-cl-i18n-text="ui.session-request-log">Session request log</summary><ol data-finder-log></ol></details></div>',
            '<div data-finder-results></div>',
        ].join('');
        this.setup = this.mount.querySelector('.cl-finder-setup');
        this.plan = this.mount.querySelector('.cl-finder-plan');
        this.models = this.setup.elements.model;
        this.toggle = discovery.panel.querySelector('[data-finder-toggle]');
        this.toggle.onclick = () => this.setOpen(this.mount.hidden);
        this.setup.addEventListener('submit', event => { event.preventDefault(); void this.prepare(event.submitter?.name === 'refine'); });
        this.setup.addEventListener('input', () => {
            if (this.engine.session?.stage !== 'plan-ready') return;
            this.engine.cancel();
            this.error(t("ui.search-setup-changed-prepare-a-new-plan"));
        });
        this.plan.addEventListener('input', () => this.error());
        this.plan.addEventListener('submit', event => { event.preventDefault(); void this.search(); });
        this.get('[data-finder-cancel]').onclick = () => this.engine.cancel();
        this.buildSources();
        this.models.append(localizedOption('ui.choose-a-model', ''));
    }

    get(selector) { return this.mount.querySelector(selector); }
    error(message = '') { this.get('[data-finder-error]').textContent = message; }

    buildSources() {
        const disabled = this.discovery.api.getSetting('disabledProviders') || [];
        for (const source of this.discovery.sources) {
            const label = node('label');
            const input = node('input');
            input.name = 'source';
            input.type = 'checkbox';
            input.value = source.id;
            input.checked = !disabled.includes(source.id);
            label.append(input, ' ' + source.name);
            if (source.provider.beta) label.append(' ', bindText(node('span'), 'finder.experimental'));
            this.get('[data-finder-sources]').append(label);
        }
    }

    setOpen(open) {
        this.mount.hidden = !open;
        this.discovery.panel.classList.toggle('cl-finder-active', open);
        this.toggle.setAttribute('aria-expanded', String(open));
        bindText(this.toggle, open ? 'ui.back-to-catalog-search' : 'ui.ai-character-finder');
        if (open) {
            this.discovery.search.cancel();
            void this.loadModels();
            this.setup.elements.query.focus();
        } else {
            this.engine.cancel();
        }
    }

    async loadModels() {
        const generation = this.modelLoad = (this.modelLoad || 0) + 1;
        const prior = this.models.value;
        this.models.disabled = true;
        bindText(this.get('[data-finder-connection]'), 'ui.loading-configured-models');
        const settings = await getLlmSettings().catch(() => null);
        if (generation !== this.modelLoad) return;
        const { activeSource, activeModel, profiles = [] } = settings || {};
        this.settings = settings;
        this.profiles = profiles.filter(profile => listedModels.has(profile.api) && profile.model);
        this.models.replaceChildren();
        this.models.append(localizedOption('ui.choose-a-model', ''));
        if (listedModels.has(activeSource) && activeModel) option(this.models, 'active', activeModel + ' · active SillyTavern');
        this.profiles.forEach((profile, i) => option(this.models, String(i), profile.model + ' · ' + (profile.name || profile.api)));
        const custom = customReviewSelection({ includeKey:false });
        if (custom.url && custom.model) option(this.models, 'custom', custom.model + ' · Card Recommender Custom API');
        if ([...this.models.options].some(entry => entry.value === prior && prior)) this.models.value = prior;
        else if (this.models.options.length > 1) this.models.selectedIndex = 1;
        this.models.disabled = false;
        bindText(this.get('[data-finder-connection]'), this.models.options.length > 1
            ? 'ui.select-a-direct-openai-or-openrouter-profile' : 'ui.configure-a-direct-openai-or-openrouter-profile');
    }

    async prepare(retain) {
        if (this.engine.busy || this.preparing || this.models.disabled) return;
        this.error();
        const form = new FormData(this.setup);
        const sources = form.getAll('source');
        if (!this.discovery.sources.length) { this.error(t('discovery.no-authorized-sources')); return; }
        if (!sources.length) { this.error(t("ui.select-at-least-one-catalog")); return; }
        this.preparing = true;
        this.setup.querySelector('fieldset').disabled = true;
        try {
            const model = form.get('model');
            const profile = this.profiles?.[Number(model)];
            const active = this.settings ?? {};
            let selection;
            if (model === 'custom') selection = customReviewSelection();
            else if (model === 'active') selection = { activeSource:active.activeSource, activeModel:active.activeModel };
            else if (model && profile) selection = { profile:{
                api:profile.api, model:profile.model, proxy:profile.proxy, 'secret-id':profile['secret-id'],
            } };
            if (!selection || (model === 'custom' && (!selection.url || !selection.model))) throw new Error(t("ui.select-a-configured-model"));
            const connection = await connectionForReview({ ...selection, temperature:0.1, finder:true });
            if (!this.discovery.active || this.mount.hidden) return;
            await this.engine.prepare({
                query:form.get('query'), sources, depth:form.get('depth'), connection, retain,
                approve:(run, messages, signal) => this.review(run, messages, signal),
            });
        } catch (error) {
            this.error(error.message);
        } finally {
            this.preparing = false;
            this.setup.querySelector('fieldset').disabled = this.engine.busy;
        }
    }

    review(run, messages, signal) {
        const { limits } = run;
        const names = run.sources.map(id => this.discovery.byId.get(id).name).join(', ');
        return reviewRequest({
            title:t("ui.approve-ai-character-finder-session"), summary:t("ui.view-the-exact-planning-messages"),
            connection:run.connection, request:run.query, batches:[messages],
            fields:[t("ui.typed-request-and-selected-catalog-names-ids"),
                t("ui.reviewed-characteristics-and-public-candidate-excerpts-for"), ...Object.values(FINDER_FIELDS)],
            note:'Catalogs: ' + names + '. Their public endpoints receive only the plan queries you confirm next, search settings and public card IDs. ' +
                'Session ceilings: ' + limits.rounds + ' rounds, ' + limits.requests + ' catalog requests, ' +
                limits.candidates + ' candidates, ' + limits.details + ' detail checks, ' + limits.ai + ' AI calls, ' +
                limits.input.toLocaleString() + ' input allowance units, ' + limits.output.toLocaleString() + ' reserved output tokens, ' +
                limits.seconds + ' seconds of active work. Input uses UTF-8 message bytes plus overhead as a conservative limit.',
        }, signal);
    }

    buildPlan(run) {
        const fields = this.get('[data-finder-plan-fields]');
        fields.replaceChildren();
        const add = (label, name, value, multi = false) => {
            const field = node('label', label, 'cl-discovery-field');
            const control = node(multi ? 'textarea' : 'input', undefined, 'glass-input');
            control.name = name;
            control.value = value;
            control.maxLength = multi ? 704 : 140;
            if (multi) control.rows = 2;
            field.append(control);
            fields.append(field);
        };
        add(t("ui.main-theme"), 'theme', run.plan.theme);
        for (const [key, label] of Object.entries(PLAN_LISTS)) add(label + ' (one per line)', key, run.plan[key].join('\n'), true);
        for (const id of run.sources) add(this.discovery.byId.get(id).name + ' query', 'query-' + id, run.plan.queries[id] || '');
    }

    async search() {
        const run = this.engine.session;
        if (run?.stage !== 'plan-ready') return;
        this.error();
        const data = new FormData(this.plan);
        const plan = { theme:data.get('theme').trim(), queries:{} };
        for (const key of Object.keys(PLAN_LISTS)) plan[key] = data.get(key).split('\n').map(line => line.trim()).filter(Boolean);
        for (const id of run.sources) plan.queries[id] = data.get('query-' + id).trim();
        try { await this.engine.search(plan); }
        catch (error) { this.error(error.message); }
    }

    paint(run) {
        const changed = run !== this.painted || run.stage !== this.paintedStage;
        if (run !== this.painted) this.renderLimit = 12;
        this.painted = run;
        this.paintedStage = run.stage;
        this.setup.querySelector('fieldset').disabled = this.engine.busy || this.preparing;
        this.get('[name="refine"]').hidden = !run.rows.size && !this.engine.previous;
        this.get('[data-finder-cancel]').hidden = !this.engine.busy && run.stage !== 'plan-ready';
        bindText(this.get('[data-finder-stage]'), 'finder.stage.' + run.stage);
        this.get('[data-finder-note]').textContent = run.note;
        if (run.stage === 'plan-ready' && changed) this.buildPlan(run);
        this.plan.hidden = run.stage !== 'plan-ready';
        this.get('[data-finder-progress]').hidden = !run.used.ai && !run.used.requests;
        const metersNode = this.get('[data-finder-meters]');
        metersNode.replaceChildren(...Object.entries(meters).map(([key, label]) => {
            const metric = node('div');
            const elapsed = Math.floor((run.planningMs + (run.activeSince ? Date.now() - run.activeSince : 0)) / 1000);
            const used = key === 'seconds' ? Math.min(elapsed, run.limits.seconds) : run.used[key];
            metric.append(node('dt', label), node('dd', used.toLocaleString() + ' / ' + run.limits[key].toLocaleString() +
                ' · ' + (run.limits[key] - used).toLocaleString() + ' ' + clLocaleText('ui.left-1de1cb1d')));
            return metric;
        }));
        const evaluated = [...run.rows.values()].filter(row => row.evaluated).length;
        this.get('[data-finder-counts]').textContent = run.used.candidates + (" " + clLocaleText("ui.unique-candidates-af6a4fbc") + " ") + evaluated +
            (" " + clLocaleText("ui.ai-reviewed-a94c590b") + " ") + run.used.bytes.toLocaleString() + (" " + clLocaleText("ui.utf-8-bytes-in-ai-messages-95496d67"));
        this.get('[data-finder-failures]').replaceChildren(...[...run.failures.values()].map(entry => node('li', this.logText(entry))));
        this.get('[data-finder-log]').replaceChildren(...run.log.map(entry =>
            node('li', new Date(entry.time).toLocaleTimeString() + ' · ' + this.logText(entry))));
        if (changed) this.paintResults();
    }

    logText(entry) {
        const label = this.discovery.byId.get(entry.source)?.name;
        return [label, entry.stage, entry.status,
            entry.retryAt && 'Retry after ' + new Date(entry.retryAt).toLocaleTimeString(),
            entry.bytes && entry.bytes.toLocaleString() + ' bytes, cap ' + entry.output + ' output tokens'].filter(Boolean).join(' · ');
    }

    paintResults(bookmarks) {
        if (bookmarks) this.bookmarks = bookmarks;
        if (this.mount.hidden || !this.engine.session) return;
        const run = this.engine.session;
        const results = this.get('[data-finder-results]');
        const focus = results.contains(document.activeElement) ? document.activeElement.dataset.discoveryFocus : null;
        results.replaceChildren();
        if (!this.engine.busy && run.stage !== 'plan-ready') {
            const rows = this.engine.results(run);
            if (rows.length) this.drawRows(results, rows, run.needs, t("ui.ranked-results"));
            else if (['complete','partial'].includes(run.stage)) results.append(node('p', t("ui.no-catalog-results-were-available")));
        }
        const previous = this.engine.previous;
        if (previous) {
            const panel = node('details');
            panel.append(node('summary', (clLocaleText("ui.previous-results-7012a0c1") + " ") + previous.rows.length), node('p', previous.query));
            panel.open = true;
            this.drawRows(panel, previous.rows, previous.needs, t("ui.previous-search"), true);
            results.append(panel);
        }
        if (focus) this.discovery.restoreFocus(focus);
    }

    drawRows(parent, rows, needs, heading, previous = false) {
        parent.append(node('h4', heading));
        const names = new Map();
        for (const { item } of rows) {
            if (!item.name || !item.author) continue;
            const alike = normalize(item.name) + '\0' + normalize(item.author);
            if (!names.has(alike)) names.set(alike, new Set());
            names.get(alike).add(item.provider);
        }
        const grid = node('div', undefined, 'cl-discovery-grid cl-finder-grid');
        const limit = previous ? this.previousLimit || 12 : this.renderLimit;
        rows.slice(0, limit).forEach((row, index) => {
            const { item, evidence } = row;
            const source = this.discovery.byId.get(item.provider);
            const card = this.discovery.card(item, source, this.bookmarks?.has(finderKey(item)));
            card.prepend(node('p', (index + 1) + '. ' + source.name, 'cl-discovery-author'));
            const possible = names.get(normalize(item.name) + '\0' + normalize(item.author));
            if (possible?.size > 1) card.append(node('p', (clLocaleText("ui.possible-cross-catalog-match-cea79bf5") + " ") +
                [...possible].filter(id => id !== item.provider).map(id => this.discovery.byId.get(id).name).join(', ')));
            const assessment = row.evaluated ? t("ui.ai-assessment") : t("ui.local-assessment");
            const basis = row.enriched ? t("ui.public-listing-and-details") : t("ui.public-listing");
            const required = needs.map((need, i) => need.kind === 'required' ? i : -1).filter(i => i >= 0);
            const matched = required.filter(i => evidence.some(entry => entry.i === i && entry.s === 'm')).length;
            const conflicts = evidence.filter(entry => entry.s === 'x' && needs[entry.i].kind !== 'desired').length;
            const reason = [
                required.length && matched + ' of ' + required.length + ' required characteristics match',
                conflicts && conflicts + (conflicts === 1 ? ' required or excluded conflict' : ' required or excluded conflicts'),
            ].filter(Boolean).join(' · ');
            card.append(node('p', assessment + ' · ' + basis, 'cl-discovery-badges'));
            if (reason) card.append(node('p', reason));
            else if (!needs.length) card.append(node('p', t("ui.ranked-by-the-overlap-of-search-terms")));
            if (needs.length) {
                const findings = node('ul', undefined, 'cl-finder-findings');
                for (const [i, need] of needs.entries()) {
                    const value = evidence.find(item => item.i === i);
                    const finding = node('li', kinds[need.kind] + ' · ' + need.value + ' · ' + (statuses[value?.s] || statuses.unknown));
                    if (value) finding.append(node('small', FINDER_FIELDS[value.f] + (value.local ? (" " + clLocaleText("ui.local-terms-3023ea1e")) : '') + ' — “' + value.q + '”'));
                    findings.append(finding);
                }
                card.append(findings);
            }
            grid.append(card);
        });
        parent.append(grid);
        if (rows.length > limit) {
            const more = node('button', t("ui.show-more-results"), 'action-btn secondary');
            more.type = 'button';
            more.onclick = () => {
                if (previous) this.previousLimit = limit + 12;
                else this.renderLimit = limit + 12;
                this.paintResults();
                const newGrid = this.get('[data-finder-results]').querySelector(previous ? 'details .cl-finder-grid' : ':scope > .cl-finder-grid');
                newGrid?.children[limit]?.querySelector('button')?.focus();
            };
            parent.append(more);
        }
    }
}
