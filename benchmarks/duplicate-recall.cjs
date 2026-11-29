const { fixture } = require('../tests/harness.cjs');
(async () => {
    const f = fixture();
    f.functions('app/library.js', 'stringSimilarity', 'isNamePrefixMatch', 'normalizeCharName', 'nameVariantsForDupe', 'wordSetSimilarity', 'calculateFastSimilarity');
    const { createDuplicateNameIndex } = await f.load('modules/duplicate-name-index.js');
    for (const corpus of ['shared-prefix', 'diverse']) {
    const records = [];
    const nameFor = seed => { let x = seed + 23, out = ''; for (let i=0;i<14;i++) { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; out += String.fromCharCode(97 + x % 26); } return out; };
    for (let family = 0; family < 40; family++) {
        const base = corpus === 'shared-prefix' ? `Hero ${family} Aurelia` : nameFor(family);
        for (const name of [base, `${base} v2`, `${base}: variant`, `Renamed ${family} Zephyr`]) {
            const creator = `Writer ${family}`;
            records.push({ family, nameVariants: f.context.nameVariantsForDupe(name), creator:creator.toLowerCase(), creatorCompact:creator.toLowerCase().replace(/[\s_-]/g,''), description:`Family ${family} unique synthetic story`, firstMes:`Greeting family ${family}`, personality:'',scenario:'',creatorNotes:'',mesExample:'',systemPrompt:'' });
        }
    }
    const index = createDuplicateNameIndex(records);
    const counts = () => ({tp:0,fp:0,fn:0,tn:0});
    const old = counts(), indexed = counts(); let compared = 0, disagreements = 0;
    const results = new Map();
    for (let i=0; i<records.length; i++) {
        const candidates = new Set(index.candidates(i));
        for (let j=i+1; j<records.length; j++) {
            const actual = records[i].family === records[j].family;
            const score = f.context.calculateFastSimilarity(records[i], records[j]);
            results.set(`${i}:${j}`, score);
            const baseline = !!score.confidence;
            const optimized = candidates.has(j) && !!score.confidence;
            const update = (result, predicted) => result[actual ? (predicted?'tp':'fn') : (predicted?'fp':'tn')]++;
            update(old, baseline); update(indexed, optimized); if (baseline !== optimized) disagreements++; if(candidates.has(j)) compared++;
        }
    }
    const grouped = (useIndex, threshold) => {
        const processed = new Set(), groups = [];
        for (let i=0;i<records.length;i++) {
            if (processed.has(i)) continue;
            const matches = [], candidates = useIndex ? index.candidates(i) : Array.from({length:records.length-i-1},(_, k)=>i+k+1);
            for (const j of candidates) if (!processed.has(j)) { const score = results.get(`${i}:${j}`); if (score.confidence) matches.push([j,score]); }
            if (!matches.length) continue;
            processed.add(i); for (const [j] of matches) processed.add(j);
            const visible = matches.filter(([,score]) => threshold >= 120 ? score.strictIdentical : (score.contentIdentical || score.score >= threshold)).map(([j]) => j);
            if (visible.length) groups.push([i,...visible]);
        }
        return JSON.stringify(groups);
    };
    const modes = Object.fromEntries([25,35,40,60,120].map(t => [t, grouped(false,t) === grouped(true,t)]));
    const metrics = x => ({...x, precision:+(x.tp/(x.tp+x.fp)).toFixed(4), recall:+(x.tp/(x.tp+x.fn)).toFixed(4)});
    console.log(JSON.stringify({description:'Synthetic labelled families; includes renamed variants intentionally hard for name-gated matcher', corpus, cards:records.length, pairs:records.length*(records.length-1)/2, indexedCandidates:compared, disagreements, modeResultsEqual:modes, old:metrics(old), indexed:metrics(indexed)}, null, 2));
    }
})().catch(error => { console.error(error); process.exitCode=1; });
