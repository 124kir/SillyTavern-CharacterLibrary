
const http = require('node:http');
const { start, context, library, launch, seed, path, here, assert, fs, data, base, until } = require('./stand74.cjs');

const cards = [
    ['Lighthouse Keeper', ['lighthouse', 'coastal'], 'A night watch through fog'],
    ['Storm Navigator', ['lighthouse', 'coastal'], 'A lighthouse in heavy fog'],
    ['Coastal Historian', ['lighthouse', 'coastal'], 'Research in a coastal village'],
    ['Маяк Полярной Ночи', ['маяк', 'арктика'], 'Хранитель Арктики'],
    ['Trail Scout', ['mountain'], 'A snowy alpine trail'],
    ['Black Lighthouse', ['lighthouse', 'BLOCKED_TAG'], 'A horror lighthouse'],
    ['Fog Cartographer', ['lighthouse', 'maps'], 'A lighthouse and maps'],
    ['Tea Merchant', ['market'], 'A quiet market stall'],
    ['Ceramic Artist', ['craft'], 'A potter and clay'],
    ['Museum Guard', ['museum'], 'Old sculptures after dark'],
    ['Alpine Explorer', ['mountain'], 'A high mountain pass'],
    ['Robot Orchard', ['space'], 'A space station orchard'],
    ['Wildlife Keeper', ['nature'], 'A guide to local wildlife'],
    ['Concert Pianist', ['music'], 'A rehearsal hall after hours'],
    ['Roving Teacher', ['travel'], 'A school and a train'],
];
const closed = { status: 200, headers: { 'content-type': 'application/json' } };
const response = choices => JSON.stringify({ choices: [{ message: { content: JSON.stringify(choices) } }] });
const reviewBody = messages => messages.map(message => message.role.toUpperCase() + '\n' + message.content).join('\n\n');
let stop, browser, server;

