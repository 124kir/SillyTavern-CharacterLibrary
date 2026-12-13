const { EventEmitter } = require('node:events');
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { fixture, deferred, source } = require('./harness.cjs');

const queuePath = 'modules/providers/botbooru/download-queue.js';
const apiPath = 'modules/providers/botbooru/botbooru-api.js';
const limiterError = retryAfter => Object.assign(new Error('HTTP 429'), { status: 429, retryAfter });

async function scheduler() {
    let time = Date.UTC(2026, 0, 1);
    const waits = [];
    const { createDownloadQueue } = await fixture().load(queuePath);
    const queue = createDownloadQueue({ now: () => time, wait: async ms => { waits.push(ms); time += ms; } });
    return { queue, waits };
}

test('JSON/PNG queue serializes concurrent work and honors HTTP date and seconds', async () => {
    const { queue, waits } = await scheduler();
    const gate = deferred();
    const starts = [];
    let attempt = 0;
    const json = queue(async () => {
        starts.push('json');
        if (++attempt === 1) {
            await gate.promise;
            throw limiterError(new Date(Date.UTC(2026, 0, 1, 0, 0, 10)).toUTCString());
        }
        return 'JSON';
    });
    const png = queue(async () => {
        starts.push('png');
        if (starts.filter(operation => operation === 'png').length === 1) throw limiterError('7');
        return 'PNG';
    });
    assert.deepEqual(starts, ['json']);
    gate.resolve();
    assert.deepEqual(await Promise.all([json, png]), ['JSON', 'PNG']);
    assert.deepEqual(starts, ['json', 'json', 'png', 'png']);
    assert.deepEqual(waits, [10000, 3000, 7000]);
});

test('a slow 429 response cannot consume the minimum retry interval', async () => {
    let time = 0, attempts = 0;
    const { createDownloadQueue } = await fixture().load(queuePath);
    const queue = createDownloadQueue({ now: () => time, wait: async delay => { time += delay; } });
    const retryAt = await queue(async () => {
        if (++attempts === 1) {
            time += 2200;
            throw limiterError('1');
        }
        return time;
    });
    assert.equal(retryAt, 5200);
});

test('429 fallback is bounded per request and survives retry exhaustion', async () => {
    const { queue, waits } = await scheduler();
    let attempts = 0;
    await assert.rejects(queue(async () => { attempts++; throw limiterError('invalid'); }), /rate limiting/);
    assert.equal(attempts, 3);
    assert.equal(await queue(async () => 'next'), 'next');
    assert.deepEqual(waits, [15000, 30000, 60000]);
});

test('cancelled pending work never starts and does not block the next job', async () => {
    const { queue } = await scheduler();
    const gate = deferred();
    const signal = new AbortController();
    const active = queue(() => gate.promise);
    const cancelled = queue(() => assert.fail('cancelled request started'), { signal: signal.signal });
    const next = queue(() => 'next');
    signal.abort();
    await assert.rejects(cancelled, { name: 'AbortError' });
    gate.resolve('first');
    assert.deepEqual(await Promise.all([active, next]), ['first', 'next']);
});

test('cancelling active fetch preserves known cooldown for the following job', async () => {
    const { queue, waits } = await scheduler();
    const gate = deferred();
    const ctrl = new AbortController();
    const first = queue(() => gate.promise, { signal: ctrl.signal });
    const second = queue(() => 'next');
    ctrl.abort();
    gate.reject(limiterError('12'));
    await assert.rejects(first, { name: 'AbortError' });
    assert.equal(await second, 'next');
    assert.deepEqual(waits, [12000]);
});

test('cancels a job waiting out cooldown and still delays the next job', async () => {
    let time = 0;
    const waiting = deferred();
    const ctrl = new AbortController();
    const { createDownloadQueue } = await fixture().load(queuePath);
    const queue = createDownloadQueue({
        now: () => time,
        wait: (delay, signal) => {
            if (!signal) { time += delay; return Promise.resolve(); }
            return new Promise((resolve, reject) => {
                signal.addEventListener('abort', () => reject(signal.reason), { once: true });
                waiting.resolve(delay);
            });
        },
    });
    const first = queue(() => { throw limiterError('9'); }, { signal: ctrl.signal });
    assert.equal(await waiting.promise, 9000);
    const next = queue(() => time);
    ctrl.abort();
    await assert.rejects(first, { name: 'AbortError' });
    assert.equal(await next, 9000);
});

