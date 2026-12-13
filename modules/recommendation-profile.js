
const LIMIT = 2000;
const knownFeedback = new Set(['more', 'less', 'hide', 'like', 'dismiss']);

export function defaultPreferences() {
    return { tags: [], excludedTags: [], authors: [], anchors: [], excludedCards: [], useFavorites: false, diversity: 0.5, feedback: [] };
}

export function validatePreferences(value) {
    const defaults = defaultPreferences();
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid recommendation preferences.');
    const result = { ...defaults };
    for (const key of ['tags', 'excludedTags', 'authors', 'anchors', 'excludedCards']) {
        const items = value[key] ?? defaults[key];
        const max = key === 'anchors' ? 8 : key === 'excludedCards' ? 100 : 40;
        if (!Array.isArray(items) || items.length > max || items.some(item => typeof item !== 'string' || !item.trim() || item.length > 260)) {
            throw new Error('Invalid or too many entries in ' + key + ' (maximum ' + max + ').');
        }
        result[key] = [...new Set(items.map(item => item.trim()))];
    }
    result.useFavorites = value.useFavorites === true;
    if (value.enabled !== undefined) result.enabled = value.enabled !== false;
    if (value.useSaved !== undefined) result.useSaved = value.useSaved === true;
    result.diversity = typeof value.diversity === 'number' && Number.isFinite(value.diversity)
        ? Math.max(0, Math.min(1, value.diversity)) : defaults.diversity;
    const feedback = value.feedback ?? [];
    if (!Array.isArray(feedback) || feedback.length > LIMIT || feedback.some(event =>
        typeof event?.id !== 'string' || !event.id || event.id.length > 260 || !knownFeedback.has(event.kind))) {
        throw new Error('Invalid recommendation feedback.');
    }
    result.feedback = feedback.map(({ id, kind }) => ({ id, kind }));
    return result;
}

export function recordFeedback(profile, id, kind) {
    if (profile.feedback.length >= LIMIT) throw new Error('Feedback is full. Undo an action or clear feedback to continue.');
    profile.feedback.push({ id, kind });
}

export function createRecommendationProfile(handle, storage = localStorage, locks = navigator.locks, defaults = defaultPreferences) {
    if (typeof handle !== 'string' || !handle.trim()) throw new Error('Sign in to SillyTavern to use recommendation preferences.');
    const key = 'character-library/recommendations/v1/' + encodeURIComponent(handle);
    function read() {
        const raw = storage.getItem(key);
        return raw === null ? defaults() : validatePreferences(JSON.parse(raw));
    }
    async function change(edit) {
        const update = () => {
            const current = read();
            edit(current);
            const next = validatePreferences(current);
            storage.setItem(key, JSON.stringify(next));
            return next;
        };
        return locks ? locks.request(key, update) : update();
    }
    async function reset() {
        const clear = () => {
            storage.removeItem(key);
            return defaults();
        };
        return locks ? locks.request(key, clear) : clear();
    }
    return { read, change, reset, key };
}
