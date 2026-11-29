const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./harness.cjs');

test('discovery scopes both operations to explicitly supported provider capabilities', async () => {
    const { createDiscoveryAdapters } = await fixture().load('modules/providers/discovery-adapters.js');
    const requests = [];
    const api = {};
    const legacy = { id: 'native-only', token: 'synthetic', search: () => assert.fail('native search called') };
    const provider = {
        id: 'fixture', name: 'Synthetic approved catalog', supportsImport: true,
        discovery: {
            search(input, core) { requests.push([input, core]); return { items: [], hasMore: false }; },
            details(item, signal, core, request) { return { item, signal, core, request }; },
        },
    };
    assert.equal(createDiscoveryAdapters([legacy], api).length, 0);
    const [adapter] = createDiscoveryAdapters([legacy, provider], api);
    assert.equal(adapter.id, 'fixture');
    assert.equal(adapter.canImport, false);
    const signal = new AbortController().signal;
    const request = (label, run) => run();
    const item = { id: 'synthetic-card' };
    const result = await adapter.search({ query: 'synthetic query', page: 2, signal, request });
    assert.equal(result.hasMore, false);
    assert.equal(requests.length, 1);
    assert.equal(requests[0][0].signal, signal);
    assert.equal(requests[0][0].request, request);
    assert.equal(requests[0][0].query, 'synthetic query');
    assert.equal(requests[0][1], api);
    assert.equal((await adapter.details(item, signal, request)).request, request);
});
