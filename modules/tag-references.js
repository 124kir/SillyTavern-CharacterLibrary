import { createCollectionStorage } from './collection-storage.js';
import { createSafeProfileFile } from './profile-cas-store.js';

export function canonicalTagKey(tag) {
    return tag.normalize('NFKC').toLowerCase().normalize('NFD')
        .replace(/\p{M}+/gu, '').replace(/[\p{Pd}\s]+/gu, ' ').trim();
}

export function rewriteTagRules(rules, renames) {
    const mapping = new Map(renames.map(({ from, to }) => [from.trim().toLowerCase(), to.trim()]));
    return rules.map(rule => {
        if (rule.field !== 'tags' || !['includes','excludes'].includes(rule.operator) || typeof rule.value !== 'string') return rule;
        const to = mapping.get(rule.value.trim().toLowerCase());
        return to === undefined ? rule : { ...rule, value:to };
    });
}

const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

export function reconcileTagRuleRecords(doc, records, key, job, mode) {
    if (doc.tagOperations != null && !Array.isArray(doc.tagOperations)) throw new Error('Invalid tag reference receipts');
    const history = doc.tagOperations ??= [];
    let prior = history.find(entry => entry.id === job.id);
    if (mode === 'apply') {
        if (prior) return { conflicts:0 };
        prior = { id:job.id, entries:[] };
        for (const record of records) {
            if (!Array.isArray(record.rules)) continue;
            const after = rewriteTagRules(record.rules, job.references);
            if (same(record.rules, after)) continue;
            prior.entries.push({ key:record[key], before:record.rules, after });
            record.rules = after;
        }
        history.push(prior);
        if (history.length > 10) history.shift();
        return { conflicts:0 };
    }
    let conflicts = 0;
    for (const entry of prior?.entries ?? []) {
        const record = records.find(item => item[key] === entry.key);
        if (!record || !same(record.rules, entry.after)) { conflicts++; continue; }
        record.rules = entry.before;
    }
    if (prior && !conflicts) doc.tagOperations = history.filter(entry => entry !== prior);
    else if (prior) prior.entries = prior.entries.filter(entry => {
        const record = records.find(item => item[key] === entry.key);
        return !record || !same(record.rules, entry.before);
    });
    return { conflicts };
}

export function createPresetStorage(api, { scope, fetchFile = fetch } = {}) {
    return createSafeProfileFile(api, {
        name:'_cl_filterpresets.json', scope, fetchFile, label:'filter presets',
        empty:() => ({ version:1, char:[], chat:[] }),
        validate(data) {
            if (data?.version !== 1 || data.char != null && !Array.isArray(data.char)
                || data.chat != null && !Array.isArray(data.chat)) throw new Error('Invalid filter presets');
            data.char ??= [];
            data.chat ??= [];
            return data;
        },
    });
}

export async function reconcileStoredTagReferences(api, job, mode) {
    const scope = job.owner;
    const run = job.result;
    const presets = createPresetStorage(api, { scope });
    const collections = createCollectionStorage(api, { scope });
    const { result:presetResult } = await presets.change(doc => reconcileTagRuleRecords(doc, doc.char, 'uid', run, mode));
    const collectionResult = await collections.change((items, doc) =>
        reconcileTagRuleRecords(doc, items, 'id', run, mode));
    return { conflicts:presetResult.conflicts + collectionResult.conflicts };
}
