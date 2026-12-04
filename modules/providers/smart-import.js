import { t as clLocaleText } from '../i18n.js';
import { number, t } from '../i18n.js';
import CoreAPI from '../core-api.js';
import { compareCards, generateSideBySideDiff } from '../card-updates.js';
import { CL_HELPER_PLUGIN_BASE } from './provider-utils.js';

const fields = {
    name:'Name', creator:'Author', character_version:'Card version', tags:'Author tags',
    description:'Description', personality:'Personality', scenario:'Scenario',
    system_prompt:'System prompt', post_history_instructions:'Post-history instructions',
    mes_example:'Dialogue examples', first_mes:'First message', alternate_greetings:'Alternate greetings',
    group_only_greetings:'Group greetings', creator_notes:'Creator notes', nickname:'Nickname',
    character_book:'Embedded lorebook',
};
const fieldLabel = key => t('smart.field.' + key);
const sideLabels = { Local:'smart.local', Online:'smart.online', Primary:'smart.primary', 'Other card':'smart.other' };
const sideLabel = label => Object.hasOwn(sideLabels, label) ? t(sideLabels[label]) : label;
const tokenGroups = {
    'Persistent context':['description', 'personality', 'scenario', 'system_prompt', 'post_history_instructions'],
    'Dialogue examples':['mes_example'],
    'First greeting':['first_mes'],
    'Alternate and group greetings':['alternate_greetings', 'group_only_greetings'],
    'Embedded lorebook entries':['character_book'],
    'Creator notes':['creator_notes'],
};
const definitionFields = ['description', 'personality', 'scenario', 'first_mes', 'mes_example', 'alternate_greetings'];
const absent = Symbol('absent');
const text = value => typeof value === 'string' ? value
    : Array.isArray(value) ? value.join('\n\n') : JSON.stringify(value, null, 2);
const string = value => typeof value === 'string' && value ? value : '';
const empty = value => value === '' || value === null || Array.isArray(value) && !value.length;
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const equal = (left, right) => left === right || typeof left === 'object' && typeof right === 'object'
    && JSON.stringify(left) === JSON.stringify(right);

export function sourceKey(provider, link) {
    if (!link) return '';
    const pathSource = provider === 'chartavern' || provider === 'chub';
    const value = String(pathSource ? link.fullPath ?? '' : link.id ?? '').trim();
    return pathSource ? value.toLowerCase() : value;
}

export function onlineCard(provider, id, fields, { avatarUrl, metadata, allowImport } = {}) {
    return {
        provider, fields, avatarUrl, allowImport,
        link: { ...metadata, id: metadata?.id ?? id, fullPath: metadata?.fullPath ?? String(id ?? '') },
    };
}

export function publicCardFields(data = {}, fallback = {}, { complete = false } = {}) {
    data ??= {};
    const supported = (key, value) => value === null || (key === 'character_book' ? object(value)
        : ['tags', 'alternate_greetings', 'group_only_greetings'].includes(key)
            ? Array.isArray(value) && value.every(item => typeof item === 'string')
            : typeof value === 'string');
    return Object.fromEntries(Object.keys(fields).flatMap(key => {
        if (supported(key, data[key])) return [[key, data[key]]];
        if (supported(key, fallback[key])) return [[key, fallback[key]]];
        return complete && !Object.hasOwn(data, key) ? [[key, absent]] : [];
    }));
}

export async function reviewOnlineImport(online) {
    const { findImportCandidates } = await import('./smart-import-content.js');
    const candidates = await findImportCandidates(online);
    if (!candidates) return false;
    if (!candidates.length) return true;
    const result = await CoreAPI.showPreImportDuplicateWarning(online, candidates);
    return result.choice === 'import';
}

