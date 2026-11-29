/** Compact, local collection analytics. Input must contain only card metadata. */
const fields = ['name', 'description', 'first_mes', 'personality', 'scenario', 'creator', 'creator_notes', 'mes_example'];
const value = (card, name) => { const top = card?.[name], nested = card?.data?.[name]; return top === '' && typeof nested === 'string' ? nested : (top ?? nested); };
const text = input => typeof input === 'string' ? input : '';

export function summarizeCard(card, source = null, linkKnown = true, fileBytes = null) {
    if (!card || typeof card !== 'object' || (card.spec != null && !['chara_card_v1', 'chara_card_v2', 'chara_card_v3'].includes(card.spec))) return { available: false };
    const invalidData = card.data !== undefined && (!card.data || typeof card.data !== 'object' || Array.isArray(card.data));
    const missingRequired = ['chara_card_v2', 'chara_card_v3'].includes(card.spec) && !card.data;
    if (invalidData || missingRequired) return { available: false };
    const present = Object.fromEntries(fields.map(name => [name, !!text(value(card, name)).trim()]));
    const tags = value(card, 'tags');
    const content = fields.map(name => text(value(card, name)));
    const sources = Array.isArray(source) ? [...new Set(source.filter(Boolean))] : (source ? [source] : []);
    const dateRaw = card.date_added ?? card.create_date ?? card.data?.create_date;
    const date = dateRaw ? new Date(dateRaw) : null;
    return {
        available: true,
        source: sources[0] || null,
        sources,
        linkKnown,
        creator: text(value(card, 'creator')).trim() || null,
        tags: Array.isArray(tags) ? [...new Set(tags.filter(x => typeof x === 'string' && x.trim()).map(x => x.trim()))] : [],
        month: date && !Number.isNaN(date.getTime()) ? date.toISOString().slice(0, 7) : null,
        textSize: content.reduce((sum, part) => sum + part.length, 0),
        fileBytes: Number.isSafeInteger(fileBytes) && fileBytes >= 0 ? fileBytes : null,
        present,
    };
}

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
