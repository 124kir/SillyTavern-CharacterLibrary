const read = (card, field) => { const top = card?.[field], nested = card?.data?.[field]; return top === '' && typeof nested === 'string' ? nested : (top ?? nested); };
const normalize = value => typeof value === 'string' ? value.toLowerCase().trim().replace(/\s+/g, ' ') : '';
export const normalizeName = value => normalize(value).split('||')[0].trim()
    .replace(/\s*[\(\[\{]?\s*v(?:er(?:sion)?)?\.?\s*\d+[\)\]\}]?\s*$/i, '')
    .replace(/\s*[\(\[\{]?(?:updated?|fixed?|new|old|alt(?:ernate)?|edit(?:ed)?|copy|backup|nsfw)[\)\]\}]?\s*$/i, '').trim();
const qualityFields = ['name', 'creator', 'description', 'personality', 'scenario', 'first_mes', 'mes_example', 'system_prompt', 'post_history_instructions', 'creator_notes'];

export async function summarizeDuplicates(card, links = [], digest = defaultDigest, fileHash = null) {
    if (!card || typeof card !== 'object') return null;
    if (card.spec != null && !['chara_card_v1', 'chara_card_v2', 'chara_card_v3'].includes(card.spec)) return { name: '', creator: '', fingerprint: null, fileHash, identifiers: [], tokens: [], contentHash: null };
    const validData = card.data && typeof card.data === 'object' && !Array.isArray(card.data);
    if ((card.data !== undefined && !validData) || (['chara_card_v2', 'chara_card_v3'].includes(card.spec) && !validData)) return null;
    const name = normalizeName(read(card, 'name'));
    const creator = normalize(read(card, 'creator')).replace(/[\s_-]/g, '');
    const values = qualityFields.map(field => read(card, field));
    const greetings = read(card, 'alternate_greetings');
    const valid = values.every(value => value == null || typeof value === 'string') && (greetings == null || Array.isArray(greetings) && greetings.every(value => typeof value === 'string'));
    const substantive = values.slice(2).some(value => typeof value === 'string' && value.trim()) || Array.isArray(greetings) && greetings.some(value => typeof value === 'string' && value.trim());
    let fingerprint = null;
    if (name && valid && substantive) fingerprint = await digest(JSON.stringify([...values.map(value => value ?? ''), greetings ?? []]));
    const identifiers = [];
    const extensions = card.data?.extensions;
    if (extensions && typeof extensions === 'object' && !Array.isArray(extensions)) {
        for (const key of ['gallery_id', 'version_uid']) {
            const value = extensions[key];
            if (typeof value === 'string' && value.trim()) identifiers.push({ kind: key, value: value.trim() });
        }
    }
    if (Array.isArray(links)) for (const link of links) {
        const id = link?.id ?? link?.fullPath;
        if (link?.providerId && (typeof id === 'string' || typeof id === 'number') && String(id).trim()) identifiers.push({ kind: `source:${link.providerId}`, value: String(id).trim() });
    }
    // Exclude name and creator so renamed versions can still be compared.
    const body = valid ? [...values.slice(2), ...(greetings || [])].filter(x => typeof x === 'string').join(' ') : '';
    const tokens = [...new Set((body.slice(0, 20000).normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]{4,64}/gu) || []))].slice(0, 80);
    const contentHash = tokens.length >= 6 ? await digest(JSON.stringify(tokens)) : null;
    return { name, creator, fingerprint, fileHash, identifiers, tokens, contentHash };
}
// Canonicalize parsed JSON only; PNG image bytes and JSON key order do not affect this hash.
export function canonicalJson(value) {
    if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
    if (value && typeof value === 'object') {
        return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}';
    }
    return JSON.stringify(value);
}
export const duplicateDigest = defaultDigest;

export async function hashCardData(card) {
    return defaultDigest(canonicalJson(card));
}
export async function hashPng(bytes) {
    const result = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(result), b => b.toString(16).padStart(2, '0')).join('');
}
async function defaultDigest(value) {
    const result = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
    return Array.from(new Uint8Array(result), b => b.toString(16).padStart(2, '0')).join('');
}

