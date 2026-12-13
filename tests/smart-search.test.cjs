const test = require('node:test');
const assert = require('node:assert/strict');

test('search projections use current passport evidence and exclude private or unrelated fields', async () => {
    const {projectSearchCard}=await import('../extras/cl-helper/fingerprint-algorithms.js');
    const {cardEmbeddingText,parseSearchQuery}=await import('../modules/smart-search-engine.js');
    const card = {spec:'chara_card_v2', data:{name:'Lighthouse keeper',description:'Solitary warden',tags:['coast'],
        creator_notes:'Author note', system_prompt:'Injected prompt',extensions:{hidden:'private'}, first_mes:'Welcome.'},chat:'Secret conversation'};
    const text=cardEmbeddingText(projectSearchCard(card,{relationship:'wary friendship',setting:'foggy harbor'}));
    assert.match(text,/wary friendship/);
    assert.doesNotMatch(text,/private|Injected|conversation|Author note/);
    assert.equal(projectSearchCard({spec:'unsupported',data:{name:'x'}},null),null);
    assert.deepEqual(parseSearchQuery('near the harbor; a rescuer without "violent horror"', 'vampire;time travel'),
        {clauses:['near the harbor','a rescuer'],negative:['vampire','time travel','violent horror']});
    assert.deepEqual(parseSearchQuery('Маяк без вампиров'),{clauses:['Маяк'],negative:['вампиров']});
});

test('hybrid ranking respects exact exclusions, app filters and updated or deleted vector rows', async () => {
    const {createSearchIndex,compressVector}=await import('../modules/smart-search-engine.js');
    const index=createSearchIndex(3);
    const add=(avatar,v,text)=>index.put({avatar,projection:{name:avatar,tags:'',fields:{Description:text}},summaryState:'missing',...compressVector(v,3)});
    add('a',[1,0,0],'lighthouse and vampire');
    add('b',[.85,.3,0],'beacon keeper on the coast');
    add('c',[0,0,1],'academic archive');
    add('d',[0,1,0],'a lighthouse on a rocky coast');
    assert.equal(index.search({clauses:['lighthouse'],positive:[[1,0,0]],exclude:['vampire']})[0].avatar,'b');
    assert.deepEqual(index.search({similar:'b',allowed:['b','c']}).map(row=>row.avatar),['c']);
    assert.equal(index.search({clauses:['archive']})[0].avatar,'c');
    index.remove('c');
    assert.deepEqual(index.search({clauses:['archive']}),[]);
    add('b',[0,0,1],'new archive');
    assert.equal(index.search({clauses:['archive']})[0].avatar,'b');
    assert.throws(()=>compressVector([1,0],3),/vector/);
    assert.throws(()=>compressVector([0,0,0],3),/vector/);
});
