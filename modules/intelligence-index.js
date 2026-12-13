import CoreAPI from './core-api.js';
import { isLibraryAnalysisCurrent, prepareLibraryAnalysis } from './library-fingerprints.js';
import { cardEmbeddingText, INDEX_FORMAT, QUERY_PREFIX } from './smart-search-engine.js';

const endpoint = '/plugins/cl-helper/smart-search';
const dimension = 768, pageSize = 256, batchSize = 16;
let worker, running, current, generation = 0, serial = 0;
const jobs = new Map(), queryCache = new Map();
const profile = () => window.getLibraryAnalysisContext?.()?.scope;
const cacheName = scope => 'character-library/search-model/' + scope;
const isDigest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const notices = () => document.dispatchEvent(new Event('cl-intelligence-update'));

for (const event of ['cl-library-change','cl-summary-change']) document.addEventListener(event,() => { generation++; });

export function intelligenceIndexSnapshot() {
    return current && current.context.scope === profile() && isLibraryAnalysisCurrent(current.context) ? current : null;
}

function request(op,...args) {
    if (!worker) {
        worker = new Worker(new URL('./smart-search-worker.js',import.meta.url),{type:'module'});
        worker.onmessage = ({ data }) => {
            const job = jobs.get(data.id);
            if (!job) return;
            jobs.delete(data.id);
            if (data.error) job.reject(new Error(data.error));
            else job.resolve(data.value);
        };
        worker.onerror = () => {
            for (const job of jobs.values()) job.reject(new Error('worker'));
            jobs.clear();
            worker.terminate();
            worker = null;
            current = null;
        };
    }
    return new Promise((resolve,reject)=>{
        const id = ++serial;
        jobs.set(id,{resolve,reject});
        worker.postMessage({id,op,args});
    });
}

async function api(scope,action,values,signal) {
    if (scope !== profile()) throw new Error('profile');
    const response = await CoreAPI.apiRequest(endpoint,'POST',{action,scope,...values},{ cache:'no-store',signal });
    if (!response?.ok) {
        const reason = await response?.json().catch(()=>null);
        throw new Error(reason?.reason || (response?.status === 409 ? 'changed' : 'helper'));
    }
    return response.json();
}

async function embed(scope, model, input, signal) {
    const response = await api(scope,'embed',{digest:model.digest,input},signal);
    if (response.digest !== model.digest || response.dimensions !== dimension || response.vectors?.length !== input.length) throw new Error('vector');
    return response.vectors;
}

