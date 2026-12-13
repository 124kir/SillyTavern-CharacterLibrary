
'use strict';

const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createWorkspace } = require('./test-workspace.cjs');
const { join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { createHash } = require('node:crypto');

const { registerHooks } = require('node:module');
const nativeOpen = require('node:fs/promises').open;
let blockedOpen;
let partialWrite;
globalThis.libraryTestOpen = async (filename, ...args) => {
    if (partialWrite && args[0] === 'wx' && /[\\/]\.cl-media-/.test(filename)) {
        const handle = await nativeOpen(filename, ...args);
        return {
            async writeFile(data) {
                await handle.writeFile(data.subarray(0, 12));
                throw Object.assign(new Error('Synthetic partial disk write'), { code:'ENOSPC' });
            },
            close: () => handle.close(),
        };
    }
    if (blockedOpen && filename.endsWith(blockedOpen.suffix)) {
        const { code } = blockedOpen;
        blockedOpen = null;
        throw Object.assign(new Error('Synthetic transient read failure'), { code });
    }
    return nativeOpen(filename, ...args);
};
const wrappedFs = 'data:text/javascript,' + encodeURIComponent(
    "export * from 'node:fs/promises'; export const open = (...args) => globalThis.libraryTestOpen(...args);"
);
registerHooks({ resolve(specifier, context, next) {
    if (specifier === 'node:fs/promises' && context.parentURL?.includes('/extras/cl-helper/index.js')) {
        return { url: wrappedFs, shortCircuit: true };
    }
    return next(specifier, context);
} });

const routes = new Map();
const workspace = createWorkspace('index-acceptance');
const root = workspace.data;
after(() => workspace.finish());
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPQTFoLAAHwATlNFrC4AAAAAElFTkSuQmCC', 'base64');
const cacheFile = 'cl-library-index-v2.json';
const current = 'get /library-index';
let writePng;

function profile(name) {
    const home = join(root, name);
    const characters = join(home, 'characters');
    const userImages = join(home, 'user', 'images');
    const chats = join(home, 'chats');
    fs.mkdirSync(chats, { recursive: true });
    fs.mkdirSync(characters, { recursive: true });
    fs.mkdirSync(userImages, { recursive: true });
    return { root: home, characters, userImages, chats };
}

before(async () => {
    const st = resolve(process.env.CL_PERF_ST || resolve(__dirname, '../../acceptance-st'));
    process.chdir(st);
    globalThis.DATA_ROOT = root;
    profile('default-user');
    await import(pathToFileURL(join(st, 'src', 'fetch-patch.js')).href);
    ({ write: writePng } = await import(pathToFileURL(join(st, 'src', 'character-card-parser.js')).href));
    const { init } = await import('../extras/cl-helper/index.js');
    const router = {};
    for (const verb of ['get', 'post', 'patch', 'delete']) {
        router[verb] = (names, handler) => {
            for (const name of [names].flat()) routes.set(verb + ' ' + name, handler);
        };
    }
    await init(router);
});

async function request(route, directories, { params = {}, query = {}, body, headers = {}, method } = {}) {
    const result = {
        statusCode: 200, headers: {},
        status(code) { this.statusCode = code; return this; },
        set(name, value) { this.headers[name] = value; return this; },
        type(name) { return this.set('Content-Type', name); },
        send(body) { this.body = body; return this; },
        sendStatus(code) { return this.status(code).send(); },
        json(body) { return this.send(body); },
    };
    await routes.get(route)({ user: directories && { directories }, params, query, body, headers, method }, result);
    return result;
}

function card(name, extra = {}) {
    return {
        spec: 'chara_card_v2', spec_version: '2.0',
        data: {
            name, creator: 'Synthetic author', description: 'Private definition from a synthetic fixture'.repeat(12),
            creator_notes: 'Synthetic searchable notes', personality: 'Patient', first_mes: 'Hi',
            tags: ['Synthetic'], nickname: 'Fixture nickname',
            extensions: { fav: true, gallery_id: 'gallery-key', version_uid: 'stable-key',
                chub: { id: 'public-id', full_path: 'fixture/card', pageName: 'Fixture listing', token: 'FAKE_TOKEN' },
                another_extension: { password: 'FAKE_PASSWORD' }, apiKey: 'FAKE_API_KEY',
            },
            ...extra,
        },
        chat: 'FAKE_CHAT_NAME_TO_EXCLUDE',
    };
}

function save(directories, name, data) {
    const bytes = writePng(png, JSON.stringify(data));
    fs.writeFileSync(join(directories.characters, name), bytes);
    return bytes;
}

test('reuses unchanged PNGs and emits deltas for edit, rename, delete and import', async () => {
    const p = profile('deltas');
    const one = save(p, 'a.png', card('Before'));
    save(p, 'b.png', card('Rename'));
    save(p, 'c.png', card('Delete'));
    const first = await request(current, p);
    assert.equal(first.statusCode, 200);
    assert.equal(first.body.parsed, 3);
    assert.equal(first.body.persistent, true);
    assert.deepEqual(first.body.rows.map(row => row.avatar), ['a.png', 'b.png', 'c.png']);
    const row = first.body.rows[0];
    assert.equal(row._tokenEstimate, Math.round(('Private definition from a synthetic fixture'.length * 12 + 9) / 4));
    assert.equal(row.extensions.chub.full_path, 'fixture/card');
    assert.equal(row.extensions.gallery_id, 'gallery-key');
    assert.equal(row._recommendationDescription.length, 400);
    const cache = join(p.root, cacheFile);
    const before = fs.readFileSync(cache, 'utf8');
    assert.doesNotMatch(before, /FAKE_(TOKEN|PASSWORD|API_KEY|CHAT_NAME)/);
    assert.deepEqual(fs.readFileSync(join(p.characters, 'a.png')), one);
    const unchanged = await request(current, p, { query: { since: first.body.revision } });
    assert.equal(unchanged.body.unchanged, true);
    assert.equal(unchanged.body.parsed, 0);
    assert.equal(fs.readFileSync(cache, 'utf8'), before);

    const editedPath = join(p.characters, 'a.png');
    const old = fs.statSync(editedPath);
    // Keep length and restore mtime. The ctime/inode signature catches this external edit.
    const edited = save(p, 'a.png', card('After!'));
    assert.equal(edited.length, one.length);
    fs.utimesSync(editedPath, old.atime, old.mtime);
    fs.renameSync(join(p.characters, 'b.png'), join(p.characters, 'd.png'));
    fs.unlinkSync(join(p.characters, 'c.png'));
    save(p, 'e.png', card('Import'));

    const options = { query: { since: first.body.revision } };
    const [left, right] = await Promise.all([request(current, p, options), request(current, p, options)]);
    assert.deepEqual(left.body, right.body);
    assert.deepEqual(left.body.removed, []);
    assert.equal(left.body.missing, 2);
    assert.deepEqual(left.body.upserts.map(row => [row.avatar, row.name]),
        [['a.png', 'After!'], ['d.png', 'Rename'], ['e.png', 'Import'], ['b.png', 'Rename'], ['c.png', 'Delete']]);
    const confirmed = await request(current, p, { query: { since: left.body.revision } });
    assert.deepEqual(confirmed.body.removed, ['b.png', 'c.png']);
    assert.deepEqual(left.body.changes.map(({ avatar, type }) => [avatar, type]), [
        ['a.png', 'metadata'], ['a.png', 'updated'], ['d.png', 'added'], ['e.png', 'added'],
        ['b.png', 'unavailable'], ['c.png', 'unavailable'],
    ]);
    assert.deepEqual(confirmed.body.changes, [
        { avatar: 'd.png', previousAvatar: 'b.png', type: 'renamed' },
        { avatar: 'c.png', type: 'removed' },
    ]);
    const lostGeneration = await request(current, p, options);
    assert.deepEqual(lostGeneration.body.rows.map(row => row.avatar), ['a.png', 'd.png', 'e.png']);
    assert.equal(lostGeneration.body.changes, undefined);
    const replay = await request(current, p, { query: { since: confirmed.body.revision } });
    assert.equal(replay.body.unchanged, true);
    assert.equal(replay.body.changes, undefined);
    assert.equal(left.body.parsed, 3);
    assert.equal(left.headers['Cache-Control'], 'private, no-store');
    assert.deepEqual(fs.readFileSync(editedPath), edited);
});

test('writes escaped snapshot batches with a legacy-compatible checksum', async () => {
    const p = profile('snapshot-batches');
    for (let i = 0; i < 260; i++) save(p, 'entry-' + String(i).padStart(3, '0') + '.png', card('Кот №' + i + ' "\\🐈"'));
    const indexed = await request(current, p);
    const snapshot = JSON.parse(fs.readFileSync(join(p.root, cacheFile), 'utf8'));
    assert.equal(snapshot.version, 2);
    assert.equal(snapshot.revision, indexed.body.revision);
    assert.equal(snapshot.checksum, createHash('sha256').update(snapshot.entries).digest('hex'));
    assert.deepEqual(JSON.parse(snapshot.entries).map(entry => entry.row), JSON.parse(JSON.stringify(indexed.body.rows)));
});

test('rejects unauthorized and redirected paths and excludes broken cards', async () => {
    const a = profile('account-a');
    const b = profile('account-b');
    save(a, 'same.png', card('From A'));
    save(b, 'same.png', card('From B'));
    fs.writeFileSync(join(a.characters, 'broken.png'), 'Not a PNG');
    const privateFixture = save(b, 'linked.png', card('Linked fixture'));
    assert(privateFixture.length > 0);
    fs.linkSync(join(b.characters, 'linked.png'), join(a.characters, 'hardlink.png'));
    // Keep a simple multi-account fixture as well as a directory junction.
    const alias = join(a.root, 'redirected');
    fs.symlinkSync(b.characters, alias, 'junction');

    assert.equal((await request(current)).statusCode, 403);
    assert.equal((await request(current, { ...a, characters: alias })).statusCode, 403);
    assert.equal((await request(current, { ...a, characters: b.characters })).statusCode, 403);
    assert.equal((await request(current, a, { query: { since: '../b' } })).statusCode, 400);
    const left = await request(current, a);
    const right = await request(current, b);
    assert.deepEqual(left.body.rows.map(row => row.name), ['From A']);
    assert.equal(left.body.rejected, 2);
    assert.deepEqual(right.body.rows.map(row => row.name), ['From B']);
    assert.notEqual(left.body.revision, right.body.revision);
    assert.equal((await request(current, b, { query: { since: left.body.revision } })).body.rows[0].name, 'From B');
});

test('recovers removed and corrupted snapshots and tolerates an unwritable destination', async () => {
    const p = profile('cache-recovery');
    const original = save(p, 'avatar.png', card('Rebuild'));
    const filename = join(p.root, cacheFile);
    fs.writeFileSync(filename, '{"entries":"broken snapshot"}');
    const first = await request(current, p);
    assert.equal(first.body.rows[0].name, 'Rebuild');
    assert.equal(first.body.parsed, 1);
    for (const remove of [true, false]) {
        if (remove) fs.unlinkSync(filename);
        else fs.writeFileSync(filename, '[invalid');
        const rebuilt = await request(current, p);
        assert.equal(rebuilt.body.persistent, true);
        assert.equal(rebuilt.body.parsed, 0);
        const cache = JSON.parse(fs.readFileSync(filename, 'utf8'));
        assert.equal(cache.checksum, createHash('sha256').update(cache.entries).digest('hex'));
    }
    fs.unlinkSync(filename);
    fs.mkdirSync(filename);
    const fallback = await request(current, p);
    assert.equal(fallback.body.persistent, false);
    assert.equal(fallback.body.rows[0].name, 'Rebuild');
    assert.equal(fs.statSync(filename).isDirectory(), true);
    assert.deepEqual(fs.readFileSync(join(p.characters, 'avatar.png')), original);
});

test('deduplicates concurrent avatar requests and keeps Populate progress within a profile', async () => {
    const a = profile('thumb-a');
    const b = profile('thumb-b');
    const bytes = save(a, 'avatar.png', card('Thumbnail'));
    for (let i = 0; i < 10; i++) save(a, 'synthetic-' + i + '.png', card('Synthetic thumbnail'));
    save(b, 'avatar.png', card('Other thumbnail'));
    const options = { params: { file: 'avatar.png' }, query: { s: 64 } };
    const result = await Promise.all(Array.from({ length: 8 }, () => request('get /avatar-thumb/:file', a, options)));
    assert(result.every(reply => reply.statusCode === 200 && Buffer.isBuffer(reply.body)));
    assert(result.every(reply => reply.body.equals(result[0].body)));
    assert.deepEqual(fs.readdirSync(join(a.root, 'cl_avatar_thumbs')), ['avatar.png_64.jpg']);
    assert.equal(result[0].headers['Cache-Control'], 'private, no-cache');
    assert.deepEqual(fs.readFileSync(join(a.characters, 'avatar.png')), bytes);

    assert.equal((await request('post /avatar-thumb-populate', a, { query: { s: 64 } })).statusCode, 200);
    const own = await request('get /avatar-thumb-populate-status', a);
    const other = await request('get /avatar-thumb-populate-status', b);
    assert.equal(own.body.running, true);
    assert.equal(own.body.total, 11);
    assert.equal(other.body.total, 0);
    const [catalogA, catalogB, visible] = await Promise.all([
        request(current, a, { query: { view: 'cards', background: '1' } }),
        request(current, b, { query: { view: 'cards', background: '1' } }),
        request('get /avatar-thumb/:file', b, options),
    ]);
    assert.equal(catalogA.body.rows.length, 11);
    assert.equal(catalogB.body.rows[0].name, 'Other thumbnail');
    assert.notEqual(catalogA.body.scope, catalogB.body.scope);
    assert.equal(visible.statusCode, 200);
    assert.equal((await request('post /avatar-thumb-populate-cancel', b)).body.cancelled, false);
    assert.equal((await request('post /avatar-thumb-populate-cancel', a)).body.cancelled, true);
    const deadline = Date.now() + 3000;
    for (;;) {
        const { body } = await request('get /avatar-thumb-populate-status', a);
        if (!body.running) { assert(body.processed < body.total); break; }
        if (Date.now() > deadline) assert.fail('Populate did not cancel');
        await new Promise(resolve => setTimeout(resolve, 20));
    }
});

test('uses profile-scoped ETags, repairs damaged cache and keeps media revisions for metadata edits', async () => {
    const a = profile('thumb-etag-a');
    const b = profile('thumb-etag-b');
    save(a, 'avatar.png', card('Before'));
    save(b, 'avatar.png', card('Before'));
    const index = await request(current, a);
    await request(current, b);
    const mediaRevision = index.body.rows[0].mediaRevision;
    assert.match(mediaRevision, /^[a-f0-9]{24}$/);
    const options = { params: { file: 'avatar.png' }, query: { s: 65 } };
    const route = 'get /avatar-thumb/:file';
    const first = await request(route, a, options);
    const etag = first.headers.ETag;
    assert.match(etag, /^"[a-f0-9]{64}"$/);
    const conditional = { ...options, headers: { 'if-none-match': 'W/' + etag } };
    assert.equal((await request(route, a, conditional)).statusCode, 304);
    assert.equal((await request(route, b, conditional)).statusCode, 200);

    const imagePath = join(a.root, 'cl_avatar_thumbs', 'avatar.png_64_' + mediaRevision + '.jpg');
    fs.writeFileSync(imagePath, 'Damaged synthetic derivative');
    const repaired = await request(route, a, options);
    assert.deepEqual(repaired.body, first.body);
    assert.deepEqual(fs.readFileSync(imagePath), first.body);

    save(a, 'avatar.png', card('After metadata edit'));
    const after = await request(current, a, { query: { since: index.body.revision } });
    assert.equal(after.body.upserts[0].mediaRevision, mediaRevision);
    assert(!after.body.changes.some(change => change.type === 'image'));
    assert.equal((await request(route, a, conditional)).statusCode, 304);

    const tools = process.env.CL_ACCEPTANCE_TOOLS || resolve(__dirname, '../../acceptance-tools');
    const pixels = fs.readFileSync(join(tools, 'fixture.png'));
    const replacement = writePng(pixels, JSON.stringify(card('After metadata edit')));
    fs.writeFileSync(join(a.characters, 'avatar.png'), replacement);
    const changed = await request(current, a, { query: { since: after.body.revision } });
    assert.notEqual(changed.body.upserts[0].mediaRevision, mediaRevision);
    assert(changed.body.changes.some(change => change.type === 'image'));
    const different = await request(route, a, conditional);
    assert.equal(different.statusCode, 200);
    assert.notEqual(different.headers.ETag, etag);
    assert.deepEqual(fs.readFileSync(join(a.characters, 'avatar.png')), replacement);
});

test('retains the verified row through a damaged replacement and restores it without removal', async () => {
    const p = profile('retain-verified');
    save(p, 'avatar.png', card('Verified'));
    const first = await request(current, p);
    const target = join(p.characters, 'avatar.png');
    fs.writeFileSync(target, 'Incomplete synthetic PNG');
    const damaged = await request(current, p, { query: { since: first.body.revision } });
    assert.equal(damaged.body.rejected, 1);
    assert.deepEqual(damaged.body.removed, []);
    assert.deepEqual(damaged.body.upserts.map(row => [row.name, row.stale, row.catalogState]), [['Verified', true, 'damaged']]);
    assert.deepEqual((await request(current, p)).body.rows, damaged.body.upserts);
    const bytes = save(p, 'avatar.png', card('Restored'));
    const restored = await request(current, p, { query: { since: damaged.body.revision } });
    assert.equal(restored.body.upserts[0].name, 'Restored');
    assert(restored.body.changes.some(change => change.type === 'restored'));
    assert.equal(restored.body.rejected, 0);
    assert.deepEqual(restored.body.removed, []);
    assert.deepEqual(fs.readFileSync(target), bytes);
});

test('updates activity independently of PNG and never persists chat names or metadata', async () => {
    const p = profile('chat-projection');
    const chat = 'Synthetic chat identity';
    const original = { ...card('Thread fixture'), chat };
    const bytes = save(p, 'avatar.png', original);
    const untouched = await request(current, p);
    assert.equal(untouched.body.chatDates['avatar.png'], undefined);
    const thread = join(p.chats, 'avatar');
    fs.mkdirSync(thread);
    const file = join(thread, chat + '.jsonl');
    const changedAt = new Date('2025-01-02T03:04:05Z');
    fs.writeFileSync(file, 'SYNTHETIC_CONTENT');
    fs.utimesSync(file, changedAt, changedAt);
    const update = await request(current, p, { query: { since: untouched.body.revision } });
    assert.equal(update.body.unchanged, true);
    assert.equal(update.body.chatDates['avatar.png'], changedAt.getTime());
    const renamed = join(thread, 'Synthetic renamed.jsonl');
    fs.renameSync(file, renamed);
    assert.equal((await request(current, p)).body.chatDates['avatar.png'], changedAt.getTime());
    const continuedAt = new Date('2025-01-03T03:04:05Z');
    fs.utimesSync(renamed, continuedAt, continuedAt);
    assert.equal((await request(current, p)).body.chatDates['avatar.png'], continuedAt.getTime());
    fs.unlinkSync(renamed);
    assert.equal((await request(current, p)).body.chatDates['avatar.png'], undefined);
    const cache = fs.readFileSync(join(p.root, cacheFile), 'utf8');
    assert(!cache.includes(chat) && !cache.includes('SYNTHETIC_CONTENT') && !cache.includes('chatDates'));
    assert.deepEqual(fs.readFileSync(join(p.characters, 'avatar.png')), bytes);
});

test('temporary read errors neither remove an existing row nor silently drop a new row', async () => {
    const p = profile('fault-read');
    save(p, 'existing.png', card('Before'));
    let result = await request(current, p);
    for (const [avatar, code, stale] of [['existing.png', 'EBUSY', 1], ['new.png', 'EACCES', 0]]) {
        const bytes = save(p, avatar, card(code));
        blockedOpen = { suffix: join('fault-read', 'characters', avatar), code };
        const failed = await request(current, p, { query: { since: result.body.revision } });
        assert.equal(blockedOpen, null);
        const status = await request('get /library-index-status', p);
        assert.equal(status.statusCode, 200);
        assert.equal(status.body.unavailable, 1);
        assert.equal(status.body.unavailableReasons[code === 'EBUSY' ? 'busy' : 'accessDenied'], 1);
        assert.deepEqual(Object.keys(status.body).sort(), ['damaged', 'missing', 'unavailable', 'unavailableReasons']);
        assert.equal((await request('get /library-index-status', profile('other-status'))).statusCode, 204);
        assert.equal((await request('get /library-index-status', null)).statusCode, 403);
        assert.equal(failed.body.unavailable, 1);
        assert.equal(failed.body.stale, stale);
        assert.deepEqual(failed.body.removed, []);
        assert.deepEqual(fs.readFileSync(join(p.characters, avatar)), bytes);
        result = await request(current, p, { query: { since: failed.body.revision } });
        assert.equal(result.body.rejected, 0);
        assert.equal(result.body.upserts[0].name, code);
    }
});

test('catalog reads V3 metadata in a large PNG without rewriting the image', async () => {
    const p = profile('oversized-png');
    const original = writePng(png, JSON.stringify({ ...card('Large card'), chat: 'Synthetic active chat' }));
    const prefix = Buffer.alloc(8);
    const padding = Buffer.alloc(33 * 1024 * 1024);
    prefix.writeUInt32BE(padding.length);
    prefix.write('paDd', 4);
    const { crc32 } = require('node:zlib');
    const checksum = Buffer.alloc(4);
    checksum.writeUInt32BE(crc32(padding, crc32(prefix.subarray(4))));
    const filename = join(p.characters, 'large.png');
    const bytes = Buffer.concat([original.subarray(0, 33), prefix, padding, checksum, original.subarray(33)]);
    const digest = data => createHash('sha256').update(data).digest('hex');
    fs.writeFileSync(filename, bytes);
    const result = await request(current, p, { query: { view: 'cards' } });
    assert.equal(result.body.rejected, 0);
    assert.equal(result.body.rows[0].name, 'Large card');
    const details = await request('post /library-active-chats', p, { body: { avatars: ['large.png'] } });
    assert.equal(details.body['large.png'], 'Synthetic active chat');
    assert.equal(digest(fs.readFileSync(filename)), digest(bytes));

    fs.truncateSync(filename, bytes.length - 12);
    const damaged = await request(current, p, { query: { view: 'cards', since: result.body.revision } });
    assert.equal(damaged.body.damaged, 1);
    assert.deepEqual(damaged.body.removed, []);
    assert.equal(damaged.body.upserts[0].stale, true);
});

test('fingerprints follow confirmed revisions and recover from partial failure, restart and damaged cache', async () => {
    const p = profile('fingerprints');
    const foreign = profile('fingerprint-foreign');
    const filename = join(p.root, 'cl-library-fingerprints.json');
    const original = save(p, 'a.png', card('Before'));
    save(p, 'b.png', card('Second'));
    const catalog = async dirs => (await request(current, dirs, { query: { view: 'cards' } })).body.revision;
    const fingerprints = (dirs, revision) => request('post /library-fingerprints', dirs, { body: { revision } });
    let revision = await catalog(p);
    assert.equal(fs.existsSync(filename), false);
    await catalog(foreign);
    assert.equal((await fingerprints(foreign, revision)).statusCode, 409);
    assert.equal((await fingerprints(null, revision)).statusCode, 403);

    blockedOpen = { suffix: 'b.png', code: 'EBUSY' };
    let snapshot = (await fingerprints(p, revision)).body;
    assert.equal(snapshot.computed, 1);
    assert.equal(snapshot.rows[1].state, 'unconfirmed');
    assert.equal(snapshot.rows[0].fileHash, createHash('sha256').update(original).digest('hex'));
    assert.equal(snapshot.rows[0].stamp, undefined);
    const probe = 'post /library-import-candidates';
    const query = { body: { revision, fields: { description: snapshot.rows[0].review.fields.description } } };
    assert.equal((await request(probe, foreign, query)).statusCode, 409);
    const matches = (await request(probe, p, query)).body.matches;
    assert.deepEqual(matches, [{ avatar: 'a.png', revision: snapshot.rows[0].fileHash, fields: ['description'] }]);
    snapshot = (await fingerprints(p, revision)).body;
    assert.equal(snapshot.computed, 1);
    assert.equal(snapshot.reused, 1);
    assert.ok(snapshot.persistent);
    assert.doesNotMatch(fs.readFileSync(filename, 'utf8'), /Private definition|FAKE_CHAT_NAME|FAKE_TOKEN/);
    const saved = fs.readFileSync(filename, 'utf8');
    const input = { body: { revision, avatar: 'a.png', view: 'match-fields' } };
    const evidence = await request('post /library-fingerprints', p, input);
    assert.deepEqual(evidence.body.fields, snapshot.rows[0].review.fields);
    assert.equal((await request('post /library-fingerprints', foreign, input)).statusCode, 409);
    fs.writeFileSync(filename, '{');
    const repaired = (await fingerprints(p, revision)).body;
    assert.equal(repaired.computed, 0);
    assert.equal(repaired.reused, 2);
    assert.ok(repaired.persistent);
    assert.equal(JSON.parse(fs.readFileSync(filename, 'utf8')).checksum, JSON.parse(saved).checksum);

    async function restart() {
        const { init } = await import('../extras/cl-helper/index.js?fingerprints=' + Date.now() + Math.random());
        await init(Object.fromEntries(['get', 'post', 'patch', 'delete'].map(method =>
            [method, (names, handler) => [names].flat().forEach(name => routes.set(method + ' ' + name, handler))])));
    }
    await restart();
    revision = await catalog(p);
    snapshot = (await fingerprints(p, revision)).body;
    assert.equal(snapshot.computed, 0);
    assert.equal(snapshot.reused, 2);
    assert.equal(fs.readFileSync(filename, 'utf8'), saved);

    save(p, 'a.png', card('After'));
    fs.renameSync(join(p.characters, 'b.png'), join(p.characters, 'renamed.png'));
    const next = await catalog(p);
    const exactFieldsRequest = { body: { revision: next, avatar: 'a.png', view: 'match-fields' } };
    const deadline = Date.now() + 6_000;
    let refreshed = await request('post /library-fingerprints', p, exactFieldsRequest);
    while (refreshed.statusCode === 409 && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 50));
        refreshed = await request('post /library-fingerprints', p, exactFieldsRequest);
    }
    assert.equal(refreshed.statusCode, 200, 'a primed index reconciles after the catalog confirms edits');
    assert.notEqual(next, revision);
    assert.equal((await fingerprints(p, revision)).statusCode, 409);
    snapshot = (await fingerprints(p, next)).body;
    assert.equal(snapshot.rows.find(row => row.avatar === 'b.png').state, 'stale');
    assert.equal(snapshot.rows.find(row => row.avatar === 'renamed.png').state, 'current');
    assert.equal(snapshot.rows.find(row => row.avatar === 'a.png').review.name, 'After');

    fs.unlinkSync(join(p.characters, 'a.png'));
    assert.equal((await fingerprints(p, await catalog(p))).body.rows.find(row => row.avatar === 'a.png').state, 'stale');
    assert.deepEqual((await fingerprints(p, await catalog(p))).body.rows.map(row => row.avatar), ['renamed.png']);
    save(p, 'a.png', card('Restored'));
    assert.equal((await fingerprints(p, await catalog(p))).body.rows.find(row => row.avatar === 'a.png').review.name, 'Restored');

    for (const corrupt of [
        () => fs.writeFileSync(filename, '{invalid'),
        () => fs.writeFileSync(filename, JSON.stringify({ ...JSON.parse(fs.readFileSync(filename)), version: 999 })),
        () => fs.writeFileSync(filename, JSON.stringify({ ...JSON.parse(fs.readFileSync(filename)), owner: '0'.repeat(64) })),
    ]) {
        corrupt();
        await restart();
        snapshot = (await fingerprints(p, await catalog(p))).body;
        assert.equal(snapshot.computed, 2);
        assert.ok(snapshot.persistent);
    }
});

