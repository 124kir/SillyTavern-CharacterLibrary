import { compressVector, tokens, vectorSimilarity } from './smart-search-engine.js';

export const shelves = ['recommended','favorites','untried','hidden','unusual','forgotten','similar','outside'];
export const smartCriteria = ['summary','no-summary','review','excess','rare','story','new','dormant','favorites','similar-favorites','unusual','recommended'];
const day = 86_400_000;
const normal = value => String(value ?? '').normalize('NFKC').trim().toLowerCase();
const short = (value,max=90) => typeof value === 'string' ? value.trim().slice(0,max) : '';
const topics = value => [...new Set(String(value ?? '').split(',').map(part=>short(part)).filter(Boolean))].slice(0,20);
const order = (a,b) => b.count-a.count || a.label.localeCompare(b.label);
const compareAvatars = (a,b) => a < b ? -1 : a > b ? 1 : 0;
const hash = text => {
    let n=2166136261;
    for (let i=0;i<text.length;i++) n=Math.imul(n^text.charCodeAt(i),16777619);
    return n>>>0;
};

export function cardGenres(card, document) {
    return [...new Set([...topics(document?.projection.fields.Genres),...(card.tags ?? []).map(tag=>short(tag))].filter(Boolean).map(normal))];
}

function facet(map,label,avatar) {
    const name=short(label);
    if (!name) return;
    const key=normal(name);
    if (!map.has(key)) map.set(key,{label:name, avatars:new Set()});
    const group=map.get(key);
    group.avatars.add(avatar);
}

function rankedFacets(groups,limit=8) {
    return [...groups].map(([key,row])=>({key,label:row.label,count:row.avatars.size})).sort(order).slice(0,limit);
}

function sampledThemes(docs,index,total) {
    if (!index?.hasVector || !total) return {sample:0,groups:[],unassigned:0};
    const sample=[...docs.values()].filter(index.hasVector).map(row=>({row,seed:hash(row.avatar)}))
        .sort((a,b)=>a.seed-b.seed || compareAvatars(a.row.avatar,b.row.avatar)).slice(0,384).map(item=>item.row);
    const groups=[];
    let unassigned=0;
    for (const row of sample) {
        let best=null, affinity=.57;
        for (const group of groups) {
            const score=vectorSimilarity(group.pivot,row);
            if (score>affinity) {best=group;affinity=score;}
        }
        if (best) best.avatars.push(row.avatar);
        else if (groups.length<12) groups.push({pivot:row,avatars:[row.avatar]});
        else unassigned++;
    }
    const result=groups.filter(group=>group.avatars.length>1).map(group=>({
        label:topics(group.pivot.projection.fields.Genres || group.pivot.projection.tags)[0] ||
            short(group.pivot.projection.fields.Concept || group.pivot.projection.name),
        anchor:group.pivot.avatar, avatars:group.avatars, count:group.avatars.length,
    })).sort(order);
    return {sample:sample.length,unassigned:unassigned+groups.filter(group=>group.avatars.length===1).length,groups:result};
}

export function overviewLibrary(cards,index=null,{now=Date.now(),themes=true}={}) {
    const docs=index?.docs ?? new Map();
    const counts={total:cards.length,favorites:0,summaries:0,missing:0,stale:0,unreadableSummary:0,indexed:0,vectors:0,insufficient:0,
        active:0,unused:0,dormant:0,activityUnknown:0};
    const groups={sources:new Map(),authors:new Map(),genres:new Map(),tags:new Map(),settings:new Map(),relationships:new Map(),plots:new Map(),concepts:new Map(),types:new Map()};
    for (const card of cards) {
        const {avatar}=card, document=docs.get(avatar), fields=document?.projection.fields ?? {};
        if (card.favorite) counts.favorites++;
        if (document) {
            counts.indexed++;
            if (index.hasVector(document)) counts.vectors++;
            if (!Object.keys(fields).length) counts.insufficient++;
            if (document.summaryState==='current') counts.summaries++;
            else if (document.summaryState==='missing') counts.missing++;
            else if (document.summaryState==='stale') counts.stale++;
            else counts.unreadableSummary++;
        }
        if (card.activity===0) counts.unused++;
        else if (typeof card.activity==='number' && card.activity>0) {
            counts.active++;
            if (now-card.activity>90*day) counts.dormant++;
        } else counts.activityUnknown++;
        facet(groups.sources,card.source,avatar);
        facet(groups.authors,card.author,avatar);
        for (const tag of card.tags ?? []) facet(groups.tags,tag,avatar);
        for (const label of topics(fields.Genres)) facet(groups.genres,label,avatar);
        for (const [family,field] of [['settings','Setting'],['relationships','Relationships'],['plots','Plot'],
            ['concepts','Concept'],['types','Personality']]) {
            for (const label of topics(fields[field])) facet(groups[family],label,avatar);
        }
    }
    counts.unindexed=counts.total-counts.indexed;
    const labels=Object.fromEntries(Object.entries(groups).map(([family,items])=>[family,rankedFacets(items)]));
    const rare=[...groups.genres].filter(([,entry])=>entry.avatars.size===1).slice(0,8)
        .map(([key,entry])=>({key,label:entry.label,count:1}));
    return {counts,labels,rare,themes:themes ? sampledThemes(docs,index,counts.vectors) : null};
}

