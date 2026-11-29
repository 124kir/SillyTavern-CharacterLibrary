const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./harness.cjs');

test('profile storage batches existence checks and verifies independent writes', async () => {
    const files = new Map(); let failVerify = false, failWrite = false, observedSignal;
    const fetch = async (url, options) => {
        observedSignal = options.signal; const file = files.get(url.slice(1));
        return file == null ? new Response('', { status: 404 }) : new Response(file, { status: 200 });
    };
    const { createQualityStorage } = await fixture({ globals: { fetch } }).load('modules/library-quality-storage.js');
    const api = { utf8ToBase64: value => value, apiRequest: async (url, _, payload, options) => {
        if (url === '/files/verify') { observedSignal=options.signal; if (failVerify) return new Response('',{status:503}); return new Response(JSON.stringify(Object.fromEntries(payload.urls.map(path=>[path,files.has(path)]))),{status:200}); }
        if (failWrite) return new Response('', { status: 500 });
        files.set('user/files/' + payload.name, payload.data); return new Response('{}', { status: 200 });
    }};
    const store = createQualityStorage(api), signal = new AbortController().signal;
    assert.deepEqual(Array.from(await store.existsMany(['a','b'], signal)), [false,false]); assert.equal(observedSignal, signal);
    await Promise.all([store.write('a','first'),store.write('b','second')]);
    assert.deepEqual(Array.from(await store.existsMany(['a','b'])), [true,true]);
    assert.equal(await store.read('a'), 'first'); assert.equal(await store.read('b'), 'second');
    await store.write('a', null); assert.equal(await store.read('a'), null);
    failWrite=true; await assert.rejects(()=>store.write('a','x'), /Could not save/);
    failVerify=true; await assert.rejects(()=>store.existsMany(['a']), /Could not check/);
});
