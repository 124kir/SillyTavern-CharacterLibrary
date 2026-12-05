'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { Agent: HttpAgent } = require('node:http');
const { Agent: HttpsAgent } = require('node:https');
const { fixture } = require('./harness.cjs');

const stand = path.resolve(process.env.CL_PERF_ST || path.join(__dirname, '../../acceptance-st'));
const ipaddr = require(require.resolve('ipaddr.js', { paths: [stand] }));
const publicAddress = { address: '93.184.215.14', family: 4 };
const privateAddress = { address: '127.0.0.1', family: 4 };

function mediaFixture() {
    const { context, functions } = fixture({ globals: {
        Buffer, HttpAgent, HttpsAgent, mediaRedirectStatuses: new Set([301, 302, 303, 307, 308]),
        CL_MEDIA_LIMIT: 50 * 1024 * 1024,
        thumbError: (status, message) => Object.assign(new Error(message), { status }),
    } });
    functions('extras/cl-helper/index.js', 'mediaTarget', 'fetchPublicMedia');
    return context;
}

function resolvePinned(agent, hostname) {
    return new Promise((resolve, reject) => {
        agent.options.lookup(hostname, { all: true }, (error, records) => error ? reject(error) : resolve(records));
    });
}

test('revalidates each media redirect and pins the transport to its vetted resolution', async () => {
    const { fetchPublicMedia } = mediaFixture();
    const seen = [];
    const domains = [];
    const signal = new AbortController().signal;
    const transport = {
        ipaddr,
        lookup: async host => { domains.push(host); return [publicAddress]; },
        fetch: async (target, options) => {
            try {
                assert.equal(options.redirect, 'manual');
                assert.equal(options.signal, signal);
                assert.deepEqual(Object.keys(options.headers), ['Accept']);
                assert.deepEqual(Array.from(await resolvePinned(options.agent, target.hostname)), [publicAddress]);
                await assert.rejects(resolvePinned(options.agent, 'different.invalid'), /host changed/);
                seen.push(target.hostname);
                return { status: seen.length === 1 ? 302 : 200,
                    headers: new Headers({ location: 'https://cdn.fixture.invalid/image.png' }) };
            } finally { options.agent.destroy(); }
        },
    };
    assert.equal((await fetchPublicMedia('https://media.fixture.invalid/start', signal, transport)).status, 200);
    assert.deepEqual(domains, ['media.fixture.invalid', 'cdn.fixture.invalid']);
    assert.deepEqual(seen, domains);
});

test('rejects credentials, nonstandard ports, mixed DNS answers and private redirect targets', async () => {
    const { fetchPublicMedia } = mediaFixture();
    const signal = new AbortController().signal;
    let requests = 0;
    const transport = {
        ipaddr,
        lookup: async host => host.startsWith('mixed.') ? [publicAddress, privateAddress] : [publicAddress],
        fetch: async (_target, options) => {
            requests++;
            options.agent.destroy();
            return { status: 302, headers: new Headers({ location: 'https://127.0.0.1/fixture.png' }) };
        },
    };
    for (const url of ['https://fixture:synthetic@media.fixture.invalid/file', 'https://media.fixture.invalid:8080/file',
        'https://mixed.fixture.invalid/file']) {
        await assert.rejects(fetchPublicMedia(url, signal, transport), { status: 403 });
    }
    assert.equal(requests, 0);
    await assert.rejects(fetchPublicMedia('https://media.fixture.invalid/file', signal, transport), { status: 403 });
    assert.equal(requests, 1);
});