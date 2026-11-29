const {start,base,context,library,launch,assert}=require('./stand74.cjs');
let stop,browserA,browserB;
(async()=>{
 stop=await start();browserA=await launch();browserB=await launch();
 const a=await context(browserA),b=await context(browserB);
 const pa=await library(a.context),pb=await library(b.context);
 await Promise.all([pa.waitForFunction(()=>window.clLibraryReady,null,{timeout:30000}),pb.waitForFunction(()=>window.clLibraryReady,null,{timeout:30000})]);
 async function concurrent(file, operation) {
  let arrivals=0,release;const both=new Promise(r=>release=r);let conflicts=0;
  const route=async r=>{const body=r.request().postDataJSON();if(body.name===file && body.expected===null){arrivals++;if(arrivals===2)release();await both;}await r.continue()};
  for(const page of [pa,pb]){await page.route('**/api/plugins/cl-helper/library-storage-cas',route);page.on('response',r=>{if(r.url().endsWith('/library-storage-cas')&&r.status()===409)conflicts++});}
  await Promise.all([operation(pa,'one'),operation(pb,'two')]);
  for(const page of [pa,pb])await page.unroute('**/api/plugins/cl-helper/library-storage-cas',route);
  assert.equal(arrivals,2);assert.ok(conflicts>=1,'expected CAS conflict and retry');
 }
 await concurrent('_cl_smart_collections.json',(page,id)=>page.evaluate(async id=>{
  const [{createCollectionStorage}, {default:api}]=await Promise.all([import('../modules/collection-storage.js'),import('../modules/core-api.js')]);
  await createCollectionStorage(api).change(items=>items.push({id,name:id,mode:'and',rules:[{field:'favorite',operator:'is_true'}]}));
 },id));
 const collections=await pa.evaluate(async()=>(await (await fetch('/user/files/_cl_smart_collections.json',{cache:'no-store'})).json()).collections.map(x=>x.id).sort());
 assert.deepEqual(collections,['one','two']);
 for (const page of [pa,pb]) { await page.evaluate(()=>window.openMyLibrary()); await page.locator('[data-action=edit][data-id=one]').click(); }
 await pa.locator('[data-role=name]').fill('Edited by A'); await pb.locator('[data-role=name]').fill('Edited by B');
 let arrivals=0,release;const both=new Promise(r=>release=r);
 const sameItem=async r=>{const body=r.request().postDataJSON();if(body.name==='_cl_smart_collections.json' && typeof body.expected==='string'){arrivals++;if(arrivals===2)release();if(arrivals<=2)await both;}await r.continue()};
 await pa.route('**/api/plugins/cl-helper/library-storage-cas',sameItem);await pb.route('**/api/plugins/cl-helper/library-storage-cas',sameItem);
 await Promise.all([pa.locator('[data-action=save]').click(),pb.locator('[data-action=save]').click()]);
 await Promise.race([pa.getByText('Collection changed in another session; reopen it before editing').waitFor(),pb.getByText('Collection changed in another session; reopen it before editing').waitFor()]);
 await pa.unroute('**/api/plugins/cl-helper/library-storage-cas',sameItem);await pb.unroute('**/api/plugins/cl-helper/library-storage-cas',sameItem);
 const name=await pa.evaluate(async()=>(await (await fetch('/user/files/_cl_smart_collections.json',{cache:'no-store'})).json()).collections.find(x=>x.id==='one').name);
 assert.ok(['Edited by A','Edited by B'].includes(name));
 await concurrent('_cl_saved_for_later.json',(page,id)=>page.evaluate(async id=>{
  const bookmarks=await import('../modules/saved-for-later.js');await bookmarks.toggleBookmark({provider:'spicychat',id:'fixture_'+id,name:id,author:'Synthetic'});
 },id));
 const bookmarks=await pa.evaluate(async()=>(await (await fetch('/user/files/_cl_saved_for_later.json',{cache:'no-store'})).json()).bookmarks.map(x=>x.id).sort());
 assert.deepEqual(bookmarks,['fixture_one','fixture_two']);
 await Promise.all([pa.evaluate(async()=>(await import('../modules/saved-for-later.js')).loadBookmarks()),pb.evaluate(async()=>(await import('../modules/saved-for-later.js')).loadBookmarks())]);
 let arrivals2=0,release2;const both2=new Promise(r=>release2=r);
 const sameBookmark=async r=>{const body=r.request().postDataJSON();if(body.name==='_cl_saved_for_later.json' && typeof body.expected==='string'){arrivals2++;if(arrivals2===2)release2();if(arrivals2<=2)await both2;}await r.continue()};
 await pa.route('**/api/plugins/cl-helper/library-storage-cas',sameBookmark);await pb.route('**/api/plugins/cl-helper/library-storage-cas',sameBookmark);
 await Promise.all([pa,pb].map(page=>page.evaluate(async()=>{const mod=await import('../modules/saved-for-later.js');await mod.toggleBookmark({provider:'spicychat',id:'fixture_one'});})));
 await pa.unroute('**/api/plugins/cl-helper/library-storage-cas',sameBookmark);await pb.unroute('**/api/plugins/cl-helper/library-storage-cas',sameBookmark);
 const remaining=await pa.evaluate(async()=>(await (await fetch('/user/files/_cl_saved_for_later.json',{cache:'no-store'})).json()).bookmarks.map(x=>x.id));
 assert.deepEqual(remaining,['fixture_two']);
 const invalid=await pa.evaluate(async()=>(await window.apiRequest('/plugins/cl-helper/library-storage-cas','POST',{name:'../unsafe.json',expected:null,data:'{}'})).status);
 assert.equal(invalid,400);
 console.log('PASS cross-browser conflicts, stale edits, idempotent removal and endpoint path restriction');
 await a.context.close();await b.context.close();
})().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{if(browserA)await browserA.close();if(browserB)await browserB.close();if(stop)await stop()});
