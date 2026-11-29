const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./harness.cjs');

async function setup(initial = null) {
    let disk = initial;
    let badRead = false;
    let failWrite = false;
    let writes = 0;
    let chain = Promise.resolve();
    const locks = { request(_name, fn) { const next = chain.then(fn); chain = next.catch(() => {}); return next; } };
    const api = { utf8ToBase64: s => s, async apiRequest(_url, _method, body) { writes++; if (failWrite) return { ok: false, status: 503 }; if (body.expected !== disk) return {ok:false,status:409}; disk = body.data; return { ok: true };  } };
    const fetchFile = async () => badRead ? { ok: false, status: 500 } : disk == null ? { ok: false, status: 404 } : { ok: true, status: 200, async text() { return disk; } };
    const f = fixture({ real: ['modules/collection-rules.js', 'modules/profile-cas-store.js'] });
    const { createCollectionStorage } = await f.load('modules/collection-storage.js');
    return { store: createCollectionStorage(api, { fetchFile, locks }), disk: () => disk, writes: () => writes, badRead: x => badRead = x, failWrite: x => failWrite = x };
}
const collection = id => ({ id, name: 'Example', mode: 'and', rules: [{ field: 'favorite', operator: 'is_true' }] });

test('collections survive reopening and independently locked concurrent edits', async () => {
    const f = await setup();
    await Promise.all([f.store.change(items => items.push(collection('one'))), f.store.change(items => items.push(collection('two')))]);
    assert.deepEqual(Array.from((await f.store.read()).collections, x => x.id), ['one', 'two']);
    await f.store.change(items => { items[0].name = 'Renamed'; items.splice(1, 1); });
    const reopened = await setup(f.disk());
    assert.equal((await reopened.store.read()).collections[0].name, 'Renamed');
    assert.equal((await reopened.store.read()).collections.length, 1);
});

test('storage failures never report success or overwrite unreadable data', async () => {
    const f = await setup('{invalid');
    await assert.rejects(f.store.change(items => items.push(collection('one'))));
    assert.equal(f.writes(), 0);
    f.badRead(true);
    await assert.rejects(f.store.change(() => {}));
    assert.equal(f.writes(), 0);
    const g = await setup();
    g.failWrite(true);
    await assert.rejects(g.store.change(items => items.push(collection('one'))));
    assert.equal(g.disk(), null);
});

test('rejects invalid or chat-based collections before writing', async () => {
    const f = await setup();
    await assert.rejects(f.store.change(items => items.push({ ...collection('one'), rules: [{ field: 'lastChat', operator: 'never' }] })));
    assert.equal(f.writes(), 0);
});
