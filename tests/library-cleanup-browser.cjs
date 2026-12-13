// Run with the isolated SillyTavern/Playwright harness in tests/stand74.cjs.
const { start, base, app, st, data, context, launch, seed, png, fs, path, here, assert } = require('./stand74.cjs');
const { createHash } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const wait = { timeout:180000 };
const digest = value => createHash('sha256').update(value).digest('hex');
const sizes = (process.argv.find(arg => arg.startsWith('--sizes='))?.split('=')[1] || '')
    .split(',').filter(Boolean).map(Number);
const galleryOnly = process.argv.includes('--gallery-only');
const endpoint = '/api/plugins/cl-helper/library-cleanup-trash';
const premise = 'Festival courier hides forbidden letters inside antique municipal clocks';
const plot = 'Recover missing correspondence before the midnight festival procession departs';
const field = key => '[data-cleanup="' + key + '"]';
const bytes = avatar => fs.readFileSync(path.join(data,'characters',avatar));
let stop, browser;

async function openPage(ctx, language) {
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    const { token } = await (await ctx.request.get(base + '/csrf-token')).json();
    await page.goto(app + '?csrf=' + encodeURIComponent(token), wait);
    await page.waitForFunction(() => window.clLibraryReady && window.getLibraryAnalysisContext?.()?.scope, null, wait);
    if (language === 'ru') {
        await page.locator('#gallerySettingsBtn').evaluate(button => button.click());
        await page.locator('#settingsLanguage').selectOption('ru');
        await page.waitForFunction(() => document.documentElement.lang === 'ru');
        await page.locator('#gallerySettingsModal').evaluate(modal => modal.classList.remove('visible'));
    }
    return { page, errors, token };
}

async function openReview(page, mobile) {
    await page.locator(mobile ? '#mobileNavMoreBtn' : '#moreOptionsBtn').press('Enter');
    const trigger = mobile ? page.locator('.mobile-sheet-item').filter({ hasText:/^Ревизия библиотеки$/ }) : page.locator('#libraryCleanupBtn');
    await trigger.press('Enter');
    const dialog = page.locator('#libraryCleanup');
    await dialog.waitFor(wait);
    return dialog;
}

async function scan(dialog) {
    await dialog.locator(field('scan')).click();
    await dialog.locator(field('status')).filter({ hasText:/Scan complete|Анализ завершён/ }).waitFor(wait);
    await dialog.locator(field('cancel-scan')).waitFor({ state:'hidden', ...wait });
}

async function summaries(cardIds) {
    const files = path.join(data,'user','files');
    const { projectSummaryCard } = await import('../extras/cl-helper/fingerprint-algorithms.js');
    const { read } = await import(pathToFileURL(path.join(st,'src','character-card-parser.js')).href);
    for (const [index,avatar] of cardIds.entries()) {
        const card = JSON.parse(read(bytes(avatar)));
        const hash = index === 2 ? '0'.repeat(64) : digest(JSON.stringify(projectSummaryCard(card)));
        fs.writeFileSync(path.join(files,'_cl_summary_' + digest(avatar) + '.json'),JSON.stringify({
            version:1,records:[{id:avatar,hash,formatVersion:1,promptVersion:1,language:'en',passport:{
                summary:premise,concept:premise,plot,personality:['vigilant','loyal'],
                user_role:'The rival clock repairer holds a spare key',relationship:'Trust hinges on keeping letters hidden',
            }}],
        }),{ flag:'wx' });
    }
}

