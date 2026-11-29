import { t as clLocaleLabel } from '../i18n.js';
import { CL_HELPER_PLUGIN_BASE, supportsDiscoveryProxy } from './provider-utils.js';
import { makeBookmark } from '../saved-for-later.js';
import { searchSpicyCharacters, fetchSpicyDetail, parseSpicyDetail, spicyPublicCardFields } from './spicychat/spicychat-api.js';
import { searchCards, fetchCharacterDetail, CT_SORT_OPTIONS, getCtCharName, parseTags, getAvatarUrl } from './chartavern/chartavern-api.js';
import { fetchBotbooruPosts, fetchBotbooruPost, getBotbooruWriterTag, getBotbooruPreviewUrl, botbooruPublicCardFields } from './botbooru/botbooru-api.js';

const size = 24;

const anonymousFetch = (url, options) => fetch(url, {
    ...options, credentials:'omit', redirect:'error', referrerPolicy:'no-referrer',
});
const publicDetailTransport = request => request && ((url, options) =>
    request('Public details', () => anonymousFetch(url, options)));
const own = (value, key) => Object.hasOwn(value, key);
const text = (object, ...keys) => {
    for (const key of keys) if (typeof object[key] === 'string' && object[key].trim()) return object[key];
    return keys.some(key => own(object, key) && object[key] === '') ? '' : undefined;
};
const list = (object, key, normalize) => {
    const value = object[key];
    return Array.isArray(value) || typeof value === 'string' ? normalize(value) : undefined;
};
const botTags = tags => Array.isArray(tags) ? tags.map(t => t?.name).filter(t => typeof t === 'string') : undefined;
const normalize = (provider, id, name, author, raw, fields) => {
    let bookmark;
    try { bookmark = makeBookmark(provider, id, name, author); } catch { return null; }
    return { ...bookmark, raw, ...fields };
};

