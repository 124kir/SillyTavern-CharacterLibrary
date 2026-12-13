import { createSafeProfileFile } from './profile-cas-store.js';
import { COMPARE_FORMAT_VERSION, COMPARE_PROMPT_VERSION, compareFields, validateCompareResult } from './smart-compare-core.js';

const MAX_RECORDS = 6;
const hash = /^[a-f0-9]{64}$/;
export function compareVariant({ model, recipient, label }, language) {
    return JSON.stringify([model, recipient, label, COMPARE_PROMPT_VERSION, COMPARE_FORMAT_VERSION, language]);
}

export function compareStorage(api, key, scope, fetchFile = fetch) {
    if (!hash.test(key) || !hash.test(scope ?? '')) throw Error('Comparison scope unavailable');
    return createSafeProfileFile(api, {
        name:'_cl_compare_' + key + '.json', scope, fetchFile, label:'Smart Compare',
        empty:() => ({ version:1, records:[] }),
        validate(doc) {
            if (doc?.version !== 1 || !Array.isArray(doc.records) || doc.records.length > MAX_RECORDS) throw Error('Invalid comparison cache');
            for (const item of doc.records) {
                if (typeof item?.variant !== 'string' || !Array.isArray(item.hashes) || item.hashes.length !== 2
                    || !item.hashes.every(value => hash.test(value)) || typeof item.date !== 'string' || typeof item.model !== 'string') {
                    throw Error('Invalid comparison cache record');
                }
                const variant = JSON.parse(item.variant);
                if (!Array.isArray(variant) || variant.length !== 6) throw Error('Invalid comparison cache variant');
                if (variant[4] === COMPARE_FORMAT_VERSION) {
                    validateCompareResult(item.result);
                    if (!Array.isArray(item.coverage) || item.coverage.length !== 2 || item.coverage.some(side =>
                        !['original', 'public', 'missing'].includes(side?.completeness) ||
                        ['included', 'missing', 'shortened'].some(field => !Array.isArray(side[field]) ||
                            side[field].length > compareFields.length || side[field].some(value => !compareFields.includes(value))))) {
                        throw Error('Invalid comparison coverage');
                    }
                }
            }
            return doc;
        },
    });
}

export function compareCached(doc, variant, hashes) {
    const record = doc.records.find(item => item.variant === variant);
    if (!record) return { record:null, stale:false };
    return { record, stale:record.hashes.some((value, index) => value !== hashes[index]) };
}

export function saveComparison(store, record) {
    return store.change(doc => {
        doc.records = [record, ...doc.records.filter(item => item.variant !== record.variant)].slice(0, MAX_RECORDS);
    });
}