async function testLifecycle() {
    const { context:ctx } = await context(browser);
    const candidate = await seed(ctx,'Synthetic empty',{}, {description:'',personality:'',first_mes:'',creator_notes:'',character_book:undefined});
    const favorite = await seed(ctx,'Synthetic favorite',{fav:true},{description:'TBD',personality:'',first_mes:'',character_book:undefined});
    // SillyTavern clears favorites on import. Apply the fixture favorite after import.
    const { read, write } = await import(pathToFileURL(path.join(st,'src','character-card-parser.js')).href);
    const favoriteCard = JSON.parse(read(bytes(favorite)));
    favoriteCard.fav = true;
    favoriteCard.data.extensions.fav = true;
    fs.writeFileSync(path.join(data,'characters',favorite),write(bytes(favorite),JSON.stringify(favoriteCard)));
    const locked = await seed(ctx,'Synthetic locked',{update_locked:true},{description:'TBD',personality:'',first_mes:'',character_book:undefined});
    const minimal = await seed(ctx,'Synthetic minimal',{}, {description:'',personality:'',first_mes:'You owe me one.',character_book:undefined});
    const courier = await seed(ctx,'Synthetic courier',{}, {description:'Courier with a concealed case.'});
    const clockmaker = await seed(ctx,'Synthetic clockmaker',{}, {description:'Clockmaker with a metal satchel.'});
    const stale = await seed(ctx,'Synthetic stale summary');
    await summaries([courier,clockmaker,stale]);

    const {page,errors,token} = await openPage(ctx);
    const outbound = [];
    page.on('request', request => {
        if (/\/generate(?:[-/?]|$)|\/library-active-chats|\/characters\/delete/.test(request.url())) outbound.push(new URL(request.url()).pathname);
    });
    let dialog = await openReview(page,false);
    await scan(dialog);
    const row = avatar => dialog.locator('.lc-row[data-avatar=' + JSON.stringify(avatar) + ']');
    const original = bytes(candidate);
    assert.ok(await row(candidate).isVisible());
    assert.ok(await row(favorite).locator('input').isDisabled());
    assert.ok(await row(locked).locator('input').isDisabled());
    assert.equal(await row(minimal).count(),0);
    assert.ok(bytes(candidate).equals(original));
    await dialog.locator(field('threshold')).fill('0');
    await row(minimal).locator('input').check();
    await dialog.locator(field('keep')).click();
    await dialog.locator(field('status')).filter({hasText:'Decisions saved'}).waitFor(wait);
    assert.ok(await row(minimal).locator('input').isDisabled());
    await row(courier).getByRole('button',{name:'Compare cards'}).click();
    const comparison = page.getByRole('dialog',{name:'Compare cards'});
    await comparison.getByText(premise,{exact:true}).first().waitFor(wait);
    assert.equal(await comparison.locator('.lc-columns > section').count(),2);
    await comparison.getByRole('button',{name:'Smart Compare',exact:true}).click();
    const smartCompare = page.locator('#smartCompare[open]');
    await smartCompare.waitFor(wait);
    await smartCompare.getByRole('button',{name:'Close',exact:true}).click();
    await comparison.getByRole('button',{name:'Close',exact:true}).click();
    assert.match(await row(stale).innerText(),/outdated/);
    await row(candidate).locator('input').check();
    await dialog.locator(field('later')).click();
    await dialog.locator(field('status')).filter({hasText:'Decisions saved'}).waitFor(wait);
    assert.match(await row(candidate).innerText(),/Defer/);
    await page.reload(wait);
    await page.waitForFunction(() => window.clLibraryReady && window.getLibraryAnalysisContext?.()?.scope, null, wait);
    dialog = await openReview(page,false);
    await scan(dialog);
    assert.match(await row(candidate).innerText(),/Defer/);
    await row(candidate).locator('input').check();
    await dialog.locator(field('candidate')).click();
    await dialog.locator(field('status')).filter({hasText:'Decisions saved'}).waitFor(wait);
    await dialog.locator(field('archive')).click();
    const confirm = page.locator('.lc-confirmation');
    await confirm.getByText(candidate,{exact:false}).last().waitFor(wait);
    await page.keyboard.press('Escape');
    await confirm.waitFor({state:'hidden',...wait});
    assert.ok(await dialog.isVisible());
    assert.ok(bytes(candidate).equals(original));
    await dialog.locator(field('archive')).click();
    await confirm.getByRole('button',{name:'Move to Trash',exact:true}).click();
    await dialog.locator(field('status')).filter({ hasText:'Completed 1' }).waitFor(wait);
    assert.ok(!fs.existsSync(path.join(data,'characters',candidate)));
    await dialog.locator(field('trash')).click();
    const restore = dialog.locator(field('trash-results')).getByRole('button',{name:'Restore this batch'});
    const restoreResponse = () => page.waitForResponse(response => {
        if (!new URL(response.url()).pathname.endsWith(endpoint)) return false;
        return response.request().postDataJSON()?.action === 'restore';
    },{timeout:15000});
    await dialog.locator(field('trash-results')).locator('summary').first().click();
    fs.writeFileSync(path.join(data,'characters',candidate), bytes(clockmaker), { flag:'wx' });
    await restore.click();
    const collision = restoreResponse();
    await confirm.getByRole('button',{name:'Restore',exact:true}).click();
    const collisionResult = await collision;
    assert.equal(collisionResult.status(),200);
    assert.equal((await collisionResult.json()).outcomes[0]?.state,'conflict');
    await dialog.locator(field('status')).filter({ hasText:'Filename already in use' }).waitFor(wait);
    assert.ok(bytes(candidate).equals(bytes(clockmaker)));
    // This file was created with wx by this test to exercise the restore collision.
    fs.unlinkSync(path.join(data,'characters',candidate));
    await dialog.locator(field('trash-results')).locator('summary').first().click();
    await restore.click();
    const restored = restoreResponse();
    await confirm.getByRole('button',{name:'Restore',exact:true}).click();
    const restoreResult = await restored;
    assert.equal(restoreResult.status(),200);
    assert.equal((await restoreResult.json()).outcomes[0]?.state,'restored');
    await dialog.locator(field('status')).filter({ hasText:'Completed 1' }).waitFor(wait);
    assert.ok(bytes(candidate).equals(original));

    const scope = await page.evaluate(() => window.getLibraryAnalysisContext().scope);
    const request = (url, payload) => ctx.request.post(base+url,{headers:{'X-CSRF-Token':token},data:payload});
    const denied = await request(endpoint,{scope:'f'.repeat(64),action:'list'});
    assert.equal(denied.status(),403);
    const storeName = '_cl_cleanup.json';
    const current = fs.readFileSync(path.join(data,'user','files',storeName),'utf8');
    const doc = JSON.parse(current);
    doc.decisions.push([favorite,digest(bytes(favorite)),'candidate'],[locked,digest(bytes(locked)),'candidate']);
    assert.ok((await request('/api/plugins/cl-helper/library-storage-cas',{scope,name:storeName,expected:current,data:JSON.stringify(doc)})).ok());
    const rejected = await request(endpoint,{scope,action:'archive',cards:[
        {avatar:favorite,revision:digest(bytes(favorite))},{avatar:locked,revision:digest(bytes(locked))},
        {avatar:candidate,revision:'0'.repeat(64)},
    ]});
    assert.deepEqual((await rejected.json()).outcomes.map(item=>item.state),['protected','protected','changed']);
    assert.deepEqual(errors,[]);
    assert.deepEqual(outbound,[]);
    // Exercise the real transport adapter with loopback interception only.
    const replies = [
        {status:429,headers:{'Retry-After':'15'},body:'limited'},
        {status:200,json:{error:{message:'Too Many Requests'}}},
        {status:200,json:{error:{message:'Unknown provider failure'}}},
        {status:200,json:{choices:[{message:{content:'Synthetic reply'}}],usage:{prompt_tokens:160,completion_tokens:50,cost:0.15}}},
    ];
    let intercepted = 0;
    await page.route('**/api/backends/chat-completions/generate', route => route.fulfill(replies[intercepted++]));
    const outcomes = await page.evaluate(async () => {
        const { extractUsage, requestError } = await import('../modules/smart-summary-bulk.js');
        const { connectionForReview } = await import('../modules/recommendation-review.js');
        const connection = await connectionForReview({activeSource:'openrouter',activeModel:'synthetic',summaryQueue:true});
        const result = [];
        for (let i=0;i<4;i++) {
            let usage;
            const start = Date.now();
            try {
                await connection.send([{role:'user',content:'Synthetic input'}],undefined,500,{
                    onUsage:data=>{usage=extractUsage(data,{input:5,output:7});},
                });
                result.push({cost:usage?.cost,input:usage?.input,output:usage?.output});
            } catch (error) {
                const failure = requestError(error,usage);
                result.push({status:error.status ?? null,definite:failure.definite,delay:failure.retryAfter ? Math.round((failure.retryAfter-start)/1000) : null});
            }
        }
        return result;
    });
    assert.equal(intercepted,4);
    assert.deepEqual(outcomes,[
        {status:429,definite:true,delay:15}, {status:429,definite:true,delay:60},
        {status:null,definite:false,delay:null}, {cost:0.15,input:160,output:50},
    ]);
    console.log(JSON.stringify({transport:'pass',localIntercepts:intercepted}));
    console.log(JSON.stringify({lifecycle:'pass',candidateRestored:true,protectedOnServer:2,staleRevisionRejected:true,outboundDuringCleanup:0}));
    await ctx.close();

    const {context:mobile} = await context(browser,390);
    const {page:small,errors:mobileErrors} = await openPage(mobile,'ru');
    const mobileDialog = await openReview(small,true);
    await scan(mobileDialog);
    const width = await mobileDialog.evaluate(el => {
        const right = el.getBoundingClientRect().left + el.clientWidth;
        const overflow = [...el.querySelectorAll('*')].filter(child => child.getBoundingClientRect().right > right + 1)
            .slice(0,8).map(child => [child.tagName,child.dataset.cleanup ?? child.className,Math.round(child.getBoundingClientRect().width)]);
        return { scroll:el.scrollWidth, client:el.clientWidth, overflow };
    });
    assert.ok(width.scroll <= width.client + 1, JSON.stringify(width));
    assert.deepEqual(mobileErrors,[]);
    console.log(JSON.stringify({mobile:'pass', viewport:390, language:'ru',width}));
    await mobile.close();
}

