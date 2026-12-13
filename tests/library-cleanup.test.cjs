const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');

const hash = value => createHash('sha256').update(value).digest('hex');
const ready = Promise.all([import('../modules/library-cleanup-engine.js'), import('../extras/cl-helper/fingerprint-algorithms.js')]);
const make = (name, data) => ({spec:'chara_card_v2',data:{name,...data}});
const premise = 'Festival courier hides forbidden letters inside antique municipal clocks';
const plot = 'Recover missing correspondence before the midnight festival procession departs';
function record(hash, fields) {
    return { hash, formatVersion:1, promptVersion:1, language:'en', passport:{ summary:premise, concept:premise, plot, ...fields } };
}

test('reuses card checks, flags real deficiencies and preserves short, original and unusual cards', async () => {
    const [{ analyzeCleanup, filterCleanup, DEFAULT_THRESHOLD }, signals] = await ready;
    const cases = [
        ['minimal', { first_mes:'You owe me one.' }, 0],
        ['lore', { character_book:{entries:[{content:'The last witness is a bell that tolls underwater.'}]} }, 0],
        ['unicode', { description:'借火。' }, 0],
        ['alternative', { alternate_greetings:['Your lighthouse is overdue.'] }, 0],
        ['genre', { description:'Flood inspector for a city on the back of a whale.', tags:['horror'] }, 0],
        ['long', { description:('The cartographer owes the river a stolen map. ').repeat(345) }, 0],
        ['mixed', { description:'TBD', first_mes:'The moon owes us rent.' }, 0],
        ['empty', { description:'  ', first_mes:'…' }, 72],
        ['placeholder', { description:'Lorem ipsum dolor sit amet',first_mes:'[insert greeting]' }, 68],
        ['thin', { first_mes:'Hello!' }, 40],
        ['invalid', { personality:{ faulty:true }, first_mes:'The coin remembers its last owner.' }, 42],
    ];
    const input = cases.map(([avatar, data]) => {
        const card = make(avatar, data);
        return { avatar, name:avatar, search:avatar, local:signals.cleanupLocalSignals(card),
            checks:signals.inspectCard(card).map(item => item.code), revision:hash(avatar), activity:null };
    });
    input.push({ avatar:'unsupported', name:'unsupported', search:'unsupported', checks:['card-unavailable'] });
    const { rows } = await analyzeCleanup(input,new Map());
    for (const [avatar, ,score] of cases) assert.equal(rows.find(row => row.avatar === avatar).score,score,avatar);
    assert.deepEqual(filterCleanup(rows,{minimum:DEFAULT_THRESHOLD}).map(row => row.avatar), ['empty','placeholder','invalid','thin']);
    assert.deepEqual(filterCleanup(rows,{reason:'unavailable'}).map(row => row.avatar),['unsupported']);
    assert.equal(rows.find(row => row.avatar === 'unsupported').reviewConfidence,'low');
    assert.equal(rows.find(row => row.avatar === 'minimal').summaryConfidence,'unknown');
});

test('preserves a protected copy, reuses passports only at the expected revision and bounds comparisons', async () => {
    const [{ analyzeCleanup, isProtected }, sig] = await ready;
    const key = hash('summary');
    const base = { local:sig.cleanupLocalSignals(make('original',{ description:premise })), checks:[], protected:false };
    const rows = [
        { ...base, avatar:'original', name:'A', revision:'same', cardHash:'same' },
        { ...base, avatar:'protected', name:'Z', revision:'same', cardHash:'same',protected:true },
        { ...base, avatar:'concept-a', name:'Courier', revision:'a', cardHash:'a', summary:sig.cleanupPassport(record(key),key) },
        { ...base, avatar:'concept-b', name:'Postmaster', revision:'b', cardHash:'b', summary:sig.cleanupPassport(record(key,{ relationship:'Trust hinges on keeping the letters hidden' }),key) },
        { ...base, avatar:'stale', name:'Stale', summary:sig.cleanupPassport(record(key),'changed') },
    ];
    const result = await analyzeCleanup(rows,new Map());
    const find = id => result.rows.find(row => row.avatar === id);
    assert.equal(find('protected').score,0);
    assert.ok(isProtected(find('protected'),new Map()));
    assert.deepEqual(find('original').signals,[{code:'png',match:'protected',points:66}]);
    assert.equal(find('concept-a').signals[0].match,'concept-b');
    assert.equal(find('concept-a').score,12);
    assert.equal(find('concept-a').summaryConfidence,'medium');
    const strict = await analyzeCleanup(rows,new Map(),{similarityThreshold:1});
    assert.equal(strict.rows.find(row => row.avatar === 'concept-a').score,0);
    assert.deepEqual(find('stale').summary,{state:'stale'});
    assert.equal(sig.cleanupPassport({...record(key),promptVersion:2},key).state,'unavailable');
    const crowded = Array.from({length:1024}, (_,i) => ({...base, avatar:'avatar'+i, name:'Name'+i, summary:rows[2].summary}));
    const stress = await analyzeCleanup(crowded,new Map());
    assert.equal(stress.comparisons,0);
    assert.equal(stress.rows.some(row => row.score),false);
});