export async function openLocalComparison(online) {
    const { findImportCandidates } = await import('./smart-import-content.js');
    const candidates = await findImportCandidates(online, { fullContent:true });
    if (!candidates) return { choice:'skip' };
    if (candidates.length) return CoreAPI.showPreImportDuplicateWarning(online, candidates, { preview:true });

    const localCards = CoreAPI.getAllCharacters().filter(char => char?.avatar).map(char => ({ char, unverified:true }));
    if (!localCards.length) {
        CoreAPI.showToast(clLocaleText("ui.no-local-candidates-found-59f7f827"), 'info');
        return { choice:'skip' };
    }
    return CoreAPI.showPreImportDuplicateWarning(online, localCards, { preview:true, requireSelection:true });
}

export function attachLocalComparison(modal, anchorId, getOnline) {
    const anchor = modal?.querySelector('#' + anchorId);
    if (!anchor) return;
    modal.querySelector('.cl-smart-preview')?.remove();
    const section = element('span', null, 'cl-smart-preview');
    const compare = button(clLocaleText("ui.compare-with-local"));
    const presence = element('small', null, 'cl-smart-link-status');
    const check = element('i', null, 'fa-solid fa-check');
    check.setAttribute('aria-hidden', 'true');
    const presenceLabel = element('span');
    presence.setAttribute('role', 'status');
    presence.hidden = true;
    presence.append(check, presenceLabel);
    section.append(compare, presence);
    section.hidden = true;
    anchor.before(section);
    const refresh = () => {
        if (!section.isConnected) return;
        const online = getOnline();
        const characters = CoreAPI.getAllCharacters();
        const provider = window.ProviderRegistry?.getProvider(online.provider);
        const expected = sourceKey(online.provider, online.link);
        const linked = !!expected && !!provider && characters.some(char => char
            && sourceKey(online.provider, provider.getLinkInfo(char)) === expected);
        section.hidden = !linked && !characters.some(char => char?.avatar) && online.provider !== 'botbooru';
        presenceLabel.textContent = linked ? t("ui.linked") : '';
        presence.hidden = !linked;
    };
    compare.onclick = async () => {
        compare.disabled = true;
        try { await openLocalComparison(getOnline()); }
        catch (error) { CoreAPI.showToast(error.message, 'error'); }
        finally { compare.disabled = false; refresh(); }
    };
    const observer = new MutationObserver(() => {
        if (modal.classList.contains('hidden') || !section.isConnected) {
            observer.disconnect();
            document.removeEventListener('cl-source-presence-changed', refresh);
        }
    });
    observer.observe(modal, { attributes:true, attributeFilter:['class'], childList:true, subtree:true });
    document.addEventListener('cl-source-presence-changed', refresh);
    refresh();
}

function localFields(card) {
    const data = card.data || card;
    return Object.fromEntries(Object.keys(fields).map(key => [key, Object.hasOwn(data, key) ? data[key] : absent]));
}

export function comparisonRows(local, online) {
    const left = localFields(local);
    return Object.entries(fields).map(([key, label]) => {
        const right = online.fields[key];
        return { key, label, local:left[key], online:right, different:right !== undefined && !equal(left[key], right) };
    });
}

function tokenText(value, key) {
    if (value === absent || value === null) return '';
    if (key === 'character_book') {
        if (!Array.isArray(value?.entries) || value.entries.some(entry => typeof entry?.content !== 'string')) return undefined;
        return value.entries.map(entry => entry.content).join('\n\n');
    }
    if (typeof value === 'string') return value;
    if (Array.isArray(value) && value.every(part => typeof part === 'string')) return value.join('\n\n');
    return undefined;
}

function tokenInputs(local, online) {
    const left = localFields(local);
    return Object.fromEntries(Object.entries(tokenGroups).map(([group, keys]) => [group, keys.map(key => ({
        key, local:tokenText(left[key], key), remote:tokenText(online.fields[key], key),
    }))]));
}

