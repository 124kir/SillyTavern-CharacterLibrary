
const { start, context, library, launch, seed, base, st, data, fs, path, here, assert, png } = require('./stand74.cjs');
const { pathToFileURL } = require('node:url');
const { performance } = require('node:perf_hooks');

const before = process.argv.includes('--before');
const scale = process.argv.includes('--scale');
const perf = process.argv.includes('--performance');
const matrixOnly = process.argv.includes('--matrix');
const wait = { timeout: 30000 };
const cases = [
    [2560, 1440, 100, 'en'], [1920, 1080, 125, 'ru'], [1440, 900, 100, 'en'],
    [1366, 768, 80, 'ru'], [1280, 720, 150, 'en'], [1024, 768, 100, 'ru'],
    [768, 1024, 100, 'en'], [430, 850, 100, 'ru'], [390, 844, 100, 'en'], [360, 844, 100, 'ru'],
];
const records = [];
const defects = [];
const remote = path.resolve(__dirname, '../rc2-evidence/deployment-7.10.0-ps51/bundle/payload');
const pin = '7.10.0';

async function shot(page, key, selector, buttons = []) {
    const node = page.locator(selector).first();
    await node.waitFor(wait);
    await page.locator('.mobile-sheet-overlay:not(.hidden)').first().waitFor({ ...wait, state:'hidden' });
    await node.evaluate(async root => {
        await document.fonts.ready;
        await Promise.all(root.getAnimations().filter(animation => Number.isFinite(animation.effect.getComputedTiming().endTime))
            .map(animation => animation.finished.catch(() => {})));
        const portrait = Array.from(root.querySelectorAll('.dm-portrait')).find(img => {
            const rect = img.getBoundingClientRect();
            return rect.top >= 0 && rect.bottom <= innerHeight;
        });
        if (portrait) await portrait.decode().catch(() => {});
    });
    const metrics = await node.evaluate((root, controls) => {
        const rect = root.getBoundingClientRect();
        const values = controls.map(selector => {
            const item = root.querySelector(selector);
            if (!item || !item.checkVisibility({ visibilityProperty:true })) return { selector, hidden:true };
            const r = item.getBoundingClientRect();
            return { selector, width:r.width, height:r.height, left:r.left, right:r.right, top:r.top, bottom:r.bottom, disabled:item.disabled };
        });
        const touch = values.filter(value => !value.hidden);
        const overlaps = touch.flatMap((a, i) => touch.slice(i + 1).filter(b =>
            Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2
            && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2).map(b => [a.selector, b.selector]));
        return { width:innerWidth, height:innerHeight, zoom:devicePixelRatio, docOverflow:document.documentElement.scrollWidth - innerWidth,
            viewportOverflow:Math.max(0, -rect.left, rect.right - innerWidth), scrollerOverflow:root.scrollWidth - root.clientWidth, controls:values, overlaps };
    }, buttons);
    records.push({ key, ...metrics });
    if (metrics.docOverflow > 2 || metrics.viewportOverflow > 2 || metrics.scrollerOverflow > 2
            || metrics.overlaps.length || metrics.controls.some(item => item.hidden || item.width < 24 || item.height < 24)) {
        defects.push({ key, ...metrics });
    }
    await page.screenshot({ path:path.join(here, key + '.png'), animations:'disabled' });
}

async function openFromMenu(page, id, name) {
    const menu = page.locator('#moreOptionsBtn:visible, #mobileNavMoreBtn:visible').first();
    await menu.click(wait);
    const item = (await menu.getAttribute('id')) === 'moreOptionsBtn' ? page.locator('#' + id)
        : page.locator('.mobile-sheet-item').getByText(name, { exact:true });
    await item.click(wait);
    return menu;
}

async function localePage(browser, width, height, zoom, language) {
    const { context:client, requests } = await context(browser, width < 500 ? width : false,
        { viewport:{ width, height }, zoom:zoom / 100 });
    await client.addInitScript(lang => localStorage.setItem('language', lang === 'ru' ? 'ru-RU' : 'en-US'), language);
    const page = await library(client);
    const layout = await page.evaluate(() => ({ width:innerWidth, ratio:devicePixelRatio }));
    assert.ok(Math.abs(layout.width - width * 100 / zoom) < 2 && Math.abs(layout.ratio - zoom / 100) < .01, JSON.stringify(layout));
    await page.waitForFunction(lang => window.clLibraryReady && document.documentElement.lang === lang, language, wait);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    return { client, page, errors, requests };
}

