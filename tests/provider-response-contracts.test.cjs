const { test } = require('node:test');
const assert = require('node:assert/strict');
const { deflateSync } = require('node:zlib');
const { fixture } = require('./harness.cjs');

const real = ['modules/providers/provider-utils.js'];
const core = { default:{} };
const stubs = { 'modules/core-api.js':core };

test('Character Tavern distinguishes page errors and reads an independently compressed Unicode PNG payload', async () => {
    const {load} = fixture({real, stubs, globals:{TextDecoder, Blob, DecompressionStream, atob}});
    const file = 'modules/providers/chartavern/chartavern-api.js';
    const {publicDecoder, fetchCharacterDetail} = await load(file, '\nexport { decodeCtSvelteKitSearch as publicDecoder };');
    assert.equal(publicDecoder({nodes:[{data:[{searchResults:1},{hits:2},[3],{path:4},'demo/fixture']}]}).hits[0].path, 'demo/fixture');
    assert.equal(publicDecoder({searchResults:{hits:[]}}).hits.length, 0);
    assert.throws(() => publicDecoder({nodes:[{type:'error',status:429}]}), {status:429,code:'rate-limited'});
    assert.throws(() => publicDecoder({nodes:{}}), {code:'invalid-response'});
    const chunk = (type, payload) => {
        const bytes = Buffer.alloc(12 + payload.length);
        bytes.writeUInt32BE(payload.length);
        bytes.write(type,4);
        payload.copy(bytes,8);
        return bytes;
    };
    const text = Buffer.from(JSON.stringify({data:{name:'Синтетический ёж',description:'Café'}}), 'utf8');
    const card = Buffer.concat([
        Buffer.from('89504e470d0a1a0a','hex'),
        chunk('zTXt', Buffer.concat([Buffer.from('ccv3\0\0'), deflateSync(text)])),
        chunk('IEND', Buffer.alloc(0)),
    ]);
    const result = await fetchCharacterDetail('demo','fixture',null,{
        transport:async () => new Response(card,{headers:{'content-type':'image/png'}}),
    });
    assert.equal(result.card.name,'Синтетический ёж');
    await assert.rejects(fetchCharacterDetail('demo','fixture',null,{
        transport:async () => new Response(null,{status:429,headers:{'retry-after':'120'}}),
    }), {code:'rate-limited',status:429,retryAfter:'120'});
    await assert.rejects(fetchCharacterDetail('demo','fixture',null,{
        transport:async () => new Response('broken',{headers:{'content-type':'image/png'}}),
    }), { code:'invalid-response' });
});

test('Chub import metadata separates absence, temporary failures, rate limits and caller cancellation', async () => {
    let calls = 0;
    let response = () => new Response('Missing',{status:404});
    const {load} = fixture({real, stubs, globals:{ fetch:async () => { calls++; return response(); } }});
    const {fetchChubMetadata} = await load('modules/providers/chub/chub-api.js');
    assert.equal(await fetchChubMetadata('fixture/missing',{strict:true}), null);
    response = () => new Response('Service unavailable',{status:503});
    await assert.rejects(fetchChubMetadata('fixture/outage',{strict:true}), {code:'temporary',status:503});
    assert.equal(await fetchChubMetadata('fixture/outage'), null);
    response = () => new Response('Rate limited',{status:429,headers:{'retry-after':'61'}});
    await assert.rejects(fetchChubMetadata('fixture/limited',{strict:true}), {code:'rate-limited',status:429,retryAfter:'61'});
    response = () => Response.json({node:{id:123,name:'Synthetic',definition:{name:'Synthetic'}}});
    assert.equal((await fetchChubMetadata('fixture/ready',{strict:true})).id,123);
    const cancel = new AbortController();
    cancel.abort();
    await assert.rejects(fetchChubMetadata('fixture/cancel',{strict:true,signal:cancel.signal}), {name:'AbortError'});
    assert.equal(calls,5);
});

test('DataCat differentiates incomplete pages, unsupported sorting and credential refusal', async () => {
    const {load} = fixture({real, stubs:{...stubs,
        'modules/providers/janny/janny-api.js':{TAG_MAP:{}},
    }});
    const {setApiRequest, fetchRecentPublic, fetchFreshCharacters} = await load('modules/providers/datacat/datacat-api.js');
    const seen = [];
    let response = () => Response.json({totalCount:25,characters:[]});
    setApiRequest(async path => { seen.push(path); return response(); });
    const page = await fetchRecentPublic({offset:20,sortBy:'chat_count'});
    assert.equal(page.partial,true);
    assert.equal(page.totalCount,25);
    assert.doesNotMatch(seen.at(-1), /sortBy/);
    response = () => Response.json({windows:{last24h:{characters:[]}}});
    const fresh = await fetchFreshCharacters({ sortBy:'unknown', limitWeek:0 });
    assert.equal(fresh.sortBy,'score');
    assert.match(seen.at(-1), /sortBy=score/);
    await assert.rejects(fetchFreshCharacters(), {code:'partial-response'});
    response = () => new Response('Unauthorized',{status:401});
    await assert.rejects(fetchRecentPublic(), {status:401,authFailed:true});
    response = () => new Response('Too Many Requests',{status:429,headers:{'retry-after':'180'}});
    await assert.rejects(fetchRecentPublic(), {status:429,retryAfter:'180'});
});

test('source ranking keeps conflicted, generic-popular, and ambiguous homonyms out of the recommended match', () => {
    const generic = new Set(['','anonymous']);
    const { context, functions } = fixture({globals:{
        getCharacterName:char=>char.name, getCharField:(char,key)=>char[key],
        GENERIC_CREATORS:generic,
    }});
    functions('app/library.js','stringSimilarity','contentSimilarity','calculateTextSimilarity','findConfidentMatch');
    const text = 'Synthetic sailor navigates a red vessel while a headwind pushes thunder over the deep water.';
    const target = {name:'Ｆixture',creator:'Artist',description:text};
    const correct = {name:'Fixture',creator:'Artist',description:text,sourceState:'candidate'};
    const conflict = {...correct,sourceState:'conflict'};
    const popular = {name:'Fixture',creator:'Anonymous',starCount:2000,description:'Unrelated garden.'};
    assert.equal(context.findConfidentMatch(target,[conflict,popular,correct]),correct);
    assert.equal(context.findConfidentMatch(target,[conflict,popular]),null);
    assert.equal(context.findConfidentMatch(target,[correct,{...correct,creator:'Another'}]),null);
});
