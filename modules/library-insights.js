import { insightFields as fields } from '../extras/cl-helper/fingerprint-algorithms.js';
export { summarizeCard } from '../extras/cl-helper/fingerprint-algorithms.js';

function insightAccumulator(total) {
    const result = { total, unavailable: [], sources: new Map(), creators: new Map(), tags: new Map(), months: new Map(), sizes: new Map(), fileSizes: new Map(), fields: new Map(), linked: new Map() };
    const push = (map, key, index) => {
        if (!map.has(key)) map.set(key, []);
        map.get(key).push(index);
    };
    function add(row, index) {
        if (!row?.available) { result.unavailable.push(index); return; }
        const sources = row.sources || (row.source ? [row.source] : []);
        for (const source of sources) push(result.sources, source, index);
        if (!row.linkKnown) push(result.sources, 'Unknown', index);
        else if (!sources.length) push(result.sources, 'Unlinked', index);
        push(result.linked, sources.length ? 'Linked' : row.linkKnown ? 'Unlinked' : 'Unknown', index);
        push(result.creators, row.creator || 'Unknown', index);
        for (const tag of row.tags) push(result.tags, tag, index);
        push(result.months, row.month || 'Unknown', index);
        const bytes = row.fileBytes;
        push(result.fileSizes, bytes == null ? 'Unknown' : bytes < 100 * 1024 ? '< 100 KiB' : bytes < 1024 * 1024 ? '100 KiB–1 MiB' : bytes < 5 * 1024 * 1024 ? '1–5 MiB' : '5 MiB+', index);
        const n = row.textSize;
        push(result.sizes, n < 1000 ? '< 1k characters' : n < 5000 ? '1k–5k characters' : n < 20000 ? '5k–20k characters' : '20k+ characters', index);
        for (const name of fields) push(result.fields, `${name}:${row.present[name] ? 'filled' : 'empty'}`, index);
    }
    return { result, add };
}

export function aggregateInsights(rows) {
    const accumulator = insightAccumulator(rows.length);
    rows.forEach(accumulator.add);
    return accumulator.result;
}

export async function aggregateInsightsAsync(rows, { shouldCancel = () => false, chunkSize = 1000 } = {}) {
    const accumulator = insightAccumulator(rows.length);
    for (let i = 0; i < rows.length; i++) {
        if (shouldCancel()) return null;
        accumulator.add(rows[i], i);
        if ((i + 1) % chunkSize === 0) await new Promise(resolve => setTimeout(resolve, 0));
    }
    return shouldCancel() ? null : accumulator.result;
}
