import { newLibraryJobId } from '../library-job.js';

const ENDPOINT = '/plugins/cl-helper/library-import-journal';
const safeBeforeWrite = new Set(['waiting', 'fetching', 'checking', 'preparing', 'failed', 'cancelled']);
const safeId = /^[a-f0-9]{64}$/;
const capacity = 200;
const pathSources = new Set(['chartavern', 'chub']);
const sameSource = (job, provider, source) => job.provider === provider
    && (pathSources.has(provider) ? job.source.toLowerCase() === source.toLowerCase() : job.source === source);
const uncertainPhases = new Set(['reviewing', 'writing', 'written']);

export async function verifyJournaledImport(api, scope, job, avatar) {
    if ((!avatar && job.provider !== 'local-png') || (job.avatar && avatar !== job.avatar)) return null;
    const response = await api.apiRequest('/plugins/cl-helper/library-import-proof', 'POST',
        { scope, operation:job.id, avatar:avatar || null, provider:job.provider, source:job.source });
    if (!response?.ok) return null;
    const proof = await response.json();
    if (!avatar && (typeof proof.avatar !== 'string' || !proof.avatar)) return null;
    if ((!proof.matches && !(job.phase === 'reviewing' && proof.linked)) || !safeId.test(proof.revision)) return null;
    return { avatar:avatar || proof.avatar, revision:proof.revision };
}

/** The existing provider executor reserves the same write intent used by Discovery. */
export async function prepareProviderImport(api, scope, identity, findAvatar, uuid, { verifyOnly = false } = {}) {
    const journal = createImportJournal(api, uuid);
    let reserved;
    if (identity.provider === 'local-png') {
        let state;
        try { state = await journal.read(scope); }
        catch (error) {
            if (error.status === 404) return null;
            throw error;
        }
        if (!state.localPngRecovery) return null;
        scope = state.scope;
        if (verifyOnly) {
            const entry = state.jobs.find(job => sameSource(job, identity.provider, identity.id));
            if (!entry || safeBeforeWrite.has(entry.phase)) return null;
            reserved = { entry, acquired:false };
        }
    }
    const { entry, acquired } = reserved ?? await journal.reserveWrite(scope, identity);
    const verify = avatar => verifyJournaledImport(api, scope, entry, avatar);
    if (!acquired) {
        const avatar = entry.avatar || await findAvatar();
        const proof = await verify(avatar);
        if (proof && uncertainPhases.has(entry.phase)) {
            await journal.reconcile(scope, entry.id, entry.attempt, entry.phase, proof.revision, proof.avatar);
        }
        return { alreadySaved: !!proof, uncertain:!proof, avatar:proof?.avatar };
    }

    return {
        id: entry.id,
        start: () => journal.checkpoint(scope, entry.id, entry.attempt, 'writing'),
        async written(avatar) {
            await journal.checkpoint(scope, entry.id, entry.attempt, 'written', { avatar });
        },
        async confirm(avatar) {
            const proof = await verify(avatar);
            if (!proof) return false;
            await journal.checkpoint(scope, entry.id, entry.attempt, 'completed', proof);
            return true;
        },
    };
}

export function importJobState(phase) {
    switch (phase) {
        case 'waiting':
        case 'fetching':
        case 'checking':
        case 'preparing':
        case 'failed': return 'failed';
        case 'reviewing':
        case 'writing':
        case 'written': return 'uncertain';
        case 'linked': return 'linked';
        case 'media':
        case 'partial': return 'partial';
        case 'media-completed':
        case 'completed': return 'imported';
        default: return phase;
    }
}

function appendJob(jobs, job) {
    if (jobs.length >= capacity) {
        const removable = jobs.findIndex(entry => entry.provider === 'local-png' && entry.phase === 'completed');
        if (removable !== -1) jobs.splice(removable, 1);
    }
    jobs.push(job);
}

