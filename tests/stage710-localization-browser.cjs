const { start, context, library, launch, seed, base, data, fs, path, here, assert } = require('./stand74.cjs');

const wait = { timeout:30000 };
const en = /Scan complete/;
const ru = /Сканирование завершено/;
const fixtureName = 'Matches <synthetic> {{char}}';
const fixtureDescription = 'Close <b>fixture</b> {{user}}. The original stays in English.';
const report = path.join(here, 'localization');
const openSettings = page => page.locator('#gallerySettingsBtn').evaluate(button => button.click());
const changeLanguage = async (page, choice, settingsPage = page) => {
    await openSettings(settingsPage);
    await settingsPage.locator('#settingsLanguage').selectOption(choice, wait);
    await page.waitForFunction(locale => document.documentElement.lang === locale, choice === 'ru' ? 'ru' : 'en', wait);
    await settingsPage.locator('#gallerySettingsModal').evaluate(modal => modal.classList.remove('visible'));
};

async function post(c, endpoint, body) {
    const csrf = (await (await c.request.get(base + '/csrf-token')).json()).token;
    return c.request.post(base + endpoint, { headers:{ 'X-CSRF-Token':csrf }, data:body || {} });
}

async function login(c, handle, password = '') {
    assert.equal((await post(c, '/api/users/login', { handle, password })).status(), 200);
}

async function openDuplicateManager(page) {
    await page.locator('#checkDuplicatesBtn').evaluate(button => button.click());
    await page.locator('#duplicateManagerModal.visible').waitFor(wait);
    await page.waitForFunction(() => !document.querySelector('#dmScan').disabled, null, wait);
}

async function openFinder(page) {
    await page.waitForFunction(() => window.clLibraryReady && window.ProviderRegistry?.getOnlineViews().some(view => view.id === 'discovery'), null, wait);
    await page.locator('#discoveryBtn').evaluate(button => button.click());
    if (!await page.locator('#characterFinder').isVisible()) await page.locator('[data-finder-toggle]').click(wait);
    await page.locator('#characterFinder').waitFor(wait);
    await page.waitForFunction(() => !document.querySelector('#characterFinder select[name=model]').disabled, null, wait);
}

async function openSmartImport(page, avatar) {
    await page.evaluate(async ({ avatar }) => {
        const { reviewSmartImport } = await import(new URL('../modules/providers/smart-import.js', location.href));
        const char = window.getAllCharacters().find(item => item.avatar === avatar);
        void reviewSmartImport({
            provider:'spicychat', fields:{ name:char.name, description:'Online fixture description' },
            link:{ id:'fixture-remote' }, avatarUrl:'/img/ai4.png',
        }, [{ char, exactSource:false }], { preview:true });
    }, { avatar });
    await page.locator('#preImportDuplicateModal[open]').waitFor(wait);
    await page.waitForFunction(() => !Array.from(document.querySelectorAll('.cl-smart-import [role=status]')).some(node => /(?:Reading|Чтение)/.test(node.textContent)), null, wait);
}