export function estimateCardTokens(card) {
    const data = localFields(card);
    const length = Object.values(tokenGroups).flat().reduce((total, key) => total + (tokenText(data[key], key)?.length ?? 0), 0);
    return Math.round(length / 4);
}

export function compareTokens(local, online, estimate = count => Math.round(count / 4), exact = null) {
    const areas = tokenInputs(local, online);
    const all = Object.values(areas).flat();
    const count = value => value === undefined ? undefined : exact ? exact.get(value) : value.length;
    const normalize = value => exact ? value : estimate(value);
    const sum = (rows, side) => normalize(rows.reduce((total, row) => total + (count(row[side]) ?? 0), 0));
    const isPartial = rows => rows.some(row => row.local === undefined || row.remote === undefined);
    const groups = Object.entries(areas).map(([group, rows]) => ({
        group, local:sum(rows, 'local'), remote:sum(rows, 'remote'), partial:isPartial(rows),
    }));
    const common = all.filter(row => row.local !== undefined && row.remote !== undefined);
    const base = sum(common, 'local'), delta = sum(common, 'remote') - base;
    return {
        rows:all.map(row => ({ key:row.key,
            local:row.local === undefined ? undefined : normalize(count(row.local)),
            remote:row.remote === undefined ? undefined : normalize(count(row.remote)),
        })),
        groups, exact:!!exact, local:sum(all, 'local'), online:sum(all, 'remote'), partial:isPartial(all),
        comparable:common.length > 0, delta, percent:base ? delta / base * 100 : delta === 0 ? 0 : null,
    };
}

export async function localTokenCounts(local, online, signal) {
    const inputs = Object.values(tokenInputs(local, online)).flat();
    const texts = [...new Set(inputs.flatMap(row => [row.local, row.remote]).filter(Boolean))];
    if (!texts.length) return new Map([['', 0]]);
    // Use a fixed local tokenizer that can never select a configured remote model.
    const response = await CoreAPI.apiRequest(CL_HELPER_PLUGIN_BASE + '/character-token-counts',
        'POST', { texts }, { signal:AbortSignal.any([signal, AbortSignal.timeout(5000)]) });
    if (!response.ok) return null;
    const { counts } = await response.json();
    if (!Array.isArray(counts) || counts.length !== texts.length || counts.some(count => !Number.isSafeInteger(count) || count < 0)) return null;
    return new Map([['', 0], ...texts.map((text, index) => [text, counts[index]])]);
}

export function candidateReason(candidate, online, local = candidate.char) {
    if (candidate.exactSource) return t('smart.match.exact');
    if (candidate.unverified) return t('smart.match.unverified');
    if (!local._slim) {
        const data = localFields(local);
        const all = definitionFields.every(key => online.fields[key] !== undefined && equal(data[key], online.fields[key]));
        const substantial = definitionFields.some(key => typeof online.fields[key] === 'string' && online.fields[key].trim().length >= 40);
        if (all && substantial) return t('smart.match.definition');
        const matched = definitionFields.filter(key => !empty(online.fields[key]) && online.fields[key] !== absent
            && online.fields[key] !== undefined && equal(data[key], online.fields[key]));
        if (matched.length) return t('smart.match.fields', { fields:matched.map(fieldLabel).join(', ') });
    }
    return candidate.matchReason ? t('smart.match.reason', { reason:candidate.matchReason }) : t('smart.match.possible');
}

const endpoint = CL_HELPER_PLUGIN_BASE + '/character-link';
export async function loadLocalCard(avatar) {
    return requestLink({ avatar });
}

async function requestLink(body) {
    const response = await CoreAPI.apiRequest(endpoint, 'POST', body, { signal:AbortSignal.timeout(15000) });
    if (response.status === 404 && !(response.headers.get('content-type') || '').includes('json')) {
        throw new Error(t("ui.smart-import-needs-cl-helper-1-12"));
    }
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || t("ui.the-saved-character-could-not-be-accessed"));
    return result;
}