test('journal checkpoints survive a new reader, recover a damaged copy, and isolate profile state', async () => {
    const first = profile('import-first');
    const second = profile('import-second');
    for (const directories of [first, second]) {
        directories.files = join(directories.root, 'user', 'files');
        fs.mkdirSync(directories.files);
    }
    const get = directories => request('get /library-import-journal', directories, { method:'GET' });
    const post = (directories, body) => request('post /library-import-journal', directories, { method:'POST', body });
    const firstState = (await get(first)).body;
    const secondState = (await get(second)).body;
    assert.notEqual(firstState.scope, secondState.scope);
    const id = '0853a233-9670-4402-934b-497b38c040a2';
    const job = { id, provider:'chartavern', source:'synthetic/example', phase:'waiting',
        attempt:null, avatar:null, revision:null, updated:Date.now() };
    assert.equal((await post(first, { ...firstState, jobs:[{ ...job, url:'https://synthetic.invalid/?token=test' }] })).statusCode, 400);
    assert.equal((await post(first, { ...firstState, jobs:[job] })).statusCode, 200);
    assert.equal((await post(first, { ...firstState, jobs:[] })).statusCode, 409);
    assert.equal((await post(second, { ...firstState, jobs:[job] })).statusCode, 409);
    assert.deepEqual((await get(second)).body.jobs, []);
    const currentJob = (await get(first)).body;
    const working = { ...job, attempt:'8f51f03c-ae73-468c-95c3-96ef70082ee2', phase:'writing' };
    assert.equal((await post(first, { ...currentJob, jobs:[working] })).statusCode, 200);
    const journal = join(first.files, '_cl_import_journal.json');
    fs.writeFileSync(journal, '{simulated corruption');
    const recovered = (await get(first)).body;
    assert.equal(recovered.recovered, true);
    assert.deepEqual(recovered.jobs, [working]);
    assert.equal((await post(first, { ...recovered, jobs:[{ ...working, phase:'written', avatar:'Proof.png' }] })).statusCode, 200);
    assert.equal((await get(first)).body.recovered, false);
    const cardPath = join(first.characters, 'Proof.png');
    save(first, 'Proof.png', card('Proof', { extensions:{ character_library_import_id:id, chartavern:{path:'synthetic/example'} } }));
    const proof = () => request('post /library-import-proof', first, { body:{ scope:firstState.scope, operation:id, avatar:'Proof.png', provider:'chartavern', source:'synthetic/example' } });
    assert.deepEqual((await proof()).body, { matches:true, linked:true, revision:createHash('sha256').update(fs.readFileSync(cardPath)).digest('hex') });
    save(first, 'Proof.png', card('Proof', { extensions:{ character_library_import_id:id, chartavern:{path:'synthetic/different'} } }));
    assert.equal((await proof()).body.matches, false);
    blockedOpen = { suffix:'Proof.png', code:'EIO' };
    assert.equal((await proof()).statusCode, 503);
    fs.writeFileSync(join(first.files, '_cl_import_journal_recovery.json'), '{simulated corruption');
    fs.writeFileSync(journal, '{simulated corruption');
    assert.equal((await get(first)).statusCode, 422);
    assert.equal((await post(first, { ...recovered, jobs:[] })).statusCode, 422);
    assert.equal(fs.readFileSync(journal, 'utf8'), '{simulated corruption');
});