async function scale(n) {
    const { context:ctx } = await context(browser);
    const { write } = await import(pathToFileURL(path.join(st,'src','character-card-parser.js')).href);
    const { projectSummaryCard } = await import('../extras/cl-helper/fingerprint-algorithms.js');
    fs.mkdirSync(path.join(data,'characters'),{recursive:true});
    const files = path.join(data,'user','files');
    const baseline = fs.readdirSync(path.join(data,'characters')).filter(avatar => !avatar.startsWith('cleanup-scale-')).length;
    const syntheticStart = performance.now();
    for (let i=0;i<n;i++) {
        const avatar = 'cleanup-scale-' + i + '.png';
        const card = {spec:'chara_card_v2',spec_version:'2.0',name:'Fixture '+i,data:{
            name:'Fixture '+i,description:i%16 ? 'The archivist negotiates a difficult trade at bridge '+i : '',
            first_mes:i%16 ? 'A sealed receipt must be delivered to river marker '+i : '',
        }};
        const target = path.join(data,'characters',avatar);
        if (!fs.existsSync(target)) {
            fs.writeFileSync(target,write(png,JSON.stringify(card)),{flag:'wx'});
            if (i%20 === 0) fs.writeFileSync(path.join(files,'_cl_summary_'+digest(avatar)+'.json'),JSON.stringify({
                version:1,records:[{id:avatar,formatVersion:1,promptVersion:1,language:'en',
                    hash:digest(JSON.stringify(projectSummaryCard(card))),passport:{summary:premise,concept:premise,plot:'Delivery through the gate at crossing '+i}}],
            }),{flag:'wx'});
        }
    }
    const generatedMs = performance.now()-syntheticStart;
    const firstAt=performance.now(), {page,errors} = await openPage(ctx);
    if (galleryOnly) {
        const ready=()=>page.waitForFunction(count=>window.clLibraryReady && window.getAllCharacters().length===count &&
            document.querySelector('#characterGrid .char-card'), baseline+n, wait);
        await ready();
        const startupMs=performance.now()-firstAt;
        const repeatAt=performance.now();
        await page.reload(wait);
        await ready();
        const repeatMs=performance.now()-repeatAt;
        assert.deepEqual(errors,[]);
        console.log(JSON.stringify({n,startupMs,repeatMs}));
        await ctx.close();
        return;
    }
    const dialog = await openReview(page,false);
    const cdp = await ctx.newCDPSession(page);
    const heap = async () => (await cdp.send('Runtime.getHeapUsage')).usedSize;
    await page.evaluate(() => {
        window.cleanupLongTasks = [];
        new PerformanceObserver(list => cleanupLongTasks.push(...list.getEntries().map(item => item.duration)))
            .observe({type:'longtask',buffered:false});
    });
    const before = await heap();
    let peak = before;
    const sampler = setInterval(() => { void heap().then(value => { peak = Math.max(peak,value); }).catch(() => {}); },100);
    const started = performance.now();
    try { await scan(dialog); } finally { clearInterval(sampler); }
    const scanMs = performance.now()-started;
    const stats = await dialog.locator(field('stats')).innerText();
    assert.ok(stats.startsWith('Cards ' + (n + baseline).toLocaleString('en') + ' ·'), stats);
    const filterMs = await dialog.evaluate(dialog => {
        const threshold = dialog.querySelector('[data-cleanup="threshold"]');
        const started = performance.now();
        threshold.value = '0';
        threshold.dispatchEvent(new Event('input',{bubbles:true}));
        return performance.now()-started;
    });
    assert.equal(await dialog.locator('.lc-row').count(),40);
    const warmStarted = performance.now();
    await scan(dialog);
    const warmMs = performance.now()-warmStarted;
    const longTasks = await page.evaluate(() => cleanupLongTasks);
    const queue = await page.evaluate(async n => {
        const prefix = window.location.pathname.replace(/app\/library\.html$/, 'modules/');
        const { createSummaryQueueStore } = await import(prefix+'smart-summary-queue-store.js');
        const { createSummaryQueue } = await import(prefix+'smart-summary-queue.js');
        const scope = n.toString(16).padStart(64,'0');
        const renderGaps = [];
        let last = performance.now();
        const timer = setInterval(() => {
            const now = performance.now();
            renderGaps.push(now-last);
            last = now;
        },16);
        const first = await createSummaryQueueStore(scope);
        const ids = Array.from({length:n},(_,i)=>({id:'Synthetic '+i+'.png',state:'pending'}));
        const start = performance.now();
        await first.change(doc => Object.assign(doc,{
            id:'synthetic', state:'running',items:ids,requests:1,reservedCost:0.02,reservedTokens:100,
        }));
        await first.change(doc => { doc.items[0].state='sending'; },0);
        const seedMs = performance.now()-start;
        first.close();
        const restart = performance.now();
        const store = await createSummaryQueueStore(scope);
        await store.read();
        let calls = 0;
        const queueStore = {read:store.read,change:async (edit,index) => (await store.change(edit,index)).result};
        const executor = createSummaryQueue({store:queueStore,loadCard:async id => id,prepare:async () => ({cost:0.02,tokens:100}),
            send:async () => { calls++; return { usage:{cost:0.02,input:80,output:20} }; },
            limits:{requests:33,cost:0.66000000001},parallel:4,
            onChange:()=>{}});
        await executor.recover();
        const recoverMs = performance.now()-restart;
        const runStart = performance.now();
        await executor.run();
        const sampleMs = performance.now()-runStart;
        const result = await store.read();
        store.close();
        clearInterval(timer);
        return { seedMs,recoverMs,sampleMs,calls,uncertain:result.items[0].state,
            pending:result.items.filter(item=>item.state==='pending').length,requests:result.requests,pause:result.pauseReason,
            maxTimerGap:Math.max(0,...renderGaps) };
    },n);
    assert.equal(queue.uncertain,'uncertain');
    assert.equal(queue.calls,32);
    assert.equal(queue.requests,33);
    assert.equal(queue.pending,n-33);
    assert.equal(queue.pause,'budget');
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({n,generatedMs, scanMs,warmMs,filterMs,
        rendererHeapMiB:{before:before/1048576,peak:peak/1048576},
        longTasks:{count:longTasks.length,max:Math.max(0,...longTasks)},queue}));
    await ctx.close();
}

