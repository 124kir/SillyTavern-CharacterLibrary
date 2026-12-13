const { start, context, library, launch, seed, assert } = require('./stand74.cjs');
(async()=>{ let stop,browser; try {
 stop=await start(); browser=await launch(); const {context:client,requests}=await context(browser);
 const desc='The synthetic lighthouse keeper tends a brass lantern by the harbor during winter storms and writes careful notes about passing ships each evening.';
 const match=await seed(client,'Renamed local card',{}, {description:desc});
 const unrelated=await seed(client,'Misleading identical name',{}, {description:'A synthetic baker makes bread in a sunny village market.'});
 const badge=await seed(client,'Synthetic Beacon Keeper',{}, {description:'A different synthetic definition.'});
 const page=await library(client); await page.waitForFunction(()=>window.clLibraryReady,null,{timeout:30000});
 const result=await page.evaluate(async ({desc})=>{
  const {findIndexedImportCandidates}=await import('../modules/providers/smart-import-content.js');
  const result=await findIndexedImportCandidates({fields:{name:'Misleading identical name',description:desc.replace('brass lantern','old lantern')} });
  return {status:result.status,total:result.total,indexed:result.indexed,candidates:result.candidates.map(c=>({avatar:c.char.avatar,reason:c.matchReason}))};
 },{desc});
 assert.equal(result.status,'text'); assert.ok(result.candidates.some(c=>c.avatar===match),JSON.stringify(result));
 assert.ok(result.candidates.findIndex(c=>c.avatar===match)<result.candidates.findIndex(c=>c.avatar===unrelated) || !result.candidates.some(c=>c.avatar===unrelated));
 const limited=await page.evaluate(async()=>{const {findIndexedImportCandidates}=await import('../modules/providers/smart-import-content.js'); return (await findIndexedImportCandidates({fields:{name:'Only name'}})).status;});
 assert.equal(limited,'limited'); assert.equal(requests.length,0);
 const badgeResult=await page.evaluate(async()=>{
  const {possibleMatchCandidates}=await import('../modules/providers/browse-view.js');
  return possibleMatchCandidates('Synthetic Beacon Keeper','').map(c=>c.avatar);
 });
 assert.ok(badgeResult.includes(badge)); assert.ok(!badgeResult.includes(unrelated));
 await page.evaluate(async()=>{
  const {openLocalComparison}=await import('../modules/providers/smart-import.js');
  void openLocalComparison({provider:'botbooru',fields:{name:'Synthetic Beacon Keeper'},link:{id:'badge'}});
 });
 await page.locator('#preImportDuplicateModal[open]').waitFor({timeout:30000});
 assert.equal(await page.locator('.cl-smart-candidate').filter({hasText:'Synthetic Beacon Keeper'}).count(),1);
 assert.equal(await page.locator('.cl-smart-candidate').filter({hasText:'Misleading identical name'}).count(),0);
 await page.locator('.cl-smart-candidate').filter({hasText:'Synthetic Beacon Keeper'}).click();
 await page.getByRole('button',{name:'Smart Compare',exact:true}).waitFor({state:'visible'});
 await page.locator('#preImportDuplicateModal input[type=search]').fill('Misleading identical name');
 assert.equal(await page.locator('.cl-smart-candidate').filter({hasText:'Misleading identical name'}).count(),1);
 await page.locator('#preImportSkipBtn').click();
 await page.evaluate(async ({match,desc})=>{
  const {reviewSmartImport}=await import('../modules/providers/smart-import.js');
  const char=window.getAllCharacters().find(c=>c.avatar===match);
  void reviewSmartImport({provider:'botbooru',fields:{name:'Online',description:desc},link:{id:'101'}}, [{char,unverified:true}], {preview:true,requireSelection:true});
 },{match,desc});
 await page.locator('#preImportDuplicateModal[open] .cl-smart-candidate').click();
 await page.waitForFunction(()=>document.querySelector('.cl-smart-candidate[aria-pressed="true"]') && document.querySelector('.cl-smart-side')?.textContent.includes('Renamed local card'),null,{timeout:30000});
 assert.ok(await page.locator('#preImportDuplicateModal .cl-smart-side').first().isVisible());
 await page.locator('#preImportSkipBtn').click();
 await page.evaluate(async ({desc})=>{
  const {openLocalComparison}=await import('../modules/providers/smart-import.js');
  void openLocalComparison({provider:'botbooru',fields:{name:'Misleading identical name',description:desc.replace('brass lantern','old lantern')},link:{id:'other'}});
 },{desc});
 await page.locator('#preImportDuplicateModal[open]').waitFor({timeout:30000});
 assert.match(await page.locator('.cl-smart-search-status').innerText(),/Text search/);
 await page.locator('.cl-smart-candidate').filter({hasText:'Renamed local card'}).click();
 await page.waitForFunction(()=>document.querySelector('.cl-smart-side')?.textContent.includes('Renamed local card'),null,{timeout:30000});
 await page.locator('#preImportSkipBtn').click();
 console.log('PASS indexed text finds renamed card without summaries or paid requests, and reports missing text');
 await client.close();
 } finally {await browser?.close(); await stop?.();} })().catch(error=>{console.error(error);process.exitCode=1;});
