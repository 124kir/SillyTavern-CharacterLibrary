/** Profile file with server-side compare-and-swap. Never falls back to blind writes. */
export function createSafeProfileFile(api, { name, empty, validate, label, scope, fetchFile = fetch }) {
    async function readState() {
        const response = await fetchFile(`/user/files/${name}`, { cache:'no-store' });
        if (response.status === 404) return { raw:null, value:empty() };
        if (!response.ok) throw new Error(`Could not read ${label} (${response.status})`);
        const raw = await response.text();
        let value; try { value = JSON.parse(raw); } catch { throw new Error(`Invalid ${label}; nothing was changed`); }
        return { raw, value:validate(value) };
    }
    async function read() { return (await readState()).value; }
    async function change(mutator) {
        for (let attempt=0; attempt<4; attempt++) {
            const state = await readState();
            const value = structuredClone(state.value);
            const result = await mutator(value);
            validate(value);
            const data = JSON.stringify(value);
            const response = await api.apiRequest('/plugins/cl-helper/library-storage-cas', 'POST', { name, expected:state.raw, data, scope });
            if (response?.status === 409) continue;
            if (response?.status === 404) throw new Error(`Could not save ${label}: cl-helper 1.12.4 or newer is required`);
            if (!response?.ok) throw new Error(`Could not save ${label} (${response?.status ?? 'network'})`);
            const saved = await readState();
            if (saved.raw !== data) throw new Error(`${label} was saved but changed again before verification; reload to see the latest state`);
            return { result, value:saved.value };
        }
        throw new Error(`Could not save ${label}: concurrent changes; retry`);
    }
    return { read, change };
}
