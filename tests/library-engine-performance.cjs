'use strict';

const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { crc32 } = require('node:zlib');
const { start, base, app, st, data, context, launch, seed, png, fs, path, here, assert } = require('./stand74.cjs');

const size = Number(process.argv[2]);
const reference = process.argv[3] && path.resolve(process.argv[3]);
assert.ok([4000, 10000].includes(size));
const variant = reference ? '7.12.0' : '7.13.0';
const timeout = { timeout: 240_000 };
const filename = index => 'fixture-' + String(index).padStart(6, '0') + '.png';
const directory = path.join(data, 'characters');
const file = index => path.join(directory, filename(index));

function differentImageFile(bytes) {
    const text = Buffer.from('tEXtfixture\0Alternate PNG encoding');
    const header = Buffer.alloc(4);
    header.writeUInt32BE(text.length - 4);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(text));
    return Buffer.concat([bytes.subarray(0, -12), header, text, crc, bytes.subarray(-12)]);
}

async function makeCorpus() {
    const { write } = await import(pathToFileURL(path.join(st, 'src', 'character-card-parser.js')).href);
    const make = (name, fields, extensions = {}) => write(png, JSON.stringify({
        spec: 'chara_card_v2', spec_version: '2.0',
        data: { name, first_mes: 'Hello from the fixtures.', tags: ['Synthetic'], creator: 'Fixture Author', ...fields, extensions },
    }));
    const distinct = index => Array.from({ length: 28 }, (_, token) =>
        'word' + createHash('sha256').update(index + '/' + token).digest('hex').slice(0, 10)).join(' ');
    const anchor = 'A synthetic archivist repairs a copper lantern beside the saltwater observatory and logs approaching storms through the winter.';
    const identical = make('Identical synthetic', { description: anchor }, { botbooru: { id: '43101' } });
    const overwritten = [
        identical,
        identical,
        differentImageFile(identical),
        make('Version synthetic', { description: anchor, personality: distinct(40001) }, { botbooru: { id: '43102' } }),
        make('Version synthetic v2', { description: anchor, personality: distinct(40002) }, { botbooru: { id: '43102' } }),
        make('Same name synthetic', { description: distinct(40003) }),
        make('Same name synthetic', { description: distinct(40004) }),
        make('Source conflict A', { description: distinct(40005) }, { chub: { id: 'team-one', full_path: 'fixture/conflict' } }),
        make('Source conflict B', { description: distinct(40006) }, { chub: { id: 'team-two', full_path: 'fixture/conflict' } }),
        make('Similar renamed', { description: 'Yesterday ' + anchor, first_mes: 'Revisit the coast tonight.' }),
    ];
    fs.mkdirSync(directory, { recursive: true });
    const digest = createHash('sha256');
    for (let index = 0; index < size; index++) {
        const bytes = overwritten[index] ?? make('Synthetic card ' + index, { description: distinct(index) }, { botbooru: { id: String(50000 + index) } });
        fs.writeFileSync(file(index), bytes);
        digest.update(bytes);
    }
    return { digest: digest.digest('hex'), make, distinct };
}

async function button(page, id) {
    await page.locator('#moreOptionsBtn').click();
    await page.locator('#' + id).click();
}

