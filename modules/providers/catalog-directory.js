import { bindText } from '../i18n.js';
import { ProviderBase } from './provider-interface.js';

// Hosts and card paths belong to the normal browser UI. Only an explicit,
// provider-supported import can be handed to SillyTavern's import endpoint.
const catalogs = [
    ['botbooru', 'Botbooru', 'https://botbooru.com', '/character/'],
    ['chartavern', 'CharacterTavern', 'https://character-tavern.com', '/character/', true],
    ['chub', 'Chub', 'https://chub.ai', '/characters/', true],
    ['datacat', 'DataCat', 'https://datacat.run', '/characters/'],
    ['janitorai', 'JanitorAI', 'https://janitorai.com', '/characters/'],
    ['jannyai', 'JannyAI', 'https://jannyai.com', '/characters/'],
    ['pygmalion', 'Pygmalion', 'https://pygmalion.chat', '/character/'],
    ['saucepan', 'Saucepan', 'https://saucepan.ai', '/companion/'],
    ['spicychat', 'SpicyChat', 'https://spicychat.ai', '/chatbot/'],
    ['wyvern', 'Wyvern', 'https://app.wyvern.chat', '/characters/'],
];
const segment = value => /^[a-z0-9][a-z0-9_.-]{0,159}$/i.test(value);
const authorizedImports = {
    chub: /^\/characters\/[a-z0-9][a-z0-9_.-]*\/[a-z0-9][a-z0-9_.-]*\/?$/i,
    botbooru: /^\/download\/png\/\d+\/?$/,
};
const additionalCatalogHosts = ['characterhub.org', 'jani.com', 'wyvern.chat'];

class CatalogDirectoryProvider extends ProviderBase {
    constructor([id, name, origin, cardPath, splitPath]) {
        super();
        this.catalog = { id, name, origin, cardPath, splitPath };
    }

    get id() { return this.catalog.id; }
    get name() { return this.catalog.name; }

    getLinkInfo(char) {
        const info = char?.data?.extensions?.[this.id] ?? char?.extensions?.[this.id];
        if (!info) return null;
        const rawId = info.id ?? (this.id === 'botbooru' ? info.post_id : info.path);
        const id = typeof rawId === 'string' || typeof rawId === 'number' ? String(rawId) : '';
        const fullPath = this.catalog.splitPath
            ? (info.fullPath || info.full_path || info.path)
            : this.id === 'jannyai' && info.slug && segment(info.slug) ? id + '_' + info.slug : id;
        if (typeof fullPath !== 'string' || !this.validPath(fullPath)) return null;
        return { providerId: this.id, id: id || null, fullPath, linkedAt: info.linkedAt ?? null };
    }

    validPath(path) {
        const parts = path.split('/');
        return parts.length === (this.catalog.splitPath ? 2 : 1) && parts.every(segment)
            && (this.id !== 'botbooru' || /^\d+$/.test(path));
    }

    getCharacterUrl(link) {
        const path = link?.fullPath;
        if (typeof path !== 'string' || !this.validPath(path)) return null;
        return this.catalog.origin + this.catalog.cardPath + path.split('/').map(encodeURIComponent).join('/');
    }

    openLinkUI(char) { this._coreAPI.openProviderLinkModal?.(char); }

    get supportsLinkStats() { return false; }

    setLinkInfo(char, link) {
        if (!link) {
            if (char.data?.extensions) delete char.data.extensions[this.id];
            if (char.extensions) delete char.extensions[this.id];
            return;
        }
        const path = link?.fullPath;
        if (!authorizedImports[this.id] || typeof path !== 'string' || !this.validPath(path)) return;
        const extensions = (char.data ?? char).extensions ??= {};
        extensions[this.id] = this.id === 'chub'
            ? { fullPath: path, linkedAt: new Date().toISOString() }
            : { id: path, linkedAt: new Date().toISOString() };
    }

    renderView() { return '<section class="browse-section" data-catalog-directory></section>'; }

    activate(container) {
        const section = container.querySelector('[data-catalog-directory]');
        const heading = document.createElement('h2');
        heading.textContent = this.name;
        const notice = bindText(document.createElement('p'), authorizedImports[this.id]
            ? 'catalog.explicit-import' : 'catalog.file-import');
        const browse = bindText(document.createElement('a'), 'catalog.open-site');
        browse.href = this.catalog.origin;
        browse.target = '_blank';
        browse.rel = 'noopener noreferrer';
        const importButton = bindText(document.createElement('button'), 'ui.import');
        importButton.type = 'button';
        importButton.className = 'action-btn secondary';
        importButton.addEventListener('click', () => this._coreAPI.openCatalogImport?.(!!authorizedImports[this.id]));
        section.replaceChildren(heading, notice, browse, ' ', importButton);
    }
}

export function registerCatalogDirectory(registry) {
    for (const config of catalogs) registry.registerProvider(new CatalogDirectoryProvider(config));
}

/** null means this is not a known catalog URL. A matched but unavailable URL fails closed. */
export function classifyCatalogImport(text) {
    let url;
    try { url = new URL(text); } catch { return null; }
    const matchesHost = root => url.hostname === root || url.hostname.endsWith('.' + root);
    const catalog = catalogs.find(([, , origin]) => matchesHost(new URL(origin).hostname));
    if (!catalog && !additionalCatalogHosts.some(matchesHost)) return null;
    const [id, , origin] = catalog ?? [];
    const allowed = url.origin === origin && !url.username && !url.password
        && authorizedImports[id]?.test(url.pathname);
    if (!allowed) return { available: false };
    // Chub links have no import query. Botbooru's export may select the tag mode.
    const tagMode = url.searchParams.get('tags');
    url.search = '';
    url.hash = '';
    if (id === 'botbooru' && ['original', 'botbooru'].includes(tagMode)) url.searchParams.set('tags', tagMode);
    const path = url.pathname.split('/').filter(Boolean);
    const source = id === 'chub' ? path.slice(1).join('/') : path.at(-1);
    return { available: true, url: url.href, provider: id, source };
}
