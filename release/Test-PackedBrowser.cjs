const { start, base, app, context, launch, seed, data, fs, path, here, assert } = require('../tests/stand74.cjs');

const input = path.resolve(process.argv[2] || '.');
const rollback = process.argv.includes('--rollback');
assert.ok(process.argv[2], 'Pass an extraction of the verified pack or the restored synthetic host');
const extensionSource = rollback ? path.join(input, 'synthetic-data/test-user/extensions/CharacterLibrary') :
    path.join(input, 'payload/extension');
const helperSource = rollback ? path.join(input, 'plugins/cl-helper') : path.join(input, 'payload/helper');
const expectedVersion = rollback ? (process.argv.includes('--rollback-rc2') ? '7.9.1' : '7.10.0') : '7.11.2';
const wait = { timeout: 30000 };
let browser;
let stop;

async function checkJannyError(page, language) {
    const ru = language === 'ru';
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
    await page.waitForFunction(() => window.ProviderRegistry?.getProvider('jannyai'), null, wait);
    await page.locator('.view-toggle-btn[data-view="online"]').click(wait);
    const selector = page.locator('#providerSelect');
    await selector.waitFor({ ...wait, state: 'attached' });
    await selector.evaluate(select => {
        select.value = 'jannyai';
        select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const sort = page.locator('#jannySortSelect');
    assert.equal(await sort.inputValue(), 'newest');
    const expectedSort = ru ? '🆕 Сначала новые' : '🆕 Newest';
    await page.waitForFunction(expected => document.getElementById('jannySortSelect')
        ?._customSelect?.trigger.textContent.trim() === expected, expectedSort, wait);
    const banner = page.locator('#jannyGrid .browse-error-banner');
    await banner.waitFor(wait);
    assert.match(await banner.innerText(), ru ? /Поиск недоступен/ : /Search setup is unavailable/);
    assert.equal(await banner.locator('.browse-banner-retry').count(), 0);
    assert.equal(bootstrapRequests, 1);
    assert.equal(searchRequests, 0);
    await fs.promises.mkdir(path.join(here, 'localization'), { recursive: true });
    await page.screenshot({ path: path.join(here, 'localization', 'janny-403-' + language + '-desktop.png') });
    console.log('PASS packed JannyAI reports the synthetic 403 in ' + language + ' without retry or API search');
}

async function checkHostLauncher(browserContext, page) {
    const host = await browserContext.newPage();
    await host.goto(base);
    const title = host.locator('#charlib-settings-injected b[data-cl-i18n="app.name"]');
    await title.waitFor({ ...wait, state: 'attached' });
    assert.equal(await title.textContent(), 'Character Library');
    const modeLabel = '#charlib-settings-injected label[for="charlib-display-mode"]';
    assert.equal(await host.locator(modeLabel).textContent(), 'Display Mode');
    const hostLanguage = await host.locator('html').getAttribute('lang');
    await page.locator('#gallerySettingsBtn').evaluate(button => button.click());
    await page.locator('#settingsLanguage').selectOption('ru', wait);
    await host.waitForFunction(selector => document.querySelector(selector)?.textContent === 'Режим отображения', modeLabel, wait);
    assert.equal(await title.textContent(), 'Character Library');
    assert.equal(await host.locator('html').getAttribute('lang'), hostLanguage);
    await host.close();
    console.log('PASS packaged SillyTavern launcher switches its label while retaining the host language');
}

async function checkLibrary(width, language) {
    const ru = language === 'ru';
    const { context: browserContext, requests } = await context(browser, width === 1440 ? false : width);
    await seed(browserContext, 'Packed Synthetic ' + language + ' ' + width);
    const extension = await (await browserContext.request.get(app.replace(/app\/library\.html$/, 'manifest.json'))).json();
    const health = await (await browserContext.request.get(base + '/api/plugins/cl-helper/health')).json();
    assert.equal(extension.version, expectedVersion);
    assert.equal(health.version, rollback ? '1.12.8' : '1.12.10');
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
    await page.waitForFunction(() => window.clLibraryReady && window.openMyLibrary, null, wait);
    if (ru) {
        await page.locator('#gallerySettingsBtn').evaluate(button => button.click());
        await page.locator('#settingsLanguage').selectOption('ru', wait);
        await page.waitForFunction(() => document.documentElement.lang === 'ru', null, wait);
        await page.locator('#gallerySettingsModal').evaluate(modal => modal.classList.remove('visible'));
    }
    if (width === 1440 && !rollback) {
        await page.locator('#clContextMenu').waitFor({ ...wait, state: 'attached' });
        await page.locator('.char-card[data-avatar]').first().click({ ...wait, button: 'right' });
        const action = page.locator('#clContextMenu.visible [data-action="Open Character"]');
        await action.waitFor(wait);
        assert.equal((await action.innerText()).trim(), ru ? 'Открыть персонажа' : 'Open Character');
        await page.keyboard.press('Escape');
    }
    const heading = ru ? 'Моя библиотека' : 'My Library';
    const menu = page.locator(width === 1440 ? '#moreOptionsBtn' : '#mobileNavMoreBtn');
    await menu.press('Enter', wait);
    const item = width === 1440 ? page.locator('#myLibraryBtn') :
        page.locator('.mobile-sheet-item').filter({ hasText: new RegExp('^' + heading + '$') });
    await item.waitFor(wait);
    await item.press('Enter', wait);
    const dialog = page.getByRole('dialog', { name: heading });
    await dialog.waitFor(wait);
    await dialog.getByRole('button', { name: ru ? 'Закрыть' : 'Close', exact: true }).press('Enter', wait);
    await dialog.waitFor({ ...wait, state: 'hidden' });
    assert.deepEqual(errors, []);
    assert.equal(httpErrors.has('/api/settings/get'), false);
    assert.equal([...httpErrors.values()].some(status => status >= 500), false);
    assert.equal(requests.filter(request => /spicychat|nd-api|charactertavern|character-tavern|botbooru/.test(request.host)).length, 0);
    console.log(JSON.stringify({ language, width, chromium: browser.version(), extension: extension.version, helper: health.version,
        uncaught: errors.length, consoleErrorCount: consoleErrors.length, httpErrors: [...httpErrors],
        blockedRequests: failed.filter(request => request.host !== '127.0.0.1'),
        externalHosts: [...new Set(requests.map(request => request.host))] }));
    if (width === 1440 && !rollback) {
        await checkJannyError(page, language);
        if (!ru) await checkHostLauncher(browserContext, page);
    }
    assert.deepEqual(errors, []);
    await browserContext.close();
}

(async () => {
    stop = await start('new', undefined, { extensionSource, helperSource });
    const fixtureSettings = path.join(data, 'settings.json');
    assert.equal(fs.existsSync(fixtureSettings), false);
    fs.writeFileSync(fixtureSettings, JSON.stringify({ extension_settings: {} }), { flag: 'wx' });
    browser = await launch();
    for (const width of rollback ? [1440] : [1440, 390, 360]) {
        for (const language of rollback ? ['en'] : ['en', 'ru']) {
            await checkLibrary(width, language);
        }
    }
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
    if (browser) await browser.close();
    if (stop) await stop();
});
