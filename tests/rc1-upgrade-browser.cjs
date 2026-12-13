const { spawnSync } = require('node:child_process');
const { start, base, app, st, data, context, library, launch, seed, png, fs, path, here, assert } = require('./stand74.cjs');

const baselines = new Map([['0be748d', '7.2.2'], ['51d3a95', '7.2.5']]);
const candidateVersion = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'manifest.json'), 'utf8')).version;
const revision = process.argv[2];
assert.ok(baselines.has(revision), 'Select a documented historical baseline');

function archive() {
    const isolated = fs.mkdtempSync(path.join(here, 'package-' + revision + '-'));
    const git = spawnSync('git', ['archive', revision, 'app', 'modules', 'extras/cl-helper', 'index.js', 'manifest.json'],
        { cwd:path.resolve(__dirname, '..'), maxBuffer:32 * 1024 * 1024 });
    assert.equal(git.status, 0, git.stderr?.toString());
    const tar = spawnSync('tar', ['-xf', '-', '-C', isolated], { input:git.stdout });
    assert.equal(tar.status, 0, tar.stderr?.toString());
    return isolated;
}

const files = path.join(data, 'user', 'files');
const activePackage = path.join(data, 'extensions', 'CharacterLibrary');
const filesToVerify = new Map();
function record(target, value) {
    const bytes = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value));
    fs.mkdirSync(path.dirname(target), { recursive:true });
    fs.writeFileSync(target, bytes, { flag:'wx' });
    filesToVerify.set(target, bytes);
}

function checkBytes() {
    for (const [target, bytes] of filesToVerify) {
        assert.deepEqual(fs.readFileSync(target), bytes, path.basename(target));
    }
}

const savedName = '_cl_saved_for_later.json';
const collectionsName = '_cl_smart_collections.json';
const playlistName = '_cl_playlists.json';
const presetName = '_cl_filterpresets.json';
const collection = {
    version:1, collections:[{ id:'fixture-collection', name:'Upgrade collection', mode:'and',
        rules:[{ field:'name', operator:'contains', value:'Upgrade' }] }],
};

let stop, browser;
async function run(helperSource, extensionSource) {
    if (stop) await stop();
    stop = undefined;
    if (fs.existsSync(activePackage)) {
        // This runner creates the profile above. Preserve each previously installed package
        // beside the profile, outside ST's active extensions directory.
        const runRoot = path.dirname(data);
        assert.equal(path.dirname(runRoot), st);
        assert.equal(path.dirname(fs.realpathSync(activePackage)), path.join(fs.realpathSync(data), 'extensions'));
        const previous = fs.mkdtempSync(path.join(runRoot, 'previous-package-'));
        fs.renameSync(activePackage, path.join(previous, 'CharacterLibrary'));
    }
    stop = await start('new', undefined, { helperSource, extensionSource });
}

async function open(c, version, avatar) {
    const manifest = await c.request.get(base + '/scripts/extensions/third-party/CharacterLibrary/manifest.json');
    assert.equal((await manifest.json()).version, version);
    const csrf = (await (await c.request.get(base + '/csrf-token')).json()).token;
    const page = version === candidateVersion ? await library(c) : await c.newPage();
    if (version !== candidateVersion) await page.goto(app + '?csrf=' + encodeURIComponent(csrf));
    await page.waitForFunction(avatar => window.getAllCharacters?.().some(card => card.avatar === avatar), avatar, {timeout:30000});
    await page.waitForFunction(() => window.playlistsGetAll?.().some(playlist => playlist.name === 'Upgrade playlist'));
    const headers = { 'X-CSRF-Token': csrf };
    const change = async (name, expected, value, useCsrf = true) => c.request.post(base + '/api/plugins/cl-helper/library-storage-cas', {
        headers:useCsrf ? headers : {}, data:{ name, expected, data:JSON.stringify(value) },
    });
    return { page, change };
}