async function checkLegacyScreens(page, language) {
    const russian = language === 'ru';
    await page.waitForFunction(() => window.clLibraryReady && window.openLorebookManager && window.openCharacterCreator, null, wait);
    await page.evaluate(() => window.openLorebookManager());
    const lorebooks = page.locator('#lorebookModal');
    await lorebooks.waitFor(wait);
    assert.equal((await lorebooks.locator('.lb-header h2').textContent()).trim(), russian ? 'Лорбуки' : 'Lorebooks');
    assert.equal(await page.locator('#lbWorldSearch').getAttribute('placeholder'), russian
        ? 'Найти лорбуки или персонажей…' : 'Search lorebooks or characters...');
    await lorebooks.locator('[data-world="Synthetic localization book"]').click(wait);
    await lorebooks.locator('.lb-entry-head').click(wait);
    const position = lorebooks.locator('select[data-field="position"]');
    assert.equal(await position.inputValue(), '0');
    assert.equal(await position.locator('option:checked').textContent(), russian ? 'Перед определением персонажа' : 'Before Character Defs');
    assert.equal(await lorebooks.locator('textarea[data-field="content"]').inputValue(), 'Original synthetic lore content');
    await page.screenshot({ path:path.join(report, 'lorebooks-' + language + '-desktop.png'), animations:'disabled' });
    await page.locator('#lbCloseBtn').click(wait);
    await page.evaluate(() => window.openCharacterCreator());
    await page.locator('#creatorModal').waitFor(wait);
    await page.waitForFunction(russian => document.getElementById('creatorDescription').placeholder.startsWith(
        russian ? 'Опишите внешность' : 'Who is this character?'), russian, wait);
    assert.equal(await page.locator('#creatorTagsContainer').evaluate(el => getComputedStyle(el, '::before').content),
        russian ? '"Тегов нет"' : '"No tags"');
    await page.locator('#creatorCreateBtn').click(wait);
    const creatorError = page.locator('.toast-message').getByText(russian ? 'Требуется имя персонажа' : 'Character name is required', { exact:true });
    await creatorError.waitFor(wait);
    await page.screenshot({ path:path.join(report, 'creator-' + language + '-validation-desktop.png'), animations:'disabled' });
    await page.locator('#creatorClose').click(wait);
    await page.locator('#myLibraryBtn').evaluate(button => button.click());
    const myLibrary = page.locator('#myLibraryOverlay');
    await myLibrary.locator('[data-action="create"]').click(wait);
    const title = myLibrary.locator('.cl-library-form h3');
    assert.equal(await title.innerText(), russian ? 'Новая динамическая коллекция' : 'New dynamic collection');
    const field = myLibrary.locator('[data-rule="field"]');
    assert.equal(await field.inputValue(), 'name');
    if (russian) assert.equal(await field.locator('option:checked').textContent(), 'Имя');
    await myLibrary.locator('[data-action="save"]').click(wait);
    const collectionError = page.locator('.toast-message').getByText(russian ? 'Введите название коллекции' : 'Enter a collection name', { exact:true });
    await collectionError.waitFor(wait);
    await myLibrary.locator('[data-action="close"]').click(wait);
    await creatorError.waitFor({ ...wait, state:'hidden' });
    await collectionError.waitFor({ ...wait, state:'hidden' });
}

async function screenshot(page, name, selector) {
    const overflow = await page.locator(selector).evaluate(element => ({
        extra:element.scrollWidth - element.clientWidth, view:window.innerWidth, width:element.getBoundingClientRect().width,
    }));
    assert.ok(overflow.extra <= 2 && overflow.width <= overflow.view + 2, JSON.stringify({ name, ...overflow }));
    await page.screenshot({ path:path.join(report, name + '.png'), animations:'disabled' });
}

