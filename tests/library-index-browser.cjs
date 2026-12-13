
'use strict';

const { start, base, app, context, launch, seed, data, fs, path, assert } = require('./stand74.cjs');

const catalog = '/api/plugins/cl-helper/library-index';
const isCatalog = url => {
    const target = new URL(url);
    return target.pathname === catalog && target.searchParams.get('view') !== 'chats';
};
const hostList = '/api/characters/all';
const hostRead = '/api/characters/get';

async function open(c, token) {
    const page = await c.newPage();
    const seen = [];
    page.on('request', request => seen.push(new URL(request.url()).pathname));
    await page.addInitScript(() => {
        window.catalogChanges = [];
        document.addEventListener('cl-library-change', event => window.catalogChanges.push(event.detail));
    });
    await page.goto(app + '?csrf=' + encodeURIComponent(token));
    await page.waitForFunction(() => window.clLibraryReady);
    return { page, seen };
}

async function synchronize(page) {
    const next = page.waitForResponse(response => isCatalog(response.url()));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    return (await next).json();
}

(async () => {
    const stop = await start();
    let browser;
    try {
        browser = await launch();
        const { context: c } = await context(browser);
        const first = await seed(c, 'Synthetic Indexed Entry', { chub: { full_path: 'fixture/indexed-entry' } });
        const keep = await seed(c, 'Synthetic Indexed Keep');
        const headers = { 'X-CSRF-Token': (await (await c.request.get(base + '/csrf-token')).json()).token };
        const chatPath = path.join(data, 'chats', first.slice(0, -4));
        fs.writeFileSync(chatPath, 'Synthetic unavailable chat directory');
        let releaseDates;
        const blockedDates = new Promise(resolve => { releaseDates = resolve; });
        const chatRequest = url => url.pathname === catalog && url.searchParams.get('view') === 'chats';
        await c.route(chatRequest, async route => {
            const response = await route.fetch();
            assert.equal((await response.json()).chatDates[first], null);
            await blockedDates;
            await route.fulfill({ response });
        });
        let initial;
        try {
            initial = await open(c, headers['X-CSRF-Token']);
            assert.equal(await initial.page.evaluate(() => window.getAllCharacters().length), 2);
            const dates = initial.page.waitForResponse(response => new URL(response.url()).searchParams.get('view') === 'chats');
            releaseDates();
            await dates;
            await initial.page.waitForFunction(() => window.clLibraryReady &&
                ['current', 'memory'].includes(window.getLibraryCatalogState()));
        } finally {
            releaseDates();
            await c.unroute(chatRequest);
            fs.unlinkSync(chatPath);
        }
        const { page, seen } = initial;
        assert(seen.includes(catalog));
        assert(!seen.includes(hostList));
        assert(!seen.includes(hostRead));
        const firstEvents = await page.evaluate(() => window.catalogChanges);
        assert.equal(firstEvents.length, 1);
        assert.deepEqual(firstEvents[0].changes, [{ type: 'reset' }]);
        assert.match(firstEvents[0].profile, /^[a-f0-9]{64}$/);
        // Hold one real catalog response from before the host import. An explicit refresh
        // made afterwards must see the import even while that background request is pending.
        let releaseResponse;
        const held = new Promise(resolve => { releaseResponse = resolve; });
        let captureResponse;
        const captured = new Promise(resolve => { captureResponse = resolve; });
        let intercept = true;
        await page.route('**/api/plugins/cl-helper/library-index*', async route => {
            if (!intercept || !isCatalog(route.request().url())) return route.continue();
            intercept = false;
            const response = await route.fetch();
            captureResponse();
            await held;
            await route.fulfill({ response });
        });
        let lateAvatar;
        try {
            const request = page.waitForRequest(req => isCatalog(req.url()));
            await page.evaluate(() => window.dispatchEvent(new Event('focus')));
            await request;
            await captured;
            lateAvatar = await seed(c, 'Synthetic committed during reconcile');
            await page.evaluate(() => { window.syntheticExplicitRefresh = window.fetchCharacters(true); });
            releaseResponse();
            await page.evaluate(() => window.syntheticExplicitRefresh);
            assert(await page.evaluate(avatar => window.getAllCharacters().some(char => char.avatar === avatar), lateAvatar),
                'Explicit refresh ignored the host import completed during a background scan');
        } finally { releaseResponse(); }
        const getCard = avatar => page.evaluate(file => window.getAllCharacters().find(char => char.avatar === file), avatar);
        assert.equal((await getCard(first)).data.extensions.chub.full_path, 'fixture/indexed-entry');
        await page.locator('#searchInput').fill('Synthetic Indexed Entry');
        await page.waitForFunction(avatar => {
            const rows = document.querySelectorAll('#characterGrid [data-virtual-index]');
            return rows.length === 1 && rows[0].dataset.avatar === avatar;
        }, first);
        await page.locator('#characterGrid [data-avatar=' + JSON.stringify(first) + ']').click();
        await page.waitForFunction(avatar => window.getAllCharacters().find(char => char.avatar === avatar)?._slim === false, first);
        assert.equal(seen.filter(endpoint => endpoint === hostRead).length, 1);
        await page.keyboard.press('Escape');
        await page.locator('#searchInput').fill('');
        const keepTile = page.locator('#characterGrid [data-avatar=' + JSON.stringify(keep) + ']');
        await keepTile.evaluate(tile => { tile.dataset.syntheticKeepNode = 'yes'; });

        const change = await c.request.post(base + '/api/characters/merge-attributes', {
            headers, data: { avatar: first, data: { name: 'Synthetic Host Edit', tags: ['Changed tag'] } },
        });
        assert(change.ok());
        const tracked = path.join(data, 'characters', first);
        const afterWrite = fs.readFileSync(tracked);
        const delta = await synchronize(page);
        assert.equal(delta.upserts.length, 1);
        await page.waitForFunction(avatar => window.getAllCharacters().find(card => card.avatar === avatar)?.name === 'Synthetic Host Edit', first);
        assert((await getCard(first)).tags.includes('Changed tag'));
        assert.equal((await getCard(first))._slim, true);
        assert.equal(await keepTile.getAttribute('data-synthetic-keep-node'), 'yes');
        assert.deepEqual(fs.readFileSync(tracked), afterWrite);

        const imported = await seed(c, 'Synthetic Host Import');
        const deleted = await c.request.post(base + '/api/characters/delete', { headers, data: { avatar_url: keep } });
        assert(deleted.ok());
        await synchronize(page);
        await page.waitForFunction(({ removed, added }) =>
            window.getAllCharacters().some(card => card.avatar === added) && !window.getAllCharacters().some(card => card.avatar === removed),
        { removed: keep, added: imported });
        const newName = 'external renamed.png';
        fs.renameSync(tracked, path.join(data, 'characters', newName));
        await synchronize(page);
        await page.waitForFunction(({ previous, renamed }) =>
            window.getAllCharacters().some(card => card.avatar === renamed) && !window.getAllCharacters().some(card => card.avatar === previous),
        { previous: first, renamed: newName });

        const playlistFile = path.join(data, 'user', 'files', '_cl_playlists.json');
        fs.mkdirSync(path.dirname(playlistFile), { recursive: true });
        fs.writeFileSync(playlistFile, JSON.stringify({
            version: 1, order: ['test'],
            playlists: { test: { uid: 'test', name: 'Synthetic retention', characters: [newName] } },
        }));
        const second = await open(c, headers['X-CSRF-Token']);
        await second.page.waitForFunction(avatar => window.playlistsIsCharInAny?.(avatar), newName);
        const renamedFile = path.join(data, 'characters', newName);
        fs.writeFileSync(renamedFile, 'Synthetic partial PNG');
        const damaged = await synchronize(second.page);
        assert.equal(damaged.rejected, 1);
        assert.deepEqual(damaged.removed, []);
        await second.page.waitForFunction(avatar =>
            window.getLibraryCatalogState?.() === 'stale' &&
            !window.clLibraryReady &&
            window.getAllCharacters().find(char => char.avatar === avatar)?.stale, newName);
        assert.equal(await second.page.evaluate(avatar => window.playlistsIsCharInAny(avatar), newName), true);
        fs.writeFileSync(renamedFile, afterWrite);
        await synchronize(second.page);
        await second.page.waitForFunction(() => window.clLibraryReady);
        assert.deepEqual(JSON.parse(fs.readFileSync(playlistFile, 'utf8')).playlists.test.characters, [newName]);
        await second.page.close();

        const cache = path.join(data, 'cl-library-index-v2.json');
        fs.writeFileSync(cache, 'Synthetic broken cache');
        await synchronize(page);
        assert.equal(JSON.parse(fs.readFileSync(cache, 'utf8')).version, 2);
        assert.deepEqual(fs.readFileSync(path.join(data, 'characters', newName)), afterWrite);
        assert(!seen.includes(hostList));

        await c.route('**/api/plugins/cl-helper/library-index*', route => route.fulfill({ status: 404, json: { error: 'Old helper' } }));
        const fallback = await open(c, headers['X-CSRF-Token']);
        assert(fallback.seen.includes(hostList));
        await fallback.page.waitForFunction(avatar => window.getAllCharacters().some(char => char.avatar === avatar), newName);
        await c.close();
        console.log('PASS HTTP index startup, on-demand details, ST edit and import/delete, offline rename, cache recovery and 404 fallback');
    } finally { await browser?.close(); await stop(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
