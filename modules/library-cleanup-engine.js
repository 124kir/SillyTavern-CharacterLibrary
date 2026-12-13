import { groupDuplicateSummaries } from './library-quality-duplicates.js';
import { matchSummaryText } from './duplicate-review-engine.js';

export const DEFAULT_THRESHOLD = 35;
export const decisions = ['keep', 'later', 'candidate'];
export const reasons = ['png', 'json', 'structure', 'empty', 'thin', 'template', 'name', 'similar', 'unavailable'];
const weights = { png:66, json:55, structure:42, empty:72, thin:40, template:68, name:18, similar:12, unavailable:0 };
const byName = (a, b) => a.name.localeCompare(b.name) || a.avatar.localeCompare(b.avatar);

export function isProtected(row, decisionsByAvatar) {
    return row.protected || decisionsByAvatar.get(row.avatar)?.[2] === 'keep';
}

export async function analyzeCleanup(rows, saved, { signal, onProgress = () => {}, similarityThreshold } = {}) {
    const result = rows.map(row => ({ ...row, signals:[], reviewConfidence:'low', score:0 }));
    const byPriority = (a, b) => Number(isProtected(b, saved)) - Number(isProtected(a, saved)) ||
        byName(a, b);
    const { files, cardData } = groupDuplicateSummaries(result.map(row => ({
        fileHash:row.revision, cardHash:row.cardHash, identifiers:[],
    })));
    for (const [type, groups] of [['png', files], ['json', cardData]]) for (const group of groups) {
        const [primary, ...copies] = group.indexes.map(index => result[index]).sort(byPriority);
        for (const row of copies) {
            if (row.signals.some(signal => signal.code === 'png')) continue;
            row.signals.push({ code:type, match:primary.avatar });
        }
    }

    const semantic = await matchSummaryText(result, { signal, onProgress, minimum:similarityThreshold });
    for (const [index, row] of result.entries()) {
        const { local, checks = [], summary } = row;
        if (!local) row.signals.push({ code:'unavailable' });
        if (local?.malformed?.length || checks.some(code => ['invalid-card-metadata', 'invalid-image', 'invalid-data', 'invalid-extensions'].includes(code))) {
            row.signals.push({ code:'structure' });
        }
        if (local?.malformed?.length === 0 && local.meaning === 'empty') row.signals.push({ code:'empty' });
        if (local?.malformed?.length === 0 && local.meaning === 'thin') row.signals.push({ code:'thin' });
        if (local?.meaning === 'placeholder') row.signals.push({ code:'template' });
        if (checks.some(code => ['missing-name', 'invalid-name'].includes(code))) row.signals.push({ code:'name' });
        const match = semantic.matches[index];
        if (match) row.signals.push({ code:'similar', match:result[match.index].avatar, similarity:match.score, subjective:true });
        const significant = row.signals.some(signal => !signal.subjective && weights[signal.code] >= DEFAULT_THRESHOLD);
        const exact = row.signals.some(signal => ['png','json'].includes(signal.code));
        row.reviewConfidence = exact || local && local.malformed.length === 0 ? 'high' : local ? 'medium' : 'low';
        row.summaryConfidence = summary?.state === 'current' && summary.hints.length
            ? summary.manual || summary.truncated ? 'low' : 'medium' : 'unknown';
        const objective = row.signals.reduce((sum, signal) => sum + (signal.subjective ? 0 : weights[signal.code]), 0);
        // Similarity alone is a comparison lead and stays below the default review threshold.
        const similarityPoints = match && (significant || !objective) ? weights.similar : 0;
        for (const signal of row.signals) signal.points = signal.subjective ? similarityPoints : weights[signal.code];
        row.score = Math.min(100, objective + similarityPoints);
        delete row.cardHash;
    }
    const compare = (a, b) => b.score - a.score || byName(a, b);
    result.sort(compare);
    return { rows:result, comparisons:semantic.comparisons };
}

export function filterCleanup(rows, { minimum = 0, reason = '', decision = '', query = '', saved } = {}) {
    query = query.trim().toLocaleLowerCase();
    return rows.filter(row => row.score >= minimum &&
        (!reason || row.signals.some(signal => signal.code === reason)) &&
        (!decision || (saved?.get(row.avatar)?.[2] ?? 'pending') === decision) &&
        (!query || row.search.includes(query)));
}