test('uncertain local PNG import is proven by a unique profile marker after response loss', async () => {
    const directories = tagProfile('local-import');
    const foreign = tagProfile('local-import-foreign');
    const journal = (await request('get /library-import-journal', directories, { method:'GET' })).body;
    const id = 'fd1e8c1f-6ab7-4ab1-b65d-b6a6d7f0a000';
    const source = 'd'.repeat(64);
    const job = { id, source, provider:'local-png', phase:'writing', attempt:id, avatar:null, revision:null, updated:Date.now() };
    const write = await request('post /library-import-journal', directories, { method:'POST', body:{ scope:journal.scope, version:journal.version, jobs:[job] } });
    assert.equal(write.statusCode, 200);
    const body = { scope:journal.scope, operation:id, provider:job.provider, source, avatar:null };
    const verify = (profile = directories, details = body) => request('post /library-import-proof', profile, { body:details });
    const make = () => card('Local fixture', { extensions:{ character_library_import_id:id } });
    save(foreign, 'Other.png', make());
    assert.equal((await verify()).statusCode, 404);
    assert.equal((await verify(foreign)).statusCode, 409);
    const saved = save(directories, 'Host chosen name.png', make());
    const proof = await verify();
    assert.equal(proof.statusCode, 200);
    assert.deepEqual(proof.body, { avatar:'Host chosen name.png', matches:true, linked:true, revision:createHash('sha256').update(saved).digest('hex') });
    assert.equal((await verify(directories, { ...body, source:'e'.repeat(64) })).statusCode, 409);
    save(directories, 'Copied marker.png', make());
    assert.equal((await verify()).statusCode, 404);
});

