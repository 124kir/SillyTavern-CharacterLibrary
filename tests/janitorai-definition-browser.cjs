const { start, context, library, launch, assert } = require('./stand74.cjs');
let stop, browser;
(async () => {
    stop = await start('new', require('node:path').join(__dirname, 'cleanup-stand-preload.cjs'));
    browser = await launch();
    const { context: client } = await context(browser);
    const page = await library(client);
    await page.waitForFunction(() => window.clLibraryReady);
    await page.evaluate(() => {
        window.setSetting('disabledProviders', window.getSetting('disabledProviders').filter(id => id !== 'janitorai'));
        window.setSetting('janitoraiBrowserMode', 'external');
        window.setSetting('janitoraiBrowserEndpoint', '');
    });
    await page.route('**/api/plugins/cl-helper/janitorai-*', route => route.abort());
    const details = [], pages = [];
    await page.route('**/hampter/characters**', route => {
        const url = new URL(route.request().url());
        if (url.pathname.endsWith('/characters')) {
            const n = Number(url.searchParams.get('page'));
            pages.push(n);
            const ids = n === 1 ? ['hidden','unknown'] : ['public','hidden'];
            return route.fulfill({ json:{ data:ids.map(id => ({id, name:'Fixture '+id})), total:4, size:2, page:n } });
        }
        const id = url.pathname.split('/').pop();
        details.push(id);
        return id === 'unknown' ? route.fulfill({status:404}) :
            route.fulfill({json:{id, personality:id === 'public' ? 'Public text' : ''}});
    });
    await page.locator('.view-toggle-btn[data-view="online"]').click();
    await page.locator('#providerSelect').evaluate(el => {
        el.value = 'janitorai';
        el.dispatchEvent(new Event('change', {bubbles:true}));
    });
    const grid = page.locator('#janitoraiGrid');
    await grid.getByText('Fixture hidden',{exact:true}).first().waitFor();
    assert.equal(details.length,0);
    pages.length = 0;
    await page.locator('#janitoraiFiltersBtn').click();
    await page.locator('#janitoraiFilterPublicDefinitionOnly').check();
    await grid.locator('.fa-ghost').waitFor();
    const more = page.locator('#janitoraiLoadMoreBtn');
    await more.waitFor();
    assert.deepEqual(pages,[1]);
    assert.deepEqual(details.slice().sort(),['hidden','unknown']);
    await more.click();
    await grid.getByText('Fixture public',{exact:true}).first().waitFor();
    assert.deepEqual(pages,[1,2]);
    assert.equal(await grid.locator('.fa-ghost').count(),0);
    assert.equal(await grid.getByText('Fixture hidden',{exact:true}).count(),0);
    assert.equal(details.length,3);
    await client.close();
    console.log('PASS strict JanitorAI filtering, empty page, explicit pagination and cache');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{if(browser) await browser.close(); if(stop) await stop();});