async function capture(page, label, action) {
    const requestCounts = { png: 0, pages: 0, computed: 0, reused: 0, qualityDetails: 0 };
    const pending = [];
    const readListener = request => {
        const url = new URL(request.url());
        if (url.origin === base && /^\/characters\/[^/]+\.png$/i.test(url.pathname)) requestCounts.png++;
        if (url.origin === base && url.pathname === '/api/characters/get') requestCounts.qualityDetails++;
    };
    const responseListener = response => {
        if (new URL(response.url()).pathname !== '/api/plugins/cl-helper/library-fingerprints' || !response.ok()) return;
        requestCounts.pages++;
        if (!response.request().postDataJSON().offset) pending.push(response.json().then(body => {
            requestCounts.computed += body.computed;
            requestCounts.reused += body.reused;
        }));
    };
    page.on('request', readListener);
    page.on('response', responseListener);
    await page.evaluate(() => {
        const gaps = [];
        let last = performance.now();
        const timer = setInterval(() => {
            const now = performance.now();
            gaps.push(now - last);
            last = now;
        }, 16);
        window.finishEngineSample = () => {
            clearInterval(timer);
            gaps.sort((a, b) => a - b);
            return {
                frameSamples: gaps.length,
                intervalP95Ms: gaps[Math.floor(gaps.length * 0.95)] ?? null,
                intervalMaxMs: gaps.at(-1) ?? null,
                heapMiB: (performance.memory?.usedJSHeapSize ?? 0) / 1048576,
            };
        };
    });
    let healthTimer;
    let inFlight;
    const health = [];
    if (label === 'dedupCold') healthTimer = setInterval(() => {
        if (inFlight) return;
        const began = performance.now();
        inFlight = fetch(base + '/api/plugins/cl-helper/health').then(response => {
            if (response.ok) health.push(performance.now() - began);
        }).catch(() => {}).finally(() => { inFlight = null; });
    }, 75);
    const began = performance.now();
    try {
        const value = await action();
        const ms = performance.now() - began;
        const frames = await page.evaluate(() => window.finishEngineSample());
        clearInterval(healthTimer);
        await inFlight;
        await Promise.all(pending);
        health.sort((a, b) => a - b);
        const row = { ms, ...requestCounts, ...frames, healthSamples: health.length,
            healthP95Ms: health[Math.floor(health.length * 0.95)] ?? null, value };
        console.log(JSON.stringify({ variant, size, label, ...row }));
        return row;
    } finally {
        clearInterval(healthTimer);
        page.off('request', readListener);
        page.off('response', responseListener);
    }
}

async function scan(page, prefix) {
    const control = page.locator('#' + prefix + 'Scan');
    await control.click(timeout);
    await page.locator('#' + prefix + 'Progress').getByText(/Scan complete/).waitFor(timeout);
    await page.waitForFunction(id => !document.getElementById(id).disabled, prefix + 'Scan', timeout);
    return page.locator(prefix === 'lq' ? '#lqSummary' : '#dmTotals').textContent();
}

async function probe(page) {
    return page.evaluate(async () => {
        const registry = window.ProviderRegistry;
        const chars = window.getAllCharacters();
        const sources = ['botbooru', 'chub', 'chartavern'];
        const keys = Array.from({ length: 128 }, (_, i) => ['botbooru', String(i < 64 ? 50100 + i : 90000 + i)]);
        let lookup;
        const began = performance.now();
        if (registry.probeLibrarySource) {
            registry.invalidateBrowseLookupBase();
            registry.probeLibrarySource(keys[0][0], { id: keys[0][1] });
            lookup = (source, id) => registry.getProviderLibraryIds(source).has(id);
        } else {
            const bySource = new Map(sources.map(id => [id, new Set()]));
            for (const id of sources) for (const card of chars) {
                const link = registry.getProvider(id).getLinkInfo(card);
                if (link) bySource.get(id).add(String(link.id));
            }
            lookup = (source, id) => bySource.get(source).has(id);
        }
        const buildMs = performance.now() - began;
        const started = performance.now();
        let hits = 0;
        for (let pass = 0; pass < 100; pass++) for (const [source, id] of keys) hits += Number(lookup(source, id));
        return { buildMs, perBatchMs: (performance.now() - started) / 100, hits: hits / 100 };
    });
}

async function captureLabelEvidence(page) {
    return page.evaluate(async () => {
        const { summarizeReviewCard, indexDuplicateReview } = await import('../modules/duplicate-review-engine.js');
        const { readLocalCard } = await import('../modules/library-quality.js');
        const { sourceKey } = await import('../modules/providers/smart-import.js');
        const registry = window.ProviderRegistry;
        const cards = window.getAllCharacters().filter(char => /^fixture-00000[0-9]\.png$/.test(char.avatar));
        const rawRows = [];
        for (const card of cards) {
            const loaded = await readLocalCard(card, undefined, true);
            const links = registry.getAllProviders().flatMap(provider => {
                const key = sourceKey(provider.id, provider.getLinkInfo(loaded.card));
                return key ? [{ provider: provider.id, id: key }] : [];
            });
            rawRows.push(await summarizeReviewCard(card, { ...loaded, links }));
        }
        const raw = await indexDuplicateReview(rawRows);
        const project = result => result.groups.map(group => [group.category, group.members.map(member => member.avatar), group.matchCounts]);
        const indexedModule = registry.probeLibrarySource && await import('../modules/library-fingerprints.js');
        if (indexedModule) {
            const context = window.getLibraryAnalysisContext();
            const cached = await indexedModule.loadLibraryFingerprints(context, 'review');
            const indexed = await indexDuplicateReview(rawRows.map(rawRow => ({ ...cached.get(rawRow.avatar).review, sources: rawRow.sources })));
            const probes = registry.probeLibrarySource('chub', { id: 'team-one', fullPath: 'fixture/conflict' });
            return { raw: project(raw), indexed: project(indexed), probes };
        }
        return { raw: project(raw) };
    });
}

