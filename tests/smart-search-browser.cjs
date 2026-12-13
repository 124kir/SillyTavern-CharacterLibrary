const { start, base, app, context, launch, seed, data, fs, path, assert, until } = require('./stand74.cjs');
const { createHash } = require('node:crypto');
const { createServer } = require('node:http');
const { once } = require('node:events');
const wait = { timeout:90000 };
const selector = key => '[data-smart-search="' + key + '"]';
const delay = ms => new Promise(resolve=>setTimeout(resolve,ms));
let stop, browser;
const realEmbedding = process.argv.includes('--real-embedding');
const embeddingModel = 'embeddinggemma:latest';

function fixtureVector(text) {
    const vector = Array(768).fill(0);
    vector[0] = 1;
    if (/lighthouse|beacon|coast|маяк|смотрител|побереж/i.test(text)) vector[1] = 2;
    if (/archive|archivist|stacks|university/i.test(text)) vector[2] = 2;
    if (/vampire|manor/i.test(text)) vector[3] = 2;
    return vector;
}

async function startEmbeddingFixture() {
    const server = createServer(async (req,res) => {
        if (req.method === 'GET' && req.url === '/api/tags') {
            return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({ models:[{
                name:embeddingModel, digest:'a'.repeat(64), size:622000000, details:{ family:'embeddinggemma' },
            }] }));
        }
        if (req.method !== 'POST' || req.url !== '/api/embed') return res.writeHead(404).end();
        try {
            let body = '';
            for await (const chunk of req) body += chunk;
            const {model,input} = JSON.parse(body);
            assert.equal(model,embeddingModel);
            assert.ok(Array.isArray(input) && input.length <= 16 && input.every(text=>typeof text==='string'));
            res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({ model, embeddings:input.map(fixtureVector) }));
        } catch { res.writeHead(400).end(); }
    });
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    return server;
}

async function open(ctx) {
    const token = (await (await ctx.request.get(base+'/csrf-token')).json()).token;
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(app+'?csrf='+encodeURIComponent(token),wait);
    await page.waitForFunction(()=>window.clLibraryReady && window.getLibraryAnalysisContext?.()?.scope,null,wait);
    await page.evaluate(()=>{
        window.getLlmSettings=async()=>({activeModel:'synthetic-model',activeSource:'openrouter',profiles:[]});
    });
    return {page,errors};
}

async function generate(page, summary) {
    await summary.locator('[data-generate]').click();
    const review = page.locator('#recommenderReview');
    await review.locator('button[value="send"]').click();
    await review.waitFor({state:'hidden',...wait});
}

