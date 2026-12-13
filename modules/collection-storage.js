import { validateCollectionRules } from './collection-rules.js';
import { createSafeProfileFile } from './profile-cas-store.js';

const FILE = '_cl_smart_collections.json';

function validateDocument(data) {
    if (!data || data.version !== 1 || !Array.isArray(data.collections)) throw new Error('Invalid collection storage; nothing was changed');
    if (data.manualOrder !== undefined && (!Array.isArray(data.manualOrder) || data.manualOrder.some(id => typeof id !== 'string') || new Set(data.manualOrder).size !== data.manualOrder.length)) throw new Error('Invalid collection storage; nothing was changed');
    if (data.manualPins !== undefined && (!data.manualPins || typeof data.manualPins !== 'object' || Array.isArray(data.manualPins) || Object.values(data.manualPins).some(value => typeof value !== 'boolean'))) throw new Error('Invalid collection storage; nothing was changed');
    const ids = new Set();
    for (const item of data.collections) {
        if (!item || typeof item.id !== 'string' || !item.id || ids.has(item.id) || typeof item.name !== 'string' || !item.name.trim() || item.name.length > 100 || !['and', 'or'].includes(item.mode)) throw new Error('Invalid collection storage; nothing was changed');
        ids.add(item.id);
        validateCollectionRules(item.rules, item.mode);
    }
    return data;
}

/** Profile-scoped storage uses the helper's compare-and-swap endpoint. */
export function createCollectionStorage(api, { fetchFile = fetch, scope } = {}) {
    const file = createSafeProfileFile(api, { name:FILE, empty:() => ({version:1,collections:[]}), validate:validateDocument, label:'collections', fetchFile, scope });
    return { read:file.read, async change(mutator) { return (await file.change(doc => mutator(doc.collections, doc))).result; } };
}
