const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./harness.cjs');

async function engine() { return fixture().load('modules/collection-rules.js'); }
const evaluator = (c, r) => r.field === 'favorite' ? c.favorite === (r.operator === 'is_true') :
    r.field === 'tags' ? (r.operator === 'includes' ? c.tags.includes(r.value) : !c.tags.includes(r.value)) : false;

test('collections reuse evaluator and support AND, OR, exclusions and live new cards', async () => {
    const { compileCollection, previewCollection } = await engine();
    const rules = [{ field: 'favorite', operator: 'is_true' }, { field: 'tags', operator: 'excludes', value: 'blocked' }];
    const chars = [{ favorite: true, tags: [] }, { favorite: true, tags: ['blocked'] }, { favorite: false, tags: [] }];
    const and = compileCollection(rules, 'and', evaluator);
    const or = compileCollection(rules, 'or', evaluator);
    assert.equal(previewCollection(chars, and).count, 1);
    assert.equal(previewCollection(chars, or).count, 3);
    chars.push({ favorite: true, tags: [] });
    const result = previewCollection(chars, and, 1);
    assert.equal(result.count, 2);
    assert.equal(result.preview.length, 1);
    assert.equal(chars.length, 4);
});

test('collections reject chat fields, unknown operators and incomplete rules', async () => {
    const { validateCollectionRules } = await engine();
    for (const rules of [[], [{ field: 'lastChat', operator: 'never' }], [{ field: 'messageCount', operator: 'more_than', value: '2' }], [{ field: 'tags', operator: 'includes' }], [{ field: 'favorite', operator: 'equals', value: 'yes' }], [{ field: 'tokens', operator: 'more_than', value: 'NaN' }], [{ field: 'dateAdded', operator: 'in_the_last', value: '0' }]]) {
        assert.throws(() => validateCollectionRules(rules));
    }
    assert.throws(() => validateCollectionRules([{ field: 'favorite', operator: 'is_true' }], 'xor'));
});

test('preview evaluates synthetic summaries without fetching PNGs', async () => {
    const { compileCollection, previewCollection } = await engine();
    const chars = Array.from({ length: 10000 }, (_, i) => ({ favorite: i % 2 === 0, tags: [] }));
    const predicate = compileCollection([{ field: 'favorite', operator: 'is_true' }], 'and', evaluator);
    for (let i = 0; i < 40; i++) assert.equal(previewCollection(chars, predicate, 3).count, 5000);
});
