import { t as clLocaleText } from '../i18n.js';
import { createLibraryJob } from '../library-job.js';
import { retryDelay } from './botbooru/download-queue.js';

const keyOf = item => item.provider + ':' + item.id;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const MAX_JOBS = 50;

export class DiscoveryImportQueue {
    jobs = [];
    running = false;
    paused = false;
    cooldowns = new Map();

    constructor({ run, onChange, wait = pause, owner = () => null }) {
        this.owner = owner;
        this.run = run;
        this.onChange = onChange;
        this.wait = wait;
    }

    add(item, saved = {}) {
        const key = keyOf(item);
        if (this.jobs.length >= MAX_JOBS || this.jobs.some(job => job.key === key)) return false;
        this.jobs.push({ ...createLibraryJob({ id:key, owner:this.owner(), type:'discovery-import', ...saved }), key, item, message:'' });
        this.onChange();
        return true;
    }

    retry(job) {
        if (job.state !== 'failed' || Date.now() < (this.cooldowns.get(job.item.provider) || 0)) return;
        job.message = '';
        job.error = '';
        job.state = 'queued';
        job.progress.phase = 'waiting';
        this.onChange();
    }

    cancelRemaining() {
        this.paused = true;
        this.cancelActive?.();
        for (const job of this.jobs) {
            if (job.state === 'queued') Object.assign(job, { state:'cancelled', resumable:false });
        }
        this.onChange();
    }

    pause() {
        this.paused = true;
        this.onChange();
    }

    clearFinished() {
        this.jobs = this.jobs.filter(job => ['running', 'queued', 'uncertain'].includes(job.state));
        this.onChange();
    }

    async start() {
        this.paused = false;
        if (this.running) return;
        this.running = true;
        try {
            while (!this.paused) {
                const job = this.jobs.find(job => job.state === 'queued');
                if (!job) break;
                const owner = this.owner();
                if (job.owner && job.owner !== owner) {
                    Object.assign(job, { state:'cancelled', resumable:false });
                    this.onChange();
                    continue;
                }
                job.owner ??= owner;
                const cooldown = this.cooldowns.get(job.item.provider) || 0;
                if (Date.now() < cooldown) {
                    Object.assign(job, { state:'failed', message:clLocaleText("ui.source-is-rate-limited-cd4174e3"), retryAt:cooldown });
                    this.onChange();
                    continue;
                }
                job.state = 'running';
                job.retryAt = 0;
                this.onChange();
                let writing = false;
                const controller = new AbortController();
                job.progress.phase = 'fetching';
                this.cancelActive = () => { if (!writing) controller.abort(); };
                try {
                    const result = await this.run(job.item, () => {
                        controller.signal.throwIfAborted();
                        writing = true;
                        job.progress.phase = 'writing';
                    }, { job, signal:controller.signal });
                    if (result.state === 'failed' && result.status === 429) {
                        const now = Date.now();
                        const retryAt = now + (retryDelay(result.retryAfter, now) ?? 15000);
                        this.cooldowns.set(job.item.provider, retryAt);
                        job.retryAt = retryAt;
                    }
                    const state = result.state === 'failed' && writing ? 'uncertain'
                        : controller.signal.aborted && !writing && result.state === 'failed' ? 'cancelled' : result.state;
                    Object.assign(job, { state, message:result.message || '' });
                } catch (error) {
                    Object.assign(job, { state:writing ? 'uncertain' : controller.signal.aborted ? 'cancelled' : 'failed',
                        message:String(error.message || error) });
                } finally {
                    this.cancelActive = null;
                }
                job.error = ['failed', 'uncertain'].includes(job.state) ? job.message : '';
                job.result = ['imported', 'linked', 'updated', 'skipped'].includes(job.state) ? job.state : null;
                job.resumable = job.state === 'failed';
                job.progress = { phase:job.state, done:Number(!job.resumable), total:1 };
                this.onChange();
                if (!this.paused && this.jobs.some(job => job.state === 'queued')) await this.wait(900);
            }
        } finally {
            this.running = false;
            this.onChange();
        }
    }
}
