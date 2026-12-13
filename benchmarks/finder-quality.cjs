const assert = require('node:assert/strict');
const { fixture } = require('../tests/harness.cjs');

const ids = ['spicychat','chartavern','botbooru'];
const K = 5;
const rows = [
    [0,'fog-merchant','Fog and Lighthouse Merchant','lighthouse fog trading','Sells lamps to the station. Never worked as a keeper.'],
    [1,'fog-princess','The Fog Lighthouse Princess','lighthouse fog ocean','A vampire queen owns the cliffs.'],
    [2,'beacon-dog','Beacon Fog Dog','lighthouse fog dog','A friendly rescue dog.'],
    [0,'elara','Elara of the Signal Tower','signal tower beacon navigator','Elara is a lighthouse keeper who can navigate fog.'],
    [1,'mai','Mai and the Reef Bell','beacon coast reef caretaker','Mai is a lighthouse keeper with no navigation training.'],
    [2,'murad','Murad on Watch','signal tower coastal caretaker','Murad is a lighthouse keeper who can navigate fog.'],
    [0,'tallis','Tallis of the Light','lighthouse ocean guard','Tallis guards visitors at the station.'],
    [0,'rose-crown','The Rose Healer Queen','herbal healer court elixir','A court actor portrays a healer.'],
    [1,'remedy-shop','Remedy and Poison Shop','herbal healer herbalist','An alchemist who sells remedies and poisons.'],
    [2,'garden-robot','Herb Garden Automaton','herbal healer herbalist','Tends flowers, with no medical knowledge.'],
    [0,'sadi','Sadi of the Reedlands','field medic apothecary swamp','Sadi is a herbal healer who treats poisoned travelers.'],
    [1,'lina','Lina of the Medic Grove','apothecary field medic','Lina is a herbal healer who also brews lethal poison.'],
    [2,'bennet','Bennet in the Marsh','apothecary wound care','Bennet is a herbal healer who treats poisoned travelers.'],
    [2,'moss','Moss at the Clinic','herbal rescue clinic','Moss is a herbal healer who treats sore throats.'],
    [0,'museum','Map Cartographer Exhibit','cartographer map museum архив','A museum exhibit about cartography.'],
    [1,'map-thief','Lost Map Cartography Thief','cartographer map thief','A thief steals maps, and is a pirate.'],
    [2,'clock-map','Magic Map Clock','cartographer map artifact','A magic clock plots the passing seasons.'],
    [0,'ola','Ола из подземелья','cave surveyor explorer карта','Ola is a cartographer who surveys caves.'],
    [1,'bram','Bram with the Compass','cave surveyor guild','Bram is a cartographer who surveys caves.'],
    [2,'ira','Ira and the Atlas','surveyor explorer explorer картограф','Ira is a cartographer who maps valleys.'],
    [0,'pirate-map','The Private Atlas','cave surveyor explorer','She is a cartographer who surveys caves and is a pirate.'],
    [0,'train-toy','Train Mechanic Toy','train mechanic locomotive engine','An advertising mascot for model trains.'],
    [1,'inspector','Train Inspector','train mechanic locomotive railway','Inspects the station ticket vending machines.'],
    [2,'flatbread','Train Bistro Mechanic','train mechanic locomotive','The cook made a steam-shaped bread oven.'],
    [0,'jen','Jen in the Engine Shed','railway repair steam fitter','Jen is a train mechanic who repairs steam engines.'],
    [1,'rui','Rui at the Roundhouse','railway repair steam railway мастер','Rui is a train mechanic who repairs steam engines.'],
    [2,'nika','Ника из депо','railway repair railway engineer поезда','Nika is a train mechanic who works on diesels.'],
    [2,'mika','The Retired Mechanic','steam rail train mechanic','Mika was a train mechanic who now maintains road vehicles.'],
].map(([source,id,name,intro,definition]) => ({
    provider:ids[source], id, name, intro, definition, tags:intro.split(' '),
}));

