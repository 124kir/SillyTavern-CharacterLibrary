const {start,context,library,launch,seed,readablePng,assert}=require('./stand74.cjs');
let stop,browser;
(async()=>{
 stop=await start();browser=await launch();const {context:c}=await context(browser);const avatar=await seed(c,'Favorite Synthetic');const before=await readablePng(avatar);const page=await library(c);
 await page.waitForFunction(()=>window.clLibraryReady&&window.openMyLibrary&&window.getAllCharacters().length===1,null,{timeout:30000});
 await page.evaluate(()=>window.openMyLibrary());await page.locator('[data-action=create]').click();await page.locator('[data-role=name]').fill('Favorites dynamic');
 await page.locator('[data-rule=field]').selectOption('favorite');await page.getByText(/0 matching cards/).waitFor();await page.locator('[data-action=save]').click();await page.getByText('Favorites dynamic',{exact:true}).waitFor();await page.locator('[data-action=open-dynamic]').click();
 await page.waitForFunction(()=>window.getCurrentCharacters().length===0);
 await page.evaluate(()=>window.toggleCharacterFavorite(window.getAllCharacters()[0]));await page.waitForFunction(()=>window.getCurrentCharacters().length===1,{timeout:30000});
 await page.evaluate(()=>window.toggleCharacterFavorite(window.getAllCharacters()[0]));await page.waitForFunction(()=>window.getCurrentCharacters().length===0,{timeout:30000});
 const after=await readablePng(avatar);for(const field of ['name','description','first_mes','tags','character_book'])assert.deepEqual(after.data[field],before.data[field]);
 await page.reload();await page.waitForFunction(()=>window.clLibraryReady&&window.openMyLibrary,null,{timeout:30000});await page.evaluate(()=>window.openMyLibrary());await page.getByText('Favorites dynamic',{exact:true}).waitFor();
 console.log('PASS favorite changes update the active collection and preserve unrelated synthetic card fields');await c.close();
})().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{if(browser)await browser.close();if(stop)await stop()});