const definitionFields = [
    'description', 'personality', 'scenario', 'first_mes', 'mes_example', 'system_prompt',
    'post_history_instructions', 'alternate_greetings', 'group_only_greetings', 'character_book',
];
const normal = value => typeof value === 'string' ? value.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ') : '';
const words = value => normal(value).match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu) || [];
const stringFields = definitionFields.slice(0, 7);
const listFields = definitionFields.slice(7, 9);
const stringList = value => Array.isArray(value) && value.every(item => typeof item === 'string');
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const present = value => typeof value === 'string' ? !!value.trim()
    : Array.isArray(value) ? value.some(part => typeof part === 'string' && part.trim()) : value != null;

function shingles(texts) {
    const keys = new Set();
    for (const text of texts) {
        const terms = words(text.slice(0, 12_000));
        for (let i = 0; i + 2 < terms.length; i++) {
            const phrase = terms.slice(i, i + 3).join(' ');
            let hash = 2166136261;
            for (let j = 0; j < phrase.length; j++) hash = Math.imul(hash ^ phrase.charCodeAt(j), 16777619);
            keys.add(hash >>> 0);
        }
    }
    // Keep a deterministic sample of the bounded prefixes of the definition fields.
    return Uint32Array.from([...keys].sort((a, b) => a - b).slice(0, 96));
}

export async function reviewFieldHashes(data, digest = duplicateDigest, minimumLength = 35) {
    const entries = await Promise.all(definitionFields.flatMap(key => {
        const value = data[key];
        const text = Array.isArray(value) ? value.join('\n') : value;
        return typeof text === 'string' && text.trim().length >= minimumLength && words(text.slice(0, 12_000)).length >= 5
            ? [digest(canonicalJson(value)).then(hash => [key, hash])] : [];
    }));
    return Object.fromEntries(entries);
}

export async function summarizeReviewCard(item, {
    card, fileHash, cardHash, modified = 0, links = [], playlistIds = [], tags = [],
    includeSimilar = true, estimateTokens = () => 0, digest = duplicateDigest,
} = {}) {
    const data = card?.data ?? card;
    const name = typeof data?.name === 'string' && data.name.trim() ? data.name : typeof item.name === 'string' ? item.name : item.avatar;
    const base = { avatar:item.avatar, name, revision:fileHash || null, modified };
    if (!record(data) || ![undefined, 'chara_card_v1', 'chara_card_v2', 'chara_card_v3'].includes(card?.spec)
        || card?.data !== undefined && !record(card.data)
        || ['chara_card_v2', 'chara_card_v3'].includes(card?.spec) && !record(card.data)) {
        return { ...base, issue:'Card metadata is unavailable or unsupported.' };
    }
    if (!fileHash || !cardHash) return { ...base, issue:'Card fingerprints are unavailable.' };
    if (typeof data.name !== 'string' || !data.name.trim()
        || stringFields.some(key => data[key] != null && typeof data[key] !== 'string')
        || listFields.some(key => data[key] != null && !stringList(data[key]))
        || data.character_book != null && !record(data.character_book)
        || (data.extensions?.depth_prompt ?? data.depth_prompt) != null && !record(data.extensions?.depth_prompt ?? data.depth_prompt)) {
        return { ...base, cardHash, issue:'Definition fields are missing or unsupported.' };
    }

    const values = definitionFields.map(key => data[key] ?? (listFields.includes(key) ? [] : ''));
    const note = data.extensions?.depth_prompt ?? data.depth_prompt ?? null;
    const textFields = [...values.slice(0, 7), ...values[7], ...values[8], note?.prompt].filter(value => typeof value === 'string' && present(value));
    const enough = textFields.some(text => words(text.slice(0, 12_000)).length >= 4 && text.trim().length >= 24)
        || !!data.character_book?.entries?.some?.(entry => typeof entry?.content === 'string' && entry.content.trim().length >= 24);
    const fields = includeSimilar ? await reviewFieldHashes(data, digest) : {};
    const sources = [...new Set(links.map(link => JSON.stringify([link.provider, link.id])))].sort();
    const author = normal(data.creator).replace(/[\s_-]/g, '');
    const version = typeof data.character_version === 'string' ? data.character_version.trim() : '';
    return {
        ...base, name:data.name, cardHash, definition:enough ? await digest(canonicalJson([...values, note])) : null,
        nameKey:JSON.stringify([normalizeName(data.name), author]), fields, sources,
        ...(links.length && { sourceIds: Object.fromEntries(links.map(link => [JSON.stringify([link.provider, link.id]), link.externalId])) }),
        shingleKeys:includeSimilar ? shingles(textFields) : new Uint32Array(),
        completeness:values.filter(present).length, tokens:estimateTokens(card), version,
        greetings:values[7].filter(present).length + values[8].filter(present).length,
        lorebook:Array.isArray(data.character_book?.entries) ? Number(data.character_book.entries.length > 0) : 0,
        tags:[...new Set(tags.filter(tag => typeof tag === 'string'))].sort(),
        notes:typeof data.creator_notes === 'string' && data.creator_notes.trim() || present(note?.prompt)
            ? await digest(canonicalJson([data.creator_notes ?? '', note])) : '',
        favorite:Number([true, 'true', 1, '1'].includes(data.extensions?.fav ?? card.fav ?? item.fav)),
        playlists:[...new Set(playlistIds)].sort(),
        issue:enough ? null : 'Too little definition text for similarity or definition-only grouping.',
    };
}

