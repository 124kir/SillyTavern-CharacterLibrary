'use strict';

const { start, base, app, context, launch, seed, png, assert, st, fs, path } = require('./stand74.cjs');

const mediaHost = 'https://card-media.invalid';
const cssHost = 'https://card-css.invalid';
const legacyKey = 'SillyTavernCharacterGallery';

(async () => {
    const stop = await start();
    let browser;
    try {
        browser = await launch();
        const { context: client, requests } = await context(browser);
        const first = await seed(client, 'Synthetic Card Media', {
            cl: { tagline: `<img src="${mediaHost}/tagline.png">A tagline` },
        }, {
            description: `**Readable** ![external](${mediaHost}/description.png) ![local](/user/images/fixture/local.png)`,
            first_mes: `![greeting](${mediaHost}/greeting.png)`,
            alternate_greetings: [`![alternate](${mediaHost}/alternate.png)`],
            creator_notes: `<style>body{background-image:url(${cssHost}/background.png)}
                @font-face{font-family:Fixture;src:url(${cssHost}/font.woff2)}
                p{font-family:Fixture}</style><p>Readable notes</p><img src="${mediaHost}/notes.png">`,
        });
        const second = await seed(client, 'Synthetic Other Card', {}, {
            description: `![other](${mediaHost}/another-card.png)`,
        });
        const token = (await (await client.request.get(base + '/csrf-token')).json()).token;
        const page = await client.newPage();
        const local = [];
        await client.route(base + '/user/images/fixture/local.png', route => {
            local.push(route.request().url());
            return route.fulfill({ contentType: 'image/png', body: png });
        });
        await page.addInitScript(key => localStorage.setItem(key, JSON.stringify({
            chubToken: 'SYNTHETIC_UNOWNED_BACKUP',
            namePreferences: { fixture: 'Unowned name preference' },
        })), legacyKey);
        await page.goto(app + '?csrf=' + encodeURIComponent(token));
        await page.waitForFunction(() => window.clLibraryReady);
        const legacy = await page.evaluate(key => ({
            inUse: Boolean(window.getSetting('chubToken')),
            retained: Boolean(localStorage.getItem(key)),
        }), legacyKey);
        assert.deepEqual(legacy, { inUse: false, retained: true });
        await page.evaluate(() => {
            window.setSettings({ richCreatorNotes: true, allowRichTagline: true, expandCreatorNotes: true,
                chubToken: 'SYNTHETIC_NEW_SESSION' });
        });
        assert.equal(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).chubToken, legacyKey),
            'SYNTHETIC_UNOWNED_BACKUP');

        async function open(avatar) {
            await page.evaluate(file => window.openModal(window.getAllCharacters().find(card => card.avatar === file)), avatar);
            await page.waitForFunction(file => window.getAllCharacters().find(card => card.avatar === file)?._slim === false, avatar);
            await page.locator('#loadLocalCardMedia').waitFor();
        }
        await open(first);
        await page.locator('#modalDescription strong').waitFor();
        await page.locator('#modalCreatorNotes iframe').last().contentFrame().getByText('Readable notes').waitFor();
        await page.waitForFunction(() => document.querySelector('#modalDescription img[referrerpolicy]')?.complete);
        assert(local.length > 0, 'same-origin localized image stays available');
        assert.equal(await page.locator('#modalDescription img[src]').count(), 1);
        assert.equal(await page.locator('#modalFirstMes img[src], #modalProviderTagline img[src]').count(), 0);
        assert(!requests.some(request => request.host.endsWith('.invalid')));

        const approved = page.waitForRequest(request => request.url() === mediaHost + '/description.png');
        await page.locator('#loadLocalCardMedia').click();
        const headers = await (await approved).allHeaders();
        assert.equal(headers.referer, undefined);
        assert(!requests.some(request => request.host === new URL(cssHost).hostname));

        await open(second);
        assert.equal(await page.locator('#modalDescription img[src]').count(), 0);
        assert(!requests.some(request => request.path === '/another-card.png'));
        const defaults = JSON.parse(fs.readFileSync(path.join(st, 'default', 'content', 'settings.json'), 'utf8'));
        defaults.firstRun = false;
        const seeded = await client.request.post(base + '/api/settings/save', {
            headers: { 'X-CSRF-Token': token }, data: defaults,
        });
        assert(seeded.ok(), 'Could not initialize the synthetic host settings');
        const host = await client.newPage();
        await host.goto(base);
        await host.waitForFunction(() => typeof window.SillyTavern?.getContext === 'function');
        await host.evaluate(async url => {
            if (!window.clSettingsProfile) await import(new URL('../index.js', url));
        }, app);
        await host.evaluate(async () => {
            const hostModule = await import('/script.js');
            window.syntheticSettingsReady = () => hostModule.settingsReady;
        });
        await host.waitForFunction(() => window.clSettingsProfile && window.syntheticSettingsReady());
        await host.bringToFront();
        const iframe = await host.evaluateHandle(url => {
            const frame = document.createElement('iframe');
            frame.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:1000000';
            frame.src = url;
            document.body.append(frame);
            return frame;
        }, app + '?csrf=' + encodeURIComponent(token) + '&embedded=1');
        const connected = await iframe.asElement().contentFrame();
        await connected.waitForFunction(() => window.clLibraryReady);
        assert.equal(await connected.evaluate(() => typeof profileSettingsContext()?.saveSettingsDebounced), 'function');
        await connected.locator('#gallerySettingsBtn').evaluate(button => button.click());
        let approvedProfile;
        host.once('dialog', async dialog => {
            approvedProfile = dialog.message();
            await dialog.accept();
        });
        const settingsWrite = host.waitForResponse(response => approvedProfile && new URL(response.url()).pathname === '/api/settings/save'
            && response.request().method() === 'POST');
        await connected.locator('#restoreLegacySettingsBtn').click();
        assert((await settingsWrite).ok(), 'Host did not acknowledge the settings write');
        assert.match(approvedProfile, /default-user/);
        await connected.waitForFunction(key => localStorage.getItem(key) === null, legacyKey);
        const saved = await client.request.post(base + '/api/settings/get', {
            headers: { 'X-CSRF-Token': token }, data: {},
        });
        assert(saved.ok());
        const response = await saved.json();
        const settings = typeof response.settings === 'string' ? JSON.parse(response.settings) : response.settings;
        assert.equal(settings.extension_settings[legacyKey].chubToken, 'SYNTHETIC_UNOWNED_BACKUP');
        console.log('Local media, per-card consent, isolated settings and verified browser backup restoration passed');
    } finally {
        await browser?.close();
        await stop();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });