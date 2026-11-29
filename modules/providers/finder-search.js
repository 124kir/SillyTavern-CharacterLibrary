import { createRecommendationIndex, sampleForQuery } from '../recommendation-ranking.js';
import { retryDelay } from './botbooru/download-queue.js';
import { withDiscoveryDeadline } from './discovery-search.js';
import { characteristics, evaluationMessages, fallbackPlan, lexicalEvidence, parseFinderJson, planningMessages, publicEvidence, readEvaluations, validatePlan } from './finder-plan.js';

export const FINDER_LIMITS = Object.freeze({
    Quick:Object.freeze({ rounds:1, requests:9, candidates:15, details:5, ai:2, input:14000, output:3000, seconds:45 }),
    Balanced:Object.freeze({ rounds:2, requests:24, candidates:40, details:12, ai:5, input:34000, output:8000, seconds:90 }),
    Deep:Object.freeze({ rounds:4, requests:60, candidates:100, details:25, ai:10, input:62000, output:16000, seconds:150 }),
});

const transitions = {
    reviewing:['planning','cancelled','error'],
    planning:['plan-ready','cancelled','error'],
    'plan-ready':['searching','complete','cancelled'],
    searching:['selecting','cancelled','partial'],
    selecting:['details','evaluating','ranking','cancelled','partial'],
    details:['evaluating','ranking','cancelled','partial'],
    evaluating:['ranking','cancelled','partial'],
    ranking:['searching','complete','partial','cancelled'],
};
const busyStages = new Set(['reviewing','planning','searching','selecting','details','evaluating','ranking']);
export const finderKey = item => item.provider + ':' + item.id;
const encoder = new TextEncoder();

export async function rankFinderRows(rows, plan, needs, signal, build = createRecommendationIndex()) {
    const cards = rows.map(row => ({
        id:finderKey(row.item), name:row.fields.name,
        tags:row.fields.tags?.split(', ') || [], tagline:row.fields.summary,
        description:[row.fields.definition, row.fields.personality, row.fields.scenario, row.fields.greeting].filter(Boolean).join(' '),
    }));
    const index = await build(cards, signal);
    const query = [plan.theme, ...plan.required, ...plan.terms, ...plan.desired, ...plan.alternatives, ...plan.tags].join(' ');
    const ordered = await sampleForQuery(index, query, cards.length, 'lexical', { signal, random:() => 0 });
    const order = new Map(ordered.map((card, i) => [card.id, i]));
    const weighted = row => row.evidence.reduce((score, { i, s }) => {
        const { kind } = needs[i];
        if (s === 'x') return score - (kind === 'desired' ? 2 : 100);
        return score + (kind === 'required' ? (s === 'm' ? 12 : 3) : s === 'm' ? 4 : 1);
    }, 0);
    return rows.map(row => ({ row, score:weighted(row) }))
        .sort((a,b) => b.score - a.score || order.get(finderKey(a.row.item)) - order.get(finderKey(b.row.item)))
        .map(entry => entry.row);
}

class BudgetStop extends Error {}

function issue(error) {
    if (error instanceof BudgetStop) return 'Budget reached';
    if (error?.name === 'TimeoutError') return 'Timed out';
    if (error?.name === 'AbortError' || error?.isCancelled) return 'Cancelled';
    return Number.isInteger(error?.status) ? 'HTTP ' + error.status : 'Request failed';
}

function childRequest(run, timeout, send) {
    const controller = new AbortController();
    const { signal } = run.controller;
    signal.throwIfAborted();
    const abort = () => controller.abort(signal.reason);
    signal.addEventListener('abort', abort, { once:true });
    return withDiscoveryDeadline(controller, timeout, send)
        .finally(() => signal.removeEventListener('abort', abort));
}

function satisfactory(row, needs) {
    return row.evaluated && needs.every(({ kind }, i) => {
        const state = row.evidence.find(entry => entry.i === i)?.s;
        return kind === 'desired' || state === 'm';
    });
}

/** A planner approval opens the plan stage. Only a separate catalog confirmation opens search. */
export class FinderSearch {
    constructor(adapters, { onChange = () => {}, cooldowns = new Map(), catalogTimeout = 15000, aiTimeout = 25000 } = {}) {
        this.adapters = new Map(adapters.map(adapter => [adapter.id, adapter]));
        this.onChange = onChange;
        this.cooldowns = cooldowns;
        this.catalogTimeout = catalogTimeout;
        this.aiTimeout = aiTimeout;
        this.previous = null;
        this.session = null;
    }