export const absent = Symbol('absent');
export const fields = {
    name:'Name', creator:'Author', character_version:'Card version', tags:'Author tags',
    description:'Description', personality:'Personality', scenario:'Scenario',
    system_prompt:'System prompt', post_history_instructions:'Post-history instructions',
    mes_example:'Dialogue examples', first_mes:'First message', alternate_greetings:'Alternate greetings',
    group_only_greetings:'Group greetings', creator_notes:'Creator notes', nickname:'Nickname',
    character_book:'Embedded lorebook',
};
export function localFields(card) {
    const data = card.data || card;
    return Object.fromEntries(Object.keys(fields).map(key => [key, Object.hasOwn(data, key) ? data[key] : absent]));
}

export const tokenGroups = {
    'Persistent context':['description', 'personality', 'scenario', 'system_prompt', 'post_history_instructions'],
    'Dialogue examples':['mes_example'],
    'First greeting':['first_mes'],
    'Alternate and group greetings':['alternate_greetings', 'group_only_greetings'],
    'Embedded lorebook entries':['character_book'],
    'Creator notes':['creator_notes'],
};
export function tokenText(value, key) {
    if (value === absent || value === null) return '';
    if (key === 'character_book') {
        if (!Array.isArray(value?.entries) || value.entries.some(entry => typeof entry?.content !== 'string')) return undefined;
        return value.entries.map(entry => entry.content).join('\n\n');
    }
    if (typeof value === 'string') return value;
    if (Array.isArray(value) && value.every(part => typeof part === 'string')) return value.join('\n\n');
    return undefined;
}

export function estimateCardTokens(card) {
    const data = localFields(card);
    const length = Object.values(tokenGroups).flat().reduce((total, key) => total + (tokenText(data[key], key)?.length ?? 0), 0);
    return Math.round(length / 4);
}


/** Pure local card checks. Missing input is unknown, never silently empty. */
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = value => typeof value === 'string';
const qualityField = (card, key) => { const top = card?.[key], nested = isObject(card?.data) ? card.data[key] : undefined; return top === '' && typeof nested === 'string' ? nested : (top ?? nested); };
const qualityPresent = value => isText(value) && value.trim().length > 0;

