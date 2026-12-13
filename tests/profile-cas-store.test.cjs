const {test} = require('node:test');
const assert = require('node:assert/strict');
const {fixture} = require('./harness.cjs');

test('CAS retries conflicts against a fresh document rather than overwriting another session', async()=>{
 let disk=JSON.stringify({version:1,collections:[]}), writes=0;
 const api={async apiRequest(_url,_method,body){writes++;if(writes===1){disk=JSON.stringify({version:1,collections:[{id:'other'}]});return {ok:false,status:409};} assert.equal(body.expected,disk);disk=body.data;return {ok:true}}};
 const fetchFile=async()=>({ok:true,status:200,text:async()=>disk});
 const {createSafeProfileFile}=await fixture().load('modules/profile-cas-store.js');
 const file=createSafeProfileFile(api,{name:'synthetic.json',label:'collections',empty:()=>({version:1,collections:[]}),validate:x=>x,fetchFile});
 await file.change(doc=>doc.collections.push({id:'mine'}));
 assert.deepEqual(JSON.parse(disk).collections.map(x=>x.id),['other','mine']);assert.equal(writes,2);
});

test('missing safe helper fails closed without a fallback write',async()=>{
 let calls=0;
 const api={async apiRequest(){calls++;return {ok:false,status:404}}};
 const {createSafeProfileFile}=await fixture().load('modules/profile-cas-store.js');
 const file=createSafeProfileFile(api,{name:'synthetic.json',label:'collections',empty:()=>({version:1,collections:[]}),validate:x=>x,fetchFile:async()=>({ok:false,status:404})});
 await assert.rejects(file.change(doc=>doc.collections.push('one')),/cl-helper 1\.12\.4/);assert.equal(calls,1);
});
