import CoreAPI from './core-api.js';
import { t } from './i18n.js';
import { defaultPreferences, recordFeedback } from './recommendation-profile.js';
import { intelligenceCards, intelligenceProfile, reviewFacts } from './intelligence-catalog.js';
import { overviewLibrary, recommendLibrary, shelves } from './library-intelligence-engine.js';
import { intelligenceIndexSnapshot, queryIntelligence, syncIntelligenceIndex } from './intelligence-index.js';

const tr=(key,values)=>t('li.'+key,values);
const providerNames=()=>new Map((CoreAPI.getAllProviders?.() ?? []).map(provider=>[provider.id,provider.name]));
const el=(tag,text,className)=>{
    const node=document.createElement(tag);
    if (text != null) node.textContent=text;
    if (className) node.className=className;
    return node;
};
const button=(key,run,vars)=>{
    const b=el('button',tr(key,vars),'action-btn secondary');
    b.type='button';
    b.onclick=()=>Promise.resolve().then(run).catch(error=>CoreAPI.showToast(error.message,'error'));
    return b;
};
const input=(title,node)=>{
    const label=el('label',null,'li-field');
    label.append(el('span',tr(title)),node);
    return label;
};
const split=value=>[...new Set(value.split(',').map(term=>term.trim()).filter(Boolean))].slice(0,40);
const active=(root)=>root?.isConnected && !root.closest('.hidden');
const baseProfile=()=>({...defaultPreferences(),enabled:true,useFavorites:true,useSaved:false});
let view, body, notice, pane, group, handlers, config, matchAnchor, operation=0, initiatingSync=false, timer;
function describe(reason) { return tr('reason.'+reason.kind,{label:reason.label ?? ''}); }

export function showLibraryIntelligence(parent,actions) {
    handlers=actions;
    view=el('section',null,'cl-intelligence');
    const header=el('div',null,'li-bar');
    header.append(button('back',actions.back),el('h3',tr('title')));
    pane=document.createElement('select');
    pane.setAttribute('aria-label',tr('view'));
    pane.append(new Option(tr('recommendations'),'recommend'),new Option(tr('overview'),'overview'));
    pane.onchange=()=>{matchAnchor=null;void render();};
    group=document.createElement('select');
    group.setAttribute('aria-label',tr('shelf'));
    group.append(...shelves.filter(shelf=>shelf!=='similar').map(shelf=>new Option(tr('shelf.'+shelf),shelf)));
    group.onchange=()=>{matchAnchor=null;void render();};
    header.append(pane,group,button('refresh',()=>refresh(true)));
    notice=el('p',null,'li-status');
    notice.setAttribute('role','status');
    config=el('details',null,'li-profile');
    config.append(el('summary',tr('preferences')));
    config.ontoggle=()=>{if(config.open) editor();};
    body=el('div');
    view.append(header,notice,config,body);
    parent.replaceChildren(view);
    void render();
    void refresh(false);
}

async function refresh(force) {
    if (initiatingSync || !active(view)) return;
    initiatingSync=true;
    const target=view;
    try {
        await syncIntelligenceIndex({force,progress({done,total}){
            if (view===target && active(view)) notice.textContent=tr('sync',{done,total});
        }});
    } catch { if (view===target && active(view)) notice.textContent=tr('local-only'); }
    finally {
        initiatingSync=false;
        if (view===target && active(view)) await render();
    }
}

function readProfile() {
    try { return intelligenceProfile()?.read() ?? baseProfile(); }
    catch { notice.textContent=tr('profile-error'); return {...baseProfile(),enabled:false}; }
}

