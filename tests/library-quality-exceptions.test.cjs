const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./harness.cjs');
function fakeStorage() {
    const files = new Map(); let fail = false;
    return { async existsMany(keys) { if (fail) throw Error('storage unavailable'); return keys.map(key => files.has(key)); }, async read(key) { return files.get(key) ?? null; }, async write(key, value) { if (fail) throw Error('storage unavailable'); files.set(key, value); }, fail() { fail = true; }, dump() { return JSON.stringify([...files]); } };
}
const hash = async text => `hash:${text.length}:${text.split('').reduce((n,c) => n + c.charCodeAt(0), 0)}`;
const entry = (avatar, finding) => ({ char: { avatar }, finding });

test('independent exceptions persist and expire when their evidence changes', async () => {
    const { createExceptions } = await fixture().load('modules/library-quality-exceptions.js');
    const storage = fakeStorage(), a = createExceptions(storage, hash), b = createExceptions(storage, hash);
    const finding = { code: 'duplicate-tags', target: 'tags', evidence: ['one', 'ONE'] };
    const other = { code: 'missing-name', target: 'name', evidence: '' };
    await Promise.all([a.accept('synthetic.png', finding), b.accept('other.png', other)]);
    assert.deepEqual(Array.from(await a.checkMany([entry('synthetic.png', finding), entry('other.png', other)])), [true, true]);
    assert.deepEqual(Array.from(await b.checkMany([entry('synthetic.png', {...finding, evidence:['two','TWO']})])), [false]);
    assert.equal(storage.dump().includes('one'), false);
    await a.remove('synthetic.png', finding);
    assert.deepEqual(Array.from(await a.checkMany([entry('synthetic.png', finding), entry('other.png', other)])), [false, true]);
});

test('storage errors and cancellation never report accepted findings', async () => {
    const { createExceptions } = await fixture({ globals: { DOMException } }).load('modules/library-quality-exceptions.js');
    const storage = fakeStorage(), store = createExceptions(storage, hash), finding = { code: 'x', target: 'name', evidence: null };
    storage.fail(); await assert.rejects(() => store.accept('synthetic.png', finding), /storage unavailable/);
    await assert.rejects(() => store.checkMany([entry('synthetic.png', finding)]), /storage unavailable/);
    const controller = new AbortController(); controller.abort();
    await assert.rejects(() => store.checkMany([entry('synthetic.png', finding)], controller.signal), /Cancelled/);
});
