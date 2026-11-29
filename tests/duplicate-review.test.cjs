const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');

let engine, storage, hashes;
const digest = async input => createHash('sha256').update(input).digest('hex');
const draft = (name, overrides = {}) => ({
    spec:'chara_card_v3', data:{ name, description:'A patient archivist restores waterlogged manuscripts beneath a tidal observatory.',
        first_mes:'Mind the stained glass as we climb the spiral staircase.', ...overrides },
});

before(async () => {
    [engine, storage, hashes] = await Promise.all([
        import('../modules/duplicate-review-engine.js'), import('../modules/duplicate-review-storage.js'),
        import('../modules/library-quality-duplicates.js'),
    ]);
});

async function row(avatar, card = draft(avatar), options = {}) {
    const cardHash = await digest(hashes.canonicalJson(card));
    return engine.summarizeReviewCard({ avatar }, {
        card, cardHash, fileHash:await digest(avatar + cardHash), digest, ...options,
    });
}

test('nested PNG, canonical JSON and definition matches occupy one review group with separate counts', async () => {
    const original = draft('Neris', { character_book:{ name:'Synthetic', entries:[{ keys:['map'], content:'A synthetic map.' }] } });
    const a = await row('a.png', original);
    const b = await row('b.png', { data:{...original.data}, spec:original.spec }, { fileHash:a.revision });
    const c = await row('c.png', { data:{...original.data}, spec:original.spec });
    const d = await row('d.png', { data:{...original.data, name:'Renamed', tags:['new']}, spec:original.spec });
    const { groups } = await engine.indexDuplicateReview([a,b,c,d]);
    assert.equal(groups.length, 1);
    assert.deepEqual(groups[0].matchCounts, { png:1, json:2, definition:3 });
    assert.equal(groups[0].matches, 6);
    assert.equal(groups[0].members.length, 4);
});

test('short cards and differing local character notes do not give definition-only identity', async () => {
    const tiny = [await row('a.png', draft('One', { description:'Quiet night', first_mes:'' })),
        await row('b.png', draft('Two', { description:'Quiet night', first_mes:'' }))];
    const notes = [await row('c.png', draft('Three', { extensions:{ depth_prompt:{ prompt:'A private local revision' } } })),
        await row('d.png', draft('Four', { extensions:{ depth_prompt:{ prompt:'A distinct local revision' } } }))];
    const result = await engine.indexDuplicateReview([...tiny, ...notes]);
    assert.deepEqual(result.insufficient.map(card => card.avatar), ['a.png', 'b.png']);
    assert.equal(result.groups.some(group => group.exact), false);
});

test('source ID matches are provider scoped and do not imply equal content', async () => {
    const rows = await Promise.all([
        row('a.png', draft('Neris'), { links:[{ provider:'spicychat', id:'42' }] }),
        row('b.png', draft('Other', { description:'Wolves patrol the granite pass.', first_mes:'' }), { links:[{ provider:'botbooru', id:'42' }] }),
        row('c.png', draft('Changed', { description:'A cartographer sails with amber sails.', first_mes:'' }), { links:[{ provider:'spicychat', id:'42' }] }),
    ]);
    const { groups } = await engine.indexDuplicateReview(rows);
    assert.deepEqual(groups.map(group => [group.category, group.members.map(row => row.avatar)]), [['source', ['a.png','c.png']]]);
    assert.equal(engine.suggestPrimary(groups[0]).conflicts[0], 'Content identity is unproven');
});

test('overlapping field pairs do not create a transitive group', async () => {
    const left = 'A patient astronomer indexes comet trails beside the copper observatory.';
    const right = 'The lighthouse keeper trades fragrant coffee for carved wooden boats.';
    const rows = await Promise.all([
        row('a.png', draft('A', { description:'', personality:left, first_mes:'' })),
        row('b.png', draft('B', { description:'', personality:left, first_mes:right })),
        row('c.png', draft('C', { description:'', first_mes:right })),
    ]);
    const { groups } = await engine.indexDuplicateReview(rows);
    assert.deepEqual(groups.map(group => group.members.map(row => row.avatar)), [['a.png','b.png'],['b.png','c.png']]);
});

test('a rescan keeps unchanged exact members reviewed after a sibling changes', async () => {
    const [a, b, c] = await Promise.all(['a.png','b.png','c.png'].map(name => row(name, draft('Atlas'))));
    const indexed = await engine.indexDuplicateReview([a,b,c]);
    const plan = storage.prepareReview(storage.emptyReview(), indexed.groups, 'confirm');
    assert.equal(storage.reviewStatus(plan.doc, indexed.groups[0]), 'confirm');
    const changed = await row('a.png', draft('Atlas', { character_version:'2.0' }));
    const next = await engine.indexDuplicateReview([changed,b,c]);
    assert.equal(storage.reviewStatus(plan.doc, next.groups[0]), 'partial');
    const renewed = storage.prepareReview(plan.doc, next.groups, 'confirm');
    assert.deepEqual(renewed.affected, ['a.png']);
    assert.equal(storage.reviewStatus(renewed.doc, next.groups[0]), 'confirm');
    assert.equal(storage.reviewStatus(storage.prepareUndo(renewed.doc).doc, next.groups[0]), 'partial');
});

