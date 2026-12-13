const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./harness.cjs');

async function setup({ fail, unverified, stored } = {}) {
    const initial = { avatar:'fixture.png', data:{ name:'Fixture', creator:'Author', description:'Local description',
        extensions:{ cl:{ tagline:'Local' }, version_uid:'original', unknown:{ preserve:true } } } };
    let snapshot = { revision:'a', card:structuredClone(stored || initial) };
    const writes = [];
    const f = fixture({ globals:{ AbortSignal }, stubs:{
        'modules/core-api.js':{ default:{ apiRequest:async (endpoint, method, body) => {
            assert.equal(endpoint, '/plugins/cl-helper/character-link');
            assert.equal(method, 'POST');
            if (!body.expected) return Response.json(snapshot);
            writes.push(structuredClone(body));
            if (fail) return Response.json({ error:'Synthetic refusal' }, { status:500 });
            if (!unverified) {
                snapshot.revision = 'b';
                snapshot.card.data.extensions[body.provider] = body.metadata;
            }
            return Response.json({ ok:true });
        } } },
        'modules/providers/provider-utils.js':{ CL_HELPER_PLUGIN_BASE:'/plugins/cl-helper' },
    } });
    const api = await f.load('modules/providers/smart-import.js');
    const provider = {
        id:'spicychat', name:'SpicyChat', supportsImport:true,
        getLinkInfo:card => card.data.extensions.spicychat,
        setLinkInfo: (card, info) => { card.data.extensions.spicychat = { id:info.id, path:info.fullPath }; },
        getCharacterUrl: link => 'https://example.invalid/' + link.id,
        canHandleUrl: () => true, parseUrl: url => new URL(url).pathname.slice(1),
    };
    const registry = {
        getProvider: () => provider,
        getAllProviders: () => [provider, { id:'chartavern', name:'CharacterTavern', getLinkInfo:card => card.data.extensions.chartavern }],
    };
    return { api, registry, initial, writes, current:() => snapshot,
        review:() => structuredClone(snapshot), online:api.onlineCard('spicychat', 'public-id', { name:'Fixture' }) };
}

test('link verification preserves unrelated fields and duplicate calls are idempotent', async () => {
    const { api, registry, initial, writes, current, review, online } = await setup();
    const before = review();
    const first = await api.linkExistingCard(before, online, registry);
    assert.equal(first.choice, 'linked');
    assert.equal((await api.linkExistingCard(before, online, registry)).choice, 'already-linked');
    assert.equal(writes.length, 1);
    assert.deepEqual(writes[0], { avatar:'fixture.png', expected:'a', provider:'spicychat', metadata:{ id:'public-id', path:'public-id' } });
    const contents = structuredClone(current().card);
    delete contents.data.extensions.spicychat;
    assert.deepEqual(contents, initial);
});

test('a failed or unverified write rejects before returning a link', async () => {
    for (const [flags, reason] of [[{ fail:true }, /Synthetic refusal/], [{ unverified:true }, /could not be verified/]]) {
        const { api, registry, initial, current, review, online } = await setup(flags);
        await assert.rejects(api.linkExistingCard(review(), online, registry), reason);
        assert.deepEqual(current().card, initial);
    }
});

test('link rechecks source ownership and revision before writing', async () => {
    const { api, registry, current, review, online, writes } = await setup();
    const before = review();
    current().card.data.extensions.chartavern = { path:'other/fixture' };
    await assert.rejects(api.linkExistingCard(before, online, registry), /Conflicting source/);
    delete current().card.data.extensions.chartavern;
    current().revision = 'other-edit';
    await assert.rejects(api.linkExistingCard(before, online, registry), /character changed/);
    assert.equal(writes.length, 0);
});

test('known empty, known absent and unknown fields are distinct in comparison and token counts', async () => {
    const { api } = await setup();
    const local = { data:{ description:'12345678', personality:'abcd', first_mes:'abcd', alternate_greetings:[],
        character_book:{ entries:[{ content:'abcdefgh' }] } } };
    const online = api.onlineCard('spicychat', 'public-id', { description:'1234', first_mes:'', tags:[] });
    const rows = api.comparisonRows(local, online);
    assert.equal(rows.find(row => row.key === 'personality').online, undefined);
    assert.equal(rows.find(row => row.key === 'first_mes').online, '');
    assert.equal(rows.find(row => row.key === 'creator_notes').different, false);
    const totals = api.compareTokens(local, online);
    assert.equal(totals.local, 6);
    assert.equal(totals.online, 1);
    assert.equal(totals.partial, true);
    assert.equal(totals.delta, -2);
    assert.equal(totals.rows.find(row => row.key === 'character_book').remote, undefined);
    assert.equal(totals.rows.find(row => row.key === 'first_mes').remote, 0);
    const observed = api.onlineCard('chartavern', 'author/slug', api.publicCardFields({}, {}, { complete:true }));
    assert.equal(api.compareTokens(local, observed).partial, false);
    assert.equal(api.comparisonRows(local, observed).find(row => row.key === 'personality').different, true);
});

test('matching names do not count as exact links or matching definitions', async () => {
    const { api } = await setup();
    const character = { data:{ description:'The same synthetic text repeated across the two cards.', first_mes:'Hello' } };
    const reason = candidate => api.candidateReason(candidate, api.onlineCard('botbooru', '101', {
        description:character.data.description, first_mes:character.data.first_mes,
    }));
    assert.match(reason({ char:character }), /^Matching fields/);
    assert.match(reason({ char:{ data:{} }, matchReason:'Same name and author' }), /^Possible match/);
    assert.equal(reason({ char:character, exactSource:true }), 'Exact source ID');
    assert.equal(api.sourceKey('chartavern', { id:101, fullPath:'Author/Card' }), 'author/card');
    assert.equal(api.sourceKey('botbooru', { id:101, fullPath:'Author/Card' }), '101');
});
