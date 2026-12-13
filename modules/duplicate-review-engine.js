export { summarizeReviewCard } from '../extras/cl-helper/fingerprint-algorithms.js';

export const categories = {
    png:'Identical PNG', json:'Identical canonical JSON', definition:'Identical definition',
    source:'Same online source ID', fields:'Matching fields', changed:'Possible changed version',
    probable:'Probable duplicate', insufficient:'Insufficient data',
};
const compare = (left, right) => left < right ? -1 : left > right ? 1 : 0;

function add(index, key, row) {
    if (!key) return;
    if (!index.has(key)) index.set(key, [row]);
    else index.get(key).push(row);
}

function post(index, key, row) {
    const previous = index.get(key);
    if (previous === undefined) index.set(key, row);
    else if (previous !== null && !Array.isArray(previous)) index.set(key, [previous, row]);
    else if (previous?.length === 32) index.set(key, null);
    else previous?.push(row);
}

function equalPairs(members, property) {
    const frequencies = new Map();
    let pairs = 0;
    for (const row of members) {
        if (!row[property]) continue;
        const seen = frequencies.get(row[property]) || 0;
        pairs += seen;
        frequencies.set(row[property], seen + 1);
    }
    return pairs;
}

const overlap = (a, b) => {
    let shared = 0;
    for (let i = 0, j = 0; i < a.length && j < b.length;) {
        if (a[i] === b[j]) { shared++; i++; j++; }
        else if (a[i] < b[j]) i++;
        else j++;
    }
    return shared;
};

/** Bounded text matching on synopsis concepts. Keep only the best comparison per card. */
export async function matchSummaryText(rows, { signal, onProgress = () => {}, minimum = 0.62 } = {}) {
    const postings = new Map(), matches = new Array(rows.length);
    let comparisons = 0;
    async function yieldToBrowser(phase, index) {
        signal?.throwIfAborted();
        onProgress(phase, index, rows.length);
        await new Promise(resolve => setTimeout(resolve, 0));
    }
    for (let i = 0; i < rows.length; i++) {
        if (i % 512 === 0) await yieldToBrowser('index', i);
        const summary = rows[i].summary;
        if (!summary?.language || summary.keys?.length < 6) continue;
        for (const key of summary.keys) post(postings, summary.language + ':' + key, i);
    }
    for (let i = 0; i < rows.length; i++) {
        if (i % 512 === 0) await yieldToBrowser('compare', i);
        const summary = rows[i].summary;
        if (!summary?.language || summary.keys?.length < 6) continue;
        const possible = new Map();
        const lists = summary.keys.map(key => postings.get(summary.language + ':' + key)).filter(Array.isArray);
        lists.sort((a, b) => a.length - b.length);
        for (const list of lists.slice(0, 12)) for (const other of list) {
            if (other <= i || rows[i].cardHash && rows[i].cardHash === rows[other].cardHash) continue;
            possible.set(other, (possible.get(other) ?? 0) + 1);
        }
        const shortlist = [...possible].filter(([, shared]) => shared >= 2).sort((a, b) => b[1] - a[1]).slice(0, 24);
        for (const [other] of shortlist) {
            comparisons++;
            const keys = rows[other].summary.keys;
            const score = 2 * overlap(summary.keys, keys) / (summary.keys.length + keys.length);
            if (score < minimum) continue;
            if (score > (matches[i]?.score ?? 0)) matches[i] = { index:other, score };
            if (score > (matches[other]?.score ?? 0)) matches[other] = { index:i, score };
        }
    }
    signal?.throwIfAborted();
    return { matches, comparisons };
}

function group(id, category, members, evidence, exact = false) {
    return {
        id, category, members, evidence, exact,
        matches:members.length * (members.length - 1) / 2,
    };
}