function center(anchors,index) {
    const usable=anchors.filter(anchor=>index?.hasVector(anchor.document));
    if (!usable.length) return null;
    const dimension=usable[0].document.vector.length;
    const mean=new Float64Array(dimension);
    for (const {document,weight} of usable) {
        for (let i=0;i<dimension;i++) mean[i]+=document.vector[i]*document.scale*weight;
    }
    return mean.some(value=>value!==0) ? compressVector(mean,dimension) : null;
}

function recommendationGroups(cards,docs) {
    const frequencies=new Map();
    for (const card of cards) for (const label of cardGenres(card,docs.get(card.avatar))) {
        frequencies.set(label,(frequencies.get(label) ?? 0)+1);
    }
    return frequencies;
}

export function recommendLibrary(cards,index=null,profile={}, {shelf='recommended',anchor,limit=12,now=Date.now()}={}) {
    const docs=index?.docs ?? new Map();
    const ids=new Map(cards.map(card=>[card.avatar,card]));
    const feedback=new Map();
    for (const entry of profile.feedback ?? []) feedback.set(entry.id,entry.kind);
    const learning=profile.enabled!==false;
    const declared=learning ? (profile.tags ?? []).flatMap(tokens) : [];
    const authors=new Set(learning ? (profile.authors ?? []).map(normal) : []);
    const excluded=new Set((profile.excludedCards ?? []).concat([...feedback].filter(([,kind])=>kind==='hide').map(([id])=>id)));
    const avoid=(profile.excludedTags ?? []).map(normal).filter(Boolean);
    const weights=new Map();
    if (learning) {
        for (const avatar of profile.anchors ?? []) if (ids.has(avatar)) weights.set(avatar,4);
        for (const [avatar,kind] of [...feedback].reverse().slice(0,36)) {
            if (ids.has(avatar) && ['like','more'].includes(kind)) weights.set(avatar,Math.max(weights.get(avatar) ?? 0,kind==='like'?4:3));
        }
        if (profile.useFavorites!==false || shelf==='favorites') for (const card of cards.filter(card=>card.favorite).slice(0,16)) {
            if (!weights.has(card.avatar)) weights.set(card.avatar,2);
        }
        if (profile.useSaved) for (const card of cards.filter(card=>card.saved).slice(0,12)) {
            if (!weights.has(card.avatar)) weights.set(card.avatar,1);
        }
    }
    if (shelf==='similar') weights.clear();
    if (anchor && ids.has(anchor)) weights.set(anchor,6);
    const missingShelf = shelf==='similar' && !ids.has(anchor) ||
        shelf==='favorites' && ![...weights].some(([avatar])=>ids.get(avatar)?.favorite);
    if (missingShelf) return {items:[],signal:'anchor-needed'};
    if (['forgotten','untried'].includes(shelf) && !cards.some(card=>typeof card.activity==='number')) {
        return {items:[],signal:'activity-unavailable'};
    }
    const anchors=[...weights].sort((a,b)=>b[1]-a[1]).slice(0,20).map(([avatar,weight])=>({avatar,weight,document:docs.get(avatar)}));
    const positive=center(anchors,index);
    const negative=center(learning ? [...feedback].reverse().filter(([avatar,kind])=>ids.has(avatar) && ['dismiss','less'].includes(kind))
        .slice(0,12).map(([avatar])=>({document:docs.get(avatar),weight:1})) : [],index);
    const anchorTags=new Map();
    for (const {avatar,weight,document} of anchors) for (const tag of cardGenres(ids.get(avatar),document)) {
        const previous=anchorTags.get(tag);
        if (!previous || previous.weight<weight) anchorTags.set(tag,{weight,avatar});
    }
    const freq=recommendationGroups(cards,docs);
    const lexical=new Map();
    if (declared.length && index) for (const [rank,row] of index.search({clauses:[declared.join(' ')],limit:256}).entries()) {
        lexical.set(row.avatar,{rank,terms:row.matches});
    }
    const similarityShelf=shelf==='similar' || shelf==='favorites';
    const similarWords=new Map();
    if (similarityShelf && index) {
        const description=anchors.slice(0,4).flatMap(({document})=>{
            const fields=document?.projection.fields;
            return tokens(fields?.Concept || fields?.Summary || fields?.Description || '').slice(0,16);
        });
        if (description.length) for (const [rank,row] of index.search({clauses:[description.join(' ')],limit:80}).entries()) {
            if (row.matches.length>=2) similarWords.set(row.avatar,1/(1+rank/12));
        }
    }
    const variety=Math.max(0,Math.min(1,profile.diversity ?? .5));
    const shortlist=[];
    for (const card of cards) {
        const {avatar}=card;
        if (avatar===anchor || excluded.has(avatar) || learning && ['dismiss','less'].includes(feedback.get(avatar))) continue;
        if (shelf==='recommended' && card.favorite && weights.has(avatar) && !feedback.has(avatar)) continue;
        if (shelf==='untried' && card.activity!==0 ||
            shelf==='forgotten' && !(typeof card.activity==='number' && card.activity>0 && now-card.activity>90*day) ||
            ['hidden','outside','unusual','similar','favorites'].includes(shelf) && (avatar===anchor || weights.has(avatar))) continue;
        const document=docs.get(avatar);
        const genres=cardGenres(card,document);
        if (avoid.some(tag=>genres.includes(tag))) continue;
        const explicit=genres.filter(tag=>declared.some(term=>tokens(tag).includes(term)));
        const words=lexical.get(avatar);
        const tag=genres.map(value=>anchorTags.get(value)).filter(Boolean).sort((a,b)=>b.weight-a.weight)[0];
        const affinity=positive && index.hasVector(document) ? Math.max(0,vectorSimilarity(positive,document)) : 0;
        const repel=negative && index.hasVector(document) ? Math.max(0,vectorSimilarity(negative,document)-.45) : 0;
        const author=authors.has(normal(card.author));
        const score=explicit.length*2.6+(words?1.4/(1+words.rank/12):0)+(tag?tag.weight*.19:0)+affinity*1.7+
            Number(author)-repel*3.1+(learning && feedback.get(avatar)==='like'?.4:0);
        const rarity=genres.length ? genres.reduce((sum,key)=>sum+1/Math.sqrt(freq.get(key)),0)/genres.length : 0;
        const novel=shelf==='outside' ? (1-Math.max(affinity,tag?.weight ? .75 : 0))+rarity : rarity;
        const lexicalSimilarity=similarWords.get(avatar) ?? 0;
        const noveltyShelf=['outside','hidden','unusual'].includes(shelf);
        if (similarityShelf && !tag && affinity<.31 && !lexicalSimilarity) continue;
        const scoreTotal=similarityShelf ? affinity*3+(tag?tag.weight*.20:0)+lexicalSimilarity
            : score*(1-variety*.5)*(shelf==='outside'?.24:1)+novel*(noveltyShelf?1.8:variety);
        let reason;
        if (shelf==='untried') reason={kind:'unused'};
        else if (shelf==='forgotten') reason={kind:'dormant'};
        else if (shelf==='outside' || shelf==='unusual' || shelf==='hidden') reason={kind:'novel',label:genres[0]};
        else if (explicit.length || words?.terms?.length) reason={kind:'interest',label:explicit[0] ?? words.terms[0]};
        else if (anchor && similarityShelf) reason={kind:affinity>.31?'anchor':'anchor-text',label:ids.get(anchor)?.name};
        else if (tag) reason={kind:affinity>.31?'anchor':'anchor-tags',label:ids.get(tag.avatar)?.name};
        else if (similarityShelf && lexicalSimilarity) reason={kind:'similar-text'};
        else if (affinity>.31 && anchors.length) reason={kind:'semantic-profile'};
        else if (author) reason={kind:'author',label:card.author};
        else reason={kind:'cold',label:genres[0]};
        shortlist.push({avatar,score:scoreTotal,reason,genres,author:normal(card.author),name:normal(card.name),document});
    }
    shortlist.sort((a,b)=>b.score-a.score || hash(a.avatar)-hash(b.avatar) || compareAvatars(a.avatar,b.avatar));
    const chosen=[], skipped=[], repetitions=new Map(), seenNames=new Set();
    function add(row) {
        chosen.push(row);
        if (row.name) seenNames.add(row.name);
        for (const tag of row.genres.slice(0,3)) repetitions.set(tag,(repetitions.get(tag) ?? 0)+1);
    }
    for (const row of shortlist) {
        if (row.name && seenNames.has(row.name) || index?.hasVector(row.document) &&
            chosen.some(prior=>index.hasVector(prior.document) && vectorSimilarity(prior.document,row.document)>.94)) continue;
        if (variety>=.35 && row.genres.length && row.genres.every(tag=>(repetitions.get(tag) ?? 0)>=2)) skipped.push(row);
        else add(row);
        if (chosen.length>=limit) break;
    }
    for (const row of skipped) {
        if (chosen.length>=limit) break;
        if (row.name && seenNames.has(row.name) || index?.hasVector(row.document) &&
            chosen.some(prior=>index.hasVector(prior.document) && vectorSimilarity(prior.document,row.document)>.94)) continue;
        add(row);
    }
    return {items:chosen.map(({avatar,reason})=>({avatar,reason})),
        signal:positive?'semantic':weights.size || declared.length?'text':'cold'};
}

