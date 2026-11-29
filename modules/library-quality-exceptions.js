function canonical(value) {
    if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
    if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
    return JSON.stringify(value ?? null);
}
async function sha256(text) {
    const bytes = new TextEncoder().encode(text);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

/** Each finding has an independent profile-scoped file. */
export function createExceptions(storage, hash = sha256) {
    const key = (avatar, finding) => hash(canonical([avatar, finding.code]));
    const fingerprint = finding => hash(canonical([finding.code, finding.target, finding.evidence]));
    return {
        async checkMany(entries, signal) {
            const keys = [];
            for (const entry of entries) {
                if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
                keys.push(await key(entry.char.avatar, entry.finding));
            }
            const present = await storage.existsMany(keys, signal);
            const result = new Array(entries.length).fill(false);
            let cursor = 0;
            async function worker() {
                while (!signal?.aborted) {
                    const i = cursor++;
                    if (i >= entries.length) return;
                    if (!present[i]) continue;
                    const saved = await storage.read(keys[i], signal);
                    if (saved) result[i] = saved === await fingerprint(entries[i].finding);
                }
            }
            await Promise.all(Array.from({length:Math.min(4, entries.length)}, worker));
            if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
            return result;
        },
        async accept(avatar, finding) { await storage.write(await key(avatar, finding), await fingerprint(finding)); },
        async remove(avatar, finding) { await storage.write(await key(avatar, finding), null); },
    };
}
