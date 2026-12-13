// Synchronous companion to library.js. All inputs are local card summaries
// and a snapshot of the grid controls; this file never reads the DOM or storage.
const LibraryGrid = (() => {
    const PROVIDER_PREFIXES = {
        chub: 'chub', janitorai: 'janitorai', jai: 'janitorai', janny: 'jannyai',
        charactertavern: 'chartavern', ct: 'chartavern', pygmalion: 'pygmalion',
        wyvern: 'wyvern', datacat: 'datacat', dc: 'datacat', saucepan: 'saucepan',
        botbooru: 'botbooru', bb: 'botbooru', spicychat: 'spicychat',
    };

    // Last value wins. All provider aliases and "linked" share one constraint.
    // Unknown prefixes and whitespace inside free text remain searchable.
    function parseQuery(raw) {
        const filters = {};
        let text = raw;
        for (const [, token, key, input] of raw.matchAll(/(?:^|\s)(([a-z]+):(\S+))/gi)) {
            const prefix = key.toLowerCase();
            const value = input.toLowerCase();
            switch (prefix) {
                case 'creator': case 'version': case 'gallery': case 'uid': case 'playlist':
                    filters[prefix] = value;
                    break;
                case 'favorite': case 'fav':
                    filters.favorite = value;
                    break;
                default:
                    if (prefix !== 'linked' && !Object.hasOwn(PROVIDER_PREFIXES, prefix)) continue;
                    filters.link = {
                        provider: PROVIDER_PREFIXES[prefix],
                        wanted: value === 'yes' || value === 'true' || value === 'linked',
                    };
            }
            text = text.replace(token, '');
        }
        filters.text = text.trim().toLowerCase();
        return filters;
    }

    function matchesValue(value, query) {
        if (query === 'none' || query === 'empty') return !value;
        return (value || '').toLowerCase().includes(query);
    }

    function matchesPlaylist(playlists, query) {
        if (query === 'none' || query === 'empty') return playlists.length === 0;
        if (query === 'any' || query === 'yes') return playlists.length > 0;
        return playlists.some(playlist => playlist.name.toLowerCase().includes(query));
    }

    function matchesTags(tags, selected, mode) {
        if (mode !== 'all') return tags.some(tag => selected.has(tag));
        for (const tag of selected) if (!tags.includes(tag)) return false;
        return true;
    }

    function matchesUsage(date, usage, monthStart) {
        // Unknown activity must not be interpreted as a known unused card.
        if (usage === 'unused') return date === 0;
        return Number(date) > (usage === 'month' ? monthStart : 0);
    }

    function filter(cards, {
        query, fields, ranks, usage, collection, playlistAvatars, favoritesOnly,
        advanced, tagFilters, includeMode, excludeMode,
    }, { providers, playlistsFor, isFavorite, getTags }) {
        const { creator, version, gallery, uid, favorite, link, playlist, text } = parseQuery(query);
        const linkSource = link?.provider ? providers?.getProvider(link.provider) : providers;
        const wantFavorite = favorite === 'yes' || favorite === 'true';
        const rejectFavorite = favorite === 'no' || favorite === 'false';
        const monthStart = Date.now() - 30 * 86400000;
        const included = new Set();
        const excluded = new Set();
        for (const [tag, state] of tagFilters) {
            if (state === 'include') included.add(tag);
            if (state === 'exclude') excluded.add(tag);
        }

        return cards.filter(card => {
            if (ranks && !ranks.has(card.avatar)) return false;
            if (usage && !matchesUsage(card.date_last_chat, usage, monthStart)) return false;
            if (collection && !collection(card)) return false;
            if (creator && !card._lowerCreator.includes(creator)) return false;
            if (version && !matchesValue(card.character_version || card.data?.character_version, version)) return false;
            if (gallery && !matchesValue(card.data?.extensions?.gallery_id, gallery)) return false;
            if (uid && !matchesValue(card.data?.extensions?.version_uid, uid)) return false;
            if ((wantFavorite || favoritesOnly) && !isFavorite(card)) return false;
            if (rejectFavorite && isFavorite(card)) return false;
            if (link && Boolean(linkSource?.getLinkInfo(card)) !== link.wanted) return false;
            if (playlist && !matchesPlaylist(playlistsFor(card.avatar) || [], playlist)) return false;
            if (playlistAvatars && !playlistAvatars.has(card.avatar)) return false;
            if (advanced && !advanced(card)) return false;
            if (text && !fields.some(field => card[field]?.includes(text))) return false;
            if (included.size || excluded.size) {
                const tags = getTags(card);
                if (excluded.size && matchesTags(tags, excluded, excludeMode)) return false;
                if (included.size && !matchesTags(tags, included, includeMode)) return false;
            }
            return true;
        });
    }

    function compareTokens(a, b, descending) {
        const left = a._tokenEstimate, right = b._tokenEstimate;
        // A shallow card with an unknown count sorts last in both directions.
        if (left == null || right == null) return Number(left == null) - Number(right == null);
        return descending ? right - left : left - right;
    }

    // Hash only the avatar and seed, so filtering or loading more cards cannot
    // change the relative order. A new seed starts with its own empty cache.
    function randomOrder(seed) {
        const keys = new Map();
        function key(avatar) {
            if (!avatar) return 0;
            if (keys.has(avatar)) return keys.get(avatar);
            let hash = 2166136261;
            for (let i = 0; i < avatar.length; i++) hash = Math.imul(hash ^ avatar.charCodeAt(i), 16777619);
            hash ^= seed;
            hash = Math.imul(hash ^ (hash >>> 16), 0x7feb352d);
            hash = Math.imul(hash ^ (hash >>> 15), 0x846ca68b);
            const value = (hash ^ (hash >>> 16)) >>> 0;
            keys.set(avatar, value);
            return value;
        }
        return (a, b) => key(a.avatar) - key(b.avatar) || String(a.avatar).localeCompare(String(b.avatar));
    }

    let shuffle;
    function sortOrder(type, seed) {
        switch (type) {
            case 'name_asc': return (a, b) => a.name.localeCompare(b.name);
            case 'name_desc': return (a, b) => b.name.localeCompare(a.name);
            case 'date_new': return (a, b) => b._dateAdded - a._dateAdded;
            case 'date_old': return (a, b) => a._dateAdded - b._dateAdded;
            case 'created_new': return (a, b) => b._createDate - a._createDate;
            case 'created_old': return (a, b) => a._createDate - b._createDate;
            case 'tokens_high': return (a, b) => compareTokens(a, b, true);
            case 'tokens_low': return (a, b) => compareTokens(a, b, false);
            case 'random':
                if (!shuffle || shuffle.seed !== seed) shuffle = { seed, compare: randomOrder(seed) };
                return shuffle.compare;
            default: return () => 0;
        }
    }

    function comparator(type, { ranks, seed, favoritesFirst, isFavorite }) {
        if (ranks && type === 'relevance') {
            return (a, b) => (ranks.get(a.avatar)?.rank ?? Infinity) - (ranks.get(b.avatar)?.rank ?? Infinity);
        }
        const compare = sortOrder(type, seed);
        if (!favoritesFirst) return compare;
        return (a, b) => Number(isFavorite(b)) - Number(isFavorite(a)) || compare(a, b);
    }

    return { filter, comparator };
})();
