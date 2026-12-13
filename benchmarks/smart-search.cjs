const assert = require('node:assert/strict');
const { cards,queries } = require('../tests/smart-search-fixtures.cjs');
const host = process.env.CL_EMBED_BENCH_HOST || 'http://127.0.0.1:11439';
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(host)) throw Error('Use an isolated loopback Ollama');
const dimensions = 768;

function score(results,want) {
    const top = results.slice(0,10);
    const gold = new Set(Array.isArray(want) ? want : cards.filter(card=>card.label===want).map(card=>card.id));
    const relevant = gold.size;
    const gain = top.map(row=>gold.has(row)?1:0);
    return { precision:gain.reduce((a,b)=>a+b,0)/10, recall:gain.reduce((a,b)=>a+b,0)/relevant,
        ndcg:gain.reduce((a,b,i)=>a+b/Math.log2(i+2),0) /
            Array.from({length:Math.min(relevant,10)},(_,i)=>1/Math.log2(i+2)).reduce((a,b)=>a+b,0) };
}
async function real(engine,projectSearchCard,scale = 0) {
    const tags=await (await fetch(host+'/api/tags')).json();
    const model = tags.models.find(entry=>entry.name==='embeddinggemma:latest');
    assert.ok(model?.digest);
    async function embed(texts) {
        const response = await fetch(host+'/api/embed',{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({model:model.name,input:texts}),signal:AbortSignal.timeout(120000)});
        if (!response.ok) throw new Error('Local model HTTP '+response.status);
        const data = await response.json();
        assert.equal(data.embeddings.length,texts.length);
        return data.embeddings;
    }
    const index = engine.createSearchIndex(dimensions);
    const source = scale ? Array.from({length:scale},(_,i)=>{
        const card=cards[i%cards.length];
        return {...card,id:'scale-'+i,name:card.name+' '+i,fields:{...card.fields,description:card.fields.description+' District '+i}};
    }) : cards;
    const projections = source.map(card=>projectSearchCard({ data:{name:card.name,...card.fields}},card.summary ? { summary:card.summary } : null));
    const started = performance.now();
    for(let i=0;i<source.length;i+=8) {
        const vectors = await embed(projections.slice(i,i+8).map(engine.cardEmbeddingText));
        for(const [offset,vector] of vectors.entries()) {
            const position = i+offset;
            index.put({avatar:source[position].id,projection:projections[position],summaryState:source[position].summary?'current':'missing',
                ...engine.compressVector(vector,dimensions)});
        }
    }
    const indexMs = performance.now()-started;
    if (scale) {
        console.log(JSON.stringify({source:'actual model',digest:model.digest,dimensions,cards:index.docs.size,indexMs,
            docsPerSecond:index.docs.size/(indexMs/1000)}));
        return;
    }
    const aggregate = {normal:[],bm25:[],hybrid:[]};
    for (const request of queries) {
        const parsed = engine.parseSearchQuery(request.q,request.exclude);
        const allText = [...parsed.clauses,...parsed.negative];
        const start = performance.now();
        const vectors = await embed(allText.map(text=>engine.QUERY_PREFIX+text));
        const queryMs = performance.now()-start;
        const params = {clauses:parsed.clauses,exclude:parsed.negative,limit:10};
        // The native default search tests literal inclusion against searchable title and tags here.
        const norm = cards.filter(card=>[card.name,...card.fields.tags].some(field=>field.toLowerCase().includes(request.q.toLowerCase()))).map(card=>card.id);
        const bm25 = index.search(params).map(row=>row.avatar);
        const hybrid = index.search({...params,positive:vectors.slice(0,parsed.clauses.length),negative:vectors.slice(parsed.clauses.length)}).map(row=>row.avatar);
        const result = Object.fromEntries(Object.entries({normal:norm,bm25,hybrid}).map(([name,ranking])=>[name,score(ranking,request.want)]));
        for (const key of Object.keys(result)) aggregate[key].push(result[key]);
        console.log(JSON.stringify({query:request.q,queryMs,top:hybrid.slice(0,5),...result}));
    }
    const { recommendLibrary,overviewLibrary }=await import('../modules/library-intelligence-engine.js');
    const cardsForRanking=cards.map(card=>({avatar:card.id,name:card.name,tags:card.fields.tags,favorite:card.id==='lighthouse-0'}));
    for (const [name,profile] of [
        ['favorite',{useFavorites:true,diversity:.55}],
        ['feedback',{useFavorites:false,feedback:[{id:'clinic-0',kind:'like'},{id:'vampire-0',kind:'hide'},{id:'diplomat-0',kind:'less'}],diversity:.5}],
        ['cold',{enabled:false,diversity:.8}],
    ]) {
        const {items,signal}=recommendLibrary(cardsForRanking,index,profile,{limit:8});
        assert.ok(items.every(item=>item.avatar!=='vampire-0') || name!=='feedback');
        const expected=name==='favorite'?'lighthouse':name==='feedback'?'clinic':null;
        const labels=items.map(item=>cards.find(card=>card.id===item.avatar).label);
        console.log(JSON.stringify({recommendationEvidence:name,signal,items:items.map(item=>item.avatar),
            matchedTop2:expected ? labels.slice(0,2).filter(label=>label===expected).length : null,
            distinctLabels:new Set(labels).size}));
    }
    const overview=overviewLibrary(cardsForRanking,index);
    const gold=new Map(cards.map(card=>[card.id,card.label]));
    let assigned=0, majority=0;
    for (const group of overview.themes.groups) {
        const labels=new Map();
        for (const avatar of group.avatars) labels.set(gold.get(avatar),(labels.get(gold.get(avatar)) ?? 0)+1);
        assigned+=group.count;
        majority+=Math.max(...labels.values());
    }
    const removed=index.docs.get('hard-vet');
    index.remove(removed.avatar);
    const changed=overviewLibrary(cardsForRanking.filter(row=>row.avatar!==removed.avatar),index);
    assert.ok(!changed.themes.groups.some(group=>group.avatars.includes(removed.avatar)));
    index.put(removed);
    assert.deepEqual(overviewLibrary(cardsForRanking,index).themes,overview.themes);
    console.log(JSON.stringify({clusterEvidence:overview.themes.sample,unassigned:overview.themes.unassigned,
        majorityLabelShare:majority/assigned,restored:true,representativeLabels:overview.themes.groups.map(group=>group.label)}));
    console.log(JSON.stringify({source:'actual model',digest:model.digest,dimensions,cards:cards.length,indexMs,metrics:
        Object.fromEntries(Object.entries(aggregate).map(([name,results])=>[name,Object.fromEntries(['precision','recall','ndcg'].map(metric=>[
            metric,results.reduce((a,b)=>a+b[metric],0)/results.length,
        ]))]))}));
}

