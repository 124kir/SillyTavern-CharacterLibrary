const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./harness.cjs');

test('ten catalogs preserve local links and only documented URL imports are allowed', async () => {
    const { classifyCatalogImport, registerCatalogDirectory } = await fixture({
        stubs: { 'modules/providers/provider-interface.js': { ProviderBase: class {} } },
    }).load('modules/providers/catalog-directory.js');
    const adapters = new Map();
    registerCatalogDirectory({ registerProvider: provider => adapters.set(provider.id, provider) });
    assert.equal(adapters.size, 10);
    for (const [id, provider] of adapters) {
        const info = ['chartavern', 'chub'].includes(id) ? { path: 'author/card' } : { id: '1234' };
        const char = { data: { extensions: { [id]: info, untouched: true } } };
        const link = provider.getLinkInfo(char);
        assert.equal(link.providerId, id);
        assert.ok(provider.getCharacterUrl(link).startsWith('https://'));
        assert.equal(provider.discovery, undefined);
        provider.setLinkInfo(char, null);
        assert.equal(provider.getLinkInfo(char), null);
        assert.equal(char.data.extensions.untouched, true);
        assert.equal(provider.getCharacterUrl({ fullPath: '../other' }), null);
    }
    assert.equal(adapters.get('botbooru').getLinkInfo({ extensions:{ botbooru:{ post_id:42 } } }).id, '42');
    assert.equal(classifyCatalogImport('https://botbooru.com/download/png/42?tags=original&x=unused').url,
        'https://botbooru.com/download/png/42?tags=original');
    assert.equal(classifyCatalogImport('https://chub.ai/characters/author/card?#fragment').url,
        'https://chub.ai/characters/author/card');
    for (const url of ['https://janitorai.com/characters/fixture', 'https://jani.com/characters/fixture',
        'https://botbooru.com/character/42', 'https://botbooru.com/download/json/42',
        'http://chub.ai/characters/author/card', 'https://username@chub.ai/characters/author/card',
        'https://api.chub.ai/characters/author/card', 'https://api.wyvern.chat/test']) {
        assert.equal(classifyCatalogImport(url).available, false, url);
    }
    assert.equal(classifyCatalogImport('https://example.invalid/card.png'), null);
});
