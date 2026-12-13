
const vm = require('node:vm');
const { performance } = require('node:perf_hooks');
const { fixture, source } = require('../tests/harness.cjs');

function c(id, name, tags, creator, tagline = '', description = '') {
    return { id, name, tags: tags.split(', '), creator, tagline, description };
}
const development = [
    c('t1', 'Florence Sato', 'gardening, greenhouse', 'Pike', 'Orchid propagation in a glasshouse'),
    c('t2', 'Glasshouse Curator', 'botany, orchids', 'Day', 'A horticulturist studies orchid propagation'),
    c('t3', 'Rooftop Gardner', 'gardening, orchids', 'Wynn', 'Rooftop orchids under neon lights'),
    c('t4', 'Pavement Designer', 'city, design', 'Day', 'Flower shapes in a concrete plaza'),
    c('t5', 'Дозорный', 'порт, шторм', 'Лана', 'Шторм, маяк и вечерний дозор'),
    c('t6', 'Капитан маяка', 'порт, маяк', 'Ася', 'Смотритель маяка ведёт журнал'),
    c('t7', 'Катер Берег', 'море, шторм', 'Феликс', 'Спасатели в шторм'),
    c('t8', 'Часовщик', 'город, часы', 'Лана', 'Дозор улиц после закрытия лавки'),
    c('t9', 'Static Radio', 'radio, mystery', 'Wynn', 'A cryptic radio signal'),
    c('t10', 'AM Listening Club', 'radio, hobby', 'Gray', 'Collecting old receivers'),
    c('t11', 'Orchid Singer', 'music, concert', 'Pike', 'A jazz singer named Orchid'),
    c('t12', 'Пекарь на юге', 'рынок, ремесло', 'Ася', 'Пекарня у шумного рынка'),
];
const tune = [
    ['orchid propagation', 't1', ['t2', 't3']],
    ['маяк море шторм', 't5', ['t6', 't7']],
    ['radio', 't9', ['t10']],
    ['часы ремесло', 't8', ['t12']],
];

