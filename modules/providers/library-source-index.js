const pathProviders = new Set(['chartavern', 'chub']);
const safeId = value => (typeof value === 'string' || Number.isSafeInteger(value)) ? String(value).trim() : '';

export function sourceKey(provider, link) {
    if (!link) return '';
    if (pathProviders.has(provider)) return safeId(link.fullPath).toLowerCase();
    const id = safeId(link.id);
    if (provider === 'datacat' && id) return (link.sourceKind === 'saucepan' ? 'saucepan:' : 'janitor:') + id;
    return id;
}

function publicAddress(provider, value) {
    if (typeof value !== 'string' || !value) return null;
    try {
        const url = new URL(value);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
        url.search = '';
        url.hash = '';
        if (!provider.canHandleUrl(url.href)) return null;
        const parsed = provider.parseUrl(url.href);
        if (!parsed) return null;
        return { url: url.href, id: safeId(typeof parsed === 'object' ? parsed.id : parsed),
            path: safeId(typeof parsed === 'object' ? parsed.fullPath ?? parsed.path : parsed).toLowerCase() };
    } catch { return null; }
}

function describe(provider, char) {
    const { id } = provider;
    const metadata = (char.data?.extensions ?? char.extensions)?.[id];
    const aliases = new Set();
    provider.browseView?._extractProviderIds?.(char, aliases);
    const link = provider.getLinkInfo(char);
    const key = sourceKey(id, link);
    if (key) aliases.add(key);
    if (!aliases.size && metadata == null && !link) return null;
    let canonical;
    try { canonical = link && publicAddress(provider, provider.getCharacterUrl?.(link)); } catch { canonical = null; }
    const supplied = publicAddress(provider, metadata?.url ?? metadata?.post_url);
    const externalId = safeId(link?.id);
    const contradicts = supplied && key && id !== 'datacat' &&
        (pathProviders.has(id) ? supplied.path && supplied.path !== key : supplied.id && supplied.id !== externalId && supplied.id !== safeId(link?.fullPath));
    const conflictingAlias = pathProviders.has(id) && aliases.size > 1;
    return {
        avatar: char.avatar, revision: char._sourceRevision ?? null, provider: id, externalId, key: key || [...aliases][0],
        url: canonical?.url ?? supplied?.url ?? null, aliases: [...aliases].filter(Boolean).map(String),
        state: contradicts || conflictingAlias ? 'conflict' : char.stale || char.catalogState && char.catalogState !== 'current' || !aliases.size
            ? 'unknown' : 'confirmed',
    };
}

/** Derived from the profile's confirmed catalog projection. A key can have several owners. */
export function createLibrarySourceIndex(getProviders) {
    const byAvatar = new Map(), byProvider = new Map(), browseLookups = new Map();
    const bucket = provider => {
        if (!byProvider.has(provider)) byProvider.set(provider, new Map());
        return byProvider.get(provider);
    };
    const keys = link => {
        const result = link.aliases.map(key => 'alias:' + key);
        if (link.externalId && pathProviders.has(link.provider)) result.push('id:' + link.externalId);
        if (link.url && link.provider !== 'datacat') result.push('url:' + link.url);
        return result;
    };
    function remove(avatar) {
        for (const link of byAvatar.get(avatar) ?? []) {
            const index = bucket(link.provider);
            for (const key of keys(link)) {
                const owners = index.get(key);
                owners?.delete(link);
                if (owners?.size === 0) index.delete(key);
            }
        }
        byAvatar.delete(avatar);
    }
    function upsert(char) {
        if (!char?.avatar) return;
        remove(char.avatar);
        const links = [];
        for (const provider of getProviders()) {
            let link;
            try { link = describe(provider, char); } catch { continue; }
            if (!link) continue;
            links.push(link);
            const index = bucket(link.provider);
            for (const key of keys(link)) {
                if (!index.has(key)) index.set(key, new Set());
                index.get(key).add(link);
            }
        }
        if (links.length) byAvatar.set(char.avatar, links);
    }
    function reset(chars) {
        byAvatar.clear();
        byProvider.clear();
        for (const char of chars) upsert(char);
    }
    function probe(provider, link) {
        const index = byProvider.get(provider.id);
        const key = sourceKey(provider.id, link);
        const suppliedId = safeId(link?.id);
        const id = pathProviders.has(provider.id) && suppliedId.toLowerCase() === key ? '' : suppliedId;
        const address = link?.url && publicAddress(provider, link.url);
        const candidates = new Set(index?.get('alias:' + key));
        if (address) for (const item of index?.get('url:' + address.url) ?? []) candidates.add(item);
        if (pathProviders.has(provider.id) && id) {
            for (const item of index?.get('id:' + id) ?? []) candidates.add(item);
        }
        const matches = [];
        const conflicts = [];
        let unknown = !key && !address;
        for (const candidate of candidates) {
            const sameKey = !key || candidate.aliases.includes(key);
            const compatibleId = !pathProviders.has(provider.id) || !id || !candidate.externalId || id === candidate.externalId;
            const target = { avatar: candidate.avatar, revision: candidate.revision };
            if (candidate.state === 'conflict' || !sameKey || !compatibleId) conflicts.push(target);
            else if (candidate.state === 'confirmed') matches.push(target);
            else unknown = true;
        }
        return { state: matches.length ? 'confirmed' : conflicts.length ? 'conflict' : unknown ? 'unknown' : 'absent', matches, conflicts };
    }
    function browseIds(provider) {
        if (!browseLookups.has(provider)) browseLookups.set(provider, {
            has(key) {
                for (const link of byProvider.get(provider)?.get('alias:' + key) ?? []) if (link.state === 'confirmed') return true;
                return false;
            },
            get size() { return byProvider.get(provider)?.size ?? 0; },
        });
        return browseLookups.get(provider);
    }
    return { reset, upsert, remove, probe, browseIds };
}
