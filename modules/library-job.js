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
