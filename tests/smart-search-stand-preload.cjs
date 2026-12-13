// Keep ordinary acceptance network blocking. Only the two endpoints of the isolated Ollama fixture are allowed.
const nativeFetch = globalThis.fetch;
require('./cleanup-stand-preload.cjs');
const fixtures = globalThis.fetch;
const port = Number(process.env.CL_SMART_SEARCH_OLLAMA_PORT);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Invalid isolated embedding port');
const origin = 'http://127.0.0.1:' + port;
globalThis.fetch = (input, options) => {
    const url = new URL(input instanceof Request ? input.url : input);
    return url.origin === origin && ['/api/tags','/api/embed'].includes(url.pathname)
        ? nativeFetch(input,options) : fixtures(input,options);
};