function editor() {
    const activeProfile=readProfile();
    const form=document.createElement('form');
    form.className='li-preferences';
    const tags=el('input'); tags.type='text'; tags.maxLength=500; tags.value=activeProfile.tags.join(', ');
    const excluded=el('input'); excluded.type='text'; excluded.maxLength=500; excluded.value=activeProfile.excludedTags.join(', ');
    const favorites=el('input'); favorites.type='checkbox'; favorites.checked=activeProfile.useFavorites;
    const saved=el('input'); saved.type='checkbox'; saved.checked=activeProfile.useSaved;
    const enabled=el('input'); enabled.type='checkbox'; enabled.checked=activeProfile.enabled!==false;
    const diversity=el('input'); diversity.type='range'; diversity.min=0; diversity.max=100; diversity.value=Math.round((activeProfile.diversity ?? .5)*100);
    const anchors=el('select'); anchors.multiple=true; anchors.size=4;
    const cards=intelligenceCards();
    const anchorIds=new Set(activeProfile.anchors);
    const known=cards.filter(row=>anchorIds.has(row.avatar) || row.favorite).slice(0,100);
    for (const card of known) anchors.add(new Option(card.name,card.avatar,false,anchorIds.has(card.avatar)));
    const note=el('p',tr('profile-note',{count:activeProfile.feedback.length}));
    form.append(input('topics',tags),input('exclude-topics',excluded),input('favorites-opt',favorites),
        input('saved-opt',saved),input('profile-enabled',enabled),input('diversity',diversity),input('anchors',anchors),note);
    const actions=el('div',null,'li-bar');
    actions.append(button('save-profile',async()=>{
        const store=intelligenceProfile();
        if (!store) throw new Error(tr('profile-unavailable'));
        await store.change(profile=>{
            profile.tags=split(tags.value); profile.excludedTags=split(excluded.value);
            profile.useFavorites=favorites.checked; profile.useSaved=saved.checked; profile.enabled=enabled.checked;
            profile.anchors=[...anchors.selectedOptions].map(option=>option.value).slice(0,8);
            profile.diversity=Number(diversity.value)/100;
        });
        document.dispatchEvent(new Event('cl-intelligence-feedback'));
        config.open=false;
        await render();
    }),button('reset-profile',async()=>{
        const store=intelligenceProfile();
        if (!store || !await CoreAPI.showConfirm({title:tr('reset-profile'),message:tr('reset-confirm'),confirmLabel:tr('reset-profile')})) return;
        await store.reset();
        document.dispatchEvent(new Event('cl-intelligence-feedback'));
        editor();
        await render();
    }));
    form.append(actions);
    config.replaceChildren(config.firstChild,form);
}

async function feedback(avatar,kind) {
    const store=intelligenceProfile();
    if (!store) throw new Error(tr('profile-unavailable'));
    await store.change(profile=>recordFeedback(profile,avatar,kind));
    document.dispatchEvent(new Event('cl-intelligence-feedback'));
    await render();
}

async function render() {
    if (!active(view)) return;
    const generation=++operation;
    const currentView=pane.value;
    group.hidden=currentView!=='recommend';
    config.hidden=currentView!=='recommend';
    const profile=readProfile();
    const cards=intelligenceCards(profile.useSaved);
    const anchor=matchAnchor;
    const options={shelf:anchor?'similar':group.value,anchor};
    const snapshot=intelligenceIndexSnapshot();
    let result=null, usedFallback=!snapshot;
    try {
        if (snapshot) result=currentView==='recommend' ? await queryIntelligence('recommend',cards,profile,options)
            : await queryIntelligence('overview',cards,{});
    } catch { usedFallback=true; }
    if (!active(view) || generation!==operation) return;
    if (!result) result=currentView==='recommend' ? recommendLibrary(cards,null,profile,options) : overviewLibrary(cards,null);
    if (!initiatingSync) notice.textContent=usedFallback ? tr('local-only')
        : tr('coverage',{count:snapshot.stats.total,total:snapshot.total,vectors:snapshot.stats.vectors});
    if (currentView==='overview') return renderOverview(result,usedFallback);
    renderRecommendations(result,cards,anchor);
}

function renderRecommendations(result,cards,anchor) {
    const lookup=new Map(cards.map(card=>[card.avatar,card]));
    const expanded=new Set([...body.querySelectorAll('.li-card details[open]')].map(node=>node.closest('.li-card').dataset.avatar));
    const header=el('div',null,'li-bar');
    header.append(el('h4',anchor?tr('similar-to',{name:lookup.get(anchor)?.name ?? anchor}):tr('shelf.'+group.value)));
    if (anchor) header.append(button('clear-anchor',()=>{matchAnchor=null;return render();}));
    const list=el('ul',null,'li-recommendations');
    for (const row of result.items) {
        const card=lookup.get(row.avatar);
        if (!card) continue;
        const item=el('li',null,'li-card');
        item.dataset.avatar=card.avatar;
        const name=el('button',card.name,'action-btn secondary'); name.type='button'; name.onclick=()=>handlers.openCard(card.avatar);
        item.append(name,el('p',describe(row.reason)));
        const feedbackMenu=el('details');
        feedbackMenu.open=expanded.has(card.avatar);
        feedbackMenu.append(el('summary',tr('feedback')));
        const actions=el('div',null,'li-bar');
        actions.append(button('like',()=>feedback(row.avatar,'like')),button('dismiss',()=>feedback(row.avatar,'dismiss')),
            button('more',()=>feedback(row.avatar,'more')),button('less',()=>feedback(row.avatar,'less')),
            button('hide',()=>feedback(row.avatar,'hide')));
        feedbackMenu.append(actions);
        item.append(button('similar',()=>{matchAnchor=row.avatar;return render();}),feedbackMenu); list.append(item);
    }
    const empty=tr('empty.'+result.signal);
    body.replaceChildren(header);
    if (result.items.length) body.append(el('p',tr('signals.'+result.signal)),list);
    else body.append(el('p',empty === 'li.empty.'+result.signal ? tr('empty') : empty));
    if (cards.length && group.value==='recommended' && !anchor) body.append(button('save-view',()=>handlers.create('recommended',tr('shelf.recommended'))));
}