function linkState(card, online, registry) {
    const provider = registry?.getProvider(online.provider);
    const providers = registry?.getAllProviders() || [];
    const expected = sourceKey(online.provider, online.link);
    const address = expected && provider?.getCharacterUrl(online.link);
    const canonical = address && provider.canHandleUrl(address) && provider.parseUrl(address);
    const canLink = !!provider?.supportsImport && !!canonical;
    const namespace = card.data?.extensions || card.extensions;
    const links = providers.map(source => ({ source, link:source.getLinkInfo(card) }));
    const existing = links.find(entry => entry.link);
    if (links.some(({ source, link }) => source === provider && sourceKey(source.id, link) === expected && expected)) {
        return { status:'linked', label:t("ui.already-linked"), provider };
    }
    const unknown = [namespace, card.extensions].some(ext => ext && providers.some(source => {
        const value = ext[source.id];
        return value != null && (!object(value) || Object.keys(value).length > 0);
    }));
    if (existing || unknown) return { status:'conflict', label:t("ui.conflicting-source-3e896643", { p0: existing?.source.name || t("ui.unrecognized-source-metadata-23d855a9") }), provider };
    return canLink ? { status:'available', label:t("ui.unlinked"), provider }
        : { status:'unsupported', label:t("ui.this-source-cannot-be-linked-safely"), provider };
}

const pending = new Set();
export async function linkExistingCard(review, online, registry = window.ProviderRegistry) {
    const { avatar } = review.card;
    if (pending.has(avatar)) throw new Error(t("ui.a-link-is-already-being-saved-for"));
    pending.add(avatar);
    try {
        const current = await loadLocalCard(avatar);
        const state = linkState(current.card, online, registry);
        if (state.status === 'linked') return { ...current, choice:'already-linked' };
        if (state.status !== 'available') throw new Error(state.label);
        if (current.revision !== review.revision) throw new Error(t("ui.the-character-changed-reopen-the-comparison-and"));

        const draft = structuredClone(current.card);
        const provider = state.provider;
        provider.setLinkInfo(draft, online.link);
        const metadata = draft.data.extensions?.[provider.id];
        const expected = sourceKey(provider.id, online.link);
        if (!metadata || sourceKey(provider.id, provider.getLinkInfo(draft)) !== expected) {
            throw new Error(t("ui.this-source-cannot-be-linked-safely-2"));
        }

        await requestLink({ avatar, expected:current.revision, provider:provider.id, metadata });
        const saved = await loadLocalCard(avatar);
        const actual = saved.card.data?.extensions?.[provider.id];
        if (sourceKey(provider.id, provider.getLinkInfo(saved.card)) !== expected
            || !actual || Object.entries(metadata).some(([key, value]) => !equal(actual[key], value))) {
            throw new Error(t("ui.the-saved-link-could-not-be-verified"));
        }
        return { ...saved, choice:'linked' };
    } finally {
        pending.delete(avatar);
    }
}

function element(tag, value, className) {
    const node = document.createElement(tag);
    if (value != null) node.textContent = value;
    if (className) node.className = className;
    return node;
}

function button(label, className = 'secondary') {
    const node = element('button', label, 'action-btn ' + className);
    node.type = 'button';
    return node;
}

function imageUrl(value) {
    try {
        const url = new URL(value || '/img/ai4.png', location.href);
        if (url.protocol === 'https:' || url.origin === location.origin) return url.href;
    } catch { /* unavailable */ }
    return '/img/ai4.png';
}