const intents = [
    {
        en:['Find a lighthouse keeper who can ideally navigate fog. No vampires.','lighthouse keeper','navigate fog','vampires'],
        ru:['Ищу смотрителя маяка, желательно умеющего ориентироваться в тумане, без вампиров.','смотрителя маяка','ориентироваться в тумане','вампиров'],
        queries:['lighthouse keeper','signal tower beacon'], label:{elara:2,murad:2,mai:1},
        present:['a lighthouse keeper','navigate fog','vampire queen'],
    },
    {
        en:['A herbal healer who ideally treats poisoned travelers. Exclude brewers of lethal poison.','herbal healer','treats poisoned travelers','brewers of lethal poison'],
        ru:['Нужен травник, который желательно лечит отравленных путников, без варщиков смертельного яда.','травник','лечит отравленных путников','варщиков смертельного яда'],
        queries:['herbal healer','apothecary field medic'], label:{sadi:2,bennet:2,moss:1},
        present:['is a herbal healer','treats poisoned travelers','brews lethal poison'],
    },
    {
        en:['A cartographer to travel with, ideally one who surveys caves. No pirates.','cartographer','surveys caves','pirates'],
        ru:['Хочу картографа, желательно того, кто исследует пещеры, исключая пиратов.','картографа','исследует пещеры','пиратов'],
        queries:['cartographer map','cave surveyor'], label:{ola:2,bram:2,ira:1},
        present:['is a cartographer','surveys caves','is a pirate'],
    },
    {
        en:['I need an active train mechanic, preferably someone who repairs steam engines.','active train mechanic','repairs steam engines'],
        ru:['Нужен действующий мастер по ремонту поездов, желательно чинит паровые двигатели.','действующий мастер по ремонту поездов','чинит паровые двигатели'],
        queries:['train mechanic','railway repair'], label:{jen:2,rui:2,nika:1},
        present:['is a train mechanic','repairs steam engines'],
    },
];

const words = value => value.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [];
const bytes = value => Buffer.byteLength(JSON.stringify(value));
function catalog(id, measured, fail) {
    return {
        id, sorts:{ relevance:'Relevance' },
        async search({ query, page, request }) {
            await request('Search page', async () => {
                measured.catalogBytes += bytes({ query, page });
                return new Response(null, { status:fail ? 503 : 200 });
            });
            if (fail) throw Object.assign(new Error('Fixture source unavailable'), { status:503 });
            const tokens = new Set(words(query));
            const found = rows.filter(card => card.provider === id).map(card => ({
                card, score:words(card.name + ' ' + card.intro).filter(word => tokens.has(word)).length,
            })).filter(entry => entry.score).sort((a,b) => b.score - a.score);
            return { items:found.slice((page - 1) * 3, page * 3).map(({ card }) => {
                const { definition, ...listing } = card;
                return listing;
            }), hasMore:found.length > page * 3 };
        },
        async details(item, _signal, request) {
            await request('Public details', async () => {
                measured.catalogBytes += bytes({ id:item.id });
                return new Response();
            });
            return { fields:{ definition:rows.find(row => row.id === item.id).definition } };
        },
    };
}

function planFor(intent, lang) {
    const [,required,desired,excluded] = intent[lang];
    const [main, alternate] = intent.queries;
    return { theme:required, required:[required], desired:[desired], excluded:excluded ? [excluded] : [],
        terms:[main], alternatives:[alternate], tags:[], queries:{} };
}

function mock(intent, lang, measured) {
    return { send:async (messages, _signal, output) => {
        measured.aiCalls++;
        measured.messageBytes += bytes(messages);
        measured.output += output;
        const payload = JSON.parse(messages[1].content);
        if (payload.request) return JSON.stringify(planFor(intent, lang));
        return JSON.stringify(payload.candidates.map(({ id, fields }) => ({
            id, e:intent.present.flatMap((q, i) => fields.definition?.includes(q) ? [{ i, s:i === 2 ? 'x' : 'm', f:'definition', q }] : []),
        })));
    } };
}

