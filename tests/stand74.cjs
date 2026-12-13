const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');
const { chromium } = require(require.resolve('playwright', { paths:[process.env.CL_ACCEPTANCE_TOOLS || path.resolve(__dirname, '../../acceptance-tools')] }));
const tools = process.env.CL_ACCEPTANCE_TOOLS || path.resolve(__dirname, '../../acceptance-tools');
const here = process.env.CL_ACCEPTANCE_ARTIFACTS ? path.resolve(process.env.CL_ACCEPTANCE_ARTIFACTS) : tools;
const st = process.env.CL_ACCEPTANCE_ST || path.resolve(tools, '../acceptance-st');
const fork = path.resolve(__dirname, '..');
const run = 'acceptance-run-' + Date.now();
const data = path.join(st, run, 'default-user');
const port = process.env.CL_ACCEPTANCE_PORT || (process.argv.includes('--bot') ? '18762' : '18761');
const base = 'http://127.0.0.1:' + port;
const app = base + '/scripts/extensions/third-party/CharacterLibrary/app/library.html';
const png = fs.readFileSync(path.join(tools, 'fixture.png'));
fs.mkdirSync(here, { recursive: true });

function evidence(message) { console.log(message); }
function copyFixtureTree(from, to) {
    if (!fs.statSync(from).isDirectory()) {
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(from, to);
        return;
    }
    fs.mkdirSync(to, { recursive: true });
    for (const name of fs.readdirSync(from)) copyFixtureTree(path.join(from, name), path.join(to, name));
}
async function until(callback, timeout = 18000) {
    const start = Date.now();
    for (;;) {
        const result = await callback();
        if (result) return result;
        if (Date.now() - start > timeout) throw new Error('Wait expired');
        await new Promise(resolve => setTimeout(resolve, 100));
    }
}

async function start(version = 'new', preload = path.join(tools,'fetch-fixtures.cjs'), { extensionSource = process.env.CL_TEST_EXTENSION || fork, helperSource, accounts = false } = {}) {
    // Source-only synchronization into this specific synthetic stand.
    const ext = path.join(data, 'extensions', 'CharacterLibrary');
    const cachedWebpack = path.join(st,'acceptance-run-1795863231072','_webpack');
    const targetWebpack = path.join(st,run,'_webpack');
    if (fs.existsSync(cachedWebpack) && !fs.existsSync(targetWebpack)) {
        // Public frontend build cache only. Each run still starts with a new user directory.
        copyFixtureTree(cachedWebpack, targetWebpack);
    }
    for (const file of ['app', 'modules', 'extras', 'index.js', 'manifest.json']) {
        copyFixtureTree(path.join(extensionSource, file), path.join(ext, file));
    }
    const source = helperSource ?? (version === 'old' ? path.join(tools, 'helper-old')
        : process.env.CL_TEST_HELPER || path.join(fork, 'extras', 'cl-helper'));
    for (const file of fs.readdirSync(source).filter(file => /^(?:[a-z-]+\.js|package\.json)$/.test(file))) fs.copyFileSync(path.join(source, file), path.join(st, 'plugins', 'cl-helper', file));
    const outfile = fs.openSync(path.join(here, 'server-' + port + '-' + version + '.log'), 'a');
    let config = 'acceptance.yaml';
    if (accounts) {
        config = path.join(st, run, 'accounts-acceptance.yaml');
        const template = fs.readFileSync(path.join(st, 'acceptance.yaml'), 'utf8');
        const accountSetting = /^enableUserAccounts: false\s*$/m;
        assert.match(template, accountSetting);
        fs.writeFileSync(config, template.replace(accountSetting, 'enableUserAccounts: true'), { flag:'wx' });
    }
    const args = ['--require', preload, 'server.js','--configPath',config,
        '--dataRoot',run,'--port',port,'--autorun','false'];
    const proc = spawn(process.execPath,args,{cwd:st,windowsHide:true,stdio:['ignore',outfile,outfile]});
    fs.closeSync(outfile);
    let exited = false;
    const done = new Promise(resolve => proc.on('exit', () => { exited = true; resolve(); }));
    try {
        await until(async () => {
            if (exited) throw new Error('Synthetic server exited; see its local log');
            try {
                const r = await fetch(base + (accounts ? '/csrf-token' : '/api/plugins/cl-helper/health'));
                if (accounts) return r.ok;
                if (!r.ok) return false;
                const info = await r.json();
                assert.equal(info.version, JSON.parse(fs.readFileSync(path.join(source, 'package.json'), 'utf8')).version);
                evidence('Helper running: ' + info.version);
                return true;
            } catch (error) {
                if (error instanceof assert.AssertionError) throw error;
                return false;
            }
        }, Number(process.env.CL_TEST_START_TIMEOUT_MS) || 90000);
    } catch (error) { proc.kill(); await done; throw error; }
    return Object.assign(async () => { if (!exited) proc.kill(); await done; }, { pid: proc.pid });
}

