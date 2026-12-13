const test = require('node:test');
const assert = require('node:assert/strict');
const {fixture} = require('./harness.cjs');

test('OpenRouter catalogue prices convert to USD per million and reject unknown costs', async () => {
    const {openRouterPrice} = await fixture().load('modules/openrouter-pricing.js');
    const entry = pricing => ({data:[{id:'sample/model',pricing}]});
    const price = openRouterPrice(entry({prompt:'0.00000014',completion:'0.00000028',request:'0'}),'sample/model');
    assert.ok(Math.abs(price.input - .14) < 1e-10);
    assert.ok(Math.abs(price.output - .28) < 1e-10);
    for (const pricing of [{prompt:'-1',completion:'-1'}, {prompt:'',completion:'0'}, {prompt:'0',completion:'NaN'}, {prompt:'0',completion:'0',request:'0.01'}, {}]) {
        assert.equal(openRouterPrice(entry(pricing),'sample/model'),null);
    }
    assert.equal(openRouterPrice(entry({prompt:'0',completion:'0'}),'different/model'),null);
});