test('Botbooru JSON and PNG share the queue, while thumbnails use the ordinary route', async () => {
    let time = 0;
    const seen = [];
    let jsonAttempts = 0;
    const direct = [];
    const ctrl = new AbortController();
    const f = fixture({
        real: [queuePath],
        globals: {
            Date: class extends Date { static now() { return time; } },
            setTimeout(fn, delay) { time += delay; queueMicrotask(fn); },
        },
        stubs: {
            'modules/providers/provider-utils.js': {
                CL_HELPER_PLUGIN_BASE: '/fixture-helper',
                fetchWithProxy: async url => { direct.push(url); return new Response('preview'); },
            },
        },
    });
    const api = await f.load(apiPath);
    api.initBotbooruApi({
        apiRequest: async (url, _method, _data, options) => {
            if (url.endsWith('/health')) return Response.json({ ok: true, version: '1.12.3' });
            seen.push([url, time, options.signal]);
            if (url.endsWith('/download/json/1') && ++jsonAttempts === 1) {
                return new Response(null, { status: 429, headers: { 'Retry-After': '8' } });
            }
            return url.includes('/json/') ? Response.json({ data: { name: 'Quartz' } }) : new Response('image');
        },
        getCSRFToken: () => 'fixture',
    });
    const [json, png] = await Promise.all([api.fetchBotbooruCard('1'), api.fetchBotbooruCardPng('2', { signal: ctrl.signal })]);
    assert.equal(json.data.name, 'Quartz');
    assert.equal(png.byteLength, 5);
    assert.deepEqual(seen.map(([url, ms]) => [url.split('/').slice(-3).join('/'), ms]), [
        ['download/json/1', 0], ['download/json/1', 8000], ['download/png/2', 11000],
    ]);
    assert.equal(seen.at(-1)[2], ctrl.signal);
    const thumbnail = api.getBotbooruPreviewUrl('fixture.png');
    assert.equal(await (await api.fetchWithProxy(thumbnail)).text(), 'preview');
    assert.deepEqual(direct, [thumbnail]);
});

test('ordinary 404 is not retried and does not freeze the queue', async () => {
    const { queue, waits } = await scheduler();
    let calls = 0;
    await assert.rejects(queue(() => { calls++; throw Object.assign(new Error('gone'), { status: 404 }); }), /gone/);
    assert.equal(await queue(() => 'next'), 'next');
    assert.equal(calls, 1);
    assert.deepEqual(waits, [3000]);
});

test('separate windows share the lock and the Retry-After deadline with Web Locks', async () => {
    let time = 0;
    let lock = Promise.resolve();
    const storage = new Map();
    const navigator = { locks: {
        request(_key, _opts, callback) {
            const current = lock.then(callback);
            lock = current.catch(() => {});
            return current;
        },
    } };
    const localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) };
    const first = await fixture({ globals: { navigator, localStorage } }).load(queuePath);
    const second = await fixture({ globals: { navigator, localStorage } }).load(queuePath);
    const options = { now: () => time, wait: async delay => { time += delay; } };
    const queueA = first.createDownloadQueue(options);
    const queueB = second.createDownloadQueue(options);
    const events = [];
    const limited = queueA(() => { events.push(time); throw limiterError('10'); });
    const next = queueB(() => { events.push(time); return 'PNG'; });
    await assert.rejects(limited, /rate limiting/);
    assert.equal(await next, 'PNG');
    assert.deepEqual(events, [0, 10000, 20000, 30000]);
    assert.equal([...storage.values()][0], '33000');
});

test('the actual helper proxy preserves the complete-download 429 and Retry-After', async () => {
    const httpHeaders = new Map();
    const response = Object.assign(new EventEmitter(), {
        status(code) { this.statusCode = code; return this; },
        set(key, value) { httpHeaders.set(key, value); },
        type(value) { this.set('Content-Type', value); return this; },
        send(body) { this.body = body; },
    });
    const f = fixture({ globals: {
        Buffer, AbortSignal, CATALOG_JSON_LIMIT: 8 * 1024 * 1024, CATALOG_IMAGE_LIMIT: 64 * 1024 * 1024,
        BOTBOORU_BASE: 'https://botbooru.com',
        BOTBOORU_ALLOWED_PATHS: [/^\/download\/png\/123$/],
        fetch: async (url, opts) => {
            assert.equal(url, 'https://botbooru.com/download/png/123');
            assert.equal(opts.signal.aborted, false);
            assert.equal(opts.redirect, 'error');
            return new Response('Rate limited', { status: 429, headers: { 'Retry-After': '45' } });
        },
    } });
    f.functions('extras/cl-helper/index.js', 'catalogProxyTarget', 'readCatalogBody', 'sendCatalogResponse', 'handleBotbooruProxy');
    await f.context.handleBotbooruProxy({ headers: {}, params: ['download/png/123'], url: '/download/png/123', method: 'GET' }, response);
    assert.equal(response.statusCode, 429);
    assert.equal(httpHeaders.get('Retry-After'), '45');
    assert.equal(httpHeaders.get('X-Content-Type-Options'), 'nosniff');
    assert.equal(response.listenerCount('close'), 0);
});

