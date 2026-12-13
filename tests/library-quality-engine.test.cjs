const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, deferred } = require('./harness.cjs');

const codes = findings => Array.from(findings, item => item.code);

test('quality checks distinguish unavailable, missing, malformed and optional fields', async () => {
    const { inspectCard } = await fixture().load('modules/library-quality-engine.js');
    assert.deepEqual(codes(inspectCard(null)), ['card-unavailable']);
    assert.deepEqual(codes(inspectCard(null, { image: 'missing' })), ['card-unavailable', 'missing-image']);
    const broken = inspectCard({ spec: 'chara_card_v2', data: 'broken' }, { image: 'present' });
    assert.deepEqual(codes(broken), ['invalid-data', 'fields-unavailable']);
    const minimal = inspectCard({ name: 'N', description: 'x', first_mes: '', alternate_greetings: ['Hi'], tags: [] }, { image: 'present' });
    assert.deepEqual(codes(minimal), []);
    const legacy = inspectCard({ name: 'N', first_mes: '', data: { first_mes: 'Nested greeting' }, description: 'x' }, { image: 'present' });
    assert.equal(codes(legacy).includes('missing-greeting'), false);
    const missing = inspectCard({ name: '', description: '', first_mes: '', tags: [' tag ', 'TAG', 3] });
    assert.deepEqual(codes(missing), ['missing-name', 'missing-description', 'missing-greeting', 'invalid-tag', 'duplicate-tags', 'tag-whitespace', 'image-unknown']);
    assert.equal(missing.find(x => x.code === 'missing-description').severity, 'recommendation');
    assert.equal(missing.find(x => x.code === 'image-unknown').severity, 'unavailable');
    const invalid = inspectCard({ name: 5, data: { extensions: 'broken' }, tags: 'one', first_mes: 4 }, { image: 'missing', links: [{ id: '' }] });
    for (const code of ['invalid-extensions', 'invalid-name', 'invalid-first-mes', 'invalid-tags', 'missing-image', 'invalid-link-id:unknown']) assert.ok(codes(invalid).includes(code));
});

test('scan bounds concurrent reads, reports failures, and stops after cancellation', async () => {
    const { scanCards } = await fixture().load('modules/library-quality-engine.js');
    let running = 0, peak = 0;
    const scan = await scanCards([0, 1, 2, 3, 4], { concurrency: 2, async load(n) {
        peak = Math.max(peak, ++running);
        await new Promise(r => setTimeout(r, 1));
        running--;
        if (n === 2) throw Error('synthetic failure');
        return { card: { name: 'N', description: 'x', first_mes: 'hi' }, checks: { image: 'present' } };
    }});
    assert.equal(peak, 2);
    assert.equal(scan.completed, 5);
    assert.deepEqual(codes(scan.results[2].findings), ['card-unavailable']);
    const controller = new AbortController(), gate = deferred();
    const pending = scanCards([1, 2, 3], { concurrency: 1, signal: controller.signal, load: () => gate.promise });
    controller.abort(); gate.resolve({ card: {} });
    const cancelled = await pending;
    assert.equal(cancelled.cancelled, true);
    assert.equal(cancelled.completed, 0);
});


test('unknown card formats are unavailable rather than called corrupt', async () => {
    const {inspectCard}=await fixture().load('modules/library-quality-engine.js');
    const findings=inspectCard({spec:'future_format',data:{name:7,extensions:'unknown'}});
    assert.deepEqual(codes(findings),['unsupported-card-format']);
    assert.equal(findings[0].severity,'unavailable');
});
