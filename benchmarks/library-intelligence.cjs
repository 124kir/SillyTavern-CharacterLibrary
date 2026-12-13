const {spawnSync}=require('node:child_process');
const assert=require('node:assert/strict');
async function run(n) {
    const {overviewLibrary,recommendLibrary,intelligenceMatches}=await import('../modules/library-intelligence-engine.js');
    const {createSearchIndex,compressVector}=await import('../modules/smart-search-engine.js');
    const cards=[], vectors=[], dim=768;
    const index=createSearchIndex(dim);
    const start=performance.now();
    for(let i=0;i<64;i++) vectors.push(compressVector(Array.from({length:dim},(_,j)=>Math.sin((j+1)*(i+1)/23)),dim));
    for(let i=0;i<n;i++) {
        const avatar='fixture-'+i;
        const tag='genre '+(i%48);
        cards.push({avatar,name:'Fictional '+i,author:'Author '+i%230,source:i%4?'stock':'local',tags:[tag,'setting '+i%37],
            activity:i%3===0?0:null,added:Date.now(),favorite:i%237===0});
        index.put({avatar,projection:{name:'Fictional '+i,tags:tag,fields:{
            Description:'Synthetic role for '+i,Genres:tag,Setting:'Place '+i%37,Plot:i%4?'A plot about industry '+i%67:'',
        }},summaryState:i%4?'current':'missing',...vectors[i%64]});
    }
    const indexMs=performance.now()-start;
    const prefs={tags:['genre 3'],excludedTags:[],useFavorites:true,diversity:.55,feedback:[]};
    function measure(f,n=5) {
        const times=[];
        for(let i=0;i<n;i++) {const mark=performance.now();f();times.push(performance.now()-mark);}
        return times.sort((a,b)=>a-b)[Math.floor(n/2)];
    }
    const recommendationMs=measure(()=>assert.ok(recommendLibrary(cards,index,prefs).items.length));
    const analyticsMs=measure(()=>assert.equal(overviewLibrary(cards,index).counts.total,n));
    const filterMs=measure(()=>assert.equal(intelligenceMatches('new',cards,index).length,n));
    const dirtyAt=performance.now();
    const changed=index.docs.get('fixture-0');
    index.put({...changed,summaryState:'current'});
    const updateMs=performance.now()-dirtyAt;
    const source=await import('../modules/smart-search-engine.js');
    const logicalBytes=[...index.docs.values()].reduce((sum,doc)=>sum+doc.vector.byteLength+Buffer.byteLength(source.cardEmbeddingText(doc.projection)),0);
    console.log(JSON.stringify({n,indexMs,recommendationMs,analyticsMs,filterMs,updateMs,
        heapMiB:process.memoryUsage().heapUsed/1048576,peakRssMiB:process.resourceUsage().maxRSS/1024,logicalBytes}));
}

if(process.argv[2])run(Number(process.argv[2])).catch(error=>{console.error(error);process.exitCode=1;});
else for(const n of [1000,10000,50000]) {
    const result=spawnSync(process.execPath,[__filename,String(n)],{stdio:'inherit'});
    if (result.status!==0) throw new Error('Benchmark failed');
}
