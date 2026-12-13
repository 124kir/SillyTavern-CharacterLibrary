import { duplicateDigest, reviewFieldHashes } from '../extras/cl-helper/fingerprint-algorithms.js';
import CoreAPI from './core-api.js';
import { t } from './i18n.js';
import { CL_HELPER_PLUGIN_BASE } from './providers/provider-utils.js';

const pageSize = 128;

// Refresh through the normal catalog entry point before choosing a generation.
export async function prepareLibraryAnalysis() {
    return await globalThis.prepareLibraryAnalysis?.() ?? null;
}

export async function loadLibraryFingerprints(context, view, signal, onProgress = () => {}) {
    if (!context) return null;
    const rows = new Map();
    const { scope, revision } = context;
    let generation;
    let total;
    for (let offset = 0; total == null || offset < total; offset += pageSize) {
        signal?.throwIfAborted();
        const response = await CoreAPI.apiRequest(CL_HELPER_PLUGIN_BASE + '/library-fingerprints', 'POST',
            { revision, generation, offset, view }, { cache: 'no-store', signal });
        if (!offset && [404, 405, 503].includes(response?.status)) return null;
        if (!response?.ok) throw new Error(t('library.analysis.unavailable'));
        const page = await response.json();
        if (page.scope !== scope || page.revision !== revision || page.version !== 2 ||
            typeof page.generation !== 'string' || (generation && page.generation !== generation) ||
            !Number.isSafeInteger(page.total) || page.total < 0 || (total != null && page.total !== total) ||
            !Array.isArray(page.rows) || page.rows.length !== Math.max(0, Math.min(pageSize, page.total - offset))) {
            throw new Error(t('library.analysis.unavailable'));
        }
        total = page.total;
        generation = page.generation;
        for (const row of page.rows) rows.set(row.avatar, row);
        onProgress(rows.size, total);
    }
    if (!isLibraryAnalysisCurrent(context)) throw new Error(t('ui.results-are-from-the-last-scan-and'));
    return rows;
}

export function isLibraryAnalysisCurrent(context) {
    return !context || globalThis.isLibraryAnalysisCurrent?.(context) === true;
}

export async function lookupImportFieldMatches(fields) {
    const context = globalThis.getLibraryAnalysisContext?.();
    if (!context) return new Map();
    try {
        const hashes = await reviewFieldHashes(fields, duplicateDigest, 60);
        if (!Object.keys(hashes).length) return new Map();
        const response = await CoreAPI.apiRequest(CL_HELPER_PLUGIN_BASE + '/library-import-candidates', 'POST',
            { revision: context.revision, fields: hashes }, { cache: 'no-store', signal: AbortSignal.timeout(2500) });
        if (!response?.ok) return new Map();
        const result = await response.json();
        if (result.scope !== context.scope || result.revision !== context.revision || !isLibraryAnalysisCurrent(context) ||
            !Array.isArray(result.matches)) return new Map();
        return new Map(result.matches.map(match => [match.avatar, match.fields]));
    } catch { return new Map(); }
}

export async function compareIndexedPublicFields(avatar, results) {
    const context = globalThis.getLibraryAnalysisContext?.();
    if (!avatar || !context) return new Map();
    try {
        const response = await CoreAPI.apiRequest(CL_HELPER_PLUGIN_BASE + '/library-fingerprints', 'POST',
            { revision: context.revision, view: 'match-fields', avatar }, { cache: 'no-store', signal: AbortSignal.timeout(2500) });
        if (!response?.ok) return new Map();
        const { scope, revision, fields } = await response.json();
        if (scope !== context.scope || revision !== context.revision || !isLibraryAnalysisCurrent(context)) return new Map();
        const comparisons = await Promise.all(results.slice(0, 32).map(async result => {
            const candidates = await reviewFieldHashes(result, duplicateDigest, 60);
            return [result, Object.keys(candidates).filter(field => candidates[field] === fields?.[field])];
        }));
        return isLibraryAnalysisCurrent(context) ? new Map(comparisons) : new Map();
    } catch { return new Map(); }
}
