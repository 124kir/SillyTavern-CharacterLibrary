
'use strict';

const { pathToFileURL } = require('node:url');
const { start, base, st, data, context, library, launch, seed, png, readablePng, fs, path, assert } = require('./stand74.cjs');

const wait = { timeout:30000 };
const plugin = '/api/plugins/cl-helper';

async function openLibrary(browser) {
    const { context:session } = await context(browser);
    const page = await library(session);
    await page.waitForFunction(() => window.clLibraryReady && window.getLibraryAnalysisContext()?.scope, null, wait);
    return { session, page };
}

async function submit(page, { external, bytes, skipDuplicates = false }) {
    await page.locator('#importBtn').evaluate(button => button.click());
    if (external) {
        await page.evaluate(() => window.setSetting('importDirectDownloads', true));
        await page.route('**/api/content/importURL', route => {
            assert.equal(route.request().postDataJSON().url, 'https://fixture.invalid/recovery.png');
            return route.fulfill({ contentType:'image/png', headers:{ 'x-custom-content-type':'character' }, body:bytes });
        });
        await page.locator('#importUrlsInput').fill('https://fixture.invalid/recovery.png');
    } else {
        await page.locator('.import-source-btn[data-source=local]').click();
        await page.locator('#importFileInput').setInputFiles({ name:'recovery.png', mimeType:'image/png', buffer:bytes });
    }
    await page.locator('#importSkipDuplicates').setChecked(skipDuplicates);
    await page.locator('#importAutoDownloadMedia').evaluate(input => { input.checked = false; });
    await page.locator('#importAutoDownloadGallery').evaluate(input => { input.checked = false; });
    await page.locator('#startImportBtn').click();
    await page.locator('#startImportBtn.success').waitFor(wait);
}

async function checkImport(browser, bytes, name, external, restart) {
    const first = await openLibrary(browser);
    let writes = 0;
    await first.page.route('**/api/characters/import', async route => {
        writes++;
        const response = await route.fetch();
        assert.equal(response.status(), 200);
        assert.ok((await response.json()).file_name);
        await response.dispose();
        await route.abort('connectionreset');
    });
    try {
        await submit(first.page, { external, bytes });
        await first.page.locator('#importLog').getByText(/PNG import result is uncertain/).waitFor(wait);
    } finally { await first.session.close(); }
    await restart();

    const second = await openLibrary(browser);
    await second.page.route('**/api/characters/import', async route => { writes++; await route.abort(); });
    try {
        await submit(second.page, { external, bytes, skipDuplicates:external });
        await second.page.locator('#importLog').getByText(/previous import was confirmed/).waitFor(wait);
        const response = await second.session.request.get(base + plugin + '/library-import-journal');
        const { jobs } = await response.json();
        await response.dispose();
        const job = jobs.find(job => job.provider === 'local-png' && job.avatar === name + '.png');
        assert.equal(job?.phase, 'completed');
        assert.equal((await readablePng(job.avatar)).data.extensions.character_library_import_id, job.id);
        const assets = fs.readdirSync(path.join(data, 'characters'));
        assert.deepEqual(assets.filter(file => file.startsWith(name)), [job.avatar]);
        assert.equal(writes, 1);
    } finally { await second.session.close(); }
}

async function applyTagPlan(page, avatar) {
    return page.evaluate(async avatar => {
        const { executeTagOperation, tagOperationStatus } = await import('../modules/tag-operation.js');
        const { scope } = await tagOperationStatus();
        window.setSetting('tagAliasRules', [{ match:'example', replace:'Local tag' }]);
        const request = async (action, fields) => {
            const response = await window.apiRequest('/plugins/cl-helper/library-tag-operation', 'POST', { action, scope, ...fields });
            if (!response.ok) throw new Error('Tag ' + action + ': ' + response.status);
            return response.json();
        };
        const { rows } = await request('preview', { avatars:[avatar] });
        const id = crypto.randomUUID();
        const references = [{ from:'Local tag', to:'Canonical' }];
        await request('create', { id, expected:null, label:'Synthetic alias recovery', entries:[
            { avatar, revision:rows[0].revision, before:rows[0].tags, after:['Canonical'] },
        ], skipped:0, unavailable:0, references, skipDetails:[] });
        const job = await executeTagOperation({ scope, id, label:'Synthetic alias recovery' });
        if (job.state !== 'completed') throw new Error('Tag apply: ' + JSON.stringify(job));
        return id;
    }, avatar);
}

async function undoTagPlan(page, id) {
    return page.evaluate(async id => {
        const { executeTagOperation, tagOperationStatus } = await import('../modules/tag-operation.js');
        const { scope } = await tagOperationStatus();
        const before = window.getSetting('tagAliasRules');
        const operation = { scope, id, label:'Synthetic alias recovery' };
        const result = await executeTagOperation(operation, { mode:'undo' });
        return { before, after:window.getSetting('tagAliasRules'), result:result.state };
    }, id);
}

(async () => {
    let stop = await start();
    const browser = await launch();
    const restart = async () => {
        await stop();
        stop = await start();
    };
    try {
        const { write } = await import(pathToFileURL(path.join(st, 'src', 'character-card-parser.js')).href);
        const card = name => Buffer.from(write(png, JSON.stringify({
            spec:'chara_card_v2', spec_version:'2.0',
            data:{ name, description:'Synthetic fixture', first_mes:'Hello', tags:['Fixture'], extensions:{} },
        })));
        for (const [name, external] of [['Local Recovery Fixture', false], ['External Recovery Fixture', true]]) {
            await checkImport(browser, card(name), name, external, restart);
        }
        const original = await openLibrary(browser);
        const avatar = await seed(original.session, 'Tag Restart Fixture');
        const id = await applyTagPlan(original.page, avatar);
        assert.deepEqual((await readablePng(avatar)).data.tags, ['Canonical']);
        await original.session.close();
        await restart();
        const resumed = await openLibrary(browser);
        const undo = await undoTagPlan(resumed.page, id);
        assert.deepEqual(undo.before, [{match:'local tag',replace:'Canonical'},{match:'example',replace:'Canonical'}]);
        assert.deepEqual(undo.after, [{match:'example',replace:'Local tag'}]);
        assert.equal(undo.result, 'completed');
        assert.deepEqual((await readablePng(avatar)).data.tags, ['Local tag']);
        await resumed.session.close();
        console.log('PASS local and external PNG response loss, exactly one upload per card, and durable alias undo after restart');
    } finally { await browser.close(); await stop(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
