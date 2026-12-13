const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, deferred } = require('./harness.cjs');

async function setup() {
    const { DiscoverySearch } = await fixture({ real: ['modules/providers/botbooru/download-queue.js'], globals: { DOMException } }).load('modules/providers/discovery-search.js');
    return DiscoverySearch;
}
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const find = (search, id) => search.snapshot().find(x => x.id === id);

test('independent failures, retry, pages and concurrency', async () => {
    const Search = await setup();
    const pending = [];
    let active = 0, peak = 0;
    const adapters = ['a', 'b', 'c'].map(id => ({
        id, search(args) {
            const d = deferred(); active++; peak = Math.max(peak, active);
            pending.push({ id, args, ...d });
            return d.promise.finally(() => active--);
        },
    }));
    const search = new Search(adapters, { concurrency: 2 });
    search.search({ sources: ['a', 'b', 'c'], query: 'synthetic' });
    await tick();
    assert.equal(pending.length, 2);
    pending[0].resolve({ items: ['a1'], hasMore: true });
    pending[1].reject(new Error('offline'));
    await tick();
    assert.equal(peak, 2);
    assert.equal(find(search, 'a').status, 'ready');
    assert.equal(find(search, 'b').status, 'error');
    assert.equal(pending[2].id, 'c');
    pending[2].resolve({ items: ['c1'], hasMore: false });
    await tick();
    assert.equal(search.loadMore('a'), true);
    assert.equal(search.retry('b'), true);
    await tick();
    assert.equal(pending[3].args.page, 2);
    assert.equal(pending[4].args.page, 1);
    pending[3].resolve({ items: ['a2'], hasMore: false });
    pending[4].resolve({ items: ['b1'], hasMore: false });
    await tick();
    assert.deepEqual(Array.from(find(search, 'a').items), ['a1', 'a2']);
    assert.equal(find(search, 'b').status, 'ready');
});

test('cancel and a newer query prevent old responses from changing current state', async () => {
    const Search = await setup();
    const pending = [];
    const search = new Search([{ id: 'a', search(args) {
        const d = deferred(); pending.push({ args, ...d }); return d.promise;
    }}], { concurrency: 2 });
    search.search({ sources: ['a'], query: 'old' });
    await tick();
    search.search({ sources: ['a'], query: 'new' });
    assert.equal(pending[0].args.signal.aborted, true);
    await tick();
    pending[1].resolve({ items: ['new'], hasMore: false });
    await tick();
    pending[0].resolve({ items: ['old'], hasMore: true });
    await tick();
    assert.deepEqual(Array.from(find(search, 'a').items), ['new']);
    search.cancel();
    assert.equal(find(search, 'a').status, 'ready');
});

test('invalid responses fail explicitly and queued work can be cancelled', async () => {
    const Search = await setup();
    const d = deferred();
    const search = new Search([
        { id: 'a', search: () => d.promise },
        { id: 'b', search: () => { throw new Error('must not start'); } },
    ], { concurrency: 1 });
    search.search({ sources: ['a', 'b'] });
    await tick();
    search.cancel();
    d.resolve({ items: [], hasMore: false });
    await tick();
    assert.equal(find(search, 'a').status, 'cancelled');
    assert.equal(find(search, 'b').status, 'cancelled');
    search.search({ sources: ['a'] });
    await tick();
    // The same settled promise remains valid; this tests invalid results separately.
    const bad = new Search([{ id: 'x', search: () => ({}) }]);
    bad.search({ sources: ['x'] });
    await tick();
    assert.equal(find(bad, 'x').status, 'error');
    assert.match(find(bad, 'x').error, /Invalid search response/);
});

test('an adapter honoring abort frees a slot for the new query', async () => {
    const Search = await setup();
    const calls = [];
    const search = new Search([{ id: 'a', search(args) {
        const d = deferred();
        args.signal.addEventListener('abort', () => d.reject(new Error('aborted')), { once: true });
        calls.push({ args, ...d });
        return d.promise;
    }}], { concurrency: 1 });
    search.search({ sources: ['a'], query: 'old' });
    await tick();
    search.search({ sources: ['a'], query: 'new' });
    await tick();
    assert.equal(calls.length, 2);
    assert.equal(calls[1].args.query, 'new');
    calls[1].resolve({ items: ['new'], hasMore: false });
    await tick();
    assert.deepEqual(Array.from(find(search, 'a').items), ['new']);
});

test('a transport that ignores abort cannot hold the next query or timeout slot', async () => {
    const Search = await setup();
    const calls = [];
    const stale = deferred();
    const search = new Search([{ id:'a', search(args) {
        calls.push(args);
        if (args.query !== 'fresh') return stale.promise;
        return {items:[{id:'actual'}],hasMore:false};
    }}], {concurrency:1,timeoutMs:25});
    search.search({sources:['a'],query:'old'});
    await tick();
    search.search({sources:['a'],query:'fresh'});
    await tick();
    assert.equal(calls[0].signal.aborted,true);
    assert.equal(find(search,'a').items[0].id,'actual');
    search.search({sources:['a'],query:'hung'});
    await new Promise(resolve=>setTimeout(resolve,50));
    assert.equal(calls.at(-1).signal.reason.name,'TimeoutError');
    assert.match(find(search,'a').error,/timed out/);
    stale.resolve({items:[{id:'stale'}],hasMore:false});
    await tick();
    assert.equal(find(search,'a').status,'error');
});

test('normalization deduplicates within a source and caps accumulation independently', async () => {
    const Search = await setup();
    const run = ({page}) => ({items:page === 1 ? [{id:'11'},{id:'11'}] : [{id:'11'},{id:'12'},{id:'13'}],hasMore:true});
    const search = new Search([{id:'a',search:run},{id:'b',search:run}],{limit:2});
    search.search({sources:['a','b']});
    await tick();
    assert.equal(find(search,'a').items.length,1);
    assert.equal(find(search,'b').items.length,1);
    search.loadMore('a');
    await tick();
    assert.deepEqual(Array.from(find(search,'a').items,item=>item.id),['11','12']);
    assert.equal(find(search,'a').capped,true);
    assert.equal(search.loadMore('a'),false);
    assert.equal(find(search,'b').hasMore,true);
});

test('HTTP 429 and Retry-After survive a replacement search without affecting another source', async () => {
    const Search = await setup();
    let limited=0, ok=0;
    const search = new Search([
        {id:'a',search:()=>{ limited++; throw Object.assign(new Error('rate limited'),{status:429,retryAfter:'60'}); }},
        {id:'b',search:()=>{ ok++; return {items:[],hasMore:false}; }},
    ]);
    search.search({sources:['a','b'],query:'first'});
    await tick();
    const retryAt = find(search,'a').retryAt;
    assert.equal(find(search,'a').statusCode,429);
    assert.ok(retryAt-Date.now()>59000);
    assert.equal(search.retry('a'),false);
    search.search({sources:['a','b'],query:'second'});
    await tick();
    assert.equal(limited,1);
    assert.equal(ok,2);
    assert.equal(find(search,'a').retryAt,retryAt);
});