(async () => {
    const previous = archive();
    const previousHelper = path.join(previous, 'extras', 'cl-helper');
    const oldVersion = baselines.get(revision);
    await run(previousHelper, previous);
    browser = await launch();
    const { context:c } = await context(browser);
    const avatar = await seed(c, 'Upgrade Synthetic', { version_uid:'upgrade_uid', gallery_id:'upgrade_gallery' });
    const pngPath = path.join(data, 'characters', avatar);
    filesToVerify.set(pngPath, fs.readFileSync(pngPath));
    record(path.join(files, playlistName), {version:1, order:['fixture'], playlists:{fixture:{uid:'fixture', name:'Upgrade playlist', characters:[avatar]}}});
    record(path.join(files, presetName), {version:1, char:[{uid:'fixture', name:'Upgrade preset',
        rules:[{field:'name', operator:'contains', value:'Upgrade'}]}], chat:[]});
    record(path.join(files, '_clv_upgrade_uid.json'), {version_uid:'upgrade_uid', name:'Upgrade Synthetic', avatar, nextId:2,
        snapshots:[{id:1, label:'Upgrade version', data:{name:'Upgrade Synthetic'}}]});
    record(path.join(data, 'user', 'images', 'Upgrade Synthetic_upgrade_gallery', 'Upgrade image.png'), png);
    let view = await open(c, oldVersion, avatar);
    console.log('PASS baseline opens the synthetic library ' + revision + ' / ' + oldVersion);
    await view.page.close();

    await run(previousHelper);
    view = await open(c, candidateVersion, avatar);
    assert.equal((await view.change(collectionsName, null, collection)).status(), 404);
    assert.equal(fs.existsSync(path.join(files, collectionsName)), false);
    const protectedRequests = [];
    view.page.on('request', request => {
        if (/\/cl-helper\/(?:dc-set-token|civitai-set-key|pixiv-set-cookie|saucepan-set-token)$/.test(request.url())) {
            protectedRequests.push(request);
        }
    });
    const statuses = await view.page.evaluate(async () => {
        const routes = ['dc-set-token','civitai-set-key','pixiv-set-cookie','saucepan-set-token'];
        return Promise.all(routes.map(async route => (await window.apiRequest('/plugins/cl-helper/' + route, 'POST', {})).status));
    });
    assert.deepEqual(statuses, [503,503,503,503]);
    assert.equal(protectedRequests.length, 0);
    checkBytes();
    console.log('PASS extension-only update with old helper, CAS write unavailable and legacy bytes preserved');
    await view.page.close();

    await run();
    view = await open(c, candidateVersion, avatar);
    assert.equal((await view.change(collectionsName, null, collection, false)).status(), 403);
    const saved = {version:1, bookmarks:[{provider:'botbooru', id:'101', url:'https://botbooru.com/character/101',
        name:'Upgrade bookmark', author:'Fixture Author', addedAt:'2026-11-29T12:00:00.000Z'}]};
    for (const [name, value] of [[collectionsName, collection], [savedName, saved]]) {
        assert.equal((await view.change(name, null, value)).status(), 200);
        filesToVerify.set(path.join(files, name), Buffer.from(JSON.stringify(value)));
    }
    record(path.join(files, '_clq2_' + 'a'.repeat(64) + '.json'), {version:2, fingerprint:'synthetic-fingerprint'});
    checkBytes();
    console.log('PASS updated helper after restart, CSRF enforced, CAS writes and legacy bytes preserved');
    await view.page.close();

    await run();
    view = await open(c, candidateVersion, avatar);
    await view.page.waitForFunction(() => window.clLibraryReady && window.openMyLibrary);
    await view.page.evaluate(() => window.openMyLibrary());
    await view.page.getByText('Upgrade collection', { exact:true }).waitFor();
    await view.page.locator('#myLibraryOverlay [data-action=saved]').click();
    await view.page.getByText('Upgrade bookmark', { exact:true }).waitFor();
    checkBytes();
    console.log('PASS reopening after restart shows the persisted collection and bookmark');
    await view.page.close();

    await run(previousHelper, previous);
    view = await open(c, oldVersion, avatar);
    checkBytes();
    console.log('PASS package-only rollback preserves all eight tracked profile files');
    await view.page.close();
    await c.close();
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
}).finally(async () => {
    if (browser) await browser.close();
    if (stop) await stop();
});