function tagProfile(name) {
    const directories = profile(name);
    directories.files = join(directories.root, 'user', 'files');
    fs.mkdirSync(directories.files);
    return directories;
}

async function tagPlan(directories, avatars) {
    const post = (action, data = {}) => request('post /library-tag-operation', directories, { body:{ action, ...data } });
    const {scope} = (await post('status')).body;
    const entries = [];
    for (let offset = 0; offset < avatars.length; offset += 32) {
        const { rows } = (await post('preview', { scope, avatars:avatars.slice(offset, offset + 32) })).body;
        entries.push(...rows.map(({avatar, tags, revision}) => ({ avatar, before:tags, revision, after:['Canonical'] })));
    }
    const id = require('node:crypto').randomUUID();
    assert.equal((await post('create', { scope, id, label:'Synthetic tag operation', entries, expected:null })).statusCode, 200);
    return { id, scope, post };
}

test('bulk tags recover from partial failure, preserve PNG fields, and undo only matching confirmed revisions', async () => {
    const directories = tagProfile('bulk-tag-tests');
    const avatars = Array.from({length:14}, (_, index) => 'Synthetic' + index + '.png');
    const original = card('Synthetic', { tags:['Old'], unknown_field:{ keep:true } });
    for (const avatar of avatars) save(directories, avatar, original);
    const { id, scope, post } = await tagPlan(directories, avatars);
    const steps = join(directories.files, '_cl_tag_steps_' + id + '.jsonl');
    fs.mkdirSync(steps); // Deny the journal write before any mutation can start.
    const rejected = await post('step', { scope, id, mode:'apply' });
    assert.equal(rejected.statusCode, 503);
    assert.deepEqual((await post('preview', { scope, avatars:avatars.slice(0, 1) })).body.rows[0].tags, ['Old']);
    fs.rmdirSync(steps);
    const first = (await post('step', { scope, id, mode:'apply' })).body;
    assert.equal(first.run.completed, 12);
    assert.equal(first.run.pending, 2);

    // Leave the final committed PNG but drop its incomplete outcome line.
    const durableLines = fs.readFileSync(steps, 'utf8').trimEnd().split('\n');
    const finalOutcome = JSON.parse(durableLines.pop());
    assert.equal(finalOutcome.state, 'changed');
    const lastPng = join(directories.characters, avatars[11]);
    const oldStamp = fs.statSync(lastPng, { bigint:true });
    fs.writeFileSync(steps, durableLines.join('\n') + '\n{"incomplete":');
    assert.equal((await post('step', { scope, id, mode:'apply' })).body.run.completed, 12);
    assert.equal(fs.statSync(lastPng, { bigint:true }).ino, oldStamp.ino);

    // Independent edits before both continuation and compensation.
    const changedBeforeResume = save(directories, avatars[12], card('External edit', { tags:['Different'] }));
    const changedBeforeUndo = save(directories, avatars[1], card('Edited later', { tags:['Canonical'] }));
    const finish = (await post('step', { scope, id, mode:'apply', cursor:first.cursor })).body;
    assert.equal(finish.run.completed, 13);
    assert.equal(finish.run.conflicts, 1);
    assert.equal(finish.more, false);
    assert.equal((await post('step', { scope, id, mode:'apply' })).body.run.completed, 13);
    assert.deepEqual(fs.readFileSync(join(directories.characters, avatars[12])), changedBeforeResume);
    const current = fs.readFileSync(join(directories.characters, avatars[0]));
    assert.notDeepEqual(current, png);
    const parser = await import(pathToFileURL(join(process.cwd(), 'src', 'character-card-parser.js')).href);
    const stored = JSON.parse(parser.read(current));
    assert.deepEqual(stored.data, { ...original.data, tags:['Canonical'] });
    const undo = (await post('step', { scope, id, mode:'undo' })).body;
    const undone = (await post('step', { scope, id, mode:'undo', cursor:undo.cursor })).body;
    assert.equal(undone.run.completed, 12);
    assert.equal(undone.run.conflicts, 1);
    const {rows} = (await post('details', {scope,id})).body;
    assert.deepEqual(rows[1], {avatar:avatars[1], apply:'changed', undo:'conflict'});
    assert.deepEqual(rows[12], {avatar:avatars[12], apply:'conflict', undo:null});
    assert.deepEqual(fs.readFileSync(join(directories.characters, avatars[1])), changedBeforeUndo);
    assert.deepEqual(JSON.parse(parser.read(fs.readFileSync(join(directories.characters, avatars[0])))).data, original.data);
    assert.equal((await post('step', { scope, id, mode:'apply' })).statusCode, 409);
});

