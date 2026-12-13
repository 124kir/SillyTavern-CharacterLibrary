const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = file => readFileSync(path.join(__dirname, '..', file), 'utf8').replace(/\r\n/g, '\n');
const quietConsole = { ...console, error() {}, warn() {} };

function fixture({ real = [], stubs = {}, globals = {} } = {}) {
    const context = vm.createContext({
        URL, URLSearchParams, AbortController, Response, structuredClone, setTimeout, clearTimeout,
        console: quietConsole, ...globals,
    });
    const modules = new Map();
    const unexpected = name => () => { throw new Error('Unexpected dependency call: ' + name); };

    function link(specifier, parent) {
        const file = path.posix.normalize(path.posix.join(path.posix.dirname(parent.identifier), specifier));
        if (modules.has(file)) return modules.get(file);
        if (real.includes(file) || ['extras/cl-helper/fingerprint-algorithms.js', 'modules/providers/library-source-index.js', 'modules/library-job.js'].includes(file) || /^modules\/(?:i18n\.js|locales\/[a-z]+\.js)$/.test(file)) return actual(file);
        const declaration = source(parent.identifier).split('\n')
            .find(line => line.startsWith('import ') && line.includes("'" + specifier + "'"));
        const names = declaration?.match(/\{([^}]+)\}/)?.[1].split(',').map(entry => entry.trim().split(' ')[0]) || [];
        const exports = { ...Object.fromEntries(names.map(name => [name, unexpected(name)])), ...stubs[file] };
        const module = new vm.SyntheticModule(Object.keys(exports), function () {
            for (const [name, value] of Object.entries(exports)) this.setExport(name, value);
        }, { context, identifier: file });
        modules.set(file, module);
        return module;
    }

    function actual(file, extra = '') {
        const module = new vm.SourceTextModule(source(file) + extra, { context, identifier: file });
        modules.set(file, module);
        return module;
    }

    async function load(file, extra) {
        const module = modules.get(file) || actual(file, extra);
        if (module.status === 'unlinked') await module.link(link);
        if (module.status === 'linked') await module.evaluate();
        return module.namespace;
    }

    function functions(file, ...names) {
        for (const name of names) {
            const text = source(file);
            const start = text.search(new RegExp('^(?:async )?function ' + name + '\\(', 'm'));
            if (start < 0) throw new Error('Missing function ' + name);
            vm.runInContext(text.slice(start, text.indexOf('\n}', start) + 2), context);
        }
    }

    return { context, load, functions };
}

function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
    return { promise, resolve, reject };
}

module.exports = { source, fixture, deferred };