    get busy() { return busyStages.has(this.session?.stage); }

    notify(run, stage) {
        if (run !== this.session) return;
        if (stage && stage !== run.stage) {
            if (run.stage && !transitions[run.stage]?.includes(stage)) return;
            run.stage = stage;
        }
        this.onChange(run, this.previous);
    }

    async prepare({ query, sources, depth, connection, approve, retain = false }) {
        if (this.busy) return;
        const limits = Object.hasOwn(FINDER_LIMITS, depth) && FINDER_LIMITS[depth];
        query = query.trim();
        if (!limits || !query || query.length > 1200 || !query.isWellFormed() || !sources.length ||
            sources.some(id => !this.adapters.has(id)) || new Set(sources).size !== sources.length) {
            throw new Error('Enter up to 1,200 characters and select a search depth and at least one catalog.');
        }
        const previous = this.session;
        if (!retain) this.previous = null;
        else if (previous?.rows.size) this.previous = { rows:this.results(previous), query:previous.query, needs:previous.needs };
        previous?.controller.abort();
        const run = {
            query, limits, connection, sources:Object.freeze([...sources]), controller:new AbortController(),
            used:{ rounds:0, requests:0, candidates:0, details:0, ai:0, input:0, output:0, bytes:0 },
            rows:new Map(), cursor:new Map(), detailed:new Set(), evaluated:new Set(), log:[], failures:new Map(),
            ranked:[], pages:[], needs:[], planningMs:0, activeSince:0, note:'',
        };
        this.session = run;
        this.notify(run, 'reviewing');
        const messages = planningMessages(query, run.sources);
        try {
            if (!await approve(run, messages, run.controller.signal)) {
                if (run === this.session) this.cancel();
                return;
            }
            run.controller.signal.throwIfAborted();
            run.activeSince = Date.now();
            this.notify(run, 'planning');
            const start = run.activeSince;
            try {
                const response = await this.ask(run, 'Plan', messages, 1200);
                run.controller.signal.throwIfAborted();
                run.plan = validatePlan(parseFinderJson(response), run.sources, query);
            } catch (error) {
                run.controller.signal.throwIfAborted();
                run.plan = fallbackPlan(query, run.sources);
                run.note = 'AI planning did not return a usable plan. Review the suggested keywords and fill in your criteria.';
                this.record(run, { stage:'Plan validation', status:issue(error) });
            }
            run.planningMs = Date.now() - start;
            run.activeSince = 0;
            this.notify(run, 'plan-ready');
        } catch (error) {
            if (run.controller.signal.aborted) return;
            run.note = 'Could not open the approval for this search.';
            this.notify(run, 'error');
            throw error;
        }
    }

    results(run) {
        const ranked = new Set(run.ranked);
        return [...run.ranked, ...[...run.rows.values()].filter(row => !ranked.has(row))];
    }

    cancel() {
        const run = this.session;
        if (!run || (!this.busy && run.stage !== 'plan-ready')) return;
        run.controller.abort(new DOMException('Search cancelled', 'AbortError'));
        this.admitPages(run);
        this.stopClock(run);
        run.note = 'Search cancelled. Results received so far are available below.';
        this.notify(run, 'cancelled');
    }

    stopClock(run) {
        if (!run.activeSince) return;
        run.planningMs += Date.now() - run.activeSince;
        run.activeSince = 0;
    }

    record(run, entry) {
        const operation = { ...entry, time:Date.now() };
        run.log.push(operation);
        this.notify(run);
        return operation;
    }

    async ask(run, stage, messages, maxOutput) {
        const bytes = encoder.encode(JSON.stringify(messages)).length;
        const input = bytes + 32;
        const output = Math.min(maxOutput, run.limits.output - run.used.output);
        if (run.used.ai >= run.limits.ai || run.used.input + input > run.limits.input || output < 200) throw new BudgetStop();
        run.controller.signal.throwIfAborted();
        run.used.ai++;
        run.used.input += input;
        run.used.output += output;
        run.used.bytes += bytes;
        const operation = this.record(run, { stage, status:'Sending', bytes, output });
        try {
            const response = await childRequest(run, this.aiTimeout, signal => run.connection.send(messages, signal, output));
            operation.status = 'Response received';
            return response;
        } catch (error) {
            operation.status = issue(error);
            throw error;
        } finally {
            this.notify(run);
        }
    }

    async search(value) {
        const run = this.session;
        if (!run || run.stage !== 'plan-ready') return;
        run.plan = validatePlan(value, run.sources);
        run.needs = characteristics(run.plan);
        const build = createRecommendationIndex();
        run.activeSince = Date.now();
        const timeout = setTimeout(() => run.controller.abort(new DOMException('Session time limit', 'TimeoutError')),
            Math.max(0, run.limits.seconds * 1000 - run.planningMs));
        try {
            for (let round = 0; round < run.limits.rounds; round++) {
                if (!await this.collect(run, round)) break;
                this.notify(run, 'selecting');
                run.ranked = await rankFinderRows([...run.rows.values()], run.plan, run.needs, run.controller.signal, build);
                await this.enrich(run, round);
                this.notify(run, 'ranking');
                run.ranked = await rankFinderRows([...run.rows.values()], run.plan, run.needs, run.controller.signal, build);
                this.notify(run);
                if (run.used.candidates >= run.limits.candidates || run.used.requests >= run.limits.requests ||
                    run.ranked.slice(0, 3).filter(row => satisfactory(row, run.needs)).length >= 3) break;
            }
            run.controller.signal.throwIfAborted();
            this.stopClock(run);
            this.notify(run, run.failures.size ? 'partial' : 'complete');
        } catch (error) {
            if (run.stage === 'cancelled' || run !== this.session) return;
            this.admitPages(run);
            this.stopClock(run);
            run.note = error.name === 'TimeoutError' ? 'Search time limit reached. Results received so far are available below.'
                : 'Search ended early. Results received so far are available below.';
            this.notify(run, 'partial');
        } finally {
            clearTimeout(timeout);
        }
    }

    nextPage(run, id, round) {
        const primary = run.plan.queries[id] || run.plan.terms[0];
        const queries = [...new Set([primary, ...run.plan.alternatives, ...run.plan.terms])];
        const query = queries[round] ?? queries.find(term => run.cursor.get(id + '\0' + term)?.hasMore);
        if (!query) return null;
        const key = id + '\0' + query;
        const previous = run.cursor.get(key);
        return { query, page:(previous?.page || 0) + 1, key };
    }

    async collect(run, round) {
        const jobs = run.sources.map(id => [id, this.nextPage(run, id, round)]).filter(([, job]) => job);
        if (!jobs.length || run.used.requests >= run.limits.requests || run.used.candidates >= run.limits.candidates) return false;
        run.used.rounds++;
        this.notify(run, 'searching');
        await Promise.all(jobs.map(async ([id, job], index) => {
            const source = this.adapters.get(id);
            const filters = { [id]:{ sort:Object.keys(source.sorts)[0], mature:false, publicOnly:false } };
            await this.catalog(run, id, (signal, request) => source.search({ ...job, filters, signal, request }), null, page => {
                if (!Array.isArray(page?.items) || typeof page.hasMore !== 'boolean') throw new Error('Invalid catalog page');
                run.cursor.set(job.key, { page:job.page, hasMore:page.hasMore });
                run.pages[index] = page.items.filter(item => item?.provider === id && typeof item.id === 'string').slice(0, 48);
            });
        }));
        run.controller.signal.throwIfAborted();
        this.admitPages(run);
        return true;
    }

    admitPages(run) {
        const pages = run.pages.filter(Boolean);
        run.pages = [];
        // Admit across sources in turn so a large first page cannot crowd out the other catalogs.
        for (let offset = 0; pages.some(items => offset < items.length); offset++) {
            for (const items of pages) {
                if (run.used.candidates >= run.limits.candidates) return;
                const item = items[offset];
                if (!item || run.rows.has(finderKey(item))) continue;
                const fields = publicEvidence(item);
                run.rows.set(finderKey(item), { item, fields, evidence:lexicalEvidence(run.needs, fields), evaluated:false });
                run.used.candidates++;
            }
        }
    }

    checkCooldown(id) {
        const retryAt = this.cooldowns.get(id) || 0;
        if (Date.now() < retryAt) {
            const error = new Error('Catalog cooldown');
            error.status = 429;
            error.retryAt = retryAt;
            throw error;
        }
    }

    async catalog(run, id, task, detailKey, validate) {
        const entry = { stage:detailKey ? 'Details' : 'Search', source:id };
        try {
            this.checkCooldown(id);
            const result = await childRequest(run, this.catalogTimeout, (signal) => task(signal, async (stage, send) => {
                signal.throwIfAborted();
                this.checkCooldown(id);
                if (run.used.requests >= run.limits.requests) throw new BudgetStop();
                if (detailKey && !run.detailed.has(detailKey)) {
                    if (run.used.details >= run.limits.details) throw new BudgetStop();
                    run.detailed.add(detailKey);
                    run.used.details++;
                }
                run.used.requests++;
                const operation = this.record(run, { stage, source:id, status:'Sending' });
                const abort = () => { operation.status = issue(signal.reason); };
                signal.addEventListener('abort', abort, { once:true });
                try {
                    const response = await send();
                    signal.throwIfAborted();
                    operation.status = 'HTTP ' + response.status;
                    if (response.status === 429) {
                        const now = Date.now();
                        const wait = retryDelay(response.headers.get('retry-after'), now) ?? 15000;
                        operation.retryAt = Math.max(this.cooldowns.get(id) || 0, now + wait);
                        this.cooldowns.set(id, operation.retryAt);
                    }
                    return response;
                } catch (error) {
                    operation.status = issue(error);
                    throw error;
                } finally {
                    signal.removeEventListener('abort', abort);
                    this.notify(run);
                }
            }));
            run.controller.signal.throwIfAborted();
            return validate(result);
        } catch (error) {
            if (run.controller.signal.aborted) return null;
            const failure = { ...entry, status:issue(error), retryAt:error.retryAt || this.cooldowns.get(id) };
            run.failures.set(id + ':' + entry.stage, failure);
            this.record(run, failure);
            return null;
        }
    }

    async enrich(run, round) {
        const remainingRounds = run.limits.rounds - round;
        const quota = Math.ceil((run.limits.details - run.used.details) / remainingRounds);
        const rows = run.ranked.filter(row => !run.detailed.has(finderKey(row.item))).slice(0, quota);
        if (rows.length && run.used.requests < run.limits.requests) this.notify(run, 'details');
        for (let i = 0; i < rows.length && run.used.requests < run.limits.requests; i += 3) {
            await Promise.all(rows.slice(i, i + 3).map(async row => {
                const { item } = row;
                const details = await this.catalog(run, item.provider, (signal, request) =>
                    this.adapters.get(item.provider).details(item, signal, request), finderKey(item), value => value);
                if (!details || run.controller.signal.aborted) return;
                const fields = publicEvidence(item, details);
                if (row.evaluated) {
                    const preserved = row.evidence.filter(entry => !entry.local && fields[entry.f]?.includes(entry.q));
                    const verified = new Set(preserved.map(entry => entry.i));
                    row.evidence = [...preserved, ...lexicalEvidence(run.needs, fields).filter(entry => !verified.has(entry.i))];
                } else {
                    row.evidence = lexicalEvidence(run.needs, fields);
                }
                row.fields = fields;
                row.enriched = true;
            }));
            run.controller.signal.throwIfAborted();
        }
        if (!run.needs.length) return;
        const maxBatches = Math.ceil((run.limits.ai - run.used.ai) / remainingRounds);
        const finalists = [...rows, ...run.ranked.filter(row => !rows.includes(row))]
            .filter(row => !run.evaluated.has(finderKey(row.item)))
            .slice(0, maxBatches * 5);
        if (!finalists.length) return;
        this.notify(run, 'evaluating');
        for (let i = 0; i < finalists.length; i += 5) {
            const batch = finalists.slice(i, i + 5);
            const projected = batch.map((row, id) => ({ id, fields:row.fields }));
            batch.forEach(row => run.evaluated.add(finderKey(row.item)));
            try {
                const response = await this.ask(run, 'Evaluation', evaluationMessages(run.needs, projected), 1800);
                const verified = readEvaluations(response, run.needs, projected);
                batch.forEach((row, index) => {
                    if (!verified.has(index)) return;
                    const evaluated = verified.get(index);
                    const marked = new Set(evaluated.map(entry => entry.i));
                    row.evidence = [...evaluated, ...row.evidence.filter(entry => !marked.has(entry.i))];
                    row.evaluated = true;
                });
            } catch (error) {
                run.controller.signal.throwIfAborted();
                const status = error instanceof BudgetStop || error.name === 'TimeoutError' ? issue(error) : 'AI evaluation unavailable or invalid';
                run.failures.set('ai', { stage:'Evaluation', status });
                this.record(run, { stage:'Evaluation validation', status });
                if (error instanceof BudgetStop) break;
            }
        }
    }
}
