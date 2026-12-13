const { start, context, library, launch, base, data, st, fs, path, here, assert, png } = require('./stand74.cjs');
const { pathToFileURL } = require('node:url');
const { performance } = require('node:perf_hooks');

const wait = { timeout:60000 };
const directory = path.join(data, 'characters');
const file = avatar => path.join(directory, avatar);
const reviewFile = path.join(data, 'user', 'files', '_cl_duplicate_review.json');
const playlistFile = path.join(data, 'user', 'files', '_cl_playlists.json');
const view = page => page.locator('#duplicateManagerModal.visible');
const loc = (page, suffix) => page.locator('#dm' + suffix);
const seen = [];
const external = [];

function measureRequests(page) {
    page.on('request', request => {
        const url = new URL(request.url());
        if (url.origin !== base) external.push(url.origin);
        else seen.push([request.method(), url.pathname]);
    });
}

async function open(page, total) {
    await page.waitForFunction(n => window.getAllCharacters?.().length === n, total, wait);
    if (!await view(page).isVisible()) {
        if (await page.locator('#moreOptionsBtn').isVisible()) {
            await page.locator('#moreOptionsBtn').click();
            await page.locator('#checkDuplicatesBtn').click();
        } else {
            await page.locator('#mobileNavMoreBtn').click();
            await page.locator('.mobile-sheet-item').filter({ hasText:'Duplicate Manager' }).click();
        }
    }
    await view(page).waitFor(wait);
    await page.waitForFunction(() => !document.querySelector('#dmScan').disabled, null, wait);
}

async function scan(page) {
    await loc(page, 'Scan').click();
    await loc(page, 'Progress').getByText(/Scan complete/).waitFor(wait);
}

async function plan(page, action, count, affected, button = 'SelectFilter') {
    await loc(page, button).click();
    if (action) await loc(page, 'Action').selectOption(action);
    await loc(page, 'Preview').click();
    await page.waitForFunction(([count, affected]) => {
        const summary = document.querySelector('#dmPlan .dm-totals');
        return JSON.stringify((summary?.textContent || '').split('·').map(value => Number(value.replace(/\D/g,'')))) === JSON.stringify([count, affected]);
    }, [count, affected], wait);
    return loc(page, 'Plan').getByRole('button', { name:'Apply batch' });
}

async function verifySaved(page) {
    await loc(page, 'Notice').getByText(/^Saved ·/).waitFor(wait);
}

function card(writer, avatar, name, overrides = {}) {
    const data = {
        name, description:'An archivist copies tidal charts behind the eastern observatory curtain.',
        first_mes:'Bring the lantern to the last stair.', creator:'Synthetic author',
        alternate_greetings:['Another synthetic greeting.'], tags:['Fixture'],
        character_book:{name:'Synthetic book', entries:[{id:1, keys:['chart'], content:'The harbor is frozen.', enabled:true}]},
        extensions:{}, ...overrides,
    };
    fs.writeFileSync(file(avatar), writer(png, JSON.stringify({ name, spec:'chara_card_v2', spec_version:'2.0', data })));
}

async function screenshots(browser, total) {
    for (const width of [360,390]) {
        const { context:client } = await context(browser, width);
        try {
            const page = await library(client);
            await open(page, total);
            await scan(page);
            await loc(page,'Totals').waitFor(wait);
            await loc(page,'ReviewProgress').getByText('2 of 2 groups reviewed', {exact:false}).waitFor(wait);
            await loc(page,'State').selectOption('all');
            const overflows = await page.locator('.dm-body').evaluate(node => node.scrollWidth > node.clientWidth + 1);
            assert.equal(overflows, false, width + 'px overflows');
            await page.screenshot({ path:path.join(here, '79-duplicates-' + width + '.png') });
            await loc(page,'List').getByRole('button',{name:'Review group'}).first().click();
            const over = await page.locator('.dm-body').evaluate(node => node.scrollWidth > node.clientWidth + 1);
            assert.equal(over, false, width + 'px detail overflows');
        } finally { await client.close(); }
    }
}