function summary(label, data, image, source, tokens) {
    const side = element('section', null, 'cl-smart-side');
    side.append(element('h3', sideLabel(label)));
    const identity = element('div', null, 'cl-smart-identity');
    const avatar = element('img');
    avatar.src = imageUrl(image);
    avatar.alt = '';
    avatar.referrerPolicy = 'no-referrer';
    avatar.addEventListener('error', () => { avatar.src = '/img/ai4.png'; }, { once:true });
    const title = element('div');
    title.append(element('strong', string(data.name) || t("ui.unnamed-character")), element('span', string(data.creator) || t("ui.author-unknown")));
    identity.append(avatar, title);
    side.append(identity, element('p', source), element('p', t('smart.version', { value:string(data.character_version) || display(data.character_version) })),
        element('p', tokens, 'cl-smart-token-total'));
    return side;
}

function display(value) {
    if (value === undefined) return t("ui.unknown");
    if (value === absent) return t("ui.absent");
    if (empty(value)) return t("ui.empty");
    return text(value) ?? t("ui.unknown");
}

export function renderTokens(container, tokens, { left = 'Local', right = 'Online' } = {}) {
    const table = element('table');
    const head = element('thead'), body = element('tbody'), header = element('tr');
    for (const value of [t('ui.field-or-group'), sideLabel(left), sideLabel(right)]) header.append(element('th', value));
    head.append(header);
    const approximation = tokens.exact ? '' : '~';
    const renderCount = count => count === undefined ? t("ui.unknown") : approximation + number(count);
    for (const group of tokens.groups) {
        const items = tokens.rows.filter(row => tokenGroups[group.group].includes(row.key));
        if (items.length > 1) {
            const row = element('tr', null, 'cl-smart-token-group');
            const remote = items.some(item => item.remote !== undefined) ? group.remote : undefined;
            row.append(element('th', t('smart.group.' + Object.keys(tokenGroups).indexOf(group.group))), element('td', renderCount(group.local)),
                element('td', renderCount(remote) + (remote !== undefined && group.partial ? ' ' + t('smart.partial') : '')));
            body.append(row);
        }
        for (const item of items) {
            const row = element('tr');
            row.append(element('th', items.length === 1 ? t('smart.group.' + Object.keys(tokenGroups).indexOf(group.group)) : fieldLabel(item.key)),
                element('td', renderCount(item.local)), element('td', renderCount(item.remote)));
            body.append(row);
        }
    }
    table.append(head, body);
    const estimate = element('p', tokens.exact ? t("ui.local-gpt-2-tokenizer-sum-of-field") : t("ui.estimated-locally-at-4-characters-per-token"));
    const comparison = tokens.comparable
        ? (tokens.partial ? t('smart.comparableFields') + ' · ' : '') + t('smart.tokenDifference', {
            estimate:approximation + number(Math.abs(tokens.delta)), right:sideLabel(right), left:sideLabel(left).toLowerCase(),
            percentage:tokens.percent == null ? t('smart.percentageUnavailable')
                : new Intl.NumberFormat(document.documentElement.lang || undefined, { signDisplay:'exceptZero', style:'percent', maximumFractionDigits:1 }).format(tokens.percent / 100),
        })
        : t("ui.difference-unavailable-there-are-no-comparable-token");
    container.append(estimate, element('p', comparison), table);
}

