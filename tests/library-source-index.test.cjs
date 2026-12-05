const test = require('node:test');
const assert = require('node:assert/strict');

function provider(id) {
    return {
        id,
        getLinkInfo: char => char.data?.extensions?.[id] || null,
        getCharacterUrl: link => 'https://' + id + '.test/card/' + (link.fullPath ?? link.id),
        canHandleUrl: url => new URL(url).hostname === id + '.test' && new URL(url).pathname.startsWith('/card/'),
        parseUrl: url => new URL(url).pathname.slice('/card/'.length),
    };
}

test('confirmed source aliases retain distinct owners, revisions and conflicts', async () => {
    const { createLibrarySourceIndex } = await import('../modules/providers/library-source-index.js');
    const chub = provider('chub');
    const cheek = provider('chartavern');
    const datacat = provider('datacat');
    const index = createLibrarySourceIndex(() => [chub, cheek, datacat]);
    const card = (avatar, extensions, extra) => ({ avatar, name: 'Same Name', data: { extensions }, ...extra });
    index.reset([
        card('a.png', { chub: { id: 'key-1', fullPath: 'Person/Character' }, chartavern: { fullPath: 'alt/card' } }, { _sourceRevision: 'gen-1' }),
        card('b.png', { chub: { id: 'key-1', fullPath: 'person/character' } }),
        card('conflict.png', { chub: { id: 'wrong', fullPath: 'person/character' } }),
        card('stale.png', { chub: { id: 'stale', fullPath: 'person/older' } }, { stale: true }),
        card('datacat.png', { datacat: { id: 'external', sourceKind: 'saucepan' } }),
        card('unknown.png', {}),
    ]);
    const result = index.probe(chub, { id: 'key-1', fullPath: 'PERSON/character' });
    assert.equal(result.state, 'confirmed');
    assert.deepEqual(result.matches, [{ avatar: 'a.png', revision: 'gen-1' }, { avatar: 'b.png', revision: null }]);
    assert.deepEqual(result.conflicts.map(row => row.avatar), ['conflict.png']);
    assert.equal(index.probe(cheek, { fullPath: 'alt/card' }).state, 'confirmed');
    assert.equal(index.probe(cheek, { fullPath: 'person/character' }).state, 'absent');
    assert.equal(index.probe(chub, { fullPath: 'person/new', id: 'key-1' }).state, 'conflict');
    assert.equal(index.probe(chub, { url: 'https://chub.test/card/person/character?unused#section' }).state, 'confirmed');
    assert.equal(index.probe(chub, { fullPath: 'person/older' }).state, 'unknown');
    assert.equal(index.probe(chub, { name: 'Same Name' }).state, 'unknown');
    assert.equal(index.probe(datacat, { id: 'external', sourceKind: 'saucepan' }).state, 'confirmed');
    assert.equal(index.probe(datacat, { id: 'external', sourceKind: 'janitor' }).state, 'absent');

    const ids = index.browseIds('chub');
    assert.ok(ids.has('person/character'));
    index.remove('a.png');
    index.upsert(card('b.png', {}));
    assert.deepEqual(index.probe(chub, { id: 'key-1', fullPath: 'person/character' }).matches, []);
    index.reset([card('b.png', { chub: { id: 'new', fullPath: 'person/new' } })]);
    assert.equal(ids.has('person/character'), false);
    assert.ok(ids.has('person/new'));
});
