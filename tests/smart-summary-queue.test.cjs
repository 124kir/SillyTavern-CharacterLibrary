const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./harness.cjs');

async function setup(doc, send, limits = {}) {
    const { createSummaryQueue } = await fixture().load('modules/smart-summary-queue.js');
    const store = { read:async () => structuredClone(doc), change:async fn => { const copy = structuredClone(doc); const result = await fn(copy); doc = copy; return result; } };
    const queue = createSummaryQueue({ store, loadCard:async id => id, prepare:async () => ({ tokens:100, cost:0.01, hash:'h', language:'ru' }), send, limits });
    return { queue, read:store.read };
}

test('persists each completed operation and skips fresh or manually edited records', async () => {
    const calls = [];
    const x = await setup({ items:[{id:'a',state:'pending'},{id:'b',state:'pending'},{id:'c',state:'pending'}], records:{ b:{manual:true}, c:{hash:'h',language:'ru'} } }, async (_, item) => { calls.push(item.id); return {hash:'h',language:'ru'}; });
    await x.queue.run();
    const doc = await x.read();
    assert.deepEqual(calls, ['a']);
    assert.deepEqual(doc.items.map(x => x.state), ['done','skipped','skipped']);
    assert.equal(doc.records.b.manual, true);
});

test('pauses before exceeding budget and does not send the next request', async () => {
    let calls = 0;
    const x = await setup({ items:[{id:'a',state:'pending'},{id:'b',state:'pending'}], records:{} }, async () => { calls++; return {}; }, { requests:1 });
    await x.queue.run();
    const doc = await x.read();
    assert.equal(calls, 1);
    assert.equal(doc.state, 'paused');
    assert.equal(doc.pauseReason, 'budget');
    assert.equal(doc.items[1].state, 'pending');
});

test('network uncertainty and interrupted sends require manual review', async () => {
    const x = await setup({ items:[{id:'a',state:'pending'}], records:{} }, async () => { throw new Error('connection lost'); });
    await x.queue.run();
    assert.equal((await x.read()).items[0].state, 'uncertain');
    const y = await setup({ items:[{id:'b',state:'sending'}], records:{} }, async () => { throw Error('unexpected'); });
    await y.queue.recover();
    const doc = await y.read();
    assert.equal(doc.items[0].state, 'uncertain');
    assert.equal(doc.state, 'paused');
});

for (const action of ['pause','cancel']) {
    test(action + ' drains the active request and never starts another one', async () => {
        let entered, finish;
        const started = new Promise(resolve => { entered=resolve; });
        const response = new Promise(resolve => { finish=resolve; });
        const x = await setup({items:[{id:'a',state:'pending'},{id:'b',state:'pending'}],records:{}}, async () => { entered(); return response; });
        const work = x.queue.run();
        await started;
        x.queue[action]();
        finish({hash:'h',language:'ru'});
        await work;
        const doc = await x.read();
        assert.equal(doc.state,action === 'pause' ? 'paused' : 'cancelled');
        assert.equal(doc.items[0].state,'done');
        assert.equal(doc.items[1].state,'pending');
    });
}

async function concurrent(items, send, limits, parallel = 2) {
    const { createSummaryQueue } = await fixture().load('modules/smart-summary-queue.js');
    let doc = { items:items.map(id => ({id,state:'pending'})), reservedCost:0, reservedTokens:0, requests:0 };
    const store = { read:async () => structuredClone(doc), change:async edit => edit(doc) };
    const queue = createSummaryQueue({store,loadCard:async id => id,prepare:async () => ({cost:0.02,tokens:100}),send,limits,parallel});
    return { queue, read:store.read };
}

test('parallel claims persist the reservation before sending and stop on provider overrun', async () => {
    const calls = [];
    let releaseA, releaseB, both;
    const gateA = new Promise(resolve => { releaseA = resolve; });
    const gateB = new Promise(resolve => { releaseB = resolve; });
    const active = new Promise(resolve => { both = resolve; });
    const x = await concurrent(['a','b','c'], async (_,item) => {
        calls.push(item.id);
        const snapshot = await x.read();
        assert.equal(snapshot.items.find(value => value.id === item.id).state,'sending');
        if (calls.length === 2) both();
        return item.id === 'a' ? gateA : gateB;
    }, {cost:0.05, tokens:250});
    const work = x.queue.run();
    await active;
    releaseA({usage:{cost:0.10,input:120,output:40}});
    for (;;) {
        if ((await x.read()).state === 'paused') break;
        await new Promise(resolve => setImmediate(resolve));
    }
    releaseB({usage:{cost:0.015,input:50,output:20}});
    await work;
    const doc = await x.read();
    assert.deepEqual(calls,['a','b']);
    assert.equal(doc.pauseReason,'budget-overrun');
    assert.ok(Math.abs(doc.reservedCost - 0.115) < 1e-10);
    assert.ok(Math.abs(doc.overrun - 0.07) < 1e-10);
    assert.equal(doc.reservedTokens,230);
    assert.equal(doc.items[2].state,'pending');
});

test('token overrun and priced usage stop admission even when the provider omits its invoice', async () => {
    let calls = 0;
    const x = await concurrent(['a','b'], async () => {
        calls++;
        return {usage:{input:130,output:20,estimatedCost:0.0275}};
    }, {cost:1,tokens:140},1);
    await x.queue.run();
    const doc = await x.read();
    assert.equal(calls,1);
    assert.equal(doc.pauseReason,'budget-overrun');
    assert.equal(doc.reservedTokens,150);
    assert.equal(doc.reservedCost,0.0275);
    assert.equal(doc.usage.cost,undefined);
});

test('429 persists cooldown and keeps an undocumented reservation; an uncertain result is never replayed', async () => {
    const calls = [];
    const retryAfter = Date.now() + 60_000;
    const x = await concurrent(['a','b'], async (_,item) => {
        calls.push(item.id);
        throw Object.assign(new Error('HTTP 429'), { definite:true, retryAfter });
    }, {cost:0.02},1);
    await x.queue.run();
    assert.equal((await x.read()).retryAfter,retryAfter);
    assert.equal((await x.read()).pauseReason,'rate-limit');
    assert.equal((await x.read()).reservedCost,0.02);
    await assert.rejects(() => x.queue.run(), /Retry-After/);
    assert.deepEqual(calls,['a']);
    const y = await concurrent(['a','b'], async (_,item) => {
        calls.push(item.id);
        if (item.id === 'a') throw new Error('reset');
        return {};
    }, {cost:0.04},1);
    await y.queue.run();
    await y.queue.recover();
    await y.queue.run();
    const doc = await y.read();
    assert.equal(doc.items[0].state,'uncertain');
    assert.equal(doc.items[1].state,'done');
    assert.equal(doc.reservedCost,0.04);
    assert.deepEqual(calls,['a','a','b']);
});