export function intelligenceMatches(value,cards,index=null,{profile,review,excess,now=Date.now(),recommended,textQueries}={}) {
    const docs=index?.docs ?? new Map();
    if (['recommended','similar-favorites','unusual'].includes(value)) {
        const shelf=value==='similar-favorites' ? 'favorites' : value;
        return (value==='recommended' ? recommended : null) ?? recommendLibrary(cards,index,profile,{now,shelf}).items.map(row=>row.avatar);
    }
    if (value==='review') return review ?? null;
    if (value==='excess') return excess ?? null;
    if (value.startsWith('query:')) return textQueries?.get(value) ?? null;
    if (value==='no-summary' || value==='summary' || value==='story') {
        if (!index) return null;
        return [...docs.values()].filter(row=>value==='no-summary' ? row.summaryState==='missing' || row.summaryState==='stale'
            : value==='summary' ? row.summaryState==='current' : Boolean(row.projection.fields.Plot || row.projection.fields.Scenario)).map(row=>row.avatar);
    }
    if (value==='rare') {
        const counts = recommendationGroups(cards,docs);
        return cards.filter(card=>cardGenres(card,docs.get(card.avatar)).some(tag=>counts.get(tag)===1)).map(card=>card.avatar);
    }
    if (value.startsWith('facet:')) {
        const [,family,...rest]=value.split(':');
        const label=rest.join(':');
        const field={genres:'Genres',settings:'Setting',relationships:'Relationships',plots:'Plot',concepts:'Concept',types:'Personality'}[family];
        return cards.filter(card=>family==='sources' ? normal(card.source)===label : family==='authors' ? normal(card.author)===label
            : family==='tags' ? card.tags?.some(tag=>normal(tag)===label)
            : field && topics(docs.get(card.avatar)?.projection.fields[field]).some(topic=>normal(topic)===label)).map(card=>card.avatar);
    }
    return cards.filter(card=>value==='new' ? card.added>0 && now-card.added<=30*day
        : value==='dormant' ? typeof card.activity==='number' && card.activity>0 && now-card.activity>90*day
            : value==='favorites' && card.favorite).map(card=>card.avatar);
}

export function smartRule(value) {
    if (smartCriteria.includes(value)) return true;
    if (typeof value !== 'string' || value.length>1800) return false;
    if (/^facet:(sources|authors|tags|genres|settings|relationships|plots|concepts|types):.{1,90}$/u.test(value)) return true;
    if (!value.startsWith('query:')) return false;
    try {
        const query=JSON.parse(value.slice(6));
        return typeof query?.q==='string' && query.q.trim().length>0 && query.q.length<=600 &&
            typeof query.exclude==='string' && query.exclude.length<=600 &&
            ['', 'used','month','unused'].includes(query.usage ?? '');
    } catch { return false; }
}
