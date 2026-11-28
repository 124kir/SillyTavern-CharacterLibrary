const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { fixture, deferred } = require('./harness.cjs');

const providerPath = 'modules/providers/spicychat/spicychat-provider.js';
const apiPath = 'modules/providers/spicychat/spicychat-api.js';
const app = 'app/library.js';
const base = { id: 'fixture01', visibility: 'public', name: 'Quartz', creator_username: 'Casey',
    definition_visible: true, definition: 'Public definition', greeting: 'Hello' };
const publicHit = id => ({ id, name: 'Quartz', creator_username: 'Casey', definition_visible: true });
const plain = value => JSON.parse(JSON.stringify(value));

async function spicy({ fetch = async () => Response.json(base), globals, utility, core } = {}) {
    const locals = [];
    const uploads = [];
    let provider;
    const f = fixture({
        real: [apiPath, 'modules/providers/provider-interface.js', 'modules/providers/browse-view.js'],
        globals: { window: {}, ...globals },
        stubs: {
            'modules/core-api.js': {
                default: { getAllCharacters: () => locals, getSetting: () => false, debugLog() {},
                    getProvider: () => provider, checkCharacterForDuplicatesAsync: async () => [],
                    ...core },
                getListingNameFromExtensions: () => '',
            },
            'modules/providers/provider-utils.js': {
                fetchWithProxy: fetch, assignGalleryId() {}, saveGalleryImage() {}, resolveGalleryMediaName() {},
                importFromPng: async args => { uploads.push(plain(args.characterCard)); return { success: true, fileName: 'fixture.png' }; },
                finishBrowseImport: async args => { args.markImported(); args.closePreview(); },
                normalizeBrowseName: value => value.toLowerCase(), isMobileMode: () => false,
                scrollBrowseListTop() {}, slugify: value => value,
                ...utility,
            },
        },
    });
    provider = (await f.load(providerPath)).default;
    return { ...f, locals, uploads, provider };
}

test('provider contract round-trips legacy and current links and preserves other fields', async () => {
    const opened = [];
    const { provider } = await spicy({ globals: { window: { openProviderLinkModal: record => opened.push(record) } } });
    const record = { extensions: { spicychat: { path: 'fixture01', custom: 42 }, cl: { tagline: 'Local' } } };
    provider.openLinkUI(record);
    assert.deepEqual(opened, [record]);
    assert.equal(provider.supportsImport, true);
    assert.equal(provider.browseView.mobileFilterIds.tags,'spicyTagsSummary');
    assert.match(provider.renderFilterBar(), /id="spicyTagsPanel" class="dropdown-menu browse-tags-dropdown hidden"/);
    assert.equal(provider.getLinkInfo(record).id, 'fixture01');
    const url = provider.getCharacterUrl(provider.getLinkInfo(record));
    assert.equal(provider.parseUrl(url), 'fixture01');
    assert.equal(provider.canHandleUrl('http://spicychat.ai/chatbot/fixture01'), false);
    assert.equal(provider.canHandleUrl('https://spicychat.ai/chatbot/x'), false);
    provider.setLinkInfo(record, { id: 'fixture02', tagline: 'Online' });
    assert.equal(record.data.extensions.spicychat.custom, 42);
    assert.equal(record.data.extensions.spicychat.tagline, 'Local');
    assert.equal(provider.getLinkInfo(record).id, 'fixture02');
    provider.setLinkInfo(record, null);
    assert.equal(provider.getLinkInfo(record), null);
    assert.equal(record.data.extensions.cl.tagline, 'Local');
});

