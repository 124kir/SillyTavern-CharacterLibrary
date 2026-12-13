import CoreAPI from '../core-api.js';
import { t } from '../i18n.js';
import { readLocalCard } from '../library-quality.js';
import { scanCards } from '../library-quality-engine.js';

const MAX_CONTENT_READS = 15;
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

function withContentMatch(candidate, matched) {
    return { ...candidate, matchReason:t('smart.content.match', {
        fields:matched.map(key => t('smart.field.' + key)).join(', '),
    }) };
}

export async function findImportCandidates(online, { fullContent = false, includeLikely = false } = {}) {
    const available = fields.some(key => normalized(online.fields?.[key]).length >= 60);
    const candidates = await CoreAPI.checkCharacterForDuplicatesAsync(online, { includeContentCandidates:fullContent && available });
    if (!fullContent) {
        return candidates.map(candidate => candidate.exactSource || candidate.sourceState === 'conflict' || candidate.indexedFields?.length || matchingContent(online.fields, candidate.char).length
            ? candidate : { ...candidate, unverified:true });
    }

    const evidence = candidate => candidate.exactSource || candidate.sourceState === 'conflict' || candidate.indexedFields?.length;
    const matches = candidates.filter(evidence);
    const likely = includeLikely ? candidates.filter(candidate => !evidence(candidate)).map(candidate => ({ ...candidate, unverified:true })) : [];
    if (!available) {
        if (!matches.length) CoreAPI.showToast(t('smart.content.unavailable'), 'warning', 8000);
        return [...matches, ...likely];
    }

    const shortlist = [];
    for (const candidate of candidates) {
        if (evidence(candidate)) continue;
        if (candidate.char._slim) {
            if (shortlist.length < MAX_CONTENT_READS && candidate.char.avatar) shortlist.push(candidate);
        } else {
            const matched = matchingContent(online.fields, candidate.char);
            if (matched.length) matches.push(withContentMatch(candidate, matched));
        }
    }
    if (!shortlist.length) return [...matches, ...likely.filter(candidate => !matches.some(match => match.char.avatar === candidate.char.avatar))];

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
    progress.max = shortlist.length;
    progress.value = 0;
    status.textContent = t('smart.content.progress', { done:0, total:shortlist.length });
    let unavailable = 0;
    dialog.showModal();
    try {
        const result = await scanCards(shortlist, {
            signal:controller.signal,
            async load(item, signal) {
                try {
                    const loaded = await readLocalCard(item.char, signal, false, 32 * 1024 * 1024);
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
        for (const entry of result.results) {
            if (entry.summary.length) matches.push(withContentMatch(entry.item, entry.summary));
        }
        if (unavailable) CoreAPI.showToast(t('smart.content.failed', { count:unavailable }), 'warning', 10000);
        return [...matches.sort((a, b) => Number(b.exactSource) - Number(a.exactSource) || b.score - a.score), ...likely.filter(candidate => !matches.some(match => match.char.avatar === candidate.char.avatar))];
    } finally {
        dialog.close();
        dialog.remove();
    }
}

// Query the shared profile-scoped index; no vectors are generated for library cards here.
export async function findIndexedImportCandidates(online, { signal, progress = () => {} } = {}) {
    const { projectSearchCard } = await import('../../extras/cl-helper/fingerprint-algorithms.js');
    const { tokens } = await import('../smart-search-engine.js');
    const { syncIntelligenceIndex, queryIntelligence, queryIntelligenceVectors } = await import('../intelligence-index.js');
    const projection = projectSearchCard({ data:online.fields }, null);
    const parts = projection ? Object.values(projection.fields) : [];
    if (!parts.some(value => value.length >= 60)) return { candidates:[], status:'limited' };
    const query = [...new Set(parts.flatMap(value => tokens(value)))].slice(0, 80).join(' ');
    if (!query) return { candidates:[], status:'limited' };
    const snapshot = await syncIntelligenceIndex({ encode:false, signal, progress });
    signal?.throwIfAborted();
    const vectors = await queryIntelligenceVectors([parts.join(' ').slice(0,1800)], signal);
    const hits = await queryIntelligence('search', { clauses:[query], positive:vectors, limit:50 });
    signal?.throwIfAborted();
    const chars = new Map(CoreAPI.getAllCharacters().filter(char => char?.avatar).map(char => [char.avatar,char]));
    const candidates = hits.flatMap(hit => {
        const char = chars.get(hit.avatar);
        if (!char) return [];
        return [{ char, unverified:true, indexedSearch:true, semantic:hit.semantic != null,
            matchReason:hit.matches?.length ? t('smart.picker.textMatch', { terms:hit.matches.slice(0,4).join(', ') }) : t('smart.picker.semantic') }];
    });
    return { candidates, status:vectors.length && hits.some(hit => hit.semantic != null) ? 'hybrid' : 'text',
        indexed:snapshot.stats.total, total:snapshot.total, vectors:snapshot.stats.vectors };
}
