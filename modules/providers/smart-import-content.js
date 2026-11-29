import CoreAPI from '../core-api.js';
import { t } from '../i18n.js';
import { readLocalCard } from '../library-quality.js';
import { scanCards } from '../library-quality-engine.js';

const fields = ['description', 'personality', 'scenario', 'first_mes', 'mes_example',
    'alternate_greetings', 'group_only_greetings', 'system_prompt', 'post_history_instructions', 'creator_notes', 'character_book'];

function normalized(value) {
    const text = Array.isArray(value) && value.every(item => typeof item === 'string') ? value.join('\n')
        : value && typeof value === 'object' && !Array.isArray(value) ? JSON.stringify(value) : value;
    return typeof text === 'string' ? text.normalize('NFKC').toLocaleLowerCase().replace(/\s+/g, ' ').trim() : '';
}

function shingles(text) {
    const words = text.slice(0, 12000).match(/[\p{L}\p{N}]+/gu) || [];
    const result = new Set();
    for (let i = 0; i + 2 < words.length; i++) result.add(words.slice(i, i + 3).join(' '));
    return result;
}

export function matchingContent(online, local) {
    const matches = [];
    for (const key of fields) {
        const left = normalized(online[key]);
        const right = normalized(local?.data?.[key] ?? local?.[key]);
        if (left.length < 60 || right.length < 60) continue;
        if (left === right) { matches.push(key); continue; }
        const a = shingles(left), b = shingles(right);
        if (a.size < 12 || b.size < 12) continue;
        let overlap = 0;
        for (const value of a) if (b.has(value)) overlap++;
        if (overlap / (a.size + b.size - overlap) >= 0.85) matches.push(key);
    }
    return matches;
}

export async function findImportCandidates(online) {
    const candidates = await CoreAPI.checkCharacterForDuplicatesAsync(online);
    if (online.provider !== 'botbooru') return candidates;
    const available = fields.some(key => normalized(online.fields?.[key]).length >= 60);
    if (!available) {
        CoreAPI.showToast(t('smart.content.unavailable'), 'warning', 8000);
        return candidates;
    }

    const dialog = document.createElement('dialog');
    dialog.className = 'cl-smart-import cl-content-scan';
    dialog.setAttribute('aria-labelledby', 'clContentScanTitle');
    const header = document.createElement('header');
    const heading = document.createElement('h2');
    heading.id = 'clContentScanTitle';
    heading.textContent = t('smart.content.title');
    header.append(heading);
    const body = document.createElement('div');
    body.className = 'cl-smart-content';
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    const progress = document.createElement('progress');
    progress.style.width = '100%';
    const cancel = document.createElement('button');
    cancel.className = 'action-btn secondary';
    cancel.type = 'button';
    cancel.textContent = t('ui.cancel');
    const footer = document.createElement('footer');
    footer.append(cancel);
    body.append(status, progress);
    dialog.append(header, body, footer);
    document.body.append(dialog);
    const controller = new AbortController();
    cancel.onclick = () => controller.abort();
    dialog.addEventListener('cancel', event => { event.preventDefault(); controller.abort(); });
    const list = CoreAPI.getAllCharacters().slice();
    progress.max = Math.max(list.length, 1);
    progress.value = 0;
    status.textContent = t('smart.content.progress', { done:0, total:list.length });
    let unavailable = 0;
    dialog.showModal();
    try {
        const result = await scanCards(list, {
            signal:controller.signal,
            async load(item, signal) {
                try {
                    const loaded = await readLocalCard(item, signal, false, 32 * 1024 * 1024);
                    if (!loaded.card) unavailable++;
                    return loaded;
                } catch (error) {
                    if (signal.aborted) throw error;
                    unavailable++;
                    return { card:null };
                }
            },
            inspect:() => [],
            summarize:card => card ? matchingContent(online.fields, card) : [],
            onProgress(done, total) {
                progress.value = done;
                status.textContent = t('smart.content.progress', { done, total });
            },
        });
        if (controller.signal.aborted) return null;
        const existing = new Set(candidates.map(item => item.char.avatar));
        for (const entry of result.results) {
            if (!entry.summary.length || existing.has(entry.item.avatar)) continue;
            candidates.push({ char:entry.item, score:30, confidence:'low', exactSource:false,
                matchReason:t('smart.content.match', { fields:entry.summary.map(key => t('smart.field.' + key)).join(', ') }) });
        }
        if (unavailable) CoreAPI.showToast(t('smart.content.failed', { count:unavailable }), 'warning', 10000);
        return candidates.sort((a, b) => Number(b.exactSource) - Number(a.exactSource) || b.score - a.score);
    } finally {
        dialog.close();
        dialog.remove();
    }
}
