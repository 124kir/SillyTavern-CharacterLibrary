/** Provider code registers discovery capabilities only for a verified catalog contract.
 *  A native provider, login setting or stored key alone adds no search capability.
 */
export function createDiscoveryAdapters(providers, api) {
    return providers.filter(provider => typeof provider.discovery?.search === 'function'
        && typeof provider.discovery.details === 'function').map(provider => {
        const source = provider.discovery;
        return {
            id: provider.id, name: provider.name, provider,
            sorts: source.sorts ?? {}, options: source.options ?? {},
            get tagsHelp() { return source.tagsHelp ?? ''; },
            globalMature: !!source.globalMature, publicFilter: !!source.publicFilter,
            canPreview: !!source.canPreview && provider.supportsInAppPreview,
            canImport: !!source.canImport && provider.supportsImport,
            search: ({ query, filters, page, signal, request }) => source.search({
                query, page, signal, request, options: { tags: [], excludeTags: [], ...filters?.[provider.id] },
            }, api),
            details: (item, signal, request) => source.details(item, signal, api, request),
            linkKey: link => source.linkKey?.(link) ?? link.id,
            avatar: item => source.avatar?.(item),
        };
    });
}
