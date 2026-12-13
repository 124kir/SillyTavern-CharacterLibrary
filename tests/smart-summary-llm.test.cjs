const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { fixture } = require('./harness.cjs');

function client(response) {
    const f = fixture({globals:{apiRequest:async () => response, debugLog(){}, resolveProxyForProfile:async()=>({}), extractLlmContent:data=>data.choices[0].message.content, isLlmAuthError:()=>false}});
    vm.runInContext("const LLM_GENERATE_ENDPOINTS = ['/backends/chat-completions/generate'];", f.context);
    f.functions('app/library.js','callLLM');
    return f.context.callLLM;
}
test('LLM preserves 429 status and Retry-After for callers', async () => {
    const call = client(new Response('limited',{status:429,headers:{'Retry-After':'12'}}));
    await assert.rejects(call([{role:'user',content:'synthetic'}],{activeSource:'openrouter',resolvedProxy:{}}), error => error.status === 429 && error.retryAfter === '12');
});
test('LLM returns ordinary content and exposes provider usage without changing the existing contract', async () => {
    const call = client(Response.json({choices:[{message:{content:'ok'}}],usage:{prompt_tokens:120,completion_tokens:30,completion_tokens_details:{reasoning_tokens:5},cost:0.001}}));
    let usage;
    const text = await call([{role:'user',content:'synthetic'}],{activeSource:'openrouter',resolvedProxy:{},onUsage:value=>usage=value});
    assert.equal(text,'ok');
    assert.equal(usage.prompt_tokens,120);
    assert.equal(usage.completion_tokens_details.reasoning_tokens,5);
    assert.equal(usage.cost,0.001);
});

test('bulk Summary recognizes a masked provider 429 and retains error-envelope usage', async () => {
    const call = client(Response.json({error:{message:'Too Many Requests'},usage:{cost:0.11}},{headers:{'Retry-After':'42'}}));
    let usage;
    await assert.rejects(call([{role:'user',content:'synthetic'}],{
        activeSource:'openrouter',resolvedProxy:{},preserveProviderFailure:true,onUsage:result=>usage=result,
    }), error=>error.status===429 && error.retryAfter==='42');
    assert.equal(usage.cost,0.11);
});

test('bulk Summary keeps a masked provider error without reliable status uncertain', async () => {
    const call = client(Response.json({error:{message:'Unspecified provider error'}}));
    await assert.rejects(call([{role:'user',content:'synthetic'}],{
        activeSource:'openrouter',resolvedProxy:{},preserveProviderFailure:true,
    }), error=>error.status===undefined && /provider error/.test(error.message));
});
