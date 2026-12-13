const { start, context, library, launch, st, fs, path, here, assert, png } = require('./stand74.cjs');
const { pathToFileURL } = require('node:url');
const { performance } = require('node:perf_hooks');

const wait = { timeout:180000 };
const modes = {
    legacy:{ menu:'libraryQualityBtn', scan:'lqScan', cancel:'lqCancel', progress:'lqProgress', close:'lqClose', list:'#lqIssues .lq-row' },
    modern:{ menu:'checkDuplicatesBtn', scan:'dmScan', cancel:'dmCancel', progress:'dmProgress', close:'dmClose', list:'#dmList article' },
};

async function seedInBrowser(page) {
    const { write } = await import(pathToFileURL(path.join(st,'src','character-card-parser.js')).href);
    const bytes = Array.from({ length:100 }, (_, group) => {
        const name = 'Synthetic family ' + group;
        const data = { name, description:'The synthetic lighthouse caretaker checks lanterns and keeps weather log ' + group,
            first_mes:'Look out for the wet steps outside the observatory.', tags:['fixture'] };
        return Buffer.from(write(png,JSON.stringify({name,spec:'chara_card_v2',spec_version:'2.0',data}))).toString('base64');
    });
    await page.evaluate(payload => {
        const data = payload.map(text => Uint8Array.from(atob(text), code => code.charCodeAt(0)));
        const original = window.fetch;
        window.fetch = (input, options) => {
            const url = new URL(input instanceof Request ? input.url : input, location.href);
            const match = /^\/characters\/browser-bench-(\d+)\.png$/.exec(url.pathname);
            if (url.origin === location.origin && match) {
                if (options?.signal?.aborted) return Promise.reject(options.signal.reason);
                return Promise.resolve(new Response(data[Number(match[1]) % data.length], {
                    headers:{'Content-Type':'image/png'},
                }));
            }
            if (url.origin === location.origin && url.pathname === '/api/files/verify') {
                const { urls } = JSON.parse(options.body);
                return Promise.resolve(Response.json(Object.fromEntries(urls.map(value => [value,false]))));
            }
            return original(input, options);
        };
        window.clPerfSetSize = size => {
            const chars = Array.from({length:size}, (_, i) => ({
                avatar:'browser-bench-' + i + '.png', name:'Synthetic family ' + i % data.length,
            }));
            window.getAllCharacters = () => chars;
        };
        window.clPerfStart = () => {
            const gaps = [];
            let last = performance.now();
            const timer = setInterval(() => {
                const now = performance.now();
                gaps.push(now - last);
                last = now;
            }, 16);
            window.clPerfStop = () => {
                clearInterval(timer);
                gaps.push(performance.now() - last);
                gaps.sort((a,b) => a-b);
                return {
                    maxFrameGapMs:Math.round(gaps.at(-1)),
                    p95FrameGapMs:Math.round(gaps[Math.floor((gaps.length-1)*0.95)]),
                    browserHeapMiB:Math.round((performance.memory?.usedJSHeapSize || 0) / 1048576),
                };
            };
        };
    },bytes);
}

async function timeScan(page, mode) {
    const button = page.locator('#' + mode.scan);
    await page.evaluate(() => window.clPerfStart());
    const began = performance.now();
    await button.click();
    await page.locator('#' + mode.progress).getByText(/Scan complete/).waitFor(wait);
    await page.waitForFunction(id => !document.getElementById(id).disabled, mode.scan, wait);
    const duration = Math.round(performance.now() - began);
    return { durationMs:duration, renderedRows:await page.locator(mode.list).count(), ...(await page.evaluate(() => window.clPerfStop())) };
}

async function timeCancel(page, mode) {
    return page.evaluate(({ scan, cancel, progress }) => new Promise((resolve, reject) => {
        document.getElementById(scan).click();
        const began = performance.now();
        const control = document.getElementById(cancel);
        const status = document.getElementById(progress);
        const timeout = setTimeout(() => { observer.disconnect(); reject(new Error('Cancellation timed out')); }, 8000);
        const observer = new MutationObserver(() => {
            if (/cancelled/i.test(status.textContent)) {
                clearTimeout(timeout);
                observer.disconnect();
                resolve(Math.round(performance.now()-began));
            }
        });
        observer.observe(status,{subtree:true,childList:true});
        setTimeout(() => { control.click(); }, 16);
    }),mode);
}

(async () => {
    const stop = await start();
    let browser;
    try {
        browser = await launch();
        const { context:client } = await context(browser);
        const page = await library(client);
        await page.waitForLoadState('networkidle');
        await seedInBrowser(page);
        const results = [];
        for (const size of [1000,10000,50000]) for (const [name, mode] of Object.entries(modes)) {
            await page.evaluate(size => window.clPerfSetSize(size),size);
            await page.locator('#moreOptionsBtn').click();
            await page.locator('#'+mode.menu).click();
            const first = await timeScan(page,mode);
            const repeat = await timeScan(page,mode);
            assert.ok(first.renderedRows <= (name === 'modern' ? 24 : 40),JSON.stringify(first));
            const cancelMs = await timeCancel(page,mode);
            const result = { size, method:name, first, repeat, cancelMs };
            results.push(result);
            console.log(JSON.stringify(result));
            await page.locator('#'+mode.close).click();
        }
        fs.writeFileSync(path.join(here,'79-browser-performance.json'),JSON.stringify(results,null,2));
    } finally {
        await browser?.close();
        await stop();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
