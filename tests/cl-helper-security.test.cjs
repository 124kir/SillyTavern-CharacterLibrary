const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createHash } = require('node:crypto');
const { mkdtempSync, mkdirSync, readFileSync, writeFileSync, symlinkSync, linkSync, readdirSync } = require('node:fs');
const { createWorkspace } = require('./test-workspace.cjs');
const workspace = createWorkspace('helper-security');
after(() => workspace.finish());
const { join } = require('node:path');

const routes = new Map();
before(async () => {
    const { init } = await import('../extras/cl-helper/index.js');
    const router = {};
    for (const method of ['get', 'post', 'patch', 'delete']) {
        router[method] = (paths, handler) => {
            for (const path of [paths].flat()) routes.set(method + ' ' + path, handler);
        };
    }
    await init(router);
});

async function request(route, { handle, directories, headers = {}, ...fields } = {}) {
    const response = Object.assign(new EventEmitter(), {
        code: 200,
        headers: new Map(),
        status(code) { this.code = code; return this; },
        set(name, value) { this.headers.set(name, value); return this; },
        type(value) { return this.set('Content-Type', value); },
        json(value) { this.body = value; return this; },
        send(value) { this.body = value; return this; },
        sendStatus(code) { return this.status(code); },
        end() { return this; },
    });
    const req = {
        headers, method: route.split(' ')[0].toUpperCase(), params: [], url: '/',
        user: handle && { profile:{ handle }, directories },
        get: name => headers[name.toLowerCase()],
        ...fields,
    };
    await routes.get(route)(req, response);
    return response;
}

const storage = 'post /library-storage-cas';
const name = '_cl_smart_collections.json';
const empty = JSON.stringify({ version:1, collections:[] });
const updated = JSON.stringify({ version:1, collections:[{ id:'synthetic' }] });

function profile() {
    const root = mkdtempSync(join(workspace.data, 'cl-rc1-synthetic-'));
    const files = join(root, 'user', 'files');
    mkdirSync(files, { recursive:true });
    return { root, files };
}

test('CAS writes only within the current profile, rejects stale data and leaves no temporary files', async () => {
    const a = profile(), b = profile();
    for (const [handle, directories] of [['a', a], ['b', b]]) {
        const response = await request(storage, { handle, directories, body:{ name, expected:null, data:empty } });
        assert.equal(response.code, 200);
    }
    assert.equal((await request(storage, { handle:'a', directories:a, body:{ name, expected:empty, data:updated } })).code, 200);
    assert.equal((await request(storage, { handle:'a', directories:a, body:{ name, expected:empty, data:empty } })).code, 409);
    assert.equal(readFileSync(join(a.files, name), 'utf8'), updated);
    assert.equal(readFileSync(join(b.files, name), 'utf8'), empty);
    assert.deepEqual(readdirSync(a.files), [name]);
    assert.equal((await request(storage, { body:{ name, expected:null, data:empty } })).code, 403);
    assert.equal((await request(storage, { handle:'a', directories:a, body:{ name:'unexpected.json', expected:updated, data:empty } })).code, 400);
    assert.equal((await request(storage, { handle:'a', directories:a, body:{ name, expected:updated, data:'x' } })).code, 400);
    assert.equal((await request(storage, {
        handle:'a', directories:a, body:{ name, expected:updated, data:JSON.stringify({version:1, collections:['\u044f'.repeat(1_000_000)]}) },
    })).code, 413);
});

test('CAS refuses redirected profile directories and linked documents without changing either profile', async () => {
    const a = profile(), b = profile();
    const original = join(b.files, name);
    writeFileSync(original, empty);
    const linked = join(b.root, 'linked-files');
    symlinkSync(a.files, linked, 'junction');
    const alias = join(a.files, name);
    linkSync(original, alias);
    for (const directories of [{root:b.root, files:linked}, a]) {
        const response = await request(storage, { handle:'a', directories, body:{ name, expected:empty, data:updated } });
        assert.equal(response.code, 403);
    }
    assert.equal(readFileSync(original, 'utf8'), empty);
    assert.equal(readFileSync(alias, 'utf8'), empty);
});

test('duplicate review CAS rejects card edits, mixed conflicts, unsafe paths and profile crossing', async () => {
    const route = 'post /duplicate-review-cas';
    const destination = '_cl_duplicate_review.json';
    const a = profile(), b = profile();
    for (const dir of [a,b]) {
        dir.characters = join(dir.root, 'characters');
        mkdirSync(dir.characters);
    }
    const hash = value => createHash('sha256').update(value).digest('hex');
    writeFileSync(join(a.characters, 'a.png'), 'synthetic card');
    writeFileSync(join(a.characters, 'b.png'), 'changed card');
    writeFileSync(join(b.characters, 'a.png'), 'other profile card');
    const doc = JSON.stringify({ version:1, reviews:{}, primaries:{}, quarantine:{}, rules:[], undo:null });
    const send = (overrides = {}, directories = a) => request(route, {
        handle:'test', directories, body:{ expected:null, data:doc, cards:[['a.png', hash('synthetic card')]], ...overrides },
    });
    assert.equal((await send({}, b)).code, 409);
    assert.equal((await send({ cards:[['../a.png', hash('synthetic card')]] })).code, 400);
    assert.equal((await send({ cards:[['a.png', hash('synthetic card')], ['a.png', hash('synthetic card')]] })).code, 400);
    const conflict = await send({ cards:[['a.png', hash('synthetic card')], ['b.png', hash('old card')]] });
    assert.equal(conflict.code, 409);
    assert.deepEqual(conflict.body.conflicts, ['b.png']);
    assert.deepEqual(readdirSync(a.files), []);
    const unstamped = JSON.stringify({ ...JSON.parse(doc), quarantine:{'b.png':hash('changed card')} });
    assert.equal((await send({ data:unstamped })).code, 400);
    assert.equal((await send()).code, 200);
    assert.equal((await send()).code, 409);
    assert.equal(readFileSync(join(a.files, destination), 'utf8'), doc);
    assert.deepEqual(readdirSync(b.files), []);
    assert.equal(readFileSync(join(a.characters, 'a.png'), 'utf8'), 'synthetic card');
    assert.equal(readFileSync(join(a.characters, 'b.png'), 'utf8'), 'changed card');
    const alias = join(a.characters, 'alias.png');
    linkSync(join(b.characters, 'a.png'), alias);
    assert.equal((await send({ expected:doc, cards:[['alias.png', hash('other profile card')]] })).code, 409);
    assert.equal((await request(storage, { handle:'a', directories:a, body:{ name:destination, expected:doc, data:doc } })).code, 400);
});

