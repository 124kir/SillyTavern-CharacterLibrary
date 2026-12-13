const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./harness.cjs');
const vm = require('node:vm');

function search() {
    const { context, functions } = fixture({globals:{nameOf:card=>card.name}});
    vm.runInContext("const librarySearchText = value => String(value ?? '').normalize('NFKC').toLowerCase().trim();", context);
    functions('modules/my-library.js','localLibraryMatch','searchLocalLibraryCards');
    return (cards, query, limit) => context.searchLocalLibraryCards(cards,query,context.nameOf,limit);
}

test('library search matches visible Unicode names, authors and tags, prioritizing titles', () => {
    const lookup = search();
    const files = [
        {avatar:'1.png',name:'Other',creator:'Ёж',tags:['Фэнтези']},
        {avatar:'2.png',name:'ЁЖ',data:{creator:'Author'},tags:['Фэнтези']},
        {avatar:'3.png',name:'Another',description:'Ёж',creator_notes:'Фэнтези'},
    ];
    const result = lookup(files,'ёж',1);
    assert.equal(result.count,2);
    assert.equal(result.cards[0].avatar,'2.png');
    assert.equal(lookup(files,'ёж фэнтези').count,2);
    assert.equal(lookup(files,'author фэнтези').count,1);
    assert.equal(lookup(files,'').count,0);
});

for (const size of [4000,10000]) {
    test('bounded local search over ' + size + ' summaries', () => {
        const lookup = search();
        const cards = Array.from({length:size}, (_,i) => ({
            avatar:'synthetic' + i + '.png', name:'Card ' + i,
            creator:'Synthetic author', tags:['Research', i % 2 ? 'Garden' : 'Sailing'],
        }));
        const times = [];
        for (let i=0; i<10; i++) {
            const start = performance.now();
            const hits = lookup(cards,'synthetic sailing',12);
            times.push(performance.now()-start);
            assert.equal(hits.count,size/2);
            assert.equal(hits.cards.length,12);
        }
        times.sort((a,b)=>a-b);
        console.log(JSON.stringify({size,localSearchMedianMs:(times[4]+times[5])/2}));
    });
}