/** All consumers share an index per browser profile. Only Smart Search can opt in to new embeddings. */
export async function syncIntelligenceIndex({ encode = false, force = false, signal, progress = () => {} } = {}) {
    const present = intelligenceIndexSnapshot();
    if (running) {
        try {
            const result = await running;
            if (result.context.scope === profile() && result.generation === generation && (!encode || result.encode)) return result;
        } catch { signal?.throwIfAborted(); }
        return syncIntelligenceIndex({encode,force,signal,progress});
    }
    if (!force && present?.generation === generation && (!encode || present.encode)) return present;
    const scope = profile();
    if (!scope) throw new Error('profile');
    const work = async () => {
        current = null;
        const context = await prepareLibraryAnalysis();
        signal?.throwIfAborted();
        if (context?.scope !== scope || !isLibraryAnalysisCurrent(context)) throw new Error('profile');
        const startedAt = generation;
        let model, modelError, cachedDigest;
        try { cachedDigest = localStorage.getItem(cacheName(scope)); } catch {}
        if (encode) {
            try {
                model = await api(scope,'model',{},signal);
                if (!isDigest(model.digest) || model.dimensions !== dimension || model.name !== 'embeddinggemma:latest') throw new Error('model');
            } catch (error) {
                signal?.throwIfAborted();
                modelError = error.message;
                model = null;
            }
        }
        const identity = await request('initProfile',scope,INDEX_FORMAT,dimension,model?.digest ?? (isDigest(cachedDigest) ? cachedDigest : null));
        if (model) try { localStorage.setItem(cacheName(scope),model.digest); } catch {}
        await request('begin');
        let total, done = 0, embedded = 0, skipped = {};
        const unavailable = rows => {
            for (const row of rows) if (row.state !== 'current') skipped[row.state] = (skipped[row.state] ?? 0)+1;
        };
        for (let offset=0;total == null || offset<total;offset+=pageSize) {
            signal?.throwIfAborted();
            const manifest = await api(scope,'manifest',{revision:context.revision,offset},signal);
            if (manifest.revision !== context.revision || !Number.isSafeInteger(manifest.total) || manifest.total < 0 ||
                total != null && manifest.total !== total || manifest.rows?.length !== Math.min(pageSize,manifest.total-offset)) throw new Error('changed');
            total = manifest.total;
            progress({done,total});
            unavailable(manifest.rows);
            const pending = await request('plan',manifest.rows,Boolean(model));
            for (let start=0;start<pending.length;start+=batchSize) {
                signal?.throwIfAborted();
                const ids = pending.slice(start,start+batchSize);
                const result = await api(scope,'read',{revision:context.revision,avatars:ids},signal);
                if (result.revision !== context.revision || result.rows?.length !== ids.length ||
                    result.rows.some((row,i)=>row.avatar !== ids[i])) throw new Error('changed');
                if (result.rows.some(row=>row.state === 'changed')) generation++;
                unavailable(result.rows);
                let vectors = [];
                if (model) {
                    const needed = new Set(await request('needsEmbedding',result.rows));
                    const rows = result.rows.filter(row=>needed.has(row.avatar));
                    try {
                        if (rows.length) {
                            const values = await embed(scope,model,rows.map(row=>cardEmbeddingText(row.projection)),signal);
                            vectors = rows.map((row,i)=>[row.avatar,values[i]]);
                        }
                    } catch (error) {
                        signal?.throwIfAborted();
                        modelError = error.message;
                        model = null;
                    }
                }
                await request('apply',result.rows,vectors);
                embedded += vectors.length;
                progress({done:Math.min(offset+start+ids.length,total),total});
            }
            done += manifest.rows.length;
            progress({done,total});
        }
        signal?.throwIfAborted();
        if (profile() !== scope || !isLibraryAnalysisCurrent(context)) throw new Error('changed');
        const stats = await request('end');
        const result = {context,model,modelError,encode,generation:startedAt,stats,identity,total,embedded,skipped};
        current = result;
        notices();
        return result;
    };
    running = Promise.resolve().then(() => navigator.locks
        ? navigator.locks.request('character-library:smart-search:' + scope,{ifAvailable:true}, lock=>{
            if (!lock) throw new Error('other-window');
            return work();
        }) : work());
    try { return await running; }
    finally { running = null; }
}

export async function queryIntelligenceVectors(texts, signal) {
    const snapshot = intelligenceIndexSnapshot();
    if (!texts.length || !snapshot?.model) return [];
    const {context,model} = snapshot;
    const key = text => context.scope + ':' + model.digest + ':' + text;
    const missing = [...new Set(texts.filter(text=>!queryCache.has(key(text))))];
    if (missing.length) {
        let vectors;
        try { vectors = await embed(context.scope,model,missing.map(text=>QUERY_PREFIX+text),signal); }
        catch (error) {
            signal?.throwIfAborted();
            if (snapshot === intelligenceIndexSnapshot()) current = {...snapshot,model:null,modelError:error.message};
            return [];
        }
        for (let i=0;i<missing.length;i++) queryCache.set(key(missing[i]),vectors[i]);
    }
    const result = texts.map(text=>queryCache.get(key(text)));
    while (queryCache.size > 64) queryCache.delete(queryCache.keys().next().value);
    return result;
}

export async function queryIntelligence(op,...args) {
    const snapshot = intelligenceIndexSnapshot();
    if (!snapshot) throw new Error('changed');
    const result = await request(op,...args);
    if (snapshot !== intelligenceIndexSnapshot()) throw new Error('changed');
    return result;
}

export async function clearIntelligenceIndex() {
    if (!intelligenceIndexSnapshot() || running) return;
    await request('clear');
    current = null;
    queryCache.clear();
    notices();
}