async function pngTools() {
    return import(pathToFileURL(path.join(st,'src','character-card-parser.js')).href);
}

function readablePng(avatar) {
    return pngTools().then(parser => JSON.parse(parser.read(fs.readFileSync(path.join(data,'characters',avatar)))));
}

async function context(browser, mobile = false, { viewport, zoom = 1 } = {}) {
    const options = mobile
        ? { viewport:viewport || {width:typeof mobile === 'number' ? mobile : 390,height:844}, isMobile:true, deviceScaleFactor:1, hasTouch:true, locale:'en-US' }
        : { viewport:viewport || {width:1440,height:960}, locale:'en-US' };
    const c = zoom === 1 ? await browser.newContext(options)
        : await chromium.launchPersistentContext('', { ...launchOptions, ...options });
    if (zoom !== 1) {
        try {
            const settings = await c.newPage();
            await settings.goto('chrome://settings/appearance');
            await settings.evaluate(value => chrome.settingsPrivate.setDefaultZoom(value), zoom);
            await settings.close();
        } catch (error) {
            await c.close();
            throw error;
        }
    }
    const requests = [];
    await c.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin === base) {
            if (/^\/proxy\//.test(url.pathname)) return route.abort();
            return route.continue();
        }
        const host = url.hostname;
        const headers = await route.request().allHeaders();
        const forwardedPrivateHeader = Boolean(headers['x-csrf-token'] || headers.cookie || headers.authorization
            || headers.referer?.includes('csrf='));
        requests.push({host,path:url.pathname,order:url.searchParams.get('sort_by'),filter:url.searchParams.get('filter_by'),
            page:url.searchParams.get('page'),forwardedPrivateHeader});
        if (host === 'cdn.nd-api.com' || (host === 'botbooru.com' && url.pathname.startsWith('/images/'))) {
            return route.fulfill({status:200, contentType:'image/png',body:png});
        }
        if (host === 'botbooru.com') {
            const post = {id:101,character_name:'Acceptance Bot',name:'Acceptance Bot',uploader_name:'Fixture Author',
                filename:'fixture.png',description:'Local original definition',first_mes:'Local greeting',
                tags:[],mini_gallery:{images:[]},card_image_revision:1};
            if (url.pathname === '/posts/') return route.fulfill({json:{posts:[post],total:1}});
            if (url.pathname.startsWith('/post/')) return route.fulfill({json:post});
            if (url.pathname.startsWith('/tags')) return route.fulfill({json:[]});
        }
        if (host.endsWith('charactertavern.com') && url.pathname.endsWith('__data.json')) {
            return route.fulfill({json:{nodes:[{data:[
                {searchResults:1},{hits:2,totalHits:3,totalPages:3},[4],1,
                {name:5,path:6,author:7,totalTokens:8},'Fixture Tavern','fixture/tavern','fixture',150
            ]}]}});
        }
        if (host === 'prod.nd-api.com' && url.pathname.includes('/applications/')) {
            return route.fulfill({json:{typesenseSearchKey:'synthetic-catalog'}});
        }
        if (host === 'ts-lb.nd-api.com') {
            const filters = url.searchParams.get('filter_by') || '';
            const id = url.searchParams.get('q');
            const p = Number(url.searchParams.get('page'));
            const sample = (value, visible = true) => ({id:value,name:value === 'spicy0004' ? 'Acceptance Import' : 'Acceptance Spicy',
                creator_username:'Fixture Author',title:'Synthetic listing',definition_visible:visible,avatar_url:'https://cdn.nd-api.com/avatars/synthetic.png?class=256',
                tags:['Adventure'],num_messages:12});
            let rows = p === 2 ? [sample('spicy0201')] : [sample('spicy0001'),sample('spicy0002'),sample('spicy0003', false),sample('spicy0004'),
                ...Array.from({length:20},(_,i)=>sample('spicy'+String(100+i).padStart(4,'0')))];
            if (filters.includes('definition_visible:true')) rows = rows.filter(row => row.definition_visible);
            if (id && id !== '*' && id !== 'Acceptance') rows = rows.filter(row => row.name.includes(id));
            return route.fulfill({json:{found:25,hits:rows.map(document=>({document})),facet_counts:[{field_name:'tags',counts:[{value:'Adventure',count:24}]}]}});
        }
        if (host === 'prod.nd-api.com' && url.pathname.includes('/characters/')) {
            const id = url.pathname.split('/').at(-1);
            return route.fulfill({json:{id,visibility:'public',definition_visible:id !== 'spicy0003',
                name:id === 'spicy0004' ? 'Acceptance Import' : 'Acceptance Spicy',creator_username:'Fixture Author',
                definition:'Synthetic remote definition',greeting:'Hello from a fixture',avatar_url:'avatars/synthetic.png',
                title:'Synthetic listing',tags:id === 'spicy0001' ? undefined : ['Adventure']}});
        }
        return route.abort();
    });
    return { context:c,requests };
}

