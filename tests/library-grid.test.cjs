const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { fixture, source } = require('./harness.cjs');

const cards = [
    { avatar: 'a.png', name: 'Amber', _lowerName: 'amber', _lowerCreator: 'лис', _lowerListingName: 'fox',
        _tagsLower: 'sea night', tags: ['Sea', 'Night'], _lowerNotes: 'harbor', _lowerTagline: 'sail',
        _dateAdded: 2, _createDate: 3, date_last_chat: 0, _tokenEstimate: 30,
        data: { character_version: 'V1', extensions: { gallery_id: 'ISLAND', version_uid: 'ABC', fav: 'true' } } },
    { avatar: 'b.png', name: 'Birch', _lowerName: 'birch', _lowerCreator: 'лис', _tagsLower: 'sea',
        data: { tags: ['Sea'] }, _dateAdded: 3, _createDate: 1, date_last_chat: null },
    { avatar: 'c.png', name: 'Cedar', _lowerName: 'cedar', _lowerCreator: 'owl', _tagsLower: 'night',
        tags: ['Night'], _dateAdded: 1, _createDate: 2, date_last_chat: 1, _tokenEstimate: 0 },
];

function grid() {
    const controls = { searchInput: { value: '' }, sortSelect: { value: 'name_asc' } };
    for (const id of ['Name', 'ListingName', 'Tags', 'Author', 'Notes', 'Tagline']) {
        controls['search' + id] = { checked: true };
    }
    const settings = { randomSortSeed: 42, groupFavoritesFirst: false };
    const renders = [];
    let reranks = 0;
    const { context, functions } = fixture({ globals: {
        document: { getElementById: id => controls[id] },
        allCharacters: structuredClone(cards), currentCharacters: [], smartSearchRanks: null,
        activePlaylistFilter: null, activeCollectionFilter: null, showFavoritesOnly: false,
        activeTagFilters: new Map(), tagIncludeMode: 'any', tagExcludeMode: 'any', charAdvFilterRules: [],
        getSetting: key => settings[key], updateMobileFilterIndicator() {},
        renderGrid: (rows, options) => renders.push({ rows, options }),
        rerankSmartSearch: () => reranks++,
    } });
    context.window = context;
    vm.runInContext(source('app/library-grid.js'), context);
    functions('app/library.js', 'getGridSearchFields', 'getTags', 'isCharacterFavorite', 'makeCharSortComparator', 'performSearch');
    function search(query = '', options) {
        controls.searchInput.value = query;
        context.performSearch(options);
        return Array.from(context.currentCharacters, row => row.avatar);
    }
    return { context, controls, search, settings, renders, reranks: () => reranks };
}

test('query prefixes combine with enabled fields and keep the last value of each kind', () => {
    const { search, controls } = grid();
    assert.deepEqual(search('creator:owl CREATOR:ЛИ version:v gallery:land uid:ab fav:yes AmB'), ['a.png']);
    assert.deepEqual(search('version:none gallery:EMPTY uid:none favorite:false'), ['b.png', 'c.png']);
    assert.deepEqual(search('fav:true fav:other creator:лис'), ['a.png', 'b.png']);
    assert.deepEqual(search('unknown:value'), []);
    for (const [field, term] of Object.entries({ Name:'Amber', ListingName:'fox', Tags:'sea night',
        Author:'лис', Notes:'harbor', Tagline:'sail' })) {
        assert.equal(search(term)[0], 'a.png');
        controls['search' + field].checked = false;
        assert.deepEqual(search(term), []);
    }
});

test('link prefixes use the registered provider and preserve positive and negative matches', () => {
    const { context, search } = grid();
    const prefixes = {
        chub: 'chub', janitorai: 'janitorai', jai: 'janitorai', janny: 'jannyai', charactertavern: 'chartavern',
        ct: 'chartavern', pygmalion: 'pygmalion', wyvern: 'wyvern', datacat: 'datacat', dc: 'datacat',
        saucepan: 'saucepan', botbooru: 'botbooru', bb: 'botbooru', spicychat: 'spicychat',
    };
    for (const [prefix, provider] of Object.entries(prefixes)) {
        let lookups = 0;
        context.ProviderRegistry = {
            getProvider(id) {
                lookups++;
                assert.equal(id, provider);
                return { getLinkInfo: c => c.avatar === 'b.png' };
            },
            getLinkInfo: c => c.avatar !== 'a.png',
        };
        assert.deepEqual(search('linked:no ' + prefix + ':linked'), ['b.png'], prefix);
        assert.deepEqual(search(prefix + ':no'), ['a.png', 'c.png'], prefix);
        assert.equal(lookups, 2, 'one provider lookup per search');
    }
    assert.deepEqual(search('ct:yes linked:true'), ['b.png', 'c.png']);
    context.ProviderRegistry = undefined;
    assert.deepEqual(search('ct:yes'), []);
    assert.deepEqual(search('linked:no'), ['a.png', 'b.png', 'c.png']);
});

