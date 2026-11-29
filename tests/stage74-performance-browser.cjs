const {start,base,context,library,launch,assert}=require('./stand74.cjs');
let stop,browser;
(async()=>{
 stop=await start();browser=await launch();const {context:c}=await context(browser);const page=await library(c);
 await page.waitForFunction(()=>window.clLibraryReady && window.openMyLibrary,null,{timeout:30000});
 const collections=Array.from({length:40},(_,i)=>({id:'synthetic-'+i,name:'Collection '+i,mode:'and',icon:'fa-star',color:'#8c7af0',rules:[{field:'favorite',operator:'is_true'},{field:'tags',operator:'includes',value:'fixture'}]}));
 await page.route('**/user/files/_cl_smart_collections.json',route=>route.fulfill({json:{version:1,collections}}));
 const reads=[];page.on('request',req=>{if(new URL(req.url()).pathname.startsWith('/characters/'))reads.push(req.url())});
 const results=[];
 for(const size of [1000,10000]) {
  const duration=await page.evaluate(async count=>{
   const all=window.getAllCharacters();all.splice(0,all.length,...Array.from({length:count},(_,i)=>({avatar:'synthetic-'+i+'.png',name:'Synthetic '+i,_lowerName:'synthetic '+i,_lowerCreator:'fixture',tags:['fixture'],fav:i%2===0})));
   const start=performance.now();await window.openMyLibrary();return Math.round(performance.now()-start);
  },size);
  assert.equal(await page.locator('[data-action=open-dynamic]').count(),40);
  assert.match(await page.locator('[data-action=open-dynamic]').first().innerText(),new RegExp((size/2)+' cards'));
  results.push({size,collections:40,ms:duration});
  await page.locator('#myLibraryOverlay [data-action=close]').click();
 }
 assert.deepEqual(reads,[]);console.log('PASS rendered synthetic My Library collections:',JSON.stringify(results));await c.close();
})().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{if(browser)await browser.close();if(stop)await stop()});
