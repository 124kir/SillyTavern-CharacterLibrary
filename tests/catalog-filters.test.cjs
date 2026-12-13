const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');
const { fixture, source } = require('./harness.cjs');
const files = [
    ['chartavern', {path:'maker/other',name:'Same name',author:'maker'}, 'maker/other'],
    ['chub', {fullPath:'maker/other',name:'Same name'}, 'maker/other'],
    ['datacat', {id:'other',name:'Same name',creator_name:'maker'}, 'janitor:other'],
    ['janitorai', {id:'other',name:'Same name',creator_name:'maker'}, 'other'],
    ['janny', {id:'other',name:'Same name',creatorUsername:'maker'}, 'other'],
    ['pygmalion', {id:'other',name:'Same name',owner:{username:'maker'}}, 'other'],
    ['saucepan', {id:'other',name:'Same name',creator_name:'maker'}, 'other'],
    ['wyvern', {id:'other',name:'Same name',creator:{username:'maker'}}, 'other'],
];
for (const [provider, hit, key] of files) {
    test(provider + ': a same-name card from the same author does not count as owned', () => {
        const ids = new Set();
        const view = {_lookup:{ byNameAndCreator:new Set(['same name|maker']), byProviderId:ids }, isCharPossibleMatch:() => true};
        const f = fixture({globals:{view,getCtCharName:c=>c.name,getWyvernCharName:c=>c.name}});
        const requested = ['isCharInLocalLibrary','isCharPossibleMatchObj'];
        if (['saucepan','datacat'].includes(provider)) requested.push('getCharId','getCreatorName');
        if (provider === 'datacat') requested.push('getSourceKind');
        f.functions('modules/providers/' + provider + '/' + provider + '-browse.js', ...requested);
        assert.equal(f.context.isCharInLocalLibrary(hit),false);
        assert.equal(f.context.isCharPossibleMatchObj(hit),true);
        ids.add(key);
        assert.equal(f.context.isCharInLocalLibrary(hit),true);
        assert.equal(f.context.isCharPossibleMatchObj(hit),false);
    });
}

test('Wyvern following hides mature cards when SFW is enabled', () => {
    const grid = {innerHTML:''};
    const cards = [{id:'safe',rating:'none'}, {id:'mature',rating:'explicit'}];
    const f = fixture({globals:{
        document:{getElementById:() => grid}, wyvernFollowingCharacters:cards, wyvernNsfwEnabled:false,
        wyvernFilterHideOwned:false, wyvernFilterHidePossible:false, wyvernFilterHasLorebook:false,
        wyvernFilterHasAltGreetings:false, getProviderExcludeTags:() => [],
        sortWyvernFollowingCharacters:x => x, createWyvernCard:c => '<article>' + c.id + '</article>',
        wyvernBrowseView:{observeImages() {}},
    }});
    f.functions('modules/providers/wyvern/wyvern-browse.js','renderWyvernFollowing');
    f.context.renderWyvernFollowing();
    assert.equal(grid.innerHTML,'<article>safe</article>');
    f.context.wyvernNsfwEnabled = true;
    f.context.renderWyvernFollowing();
    assert.equal(grid.innerHTML,'<article>safe</article><article>mature</article>');
});

test('DataCat hides its tag picker in Following, where its tag ID filter does not apply', () => {
    const button = {style:{}}, closed = [];
    const elements = {datacatTagsBtn:button,datacatTagsDropdown:{classList:{add:name=>closed.push(name)}}};
    const f = fixture({globals:{
        document:{getElementById:id=>elements[id]},datacatSortMode:'recent',datacatViewMode:'following',
        isHampterSortMode:()=>false,
    }});
    f.functions('modules/providers/datacat/datacat-browse.js','updateTagsVisibility');
    f.context.updateTagsVisibility();
    assert.equal(button.style.display,'none');
    assert.deepEqual(closed,['hidden']);
    f.context.datacatViewMode = 'browse';
    f.context.updateTagsVisibility();
    assert.equal(button.style.display,'');
});
const chubFile = 'modules/providers/chub/chub-browse.js';
const wyvernFile = 'modules/providers/wyvern/wyvern-browse.js';

test('Chub Top Rated requests the rating metric for both preset periods', () => {
    const f = fixture();
    const code = source(chubFile);
    const start = code.indexOf('const CHUB_DISCOVERY_PRESETS =');
    const end = code.indexOf('\n};', start) + 3;
    vm.runInContext(code.slice(start, end), f.context);
    assert.deepEqual(vm.runInContext('JSON.stringify([CHUB_DISCOVERY_PRESETS.rated_week, CHUB_DISCOVERY_PRESETS.rated_all])',f.context),
        JSON.stringify([{sort:'rating',days:7},{sort:'rating',days:0}]));
});

test('Chub Following reorders the visible top list when a later page has a higher rating', () => {
    const cards = [{fullPath:'maker/mid', rating:3}, {fullPath:'maker/top',rating:5}];
    const grid = {
        innerHTML:'<article>maker/mid</article>', children:[{}],
        querySelectorAll:() => [{dataset:{fullPath:'maker/mid'}}],
        insertAdjacentHTML(_position, html) { this.innerHTML += html; },
    };
    const f = fixture({globals:{
        document:{getElementById:() => grid}, chubTimelineCharacters:cards, chubTimelineSort:'rating',
        chubTimelineRenderToken:0, chubTimelineLookup:new Map(), chubTagFilters:new Map(),
        chubFilterImages:false, chubFilterLore:false, chubFilterGreetings:false, chubFilterHideOwned:false,
        chubFilterHidePossible:false, chubFilterFavorites:false,
        getProviderExcludeTags:() => [], buildChubLookup() {}, getChubFullPath:card => card.fullPath,
        createChubCard:card => '<article>' + card.fullPath + '</article>',
        chubBrowseView:{observeImages() {}, disconnectImageObserver() {}},
    }});
    f.functions(chubFile,'sortTimelineCharacters','renderChubTimeline');
    f.context.renderChubTimeline(true);
    assert.equal(grid.innerHTML,'<article>maker/top</article><article>maker/mid</article>');
});

