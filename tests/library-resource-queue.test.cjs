'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, deferred } = require('./harness.cjs');

function resourceQueue() {
    const { context, functions } = fixture();
    functions('extras/cl-helper/index.js', 'createLibraryResourceQueue');
    return context.createLibraryResourceQueue();
}

test('reserves an interactive slot, bounds a profile and cancels queued background work', async () => {
    const run = resourceQueue();
    const held = deferred();
    const foreground = deferred();
    const background = run('a', () => held.promise, { background: true });
    const abort = new AbortController();
    const cancelled = run('a', () => assert.fail('cancelled work started'), { background: true, signal: abort.signal });
    const result = run('b', () => foreground.promise);
    const queued = Array.from({ length: 23 }, () => run('a', () => 'ok'));
    await assert.rejects(run('a', () => assert.fail('excess work started')), { status: 503 });
    const rejected = assert.rejects(cancelled, { name: 'AbortError' });
    abort.abort();
    await rejected;
    foreground.resolve('interactive');
    assert.equal(await result, 'interactive');
    assert.equal((await Promise.all(queued)).length, 23);
    held.resolve();
    await background;
});

test('gives waiting background work a turn and releases slots on failure', async () => {
    const run = resourceQueue();
    const gate = deferred();
    const events = [];
    const hold = [run('a', () => gate.promise), run('a', () => gate.promise)];
    const background = run('b', () => events.push('background'), { background: true });
    const other = Array.from({ length: 8 }, (_, index) => run('a', () => {
        events.push('foreground-' + index);
        if (!index) throw new Error('simulated failure');
    }));
    const failed = assert.rejects(other[0], /simulated failure/);
    gate.resolve();
    await Promise.all([...hold, background, failed, ...other.slice(1)]);
    assert(events.indexOf('background') <= 4);
    assert.equal(await run('b', () => 'available'), 'available');
});

test('defers new background slices during interactive reads and lets each profile progress', async () => {
    const run = resourceQueue();
    const finishInteractive = run.holdInteractive();
    const events = [];
    const first = run('a', () => events.push('a1'), { background:true });
    const second = run('a', () => events.push('a2'), { background:true });
    const other = run('b', () => events.push('b1'), { background:true });
    try {
        await run('interactive', () => events.push('interactive'));
        assert.deepEqual(events, ['interactive']);
        await Promise.all([first, second, other]);
        assert.deepEqual(events, ['interactive', 'a1', 'b1', 'a2']);
    } finally { finishInteractive(); }
});
