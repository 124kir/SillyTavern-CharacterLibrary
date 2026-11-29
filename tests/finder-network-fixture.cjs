const fs = require('node:fs');
require('./discovery-network-fixture.cjs');
const fixtureFetch = globalThis.fetch;
let botRetries = 0;
globalThis.fetch = async (input, options = {}) => {
    const { hostname, pathname } = new URL(input instanceof Request ? input.url : input);
    if (hostname === 'botbooru.com' && pathname === '/post/101' && botRetries++ === 0) {
        const headers = new Headers(options.headers);
        fs.appendFileSync(process.env.CL_DISCOVERY_UPSTREAM_LOG, JSON.stringify({
            host:hostname, pathname, query:'', at:Date.now(), status:429,
            leaked:['cookie','authorization','referer','x-csrf-token'].some(key => headers.has(key)),
        }) + '\n');
        return Response.json({ error:'Synthetic 429' }, { status:429, headers:{ 'Retry-After':'1' } });
    }
    return fixtureFetch(input, options);
};