function metrics(cards, labels) {
    const grades = cards.slice(0, K).map(card => labels[card.id] || 0);
    const relevant = grades.filter(Boolean).length;
    const ideal = Object.values(labels).sort((a,b) => b - a).slice(0,K);
    const dcg = values => values.reduce((sum, grade, i) => sum + ((2 ** grade) - 1) / Math.log2(i + 2), 0);
    return { precision:relevant / K, recall:relevant / Object.keys(labels).length, ndcg:dcg(grades) / dcg(ideal),
        mandatoryAtK:relevant / K, topSatisfies:grades[0] > 0 ? 1 : 0 };
}

async function compare(api, intent, lang, mode, fail = '') {
    const counted = { catalogBytes:0, aiCalls:0, messageBytes:0, output:0, requests:0, candidates:0, details:0 };
    const adapters = ids.map(id => catalog(id, counted, fail === id));
    const connection = mock(intent, lang, counted);
    const query = intent[lang][0];
    const request = (_label, send) => { counted.requests++; return send(); };
    let cards;
    let state = 'complete';
    if (mode === 'Multi-stage') {
        const engine = new api.FinderSearch(adapters);
        await engine.prepare({ query, sources:ids, depth:'Balanced', connection, approve:async () => true });
        await engine.search(engine.session.plan);
        const { used, limits, stage } = engine.session;
        assert.ok(Object.keys(limits).filter(key => key !== 'seconds').every(key => used[key] <= limits[key]));
        assert.equal(used.bytes, counted.messageBytes);
        assert.equal(used.ai, counted.aiCalls);
        assert.equal(used.output, counted.output);
        counted.requests = used.requests;
        counted.details = used.details;
        counted.candidates = used.candidates;
        state = stage;
        cards = engine.results(engine.session).map(row => row.item);
    } else {
        const plan = mode === 'Text' ? null : JSON.parse(await connection.send(api.planningMessages(query, ids), null, 1200));
        const pages = await Promise.all(adapters.map(adapter => adapter.search({ query:plan?.terms[0] ?? query, page:1, request })));
        cards = [0,1,2].flatMap(i => pages.map(page => page.items[i]).filter(Boolean));
        counted.candidates = cards.length;
        if (mode === 'Preselection') {
            const needs = api.characteristics(plan);
            const candidates = cards.map(item => {
                const fields = api.publicEvidence(item);
                return { item, fields, evidence:api.lexicalEvidence(needs,fields) };
            });
            cards = (await api.rankFinderRows(candidates, plan, needs)).map(row => row.item);
        }
    }
    return { ...metrics(cards, intent.label), ...counted, state, top:cards.slice(0,K).map(card => card.id) };
}

(async () => {
    const vm = fixture({ real:[
        'modules/providers/finder-plan.js','modules/providers/discovery-search.js',
        'modules/providers/botbooru/download-queue.js','modules/recommendation-ranking.js',
    ], globals:{ TextEncoder, DOMException } });
    const api = { ...await vm.load('modules/providers/finder-search.js'), ...await vm.load('modules/providers/finder-plan.js') };
    const results = [];
    for (const intent of intents) for (const lang of ['en','ru']) {
        for (const mode of ['Text','Planned','Preselection','Multi-stage','One source down']) {
            const failed = mode === 'One source down';
            const result = await compare(api,intent,lang,failed ? 'Multi-stage' : mode,failed ? 'chartavern' : '');
            if (failed) assert.equal(result.state, 'partial');
            else assert.equal(result.state, 'complete');
            results.push({ lang, mode, query:intent[lang][0], ...result });
        }
    }
    const group = (lang, mode) => {
        const items = results.filter(row => row.mode === mode && (lang === 'all' || row.lang === lang));
        const average = key => Math.round(items.reduce((sum, row) => sum + row[key], 0) / items.length * 1000) / 1000;
        return Object.fromEntries(['precision','recall','ndcg','mandatoryAtK','topSatisfies','requests','details','candidates',
            'aiCalls','catalogBytes','messageBytes','output'].map(key => [key,average(key)]));
    };
    const modes = [...new Set(results.map(row => row.mode))];
    const average = Object.fromEntries(['all','en','ru'].map(lang => [lang, Object.fromEntries(modes.map(mode => [mode,group(lang,mode)]))]));
    console.log(JSON.stringify({ cards:rows.length, queries:intents.length * 2, k:K, average, results }, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });
