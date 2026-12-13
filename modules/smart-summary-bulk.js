import * as api from './core-api.js';
import { readLocalCard } from './library-quality.js';
import { createSummaryStorage } from './smart-summary-storage.js';
import { createSafeProfileFile } from './profile-cas-store.js';
import { createSummaryQueue } from './smart-summary-queue.js';
import { createSummaryQueueStore } from './smart-summary-queue-store.js';
import { contentHash, createBilingualMessages, createMessages, estimateCost, parseBilingualPassport, parsePassport, summaryErrorText, SUMMARY_OUTPUT_TOKENS, SUMMARY_INPUT_TOKENS, FORMAT_VERSION, PROMPT_VERSION } from './smart-summary-core.js';
import { connectionForReview, reviewRequest } from './recommendation-review.js';
import { fetchOpenRouterPrice } from './openrouter-pricing.js';

const legacyOutputCap = 500;
let proposedAvatars = null;
const inputCap = SUMMARY_INPUT_TOKENS;
const usd = value => '$' + value.toFixed(6);
const amount = value => value === '' ? null : Number(value);
let panel, active, snapshot, settings, scope, store, localStore, legacyStore;
let counts = {}, failures = new Map(), frame = 0;
let priceGeneration = 0, priceRequest;
const framingAllowance = 256;
const utf8Bytes = message => new TextEncoder().encode(message.content).length;
const inputReserve = messages => framingAllowance + messages.reduce((bytes, message) => bytes + utf8Bytes(message), 0);

function updateCounts(old, next) {
    if (old) counts[old.state]--;
    if (!next) return;
    counts[next.state] = (counts[next.state] || 0) + 1;
    if (next.error) failures.set(next.id, next.error);
    else if (old?.error) failures.delete(next.id);
}

function setSnapshot(value, index, old) {
    snapshot = value;
    if (index >= 0) updateCounts(old, value.items[index]);
    if (index === undefined) {
        counts = {};
        failures = new Map();
        for (const item of value.items) updateCounts(null, item);
    }
}

function scheduleRender() {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; render(); });
}

function field(name) { return panel.querySelector('[data-' + name + ']'); }

function render() {
    if (!panel.open) return;
    const state = {idle:'Нет очереди', running:'Выполняется', paused:'На паузе', complete:'Завершена', cancelled:'Отменена'};
    const reason = {budget:'достигнут лимит бюджета', 'budget-overrun':'учтённые расходы превысили резерв бюджета', 'rate-limit':'лимит API', uncertain:'есть запрос с неопределённым результатом', storage:'ошибка записи', provider:'ошибка подключения к модели'};
    const billed = snapshot.usage?.cost;
    field('progress').textContent = [
        state[snapshot.state], reason[snapshot.pauseReason],
        'Готово ' + (counts.done || 0) + ' / ' + snapshot.items.length,
        'ожидают ' + (counts.pending || 0), 'активны ' + (counts.sending || 0),
        'пропущено ' + (counts.skipped || 0), 'ошибок ' + (counts.failed || 0), 'неопределённых ' + (counts.uncertain || 0),
        'запросов ' + (snapshot.requests || 0), 'учтено с резервом ' + usd(snapshot.reservedCost || 0),
        'стоимость от провайдера ' + (billed == null ? 'не сообщена' : usd(billed)),
        snapshot.overrun > 0 ? 'максимальное превышение с резервом ' + usd(snapshot.overrun) : '',
        'вход / выход / reasoning ' + ['input','output','reasoning'].map(key => snapshot.usage?.[key] ?? '—').join(' / '),
        snapshot.retryAfter > Date.now() ? 'Retry-After до ' + new Date(snapshot.retryAfter).toLocaleTimeString() : '',
    ].filter(Boolean).join(' · ');
    const errors = [];
    for (const [id,error] of failures) {
        const row = document.createElement('li');
        row.textContent = id + ': ' + error;
        errors.push(row);
        if (errors.length === 30) break;
    }
    field('errors').replaceChildren(...errors);
    field('start').disabled = !!active || ['running','paused'].includes(snapshot.state);
    field('resume').disabled = !!active || snapshot.state !== 'paused';
    field('pause').disabled = !active?.running;
    field('cancel').disabled = !active?.running && snapshot.state !== 'paused';
    field('retry').disabled = !!active || !counts.failed || snapshot.state === 'cancelled';
}

function init() {
    panel = document.createElement('dialog');
    panel.id = 'smartSummaryBulk';
    panel.className = 'cl-recommender-review';
    panel.innerHTML = `<div class="smart-summary-body">
      <h2>Smart Summary · массовая генерация</h2>
      <label>Карточки <select data-target><option value="all">Вся библиотека</option><option value="missing">Только без саммари</option><option value="selected">Выбранные карточки</option></select></label>
      <label>Профиль модели <select data-model></select></label>
      <p>Новые саммари сохраняются на английском с русским переводом.</p>
      <label>Лимит выходных токенов <input data-output-cap type="number" min="256" max="32768" step="1" value="${SUMMARY_OUTPUT_TOKENS}"></label>
      <p>Лимит применяется к новой очереди; существующая очередь сохраняет прежний лимит.</p>
      <label>Параллельность <select data-parallel><option>1</option><option selected>2</option><option>4</option><option>8</option></select></label>
      <p data-price-status role="status"></p><details data-price-details><summary>Цены модели</summary><label>Цена входа, $ / млн токенов <input data-input type="number" step="any" min="0"></label>
      <label>Цена выхода, $ / млн токенов <input data-output type="number" step="any" min="0"></label>
      </details><label>Предельный бюджет, $ <input data-budget type="number" step="any" min="0"></label>
      <p>Пауза и отмена прекращают отправку новых запросов. Уже отправленные запросы могут завершиться и сохранить результат.</p>
      <p>Бюджет ограничивает отправку по резерву. Фактический счёт зависит от провайдера и может превысить бюджет, пока запросы в работе. Новая очередь сохраняется в этом браузере для текущего профиля.</p>
      <p data-estimate role="status"></p><p data-progress role="status"></p><p data-error role="alert"></p>
      <details><summary>Ошибки и неопределённые запросы (первые 30)</summary><ul data-errors></ul></details>
      <div data-actions><button type="button" data-start>Проверить и запустить</button>
      <button type="button" data-pause>Пауза</button><button type="button" data-resume>Продолжить</button>
      <button type="button" data-retry>Повторить ошибки</button><button type="button" data-cancel>Отменить очередь</button>
      <button type="button" data-close>Закрыть</button></div></div>`;
    document.body.append(panel);
    window.registerOverlay?.({id:panel.id,tier:0,close:()=>panel.close(),visible:()=>panel.open});
    field('close').onclick = () => panel.close();
    field('start').onclick = () => command(start);
    field('resume').onclick = () => command(() => resume(false));
    field('retry').onclick = () => command(() => resume(true));
    field('pause').onclick = () => active?.pause();
    field('cancel').onclick = () => {
        if (active) active.cancel();
        else {
            const id = snapshot.id;
            void command(() => locked(() => save(doc => {
                if (doc.id !== id || doc.state !== 'paused') throw new Error('Очередь уже изменилась. Откройте её заново.');
                doc.state = 'cancelled';
            })));
        }
    };
    panel.addEventListener('input', event => {
        if (event.target === field('input') || event.target === field('output')) { priceGeneration++; priceRequest?.abort(); field('price-status').textContent = 'Цены указаны вручную.'; }
        estimate();
    });
    field('model').addEventListener('change', () => void refreshPrices());
}

async function refreshPrices() {
    const generation = ++priceGeneration;
    priceRequest?.abort();
    const model = models()[field('model').selectedIndex];
    field('input').value = field('output').value = '';
    if (!model || model.source !== 'openrouter') {
        field('price-status').textContent = 'Для этого подключения укажите цены вручную.';
        field('price-details').open = true;
        estimate();
        return;
    }
    const controller = priceRequest = new AbortController();
    field('price-status').textContent = 'Получение цен OpenRouter…';
    estimate();
    try {
        const price = await fetchOpenRouterPrice(model.model, AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]));
        if (generation !== priceGeneration) return;
        if (!price) throw new Error('Price unavailable');
        field('input').value = String(price.input);
        field('output').value = String(price.output);
        field('price-status').textContent = 'Цены из каталога OpenRouter: вход $' + price.input + ', выход $' + price.output + ' / млн токенов. Фактическая цена может отличаться.';
        field('price-details').open = false;
    } catch {
        if (generation !== priceGeneration) return;
        field('price-status').textContent = 'Цены OpenRouter недоступны или не подходят для оценки. Укажите их вручную.';
        field('price-details').open = true;
    } finally {
        if (generation === priceGeneration) { priceRequest = null; estimate(); }
    }
}

function cards() {
    if (field('target').value === 'intelligence' && proposedAvatars) return api.getAllCharacters().filter(card=>proposedAvatars.has(card.avatar));
    return field('target').value === 'selected' ? window.MultiSelect?.getSelected() || [] : api.getAllCharacters();
}

