const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./harness.cjs');

function contract() {
    const { context, functions } = fixture({ globals: {
        record: value => !!value && typeof value === 'object' && !Array.isArray(value),
        thumbError: (status, message) => Object.assign(Error(message), { status }),
        PORTRAIT_RASTER: /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/,
        PORTRAIT_INPUT_LIMIT: 12_000_000,
    } });
    functions('extras/cl-helper/index.js', 'portraitEndpoint', 'portraitPayload', 'portraitEstimate');
    return context;
}

test('Portrait only forwards choices advertised by the selected endpoint', () => {
    const { portraitEndpoint, portraitPayload } = contract();
    const endpoint = portraitEndpoint({ provider_tag: 'fixture', input_image_role: 'edit',
        supported_parameters: { output_format: { values: ['png', 'svg'] }, input_references: { min: 1, max: 2 }, n: { max: 2 } } });
    assert.equal(endpoint.edit, true);
    assert.deepEqual([...endpoint.enums.output_format], ['png']);
    const request = { model: 'fixture/image', prompt: 'A fictional character', count: 2,
        references: ['data:image/jpeg;base64,AAAA'], options: { output_format: 'png' } };
    const accepted = portraitPayload(request, endpoint);
    assert.equal(accepted.input_references[0].image_url.url, request.references[0]);
    assert.equal(accepted.provider.allow_fallbacks, false);
    assert.equal(accepted.provider.only[0], 'fixture');
    for (const invalid of [{ count: 3 }, { references: [] }, { references: ['https://example.test/portrait.png'] },
        { options: { output_format: 'svg' } }, { options: { provider: { allow_fallbacks: true } } }]) {
        assert.throws(() => portraitPayload({ ...request, ...invalid }, endpoint), { status: 400 });
    }
});

test('Portrait returns a flat per-image estimate and abstains from unknown billing units', () => {
    const { portraitEstimate } = contract();
    const pricing = [{ billable: 'output_image', cost_usd: 0.02, unit: 'image' },
        { billable: 'input_image', cost_usd: 0.01, unit: 'image' }];
    assert.equal(portraitEstimate(pricing, { n: 2, input_references: [{}] }), 0.05);
    assert.equal(portraitEstimate([], {}), null);
    assert.equal(portraitEstimate([{ ...pricing[0], unit: 'megapixel' }], {}), null);
    assert.equal(portraitEstimate([{ ...pricing[0], variant: '4K' }], {}), null);
});
