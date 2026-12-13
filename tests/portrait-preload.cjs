const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const image = fs.readFileSync(path.join(process.env.CL_ACCEPTANCE_TOOLS, 'fixture.png')).toString('base64');
const params = {
    resolution: { values: ['1K', '2K'] },
    aspect_ratio: { values: ['1:1', '2:3'] },
    output_format: { values: ['png', 'svg'] },
    input_references: { min: 0, max: 2 },
    n: { min: 1, max: 2 },
};
const original = globalThis.fetch;
globalThis.fetch = async (input, options) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.protocol === 'file:' || url.hostname === '127.0.0.1') return original(input, options);
    if (url.origin !== 'https://openrouter.ai') throw Error('Fixture blocks external network');
    if (url.pathname === '/api/v1/images/models') return Response.json({ data: [{ id: 'fixture/portrait', name: 'Synthetic image model' }] });
    if (url.pathname.endsWith('/endpoints')) return Response.json({ endpoints: [{
        provider_name: 'Synthetic endpoint', provider_tag: 'fixture',
        supported_parameters: params, input_image_role: 'edit',
        pricing: [{ billable: 'output_image', unit: 'image', cost_usd: 0.03 }],
    }] });
    assert.equal(url.pathname, '/api/v1/images');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.Authorization, 'Bearer synthetic-portrait-key');
    const body = JSON.parse(options.body);
    assert.deepEqual(body.provider, { only: ['fixture'], allow_fallbacks: false });
    assert.equal(body.resolution, '2K');
    assert.equal(body.model, 'fixture/portrait');
    assert.equal(body.n, 2);
    assert.ok(body.input_references[0].image_url.url.startsWith('data:image/jpeg;base64,'));
    assert.ok(!JSON.stringify(body).includes('Private fixture note'));
    fs.appendFileSync(path.join(process.env.CL_ACCEPTANCE_ARTIFACTS, 'portrait-requests-fixture.log'), 'request\n');
    return Response.json({ data: Array.from({ length: 2 }, () => ({ b64_json: image, media_type: 'image/png' })), usage: { cost: 0.06 } });
};
