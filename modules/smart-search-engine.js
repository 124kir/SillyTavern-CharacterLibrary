export const INDEX_FORMAT = 'embeddinggemma-768-int8-card-v1';
export const QUERY_PREFIX = 'task: search result | query: ';
const tokenPattern = /[\p{L}\p{M}\p{N}]+/gu;
const ignored = new Set('a an the is are of to for about and or with who how i he she her his by from into in on it as character where want find has was not мне нужен нужна хочу найти персонаж персонажа который которая для это как и или на по во уже без и с'.split(' '));
const normal = value => String(value).normalize('NFKC').toLowerCase();
export const tokens = value => (normal(value).match(tokenPattern) ?? []).filter(term => term.length > 1 && term.length <= 48 && !ignored.has(term));
export function cardEmbeddingText({name,tags,fields}) {
    const value = 'title: ' + (name || 'none') + ' | text: ' +
        [tags && 'Tags: ' + tags,...Object.entries(fields).map(([field,text]) => field + ': ' + text)].filter(Boolean).join('\n');
    if (value.length < 2300) return value;
    const bytes = new TextEncoder().encode(value);
    return bytes.length <= 9300 ? value : new TextDecoder().decode(bytes.subarray(0,9300)).replace(/\uFFFD$/,'');
}

export function parseSearchQuery(query, exclusions = '') {
    let source = query.trim().slice(0,600);
    const negative = exclusions.split(/[;\n]+/).map(x => x.trim().slice(0,100)).filter(Boolean);
    // Keep unquoted suffixes intact. Stripping every negation would change the meaning of prose.
    source = source.replace(/(?:^|\s)(?:without\s+|без\s+|-)["«]([^"»]+)["»]/giu, (_,phrase) => {
        negative.push(phrase.trim().slice(0,100));
        return ' ';
    });
    source = source.replace(/(?:^|[;,\s])\s*(?:without|без)\s+([^;,]+)$/iu, (_,phrase) => {
        negative.push(phrase.trim().slice(0,100));
        return '';
    });
    return { clauses:source.split(/[;\n]+/).map(value => value.trim()).filter(Boolean).slice(0,4),
        negative:[...new Set(negative)].filter(Boolean).slice(0,6) };
}

export function compressVector(values, dimension) {
    if ((!Array.isArray(values) && !ArrayBuffer.isView(values)) || values.length !== dimension) throw new Error('vector');
    let peak = 0;
    for (const value of values) {
        if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('vector');
        peak = Math.max(peak,Math.abs(value));
    }
    if (peak === 0) throw new Error('vector');
    const vector = new Int8Array(dimension);
    let sum = 0;
    for (let i=0;i<dimension;i++) {
        const value = Math.round(values[i] / peak * 127);
        vector[i] = value;
        sum += value * value;
    }
    return { vector, scale:1/Math.sqrt(sum) };
}

export function vectorSimilarity(a,b) {
    let score = 0;
    for (let i=0;i<a.vector.length;i++) score += a.vector[i] * b.vector[i];
    return score*a.scale*b.scale;
}

function termFrequency(projection) {
    const all = [projection.name, projection.tags, ...Object.values(projection.fields)];
    if (!projection.name && all.length < 3) return new Map();
    const counts = new Map();
    // Interleave bounded fields so long descriptions do not push out tags or plot terms.
    for (let offset=0;offset<96;offset+=8) {
        if (offset === 0) for(let i=0;i<all.length;i++) all[i] = tokens(all[i]);
        for (const field of all) for(const term of field.slice(offset,offset+8)) {
            if (counts.has(term) || counts.size < 96) counts.set(term, Math.min(20, (counts.get(term) ?? 0) + 1));
        }
    }
    return counts;
}