async function browserMatrix(browser, avatar) {
    for (const [width, height, zoom, language] of cases) {
        const russian = language === 'ru';
        const suffix = '-' + width + '-' + zoom + '-' + language;
        const { client, page, errors } = await localePage(browser, width, height, zoom, language);
        try {
            await shot(page, 'library' + suffix, '#characterGrid');
            if (![1440, 1280, 768, 430, 390, 360].includes(width)) continue;
            const menu = await openFromMenu(page, 'myLibraryBtn', russian ? 'Моя библиотека' : 'My Library');
            await page.locator('#myLibraryOverlay [data-action=create]').waitFor(wait);
            await shot(page, 'my-library' + suffix, '#myLibraryOverlay .cl-library-modal', ['[data-action="close"]', '[data-action="create"]', '[data-action="saved"]']);
            if (!before) {
                const close = page.locator('#myLibraryOverlay [data-action=close]');
                assert.equal(await close.evaluate(element => element === document.activeElement), true);
                await page.keyboard.press('Shift+Tab');
                assert.equal(await page.locator('#myLibraryOverlay').evaluate(element => element.contains(document.activeElement)), true);
            }
            await page.keyboard.press('Escape');
            await page.locator('#myLibraryOverlay.hidden').waitFor({ ...wait, state:'attached' });
            if (!before) assert.equal(await page.evaluate(() => document.activeElement.id), await menu.getAttribute('id'), 'My Library focus ' + suffix);
            await openFromMenu(page, 'checkDuplicatesBtn', russian ? 'Менеджер дубликатов' : 'Duplicate Manager');
            await shot(page, 'duplicates-empty' + suffix, '#duplicateManagerModal .dm-body', ['#dmScan', '#dmMatches', '#dmQuarantine']);
            await page.locator('#dmScan').click(wait);
            await page.waitForFunction(() => !document.getElementById('dmScan').disabled && !document.getElementById('dmOverview').hidden, null, wait);
            const review = page.locator('#dmList button').first();
            await review.waitFor(wait);
            await shot(page, 'duplicates' + suffix, '#duplicateManagerModal .dm-body', ['#dmScan', '#dmMatches', '#dmQuarantine', '#dmList button']);
            if (!before) {
                await review.focus();
                await page.keyboard.press('Enter');
                const back = page.locator('#dmDetails .dm-toolbar').first().locator('button').first();
                await back.press('Enter');
                assert.equal(await review.evaluate(element => element === document.activeElement), true);
            }
            await page.keyboard.press('Escape');
            const card = page.locator('#characterGrid .char-card[data-avatar="' + avatar + '"]');
            if (width === 1440 && !before) {
                await card.focus();
                await page.keyboard.press('Shift+F10');
                const item = page.locator('#clContextMenu.visible [role=menuitem]').first();
                await item.waitFor(wait);
                assert.equal(await item.evaluate(element => element === document.activeElement), true);
                await page.keyboard.press('ArrowDown');
                assert.equal(await item.evaluate(element => element === document.activeElement), false);
                await shot(page, 'context-menu' + suffix, '#clContextMenu');
                await page.keyboard.press('Escape');
                assert.equal(await card.evaluate(element => element === document.activeElement), true);
                await card.press('Enter');
            } else {
                await card.click(wait);
            }
            await page.locator('#charModal:not(.hidden)').waitFor(wait);
            await page.locator('#charModal button[data-tab=edit]').click(wait);
            await shot(page, 'editor' + suffix, '#charModal .modal-glass');
            await page.keyboard.press('Escape');
            await page.locator('#charModal.hidden').waitFor({ ...wait, state:'attached' });
            await page.locator('#gallerySettingsBtn').evaluate(element => element.click());
            await shot(page, 'settings' + suffix, '#gallerySettingsModal .settings-modal-content', ['#closeSettingsModal']);
            if (!before) {
                const info = page.locator('.settings-nav-item[data-section=info]');
                await info.press('Enter');
                assert.equal(await info.getAttribute('aria-current'), 'true');
            }
            await page.keyboard.press('Escape');

            if (width === 1440 || width === 360) {
                await page.locator('#recommenderBtn').evaluate(element => element.click());
                await shot(page, 'recommender' + suffix, '#recommenderModal .cl-modal-content');
                await page.keyboard.press('Escape');

                await page.evaluate(() => window.openPersonalDiscovery());
                await shot(page, 'personalized' + suffix, '#clPersonalDiscovery .cl-personal');
                await page.keyboard.press('Escape');

                await page.locator('#libraryQualityBtn').evaluate(element => element.click());
                await page.locator('#lqScan').click(wait);
                await page.waitForFunction(() => !!document.querySelector('.lq-counter'), null, wait);
                await shot(page, 'quality' + suffix, '#libraryQualityModal .lq-body', ['#lqScan','#lqShowIssues','#lqShowInsights']);
                await page.locator('#lqShowInsights').click(wait);
                await shot(page, 'insights' + suffix, '#libraryQualityModal .lq-body');
                await page.keyboard.press('Escape');

                await page.locator('#characterGrid .char-card').first().click(wait);

                await page.locator('#charModal button[data-tab=gallery]').click(wait);
                await shot(page, 'media' + suffix, '#pane-gallery', ['#localizeMediaBtn']);
                await page.evaluate(() => window.showToast('SyntheticErrorWithoutSpaces'.repeat(13), 'error', 5000));
                await shot(page, 'toast' + suffix, '#toastContainer .toast');
                if (!before) {
                    await page.locator('#toastContainer .toast-dismiss').click(wait);
                    assert.equal(await page.locator('#toastContainer .toast').count(), 0);
                }
                await page.evaluate(() => window.openGalleryViewerWithImages(
                    [{ url:'/img/ai4.png', name:'Synthetic artwork', type:'image' }], 0, 'Synthetic gallery'));
                await shot(page, 'gallery' + suffix, '#galleryViewerModal .gv-container', ['#galleryViewerClose']);
                await page.keyboard.press('Escape');
                assert.equal(await page.locator('#charModal').isVisible(), true);
                await page.evaluate(() => void window.showConfirm({
                    title:'Synthetic confirmation', message:'FixtureWithoutSpaces'.repeat(30), danger:true,
                }));
                await shot(page, 'confirmation' + suffix, '#clConfirmOverlay .confirm-modal-content', ['#clConfirmCancelBtn','#clConfirmConfirmBtn']);
                await page.keyboard.press('Escape');
                assert.equal(await page.locator('#charModal').isVisible(), true);
                await page.keyboard.press('Escape');

                if (width === 360) {
                    const theme = await page.addStyleTag({ content:
                        ':root { color-scheme:light; --bg-primary:#f8fafc; --bg-secondary:#e7edf4; --text-primary:#1a2636;' +
                        '--text-secondary:#43556b; --cl-text-primary:#1a2636; --cl-glass-bg:#f8fafc;' +
                        '--glass-border:#7d8ba0; --accent:#075891; --accent-rgb:7,88,145; }' });
                    await openFromMenu(page, 'myLibraryBtn', 'Моя библиотека');
                    await shot(page, 'my-library-light' + suffix, '#myLibraryOverlay .cl-library-modal');
                    const colors = await page.locator('#myLibraryOverlay .cl-library-stats button span').first().evaluate(node => {
                        const rgb = value => value.match(/[\d.]+/g).slice(0, 3).map(Number);
                        const luminance = rgbValues => rgbValues.map(value => value / 255).map(value =>
                            value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
                            .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
                        const fg = luminance(rgb(getComputedStyle(node).color));
                        const bg = luminance(rgb(getComputedStyle(node.closest('button')).backgroundColor));
                        return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
                    });
                    assert.ok(colors >= 4.5, 'My Library statistic contrast ' + colors);
                    records.push({ key:'my-library-light-contrast', ratio:Number(colors.toFixed(2)) });
                    await page.keyboard.press('Escape');
                    await theme.evaluate(node => node.remove());
                }
            }
        } finally {
            assert.deepEqual(errors, [], suffix);
            await client.close();
        }
    }
}

async function catalogMatrix(browser) {
    for (const [width, language] of [[1440, 'en'], [360, 'ru']]) {
        const { client, page, errors } = await localePage(browser, width, 844, 100, language);
        try {
            await page.evaluate(async () => {
                const { setSetting } = await import(new URL('../modules/core-api.js', location.href));
                setSetting('disabledProviders', []);
            });
            await page.locator('[data-view="online"]:visible').first().click(wait);
            const ids = await page.evaluate(() => window.ProviderRegistry.getOnlineViews().map(item => item.id));
            const expected = ['botbooru', 'chartavern', 'chub', 'creator-following', 'datacat', 'discovery',
                'janitorai', 'jannyai', 'pygmalion', 'saucepan', 'wyvern'];
            if (!before) expected.push('spicychat');
            assert.deepEqual([...ids].sort(), expected.sort(), ids.join(', '));
            for (const id of ids) {
                await page.locator('#providerSelect').evaluate((select, provider) => {
                    select.value = provider;
                    select.dispatchEvent(new Event('change', { bubbles:true }));
                }, id);
                await page.locator('#onlineView [data-rendered-provider="' + id + '"]:visible').first()
                    .or(page.locator('#onlineView[data-rendered-provider="' + id + '"]:visible')).waitFor(wait);
                await shot(page, 'catalog-' + id + '-' + width + '-' + language, '#onlineView');
            }
        } finally {
            assert.deepEqual(errors, [], 'catalogs ' + language);
            await client.close();
        }
    }
}

function syntheticCard(write, index, { name = 'Specimen ' + index, definition = index, variant = 0 } = {}) {
    const description = ['archive', 'weather', 'harbor', 'station', 'entry', 'ledger'].map(word => word + definition).join(' ');
    const profile = { name, description, creator:'Synthetic audit author', creator_notes:variant ? 'Edition ' + variant : '', extensions:{} };
    return write(png, JSON.stringify({ name, spec:'chara_card_v2', spec_version:'2.0', data:profile }));
}

async function scaleDuplicates(browser) {
    const { write } = await import(pathToFileURL(path.join(st, 'src/character-card-parser.js')).href);
    fs.mkdirSync(path.join(data, 'characters'), { recursive:true });
    for (let index = 0; index < 3474; index++) {
        const pair = Math.floor(index / 2);
        const settings = index < 4 ? { name:'Exact pair ' + pair, definition:pair }
            : index < 16 ? { name:'Variant ' + index, definition:pair }
            : index < 424 ? { name:'Candidate pair ' + pair, definition:index + 5000 } : {};
        fs.writeFileSync(path.join(data, 'characters', 'audit-' + index + '.png'), syntheticCard(write, index, settings));
    }
    const { client, page, errors, requests } = await localePage(browser, 1440, 900, 100, 'en');
    try {
        await page.waitForFunction(() => window.getAllCharacters().length === 3474, null, wait);
        await openFromMenu(page, 'checkDuplicatesBtn', 'Duplicate Manager');
        const times = [];
        for (const expanded of [false, true]) {
            await page.locator('#dmSimilar').setChecked(expanded);
            const start = performance.now();
            await page.locator('#dmScan').click(wait);
            await page.locator('#dmProgress').getByText(/Scan complete/).waitFor({ timeout:180000 });
            await page.waitForFunction(() => !document.getElementById('dmScan').disabled, null, wait);
            const groups = Number((await page.locator('#dmTotals').textContent()).match(/\d+/)[0]);
            const manual = Number((await page.locator('#dmReviewProgress').textContent()).match(/(\d+) need manual review/)[1]);
            times.push({ expanded, groups, manual, ms:Math.round(performance.now() - start), rendered:await page.locator('#dmList article').count() });
            await page.waitForLoadState('networkidle');
        }
        assert.deepEqual(times.map(({ groups, manual }) => [groups, manual]), [[8, 6], [212, 210]]);
        assert.equal(times[1].rendered, 24);
        await page.locator('#dmState').selectOption('manual');
        await shot(page, 'duplicates-3474-manual', '#duplicateManagerModal .dm-body');
        if (!before) {
            const query = page.locator('#dmQuery');
            await query.fill('Candidate pair');
            await page.waitForFunction(() => document.querySelector('#dmPage').dataset.count === '204', null, wait);
            await page.locator('#dmList button').first().click(wait);
            const details = page.locator('#dmDetails');
            const next = details.getByRole('button', { name:'Next group', exact:true });
            await next.click(wait);
            const current = await details.locator('.dm-primary h4').textContent();
            await details.getByRole('combobox', { name:'Group decision' }).selectOption('keep');
            await details.getByRole('button', { name:'Preview decision' }).click(wait);
            await shot(page, 'duplicates-3474-decision', '#dmPlan');
            await page.locator('#dmPlan').getByRole('button', { name:'Apply decision' }).click(wait);
            await page.waitForFunction(previous => {
                return !document.getElementById('dmDetails').hidden && document.querySelector('#dmDetails .dm-primary h4').textContent !== previous;
            }, current, wait);
            await details.getByRole('button', { name:'Back to matches' }).click(wait);
            assert.equal(await query.inputValue(), 'Candidate pair');
            assert.equal(await page.locator('#dmState').inputValue(), 'manual');
            assert.equal(await page.locator('#dmPage').getAttribute('data-count'), '203');
        }
        assert.deepEqual(errors, []);
        assert.equal(requests.length, 0);
        fs.writeFileSync(path.join(here, 'duplicate-scale.json'), JSON.stringify(times, null, 2));
    } finally { await client.close(); }
}


async function mainPerformance(browser) {
    const results = [];
    for (const size of [3500, 10000]) {
        const { context:client, requests } = await context(browser);
        const avatars = Array.from({ length:size }, (_, index) => ({
            name:'Synthetic ' + String(index).padStart(5, '0'), avatar:'audit-grid-' + index + '.png',
            description:'Synthetic grid card', creator:'Audit Author', tags:['Fixture'], date_added:1700000000000, data:{ extensions:{} },
        }));
        await client.route('**/api/characters/all', route => route.fulfill({ json:avatars }));
        await client.route('**/characters/audit-grid-*.png', route => route.fulfill({ contentType:'image/png', body:png }));
        await client.route('**/thumbnail?*', route => route.fulfill({ contentType:'image/png', body:png }));
        await client.route('**/api/plugins/cl-helper/avatar-thumb/audit-grid-*', route => route.fulfill({ contentType:'image/png', body:png }));
        const began = performance.now();
        const page = await library(client);
        const imageRequests = new Set();
        page.on('request', req => {
            if (req.resourceType() === 'image' && req.url().includes('audit-grid-')) imageRequests.add(req.url());
        });
        await page.waitForFunction(count => window.clLibraryReady && window.getAllCharacters().length === count
            && document.querySelector('#characterGrid .char-card'), size, wait);
        const openMs = Math.round(performance.now() - began);
        const scrolling = await page.evaluate(async () => {
            const scroll = document.querySelector('.gallery-content');
            const top = scroll.scrollTop;
            const samples = [];
            let last = performance.now();
            for (let index = 0; index < 30; index++) {
                const fraction = index / 29;
                scroll.scrollTop = fraction * (scroll.scrollHeight - scroll.clientHeight);
                await new Promise(requestAnimationFrame);
                const now = performance.now();
                samples.push(now - last);
                last = now;
            }
            scroll.scrollTop = top;
            samples.sort((a, b) => a - b);
            return { frameP95:Math.round(samples[28]), dom:document.getElementsByTagName('*').length,
                cards:document.querySelectorAll('#characterGrid .char-card').length,
                heapMiB:Math.round((performance.memory?.usedJSHeapSize || 0) / 1048576) };
        });
        assert.ok(scrolling.cards > 0 && scrolling.cards < 200, JSON.stringify(scrolling));
        const started = performance.now();
        await page.locator('#searchInput').fill('Synthetic 00001', wait);
        await page.waitForFunction(() => document.querySelectorAll('#characterGrid .char-card').length === 1, null, wait);
        const filterMs = Math.round(performance.now() - started);
        assert.equal(requests.length, 0);
        const entry = { size, openMs, filterMs, imageRequests:imageRequests.size, ...scrolling };
        results.push(entry);
        await client.close();
    }
    fs.writeFileSync(path.join(here, 'main-performance.json'), JSON.stringify(results, null, 2));
    console.log(JSON.stringify(results));
}

(async () => {
    let stop, browser;
    try {
        if (before) assert.equal(JSON.parse(fs.readFileSync(path.join(remote, 'extension/manifest.json'))).version, pin);
        stop = await start('new', undefined, before ? { extensionSource:path.join(remote, 'extension'), helperSource:path.join(remote, 'helper') } : {});
        browser = await launch();
        if (perf) await mainPerformance(browser);
        else if (scale) await scaleDuplicates(browser);
        else {
            const { context:setup } = await context(browser);
            const name = 'Архивариус экспедиции Synthetic' + 'ОченьДлинноеИмя'.repeat(7);
            const avatar = await seed(setup, name, {}, { creator:'Автор'.repeat(40), tags:['СинтетическийТег'.repeat(10)], description:'A synthetic record. '.repeat(100) });
            fs.copyFileSync(path.join(data, 'characters', avatar), path.join(data, 'characters', 'visual-copy.png'));
            await setup.close();
            await browserMatrix(browser, avatar);
            if (!matrixOnly) await catalogMatrix(browser);
        }
        console.log(JSON.stringify({ chromium:browser.version(), before, checks:records.length, defects: defects.map(({key}) => key) }));
        if (!before) assert.deepEqual(defects, [], 'Visual checks found an overflow, overlap, or undersized control');
    } finally {
        fs.writeFileSync(path.join(here, 'visual-' + (scale ? 'scale' : perf ? 'performance' : 'matrix') + '.json'), JSON.stringify({ records, defects }, null, 2));
        await browser?.close();
        await stop?.();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
