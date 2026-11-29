const read = (card, field) => { const top = card?.[field], nested = card?.data?.[field]; return top === '' && typeof nested === 'string' ? nested : (top ?? nested); };
const normalize = value => typeof value === 'string' ? value.toLowerCase().trim().replace(/\s+/g, ' ') : '';
export const normalizeName = value => normalize(value).split('||')[0].trim()
    .replace(/\s*[\(\[\{]?\s*v(?:er(?:sion)?)?\.?\s*\d+[\)\]\}]?\s*$/i, '')
    .replace(/\s*[\(\[\{]?(?:updated?|fixed?|new|old|alt(?:ernate)?|edit(?:ed)?|copy|backup|nsfw)[\)\]\}]?\s*$/i, '').trim();
const fields = ['name', 'creator', 'description', 'personality', 'scenario', 'first_mes', 'mes_example', 'system_prompt', 'post_history_instructions', 'creator_notes'];

export async function summarizeDuplicates(card, links = [], digest = defaultDigest, fileHash = null) {
    if (!card || typeof card !== 'object') return null;
    if (card.spec != null && !['chara_card_v1', 'chara_card_v2', 'chara_card_v3'].includes(card.spec)) return { name: '', creator: '', fingerprint: null, fileHash, identifiers: [], tokens: [], contentHash: null };
    const validData = card.data && typeof card.data === 'object' && !Array.isArray(card.data);
    if ((card.data !== undefined && !validData) || (['chara_card_v2', 'chara_card_v3'].includes(card.spec) && !validData)) return null;
    const name = normalizeName(read(card, 'name'));
    const creator = normalize(read(card, 'creator')).replace(/[\s_-]/g, '');
    const values = fields.map(field => read(card, field));
    const greetings = read(card, 'alternate_greetings');
    const valid = values.every(value => value == null || typeof value === 'string') && (greetings == null || Array.isArray(greetings) && greetings.every(value => typeof value === 'string'));
    const substantive = values.slice(2).some(value => typeof value === 'string' && value.trim()) || Array.isArray(greetings) && greetings.some(value => typeof value === 'string' && value.trim());
    let fingerprint = null;
    if (name && valid && substantive) fingerprint = await digest(JSON.stringify([...values.map(value => value ?? ''), greetings ?? []]));
    const identifiers = [];
    const extensions = card.data?.extensions;
    if (extensions && typeof extensions === 'object' && !Array.isArray(extensions)) {
        for (const key of ['gallery_id', 'version_uid']) {
            const value = extensions[key];
            if (typeof value === 'string' && value.trim()) identifiers.push({ kind: key, value: value.trim() });
        }
    }
    if (Array.isArray(links)) for (const link of links) {
        const id = link?.id ?? link?.fullPath;
        if (link?.providerId && (typeof id === 'string' || typeof id === 'number') && String(id).trim()) identifiers.push({ kind: `source:${link.providerId}`, value: String(id).trim() });
    }
    // Exclude name and creator so renamed versions can still be compared.
    const body = valid ? [...values.slice(2), ...(greetings || [])].filter(x => typeof x === 'string').join(' ') : '';
    const tokens = [...new Set((body.slice(0, 20000).normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]{4,64}/gu) || []))].slice(0, 80);
    const contentHash = tokens.length >= 6 ? await digest(JSON.stringify(tokens)) : null;
    return { name, creator, fingerprint, fileHash, identifiers, tokens, contentHash };
}
// Canonicalize parsed JSON only; PNG image bytes and JSON key order do not affect this hash.
export function canonicalJson(value) {
    if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
    if (value && typeof value === 'object') {
        return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}';
    }
    return JSON.stringify(value);
}
export const duplicateDigest = defaultDigest;

export async function hashCardData(card) {
    return defaultDigest(canonicalJson(card));
}
export async function hashPng(bytes) {
    const result = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(result), b => b.toString(16).padStart(2, '0')).join('');
}
async function defaultDigest(value) {
    const result = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
    return Array.from(new Uint8Array(result), b => b.toString(16).padStart(2, '0')).join('');
}

/** Conservative prefilter; common tokens are skipped to bound pair work.
 * Results are suggestions for manual review, not proof of identity. */
export function findContentCandidates(summaries, { metrics, clock = () => performance.now() } = {}) {
    const start = metrics && clock();
    const postings = new Map();
    summaries.forEach((row, index) => {
        if (!row?.tokens || row.tokens.length < 6) return;
        for (const token of row.tokens) {
            if (!postings.has(token)) postings.set(token, []);
            postings.get(token).push(index);
        }
    });
    const limit = Math.min(40, Math.max(20, Math.floor(summaries.length * 0.02)));
    const common = new Map();
    for (const indexes of postings.values()) {
        if (indexes.length < 2 || indexes.length > limit) continue;
        for (let i = 0; i < indexes.length; i++) for (let j = i + 1; j < indexes.length; j++) {
            const key = `${indexes[i]}:${indexes[j]}`;
            common.set(key, (common.get(key) || 0) + 1);
        }
    }
    const candidates = [];
    if (metrics) { metrics.indexMs = clock() - start; metrics.candidates = 0; }
    for (const [pair, shared] of common) {
        if (shared < 3) continue;
        if (metrics) metrics.candidates++;
        const [a, b] = pair.split(':').map(Number);
        const first = summaries[a], second = summaries[b];
        const allShared = first.tokens.filter(token => second.tokens.includes(token)).length;
        if (2 * allShared / (first.tokens.length + second.tokens.length) >= 0.72) {
            candidates.push({ key: JSON.stringify([first.contentHash, second.contentHash].sort()), indexes: [a, b] });
        }
    }
    return candidates;
}

/** O(n) grouping of compact signatures. Same-name groups are candidates only. */
export function groupDuplicateSummaries(summaries, { includeContent = false, metrics } = {}) {
    const files = new Map(), cardData = new Map(), exact = new Map(), probable = new Map(), ids = new Map();
    const add = (map, key, index) => { if (!map.has(key)) map.set(key, []); map.get(key).push(index); };
    summaries.forEach((summary, index) => {
        if (!summary) return;
        if (summary.fileHash) add(files, summary.fileHash, index);
        if (summary.cardHash) add(cardData, summary.cardHash, index);
        if (summary.fingerprint) add(exact, summary.fingerprint, index);
        if (summary.name) add(probable, JSON.stringify([summary.name, summary.creator]), index);
        for (const id of summary.identifiers) add(ids, JSON.stringify([id.kind, id.value]), index);
    });
    const repeated = map => [...map].filter(([, indexes]) => indexes.length > 1).map(([key, indexes]) => ({ key, indexes }));
    const exactGroups = repeated(exact);
    const probableGroups = repeated(probable).filter(group => {
        const hashes = new Set(group.indexes.map(i => summaries[i].fingerprint));
        return hashes.size > 1 || hashes.has(null);
    });
    return { files: repeated(files), cardData: repeated(cardData), exact: exactGroups, probable: probableGroups, content: includeContent ? findContentCandidates(summaries, { metrics }) : [], identifiers: repeated(ids) };
}

/** Only inputs used by the particular group rule invalidate its exception. */
export function duplicateGroupEvidence(type, group, fingerprint) {
    return type === 'exact' ? [group.key, fingerprint, group.indexes.length] : [group.key, group.indexes.length];
}