test('updates retain unknown local fields and apply real changes even if import would fail', async () => {
    let data = { ...base, name: undefined, definition: undefined, personality: 'Public personality', greeting: undefined,
        tags: [' ', null], title: 'Online blurb' };
    const f = await spicy({ fetch: async () => Response.json(data) });
    const local = {
        name: 'Local name', description: 'Local definition', first_mes: 'Local hello', creator: 'Casey',
        nickname: 'Nick', tags: ['Local'], creator_notes: 'Notes', character_book: { entries: [{ keys: ['A'] }] },
        alternate_greetings: ['Local hello'], scenario: 'Local scene',
    };
    const updates = await f.load('modules/card-updates.js', '\nexport { compareCards };');
    const card = await f.provider.fetchRemoteCard({ id: base.id });
    assert.deepEqual(Array.from(updates.compareCards(local, card), d => d.field), ['personality']);
    assert.equal((await f.provider.importCharacter(base.id)).success, false);
    data = { ...data, definition_visible: false };
    assert.equal(await f.provider.fetchRemoteCard({ id: base.id }), null);
    assert.deepEqual(f.uploads, []);
});

test('import rechecks public visibility, rejects concurrent imports of the same card, and can retry', async () => {
    const gate = deferred();
    let data = base;
    let count = 0;
    const f = await spicy({ fetch: async () => { if (++count === 1) await gate.promise; return Response.json(data); } });
    const first = f.provider.importCharacter(base.id);
    assert.equal((await f.provider.importCharacter(base.id)).success, false);
    gate.resolve();
    assert.equal((await first).success, true);
    assert.equal(f.uploads[0].data.extensions.spicychat.id, base.id);
    data = { ...base, definition_visible: false };
    assert.equal((await f.provider.importCharacter(base.id)).success, false);
    data = base;
    assert.equal((await f.provider.importCharacter(base.id)).success, true);
    assert.equal(f.uploads.length, 2);
});

async function linkFixture(mode = 'normal') {
    const char = { avatar: 'local.png', name: 'Local', data: { description: 'Personal text',
        extensions: { cl: { tagline: 'My tagline' }, custom: { saved: true }, empty: null } } };
    if (mode.startsWith('unlink-')) char.data.extensions.spicychat = { id: base.id, tagline: 'Public', pageName: 'Public name' };
    let stored = structuredClone(char);
    let reads = 0;
    const writes = [];
    const toasts = [];
    const window = {
        ProviderRegistry: {
            getCharacterProvider: record => record.data?.extensions?.other?.id ? { provider: { id: 'other' } } : null,
            rebuildAllBrowseLookups() {}, refreshActiveBrowseBadges() {},
        },
    };
    const button = { disabled: false };
    const f = await spicy({
        globals: {
            window, activeChar: char, allCharacters: [char], ENDPOINTS: { CHARACTERS_GET: '/characters/get' },
            ST_UNSET_SENTINEL: 'fixture-delete', getExtensionDeleteValue: async () => 'fixture-delete', _extensionsCache: new Map(), extensionsReady: () => true,
            document: { getElementById: () => button }, showToast: (_message, type) => toasts.push(type),
            updateProviderLinkIndicator() {}, hideModal() {}, notifySTCharacterEdited: async () => {},
            getCharacterByAvatar: () => char, getListingNameFromExtensions: () => '',
            getDisplayTagline: () => '', TOKEN_ESTIMATE_FIELDS: [],
            apiRequest: async (url, method, payload) => {
                assert.equal(method, 'POST');
                if (url.endsWith('/get')) {
                    assert.equal(payload.avatar_url, char.avatar);
                    if (++reads === 2 && mode === 'read-after-write') return new Response(null, { status: 503 });
                    return Response.json(stored);
                }
                assert.equal(url, '/characters/merge-attributes');
                writes.push(plain(payload));
                if (mode === 'write-error' || mode === 'unlink-error') return new Response(null, { status: 500 });
                if (payload.data.extensions.spicychat === 'fixture-delete') {
                    delete stored.data.extensions.spicychat;
                    Object.assign(stored.data.extensions.cl, payload.data.extensions.cl);
                } else if (mode !== 'no-op') stored.data.extensions.spicychat = plain(payload.data.extensions.spicychat);
                return new Response(null);
            },
        },
    });
    window.ProviderRegistry.getProviderForUrl = (url, { accept }) =>
        f.provider.canHandleUrl(url) && accept(f.provider) ? f.provider : null;
    if (mode === 'other-provider') stored.data.extensions.other = { id: 'existing' };
    if (mode === 'other-spicy-link') stored.data.extensions.spicychat = { id: 'fixture02', tagline: 'Existing SpicyChat link' };
    if (mode === 'snapshot-failure') {
        stored.data.extensions.version_uid = 'fixture-version';
        window.autoSnapshotBeforeChange = async () => { throw new Error('snapshot failed'); };
    } else {
        window.autoSnapshotBeforeChange = async () => assert.fail('snapshot would assign a version UID');
    }
    f.functions(app, 'linkToProviderUrl', 'readStoredCharacter', 'unlinkSpicyChat', 'saveSpicyChatLink', 'saveProviderLink', 'writeCardFields');
    vm.runInContext('const pendingSpicyChatLinks = new Set()', f.context);
    const link = () => f.context.linkToProviderUrl('https://spicychat.ai/chatbot/fixture01');
    return { ...f, char, stored: () => stored, link, writes, toasts };
}

