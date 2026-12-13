import { compressVector, createSearchIndex, parseSearchQuery } from './smart-search-engine.js';
import { intelligenceMatches, overviewLibrary, recommendLibrary } from './library-intelligence-engine.js';

let db, key, index, dimension, seen, digest = null, sessionProfile;
const chunk = 256;
function completion(tx) {
    return new Promise((resolve,reject)=>{
        tx.oncomplete=resolve;
        tx.onabort=()=>reject(tx.error ?? new Error('index-write'));
    });
}
function range() { return IDBKeyRange.bound([key,''],[key,'\uffff'],false,false); }

async function openStorage() {
    if (!db) {
        const request = indexedDB.open('character-library-smart-search',1);
        request.onupgradeneeded = () => request.result.createObjectStore('cards',{ keyPath:['key','avatar'] });
        db = await new Promise((resolve,reject)=>{
            request.onsuccess=()=>resolve(request.result);
            request.onerror=()=>reject(request.error);
        });
        db.onversionchange = () => db.close();
    }
}

const digestOf = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) ? value : null;

function namespaceDigest(namespace) {
    try { return digestOf(JSON.parse(namespace)?.[3]); } catch { return null; }
}

function validProjection(projection) {
    return typeof projection?.name === 'string' && typeof projection.tags === 'string' &&
        projection.fields && !Array.isArray(projection.fields) && typeof projection.fields === 'object' &&
        Object.values(projection.fields).every(value=>typeof value === 'string' && value.length <= 1300);
}

async function init(nextKey,nextDimension,nextDigest = null) {
    if (key === nextKey && digest === nextDigest && index) return index.docs.size;
    await openStorage();
    const next = createSearchIndex(nextDimension,nextDigest);
    // Read small pages so a 50k index is never cloned as one large array.
    let lower = [nextKey,''], exclusive = false, batch;
    do {
        const tx = db.transaction('cards','readonly');
        const records = tx.objectStore('cards').getAll(IDBKeyRange.bound(lower,[nextKey,'\uffff'],exclusive),chunk);
        await completion(tx);
        batch = records.result;
        for (const row of batch) {
            if (!validProjection(row.projection) || typeof row.avatar !== 'string' || typeof row.textHash !== 'string') continue;
            const validVector = row.vector instanceof Int8Array && row.vector.length === nextDimension &&
                Number.isFinite(row.scale) && row.scale > 0 && row.vector.some(value=>value!==0);
            next.put({...row,vector:validVector ? row.vector : null,scale:validVector ? row.scale : null,
                embeddingId:validVector ? digestOf(row.embeddingId) ?? namespaceDigest(nextKey) : null});
        }
        if (batch.length) { lower = [nextKey,batch.at(-1).avatar]; exclusive = true; }
    } while (batch.length === chunk);
    key = nextKey; dimension = nextDimension; digest = nextDigest; index = next;
    return index.docs.size;
}

async function initProfile(scope,format,nextDimension,requestedDigest) {
    if (!digestOf(scope)) throw new Error('profile');
    await openStorage();
    let namespace = sessionProfile === scope && key;
    if (!namespace) {
        const prefix = JSON.stringify([scope,format]).slice(0,-1) + ',';
        const tx = db.transaction('cards','readonly');
        const head = tx.objectStore('cards').openKeyCursor(IDBKeyRange.bound([prefix],[prefix+'\uffff']));
        await completion(tx);
        namespace = head.result?.primaryKey?.[0] ?? JSON.stringify([scope,format,'local',null,nextDimension]);
    }
    const selected = digestOf(requestedDigest) ?? (sessionProfile === scope ? digest : null) ?? namespaceDigest(namespace);
    await init(namespace,nextDimension,selected);
    sessionProfile = scope;
    return selected;
}

async function commit(upserts, removals) {
    if (!upserts.length && !removals.length) return;
    const tx = db.transaction('cards','readwrite');
    const store = tx.objectStore('cards');
    for (const row of upserts) store.put(row);
    for (const avatar of removals) store.delete([key,avatar]);
    await completion(tx);
    for (const row of upserts) index.put(row);
    for (const avatar of removals) index.remove(avatar);
}

const commands = {
    init,
    initProfile,
    begin() { seen = new Set(); },
    async plan(rows, encode = false) {
        const pending = [], invalid = [];
        for (const row of rows) {
            seen.add(row.avatar);
            const old = index.docs.get(row.avatar);
            if (row.state !== 'current') { if (old) invalid.push(row.avatar); }
            else if (!old || old.revision !== row.revision || old.summary !== row.summary || encode && !index.hasVector(old)) pending.push(row.avatar);
        }
        await commit([],invalid);
        return pending;
    },
    needsEmbedding(rows) {
        return rows.filter(row=>{
            const old = index.docs.get(row.avatar);
            return row.state === 'current' && (old?.textHash !== row.textHash || !index.hasVector(old));
        }).map(row=>row.avatar);
    },
    async apply(rows, embeds) {
        const vectorMap = new Map(embeds), upserts = [], removals = [];
        for (const row of rows) {
            const old = index.docs.get(row.avatar);
            if (row.state !== 'current') { if (old) removals.push(row.avatar); continue; }
            const next = vectorMap.get(row.avatar);
            const compressed = next ? {...compressVector(next,dimension),embeddingId:digest} : old?.textHash === row.textHash ? old : null;
            upserts.push({ ...row,key,vector:compressed?.vector ?? null,scale:compressed?.scale ?? null,
                embeddingId:compressed?.embeddingId ?? null });
        }
        await commit(upserts,removals);
        return index.docs.size;
    },
    async end() {
        const removed = [...index.docs.keys()].filter(avatar=>!seen.has(avatar));
        for(let i=0;i<removed.length;i+=chunk) await commit([],removed.slice(i,i+chunk));
        seen = null;
        return [...index.docs.values()].reduce((acc,row)=>{
            acc.total++;
            acc[row.summaryState] = (acc[row.summaryState] ?? 0)+1;
            if (index.hasVector(row)) acc.vectors++;
            return acc;
        },{total:0,vectors:0});
    },
    async clear() {
        const tx = db.transaction('cards','readwrite');
        tx.objectStore('cards').delete(range());
        await completion(tx);
        index = createSearchIndex(dimension,digest);
    },
    search(params) { return index.search(params); },
    recommend(cards,profile,options) { return recommendLibrary(cards,index,profile,options); },
    overview(cards,options) { return overviewLibrary(cards,index,options); },
    collections(values,cards,options) {
        const textQueries=new Map();
        for (const value of values) {
            if (!value.startsWith('query:')) continue;
            const query=JSON.parse(value.slice(6));
            const parsed=parseSearchQuery(query.q,query.exclude);
            const allowed=query.usage ? cards.filter(card=>query.usage==='unused' ? card.activity===0 :
                typeof card.activity==='number' && card.activity>(query.usage==='month'?options.now-30*86_400_000:0)).map(card=>card.avatar) : undefined;
            textQueries.set(value,index.search({clauses:parsed.clauses,exclude:parsed.negative,allowed}).map(row=>row.avatar));
        }
        return values.map(value=>[value,intelligenceMatches(value,cards,index,{...options,textQueries})]);
    },
};
let chain = Promise.resolve();
self.onmessage = ({ data:{ id, op, args } }) => {
    chain = chain.then(async()=>{
        try { self.postMessage({id, value:await commands[op](...args)}); }
        catch (error) { self.postMessage({id, error:error.message || 'index'}); }
    });
};
