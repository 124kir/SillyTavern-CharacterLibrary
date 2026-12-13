// Client pacing for complete Botbooru card downloads, independent of the service quota.
const MIN_INTERVAL_MS = 3000;
const FALLBACK_COOLDOWN_MS = 15000;
const MAX_RETRIES = 2;
const MAX_PENDING = 50;

export function retryDelay(header, now) {
    if (typeof header !== 'string' || !header.trim()) return null;
    const value = header.trim();
    if (/^\d+$/.test(value)) {
        const delay = Number(value) * 1000;
        return Number.isSafeInteger(delay) ? delay : null;
    }
    // Retry-After uses an HTTP-date, which always contains a weekday and time.
    if (!value.includes(':')) return null;
    const time = Date.parse(value);
    return Number.isFinite(time) ? Math.max(0, time - now) : null;
}

function sleep(ms, signal) {
    return new Promise((resolve, reject) => {
        signal?.throwIfAborted();
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', abort);
            resolve();
        }, Math.min(ms, 2147483647));
        const abort = () => { clearTimeout(timer); reject(signal.reason); };
        signal?.addEventListener('abort', abort, { once: true });
    });
}

const SHARED_DEADLINE = 'character-library:botbooru-download-deadline';

function browserCoordinator() {
    try {
        const locks = globalThis.navigator?.locks;
        const storage = globalThis.localStorage;
        if (!locks || !storage) return null;
        storage.getItem(SHARED_DEADLINE);
        return {
            run: (signal, job) => locks.request(SHARED_DEADLINE, signal ? { signal } : {}, job),
            read: () => {
                try {
                    const deadline = Number(storage.getItem(SHARED_DEADLINE));
                    return Number.isSafeInteger(deadline) ? deadline : 0;
                }
                catch { return 0; }
            },
            publish: deadline => {
                try { storage.setItem(SHARED_DEADLINE, String(deadline)); }
                catch { /* the in-window deadline still applies */ }
            },
        };
    } catch {
        return null;
    }
}

export function createDownloadQueue({ now = Date.now, wait = sleep, coordinator = browserCoordinator() } = {}) {
    const pending = [];
    let running = false;
    let nextStart = 0;
    let consecutiveLimits = 0;

    function setDeadline(deadline) {
        nextStart = deadline;
        coordinator?.publish(deadline);
    }

    async function downloadWithRetry({ request, signal, onProgress }) {
        nextStart = Math.max(nextStart, coordinator?.read() ?? 0);
        let retries = 0;
        for (;;) {
            signal?.throwIfAborted();
            const delay = nextStart - now();
            if (delay > 0) {
                onProgress?.(`Waiting for Botbooru (${Math.ceil(delay / 1000)} s)…`);
                await wait(delay, signal);
                continue;
            }

            setDeadline(now() + MIN_INTERVAL_MS);
            try {
                const result = await request();
                consecutiveLimits = 0;
                signal?.throwIfAborted();
                return result;
            } catch (error) {
                if (error?.status !== 429) throw error;
                consecutiveLimits = Math.min(consecutiveLimits + 1, 5);
                const cooldown = retryDelay(error.retryAfter, now())
                    ?? FALLBACK_COOLDOWN_MS * 2 ** (consecutiveLimits - 1);
                // A slow proxy can consume the initial deadline before the 429 reaches us.
                setDeadline(Math.max(nextStart, now() + Math.max(MIN_INTERVAL_MS, cooldown)));
                if (retries++ >= MAX_RETRIES) {
                    const limited = new Error('Botbooru is rate limiting full card downloads. Try again after the cooldown.', { cause: error });
                    limited.status = 429;
                    limited.retryAfter = String(Math.ceil((nextStart - now()) / 1000));
                    throw limited;
                }
            }
        }
    }

    async function run() {
        if (running) return;
        running = true;
        try {
            while (pending.length) {
                const job = pending.shift();
                try {
                    const result = coordinator
                        ? await coordinator.run(job.signal, () => downloadWithRetry(job))
                        : await downloadWithRetry(job);
                    job.resolve(result);
                } catch (error) {
                    job.reject(error);
                } finally {
                    job.signal?.removeEventListener('abort', job.abort);
                }
            }
        } finally {
            running = false;
        }
    }

    return function download(request, { signal, onProgress } = {}) {
        return new Promise((resolve, reject) => {
            signal?.throwIfAborted();
            if (pending.length >= MAX_PENDING) {
                reject(Object.assign(new Error('Botbooru download queue is full'), { status:503 }));
                return;
            }
            const job = { request, signal, onProgress, resolve, reject };
            job.abort = () => {
                const index = pending.indexOf(job);
                if (index >= 0) pending.splice(index, 1);
                reject(signal.reason);
            };
            signal?.addEventListener('abort', job.abort, { once: true });
            pending.push(job);
            void run();
        });
    };
}
