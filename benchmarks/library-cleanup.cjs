const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');

async function run(size) {
    const { analyzeCleanup, filterCleanup, DEFAULT_THRESHOLD } = await import('../modules/library-cleanup-engine.js');
    const { cleanupLocalSignals, cleanupPassport, inspectCard } = await import('../extras/cl-helper/fingerprint-algorithms.js');
    const start = performance.now();
    const local = [];
    for (let index=0; index<size; index++) {
        const name = 'Synthetic '+index, group = Math.floor(index / 2);
        const kind = index % 20;
        const data = { name, description:kind === 0 ? '' : kind === 1 ? 'TBD' : '',
            first_mes:kind === 2 ? 'Hello!' : kind > 2 ? 'You owe me one.' : '' };
        const card = { spec:'chara_card_v2', data };
        const themes = Array.from({length:18}, (_, i) => 'fixture' + group.toString(36) + 'theme' + i.toString(36));
        const summary = cleanupPassport({ formatVersion:1,promptVersion:1,language:'en',hash:'expected',
            passport:{summary:'Synthetic passport',concept:themes.slice(0,9).join(' '),plot:themes.slice(9).join(' ')} },'expected');
        local.push({ avatar:index.toString(36),name,search:name.toLowerCase(),revision:String(index),cardHash:String(index),
            local:cleanupLocalSignals(card),checks:inspectCard(card).map(item=>item.code),summary });
    }
    const projectionMs = performance.now() - start;
    const analysis = performance.now();
    const result = await analyzeCleanup(local,new Map());
    const analyzeMs = performance.now() - analysis;
    const filterTimes = [];
    for (let i=0;i<30;i++) {
        const filterStart = performance.now();
        const flagged = filterCleanup(result.rows,{minimum:DEFAULT_THRESHOLD,reason:i%2 ? '' : 'empty'});
        filterTimes.push(performance.now()-filterStart);
        assert.equal(flagged.length, size/20 * (i%2 ? 3 : 1));
    }
    assert.equal(result.comparisons,size/2);
    assert.equal(result.rows.filter(row => row.score < DEFAULT_THRESHOLD).length,size*17/20);
    const memory = process.memoryUsage();
    console.log(JSON.stringify({size,projectionMs,analyzeMs,comparisons:result.comparisons,
        filterP95Ms:filterTimes.sort((a,b)=>a-b)[28],heapMiB:memory.heapUsed/1048576,
        peakRssMiB:process.resourceUsage().maxRSS/1024}));
}

const size = Number(process.argv[2]);
if (size) run(size).catch(error=>{console.error(error);process.exitCode=1;});
else for (const n of [1000,10000,50000]) {
    const result = spawnSync(process.execPath,[__filename,String(n)],{stdio:'inherit'});
    if (result.status !== 0) { process.exitCode = 1; break; }
}
