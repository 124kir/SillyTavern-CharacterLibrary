const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./harness.cjs');

test('insights preserve unknowns, deduplicate tags and map metrics back to cards', async () => {
    const { summarizeCard, aggregateInsights } = await fixture().load('modules/library-insights.js');
    const rows = [
        summarizeCard({ name: 'One', creator: 'Writer', description: 'Hello', first_mes: 'Hi', tags: ['fantasy', 'fantasy'], date_added: '2026-11-01' }, 'Provider', true, 2048),
        summarizeCard({ name: 'Two', tags: [], date_added: 'not-a-date' }),
        summarizeCard(null),
    ];
    const r = aggregateInsights(rows);
    assert.equal(r.total, 3);
    assert.deepEqual(Array.from(r.unavailable), [2]);
    assert.deepEqual(Array.from(r.sources.get('Provider')), [0]);
    assert.deepEqual(Array.from(r.sources.get('Unlinked')), [1]);
    assert.deepEqual(Array.from(r.tags.get('fantasy')), [0]);
    assert.deepEqual(Array.from(r.fileSizes.get('< 100 KiB')), [0]);
    assert.deepEqual(Array.from(r.fileSizes.get('Unknown')), [1]);
    assert.deepEqual(Array.from(r.months.get('2026-11')), [0]);
    assert.deepEqual(Array.from(r.months.get('Unknown')), [1]);
    assert.deepEqual(Array.from(r.fields.get('description:empty')), [1]);
});


test('chunked aggregation matches the synchronous result and can be cancelled', async () => {
    const { summarizeCard, aggregateInsights, aggregateInsightsAsync } = await fixture().load('modules/library-insights.js');
    const rows = Array.from({ length: 45 }, (_, i) => summarizeCard({ name: 'N' + i, tags: ['synthetic'] }));
    const plain = aggregateInsights(rows), chunked = await aggregateInsightsAsync(rows, { chunkSize: 7 });
    for (const key of ['sources', 'creators', 'tags', 'months', 'sizes', 'fileSizes', 'fields', 'linked']) {
        assert.equal(JSON.stringify(Array.from(chunked[key])), JSON.stringify(Array.from(plain[key])));
    }
    let checks = 0;
    assert.equal(await aggregateInsightsAsync(rows, { chunkSize: 5, shouldCancel: () => ++checks > 8 }), null);
});


test('multiple sources and uncertain metadata remain distinct in insights', async () => {
    const { summarizeCard, aggregateInsights } = await fixture().load('modules/library-insights.js');
    const row = summarizeCard({ name: 'Multi' }, ['One', 'Two'], false);
    const result = aggregateInsights([row]);
    assert.deepEqual(Array.from(result.sources.get('One')), [0]);
    assert.deepEqual(Array.from(result.sources.get('Two')), [0]);
    assert.deepEqual(Array.from(result.sources.get('Unknown')), [0]);
    assert.deepEqual(Array.from(result.linked.get('Linked')), [0]);
});
