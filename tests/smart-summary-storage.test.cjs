const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { mkdtempSync, mkdirSync, readFileSync, realpathSync } = require('node:fs');
const { createWorkspace } = require('./test-workspace.cjs');
const workspace = createWorkspace('summary-storage');
after(() => workspace.finish());
const { join } = require('node:path');
const { createHash } = require('node:crypto');

test('summary storage is isolated by profile and rejects stale or unsafe writes', async () => {
    const routes = new Map(), router = {};
    for (const method of ['get','post','patch','delete']) router[method] = (paths, handler) => [paths].flat().forEach(path => routes.set(method + ' ' + path, handler));
    await (await import('../extras/cl-helper/index.js')).init(router);
    const mkprofile = () => { const root = mkdtempSync(join(workspace.data,'cl-summary-')); const files = join(root,'user','files'); mkdirSync(files,{recursive:true}); return {root,files}; };
    const a=mkprofile(), b=mkprofile();
    const name='_cl_summary_' + 'a'.repeat(64) + '.json';
    const one=JSON.stringify({version:1,records:[{id:'synthetic.png',passport:{summary:'one'}}]});
    const two=JSON.stringify({version:1,records:[{id:'synthetic.png',passport:{summary:'two'}}]});
    async function send(dirs, overrides={}) {
        const res=Object.assign(new EventEmitter(),{code:200,status(code){this.code=code;return this;},json(body){this.body=body;return this;},sendStatus(code){this.code=code;return this;}});
        const scope=createHash('sha256').update(realpathSync.native(dirs.root)).digest('hex');
        await routes.get('post /library-storage-cas')({body:{name,expected:null,data:one,scope,...overrides},user:{directories:dirs}},res);
        return res.code;
    }
    assert.equal(await send(a),200);
    assert.equal(await send(b,{data:two}),200);
    assert.equal(await send(a,{data:two}),409);
    assert.equal(await send(a,{name:'../_cl_summary_'+ 'a'.repeat(64)+'.json'}),400);
    assert.equal(await send(a,{name:'_cl_summary_bad.json'}),400);
    assert.equal(await send(a,{scope:createHash('sha256').update(realpathSync.native(b.root)).digest('hex')}),409);
    assert.equal(readFileSync(join(a.files,name),'utf8'),one);
    assert.equal(readFileSync(join(b.files,name),'utf8'),two);
});
