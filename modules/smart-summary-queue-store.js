const databaseName = 'character-library-summary-queue';

/** Origin-local, profile-scoped journal. A reservation and its budget update commit together. */
export async function createSummaryQueueStore(scope, factory = indexedDB) {
    if (!/^[a-f0-9]{64}$/.test(scope)) throw new Error('Профиль очереди недоступен.');
    const open = factory.open(databaseName, 1);
    open.onupgradeneeded = () => {
        open.result.createObjectStore('queues');
        open.result.createObjectStore('items', { keyPath:['scope','index'] });
    };
    const db = await new Promise((resolve, reject) => {
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
        open.onblocked = () => reject(new Error('Закройте старые окна библиотеки и повторите попытку.'));
    });
    db.onversionchange = () => db.close();
    const range = IDBKeyRange.bound([scope,0], [scope,Number.MAX_SAFE_INTEGER]);
    let cache, revision = 0;
    async function read() {
        const transaction = db.transaction(['queues','items'], 'readonly');
        const metadata = transaction.objectStore('queues').get(scope);
        const entries = transaction.objectStore('items').getAll(range);
        await finish(transaction);
        if (!metadata.result && entries.result.length || metadata.result && metadata.result.total !== entries.result.length ||
            entries.result.some((entry, index) => entry.index !== index)) throw new Error('Хранилище очереди повреждено.');
        const { serial = 0, total, ...fields } = metadata.result || { version:1,state:'idle' };
        revision = serial;
        cache = { ...fields, items:entries.result.map(entry => entry.item) };
        return cache;
    }

    async function change(edit, index) {
        const previous = cache ?? await read();
        // Queue transitions supply a stable index. Whole-list edits are for start/resume/recovery only.
        const items = index === undefined ? structuredClone(previous.items) :
            index < 0 ? previous.items : { [index]:structuredClone(previous.items[index]) };
        const { items:previousItems, ...metadata } = previous;
        const value = { ...structuredClone(metadata), items };
        const expected = revision;
        const result = edit(value);
        if (result?.then) throw new Error('Queue edits must be synchronous');
        const transaction = db.transaction(['queues','items'], 'readwrite', { durability:'strict' });
        const complete = finish(transaction);
        const queue = transaction.objectStore('queues');
        const members = transaction.objectStore('items');
        const current = queue.get(scope);
        current.onsuccess = () => {
            if ((current.result?.serial || 0) !== expected) { transaction.abort(); return; }
            const { items, ...fields } = value;
            if (index >= 0) members.put({ scope, index, item:items[index] });
            if (index === undefined) {
                const reset = previous.id !== value.id || previousItems.length !== items.length;
                if (reset) members.delete(range);
                let position = 0;
                const writeChunk = () => {
                    let lastWrite;
                    let writes = 0;
                    while (position < items.length && writes < 256) {
                        const item = items[position], old = previousItems[position];
                        if (reset || old?.id !== item.id || old.state !== item.state || old.error !== item.error) {
                            lastWrite = members.put({ scope, index:position, item });
                            writes++;
                        }
                        position++;
                    }
                    // IDB keeps the same transaction active inside a request callback.
                    if (position < items.length) lastWrite.onsuccess = writeChunk;
                };
                writeChunk();
            }
            queue.put({ ...fields, total:index === undefined ? value.items.length : previousItems.length, serial:expected + 1 }, scope);
        };
        await complete;
        revision++;
        if (index >= 0) previous.items[index] = value.items[index];
        if (index !== undefined) value.items = previous.items;
        cache = value;
        return { result, value };
    }
    return { read, change, close:() => db.close() };
}

function finish(transaction) {
    return new Promise((resolve, reject) => {
        transaction.oncomplete = resolve;
        transaction.onabort = () => reject(transaction.error || new Error('Очередь уже изменилась в другом окне или её запись прервана.'));
    });
}
