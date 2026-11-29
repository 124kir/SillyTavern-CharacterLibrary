const {start,context,library,launch,seed,assert}=require('./stand74.cjs');
let stop,browser;
(async()=>{
 stop=await start(); browser=await launch(); const {context:c}=await context(browser); await seed(c,'Startup Synthetic'); const page=await library(c);
 await page.waitForFunction(()=>window.clLibraryReady && window.openMyLibrary,null,{timeout:30000});
 await page.evaluate(()=>window.openMyLibrary()); await page.locator('[data-role=startup]').check();
 await page.reload(); await page.waitForFunction(()=>window.clLibraryReady && window.openMyLibrary,null,{timeout:30000});
 await page.locator('#myLibraryOverlay:not(.hidden) [data-role=startup]').waitFor();
 assert.equal(await page.locator('[data-role=startup]').isChecked(),true);
 await page.locator('[data-role=startup]').uncheck(); await c.close();
 console.log('PASS startup preference opens My Library after reload');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{if(browser)await browser.close();if(stop)await stop()});
