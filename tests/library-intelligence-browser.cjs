const {start,base,app,context,launch,seed,data,fs,path,assert,until}=require('./stand74.cjs');
const wait={timeout:30000};
let browser,stop;
const endpoint='/api/plugins/cl-helper/smart-search';

async function open(ctx) {
    const token=(await (await ctx.request.get(base+'/csrf-token')).json()).token;
    const page=await ctx.newPage();
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(app+'?csrf='+encodeURIComponent(token),wait);
    await page.waitForFunction(()=>window.clLibraryReady && window.getLibraryAnalysisContext?.()?.scope && window.openMyLibrary,null,wait);
    return {page,errors,token};
}
async function library(page) {
    await page.evaluate(()=>window.openMyLibrary());
    const modal=page.locator('#myLibraryOverlay');
    await modal.waitFor(wait);
    return modal;
}
const glyph=(page,id)=>page.locator('.char-card[data-avatar='+JSON.stringify(id)+']');
async function fullWorkflow(mobile) {
    const {context:ctx}=await context(browser,mobile);
    const beacon=await seed(ctx,'Fictional Beacon',{}, {description:'A patient lighthouse keeper protects the coastal village from spirits.',tags:['coast','fantasy']});
    const second=await seed(ctx,'Fictional Coastal Warden',{}, {description:'A lighthouse on the coast is protected by a guard.',tags:['coast']});
    const baker=await seed(ctx,'Fictional Baker',{}, {description:'A village pastry chef joins a pie contest.',tags:['cozy']});
    const scholar=await seed(ctx,'Fictional Scholar',{}, {description:'An academic investigates a university conspiracy.',tags:['academic']});
    const {page,errors,token}=await open(ctx);
    const calls=[];
    const {scope:history,revision}=await page.evaluate(()=>window.getLibraryAnalysisContext());
    const manifest=scope=>ctx.request.post(base+endpoint,{headers:{'X-CSRF-Token':token},data:{action:'manifest',revision,scope}});
    assert.equal((await manifest(history)).status(),200);
    assert.equal((await manifest('f'.repeat(64))).status(),403);
    page.on('request',request=>{
        const route=new URL(request.url());
        if (route.pathname===endpoint) calls.push(request.postDataJSON()?.action);
        if (route.pathname.endsWith('/generate')) calls.push('generate');
    });
    let overlay=await library(page);
    await overlay.locator('[data-action="intelligence"]').click();
    const intelligence=overlay.locator('.cl-intelligence');
    await intelligence.locator('.li-recommendations li').first().waitFor(wait);
    await intelligence.locator('.li-status').filter({hasText:'Indexed 4/4'}).waitFor(wait);
    assert.ok(calls.includes('read'));
    assert.equal(calls.some(action=>['model','embed','generate'].includes(action)),false);
    const recommendations=()=>intelligence.locator('.li-recommendations');
    const preferences=intelligence.locator('.li-profile');
    await preferences.locator('summary').click();
    await preferences.locator('input[type=text]').first().fill('lighthouse, coast');
    await preferences.getByRole('button',{name:'Save preferences',exact:true}).click();
    await recommendations().locator('li').first().getByRole('button',{name:/Fictional Beacon|Fictional Coastal Warden/}).first().waitFor(wait);
    const first=recommendations().locator('li').first();
    const rejected=await first.locator('button').first().textContent();
    await first.getByText('Recommendation feedback',{exact:true}).click();
    // Refresh from the same profile while the user is choosing a feedback action.
    const beforeRefresh=await first.locator('details').elementHandle();
    await page.evaluate(()=>document.dispatchEvent(new Event('cl-activity-change')));
    await beforeRefresh.waitForElementState('hidden',wait);
    assert.equal(await first.locator('details').getAttribute('open'),'');
    await first.getByRole('button',{name:'Hide recommendation'}).click();
    await recommendations().getByRole('button',{name:rejected,exact:true}).waitFor({state:'hidden',...wait});
    await page.reload(wait);
    await page.waitForFunction(()=>window.clLibraryReady && window.getLibraryAnalysisContext?.()?.scope && window.openMyLibrary,null,wait);
    overlay=await library(page);
    await overlay.locator('[data-action="intelligence"]').click();
    await intelligence.locator('.li-status').filter({hasText:'Indexed 4/4'}).waitFor(wait);
    assert.equal(await recommendations().getByRole('button',{name:rejected,exact:true}).count(),0);
    await intelligence.getByRole('combobox',{name:'Intelligence view'}).selectOption('overview');
    await intelligence.getByText('Cards · 4',{exact:true}).waitFor(wait);
    await intelligence.getByText('Current summaries · 0',{exact:true}).waitFor(wait);
    await intelligence.getByText('With embeddings · 0',{exact:true}).waitFor(wait);
    const width=await intelligence.evaluate(node=>({client:node.clientWidth,scroll:node.scrollWidth}));
    assert.ok(width.scroll<=width.client+2,JSON.stringify(width));
    await intelligence.getByText('Dynamic collections and actions',{exact:true}).click();
    await intelligence.getByRole('button',{name:'Collection: Missing or stale summaries',exact:true}).click();
    const form=overlay.locator('.cl-library-form');
    await form.getByRole('button',{name:'Save collection',exact:true}).click();
    const collection=overlay.locator('[data-action="open-dynamic"]').filter({hasText:'Missing or stale summaries'});
    await collection.waitFor(wait);
    await collection.click();
    await overlay.waitFor({state:'hidden',...wait});
    await glyph(page,baker).waitFor(wait);
    await page.evaluate(async ({avatar,scope})=>{
        const {createSummaryStorage}=await import('../modules/smart-summary-storage.js'), api=await import('../modules/core-api.js');
        const {readLocalCard}=await import('../modules/library-quality.js');
        const {contentHash}=await import('../modules/smart-summary-core.js');
        const storage=await createSummaryStorage(api,avatar,scope);
        const {card}=await readLocalCard({avatar});
        await storage.replace(null,{id:avatar,hash:await contentHash(card),passport:{summary:'The baker enters a contest.',genres:['Cozy']},
            translations:{ru:{summary:'Пекарь участвует в конкурсе.',genres:['Уютное']}},formatVersion:1,promptVersion:1,language:'en'});
    },{avatar:baker,scope:history});
    await glyph(page,baker).waitFor({state:'hidden',...wait});
    await glyph(page,scholar).waitFor(wait);
    // Drop and return a fixture using its original filename. Cleanup's move API is covered separately.
    const original=path.join(data,'characters',scholar), moved=path.join(data,'intelligence-test-held.png');
    fs.renameSync(original,moved);
    try {
        await page.evaluate(()=>window.prepareLibraryAnalysis());
        await glyph(page,scholar).waitFor({state:'hidden',...wait});
    } finally { fs.renameSync(moved,original); }
    await page.evaluate(()=>window.prepareLibraryAnalysis());
    await glyph(page,scholar).waitFor(wait);
    await page.evaluate(()=>window.clearCollectionFilter());
    await page.locator('#smartSearchToggle').click();
    const search=page.locator('#smartSearchPanel');
    await search.locator('[data-smart-search=index]').click();
    await search.locator('[data-smart-search=status]').filter({hasText:'Ollama is unavailable'}).waitFor(wait);
    await search.locator('[data-smart-search=query]').fill('lighthouse');
    await search.getByRole('button',{name:'Find',exact:true}).click();
    await search.locator('[data-smart-search=status]').filter({hasText:'text results'}).waitFor(wait);
    await glyph(page,beacon).waitFor(wait);
    await glyph(page,second).waitFor(wait);
    await search.getByRole('button',{name:'Create collection from query'}).click();
    await overlay.locator('.cl-library-form').getByRole('button',{name:'Save collection',exact:true}).click();
    await overlay.locator('[data-action="open-dynamic"]').filter({hasText:'lighthouse'}).click();
    await search.waitFor({state:'hidden',...wait});
    await glyph(page,beacon).waitFor(wait);
    await glyph(page,second).waitFor(wait);
    assert.equal(await glyph(page,baker).count(),0);
    assert.equal(calls.some(action=>['embed','generate'].includes(action)),false);
    assert.deepEqual(errors,[]);
    const idb=await page.evaluate(async scope=>{
        const open=indexedDB.open('character-library-smart-search',1);
        const db=await new Promise((resolve,reject)=>{open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error);});
        const tx=db.transaction('cards','readonly');
        const request=tx.objectStore('cards').getAll();
        const rows=await new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
        db.close();
        return {namespaces:new Set(rows.map(row=>row.key)).size,scoped:rows.every(row=>JSON.parse(row.key)[0]===scope),
            canonical:rows.some(row=>row.summaryState==='current' && row.projection.fields.Summary==='The baker enters a contest.' &&
                !JSON.stringify(row.projection).includes('Пекарь'))};
    },history);
    assert.deepEqual(idb,{namespaces:1,scoped:true,canonical:true});
    console.log(JSON.stringify({workflow:'pass',viewport:mobile?390:1440,width,modelRequests:calls.filter(action=>action==='model').length,
        noEmbeddings:true,noCompletions:true,collectionUpdated:true,reloadedProfile:true,sharedIndex:idb}));
    const isolation=await page.evaluate(async () => {
        const scopeA='a'.repeat(64),scopeB='b'.repeat(64),digestA='c'.repeat(64),digestB='d'.repeat(64);
        const {INDEX_FORMAT}=await import('../modules/smart-search-engine.js');
        const worker=new Worker(new URL('../modules/smart-search-worker.js',location.href),{type:'module'});
        const pending=new Map();let seq=0;
        worker.onmessage=({data})=>{
            const job=pending.get(data.id);
            if (!job) return;
            const {resolve,reject}=job;
            pending.delete(data.id);
            if (data.error) reject(new Error(data.error)); else resolve(data.value);
        };
        const rpc=(op,...args)=>new Promise((resolve,reject)=>{
            const id=++seq;pending.set(id,{resolve,reject});worker.postMessage({id,op,args});
        });
        const legacyKey=JSON.stringify([scopeA,INDEX_FORMAT,'embeddinggemma:latest',digestA,768]);
        const vector=Array(768).fill(0);vector[0]=1;
        const row=(avatar,word)=>({avatar,state:'current',revision:'one',summary:'missing',summaryState:'missing',textHash:'one',
            projection:{name:word,tags:'',fields:{Description:word}}});
        const query=word=>({clauses:[word],positive:[vector]});
        try {
            await rpc('init',legacyKey,768,digestA);
            await rpc('apply',[row('one','pine')],[['one',vector]]);
            const open=indexedDB.open('character-library-smart-search',1);
            const db=await new Promise((resolve,reject)=>{open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error);});
            const tx=db.transaction('cards','readwrite');
            tx.objectStore('cards').put({...row('damaged','pine'),key:legacyKey,projection:{name:'broken'}});
            await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});
            db.close();
            await rpc('initProfile',scopeB,INDEX_FORMAT,768,digestA);
            await rpc('apply',[row('two','spruce')],[['two',vector]]);
            const b=(await rpc('search',query('pine'))).map(row=>row.avatar);
            await rpc('clear');
            await rpc('initProfile',scopeA,INDEX_FORMAT,768);
            const reused=await rpc('search',query('pine'));
            await rpc('initProfile',scopeA,INDEX_FORMAT,768,digestB);
            const changed=await rpc('search',query('pine'));
            await rpc('begin');
            const missing=await rpc('plan',[row('one','pine'),row('damaged','pine')],true);
            await rpc('clear');
            return {isolated:b.length===1 && b[0]==='two',legacy:reused.length===1 && reused[0].avatar==='one' &&
                reused[0].semantic>0.9,noModelMix:changed.length===1 && changed[0].semantic===null,
                repair:missing.join(',')==='one,damaged'};
        } finally {worker.terminate();}
    });
    assert.deepEqual(isolation,{isolated:true,legacy:true,noModelMix:true,repair:true});
    console.log(JSON.stringify({profileIsolation:isolation}));
    await ctx.close();
}
(async()=>{
    const bundle=process.env.CL_RC_BUNDLE;
    const source=bundle ? {extensionSource:path.join(bundle,'payload','extension'),helperSource:path.join(bundle,'payload','helper')} : {};
    stop=await start('new',path.join(__dirname,'cleanup-stand-preload.cjs'),source);
    try{
        browser=await launch();
        await fullWorkflow(process.argv.includes('--mobile')?390:false);
    }finally{await browser?.close();await stop();}
})().catch(error=>{console.error(error);process.exitCode=1;});