export function createImportJournal(api, uuid = newLibraryJobId) {
    async function read(scope) {
        const response = await api.apiRequest(ENDPOINT, 'GET', null, { cache:'no-store' });
        if (!response?.ok) throw Object.assign(new Error('Import journal unavailable (' + (response?.status ?? 'network') + ')'), { status:response?.status });
        const result = await response.json();
        if (!safeId.test(result.scope) || scope && result.scope !== scope || !Array.isArray(result.jobs)) {
            throw new Error('Import profile changed');
        }
        return result;
    }

    async function change(scope, mutate, unchanged = () => false) {
        for (let retry = 0; retry < 4; retry++) {
            const state = await read(scope);
            const result = mutate(state.jobs);
            if (unchanged(result)) return result;
            const response = await api.apiRequest(ENDPOINT, 'POST', { scope, version:state.version, jobs:state.jobs });
            if (response?.status === 409) continue;
            if (!response?.ok) throw new Error('Import journal write failed (' + (response?.status ?? 'network') + ')');
            const saved = await response.json();
            if (saved.scope !== scope || JSON.stringify(saved.jobs) !== JSON.stringify(state.jobs)) {
                throw new Error('Import journal write could not be verified');
            }
            return result;
        }
        throw new Error('Import journal changed in another tab');
    }

    function update(scope, id, modify) {
        return change(scope, jobs => {
            const job = jobs.find(entry => entry.id === id);
            if (!job) throw new Error('Import job unavailable');
            modify(job);
            job.updated = Date.now();
            return job;
        });
    }

    return {
        read,
        async enqueue(scope, { provider, id:source }) {
            const id = uuid();
            return change(scope, jobs => {
                const earlier = jobs.find(job => sameSource(job, provider, source));
                if (earlier) return earlier;
                const job = { id, provider, source, phase:'waiting', attempt:null, avatar:null, revision:null, updated:Date.now() };
                appendJob(jobs, job);
                return job;
            });
        },
        reserveWrite(scope, { provider, id:source }) {
            const id = uuid();
            const attempt = uuid();
            return change(scope, jobs => {
                let entry = jobs.find(job => sameSource(job, provider, source));
                if (entry && !safeBeforeWrite.has(entry.phase)) return { entry, acquired:false };
                if (!entry) {
                    entry = { id, provider, source, avatar:null, revision:null };
                    appendJob(jobs, entry);
                }
                Object.assign(entry, { attempt, phase:'preparing', avatar:null, revision:null, updated:Date.now() });
                return { entry, acquired:true };
            }, result => !result.acquired);
        },
        begin(scope, id) {
            const attempt = uuid();
            return update(scope, id, job => {
                if (!safeBeforeWrite.has(job.phase)) throw new Error('Reconcile the previous import before making another write');
                Object.assign(job, { attempt, phase:'fetching' });
            });
        },
        checkpoint(scope, id, attempt, phase, evidence = {}) {
            return update(scope, id, job => {
                if (job.attempt !== attempt) throw new Error('Import job was resumed in another tab');
                Object.assign(job, { phase }, evidence);
            });
        },
        async cancelWaiting(scope, id) {
            return update(scope, id, job => {
                if (job.phase === 'waiting' || job.phase === 'failed') job.phase = 'cancelled';
            });
        },
        reconcile(scope, id, attempt, phase, revision, avatar) {
            return update(scope, id, job => {
                if (job.attempt !== attempt || job.phase !== phase) throw new Error('Import job changed during verification');
                Object.assign(job, { phase:phase === 'reviewing' ? 'linked' : 'completed', revision, avatar });
            });
        },
        media(scope, id, attempt, phase) {
            return update(scope, id, job => {
                if (job.attempt !== attempt || !job.avatar || !job.revision || !['completed','media','partial'].includes(job.phase)) {
                    throw new Error('Confirm the card before resuming media');
                }
                job.phase = phase;
            });
        },
    };
}
