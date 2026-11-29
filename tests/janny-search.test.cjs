const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./harness.cjs');

const jannyApi = 'modules/providers/janny/janny-api.js';
const searchPage = 'https://jannyai.com/characters/search';
const asset = 'https://jannyai.com/_astro/client-config.fixture.js';
const searchApi = 'https://search.jannyai.com/multi-search';
const fixtureKey = 'a'.repeat(64);

function loadWithFetch(fetch) {
    return fixture({
        real: ['modules/providers/provider-utils.js'],
        stubs: { 'modules/core-api.js': { default: {} } },
        globals: { fetch },
    }).load(jannyApi);
}

test('JannyAI stops after bootstrap access is denied', async () => {
    const requests = [];
    const api = await loadWithFetch(async url => {
        requests.push(url);
        return new Response('Synthetic access denied', { status: 403 });
    });
    await assert.rejects(api.meiliMultiSearch(), error =>
        error.status === 403 && /Search setup is unavailable/.test(error.message));
    assert.deepEqual(requests, [searchPage]);
});

test('JannyAI requests no API data when configuration has no key', async () => {
    const requests = [];
    const api = await loadWithFetch(async url => {
        requests.push(url);
        return new Response(url === searchPage ? 'client-config.fixture.js' : '// key unavailable');
    });
    await assert.rejects(api.meiliMultiSearch(), /Search setup is unavailable/);
    assert.deepEqual(requests, [searchPage, asset]);
});

test('JannyAI keeps the runtime connection for an accessible public configuration', async () => {
    const requests = [];
    const api = await loadWithFetch(async (url, options) => {
        requests.push(url);
        if (url === searchPage) return new Response('client-config.fixture.js');
        if (url === asset) return new Response(JSON.stringify(fixtureKey));
        assert.equal(url, searchApi);
        assert.equal(options.headers.Authorization === 'Bearer ' + fixtureKey, true);
        assert.equal(JSON.parse(options.body).queries[0].q, 'Synthetic');
        return Response.json({ results: [{ hits: [] }] });
    });
    await api.meiliMultiSearch({ search: 'Synthetic' });
    await api.meiliMultiSearch({ search: 'Synthetic' });
    assert.deepEqual(requests, [searchPage, asset, searchApi, searchApi]);
});
