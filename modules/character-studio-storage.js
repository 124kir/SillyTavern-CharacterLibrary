let database;

function openStorage() {
    return database ??= new Promise((resolve, reject) => {
        const request = indexedDB.open('cl-character-studio', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('workspaces');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(new Error('storage'));
        request.onblocked = () => reject(new Error('storage'));
    }).catch(error => {
        database = null;
        throw error;
    });
}

export async function readWorkspace(key) {
    const db = await openStorage();
    return new Promise((resolve, reject) => {
        const request = db.transaction('workspaces').objectStore('workspaces').get(key);
        request.onsuccess = () => resolve(request.result ?? null);
        request.onerror = () => reject(new Error('storage'));
    });
}

// One read/write transaction arbitrates competing tabs. Keep the newer tab's
// record and let the other tab offer a recovery download if it loses the race.
export async function saveWorkspace(key, expected, doc) {
    const db = await openStorage();
    return new Promise((resolve, reject) => {
        const tx = db.transaction('workspaces', 'readwrite');
        const store = tx.objectStore('workspaces');
        let conflict = false;
        const read = store.get(key);
        const revision = expected + 1;
        read.onsuccess = () => {
            if ((read.result?.revision ?? 0) !== expected) {
                conflict = true;
                tx.abort();
                return;
            }
            store.put({ revision, doc }, key);
        };
        tx.oncomplete = () => resolve(revision);
        tx.onabort = tx.onerror = () => reject(new Error(conflict ? 'draft-conflict' : 'storage'));
    });
}