function estimate() {
    const count = cards().length;
    const model = field('model').selectedOptions[0]?.textContent || '—';
    const overhead = inputReserve(createBilingualMessages({},inputCap).messages);
    const cost = estimateCost(count * (inputCap * 4 + overhead), count * (field('output-cap').validity.valid && field('output-cap').value ? Number(field('output-cap').value) : 0), amount(field('input').value), amount(field('output').value));
    field('estimate').textContent = count + ' карточек · ' + model + ' · оценка по верхнему пределу входа и выхода: ' +
        (cost === null ? 'стоимость неизвестна; укажите цены модели.' : usd(cost)) + (field('target').value === 'missing' ? '. Верхняя оценка для всей библиотеки; число карточек без саммари будет проверено перед подтверждением.' : '. Актуальные и ручные саммари пропускаются.');
}

function locked(task) {
    if (!navigator.locks) throw new Error('Для защиты от повторных запросов нужны Web Locks. Откройте библиотеку через HTTPS или localhost.');
    return navigator.locks.request('character-library:summary:' + scope, {ifAvailable:true}, lock => {
        if (!lock) throw new Error('Очередь уже открыта для обработки в другом окне.');
        return task();
    });
}

async function save(edit, index) {
    const old = index >= 0 ? snapshot.items[index] : null;
    const change = await store.change(edit, index);
    setSnapshot(change.value, index, old);
    scheduleRender();
    return change.result;
}

async function refreshStore() {
    const local = await localStore.read();
    store = local.id ? localStore : legacyStore;
    setSnapshot(local.id ? local : await legacyStore.read());
}

function visibleError(error) { field('error').textContent = error.message || String(error); }
let commandRunning = false;
async function command(task) {
    if (commandRunning) return;
    commandRunning = true;
    field('error').textContent = '';
    try { await task(); } catch (error) { visibleError(error); }
    finally { commandRunning = false; render(); }
}

function models() {
    return [
        ...(settings.activeSource && settings.activeModel ? [{key:'active', model:settings.activeModel, source:settings.activeSource}] : []),
        ...settings.profiles.filter(p => p.api && p.model).map(p => ({
            key:String(p.id ?? p.name), model:p.model, source:p.api, profile:p,
        })),
    ];
}

async function connection(selection) {
    const model = models().find(m => m.key === selection.key && m.model === selection.model && m.source === selection.source);
    if (!model) throw new Error('Профиль модели изменился. Для другого подключения создайте новую очередь.');
    const result = await connectionForReview({profile:model.profile,activeSource:model.source,activeModel:model.model,activePreset:model.profile ? null : settings.activePreset,temperature:0.3,summaryQueue:true});
    if (selection.recipient && selection.recipient !== result.recipient) throw new Error('Получатель изменился. Создайте новую очередь для нового подключения.');
    return result;
}

function number(name) {
    const control = field(name);
    if (!control.validity.valid) throw new Error('Проверьте цены и бюджет.');
    return amount(control.value);
}

async function start() {
    let ids = [...new Set(cards().map(card => card.avatar).filter(Boolean))];
    const missingOnly = field('target').value === 'missing';
    if (missingOnly) {
        const scanScope = scope, found = new Array(ids.length);
        let cursor = 0;
        field('progress').textContent = 'Проверка наличия саммари…';
        await Promise.all(Array.from({length:Math.min(8,ids.length)}, async () => {
            while (cursor < ids.length) {
                const i = cursor++;
                const storage = await createSummaryStorage(api,ids[i],scanScope);
                found[i] = !(await storage.read());
            }
        }));
        if (scanScope !== window.getLibraryAnalysisContext?.()?.scope) throw new Error('Профиль библиотеки изменился.');
        ids = ids.filter((id,i) => found[i]);
        field('progress').textContent = 'Без саммари: ' + ids.length;
        if (!ids.length) throw new Error('Карточек без саммари не найдено.');
    }
    const index = field('model').selectedIndex;
    const model = models()[index];
    if (!ids.length || !model) throw new Error('Выберите карточки и профиль модели.');
    const capControl = field('output-cap'), outputCap = Number(capControl.value);
    if (!capControl.value || !capControl.validity.valid || !Number.isSafeInteger(outputCap)) throw new Error('Укажите лимит выходных токенов от 256 до 32768.');
    const input = number('input'), output = number('output'), budget = number('budget');
    if (budget === null || input === null || output === null) throw new Error('Укажите обе цены и предельный бюджет.');
    const selection = {key:model.key,model:model.model,source:model.source,language:'en', bilingual:true, missingOnly, inputCap, outputCap, parallel:Number(field('parallel').value),input,output,budget};
    const service = await connection(selection);
    selection.recipient = service.recipient;
    const sample = await readLocalCard({avatar:ids[0]}, AbortSignal.timeout(30000), false, 64 * 1024 * 1024);
    if (!sample.card) throw new Error('Первая карточка недоступна для просмотра.');
    const preview = createBilingualMessages(sample.card,inputCap);
    const approved = await reviewRequest({
        connection:service, batches:[preview.messages], count:ids.length, title:'Подтверждение массовой генерации',
        summary:'Пример запроса для первой карточки', fields:Object.keys(preview.card),
        note:(missingOnly ? 'Карточек без саммари: ' + ids.length + '. ' : '') + field('estimate').textContent + ' Выход: до ' + outputCap + ' токенов на карточку. Бюджет: ' + usd(budget) + '. Подтверждение разрешает отправку указанных полей всех выбранных карточек.',
    });
    if (!approved) return;
    await locked(async () => {
        await refreshStore();
        if (['running','paused'].includes(snapshot.state)) throw new Error('Сначала завершите или отмените предыдущую очередь.');
        if (scope !== window.getLibraryAnalysisContext?.()?.scope) throw new Error('Профиль библиотеки изменился.');
        store = localStore;
        await save(doc => {
            Object.assign(doc, {id:crypto.randomUUID(),state:'paused',selection,items:ids.map(id => ({id,state:'pending'})),requests:0,reservedCost:0,reservedTokens:0,usage:{},retryAfter:0,pauseReason:null,overrun:0});
        });
        await run(service);
    });
}

async function resume(retry) {
    const budget = number('budget');
    if (budget === null) throw new Error('Укажите предельный бюджет.');
    const id = snapshot.id;
    await locked(async () => {
        await refreshStore();
        if (snapshot.id !== id) throw new Error('Очередь уже изменилась. Откройте её заново.');
        if (snapshot.retryAfter > Date.now()) throw new Error('Дождитесь окончания Retry-After.');
        if (snapshot.state === 'cancelled' || !snapshot.selection) throw new Error('Очередь отменена или недоступна.');
        if (scope !== window.getLibraryAnalysisContext?.()?.scope) throw new Error('Профиль библиотеки изменился.');
        const service = await connection(snapshot.selection);
        await save(doc => {
            if (doc.state === 'running') {
                for (const item of doc.items) if (item.state === 'sending') {
                    item.state = 'uncertain';
                    item.error = 'Ответ потерян. Запрос мог быть оплачен.';
                }
            }
            doc.state = 'paused';
            doc.selection.budget = budget;
            if (retry) for (const item of doc.items) if (item.state === 'failed') {
                item.state = 'pending';
                item.error = null;
            }
        });
        await run(service);
    });
}

export function extractUsage(usage, selection) {
    const finite = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
    const input = finite(usage.prompt_tokens ?? usage.input_tokens);
    const output = finite(usage.completion_tokens ?? usage.output_tokens);
    return {
        input, output,
        reasoning:finite(usage.completion_tokens_details?.reasoning_tokens),
        cost:finite(usage.cost),
        estimatedCost:estimateCost(input,output,selection.input,selection.output),
    };
}

export function requestError(error, usage) {
    if (error.code === 'response-length') return Object.assign(new Error(summaryErrorText(error)), { definite:true, usage, stop:'provider' });
    const status = Number(error.status || 0);
    const definite = [400,401,403,404,422,429].includes(status);
    const result = Object.assign(new Error(status ? 'HTTP ' + status : 'Связь прервана. Запрос мог быть оплачен.'), {definite,usage});
    if (status === 429) {
        const value = error.retryAfter;
        const date = value && /^\d+(?:\.\d+)?$/.test(value) ? Date.now() + Number(value) * 1000 : Date.parse(value);
        result.retryAfter = Number.isFinite(date) ? date : Date.now() + 60000;
    } else if (definite) result.stop = 'provider';
    return result;
}

async function run(service) {
    const selection = snapshot.selection;
    const bilingual = selection.bilingual === true;
    const queueInputCap = Number.isSafeInteger(selection.inputCap) && selection.inputCap > 0 ? selection.inputCap : 6000;
    const outputCap = Number.isSafeInteger(selection.outputCap) && selection.outputCap > 0 ? selection.outputCap : legacyOutputCap;
    active = createSummaryQueue({
        store:{ read:async () => snapshot, change:save },
        limits:{cost:selection.budget}, parallel:selection.parallel,
        loadCard:async id => {
            const storage = await createSummaryStorage(api,id,scope);
            const existing = await storage.read();
            if (existing?.manual || selection.missingOnly && existing) return {skip:true};
            const {card} = await readLocalCard({avatar:id},AbortSignal.timeout(30000),false,64 * 1024 * 1024);
            if (!card) throw new Error('Карточка недоступна');
            return {card,storage,existing};
        },
        prepare:async loaded => {
            if (loaded.skip) return loaded;
            const hash = await contentHash(loaded.card);
            if (loaded.existing?.hash === hash) return {skip:true};
            const input = bilingual ? createBilingualMessages(loaded.card,queueInputCap) : createMessages(loaded.card,selection.language,queueInputCap);
            const tokens = inputReserve(input.messages);
            return {...loaded,...input,hash,tokens:tokens + outputCap,cost:estimateCost(tokens,outputCap,selection.input,selection.output)};
        },
        send:async (prepared,item) => {
            if (scope !== window.getLibraryAnalysisContext?.()?.scope) {
                throw Object.assign(new Error('Профиль библиотеки изменился.'),{definite:true,stop:'provider'});
            }
            let usage = null, reply;
            try {
                reply = await service.send(prepared.messages,AbortSignal.timeout(120000),outputCap,{checkFinishReason:true,onUsage:data => { usage = extractUsage(data,selection); }});
            } catch (error) { throw requestError(error,usage); }
            let localized;
            try { localized = bilingual ? parseBilingualPassport(reply)
                : { passport:parsePassport(reply,{generated:true}), language:selection.language }; }
            catch (error) { throw Object.assign(new Error(summaryErrorText(error)),{definite:true,usage,stop:'provider'}); }
            const result = {
                id:item.id, hash:prepared.hash, ...localized, model:selection.model,
                provider:selection.source, generatedAt:new Date().toISOString(), formatVersion:FORMAT_VERSION,
                promptVersion:PROMPT_VERSION, manual:false, truncated:prepared.truncated, usage,
            };
            try { await prepared.storage.replace(prepared.existing,result); }
            catch { throw Object.assign(new Error('Результат получен, но запись не подтверждена. Запрос мог быть оплачен.'),{stop:'storage',usage}); }
            return result;
        },
        onChange:scheduleRender,
    });
    try { await active.run(); }
    catch (error) {
        try {
            setSnapshot(await store.read());
            await active.recover();
        } catch { /* The persisted sending markers can be recovered when storage returns. */ }
        throw error;
    }
    finally { active = null; }
}

export async function openBulkSummary({avatars} = {}) {
    if (!panel) init();
    if (panel.open) return;
    const currentScope = window.getLibraryAnalysisContext?.()?.scope;
    if (!currentScope) throw new Error('Профиль библиотеки недоступен.');
    if (active && scope !== currentScope) throw new Error('Очередь запущена для другого профиля.');
    if (!active && !commandRunning) {
        if (scope !== currentScope || !localStore) {
            localStore?.close();
            localStore = await createSummaryQueueStore(currentScope);
        }
        scope = currentScope;
        legacyStore = createSafeProfileFile(api,{
            name:'_cl_summary_queue.json', scope, label:'Smart Summary queue',
            empty:() => ({version:1,items:[],state:'idle'}),
            validate:doc => {
                if (doc?.version !== 1 || !Array.isArray(doc.items)) throw new Error('Повреждено хранилище очереди.');
                return doc;
            },
        });
        [settings] = await Promise.all([api.getLlmSettings(),refreshStore()]);
        field('model').replaceChildren(...models().map(m => new Option(m.model + ' · ' + m.source,m.key)));
        if (snapshot.selection) {
            const {key,parallel,input,output,budget} = snapshot.selection;
            if (models().some(m => m.key === key)) field('model').value = key;
            for (const [name,value] of Object.entries({parallel,input,output,budget})) field(name).value = value;
        }
        try {
            await locked(async () => {
                await refreshStore();
                if (snapshot.state === 'running') {
                    const queue = createSummaryQueue({store:{change:save}});
                    await queue.recover();
                }
            });
        } catch (error) { visibleError(error); }
    }
    proposedAvatars = Array.isArray(avatars) ? new Set(avatars) : null;
    const target = field('target');
    target.querySelector('[value="intelligence"]')?.remove();
    if (proposedAvatars) target.add(new Option('Карточки из обзора без актуального саммари','intelligence'));
    target.value = proposedAvatars ? 'intelligence' : window.MultiSelect?.getSelected()?.length ? 'selected' : 'all';
    panel.showModal();
    if (snapshot.selection && ['running','paused'].includes(snapshot.state)) {
        priceGeneration++; priceRequest?.abort();
        field('price-status').textContent = 'Для существующей очереди используются сохранённые цены.';
    } else { void refreshPrices(); }
    estimate();
    render();
}
