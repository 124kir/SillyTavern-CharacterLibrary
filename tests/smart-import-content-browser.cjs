const { start, context, library, launch, seed, assert } = require('./stand74.cjs');

const description = 'The synthetic cartographer maintains a lantern beside the northern harbor and records each unusual storm in a weathered observation journal.';
const online = { provider:'botbooru', fields:{ name:'Same name, different content', creator:'Fixture Author', description },
    link:{ id:'101', fullPath:'101' } };

(async () => {
    let stop, browser;
    try {
        stop = await start();
        browser = await launch();
        const { context:client, requests } = await context(browser);
        const match = await seed(client, 'Unrelated local name', {}, { description });
        const namesake = await seed(client, online.fields.name, {}, {
            description:'A completely different synthetic definition with a distinct background and details.',
        });
        const page = await library(client);
        await page.waitForFunction(() => window.clLibraryReady, null, { timeout:30000 });
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));

        async function search(card) {
            return page.evaluate(async input => {
                const { findImportCandidates } = await import('../modules/providers/smart-import-content.js');
                const found = await findImportCandidates(input, { fullContent:true });
                return found?.map(item => ({ avatar:item.char.avatar, reason:item.matchReason, exact:item.exactSource, indexed:item.indexedFields })) ?? null;
            }, card);
        }
        const found = await search(online);
        assert.ok(found.some(item => item.avatar === match && /description/i.test(item.reason)), JSON.stringify(found));
        assert.equal(found.length, 1);
        assert.ok(!found.some(item => item.avatar === namesake));

        let release;
        const waiting = new Promise(resolve => { release = resolve; });
        const delay = async route => { await waiting; await route.continue().catch(() => {}); };
        await page.route('**/characters/**', delay);
        const cancelled = search(online);
        await page.locator('dialog.cl-content-scan[open]').waitFor({ timeout:30000 });
        await page.locator('dialog.cl-content-scan button').click();
        release();
        assert.equal(await cancelled, null);
        await page.unroute('**/characters/**', delay);

        const missing = route => route.fulfill({ status:404 });
        await page.route('**/characters/**', missing);
        assert.deepEqual(await search(online), []);
        await page.getByText(/Could not read 2 local cards/).waitFor();
        await page.unroute('**/characters/**', missing);

        const fieldEvidence = await page.evaluate(async input => {
            const index = await import('../modules/library-fingerprints.js');
            const context = await index.prepareLibraryAnalysis();
            await index.loadLibraryFingerprints(context, 'review');
            const entry = { description: input.description };
            return (await index.compareIndexedPublicFields(input.avatar, [entry])).get(entry);
        }, { avatar: match, description });
        assert.deepEqual(fieldEvidence, ['description']);
        const warm = await search({ ...online, fields: { name: 'Renamed in catalog', description } });
        assert.deepEqual(warm.map(item => [item.avatar, item.indexed]), [[match, ['description']]]);
        assert.deepEqual(await search({ ...online, fields:{ name:'unknown' } }), []);
        await page.getByText(/has not provided enough card text/).waitFor();
        assert.deepEqual(errors, []);
        assert.equal(requests.length, 0);
        console.log('PASS same-author content match with different names, rejected namesake, cancellation, unreadable cards and unavailable online text');
        await client.close();
    } finally {
        await browser?.close();
        await stop?.();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