export function inspectCard(card, { image = 'unknown', links = [], linkProblems = [], metadataIssue = null } = {}) {
    const findings = [];
    const add = (code, severity, target, reason, evidence) => findings.push({ code, severity, target, reason, evidence });
    if (!isObject(card)) {
        add('card-unavailable', 'unavailable', 'card', 'Card data could not be read.', null);
        if (metadataIssue === 'invalid-metadata') add('invalid-card-metadata', 'error', 'card', 'Card metadata is invalid or cannot be decoded.', metadataIssue);
        if (metadataIssue === 'invalid-image' && image === 'present') add('invalid-image', 'error', 'image', 'The local PNG has an invalid structure.', metadataIssue);
        if (image === 'missing') add('missing-image', 'warning', 'image', 'The local image could not be found.', null);
        return findings;
    }
    if (card.spec != null && !['chara_card_v1', 'chara_card_v2', 'chara_card_v3'].includes(card.spec)) {
        add('unsupported-card-format', 'unavailable', 'card', 'This card format is not supported for field checks.', card.spec);
        return findings;
    }
    const expectsData = ['chara_card_v2', 'chara_card_v3'].includes(card.spec);
    if ((card.data !== undefined && !isObject(card.data)) || (expectsData && !isObject(card.data))) {
        add('invalid-data', 'error', 'card', 'Card data is missing or is not an object.', card.data ?? null);
        add('fields-unavailable', 'unavailable', 'card', 'Card fields cannot be checked reliably.', null);
        if (image === 'missing') add('missing-image', 'warning', 'image', 'The local image could not be found.', card.avatar ?? null);
        else if (image !== 'present') add('image-unknown', 'unavailable', 'image', 'The local image could not be checked.', card.avatar ?? null);
        return findings;
    }
    if (isObject(card.data) && card.data.extensions !== undefined && !isObject(card.data.extensions)) {
        add('invalid-extensions', 'error', 'card', 'Card extensions metadata is not an object.', card.data.extensions);
    }
    if (isObject(card.data?.extensions)) for (const key of ['gallery_id', 'version_uid']) {
        const id = card.data.extensions[key];
        if (id != null && typeof id !== 'string') add('invalid-identifier:' + key, 'error', 'card', `The ${key} identifier is not text.`, id);
    }
    for (const problem of linkProblems) add(problem.code, problem.severity, 'source', problem.reason, problem.evidence);
    for (const [key, severity] of [['name', 'warning'], ['description', 'recommendation']]) {
        const value = qualityField(card, key);
        if (value != null && !isText(value)) add(`invalid-${key}`, 'error', key, `The ${key} field is not text.`, value);
        else if (!qualityPresent(value)) add(`missing-${key}`, severity, key, key === 'name' ? 'The character name is empty.' : 'The description is empty; this may be intentional.', value ?? null);
    }
    const greeting = qualityField(card, 'first_mes');
    const alternatives = qualityField(card, 'alternate_greetings');
    if (greeting != null && !isText(greeting)) add('invalid-first-mes', 'error', 'first_mes', 'The first message is not text.', greeting);
    else if (!qualityPresent(greeting) && !(Array.isArray(alternatives) && alternatives.some(qualityPresent))) {
        add('missing-greeting', 'warning', 'first_mes', 'No first message or non-empty alternate greeting was found.', [greeting ?? null, alternatives ?? null]);
    }
    if (alternatives != null && (!Array.isArray(alternatives) || alternatives.some(v => !isText(v)))) {
        add('invalid-greetings', 'error', 'alternate_greetings', 'Alternate greetings must be a list of text values.', alternatives);
    }
    const tags = qualityField(card, 'tags');
    if (tags != null && !Array.isArray(tags)) add('invalid-tags', 'warning', 'tags', 'Tags are not stored as a list.', tags);
    else if (Array.isArray(tags)) {
        if (tags.some(t => !isText(t) || !t.trim())) add('invalid-tag', 'warning', 'tags', 'A tag is empty or is not text.', tags);
        const normalized = tags.filter(isText).map(t => t.trim().toLocaleLowerCase()).filter(Boolean);
        if (new Set(normalized).size !== normalized.length) add('duplicate-tags', 'warning', 'tags', 'Some tags repeat after ignoring case and surrounding spaces.', tags);
        if (tags.some(t => isText(t) && t !== t.trim())) add('tag-whitespace', 'recommendation', 'tags', 'A tag has surrounding whitespace.', tags);
    }
    if (image === 'missing') add('missing-image', 'warning', 'image', 'The local image could not be found.', card.avatar ?? null);
    else if (image !== 'present') add('image-unknown', 'unavailable', 'image', 'The local image could not be checked.', card.avatar ?? null);
    if (!Array.isArray(links)) add('links-unknown', 'unavailable', 'source', 'Source links could not be inspected.', null);
    else for (const link of links) {
        if (!isObject(link)) add('invalid-link', 'warning', 'source', 'A source link has invalid metadata.', link);
        else if (link.id != null && (typeof link.id !== 'string' && typeof link.id !== 'number' || !String(link.id).trim())) {
            add('invalid-link-id:' + (link.providerId || 'unknown'), 'warning', 'source', 'A source identifier is empty or invalid.', link.id);
        }
    }
    return findings;
}


/** Compact, local collection analytics. Input must contain only card metadata. */
export const insightFields = ['name', 'description', 'first_mes', 'personality', 'scenario', 'creator', 'creator_notes', 'mes_example'];
const insightValue = (card, name) => { const top = card?.[name], nested = card?.data?.[name]; return top === '' && typeof nested === 'string' ? nested : (top ?? nested); };
const insightText = input => typeof input === 'string' ? input : '';

