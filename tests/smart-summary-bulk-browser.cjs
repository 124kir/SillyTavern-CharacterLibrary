const {start, context, library, launch, seed, data, fs, path, assert, base, until} = require('./stand74.cjs');
const passport = {summary:'Synthetic detective investigates a mystery.',concept:'Detective',plot:'Mystery',user_role:'Assistant',genres:['Mystery'],setting:'Town',personality:[],relationship:'',tone:'Tense',roleplay:'Investigation',tags:['Mystery']};
const russian = {summary:'Синтетический детектив исследует загадку.',concept:'Детектив',plot:'Загадка',user_role:'Помощник',
    genres:['Детектив'],setting:'Город',personality:[],relationship:'',tone:'Напряжённый',roleplay:'Расследование',tags:['Тайна']};
const completion = {choices:[{message:{content:JSON.stringify({en:passport,ru:russian})},finish_reason:'stop'}],
    usage:{prompt_tokens:100,completion_tokens:100,cost:.016}};
let stop, browser, client, page;
const panel = () => page.locator('#smartSummaryBulk');
const btn = name => panel().locator('[data-' + name + ']');
async function open() {
    await page.waitForFunction(() => window.clLibraryReady && window.getLibraryAnalysisContext?.()?.scope);
    await page.route('https://openrouter.ai/api/v1/models', route => route.fulfill({json:{data:[{id:'synthetic/bulk',pricing:{prompt:'0.000001',completion:'0.000002',request:'0'}}]}}));
    await page.route('**/api/settings/get', route => route.fulfill({json:{settings:{extension_settings:{connectionManager:{profiles:[{id:'test',name:'Synthetic',model:'synthetic/bulk',api:'openrouter',mode:'cc'}]}}}}}));
    await page.locator('#moreOptionsBtn').click();
    await page.locator('#smartSummaryBulkBtn').click();
    await panel().waitFor();
}
async function configure(budget) {
    await btn('output-cap').fill('1800');
    await btn('price-details').locator('summary').click();
    await btn('input').fill('0');
    // Reserve $0.0162 per 1800-token response so the $0.04 budget admits exactly two.
    await btn('output').fill('9');
    await btn('budget').fill(budget);
}
async function submit() {
    await btn('start').click();
    const review = page.locator('#recommenderReview[open]');
    await review.waitFor();
    assert.match(await review.innerText(), /synthetic\/bulk/);
    await review.locator('button[value=send]').click();
}
const waitText = text => btn('progress').getByText(text,{exact:false}).waitFor({timeout:30000});
async function readQueue() {
    return page.evaluate(async () => {
        const {createSummaryQueueStore}=await import('../modules/smart-summary-queue-store.js');
        const store=await createSummaryQueueStore(window.getLibraryAnalysisContext().scope);
        try { return await store.read(); } finally { store.close(); }
    });
}
async function restartHost() {
    await page.close();
    await stop();
    stop=await start();
    page=await library(client);
}
(async () => {
    stop = await start(); browser = await launch();
    ({context:client} = await context(browser));
    const cards=[];
    for (let i=0;i<5;i++) cards.push(await seed(client,'Bulk fixture '+i));
    const originals = cards.map(id=>fs.readFileSync(path.join(data,'characters',id)));
    page = await library(client);
    await page.route('https://openrouter.ai/api/v1/models', route => route.fulfill({json:{data:[{id:'synthetic/bulk',pricing:{prompt:'0.000001',completion:'0.000002',request:'0'}}]}}));
    await open();
    const stopped = await page.evaluate(async () => { const m = await import('../modules/smart-summary-bulk.js'); const e = m.requestError({code:'response-length'}, null); return {stop:e.stop, definite:e.definite}; });
    assert.deepEqual(stopped,{stop:'provider',definite:true});
    await btn('price-status').getByText('Цены из каталога OpenRouter',{exact:false}).waitFor();
    assert.equal(await btn('input').inputValue(),'1');
    assert.equal(await btn('output').inputValue(),'2');
    await configure('.04');
    let active=0, peak=0, calls=0;
    await page.route('**/api/backends/chat-completions/generate', async route => {
        calls++;
        assert.equal(route.request().postDataJSON().max_tokens, 1800);
        assert.equal(route.request().postDataJSON().reasoning_effort, 'none');
        active++;
        peak=Math.max(peak,active);
        await until(() => peak === 2);
        active--;
        await route.fulfill({json:completion});
    });
    await submit();
    await waitText('достигнут лимит бюджета');
    assert.equal(calls,2);
    assert.equal(peak,2);
    const first = await readQueue();
    assert.equal(first.items.filter(item=>item.state==='done').length,2);
    await restartHost();
    await open();
    await waitText('Готово 2 / 5');
    await btn('budget').fill('.2');
    let limited=0;
    await page.route('**/api/backends/chat-completions/generate', async route => {
        const name = JSON.parse(route.request().postDataJSON().messages[1].content).name;
        assert.ok(!first.items.filter(i=>i.state==='done').some(i=>i.id === cards[Number(name.at(-1))]));
        limited++;
        await route.fulfill({status:429,headers:{'Retry-After':'2'},body:'synthetic limit'});
    });
    await btn('resume').click();
    await waitText('лимит API');
    assert.ok(limited >= 1 && limited <= 2);
    await btn('resume').click();
    await btn('error').getByText('Retry-After',{exact:false}).waitFor();
    await until(async () => (await readQueue()).retryAfter <= Date.now());
    await page.route('**/api/plugins/cl-helper/library-storage-cas', route => /^_cl_summary_[0-9a-f]{64}\.json$/.test(route.request().postDataJSON().name)
        ? route.fulfill({status:503,body:'synthetic write failure'}) : route.continue());
    let answered=0;
    await page.route('**/api/backends/chat-completions/generate', route => { answered++; return route.fulfill({json:completion}); });
    await btn('retry').click();
    await waitText('ошибка записи');
    await until(async () => !(await readQueue()).items.some(item=>item.state==='sending'));
    assert.ok(answered >= 1);
    const uncertain = (await readQueue()).items.filter(item=>item.state==='uncertain').map(item=>item.id);
    assert.ok(uncertain.length);
    await restartHost(); await open();
    await waitText('неопределённых ' + uncertain.length);
    await page.route('**/api/backends/chat-completions/generate', async route => {
        const name = JSON.parse(route.request().postDataJSON().messages[1].content).name;
        assert.ok(!uncertain.includes(cards[Number(name.at(-1))]));
        await route.fulfill({json:completion});
    });
    await btn('resume').click();
    await waitText('Завершена');
    await btn('close').click();
    const interrupted = uncertain[0];
    await page.evaluate(avatar => {
        window.MultiSelect.enable();
        window.MultiSelect.toggle(window.getAllCharacters().find(card => card.avatar === avatar));
    }, interrupted);
    await page.locator('#moreOptionsBtn').click();
    await page.locator('#smartSummaryBulkBtn').click();
    await panel().waitFor();
    assert.equal(await btn('target').inputValue(),'selected');
    assert.match(await btn('estimate').innerText(), /^1 карточек/);
    await btn('price-status').getByText('Цены из каталога OpenRouter',{exact:false}).waitFor();
    let sending = false;
    await page.route('**/api/backends/chat-completions/generate', () => { sending = true; });
    await submit();
    await until(() => sending);
    assert.equal((await readQueue()).items[0].state,'sending');
    await restartHost(); await open();
    await waitText('неопределённых 1');
    assert.equal((await readQueue()).items[0].id,interrupted);
    let replayed = 0;
    await page.route('**/api/backends/chat-completions/generate', route => { replayed++; return route.fulfill({json:completion}); });
    await btn('resume').click();
    await waitText('Завершена');
    assert.equal(replayed,0);
    await btn('close').click();
    const missing = await seed(client,'New synthetic card without summary');
    await page.reload();
    await open();
    await btn('target').selectOption('missing');
    await btn('price-status').getByText('Цены из каталога OpenRouter',{exact:false}).waitFor();
    await btn('budget').fill('.2');
    await btn('start').click();
    const reviewMissing = page.locator('#recommenderReview[open]');
    await reviewMissing.waitFor();
    const expectedMissing = await page.evaluate(async () => {
        const {createSummaryStorage}=await import('../modules/smart-summary-storage.js');
        const api=await import('../modules/core-api.js');
        const scope=window.getLibraryAnalysisContext().scope;
        let count=0;
        for (const card of window.getAllCharacters()) if (!await (await createSummaryStorage(api,card.avatar,scope)).read()) count++;
        return count;
    });
    assert.ok(expectedMissing >= 1);
    assert.match(await reviewMissing.innerText(),new RegExp('Карточек без саммари: ' + expectedMissing));
    assert.equal(await reviewMissing.locator('[data-review=count]').innerText(),String(expectedMissing));
    await reviewMissing.locator('button[value=cancel]').click();
    await btn('close').click();
    const id = first.items.find(item=>item.state==='done').id;
    await page.evaluate(avatar=>window.openModal(window.getAllCharacters().find(card=>card.avatar===avatar)),id);
    await page.locator('#smartSummary > summary').click();
    await page.evaluate(()=>{document.documentElement.lang='en';document.dispatchEvent(new Event('cl:languagechange'));});
    await page.locator('#smartSummary [data-summary]').getByText(passport.summary).waitFor();
    for (const [index,avatar] of cards.entries()) assert.deepEqual(fs.readFileSync(path.join(data,'characters',avatar)),originals[index]);
    console.log('PASS bulk concurrency, reservation, restart, 429, write failure, no uncertain replay and saved passport');
    await client.close();
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{if(browser) await browser.close(); if(stop) await stop();});