test('CharacterTavern never shares an authenticated session across profiles or with public Discovery', async t => {
    const upstream = [];
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        upstream.push({ url, options });
        return Response.json({ hits:[] });
    });
    const session = 'get /ct-session';
    const cookie = await request('post /ct-set-cookie', { handle:'a', body:{cookie:'fixture-session'} });
    assert.equal(cookie.code, 200);
    assert.equal((await request(session, { handle:'b' })).body.active, false);
    const route = 'get /ct-proxy/*';
    for (const [handle, publicOnly] of [['a', true], ['b', false], ['a', false]]) {
        const headers = { cookie:'synthetic-st-cookie', authorization:'synthetic-st-auth', 'x-csrf-token':'synthetic-st-csrf' };
        if (publicOnly) headers['x-cl-ct-public'] = '1';
        const response = await request(route, { handle, headers, params:['search/cards/__data.json'] });
        assert.equal(response.code, 200);
        assert.equal(response.headers.get('Cache-Control'), 'no-store');
    }
    assert.deepEqual(upstream.map(row => row.options.headers.Cookie), [undefined, undefined, 'session=fixture-session']);
    assert.ok(upstream.every(row => row.url.startsWith('https://character-tavern.com/') && row.options.redirect === 'error'));
    assert.ok(upstream.every(row => !('authorization' in row.options.headers) && !('x-csrf-token' in row.options.headers)));
    await request('post /ct-logout', { handle:'b' });
    assert.equal((await request(session, { handle:'a' })).body.active, true);
    await request('post /ct-logout', { handle:'a' });
});

test('public SpicyChat proxy bounds the decoded response and does not return an upstream HTML type', async t => {
    const path = 'get /spicy-public/:endpoint';
    let oversized = true;
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        assert.equal(url, 'https://prod.nd-api.com/v2/applications/spicychat');
        assert.equal(options.redirect, 'error');
        return new Response(oversized ? new Uint8Array(8 * 1024 * 1024 + 1) : 'Unexpected catalog page',
            { headers:{'Content-Type':'text/html'} });
    });
    assert.equal((await request(path, { params:{ endpoint:'config' } })).code, 502);
    oversized = false;
    const response = await request(path, { params:{ endpoint:'config' } });
    assert.equal(response.headers.get('Content-Type'), 'application/json');
    assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
});

test('JanitorAI browser routes keep account state at the configured owner and require an allowed CDP origin', async t => {
    const upstream = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected fetch'); });
    const route = 'post /janitorai-browser-session';
    const owner = process.env.CL_JANITORAI_PROFILE || 'default-user';
    const others = [{profile:{handle:owner, admin:false}}, {profile:{handle:owner + '-other', admin:true}}];
    for (const user of others) {
        assert.equal((await request(route, { user, body:{managed:true} })).code, 403);
        assert.equal((await request('get /janitorai-managed/status', { user })).code, 403);
    }
    const user = {profile:{handle:owner, admin:true}};
    const response = await request(route, { user, body:{ endpoint:'http://not-configured.invalid' } });
    assert.ok(response.code >= 400);
    assert.equal(upstream.mock.callCount(), 0);
});

test('helper self-update rejects upstream and mismatched release bundles', async () => {
    const extensions = join(profile().root, 'extensions');
    const extension = join(extensions, 'CharacterLibrary');
    const helper = join(extension, 'extras', 'cl-helper');
    mkdirSync(helper, { recursive:true });
    const pkg = JSON.parse(readFileSync(join(__dirname, '../extras/cl-helper/package.json'), 'utf8'));
    const admin = { profile:{ admin:true }, directories:{ extensions } };

    for (const [repository, extensionVersion] of [
        ['https://github.com/Sillyanonymous/SillyTavern-CharacterLibrary', pkg.characterLibraryVersion],
        [pkg.repository, '0.0.0'],
    ]) {
        writeFileSync(join(extension, 'manifest.json'), JSON.stringify({ version:extensionVersion }));
        writeFileSync(join(helper, 'package.json'), JSON.stringify({ ...pkg, repository }));
        const response = await request('post /self-update', { user:admin });
        assert.equal(response.code, 404);
        assert.match(response.body.error, /no compatible Character Library fork bundle/);
    }
    writeFileSync(join(extension, 'manifest.json'), JSON.stringify({ version:pkg.characterLibraryVersion }));
    writeFileSync(join(helper, 'package.json'), JSON.stringify(pkg));
    writeFileSync(join(helper, 'fingerprint-algorithms.js'), 'export {};');
    writeFileSync(join(helper, 'index.js'), Buffer.from([0]));
    const response = await request('post /self-update', { user:admin });
    assert.equal(response.code, 400);
    assert.match(response.body.error, /source index\.js: contains null bytes/);
});