test('link success confirms read-back and repeat link needs no new write', async () => {
    const t = await linkFixture();
    await Promise.all([t.link(), t.link()]);
    await t.link();
    assert.deepEqual(t.toasts, ['success', 'success']);
    assert.equal(t.writes.length, 1);
    assert.deepEqual(Object.keys(t.writes[0].data.extensions), ['spicychat']);
    assert.equal(t.provider.getLinkInfo(t.stored()).id, base.id);
    assert.equal(t.provider.getLinkInfo(t.char).id, base.id);
    assert.equal(t.stored().data.extensions.cl.tagline, 'My tagline');
    assert.deepEqual(t.stored().data.extensions.custom, { saved: true });
    assert.equal(t.stored().data.extensions.empty, null);
});

for (const mode of ['no-op', 'write-error', 'read-after-write', 'other-provider', 'other-spicy-link', 'snapshot-failure']) {
    test('link preserves prior metadata and reports failure: ' + mode, async () => {
        const t = await linkFixture(mode);
        const before = structuredClone(t.char);
        const original = structuredClone(t.stored().data.extensions);
        await t.link();
        assert.deepEqual(t.toasts, ['error']);
        assert.deepEqual(t.char, before);
        const after = structuredClone(t.stored().data.extensions);
        if (mode === 'read-after-write') delete after.spicychat;
        assert.deepEqual(after, original);
        if (['other-provider', 'other-spicy-link', 'snapshot-failure'].includes(mode)) assert.equal(t.writes.length, 0);
    });
}

test('unconfirmed write can be recovered by repeating the same URL without a second write', async () => {
    const t = await linkFixture('read-after-write');
    await t.link();
    await t.link();
    assert.equal(t.writes.length, 1);
    assert.equal(t.provider.getLinkInfo(t.char).id, base.id);
    assert.deepEqual(t.toasts, ['error', 'success']);
});

test('catalog search sends all filters and ignores stale responses after changing queries', async () => {
    const stale = deferred();
    const started = deferred();
    const seen = [];
    const { provider } = await spicy({ fetch: async raw => {
        const url = new URL(raw);
        if (url.pathname.includes('/applications/')) return Response.json({ typesenseSearchKey: 'fixture-public' });
        seen.push(url);
        if (url.searchParams.get('q') === 'old') {
            started.resolve();
            await stale.promise;
        }
        const id = url.searchParams.get('q') === 'old' ? 'stale01' : base.id;
        return Response.json({ found: 4, hits: [
            { document: publicHit(id) },
            { document: publicHit(id) },
            { document: { ...publicHit('hidden01'), definition_visible: false } },
            { document: { ...publicHit('adult01'), is_nsfw: true } },
        ] });
    }, globals: { document: { getElementById: () => null } } });
    const view = provider.browseView;
    view.active = true;
    view.query = 'old';
    const previous = view.loadPage(true);
    await started.promise;
    view.query = 'new';
    view.sort = 'rating';
    view.hideHidden = true;
    view.tagInclude.add('Adventure');
    view.tagExclude.add('Drama');
    await view.loadPage(true);
    stale.resolve();
    await previous;
    assert.deepEqual(Array.from(view.hits, hit => hit.id), [base.id]);
    assert.equal(seen[1].searchParams.get('sort_by'), 'rating_score:desc');
    assert.match(seen[1].searchParams.get('filter_by'), /definition_visible:true.*Adventure.*Drama/);
});

