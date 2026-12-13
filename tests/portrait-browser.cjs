const { start, base, context, library, launch, seed, data, fs, path, here, assert, st, png } = require('./stand74.cjs');
const wait = { timeout: 18000 };
const portrait = page => page.locator('#portraitStudio[open]');
const click = (node, name) => node.getByRole('button', { name, exact: true }).click();
const assertText = (node, text) => node.getByText(text, { exact: true }).waitFor(wait);
let stop, browser;
async function post(c, endpoint, payload) {
    const { token } = await (await c.request.get(base + '/csrf-token')).json();
    return c.request.post(base + '/api/' + endpoint, { headers: { 'X-CSRF-Token': token }, data: payload });
}
function chunks(image) {
    return require(require.resolve('png-chunks-extract', { paths: [st] }))(image);
}
const metadata = image => chunks(image).filter(chunk => chunk.name === 'tEXt').map(chunk => Buffer.from(chunk.data).toString('hex'));
const pixels = image => chunks(image).filter(chunk => chunk.name === 'IDAT').map(chunk => Buffer.from(chunk.data).toString('hex'));
async function openExisting(page, avatar) {
    await page.waitForFunction(a => window.clLibraryReady && window.getAllCharacters().some(card => card.avatar === a), avatar, wait);
    await page.evaluate(a => window.openModal(window.getAllCharacters().find(card => card.avatar === a)), avatar);
    await page.locator('#openCharacterStudio').click();
    await page.locator('#characterStudio[open] [data-action=portrait]').first().click();
    await portrait(page).waitFor(wait);
}
(async () => {
    stop = await start('new', path.join(__dirname, 'portrait-preload.cjs'));
    browser = await launch();
    const { context: desktop } = await context(browser);
    const avatar = await seed(desktop, 'Synthetic Portrait Owner', { fixture: { untouched: true } }, {
        creator_notes: 'Private fixture note', alternate_greetings: ['One\nTwo'],
    });
    const target = path.join(data, 'characters', avatar);
    const original = fs.readFileSync(target);
    assert.equal(metadata(original).length, 2);
    assert.equal((await post(desktop, 'secrets/write', { key: 'api_key_openrouter', value: 'synthetic-portrait-key' })).status(), 200);
    const settings = JSON.parse(fs.readFileSync(path.join(st, 'default', 'content', 'settings.json'), 'utf8'));
    settings.extension_settings ??= {};
    settings.extension_settings.connectionManager = { selectedProfile: 'vision', profiles: [
        { id: 'vision', mode: 'cc', api: 'openrouter', model: 'synthetic/vision', name: 'Synthetic vision profile' },
    ] };
    fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify(settings));
    const owner = await (await post(desktop, 'plugins/cl-helper/character-studio', { action: 'context' })).json();
    const authorize = await post(desktop, 'plugins/cl-helper/portrait-openrouter', { action: 'generate', scope: owner.scope, quote: 'invalid' });
    assert.equal(authorize.status(), 409);
    const page = await library(desktop);
    page.on('response', response => {
        if (response.url().endsWith('/portrait-openrouter')) console.log('Mock image HTTP', response.request().postDataJSON().action, response.status());
    });
    await openExisting(page, avatar);
    const studio = portrait(page);
    let permit = false;
    page.on('dialog', dialog => permit ? dialog.accept() : dialog.dismiss());
    await click(studio, 'Load OpenRouter models');
    await studio.getByLabel('Endpoint', { exact: true }).locator('option[value=fixture]').waitFor({ state: 'attached', ...wait });
    await studio.getByLabel('Resolution', { exact: true }).selectOption('2K');
    await studio.getByLabel('Variants', { exact: true }).fill('2');
    await studio.getByLabel('Visual prompt').fill('An illustrated fictional astronomer with an indigo coat');
    await studio.getByText('References', { exact: true }).click();
    await studio.getByLabel('Use current avatar as reference').check();
    const log = path.join(here, 'portrait-requests-fixture.log');
    const count = () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').length : 0;
    const before = count();
    const confirmation = page.waitForEvent('dialog');
    const generating = click(studio, 'Generate portrait');
    assert.match((await confirmation).message(), /Estimated \$0\.06/);
    await generating;
    await page.waitForFunction(() => document.querySelector('#portraitStudio .clp-status')?.textContent === '', null, wait);
    assert.equal(count(), before);
    permit = true;
    let visionRequests = 0;
    await page.route('**/api/backends/chat-completions/generate', async route => {
        visionRequests++;
        const body = route.request().postDataJSON();
        assert.equal(body.model, 'synthetic/vision');
        const prompt = body.messages.at(-1).content;
        assert.equal(prompt.length, 2);
        assert.equal(prompt[0].type, 'text');
        assert.ok(prompt[1].image_url.url.startsWith('data:image/jpeg;base64,'));
        assert.ok(!JSON.stringify(prompt).includes('Private fixture note'));
        await route.fulfill({ json: { choices: [{ message: { content: 'Revised fictional astronomer portrait.' }, finish_reason: 'stop' }] } });
    });
    await studio.getByLabel('Analyze selected references with Copilot (vision model)').check();
    await click(studio, 'Draft prompt with Copilot');
    await assertText(studio, 'Visual prompt ready for review.');
    assert.equal(visionRequests, 1);
    assert.equal(count(), before);
    await studio.getByLabel('Visual prompt').fill('An illustrated fictional astronomer with an indigo coat');
    await click(studio, 'Generate portrait');
    await assertText(studio, 'Charged $0.06');
    assert.equal(count(), before + 1);
    assert.equal(await studio.locator('.clp-variants button').count(), 2);
    assert.deepEqual(fs.readFileSync(target), original);
    await page.screenshot({ path: path.join(here, 'portrait-studio-desktop.png') });
    await click(studio, 'Save in character gallery');
    await assertText(studio, 'Portrait saved to the character gallery.');
    assert.ok(fs.readdirSync(path.join(data, 'user', 'images'), { recursive: true }).some(name => /portrait_\d+\.png/.test(name)));
    await click(studio, 'Set as avatar');
    await assertText(studio, 'Avatar updated.');
    const changed = fs.readFileSync(target);
    assert.deepEqual(metadata(changed), metadata(original));
    assert.notDeepEqual(pixels(changed), pixels(original));
    await click(studio, 'Restore previous avatar');
    await assertText(studio, 'Avatar updated.');
    const restored = fs.readFileSync(target);
    assert.deepEqual(metadata(restored), metadata(original));
    assert.deepEqual(pixels(restored), pixels(original));
    await click(studio, 'Close');
    await studio.waitFor({ state: 'hidden', ...wait });
    await page.reload();
    await openExisting(page, avatar);
    assert.equal(await studio.getByLabel('Visual prompt').inputValue(), 'An illustrated fictional astronomer with an indigo coat');
    assert.equal(await studio.locator('.clp-variants button').count(), 2);
    await desktop.close();

    const { context: mobile } = await context(browser, 360);
    const small = await library(mobile);
    small.on('dialog', dialog => dialog.accept());
    let bridgeCalls = 0;
    await small.exposeFunction('portraitFixtureCall', () => { bridgeCalls++; });
    await small.evaluate(base64 => {
        window.PerchanceBridgePortrait = {
            version: 1, async connect() {},
            capabilities: () => ({ resolutions: ['768x768'], maxCount: 1, maxReferences: 1, textConnected: true }),
            async generate() {
                await window.portraitFixtureCall();
                return { images: [{ dataUrl: 'data:image/png;base64,' + base64 }] };
            },
        };
    }, png.toString('base64'));
    await small.locator('#mobileNavMoreBtn').click();
    await small.locator('.mobile-sheet-item').getByText('Character Studio', { exact: true }).click();
    await small.locator('#characterStudio[open] [data-action=portrait]').first().click();
    const compact = portrait(small);
    await compact.getByLabel('Image provider').selectOption('perchance');
    await compact.getByLabel('Visual prompt').fill('Portrait of a fictional observatory archivist');
    await click(compact, 'Generate portrait');
    await assertText(compact, 'Variants in the draft: 1.');
    assert.equal(bridgeCalls, 1);
    assert.equal(await compact.evaluate(node => node.scrollWidth <= node.clientWidth), true);
    await compact.locator('.clp-preview').scrollIntoViewIfNeeded();
    await small.screenshot({ path: path.join(here, 'portrait-studio-mobile.png') });
    await click(compact, 'Set as avatar');
    await assertText(compact, 'Avatar updated.');
    await click(compact, 'Close');
    await compact.waitFor({ state: 'hidden', ...wait });
    assert.equal(await small.locator('#characterStudio [data-ui=avatar]').isVisible(), true);
    await mobile.close();
    console.log('Portrait Studio acceptance passed: OpenRouter server mock and Perchance browser mock.');
})().catch(error => { console.error(error); process.exitCode = 1; })
    .finally(async () => { await browser?.close(); await stop?.(); });