test('Botbooru stops before download when duplicate review resolves the item', async () => {
    const events = [];
    const button = { innerHTML:'Import' };
    let separate = false;
    const f = fixture({ globals:{
        bbSelectedPost:{ id:'123', character_name:'Quartz' }, bbSelectedDetail:null, bbPreviewImport:null,
        document:{ getElementById:() => button },
        botbooruSmartCard:post => post,
        reviewOnlineImport:async post => { events.push(post.id); return separate; },
        showToast() {},
        CoreAPI:{ getProvider:() => ({ importCharacter:async (_id, _post, opts) => {
            events.push('import');
            assert.equal(opts.replaceAvatar, undefined);
            return { success:false, error:'Synthetic failure' };
        } }) },
    } });
    const { t, markupText } = await f.load('modules/i18n.js');
    Object.assign(f.context, { clLocaleText:t, clLocaleMarkup:markupText });
    f.functions('modules/providers/botbooru/botbooru-browse.js', 'downloadBotbooruCharacter');
    await f.context.downloadBotbooruCharacter();
    assert.deepEqual(events, ['123']);
    assert.equal(button.disabled, false);
    separate = true;
    await f.context.downloadBotbooruCharacter();
    assert.deepEqual(events, ['123', '123', 'import']);
});

test('in-place Botbooru replacement preserves the avatar, local fields and linked storage keys', async () => {
    const avatar='fixture.png';
    const original={avatar,chat:'fixture chat',data:{name:'Local name',description:'Old description',
        tags:['Local tag'],creator_notes:'Local note',character_book:{entries:[]},extensions:{gallery_id:'fixtureGallery',
            version_uid:'fixtureVersion',cl:{pageName:'Local alias'}}}};
    let current=structuredClone(original);
    let fail=true;
    const f=fixture({globals:{api:{
        apiRequest: async (endpoint,_method,payload)=>{
            assert.equal(endpoint,'/characters/get');
            assert.equal(payload.avatar_url,avatar);
            return Response.json(current);
        },
        getCharacterProvider:()=>null,
        getModule:()=>null,
        applyCardFieldUpdates: async (target,fields,opts)=>{
            assert.equal(target,avatar);
            assert.equal(opts.surgical,true);
            if(fail)return false;
            for(const [key,value] of Object.entries(fields)) {
                const segments=key.split('.');
                const leaf=segments.pop();
                const location=segments.reduce((parent,id)=>parent[id] ??= {},current.data);
                location[leaf]=value;
            }
            await opts.verify();
            return true;
        },
    }}});
    const text=source('modules/providers/botbooru/botbooru-provider.js');
    const start=text.indexOf('    async replaceExistingCard(');
    const end=text.indexOf('\n    }',start)+6;
    vm.runInContext('globalThis.provider = { id: "botbooru", '+text.slice(start,end)+' }',f.context);
    const incoming={data:{description:'New description',name:'Remote name',creator_notes:'Remote note',
        extensions:{gallery_id:'remote',version_uid:'remote',botbooru:{id:11}}}};
    await assert.rejects(f.context.provider.replaceExistingCard(avatar,incoming),/confirm the replacement/);
    assert.deepEqual(current,original);
    fail=false;
    const result=await f.context.provider.replaceExistingCard(avatar,incoming);
    assert.equal(result.fileName,avatar);
    const expected=structuredClone(original);
    expected.data.description='New description';
    expected.data.extensions.botbooru={id:11};
    assert.deepEqual(current,expected);
});

