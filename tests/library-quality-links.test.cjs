const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./harness.cjs');

test('source checks use local provider contracts and retain all recognized sources', async () => {
    const { inspectProviderLinks } = await fixture().load('modules/library-quality-links.js');
    const valid = {id:'one', name:'One', supportsImport:true, getLinkInfo:()=>({id:'123'}), getCharacterUrl:()=> 'https://example.test/123', canHandleUrl:()=>true, parseUrl:()=> '123'};
    const bad = {id:'two', name:'Two', supportsImport:true, getLinkInfo:()=>({id:'bad'}), getCharacterUrl:()=> 'https://example.test/bad', canHandleUrl:()=>true, parseUrl:()=>null};
    const malformed = {id:'three', name:'Three', getLinkInfo:()=>null};
    const result = inspectProviderLinks({data:{extensions:{three:{id:'x'}}}}, [valid,bad,malformed]);
    assert.deepEqual(Array.from(result.sources), ['One','Two']);
    assert.equal(result.links.length,2);
    assert.deepEqual(Array.from(result.linkProblems, problem=>problem.code), ['unrecognized-source-address:two','unrecognized-link:three']);
    assert.equal(result.linkKnown,false);
    assert.ok(result.linkProblems.every(problem => problem.severity === 'unavailable'));
    const unavailable = inspectProviderLinks({}, [{id:'broken',getLinkInfo(){throw Error('failure');}}]);
    assert.equal(unavailable.linkProblems[0].severity,'unavailable');
});


test('unknown provider metadata is unavailable, not unlinked or corrupt', async () => {
 const {inspectProviderLinks}=await fixture().load('modules/library-quality-links.js');
 const provider={id:'future',name:'Future',getLinkInfo:()=>null};
 const r=inspectProviderLinks({data:{extensions:{future:{new_schema:{slug:'test'}}}}},[provider]);
 assert.equal(r.linkKnown,false); assert.equal(r.linkProblems[0].severity,'unavailable');
});
