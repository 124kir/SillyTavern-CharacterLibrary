const { createHash } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const holdout = require('./content-holdout-20261129.cjs');
const digest = async data => createHash('sha256').update(data).digest('hex');
const rounded = value => Math.round(value * 10) / 10;
const mib = value => rounded(value / 1024 / 1024);

function row(name, data, options = {}) {
    return { card:{ spec:'chara_card_v3', data:{ name, ...data } }, ...options };
}

function labeledCorpus() {
    const rows = [], labels = new Map();
    const pairs = [
        ['png', true, 'A retired botanist catalogues scarlet orchids across an abandoned greenhouse.'],
        ['json', true, 'A deep-sea inspector tests leaking vacuum seals aboard the derelict ferry.'],
        ['renamed', true, 'The insurgent cartographer logs volcanic fractures in sealed geological journals.'],
        ['greeting', true, 'An eccentric watchmaker hoards salvaged bronze pendulums underneath the stone viaduct.'],
        ['edited', true, 'The beekeeper repairs cedar hives near frozen vineyards and keeps their snowbound paths clean.'],
        ['paraphrase', true, 'A stoic musician sketches forgotten melodies in silk-bound notebooks behind the academy.'],
        ['version', true, 'A travelling florist presses violets and heather inside worn folios at night.'],
        ['short', true, 'Silent owl'],
        ['shared-template', false, 'Shared roleplay template looks cheerful, thoughtful and ready to listen to any problem.'],
        ['name-only', false, 'The physician reconstructs fragmented medical instruments with polished bone handles.'],
        ['cross-provider', false, 'A wandering fisherman weaves coarse nets beside the basalt cliffs.'],
        ['ru-rename', true, 'Смотритель маяка чинит медный фонарь и осматривает скалистый берег перед грозой.'],
        ['ru-edit', true, 'Архивист сортирует затопленные рукописи, сушит бумагу и чинит переплёты в башне у моря.'],
        ['ru-template', false, 'Этот шаблон описывает приветливого персонажа, который любит слушать и помогает всем незнакомцам.'],
        ['ru-short', true, 'Тихий дозор'],
    ];
    function put(kind, keep, a, b) {
        const index = rows.length;
        rows.push({ ...a, avatar:'fixture-' + index + '.png' }, { ...b, avatar:'fixture-' + (index + 1) + '.png' });
        labels.set(index + ':' + (index + 1), { kind, keep });
    }
    for (let repeat = 0; repeat < 12; repeat++) {
        for (const [kind, label, base] of pairs) {
            const code = 'fixture' + repeat.toString(36) + kind.replace('-', '');
            const language = kind.startsWith('ru');
            const title = language ? 'Синтетический ' + code : 'Synthetic ' + code;
            const short = kind.includes('short');
            const anchor = repeat % 2 ? 'chronograph' : 'sextant';
            const definition = short ? base : base + ' ' + code + ' ' + anchor + '.';
            const greeting = short ? '' : language ? 'Осторожно поднимайся по лестнице мимо окна ' + code + '.'
                : 'Step carefully past the cracked window marked ' + code + '.';
            let a = row(title, { description:definition, first_mes:greeting });
            let b = row(title + ' renamed', { description:definition, first_mes:greeting });
            if (kind === 'png' || kind === 'json') {
                b = structuredClone(a);
                a.image = 'image-' + code;
                b.image = kind === 'png' ? a.image : 'another-' + code;
            } else if (kind === 'greeting') b.card.data.first_mes = 'Wait at the rope bridge and mark the boundary.';
            else if (kind === 'edited') b.card.data.description = definition.replace('frozen vineyards', 'a stony orchard');
            else if (kind === 'ru-edit') b.card.data.description = definition.replace('сушит бумагу', 'перебирает страницы');
            else if (kind === 'paraphrase') {
                b.card.data.description = 'Behind the conservatory an austere composer writes down old songs in fabric covers ' + code + '.';
                b.card.data.first_mes = 'Watch for broken glass as you enter.';
            } else if (kind === 'version') {
                a.card.data.character_version = '1.2';
                b.card.data.character_version = '2.1';
                b.card.data.first_mes = 'Meet me at the botanical exchange before dawn.';
                a.links = b.links = [{provider:'chub',id:'synthetic/' + code}];
            } else if (kind === 'shared-template' || kind === 'ru-template') {
                a.card.data.description += language ? ' Дворник собирает жасмин.' : ' A jeweler polishes rubies.';
                b.card.data.description += language ? ' Адмирал красит баркас.' : ' A courier dodges tram cars.';
                b.card.data.first_mes = '';
            } else if (kind === 'name-only' || kind === 'cross-provider') {
                b.card.data = { name:kind === 'name-only' ? title : 'Distinct ' + code,
                    description:'A grumpy cobbler makes orthopedic boots and keeps a pet salamander.', first_mes:'' };
                if (kind === 'cross-provider') {
                    a.links = [{provider:'spicychat',id:code}];
                    b.links = [{provider:'botbooru',id:code}];
                }
            }
            put(kind, label, a, b);
        }
    }
    return { rows, labels };
}