async function restartQueues() {
    const profileRoot = path.resolve(here);
    const profile = fs.mkdtempSync(path.join(profileRoot,'cleanup-queue-browser-'));
    const configs = [1000,10000,50000];
    let chromium;
    async function open() {
        chromium = await browser.browserType().launchPersistentContext(profile, {
            channel:'chrome', headless:true,
            args:['--disable-background-networking','--disable-component-update','--no-proxy-server',
                '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
        });
        await chromium.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
        const page = chromium.pages()[0];
        await page.goto(base+'/csrf-token');
        return page;
    }
    const prefix = app.replace(/app\/library\.html$/,'modules/');
    try {
        const first = await open();
        const created = await first.evaluate(async ({ prefix, configs }) => {
            const { createSummaryQueueStore } = await import(prefix+'smart-summary-queue-store.js');
            const results = [];
            for (const n of configs) {
                const t = performance.now();
                const store = await createSummaryQueueStore(n.toString(16).padStart(64,'0'));
                const items = Array.from({length:n}, (_,i) => ({id:'Fixture-'+i+'.png',state:i === 0 ? 'sending' : 'pending'}));
                let gap = 0, last = performance.now();
                const timer = setInterval(() => { const now = performance.now(); gap = Math.max(gap,now-last); last = now; },16);
                await store.change(doc => Object.assign(doc,{
                    id:'interrupted',state:'running',items,requests:1,reservedCost:0.02,reservedTokens:100,
                }));
                clearInterval(timer);
                store.close();
                results.push({ n, createMs:performance.now()-t, createTimerGap:gap });
            }
            return results;
        }, { prefix, configs });
        await chromium.close();
        chromium = null;
        const second = await open();
        const recovered = await second.evaluate(async ({ prefix, configs }) => {
            const { createSummaryQueueStore } = await import(prefix+'smart-summary-queue-store.js');
            const { createSummaryQueue } = await import(prefix+'smart-summary-queue.js');
            const results = [];
            for (const n of configs) {
                const t = performance.now();
                const store = await createSummaryQueueStore(n.toString(16).padStart(64,'0'));
                const snapshot = await store.read();
                const queueStore = {read:store.read,change:async (edit,index) => (await store.change(edit,index)).result};
                let replays = 0, sends = 0;
                const queue = createSummaryQueue({store:queueStore,loadCard:async id => id,
                    prepare:async () => ({cost:0.02,tokens:100}),parallel:4,limits:{requests:3,cost:0.06},
                    send:async (_,item) => { if (item.id === 'Fixture-0.png') replays++; sends++; return {}; }});
                await queue.recover();
                const recoverMs = performance.now()-t;
                await queue.run();
                const final = await store.read();
                store.close();
                results.push({ n, oldState:snapshot.items[0].state, oldItems:snapshot.items.length,
                    recoverMs,replays,sends,requests:final.requests,state:final.items[0].state,reservedCost:final.reservedCost });
            }
            return results;
        },{ prefix, configs });
        for (const [i,row] of recovered.entries()) {
            assert.equal(row.oldItems,row.n);
            assert.equal(row.oldState,'sending');
            assert.equal(row.state,'uncertain');
            assert.equal(row.replays,0);
            assert.equal(row.sends,2);
            assert.equal(row.requests,3);
            assert.equal(row.reservedCost,0.06);
            console.log(JSON.stringify({processRestart:'pass',...created[i],...row}));
        }
    } finally {
        await chromium?.close();
        const resolved = fs.realpathSync(profile);
        const root = fs.realpathSync(profileRoot) + path.sep;
        if (resolved.toLowerCase().startsWith(root.toLowerCase()) && path.basename(resolved).startsWith('cleanup-queue-browser-')) {
            fs.rmSync(resolved,{recursive:true,force:true,maxRetries:3,retryDelay:100});
        }
    }
}

(async () => {
    const preload = process.argv.includes('--cached-host') ? path.join(__dirname,'cleanup-stand-preload.cjs') : undefined;
    const comparison=galleryOnly && process.env.CL_GALLERY_BASELINE ? path.resolve(process.env.CL_GALLERY_BASELINE) : null;
    const source=comparison ? {extensionSource:comparison,helperSource:path.join(comparison,'extras','cl-helper')} : {};
    stop = await start('new',preload,source);
    try {
        browser = await launch();
        const restart = process.argv.includes('--queue-restart');
        if (!sizes.length && !restart || process.argv.includes('--lifecycle')) await testLifecycle();
        for (const n of sizes) await scale(n);
        if (restart) await restartQueues();
    } finally { await browser?.close(); await stop(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