export function createSearchIndex(dimension, activeDigest = null) {
    const hasVector = row => row?.vector instanceof Int8Array && row.vector.length === dimension &&
        Number.isFinite(row.scale) && row.scale > 0 && (row.embeddingId ?? null) === activeDigest;
    const docs = new Map(), terms = new Map();
    let size = 0;
    function remove(avatar) {
        const old = docs.get(avatar);
        if (!old) return;
        for (const key of old.lexemes) {
            const posting = terms.get(key);
            posting.delete(avatar);
            if (!posting.size) terms.delete(key);
        }
        size -= old.length;
        docs.delete(avatar);
    }
    function put(row) {
        remove(row.avatar);
        const counts = termFrequency(row.projection);
        let length = 0;
        for (const [term,n] of counts) {
            length += n;
            if (!terms.has(term)) terms.set(term,new Map());
            terms.get(term).set(row.avatar,n);
        }
        size += length;
        docs.set(row.avatar,{...row,lexemes:[...counts.keys()],length});
    }
    function search({ clauses = [], positive = [], negative = [], exclude = [], similar = '', allowed, limit = 160 }) {
        const source = similar && docs.get(similar);
        if (similar && !source) throw new Error('source');
        const vectors = [...(hasVector(source) ? [source] : []), ...positive.map(value=>compressVector(value,dimension))];
        const negatives = negative.map(value=>compressVector(value,dimension));
        const anchorTerms = source ? [...source.lexemes].slice(0,20) : [];
        const query = new Set([...tokens(clauses.join(' ')),...anchorTerms]);
        const phrases = exclude.map(value => normal(value).replace(/[^\p{L}\p{M}\p{N}]+/gu,' ').trim()).filter(Boolean);
        const allowedSet = allowed ? new Set(allowed) : null;
        const lexical = new Map();
        const avg = Math.max(1,size/Math.max(1,docs.size));
        for (const term of query) {
            const posting = terms.get(term);
            if (!posting) continue;
            const idf = Math.log(1+(docs.size-posting.size+.5)/(posting.size+.5));
            for (const [avatar, n] of posting) {
                if (allowedSet && !allowedSet.has(avatar)) continue;
                const length = docs.get(avatar).length;
                lexical.set(avatar,(lexical.get(avatar) ?? 0)+idf*n*2.2/(n+1.2*(.25+.75*length/avg)));
            }
        }
        const dense = [];
        const exact = [];
        for (const row of docs.values()) {
            if (row.avatar === similar || allowedSet && !allowedSet.has(row.avatar)) continue;
            if (phrases.length) {
                const text = ' ' + normal(cardEmbeddingText(row.projection)).replace(/[^\p{L}\p{M}\p{N}]+/gu,' ') + ' ';
                if (phrases.some(phrase=>text.includes(' '+phrase+' '))) continue;
            }
            const scores = hasVector(row) ? vectors.map(vector=>vectorSimilarity(row,vector)) : [];
            const semantic = scores.length ? .65*scores.reduce((a,b)=>a+b,0)/scores.length + .35*Math.min(...scores) : 0;
            const penalty = scores.length && negatives.length ? Math.max(0,Math.max(...negatives.map(vector=>vectorSimilarity(row,vector)))-.52)*.7 : 0;
            if (scores.length) dense.push({avatar:row.avatar, score:semantic-penalty, semantic});
            if (lexical.has(row.avatar)) exact.push({avatar:row.avatar,score:lexical.get(row.avatar)});
        }
        const order = (a,b) => b.score-a.score || (a.avatar < b.avatar ? -1 : a.avatar > b.avatar ? 1 : 0);
        const fused = new Map();
        dense.sort(order).slice(0,limit*2).forEach(({avatar,semantic,score},rank)=>{
            const strength = .25+.75*Math.max(0,Math.min(1,score));
            fused.set(avatar,{avatar,semantic,score:.78*strength/(61+rank)});
        });
        exact.sort(order).slice(0,limit*2).forEach(({avatar},rank)=>{
            const item = fused.get(avatar) ?? {avatar,semantic:null,score:0};
            item.score += .22/(61+rank);
            fused.set(avatar,item);
        });
        return [...fused.values()].sort(order).slice(0,limit).map(result=>{
            const row = docs.get(result.avatar);
            const matches = [...query].filter(term=>terms.get(term)?.has(row.avatar)).slice(0,6);
            const key = Object.keys(row.projection.fields).find(key=>tokens(row.projection.fields[key]).some(term=>matches.includes(term))) ||
                Object.keys(row.projection.fields)[0];
            return {...result, matches, summaryState:row.summaryState,
                excerpt:key ? row.projection.fields[key].slice(0,300) : '',
                evidence:cardEmbeddingText(row.projection).slice(0,650), name:row.projection.name };
        });
    }
    return { docs, put, remove, search, hasVector };
}