test('Wyvern sends the selected top sort together with a search query', () => {
    const text = source(wyvernFile);
    const start = text.indexOf("        const params = new URLSearchParams();", text.indexOf('async function loadWyvernCharacters('));
    const end = text.indexOf('        debugLog(\'[Wyvern] Loading characters:', start);
    const f = fixture({globals:{
        wyvernCurrentPage:2, wyvernTagFilters:new Map(), wyvernCurrentSearch:'fixture',
        wyvernCurrentSort:'votes', wyvernNsfwEnabled:false, wyvernToken:null,
    }});
    const url = vm.runInContext('(() => {\n' + text.slice(start,end) + '\nreturn params.toString();})()', f.context);
    const params = new URLSearchParams(url);
    assert.equal(params.get('q'),'fixture');
    assert.equal(params.get('page'),'2');
    assert.equal(params.get('sort'),'votes');
    assert.equal(params.get('order'),'DESC');
});

test('DataCat discloses the sort the filtered catalog can actually use', () => {
    let hidden;
    const notice = { classList: { toggle(_class, value) { hidden = value; } } };
    const f = fixture({ globals: {
        document: { getElementById: () => notice },
        datacatSortMode: 'score_week', datacatBrowseMode: 'catalog',
        datacatActiveTagIds: new Set(), datacatSearchQuery: 'fixture',
        clLocaleText: key => key,
    } });
    f.functions('modules/providers/datacat/datacat-browse.js',
        'isJannySortMode', 'isHampterSortMode', 'parseSortMode', 'updateDatacatSortNotice');
    f.context.updateDatacatSortNotice();
    assert.equal(notice.textContent, 'ui.datacat-sort-score-no-period');
    assert.equal(hidden, false);

    f.context.datacatSortMode = 'chat_count_24h';
    f.context.updateDatacatSortNotice();
    assert.equal(notice.textContent, 'ui.datacat-sort-newest-with-filters');

    f.context.datacatSearchQuery = '';
    f.context.updateDatacatSortNotice();
    assert.equal(notice.textContent, '');
    assert.equal(hidden, true);
});


test('Character Tavern sends Best for its two former aliases and keeps explicit sorts', async () => {
    const calls = [];
    const f = fixture({ stubs: {
        'modules/providers/provider-utils.js': {
            supportsDiscoveryProxy: async () => false,
            providerStatusCode: () => { throw new Error('Unexpected status failure'); },
            slugify: undefined, stripHtml: undefined, formatNumber: undefined,
            fetchWithProxy: async url => { calls.push(new URL(url)); },
            readJsonClassified: async () => ({ nodes: [{ data: [{ searchResults: 1 }, { hits: 2 }, []] }] }),
        },
    } });
    const { CT_SORT_OPTIONS, searchCards } = await f.load('modules/providers/chartavern/chartavern-api.js');
    assert.deepEqual(Object.keys(CT_SORT_OPTIONS), ['best', 'newest', 'most_likes']);

    for (const sort of ['trending', 'most_popular', 'oldest', 'newest', 'most_likes']) {
        await searchCards({ sort, query: 'fixture', page: 2 });
    }

    assert.deepEqual(calls.map(url => url.searchParams.get('sort')), ['best', 'best', 'best', 'newest', 'most_likes']);
    assert.ok(calls.every(url => url.searchParams.get('query') === 'fixture' && url.searchParams.get('page') === '2'));
});

test('Chub keeps the seven-day rating preset in text searches', () => {
    const code = source(chubFile);
    const presets = code.slice(code.indexOf('const CHUB_DISCOVERY_PRESETS ='), code.indexOf('\n};', code.indexOf('const CHUB_DISCOVERY_PRESETS =')) + 3);
    const loadStart = code.indexOf('async function loadChubCharacters(');
    const queryStart = code.indexOf('        const params = new URLSearchParams();', loadStart);
    const queryEnd = code.indexOf('        // Add additional filters', queryStart);
    const f = fixture({ globals: {
        chubDiscoveryPreset: 'rated_week', chubCurrentSearch: 'fixture', chubCurrentPage: 2,
        chubNsfwEnabled: false, chubExcludeForks: true, chubAuthorFilter: null,
    } });
    vm.runInContext(presets, f.context);
    f.functions(chubFile, 'chubPresetDayLimit', 'chubAiRatingSupported');
    const build = () => new URLSearchParams(vm.runInContext('(() => {\n' + code.slice(queryStart, queryEnd) + '\nreturn params.toString();})()', f.context));
    const weekly = build();
    assert.equal(weekly.get('sort'), 'rating');
    assert.equal(weekly.get('max_days_ago'), '7');
    assert.equal(weekly.get('search'), 'fixture');
    assert.equal(weekly.get('page'), '2');
    assert.equal(f.context.chubAiRatingSupported(), false);

    f.context.chubDiscoveryPreset = 'rated_all';
    assert.equal(build().get('max_days_ago'), null);

    f.context.chubDiscoveryPreset = 'popular_week';
    assert.equal(build().get('max_days_ago'), null);
    assert.equal(f.context.chubAiRatingSupported(), true);
});
