import { t as clLocaleText } from '../i18n.js';
import { retryDelay } from './botbooru/download-queue.js';

const keyOf = item => item.provider + ':' + item.id;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const MAX_JOBS = 50;

export class DiscoveryImportQueue {
    jobs = [];
    running = false;
    paused = false;
    cooldowns = new Map();

    constructor({ run, onChange, wait = pause }) {
        this.run = run;
        this.onChange = onChange;
        this.wait = wait;
    }

    add(item) {
        const key = keyOf(item);
        if (this.jobs.length >= MAX_JOBS || this.jobs.some(job => job.key === key)) return false;
        this.jobs.push({ key, item, state: 'queued', message: '' });
        this.onChange();
        return true;
    }

    retry(job) {
        if (job.state !== 'failed' || Date.now() < (this.cooldowns.get(job.item.provider) || 0)) return;
        job.message = '';
        job.state = 'queued';
        this.onChange();
    }

    cancelRemaining() {
        this.paused = true;
        for (const job of this.jobs) if (job.state === 'queued') job.state = 'cancelled';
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
                try {
                    const result = await this.run(job.item, () => { writing = true; });
                    if (result.state === 'failed' && result.status === 429) {
                        const now = Date.now();
                        const retryAt = now + (retryDelay(result.retryAfter, now) ?? 15000);
                        this.cooldowns.set(job.item.provider, retryAt);
                        job.retryAt = retryAt;
                    }
                    Object.assign(job, { state: result.state === 'failed' && writing ? 'uncertain' : result.state, message: result.message || '' });
                } catch (error) {
                    Object.assign(job, { state:writing ? 'uncertain' : 'failed', message:String(error.message || error) });
                }
                this.onChange();
                if (!this.paused && this.jobs.some(job => job.state === 'queued')) await this.wait(900);
            }
        } finally {
            this.running = false;
            this.onChange();
        }
    }
}
