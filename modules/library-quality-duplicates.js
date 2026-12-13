export { canonicalJson, duplicateDigest, hashCardData, hashPng, normalizeName, summarizeDuplicates } from '../extras/cl-helper/fingerprint-algorithms.js';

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
