const {test} = require('node:test');
const assert = require('node:assert/strict');
const {fixture,deferred} = require('./harness.cjs');

async function queue(run,wait) {
    const {DiscoveryImportQueue} = await fixture({real:['modules/providers/botbooru/download-queue.js', 'modules/library-job.js']}).load('modules/providers/discovery-import-queue.js');
    return new DiscoveryImportQueue({run,wait,onChange() {}});
}
const item = id => ({id,provider:'botbooru',name:'Synthetic ' + id});

test('processes one job at a time with a pause, distinguishes uncertain writes, and retries only failed jobs', async () => {
    const pause = deferred();
    const calls = [];
    const q = await queue(async ({id}, writing) => {
        calls.push(id);
        if (id === '1') { writing(); throw Error('Connection lost after write started'); }
        if (calls.length === 2) return {state:'failed',message:'Offline'};
        return {state:'imported'};
    }, () => pause.promise);
    q.add(item('1'));
    q.add(item('2'));
    assert.equal(q.add(item('2')),false);
    const pending = q.start();
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(calls,['1']);
    assert.equal(q.jobs[0].state,'uncertain');
    q.retry(q.jobs[0]);
    assert.equal(q.jobs[0].state,'uncertain');
    pause.resolve();
    await pending;
    assert.equal(q.jobs[1].state,'failed');
    q.retry(q.jobs[1]);
    assert.equal(q.jobs[1].state,'queued');
    await q.start();
    assert.deepEqual(calls,['1','2','2']);
    assert.equal(q.jobs[1].state,'imported');
});

test('cancelling pending work leaves the current write to complete', async () => {
    const writing = deferred();
    const calls = [];
    const q = await queue(async ({id}, write) => {
        calls.push(id);
        write();
        await writing.promise;
        return {state:'imported'};
    });
    q.add(item('1'));
    q.add(item('2'));
    const pending = q.start();
    q.cancelRemaining();
    writing.resolve();
    await pending;
    assert.deepEqual(calls,['1']);
    assert.equal(q.jobs[0].state,'imported');
    assert.equal(q.jobs[1].state,'cancelled');
});

test('cancels work before a write and keeps the job identity', async () => {
    const start = deferred();
    const q = await queue(async (_item, write, {signal}) => {
        await start.promise;
        signal.throwIfAborted();
        write();
    });
    q.add(item('before-write'));
    const pending = q.start();
    assert.equal(q.jobs[0].progress.phase, 'fetching');
    q.cancelRemaining();
    start.resolve();
    await pending;
    assert.equal(q.jobs[0].id, 'botbooru:before-write');
    assert.equal(q.jobs[0].type, 'discovery-import');
    assert.equal(q.jobs[0].state, 'cancelled');
    assert.equal(q.jobs[0].result, null);
});
