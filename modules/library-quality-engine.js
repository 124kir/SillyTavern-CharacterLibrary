import { inspectCard } from '../extras/cl-helper/fingerprint-algorithms.js';
export { inspectCard };

/** Bounded parallel reads; callers control access and cancellation. */
export async function scanCards(items, { load, inspect = inspectCard, summarize = () => null, signal, onProgress = () => {}, concurrency = 4, yieldEvery = 25 } = {}) {
    if (typeof load !== 'function') throw new TypeError('load must be a function');
    const results = new Array(items.length);
    let cursor = 0, completed = 0;
    async function worker() {
        while (!signal?.aborted) {
            const index = cursor++;
            if (index >= items.length) return;
            try {
                const loaded = await load(items[index], signal);
                if (signal?.aborted) return;
                results[index] = { item: items[index], findings: await inspect(loaded.card, loaded.checks), summary: await summarize(loaded.card, loaded.checks) };
            } catch (error) {
                if (signal?.aborted) return;
                results[index] = { item: items[index], findings: await inspect(null), summary: await summarize(null) };
            }
            completed++;
            onProgress(completed, items.length);
            if (completed % yieldEvery === 0) await new Promise(resolve => setTimeout(resolve, 0));
        }
    }
    await Promise.all(Array.from({ length: Math.min(items.length, Math.max(1, concurrency | 0)) }, worker));
    return { results: results.filter(Boolean), completed, cancelled: !!signal?.aborted };
}