export function renderFields(container, rows, differenceOnly, selected, { left: leftLabel = 'Local', right: rightLabel = 'Online' } = {}) {
    container.replaceChildren();
    const visible = rows.filter(row => !differenceOnly || row.different);
    if (!visible.length) container.append(element('p', t("ui.no-known-differences")));
    for (const row of visible) {
        const section = element('section', null, 'cl-smart-field');
        section.dataset.comparison = row.online === undefined ? 'unknown' : row.different ? 'changed' : 'same';
        const unknown = rightLabel === 'Online' ? t('ui.unknown-online') : t('smart.unknownSide', { side:sideLabel(rightLabel) });
        const status = row.online === undefined ? unknown : row.different ? t("ui.different") : t("ui.same");
        const label = (Object.hasOwn(fields, row.key) ? fieldLabel(row.key) : row.label) + ' · ' + status;
        if (selected?.has(row.key)) {
            const choice = element('label');
            const checkbox = element('input');
            checkbox.type = 'checkbox';
            checkbox.value = row.key;
            checkbox.checked = selected.get(row.key);
            checkbox.onchange = () => selected.set(row.key, checkbox.checked);
            choice.append(checkbox, document.createTextNode(' ' + t('smart.applyField', { field:label })));
            section.append(choice);
        } else {
            section.append(element('h4', label));
        }
        const columns = element('div', null, 'cl-smart-columns');
        const [left, right] = [row.local, row.online].map(display);
        const diff = row.different && [row.local, row.online].every(value => typeof value === 'string' && value.length <= 2000)
            ? generateSideBySideDiff(row.local, row.online) : null;
        for (const [index, value] of [left, right].entries()) {
            const col = element('div', null, 'cl-smart-value');
            col.append(element('small', sideLabel(index ? rightLabel : leftLabel)));
            const body = element('div', value);
            if (diff && !empty(index ? row.online : row.local)) body.innerHTML = index ? diff.remoteHtml : diff.localHtml;
            col.append(body);
            columns.append(col);
        }
        section.append(columns);
        container.append(section);
    }
}