const sources = {
    spicychat: {
        sorts: { get trending() { return clLocaleLabel("ui.trending-ddfe68ad"); }, get rating() { return clLocaleLabel("ui.top-rated-5982f035"); }, get popular() { return clLocaleLabel("ui.most-messages-670310b5"); }, get newest() { return clLocaleLabel("ui.newest-f286119e"); } },
        options: { get excludeTags() { return clLocaleLabel("ui.exclude-tags-comma-separated-8a4b9749"); } },
        get tagsHelp() { return clLocaleLabel("ui.matches-any-listed-tag-4ba1e3ba"); },
        globalMature: true,
        publicFilter: true,
        async search({ query, options, page, signal, request }, api) {
            const useHelper = await supportsDiscoveryProxy(api.apiRequest, signal);
            const transport = (url, init) => {
                const target = new URL(url);
                const config = target.hostname === 'prod.nd-api.com';
                const endpoint = config ? 'config' : 'search' + target.pathname;
                const key = init.headers['X-TYPESENSE-API-KEY'];
                const send = () => useHelper
                    ? api.apiRequest(`${CL_HELPER_PLUGIN_BASE}/spicy-public/${endpoint}${target.search}`, 'GET', null, {
                        signal, headers:key ? { 'X-CL-Spicy-Search-Key':key } : {},
                        ...(request && { redirect:'error' }),
                    })
                    : anonymousFetch(url, init);
                return request ? request(config ? 'Public search configuration' : 'Search page', send) : send();
            };
            const result = await searchSpicyCharacters({
                query, page, signal, transport, perPage: size, nsfw: options.mature, sort: options.sort,
                includeTags: options.tags, excludeTags: options.excludeTags, hideHidden: options.publicOnly,
            });
            return {
                items: result.hits.filter(hit => options.mature || !hit.isNsfw).map(hit =>
                    normalize('spicychat', hit.id, hit.name, hit.creator, hit, {
                        tags: hit.tags, intro: hit.title, publicDefinition: hit.definitionStatus,
                        importable: hit.definitionStatus !== false,
                    })).filter(Boolean),
                hasMore: page < 100 && page * result.perPage < result.found,
            };
        },
        async details(item, signal, _api, request) {
            const raw = await fetchSpicyDetail(item.id, { signal, transport:publicDetailTransport(request), identifyGuest:!request });
            const detail = parseSpicyDetail(raw, item.raw);
            const published = detail.definitionVisible;
            return {
                comparisonFields:spicyPublicCardFields(raw, detail),
                fields: {
                    name: text(raw, 'name') ?? item.name,
                    author: detail.creator || item.author || undefined,
                    tags: list(raw, 'tags', values => Array.isArray(values) ? values.filter(v => typeof v === 'string') : undefined),
                    summary: text(raw, 'title', 'description') ?? item.intro,
                    definition: published ? detail.definition || detail.description || text(raw, 'definition', 'persona', 'character_definition', 'personality') : undefined,
                    personality: published ? detail.personality || text(raw, 'personality') : undefined,
                    scenario: published ? detail.scenario || text(raw, 'scenario') : undefined,
                    greeting: detail.firstMessage || text(raw, 'greeting'),
                    alternates: Array.isArray(raw.alternate_greetings) || Array.isArray(raw.greetings) ? detail.alternateGreetings : undefined,
                    examples: published ? detail.examples || text(raw, 'example_dialogue', 'dialogue') : undefined,
                    visibility: published ? 'Public' : raw.definition_visible === false ? 'Hidden by creator' : undefined,
                },
            };
        },
    },
    chartavern: {
        sorts: CT_SORT_OPTIONS,
        options: { get excludeTags() { return clLocaleLabel("ui.exclude-tags-comma-separated-8a4b9749"); }, get minimumTokens() { return clLocaleLabel("ui.minimum-tokens-b8d0c7e6"); }, get hasLorebook() { return clLocaleLabel("ui.has-lorebook-346dc395"); }, get isOC() { return clLocaleLabel("ui.original-characters-b9b18984"); } },
        get tagsHelp() { return clLocaleLabel("ui.uses-charactertavern-tag-matching-498a3810"); },
        globalMature: true,
        async search({ query, options, page, signal, request }, api) {
            const result = await searchCards({
                query, page, signal, request, publicOnly: true, sort: options.sort, nsfw: options.mature,
                tags: options.tags.join(','), excludeTags: options.excludeTags.join(','),
                minimumTokens: options.minimumTokens, hasLorebook: options.hasLorebook, isOC: options.isOC,
            }, api.apiRequest);
            return {
                items: result.hits.filter(hit => options.mature || !hit.isNSFW).map(hit => {
                    const item = normalize('chartavern', hit.path, getCtCharName(hit), hit.author, hit, {
                        tags: parseTags(hit.tags), intro: hit.pageDescription, publicDefinition: undefined,
                    });
                    if (item) item.raw = { ...hit, path: item.id };
                    return item;
                }).filter(Boolean),
                hasMore: page < result.totalPages,
            };
        },
        async details(item, signal, api, request) {
            const [author, slug] = item.id.split('/');
            const { publicFields: raw } = await fetchCharacterDetail(author, slug, api.apiRequest, {
                signal, transport:publicDetailTransport(request),
            });
            return {
                comparisonFields:raw, complete:true,
                fields: {
                    name: text(raw, 'name') ?? item.name, author: text(raw, 'creator') ?? (item.author || undefined),
                    tags: list(raw, 'tags', parseTags), summary: text(raw, 'creator_notes'),
                    definition: text(raw, 'description'), personality: text(raw, 'personality'), scenario: text(raw, 'scenario'),
                    greeting: text(raw, 'first_mes'), alternates: list(raw, 'alternate_greetings', v => Array.isArray(v) ? v : undefined),
                    examples: text(raw, 'mes_example'), version: text(raw, 'character_version'),
                },
            };
        },
    },
    botbooru: {
        sorts: { get latest() { return clLocaleLabel("ui.latest-74aca8d4"); }, get favorites() { return clLocaleLabel("ui.most-favorites-86309784"); }, get views() { return clLocaleLabel("ui.most-views-677ed423"); }, get downloads() { return clLocaleLabel("ui.most-downloads-cb47d838"); } },
        options: { get excludeTags() { return clLocaleLabel("ui.exclude-tags-comma-separated-8a4b9749"); }, get minimumTokens() { return clLocaleLabel("ui.minimum-tokens-b8d0c7e6"); }, get hideAi() { return clLocaleLabel("ui.hide-ai-content-ede95c89"); } },
        get tagsHelp() { return clLocaleLabel("ui.adds-tag-terms-to-botbooru-s-4e0f17bc"); },
        async search({ query, options, page, signal, request }) {
            const offset = (page - 1) * size;
            const tagTerm = tag => tag.replace(/\s+/g, '_');
            const q = [query, ...options.tags.map(tagTerm), ...options.excludeTags.map(tag => '-' + tagTerm(tag))].filter(Boolean).join(' ');
            const result = await fetchBotbooruPosts({
                q, sort: options.sort, limit: size, offset, signal, request, publicOnly: true,
                sfwOnly: true, minTokens: options.minimumTokens, hideAi: options.hideAi,
            });
            if (!Array.isArray(result?.posts)) throw new Error('Botbooru returned an invalid search response');
            return {
                items: result.posts.filter(post => !botTags(post.tags)?.some(tag => /^(nsfw|nsfl)$/i.test(tag))).map(post =>
                    normalize('botbooru', post.id, post.character_name, getBotbooruWriterTag(post) || post.uploader_name, post, {
                        tags: botTags(post.tags), intro: post.creator_notes_excerpt, publicDefinition: undefined,
                    })).filter(Boolean),
                hasMore: result.posts.length > 0 && offset + result.posts.length < (result.total ?? offset + size + (result.posts.length === size ? 1 : 0)),
            };
        },
        async details(item, signal, _api, request) {
            const post = await fetchBotbooruPost(item.id, { signal, request, publicOnly:true });
            if (!post || String(post.id) !== item.id) throw new Error('Public details unavailable');
            const raw = botbooruPublicCardFields(post);
            return {
                comparisonFields:raw,
                fields: {
                    name: text(raw, 'character_name') ?? item.name,
                    author: raw.creator || item.author || undefined,
                    tags: raw.tags, summary: text(raw, 'creator_notes', 'tagline'),
                    definition: text(raw, 'description'), personality: text(raw, 'personality'), scenario: text(raw, 'scenario'),
                    greeting: text(raw, 'first_mes'), alternates: list(raw, 'alternate_greetings', v => Array.isArray(v) ? v : undefined),
                    examples: text(raw, 'mes_example'), version: text(raw, 'character_version'),
                },
            };
        },
    },
};

export function discoveryAvatar(item) {
    switch (item.provider) {
        case 'spicychat': return item.raw.avatar;
        case 'chartavern': return getAvatarUrl(item.id);
        case 'botbooru': return item.raw.filename ? getBotbooruPreviewUrl(item.raw.filename, item.raw.card_image_revision) : null;
    }
}

/** Each adapter owns transport options, normalization and remote cursor semantics. */
export function createDiscoveryAdapters(providers, api) {
    return providers.filter(provider => own(sources, provider.id)).map(provider => {
        const source = sources[provider.id];
        return {
            id: provider.id, name: provider.name, provider,
            sorts: source.sorts, options: source.options, get tagsHelp() { return source.tagsHelp; },
            globalMature: !!source.globalMature, publicFilter: !!source.publicFilter,
            canPreview: provider.supportsInAppPreview, canImport: provider.supportsImport,
            search: ({ query, filters, page, signal, request }) => source.search({
                query, page, signal, request, options: { tags: [], excludeTags: [], ...filters[provider.id] },
            }, api),
            details: (item, signal, request) => source.details(item, signal, api, request),
            linkKey: link => provider.id === 'chartavern' ? link.fullPath : link.id,
        };
    });
}
