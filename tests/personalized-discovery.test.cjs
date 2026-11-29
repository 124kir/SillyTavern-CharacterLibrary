
const assert = require('node:assert/strict');
const test = require('node:test');
const { fixture } = require('./harness.cjs');

const cards = [
    { id: 'anchor', name: 'Cloud Diver', tags: ['Sky pirates', 'steampunk'], creator: 'Aster', tagline: 'A dirigible in a storm', favorite: true },
    { id: 'navigator', name: 'Dirigible Navigator', tags: ['Sky Pirates'], creator: 'Lumen', description: 'Pilots an airship above the clouds' },
    { id: 'captain', name: 'Airship Captain', tags: ['steampunk'], creator: 'Aster', tagline: 'A captain with a weather map' },
    { id: 'rare', name: 'Изобретатель', tags: ['Лётчик', 'воздухоплавание'], creator: 'Яна', tagline: 'Дирижабль над грозой' },
    { id: 'gothic', name: 'Dark Mechanic', tags: ['steampunk', 'Horror'], creator: 'Aster' },
    { id: 'different', name: 'Tea Merchant', tags: ['historical'], creator: 'Bo' },
];
const ids = rows => Array.from(rows, row => row.card.id);
async function model() {
    const vm = fixture({ globals: { DOMException } });
    const r = await vm.load('modules/recommendation-ranking.js');
    const p = await vm.load('modules/recommendation-profile.js');
    return { ...r, ...p };
}

test('local lexical search combines allowed text, exact tags and authors and explains matches', async () => {
    const m = await model();
    const index = await m.createRecommendationIndex()(cards);
    const profile = m.defaultPreferences();
    const russian = await m.discover(index, profile, { query: 'ДИРИЖАБЛЬ и лётчик' });
    assert.deepEqual(ids(russian.search), ['rare']);
    assert.match(russian.search[0].reasons.join(' '), /дирижабль.*летчик/);
    const byAuthor = await m.discover(index, profile, { tags: ['Steampunk'], authors: ['ASTER'], size: 10 });
    assert.deepEqual(new Set(ids(byAuthor.search)), new Set(['anchor', 'captain', 'gothic']));
    assert.match(byAuthor.search[0].reasons.join(' '), /tags: steampunk.*author: Aster/);
    const desc = await m.discover(index, profile, { query: 'clouds' });
    assert.deepEqual(ids(desc.search), ['navigator']);
});

test('shelves have disjoint picks, explicit favorite opt-in and a concrete example', async () => {
    const m = await model();
    const index = await m.createRecommendationIndex()(cards);
    const profile = m.defaultPreferences();
    const initial = await m.discover(index, profile, { random: () => 0 });
    assert.equal(initial.anchor, undefined);
    assert.deepEqual(ids(initial.recommended), []);
    profile.useFavorites = true;
    profile.anchors = ['anchor'];
    profile.excludedTags = [' horror '];
    const personalized = await m.discover(index, profile, { size: 1, random: () => 0 });
    assert.equal(personalized.anchor.id, 'anchor');
    const all = ['related', 'recommended', 'gems', 'different'].flatMap(key => ids(personalized[key]));
    assert.deepEqual(all.slice(0, 2).sort(), ['captain', 'navigator']);
    assert.ok(!all.includes('anchor') && !all.includes('gothic') && all.includes('rare'));
    assert.equal(new Set(all).size, all.length);
});