async function desktop(browser, writer) {
    card(writer,'atlas-a.png','Atlas original');
    for (const name of ['atlas-b.png','atlas-c.png']) fs.copyFileSync(file('atlas-a.png'), file(name));
    card(writer,'keeper-a.png','Keeper', {
        description:'An engineer rebuilds wooden gears inside a weather station.', creator_notes:'A synthetic local annotation',
        extensions:{spicychat:{id:'fixturealpha',path:'fixturealpha',pageName:'Fixture'}},
    });
    card(writer,'keeper-b.png','Keeper edited', {
        description:'A pilot experiments with brass compasses and repaired gyroscopes.',
        extensions:{spicychat:{id:'fixturealpha',path:'fixturealpha',pageName:'Fixture'}, fav:true},
    });
    card(writer,'blank.png','Short draft',{description:'Go away', first_mes:'', alternate_greetings:[], character_book:null});
    const avatars = ['atlas-a.png','atlas-b.png','atlas-c.png','keeper-a.png','keeper-b.png','blank.png'];
    const manual = JSON.stringify({version:1, playlists:{manualfixture:{ name:'Synthetic reading list',description:'',icon:'',color:'',created:1,modified:1,characters:['keeper-a.png']}}, order:['manualfixture']});
    fs.writeFileSync(playlistFile,manual);
    const before = new Map(avatars.map(avatar => [avatar, fs.readFileSync(file(avatar))]));
    const { context:client } = await context(browser);
    try {
        const page = await library(client);
        await open(page, avatars.length);
        await page.waitForLoadState('networkidle');
        measureRequests(page);
        await scan(page);
        assert.ok(seen.some(([,url]) => url.endsWith('/library-fingerprints')));
        assert.ok(!seen.some(([,url]) => /^\/characters\/[^/]+\.png$/.test(url)), JSON.stringify(seen));
        await loc(page,'Category').selectOption('png');
        await loc(page,'List').getByRole('button',{name:'Review group'}).click();
        await loc(page,'Details').locator('.dm-primary').getByText('Suggested primary', { exact:true }).waitFor(wait);
        await loc(page,'Details').locator('.dm-primary').getByText('Atlas original', { exact:true }).waitFor(wait);
        await loc(page,'Details').getByRole('button',{name:'Compare',exact:true}).first().click();
        await loc(page,'Comparison').getByText('No known differences.').waitFor(wait);
        await loc(page,'Comparison').getByText('Token counts', { exact:true }).click();
        await loc(page,'Comparison').getByText(/Local GPT-2 tokenizer/).waitFor(wait);
        await page.screenshot({path:path.join(here,'79-duplicates-comparison.png')});
        const beforeCompare = seen.length;
        await loc(page,'Comparison').getByRole('button',{name:'Smart Compare',exact:true}).click();
        const smartCompare = page.locator('#smartCompare[open]');
        await smartCompare.waitFor(wait);
        await smartCompare.getByRole('button',{name:'Close',exact:true}).click();
        await page.waitForLoadState('networkidle');
        const comparisonTraffic = seen.splice(beforeCompare);
        assert.ok(comparisonTraffic.every(([method,url]) => method !== 'POST' || url === '/api/settings/get'),
            JSON.stringify(comparisonTraffic));
        assert.ok(comparisonTraffic.every(([,url]) => !/\/(?:chats|groups|worlds|stats)(?:\/|$)/.test(url)));
        await loc(page,'Details').getByRole('button',{name:'Back to matches'}).click();
        await page.screenshot({path:path.join(here,'79-duplicates-desktop.png')});
        let submit = await plan(page, null, 1, 3);
        await page.screenshot({path:path.join(here,'79-duplicates-plan.png')});
        card(writer,'atlas-c.png','Atlas original',{ creator_notes:'Edited after planning' });
        const edited = fs.readFileSync(file('atlas-c.png'));
        await submit.click();
        await loc(page,'Notice').getByText(/1 changed cards/).waitFor(wait);
        assert.equal(fs.existsSync(reviewFile), false);
        fs.writeFileSync(file('atlas-c.png'), before.get('atlas-c.png'));
        assert.notDeepEqual(edited, before.get('atlas-c.png'));
        await scan(page);
        submit = await plan(page, null, 1, 3);
        await submit.click();
        await verifySaved(page);
        await scan(page);
        assert.equal(await loc(page,'List').getByRole('button',{name:'Review group'}).count(),0);
        await loc(page,'State').selectOption('confirm');
        submit = await plan(page, 'quarantine', 1, 2, 'SelectCategory');
        await submit.click();
        await verifySaved(page);
        assert.deepEqual(await page.evaluate(() => window.playlistsGetAvatarSet('cl-duplicate-quarantine').size), 2);
        await loc(page,'Quarantine').click();
        await page.screenshot({path:path.join(here,'79-duplicates-quarantine.png')});
        await loc(page,'OpenPlaylist').click();
        await page.locator('#playlistFilterLabel').getByText('Duplicate Quarantine',{exact:true}).waitFor(wait);
        assert.equal(await view(page).count(), 0);
        await open(page, avatars.length);
        assert.equal(JSON.parse(fs.readFileSync(reviewFile,'utf8')).quarantine['atlas-b.png'].length,64);
        submit = await plan(page, 'remove', 0, 2);
        await submit.click();
        await verifySaved(page);
        assert.equal(await page.evaluate(() => window.playlistsGetAvatarSet('cl-duplicate-quarantine').size),0);
        await loc(page,'Undo').click();
        await loc(page,'Plan').getByRole('button',{name:'Apply batch'}).click();
        await verifySaved(page);
        assert.equal(await page.evaluate(() => window.playlistsGetAvatarSet('cl-duplicate-quarantine').size),2);

        const competitor = await library(client);
        await open(competitor, avatars.length);
        await scan(competitor);
        await loc(competitor,'Category').selectOption('source');
        const stale = await plan(competitor, 'reject', 1, 2);
        await loc(page,'Matches').click();
        await loc(page,'State').selectOption('pending');
        await loc(page,'Category').selectOption('source');
        await loc(page,'List').getByRole('button',{name:'Review group'}).click();
        await loc(page,'Details').getByText(/Manual review/).waitFor(wait);
        await loc(page,'Details').getByRole('button',{name:'Back to matches'}).click();
        submit = await plan(page, 'keep', 1, 2);
        await submit.click();
        await verifySaved(page);
        await stale.click();
        await loc(competitor,'Notice').getByText(/saved review changed/).waitFor(wait);
        await loc(competitor,'Reload').click();
        await loc(competitor,'State').selectOption('keep');
        await loc(competitor,'List').getByText('Keep both',{exact:true}).waitFor(wait);
        submit = await plan(competitor, 'reject', 1, 2);
        await submit.click();
        await verifySaved(competitor);
        await loc(competitor,'State').selectOption('reject');
        await loc(competitor,'List').getByText('Rejected match',{exact:true}).waitFor(wait);
        assert.equal(fs.readFileSync(playlistFile,'utf8'),manual);
        for (const [avatar, bytes] of before) assert.deepEqual(fs.readFileSync(file(avatar)),bytes);
        assert.deepEqual(external, []);
        assert.ok(seen.some(([,url]) => url.endsWith('/character-token-counts')));
        assert.ok(seen.filter(([method]) => method === 'POST').every(([,url]) => /\/plugins\/cl-helper\/(duplicate-review-cas|character-token-counts|library-fingerprints)$/.test(url)), JSON.stringify(seen.filter(([method]) => method === 'POST')));
        assert.ok(!seen.some(([,url]) => /\/(?:chats|groups|worlds|stats)(?:\/|$)/.test(url)));
    } finally { await client.close(); }
    await screenshots(browser,avatars.length);
    console.log('PASS grouped exact matches, local differences and GPT-2, saved decisions, cross-tab and card conflicts, quarantine/removal/undo, desktop and 360/390 px, byte-stable cards and no external/chat traffic');
}