export async function indexDuplicateReview(rows, {
    includeSimilar = true, signal, onProgress = () => {}, clock = () => performance.now(),
} = {}) {
    const exact = new Map(), source = new Map(), names = new Map(), fields = new Map(), text = new Map();
    const groups = [], insufficient = [], families = new Map(), sharedName = new Map(), copies = new Set();
    const start = clock();
    const report = async (phase, index) => {
        signal?.throwIfAborted();
        onProgress(phase, index, rows.length);
        await new Promise(resolve => setTimeout(resolve, 0));
        signal?.throwIfAborted();
    };
    for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        if (row.issue) insufficient.push(row);
        const key = row.definition ? 'def:' + row.definition
            : row.cardHash ? 'json:' + row.cardHash : row.revision ? 'png:' + row.revision : '';
        add(exact, key, row);
        for (const id of row.sources || []) add(source, id, row);
        if (i % 256 === 0) await report('Grouping exact matches', i);
    }
    const byAvatar = (a, b) => compare(a.avatar, b.avatar);
    for (const [key, list] of exact) {
        if (list.length < 2) continue;
        const members = list.sort(byAvatar);
        const total = members.length * (members.length - 1) / 2;
        const png = equalPairs(members, 'revision');
        const json = Math.max(0, equalPairs(members, 'cardHash') - png);
        const definition = total - png - json;
        const matchCounts = { png, json, definition };
        const category = definition ? 'definition' : json ? 'json' : 'png';
        const reasons = [];
        if (png) reasons.push(png + ' · Same SHA-256 for the complete PNG');
        if (json) reasons.push(json + ' · Same SHA-256 for canonical card JSON');
        if (definition) reasons.push(definition + ' · Exact match of definition fields, greetings, character note and embedded lorebook');
        groups.push({ ...group(key, category, members, reasons, true), matchCounts });
        for (const [i, row] of members.entries()) {
            families.set(row, key);
            if (i > 0) copies.add(row);
        }
    }
    const withinExact = (left, right) => families.has(left) && families.get(left) === families.get(right);
    for (const [key, list] of source) {
        if (list.length < 2 || list.every(row => withinExact(list[0], row))) continue;
        const [provider, id] = JSON.parse(key);
        const claims = new Set(list.map(row => row.sourceIds?.[key]).filter(Boolean));
        const reasons = [`${provider} · ${id}`];
        if (claims.size > 1) reasons.push('Conflicting source identifiers');
        groups.push(group('source:' + key, 'source', list.sort(byAvatar), reasons));
    }
    // Suggest one text comparison between exact families. Source IDs above retain every member.
    if (includeSimilar) for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        if (i % 256 === 0) await report('Indexing text', i);
        if (copies.has(row) || !row.shingleKeys) continue;
        if (row.nameKey) add(names, row.nameKey, row);
        for (const [field, hash] of Object.entries(row.fields)) post(fields, field + ':' + hash, row);
        for (const hash of row.shingleKeys) post(text, hash, row);
    }
    // A common name is displayed as one shared property. No pair expansion.
    for (const [key, list] of names) {
        if (list.length <= 32 || list.every(row => withinExact(list[0], row))) continue;
        if (!JSON.parse(key)[0]) continue;
        groups.push(group('name:' + key, 'probable', list.sort(byAvatar), ['Shared normalized name and author; compare definitions']));
        for (const row of list) sharedName.set(row, key);
    }
    const indexMs = clock() - start;
    let candidates = 0;
    if (includeSimilar) for (let i = 0; i < rows.length; i++) {
        if (i % 128 === 0) await report('Comparing candidates', i);
        const row = rows[i];
        if (copies.has(row) || !row.shingleKeys) continue;
        const possible = new Map();
        const collect = (members, kind) => {
            for (const other of members || []) {
                if (byAvatar(row, other) >= 0 || withinExact(row, other)
                    || row.sources.some(id => other.sources.includes(id))) continue;
                const evidence = possible.get(other) || { words:0, rare:0, field:false, name:false };
                if (kind === 'words') {
                    evidence.words++;
                    if (members.length <= 4) evidence.rare++;
                } else evidence[kind] = true;
                possible.set(other, evidence);
            }
        };
        const name = JSON.parse(row.nameKey)[0] ? names.get(row.nameKey) : null;
        if (name?.length <= 32) collect(name, 'name');
        for (const [field, hash] of Object.entries(row.fields)) {
            const posting = fields.get(field + ':' + hash);
            if (Array.isArray(posting)) collect(posting, 'field');
        }
        const postings = Array.from(row.shingleKeys, key => text.get(key)).filter(Array.isArray);
        postings.sort((a, b) => a.length - b.length);
        for (const posting of postings.slice(0, 16)) collect(posting, 'words');
        for (const [other, evidence] of possible) {
            if (!evidence.field && !evidence.name && evidence.words < 2) continue;
            candidates++;
            const identical = Object.keys(row.fields).filter(key => row.fields[key] === other.fields[key]);
            const total = row.shingleKeys.length + other.shingleKeys.length;
            const similarity = evidence.rare >= 2 && total ? 2 * overlap(row.shingleKeys, other.shingleKeys) / total : 0;
            const similar = similarity >= 0.68;
            const labeledName = evidence.name || sharedName.get(row) && sharedName.get(row) === sharedName.get(other);
            if (!identical.length && !similar && !evidence.name) continue;
            const category = similar && (labeledName || identical.length) && similarity < 0.98 ? 'changed'
                : similar || evidence.name && !identical.length ? 'probable' : 'fields';
            const reasons = identical.map(key => 'Same field · ' + key.replaceAll('_', ' '));
            if (similar) reasons.push(Math.round(similarity * 100) + '% shared normalized text shingles');
            if (labeledName) reasons.push('Same normalized name and author');
            groups.push(group('pair:' + JSON.stringify([row.avatar, other.avatar]), category, [row, other], reasons));
        }
    }
    signal?.throwIfAborted();
    return { groups, insufficient, candidates, indexMs, compareMs:clock() - start - indexMs };
}