export function summarizeCard(card, source = null, linkKnown = true, fileBytes = null) {
    if (!card || typeof card !== 'object' || (card.spec != null && !['chara_card_v1', 'chara_card_v2', 'chara_card_v3'].includes(card.spec))) return { available: false };
    const invalidData = card.data !== undefined && (!card.data || typeof card.data !== 'object' || Array.isArray(card.data));
    const missingRequired = ['chara_card_v2', 'chara_card_v3'].includes(card.spec) && !card.data;
    if (invalidData || missingRequired) return { available: false };
    const present = Object.fromEntries(insightFields.map(name => [name, !!insightText(insightValue(card, name)).trim()]));
    const tags = insightValue(card, 'tags');
    const content = insightFields.map(name => insightText(insightValue(card, name)));
    const sources = Array.isArray(source) ? [...new Set(source.filter(Boolean))] : (source ? [source] : []);
    const dateRaw = card.date_added ?? card.create_date ?? card.data?.create_date;
    const date = dateRaw ? new Date(dateRaw) : null;
    return {
        available: true,
        source: sources[0] || null,
        sources,
        linkKnown,
        creator: insightText(insightValue(card, 'creator')).trim() || null,
        tags: Array.isArray(tags) ? [...new Set(tags.filter(x => typeof x === 'string' && x.trim()).map(x => x.trim()))] : [],
        month: date && !Number.isNaN(date.getTime()) ? date.toISOString().slice(0, 7) : null,
        textSize: content.reduce((sum, part) => sum + part.length, 0),
        fileBytes: Number.isSafeInteger(fileBytes) && fileBytes >= 0 ? fileBytes : null,
        present,
    };
}

export function canonicalQualityEvidence(value) {
    if (Array.isArray(value)) return `[${value.map(canonicalQualityEvidence).join(',')}]`;
    if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonicalQualityEvidence(value[k])}`).join(',')}}`;
    return JSON.stringify(value ?? null);
}


export const summaryFields = ['name', 'description', 'personality', 'scenario', 'first_mes', 'alternate_greetings', 'creator_notes', 'tags'];
export function projectSummaryCard(card) {
    const data = card?.data && typeof card.data === 'object' ? card.data : card || {};
    const result = {};
    for (const key of summaryFields) {
        const value = data[key] ?? card?.[key];
        if (typeof value === 'string') result[key] = value;
        else if (['alternate_greetings', 'tags'].includes(key) && Array.isArray(value)) result[key] = value.filter(x => typeof x === 'string');
        else result[key] = ['alternate_greetings', 'tags'].includes(key) ? [] : '';
    }
    return result;
}

const placeholder = /^(?:tbd|todo|n\/?a|none|null|coming soon|insert (?:text|name|description|personality|scenario|greeting) here|(?:add|write|enter) (?:your |a )?(?:description|personality|scenario|greeting) here|заполнить позже|в разработке|вставьте (?:описание|имя|первое сообщение)|лорем ипсум|lorem ipsum(?: dolor sit amet(?: consectetur adipiscing elit)?)?)$/iu;
const genericGreeting = /^(?:hello|hi|hey|greetings|hello there|how are you|привет|здравствуй|здравствуйте|как дела)$/iu;
const cleanupDefinition = [...stringFields, ...listFields, 'character_book', 'depth_prompt'];
const cleanupText = value => String(value).normalize('NFKC').trim().replace(/[.!?…]+$/u, '').trim();

export function cleanupLocalSignals(card) {
    const data = card.data ?? card;
    const entries = Array.isArray(data.character_book?.entries) ? data.character_book.entries : [];
    const note = data.extensions?.depth_prompt ?? data.depth_prompt;
    const values = [...stringFields.map(key => data[key]),
        ...listFields.flatMap(key => Array.isArray(data[key]) ? data[key] : [data[key]]),
        ...entries.map(entry => entry?.content), note?.prompt];
    const filled = values.filter(value => typeof value === 'string' && value.trim()).map(cleanupText);
    const placeholders = filled.filter(value => placeholder.test(value) || /^\[(?:insert|enter|write) [^\]]+\]$/iu.test(value)).length;
    const meaningful = filled.some(value => /[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(value) && !placeholder.test(value) && !/^\[(?:insert|enter|write) [^\]]+\]$/iu.test(value));
    const malformed = [...stringFields.filter(key => data[key] != null && typeof data[key] !== 'string'),
        ...listFields.filter(key => data[key] != null && !stringList(data[key])),
        ...(data.character_book != null && (!Array.isArray(data.character_book.entries) ||
            entries.some(entry => typeof entry?.content !== 'string')) ? ['character_book'] : []),
        ...(note != null && (!record(note) || note.prompt != null && typeof note.prompt !== 'string') ? ['depth_prompt'] : [])];
    const missing = cleanupDefinition.filter(key => key === 'depth_prompt' ? !present(note?.prompt)
        : key === 'character_book' ? !entries.some(entry => present(entry?.content)) : !present(data[key]));
    const generic = filled.length > 0 && filled.every(value => genericGreeting.test(value));
    return { meaning:generic ? 'thin' : meaningful ? 'present' : placeholders ? 'placeholder' : 'empty', placeholders, malformed, missing };
}

/** Compact local features of an existing AI passport. Absence of evidence is unknown. */
export function cleanupPassport(record, expected) {
    if (!record) return { state:'missing' };
    if (record.hash !== expected) return { state:'stale' };
    const passport = record.passport;
    if (record.formatVersion !== 1 || record.promptVersion !== 1 || !passport ||
        typeof passport.summary !== 'string' || !passport.summary.trim()) return { state:'unavailable' };
    const boundedText = key => typeof passport[key] === 'string' ? passport[key].slice(0, 1000).trim() : '';
    const concept = boundedText('concept'), plot = boundedText('plot'), role = boundedText('user_role');
    const relationship = boundedText('relationship'), play = boundedText('roleplay'), setting = boundedText('setting');
    const traits = Array.isArray(passport.personality) ? passport.personality.slice(0, 12).filter(value => typeof value === 'string' && value.trim()) : [];
    const relevant = [concept, plot, role, relationship, play, setting];
    const qualified = value => words(value).length >= 4;
    return {
        state:'current', manual:record.manual === true, truncated:record.truncated === true,
        language:['ru','en'].includes(record.language) ? record.language : null,
        hints:[...(qualified(concept) ? ['concept'] : []), ...(traits.length >= 2 ? ['personality'] : []),
            ...(qualified(role) && [relationship, play].some(qualified) ? ['dialogue'] : []), ...(qualified(plot) ? ['plot'] : []),
            ...(qualified(concept) && qualified(plot) && [role, setting].some(qualified) ? ['coherence'] : []),
            ...(relevant.some(value => placeholder.test(cleanupText(value))) ? ['template'] : [])],
        keys:Array.from(shingles(relevant)).slice(0, 32),
    };
}

export function cleanupProtected(card) {
    const values = [card?.data?.extensions, card?.extensions, card];
    const truth = value => [true, 'true', 1, '1'].includes(value);
    return values.some(value => truth(value?.fav) || Boolean(value?.update_locked));
}

export function projectSearchCard(card, passport) {
    if (!record(card) || card.spec != null && !['chara_card_v1','chara_card_v2','chara_card_v3'].includes(card.spec) ||
        (card.data != null || ['chara_card_v2','chara_card_v3'].includes(card.spec)) && !record(card.data)) return null;
    const source = card.data ?? card;
    const text = (value, limit) => {
        const raw = Array.isArray(value) ? value.slice(0,20).filter(item => typeof item === 'string').map(item=>item.slice(0,limit)).join(', ') :
            typeof value === 'string' ? value : '';
        return raw.slice(0,limit*2).replace(/<[^>]*>/g,' ').replace(/\s+/gu,' ').trim().slice(0,limit);
    };
    const name = text(source.name,120);
    const tags = text(source.tags,350);
    const fields = {};
    for (const [label, value, limit] of [
        ['Summary',passport?.summary,450], ['Concept',passport?.concept,180], ['Plot',passport?.plot,220],
        ['Personality',passport?.personality,180], ['Relationships',passport?.relationship,180],
        ['Setting',passport?.setting,160], ['Mood',passport?.tone,120], ['Genres',passport?.genres,140],
        ['User role',passport?.user_role,160], ['Roleplay',passport?.roleplay,160], ['Topics',passport?.tags,140],
        ['Description',source.description,620], ['Character',source.personality,280],
        ['Scenario',source.scenario,360], ['Greeting',source.first_mes,260], ['Dialogue',source.mes_example,160],
        ['Alternate greetings',source.alternate_greetings,140],
    ]) {
        const valueText = text(value,limit);
        if (valueText) fields[label] = valueText;
    }
    return name || tags || Object.keys(fields).length ? { name,tags,fields } : null;
}