async function run() {
    stop = await start();
    browser = await launch();
    const { context: c } = await context(browser);
    const avatars = [];
    for (const [index, [name, tags, tagline]] of cards.entries()) {
        avatars.push(await seed(c, name, { cl: { tagline }, private_record: 'NO_EXTENSION_SENTINEL' }, {
            tags, creator: 'NO_CREATOR_SENTINEL_' + index, creator_notes: 'NO_NOTES_SENTINEL',
            description: 'NO_DESCRIPTION_SENTINEL',
            personality: 'NO_PERSONALITY_SENTINEL', first_mes: 'NO_GREETING_SENTINEL',
            character_book: { name: 'NO_LOREBOOK_SENTINEL', entries: [{ id: 1, keys: ['Synthetic'], content: 'NO_LORE_ENTRY_SENTINEL' }] },
        }));
    }
    const original = fs.readFileSync(path.join(data, 'characters', avatars[0]));
    const files = path.join(data, 'user', 'files');
    fs.mkdirSync(files, { recursive: true });
    const protectedFiles = [
        ['_cl_smart_collections.json', '{"version":1,"collections":[],"manualOrder":[],"manualPins":{}}'],
        ['_cl_saved_for_later.json', '{"version":1,"bookmarks":[]}'],
    ];
    for (const [name, json] of protectedFiles) fs.writeFileSync(path.join(files, name), json);
    const page = await library(c);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.waitForFunction(expected => window.clLibraryReady && window.openPersonalDiscovery && window.getAllCharacters().length === expected, cards.length);
    await page.evaluate(id => window.openPlaylistPicker([id]), avatars[0]);
    await page.locator('#playlistPickerSearch').fill('Synthetic Discovery Playlist');
    await page.locator('#playlistPickerSearch').press('Enter');
    await page.waitForFunction(() => window.playlistsGetAll?.().some(p => p.name === 'Synthetic Discovery Playlist' && p.characters.length === 1));
    await page.locator('#playlistPickerCloseBtn').click();
    const playlist = path.join(files, '_cl_playlists.json');
    const playlistBefore = await until(() => {
        if (!fs.existsSync(playlist)) return false;
        try {
            const bytes = fs.readFileSync(playlist);
            const stored = JSON.parse(bytes);
            return Object.values(stored.playlists).some(entry => entry.name === 'Synthetic Discovery Playlist'
                && entry.characters.includes(avatars[0])) && bytes;
        } catch {
            return false;
        }
    });

    const forbidden = [];
    let observeLocal = true;
    page.on('request', request => {
        if (!observeLocal) return;
        const url = new URL(request.url());
        if (url.origin !== base || /^\/api\/(?:chats|worldinfo|settings|characters\/(?:all|get|chats)|backends)/.test(url.pathname)) {
            forbidden.push(url.origin + url.pathname);
        }
    });
    await page.locator('#moreOptionsBtn').click();
    await page.locator('#personalDiscoveryBtn').click();
    const feed = page.locator('#clPersonalDiscovery');
    const status = feed.locator('[data-role=status]');
    const shelves = feed.locator('[data-role=shelves]');
    const prefs = feed.locator('[data-role=prefs]');
    const query = feed.locator('[name=query]');
    const localFind = () => feed.getByRole('button', { name: 'Find locally' }).click();
    await shelves.getByRole('heading', { name: 'Recommended for You' }).waitFor();
    await shelves.getByText('Choose preferred tags', { exact: false }).waitFor();
    await feed.getByRole('button', { name: 'Close Discover for You' }).focus();
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), 'Refresh feed');
    await prefs.locator('summary').click();
    await prefs.locator('[name=preferred]').fill('lighthouse, NO_PROFILE_SENTINEL');
    await prefs.locator('[name=excluded]').fill('BLOCKED_TAG');
    await prefs.locator('[name=preferredAuthors]').fill('Unmatched author');
    await prefs.locator('[name=card]').fill('Lighthouse Keeper');
    await prefs.getByRole('button', { name: 'Use as example' }).click();
    await prefs.getByRole('button', { name: 'Save preferences' }).click();
    await shelves.getByText('Similar to Lighthouse Keeper').waitFor();
    await status.getByText('Saved for this browser.', { exact: true }).waitFor();
    assert.equal(await shelves.getByRole('button', { name: 'Black Lighthouse', exact: true }).count(), 0);
    await prefs.locator('[name=preferred]').fill('discarded draft');
    await prefs.getByRole('button', { name: 'Discard edits' }).click();
    assert.match(await prefs.locator('[name=preferred]').inputValue(), /lighthouse/);
    await prefs.locator('summary').click();
    await page.screenshot({ path: path.join(here, '76-discover-desktop.png'), animations: 'disabled' });

    await query.fill('lighthouse');
    await localFind();
    const storm = shelves.locator('article').filter({ has: page.getByRole('button', { name: 'Storm Navigator', exact: true }) });
    await storm.getByText('Matching terms:', { exact: false }).waitFor();
    for (const label of ['More like this', 'Less like this', 'Not interested']) {
        await storm.getByRole('button', { name: label }).click();
        await status.getByText('Saved for this browser.', { exact: true }).waitFor();
    }
    await storm.waitFor({ state: 'detached' });
    await feed.getByRole('button', { name: 'Undo feedback' }).click();
    await storm.waitFor();
    await prefs.locator('summary').click();
    await prefs.getByRole('button', { name: 'Clear feedback' }).click();
    await page.locator('#clConfirmConfirmBtn').click();
    await prefs.getByText('No feedback recorded.').waitFor();
    await prefs.locator('summary').click();
    await storm.getByRole('button', { name: 'More like this' }).click();
    await status.getByText('Saved for this browser.', { exact: true }).waitFor();

    await query.fill('маяк');
    await localFind();
    await shelves.getByRole('button', { name: 'Маяк Полярной Ночи' }).waitFor();
    await query.fill('');
    await feed.locator('[name=tags]').fill('mountain');
    await feed.locator('[name=authors]').fill('NO_CREATOR_SENTINEL_4');
    await localFind();
    await shelves.getByRole('button', { name: 'Trail Scout' }).waitFor();
    assert.equal(await shelves.locator('article').count(), 1);
    await shelves.getByRole('button', { name: 'Trail Scout' }).click();
    await page.locator('#charModal:not(.hidden)').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('#charModal').waitFor({ state: 'hidden' });
    assert.deepEqual(forbidden, []);
    assert.deepEqual(fs.readFileSync(playlist), playlistBefore);
    for (const [file, json] of protectedFiles) assert.equal(fs.readFileSync(path.join(files, file), 'utf8'), json);
    assert.deepEqual(fs.readFileSync(path.join(data, 'characters', avatars[0])), original);

    await shelves.getByRole('checkbox', { name: 'Select Trail Scout for playlist' }).check();
    await feed.getByRole('button', { name: 'Save 1 to playlist' }).click();
    await page.locator('#playlistPickerSearch').fill('Selected Discovery Result');
    await page.locator('#playlistPickerSearch').press('Enter');
    await page.waitForFunction(id => window.playlistsGetAll?.().some(p => p.name === 'Selected Discovery Result' && p.characters.includes(id)), avatars[4]);
    await page.locator('#playlistPickerCloseBtn').click();
    await page.keyboard.press('Escape');
    await feed.waitFor({ state: 'hidden' });

    observeLocal = false;
    await page.reload();
    await page.waitForFunction(() => window.clLibraryReady && window.openPersonalDiscovery);
    await page.evaluate(() => window.openPersonalDiscovery());
    await shelves.getByText('Similar to Lighthouse Keeper').waitFor();
    await prefs.locator('summary').click();
    assert.match(await prefs.locator('[name=preferred]').inputValue(), /NO_PROFILE_SENTINEL/);
    await prefs.getByText(/Latest: More like this · Storm Navigator/).waitFor();
    await prefs.locator('summary').click();
    const syntheticProfile = await page.evaluate(() => Object.keys(localStorage)
        .filter(key => key.startsWith('character-library/recommendations/'))
        .map(key => [key, localStorage.getItem(key)]));
    for (const width of [360, 390]) {
        const { context: handset } = await context(browser, width);
        const mobile = await library(handset);
        await mobile.waitForFunction(() => window.clLibraryReady && window.openPersonalDiscovery);
        await mobile.evaluate(profile => {
            for (const [key, value] of profile) localStorage.setItem(key, value);
            return window.openPersonalDiscovery();
        }, syntheticProfile);
        const content = mobile.locator('#clPersonalDiscovery .cl-personal');
        const bounds = await content.evaluate(el => ({ width: el.clientWidth, scroll: el.scrollWidth, viewport: innerWidth }));
        assert.ok(bounds.width <= width && bounds.scroll <= bounds.width + 1 && bounds.viewport === width, JSON.stringify(bounds));
        await content.getByRole('heading', { name: 'Because You Liked' }).waitFor();
        await mobile.screenshot({ path: path.join(here, '76-discover-mobile-' + width + '.png'), animations: 'disabled' });
        await handset.close();
    }
    await page.evaluate(() => window.getAllCharacters().forEach(card => Object.assign(card, {
        chat: 'NO_CHAT_TITLE_SENTINEL', date_last_chat: 'NO_LAST_CHAT_SENTINEL',
        chat_size: 'NO_CHAT_SIZE_SENTINEL', total_messages: 'NO_COUNT_SENTINEL', persona: 'NO_PERSONA_SENTINEL',
    })));

    const generation = [];
    let request404 = false;
    await page.route('**/api/settings/get', route => route.fulfill({ json: {
        settings: JSON.stringify({ preset_settings_openai: 'Synthetic', extension_settings: {}, proxies: [] }),
        openai_setting_names: ['Synthetic'],
        openai_settings: [JSON.stringify({ chat_completion_source: 'openai', openai_model: 'fixture-llm' })],
    } }));
    const handleST = async route => {
        generation.push({ url: route.request().url(), ...route.request().postDataJSON() });
        if (request404 && new URL(route.request().url()).pathname.includes('backends')) return route.fulfill({ status: 404 });
        return route.fulfill({ ...closed, body: response([{ index: 1, reason: 'NO_MODEL_ECHO_SENTINEL' }]) });
    };
    await page.route('**/api/backends/chat-completions/generate', handleST);
    await page.route('**/api/openai/generate', handleST);
    await feed.getByRole('button', { name: 'AI Recommender' }).click();
    const recommender = page.locator('#recommenderModal');
    const aiPrompt = page.locator('#recommenderPrompt');
    const review = page.locator('#recommenderReview');
    const prepareAI = () => page.locator('#recommenderSubmitBtn').click();
    const setting = id => page.locator('#recommender' + id);
    const toggle = async (id, enabled) => {
        const input = setting(id);
        if (await input.isChecked() !== enabled) {
            await input.focus();
            await page.keyboard.press('Space');
        }
        assert.equal(await input.isChecked(), enabled);
    };
    await setting('StConnectionText').getByText('openai — fixture-llm', { exact: false }).waitFor();
    await setting('SettingsToggle').click();
    await aiPrompt.fill('lighthouse fog');
    assert.equal(await setting('Sampling').inputValue(), 'random');
    for (const key of ['Tags', 'CreatorNotes', 'Creator', 'Description', 'Source']) await toggle('Include' + key, false);
    await toggle('IncludeTagline', true);
    await prepareAI();
    await review.waitFor();
    assert.match(await review.innerText(), /fixture-llm/);
    assert.match(await review.innerText(), /upstream address unavailable/);
    assert.equal(generation.length, 0);
    await review.getByRole('button', { name: 'Cancel', exact: true }).click();
    await review.waitFor({ state: 'hidden' });
    assert.equal(generation.length, 0);

    await setting('Sampling').selectOption('relevance');
    await page.evaluate(() => { document.getElementById('recommenderSampleSize').value = '10'; });
    await prepareAI();
    await review.locator('summary').click();
    const approved = await review.locator('pre').textContent();
    assert.match(approved, /#1 "(Storm Navigator|Lighthouse Keeper|Fog Cartographer)"/);
    assert.match(approved, /\[tagline: /);
    assert.match(approved, /USER REQUEST: lighthouse fog/);
    assert.doesNotMatch(approved, /NO_|BLOCKED_TAG|\[tags:|\[creator:/);
    await page.screenshot({ path: path.join(here, '76-ai-review.png'), animations: 'disabled' });
    await page.evaluate(() => { document.getElementById('recommenderPrompt').value = 'NO_LATE_UI_MUTATION'; });
    request404 = true;
    await review.getByRole('button', { name: 'Send AI request' }).click();
    await recommender.locator('.recommender-result-card').waitFor();
    request404 = false;
    assert.equal(generation.length, 2);
    assert.equal(reviewBody(generation[0].messages), approved);
    assert.deepEqual(generation[0].messages, generation[1].messages);
    assert.equal(generation[1].model, 'fixture-llm');
    assert.doesNotMatch(JSON.stringify(generation), /NO_|BLOCKED_TAG/);

    const firstPick = await recommender.locator('.recommender-result-name-link').textContent();
    await setting('RerollBtn').click();
    await review.waitFor();
    assert.ok(!(await review.locator('pre').textContent()).includes(JSON.stringify(firstPick)));
    await review.getByRole('button', { name: 'Cancel', exact: true }).click();
    await review.waitFor({ state: 'hidden' });
    assert.equal(generation.length, 2);

    await aiPrompt.fill('lighthouse fog');
    await setting('Sampling').selectOption('hybrid');
    await toggle('BatchMode', true);
    await page.evaluate(() => { document.getElementById('recommenderMaxResults').value = '1'; });
    await prepareAI();
    await review.waitFor();
    const batchPreview = await review.locator('pre').textContent();
    assert.match(batchPreview, /Batch 1/);
    assert.match(batchPreview, /Batch 3/);
    assert.equal(generation.length, 2);
    await review.getByRole('button', { name: 'Send AI request' }).click();
    await until(() => generation.length === 6);
    await recommender.locator('.recommender-result-card').waitFor();
    const map = generation.slice(2, 5);
    const reduce = generation[5];
    for (const request of map) assert.ok(batchPreview.includes(reviewBody(request.messages)));
    assert.match(reduce.messages[1].content, /^FINALISTS \(3 characters\)/);
    for (const line of reduce.messages[1].content.split('\n').filter(line => line.startsWith('#'))) {
        const text = line.replace(/^#\d+ /, '');
        assert.ok(map.some(request => request.messages[1].content.includes(text)));
    }
    assert.doesNotMatch(JSON.stringify(generation), /NO_|BLOCKED_TAG|\[tags:|\[creator:/);

    // Real HTTP receiver for the existing Custom path, including headers and a rejected redirect.
    const received = [];
    let redirect = false;
    server = http.createServer((req, res) => {
        res.setHeader('Access-Control-Allow-Origin', base);
        res.setHeader('Access-Control-Allow-Headers', 'authorization, content-type');
        res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
        if (req.method === 'OPTIONS') return res.end();
        let body = '';
        req.setEncoding('utf8').on('data', chunk => { body += chunk; }).on('end', () => {
            received.push({ path: req.url, headers: req.headers, body: JSON.parse(body) });
            if (redirect) {
                res.writeHead(307, { Location: '/redirect-sink' });
                return res.end();
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(response([{ index: 1, reason: 'Loopback recommendation' }]));
        });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + server.address().port;
    await page.route(origin + '/**', route => route.continue());
    await recommender.getByRole('button', { name: 'Custom', exact: true }).click();
    await setting('ApiUrl').fill(origin + '/v1');
    await setting('ApiKey').fill('SYNTHETIC_HEADER_ONLY');
    await setting('Model').fill('fixture-custom');
    await toggle('BatchMode', false);
    await setting('Sampling').selectOption('random');
    await prepareAI();
    await review.waitFor();
    assert.match(await review.innerText(), /fixture-custom/);
    assert.match(await review.innerText(), new RegExp(origin));
    assert.doesNotMatch(await review.textContent(), /SYNTHETIC_HEADER_ONLY|\/v1/);
    const customPreview = await review.locator('pre').textContent();
    await review.getByRole('button', { name: 'Send AI request' }).click();
    await recommender.getByText('Loopback recommendation').waitFor();
    assert.equal(received.length, 1);
    assert.equal(received[0].path, '/v1/chat/completions');
    assert.equal(received[0].headers.authorization, 'Bearer SYNTHETIC_HEADER_ONLY');
    assert.equal(received[0].headers.cookie, undefined);
    assert.equal(received[0].headers.referer, undefined);
    assert.deepEqual(customPreview, reviewBody(received[0].body.messages));
    assert.doesNotMatch(JSON.stringify(received[0].body), /NO_|SYNTHETIC_HEADER_ONLY/);
    redirect = true;
    await prepareAI();
    await review.getByRole('button', { name: 'Send AI request' }).click();
    await until(() => received.length >= 2);
    await page.locator('#recommenderStatus.recommender-status-error').waitFor();
    assert.deepEqual(received.map(request => request.path), ['/v1/chat/completions', '/v1/chat/completions']);

    redirect = false;
    await prepareAI();
    await review.getByRole('button', { name: 'Send AI request' }).click();
    await recommender.getByText('Loopback recommendation').waitFor();
    await recommender.locator('.recommender-chat-btn').click();
    const chat = page.locator('#recommenderCharChatModal');
    await chat.waitFor();
    await setting('ChatInput').fill('What is this synthetic card like?');
    await setting('ChatSendBtn').click();
    await review.waitFor();
    const asked = await review.locator('pre').textContent();
    assert.match(asked, /What is this synthetic card like/);
    assert.doesNotMatch(asked, /NO_LOREBOOK|NO_LORE_ENTRY|NO_CHAT_TITLE|NO_PROFILE|SYNTHETIC_HEADER_ONLY/);
    assert.equal(received.length, 3);
    await review.getByRole('button', { name: 'Send AI request' }).click();
    await until(() => received.length === 4);
    assert.equal(asked, reviewBody(received[3].body.messages));
    await setting('ChatCloseBtn').click();
    await page.locator('#clConfirmConfirmBtn').click();
    await chat.waitFor({ state: 'hidden' });

    await setting('LocalBtn').click();
    await shelves.getByRole('heading', { name: 'Local search results' }).waitFor();
    await prefs.locator('summary').click();
    await prefs.getByRole('button', { name: 'Reset preferences' }).click();
    await page.locator('#clConfirmConfirmBtn').click();
    await status.getByText('Preferences reset.').waitFor();
    assert.equal(await prefs.locator('[name=preferred]').inputValue(), '');

    const onlineRequests = [];
    const monitor = request => {
        const url = new URL(request.url());
        if (url.origin !== base || /^\/api\/plugins\/cl-helper\/(?:spicy-public|ct-proxy|botbooru-proxy)\//.test(url.pathname)) onlineRequests.push(request);
    };
    page.on('request', monitor);
    await feed.locator('[name=publicQuery]').fill('Acceptance');
    await feed.getByRole('button', { name: 'Review in Universal Discovery' }).click();
    await page.locator('#discoveryQuery').waitFor();
    await page.waitForFunction(() => document.getElementById('discoveryQuery')?.value === 'Acceptance');
    assert.equal(onlineRequests.length, 0);
    await page.locator('#discoveryQuery').press('Enter');
    await until(() => onlineRequests.length > 0);
    page.off('request', monitor);
    assert.deepEqual(errors, []);
    console.log('PASS local feed, isolated preferences, persisted feedback, card and playlist navigation, desktop/mobile and explicit online search');
    console.log('PASS actual ST POSTs incl. 404 fallback, batch map/reduce, reroll cancel and real Custom HTTP with redirect refusal');
    await c.close();
}

run().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
    if (browser) await browser.close();
    if (server) await new Promise(resolve => server.close(resolve));
    if (stop) await stop();
});