async function browserWorkflow() {
    const {context:ctx} = await context(browser,390);
    const courier = await seed(ctx,'Synthetic Beacon',{cl:{tagline:'Fixture tagline'}},{
        description:'A solitary lighthouse keeper tends a beacon and protects the coastal village from spirits.',personality:'Quiet and compassionate',scenario:'A group of fishermen disappears in the fog.',first_mes:'“Come in from the rain.”',
    });
    const vampire = await seed(ctx,'Synthetic Manor',{},{
        description:'A ruthless vampire in his gothic country mansion.',tags:['Vampire','Horror'],first_mes:'Welcome to the midnight feast.',
    });
    const archive = await seed(ctx,'Synthetic Stacks',{},{
        description:'An archivist uncovers an academic conspiracy in a university library.',tags:['Dark academia'],first_mes:'The rare books are locked away.',
    });
    const {page,errors} = await open(ctx);
    const card = name=>page.locator('.char-card[data-avatar='+JSON.stringify(name)+']');
    const summary = page.locator('#smartSummary');
    await card(courier).click(wait);
    await summary.waitFor(wait);
    await summary.evaluate(root=>{root.open=true;});
    const reply = (en,ru)=>({en:{summary:en,plot:'Coastal mystery'},ru:{summary:ru,plot:'Тайна побережья'}});
    const valid = reply('A lonely lighthouse keeper protects the coast.','Одинокий смотритель маяка защищает побережье.');
    const replies = [
        { content:'{"en":{"summary":"cut', finish:'stop' },
        { content:'Here is the result.\n```json\n'+JSON.stringify(valid)+'\n```', finish:'stop' },
        { content:'[{"id":2,"reason":"The excerpt features the requested role."}]', finish:'stop' },
    ];
    const authRequests = [];
    await page.route('**/api/backends/chat-completions/generate', route=>{
        const reply = replies[authRequests.length];
        authRequests.push(route.request().postDataJSON());
        assert.ok(reply,'Unexpected model request');
        return route.fulfill({json:{choices:[{finish_reason:reply.finish,message:{content:reply.content}}]}});
    });
    await generate(page,summary);
    await summary.locator('[data-error]').filter({hasText:'JSON-объекта'}).waitFor(wait);
    assert.equal(await summary.locator('[data-status]').innerText(),'');
    assert.equal(await summary.locator('[role="alert"]').count(),1);
    const overlap = await page.evaluate(()=>{
        const first=document.getElementById('loadLocalCardMedia'), next=document.getElementById('modalProviderTaglineRow');
        next.style.display='block';
        next.textContent='Synthetic tagline';
        const a=first.getBoundingClientRect(), b=next.getBoundingClientRect();
        return a.height>0 && b.height>0 && a.bottom>b.top + 1;
    });
    assert.equal(overlap,false);
    await generate(page,summary);
    await summary.getByText(valid.en.summary,{exact:true}).waitFor(wait);
    assert.equal(await summary.locator('[data-error]').innerText(),'');
    const filename = '_cl_summary_'+createHash('sha256').update(courier).digest('hex')+'.json';
    const record = JSON.parse(fs.readFileSync(path.join(data,'user','files',filename),'utf8')).records[0];
    assert.equal(record.passport.summary,valid.en.summary);
    assert.equal(record.translations.ru.summary,valid.ru.summary);
    assert.equal(record.language,'en');
    assert.equal(authRequests[0].max_tokens,8192);
    await page.evaluate(()=>{
        document.documentElement.lang='ru';
        document.dispatchEvent(new Event('cl:languagechange'));
    });
    await summary.getByText(valid.ru.summary,{exact:true}).waitFor(wait);
    await page.evaluate(()=>{
        document.documentElement.lang='en';
        document.dispatchEvent(new Event('cl:languagechange'));
    });
    await summary.getByText(valid.en.summary,{exact:true}).waitFor(wait);
    await page.locator('#findSimilarCharacter').click();
    const panel = page.locator('#smartSearchPanel');
    await panel.waitFor(wait);
    await panel.locator(selector('index')).click();
    try { await panel.locator(selector('count')).filter({hasText:/Indexed 3\/3/}).waitFor({timeout:30000}); }
    catch (error) { throw new Error('Index status: ' + await panel.locator(selector('status')).innerText(),{cause:error}); }
    await panel.locator(selector('status')).filter({hasText:/ranked results/}).waitFor(wait);
    assert.equal(await card(courier).count(),0);
    await panel.locator(selector('explanations')).evaluate(details=>{ details.open=true; });
    await panel.locator(selector('reasons')).getByRole('button',{name:'Smart Compare',exact:true}).first().click();
    const smartCompare = page.locator('#smartCompare[open]');
    await smartCompare.waitFor(wait);
    await smartCompare.getByRole('button',{name:'Close',exact:true}).click();
    await panel.locator(selector('query')).fill('Маяк и смотритель, который защищает побережье');
    await panel.getByRole('button',{name:'Find',exact:true}).click();
    await panel.locator(selector('status')).filter({hasText:/ranked results/}).waitFor(wait);
    assert.equal(await card(courier).count(),0);
    await panel.locator(selector('clear-similar')).click();
    await panel.locator(selector('options')).evaluate(details=>{details.open=true;});
    await panel.locator(selector('exclude')).fill('vampire');
    await panel.getByRole('button',{name:'Find',exact:true}).click();
    await panel.locator(selector('status')).filter({hasText:/ranked results/}).waitFor(wait);
    await card(courier).waitFor(wait);
    assert.equal(await card(vampire).count(),0);
    assert.match(await card(courier).locator('.ss-rank').innerText(),/#1/);
    await page.locator('#searchInput').evaluate(input=>{input.value='Synthetic Stacks';input.dispatchEvent(new Event('input',{bubbles:true}));});
    await card(courier).waitFor({state:'hidden',...wait});
    await card(archive).waitFor(wait);
    await page.locator('#searchInput').evaluate(input=>{input.value='';input.dispatchEvent(new Event('input',{bubbles:true}));});
    await card(courier).waitFor(wait);
    await panel.locator(selector('save')).click();
    assert.match(await panel.locator(selector('history')).textContent(),/Маяк/);
    await panel.locator(selector('index')).click();
    await panel.locator(selector('count')).filter({hasText:/newly encoded 0/}).waitFor(wait);
    const added = await seed(ctx,'Synthetic Second Coast',{},{
        description:'A new ferry guard rescues the lighthouse keeper.',tags:['Coastal mystery'],
    });
    assert.notEqual(added,archive);
    await page.evaluate(()=>window.prepareLibraryAnalysis());
    await panel.locator(selector('count')).filter({hasText:/Indexed 4\/4.*newly encoded 1/}).waitFor(wait);
    let refreshEmbeddings = 0;
    page.on('response',response=>{
        if (response.url().endsWith('/smart-search') && response.request().postDataJSON()?.action === 'embed') refreshEmbeddings++;
    });
    await page.evaluate(async avatar=>{
        const {createSummaryStorage}=await import('../modules/smart-summary-storage.js');
        const api=await import('../modules/core-api.js');
        const store=await createSummaryStorage(api,avatar,window.getLibraryAnalysisContext().scope);
        const value=await store.read();
        await store.replace(value,{...value,passport:{...value.passport,concept:'A lonely beacon warden saves stranded sailors.'}});
    },courier);
    await until(()=>refreshEmbeddings>0,30000);
    await panel.locator(selector('stop')).waitFor({state:'hidden',...wait});
    await panel.locator(selector('count')).filter({hasText:/Indexed 4\/4.*newly encoded 1/}).waitFor(wait);
    const cardPath = path.join(data,'characters',added);
    const held = path.join(data,'cleanup-fixture-held.png');
    fs.renameSync(cardPath,held);
    await page.evaluate(()=>window.prepareLibraryAnalysis());
    await panel.locator(selector('count')).filter({hasText:/Indexed 3\/[34]/}).waitFor(wait);
    await panel.locator(selector('stop')).waitFor({state:'hidden',...wait});
    fs.renameSync(held,cardPath);
    await page.evaluate(()=>window.prepareLibraryAnalysis());
    await panel.locator(selector('count')).filter({hasText:/Indexed 4\/4/}).waitFor(wait);
    assert.equal(authRequests.length,2);

    await panel.locator(selector('mode')).selectOption('deep');
    await panel.locator(selector('price-in')).fill('2');
    await panel.locator(selector('price-out')).fill('4');
    await panel.getByRole('button',{name:'Find',exact:true}).click();
    const review = page.locator('#recommenderReview');
    await review.waitFor(wait);
    await review.locator('[data-review="note"]').filter({hasText:/Estimated upper reservation/}).waitFor(wait);
    await review.locator('button[value="cancel"]').click();
    assert.equal(authRequests.length,2);
    await panel.getByRole('button',{name:'Find',exact:true}).click();
    await review.locator('button[value="send"]').click();
    await panel.locator(selector('status')).filter({hasText:/Deep Search reranked/}).waitFor(wait);
    const sent = JSON.parse(authRequests[2].messages[1].content);
    assert.ok(sent.candidates.length<=12 && sent.candidates.every(entry=>entry.excerpt.length<=650));
    await panel.locator(selector('mode')).selectOption('normal');
    await panel.waitFor({state:'hidden',...wait});
    await card(vampire).waitFor(wait);
    assert.deepEqual(errors,[]);
    const width=await page.locator('#smartSearchControls').evaluate(node=>({client:node.clientWidth,scroll:node.scrollWidth}));
    console.log(JSON.stringify({workflow:'pass',model:realEmbedding?'local actual':'synthetic embeddings',viewport:390,width,syntheticLlmRequests:authRequests.length,
        stored:['en','ru'],overlap,incremental:true}));
    await ctx.close();
}

async function scales() {
    const {context:ctx}=await context(browser);
    const {page,errors}=await open(ctx);
    for(const n of [1000,10000,50000]) {
        const measured=await page.evaluate(async n=>{
            const prefix=location.pathname.replace(/app\/library\.html$/,'modules/');
            const utility=await import(prefix+'smart-search-engine.js');
            const channel=new Worker(prefix+'smart-search-worker.js',{type:'module'});
            const pending=new Map();
            let id=0;
            channel.onmessage=({data})=>{
                const next=pending.get(data.id);
                pending.delete(data.id);
                if (data.error) next.reject(new Error(data.error));
                else next.resolve(data.value);
            };
            const rpc=(op,...args)=>new Promise((resolve,reject)=>{
                const key=++id;
                pending.set(key,{resolve,reject});
                channel.postMessage({id:key,op,args});
            });
            const start=performance.now(), before=(await navigator.storage.estimate()).usage;
            const durations=[], vector=Array.from({length:768},(_,i)=>Math.sin(i+1));
            const vectors=Array.from({length:16},(_,j)=>vector.map((v,i)=>v*Math.sin(i+j+1)));
            let last=performance.now(), maxGap=0;
            const timer=setInterval(()=>{const now=performance.now(); maxGap=Math.max(maxGap,now-last);last=now;},16);
            try {
                await rpc('init','fixture:'+n,768);
                await rpc('begin');
                for(let start=0;start<n;start+=128) {
                    const rows=Array.from({length:Math.min(128,n-start)},(_,i)=>({
                        avatar:'fixture-'+(i+start), state:'current', revision:'same',summary:'missing',summaryState:'missing', textHash:'fixture',
                        projection:{name:'Synthetic '+(i+start),tags:'coast',fields:{Description:'A lighthouse on the stormy coast.'}},
                    }));
                    await rpc('plan',rows);
                    await rpc('apply',rows,rows.map((row,i)=>[row.avatar,vectors[i%16]]));
                }
                const stats=await rpc('end');
                if(stats.total!==n) throw new Error('incomplete index');
                const indexMs=performance.now()-start;
                for(let i=0;i<5;i++){
                    const timing=performance.now();
                    const response=await rpc('search',{clauses:['stormy coast'],positive:[vector]});
                    if(response.length!==160) throw new Error('unexpected ranking count');
                    durations.push(performance.now()-timing);
                }
                const cards=Array.from({length:n},(_,i)=>({avatar:'fixture-'+i,name:'Synthetic '+i,
                    tags:[i%2 ? 'coast' : 'mystery'],favorite:i===0,activity:i%3===0 ? 0 : null}));
                const mixedStart=performance.now();
                const [recommendations,overview,collections]=await Promise.all([
                    rpc('recommend',cards,{useFavorites:true},{limit:12}),
                    rpc('overview',cards,{}),
                    rpc('collections',['unplayed'],cards,{}),
                ]);
                if (!recommendations.items.length || overview.counts.total!==n || !collections.length) throw new Error('incomplete intelligence');
                const mixedMs=performance.now()-mixedStart;
                const editAt=performance.now(), changed={avatar:'fixture-0',state:'current',revision:'new',summary:'missing',
                    summaryState:'missing',textHash:'new',projection:{name:'Changed synthetic',tags:'archive',fields:{Description:'A library in a university.'}}};
                await rpc('apply',[changed],[['fixture-0',vector]]);
                const updateMs=performance.now()-editAt, after=(await navigator.storage.estimate()).usage;
                await rpc('clear');
                return {n,indexMs,mixedMs,updateMs,queryMs:durations.sort((a,b)=>a-b)[2],storageBytes:after-before,maxGap,
                    vectorBytes:utility.compressVector(vector,768).vector.byteLength*n};
            } finally {clearInterval(timer);channel.terminate();}
        },n);
        console.log(JSON.stringify({source:'Browser Worker synthetic vectors',...measured}));
    }
    assert.deepEqual(errors,[]);
    await ctx.close();
}

(async ()=>{
    const embeddings = realEmbedding ? null : await startEmbeddingFixture();
    process.env.CL_SMART_SEARCH_OLLAMA_PORT = String(embeddings?.address().port ?? 11439);
    try {
        stop=await start('new',path.join(__dirname,'smart-search-stand-preload.cjs'));
        browser=await launch();
        if (!process.argv.includes('--scale-only')) await browserWorkflow();
        if (process.argv.includes('--scales') || process.argv.includes('--scale-only')) await scales();
    } finally {
        await browser?.close();
        await stop?.();
        if (embeddings) await new Promise(resolve=>embeddings.close(resolve));
    }
})().catch(error=>{console.error(error);process.exitCode=1;});
