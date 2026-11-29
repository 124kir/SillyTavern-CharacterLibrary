const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./harness.cjs');

test('Civitai uses the documented public API and accepts only the official image host', async () => {
    let extractor;
    const requests = [];
    const harness = fixture({
        globals: {
            URL,
            fetch: async (url, options) => {
                requests.push([url.href, options]);
                return { ok:true, json:async () => ({ items:[
                    { id:1, url:'https://image.civitai.com/synthetic.jpeg' },
                    { id:2, url:'https://example.invalid/other.jpeg' },
                ] }) };
            },
        },
        stubs: { 'modules/gallery-extractors/extractor-registry.js': { registerExtractor:value => { extractor=value; } } },
    });
    await harness.load('modules/gallery-extractors/civitai.js');
    for (const [path, parameter] of [['posts','postId'],['images','imageId']]) {
        const result = await extractor.extractImages('https://civitai.com/' + path + '/42');
        assert.equal(result.images.length, 1);
        assert.equal(result.images[0].url, 'https://image.civitai.com/synthetic.jpeg');
        const [url, options] = requests.at(-1);
        assert.equal(url, 'https://civitai.com/api/v1/images?' + parameter + '=42&limit=200');
        assert.equal(options.credentials, 'omit');
        assert.equal(options.redirect, 'error');
    }
    assert.equal((await extractor.extractImages('https://civitai.red/images/42')).images.length, 0);
    assert.equal(requests.length, 2);
});