async function scale(browser, writer) {
    for (let i = 0; i < 1000; i++) {
        const name = (i < 100 ? 'Pilot ' : 'Fleet ') + i;
        const a = 'scale-' + i + '-a.png', b = 'scale-' + i + '-b.png';
        card(writer,a,name,{description:'A synthetic observatory keeps the archived logs for expedition record ' + i + '.'});
        fs.copyFileSync(file(a),file(b));
    }
    const { context:client } = await context(browser);
    try {
        const page = await library(client);
        await open(page, 2000);
        await loc(page,'Similar').uncheck();
        let began = performance.now();
        await scan(page);
        const scanMs = performance.now() - began;
        assert.deepEqual((await loc(page,'Totals').textContent()).split('·').map(value => Number(value.replace(/\D/g,''))), [1000,2000,1000]);
        assert.equal(await loc(page,'List').locator('article').count(),24);

        // In both sets the filter is already known, and Confirm is the default.
        for (const [size, query] of [[100,'Pilot'],[1000,'']]) {
            await loc(page,'Query').fill(query);
            await page.waitForFunction(size => Number(document.querySelector('#dmPage').dataset.count) === size, size, wait);
            const start = performance.now();
            const submit = await plan(page, null, size, size * 2); // select and preview
            const previewMs = performance.now() - start;
            began = performance.now();
            await submit.click(); // third action
            await verifySaved(page);
            console.log(JSON.stringify({ matches:size, actionsAfterFilter:3, previewMs:Math.round(previewMs), applyAndVerifyMs:Math.round(performance.now()-began), scanMs:Math.round(scanMs), renderedGroups:24 }));
            if (size === 100) {
                await loc(page,'Undo').click();
                await loc(page,'Plan').getByRole('button',{name:'Apply batch'}).click();
                await verifySaved(page);
            }
        }
        const saved = JSON.parse(fs.readFileSync(reviewFile,'utf8'));
        assert.equal(Object.keys(saved.reviews).length,2000);
        for (const extension of ['-a.png','-b.png']) assert.equal(fs.readdirSync(directory).filter(name => name.endsWith(extension)).length,1000);
    } finally { await client.close(); }
}

(async () => {
    const stop = await start();
    let browser;
    try {
        const writer = (await import(pathToFileURL(path.join(st,'src','character-card-parser.js')).href)).write;
        browser = await launch();
        if (process.argv.includes('--scale')) await scale(browser, writer);
        else await desktop(browser, writer);
    } finally {
        await browser?.close();
        await stop();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