test('helper uses the server data root for both gallery and character thumbnails', () => {
    const path=require('node:path');
    const root=path.resolve('synthetic-data');
    const expected=[path.join(root,'default-user','user','images'),path.join(root,'default-user','characters')];
    const f=fixture({globals:{DATA_ROOT:root,resolve:path.resolve,join:path.join,
        existsSync: name => name===root || expected.includes(name),
        process:{cwd:()=>assert.fail('fallback should not be consulted')},
    }});
    f.functions('extras/cl-helper/index.js','resolveImagesDir','resolveCharactersDir');
    assert.equal(f.context.resolveImagesDir(),expected[0]);
    assert.equal(f.context.resolveCharactersDir(),expected[1]);
});

test('anonymous Botbooru browse requests use the bounded helper for lists, details, and tags', async () => {
    const seen = [];
    const direct = [];
    const ctrl = new AbortController();
    const fixturePost = {
        id:101, character_name:'Synthetic librarian', tags:[{name:'books', category:'General'}],
        token_count:120,
    };
    const f = fixture({
        real: [queuePath],
        stubs: {
            'modules/providers/provider-utils.js': {
                CL_HELPER_PLUGIN_BASE: '/fixture-helper',
                supportsDiscoveryProxy: async () => true,
                fetchWithProxy: async url => {
                    direct.push(url);
                    throw new Error('Browser CORS proxy unavailable');
                },
                readJsonClassified: response => response.json(),
            },
        },
    });
    const api = await f.load(apiPath);
    api.initBotbooruApi({
        apiRequest: async (url, method, data, options) => {
            assert.equal(method, 'GET');
            assert.equal(data, null);
            assert.equal(options.headers['X-CL-Botbooru-Auth'], undefined);
            assert.equal(options.redirect, 'error');
            const path = url.slice('/fixture-helper/botbooru-proxy'.length);
            assert.equal(url, '/fixture-helper/botbooru-proxy' + path);
            seen.push([path, options.signal]);
            if (path.startsWith('/posts/?sort=views')) {
                return new Response(null, { status:429, headers:{'Retry-After':'30'} });
            }
            if (path.startsWith('/posts/?')) return Response.json({total:81, posts:[fixturePost]});
            if (path === '/post/101') return Response.json(fixturePost);
            assert.match(path, /^\/tags\/(?:related\/\?q=books)?$/);
            return Response.json(fixturePost.tags);
        },
        getCSRFToken: () => 'synthetic-csrf',
    });
    assert.equal((await api.fetchBotbooruPosts({q:'librarian', sort:'latest', sfwOnly:true,
        minTokens:100, offset:40, signal:ctrl.signal})).total, 81);
    assert.deepEqual(await api.fetchBotbooruPost(101, {signal:ctrl.signal}), fixturePost);
    assert.deepEqual(await api.fetchBotbooruTags(), fixturePost.tags);
    assert.deepEqual(await api.fetchBotbooruRelatedTags('books'), fixturePost.tags);
    await assert.rejects(api.fetchBotbooruPosts({sort:'views', sfwOnly:true}),
        {status:429, retryAfter:'30'});
    assert.deepEqual(seen, [
        ['/posts/?sort=latest&q=librarian&sfw_only=true&min_tokens=100&limit=40&offset=40', ctrl.signal],
        ['/post/101', ctrl.signal],
        ['/tags/', undefined],
        ['/tags/related/?q=books', undefined],
        ['/posts/?sort=views&sfw_only=true&limit=40&offset=0', undefined],
    ]);
    assert.deepEqual(direct, []);
});

test('anonymous Botbooru browse keeps the legacy transport when the helper is unavailable', async () => {
    const f = fixture({
        real: [queuePath],
        stubs: {
            'modules/providers/provider-utils.js': {
                CL_HELPER_PLUGIN_BASE: '/fixture-helper',
                supportsDiscoveryProxy: async () => false,
                fetchWithProxy: async (url, options) => {
                    assert.equal(url, 'https://botbooru.com/posts/?sfw_only=true&limit=40&offset=0');
                    assert.equal(options.headers.Authorization, undefined);
                    return Response.json({total:0, posts:[]});
                },
                readJsonClassified: response => response.json(),
            },
        },
    });
    const api = await f.load(apiPath);
    api.initBotbooruApi({apiRequest: () => assert.fail('Unsupported helper called')});
    assert.deepEqual(await api.fetchBotbooruPosts({sfwOnly:true}), {total:0, posts:[]});
});