let active;
export async function reviewSmartImport(online, candidates, options = {}) {
    if (active || !candidates.length) return { choice:'skip' };
    const registry = window.ProviderRegistry;
    const dialog = element('dialog', null, 'cl-smart-import');
    dialog.id = 'preImportDuplicateModal';
    dialog.classList.add('visible');
    dialog.setAttribute('aria-labelledby', 'clSmartImportTitle');
    const heading = element('h2', options.preview ? t("ui.compare-with-local-character") : t("ui.review-possible-duplicates"));
    heading.id = 'clSmartImportTitle';
    const header = element('header');
    const close = button(t("ui.close"));
    header.append(heading, close);
    const body = element('div', null, 'cl-smart-content');
    const pickerLabel = element('label', t("ui.local-character"), 'cl-smart-picker');
    const picker = element('select');
    if (options.requireSelection) {
        const placeholder = new Option(t("ui.choose-a-local-character"), '', true, true);
        placeholder.disabled = true;
        picker.append(placeholder);
    }
    for (const [index, candidate] of candidates.entries()) {
        const name = candidate.char.data?.name || candidate.char.name || t("ui.unnamed-character");
        picker.append(new Option(name + ' · ' + candidate.char.avatar, String(index)));
    }
    pickerLabel.append(picker);
    const pairs = element('div', null, 'cl-smart-columns');
    const reason = element('p', null, 'cl-smart-reason');
    const status = element('p', null, 'cl-smart-status');
    status.setAttribute('role', 'status');
    const details = element('details');
    details.append(element('summary', t("ui.token-breakdown")));
    const tokenContent = element('div');
    details.append(tokenContent);
    const compare = element('details');
    compare.append(element('summary', t("ui.compare-card-fields")));
    const choiceLabel = element('label', null, 'cl-smart-filter');
    const filter = element('input');
    filter.type = 'checkbox';
    choiceLabel.append(filter, document.createTextNode(t("ui.only-differences")));
    const differences = element('div');
    compare.append(choiceLabel, differences);
    body.append(pickerLabel, pairs, reason, details, compare);
    const footer = element('footer');
    const skip = button(options.preview ? t("ui.done") : t("ui.skip"));
    skip.id = 'preImportSkipBtn';
    const separate = button(t("ui.import-as-separate-character"));
    separate.id = 'preImportAnyway';
    separate.hidden = !!options.preview || online.allowImport === false;
    const openLocal = button(t("ui.open-card"));
    const update = button(t("ui.update-existing-character"));
    const link = button(t("ui.link-existing-character"), 'primary');
    footer.append(status, skip, openLocal, separate, update, link);
    dialog.append(header, body, footer);

    return new Promise(resolve => {
        let generation = 0, busy = false, openingLocal = false, choice = 'skip', selected = null, saved, rows, updateSelection;
        let tokenController;
        const finish = answer => { choice = answer; dialog.close(); };
        const tokenSummary = (tokens, side) => {
            if (side === 'online' && !tokens.rows.some(row => row.remote !== undefined)) return t("ui.tokens-unknown");
            return t('smart.tokenCount', { count:tokens[side], estimate:tokens.exact ? '' : '~' })
                + (side === 'online' && tokens.partial ? ' ' + t('smart.availableFields') : '');
        };
        const showTokens = (card, exact) => {
            const totals = compareTokens(card, online, options.estimate, exact);
            const [localTotal, onlineTotal] = pairs.querySelectorAll('.cl-smart-token-total');
            localTotal.textContent = tokenSummary(totals, 'local');
            onlineTotal.textContent = tokenSummary(totals, 'online');
            tokenContent.replaceChildren();
            renderTokens(tokenContent, totals);
        };
        const paintRows = () => renderFields(differences, rows || [], filter.checked, updateSelection);
        const publishConfirmedLink = card => {
            try { options.onLink?.(card, online.provider); }
            catch (error) { console.warn('[Smart Import] Saved link could not be displayed immediately.', error); }
        };
        filter.onchange = paintRows;
        skip.onclick = close.onclick = () => finish('skip');
        separate.onclick = () => finish('import');
        openLocal.onclick = () => {
            if (busy || !selected?.char) return;
            openingLocal = true;
            finish('skip');
            CoreAPI.openCharModalElevated(selected.char, [selected.char]);
        };
        const setBusy = value => {
            busy = value;
            for (const control of [picker, close, skip, openLocal, separate, update, link]) control.disabled = value;
        };
        const paint = async () => {
            const seq = ++generation;
            tokenController?.abort();
            const controller = new AbortController();
            tokenController = controller;
            selected = picker.value === '' ? null : candidates[Number(picker.value)];
            const candidate = selected;
            saved = null;
            updateSelection = null;
            openLocal.disabled = !candidate;
            details.hidden = compare.hidden = !candidate;
            if (!candidate) {
                update.disabled = link.disabled = true;
                return;
            }
            tokensAndFields(null);
            status.textContent = t("ui.reading-saved-character");
            try {
                const snapshot = await loadLocalCard(candidate.char.avatar);
                if (seq !== generation || !dialog.open) return;
                saved = snapshot;
                const state = tokensAndFields(saved.card);
                if (state.status === 'linked') publishConfirmedLink(saved.card);
                const counts = await localTokenCounts(saved.card, online, controller.signal).catch(() => null);
                if (counts && seq === generation && dialog.open) {
                    saved.counts = counts;
                    showTokens(saved.card, counts);
                }
            } catch (error) {
                if (seq !== generation || !dialog.open) return;
                status.textContent = error.message;
            }
        };
        function tokensAndFields(card) {
            const state = card ? linkState(card, online, registry) : null;
            const source = state?.provider?.name || registry?.getProvider(online.provider)?.name || t('smart.online');
            const localSource = card && registry?.getCharacterProvider(card)?.provider?.name;
            const totals = compareTokens(card || {}, online, options.estimate, card ? saved?.counts : null);
            pairs.replaceChildren(
                summary('Local', (card || selected.char).data || selected.char, CoreAPI.getCharacterAvatarStThumbUrl(selected.char.avatar),
                    localSource || t("ui.local-library"), card ? tokenSummary(totals, 'local') : t("ui.tokens-unknown")),
                summary('Online', online.fields, online.avatarUrl, source, tokenSummary(totals, 'online')),
            );
            reason.textContent = candidateReason(card
                ? { ...selected, exactSource:state.status === 'linked' } : selected, online, card || selected.char);
            status.textContent = state?.label || '';
            link.textContent = state?.status === 'linked' ? t("ui.already-linked") : t("ui.link-existing-character");
            link.disabled = state?.status !== 'available';
            update.textContent = t("ui.update-existing-character");
            rows = card ? comparisonRows(card, online) : [];
            const known = new Set(rows.filter(row => row.online !== undefined && row.online !== null && row.online !== absent
                && row.key !== 'character_book' && row.key !== 'character_version').map(row => row.key));
            const diffs = card ? compareCards(card.data, { data:online.fields }, known) : [];
            update.dataset.fields = JSON.stringify(diffs.map(row => row.field));
            update.disabled = !diffs.length || state?.status === 'conflict' || !!card?.data?.extensions?.update_locked;
            tokenContent.replaceChildren();
            if (card) renderTokens(tokenContent, totals);
            paintRows();
            return state;
        }
        picker.onchange = paint;
        link.onclick = async () => {
            if (busy || !saved) return;
            setBusy(true);
            status.textContent = t("ui.saving-source-link");
            try {
                const result = await linkExistingCard(saved, online, registry);
                publishConfirmedLink(result.card);
                CoreAPI.showToast(result.choice === 'linked' ? t("ui.source-linked") : t("ui.already-linked"), 'success');
                finish(result.choice);
            } catch (error) {
                setBusy(false);
                updateSelection = null;
                tokensAndFields(saved.card);
                status.textContent = error.message;
            }
        };
        update.onclick = async () => {
            if (busy || !saved) return;
            if (!updateSelection) {
                updateSelection = new Map(JSON.parse(update.dataset.fields).map(field => [field, false]));
                compare.open = true;
                filter.checked = true;
                paintRows();
                update.textContent = t("ui.apply-selected-fields");
                status.textContent = t("ui.choose-the-differences-to-apply");
                compare.scrollIntoView({ block:'nearest' });
                return;
            }
            const changes = Object.fromEntries([...updateSelection].filter(([, checked]) => checked).map(([key]) => [key, online.fields[key]]));
            if (!Object.keys(changes).length) {
                status.textContent = t("ui.choose-at-least-one-field");
                return;
            }
            setBusy(true);
            try {
                const current = await loadLocalCard(saved.card.avatar);
                if (current.revision !== saved.revision) throw new Error(t("ui.the-character-changed-reopen-the-comparison-and"));
                if (current.card.data.extensions?.update_locked) throw new Error(t("ui.updates-are-locked-for-this-character"));
                const versions = CoreAPI.getModule('character-versions');
                if (current.card.data.extensions?.version_uid) await versions?.autoSnapshotBeforeChange?.(current.card, 'update');
                const verify = async () => {
                    const { card } = await loadLocalCard(current.card.avatar);
                    if (Object.entries(changes).some(([key, value]) => !equal(card.data[key], value))) {
                        throw new Error(t("ui.the-selected-updates-could-not-be-verified"));
                    }
                };
                if (!await CoreAPI.applyCardFieldUpdates(current.card.avatar, changes, { surgical:true, verify })) {
                    throw new Error(t("ui.the-selected-updates-could-not-be-saved"));
                }
                CoreAPI.showToast(t("ui.selected-fields-updated"), 'success');
                finish('updated');
            } catch (error) {
                setBusy(false);
                link.disabled = linkState(saved.card, online, registry).status !== 'available';
                status.textContent = error.message;
            }
        };
        const trigger = document.activeElement;
        dialog.addEventListener('cancel', event => { event.preventDefault(); if (!busy) finish('skip'); });
        dialog.addEventListener('close', () => {
            active = null;
            ++generation;
            tokenController?.abort();
            dialog.remove();
            if (!openingLocal && trigger?.isConnected) trigger.focus({ preventScroll:true });
            resolve({ choice, avatar:selected?.char.avatar });
        }, { once:true });
        active = dialog;
        document.body.append(dialog);
        dialog.showModal();
        if (options.preview) { compare.open = true; details.open = true; }
        void paint();
    });
}
