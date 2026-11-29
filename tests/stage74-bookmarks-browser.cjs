const {start,context,library,launch,path,here,assert,st,png} = require('./stand74.cjs');
const {pathToFileURL}=require('node:url');
let stop, browser;
async function switchTo(page,id) {
    await page.evaluate(id => {
        setSetting('disabledProviders', (getSetting('disabledProviders') || []).filter(x => x !== id));
        switchView('online');
    }, id);
    await page.locator('#providerSelect').waitFor({state:'attached'});
    await page.locator('#providerSelect').selectOption(id,{force:true});
    await page.waitForFunction(id => window.ProviderRegistry.getActiveProviderId() === id, id);
}
(async () => {
    stop=await start(); browser=await launch(); const {context:c}=await context(browser); const page=await library(c);
    const errors=[]; page.on('pageerror', e => errors.push(e.message));
    const parser=await import(pathToFileURL(path.join(st,'src','character-card-parser.js')).href);
    const ctCard={spec:'chara_card_v2',spec_version:'2.0',data:{name:'Fixture Tavern',creator:'fixture',description:'Synthetic CT definition',first_mes:'Synthetic greeting',tags:[],extensions:{}}};
    const ctPng=Buffer.from(parser.write(png,JSON.stringify(ctCard)));
    await page.route('https://ct-cards.storage.character-tavern.com/**',route=>route.fulfill({status:200,headers:{'access-control-allow-origin':'*'},contentType:'image/png',body:ctPng}));
    await page.route('https://botbooru.com/download/json/**',route=>route.fulfill({status:200,headers:{'access-control-allow-origin':'*'},json:{spec:'chara_card_v2',spec_version:'2.0',data:{name:'Acceptance Bot',creator:'Fixture Author',description:'Synthetic bot definition',first_mes:'Synthetic greeting',tags:[],extensions:{}}}}));
    await page.route('https://botbooru.com/download/png/**',route=>route.fulfill({status:200,headers:{'access-control-allow-origin':'*'},contentType:'image/png',body:png}));
    await page.waitForFunction(() => window.clLibraryReady && window.openMyLibrary, null, {timeout:30000});
    for (const [provider, selector] of [['spicychat','#spicyGrid .browse-card'],['chartavern','#ctGrid .browse-card'],['botbooru','#botbooruGrid .browse-card']]) {
        await switchTo(page,provider);
        const card=page.locator(selector).first(); await card.waitFor({timeout:30000});
        const save=card.locator(':scope > .cl-save-bookmark'); await save.waitFor({timeout:10000});
        assert.equal(await save.getAttribute('aria-pressed'),'false');
        if (provider === 'spicychat') {
            const failUpload = route => route.request().postDataJSON()?.name === '_cl_saved_for_later.json' ? route.fulfill({status:503,body:'Synthetic storage failure'}) : route.continue();
            await page.route('**/api/plugins/cl-helper/library-storage-cas',failUpload);
            await save.click(); await page.getByText(/Could not save bookmark/).waitFor();
            assert.equal(await save.getAttribute('aria-pressed'),'false');
            await page.unroute('**/api/plugins/cl-helper/library-storage-cas',failUpload);
        }
        await save.click(); await page.waitForFunction(sel => document.querySelector(sel)?.getAttribute('aria-pressed') === 'true', selector+' .cl-save-bookmark');
        await card.click({position:{x:60,y:80}});
        const modal=page.locator(provider==='spicychat'?'#spicyCharModal':provider==='chartavern'?'#ctCharModal':'#botbooruCharModal');
        await modal.locator('.cl-save-preview').waitFor();
        assert.equal(await modal.locator('.cl-save-preview').getAttribute('aria-pressed'),'true');
        await page.keyboard.press('Escape');
        if (await modal.isVisible()) await modal.locator('.close-btn').first().click();
    }
    let watch=true; const requests=[];
    page.on('request',req => { const u=new URL(req.url()); if(watch && (u.origin!=='http://127.0.0.1:18761' || /^\/api\/(chats|characters\/(all|get|chats))/.test(u.pathname))) requests.push(u.href); });
    await page.evaluate(() => window.openMyLibrary());
    await page.locator('[data-action=saved]').click();
    await page.waitForFunction(() => document.querySelectorAll('.cl-library-saved-list article').length === 3, null, {timeout:10000});
    assert.equal(await page.locator('.cl-library-saved-list article').count(),3);
    await page.locator('[data-role=saved-provider]').selectOption('botbooru');
    assert.equal(await page.locator('.cl-library-saved-list article').count(),1);
    await page.locator('[data-role=saved-provider]').selectOption('');
    await page.locator('[data-role=saved-search]').fill('Acceptance Spicy');
    assert.equal(await page.locator('.cl-library-saved-list article').count(),1);
    await page.locator('[data-role=saved-search]').fill('');
    await page.screenshot({path:path.join(here,'74-saved-desktop.png'),animations:'disabled'});
    assert.deepEqual(requests,[]); watch=false;
    for (const [provider, modalId, importId] of [['spicychat','#spicyCharModal','#spicyImport'],['chartavern','#ctCharModal','#ctImportBtn'],['botbooru','#botbooruCharModal','#botbooruDownloadBtn']]) {
        await page.locator('[data-action=import-saved][data-provider="' + provider + '"]').click();
        const modal = page.locator(modalId);
        await modal.waitFor({state:'visible',timeout:20000});
        await modal.locator(importId).waitFor({state:'visible',timeout:20000});
        if (provider === 'spicychat') await page.waitForFunction(() => !document.querySelector('#spicyImport').disabled, null, {timeout:20000});
        await modal.locator(importId).click();
        await page.waitForFunction(id => window.getAllCharacters().some(c => !!window.ProviderRegistry.getProvider(id).getLinkInfo(c)), provider, {timeout:30000});
        if (await modal.isVisible()) await modal.locator('.close-btn').first().click();
        await page.evaluate(() => window.openMyLibrary());
        await page.locator('[data-action=saved]').click();
        await page.waitForFunction(() => document.querySelectorAll('.cl-library-saved-list article').length === 3, null, {timeout:10000});
        if (provider === 'spicychat') assert.match(await page.locator('.cl-library-saved-list article').filter({hasText:'Acceptance Spicy'}).innerText(), /In library/);
    }
    await page.reload(); await page.waitForFunction(() => window.clLibraryReady && window.openMyLibrary,null,{timeout:30000});
    await page.evaluate(() => window.openMyLibrary()); await page.locator('[data-action=saved]').click();
    await page.waitForFunction(() => document.querySelectorAll('.cl-library-saved-list article').length === 3, null, {timeout:10000});
    assert.equal(await page.locator('.cl-library-saved-list article').count(),3);
    await page.locator('[data-action=remove-saved]').first().click();
    await page.waitForFunction(() => document.querySelectorAll('.cl-library-saved-list article').length===2);
    assert.deepEqual(errors,[]);
    console.log('PASS three catalog bookmarks, preview indicators, search, source filter, reload, removal and no background requests');
    await c.close();
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{if(browser)await browser.close();if(stop)await stop();});
