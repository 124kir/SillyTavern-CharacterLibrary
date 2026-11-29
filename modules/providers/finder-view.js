import { getLlmSettings } from '../core-api.js';
import { connectionForReview, customReviewSelection, reviewRequest } from '../recommendation-review.js';
import { normalize } from '../recommendation-ranking.js';
import { FINDER_FIELDS, PLAN_LISTS } from './finder-plan.js';
import { FINDER_LIMITS, FinderSearch, finderKey } from './finder-search.js';

const stages = {
    reviewing:'Review data sharing', planning:'Preparing the search plan', 'plan-ready':'Review and edit your plan',
    searching:'Searching catalogs', selecting:'Ranking public listings', details:'Checking public card details',
    evaluating:'Evaluating public evidence', ranking:'Ranking results',
    complete:'Search complete', partial:'Partial results', cancelled:'Search cancelled', error:'Search could not start',
};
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
            '<h3>AI Character Finder</h3>',
            '<form class="cl-finder-setup">',
            '<fieldset><legend>Search setup</legend>',
            '<label class="cl-discovery-field">Describe the character<textarea id="finderQuery" class="glass-input" name="query" rows="4" maxlength="1200" required></textarea></label>',
            '<div class="cl-finder-columns">',
            '<label class="cl-discovery-field">AI model<select class="glass-select" name="model" required></select></label>',
            '<label class="cl-discovery-field">Search depth<select class="glass-select" name="depth"><option>Quick</option><option selected>Balanced</option><option>Deep</option></select></label>',
            '</div>',
            '<fieldset class="cl-finder-sources" data-finder-sources><legend>Catalogs</legend></fieldset>',
            '<p data-finder-connection></p>',
            '<div class="cl-discovery-actions"><button class="action-btn primary" type="submit">Prepare plan</button>',
            '<button class="action-btn secondary" type="submit" name="refine" hidden>Refine and keep results</button></div>',
            '</fieldset></form>',
            '<p data-finder-error role="alert"></p>',
            '<div class="cl-discovery-actions"><strong data-finder-stage role="status"></strong>',
            '<button type="button" data-finder-cancel class="action-btn secondary" hidden>Cancel Finder search</button></div>',
            '<form class="cl-finder-plan" hidden><fieldset><legend>Search plan</legend>',
            '<div class="cl-finder-columns" data-finder-plan-fields></div>',
            '<p>Each round uses the reviewed catalog queries, alternatives or search terms. A later round may instead load the next page.</p>',
            '<button class="action-btn primary" type="submit">Confirm catalog search</button>',
            '</fieldset></form>',
            '<p data-finder-note></p>',
            '<div data-finder-progress hidden><dl data-finder-meters class="cl-finder-meters"></dl>',
            '<p data-finder-counts></p><ul data-finder-failures></ul>',
            '<details><summary>Session request log</summary><ol data-finder-log></ol></details></div>',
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
            this.error('Search setup changed. Prepare a new plan to review the new settings.');
        });
        this.plan.addEventListener('input', () => this.error());
        this.plan.addEventListener('submit', event => { event.preventDefault(); void this.search(); });
        this.get('[data-finder-cancel]').onclick = () => this.engine.cancel();
        this.buildSources();
        option(this.models, '', 'Choose a model');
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
            label.append(input, ' ' + source.name + (source.provider.beta ? ' (experimental)' : ''));
            this.get('[data-finder-sources]').append(label);
        }
    }

    setOpen(open) {
        this.mount.hidden = !open;
        this.discovery.panel.classList.toggle('cl-finder-active', open);
        this.toggle.setAttribute('aria-expanded', String(open));
        this.toggle.textContent = open ? 'Back to catalog search' : 'AI Character Finder';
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
        this.get('[data-finder-connection]').textContent = 'Loading configured models…';
        const settings = await getLlmSettings().catch(() => null);
        if (generation !== this.modelLoad) return;
        const { activeSource, activeModel, profiles = [] } = settings || {};
        this.settings = settings;
        this.profiles = profiles.filter(profile => listedModels.has(profile.api) && profile.model);
        this.models.replaceChildren();
        option(this.models, '', 'Choose a model');
        if (listedModels.has(activeSource) && activeModel) option(this.models, 'active', activeModel + ' · active SillyTavern');
        this.profiles.forEach((profile, i) => option(this.models, String(i), profile.model + ' · ' + (profile.name || profile.api)));
        const custom = customReviewSelection({ includeKey:false });
        if (custom.url && custom.model) option(this.models, 'custom', custom.model + ' · Card Recommender Custom API');
        if ([...this.models.options].some(entry => entry.value === prior && prior)) this.models.value = prior;
        else if (this.models.options.length > 1) this.models.selectedIndex = 1;
        this.models.disabled = false;
        this.get('[data-finder-connection]').textContent = this.models.options.length > 1
            ? 'Select a direct OpenAI or OpenRouter profile, or the Custom API configured in Card Recommender.'
            : 'Configure a direct OpenAI or OpenRouter profile in SillyTavern, or a Custom API in Card Recommender.';
    }

    async prepare(retain) {
        if (this.engine.busy || this.preparing || this.models.disabled) return;
        this.error();
        const form = new FormData(this.setup);
        const sources = form.getAll('source');
        if (!sources.length) { this.error('Select at least one catalog.'); return; }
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
            if (!selection || (model === 'custom' && (!selection.url || !selection.model))) throw new Error('Select a configured model.');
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
            title:'Approve AI Character Finder session', summary:'View the exact planning messages',
            connection:run.connection, request:run.query, batches:[messages],
            fields:['Typed request and selected catalog names/IDs for planning',
                'Reviewed characteristics and public candidate excerpts for evaluation', ...Object.values(FINDER_FIELDS)],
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
        add('Main theme', 'theme', run.plan.theme);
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
        this.get('[data-finder-stage]').textContent = stages[run.stage];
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
                ' · ' + (run.limits[key] - used).toLocaleString() + ' left'));
            return metric;
        }));
        const evaluated = [...run.rows.values()].filter(row => row.evaluated).length;
        this.get('[data-finder-counts]').textContent = run.used.candidates + ' unique candidates · ' + evaluated +
            ' AI-reviewed · ' + run.used.bytes.toLocaleString() + ' UTF-8 bytes in AI messages';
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
            if (rows.length) this.drawRows(results, rows, run.needs, 'Ranked results');
            else if (['complete','partial'].includes(run.stage)) results.append(node('p', 'No catalog results were available.'));
        }
        const previous = this.engine.previous;
        if (previous) {
            const panel = node('details');
            panel.append(node('summary', 'Previous results · ' + previous.rows.length), node('p', previous.query));
            panel.open = true;
            this.drawRows(panel, previous.rows, previous.needs, 'Previous search', true);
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
            if (possible?.size > 1) card.append(node('p', 'Possible cross-catalog match: ' +
                [...possible].filter(id => id !== item.provider).map(id => this.discovery.byId.get(id).name).join(', ')));
            const assessment = row.evaluated ? 'AI assessment' : 'Local assessment';
            const basis = row.enriched ? 'public listing and details' : 'public listing';
            const required = needs.map((need, i) => need.kind === 'required' ? i : -1).filter(i => i >= 0);
            const matched = required.filter(i => evidence.some(entry => entry.i === i && entry.s === 'm')).length;
            const conflicts = evidence.filter(entry => entry.s === 'x' && needs[entry.i].kind !== 'desired').length;
            const reason = [
                required.length && matched + ' of ' + required.length + ' required characteristics match',
                conflicts && conflicts + (conflicts === 1 ? ' required or excluded conflict' : ' required or excluded conflicts'),
            ].filter(Boolean).join(' · ');
            card.append(node('p', assessment + ' · ' + basis, 'cl-discovery-badges'));
            if (reason) card.append(node('p', reason));
            else if (!needs.length) card.append(node('p', 'Ranked by the overlap of search terms with public text.'));
            if (needs.length) {
                const findings = node('ul', undefined, 'cl-finder-findings');
                for (const [i, need] of needs.entries()) {
                    const value = evidence.find(item => item.i === i);
                    const finding = node('li', kinds[need.kind] + ' · ' + need.value + ' · ' + (statuses[value?.s] || statuses.unknown));
                    if (value) finding.append(node('small', FINDER_FIELDS[value.f] + (value.local ? ' (local terms)' : '') + ' — “' + value.q + '”'));
                    findings.append(finding);
                }
                card.append(findings);
            }
            grid.append(card);
        });
        parent.append(grid);
        if (rows.length > limit) {
            const more = node('button', 'Show more results', 'action-btn secondary');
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
