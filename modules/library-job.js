/** Common status for existing executors. The executor owns scheduling and persistence. */
export function createLibraryJob({ id, owner = null, type, state = 'queued' }) {
    return {
        id, owner, type, state,
        progress: { phase: 'waiting', done: 0, total: 0 },
        result: null,
        error: '',
        resumable: true,
    };
}

export function createLibraryReadJob(type) {
    const controller = new AbortController();
    return {
        ...createLibraryJob({ id:newLibraryJobId(), type, state:'running' }),
        signal:controller.signal,
        abort:() => controller.abort(),
    };
}

export function newLibraryJobId() {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = [...bytes].map(byte => byte.toString(16).padStart(2,'0')).join('');
    return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}

export function withLibraryMediaJob(owner, options, run) {
    const locks = globalThis.navigator?.locks;
    if (!locks || !owner) {
        if (options.ifAvailable) throw new Error('Media lock unavailable');
        return run();
    }
    return locks.request('character-library:media:' + owner, options, lock => {
        if (!lock) throw new Error('A media job is already running');
        return run();
    });
}
