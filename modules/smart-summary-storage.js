import { createSafeProfileFile } from './profile-cas-store.js';

export async function createSummaryStorage(api, avatar, scope, fetchFile = fetch) {
    if (!scope || !avatar) throw new Error('Профиль библиотеки недоступен. Повторите попытку.');
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(avatar));
    const id = Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2, '0')).join('');
    const validate = doc => {
        if (!doc || doc.version !== 1 || !Array.isArray(doc.records) || doc.records.length > 1 || (doc.records[0] && (doc.records[0].id !== avatar || !doc.records[0].passport))) throw new Error('Повреждено хранилище AI Summary; данные не изменены.');
        return doc;
    };
    const file = createSafeProfileFile(api, { name:`_cl_summary_${id}.json`, scope, fetchFile, label:'AI Summary', empty:() => ({version:1,records:[]}), validate });
    return {
        async read() { return (await file.read()).records[0] || null; },
        async replace(expected, value) {
            const result = await file.change(doc => {
                if (JSON.stringify(doc.records[0] || null) !== JSON.stringify(expected || null)) throw new Error('Саммари изменено в другом окне; откройте карточку заново.');
                doc.records = value ? [value] : [];
            });
            if (typeof document !== 'undefined') document.dispatchEvent(new CustomEvent('cl-summary-change',{detail:{scope,avatar}}));
            return result;
        },
    };
}