async function modules() {
    const [legacy, modern, storage] = await Promise.all([
        import('../modules/library-quality-duplicates.js'), import('../modules/duplicate-review-engine.js'),
        import('../modules/duplicate-review-storage.js'),
    ]);
    return { legacy, modern, storage };
}

async function summarize(input, method, { legacy, modern }) {
    const rows = [];
    for (const [index, item] of input.entries()) {
        const fileHash = await digest((item.image || item.avatar) + JSON.stringify(item.card));
        const cardHash = await digest(legacy.canonicalJson(item.card));
        if (method === 'legacy') {
            const links = item.links?.map(link => ({ id:link.id, providerId:link.provider }));
            const summary = await legacy.summarizeDuplicates(item.card, links, digest, fileHash);
            rows.push({ ...summary, avatar:item.avatar, cardHash, index });
        } else {
            const summary = await modern.summarizeReviewCard(item, { ...item, digest, fileHash, cardHash });
            rows.push({ ...summary, index });
        }
    }
    return rows;
}

function legacyGroups(groups) {
    const categories = { files:'png', cardData:'json', exact:'definition', identifiers:'source', content:'probable', probable:'probable' };
    return Object.entries(groups).flatMap(([key, rows]) => rows.map(row => ({
        category:categories[key], indexes:row.indexes, exact:['files','cardData','exact'].includes(key),
    })));
}

function pairsOf(groups) {
    const pairs = new Set();
    for (const { indexes } of groups) for (let left = 0; left < indexes.length; left++) for (let right = left + 1; right < indexes.length; right++) {
        const [a, b] = [indexes[left], indexes[right]].sort((a,b) => a-b);
        pairs.add(a + ':' + b);
    }
    return pairs;
}

function holdoutCorpus(lang) {
    const rows = [], labels = new Map();
    for (const kind of holdout.cases) for (let seed = 0; seed < 25; seed++) {
        const index = rows.length;
        for (const data of holdout.make(lang, seed, kind)) rows.push(row(data.name, data, { avatar:'holdout-' + rows.length + '.png' }));
        labels.set(index + ':' + (index + 1), { kind, keep:holdout.truth[kind] });
    }
    return { rows, labels };
}

async function quality(corpus, { rows, labels }, countCross = true) {
    const library = await modules();
    for (const method of ['legacy','modern']) {
        const signatures = await summarize(rows, method, library);
        const groups = method === 'legacy' ? legacyGroups(library.legacy.groupDuplicateSummaries(signatures, { includeContent:true }))
            : (await library.modern.indexDuplicateReview(signatures)).groups.map(group => ({
                indexes:group.members.map(row => row.index), category:group.category, exact:group.exact,
                eligible:group.exact && !library.modern.suggestPrimary(group).conflicts.length,
            }));
        const predictions = pairsOf(groups);
        const totals = { tp:0, fp:0, fn:0, tn:0 }, by = {};
        for (const [key, { kind, keep }] of labels) {
            const found = predictions.has(key);
            const classification = keep ? found ? 'tp' : 'fn' : found ? 'fp' : 'tn';
            totals[classification]++;
            (by[kind] ??= { tp:0, fp:0, fn:0, tn:0 })[classification]++;
        }
        const exactPairs = pairsOf(groups.filter(group => group.exact));
        const crossPairs = [...predictions].filter(key => !labels.has(key)).length;
        const eligible = method === 'modern' ? pairsOf(groups.filter(group => group.eligible)) : null;
        console.log(JSON.stringify({
            corpus, method, labeled:labels.size, ...totals, ...(countCross ? { crossPairs, totalFp:totals.fp + crossPairs } : {}), by,
            precision:rounded(100 * totals.tp / (totals.tp + totals.fp + (countCross ? crossPairs : 0))),
            labeledPrecision:rounded(100 * totals.tp / (totals.tp + totals.fp)), recall:rounded(100 * totals.tp / (totals.tp + totals.fn)),
            groups:groups.length, exactGroups:groups.filter(group => group.exact).length,
            ...(countCross ? { exactPairs:exactPairs.size, badExactPairs:[...exactPairs].filter(key => !labels.get(key)?.keep).length,
                defaultBatchPairs:eligible?.size, badDefaultBatchPairs:eligible && [...eligible].filter(key => !labels.get(key)?.keep).length } : {}),
        }));
    }
}