async function synthetic(engine,projectSearchCard,n) {
    const index=engine.createSearchIndex(dimensions);
    const prepared=cards.map((card,i)=>{
        const vector = Array.from({length:dimensions},(_,axis)=>Math.sin((i+1)*(axis+1)/7)+Math.cos(axis+i*15));
        return { projection:projectSearchCard({data:{name:card.name,...card.fields}},null), ...engine.compressVector(vector,dimensions) };
    });
    const begin = performance.now();
    for (let i=0;i<n;i++) {
        const card=prepared[i%prepared.length];
        index.put({...card,avatar:'fixture-'+i, projection:{...card.projection,name:card.projection.name+' '+i}});
    }
    const indexMs=performance.now()-begin;
    const query = Array.from({length:dimensions},(_,axis)=>Math.sin((axis+1)/7)+Math.cos(axis));
    const times=[];
    for (let i=0;i<10;i++) {
        const start=performance.now();
        assert.equal(index.search({clauses:['harbor and missing heiress'],positive:[query],limit:160}).length,160);
        times.push(performance.now()-start);
    }
    const old = index.docs.get('fixture-0');
    const start = performance.now();
    index.remove('fixture-0');
    index.put({...old,projection:{...old.projection,name:'Changed fixture'}});
    const updateMs=performance.now()-start;
    const bytes=[...index.docs.values()].reduce((sum,doc)=>sum+doc.vector.byteLength+Buffer.byteLength(JSON.stringify(doc.projection)),0);
    console.log(JSON.stringify({source:'synthetic vectors',n,indexMs,updateMs,queryP90Ms:times.sort((a,b)=>a-b)[8],logicalBytes:bytes,
        heapMiB:process.memoryUsage().heapUsed/1048576,peakRssMiB:process.resourceUsage().maxRSS/1024}));
}
(async ()=>{
    const engine = await import('../modules/smart-search-engine.js');
    const {projectSearchCard}=await import('../extras/cl-helper/fingerprint-algorithms.js');
    if (process.argv.includes('--real')) await real(engine,projectSearchCard);
    else if (process.argv.includes('--real-1000')) await real(engine,projectSearchCard,1000);
    else if (process.argv[2]) await synthetic(engine,projectSearchCard,Number(process.argv[2]));
    else for(const n of [1000,10000,50000]) {
        const run=require('node:child_process').spawnSync(process.execPath,[__filename,String(n)],{stdio:'inherit'});
        if (run.status) throw Error('Benchmark failed');
    }
})().catch(error=>{console.error(error);process.exitCode=1;});
