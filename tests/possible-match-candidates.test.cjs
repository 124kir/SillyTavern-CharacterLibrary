const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./harness.cjs');

test('catalogue badge resolves candidate cards, not unrelated cards', async () => {
    const cards = [{name:'Synthetic Beacon Keeper', creator:'Author', avatar:'one.png'},
        {name:'Synthetic Beacon Keeper - Winter', creator:'Author', avatar:'two.png'},
        {name:'Unrelated', avatar:'three.png'}];
    const api = {getAllCharacters:() => cards, getSetting:() => 65};
    const f = fixture({stubs:{
        'modules/core-api.js':{default:api},
        'modules/providers/provider-utils.js':{normalizeBrowseName:value => value.toLowerCase().trim()},
    }, globals:{window:{}}});
    const {possibleMatchCandidates} = await f.load('modules/providers/browse-view.js');
    assert.deepEqual(Array.from(possibleMatchCandidates('Synthetic Beacon Keeper','Author'), c => c.avatar), ['one.png','two.png']);
    assert.equal(possibleMatchCandidates('', '').length, 0);
    assert.equal(possibleMatchCandidates('Unknown Name', '').length, 0);
});
