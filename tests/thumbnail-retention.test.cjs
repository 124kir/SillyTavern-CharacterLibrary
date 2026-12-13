'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./harness.cjs');

test('thumbnail retention removes expired files and oldest excess bytes', () => {
    const { context, functions } = fixture();
    functions('extras/cl-helper/index.js', 'thumbnailEvictions');
    const files = [
        { name: 'new', bytes: 5, mtime: 20 },
        { name: 'expired', bytes: 2, mtime: 5 },
        { name: 'old', bytes: 3, mtime: 15 },
    ];
    const retainedLimit = context.thumbnailEvictions(files, 5, 10);
    assert.deepEqual(Array.from(retainedLimit, row => row.name), ['expired', 'old']);
    const ageLimit = context.thumbnailEvictions(files, 20, 10);
    assert.deepEqual(Array.from(ageLimit, row => row.name), ['expired']);
});