test('conflicting primary features require a choice and quarantine stays reversible', async () => {
    const a = await row('a.png', draft('A', { creator_notes:'Local annotation' }), { tags:['local'] });
    const b = await row('b.png', draft('B', { extensions:{ fav:true } }), { playlistIds:['other'] });
    const { groups } = await engine.indexDuplicateReview([a,b]);
    const suggestion = engine.suggestPrimary(groups[0], ['favorite','notes']);
    assert.equal(suggestion.row.avatar,'b.png');
    assert.ok(suggestion.conflicts.some(reason => reason.includes('favor different')));
    const empty = storage.emptyReview();
    const skipped = storage.prepareReview(empty, groups, 'confirm');
    assert.equal(skipped.changes, 0);
    assert.match(skipped.skipped[0].reason, /choose a primary/i);
    const chosen = new Map([[groups[0].id,'b.png']]);
    const confirmed = storage.prepareReview(empty, groups, 'confirm', { selected:chosen }).doc;
    const quarantine = storage.prepareReview(confirmed, groups, 'quarantine', { selected:chosen });
    assert.deepEqual(quarantine.affected, ['a.png']);
    assert.equal(quarantine.doc.quarantine['a.png'], a.revision);
    assert.equal(storage.reviewStatus(quarantine.doc, groups[0]), 'confirm');
    assert.deepEqual(storage.prepareUndo(quarantine.doc).doc.quarantine, {});
    const remove = storage.prepareReview(quarantine.doc, [], 'remove', { removals:[{ avatar:'a.png', revision:null }] });
    assert.deepEqual(remove.cards, [['a.png', null]]);
    assert.deepEqual(remove.doc.quarantine, {});
    assert.equal(storage.prepareUndo(remove.doc).doc.quarantine['a.png'], a.revision);
});

test('a changed copy with new local notes requires a fresh explicit primary decision', async () => {
    const a = await row('a.png', draft('Atlas', { creator_notes:'Primary annotation' }));
    const b = await row('b.png', draft('Atlas', { creator_notes:'First local review' }), { tags:['distinct'] });
    const { groups } = await engine.indexDuplicateReview([a,b]);
    const prior = storage.prepareReview(storage.emptyReview(), groups, 'confirm', {
        selected:new Map([[groups[0].id, a.avatar]]),
    });
    const changed = await row('b.png', draft('Atlas', { creator_notes:'A new local edit' }), { tags:['distinct'] });
    const next = await engine.indexDuplicateReview([a,changed]);
    assert.equal(storage.reviewStatus(prior.doc, next.groups[0]), 'partial');
    assert.equal(storage.prepareReview(prior.doc, next.groups, 'confirm').changes, 0);
    const confirm = storage.prepareReview(prior.doc, next.groups, 'confirm', {
        selected:new Map([[next.groups[0].id, a.avatar]]),
    });
    assert.deepEqual(confirm.affected, [b.avatar]);
});

test('batch planning never quarantines an overlapping chosen primary', async () => {
    const [a,b,c] = await Promise.all(['a.png','b.png','c.png'].map(name => row(name)));
    const groups = [
        { id:'pair:a-b', category:'fields', members:[a,b] },
        { id:'pair:b-c', category:'fields', members:[b,c] },
    ];
    const chosen = new Map([[groups[0].id, a.avatar], [groups[1].id, b.avatar]]);
    const confirmed = storage.prepareReview(storage.emptyReview(), groups, 'confirm', { selected:chosen }).doc;
    const quarantine = storage.prepareReview(confirmed, groups, 'quarantine', { selected:chosen });
    assert.deepEqual(quarantine.affected, [c.avatar]);
    const alone = storage.prepareReview(confirmed, [groups[0]], 'quarantine', { selected:chosen });
    assert.equal(alone.changes, 0);
});

test('server conflict and unknown outcome each send one write without retry', async () => {
    let writes = 0;
    const snapshot = { raw:null, doc:storage.emptyReview() }, plan = { doc:snapshot.doc, cards:[] };
    const api = { async apiRequest() {
        writes++;
        return Response.json({ conflicts:['changed.png'] }, { status:409 });
    } };
    const conflict = await storage.saveReview(api, snapshot, plan);
    assert.deepEqual(conflict, { status:'conflict', cards:['changed.png'] });
    api.apiRequest = async () => { writes++; throw new Error('Connection closed'); };
    assert.equal((await storage.saveReview(api, snapshot, plan)).status, 'unknown');
    assert.equal(writes, 2);
});

test('indexing supports cancellation before publishing partial matches', async () => {
    const signal = new AbortController();
    const cards = [await row('a.png'),await row('b.png')];
    await assert.rejects(engine.indexDuplicateReview(cards, {
        signal:signal.signal, onProgress:() => signal.abort(),
    }), { name:'AbortError' });
});
