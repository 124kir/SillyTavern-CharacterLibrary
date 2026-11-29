import { t as clLocaleText } from './i18n.js';
import { defaultPrimaryRules, primaryRules, suggestPrimary } from './duplicate-review-engine.js';

const FILE = '_cl_duplicate_review.json';
const endpoint = '/plugins/cl-helper/duplicate-review-cas';
export const MAX_BATCH_CARDS = 5000;
export const QUARANTINE_ID = 'cl-duplicate-quarantine';
export const decisions = { confirm:'Confirmed duplicate', reject:'Rejected match', keep:'Keep both' };
const maps = ['reviews', 'primaries', 'quarantine'];
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const sha = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const own = (obj, key) => Object.hasOwn(obj, key) ? obj[key] : null;

export function emptyReview() {
    return { version:1, reviews:{}, primaries:{}, quarantine:{}, rules:[...defaultPrimaryRules], undo:null };
}

function validEntry(map, value) {
    if (value === null) return true;
    if (map === 'quarantine') return sha(value);
    if (!Array.isArray(value) || value.length !== 2) return false;
    return map === 'primaries' ? typeof value[0] === 'string' && sha(value[1])
        : typeof value[0] === 'string' && Object.hasOwn(decisions, value[1]);
}

function validStamp(stamp) {
    return Array.isArray(stamp) && stamp.length === 2 && typeof stamp[0] === 'string'
        && (stamp[1] === null || sha(stamp[1]));
}

function validate(doc) {
    if (doc?.version === 1 && maps.every(map => object(doc[map]) && Object.values(doc[map]).every(value => value !== null && validEntry(map, value)))
        && Array.isArray(doc.rules) && new Set(doc.rules).size === doc.rules.length && doc.rules.every(rule => Object.hasOwn(primaryRules, rule))
        && (doc.undo === null || (object(doc.undo) && Array.isArray(doc.undo.cards) && doc.undo.cards.every(validStamp)
            && Array.isArray(doc.undo.changes) && doc.undo.changes.every(change => Array.isArray(change)
                && change.length === 4 && maps.includes(change[0]) && typeof change[1] === 'string'
                && validEntry(change[0], change[2]) && validEntry(change[0], change[3]))
            && Number.isSafeInteger(doc.undo.groups) && doc.undo.groups >= 0
            && Array.isArray(doc.undo.affected) && doc.undo.affected.every(avatar => typeof avatar === 'string')))) return doc;
    throw new Error('Saved duplicate review has an unsupported format.');
}

export async function readReview(fetchFile = fetch) {
    const response = await fetchFile('/user/files/' + FILE, { cache:'no-store' });
    if (response.status === 404) return { raw:null, doc:emptyReview() };
    if (!response.ok) throw new Error('Could not load duplicate review (' + response.status + ').');
    const raw = await response.text();
    return { raw, doc:validate(JSON.parse(raw)) };
}

export async function saveReview(api, snapshot, plan, fetchFile = fetch) {
    const data = JSON.stringify(validate(plan.doc));
    let response;
    try {
        response = await api.apiRequest(endpoint, 'POST', { expected:snapshot.raw, data, cards:plan.cards });
    } catch {
        return { status:'unknown', message:clLocaleText("ui.no-write-receipt-reload-saved-review-7aa605b9") };
    }
    if (response.status === 409) {
        const result = await response.json().catch(() => ({}));
        return { status:'conflict', cards:result.conflicts || [] };
    }
    if (response.status === 404) return { status:'failed', message:clLocaleText("ui.batch-review-needs-cl-helper-1-b13792f7") };
    if (response.status === 413) return { status:'failed', message:clLocaleText("ui.the-saved-review-would-exceed-the-3247111d") };
    if (response.status >= 500) return { status:'unknown', message:clLocaleText("ui.no-reliable-write-receipt-reload-saved-9d469621") };
    if (!response.ok) return { status:'failed', message:clLocaleText("ui.review-storage-rejected-the-batch-c8ae2102", { p0: String(response.status) }) };
    try {
        const saved = await readReview(fetchFile);
        if (saved.raw === data) return { status:'saved', snapshot:saved };
    } catch { /* A successful HTTP response alone cannot verify the stored batch. */ }
    return { status:'unknown', message:clLocaleText("ui.the-batch-could-not-be-verified-04535dfb") };
}

function units(group) {
    if (group.exact) return group.members.map(row => ({
        key:JSON.stringify([group.id, row.avatar]), proof:row.revision, avatars:[row.avatar],
    }));
    return [{
        key:group.id, proof:JSON.stringify(group.members.map(row => [row.avatar, row.revision])),
        avatars:group.members.map(row => row.avatar),
    }];
}

