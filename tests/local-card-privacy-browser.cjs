'use strict';

const { start, base, app, context, launch, seed, png, assert } = require('./stand74.cjs');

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
        console.log('Local resources, per-card media consent and browser settings isolation passed');
    } finally {
        await browser?.close();
        await stop();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });