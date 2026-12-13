const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./harness.cjs');
function png(chunks) {
    const signature=Buffer.from([137,80,78,71,13,10,26,10]);
    const parts=[signature];
    for (const [key, value] of chunks) {
        const body=Buffer.concat([Buffer.from(key+'\0'),Buffer.from(value)]), head=Buffer.alloc(8);
        head.writeUInt32BE(body.length); head.write('tEXt',4); parts.push(head,body,Buffer.alloc(4));
    }
    const end=Buffer.alloc(12); end.write('IEND',4); parts.push(end);
    return Uint8Array.from(Buffer.concat(parts)).buffer;
}
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64');

test('quiet PNG reads prefer V3 like the host while old callers keep V2', () => {
    const logs=[]; const f=fixture({globals:{atob,escape,debugLog:(...args)=>logs.push(args)}});
    f.functions('app/library.js','extractCharacterDataFromPng');
    const parse=f.context.extractCharacterDataFromPng;
    const v2={spec:'v2',data:{name:'Synthetic V2'}}, v3={spec:'v3',data:{name:'Synthetic V3'}};
    assert.equal(parse(png([['chara',encode(v2)],['ccv3',encode(v3)]]),{quiet:true,preferV3:true}).data.name,'Synthetic V3');
    assert.equal(logs.length,0);
    assert.equal(parse(png([['chara',encode(v2)],['ccv3',encode(v3)]])).data.name,'Synthetic V2');
    logs.length=0;
    let issue;
    assert.equal(parse(png([['chara',encode(v2)],['ccv3','not-base64']]),{quiet:true,preferV3:true,onIssue:code=>issue=code}),null);
    assert.equal(issue,'invalid-metadata');
    assert.equal(parse(png([['chara','bad!'],['ccv3',encode(v3)]]),{quiet:true,preferV3:true}).data.name,'Synthetic V3');
    assert.equal(parse(png([['ccv3',encode(v3)]]),{quiet:true,preferV3:true}).data.name,'Synthetic V3');
    assert.equal(logs.length,0);
    issue = null; parse(Uint8Array.from([1,2,3]).buffer,{quiet:true,onIssue:code=>issue=code}); assert.equal(issue,'invalid-image');
});


test('quality mode detects an invalid metadata CRC without changing default parsing', () => {
    const crc32=require('node:zlib').crc32;
    const f=fixture({globals:{atob,escape,debugLog:()=>{},crc32}});
    f.functions('app/library.js','extractCharacterDataFromPng');
    const parse=f.context.extractCharacterDataFromPng;
    const buffer=Buffer.from(png([['chara',encode({data:{name:'Synthetic'}})]]));
    const length=buffer.readUInt32BE(8), crcOffset=8+8+length;
    buffer.writeUInt32BE(crc32(buffer.subarray(12,crcOffset)),crcOffset);
    const valid=Uint8Array.from(buffer).buffer;
    assert.equal(parse(valid,{quiet:true,preferV3:true,validateCrc:true}).data.name,'Synthetic');
    buffer[crcOffset] ^= 1; const broken=Uint8Array.from(buffer).buffer; let issue;
    assert.equal(parse(broken,{quiet:true,preferV3:true,validateCrc:true,onIssue:code=>issue=code}),null);
    assert.equal(issue,'invalid-metadata');
    assert.equal(parse(broken,{quiet:true}).data.name,'Synthetic');
});


test('uncompressed iTXt is read and compressed iTXt is unavailable', () => {
    const crc32=require('node:zlib').crc32;
    const f=fixture({globals:{atob,escape,debugLog:()=>{},crc32}}); f.functions('app/library.js','extractCharacterDataFromPng');
    const make=flag=>{const body=Buffer.concat([Buffer.from('chara\0'),Buffer.from([flag,0,0,0]),Buffer.from(encode({name:'Synthetic'}))]);const chunk=Buffer.alloc(12+body.length);chunk.writeUInt32BE(body.length);chunk.write('iTXt',4);body.copy(chunk,8);chunk.writeUInt32BE(crc32(chunk.subarray(4,8+body.length)),8+body.length);return Uint8Array.from(Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk,Buffer.from([0,0,0,0,73,69,78,68,0,0,0,0])])).buffer;};
    assert.equal(f.context.extractCharacterDataFromPng(make(0),{quiet:true,preferV3:true,validateCrc:true}).name,'Synthetic');
    let issue; assert.equal(f.context.extractCharacterDataFromPng(make(1),{quiet:true,preferV3:true,validateCrc:true,onIssue:x=>issue=x}),null); assert.equal(issue,'unsupported-metadata');
});