function scaleCorpus(count) {
    const rows = [];
    for (let index = 0; index < count; index++) {
        const group = index % 5 === 1 ? index - 1 : index;
        const term = group.toString(36).padStart(5, '0');
        const data = {
            description:`A fixture-${term} maps harbour-${term} along winter-${term} routes, checks bridge-${group%137} equipment and repairs mast-${group%997} electrical wiring in station-${group%67} before departure.`,
            first_mes:`Please follow the local gate-${term} into the observation tower.`,
            personality:'Alert, practiced, decisive and patient with new colleagues.',
        };
        const avatar = 'synthetic-' + index.toString().padStart(5,'0') + '.png';
        rows.push(row('Synthetic ' + term, data, { avatar, image:'art-' + group }));
    }
    return rows;
}

async function scale(method, count) {
    const library = await modules(), input = scaleCorpus(count);
    const result = { method, count, scans:[] };
    for (let pass = 0; pass < 2; pass++) {
        global.gc?.();
        const before = process.memoryUsage().heapUsed;
        const start = performance.now();
        const rows = await summarize(input, method, library);
        const summarizedAt = performance.now();
        const metrics = {};
        let groups, candidates, indexMs, maxProgressGap = 0, progressAt = summarizedAt;
        if (method === 'legacy') {
            groups = legacyGroups(library.legacy.groupDuplicateSummaries(rows, { includeContent:true, metrics }));
            ({ candidates, indexMs } = metrics);
        } else {
            ({ groups, candidates, indexMs } = await library.modern.indexDuplicateReview(rows, {
                onProgress() {
                    const now = performance.now();
                    maxProgressGap = Math.max(maxProgressGap, now - progressAt);
                    progressAt = now;
                },
            }));
        }
        const end = performance.now();
        result.scans.push({
            totalMs:rounded(end-start), signaturesMs:rounded(summarizedAt-start),
            indexMs:rounded(indexMs), compareAndGroupMs:rounded(end-summarizedAt-indexMs),
            candidates, groups:groups.length, heapDeltaMiB:mib(process.memoryUsage().heapUsed-before),
            maxProgressGapMs:method === 'legacy' ? rounded(end-summarizedAt) : rounded(Math.max(maxProgressGap,end-progressAt)),
        });
        if (pass === 0 && method === 'modern' && count >= 10000) {
            const { storage } = library;
            const set = groups.filter(group => group.exact).slice(0,1000);
            assert.equal(set.length, 1000);
            const start = performance.now();
            const plan = storage.prepareReview(storage.emptyReview(), set, 'confirm');
            const previewMs = performance.now()-start;
            result.batch = { groups:plan.groups, cards:plan.cards.length, previewMs:rounded(previewMs), documentKiB:rounded(Buffer.byteLength(JSON.stringify(plan.doc))/1024) };
            const signal = new AbortController();
            let last = null, cancelledAt;
            setTimeout(() => { cancelledAt = performance.now(); signal.abort(); }, 10);
            try {
                await library.modern.indexDuplicateReview(rows, { signal:signal.signal, onProgress:(phase, done) => { last = { phase, done }; } });
            } catch (error) {
                assert.equal(error.name,'AbortError');
                result.cancel = { ...last, observedAfterMs:rounded(performance.now()-cancelledAt) };
            }
        }
    }
    result.maxRssMiB = mib(process.resourceUsage().maxRSS * 1024);
    console.log(JSON.stringify(result));
}

(async () => {
    const [, , option, method, size] = process.argv;
    if (option === '--scale-worker') return scale(method, Number(size));
    await quality('7.9-stress', labeledCorpus());
    for (const language of ['en','ru']) await quality('7.3-holdout-' + language, holdoutCorpus(language), false);
    if (option === '--quality') return;
    for (const count of [1000,10000,50000]) for (const name of ['legacy','modern']) {
        const child = spawnSync(process.execPath, ['--expose-gc', __filename, '--scale-worker',name,String(count)], {encoding:'utf8'});
        assert.equal(child.status, 0, child.stderr);
        process.stdout.write(child.stdout);
    }
})().catch(error => { console.error(error); process.exitCode=1; });
