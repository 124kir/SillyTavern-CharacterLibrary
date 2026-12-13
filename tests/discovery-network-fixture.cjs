const fs = require('node:fs');
const path = require('node:path');
const log = process.env.CL_DISCOVERY_UPSTREAM_LOG;
const png = fs.readFileSync(path.resolve(__dirname,'../../acceptance-tools/fixture.png'));
const json = Response.json;
const bot = (id = 101) => ({
    id, character_name:'Synthetic Bot ' + id, uploader_name:'Bot Author', filename:'fixture.png',
    description:'Bot public definition', first_mes:'Bot first message', scenario:'', tags:[],
});
let ctFault = true;
let botDownload = 0;
function record(row) { fs.appendFileSync(log, JSON.stringify(row) + '\n'); }
function wait(ms, signal) {
    return new Promise((resolve, reject) => {
        signal?.throwIfAborted();
        const abort = () => { clearTimeout(timer); reject(signal.reason); };
        const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, ms);
        signal?.addEventListener('abort', abort, {once:true});
    });
}
globalThis.fetch = async (input, options = {}) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const [host, pathname] = [url.hostname, url.pathname];
    const get = key => url.searchParams.get(key);
    const query = get('query') || get('q') || '';
    const page = Number(get('page') || 1);
    const offset = Number(get('offset') || 0);
    const header = new Headers(options.headers);
    record({ host, pathname, query, page, offset, sort:get('sort') || get('sort_by'), filter:get('filter_by'), tags:get('tags'),
        leaked: header.has('cookie') || header.has('authorization') || header.has('referer') || header.has('x-csrf-token'), at: Date.now() });
    if (query.startsWith('slow') || query === 'hang') {
        try { await wait(query === 'hang' ? 30000 : 4000, options.signal); }
        catch (error) { record({host, pathname, query, aborted:true}); throw error; }
    }
    if (host === 'prod.nd-api.com' && pathname === '/v2/applications/spicychat') {
        return json({typesenseSearchKey:'synthetic-catalog'});
    }
    if (host === 'ts-lb.nd-api.com') {
        const row = (id, visible = true) => ({document:{id,name:'Synthetic Spicy ' + id, title:'Catalog listing', creator_username:'Fixture Author',
            definition_visible:visible, tags:['Adventure'], avatar_url:'avatars/synthetic.png'}});
        let hits = page === 1 ? [row('fixture01'),row('fixture02',false),row('fixture03')] : [row('fixture01'),row('fixture04'),row('fixture05')];
        if (get('filter_by')?.includes('definition_visible:true')) hits = hits.filter(hit=>hit.document.definition_visible);
        return json({found:25,hits});
    }
    if (host === 'character-tavern.com' && pathname.endsWith('__data.json')) {
        if (query === 'sample' && ctFault) {
            ctFault = false;
            return json({error:'Synthetic throttle'},{status:429,headers:{'Retry-After':'2'}});
        }
        return json({nodes:[{data:[{searchResults:1},{hits:2,totalHits:3,totalPages:3},[4],1,
            {name:5,path:6,author:7,totalTokens:8,tags:9},'Synthetic Tavern','fixture/tavern','Tavern Author',150,[10],'Adventure'
        ]}]});
    }
    if (host === 'botbooru.com') {
        if (pathname === '/posts/') {
            if (query === 'long') return json({posts:Array.from({length:24},(_,i)=>bot(200 + offset + i - (offset ? 1 : 0))),total:900});
            return json({posts:[bot()],total:1});
        }
        if (pathname.startsWith('/post/')) return json(bot(Number(pathname.split('/').at(-1))));
        if (pathname.startsWith('/download/json/')) {
            botDownload++;
            if (botDownload === 1) return json({error:'Fixture rate limit'}, {status:429,headers:{'Retry-After':'1'}});
            return json({spec:'chara_card_v2',spec_version:'2.0',data:{name:'Synthetic Bot 101',creator:'Bot Author',
                description:'Bot public definition',first_mes:'Bot first message',tags:[],extensions:{}}});
        }
        if (pathname.startsWith('/download/png/')) return new Response(png,{headers:{'Content-Type':'image/png'}});
    }
    throw new Error('Blocked non-fixture server request to ' + host + pathname);
};
