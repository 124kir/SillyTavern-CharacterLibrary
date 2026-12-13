import CoreAPI from './core-api.js';
import { createRecommendationProfile, defaultPreferences } from './recommendation-profile.js';
import { parseSearchQuery, tokens } from './smart-search-engine.js';
import { intelligenceMatches, smartRule } from './library-intelligence-engine.js';
import { intelligenceIndexSnapshot, queryIntelligence, syncIntelligenceIndex } from './intelligence-index.js';

const currentScope = ()=>window.getLibraryAnalysisContext?.()?.scope;
const defaults = ()=>({...defaultPreferences(),useFavorites:true,enabled:true,useSaved:false});
let scope, preferenceStore, membership = new Map(), watched = new Set(), refreshTimer;
let computing = null;

export function intelligenceProfile() {
    const next = currentScope();
    if (scope !== next || !preferenceStore) {
        scope=next;
        membership = new Map();
        watched = new Set();
        preferenceStore = scope ? createRecommendationProfile('local-library:'+scope,localStorage,navigator.locks,defaults) : null;
    }
    return preferenceStore;
}

export function intelligenceCards(includeSaved=false) {
    const saved=new Set(includeSaved ? (window.playlistsGetAll?.() ?? []).flatMap(row=>row.characters ?? []) : []);
    return CoreAPI.getAllCharacters().map(card=>{
        const namespace=CoreAPI.getActiveTaglineNamespace(card);
        const activity=card.date_last_chat;
        const tags=card.tags ?? card.data?.tags;
        const timestamp=typeof activity==='number'||typeof activity==='string' && activity.trim() ? Number(activity) : null;
        return {avatar:card.avatar,name:card.name ?? card.avatar,
            tags:Array.isArray(tags) ? tags.filter(tag=>typeof tag==='string').slice(0,40) : [],
            source:namespace==='cl' ? '' : namespace,author:card.creator ?? card.data?.creator ?? '',
            activity:timestamp != null && Number.isFinite(timestamp) && timestamp>=0 ? timestamp : null,
            added:Number(card._dateAdded) || Date.parse(card.date_added ?? card.create_date ?? '') || 0,
            favorite:window.evaluateCollectionRule?.(card,{field:'favorite',operator:'is_true'}) ?? Boolean(card.fav===true),
            saved:saved.has(card.avatar)};
    }).filter(card=>typeof card.avatar==='string' && card.avatar);
}

export function reviewFacts() {
    const health = window.getLibraryQualitySnapshot?.();
    const cleanup = window.getLibraryCleanupSnapshot?.();
    return {health,cleanup,review:cleanup?.avatars ?? null,excess:health ? [...new Set([...health.files,...health.cardData,...health.exact,...health.possible])] : null};
}

function fallbackQueries(values,cards,now) {
    const result = new Map();
    for (const value of values) {
        if (!value.startsWith('query:')) continue;
        const query=JSON.parse(value.slice(6)), parsed=parseSearchQuery(query.q,query.exclude);
        const wanted=new Set(tokens(parsed.clauses.join(' ')));
        const blocked=parsed.negative.map(value=>tokens(value).join(' ')).filter(Boolean);
        if (!wanted.size) { result.set(value,[]); continue; }
        const matches=[];
        for (const card of cards) {
            if (query.usage==='unused' && card.activity!==0 || ['month','used'].includes(query.usage) &&
                !(typeof card.activity==='number' && card.activity>(query.usage==='month'?now-30*86_400_000:0))) continue;
            const words=tokens([card.name,card.author,...card.tags].join(' '));
            if (blocked.some(phrase=>(' '+words.join(' ')+' ').includes(' '+phrase+' '))) continue;
            const points=[...new Set(words)].filter(word=>wanted.has(word)).length;
            if (points) matches.push({avatar:card.avatar,points});
        }
        matches.sort((a,b)=>b.points-a.points || a.avatar.localeCompare(b.avatar));
        result.set(value,matches.slice(0,160).map(row=>row.avatar));
    }
    return result;
}

export function evaluateIntelligenceRule(character,rule) {
    return scope===currentScope() && membership.get(rule.value)?.has(character.avatar) === true;
}

export function collectionCoverage(value) {
    return scope===currentScope() && membership.get(value) instanceof Set;
}

export async function refreshIntelligenceRules(values = []) {
    intelligenceProfile();
    if (!scope) return;
    for (const value of values) if (smartRule(value)) watched.add(value);
    if (!watched.size) return;
    while (computing) await computing;
    const forScope = scope, keys=[...watched];
    const work=async()=>{
        let prefs;
        try { prefs=preferenceStore?.read() ?? defaults(); } catch { prefs=defaults(); }
        const cards=intelligenceCards(prefs.useSaved);
        const options={profile:prefs,...reviewFacts(),now:Date.now()};
        let result;
        try {
            await syncIntelligenceIndex();
            result = await queryIntelligence('collections',keys,cards,options);
        } catch {
            const textQueries=fallbackQueries(keys,cards,options.now);
            result=keys.map(value=>[value,intelligenceMatches(value,cards,null,{...options,textQueries})]);
        }
        if (forScope!==currentScope()) return;
        for (const [value,avatars] of result) membership.set(value,avatars ? new Set(avatars) : null);
        document.dispatchEvent(new Event('cl-intelligence-rules'));
    };
    computing=work();
    try { await computing; } finally { computing=null; }
}

function scheduleRefresh() {
    if (!watched.size) return;
    clearTimeout(refreshTimer);
    refreshTimer=setTimeout(()=>void refreshIntelligenceRules().catch(()=>{}),250);
}
for (const event of ['cl-library-change','cl-summary-change','cl-review-change','cl-intelligence-feedback','cl-activity-change','cl-favorite-change']) {
    document.addEventListener(event,scheduleRefresh);
}
document.addEventListener('cl-intelligence-update',()=>{
    if (!computing && intelligenceIndexSnapshot()?.context.scope===scope) scheduleRefresh();
});
