const {test} = require('node:test');
const assert = require('node:assert/strict');
const {fixture} = require('./harness.cjs');
test('local ST tags are read-only and distinct from card tags; unavailable context never matches', async () => {
    const {evaluateLocalTag} = await fixture().load('modules/collection-local-tags.js');
    const context={tags:[{id:'1',name:'Local'}],tagMap:{'synthetic.png':['1']}};
    const before=JSON.stringify(context), c={avatar:'synthetic.png', tags:['Card']};
    assert.equal(evaluateLocalTag(context,c,{operator:'includes',value:'local'}),true);
    assert.equal(evaluateLocalTag(context,c,{operator:'includes',value:'card'}),false);
    assert.equal(evaluateLocalTag(context,c,{operator:'excludes',value:'card'}),true);
    assert.equal(evaluateLocalTag(null,c,{operator:'excludes',value:'local'}),false);
    assert.equal(JSON.stringify(context),before);
});
