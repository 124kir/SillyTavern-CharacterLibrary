const { performance } = require('node:perf_hooks');
const { webcrypto } = require('node:crypto');
const { TextEncoder } = require('node:util');
const { fixture } = require('../tests/harness.cjs');
(async () => {
    const f = fixture({ globals: { crypto: webcrypto, TextEncoder } });
    const { scanCards } = await f.load('modules/library-quality-engine.js');
    const { summarizeCard, aggregateInsights } = await f.load('modules/library-insights.js');
    const { summarizeDuplicates, groupDuplicateSummaries } = await f.load('modules/library-quality-duplicates.js');
    const results = [];
    for (const count of [1000, 10000, 50000]) {
        const cards = Array.from({ length: count }, (_, i) => ({ avatar: `fixture-${i}.png`, name: `Fixture ${i}`, description: 'Synthetic description', first_mes: 'Synthetic greeting', tags: ['synthetic'] }));
        const opts = { load: async card => ({ card, checks: { image: 'present' } }), concurrency: 4,
            summarize: async card => ({ ...summarizeCard(card), duplicate: await summarizeDuplicates(card) }) };
        global.gc?.(); const before = process.memoryUsage().heapUsed;
        let maxLagMs = 0, peakHeap = before, last = performance.now();
        const timer = setInterval(() => { const now = performance.now(); maxLagMs = Math.max(maxLagMs, now - last - 10); last = now; peakHeap = Math.max(peakHeap, process.memoryUsage().heapUsed); }, 10);
        const start = performance.now(); const first = await scanCards(cards, opts); const scanMs = performance.now() - start;
        const groupStart=performance.now(); aggregateInsights(first.results.map(x=>x.summary)); groupDuplicateSummaries(first.results.map(x=>x.summary.duplicate)); const aggregateMs=performance.now()-groupStart;
        const after = process.memoryUsage().heapUsed;
        const again = performance.now(); await scanCards(cards, opts); const rescanMs = performance.now() - again;
        clearInterval(timer);
        const controller = new AbortController(); let requested;
        const cancellation = scanCards(cards, { ...opts, signal: controller.signal, onProgress(n) { if (n === 25) { requested = performance.now(); controller.abort(); } } });
        const stopped = await cancellation;
        results.push({ count, completed: first.completed, scanMs: +scanMs.toFixed(1), aggregateMs: +aggregateMs.toFixed(1), rescanMs: +rescanMs.toFixed(1), heapDeltaMiB: +((after-before)/1048576).toFixed(2), peakSampledHeapDeltaMiB:+((peakHeap-before)/1048576).toFixed(2), maxTimerLagMs: +Math.max(0,maxLagMs).toFixed(1), cancelMs: +(performance.now() - requested).toFixed(2), cancelCompleted: stopped.completed });
    }
    console.log(JSON.stringify({ scope: 'In-memory synthetic scan, signatures and aggregation only; excludes network, DOM and existing duplicate scanner', node: process.version, results }, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });
