import * as CoreAPI from './core-api.js';
import { bindText, t } from './i18n.js';
import { readLocalCard } from './library-quality.js';
import { getCardPngUrl } from './providers/chartavern/chartavern-api.js';
import { BrowseView } from './providers/browse-view.js';
import { contentHash, estimateCost, localizedPassport } from './smart-summary-core.js';
import { createSummaryStorage } from './smart-summary-storage.js';
import { connectionForReview, estimateInputTokens, reviewRequest } from './recommendation-review.js';
import { COMPARE_OUTPUT_TOKENS, compareFields, compareMessages, comparisonSections, makeComparePair, orderedSides, parseCompareResult, projectCompareCard } from './smart-compare-core.js';
import { compareCached, compareStorage, compareVariant, saveComparison } from './smart-compare-storage.js';

const tr = (key, vars) => t('smart.compare.' + key, vars);
const fieldLabel = key => ['biography', 'depth_prompt', 'smart_summary'].includes(key) ? tr(key) : t('smart.field.' + key);
const css = new URL('./smart-compare.css', import.meta.url).href;
let active;

function node(tag, value) {
    const element = document.createElement(tag);
    if (value) element.textContent = value;
    return element;
}

function control(key, action) {
    const button = bindText(node('button'), 'smart.compare.' + key);
    button.className = 'action-btn secondary';
    button.type = 'button';
    button.onclick = action;
    return button;
}

function fieldList(keys) {
    return keys.length ? keys.map(fieldLabel).join(', ') : tr('none');
}

async function compareSide(source, signal, scope, language) {
    if (source.provider) {
        const id = source.link?.fullPath || source.link?.id;
        if (!['string', 'number'].includes(typeof id) || !String(id).trim()) throw Error(tr('unavailable'));
        return {
            id:JSON.stringify(['online', source.provider, String(id)]),
            name:typeof source.fields?.name === 'string' && source.fields.name || tr('online-card'), avatar:source.avatarUrl,
            fallback:source.provider === 'chartavern' && String(id).includes('/') ? getCardPngUrl(String(id)) : null,
            projection:projectCompareCard(source.fields, null, { external:true }),
        };
    }
    const { card } = await readLocalCard(source, signal, false, 32 * 1024 * 1024);
    let summary;
    if (card) {
        try {
            const storage = await createSummaryStorage(CoreAPI, source.avatar, scope,
                (url, opts) => fetch(url, { ...opts, signal }));
            const record = await storage.read();
            if (record?.hash && record.hash === await contentHash(card)) summary = localizedPassport(record, language);
        } catch { /* The original is still available when a summary cannot be read. */ }
    }
    signal.throwIfAborted();
    return {
        id:JSON.stringify(['local', source.avatar]), name:card?.data?.name || card?.name || source.name || source.avatar,
        avatar:CoreAPI.getCharacterAvatarStThumbUrl(source.avatar),
        projection:projectCompareCard(card, summary),
    };
}

async function loadPair(sources, signal, scope, language) {
    const sides = await Promise.all(sources.map(source => compareSide(source, signal, scope, language)));
    signal.throwIfAborted();
    return { sides, pair:await makeComparePair(sides) };
}

async function currentConnection() {
    const settings = await CoreAPI.getLlmSettings();
    if (!settings.activeModel || !settings.activeSource) throw Error(tr('connection-needed'));
    const connection = await connectionForReview({
        activeSource:settings.activeSource, activeModel:settings.activeModel, activePreset:settings.activePreset,
        temperature:0.2, summaryQueue:true, compare:true,
    });
    const limit = Number(settings.activePreset?.openai_max_context);
    const context = limit > 0 ? limit : 9400;
    const output = Math.min(COMPARE_OUTPUT_TOKENS, Math.floor(context * 0.35));
    return { connection, output, input:Math.min(6500, context - output - 128) };
}

async function profileIdentity(signal) {
    const response = await CoreAPI.apiRequest('/users/me', 'GET', null, { cache:'no-store', redirect:'error', signal });
    const user = response?.ok ? await response.json() : null;
    if (!user?.handle) throw Error(tr('profile-unavailable'));
    return JSON.stringify([user.handle, user.created ?? null]);
}

function coverageData(data) {
    return data.map(side => ({
        completeness:side.completeness,
        included:Object.keys(side.fields),
        missing:side.missing,
        shortened:side.shortened,
    }));
}

function coverageBlock(side, data) {
    const section = node('section');
    section.append(node('h3', side.name), node('p', tr(data.completeness)));
    section.append(
        node('p', tr('included', { fields:fieldList(data.included) })),
        node('p', tr('missing-fields', { fields:fieldList(data.missing) })),
    );
    if (data.shortened.length) section.append(node('p', tr('shortened', { fields:fieldList(data.shortened) })));
    return section;
}

function avatarHeader(sides) {
    return sides.map(side => {
        const card = node('div');
        card.className = 'sc-avatar';
        const img = node('img');
        img.alt = '';
        img.referrerPolicy = 'no-referrer';
        if (side.fallback) {
            img.dataset.fallbackSrc = side.fallback;
            BrowseView.loadImage(img, side.avatar || side.fallback);
        } else {
            img.onerror = () => { img.onerror = null; img.src = '/img/ai4.png'; };
            img.src = side.avatar || '/img/ai4.png';
        }
        card.append(img, node('strong', side.name));
        return card;
    });
}

function resultView(result, sides, order) {
    const content = node('div');
    const copy = [tr('title') + ' · ' + sides.map(side => side.name).join(' / ')];
    const section = (key, value, root = content, tag = 'h3') => {
        if (!value) return;
        const title = tr(key);
        root.append(node(tag, title), node('p', value));
        copy.push(title, value);
    };
    section('summary', result.summary);
    section('recommendation', tr(result.recommendation) + '\n' + result.rationale);
    const detail = node('details');
    detail.append(node('summary', tr('details')));
    for (const key of comparisonSections) {
        const root = key === 'differences' ? content : detail;
        const row = result.sections[key];
        if (!row.a && !row.b && !row.analysis && !row.evidence.length) continue;
        const title = tr(key);
        root.append(node('h3', title));
        copy.push(title);
        const columns = node('div');
        columns.className = 'sc-columns';
        orderedSides(row, order).forEach((value, index) => {
            const part = node('div');
            part.append(node('strong', sides[index].name), node('p', value || tr('no-evidence')));
            columns.append(part);
            copy.push(sides[index].name + ' · ' + (value || tr('no-evidence')));
        });
        root.append(columns);
        if (row.analysis) { root.append(node('p', row.analysis)); copy.push(row.analysis); }
        if (row.evidence.length) {
            const evidence = tr('evidence', { fields:fieldList(row.evidence) });
            root.append(node('small', evidence));
            copy.push(evidence);
        }
    }
    section('similarities', result.similarities, detail);
    section('limitations', result.limitations, detail);
    content.append(detail);
    return { content, copy };
}

export function openSmartCompare(left, right = null) {
    if (!left || active?.open) return;
    if (!document.querySelector('link[data-cl-smart-compare]')) {
        const style = node('link');
        style.rel = 'stylesheet';
        style.href = css;
        style.dataset.clSmartCompare = '1';
        document.head.append(style);
    }
    const dialog = active = node('dialog');
    dialog.id = 'smartCompare';
    dialog.className = 'cl-smart-compare';
    dialog.setAttribute('aria-labelledby', 'smartCompareTitle');
    const heading = bindText(node('h2'), 'smart.compare.title');
    heading.id = 'smartCompareTitle';
    const header = node('header');
    header.append(heading, control('close', () => dialog.close()));
    const people = node('div');
    people.className = 'sc-columns';
    const status = node('p');
    status.setAttribute('role', 'status');
    const error = node('p');
    error.setAttribute('role', 'alert');

    const coverage = node('details');
    coverage.append(bindText(node('summary'), 'smart.compare.coverage'));
    const coverageColumns = node('div');
    coverageColumns.className = 'sc-columns';
    coverage.append(coverageColumns);
    coverage.hidden = true;

    const prices = node('details');
    prices.append(bindText(node('summary'), 'smart.compare.prices'));
    const priceFields = node('div');
    priceFields.className = 'sc-columns';
    const priceInputs = ['price-input', 'price-output'].map(key => {
        const label = node('label');
        const input = node('input');
        input.type = 'number';
        input.min = '0';
        input.step = 'any';
        label.append(bindText(node('span'), 'smart.compare.' + key), input);
        priceFields.append(label);
        return input;
    });
    prices.append(priceFields);
    const actions = node('div');
    actions.className = 'sc-actions';
    const result = node('div');
    result.className = 'sc-result';
    const run = control('run', () => void generate());
    const cancel = control('cancel', () => request?.abort());
    const copy = control('copy', () => void copyResult());
    cancel.hidden = copy.hidden = true;
    run.disabled = true;
    actions.append(run, cancel, copy);
    dialog.append(header, people, status, error, coverage, prices, actions, result);
    document.body.append(dialog);

    const openedBy = document.activeElement;
    const scope = window.getLibraryAnalysisContext?.()?.scope;
    const language = /^ru\b/i.test(document.documentElement.lang) ? 'ru' : 'en';
    let selected = right, read, request, model, input, pair, sides, store, variant, record, copied, profile;

    if (!right) {
        const candidates = CoreAPI.getAllCharacters().filter(char => char.avatar && char.avatar !== left.avatar);
        const label = node('label');
        const picker = node('select');
        picker.setAttribute('data-smart-compare', 'picker');
        picker.append(new Option(tr('choose'), ''));
        for (const [index, char] of candidates.entries()) picker.append(new Option(char.name + ' · ' + char.avatar, String(index)));
        picker.onchange = () => {
            selected = picker.value === '' ? null : candidates[Number(picker.value)];
            void prepare();
        };
        label.append(bindText(node('span'), 'smart.compare.choose-card'), picker);
        people.before(label);
    }
    dialog.addEventListener('close', () => {
        read?.abort();
        request?.abort();
        active = null;
        dialog.remove();
        if (openedBy instanceof HTMLElement && openedBy.isConnected) openedBy.focus({ preventScroll:true });
    }, { once:true });
    dialog.showModal();
    void prepare();

    function paint(recordToShow, stale = false) {
        record = recordToShow;
        result.replaceChildren();
        copy.hidden = !record;
        bindText(run, 'smart.compare.' + (record ? 'rerun' : 'run'));
        if (!record) return;
        const dated = new Date(record.date).toLocaleString(language);
        const provenance = tr('provenance', { model:record.model, date:dated });
        if (stale) result.append(node('p', tr('stale')));
        const view = resultView(record.result, sides, pair.order);
        result.append(node('p', provenance), view.content);
        const prior = node('details');
        prior.append(node('summary', tr('saved-coverage')));
        const columns = node('div');
        columns.className = 'sc-columns';
        pair.order.forEach((index, display) => columns.append(coverageBlock(sides[display], record.coverage[index])));
        prior.append(columns);
        result.append(prior);
        const used = [...columns.children].map(column => [...column.children].map(child => child.textContent).join('\n'));
        copied = [provenance, ...(stale ? [tr('stale')] : []), ...view.copy, tr('saved-coverage'), ...used].join('\n\n');
    }

    async function prepare() {
        read?.abort();
        request?.abort();
        request = null;
        const signal = (read = new AbortController()).signal;
        run.disabled = true;
        cancel.hidden = true;
        error.textContent = '';
        status.textContent = selected ? tr('loading') : tr('choose');
        coverage.hidden = true;
        paint(null);
        people.replaceChildren(...avatarHeader([left, selected].filter(Boolean).map(source => ({
            name:source.name || (typeof source.fields?.name === 'string' && source.fields.name) || source.avatar || tr('online-card'),
            avatar:source.provider ? source.avatarUrl : CoreAPI.getCharacterAvatarStThumbUrl(source.avatar),
        }))));
        if (!selected) return;
        try {
            if (!scope) throw Error(tr('profile-unavailable'));
            const nextProfile = await profileIdentity(signal);
            const loaded = await loadPair([left, selected], signal, scope, language);
            signal.throwIfAborted();
            profile = nextProfile;
            ({ sides, pair } = loaded);
            people.replaceChildren(...avatarHeader(sides));
            const candidateData = pair.sides.map(({ projection }) => ({
                ...projection, shortened:[], missing:compareFields.filter(key => !Object.hasOwn(projection.fields, key)),
            }));
            showCoverage(candidateData);
            if (sides.some(side => !side.projection.substantive)) throw Error(tr('definition-needed'));
            const chosenModel = await currentConnection();
            signal.throwIfAborted();
            model = chosenModel;
            input = compareMessages(pair, language, model.input);
            showCoverage(input.data);
            store = compareStorage(CoreAPI, pair.key, scope, (url, opts) => fetch(url, { ...opts, signal }));
            variant = compareVariant(model.connection, language);
            const cache = await store.read();
            signal.throwIfAborted();
            const cached = compareCached(cache, variant, pair.hashes);
            paint(cached.record, cached.stale);
            status.textContent = '';
            run.disabled = false;
        } catch (problem) {
            if (signal.aborted) return;
            status.textContent = '';
            error.textContent = tr(problem.code === 'context' ? 'context' : 'setup-error', { message:problem.message });
        }
    }

    function showCoverage(data) {
        const fields = coverageData(data);
        coverageColumns.replaceChildren(...pair.order.map((index, display) => coverageBlock(sides[display], fields[index])));
        coverage.hidden = false;
        coverage.open = data.some(side => side.completeness !== 'original' || side.shortened.length);
    }

    async function copyResult() {
        if (!record) return;
        try {
            await navigator.clipboard.writeText(copied);
            status.textContent = tr('copied');
        } catch { error.textContent = tr('copy-error'); }
    }

    async function generate() {
        if (request || run.disabled || !input || !model) return;
        const controller = request = new AbortController();
        const signal = controller.signal;
        const currentSelection = selected;
        const prepared = { profile, pair, model, input, variant, store };
        run.disabled = true;
        cancel.hidden = false;
        error.textContent = '';
        status.textContent = '';
        try {
            const cost = priceInputs.some(field => field.value === '') ? null
                : estimateCost(estimateInputTokens([prepared.input.messages]), prepared.model.output, ...priceInputs.map(field => Number(field.value)));
            const note = tr('review-note', {
                bytes:prepared.input.safeTokens, output:prepared.model.output,
                cost:cost === null ? tr('unknown-cost') : '$' + cost.toFixed(6),
            }) + (prepared.input.data.some(side => side.shortened.length) ? ' ' + tr('reduced') : '');
            const approved = await reviewRequest({
                connection:prepared.model.connection, batches:[prepared.input.messages], count:2,
                fields:[...new Set(prepared.input.data.flatMap(side => Object.keys(side.fields)))].map(fieldLabel),
                title:tr('review'), note,
            }, signal);
            if (!approved) return;
            if (await profileIdentity(signal) !== prepared.profile || window.getLibraryAnalysisContext?.()?.scope !== scope) {
                throw Error(tr('profile-unavailable'));
            }
            const latest = await loadPair([left, currentSelection], signal, scope, language);
            const destination = await currentConnection();
            if (compareVariant(destination.connection, language) !== prepared.variant || destination.input !== prepared.model.input ||
                latest.pair.hashes.some((hash, index) => hash !== prepared.pair.hashes[index])) {
                throw Object.assign(new Error(tr('changed')), { code:'changed' });
            }
            signal.throwIfAborted();
            status.textContent = tr('running');
            const reply = await prepared.model.connection.send(prepared.input.messages,
                AbortSignal.any([signal, AbortSignal.timeout(120000)]), prepared.model.output, { checkFinishReason:true });
            signal.throwIfAborted();
            const analysis = parseCompareResult(reply);
            if (await profileIdentity(signal) !== prepared.profile || window.getLibraryAnalysisContext?.()?.scope !== scope) {
                throw Error(tr('profile-unavailable'));
            }
            const latestResult = await loadPair([left, currentSelection], signal, scope, language);
            const stale = latestResult.pair.hashes.some((hash, index) => hash !== prepared.pair.hashes[index]);
            signal.throwIfAborted();
            const next = {
                variant:prepared.variant, hashes:prepared.pair.hashes, date:new Date().toISOString(),
                model:prepared.model.connection.model, result:analysis, coverage:coverageData(prepared.input.data),
            };
            paint(next, stale);
            cancel.hidden = true;
            status.textContent = '';
            try {
                await saveComparison(prepared.store, next);
            } catch {
                if (!signal.aborted) error.textContent = tr('save-error');
            }
        } catch (problem) {
            if (!signal.aborted) {
                status.textContent = '';
                error.textContent = ['context', 'format', 'json', 'changed', 'response-length'].includes(problem.code)
                    ? tr(problem.code) : tr('error');
                if (problem.code === 'changed') {
                    await prepare();
                    if (dialog.open && !error.textContent) error.textContent = tr('changed');
                }
            }
        } finally {
            if (request === controller) {
                request = null;
                if (dialog.open) {
                    if (signal.aborted) status.textContent = tr('cancelled');
                    run.disabled = false;
                    cancel.hidden = true;
                }
            }
        }
    }
}
