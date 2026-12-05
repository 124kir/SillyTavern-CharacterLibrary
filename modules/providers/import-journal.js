import { newLibraryJobId } from '../library-job.js';

const ENDPOINT = '/plugins/cl-helper/library-import-journal';
const safeBeforeWrite = new Set(['waiting', 'fetching', 'checking', 'preparing', 'failed', 'cancelled']);
const safeId = /^[a-f0-9]{64}$/;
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

export function createImportJournal(api, uuid = newLibraryJobId) {
    async function read(scope) {
        const response = await api.apiRequest(ENDPOINT, 'GET', null, { cache:'no-store' });
        if (!response?.ok) throw new Error('Import journal unavailable (' + (response?.status ?? 'network') + ')');
        const result = await response.json();
        if (!safeId.test(result.scope) || scope && result.scope !== scope || !Array.isArray(result.jobs)) {
            throw new Error('Import profile changed');
        }
        return result;
    }

    async function change(scope, mutate) {
        for (let retry = 0; retry < 4; retry++) {
            const state = await read(scope);
            const result = mutate(state.jobs);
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
                const earlier = jobs.find(job => job.provider === provider && job.source === source);
                if (earlier) return earlier;
                const job = { id, provider, source, phase:'waiting', attempt:null, avatar:null, revision:null, updated:Date.now() };
                jobs.push(job);
                return job;
            });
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
