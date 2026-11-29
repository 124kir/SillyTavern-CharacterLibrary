const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./harness.cjs');

async function setup(initial = null) {
    let disk = initial, writes = 0, failRead = false, failWrite = false;
    let chain = Promise.resolve();
    const locks = { request(_name, fn) { const result = chain.then(fn); chain = result.catch(() => {}); return result; } };
    const api = { utf8ToBase64: x => x, async apiRequest(_url, _method, body) { writes++; if (failWrite) return { ok:false, status:503 }; if (body.expected !== disk) return {ok:false,status:409}; disk=body.data; return {ok:true}; } };
    const fetch = async () => failRead ? {ok:false,status:503} : disk === null ? {ok:false,status:404} : {ok:true,status:200,text:async()=>disk};
    const f = fixture({ real:['modules/profile-cas-store.js'], stubs: {'modules/core-api.js': {default: api}}, globals: {fetch, navigator:{locks}, window:{dispatchEvent(){}}, Event: class Event {}} });
    const mod = await f.load('modules/saved-for-later.js');
    return { mod, disk:()=>disk, writes:()=>writes, failRead:x=>failRead=x, failWrite:x=>failWrite=x };
}

test('saved items persist only canonical public metadata and use provider plus id', async () => {
    const f=await setup();
    await f.mod.toggleBookmark({provider:'spicychat',id:'spicy0001',name:'Sample',author:'Author',token:'secret',definition:'private'});
    await f.mod.toggleBookmark({provider:'botbooru',id:'123',name:'Other',author:'Author'});
    const data=JSON.parse(f.disk());
    assert.equal(data.bookmarks.length,2);
    assert.deepEqual(Object.keys(data.bookmarks[0]).sort(),['addedAt','author','id','name','provider','url']);
    assert.equal(data.bookmarks[0].url,'https://spicychat.ai/chatbot/spicy0001');
    const reopened=await setup(f.disk());
    assert.equal((await reopened.mod.loadBookmarks()).length,2);
    await reopened.mod.toggleBookmark({provider:'spicychat',id:'spicy0001'});
    assert.equal((await reopened.mod.loadBookmarks()).length,1);
});

test('invalid identifiers, unreadable data and write failures cannot erase stored bookmarks', async () => {
    const f=await setup('{bad json');
    await assert.rejects(f.mod.toggleBookmark({provider:'botbooru',id:'12',name:'x'}));
    assert.equal(f.writes(),0);
    f.failRead(true);
    await assert.rejects(f.mod.toggleBookmark({provider:'botbooru',id:'12',name:'x'}));
    assert.equal(f.writes(),0);
    const g=await setup(); g.failWrite(true);
    await assert.rejects(g.mod.toggleBookmark({provider:'botbooru',id:'12',name:'x'}));
    assert.equal(g.disk(),null);
    assert.throws(()=>g.mod.makeBookmark('spicychat','foo?token=secret','x','y'));
    assert.throws(()=>g.mod.makeBookmark('chartavern','a/b?token=secret','x','y'));
    const unicode=g.mod.makeBookmark('chartavern','author/%D0%B3%D0%B5%D1%80%D0%BE%D0%B9','x','y');
    assert.equal(unicode.id,'author/герой');
    assert.equal(unicode.url,'https://character-tavern.com/character/author/%D0%B3%D0%B5%D1%80%D0%BE%D0%B9');
    assert.throws(()=>g.mod.makeBookmark('chartavern','author/%2fhidden','x','y'));
});