export const primaryRules = {
    completeness:'More populated definition fields', linked:'Online link', tokens:'More tokens (local estimate)',
    greetings:'More alternate greetings', lorebook:'Embedded lorebook', tags:'More local tags', notes:'Local and creator notes',
    favorite:'Favorite', playlists:'More playlists', modified:'Newer file modification', version:'Higher numeric version',
};
export const defaultPrimaryRules = Object.keys(primaryRules).filter(key => key !== 'modified');
const metrics = {
    linked:row => Number(row.sources?.length > 0), tags:row => row.tags?.length || 0,
    notes:row => Number(!!row.notes), playlists:row => row.playlists?.length || 0,
};
const numericVersion = value => /^v?\d+(?:\.\d+){0,5}$/i.test(value || '')
    ? value.replace(/^v/i, '').split('.').map(Number) : null;
function ruleCompare(key, left, right) {
    if (key !== 'version') return (metrics[key]?.(left) ?? left[key] ?? 0) - (metrics[key]?.(right) ?? right[key] ?? 0);
    const a = numericVersion(left.version), b = numericVersion(right.version);
    if (!a || !b) return Number(!!a) - Number(!!b);
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
        if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) - (b[i] || 0);
    }
    return 0;
}

export function suggestPrimary(group, enabled = defaultPrimaryRules) {
    const { members } = group;
    let best = members[0];
    const order = (left, right) => {
        for (const key of enabled) {
            const difference = ruleCompare(key, left, right);
            if (difference) return difference;
        }
        return 0;
    };
    for (const row of members) if (order(row, best) > 0) best = row;
    const reasons = enabled.filter(key => members.some(row => ruleCompare(key, best, row) > 0));
    const conflicts = [];
    if (!group.exact) conflicts.push('Content identity is unproven');
    if (group.category === 'definition' && members.some(row => row.nameKey !== best.nameKey)) {
        conflicts.push('Identical definition with different names or authors');
    }
    if (members.some(row => !row.cardHash || !row.revision)) conflicts.push('Some card data is unavailable');
    if (enabled.some(key => members.some(row => ruleCompare(key, best, row) < 0))) conflicts.push('Selection rules favor different cards');
    const loses = (key, row) => row[key]?.some(value => !best[key]?.includes(value));
    if (members.some(row => loses('sources', row))) conflicts.push('Other cards have distinct source links');
    if (members.some(row => loses('tags', row) || loses('playlists', row) || row.notes && row.notes !== best.notes || row.favorite && !best.favorite)) {
        conflicts.push('Other cards have distinct tags, notes, favorites or playlists');
    }
    return { row:best, reasons:reasons.length ? reasons.map(key => primaryRules[key]) : ['Tied on enabled rules · filename order'], conflicts };
}