if (process.env.CL_TAG_BENCH) {
    for (const size of process.env.CL_TAG_BENCH.split(',').map(Number)) {
        test('bulk tags performance at ' + size, { timeout:900_000 }, async () => {
            workspace.checkSpace(2 * 1024 ** 3 + size * 64 * 1024);
            const directories = tagProfile('bulk-tag-bench-' + size);
            const avatars = Array.from({length:size}, (_, index) => 'Synthetic' + index + '.png');
            const fixture = writePng(png, JSON.stringify(card('Fixture', { tags:['Old'] })));
            for (const avatar of avatars) fs.writeFileSync(join(directories.characters, avatar), fixture);
            const start = performance.now();
            const { id, scope, post } = await tagPlan(directories, avatars);
            const prepared = performance.now();
            const run = async mode => {
                let cursor = 0, result;
                do {
                    result = (await post('step',{ scope, id, mode, cursor })).body;
                    cursor = result.cursor;
                } while (result.more);
                assert.equal(result.run.completed, size);
                return performance.now();
            };
            const applied = await run('apply');
            const undone = await run('undo');
            console.log(JSON.stringify({size, previewAndPlanMs:prepared-start, applyMs:applied-prepared, undoMs:undone-applied}));
        });
    }
}


test('library media publishes complete uploads and reconciles a lost response without replacement', async () => {
    const p = profile('media-write');
    const other = profile('media-other');
    const scope = (await request(current, p)).body.scope;
    const target = join(p.userImages, 'Gallery', 'fixture.png');
    const body = { scope, folder:'Gallery', filename:'fixture', format:'png', image:png.toString('base64') };
    const upload = (values = {}, directories = p) => request('post /library-media-save', directories, { body:{ ...body, ...values } });
    assert.equal((await upload({}, other)).statusCode, 409);
    assert.deepEqual(fs.readdirSync(other.userImages), []);

    partialWrite = true;
    try {
        assert.equal((await upload()).statusCode, 503);
        assert.equal(fs.existsSync(target), false);
        assert.deepEqual(fs.readdirSync(join(p.userImages, 'Gallery')), []);
    } finally { partialWrite = false; }

    const response = await upload();
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.path, '/user/images/Gallery/fixture.png');
    assert.deepEqual(fs.readFileSync(target), png);
    const original = fs.statSync(target, { bigint:true });
    assert.equal((await upload()).statusCode, 200);
    assert.equal(fs.statSync(target, { bigint:true }).ino, original.ino);

    // Reproduce interruption between publication and removal of the staging link.
    const realTarget = join(await fs.promises.realpath(p.root), 'user', 'images', 'Gallery', 'fixture.png');
    const nameHash = createHash('sha256').update(realTarget).digest('hex');
    const orphan = join(p.userImages, 'Gallery', '.cl-media-' + nameHash + '-00000000-0000-0000-0000-000000000001.tmp');
    fs.linkSync(target, orphan);
    assert.equal((await upload()).statusCode, 200);
    assert.equal(fs.existsSync(orphan), false);
    assert.equal(fs.statSync(target).nlink, 1);

    assert.equal((await upload({ image:Buffer.alloc(png.length, 7).toString('base64') })).statusCode, 409);
    assert.deepEqual(fs.readFileSync(target), png);
});