// Independent topics, entities and authors. Relevance labels are fixed before measuring.
const holdout = [
    c('h01', 'Mara at the Valve', 'submarine, mechanical', 'Inez', 'Submarine salvage in an abyssal trench'),
    c('h02', 'Trench Engineer', 'submersible, pressure', 'North', 'Repairing an abyssal station underwater', 'A salvage dive with a pressure suit'),
    c('h03', 'Drowned Rig Surveyor', 'diving, salvage', 'Tor', 'Mechanical recovery beneath the continental shelf'),
    c('h04', 'Submarine Sandwich Maker', 'food, market', 'Gill', 'Lunch at a kiosk'),
    c('h05', 'Submarine History Lecturer', 'history, museum', 'Inez', 'An exhibition about naval engines'),
    c('h06', 'Night Bass Club', 'jazz, bass', 'Riley', 'Upright bass and improvisation after midnight'),
    c('h07', 'Midnight Jam', 'music, jazz', 'Wallace', 'An upright bass session in a basement'),
    c('h08', 'Asha on the Double Bass', 'jazz, conservatory', 'Hale', 'Improvisation coach with a double bass'),
    c('h09', 'Lake Bass Angler', 'fish, bass', 'Riley', 'Fishing for bass from a midnight dock'),
    c('h10', 'Bass Lure Merchant', 'fish, market', 'Gill', 'A shop selling handmade lures for bass'),
    c('h11', 'Курьер у реактора', 'криогеника, космос', 'Уна', 'Доставляет образцы в криохранилище'),
    c('h12', 'Архивист холода', 'криогеника, лаборатория', 'Фая', 'Сканирует образцы в морозильном блоке'),
    c('h13', 'Станция Полюс', 'арктика, образцы', 'Эрик', 'Долгое хранение образцов во льду'),
    c('h14', 'Космический торговец', 'космос, рынок', 'Уна', 'Продаёт реакторы и запасные детали'),
    c('h15', 'Морозный ярмарочник', 'сказка, мороз', 'Рада', 'Торговец льдом во время праздника'),
    c('h16', 'Сова в поместье', 'поместье, тайна', 'Ян', 'Готическая история о портретах и шантаже'),
    c('h17', 'Галерея наследницы', 'поместье, искусство', 'Фая', 'Семейный портрет и наследство вызывают скандал'),
    c('h18', 'Ключ от чердака', 'тайна, поместье', 'Рада', 'Старая усадьба скрывает переписку семьи'),
    c('h19', 'Аукцион картин', 'искусство, рынок', 'Эрик', 'Продажа современных портретов на аукционе'),
    c('h20', 'Детектив отдела налогов', 'тайна, город', 'Фая', 'Расследует скандал с городским бюджетом'),
    c('h21', 'Maud by the Station', 'railway, suspense', 'Hale', 'A missing conductor at a railway station'),
    c('h22', 'Signal Box', 'railway, thriller', 'Gill', 'A dispatcher on a fogbound railroad'),
    c('h23', 'Ticket to Marrow', 'railway, mystery', 'Gill', 'A stolen rail ticket and a vanished passenger'),
    c('h24', 'Robotic Train Set', 'hobby, robots', 'Wallace', 'A hobbyist collecting tram models'),
    c('h25', 'Desert Courier', 'travel, sunset', 'Hale', 'A rider carries letters between desert villages'),
    c('h26', 'Садовница во дворе', 'сад, ремесло', 'Рада', 'На огороде растут томаты и мята'),
    c('h27', 'Ботаник из теплицы', 'сад, оранжерея', 'Эрик', 'В теплице рассада нижнего яруса'),
    c('h28', 'Вера и грядки', 'сад, рынок', 'Ян', 'Выращивает овощи на крыше'),
    c('h29', 'Мята и бархат', 'рынок, музыка', 'Ян', 'Певица Мята играет в подвальном театре'),
    c('h30', 'Теплица Памяти', 'фантастика, тайна', 'Уна', 'Оранжерея скрывает дневники экспедиции'),
    c('h31', 'Port Engineer', 'harbor, mechanical', 'Tor', 'Repairs crane motors ashore by day'),
    c('h32', 'Историк трамвая', 'музей, транспорт', 'Эрик', 'Городские трамваи и архив'),
    c('h33', 'Farm Bassline', 'music, ambient', 'Wallace', 'Electronic bass in a farm recording'),
    c('h34', 'Сад камней', 'искусство, сад', 'Фая', 'Скульптуры на открытой площадке'),
];
const evaluation = [
    ['submarine salvage abyssal trench', 'h01', ['h02', 'h03']],
    ['bass', 'h06', ['h07', 'h08']],
    ['криогеника', 'h11', ['h12', 'h13']],
    ['Мне нужен персонаж для тихой истории в старом поместье, где портрет семьи и её тайна важнее аукциона и большого города', 'h16', ['h17', 'h18']],
    ['I would like a character with a story about a missing passenger and a fogbound railway station in a suspense setting, with a believable mystery', 'h21', ['h22', 'h23']],
    ['овощеводство на городских крышах', 'h26', ['h27', 'h28']],
    ['to the and of that for this character is with on an excellent superb underwater salvage dive', 'h01', ['h02', 'h03']],
    ['темп и джаз improvisation upright bass', 'h06', ['h07', 'h08']],
];

function seeded(seed) {
    return () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
    };
}

function legacy(cards) {
    const context = vm.createContext({ allCharacters: cards, getTags: card => card.tags, getCharField: (card, name) => card[name] });
    const file = source('app/library.js');
    vm.runInContext(file.slice(file.indexOf('const COMMON_SKIP_WORDS ='), file.indexOf('let _relatedSearchId')), context);
    const run = vm.runInContext('calculateRelatednessScore', context);
    return (anchor, pool, size) => pool.map(card => ({ card, score: run(anchor, card).score }))
        .filter(row => row.score > 0).sort((a, b) => b.score - a.score).slice(0, size).map(row => row.card);
}

function bm25(model, pool, query, size, useIdf) {
    const docs = pool.map(card => [card.name, card.tags.join(' '), card.creator, card.tagline, card.description]
        .flatMap(field => [...model.terms(field)]));
    const mean = docs.reduce((sum, tokens) => sum + tokens.length, 0) / docs.length || 1;
    const queryTerms = [...model.terms(query)];
    const idf = queryTerms.map(term => {
        const frequency = docs.filter(tokens => tokens.includes(term)).length;
        return useIdf ? Math.log1p((docs.length - frequency + .5) / (frequency + .5)) : 1;
    });
    return pool.map((card, i) => {
        let score = 0;
        queryTerms.forEach((term, j) => {
            const tf = docs[i].filter(token => token === term).length;
            if (tf) score += useIdf ? idf[j] * tf * 2.2 / (tf + 1.2 * (.25 + .75 * docs[i].length / mean)) : 1;
        });
        return { card, score };
    }).sort((a, b) => b.score - a.score).slice(0, size).map(row => row.card);
}

