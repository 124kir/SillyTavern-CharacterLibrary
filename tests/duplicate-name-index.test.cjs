const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./harness.cjs');

async function setup() {
    const f = fixture();
    f.functions('app/library.js', 'stringSimilarity', 'isNamePrefixMatch', 'normalizeCharName', 'nameVariantsForDupe', 'wordSetSimilarity', 'calculateFastSimilarity');
    const { createDuplicateNameIndex } = await f.load('modules/duplicate-name-index.js');
    return { ...f.context, createDuplicateNameIndex };
}

test('bigram prefilter includes every old name-gate match for exhaustive synthetic names', async () => {
    const { stringSimilarity, isNamePrefixMatch, createDuplicateNameIndex } = await setup();
    const names = [];
    function expand(prefix, left) {
        if (!left) { names.push(prefix); return; }
        for (const c of 'ab-') expand(prefix + c, left - 1);
    }
    for (let length = 3; length <= 5; length++) expand('', length);
    names.push('abcd', 'abcd: extra', 'фантазия', 'фантазия 2', 'hello || name', 'HELLO');
    const records = names.map(name => ({ nameVariants: [name] }));
    const index = createDuplicateNameIndex(records);
    for (let i = 0; i < names.length; i++) {
        const candidates = new Set(index.candidates(i));
        for (let j = i + 1; j < names.length; j++) {
            const a = names[i], b = names[j];
            if (a === b || isNamePrefixMatch(a, b) || stringSimilarity(a, b) >= 0.7) {
                assert.ok(candidates.has(j), `missed ${a} / ${b}`);
            }
        }
    }
});

test('indexed greedy results equal old full comparison on labelled variants', async () => {
    const { nameVariantsForDupe, calculateFastSimilarity, createDuplicateNameIndex } = await setup();
    const examples = [
        ['Alice', 'writer', 'same sample text'], ['Alice v2', 'writer', 'same sample text'],
        ['Alice: the mage', 'writer', 'other'], ['Bob', 'writer', 'other'],
        ['Bob || alt', 'writer', 'other'], ['Charlie', 'different', 'other'],
        ['Charlye', 'different', 'other'], ['独立角色', 'author', 'x'], ['独立角色 copy', 'author', 'x'],
    ];
    const records = examples.map(([name, creator, description], i) => ({
        avatar: String(i), nameVariants: nameVariantsForDupe(name), creator, creatorCompact: creator,
        description: description.repeat(5), descWords: new Set(description.repeat(5).toLowerCase().match(/\b\w{3,}\b/g) || []), firstMes: '', personality: '', scenario: '', creatorNotes: '', mesExample: '', systemPrompt: '',
    }));
    const index = createDuplicateNameIndex(records);
    function scan(indexed, threshold = 25) {
        const processed = new Set(), result = [];
        for (let i = 0; i < records.length; i++) {
            if (processed.has(i)) continue;
            const matches = [];
            const candidates = indexed ? index.candidates(i) : Array.from({ length: records.length - i - 1 }, (_, k) => i + k + 1);
            for (const j of candidates) if (!processed.has(j) && calculateFastSimilarity(records[i], records[j]).confidence) matches.push(j);
            if (matches.length) {
                processed.add(i); for (const j of matches) processed.add(j);
                const visible = matches.filter(j => { const score = calculateFastSimilarity(records[i], records[j]); return threshold >= 120 ? score.strictIdentical : score.contentIdentical || score.score >= threshold; });
                if (visible.length) result.push([i, ...visible]);
            }
        }
        return JSON.stringify(result);
    }
    for (const threshold of [25, 35, 40, 60, 120]) assert.equal(scan(true, threshold), scan(false, threshold));
    assert.notEqual(scan(true, 120), '[]', 'strict mode must be exercised');
});