test('toolbar, advanced, collection and mutable playlist filters intersect', () => {
    const { context, search } = grid();
    context.playlistsGetForChar = avatar => avatar === 'c.png' ? [] : [{ name: 'Summer' }];
    assert.deepEqual(search('playlist:none'), ['c.png']);
    assert.deepEqual(search('playlist:any'), ['a.png', 'b.png']);
    context.activePlaylistFilter = 'list';
    let members = ['a.png', 'c.png'];
    context.playlistsGetAvatarSet = () => new Set(members);
    assert.deepEqual(search('playlist:UMM'), ['a.png']);
    members = ['b.png', 'c.png'];
    assert.deepEqual(search('playlist:yes'), ['b.png']);
    context.activeCollectionFilter = c => c.avatar !== 'b.png';
    assert.deepEqual(search(), ['c.png']);
    context.charAdvFilterRules = [{}];
    context.evaluateAdvancedFilters = c => c.avatar !== 'c.png';
    assert.deepEqual(search(), []);
    context.activePlaylistFilter = null;
    context.activeCollectionFilter = null;
    context.showFavoritesOnly = true;
    assert.deepEqual(search(), ['a.png']);
});

test('include and exclude tag modes handle all, any and nested card tags', () => {
    const { context, search } = grid();
    context.activeTagFilters = new Map([['Sea', 'include'], ['Night', 'include']]);
    assert.deepEqual(search(), ['a.png', 'b.png', 'c.png']);
    context.tagIncludeMode = 'all';
    assert.deepEqual(search(), ['a.png']);
    context.activeTagFilters.set('Night', 'exclude');
    assert.deepEqual(search(), ['b.png']);
    context.activeTagFilters.set('Sea', 'exclude');
    assert.deepEqual(search(), []);
    context.tagExcludeMode = 'all';
    assert.deepEqual(search(), ['b.png', 'c.png']);
});

test('Smart Search collects eligible avatars without rendering or reusing its previous ranks', () => {
    const { context, controls, search, settings, renders, reranks } = grid();
    context.smartSearchRanks = new Map([['c.png', { rank: 1 }], ['a.png', { rank: 2 }]]);
    controls.sortSelect.value = 'relevance';
    settings.groupFavoritesFirst = true;
    assert.deepEqual(search('', { fromSmart: true, reuseVisible: true }), ['c.png', 'a.png']);
    assert.equal(renders[0].rows, context.currentCharacters);
    assert.equal(renders[0].options.reuseVisible, true);
    assert.equal(reranks(), 0);
    context.allCharacters.push({ avatar: 'd.png', date_last_chat: Date.now() });
    const allowed = usage => Array.from(context.performSearch({ collectSmart: true, usage }));
    assert.deepEqual(allowed(''), ['a.png', 'b.png', 'c.png', 'd.png']);
    assert.deepEqual(allowed('unused'), ['a.png']);
    assert.deepEqual(allowed('used'), ['c.png', 'd.png']);
    assert.deepEqual(allowed('month'), ['d.png']);
    assert.equal(renders.length, 1);
    assert.equal(reranks(), 0);
    search();
    assert.equal(reranks(), 1);
});

test('sorting preserves source order, puts unknown token counts last and keeps shuffle stable', () => {
    const { context, controls, settings, search } = grid();
    for (const [sort, expected] of Object.entries({
        name_asc: 'abc', name_desc: 'cba', date_new: 'bac', date_old: 'cab', created_new: 'acb',
        created_old: 'bca', tokens_high: 'acb', tokens_low: 'cab',
    })) {
        controls.sortSelect.value = sort;
        assert.deepEqual(search(), Array.from(expected, id => id + '.png'), sort);
    }
    settings.groupFavoritesFirst = true;
    assert.deepEqual(search(), ['a.png', 'c.png', 'b.png']);
    settings.groupFavoritesFirst = false;
    controls.sortSelect.value = 'random';
    const shuffled = search();
    assert.deepEqual(search('creator:лис'), shuffled.filter(id => id !== 'c.png'));
    assert.deepEqual(search(), shuffled);
    settings.randomSortSeed = 3;
    assert.deepEqual(search(), ['b.png', 'c.png', 'a.png']);
    settings.randomSortSeed = 42;
    assert.deepEqual(search(), shuffled);
    assert.deepEqual(context.allCharacters, cards);
});