export function reviewStatus(doc, group) {
    const states = units(group).map(({ key, proof }) => {
        const entry = own(doc.reviews, key);
        return entry?.[0] === proof ? entry[1] : 'pending';
    });
    return states.every(state => state === states[0]) ? states[0] : 'partial';
}

export function chosenPrimary(doc, group, selected) {
    const manual = selected.get(group.id);
    if (manual) return manual;
    if (reviewStatus(doc, group) !== 'confirm') return null;
    const saved = own(doc.primaries, group.id);
    return saved && group.members.find(row => row.avatar === saved[0] && row.revision === saved[1])?.avatar;
}

export function prepareReview(doc, groups, action, { selected = new Map(), removals = [] } = {}) {
    const result = structuredClone(doc);
    const changes = [], cards = new Map(), affected = new Set(), skipped = [];
    let count = 0;
    const patch = (map, key, after) => {
        const before = own(result[map], key);
        if (same(before, after)) return false;
        changes.push([map, key, before, after]);
        if (after === null) delete result[map][key];
        else result[map][key] = after;
        return true;
    };
    const rule = new Map();
    const protectedAvatars = new Set();
    if (action === 'quarantine') {
        const active = new Set(groups.map(group => group.id));
        for (const [id, primary] of Object.entries(doc.primaries)) {
            if (!active.has(id)) protectedAvatars.add(primary[0]);
        }
    }
    if (action === 'quarantine') for (const group of groups) {
        const suggestion = suggestPrimary(group, doc.rules);
        const manual = chosenPrimary(doc, group, selected);
        const avatar = manual || (!suggestion.conflicts.length ? suggestion.row.avatar : '');
        if (avatar) {
            rule.set(group.id, avatar);
            protectedAvatars.add(avatar);
        } else {
            // Preserve a card that still needs an explicit primary choice in an overlapping result.
            for (const row of group.members) protectedAvatars.add(row.avatar);
        }
    }

    for (const group of groups) {
        const before = changes.length;
        if (group.members.some(row => !row.revision)) { skipped.push({ group, reason:'A card revision is unavailable' }); continue; }
        if (Object.hasOwn(decisions, action)) {
            const avatar = action === 'confirm' ? chosenPrimary(doc, group, selected) : null;
            if (action === 'confirm' && !avatar && suggestPrimary(group, doc.rules).conflicts.length) {
                skipped.push({ group, reason:'Compare the group and choose a primary card manually' });
                continue;
            }
            for (const { key, proof, avatars } of units(group)) {
                if (patch('reviews', key, [proof, action])) avatars.forEach(avatar => affected.add(avatar));
            }
            if (avatar) {
                const row = group.members.find(member => member.avatar === avatar);
                if (row && !own(result.quarantine, row.avatar) && patch('primaries', group.id, [row.avatar, row.revision])) affected.add(row.avatar);
            }
        } else if (action === 'quarantine') {
            const primary = rule.get(group.id);
            if (reviewStatus(doc, group) !== 'confirm' || !primary || own(result.quarantine, primary)) {
                skipped.push({ group, reason:reviewStatus(doc, group) !== 'confirm' ? 'Confirm the duplicate first'
                    : !primary ? 'Choose a primary card manually' : 'The primary card is already in quarantine' });
                continue;
            }
            for (const row of group.members) {
                if (protectedAvatars.has(row.avatar) || own(result.quarantine, row.avatar)) continue;
                if (patch('quarantine', row.avatar, row.revision)) affected.add(row.avatar);
            }
            if (before !== changes.length) {
                const row = group.members.find(member => member.avatar === primary);
                patch('primaries', group.id, [primary, row.revision]);
            }
        }
        if (before === changes.length) {
            skipped.push({ group, reason:'No changes for this group' });
            continue;
        }
        count++;
        for (const row of group.members) cards.set(row.avatar, row.revision);
    }

    for (const row of removals) {
        if (row.revision === undefined) { skipped.push({ reason:'Card revision unavailable · ' + row.avatar }); continue; }
        if (patch('quarantine', row.avatar, null)) {
            affected.add(row.avatar);
            cards.set(row.avatar, row.revision);
        }
    }
    const checked = [...cards], avatars = [...affected];
    if (changes.length) result.undo = { changes, cards:checked, groups:count, affected:avatars };
    return { doc:result, cards:checked, groups:count, affected:avatars, skipped, changes:changes.length };
}

export function prepareUndo(doc) {
    if (!doc.undo) return null;
    const { changes, cards, groups, affected } = doc.undo;
    const result = structuredClone(doc);
    for (const [map, key, before, after] of changes) {
        if (!same(own(result[map], key), after)) throw new Error('The latest batch no longer matches the saved review.');
        if (before === null) delete result[map][key];
        else result[map][key] = before;
    }
    result.undo = null;
    return { doc:result, cards, groups, affected, skipped:[], changes:changes.length };
}
