const { start, context, library, launch, seed, readablePng, base, data, st, fs, path, here, assert, png } = require('./stand74.cjs');
const { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url');

const upstreamLog = path.join(here, '77-upstream-' + Date.now() + '.jsonl');
process.env.CL_DISCOVERY_UPSTREAM_LOG = upstreamLog;
const preload = path.join(__dirname, 'discovery-network-fixture.cjs');
const timeout = { timeout:30000 };
const linkRoute = '**/api/plugins/cl-helper/character-link';
const result = (page, id) => page.locator('.cl-discovery-card[data-result="' + id + '"]');
const dialog = page => page.locator('dialog#preImportDuplicateModal[open]');
const pngPath = avatar => path.join(data, 'characters', avatar);
const hostRequire = createRequire(path.join(st, 'package.json'));
const pngChunks = hostRequire('png-chunks-extract');
const pngText = hostRequire('png-chunk-text');

function cardChunks(avatar) {
    const metadata = new Map(), image = [];
    for (const chunk of pngChunks(fs.readFileSync(pngPath(avatar)))) {
        if (chunk.name === 'tEXt') {
            const { keyword, text } = pngText.decode(chunk.data);
            if (keyword === 'chara' || keyword === 'ccv3') {
                metadata.set(keyword, JSON.parse(Buffer.from(text, 'base64').toString('utf8')));
                continue;
            }
        }
        image.push([chunk.name, Buffer.from(chunk.data)]);
    }
    return { metadata, image };
}

function assertLinkOnly(avatar, before, provider, id) {
    const after = cardChunks(avatar);
    assert.deepEqual(after.image, before.image);
    assert.equal(after.metadata.size, before.metadata.size);
    for (const [key, card] of after.metadata) {
        const link = card.data.extensions[provider];
        assert.equal(String(provider === 'chartavern' ? link.path : link.id), id);
        delete card.data.extensions[provider];
        assert.deepEqual(card, before.metadata.get(key));
    }
}

async function browserRoutes(page, tavern) {
    await page.route('https://ts-lb.nd-api.com/**', route => route.fulfill({ json:{ found:1, hits:[{ document:{
        id:'fixture03', name:'Synthetic Spicy fixture03', creator_username:'Fixture Author',
        definition_visible:true, visibility:'public', avatar_url:'avatars/synthetic.png',
    } }] } }));
    await page.route('https://prod.nd-api.com/v2/characters/**', route => {
        const id = new URL(route.request().url()).pathname.split('/').at(-1);
        return route.fulfill({ json:{
            id, visibility:'public', name:'Synthetic Spicy ' + id, creator_username:'Fixture Author',
            definition_visible:id !== 'fixture02', definition:id === 'fixture02' ? 'HIDDEN SENTINEL' : 'A synthetic online definition for comparing characters.',
            greeting:'Hello from online', alternate_greetings:['Another greeting'], scenario:'',
            character_version:'2.1', tags:['Adventure'], avatar_url:'avatars/synthetic.png',
        } });
    });
    await page.route('https://ct-cards.storage.character-tavern.com/**', route => route.fulfill({
        body:tavern, contentType:'image/png', headers:{ 'Access-Control-Allow-Origin':'*' },
    }));
}

async function discovery(page) {
    await page.waitForFunction(() => window.clLibraryReady && window.ProviderRegistry?.getOnlineViews().some(view => view.id === 'discovery'), null, timeout);
    await page.locator('#discoveryBtn').evaluate(node => node.click());
    await page.locator('#discoveryQuery').waitFor();
    await page.locator('.cl-discovery-sources input[value=spicychat]').check();
    await page.locator('#discoveryQuery').fill('smart-test');
    await page.locator('#discoveryQuery').press('Enter');
    for (const id of ['fixture03', 'fixture/tavern', '101']) {
        try { await result(page, id).waitFor({ timeout:10000 }); }
        catch (error) {
            const status = await page.locator('.cl-discovery-group-header, .cl-discovery-source-status').allTextContents();
            throw new Error(`Fixture ${id} unavailable: ${status.join(' / ')}`, { cause:error });
        }
    }
}

async function compareResult(page, id) {
    await result(page, id).getByRole('button', { name:'Compare with local' }).click();
    const review = dialog(page);
    await review.waitFor(timeout);
    return review;
}

async function choose(review, avatar) {
    await review.locator('.cl-smart-picker input[type=search]').fill(avatar);
    const candidate = review.locator('.cl-smart-candidate');
    await candidate.click();
    assert.equal(await candidate.getAttribute('aria-pressed'), 'true');
}

async function expectLinked(page, id) {
    await result(page, id).getByText('In library', { exact:false }).waitFor(timeout);
}

async function seedCards(c) {
    const local = await seed(c, 'Synthetic Spicy fixture03', { unknown:{ nested:[1, false] }, cl:{ tagline:'Local blurb', pageName:'Local listing' } }, {
        character_version:'1.0', scenario:'Local scenario', alternate_greetings:['Local alternate'],
        mes_example:'Local example', unknown_property:{ keep:true },
    });
    const conflict = await seed(c, 'Synthetic Spicy fixture03', { chartavern:{ path:'other/existing' } });
    const ct = await seed(c, 'Synthetic Tavern');
    const bot = await seed(c, 'Synthetic Bot 101');
    const hidden = await seed(c, 'Synthetic Spicy fixture02');
    return { local, conflict, ct, bot, hidden };
}

async function desktop(browser, codec, tavern) {
    const { context:c, requests } = await context(browser);
    const cards = await seedCards(c);
    const page = await library(c);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await browserRoutes(page, tavern);
    await discovery(page);

    const row = result(page, 'fixture03');
    await row.getByRole('button', { name:'Save for Later' }).click();
    await row.getByRole('button', { name:'Remove from Saved for Later' }).waitFor();

    const noTokenizer = route => route.fulfill({ status:503, json:{ error:'Synthetic tokenizer unavailable' } });
    await page.route('**/api/plugins/cl-helper/character-token-counts', noTokenizer);
    await row.getByRole('button', { name:'Preview' }).click();
    const preview = page.locator('#spicyCharModal');
    await preview.getByRole('button', { name:'Compare with local' }).click();
    const review = dialog(page);
    await review.waitFor(timeout);
    await review.locator('.cl-smart-picker input[type=search]').fill('Synthetic Spicy fixture03');
    await review.locator('.cl-smart-candidate').nth(1).waitFor(timeout);
    await choose(review, cards.local);
assert.equal(await review.locator('.cl-smart-side img').first().getAttribute('referrerpolicy'), 'no-referrer');
    await choose(review, cards.conflict);
    await review.getByText(/Conflicting source · CharacterTavern/).waitFor(timeout);
    assert.ok(await review.getByRole('button', { name:'Link existing character' }).isDisabled());
    await review.getByText('Estimated locally at 4 characters per token.', { exact:true }).waitFor();
    await page.unroute('**/api/plugins/cl-helper/character-token-counts', noTokenizer);
    await choose(review, cards.local);
    await review.getByText('Unlinked', { exact:true }).waitFor(timeout);
    await review.getByText('Embedded lorebook entries', { exact:true }).waitFor();
    await review.getByText(/Comparable fields only · Absolute difference/).waitFor();
    await review.getByText(/Local GPT-2 tokenizer/).waitFor(timeout);
    await review.getByText('Personality · Unknown online').waitFor();
    await review.getByText('Scenario · Different').waitFor();
    await review.getByText('Empty', { exact:true }).first().waitFor();
    await review.getByRole('checkbox', { name:'Only differences' }).check();
    assert.equal(await review.getByText('Personality · Unknown online').count(), 0);
    await review.getByText('Token breakdown', { exact:true }).click();
    await review.locator('.cl-smart-content').evaluate(node => { node.scrollTop = 0; });
    await page.screenshot({ path:path.join(here, '77-smart-comparison-desktop.png'), animations:'disabled' });

    const initial = fs.readFileSync(pngPath(cards.local));
    const refuse = route => route.request().postDataJSON().expected
        ? route.fulfill({ status:503, json:{ error:'Synthetic write refusal' } }) : route.continue();
    await page.route(linkRoute, refuse);
    await review.getByRole('button', { name:'Link existing character' }).click();
    await review.getByText('Synthetic write refusal').waitFor();
    assert.deepEqual(fs.readFileSync(pngPath(cards.local)), initial);
    assert.equal(await row.getByText('In library', { exact:false }).count(), 0);
    await page.unroute(linkRoute, refuse);

    let afterEdit;
    const race = async route => {
        if (route.request().postDataJSON().expected) {
            const card = await readablePng(cards.local);
            card.data.personality = 'A concurrent synthetic personality';
            afterEdit = Buffer.from(codec.write(initial, JSON.stringify(card)));
            fs.writeFileSync(pngPath(cards.local), afterEdit);
        }
        await route.continue();
    };
    await page.route(linkRoute, race);
    await review.getByRole('button', { name:'Link existing character' }).click();
    await review.getByText(/The character changed/).waitFor();
    assert.deepEqual(fs.readFileSync(pngPath(cards.local)), afterEdit);
    await page.unroute(linkRoute, race);
    await page.keyboard.press('Escape');
    await review.waitFor({ state:'detached' });
    await preview.locator('.close-btn').first().click();

    const hidden = await compareResult(page, 'fixture02');
    await choose(hidden, cards.hidden);
    await hidden.getByText('Description · Unknown online').waitFor(timeout);
    assert.doesNotMatch(await hidden.innerText(), /HIDDEN SENTINEL/);
    await hidden.getByRole('button', { name:'Done', exact:true }).click();

    const before = cardChunks(cards.local);
    const writes = [], watched = [];
    page.on('request', req => {
        const url = new URL(req.url());
        watched.push({ url, method:req.method(), body:req.postData() });
        if (url.pathname.endsWith('/character-link') && req.method() === 'POST') {
            const body = req.postDataJSON();
            if (body.expected) writes.push(body);
        }
    });
    await row.getByRole('button', { name:'Queue import' }).click();
    await page.getByRole('button', { name:'Start queue' }).click();
    const queuedReview = dialog(page);
    await queuedReview.waitFor(timeout);
    await choose(queuedReview, cards.local);
    await queuedReview.getByText('Unlinked', { exact:true }).waitFor();
    await page.screenshot({ path:path.join(here, '77-smart-import-desktop.png'), animations:'disabled' });
    const beforeLink = watched.length;
    await queuedReview.getByRole('button', { name:'Link existing character' }).click();
    await page.locator('#discoveryImportQueue li[data-state=linked]').waitFor(timeout);
    assert.equal(writes.length, 1);
    assert.equal(writes[0].avatar, cards.local);
    assert.equal(writes[0].provider, 'spicychat');
    assert.deepEqual(Object.keys(writes[0]).sort(), ['avatar', 'expected', 'metadata', 'provider']);
    const linkingTraffic = watched.slice(beforeLink);
    assert.ok(linkingTraffic.some(req => req.url.pathname.endsWith('/character-link')));
    assert.equal(linkingTraffic.some(req => req.url.origin !== base || /^\/api\/(chats|characters|worldinfo|settings)\b/.test(req.url.pathname)), false);
    const journalPath = '/api/plugins/cl-helper/library-import-journal';
    const allowedPosts = new Set(['/api/plugins/cl-helper/character-link', '/api/plugins/cl-helper/character-token-counts', journalPath]);
    const unexpectedPosts = linkingTraffic.filter(req => req.method === 'POST' && !allowedPosts.has(req.url.pathname));
    assert.deepEqual(unexpectedPosts.map(req => req.url.pathname), [], 'Unexpected Smart Import POST paths');
    const journalPosts = linkingTraffic.filter(req => req.method === 'POST' && req.url.pathname === journalPath);
    assert.equal(journalPosts.length, 1);
    const job = JSON.parse(journalPosts[0].body).jobs.find(row => row.provider === 'spicychat' && row.source === 'fixture03');
    assert.equal(job?.phase, 'linked');
    assert.deepEqual(Object.keys(job).sort(), ['attempt', 'avatar', 'id', 'phase', 'provider', 'revision', 'source', 'updated']);
    assertLinkOnly(cards.local, before, 'spicychat', 'fixture03');
    await expectLinked(page, 'fixture03');

    const linked = await compareResult(page, 'fixture03');
    await choose(linked, cards.local);
    await linked.getByRole('button', { name:'Already linked' }).waitFor();
    assert.ok(await linked.getByRole('button', { name:'Already linked' }).isDisabled());
    assert.equal(writes.length, 1);
    await linked.getByRole('button', { name:'Done', exact:true }).click();

    const ctBefore = cardChunks(cards.ct);
    const ct = await compareResult(page, 'fixture/tavern');
    await choose(ct, cards.ct);
    await ct.getByText('Tavern synthetic public definition', { exact:true }).waitFor(timeout);
    await ct.getByRole('button', { name:'Link existing character' }).click();
    await expectLinked(page, 'fixture/tavern');
    assertLinkOnly(cards.ct, ctBefore, 'chartavern', 'fixture/tavern');

    const botBefore = cardChunks(cards.bot);
    const bot = await compareResult(page, '101');
    await choose(bot, cards.bot);
    await bot.getByText('Bot public definition', { exact:true }).waitFor(timeout);
    await bot.getByRole('button', { name:'Link existing character' }).click();
    await expectLinked(page, '101');
    assertLinkOnly(cards.bot, botBefore, 'botbooru', '101');

    const update = await compareResult(page, '101');
    await choose(update, cards.bot);
    await update.getByRole('button', { name:'Update existing character' }).click();
    await update.getByRole('checkbox', { name:/Apply Description/ }).check();
    await update.getByRole('button', { name:'Apply selected fields' }).click();
    await update.waitFor({ state:'detached', timeout:30000 });
    const changed = await readablePng(cards.bot);
    assert.equal(changed.data.description, 'Bot public definition');
    assert.equal(changed.data.first_mes, 'Local greeting');
    assert.equal(changed.data.extensions.botbooru.id, '101');

    await page.evaluate(() => window.openMyLibrary());
    await page.locator('[data-action=saved]').click();
    await page.locator('.cl-library-saved-list article').filter({ hasText:'Synthetic Spicy fixture03' })
        .getByText('In library', { exact:false }).waitFor(timeout);
    await page.locator('#myLibraryOverlay [data-action=close]').click();

    await page.evaluate(async () => {
        setSetting('disabledProviders', (getSetting('disabledProviders') || []).filter(id => id !== 'spicychat'));
        await activateOnlineProvider('spicychat');
    });
    await page.locator('#spicyGrid [data-spicy-id="fixture03"].in-library').waitFor(timeout);
    assert.equal(requests.some(req => req.forwardedPrivateHeader), false);
    assert.equal(watched.some(req => req.url.origin !== base && req.body?.includes('A concurrent synthetic personality')), false);
    const serverTraffic = fs.readFileSync(upstreamLog, 'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(serverTraffic.some(req => req.leaked), false);
    assert.deepEqual(errors, []);
    await c.close();
    return cards;
}

async function mobile(browser, width, tavern, cards) {
    const { context:c } = await context(browser, width);
    const page = await library(c);
    await browserRoutes(page, tavern);
    await discovery(page);
    const current = await compareResult(page, 'fixture03');
    await choose(current, cards.local);
    await current.getByRole('button', { name:'Already linked' }).waitFor(timeout);
    await current.getByText('Token breakdown', { exact:true }).click();
    await current.getByText('Compare card fields', { exact:true }).evaluate(summary => {
        summary.parentElement.open = true;
    });
    await current.getByRole('button',{name:'Smart Compare',exact:true}).click();
    const smartCompare = page.locator('#smartCompare[open]');
    await smartCompare.waitFor(timeout);
    await smartCompare.getByRole('button',{name:'Close',exact:true}).click();
    const bounds = await current.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width);
    assert.equal(await current.evaluate(node => node.scrollWidth <= node.clientWidth), true);
    await page.screenshot({ path:path.join(here, '77-smart-import-' + width + '.png'), animations:'disabled' });
    await current.getByRole('button', { name:'Done', exact:true }).click();
    await c.close();
}

let stop, browser;
(async () => {
    stop = await start('new', preload);
    browser = await launch();
    const codec = await import(pathToFileURL(path.join(st, 'src', 'character-card-parser.js')).href);
    const tavern = Buffer.from(codec.write(png, JSON.stringify({ spec:'chara_card_v2', spec_version:'2.0', data:{
        name:'Synthetic Tavern', creator:'Tavern Author', description:'Tavern synthetic public definition', first_mes:'Tavern greeting',
        alternate_greetings:[], tags:['Adventure'], character_book:{ entries:[{ content:'Tavern entry' }] }, extensions:{},
    } })));
    const cards = await desktop(browser, codec, tavern);
    await stop();
    stop = await start('new', preload);
    for (const width of [360, 390]) await mobile(browser, width, tavern, cards);

    const { context:c } = await context(browser);
    const page = await library(c);
    await browserRoutes(page, tavern);
    await discovery(page);
    for (const id of ['fixture03', 'fixture/tavern', '101']) await expectLinked(page, id);
    await page.evaluate(avatar => window.openProviderLinkModal(window.getAllCharacters().find(char => char.avatar === avatar)), cards.local);
    await page.locator('#providerLinkUnlinkBtn').click();
    await page.waitForFunction(avatar => !window.ProviderRegistry.getProvider('spicychat').getLinkInfo(
        window.getAllCharacters().find(char => char.avatar === avatar)), cards.local, timeout);
    await result(page, 'fixture03').getByText('Possible match', { exact:false }).waitFor(timeout);
    const saved = await readablePng(cards.local);
    assert.equal(saved.data.extensions.spicychat, undefined);
    assert.equal(saved.data.personality, 'A concurrent synthetic personality');
    await c.close();
    console.log('PASS smart import comparison, three provider links, CAS race, failed write, idempotence, fields, catalog indicators, queue, restart, unlink, 360/390 px');
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
    if (browser) await browser.close();
    if (stop) await stop();
});