function fakeDom(ids) {
    class Element {
        constructor(tag = 'div') {
            this.tag = tag;
            this.children = [];
            this.dataset = {};
            this.style = {};
            this.className = '';
            this.textContent = '';
            this.classList = {
                contains: name => this.className.split(' ').includes(name),
                add: name => { if (!this.classList.contains(name)) this.className = (this.className + ' ' + name).trim(); },
                remove: name => { this.className = this.className.split(' ').filter(cls => cls !== name).join(' '); },
            };
        }
        addEventListener() {}
        setAttribute() {}
        appendChild(element) {
            if (element.tag === '#fragment') {
                for (const child of element.children) this.appendChild(child);
            } else {
                element.parent = this;
                this.children.push(element);
            }
            return element;
        }
        replaceChildren() { this.children = []; }
        remove() { this.parent.children = this.parent.children.filter(child => child !== this); }
        querySelectorAll(selector) {
            const classes = [...selector.replace(/:not\([^)]+\)/g, '').matchAll(/\.([a-z-]+)/g)].map(match => match[1]);
            const exclude = selector.match(/:not\(\.([a-z-]+)\)/)?.[1];
            const attr = selector.includes('[data-spicy-id]');
            return this.children.flatMap(child => [
                ...(classes.every(name => child.classList.contains(name))
                    && (!exclude || !child.classList.contains(exclude))
                    && (!attr || child.dataset.spicyId) ? [child] : []),
                ...child.querySelectorAll(selector),
            ]);
        }
        querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
        insertAdjacentHTML(_where, markup) {
            const child = new Element();
            child.className = markup.match(/class="([^"]+)"/)[1];
            child.title = markup.match(/title="([^"]+)"/)?.[1] || '';
            this.appendChild(child);
        }
    }
    const elements = new Map(ids.map(id => [id, new Element()]));
    return {
        document: {
            getElementById: id => elements.get(id) || null,
            querySelector: () => null,
            createElement: name => new Element(name),
            createDocumentFragment: () => new Element('#fragment'),
        },
        elements,
    };
}

test('preview handles competing details and the Import button recovers after a failed request', async () => {
    const slow = deferred();
    const { document, elements } = fakeDom(['spicyCharModal', 'spicyCharName', 'spicyImport',
        'spicyDetailStatus', 'spicyCharDescription', 'spicyCharVisibility']);
    let broken = true;
    const f = await spicy({ globals: { document }, fetch: async raw => {
        const id = new URL(raw).pathname.split('/').pop();
        if (id === 'slow01') return slow.promise;
        if (id === 'error01' && broken) return new Response(null, { status: 503 });
        return Response.json({ ...base, id, definition_visible: id !== 'hidden01' });
    } });
    const { provider, uploads } = f;
    const api = await f.load(apiPath);
    const view = provider.browseView;
    const hit = id => api.normalizeSpicyHit(publicHit(id));
    const previous = view.openPreview(hit('slow01'));
    await view.openPreview(hit('error01'));
    assert.equal(elements.get('spicyImport').disabled, true);
    assert.match(elements.get('spicyDetailStatus').textContent, /Unable to load/);
    broken = false;
    await view.openPreview(hit('error01'));
    slow.resolve(Response.json({ ...base, id: 'slow01', definition: 'Stale' }));
    await previous;
    assert.equal(elements.get('spicyCharDescription').textContent, base.definition);
    assert.equal(view.selected.detail.id, 'error01');
    assert.equal(elements.get('spicyImport').disabled, false);
    await view.importSelected();
    assert.equal(uploads[0].data.extensions.spicychat.id, 'error01');
    assert.ok(view.isInLocalLibrary({ id: 'error01' }));
    assert.ok(elements.get('spicyCharModal').classList.contains('hidden'));
    await view.openPreview(hit('hidden01'));
    assert.equal(elements.get('spicyImport').disabled, true);
    assert.match(elements.get('spicyCharVisibility').textContent, /hidden/);
});

test('reopening restores exact and possible badges from stored library records', async () => {
    const { document, elements } = fakeDom(['spicyGrid']);
    const f = await spicy({ globals: { document } });
    const { provider, locals } = f;
    const api = await f.load(apiPath);
    const browse = await f.load('modules/providers/browse-view.js');
    const view = provider.browseView;
    view._modalsInjected = true; // The test document represents already mounted extension markup.
    view.observeImages = () => {}; // No browser layout or remote images in the fixture.
    view.hits = ['fixture01', 'fixture02'].map(id => api.normalizeSpicyHit(publicHit(id)));
    locals.push({ name: 'Quartz', creator: 'Casey', data: { extensions: { spicychat: { id: 'fixture01' } } } });
    const grid = elements.get('spicyGrid');
    view.applyDefaults({ sort: 'newest' });
    view.activate(grid);
    assert.equal(view.sort, 'newest');
    const [exact, likely] = grid.children;
    assert.ok(exact.classList.contains('in-library'));
    assert.ok(likely.classList.contains('possible-library'));
    assert.match(likely.querySelector('.browse-feature-badge.possible-library').title, /same name and creator/);
    view.deactivate();
    locals[0].data.extensions = {};
    browse.invalidateSharedBaseLookup();
    grid.replaceChildren();
    view.activate(grid);
    assert.equal(grid.children.length, 2);
    assert.ok(grid.children[0].classList.contains('possible-library'));
    assert.equal(grid.children[0].querySelector('.browse-feature-badge.in-library'), null);
});

test('SpicyChat unlink is only published after the write and preserves locally edited metadata', async () => {
    const failing = await linkFixture('unlink-error');
    const before = structuredClone(failing.char);
    await assert.rejects(failing.context.unlinkSpicyChat(failing.char, failing.provider), /confirm unlinking/);
    assert.deepEqual(failing.char, before);
    assert.deepEqual(failing.stored(), before);
    const success = await linkFixture('unlink-success');
    await success.context.unlinkSpicyChat(success.char, success.provider);
    assert.equal(success.provider.getLinkInfo(success.char), null);
    assert.equal(success.provider.getLinkInfo(success.stored()), null);
    assert.deepEqual(plain(success.stored().data.extensions.cl), { tagline: 'My tagline', pageName: 'Public name' });
    assert.deepEqual(plain(success.char.data.extensions.cl), plain(success.stored().data.extensions.cl));
});

test('detached tab uses ST version to select the sentinel without fetching settings', async () => {
    const fetched = [];
    const f = fixture({ globals: {
        getSTContext: () => null, ST_MIN_VERSION_FOR_SENTINEL: '1.13.5', debugLog() {},
        fetch: async url => {
            fetched.push(url);
            return Response.json({pkgVersion:'1.19.1'});
        },
    } });
    f.functions(app, 'compareSemverParts', 'probeSTSentinelSupport');
    assert.equal(await f.context.probeSTSentinelSupport(), true);
    assert.deepEqual(fetched, ['/version']);
});

test('duplicate dialog safely renders an ordinary URL with query parameters', async () => {
    const info={innerHTML:''};
    const parts={
        preImportDuplicateInfo:info, preImportDuplicateMatches:{innerHTML:''},
        preImportReplaceLabel:{}, preImportDuplicateModal:{classList:{add(){}}},
    };
    const f=fixture({globals:{document:{getElementById:id=>parts[id]},hydrateCharacter:async()=>{},
        preImportPendingChar:null,preImportMatches:[],preImportResolveCallback:null}});
    f.functions(app,'escapeHtml','showPreImportDuplicateWarning');
    const pending=f.context.showPreImportDuplicateWarning({name:'Fixture',avatarUrl:'https://example.invalid/avatar?x=1&y=2'},[],{replaceLabel:'Update Existing'});
    await new Promise(resolve=>setImmediate(resolve));
    assert.match(info.innerHTML,/x=1&amp;y=2/);
    assert.match(info.innerHTML,/referrerpolicy="no-referrer"/);
    assert.equal(parts.preImportReplaceLabel.textContent,'Update Existing');
    f.context.preImportResolveCallback();
    await pending;
});
