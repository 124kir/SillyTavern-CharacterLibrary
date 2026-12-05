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

test('provider imports fence competing writers and verify a lost upload response before retry', async () => {
    const { prepareProviderImport } = await fixture().load('modules/providers/import-journal.js');
    const scope = 'a'.repeat(64);
    const revision = 'b'.repeat(64);
    let version = 0, jobs = [], saved;
    const api = { async apiRequest(path, method, data) {
        if (path.endsWith('-proof')) {
            assert.equal(data.scope, scope);
            return Response.json({ matches: saved?.avatar === data.avatar && saved.id === data.operation, revision });
        }
        if (method === 'GET') return Response.json({ scope, version, jobs });
        if (data.version !== version) return Response.json({}, { status:409 });
        jobs = structuredClone(data.jobs);
        return Response.json({ scope, version:++version, jobs });
    } };
    const prepare = (id = 'Author/Card') => prepareProviderImport(api, scope, { provider:'chub', id },
        async () => saved?.avatar, randomUUID);
    const first = await prepare();
    const competing = await prepare('author/card');
    assert.equal(first.id, competing.id);
    await assert.rejects(first.start(), /another tab/);
    await competing.start();
    assert.equal((await prepare()).uncertain, true);
    assert.equal(jobs.length, 1);
    saved = { id:competing.id, avatar:'Synthetic.png' };
    assert.equal((await prepare()).alreadySaved, true);
    assert.equal(jobs[0].phase, 'completed');
    assert.equal(jobs[0].revision, revision);
    const confirmedVersion = version;
    assert.equal((await prepare()).alreadySaved, true);
    assert.equal(version, confirmedVersion);

    const other = await prepare('author/second-card');
    await other.start();
    saved = { id:other.id, avatar:'Second.png' };
    await other.written(saved.avatar);
    assert.equal(await other.confirm(saved.avatar), true);
    assert.equal(jobs[1].phase, 'completed');
});
