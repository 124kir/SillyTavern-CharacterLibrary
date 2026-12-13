// Translate known provider requests to the acceptance fixture. Native fetch
// still enforces method, redirects, cancellation and streaming response handling.
const upstream = new URL(process.env.CL_PROVIDER_FIXTURE);
const stand = new URL(process.env.CL_PROVIDER_STAND);
for (const url of [upstream, stand]) {
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.username || url.password) {
        throw new Error('Acceptance services must use local loopback addresses');
    }
}
const fixtures = new Set([
    'datacat.run', 'civitai.com', 'civitai.red', 'www.pixiv.net', 'i.pximg.net',
    'saucepan.ai', 'www.dropbox.com', 'imgchest.com', 'auth.pygmalion.chat', 'botbooru.com',
]);
const nativeFetch = globalThis.fetch;
globalThis.fetch = (input, options = {}) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.origin === stand.origin) return nativeFetch(url, options);
    if (url.protocol !== 'https:' || url.port || url.username || url.password || !fixtures.has(url.hostname)) {
        throw new Error('Provider destination outside the acceptance fixture');
    }
    const mapped = new URL('/' + url.hostname + url.pathname + url.search, upstream);
    return nativeFetch(mapped, options);
};
