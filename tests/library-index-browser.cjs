
'use strict';

const { start, base, app, context, launch, seed, data, fs, path, assert } = require('./stand74.cjs');

const catalog = '/api/plugins/cl-helper/library-index';
const hostList = '/api/characters/all';
const hostRead = '/api/characters/get';

async function open(c, token) {
    const page = await c.newPage();
    const seen = [];
    page.on('request', request => seen.push(new URL(request.url()).pathname));
    await page.goto(app + '?csrf=' + encodeURIComponent(token));
    await page.waitForFunction(() => window.clLibraryReady);
    return { page, seen };
}

async function synchronize(page) {
    const next = page.waitForResponse(response => new URL(response.url()).pathname === catalog);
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
        const { page, seen } = await open(c, headers['X-CSRF-Token']);
        assert(seen.includes(catalog));
        assert(!seen.includes(hostList));
        assert(!seen.includes(hostRead));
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

        const cache = path.join(data, 'cl-library-index-v1.json');
        fs.writeFileSync(cache, 'Synthetic broken cache');
        await synchronize(page);
        assert.equal(JSON.parse(fs.readFileSync(cache, 'utf8')).version, 1);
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
