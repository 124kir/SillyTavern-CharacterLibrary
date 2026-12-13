/**
 * Lossless prefilter for the existing duplicate name scorer.
 * Its name gate requires variants of >= 3 UTF-16 code units that are equal,
 * prefix-related, or have Levenshtein similarity >= 0.7. All such pairs
 * share a bigram: an edit destroys at most two bigrams, and the maximum
 * permitted distance is floor(0.3 * maxLength). Prefixes share a bigram.
 * This only selects candidates; the existing scorer and grouping decide matches.
 */
export function createDuplicateNameIndex(records) {
    const postings = new Map();
    const grams = value => {
        const s = String(value).toLowerCase().trim();
        const result = new Set();
        if (s.length >= 3) for (let i = 0; i < s.length - 1; i++) result.add(s.slice(i, i + 2));
        return result;
    };
    for (let i = 0; i < records.length; i++) {
        const unique = new Set();
        for (const variant of records[i]?.nameVariants || []) for (const gram of grams(variant)) unique.add(gram);
        for (const gram of unique) {
            let list = postings.get(gram);
            if (!list) postings.set(gram, list = []);
            list.push(i);
        }
    }
    return {
        candidates(index) {
            const found = new Set();
            for (const variant of records[index]?.nameVariants || []) {
                for (const gram of grams(variant)) {
                    for (const other of postings.get(gram) || []) if (other > index) found.add(other);
                }
            }
            return [...found].sort((a, b) => a - b);
        }
    };
}
