const PREFIX = '_clq2_';
const fileName = key => `${PREFIX}${key}.json`;
const filePath = key => `user/files/${fileName(key)}`;

/** Profile-scoped, independent files; distinct findings cannot overwrite each other. */
export function createQualityStorage(api) {
    async function read(key, signal) {
        const response = await fetch(`/${filePath(key)}`, { cache: 'no-store', signal });
        if (response.status === 404) return null;
        if (!response.ok) throw new Error(`Could not read quality exception (${response.status})`);
        const value = await response.json();
        if (value?.version !== 2 || !(value.fingerprint === null || typeof value.fingerprint === 'string')) throw new Error('Invalid quality exception file');
        return value.fingerprint;
    }
    async function existsMany(keys, signal) {
        const result = [];
        for (let i = 0; i < keys.length; i += 500) {
            const paths = keys.slice(i, i + 500).map(filePath);
            const response = await api.apiRequest('/files/verify', 'POST', { urls: paths }, { signal });
            if (!response?.ok) throw new Error(`Could not check quality exceptions (${response?.status ?? 'network'})`);
            const verified = await response.json();
            for (const path of paths) {
                if (typeof verified?.[path] !== 'boolean') throw new Error('Incomplete quality exception verification');
                result.push(verified[path]);
            }
        }
        return result;
    }
    async function write(key, fingerprint) {
        const data = api.utf8ToBase64(JSON.stringify({ version: 2, fingerprint }));
        const response = await api.apiRequest('/files/upload', 'POST', { name: fileName(key), data });
        if (!response?.ok) throw new Error(`Could not save quality exception (${response?.status ?? 'network'})`);
        if (await read(key) !== fingerprint) throw new Error('Could not verify quality exception');
    }
    return { read, existsMany, write };
}
