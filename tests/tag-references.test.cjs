const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./harness.cjs');

const tags = 'modules/tag-references.js';
const real = ['modules/collection-storage.js','modules/collection-rules.js','modules/profile-cas-store.js'];
const makeRule = (field, operator, value) => ({ field, operator, value });

test('suggests Unicode spellings without altering include/exclude or other tag spaces', async () => {
    const { canonicalTagKey, rewriteTagRules } = await fixture({real}).load(tags);
    assert.equal(canonicalTagKey('  CAFÉ—Noir '), canonicalTagKey('cafe noir'));
    assert.equal(canonicalTagKey('ЁЖ‑СРЕДА'), canonicalTagKey('еж среда'));
    assert.equal(canonicalTagKey('ＦＯＯ'), canonicalTagKey('foo'));
    assert.notEqual(canonicalTagKey('Sci-Fi'), canonicalTagKey('Fi-Sci'));
    const ruleList = [
        makeRule('tags','includes','CAFÉ'), makeRule('tags','excludes','café'),
        makeRule('charTags','excludes','café'), makeRule('localTags','includes','café'),
        makeRule('name','contains','café'),
    ];
    const result = rewriteTagRules(ruleList, [{from:'Café',to:'Coffee'}]);
    assert.deepEqual(JSON.parse(JSON.stringify(result)), [
        makeRule('tags','includes','Coffee'), makeRule('tags','excludes','Coffee'), ...ruleList.slice(2),
    ]);
    assert.equal(ruleList[0].value, 'CAFÉ');
});

test('a preset and OR collection can reconcile and undo independently after a partial refusal', async () => {
    const files = new Map([
        ['_cl_filterpresets.json', { version:1,
            char:[{uid:'p', rules:[makeRule('tags','includes','Old'), makeRule('name','contains','Keep')]}],
            chat:[{uid:'c', rules:[makeRule('charTags','excludes','Old')]}] }],
        ['_cl_smart_collections.json', { version:1, collections:[
            {id:'m',name:'Synthetic',mode:'or',rules:[makeRule('tags','excludes','Old'),makeRule('localTags','includes','Old')]},
        ] }],
    ]);
    const scope = 'a'.repeat(64);
    let refuse = true;
    const api = { async apiRequest(_route, _method, payload) {
        assert.equal(payload.scope, scope);
        if (refuse && payload.name === '_cl_smart_collections.json') return Response.json({}, {status:503});
        if (payload.expected !== JSON.stringify(files.get(payload.name))) return Response.json({}, {status:409});
        files.set(payload.name, JSON.parse(payload.data));
        return Response.json({ok:true});
    } };
    const fetch = async path => Response.json(files.get(path.split('/').at(-1)));
    const {reconcileStoredTagReferences} = await fixture({real, globals:{fetch}}).load(tags);
    const job = {owner:scope,result:{ id:'synthetic', references:[{from:'Old',to:'Canonical'}] }};
    await assert.rejects(reconcileStoredTagReferences(api,job,'apply'), /503/);
    const presets = files.get('_cl_filterpresets.json');
    assert.equal(presets.char[0].rules[0].value, 'Canonical');
    assert.equal(presets.chat[0].rules[0].value, 'Old');
    refuse = false;
    assert.equal((await reconcileStoredTagReferences(api,job,'apply')).conflicts, 0);
    const collections = files.get('_cl_smart_collections.json').collections;
    assert.equal(collections[0].mode, 'or');
    assert.equal(collections[0].rules[0].value, 'Canonical');
    assert.equal(collections[0].rules[1].value, 'Old');
    collections[0].rules[0].value = 'External edit';
    assert.equal((await reconcileStoredTagReferences(api,job,'undo')).conflicts, 1);
    assert.equal(files.get('_cl_filterpresets.json').char[0].rules[0].value, 'Old');
    assert.equal(files.get('_cl_smart_collections.json').collections[0].rules[0].value, 'External edit');
});
