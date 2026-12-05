'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./harness.cjs');

test('exported provider diagnostics contain category and status without upstream body, message or credential flags', async () => {
    const { context, functions } = fixture({ globals: {
        gatherEnvInfo: async () => ({ cl: '7.12.0', helper: '1.12.14', st: '1.19.1', corsProxy: true, basicAuth: false }),
        onOff: value => value ? 'on' : 'off',
        navigator: { userAgent: 'Synthetic browser', onLine: true },
        isMobileMode: () => false,
        CoreAPI: { isStShallowMode: () => false },
    } });
    functions('modules/providers/provider-utils.js', 'buildBrowseErrorReport');
    const report = await context.buildBrowseErrorReport({
        provider: 'fixture', view: 'browse', time: 'fixture-time',
        error: { classified: true, status: 401, message: 'SYNTHETIC_SECRET_ERROR', bodySnippet: 'SYNTHETIC_SECRET_BODY' },
        flags: { auth: true, credential: 'SYNTHETIC_SECRET_FLAG' },
    });
    assert.match(report, /error category: provider request/);
    assert.match(report, /http: 401/);
    assert.match(report, /settings: auth=true/);
    assert.doesNotMatch(report, /SYNTHETIC_SECRET_/);
});