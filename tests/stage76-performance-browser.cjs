
const { start, context, library, launch, path, here, assert, fs, until } = require('./stand74.cjs');
let stop, browser;

async function main() {
    stop = await start();
    browser = await launch();
    const { context: c } = await context(browser);
    const page = await library(c);
    await page.waitForFunction(() => window.clLibraryReady && window.openPersonalDiscovery);
    const cdp = await c.newCDPSession(page);
    const heap = async () => (await cdp.send('Runtime.getHeapUsage')).usedSize / (1024 * 1024);
    await page.route('**/api/settings/get', route => route.fulfill({ json: {
        settings: { preset_settings_openai: 'Measured fixture' },
        openai_setting_names: ['Measured fixture'],
        openai_settings: [{ chat_completion_source: 'openai', openai_model: 'synthetic' }],
    } }));
    const payloads = [];
    await page.route('**/api/backends/chat-completions/generate', route => {
        payloads.push(Buffer.byteLength(route.request().postData()));
        return route.fulfill({ json: { content: '[{"index":1,"reason":"Synthetic match"}]' } });
    });
    const results = [];
    for (const size of [1000, 10000]) {
        await page.evaluate(size => {
            const records = Array.from({ length: size }, (_, i) => {
                const topic = i % 18 === 0 ? 'lighthouse' : i % 13 === 0 ? 'trail' : 'orchard';
                const name = 'Synthetic ' + topic + ' ' + i;
                const creator = 'Author ' + (i % 130);
                return {
                    avatar: 'measure-' + i + '.png', name, tags: [topic, 'collection ' + (i % 295)], creator,
                    _lowerTagline: topic + ' with fog and harbor maps at night',
                    _recommendationDescription: 'A guide to the ' + topic + ' and its history. Original fixture prepared for measurement.',
                    data: { name, creator, extensions: { cl: { tagline: 'A story about a ' + topic } } },
                };
            });
            window.getAllCharacters = () => records;
        }, size);
        const before = await heap();
        const metrics = await page.evaluate(async () => {
            const { indexLibraryForRecommendations } = await import('../modules/recommendation-metadata.js');
            const { sampleForQuery } = await import('../modules/recommendation-ranking.js');
            const cards = window.getAllCharacters();
            let previous = performance.now();
            let biggestGap = 0;
            const interval = setInterval(() => {
                const now = performance.now();
                biggestGap = Math.max(biggestGap, now - previous);
                previous = now;
            }, 5);
            try {
                const start = performance.now();
                const cold = await indexLibraryForRecommendations(cards);
                await sampleForQuery(cold, 'lighthouse fog harbor maps', 100, 'relevance');
                const middle = performance.now();
                const warm = await indexLibraryForRecommendations(cards);
                await sampleForQuery(warm, 'trail fog harbor', 100, 'hybrid');
                return { coldMs: middle - start, warmMs: performance.now() - middle, longestTimerGapMs: biggestGap };
            } finally {
                clearInterval(interval);
            }
        });
        const after = await heap();
        const visible = page.locator('#clPersonalDiscovery');
        await page.evaluate(() => window.openPersonalDiscovery('lighthouse fog'));
        await visible.getByRole('heading', { name: 'Local search results' }).waitFor();
        const ui = await page.evaluate(async () => {
            const modal = document.getElementById('clPersonalDiscovery');
            const search = modal.querySelector('[data-role=search]');
            const status = modal.querySelector('[data-role=status]');
            const cancel = modal.querySelector('[data-action=cancel]');
            const shelves = modal.querySelector('[data-role=shelves]');
            const input = search.querySelector('[name=query]');
            input.value = 'trail';
            const start = performance.now();
            const ranked = new Promise(resolve => {
                const observer = new MutationObserver(() => {
                    if (!cancel.hidden) return;
                    observer.disconnect();
                    resolve(performance.now() - start);
                });
                observer.observe(cancel, { attributes: true });
            });
            search.requestSubmit();
            const renderMs = await ranked;
            const previous = shelves.textContent;
            input.value = 'orchard';
            search.requestSubmit();
            const cancelStart = performance.now();
            cancel.click();
            await new Promise(resolve => requestAnimationFrame(() => resolve()));
            return {
                renderMs, cancelActionToFrameMs: performance.now() - cancelStart,
                cancelled: status.textContent === 'Ranking cancelled.',
                previousResults: shelves.textContent === previous,
            };
        });
        assert.ok(ui.cancelled && ui.previousResults);
        const seen = payloads.length;
        await visible.getByRole('button', { name: 'AI Recommender' }).click();
        await page.locator('#recommenderSubmitBtn:not([disabled])').waitFor();
        const settings = page.locator('#recommenderSettingsPanel');
        if (!await settings.isVisible()) await page.locator('#recommenderSettingsToggle').click();
        await page.locator('#recommenderSampling').selectOption('relevance');
        await page.locator('#recommenderPrompt').fill('lighthouse fog harbor maps');
        const aiStart = performance.now();
        await page.locator('#recommenderSubmitBtn').click();
        const review = page.locator('#recommenderReview');
        await review.waitFor();
        const reviewToVisibleMs = performance.now() - aiStart;
        assert.equal(payloads.length, seen);
        const estimate = await review.locator('[data-review=tokens]').textContent();
        assert.equal(await review.locator('[data-review=count]').textContent(), '100');
        await review.getByRole('button', { name: 'Send AI request' }).click();
        await until(() => payloads.length > seen);
        await page.locator('.recommender-result-card').waitFor();
        await page.locator('#recommenderCloseBtn').click();
        await page.locator('#clConfirmConfirmBtn').click();
        await page.locator('#recommenderModal').waitFor({ state: 'hidden' });
        results.push({ size, ...metrics, ...ui, heapBeforeMiB: before, heapAfterMiB: after,
            reviewToVisibleMs, requestBytes: payloads[seen], estimate });
    }
    const output = JSON.stringify(results, null, 2);
    fs.writeFileSync(path.join(here, '76-performance.json'), output + '\n');
    console.log(output);
    await c.close();
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
    if (browser) await browser.close();
    if (stop) await stop();
});
