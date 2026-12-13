const test=require('node:test');
const assert=require('node:assert/strict');

async function fixtures() {
    const {createSearchIndex,compressVector}=await import('../modules/smart-search-engine.js');
    const engine=await import('../modules/library-intelligence-engine.js');
    const now=Date.now();
    const cards=[
        {avatar:'beacon',name:'Beacon Keeper',tags:['coast','mystery'],favorite:true,activity:now-180*86_400_000,added:now-5*86_400_000},
        {avatar:'guard',name:'Coastal Guard',tags:['coast','mystery'],activity:0,added:now-10*86_400_000},
        {avatar:'guard copy',name:'Coastal Guard Variant',tags:['coast','mystery'],activity:null},
        {avatar:'scholar',name:'University Scholar',tags:['academia'],activity:now-10*86_400_000},
        {avatar:'vampire',name:'Vampire Count',tags:['horror'],activity:null},
        {avatar:'chef',name:'Village Baker',tags:['cozy'],activity:0},
        {avatar:'envoy',name:'Court Envoy',tags:['politics'],activity:undefined},
    ];
    const index=createSearchIndex(3,'a');
    for (const [avatar,vector,fields,state] of [
        ['beacon',[1,0,0],{Description:'Protects a lighthouse in the coastal village',Genres:'Mystery',Setting:'Coast',Plot:'Boats vanish in fog'},'current'],
        ['guard',[.9,.2,0],{Description:'A lighthouse and coastal patrol',Genres:'Mystery',Setting:'Coast',Relationships:'Rival allies'},'missing'],
        ['guard copy',[.91,.2,0],{Description:'A coastal patrol',Genres:'Mystery'},'missing'],
        ['scholar',[0,1,0],{Description:'A librarian investigates an academic conspiracy',Genres:'Dark academia',Setting:'University'},'current'],
        ['vampire',[0,0,1],{Description:'A predatory vampire',Genres:'Horror'},'stale'],
        ['chef',[.05,.35,.3],{Description:'A warm baker enters a village contest'},'unavailable'],
    ]) index.put({avatar,projection:{name:avatar,tags:'',fields},summaryState:state,
        ...compressVector(vector,3),embeddingId:'a'});
    const output=await import('../modules/recommendation-profile.js');
    return {engine,cards,index,now,prefs:{...output.defaultPreferences(),useFavorites:true,enabled:true}};
}

test('explicit preferences, feedback, exclusions and variety affect local recommendations',async()=>{
    const {engine,cards,index,now,prefs}=await fixtures();
    const first=engine.recommendLibrary(cards,index,{...prefs,tags:['coast'],excludedTags:['horror']},{now});
    assert.ok(first.items.slice(0,2).some(row=>row.avatar==='guard'||row.avatar==='guard copy'));
    assert.equal(first.items.filter(row=>row.avatar.startsWith('guard')).length,1,'near copies occupy one position');
    assert.ok(!first.items.some(row=>row.avatar==='vampire'));
    const changed=engine.recommendLibrary(cards,index,{...prefs,feedback:[{id:'beacon',kind:'hide'},{id:'guard',kind:'less'},{id:'scholar',kind:'like'}]},{now});
    assert.ok(!changed.items.some(row=>['beacon','guard'].includes(row.avatar)));
    assert.equal(changed.items[0].avatar,'scholar');
    const warmed=engine.recommendLibrary(cards,index,{...prefs,feedback:[{id:'scholar',kind:'more'},{id:'chef',kind:'dismiss'}]},{now});
    assert.ok(!warmed.items.some(row=>row.avatar==='chef'));
    const cold=engine.recommendLibrary(cards,null,{...prefs,enabled:false},{now});
    assert.equal(cold.signal,'cold');
    assert.ok(cold.items.length>=3);
    const unused=engine.recommendLibrary(cards,index,prefs,{shelf:'untried',now});
    assert.ok(unused.items.length>0 && unused.items.every(row=>cards.find(card=>card.avatar===row.avatar).activity===0));
    const original=index.docs.get('beacon'), similar=index.docs.get('guard');
    index.put({...original,vector:null,projection:{...original.projection,tags:'',fields:{Description:'Lighthouse coastal patrol'}}});
    index.put({...similar,vector:null,projection:{...similar.projection,tags:'',fields:{Description:'Lighthouse coastal patrol'}}});
    const untagged=cards.map(card=>({...card,tags:[]}));
    const lexical=engine.recommendLibrary(untagged,index,{useFavorites:true},{shelf:'similar',anchor:'beacon',now});
    assert.ok(lexical.items.some(row=>row.avatar==='guard' && row.reason.kind==='anchor-text'));
    const old=engine.recommendLibrary(cards,index,prefs,{shelf:'forgotten',now});
    assert.deepEqual(old.items.map(row=>row.avatar),['beacon']);
    assert.equal(engine.recommendLibrary(cards.map(card=>({...card,activity:null})),null,prefs,{shelf:'untried'}).signal,'activity-unavailable');
});

test('overview distinguishes absent data and dynamic collections update on projection replacement or removal',async()=>{
    const {engine,cards,index,now}=await fixtures();
    const initial=engine.overviewLibrary(cards,index,{now});
    assert.equal(initial.counts.total,7);
    assert.equal(initial.counts.summaries,2);
    assert.equal(initial.counts.vectors,6);
    assert.equal(initial.counts.unindexed,1);
    assert.equal(initial.counts.activityUnknown,3);
    assert.equal(initial.counts.unused,2);
    assert.equal(initial.labels.settings.find(row=>row.label==='Coast').count,2);
    assert.deepEqual(initial.themes,engine.overviewLibrary(cards,index,{now}).themes);
    assert.equal(engine.intelligenceMatches('review',cards,index),null);
    assert.deepEqual(engine.intelligenceMatches('no-summary',cards,index).sort(),['guard','guard copy','vampire']);
    assert.deepEqual(engine.intelligenceMatches('facet:settings:coast',cards,index).sort(),['beacon','guard']);
    const guard=index.docs.get('guard');
    index.put({...guard,summaryState:'current'});
    index.remove('vampire');
    assert.deepEqual(engine.intelligenceMatches('no-summary',cards,index),['guard copy']);
    assert.deepEqual(engine.intelligenceMatches('story',cards,index),['beacon']);
    assert.equal(engine.smartRule('query:'+JSON.stringify({q:'lighthouse',exclude:'horror',usage:'unused'})),true);
    assert.equal(engine.smartRule('query:{}'),false);
});