const launchOptions = { headless:true, channel:'chrome',
    args:['--disable-background-networking','--disable-component-update','--disable-default-apps','--no-first-run',
        '--disable-sync','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] };

async function launch() { return chromium.launch(launchOptions); }

async function library(c) {
    const page = await c.newPage();
    page.on('pageerror', error => evidence('PAGE ERROR: ' + error.message));
    const result = await c.request.get(base + '/csrf-token');
    const csrf = await result.json();
    await page.goto(app + '?csrf=' + encodeURIComponent(csrf.token));
    await page.waitForFunction(() => !!window.ProviderRegistry?.getProvider('spicychat'), null, {timeout:Number(process.env.CL_TEST_START_TIMEOUT_MS) || 20000});
    return page;
}

async function seed(c, name, extra = {}, fields = {}) {
    const csrf = await (await c.request.get(base + '/csrf-token')).json();
    const { write } = await pngTools();
    const data = { name, creator:'Fixture Author', description:'Local original definition', personality:'Local personality',first_mes:'Local greeting',
        creator_notes:'Acceptance notes',tags:['Local tag'],character_book:{name:'Local Book',entries:[{id:1,keys:['Synthetic'],content:'Local entry',enabled:true}]},
        extensions:{cl:{tagline:'Local blurb'},version_uid:'fixture_'+name.replaceAll(' ','_'),gallery_id:'fixture_g', ...extra}, ...fields };
    const file = write(png,JSON.stringify({spec:'chara_card_v2',spec_version:'2.0',name,data}));
    const r = await c.request.post(base + '/api/characters/import',{headers:{'X-CSRF-Token':csrf.token},
        multipart:{avatar:{name:'fixture.png',mimeType:'image/png',buffer:Buffer.from(file)},file_type:'png'}});
    assert.ok(r.ok(), await r.text());
    const imported = await r.json();
    assert.ok(imported.file_name);
    return imported.file_name + '.png';
}

module.exports = {start,base,app,st,data,context,library,launch,evidence,seed,png,readablePng,fs,path,here,assert,until};
