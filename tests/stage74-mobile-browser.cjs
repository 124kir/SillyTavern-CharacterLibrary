const {start,context,library,launch,seed,path,here,assert} = require('./stand74.cjs');
let stop,browser;
(async()=>{
    stop=await start(); browser=await launch();
    const setup=await context(browser); await seed(setup.context,'Mobile Synthetic'); await setup.context.close();
    for(const width of [360,390]) {
        const {context:c}=await context(browser,width); const page=await library(c);
        const errors=[]; page.on('pageerror',e=>errors.push(e.message));
        await page.waitForFunction(()=>window.clLibraryReady && window.openMyLibrary && window.getAllCharacters().length===1,null,{timeout:30000});
        const bad=[];page.on('request',req=>{const u=new URL(req.url());if(u.origin!=='http://127.0.0.1:18761' || /^\/api\/(chats|characters\/(all|get|chats))/.test(u.pathname))bad.push(u.pathname)});
        await page.locator('#mobileNavMoreBtn').click();
        await page.locator('.mobile-sheet-item').filter({hasText:'My Library'}).click();
        await page.locator('#myLibraryOverlay:not(.hidden) [data-action=create]').click();
        await page.locator('[data-role=name]').fill('Mobile '+width);
        await page.locator('[data-rule=value]').fill('Mobile');
        await page.locator('[data-action=add-rule]').click();
        await page.locator('.cl-rule').nth(1).locator('[data-rule=field]').selectOption('favorite');
        await page.locator('[data-role=mode]').selectOption('or');
        await page.getByText(/1 matching cards/).waitFor();
        const form=await page.locator('.cl-library-modal').evaluate(e=>({width:e.getBoundingClientRect().width,scroll:e.scrollWidth, viewport:innerWidth}));
        assert.ok(form.width<=width+1 && form.scroll<=width+1,JSON.stringify(form));
        await page.screenshot({path:path.join(here,`74-mobile-form-${width}.png`),animations:'disabled'});
        await page.locator('[data-action=save]').click();
        await page.getByText('Mobile '+width,{exact:true}).waitFor();
        await page.locator('[data-action=saved]').click();
        await page.locator('.cl-library-saved').waitFor();
        const saved=await page.locator('.cl-library-modal').evaluate(e=>({width:e.getBoundingClientRect().width,scroll:e.scrollWidth}));
        assert.ok(saved.width<=width+1 && saved.scroll<=width+1,JSON.stringify(saved));
        await page.screenshot({path:path.join(here,`74-mobile-saved-${width}.png`),animations:'disabled'});
        assert.deepEqual(bad,[]);assert.deepEqual(errors,[]);
        await c.close();
    }
    console.log('PASS mobile navigation, rule editing, OR preview, saved list and bounds at 360/390');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{if(browser)await browser.close();if(stop)await stop()});