function metrics(rows, relevant, payload) {
    const relevance = rows.map(card => relevant.includes(card.id) ? 1 : 0);
    const dcg = values => values.reduce((sum, hit, i) => sum + hit / Math.log2(2 + i), 0);
    const correct = relevance.reduce((sum, hit) => sum + hit, 0);
    return {
        precision: correct / 5,
        recall: correct / relevant.length,
        ndcg: dcg(relevance) / dcg(relevant.map(() => 1)),
        authors: new Set(rows.map(card => card.creator)).size,
        tagGroups: new Set(rows.map(card => card.tags.slice().sort().join('|'))).size,
        ...payload,
    };
}

async function compare(model, recommender, cards, queries, tuneOnly = false) {
    const scores = new Map();
    const related = legacy(cards);
    const size = 5;
    for (const [query, anchorId, relevant] of queries) {
        const anchor = cards.find(card => card.id === anchorId);
        const pool = cards.filter(card => card.id !== anchorId);
        const index = await model.createRecommendationIndex()(pool);
        // Average twenty independent deterministic random draws per query.
        for (let repeat = 1; repeat <= 20; repeat++) {
            const variants = {
                Random: () => model.randomSample(pool, size, seeded(repeat * 101 + anchorId.charCodeAt(1))),
                Related: () => related(anchor, pool, size),
                Relevance: () => model.sampleForQuery(index, query, size, 'relevance', { random: seeded(repeat * 433) }),
                Hybrid: () => model.sampleForQuery(index, query, size, 'hybrid', { exploration: 40, random: seeded(repeat * 433) }),
            };
            if (tuneOnly) {
                variants['Unweighted overlap'] = () => bm25(model, pool, query, size, false);
                variants['BM25'] = () => bm25(model, pool, query, size, true);
            }
            for (const [name, run] of Object.entries(variants)) {
                const start = performance.now();
                const selected = await run();
                const ms = performance.now() - start;
                const formatted = selected.map(card => ({ ...card, data: { creator: card.creator } }));
                const lines = await recommender.buildCharacterListAsync(formatted, { includeTags: true, includeCreator: true, includeTagline: true });
                const messages = recommender.buildMessages(query, lines.map(line => ({ line })), size);
                const payload = { bytes: Buffer.byteLength(JSON.stringify({ messages })), tokens: model.estimateInputTokens([messages]), ms };
                if (!scores.has(name)) scores.set(name, []);
                scores.get(name).push(metrics(selected, relevant, payload));
            }
        }
    }
    return Object.fromEntries([...scores].map(([name, values]) => [name,
        Object.fromEntries(Object.keys(values[0]).map(metric => [
            metric, Number((values.reduce((sum, row) => sum + row[metric], 0) / values.length).toFixed(3)),
        ]))]));
}

async function main() {
    const env = fixture({
        real: ['modules/recommendation-ranking.js', 'modules/recommendation-review.js'],
        stubs: { 'modules/core-api.js': {
            getCharacterName: card => card.name,
            getCharacterTags: card => card.tags,
            // The synthetic corpus uses plain text; template emulation only implements textContent.
            getDisplayTagline: card => card.tagline,
        } },
        globals: {
            TextEncoder, DOMException, performance,
            document: { createElement: () => ({ set innerHTML(value) { this.content = { textContent: value }; } }) },
        },
    });
    const model = { ...await env.load('modules/recommendation-ranking.js'), ...await env.load('modules/recommendation-review.js') };
    const recommender = await env.load('modules/recommender.js', '\nexport { buildMessages, buildCharacterListAsync };');
    const result = {
        development: await compare(model, recommender, development, tune, true),
        holdout: await compare(model, recommender, holdout, evaluation),
    };
    console.log(JSON.stringify(result, null, 2));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
