import { retryDelay } from './botbooru/download-queue.js';

export const DISCOVERY_LIMIT = 240;

// Release the logical slot even if a transport ignores abort or never settles.
export async function withDiscoveryDeadline(controller, timeoutMs, operation) {
    const { signal } = controller;
    signal.throwIfAborted();
    let onAbort;
    const aborted = new Promise((_, reject) => {
        onAbort = () => reject(signal.reason);
        signal.addEventListener('abort', onAbort, { once: true });
    });
    const timer = setTimeout(() => controller.abort(new DOMException('Request timed out', 'TimeoutError')), timeoutMs);
    try {
        return await Promise.race([operation(signal), aborted]);
    } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
    }
}

/**
 * Coordinates independent discovery adapters. Adapters must implement
 * search({query, filters, page, signal}) and return {items, hasMore}.
 * This module does not initiate requests until search() is called.
 */
export class DiscoverySearch {
    constructor(adapters, { concurrency = 3, timeoutMs = 15000, limit = DISCOVERY_LIMIT, onChange = () => {} } = {}) {
        if (!Number.isInteger(concurrency) || concurrency < 1) throw new RangeError('Invalid concurrency');
        this.adapters = new Map(adapters.map(adapter => [adapter.id, adapter]));
        if (this.adapters.size !== adapters.length || adapters.some(a => !a.id || typeof a.search !== 'function')) {
            throw new TypeError('Invalid discovery adapter');
        }
        this.concurrency = concurrency;
        this.timeoutMs = timeoutMs;
        this.limit = limit;
        this.cooldowns = new Map();
        this.onChange = onChange;
        this.generation = 0;
        this.queue = [];
        this.running = 0;
        this.states = new Map();
        this.controllers = new Set();
    }

    snapshot() {
        return [...this.states.values()].map(state => ({
            ...state, items: [...state.items],
        }));
    }

    notify() { this.onChange(this.snapshot()); }

    cancel({ notify = true } = {}) {
        this.generation++;
        this.queue = [];
        for (const controller of this.controllers) controller.abort();
        for (const state of this.states.values()) {
            if (state.status === 'loading' || state.status === 'queued') state.status = 'cancelled';
        }
        if (notify) this.notify();
    }

    search({ sources, query = '', filters = {} }) {
        const ids = [...new Set(sources)];
        for (const id of ids) if (!this.adapters.has(id)) throw new Error('Unknown source: ' + id);
        this.cancel({ notify: false });
        this.query = String(query);
        this.filters = structuredClone(filters);
        this.states = new Map(ids.map(id => [id, {
            id, status: 'idle', items: [], page: 0, hasMore: false, capped: false, error: null, statusCode: null, retryAt: 0,
        }]));
        for (const id of ids) this.enqueue(id, 1);
        this.notify();
        this.pump();
    }

    retry(id) {
        const state = this.states.get(id);
        if (!state || state.status !== 'error' || Date.now() < state.retryAt) return false;
        this.enqueue(id, state.page + 1);
        this.notify();
        this.pump();
        return true;
    }

    loadMore(id) {
        const state = this.states.get(id);
        if (!state || state.status !== 'ready' || !state.hasMore) return false;
        this.enqueue(id, state.page + 1);
        this.notify();
        this.pump();
        return true;
    }

    enqueue(id, page) {
        const state = this.states.get(id);
        state.status = 'queued';
        state.error = null;
        state.statusCode = null;
        state.retryAt = 0;
        this.queue.push({ id, page, generation: this.generation, query: this.query, filters: structuredClone(this.filters) });
    }

    pump() {
        while (this.running < this.concurrency && this.queue.length) {
            const job = this.queue.shift();
            if (job.generation !== this.generation) continue;
            const state = this.states.get(job.id);
            const cooldown = this.cooldowns.get(job.id) || 0;
            if (Date.now() < cooldown) {
                Object.assign(state, { status: 'error', statusCode: 429, retryAt: cooldown, error: 'Rate limited' });
                this.notify();
                continue;
            }
            const controller = new AbortController();
            this.controllers.add(controller);
            this.running++;
            state.status = 'loading';
            this.notify();
            Promise.resolve().then(() => withDiscoveryDeadline(controller, this.timeoutMs, signal =>
                this.adapters.get(job.id).search({ query: job.query, filters: job.filters, page: job.page, signal }))).then(result => {
                if (job.generation !== this.generation || controller.signal.aborted) return;
                if (!result || !Array.isArray(result.items) || typeof result.hasMore !== 'boolean') {
                    throw new Error('Invalid search response');
                }
                const ids = new Set(state.items.map(item => item?.id ?? item));
                let truncated = false;
                for (const item of result.items) {
                    const id = item?.id ?? item;
                    if (ids.has(id)) continue;
                    if (state.items.length >= this.limit) { truncated = true; break; }
                    ids.add(id);
                    state.items.push(item);
                }
                state.page = job.page;
                state.capped = truncated || (result.hasMore && (state.items.length >= this.limit || job.page >= 40));
                state.hasMore = result.hasMore && !state.capped;
                state.status = 'ready';
            }).catch(error => {
                if (job.generation !== this.generation) return;
                state.status = 'error';
                state.statusCode = Number.isInteger(error?.status) ? error.status : null;
                state.error = String(error?.message || error);
                if (state.statusCode === 429) {
                    const now = Date.now();
                    state.retryAt = now + (retryDelay(error.retryAfter, now) ?? 15000);
                    this.cooldowns.set(job.id, state.retryAt);
                }
            }).finally(() => {
                this.running--;
                this.controllers.delete(controller);
                if (job.generation === this.generation) this.notify();
                this.pump();
            });
        }
    }
}