(async () => {
    let stop, browser;
    try {
        fs.mkdirSync(report, { recursive:true });
        stop = await start('new', undefined, { accounts:true });
        browser = await launch();
        const { context:c } = await context(browser);
        await c.addInitScript(() => { if (!localStorage.getItem('language')) localStorage.setItem('language', 'en-US'); });
        await login(c, 'default-user');
        const second = { handle:'localization-b', name:'Synthetic B', password:'fixture-localization-B' };
        assert.equal((await post(c, '/api/users/create', second)).status(), 200);
        const extension = path.join('extensions', 'CharacterLibrary');
        fs.cpSync(path.join(data, extension), path.join(data, '..', second.handle, extension), { recursive:true });
        assert.equal((await post(c, '/api/worldinfo/edit', {
            name:'Synthetic localization book',
            data:{ entries:{ 0:{ uid:0, comment:'Synthetic entry', content:'Original synthetic lore content', key:['fixture'], position:0 } } },
        })).status(), 200);
        const avatar = await seed(c, fixtureName, {}, { description:fixtureDescription });
        const pngPath = path.join(data, 'characters', avatar);
        const bytes = fs.readFileSync(pngPath);
        const page = await library(c);
        const pageErrors = [];
        page.on('pageerror', error => pageErrors.push(error.message));
        await page.waitForFunction(() => !document.querySelector('#settingsLanguage').disabled, null, wait);
        const settingsPage = await library(c);
        const optionLabel = '<img src="/missing-synthetic.png"> Close';
        const optionResult = await page.evaluate(label => {
            const control = document.body.appendChild(document.createElement('select'));
            control.append(new Option(label, 'fixture-option'));
            window.initCustomSelect(control);
            const menu = control._customSelect.menu;
            const result = { text:menu.textContent, images:menu.querySelectorAll('img').length, value:control.value };
            menu.remove();
            control._customSelect.container.remove();
            control.remove();
            return result;
        }, optionLabel);
        assert.deepEqual(optionResult, { text:optionLabel, images:0, value:'fixture-option' });
        assert.equal(await page.locator('#settingsLanguage').inputValue(), 'auto');
        await page.waitForFunction(() => window.getAllCharacters().length === 1, null, wait);
        await page.locator('#searchInput').fill('Matches', wait);
        const sort = await page.locator('#sortSelect').inputValue();
        await checkLegacyScreens(page, 'en');

        await openDuplicateManager(page);
        await page.locator('#dmScan').click(wait);
        await page.locator('#dmProgress').getByText(en).waitFor(wait);
        await page.locator('#dmQuery').fill('Matches');
        await screenshot(page, 'duplicate-en-desktop', '#duplicateManagerModal .dm-body');
        await changeLanguage(page, 'ru', settingsPage);
        await page.locator('#dmProgress').getByText(ru).waitFor(wait);
        assert.equal(await page.locator('#dmQuery').inputValue(), 'Matches');
        assert.equal(await page.locator('#searchInput').inputValue(), 'Matches');
        assert.equal(await page.locator('#sortSelect').inputValue(), sort);
        assert.equal(await page.evaluate(() => localStorage.getItem('language')), 'en-US');
        assert.equal(await page.locator('#dmTitle').innerText(), 'Менеджер дубликатов');
        await screenshot(page, 'duplicate-ru-desktop', '#duplicateManagerModal .dm-body');
        await page.locator('#dmClose').click(wait);
        await checkLegacyScreens(page, 'ru');

        await openFinder(page);
        await page.locator('#finderQuery').fill(fixtureName);
        assert.equal(await page.locator('#characterFinder select[name=depth]').inputValue(), 'Balanced');
        await screenshot(page, 'finder-ru-desktop', '#characterFinder');
        await changeLanguage(page, 'en', settingsPage);
        assert.equal(await page.locator('#finderQuery').inputValue(), fixtureName);
        assert.equal(await page.locator('#characterFinder select[name=depth]').inputValue(), 'Balanced');
        assert.equal(await page.locator('#characterFinder .cl-finder-sources label span').innerText(), '(experimental)');
        const selectedProvider = page.locator('#providerSelect');
        assert.equal(await selectedProvider.inputValue(), 'discovery');
        await page.waitForFunction(() => document.getElementById('providerSelect')
            ?._customSelect?.trigger.textContent.trim() === 'Universal Discovery', null, wait);
        const queue = page.locator('#discoveryImportQueue');
        await queue.getByRole('button', { name:'Start queue', exact:true }).waitFor(wait);
        assert.equal(await page.locator('.cl-discovery-compare-bar').innerText(), 'Compare two cards from different catalogs.');
        await screenshot(page, 'finder-en-desktop', '#characterFinder');
        await changeLanguage(page, 'ru', settingsPage);
        await page.keyboard.press('Escape');

        await openSmartImport(page, avatar);
        assert.match(await page.locator('.cl-smart-identity strong').first().innerText(), /Matches/);
        assert.equal(await page.locator('.cl-smart-side h3').last().innerText(), 'Из каталога');
        await screenshot(page, 'smart-import-ru-desktop', '#preImportDuplicateModal');
        await page.locator('#preImportSkipBtn').click(wait);
        await changeLanguage(page, 'en', settingsPage);
        await openSmartImport(page, avatar);
        await screenshot(page, 'smart-import-en-desktop', '#preImportDuplicateModal');
        await page.locator('#preImportSkipBtn').click(wait);
        await changeLanguage(page, 'ru', settingsPage);
        await page.reload();
        await page.waitForFunction(() => window.clLibraryReady && window.getAllCharacters?.().length === 1, null, wait);
        await page.waitForFunction(() => document.getElementById('settingsLanguage').value === 'ru', null, wait);
        assert.equal(await page.locator('html').getAttribute('lang'), 'ru');
        assert.deepEqual(fs.readFileSync(pngPath), bytes);
        assert.deepEqual(pageErrors, []);

        for (const width of [360, 390]) {
            await page.setViewportSize({ width, height:844 });
            await openDuplicateManager(page);
            await screenshot(page, 'duplicate-ru-' + width, '#duplicateManagerModal .dm-body');
            await page.locator('#dmClose').click(wait);
            await openFinder(page);
            await screenshot(page, 'finder-ru-' + width, '#characterFinder');
            await page.keyboard.press('Escape');
            await openSmartImport(page, avatar);
            await screenshot(page, 'smart-import-ru-' + width, '#preImportDuplicateModal');
            await page.locator('#preImportSkipBtn').click(wait);
            await changeLanguage(page, 'en', settingsPage);
            await openDuplicateManager(page);
            await screenshot(page, 'duplicate-en-' + width, '#duplicateManagerModal .dm-body');
            await page.locator('#dmClose').click(wait);
            await openFinder(page);
            await screenshot(page, 'finder-en-' + width, '#characterFinder');
            await page.keyboard.press('Escape');
            await openSmartImport(page, avatar);
            await screenshot(page, 'smart-import-en-' + width, '#preImportDuplicateModal');
            await page.locator('#preImportSkipBtn').click(wait);
            await changeLanguage(page, 'ru', settingsPage);
        }

        await page.close();
        await settingsPage.close();
        assert.equal((await post(c, '/api/users/logout')).status(), 204);
        await login(c, second.handle, second.password);
        const b = await library(c);
        await b.waitForFunction(() => !document.getElementById('settingsLanguage').disabled, null, wait);
        assert.equal(await b.locator('#settingsLanguage').inputValue(), 'auto');
        assert.equal(await b.locator('html').getAttribute('lang'), 'en');
        await b.evaluate(() => localStorage.setItem('language', 'ru-RU'));
        await b.reload();
        await b.waitForFunction(() => document.documentElement.lang === 'ru' && !document.getElementById('settingsLanguage').disabled, null, wait);
        assert.equal(await b.locator('#settingsLanguage').inputValue(), 'auto');
        await b.evaluate(() => localStorage.setItem('language', 'zh-CN'));
        await b.reload();
        await b.waitForFunction(() => document.documentElement.lang === 'en' && !document.getElementById('settingsLanguage').disabled, null, wait);
        await b.close();
        assert.equal((await post(c, '/api/users/logout')).status(), 204);
        await login(c, 'default-user');
        const a = await library(c);
        await a.waitForFunction(() => !document.getElementById('settingsLanguage').disabled, null, wait);
        assert.equal(await a.locator('#settingsLanguage').inputValue(), 'ru');
        assert.equal(await a.locator('html').getAttribute('lang'), 'ru');
        console.log('Locales, switching, app state, real synthetic profile isolation, PNG preservation and viewport checks passed.');
    } finally {
        await browser?.close();
        await stop?.();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
