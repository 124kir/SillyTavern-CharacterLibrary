'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createWorkspace, checkSpace } = require('./test-workspace.cjs');

test('removes only this run, preserves reports and does not follow junctions', () => {
    const base = fs.mkdtempSync(path.join(process.env.CL_TEST_TMP || os.tmpdir(), 'workspace-check-'));
    const other = path.join(base, 'other'); fs.mkdirSync(other); fs.writeFileSync(path.join(other,'keep'), 'safe');
    const a = createWorkspace('test', base), b = createWorkspace('test', base);
    fs.mkdirSync(path.join(a.data,'nested')); fs.writeFileSync(path.join(a.data,'nested','server.log'), 'diagnostic');
    fs.writeFileSync(path.join(a.data,'100.json'), 'result');
    fs.symlinkSync(other, path.join(a.data,'external'), process.platform === 'win32' ? 'junction' : 'dir');
    a.finish();
    assert.equal(fs.existsSync(a.data), false); assert.equal(fs.readFileSync(path.join(other,'keep'),'utf8'), 'safe');
    assert.equal(fs.readFileSync(path.join(a.reports,'nested','server.log'),'utf8'), 'diagnostic');
    assert.equal(fs.readFileSync(path.join(a.reports,'100.json'),'utf8'), 'result');
    assert.equal(fs.existsSync(b.data), true); b.finish();
    fs.rmSync(base,{recursive:true});
});
test('refuses deletion when ownership marker is modified', () => {
    const base = fs.mkdtempSync(path.join(process.env.CL_TEST_TMP || os.tmpdir(), 'workspace-check-'));
    const w = createWorkspace('test',base);
    fs.writeFileSync(path.join(w.container,'.cl-owned-run.json'), JSON.stringify({id:'different'}));
    assert.throws(() => w.finish(), /ownership changed/); assert.equal(fs.existsSync(w.data),true);
    fs.rmSync(base,{recursive:true});
});
test('space check rejects unreasonable allocation', () => {
    assert.throws(() => checkSpace(process.env.CL_TEST_TMP || os.tmpdir(), Number.MAX_SAFE_INTEGER), /Insufficient/);
});
test('abruptly interrupted run is retained rather than deleting another run', () => {
    const base = fs.mkdtempSync(path.join(process.env.CL_TEST_TMP || os.tmpdir(), 'workspace-check-'));
    const helper = path.resolve(__dirname,'test-workspace.cjs');
    const script = `const w=require(${JSON.stringify(helper)}).createWorkspace('crash',${JSON.stringify(base)}); require('node:fs').writeFileSync(require('node:path').join(w.data,'evidence'),'keep'); process.exit(7)`;
    assert.equal(spawnSync(process.execPath,['-e',script]).status, 7);
    const runs=fs.readdirSync(base); assert.equal(runs.length,1);
    assert.equal(fs.readFileSync(path.join(base,runs[0],'data','evidence'),'utf8'),'keep');
    fs.rmSync(base,{recursive:true});
});

test('warns about a marked dead run but never removes it', () => {
    const base = fs.mkdtempSync(path.join(process.env.CL_TEST_TMP || os.tmpdir(), 'workspace-check-'));
    const old = path.join(base, 'not-a-prefix'); fs.mkdirSync(old);
    fs.writeFileSync(path.join(old, '.cl-owned-run.json'), JSON.stringify({version:1,pid:2147483647}));
    const helper = path.resolve(__dirname, 'test-workspace.cjs');
    const script = `const w=require(${JSON.stringify(helper)}).createWorkspace('test',${JSON.stringify(base)}); w.finish()`;
    const result = spawnSync(process.execPath,['-e',script],{encoding:'utf8'});
    assert.equal(result.status, 0); assert.match(result.stderr, /Possibly interrupted/);
    assert.equal(fs.existsSync(old), true); fs.rmSync(base,{recursive:true});
});
