/** Provider contracts are used locally; this module never requests source URLs. */
export function inspectProviderLinks(card, providers) {
    const links = [], sources = [], linkProblems = [];
    const extensions = card?.data?.extensions;
    const data = card?.data;
    let linkKnown = !!data && typeof data === 'object' && !Array.isArray(data) && (extensions == null || typeof extensions === 'object' && !Array.isArray(extensions));
    const problem = (provider, suffix, severity, reason, evidence) => {
        linkProblems.push({ code: `${suffix}:${provider.id}`, severity, reason: `${provider.name || provider.id} ${reason}`, evidence });
        linkKnown = false;
    };
    for (const provider of providers) {
        let info;
        try { info = provider.getLinkInfo(card); }
        catch (_) { problem(provider, 'link-check-unavailable', 'unavailable', 'source metadata could not be checked.', null); continue; }
        const meta = extensions?.[provider.id];
        if (meta != null && (typeof meta !== 'object' || Array.isArray(meta))) problem(provider, 'invalid-source-metadata', 'unavailable', 'source metadata is not an object.', meta);
        if (!info && meta && typeof meta === 'object' && !Array.isArray(meta) && Object.keys(meta).length > 0) {
            const evidence = meta;
            problem(provider, 'unrecognized-link', 'unavailable', 'source metadata could not be recognized.', evidence);
        }
        if (!info) continue;
        if (typeof info !== 'object' || Array.isArray(info)) { problem(provider, 'invalid-link-info', 'unavailable', 'link information is not an object.', info); continue; }
        links.push({ ...info, providerId: provider.id }); sources.push(provider.name || provider.id);
        let url;
        try { url = provider.getCharacterUrl?.(info); }
        catch (_) { problem(provider, 'source-address-unavailable', 'unavailable', 'source address could not be constructed.', info); continue; }
        if (!url) { problem(provider, 'source-address-unavailable', 'unavailable', 'does not expose an address for local validation.', info); continue; }
        try { const parsed = new URL(url); if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Invalid protocol'); }
        catch (_) { problem(provider, 'invalid-source-address', 'unavailable', 'source address has an invalid format.', url); continue; }
        try {
            if (provider.supportsImport && (!provider.canHandleUrl(url) || !provider.parseUrl(url))) {
                problem(provider, 'unrecognized-source-address', 'unavailable', 'source address is not recognized by its URL parser.', url);
            }
        } catch (_) { problem(provider, 'source-address-unavailable', 'unavailable', 'source address could not be checked by its URL parser.', url); }
    }
    return { links, sources: [...new Set(sources)], linkProblems, linkKnown };
}
