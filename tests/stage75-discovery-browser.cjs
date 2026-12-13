const {start,base,context,library,launch,seed,readablePng,assert,fs,path,here,png,st,until} = require('./stand74.cjs');
const {pathToFileURL}=require('node:url');
const log = path.join(here, '75-upstream-' + Date.now() + '.jsonl');
process.env.CL_DISCOVERY_UPSTREAM_LOG = log;
const upstream = () => fs.existsSync(log) ? fs.readFileSync(log,'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [];
const group = (page, id) => page.locator('.cl-discovery-group[data-source="' + id + '"]');
const row = (page, id) => page.locator('.cl-discovery-card[data-result="' + id + '"]');
const timeout = { timeout:25000 };

async function open(page) {
    await page.waitForFunction(() => window.clLibraryReady && window.ProviderRegistry?.getOnlineViews().some(v => v.id === 'discovery'), null, timeout);
    await page.locator('#discoveryBtn').evaluate(node => node.click());
    await page.locator('#discoveryQuery').waitFor();
}
async function selectSources(page, ids) {
    for (const source of await page.locator('.cl-discovery-sources input').all()) {
        await source.setChecked(ids.includes(await source.getAttribute('value')));
    }
}
async function search(page, query) {
    await page.locator('#discoveryQuery').fill(query);
    await page.locator('#discoveryQuery').press('Enter');
}
async function count(page, source, n) {
    await group(page,source).getByText(new RegExp('(?:^| · )' + n + ' loaded$')).waitFor(timeout);
}
async function browserRoutes(page, ctPng) {
    await page.route('https://prod.nd-api.com/v2/characters/**', route => {
        const id = new URL(route.request().url()).pathname.split('/').at(-1);
        return route.fulfill({json:{
            id, visibility:'public', name:'Synthetic Spicy ' + id, creator_username:'Fixture Author',
            definition_visible:id !== 'fixture02', definition:id === 'fixture02' ? 'HIDDEN SENTINEL' : 'Spicy public definition',
            greeting:'Spicy first message', scenario:'', tags:['Adventure'],
        }});
    });
    await page.route('https://ct-cards.storage.character-tavern.com/**', route => route.fulfill({
        body:ctPng, contentType:'image/png', headers:{'Access-Control-Allow-Origin':'*'},
    }));
}

async function desktop(browser, ctPng) {
    const {context:c, requests} = await context(browser);
    const existing = await seed(c,'Local Original',{spicychat:{id:'fixture01'}});
    await seed(c,'Synthetic Spicy fixture03');
    const before = await readablePng(existing);
    const page = await library(c);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await browserRoutes(page, ctPng);
    await open(page);
    assert.equal(upstream().length, 0);
    assert.deepEqual(requests, []);

    await selectSources(page, ['spicychat','chartavern','botbooru']);
    await search(page,'slow-old');
    await until(() => new Set(upstream().filter(r => r.query === 'slow-old' && !r.aborted).map(r => r.host)).size === 3);
    await search(page,'sample');
    await until(() => new Set(upstream().filter(r => r.query === 'slow-old' && r.aborted).map(r => r.host)).size === 3);
    await count(page,'spicychat',3);
    await count(page,'botbooru',1);
    await group(page,'chartavern').getByText(/HTTP 429/).waitFor(timeout);
    const retry = group(page,'chartavern').getByRole('button',{name:'Retry source'});
    assert.equal(await retry.isDisabled(), true);
    await retry.click(timeout);
    await count(page,'chartavern',1);
    assert.equal(upstream().filter(r => r.query === 'sample' && r.host === 'character-tavern.com').length, 2);
    assert.equal(upstream().filter(r => r.query === 'sample' && r.host !== 'character-tavern.com').length, 2);
    await row(page,'fixture01').getByText('In library', {exact:false}).waitFor();
    await row(page,'fixture03').getByText('Possible match', {exact:false}).waitFor();
    await group(page,'spicychat').getByRole('button',{name:'Load next page'}).click();
    await count(page,'spicychat',5);
    assert.equal(await row(page,'fixture01').count(),1);
    await page.locator('.cl-discovery-filters summary').click();
    await page.locator('[name=hideOwned]').check();
    assert.equal(await row(page,'fixture01').count(),0);
    await page.locator('[name=author]').fill('Fixture Author');
    assert.equal(await group(page,'chartavern').locator('article').count(),0);
    await page.locator('[name=author]').fill('');
    await page.locator('[name=hideOwned]').uncheck();

    await row(page,'fixture03').getByRole('button',{name:'Save for Later'}).click();
    await row(page,'fixture03').getByRole('button',{name:'Remove from Saved for Later'}).waitFor();
    for (const [id, modal] of [['fixture03','#spicyCharModal'], ['fixture/tavern','#ctCharModal'], ['101','#botbooruCharModal']]) {
        const preview = row(page,id).getByRole('button',{name:'Preview'});
        await preview.scrollIntoViewIfNeeded();
        const beforePreview = await preview.boundingBox();
        await preview.focus();
        await page.keyboard.press('Enter');
        await page.locator(modal).waitFor(timeout);
        await page.locator(modal + ' .close-btn').first().click();
        await page.waitForFunction(() => document.activeElement.textContent === 'Preview');
        assert.ok(Math.abs((await preview.boundingBox()).y - beforePreview.y) <= 2);
    }
    await row(page,'fixture02').getByRole('button',{name:'Compare +'}).click();
    await row(page,'fixture/tavern').getByRole('button',{name:'Compare +'}).click();
    await page.getByRole('button',{name:'Compare selected'}).click();
    const comparison = page.getByRole('dialog',{name:'Compare public cards'});
    await comparison.getByText('Hidden by creator').waitFor(timeout);
    await comparison.getByText('Tavern public definition', {exact:true}).waitFor(timeout);
    assert.doesNotMatch(await comparison.innerText(), /HIDDEN SENTINEL/);
    await comparison.getByText('Absent',{exact:true}).first().waitFor();
    await page.screenshot({path:path.join(here,'75-comparison-desktop.png'),animations:'disabled'});
    await comparison.getByRole('button',{name:'Close'}).click();
    assert.deepEqual(await readablePng(existing),before);

    await row(page,'101').getByRole('button',{name:'Queue import'}).click();
    await row(page,'fixture03').getByRole('button',{name:'Queue import'}).click();
    await row(page,'fixture/tavern').getByRole('button',{name:'Queue import'}).click();
    await page.locator('#discoveryImportQueue li[data-state=queued]').nth(2).waitFor(timeout);
    await page.getByRole('button',{name:'Start queue'}).click();
    await page.locator('#preImportDuplicateModal.visible').waitFor({timeout:30000});
    await page.getByRole('button', { name:'Update existing character' }).waitFor();
    assert.equal(await page.getByRole('button', { name:'Replace Existing' }).count(),0);
    await page.locator('#preImportAnyway').click();
    await page.waitForFunction(() => document.querySelectorAll('#discoveryImportQueue li[data-state=imported]').length === 3, null, {timeout:45000});
    await row(page,'fixture03').getByText('In library',{exact:false}).waitFor();
    await row(page,'101').getByText('In library',{exact:false}).waitFor();
    await row(page,'fixture/tavern').getByText('In library',{exact:false}).waitFor();
    const downloads = upstream().filter(r => r.pathname.startsWith('/download/'));
    assert.equal(downloads.length,3);
    assert.ok(downloads[1].at - downloads[0].at >= 2700);
    assert.ok(downloads[2].at - downloads[1].at >= 2700);
    assert.deepEqual(await readablePng(existing),before);
    await page.evaluate(() => window.openMyLibrary());
    await page.locator('[data-action=saved]').click();
    await page.locator('.cl-library-saved-list article').filter({hasText:'Synthetic Spicy fixture03'}).getByText('In library',{exact:false}).waitFor();
    await page.keyboard.press('Escape');
    if (await page.locator('#myLibraryOverlay').isVisible()) await page.locator('#myLibraryOverlay').getByRole('button',{name:/close/i}).first().click();
    await page.locator('.cl-discovery-filters summary').click();
    await page.locator('.cl-discovery-heading').scrollIntoViewIfNeeded();
    await page.screenshot({path:path.join(here,'75-discovery-desktop.png'),animations:'disabled'});
    // A transient download can be requeued. If the exact card arrived in the
    // meantime, the queue observes the fresh library and skips the remote attempt.
    await row(page,'fixture04').getByRole('button',{name:'Queue import'}).click();
    let offlineRequests = 0;
    const offline = route => {
        offlineRequests++;
        return route.fulfill({status:503,body:'Synthetic failure before write'});
    };
    await page.route('https://prod.nd-api.com/v2/characters/fixture04',offline);
    await page.getByRole('button',{name:'Start queue'}).click();
    const failed = page.locator('#discoveryImportQueue li[data-state=failed]');
    await failed.getByText('Synthetic Spicy fixture04').waitFor(timeout);
    await seed(c,'Separately Imported Card',{spicychat:{id:'fixture04'}});
    await page.evaluate(() => window.fetchCharacters(true));
    await failed.getByRole('button',{name:'Requeue'}).click();
    await page.getByRole('button',{name:'Start queue'}).click();
    await page.locator('#discoveryImportQueue li[data-state=skipped]').getByText('Synthetic Spicy fixture04').waitFor(timeout);
    assert.equal(offlineRequests,1);

    // A dropped connection at the write boundary is ambiguous. The UI never
    // offers the usual retry until the user has independently checked the library.
    let uncertainWrites = 0;
    const dropWrite = route => { uncertainWrites++; return route.abort('connectionreset'); };
    await page.route('**/api/characters/import',dropWrite);
    await row(page,'fixture05').getByRole('button',{name:'Queue import'}).click();
    await page.getByRole('button',{name:'Start queue'}).click();
    const uncertain = page.locator('#discoveryImportQueue li[data-state=uncertain]');
    await uncertain.or(page.locator('#preImportDuplicateModal.visible')).first().waitFor(timeout);
    if (await page.locator('#preImportDuplicateModal.visible').isVisible()) await page.locator('#preImportAnyway').click();
    await uncertain.getByText('Write could not be confirmed',{exact:false}).waitFor(timeout);
    assert.equal(await uncertain.getByRole('button',{name:'Requeue'}).count(),0);
    await uncertain.getByRole('button',{name:'Check saved card'}).click();
    await uncertain.getByText('The saved card and its source could not be confirmed.',{exact:false}).waitFor(timeout);
    assert.equal(uncertainWrites,1);
    await page.locator('#discoveryImportQueue summary').scrollIntoViewIfNeeded();
    await page.screenshot({path:path.join(here,'75-import-queue.png'),animations:'disabled'});
    await page.unroute('**/api/characters/import',dropWrite);

    await row(page,'101').getByRole('button',{name:'Save for Later'}).click();
    await row(page,'101').getByRole('button',{name:'Remove from Saved for Later'}).waitFor();
    await page.locator('#providerSelect').selectOption('botbooru',{force:true});
    const catalog = page.locator('#botbooruGrid .browse-card[data-post-id="101"] .cl-save-bookmark');
    await catalog.waitFor(timeout);
    assert.equal(await catalog.getAttribute('aria-pressed'),'true');
    await page.locator('#providerSelect').selectOption('discovery',{force:true});
    await row(page,'fixture03').getByText('In library',{exact:false}).waitFor();
    await page.locator('.cl-discovery-filters summary').click();

    await page.locator('[name=publicOnly]').check();
    await search(page,'public');
    await count(page,'spicychat',2);
    await page.getByText(/Skipped: .* cannot search by public definition/).waitFor();
    assert.equal(await page.locator('.cl-discovery-group').count(),1);
    assert.match(upstream().find(r => r.query === 'public')?.filter || '',/definition_visible:true/);
    await page.locator('[name=publicOnly]').uncheck();
    await page.locator('[name=tags]').fill('Adventure');
    await search(page,'tagged');
    await count(page,'spicychat',3);
    const filtered = upstream().filter(r=>r.query.startsWith('tagged'));
    assert.match(filtered.find(r=>r.host==='ts-lb.nd-api.com')?.filter || '',/Adventure/);
    assert.equal(filtered.find(r=>r.host==='character-tavern.com')?.tags,'Adventure');
    assert.equal(filtered.find(r=>r.host==='botbooru.com')?.query,'tagged Adventure');
    await page.locator('[name=tags]').fill('');
    await selectSources(page,['botbooru']);
    await search(page,'slow-cancel');
    await until(() => upstream().some(r => r.query === 'slow-cancel'));
    await page.getByRole('button',{name:'Cancel',exact:true}).click();
    await group(page,'botbooru').getByText('Search cancelled.').waitFor();
    await until(() => upstream().some(r => r.query === 'slow-cancel' && r.aborted));
    await search(page,'hang');
    await group(page,'botbooru').getByText('Request timed out').waitFor(timeout);
    await until(() => upstream().some(r => r.query === 'hang' && r.aborted));
    const heap = async () => page.evaluate(() => performance.memory?.usedJSHeapSize);
    const initialHeap = await heap();
    await search(page,'long');
    for (let i=1;i<11;i++) {
        const next = group(page,'botbooru').getByRole('button',{name:'Load next page'});
        await next.click(timeout);
        await count(page,'botbooru',Math.min(240, i*24+23));
        assert.ok(await page.locator('.cl-discovery-card').count() <= 24);
    }
    await group(page,'botbooru').getByText(/Search limit reached/).waitFor();
    const upstreamBeforeSwitching = upstream().length;
    const resultNodes = await page.locator('.cl-discovery *').count();
    for (let cycle = 0; cycle < 12; cycle++) {
        await page.evaluate(() => {
            window.switchView('characters');
            window.openMyLibrary();
        });
        await page.locator('#myLibraryOverlay [data-action=saved]').click();
        await page.getByRole('heading', {name:'Saved for Later'}).waitFor();
        await page.locator('#myLibraryOverlay [data-action=close]').click();
        await page.locator('#libraryQualityBtn').evaluate(button => button.click());
        await page.locator('#libraryQualityModal.visible').waitFor();
        await page.locator('#lqClose').click();
        await open(page);
        await count(page, 'botbooru', 240);
        assert.equal(await page.locator('.cl-discovery *').count(), resultNodes);
    }
    assert.equal(upstream().length, upstreamBeforeSwitching);
    const pageArtifacts = {initialHeap, finalHeap:await heap(), nodeCount:resultNodes, maxResultNodes:24, loaded:240, viewCycles:12};
    fs.writeFileSync(path.join(here,'75-discovery-performance.json'),JSON.stringify(pageArtifacts,null,2));
    assert.equal(upstream().some(r => r.leaked),false);
    assert.deepEqual(errors,[]);
    await c.close();
}

async function interruptedWriteAndMedia(browser, ctPng) {
    const {context:c} = await context(browser);
    const first = await library(c);
    await browserRoutes(first, ctPng);
    await open(first);
    const sid = 'fixture06';
    await first.evaluate(async id => {
        const {DiscoveryView} = await import('../modules/providers/discovery-view.js');
        const view = window.ProviderRegistry.getOnlineViews().find(candidate => candidate instanceof DiscoveryView);
        await view.addToQueue({provider:'spicychat',id,name:'Synthetic ' + id,raw:{}});
    }, sid);
    await first.locator('#discoveryImportQueue li[data-state=queued]').getByText('Synthetic ' + sid).waitFor(timeout);
    await first.close();

    const second = await library(c);
    await browserRoutes(second,ctPng);
    await open(second);
    const recovered = second.locator('#discoveryImportQueue li[data-state=failed]').filter({hasText:sid});
    await recovered.getByRole('button',{name:'Requeue'}).click();
    let writes = 0;
    await second.route('**/api/characters/import', async route => {
        const response = await route.fetch();
        assert.equal(response.status(),200);
        writes++;
        await route.abort('connectionreset');
    });
    await second.getByRole('button',{name:'Start queue'}).click();
    const lost = second.locator('#discoveryImportQueue li[data-state=uncertain]').filter({hasText:sid});
    await lost.or(second.locator('#preImportDuplicateModal.visible')).first().waitFor(timeout);
    if (await second.locator('#preImportDuplicateModal.visible').isVisible()) await second.locator('#preImportAnyway').click();
    await lost.waitFor(timeout);
    assert.equal(writes,1);
    await second.close();

    const third = await library(c);
    await open(third);
    const uncertain = third.locator('#discoveryImportQueue li[data-state=uncertain]').filter({hasText:sid});
    await uncertain.getByRole('button',{name:'Check saved card'}).click();
    const imported = third.locator('#discoveryImportQueue li[data-state=imported]').filter({hasText:sid});
    await imported.waitFor(timeout);
    await third.evaluate(() => {
        window.downloadCharacterMedia = () => new Promise(() => {});
    });
    await imported.getByRole('button',{name:'Download media'}).click();
    await third.locator('#discoveryImportQueue li[data-state=partial]').filter({hasText:sid})
        .getByText('Downloading media').waitFor(timeout);
    await third.close();

    const fourth = await library(c);
    await open(fourth);
    const partial = fourth.locator('#discoveryImportQueue li[data-state=partial]').filter({hasText:sid});
    await partial.getByRole('button',{name:'Resume media'}).click();
    await fourth.locator('#discoveryImportQueue li[data-state=imported]').filter({hasText:sid})
        .getByText('Media download complete').waitFor(timeout);
    const countImported = await fourth.evaluate(id => window.getAllCharacters().filter(card =>
        window.ProviderRegistry.getProvider('spicychat').getLinkInfo(card)?.id === id).length,sid);
    assert.equal(countImported,1);
    await c.close();
    return sid;
}


async function recoverNonDiscoveryImport(browser, ctPng) {
    const {context:c} = await context(browser);
    const id = 'fixture-nondiscovery';
    const invoke = characterId => window.ProviderRegistry.getProvider('spicychat').importCharacter(characterId);
    let writes = 0;
    try {
        const first = await library(c);
        await browserRoutes(first, ctPng);
        await first.waitForFunction(() => window.getLibraryAnalysisContext?.() && window.ProviderRegistry?.getProvider('spicychat'));
        await first.route('**/api/characters/import', async route => {
            const response = await route.fetch();
            assert.ok(response.ok());
            assert.ok((await response.json()).file_name);
            writes++;
            await route.abort('connectionreset');
        });
        assert.equal((await first.evaluate(invoke, id)).success, false);
        assert.equal(writes, 1);
        await first.close();

        const second = await library(c);
        await browserRoutes(second, ctPng);
        await second.waitForFunction(() => window.getLibraryAnalysisContext?.() && window.ProviderRegistry?.getProvider('spicychat'));
        await second.route('**/api/characters/import', route => {
            writes++;
            return route.abort();
        });
        assert.equal((await second.evaluate(invoke, id)).success, false);
        assert.equal(writes, 1);
        const journal = await (await c.request.get(base + '/api/plugins/cl-helper/library-import-journal')).json();
        const saved = journal.jobs.find(job => job.source === id);
        assert.equal(saved.phase, 'completed');
        assert.equal(typeof saved.avatar, 'string');

        const firstMedia = 'https://ct-cards.storage.character-tavern.com/synthetic-media.png';
        const secondMedia = 'https://ct-cards.storage.character-tavern.com/second-synthetic-media.png';
        const persisted = async () => (await (await c.request.get(base + '/user/files/_cl_media_dl_queue.json')).json()).jobs;
        let releaseFirst;
        const holdFirst = new Promise(resolve => { releaseFirst = resolve; });
        let captureFirst;
        const firstStarted = new Promise(resolve => { captureFirst = resolve; });
        await second.route(firstMedia, async route => {
            const job = (await persisted()).find(job => job.avatar === saved.avatar && job.owner === journal.scope);
            assert.ok(job?.id);
            captureFirst(job.id);
            await holdFirst;
            return route.fulfill({body:ctPng,contentType:'image/png',headers:{'Access-Control-Allow-Origin':'*'}});
        });
        await second.route(secondMedia, route => route.fulfill({
            body:png,contentType:'image/png',headers:{'Access-Control-Allow-Origin':'*'},
        }));
        const uploads = [];
        second.on('response', response => {
            if (response.url().endsWith('/library-media-save')) uploads.push(response);
        });
        const enqueue = media => second.evaluate(async ({ avatar, media }) => {
            const { enqueueJob } = await import('../modules/media-download-queue.js');
            return enqueueJob({ avatar, folderName:'Synthetic provider media', phases:['embedded'],
                embeddedUrls:[media], lorebookUrls:[], galleryPageUrls:[] });
        }, { avatar:saved.avatar, media });
        try {
            const request = second.waitForRequest(firstMedia, timeout);
            assert.equal(await enqueue(firstMedia),true);
            await request;
            const firstId = await firstStarted;
            assert.ok(firstId, 'The first job recorded its intent and started');
            assert.equal(await enqueue(secondMedia),true);
            await until(async () => (await persisted()).some(job => job.avatar === saved.avatar && job.id !== firstId));
        } finally { releaseFirst(); }
        await until(() => uploads.length === 2);
        await until(async () => !(await persisted()).some(job => job.avatar === saved.avatar));
        for (const [index, bytes] of [ctPng, png].entries()) {
            assert.equal(uploads[index].status(),200);
            const { path:mediaPath } = await uploads[index].json();
            assert.deepEqual(await (await c.request.get(base + mediaPath)).body(),bytes);
        }
        console.log('PASS provider import reconciles a lost response and persists its media job before a verified upload');
    } finally { await c.close(); }
}

async function verifyTagsAndSearch(browser) {
    const {context:c} = await context(browser);
    const avatar = await seed(c,'Smart Stage Acceptance',{}, {tags:['Smart Stage Old']});
    const csrf = await (await c.request.get(base + '/csrf-token')).json();
    const headers = { 'X-CSRF-Token':csrf.token };
    const rule = {field:'tags',operator:'includes',value:'Smart Stage Old'};
    const presetName = '_cl_filterpresets.json', collectionName = '_cl_smart_collections.json';
    const write = async (name, value) => {
        const response = await c.request.post(base + '/api/plugins/cl-helper/library-storage-cas', {
            headers, data:{name,expected:null,data:JSON.stringify(value)},
        });
        assert.equal(response.status(),200);
    };
    await write(presetName,{ version:1,char:[{uid:'acceptance',name:'Smart preset',rules:[rule]}],chat:[] });
    await write(collectionName,{ version:1,collections:[{id:'acceptance',name:'Smart Stage Collection',mode:'or',
        rules:[{...rule,operator:'excludes'},{field:'localTags',operator:'includes',value:'Smart Stage Old'}]}] });
    const page = await library(c);
    await page.waitForFunction(() => window.clLibraryReady);
    await page.locator('#tagsManagerBtn').evaluate(node => node.click());
    const manager = page.locator('#tagsManagerModal');
    await manager.locator('.tgm-row').filter({hasText:'Smart Stage Old'}).locator('[data-act=rename]').click(timeout);
    await manager.locator('.tgm-rename-input').fill('Smart Stage Canonical');
    await manager.locator('.tgm-rename-input').press('Enter');
    await page.getByRole('button',{name:'Update tags and references'}).click(timeout);
    await page.getByRole('button',{name:'Apply tags'}).click(timeout);
    const appliedPreset = async () => (await (await c.request.get(base + '/user/files/' + presetName)).json()).char[0].rules[0].value;
    const savedCollection = async () => (await (await c.request.get(base + '/user/files/' + collectionName)).json()).collections[0];
    await until(async () => await appliedPreset() === 'Smart Stage Canonical' &&
        (await savedCollection()).rules[0].value === 'Smart Stage Canonical');
    assert.deepEqual((await readablePng(avatar)).data.tags,['Smart Stage Canonical']);
    const collection = await savedCollection();
    assert.equal(collection.mode,'or');
    assert.equal(collection.rules[0].operator,'excludes');
    assert.equal(collection.rules[1].value,'Smart Stage Old');
    await manager.locator('#tgmUndoBtn').click(timeout);
    await page.getByRole('button',{name:'Restore tags'}).click(timeout);
    await until(async () => await appliedPreset() === 'Smart Stage Old' && (await savedCollection()).rules[0].value === 'Smart Stage Old');
    assert.deepEqual((await readablePng(avatar)).data.tags,['Smart Stage Old']);

    await manager.locator('#tgmCloseBtn').click(timeout);
    await page.evaluate(() => window.openMyLibrary());
    const overlay = page.locator('#myLibraryOverlay');
    await overlay.getByRole('searchbox',{name:'Search cards and collections'}).fill('Smart Stage');
    await overlay.getByText('Smart Stage Collection',{exact:true}).waitFor(timeout);
    await overlay.getByRole('button',{name:/Smart Stage Acceptance/}).click(timeout);
    await page.locator('#charModal').waitFor(timeout);
    await c.close();
}

async function mobile(browser, width, ctPng) {
    const {context:c} = await context(browser,width);
    const page = await library(c);
    await browserRoutes(page, ctPng);
    await open(page);
    await selectSources(page,['spicychat','chartavern','botbooru']);
    await search(page,'mobile');
    await count(page,'spicychat',3);
    await count(page,'chartavern',1);
    await count(page,'botbooru',1);
    await page.locator('.cl-discovery-heading').scrollIntoViewIfNeeded();
    assert.equal(await page.evaluate(() => {
        const panel = document.querySelector('.cl-discovery');
        return panel.scrollWidth <= panel.clientWidth && document.documentElement.scrollWidth <= innerWidth;
    }),true);
    await page.screenshot({path:path.join(here,'75-discovery-mobile-' + width + '.png'),animations:'disabled'});
    await row(page,'fixture02').getByRole('button',{name:'Compare +'}).click();
    await row(page,'fixture/tavern').getByRole('button',{name:'Compare +'}).click();
    await page.getByRole('button',{name:'Compare selected'}).click();
    const compare = page.getByRole('dialog',{name:'Compare public cards'});
    await compare.getByText('Tavern public definition', {exact:true}).waitFor(timeout);
    assert.equal(await compare.evaluate(node => node.scrollWidth <= node.clientWidth), true);
    await page.screenshot({path:path.join(here,'75-comparison-mobile-' + width + '.png'),animations:'disabled'});
    await compare.getByRole('button',{name:'Close'}).click();
    const queue = page.locator('#discoveryImportQueue');
    await queue.locator('[data-queue-actions]').scrollIntoViewIfNeeded();
    assert.equal(await queue.evaluate(node => node.scrollWidth <= node.clientWidth), true);
    await c.close();
}

let browser, stop;
(async () => {
    stop = await start('new',path.join(__dirname,'discovery-network-fixture.cjs'));
    browser = await launch();
    const parser = await import(pathToFileURL(path.join(st,'src','character-card-parser.js')).href);
    const ctPng = Buffer.from(parser.write(png,JSON.stringify({spec:'chara_card_v2',spec_version:'2.0',
        data:{name:'Synthetic Tavern',creator:'Tavern Author',description:'Tavern public definition',first_mes:'Tavern greeting',
            scenario:'',tags:['Adventure'],extensions:{}}
    })));
    if (!process.argv.includes('--smart-only')) {
        await desktop(browser,ctPng);
        for (const width of [360,390]) await mobile(browser,width,ctPng);
    }
    const sid = await interruptedWriteAndMedia(browser,ctPng);
    await recoverNonDiscoveryImport(browser,ctPng);
    await stop();
    stop = await start('new',path.join(__dirname,'discovery-network-fixture.cjs'));
    const journalResponse = await fetch(base + '/api/plugins/cl-helper/library-import-journal');
    assert.equal(journalResponse.status,200);
    const journal = await journalResponse.json();
    assert.equal(journal.jobs.find(job => job.source === sid)?.phase,'media-completed');
    await verifyTagsAndSearch(browser);
    console.log('PASS Discovery desktop and mobile, three real fixture transports, abort, retry, paging, bookmarks, preview, compare, queue and shared Botbooru cooldown');
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{if(browser)await browser.close();if(stop)await stop();});
