const { createServer } = require('node:http');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { start, base, context, library, launch, seed, png, fs, path, data, assert, until } = require('./stand74.cjs');

const prefix = '/api/plugins/cl-helper/';
const secret = () => 'fixture-' + randomUUID();
const credentials = {
    dcA:secret(), dcB:secret(), dcNew:secret(),
    civitaiA:secret(), civitaiB:secret(), pixivA:secret(), pixivB:secret(),
    sauceA:secret(), sauceB:secret(), gallery:secret(), csrf:secret(),
};
const received = [];
const expired = new Set();
const gates = new Map();
let sinkRequests = 0;

function hold(key) {
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    gates.set(key, pending);
    return () => { gates.delete(key); release(); };
}

function json(res, status, value) {
    res.writeHead(status, { 'Content-Type':'application/json' }).end(JSON.stringify(value));
}

const fixture = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const [host, ...segments] = url.pathname.slice(1).split('/');
    const pathname = '/' + segments.join('/');
    if (host === 'redirect-sink') { sinkRequests++; return json(res, 200, {}); }
    let input = '';
    for await (const chunk of req) input += chunk;
    const row = { host, pathname, query:url.searchParams, method:req.method, headers:req.headers, closed:false };
    res.on('close', () => { row.closed = true; });
    received.push(row);
    const token = req.headers['x-session-token'] || req.headers.authorization?.replace(/^Bearer /, '') ||
        req.headers.cookie?.replace(/^PHPSESSID=/, '');
    if (gates.has(token)) await gates.get(token);
    if (expired.has(token)) return json(res, 401, { echo:token });
    const redirectOutsideFixture = () => res.writeHead(302, { Location:process.env.CL_PROVIDER_FIXTURE + '/redirect-sink' }).end();
    if (url.searchParams.has('fixture-redirect')) return redirectOutsideFixture();

    if (host === 'datacat.run') {
        if (pathname === '/api/liberator/identify') {
            if (gates.has('dc-init')) await gates.get('dc-init');
            return json(res, 200, { success:true, sessionToken:credentials.dcB });
        }
        if (pathname.startsWith('/api/characters/')) return json(res, token ? 200 : 401, { totalCount:1, characters:[{ id:'fixture-public', name:'Synthetic catalog card' }] });
    }
    if (host === 'civitai.com' || host === 'civitai.red') {
        if (url.searchParams.has('fixture-large')) {
            res.setHeader('Content-Type', 'application/json');
            for (let i = 0; i < 9; i++) res.write(Buffer.alloc(1024 * 1024, 32));
            return res.end();
        }
        if (url.searchParams.has('fixture-slow')) return;
        if (pathname.startsWith('/api/')) return json(res, 200, { items:[{ id:101 }] });
        return res.writeHead(200, { 'Content-Type':'text/html' }).end('<main>Synthetic Civitai</main>');
    }
    if (host === 'www.pixiv.net') {
        return json(res, 200, { body:{ urls:{ original:token ? 'https://i.pximg.net/img-original/fixture.png' : null } } });
    }
    if (host === 'i.pximg.net' || (host === 'saucepan.ai' && pathname.startsWith('/cdn/'))) {
        return res.writeHead(200, { 'Content-Type':'image/png' }).end(png);
    }
    if (host === 'saucepan.ai') {
        if (pathname.endsWith('/sign_in_password')) {
            const { handle, password } = JSON.parse(input);
            if (handle === 'reject') return json(res, 401, { error:{ message:password } });
            if (handle === 'held' && gates.has('sauce-login')) await gates.get('sauce-login');
            return json(res, 200, { token:handle === 'held' ? credentials.sauceA : credentials.sauceB });
        }
        return json(res, token ? 200 : 403, { results:[] });
    }
    if (host === 'www.dropbox.com') {
        if (!pathname.endsWith('/')) {
            return res.writeHead(302, { Location:pathname + '/' + url.search }).end();
        }
        if (url.searchParams.has('fixture-loop')) {
            return res.writeHead(302, { Location:pathname + url.search }).end();
        }
        return res.writeHead(200, { 'Content-Type':'text/html' }).end('<main>Synthetic Dropbox</main>');
    }
    if (host === 'imgchest.com') {
        if (req.method === 'POST') {
            if (JSON.parse(input).password !== credentials.gallery) return json(res, 422, {});
            return res.writeHead(302, { Location:'/p/fixture', 'Set-Cookie':'image_chest_session=fixture-unlocked' }).end();
        }
        if (pathname.endsWith('/validate')) {
            return res.writeHead(200, { 'Set-Cookie':['XSRF-TOKEN=fixture-xsrf','image_chest_session=fixture-locked'] }).end('<main></main>');
        }
        const entry = JSON.stringify({ props:{ post:{ files:[{link:'https://cdn.imgchest.com/fixture.png'}] } } }).replaceAll('"', '&quot;');
        return res.end('<main data-page="' + entry + '"></main>');
    }
    if (host === 'auth.pygmalion.chat' || host === 'botbooru.com') return redirectOutsideFixture();
    return json(res, 404, {});
});

let browser, stop;
async function post(c, endpoint, body) {
    const csrf = (await (await c.request.get(base + '/csrf-token')).json()).token;
    return c.request.post(base + endpoint, { headers:{ 'X-CSRF-Token':csrf }, data:body || {} });
}
const get = (c, route) => c.request.get(base + prefix + route);
const put = (c, route, body) => post(c, prefix + route, body);
async function login(c, handle, password) {
    const r = await post(c, '/api/users/login', { handle, password });
    assert.equal(r.status(), 200, 'Host login');
    assert.equal((await r.json()).handle, handle);
}
async function expected(response, status) {
    const r = await response;
    assert.equal(r.status(), status);
    return r;
}
const last = (site, pathname) => received.findLast(row => row.host === site && row.pathname === pathname);

(async () => {
    fixture.listen(0, '127.0.0.1');
    await once(fixture, 'listening');
    process.env.CL_PROVIDER_FIXTURE = 'http://127.0.0.1:' + fixture.address().port;
    process.env.CL_PROVIDER_STAND = base;
    stop = await start('new', path.join(__dirname, 'rc1-provider-fixture.cjs'), { accounts:true });
    browser = await launch();
    const {context:admin} = await context(browser);
    const {context:a} = await context(browser);
    const {context:b} = await context(browser);
    const aProfile = { handle:'rc-one', name:'Synthetic A', password:secret() };
    const bProfile = { handle:'rc-two', name:'Synthetic B', password:secret() };
    await expected(get(a, 'dc-session'), 403);
    await login(admin, 'default-user', '');
    assert.equal((await (await get(admin, 'health')).json()).version, require('../extras/cl-helper/package.json').version);
    for (const profile of [aProfile, bProfile]) {
        await expected(post(admin, '/api/users/create', profile), 200);
        fs.cpSync(path.join(data,'extensions','CharacterLibrary'),
            path.join(path.dirname(data),profile.handle,'extensions','CharacterLibrary'), { recursive:true });
    }
    assert.equal((await post(a, '/api/users/login', { handle:aProfile.handle, password:secret() })).status(), 403);
    await login(a, aProfile.handle, aProfile.password);
    await login(b, bProfile.handle, bProfile.password);
    await admin.close();
    await expected(a.request.post(base + prefix + 'dc-set-token', { data:{token:credentials.dcA} }), 403);

    const aAvatar = await seed(a, 'Synthetic source route A');
    const bAvatar = await seed(b, 'Synthetic source route B');
    const catalogA = await (await expected(get(a, 'library-index'), 200)).json();
    const catalogB = await (await expected(get(b, 'library-index?since=' + catalogA.revision), 200)).json();
    assert(catalogA.rows.some(row => row.avatar === aAvatar));
    assert(!catalogA.rows.some(row => row.avatar === bAvatar));
    assert(catalogB.rows.some(row => row.avatar === bAvatar));
    assert(!catalogB.rows.some(row => row.avatar === aAvatar));
    const aThumbnail = await expected(get(a, 'avatar-thumb/' + encodeURIComponent(aAvatar) + '?s=64'), 200);
    assert.equal(aThumbnail.headers()['cache-control'], 'private, no-cache');
    await expected(get(b, 'avatar-thumb/' + encodeURIComponent(aAvatar) + '?s=64'), 404);
    console.log('PASS authenticated HTTP catalog and thumbnail isolation between ST profiles');
    await expected(a.request.post(base + prefix + 'character-link', { data:{ avatar:aAvatar } }), 403);
    await expected(put(b, 'character-link', { avatar:aAvatar }), 404);
    await expected(put(a, 'character-link', { avatar:bAvatar }), 404);
    const linkSnapshot = await (await expected(put(a, 'character-link', { avatar:aAvatar }), 200)).json();
    const change = { avatar:aAvatar, expected:linkSnapshot.revision, provider:'spicychat' };
    await expected(put(a, 'character-link', { ...change, metadata:{ id:'fixture-A', description:'unsupported field' } }), 400);
    await expected(put(a, 'character-link', { ...change, metadata:{ id:'fixture-A', path:'fixture-A' } }), 200);
    await expected(put(a, 'character-link', { ...change, metadata:{ id:'fixture-B', path:'fixture-B' } }), 409);
    const savedLink = await (await expected(put(a, 'character-link', { avatar:aAvatar }), 200)).json();
    const otherLink = await (await expected(put(b, 'character-link', { avatar:bAvatar }), 200)).json();
    assert.equal(savedLink.card.data.extensions.spicychat.id, 'fixture-A');
    assert.equal(otherLink.card.data.extensions.spicychat, undefined);
    await expected(a.request.post(base + prefix + 'character-token-counts', { data:{ texts:['Synthetic text'] } }), 403);
    const counts = await (await expected(put(a, 'character-token-counts', { texts:['', 'Hello', '<|endoftext|>'] }), 200)).json();
    assert.deepEqual(counts.counts.slice(0, 2), [0, 1]);
    assert.ok(counts.counts[2] > 1);
    await expected(put(a, 'character-token-counts', { texts:['x'.repeat(128001)] }), 413);

    // Native host session, distinct cookie jars, cached and anonymous DataCat bootstrap.
    await expected(put(a, 'dc-set-token', {token:credentials.dcA, profile:bProfile.handle}), 200);
    assert.equal((await (await put(a, 'dc-init')).json()).token, credentials.dcA);
    await expected(get(b, 'dc-proxy/api/characters/recent-public'), 401);
    assert.equal((await (await put(b, 'dc-init')).json()).token, credentials.dcB);
    const releaseValidation = hold(credentials.dcA);
    const beforeValidation = received.length;
    const validating = get(a, 'dc-validate');
    await until(() => received.slice(beforeValidation).some(row => row.headers['x-session-token'] === credentials.dcA));
    await expected(put(a, 'dc-set-token', {token:credentials.dcNew}), 200);
    expired.add(credentials.dcA);
    releaseValidation();
    await expected(validating, 409);
    assert.equal((await (await put(a, 'dc-init')).json()).token, credentials.dcNew);
    await expected(put(a, 'dc-clear-token'), 200);
    const releaseBootstrap = hold('dc-init');
    const beforeBootstrap = received.length;
    const bootstrapping = put(a, 'dc-init');
    await until(() => received.slice(beforeBootstrap).some(row => row.pathname === '/api/liberator/identify'));
    await expected(put(a, 'dc-clear-token'), 200);
    releaseBootstrap();
    await expected(bootstrapping, 409);
    expired.add(credentials.dcB);
    const expiredDc = await get(b, 'dc-validate');
    assert.equal((await expiredDc.json()).valid, false);
    assert.equal((await (await get(b, 'dc-session')).json()).active, false);

    await expected(put(a, 'civitai-set-key', {key:credentials.civitaiA}), 200);
    await expected(get(b, 'civitai-proxy/civitai.com/api/v1/images'), 200);
    assert.equal(last('civitai.com','/api/v1/images').headers.authorization, undefined);
    await expected(put(b, 'civitai-set-key', {key:credentials.civitaiB}), 200);
    const gallery = await get(a, 'civitai-proxy/civitai.com/posts/101');
    assert.match(gallery.headers()['content-type'], /^text\/plain/);
    assert.match(await gallery.text(), /Synthetic Civitai/);
    await expected(put(a, 'civitai-clear-key'), 200);
    await expected(get(b, 'civitai-proxy/civitai.red/api/v1/images'), 200);
    assert.equal(last('civitai.red','/api/v1/images').headers.authorization, 'Bearer ' + credentials.civitaiB);
    expired.add(credentials.civitaiB);
    assert.equal((await (await get(b, 'civitai-validate')).json()).valid, false);
    assert.equal((await (await get(b, 'civitai-session')).json()).active, false);

    await expected(put(a, 'pixiv-set-cookie', {cookie:credentials.pixivA}), 200);
    await expected(get(b, 'pixiv-proxy/ajax/illust/101'), 200);
    assert.equal(last('www.pixiv.net','/ajax/illust/101').headers.cookie, undefined);
    await expected(put(b, 'pixiv-set-cookie', {cookie:credentials.pixivB}), 200);
    await expected(get(b, 'pixiv-proxy/ajax/illust/101'), 200);
    assert.equal(last('www.pixiv.net','/ajax/illust/101').headers.cookie, 'PHPSESSID=' + credentials.pixivB);
    await expected(get(a, 'pixiv-image/img-original/fixture.png'), 200);
    assert.equal(last('i.pximg.net','/img-original/fixture.png').headers.cookie, undefined);
    await expected(put(a, 'pixiv-logout'), 200);
    assert.equal((await (await get(b, 'pixiv-validate')).json()).valid, true);
    expired.add(credentials.pixivB);
    assert.equal((await (await get(b, 'pixiv-validate')).json()).valid, false);
    assert.equal((await (await get(b, 'pixiv-session')).json()).active, false);

    const releaseLogin = hold('sauce-login');
    const beforeLogin = received.length;
    const pendingLogin = put(a, 'saucepan-login', {handle:'held', password:secret()});
    await until(() => received.slice(beforeLogin).some(row => row.pathname.endsWith('/sign_in_password')));
    assert.equal((await (await put(b, 'saucepan-login', {handle:'b', password:secret()})).json()).token, credentials.sauceB);
    await expected(put(a, 'saucepan-clear-token'), 200);
    releaseLogin();
    await expected(pendingLogin, 409);
    assert.equal((await (await get(a, 'saucepan-validate')).json()).valid, false);
    const rejectedPassword = secret();
    const denied = await expected(put(b,'saucepan-login',{handle:'reject',password:rejectedPassword}),401);
    assert.ok(!(await denied.text()).includes(rejectedPassword));
    await expected(put(a, 'saucepan-proxy/api/v1/search', {limit:1, offset:0}), 403);
    assert.equal(last('saucepan.ai','/api/v1/search').headers.authorization, undefined);
    await expected(put(b, 'saucepan-proxy/api/v1/search', {limit:1, offset:0}), 200);
    assert.equal(last('saucepan.ai','/api/v1/search').headers.authorization, 'Bearer ' + credentials.sauceB);
    await expected(get(b, 'saucepan-proxy/cdn/fixture.png'), 200);
    assert.equal(last('saucepan.ai','/cdn/fixture.png').headers.authorization, undefined);
    expired.add(credentials.sauceB);
    assert.equal((await (await get(b,'saucepan-validate')).json()).valid, false);
    console.log('PASS ST passwords, CSRF, distinct profiles, provider sessions, race ordering, expiry and anonymous contracts');

    await expected(put(a, 'dc-set-token', {token:credentials.dcNew}), 200);
    await expected(put(a, 'civitai-set-key', {key:credentials.civitaiA}), 200);
    await expected(put(a, 'pixiv-set-cookie', {cookie:credentials.pixivA}), 200);
    await expected(put(a, 'saucepan-set-token', {token:credentials.sauceA}), 200);
    await expected(get(a, 'dc-proxy/api/characters/recent-public?fixture-redirect=1'), 502);
    await expected(get(a, 'civitai-proxy/civitai.com/api/v1/images?fixture-redirect=1'), 502);
    await expected(get(a, 'pixiv-proxy/ajax/illust/101?fixture-redirect=1'), 502);
    await expected(get(a, 'pixiv-image/img-original/fixture.png?fixture-redirect=1'), 502);
    await expected(put(a, 'saucepan-proxy/api/v1/search?fixture-redirect=1', {limit:1, offset:0}), 502);
    const folder = 'dropbox-proxy/scl/fo/fixture/share';
    const canonicalStart = received.length;
    const dropbox = await expected(get(a, folder + '?rlkey=fixture-share'), 200);
    assert.match(await dropbox.text(), /Synthetic Dropbox/);
    assert.deepEqual(received.slice(canonicalStart).map(row => row.pathname), ['/scl/fo/fixture/share', '/scl/fo/fixture/share/']);
    await expected(get(a, folder + '?fixture-redirect=1'), 502);
    const loopStart = received.length;
    await expected(get(a, folder + '/?fixture-loop=1'), 502);
    assert.equal(received.length - loopStart, 3);
    for (const route of ['pyg-login','botbooru-login']) {
        await expected(put(a, route, {username:'fixture',password:secret()}), 502);
    }
    assert.equal(sinkRequests, 0);
    assert.ok(received.some(row => row.query.has('fixture-redirect') && row.headers['x-session-token'] === credentials.dcNew));
    assert.ok(received.some(row => row.query.has('fixture-redirect') && row.headers.authorization === 'Bearer ' + credentials.civitaiA));
    assert.ok(received.some(row => row.query.has('fixture-redirect') && row.headers.cookie === 'PHPSESSID=' + credentials.pixivA));
    assert.ok(received.some(row => row.query.has('fixture-redirect') && row.headers.authorization === 'Bearer ' + credentials.sauceA));
    const headersBlocked = received.every(row => !row.headers['x-csrf-token'] && !row.headers['x-cl-test-secret']);
    assert.ok(headersBlocked);
    assert.ok(received.filter(row => row.host === 'www.dropbox.com').every(row => !row.headers.cookie && !row.headers.authorization));
    await expected(get(a, 'civitai-proxy/civitai.com/api/v1/images?fixture-large=1'), 502);
    const unlock = await put(a, 'imgchest-unlock', {url:'https://imgchest.com/p/fixture', password:credentials.gallery});
    assert.equal((await unlock.json()).images.length, 1);
    assert.match(last('imgchest.com','/p/fixture').headers.cookie, /fixture-unlocked/);
    console.log('PASS real loopback redirect handling, header isolation, harmless HTML, image and Imgchest flows, response bound');

    const avatar = await seed(a, 'Acceptance profile A');
    const fileA = path.join(path.dirname(data),aProfile.handle,'characters',avatar);
    const before = fs.readFileSync(fileA);
    const initial = JSON.stringify({version:1,collections:[]});
    const saved = JSON.stringify({version:1,bookmarks:[]});
    await expected(put(a,'library-storage-cas',{name:'_cl_smart_collections.json', expected:null, data:initial}),200);
    await expected(put(a,'library-storage-cas',{name:'_cl_saved_for_later.json', expected:null, data:saved}),200);
    for (const name of ['_cl_smart_collections.json','_cl_saved_for_later.json']) {
        await expected(b.request.get(base + '/user/files/' + name),404);
    }
    const page = await library(a);
    await page.waitForFunction(() => window.clLibraryReady);
    assert.equal(await page.evaluate(() => window.ProviderRegistry.getProvider('saucepan').minClHelperVersion), '1.12.6');
    const browserContracts = await page.evaluate(async () => {
        const dc = await import('../modules/providers/datacat/datacat-api.js');
        const sauce = await import('../modules/providers/saucepan/saucepan-api.js');
        const [catalog, search, gallery, pixiv] = await Promise.all([
            dc.fetchRecentPublic({limit:1}),
            sauce.searchSaucepan({limit:1, search:'synthetic'}),
            window.apiRequest('/plugins/cl-helper/civitai-proxy/civitai.com/posts/101'),
            window.apiRequest('/plugins/cl-helper/pixiv-proxy/ajax/illust/101'),
        ]);
        return {
            dcCount:catalog.totalCount, dcPartial:catalog.partial,
            saucepanCards:search.characters.length,
            gallery:(await gallery.text()).includes('Synthetic Civitai'),
            pixiv:!!(await pixiv.json()).body.urls.original,
        };
    });
    assert.deepEqual(browserContracts, {dcCount:1, dcPartial:false, saucepanCards:0, gallery:true, pixiv:true});
    console.log('PASS browser DataCat and Saucepan connector calls, Civitai HTML and Pixiv JSON contracts');

    const waitQuery = 'civitai-proxy/civitai.com/api/v1/images?fixture-slow=1';
    const timing = get(a, waitQuery);
    await until(() => last('civitai.com','/api/v1/images')?.query.has('fixture-slow'));
    await page.evaluate(async query => {
        const controller = new AbortController();
        setTimeout(() => controller.abort(), 350);
        try {
            await fetch('/api/plugins/cl-helper/' + query + '&fixture-cancel=1', {
                headers:{ 'X-CL-Test-Secret':'synthetic-inbound' }, signal:controller.signal,
            });
            throw new Error('Expected cancellation');
        } catch (error) {
            if (error.name !== 'AbortError') throw error;
        }
    }, waitQuery);
    await until(() => received.some(row => row.query.has('fixture-cancel') && row.closed));
    await expected(timing, 504);
    assert.ok(received.every(row => !row.headers['x-cl-test-secret']));
    assert.deepEqual(fs.readFileSync(fileA), before);
    assert.equal(await (await a.request.get(base+'/user/files/_cl_smart_collections.json')).text(), initial);
    assert.equal(await (await a.request.get(base+'/user/files/_cl_saved_for_later.json')).text(), saved);
    await page.close();
    console.log('PASS browser cancellation reaches the upstream, request deadline, CAS isolation, and byte-stable data');
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
    if (browser) await browser.close();
    if (stop) await stop();
    fixture.closeAllConnections();
    fixture.close();
});