test('Less changes thematic weight without exclusion, Not interested hides one card, and undo restores it', async () => {
    const m = await model();
    const index = await m.createRecommendationIndex()(cards);
    const profile = m.defaultPreferences();
    const baseline = await m.discover(index, profile, { tags: ['steampunk'] });
    m.recordFeedback(profile, 'gothic', 'less');
    const less = await m.discover(index, profile, { tags: ['steampunk'] });
    assert.equal(less.search.length, baseline.search.length);
    assert.ok(less.search.find(row => row.card.id === 'captain').score < baseline.search.find(row => row.card.id === 'captain').score);
    m.recordFeedback(profile, 'gothic', 'hide');
    const hidden = await m.discover(index, profile, { tags: ['steampunk'] });
    assert.deepEqual(new Set(ids(hidden.search)), new Set(['anchor', 'captain']));
    profile.feedback.pop();
    assert.deepEqual(ids((await m.discover(index, profile, { tags: ['steampunk'] })).search), ids(less.search));
    profile.excludedCards = ['captain'];
    assert.ok(!ids((await m.discover(index, profile, { tags: ['steampunk'] })).search).includes('captain'));
});

test('relevance leads with matching text, hybrid reserves exploration, random has no duplicates, abort is honored', async () => {
    const m = await model();
    const build = m.createRecommendationIndex();
    const index = await build(cards);
    const relevant = await m.sampleForQuery(index, 'Dirigible', 2, 'relevance', { random: () => 0 });
    assert.equal(relevant[0].id, 'navigator');
    const hybrid = await m.sampleForQuery(index, 'Dirigible', 2, 'hybrid', { exploration: 50, random: () => 0 });
    assert.equal(hybrid[0].id, 'navigator');
    assert.ok(!['anchor', 'navigator'].includes(hybrid[1].id));
    assert.equal(new Set(m.randomSample(cards, 4, () => 0).map(card => card.id)).size, 4);
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(build(cards, controller.signal), { name: 'AbortError' });
    await assert.rejects(m.sampleForQuery(index, 'steampunk', 2, 'hybrid', { signal: controller.signal }), { name: 'AbortError' });
    await assert.rejects(m.discover(index, m.defaultPreferences(), { signal: controller.signal }), { name: 'AbortError' });
    const changed = await build(cards.slice(1).map(card => card.id === 'navigator' ? { ...card, name: 'Retagged', tagline: '', description: '' } : card));
    assert.deepEqual(ids((await m.discover(changed, m.defaultPreferences(), { query: 'Dirigible' })).search), []);
});

test('profile keys are isolated, edits preserve concurrent feedback, and reset can remove corrupt data', async () => {
    const m = await model();
    const state = new Map();
    const storage = {
        getItem: key => state.get(key) ?? null,
        setItem: (key, value) => state.set(key, value),
        removeItem: key => state.delete(key),
    };
    let scheduled = Promise.resolve();
    const locks = { request: (_key, run) => (scheduled = scheduled.then(run)) };
    const left = m.createRecommendationProfile('fixture-left', storage, locks);
    const right = m.createRecommendationProfile('fixture-right', storage, locks);
    await Promise.all([
        left.change(profile => { profile.tags = ['Steampunk']; }),
        left.change(profile => m.recordFeedback(profile, 'navigator', 'more')),
    ]);
    assert.deepEqual(Array.from(left.read().tags), ['Steampunk']);
    assert.equal(left.read().feedback.length, 1);
    assert.deepEqual(Array.from(right.read().tags), []);
    state.set(left.key, '{');
    assert.throws(() => left.read(), /JSON/);
    await left.reset();
    assert.equal(state.has(left.key), false);
    assert.equal(left.read().feedback.length, 0);
});

test('safe recipient shows only origin and Custom rejects embedded credentials', async () => {
    const vm = fixture({ globals: { TextEncoder } });
    const review = await vm.load('modules/recommendation-review.js');
    assert.equal(review.publicOrigin('https://user:sample@example.invalid/key?pass=sample'), 'https://example.invalid');
    assert.throws(() => review.checkedCustomUrl('https://user:sample@example.invalid'));
    assert.throws(() => review.checkedCustomUrl('https://example.invalid/base?pass=sample'));
    assert.equal(review.checkedCustomUrl('http://127.0.0.1:5400/v1'), 'http://127.0.0.1:5400/v1');
    assert.ok(review.estimateInputTokens([[{ role: 'user', content: 'Короткий запрос' }]]) > 6);
});
