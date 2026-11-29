const { start, base, app, context, launch, seed, data, fs, path, assert } = require('../tests/stand74.cjs');
assert.ok(process.argv[2], 'Pass a fresh extraction of the verified pack');
const packed = path.join(path.resolve(process.argv[2]), 'payload');
let browser;
let stop;

(async () => {
    stop = await start('new', undefined, {
        extensionSource: path.join(packed, 'extension'),
        helperSource: path.join(packed, 'helper'),
    });
    const fixtureSettings = path.join(data, 'settings.json');
    assert.equal(fs.existsSync(fixtureSettings), false);
    fs.writeFileSync(fixtureSettings, JSON.stringify({ extension_settings: {} }), { flag: 'wx' });
    browser = await launch();
    for (const width of [1440, 390, 360]) {
        const { context: browserContext, requests } = await context(browser, width === 1440 ? false : width);
        await seed(browserContext, 'Packed RC2 Synthetic ' + width);
        const extension = await (await browserContext.request.get(app.replace(/app\/library\.html$/, 'manifest.json'))).json();
        const health = await (await browserContext.request.get(base + '/api/plugins/cl-helper/health')).json();
        assert.equal(extension.version, '7.9.1');
        assert.equal(health.version, '1.12.8');
        const errors = [];
        const consoleErrors = [];
        const httpErrors = new Map();
        const failed = [];
        const page = await browserContext.newPage();
        page.on('pageerror', error => errors.push(error.message));
        page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });
        page.on('response', response => {
            if (response.status() >= 400) httpErrors.set(new URL(response.url()).pathname, response.status());
        });
        page.on('requestfailed', request => failed.push({ host: new URL(request.url()).hostname, kind: request.resourceType() }));
        const { token } = await (await browserContext.request.get(base + '/csrf-token')).json();
        await page.goto(app + '?csrf=' + encodeURIComponent(token));
        await page.waitForFunction(() => window.clLibraryReady && window.openMyLibrary);
        const menu = page.locator(width === 1440 ? '#moreOptionsBtn' : '#mobileNavMoreBtn');
        await menu.press('Enter');
        const item = width === 1440 ? page.locator('#myLibraryBtn') :
            page.locator('.mobile-sheet-item').filter({ hasText: /^My Library$/ });
        await item.waitFor();
        await item.press('Enter');
        const dialog = page.getByRole('dialog', { name: 'My Library' });
        await dialog.waitFor();
        const close = dialog.getByRole('button', { name: 'Close', exact: true });
        await close.press('Enter');
        await dialog.waitFor({ state: 'hidden' });
        assert.deepEqual(errors, []);
        assert.equal(httpErrors.has('/api/settings/get'), false);
        assert.equal([...httpErrors.values()].some(status => status >= 500), false);
        assert.equal(requests.filter(request => /spicychat|nd-api|charactertavern|character-tavern|botbooru/.test(request.host)).length, 0);
        console.log(JSON.stringify({ width, chromium: browser.version(), extension: extension.version, helper: health.version,
            uncaught: errors.length, consoleErrorCount: consoleErrors.length, httpErrors: [...httpErrors],
            blockedRequests: failed.filter(request => request.host !== '127.0.0.1'),
            externalHosts: [...new Set(requests.map(request => request.host))] }));
        if (width === 1440) {
            let bootstrapRequests = 0;
            let searchRequests = 0;
            await page.route('https://jannyai.com/**', async route => {
                bootstrapRequests++;
                await route.fulfill({ status: 403, body: 'Synthetic access denied' });
            });
            await page.route('https://search.jannyai.com/**', async route => {
                searchRequests++;
                await route.abort();
            });
            await page.waitForFunction(() => window.ProviderRegistry?.getProvider('jannyai'));
            await page.locator('.view-toggle-btn[data-view="online"]').click();
            const selector = page.locator('#providerSelect');
            await selector.waitFor({ state: 'attached' });
            await selector.evaluate(select => {
                select.value = 'jannyai';
                select.dispatchEvent(new Event('change', { bubbles: true }));
            });
            const banner = page.locator('#jannyGrid .browse-error-banner');
            await banner.waitFor();
            assert.match(await banner.innerText(), /Search setup is unavailable/);
            assert.equal(await banner.getByRole('button', { name: 'Retry' }).count(), 0);
            assert.equal(bootstrapRequests, 1);
            assert.equal(searchRequests, 0);
            assert.deepEqual(errors, []);
            console.log('PASS packed JannyAI reports the synthetic 403 without retry or API search');
        }
        await browserContext.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
    if (browser) await browser.close();
    if (stop) await stop();
});