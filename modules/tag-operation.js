import { t } from './i18n.js';
import * as CoreAPI from './core-api.js';
import { createLibraryJob } from './library-job.js';

const route = '/plugins/cl-helper/library-tag-operation';

async function request(action, payload = {}) {
    const response = await CoreAPI.apiRequest(route, 'POST', { action, ...payload });
    if (!response?.ok) throw new Error(t('tags.operation.unavailable', { status:response?.status ?? 'offline' }));
    return response.json();
}

export const tagOperationStatus = () => request('status');

export async function planTagOperation({ carriers, label, mutate, stopped }) {
    const avatars = [...new Set(carriers.map(card => card.avatar))];
    if (avatars.length > 10000) throw new Error(t('tags.operation.limit'));
    const chars = new Map(carriers.map(card => [card.avatar, card]));
    const { scope, run } = await tagOperationStatus();
    const entries = [];
    let skipped = 0, unavailable = 0;
    for (let offset = 0; offset < avatars.length; offset += 32) {
        if (stopped?.()) return null;
        const { rows } = await request('preview', { scope, avatars:avatars.slice(offset, offset + 32) });
        for (const row of rows) {
            if (row.unavailable) { skipped++; unavailable++; continue; }
            const after = mutate([...row.tags], chars.get(row.avatar));
            if (!after || JSON.stringify(after) === JSON.stringify(row.tags)) { skipped++; continue; }
            entries.push({ avatar:row.avatar, revision:row.revision, before:row.tags, after });
        }
    }
    if (stopped?.()) return null;
    const notes = entries.slice(0, 4).map(({avatar, before, after}) => ({
        type:'text', text:avatar + '  ' + before.join(', ') + ' → ' + after.join(', '),
    }));
    const ok = await CoreAPI.showConfirm({ title:label,
        message:t('tags.operation.preview', { changes:entries.length, skipped }),
        confirmLabel:t('tags.operation.apply'), content:notes, danger:true });
    if (!ok || stopped?.() || !entries.length) return null;
    const id = crypto.randomUUID();
    await request('create', { scope, expected:run?.id ?? null, id, label, entries, skipped, unavailable });
    return { scope, id, label };
}

export async function executeTagOperation({ scope, id, label }, { mode = 'apply', stopped, onProgress } = {}) {
    const job = createLibraryJob({ id, owner:scope, type:'bulk-tags', state:'running' });
    let cursor = 0;
    do {
        if (stopped?.()) { job.state = 'cancelled'; return job; }
        const result = await request('step', { scope, id, mode, cursor });
        cursor = result.cursor;
        job.result = result.run;
        job.progress = { phase:mode, done:cursor, total:result.run.total };
        job.resumable = result.more || !!result.run.failed;
        onProgress?.(job);
        if (!result.more) break;
    } while (true);
    job.state = job.resumable || job.result.conflicts || job.result.unavailable ? 'partial' : 'completed';
    return job;
}

export function reportTagOperation(job) {
    if (!job?.result) return;
    const { completed, skipped, failed, conflicts, pending } = job.result;
    CoreAPI.showToast(t('tags.operation.report', { completed, skipped, failed, conflicts, pending }),
        job.state === 'completed' ? 'success' : 'warning');
}