function renderOverview({counts,labels,rare,themes},fallback) {
    const facts=reviewFacts();
    const quick=el('div',null,'li-bar');
    quick.append(button('quality',handlers.quality),button('duplicates',handlers.duplicates),
        button('cleanup',handlers.cleanup),button('search',handlers.search));
    const metrics=el('ul',null,'li-metrics');
    const add=(name,value,action)=>{
        const item=el('li');
        if (action) item.append(button('metric.'+name,action,{count:value ?? '—'}));
        else item.append(el('span',tr('metric.'+name,{count:value ?? '—'})));
        metrics.append(item);
    };
    add('cards',counts.total,()=>handlers.openAll());
    add('favorites',counts.favorites,()=>handlers.openRule('favorites',tr('facet.favorites')));
    add('summary',fallback?null:counts.summaries,()=>handlers.openRule('summary',tr('facet.summary')));
    add('index',fallback?null:counts.vectors,handlers.search);
    add('without-summary',fallback?null:counts.missing+counts.stale,()=>handlers.openRule('no-summary',tr('facet.no-summary')));
    add('unreadable',fallback?null:counts.insufficient+counts.unindexed);
    add('summary-unavailable',fallback?null:counts.unreadableSummary);
    add('activity-known',counts.active);
    add('unused',counts.unused);
    add('activity-unknown',counts.activityUnknown);
    add('quality',facts.health?.findings.length,handlers.quality);
    add('exact',facts.health ? new Set([...facts.health.files,...facts.health.cardData,...facts.health.exact]).size : null,handlers.duplicates);
    add('possible',facts.health?.possible.length,handlers.duplicates);
    add('review',facts.review?.length,handlers.cleanup);
    const dynamic=el('details');
    dynamic.append(el('summary',tr('actions')));
    const links=el('div',null,'li-bar');
    for (const rule of ['no-summary','review','excess','rare','story','new','dormant','favorites','similar-favorites','unusual','recommended']) {
        links.append(button('named-action',()=>handlers.create(rule,tr('facet.'+rule)),{name:tr('facet.'+rule)}));
    }
    if (!fallback && counts.missing+counts.stale) links.append(button('missing-bulk',handlers.bulk));
    dynamic.append(links);
    const facets=el('div',null,'li-facets');
    const names=providerNames();
    for (const [family,items] of Object.entries(labels)) {
        if (!items.length) continue;
        const section=el('details');
        section.append(el('summary',tr('facet.'+family)));
        const list=el('div',null,'li-bar');
        for (const item of items) {
            const label=family==='sources' ? names.get(item.label) ?? item.label : item.label;
            list.append(button('facet-link',()=>handlers.openRule('facet:'+family+':'+item.key,label),{name:label,count:item.count}));
        }
        section.append(list); facets.append(section);
    }
    if (rare.length) {
        const section=el('details');
        section.append(el('summary',tr('facet.rare')));
        const list=el('div',null,'li-bar');
        for (const item of rare) list.append(button('facet-link',()=>handlers.openRule('facet:genres:'+item.key,item.label),{name:item.label,count:item.count}));
        section.append(list);facets.append(section);
    }
    if (themes?.sample) {
        const section=el('details');
        section.append(el('summary',tr('themes')),el('p',tr('theme-sample',{sample:themes.sample,unassigned:themes.unassigned})));
        const list=el('div',null,'li-bar');
        for (const item of themes.groups) list.append(button('facet-link',()=>handlers.openAvatars(item.avatars,item.label),{name:item.label,count:item.count}));
        section.append(list);
        facets.append(section);
    }
    body.replaceChildren(quick,metrics,dynamic,facets);
}

for (const event of ['cl-library-change','cl-summary-change','cl-review-change','cl-intelligence-update','cl-activity-change','cl-favorite-change','cl:languagechange']) {
    document.addEventListener(event,()=>{
        if (!active(view) || event==='cl-intelligence-update' && initiatingSync) return;
        clearTimeout(timer);
        timer=setTimeout(()=>{if(active(view)) {
            void render();
            if (['cl-library-change','cl-summary-change'].includes(event)) void refresh(false);
        }},220);
    });
}
