
'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const { createServer } = require('node:net');
const { createWorkspace } = require('./test-workspace.cjs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const fork = path.resolve(__dirname, '..');
const extensionSource = path.resolve(process.env.CL_PERF_EXTENSION || fork);
const helperSource = path.resolve(process.env.CL_PERF_HELPER || path.join(extensionSource, 'extras', 'cl-helper'));
const source = path.resolve(process.env.CL_PERF_ST || path.join(fork, '..', 'acceptance-st'));
const toolsRoot = path.resolve(process.env.CL_PERF_TOOLS || path.join(fork, '..', 'acceptance-tools'));
const { chromium } = require(require.resolve('playwright', { paths: [toolsRoot] }));
const workspace = createWorkspace('http-perf', process.env.CL_PERF_TMP);
const root = workspace.data;
const runtime = path.join(root, 'st');
const samples = Number(process.env.CL_PERF_SAMPLES || 5);
const restarts = Number(process.env.CL_PERF_RESTARTS ?? Math.min(samples, 5));
const measureShallow = process.env.CL_PERF_SHALLOW === '1';
const firstOnly = process.env.CL_PERF_FIRST_ONLY === '1';
const runs = process.argv.slice(2).map(Number);
const timeout = 120000;
const extensionFiles = ['app', 'modules', 'extras', 'index.js', 'manifest.json'];
const pngPixels = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPQTFoLAAHwATlNFrC4AAAAAElFTkSuQmCC', 'base64');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const filename = i => 'fixture-' + String(i).padStart(6, '0') + '.png';

function snapshot() {
    fs.mkdirSync(runtime);
    for (const entry of ['src', 'public', 'default', 'server.js', 'plugins.js', 'webpack.config.js', 'package.json']) {
        fs.cpSync(path.join(source, entry), path.join(runtime, entry), { recursive: true });
    }
    fs.symlinkSync(path.join(source, 'node_modules'), path.join(runtime, 'node_modules'), 'junction');
    fs.cpSync(helperSource, path.join(runtime, 'plugins', 'cl-helper'), { recursive: true });
    fs.writeFileSync(path.join(root, 'offline.cjs'), [
        'const original = globalThis.fetch;',
        'globalThis.fetch = (input, options) => {',
        '    const url = new URL(input instanceof Request ? input.url : input);',
        '    if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) throw new Error("Remote HTTP disabled in fixture");',
        '    return original(input, options);',
        '};',
    ].join('\n'));
}

async function seed(install, count) {
    const { write } = await import(pathToFileURL(path.join(runtime, 'src', 'character-card-parser.js')).href);
    const profile = path.join(install, 'default-user');
    const ext = path.join(profile, 'extensions', 'CharacterLibrary');
    const chars = path.join(profile, 'characters');
    fs.mkdirSync(chars, { recursive: true });
    fs.mkdirSync(ext, { recursive: true });
    for (const entry of extensionFiles) fs.cpSync(path.join(extensionSource, entry), path.join(ext, entry), { recursive: true });

    const hash = createHash('sha256');
    for (let i = 0; i < count; i++) {
        const name = 'Synthetic Library ' + String(i).padStart(6, '0');
        const text = Array.from({ length: 42 }, (_, token) => createHash('sha256').update(i + '/' + token).digest('hex')).join(' ');
        const data = {
            name, creator: 'Fixture Author ' + i % 23, character_version: '1.0',
            description: text, personality: text.slice(251, 801), scenario: text.slice(901, 1501),
            first_mes: 'Fixture greeting ' + i + ' ' + text.slice(1701, 2001), mes_example: text.slice(50, 350),
            creator_notes: 'Synthetic note #' + i, tags: ['Synthetic', 'group-' + i % 41],
            extensions: { fav: i % 11 === 0, version_uid: 'fixture-' + i, chub: { full_path: 'fixture/card-' + i, pageName: 'Fixture listing ' + i } },
        };
        const card = { spec: 'chara_card_v2', spec_version: '2.0', data, name, ...data, chat: '', fav: data.extensions.fav, create_date: '2024-01-01T00:00:00.000Z' };
        const bytes = write(pngPixels, JSON.stringify(card));
        hash.update(bytes);
        fs.writeFileSync(path.join(chars, filename(i)), bytes);
    }
    return hash.digest('hex');
}

function freePort() {
    return new Promise((resolve, reject) => {
        const socket = createServer().once('error', reject).listen(0, '127.0.0.1', () => {
            const port = socket.address().port;
            socket.close(error => error ? reject(error) : resolve(port));
        });
    });
}

async function start(install, port) {
    const base = 'http://127.0.0.1:' + port;
    const cfg = path.join(install, 'fixture-config.yaml');
    fs.writeFileSync(cfg, JSON.stringify({
        port, listen: false, protocol: { ipv4: true, ipv6: false }, whitelistMode: true,
        whitelist: ['127.0.0.1', '::1'], enableServerPlugins: true, enableServerPluginsAutoUpdate: false,
        extensions: { autoUpdate: false }, skipContentCheck: true, browserLaunch: { enabled: false },
        performance: { lazyLoadCharacters: measureShallow, useDiskCache: true, memoryCacheCapacity: '100mb' },
        backups: { chat: { enabled: false } },
    }));
    const logname = path.join(install, 'server.log');
    const log = fs.openSync(logname, 'a');
    const child = spawn(process.execPath, ['--preserve-symlinks', '--require', path.join(root, 'offline.cjs'), 'server.js',
        '--configPath', cfg, '--dataRoot', install, '--port', String(port), '--autorun', 'false'],
    { cwd: runtime, windowsHide: true, stdio: ['ignore', log, log], env: { ...process.env, NODE_ENV: 'production' } });
    fs.closeSync(log);
    const exited = new Promise(resolve => child.once('exit', resolve));
    const stop = async () => { if (child.exitCode === null && child.signalCode === null) child.kill(); await exited; };
    try {
        const began = Date.now();
        while (Date.now() - began < timeout) {
            if (child.exitCode !== null || child.signalCode !== null) throw new Error('Synthetic ST exited. See ' + logname);
            const response = await fetch(base + '/api/plugins/cl-helper/health').catch(() => null);
            if (response?.ok) return { base, stop };
            await sleep(200);
        }
        throw new Error('Synthetic ST did not start. See ' + logname);
    } catch (error) {
        await stop();
        throw error;
    }
}

async function monitor(context, page) {
    const devtools = await context.newCDPSession(page);
    await devtools.send('Network.enable');
    await devtools.send('Performance.enable');
    const requests = new Map();
    devtools.on('Network.requestWillBeSent', event => {
        const url = new URL(event.request.url);
        if (url.hostname === '127.0.0.1') requests.set(event.requestId, { route: url.pathname, type: event.type, bytes: 0, wire: 0 });
    });
    devtools.on('Network.dataReceived', event => {
        const row = requests.get(event.requestId);
        if (row) row.bytes += event.dataLength;
    });
    devtools.on('Network.loadingFinished', event => {
        const row = requests.get(event.requestId);
        if (row) row.wire = event.encodedDataLength;
    });
    const read = () => {
        const list = [...requests.values()];
        const api = list.filter(row => row.route.startsWith('/api/'));
        const get = api.filter(row => row.route === '/api/characters/get');
        return {
            requests: list.length, apiRequests: api.length, bytes: sum(list, 'bytes'), wire: sum(list, 'wire'),
            catalogBytes: sum(api.filter(row => ['/api/characters/all', '/api/plugins/cl-helper/library-index'].includes(row.route)), 'bytes'),
            cardReads: get.length, cardReadBytes: sum(get, 'bytes'),
            paths: Object.fromEntries([...new Set(api.map(row => row.route))].sort().map(key => [key, api.filter(row => row.route === key).length])),
        };
    };
    return {
        read,
        async metrics() {
            const { metrics } = await devtools.send('Performance.getMetrics');
            const fields = Object.fromEntries(metrics.map(item => [item.name, item.value]));
            const heap = await devtools.send('Runtime.getHeapUsage');
            return { scriptMs: fields.ScriptDuration * 1000, taskMs: fields.TaskDuration * 1000, heapMiB: heap.usedSize / 1048576 };
        },
    };
}

function sum(rows, key) { return rows.reduce((total, row) => total + row[key], 0); }

async function interactions(page) {
    const action = async (operate, condition) => {
        const start = performance.now();
        await operate();
        await page.waitForFunction(condition, null, { polling: 'raf', timeout: 10000 });
        return performance.now() - start;
    };
    const scroll = await action(
        () => page.evaluate(() => { const el = document.querySelector('.gallery-content'); el.scrollTop = el.scrollHeight; }),
        () => {
            const rows = document.querySelectorAll('#characterGrid [data-virtual-index]');
            return Number(rows[rows.length - 1]?.dataset.virtualIndex) === window.getAllCharacters().length - 1;
        },
    );
    await page.evaluate(() => { document.querySelector('.gallery-content').scrollTop = 0; });
    const frame = await page.evaluate(async () => {
        const el = document.querySelector('.gallery-content');
        const gaps = [];
        let last = performance.now();
        for (let i = 0; i < 30; i++) {
            await new Promise(requestAnimationFrame);
            const t = performance.now();
            gaps.push(t - last);
            last = t;
            el.scrollTop += 460;
        }
        return { max: Math.max(...gaps), p95: percentile(gaps, 0.95) };
        function percentile(values, rate) {
            return values.slice().sort((a, b) => a - b)[Math.ceil(values.length * rate) - 1];
        }
    });
    const search = await action(
        () => page.locator('#searchInput').fill('Synthetic Library 000042'),
        () => document.querySelector('#characterGrid [data-virtual-index]')?.dataset.avatar === 'fixture-000042.png',
    );
    const open = await action(
        () => page.locator('#characterGrid [data-avatar="fixture-000042.png"]').click(),
        () => !document.getElementById('charModal').classList.contains('hidden'),
    );
    const hydrate = await action(
        async () => {},
        () => window.getAllCharacters().find(card => card.avatar === 'fixture-000042.png')?._slim === false,
    );
    await page.keyboard.press('Escape');
    await page.locator('#searchInput').fill('');
    await page.waitForFunction(() => document.querySelectorAll('#characterGrid [data-virtual-index]').length > 1);
    const sort = await action(
        () => page.locator('#sortSelect').evaluate(node => {
            node.value = 'name_desc';
            node.dispatchEvent(new Event('change', { bubbles: true }));
        }),
        () => {
            const last = window.getAllCharacters().length - 1;
            const avatar = 'fixture-' + String(last).padStart(6, '0') + '.png';
            return document.querySelector('#characterGrid [data-virtual-index]')?.dataset.avatar === avatar;
        },
    );
    return { scroll, frame, search, sort, open, hydrate };
}

async function sample(context, base, n, kind) {
    const page = await context.newPage();
    const log = await monitor(context, page);
    const errorKinds = [];
    page.on('pageerror', error => errorKinds.push(error.name));
    await page.addInitScript(() => {
        const visible = () => document.querySelector('#characterGrid [data-virtual-index]')
            && !document.documentElement.classList.contains('cl-initial-loading');
        const probe = () => {
            if (visible()) window.perfFirstGrid = performance.now();
            else requestAnimationFrame(probe);
        };
        requestAnimationFrame(probe);
        window.addEventListener('cl-library-ready', () => { window.perfReady = performance.now(); }, { once: true });
        document.addEventListener('cl-extensions-recovered', () => { window.perfRecovery = performance.now(); }, { once: true });
    });
    const csrf = await (await context.request.get(base + '/csrf-token')).json();
    try {
        await page.goto(base + '/scripts/extensions/third-party/CharacterLibrary/app/library.html?csrf=' + encodeURIComponent(csrf.token),
            { waitUntil: 'domcontentloaded', timeout });
        await page.waitForFunction(({ count, firstOnly }) =>
            window.perfFirstGrid && (firstOnly || window.perfReady || window.clLibraryReady) && window.getAllCharacters?.().length === count,
        { count:n, firstOnly }, { polling: 'raf', timeout });
        const initial = log.read();
        const readyPerf = await log.metrics();
        const paint = await page.evaluate(() => ({ grid: window.perfFirstGrid, ready: window.perfReady ?? performance.now() }));
        if (firstOnly) return { kind, paint, initial, readyPerf };
        await page.waitForFunction(() => !window.extensionsRecoveryInProgress, null, { polling: 50, timeout });
        await page.waitForTimeout(300);
        const finished = log.read();
        const recovery = await page.evaluate(() => window.perfRecovery ?? null);
        const metricsAfterRecovery = await log.metrics();
        const actions = await interactions(page);
        assert.equal(errorKinds.length, 0, 'Browser page errors: ' + errorKinds.join(','));
        return { kind, paint, initial, readyPerf, finished, recovery, metricsAfterRecovery, actions };
    } finally { await page.close(); }
}

async function run(browser, count) {
    workspace.checkSpace(1024 ** 3 + count * 2 * 1024 ** 2);
    const install = path.join(root, String(count));
    const digest = await seed(install, count);
    const port = await freePort();
    const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, serviceWorkers: 'block' });
    await context.route('**/*', route => {
        const url = new URL(route.request().url());
        return url.hostname === '127.0.0.1' && Number(url.port) === port && !url.pathname.startsWith('/proxy/')
            ? route.continue() : route.abort();
    });
    let server = await start(install, port);
    const results = [];
    try {
        for (let i = 0; i < samples; i++) {
            const first = await sample(context, server.base, count, i ? 'repeat' : 'empty');
            results.push(first);
            console.log(JSON.stringify({ n: count, digest, ...first }));
        }
        for (let i = 0; i < restarts; i++) {
            await server.stop();
            server = await start(install, port);
            const restart = await sample(context, server.base, count, 'restart');
            results.push(restart);
            console.log(JSON.stringify({ n: count, digest, ...restart }));
        }
        fs.writeFileSync(path.join(root, count + '.json'), JSON.stringify({ count, digest, measureShallow, firstOnly, results }, null, 2));
    } finally {
        await server.stop();
        await context.close();
    }
}

(async () => {
    let browser;
    try {
        assert(samples >= 1 && samples <= 20 && restarts >= 0 && restarts <= 20 && runs.length && runs.every(n => Number.isInteger(n) && n >= 100 && n <= 20000));
        snapshot();
        browser = await chromium.launch({
            executablePath: process.env.CL_PERF_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
            headless: true,
            args: ['--disable-background-networking', '--disable-sync', '--no-proxy-server',
                '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
        });
        console.log(JSON.stringify({ root, browser: browser.version(), node: process.version, samples, restarts, shallow: measureShallow }));
        for (const count of runs) await run(browser, count);
    } finally {
        try { await browser?.close(); } finally { workspace.finish(); }
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
