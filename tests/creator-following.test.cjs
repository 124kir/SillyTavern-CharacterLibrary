const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');
const { fixture, source } = require('./harness.cjs');

const datacatFile = 'modules/providers/datacat/datacat-browse.js';
const sauceFile = 'modules/providers/saucepan/saucepan-browse.js';

function feed(saved, disabled = []) {
    const calls = [], errors = [], toasts = [];
    const elements = { datacatFollowingGrid:{isConnected:true}, datacatFollowingLoadMoreBtn:{} };
    const f = fixture({ globals:{
        document:{getElementById:id => elements[id]},
        getSetting:key => key === 'disabledProviders' ? disabled : saved,
        console,
        fetchSaucepanCompanionsOfUser:async name => {
            calls.push(['saucepan', name]);
            return { characters:[{ id:'0', primary_content_source_kind:'saucepan' }] };
        },
        fetchDatacatCreatorCharacters:async (id, args) => {
            calls.push(['datacat', id, args.offset, args.limit, args.sortBy]);
            if (id === 'broken') throw new Error('Synthetic source unavailable');
            const length = Math.min(args.limit, 22 - args.offset);
            return { total:22, list:Array.from({length}, (_, index) => ({ id:String(args.offset + index) })) };
        },
        renderSkeletonGrid() {}, renderFollowingEmpty(reason) { errors.push(reason); },
        renderBrowseError(_grid, payload) { errors.push(payload.error.message); },
        showToast(key) { toasts.push(key); }, clLocaleText:key => key,
        datacatBrowseView:{followingOnly:true, updateLoadMoreVisibility() {}},
        getCharId:card => card.id,
        renderFollowing() {},
    } });
    const text = source(datacatFile);
    vm.runInContext(text.slice(text.indexOf('// Following state'), text.indexOf('let view;')), f.context);
    f.functions(datacatFile, 'loadFollowedCreators', 'getSourceKind', 'loadFollowingCharacters', 'loadMoreFollowingCharacters');
    return { f, calls, errors, toasts, snapshot:() => vm.runInContext('JSON.stringify(datacatFollowingCharacters.map(card => [card.id,card._followedCreatorSource]))', f.context) };
}

test('following loads one page per DataCat author, preserves same IDs on different sites and retains partial results', async () => {
    const { f, calls, errors, toasts, snapshot } = feed([
        {id:'local',name:'DataCat author'}, {id:'sauce',name:'Saucepan author',source:'saucepan'},
        {id:'broken',name:'Unavailable'},
    ]);
    await f.context.loadFollowingCharacters();
    assert.deepEqual(calls, [
        ['datacat','local',0,20,'newest'], ['saucepan','Saucepan author'], ['datacat','broken',0,20,'newest'],
    ]);
    assert.deepEqual(JSON.parse(snapshot()).filter(([id]) => id === '0'), [['0','datacat'],['0','saucepan']]);
    assert.deepEqual(toasts, ['ui.following-partial']);
    await f.context.loadMoreFollowingCharacters();
    assert.deepEqual(calls.at(-1), ['datacat','local',20,20,'newest']);
    assert.equal(JSON.parse(snapshot()).length, 23);
    assert.deepEqual(errors, []);
});

test('common feed honors disabled DataCat while Saucepan still loads', async () => {
    const { f, calls, snapshot } = feed([
        {id:'local',name:'DataCat author'}, {id:'sauce',name:'Saucepan author',source:'saucepan'},
    ], ['datacat']);
    await f.context.loadFollowingCharacters();
    assert.deepEqual(calls, [['saucepan','Saucepan author']]);
    assert.deepEqual(JSON.parse(snapshot()), [['0','saucepan']]);
});

test('Saucepan author button reads and changes the existing subscription using the author ID', () => {
    let subscribed = false;
    const icon = {}, label = { dataset:{} };
    const button = {
        classList:{toggle() {}}, setAttribute(key, value) { this[key] = value; },
        querySelector(selector) { return selector === 'i' ? icon : label; },
    };
    const calls = [];
    const browseView = {
        getSaucepanSubscription:() => subscribed,
        toggleSaucepanSubscription(handle, id) { calls.push([handle,id]); subscribed = !subscribed; },
    };
    const f = fixture({ globals:{
        document:{getElementById:() => button},
        window:{ProviderRegistry:{getProvider:() => ({browseView})}},
        saucepanCreatorHandle:'fixture-author', _saucepanCreatorFullList:[{creator_id:'creator-id'}],
        clLocaleText:key => key,
    } });
    f.functions(sauceFile, 'updateCreatorFollowButton');
    f.context.updateCreatorFollowButton();
    assert.equal(button['aria-pressed'], 'false');
    button.onclick();
    assert.deepEqual(calls, [['fixture-author','creator-id']]);
    assert.equal(button['aria-pressed'], 'true');
    assert.equal(label.textContent,'ui.following');
});
