const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { fixture } = require('./harness.cjs');

test('resuming a pre-write job fences the first tab and a write intent cannot be replayed', async () => {
    const {createImportJournal, importJobState} = await fixture().load('modules/providers/import-journal.js');
    const scope = 'a'.repeat(64);
    let version = 0, jobs = [], fail = false;
    const api = { async apiRequest(_path, method, data) {
        if (method === 'GET') return Response.json({ scope, version, jobs });
        if (fail) return Response.json({}, { status:503 });
        if (data.version !== version) return Response.json({}, { status:409 });
        jobs = structuredClone(data.jobs);
        return Response.json({ scope, version:++version, jobs });
    } };
    const first = createImportJournal(api, randomUUID);
    const second = createImportJournal(api, randomUUID);
    const job = await first.enqueue(scope, { provider:'botbooru', id:'42', raw:{ token:'SHOULD NOT BE SAVED' } });
    assert.equal((await second.enqueue(scope, {provider:'botbooru', id:'42'})).id, job.id);
    assert.doesNotMatch(JSON.stringify(jobs), /TOKEN|raw/);
    const original = await first.begin(scope, job.id);
    const resumed = await second.begin(scope, job.id);
    await assert.rejects(first.checkpoint(scope, job.id, original.attempt, 'writing'), /another tab/);
    fail = true;
    await assert.rejects(second.checkpoint(scope, job.id, resumed.attempt, 'writing'), /write failed/);
    assert.equal(jobs[0].phase, 'fetching');
    fail = false;
    await second.checkpoint(scope, job.id, resumed.attempt, 'writing');
    assert.equal(importJobState(jobs[0].phase), 'uncertain');
    await assert.rejects(first.begin(scope, job.id), /Reconcile/);
    await second.reconcile(scope, job.id, resumed.attempt, 'writing', 'b'.repeat(64), 'Proof.png');
    await second.media(scope, job.id, resumed.attempt, 'media');
    assert.equal(importJobState((await first.read(scope)).jobs[0].phase), 'partial');
    await second.media(scope, job.id, resumed.attempt, 'media-completed');
    assert.equal(importJobState((await first.read(scope)).jobs[0].phase), 'imported');
    await assert.rejects(first.read('b'.repeat(64)), /profile changed/);
});
