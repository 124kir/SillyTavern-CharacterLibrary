const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./harness.cjs');
const digest = async s => s;

test('duplicates use compact signatures and do not label empty cards exact', async () => {
    const { summarizeDuplicates, groupDuplicateSummaries } = await fixture().load('modules/library-quality-duplicates.js');
    const make = async (name, description, id) => summarizeDuplicates({ name, creator: 'Writer', description, data: { extensions: { version_uid: id } } }, [], digest);
    const rows = await Promise.all([make('Alice', 'same', 'a'), make('Alice', 'same', 'a'), make('Alice v2', 'changed', 'c'), make('Bob', '', 'd'), make('Bob', '', 'e')]);
    const result = groupDuplicateSummaries(rows);
    assert.deepEqual(Array.from(result.exact[0].indexes), [0, 1]);
    assert.equal(result.exact.length, 1);
    assert.deepEqual(Array.from(result.probable[0].indexes), [0, 1, 2]);
    assert.deepEqual(Array.from(result.probable[1].indexes), [3, 4]);
    assert.deepEqual(Array.from(result.identifiers[0].indexes), [0, 1]);
    const malformed = await summarizeDuplicates({ name: 'X', alternate_greetings: [7] }, [], digest);
    assert.equal(malformed.fingerprint, null);
});


test('group exceptions depend only on the relevant inputs', async () => {
    const { duplicateGroupEvidence } = await fixture().load('modules/library-quality-duplicates.js');
    const group={key:'synthetic-id', indexes:[1,2]};
    assert.equal(JSON.stringify(duplicateGroupEvidence('identifiers',group,'old')), JSON.stringify(duplicateGroupEvidence('identifiers',group,'new')));
    assert.equal(JSON.stringify(duplicateGroupEvidence('probable',group,'old')), JSON.stringify(duplicateGroupEvidence('probable',group,'new')));
    assert.notEqual(JSON.stringify(duplicateGroupEvidence('exact',group,'old')), JSON.stringify(duplicateGroupEvidence('exact',group,'new')));
});


test('exact PNG groups use local SHA-256 fingerprints', async () => {
    const crypto=require('node:crypto').webcrypto;
    const { hashPng, summarizeDuplicates, groupDuplicateSummaries } = await fixture({globals:{crypto}}).load('modules/library-quality-duplicates.js');
    const bytes=Uint8Array.from([97,98,99]);
    const hash=await hashPng(bytes);
    assert.equal(hash,'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    const a=await summarizeDuplicates({name:'A',description:'text'}, [], digest, hash);
    const b=await summarizeDuplicates({name:'B',description:'other'}, [], digest, hash);
    const result=groupDuplicateSummaries([a,b]);
    assert.deepEqual(Array.from(result.files[0].indexes),[0,1]);
});


test('card data hashes compare all parsed metadata independently of key order and PNG', async () => {
    const crypto = require('node:crypto').webcrypto;
    const { hashCardData, groupDuplicateSummaries } = await fixture({globals:{crypto, TextEncoder}}).load('modules/library-quality-duplicates.js');
    const one = { spec:'chara_card_v2', data:{name:'Synthetic', extensions:{unknown:{a:1,b:2}}, character_book:{entries:[{content:'one'}]}} };
    const reordered = { data:{character_book:{entries:[{content:'one'}]}, extensions:{unknown:{b:2,a:1}}, name:'Synthetic'}, spec:'chara_card_v2' };
    const changed = structuredClone(one); changed.data.extensions.unknown.a = 3;
    const a = await hashCardData(one), b = await hashCardData(reordered), c = await hashCardData(changed);
    assert.equal(a, b); assert.notEqual(a, c);
    const groups = groupDuplicateSummaries([
        { cardHash:a, fileHash:'png-1', identifiers:[] },
        { cardHash:b, fileHash:'png-2', identifiers:[] },
        { cardHash:c, fileHash:'png-3', identifiers:[] },
    ]);
    assert.deepEqual(Array.from(groups.cardData[0].indexes), [0, 1]);
    assert.equal(groups.files.length, 0);
});


test('content prefilter detects a renamed variant and requires substantive overlap', async () => {
    const { summarizeDuplicates, groupDuplicateSummaries, duplicateGroupEvidence } = await fixture().load('modules/library-quality-duplicates.js');
    const one = await summarizeDuplicates({name:'Alma',description:'Ancient clockmaker repairs silver machines beneath the northern observatory'}, [], digest);
    const two = await summarizeDuplicates({name:'Zeta',description:'Ancient clockmaker repairs silver machines beneath the northern observatory tonight'}, [], digest);
    const other = await summarizeDuplicates({name:'Zeta',description:'Ancient sailors travel through storms across the northern ocean'}, [], digest);
    const short = await summarizeDuplicates({name:'X',description:'Ancient clockmaker'}, [], digest);
    const groups = groupDuplicateSummaries([one,two,other,short], {includeContent:true});
    assert.deepEqual(Array.from(groups.content, g => Array.from(g.indexes)), [[0,1]]);
    const before = JSON.stringify(duplicateGroupEvidence('content',groups.content[0],one.fingerprint));
    const changed = await summarizeDuplicates({name:'Zeta',description:'Ancient clockmaker repairs silver machines beneath the northern observatory tomorrow'}, [], digest);
    const afterGroup = groupDuplicateSummaries([one,changed], {includeContent:true}).content[0];
    assert.notEqual(before,JSON.stringify(duplicateGroupEvidence('content',afterGroup,one.fingerprint)));
});


test('content matching is disabled by default', async () => {
    const {summarizeDuplicates, groupDuplicateSummaries}=await fixture().load('modules/library-quality-duplicates.js');
    const rows=await Promise.all(['One','Two'].map(name=>summarizeDuplicates({name,description:'Ancient clockmaker repairs silver machines beneath the northern observatory'},[],digest)));
    assert.equal(groupDuplicateSummaries(rows).content.length,0);
    assert.equal(groupDuplicateSummaries(rows,{includeContent:true}).content.length,1);
});