test('preset CAS carries the same profile identity as the tag journal', async () => {
    const p = tagProfile('preset-cas'), second = tagProfile('preset-cas-other');
    const { scope } = (await request('post /library-tag-operation', p, { body:{ action:'status' } })).body;
    const payload = { name:'_cl_filterpresets.json', expected:null, scope,
        data:JSON.stringify({ version:1, char:[], chat:[] }) };
    assert.equal((await request('post /library-storage-cas', second, { body:payload })).statusCode, 409);
    assert.equal((await request('post /library-storage-cas', p, { body:payload })).statusCode, 200);
    assert.equal((await request('post /library-storage-cas', p, { body:payload })).statusCode, 409);
});


test('successive warm deltas coalesce into the latest durable catalog snapshot', async () => {
    const p = profile('coalesced-catalog');
    save(p, 'first.png', card('First'));
    const begin = await request(current, p, { query:{ view:'cards' } });
    assert.equal(begin.body.persistent, true);
    const filename = join(p.root, cacheFile);
    save(p, 'second.png', card('Second'));
    const second = await request(current, p, { query:{ view:'cards', background:'1', since:begin.body.revision } });
    assert.equal(second.body.persistent, false);
    assert.equal(second.body.upserts[0].avatar, 'second.png');
    save(p, 'third.png', card('Third'));
    const third = await request(current, p, { query:{ view:'cards', background:'1', since:second.body.revision } });
    assert.equal(third.body.persistent, false);
    assert.equal(third.body.upserts[0].avatar, 'third.png');
    assert.equal(JSON.parse(fs.readFileSync(filename, 'utf8')).revision, begin.body.revision);
    const end = Date.now() + 3000;
    let snapshot;
    do {
        await new Promise(resolve => setTimeout(resolve, 25));
        snapshot = JSON.parse(fs.readFileSync(filename, 'utf8'));
    } while (snapshot.revision !== third.body.revision && Date.now() < end);
    assert.equal(snapshot.revision, third.body.revision);
    assert.deepEqual(JSON.parse(snapshot.entries).map(entry => entry.avatar), ['first.png','second.png','third.png']);
});