(async () => {
    const { digest, make, distinct } = await makeCorpus();
    let stop, browser;
    try {
        stop = await start('new', undefined, reference ? { extensionSource: reference, helperSource: path.join(reference, 'extras/cl-helper') } : {});
        browser = await launch();
        const client = (await context(browser)).context;
        const page = await client.newPage();
        const pageErrors = [];
        page.on('pageerror', error => pageErrors.push(error.message));
        const csrf = await (await client.request.get(base + '/csrf-token')).json();
        const began = performance.now();
        await page.goto(app + '?csrf=' + encodeURIComponent(csrf.token));
        await page.waitForFunction(n => window.getAllCharacters?.().length === n && !!document.querySelector('#characterGrid .char-card'), size, timeout);
        const firstViewMs = performance.now() - began;

        await button(page, 'checkDuplicatesBtn');
        const dedupCold = await capture(page, 'dedupCold', () => scan(page, 'dm'));
        const dedupRepeat = await capture(page, 'dedupRepeat', () => scan(page, 'dm'));
        await page.locator('#dmClose').click();
        await button(page, 'libraryQualityBtn');
        const quality = await capture(page, 'quality', () => scan(page, 'lq'));
        await page.locator('#lqClose').click();
        const qualityReopen = await capture(page, 'qualityReopen', async () => {
            await button(page, 'libraryQualityBtn');
            await page.locator('#libraryQualityModal.visible').waitFor(timeout);
        });
        const qualityRepeat = await capture(page, 'qualityRepeat', () => scan(page, 'lq'));
        await page.locator('#lqClose').click();
        const labels = await captureLabelEvidence(page);
        assert.equal(labels.raw.find(([category]) => category === 'json')?.[1].length, 3);
        if (labels.indexed) {
            assert.deepEqual(labels.indexed, labels.raw);
            assert.equal(labels.probes.matches.length, 1);
            assert.equal(labels.probes.conflicts.length, 1);
        }

        fs.writeFileSync(file(10), make('Edited synthetic', { description: distinct(60000) }));
        await button(page, 'checkDuplicatesBtn');
        const edit = await capture(page, 'edit', () => scan(page, 'dm'));
        await page.locator('#dmClose').click();
        for (let i = 0; i < 16; i++) await seed(client, 'Batch import synthetic ' + i);
        await page.evaluate(() => window.fetchCharacters(true));
        await page.waitForFunction(count => window.getAllCharacters().length === count, size + 16, timeout);
        await button(page, 'checkDuplicatesBtn');
        const batch = await capture(page, 'batch', () => scan(page, 'dm'));
        await page.locator('#dmClose').click();
        const membership = await probe(page);
        assert.equal(membership.hits, 64);
        const bytes = fs.statSync(path.join(data, 'cl-library-fingerprints.json'), { throwIfNoEntry: false })?.size ?? 0;
        let rssMiB = null;
        if (process.platform === 'win32' && stop.pid) {
            rssMiB = Number(execFileSync('powershell.exe', ['-NoProfile', '-Command',
                '(Get-Process -Id ' + stop.pid + ').WorkingSet64'], { encoding: 'utf8' }).trim()) / 1048576;
        }
        assert.deepEqual(pageErrors, []);
        const output = { variant, size, digest, firstViewMs, dedupCold, dedupRepeat, quality, qualityReopen, qualityRepeat, labels, edit, batch, membership, bytes, rssMiB };
        fs.writeFileSync(path.join(here, 'engine-' + variant + '-' + size + '.json'), JSON.stringify(output, null, 2));
        console.log(JSON.stringify({ variant, size, firstViewMs, membership, bytes, rssMiB, digest }));
    } finally { await browser?.close(); await stop?.(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
