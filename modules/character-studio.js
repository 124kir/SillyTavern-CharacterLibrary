import * as Core from './core-api.js';
import {
    addVersion, buildRequest, changedFields, contextText, current, dirty,
    fields, makeDraft, moveVersion, parseReply, privateFields, proposalEdits, same, testRequest, validValue,
} from './character-studio-core.js';
import { readWorkspace, saveWorkspace } from './character-studio-storage.js';
import { auditView, button, diffColumns, element, fieldLabel, makeFieldInput, makeView, printValue, readValue, tr } from './character-studio-view.js';
import { renderSettings } from './character-studio-settings.js';
import { fileActions } from './character-studio-files.js';
import { openPortraitStudio, writePortrait } from './portrait-studio.js';

const endpoint = '/plugins/cl-helper/character-studio';
const defaults = { profile: '', model: '', replyLanguage: '', cardLanguage: '', budget: 24000, output: 12000, outputLimitUpgraded: true, prompt: '', exclude: privateFields, lore: false };
let active;
let opening;

async function request(action, payload = {}, signal) {
    const response = await Core.apiRequest(endpoint, 'POST', { action, ...payload }, { signal, redirect: 'error' });
    if (!response.ok) {
        const code = response.status === 409 ? 'card-conflict' : action === 'context' && response.status === 404 ? 'helper' : 'card-error';
        throw new Error(code);
    }
    return action === 'png' ? response.blob() : response.json();
}

function ui(state, key) { return state.view.querySelector('[data-ui="' + key + '"]'); }
function notice(state, key, values) {
    state.notice = key ? tr(key, values) : '';
    ui(state, 'status').textContent = state.notice || saveStatus(state);
}

function saveStatus(state) {
    if (state.storageError) return tr(state.storageError);
    if (state.conflict) return tr('card-conflict');
    if (state.doc.editor) return tr('manual-pending');
    return tr(dirty(state.doc) || !state.doc.avatar ? 'draft-status' : 'saved-status');
}

function problem(state, error) {
    const code = error?.message;
    if (code === 'card-conflict') state.conflict = true;
    const known = ['card-conflict', 'schema', 'stale-proposal', 'storage', 'draft-conflict', 'card-error', 'helper', 'no-profile', 'name-required', 'uncertain', 'invalid-file'];
    if (code === 'context') notice(state, 'context-limit');
    else if (known.includes(code)) notice(state, code);
    else if (error?.code === 'response-length') notice(state, 'truncated');
    else if (error?.status === 429) notice(state, 'rate-limit');
    else if ([401, 403].includes(error?.status)) notice(state, 'auth');
    else if ([400, 413].includes(error?.status)) notice(state, 'request-rejected');
    else notice(state, 'generation-error');
}

function schedule(state) {
    clearTimeout(state.timer);
    state.timer = setTimeout(() => persist(state).catch(() => {}), 180);
}

function persist(state) {
    clearTimeout(state.timer);
    const snapshot = structuredClone(state.doc);
    state.writes = state.writes.catch(() => {}).then(async () => {
        if (state.storageError === 'draft-conflict') throw new Error(state.storageError);
        try {
            state.storageRevision = await saveWorkspace(state.key, state.storageRevision, snapshot);
            state.storageError = '';
        } catch (error) {
            state.storageError = error.message === 'draft-conflict' ? 'draft-conflict' : 'storage';
            notice(state, state.storageError);
            throw error;
        }
    });
    return state.writes;
}

function syncControls(state) {
    const view = state.view;
    ui(state, 'body').dataset.pane = state.pane;
    ui(state, 'body').dataset.editor = state.editor;
    for (const [attribute, selected] of [['pane', state.pane], ['editor', state.editor], ['chat', state.chat]]) {
        for (const node of view.querySelectorAll('button[data-' + attribute + ']')) {
            node.setAttribute('aria-pressed', String(node.dataset[attribute] === selected));
        }
    }
    view.querySelector('[data-action="save"]').disabled = !!state.busy || state.conflict || !!state.storageError;
    view.querySelector('[data-action="reload"]').hidden = !state.conflict || !state.doc.avatar;
    view.querySelector('[data-action="copy"]').hidden = !state.doc.avatar;
    view.querySelector('[data-action="copy"]').disabled = !!state.busy || state.conflict || !!state.storageError;
    view.querySelector('[data-action="stop"]').hidden = !state.controller || state.controller.signal.aborted;
    view.querySelector('[data-action="close"]').disabled = state.busy === 'save';
    ui(state, 'send').disabled = !!state.busy || !!state.storageError;
    ui(state, 'input').readOnly = !!state.busy;
    ui(state, 'input').placeholder = tr(state.chat === 'test' ? 'test-placeholder' : 'chat-placeholder');
    const count = Object.keys(state.doc.proposal?.changes ?? {}).length;
    for (const key of ['mobile-review', 'desktop-review']) ui(state, key).dataset.count = count || '';
    const field = ui(state, 'editor').querySelector('[data-field-input]');
    if (field) field.readOnly = !!state.busy;
    ui(state, 'status').textContent = state.notice || saveStatus(state);
}

function track(state, fn) {
    return event => {
        if (state.busy) return;
        try { fn(event); syncControls(state); }
        catch (error) { problem(state, error); }
    };
}

function editorValue(state) {
    if (!state.doc.editor) return;
    const { field, text } = state.doc.editor;
    let value;
    try { value = readValue(field, text); } catch { throw new Error('schema'); }
    const card = current(state.doc);
    if (!same(value, card[field]) && !validValue(field, value)) throw new Error('schema');
    addVersion(state.doc, { ...card, [field]: value }, 'manual');
    state.doc.editor = null;
    schedule(state);
}

function selectEditor(state, page) {
    editorValue(state);
    state.editor = page;
    state.pane = page === 'review' ? 'review' : 'card';
    renderWork(state);
}

function renderFields(state) {
    const nav = ui(state, 'fields');
    nav.replaceChildren();
    for (const field of fields) {
        const item = element('button', fieldLabel(field));
        item.type = 'button';
        item.setAttribute('aria-pressed', String(field === state.field));
        item.onclick = track(state, () => {
            editorValue(state);
            state.field = field;
            selectEditor(state, 'card');
        });
        nav.append(item);
    }
}

function renderField(state, wrapper) {
    const { doc, field } = state;
    const card = current(doc);
    const value = doc.editor?.field === field ? doc.editor.text : printValue(field, card[field]);
    const input = makeFieldInput(field, value);
    input.dataset.fieldInput = '';
    const header = element('div', '', 'cls-section-head');
    const lockLabel = element('label', '', 'cls-checkbox');
    const locked = element('input');
    locked.type = 'checkbox';
    locked.checked = doc.locks.includes(field);
    lockLabel.append(locked, tr('lock'));
    header.append(element('h3', fieldLabel(field)), lockLabel);
    locked.addEventListener('change', track(state, () => {
        doc.locks = locked.checked ? [...new Set([...doc.locks, field])] : doc.locks.filter(key => key !== field);
        if (locked.checked && doc.proposal?.changes[field] !== undefined) {
            delete doc.proposal.changes[field];
            if (!Object.keys(doc.proposal.changes).length) doc.proposal = null;
        }
        schedule(state);
    }));
    const reset = button('discard-input', track(state, () => {
        doc.editor = null;
        schedule(state);
        renderWork(state);
    }));
    reset.hidden = !doc.editor;
    input.addEventListener('input', () => {
        doc.editor = { field, text: input.value };
        reset.hidden = false;
        notice(state, null);
        schedule(state);
    });
    const actions = element('div', '', 'cls-row');
    actions.append(button('commit', track(state, () => {
        editorValue(state);
        notice(state, null);
        renderWork(state);
    })), reset);
    wrapper.append(header);
    if (field === 'tags' || field === 'alternate_greetings') wrapper.append(element('p', tr('array-hint'), 'cls-muted'));
    wrapper.append(input, actions);
}

function renderHistory(state, wrapper) {
    const doc = state.doc;
    const controls = element('div', '', 'cls-row');
    const go = at => {
        moveVersion(doc, at);
        schedule(state);
        renderWork(state);
    };
    const undo = button('undo', track(state, () => go(doc.at - 1)));
    const redo = button('redo', track(state, () => go(doc.at + 1)));
    undo.disabled = doc.at === 0;
    redo.disabled = doc.at === doc.versions.length - 1;
    controls.append(undo, redo);
    wrapper.append(element('h3', tr('history')), controls);
    const revisions = element('div', '', 'cls-revisions');
    doc.versions.forEach((version, index) => {
        const row = element('div', '', 'cls-row');
        row.append(element('span', tr('version.' + version.label) + ' · ' + new Date(version.time).toLocaleString()));
        if (doc.at === index) row.append(element('strong', tr('current')));
        else row.append(button('compare', track(state, () => {
            state.compare = index;
            renderWork(state);
        })), button('restore', track(state, () => go(index))));
        revisions.prepend(row);
    });
    wrapper.append(revisions);
    if (state.compare != null && doc.versions[state.compare]) {
        const other = doc.versions[state.compare].card;
        for (const field of Object.keys(changedFields(other, current(doc)))) {
            wrapper.append(element('h4', fieldLabel(field)));
            diffColumns(wrapper, other[field], current(doc)[field], field);
        }
    }
}

function renderProposal(state, wrapper) {
    const { doc } = state;
    wrapper.append(element('h3', tr('review')));
    const proposal = doc.proposal;
    if (!proposal || !Object.keys(proposal.changes).length) {
        wrapper.append(element('p', tr('no-proposal'), 'cls-muted'));
        return;
    }
    const actions = element('div', '', 'cls-row cls-proposal-controls');
    const checks = new Map();
    const apply = all => {
        const selected = [...checks].filter(([, row]) => all || row.checked).map(([field]) => field);
        if (!selected.length) return;
        const changes = proposalEdits(proposal, doc, selected);
        const remaining = Object.fromEntries(Object.entries(proposal.changes).filter(([field]) => !selected.includes(field)));
        addVersion(doc, { ...current(doc), ...changes }, 'copilot');
        doc.proposal = Object.keys(remaining).length ? { at: doc.at, changes: remaining, optimize: proposal.optimize } : null;
        schedule(state);
        notice(state, 'applied', { count: Object.keys(changes).length });
        renderWork(state);
    };
    actions.append(button('apply-selected', track(state, () => apply(false))), button('apply-all', track(state, () => apply(true))),
        button('reject', track(state, () => {
            doc.proposal = null;
            schedule(state);
            notice(state, 'rejected');
            renderWork(state);
        })));
    if (proposal.optimize) actions.append(button('token-count', () => countTokens(state)));
    wrapper.append(actions);
    for (const [field, value] of Object.entries(proposal.changes)) {
        const block = element('article', '', 'cls-change');
        const label = element('label', '', 'cls-checkbox');
        const check = element('input');
        check.type = 'checkbox';
        check.checked = true;
        checks.set(field, check);
        label.append(check, fieldLabel(field));
        block.append(label);
        const next = diffColumns(block, current(doc)[field], value, field);
        next.append(button('edit-proposal', track(state, () => {
            const input = makeFieldInput(field, printValue(field, proposal.changes[field]));
            const commit = button('commit-proposal', track(state, () => {
                let nextValue;
                try { nextValue = readValue(field, input.value); } catch { throw new Error('schema'); }
                if (!validValue(field, nextValue)) throw new Error('schema');
                proposal.changes[field] = nextValue;
                schedule(state);
                renderWork(state);
            }));
            next.replaceChildren(element('h4', tr('after')), input, commit);
            input.focus();
        })));
        wrapper.append(block);
    }
}

function renderWork(state) {
    const target = ui(state, 'editor');
    target.replaceChildren();
    renderFields(state);
    if (state.editor === 'history') renderHistory(state, target);
    else if (state.editor === 'review') renderProposal(state, target);
    else if (state.editor === 'audit') {
        target.append(auditView(state), button('ai-audit', () => runCopilot(state, 'audit')));
        if (state.doc.findings.length) target.append(button('clear-audit', track(state, () => {
            if (!window.confirm(tr('confirm-clear-audit'))) return;
            state.doc.findings = [];
            schedule(state);
            renderWork(state);
        })));
    }
    else if (state.editor === 'settings') renderSettings(state, target, savePrefs, files);
    else renderField(state, target);
    ui(state, 'name').textContent = current(state.doc).name || tr('new-card');
    syncControls(state);
}

function renderChat(state) {
    const { doc } = state;
    const target = ui(state, 'transcript');
    const test = state.chat === 'test';
    const run = doc.tests[state.test];
    const events = test ? run?.turns ?? [] : doc.messages;
    target.replaceChildren();
    if (!events.length) target.append(element('p', tr(test ? 'test-empty' : 'chat-empty'), 'cls-empty'));
    for (const [index, event] of events.entries()) {
        const row = element('article', '', 'cls-turn cls-turn-' + event.role);
        row.append(element('strong', tr(event.role === 'user' ? 'you' : test ? 'character' : 'copilot')),
            element('div', event.content));
        const remove = button('delete-message', track(state, () => {
            if (!window.confirm(tr('confirm-delete-message'))) return;
            events.splice(index, 1);
            schedule(state);
            renderChat(state);
        }));
        row.append(remove);
        target.append(row);
    }
    target.scrollTop = target.scrollHeight;
    const controls = ui(state, 'testbar');
    controls.replaceChildren();
    controls.hidden = !test;
    if (test) {
        const select = element('select');
        select.setAttribute('aria-label', tr('test'));
        for (const [index, item] of doc.tests.entries()) select.append(new Option(item.label, index));
        select.value = run ? String(state.test) : '';
        select.disabled = !run || !!state.busy;
        select.onchange = track(state, () => { state.test = Number(select.value); renderChat(state); });
        controls.append(select, button('new-test', track(state, () => newTest(state))));
        if (doc.tests.length > 1) controls.append(button('compare-tests', () => runCopilot(state, 'analysis')));
    }
    const context = ui(state, 'context');
    context.replaceChildren();
    if (test) context.append(element('small', tr('test-scope')));
    else {
        const tools = element('div', '', 'cls-row');
        tools.append(button('ai-audit', () => runCopilot(state, 'audit')), button('optimize', () => runCopilot(state, 'optimize')));
        context.append(tools);
    }
    if (events.length) context.append(button('clear-messages', track(state, () => {
        if (!window.confirm(tr('confirm-clear-messages'))) return;
        events.splice(0, events.length);
        schedule(state);
        renderChat(state);
    })));
    const profile = state.profiles?.profiles.find(item => item.id === state.prefs.profile);
    const source = profile?.api || state.profiles?.activeSource || '';
    const modelsKey = JSON.stringify([source, profile?.id || '', profile?.['api-url'] || '', profile?.['secret-id'] || '']);
    if (source && state.modelsKey !== modelsKey) {
        state.modelsKey = modelsKey;
        state.models = null;
        state.modelsError = false;
        void loadModels(state, modelsKey, source, profile);
    }
    const modelSelectRow = element('label', '', 'cls-setting');
    const modelSelect = element('select');
    modelSelect.setAttribute('aria-label', tr('choose-model'));
    modelSelect.append(new Option(tr('model-default'), ''));
    const ids = new Set((state.models ?? []).map(item => item.id));
    if (state.prefs.model && !ids.has(state.prefs.model)) modelSelect.append(new Option(state.prefs.model, state.prefs.model));
    for (const item of state.models ?? []) modelSelect.append(new Option(item.name ? item.name + ' · ' + item.id : item.id, item.id));
    modelSelect.value = state.prefs.model;
    modelSelect.disabled = !!state.busy;
    modelSelect.onchange = () => saveQuickModel(state, modelSelect.value);
    modelSelectRow.append(element('span', tr('choose-model')), modelSelect);
    context.append(modelSelectRow);
    if (source && state.models === null) context.append(element('small', tr(state.modelsError ? 'models-error' : 'models-loading')));
    if (source && state.modelsError) context.append(button('models-retry', track(state, () => {
        state.modelsKey = null;
        renderChat(state);
    })));
    const modelRow = element('label', '', 'cls-setting');
    const modelInput = element('input');
    modelInput.value = state.prefs.model;
    modelInput.maxLength = 180;
    modelInput.placeholder = tr('model-default');
    modelInput.disabled = !!state.busy;
    modelInput.onchange = () => saveQuickModel(state, modelInput.value.trim());
    modelRow.append(element('span', tr('quick-model')), modelInput);
    context.append(modelRow);
    const connection = [profile?.name || profile?.api || state.profiles?.activeSource, state.prefs.model || profile?.model || state.profiles?.activeModel].filter(Boolean).join(' · ');
    const usage = doc.usage ? tr('usage', doc.usage) : '';
    context.append(element('small', [connection || tr('no-profile'), usage].filter(Boolean).join(' · ')));
    const input = ui(state, 'input');
    const text = test ? doc.testInput : doc.copilotInput;
    if (input.value !== (text ?? '')) input.value = text ?? '';
    syncControls(state);
}

async function loadModels(state, key, source, profile) {
    try {
        const body = { chat_completion_source: source };
        if (profile?.['secret-id']) body.secret_id = profile['secret-id'];
        if (profile?.['api-url']) body.custom_url = profile['api-url'];
        else if (!profile && state.profiles?.activePreset?.custom_url) body.custom_url = state.profiles.activePreset.custom_url;
        const proxy = await Core.resolveProxyForProfile(profile);
        if (proxy?.url) body.reverse_proxy = proxy.url;
        if (proxy?.password) body.proxy_password = proxy.password;
        const response = await Core.apiRequest('/api/backends/chat-completions/status', 'POST', body, { redirect: 'error' });
        if (!response.ok) throw new Error('models');
        const data = await response.json();
        if (!Array.isArray(data?.data)) throw new Error('models');
        const unique = new Map();
        for (const item of data.data) {
            if (typeof item?.id === 'string' && item.id.length > 0 && item.id.length <= 180) {
                unique.set(item.id, { id: item.id, name: typeof item.name === 'string' ? item.name.slice(0, 180) : '' });
            }
        }
        if (state.modelsKey !== key || state.closing) return;
        state.models = [...unique.values()].sort((a, b) => a.id.localeCompare(b.id));
        state.modelsError = false;
    } catch {
        if (state.modelsKey !== key || state.closing) return;
        state.models = null;
        state.modelsError = true;
    }
    renderChat(state);
}

function saveQuickModel(state, value) {
    if (state.busy) return;
    state.busy = 'settings';
    syncControls(state);
    void savePrefs(state, { ...state.prefs, model: value }, state.presets).finally(() => {
        state.busy = null;
        if (!state.closing) renderChat(state);
    });
}

function newTest(state) {
    editorValue(state);
    const card = structuredClone(current(state.doc));
    const turns = card.first_mes && !state.prefs.exclude.includes('first_mes') ? [{ role: 'assistant', content: card.first_mes }] : [];
    state.doc.testCount = (state.doc.testCount ?? 0) + 1;
    state.doc.tests.push({ label: tr('test-run', { number: state.doc.testCount }), card, turns });
    if (state.doc.tests.length > 4) state.doc.tests.shift();
    state.test = state.doc.tests.length - 1;
    schedule(state);
    renderChat(state);
}

async function savePrefs(state, prefs, presets) {
    try {
        state.prefRevision = await saveWorkspace([state.scope, 'preferences'], state.prefRevision, { prefs, presets, portraitPresets: state.portraitPresets });
        state.prefs = prefs;
        state.presets = presets;
        notice(state, 'settings-saved');
    } catch (error) { problem(state, error); }
    renderChat(state);
}

async function verifyScope(state, signal) {
    const context = await request('context', {}, signal);
    if (context.scope !== state.scope) throw new Error('card-conflict');
}

async function generate(state, messages, signal) {
    await verifyScope(state, signal);
    const settings = await Core.getLlmSettings();
    signal.throwIfAborted();
    state.profiles = settings;
    const profile = settings.profiles.find(item => item.id === state.prefs.profile);
    if (settings.error || (state.prefs.profile && !profile) || (!profile && !settings.activeSource)) throw new Error('no-profile');
    let usage;
    const result = await Core.callLLM(messages, {
        profile, activeSource: settings.activeSource, activeModel: settings.activeModel, activePreset: settings.activePreset,
        modelOverride: state.prefs.model, signal, maxTokens: state.prefs.output, checkFinishReason: true,
        stripSurrogates: true, rejectRedirects: true, preserveProviderFailure: true, allowEndpointFallback: false,
        onUsage: value => {
            const input = value.prompt_tokens ?? value.input_tokens;
            const output = value.completion_tokens ?? value.output_tokens;
            if (Number.isSafeInteger(input) && input >= 0 && Number.isSafeInteger(output) && output >= 0) usage = { input, output };
        },
    });
    signal.throwIfAborted();
    return { result, usage };
}

async function operation(state, kind, work) {
    if (state.busy || state.closing) return;
    state.busy = kind;
    notice(state, kind === 'save' ? 'saving' : 'working');
    syncControls(state);
    try { await work(); }
    catch (error) { if (!state.closing) problem(state, error); }
    finally {
        state.busy = null;
        state.controller = null;
        if (!state.closing) { renderChat(state); renderWork(state); }
    }
}

async function runCopilot(state, mode = 'chat') {
    await operation(state, 'generation', async () => {
        if (state.storageError) throw new Error(state.storageError);
        editorValue(state);
        const author = state.doc.copilotInput?.trim();
        if (mode === 'chat' && !author) { notice(state, null); return; }
        const text = mode === 'chat' ? author : tr('request-' + mode);
        const comparison = mode === 'analysis' ? state.doc.tests.slice(-2).map(run => ({
            label: run.label, turns: run.turns.slice(-6).map(turn => ({ role: turn.role, content: turn.content.slice(0, 900) })),
            card: Object.fromEntries(['name', 'personality', 'scenario'].filter(key => !state.prefs.exclude.includes(key)).map(key => [key, run.card[key].slice(0, 700)])),
        })) : undefined;
        const doc = state.doc;
        const card = current(doc);
        const { messages, omitted, writable } = buildRequest({
            mode, card, book: (state.raw?.data ?? state.raw)?.character_book, history: doc.messages,
            text, prefs: state.prefs, locks: doc.locks, comparison, pending: doc.proposal?.changes,
        });
        state.controller = new AbortController();
        const signal = state.controller.signal;
        syncControls(state);
        try {
            const { result, usage } = await generate(state, messages, signal);
            const reply = parseReply(result, { mode, writable, card });
            doc.messages.push({ role: 'user', content: text }, { role: 'assistant', content: reply.message });
            doc.messages = doc.messages.slice(-64);
            doc.usage = usage ?? null;
            if (mode === 'chat') doc.copilotInput = '';
            if (mode === 'audit' || reply.findings.length) doc.findings = reply.findings;
            if (Object.keys(reply.changes).length) {
                doc.proposal = { at: doc.at, changes: reply.changes, optimize: mode === 'optimize' };
                state.editor = 'review';
            } else if (mode === 'audit') state.editor = 'audit';
            notice(state, omitted.length ? 'omitted' : null, { fields: omitted.map(fieldLabel).join(', ') });
            await persist(state);
        } catch (error) {
            if (!(signal.aborted || error.isCancelled)) throw error;
            if (!state.closing) notice(state, 'stopped');
        }
    });
}

async function runTest(state) {
    await operation(state, 'generation', async () => {
        if (state.storageError) throw new Error(state.storageError);
        const doc = state.doc;
        const content = doc.testInput?.trim();
        if (!content) { notice(state, null); return; }
        if (!doc.tests[state.test]) newTest(state);
        const run = doc.tests[state.test];
        const turn = { role: 'user', content };
        const messages = testRequest(run.card, [...run.turns, turn], state.prefs);
        state.controller = new AbortController();
        const signal = state.controller.signal;
        syncControls(state);
        try {
            const { result, usage } = await generate(state, messages, signal);
            if (typeof result !== 'string' || !result.trim() || result.length > 30_000) throw new Error('schema');
            run.turns = [...run.turns, turn, { role: 'assistant', content: result }].slice(-32);
            doc.testInput = '';
            doc.usage = usage ?? null;
            notice(state, null);
            await persist(state);
        } catch (error) {
            if (!(signal.aborted || error.isCancelled)) throw error;
            if (!state.closing) notice(state, 'stopped');
        }
    });
}

async function countTokens(state) {
    await operation(state, 'generation', async () => {
        const proposal = state.doc.proposal;
        if (!proposal) return;
        const card = current(state.doc);
        const texts = [contextText(card), contextText({ ...card, ...proposal.changes })];
        try {
            const response = await Core.apiRequest('/plugins/cl-helper/character-token-counts', 'POST', { texts });
            if (!response.ok) throw new Error();
            const { counts } = await response.json();
            if (counts?.length !== 2 || !counts.every(Number.isSafeInteger)) throw new Error();
            notice(state, 'tokens', { before: counts[0], after: counts[1] });
        } catch {
            const [before, after] = texts.map(text => Math.ceil([...text].length / 4));
            notice(state, 'tokens-estimated', { before, after });
        }
    });
}

const files = fileActions({ request, notice, operation, editorValue, persist, verifyScope, ui });

async function reloadCard(state) {
    await operation(state, 'save', async () => {
        if (!window.confirm(tr('reload-confirm'))) { notice(state, null); return; }
        await verifyScope(state);
        const initial = await request('read', { scope: state.scope, avatar: state.doc.avatar });
        editorValue(state);
        const { doc } = state;
        const base = current(makeDraft(doc.avatar, initial.revision, initial.card.data ?? initial.card));
        addVersion(doc, base, 'external');
        doc.proposal = null;
        doc.saved = base;
        doc.revision = initial.revision;
        state.raw = initial.card;
        state.conflict = false;
        await persist(state);
        state.editor = 'history';
        state.pane = 'card';
        notice(state, null);
    });
}

async function close(state) {
    if (state.busy === 'save' || state.closing) return;
    state.closing = true;
    state.controller?.abort();
    try { await persist(state); }
    catch {
        if (!window.confirm(tr('close-recovery'))) {
            state.closing = false;
            syncControls(state);
            return;
        }
        files.recovery(state);
    }
    state.view.close();
}

function showPortrait(state) {
    editorValue(state);
    openPortraitStudio(state, {
        schedule: () => schedule(state),
        persist: () => persist(state),
        verify: () => verifyScope(state),
        savePresets: async next => {
            try {
                state.prefRevision = await saveWorkspace([state.scope, 'preferences'], state.prefRevision,
                    { prefs: state.prefs, presets: state.presets, portraitPresets: next });
                state.portraitPresets = next;
                return true;
            } catch { return false; }
        },
        copilot: async (messages, signal) => (await generate(state, messages, signal)).result,
        avatar: async blob => {
            await verifyScope(state);
            const { doc } = state;
            if (doc.avatar) {
                const value = await writePortrait(state, blob);
                doc.revision = value.revision;
                doc.portraitBackup = value.backup;
                state.raw = value.card;
                Core.bumpAvatarCacheBust(doc.avatar);
                void Core.refreshCharacters(true);
            } else if (blob) {
                doc.previousPortrait = doc.portrait ?? null;
                doc.portrait = blob;
            } else {
                doc.portrait = doc.previousPortrait;
                delete doc.previousPortrait;
            }
            files.updatePortrait(state);
            await persist(state);
        },
    });
}

function wire(state) {
    const { view } = state;
    window.registerOverlay?.({ id: view.id, tier: 0, visible: node => node.open, close: () => void close(state) });
    view.addEventListener('cancel', event => { event.preventDefault(); void close(state); });
    view.addEventListener('close', () => {
        if (active === state) active = null;
        if (state.avatarUrl) URL.revokeObjectURL(state.avatarUrl);
        view.remove();
        if (state.opener?.offsetParent) state.opener.focus();
        else document.getElementById(Core.isMobileMode() ? 'mobileNavMoreBtn' : 'moreOptionsBtn')?.focus();
    }, { once: true });
    view.addEventListener('click', event => {
        const node = event.target.closest('button');
        if (!node) return;
        const { action, pane, editor, chat } = node.dataset;
        if (action === 'close') { void close(state); return; }
        if (action === 'stop') { state.controller?.abort(); syncControls(state); return; }
        if (action === 'recover') { files.recovery(state); return; }
        if (state.busy) return;
        try {
            if (action === 'save') void files.save(state);
            else if (action === 'copy') void files.save(state, true);
            else if (action === 'reload') void reloadCard(state);
            else if (action === 'export-json' || action === 'export-png') void files.exportFile(state, action === 'export-png');
            else if (action === 'portrait') showPortrait(state);
            else if (action === 'settings') selectEditor(state, 'settings');
            else if (editor) selectEditor(state, editor);
            else if (pane === 'card' || pane === 'review') selectEditor(state, pane);
            else if (pane === 'chat') { editorValue(state); state.pane = 'chat'; renderChat(state); }
            else if (chat) { state.chat = chat; renderChat(state); }
            if (node.closest('.cls-more')) node.closest('.cls-more').open = false;
        } catch (error) { problem(state, error); }
    });
    const input = ui(state, 'input');
    input.addEventListener('input', () => {
        state.doc[state.chat === 'test' ? 'testInput' : 'copilotInput'] = input.value;
        schedule(state);
    });
    input.addEventListener('keydown', event => {
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing) ui(state, 'composer').requestSubmit();
    });
    ui(state, 'composer').addEventListener('submit', event => {
        event.preventDefault();
        if (state.chat === 'test') void runTest(state);
        else void runCopilot(state);
    });
}

async function open(avatar, opener) {
    const { scope } = await request('context');
    const key = avatar ? [scope, 'card', avatar] : [scope, 'new'];
    const [stored, initial, preferences, profiles] = await Promise.all([
        readWorkspace(key), avatar ? request('read', { scope, avatar }) : null,
        readWorkspace([scope, 'preferences']), Core.getLlmSettings(),
    ]);
    const savedPrefs = preferences?.doc.prefs;
    const upgradedPrefs = savedPrefs && !savedPrefs.outputLimitUpgraded && savedPrefs.output === 5000
        ? { ...savedPrefs, output: 12000 } : savedPrefs;
    const doc = stored?.doc ?? makeDraft(avatar, initial?.revision ?? null, initial?.card?.data ?? initial?.card);
    const view = makeView();
    const state = {
        doc, key, scope, view, opener, writes: Promise.resolve(), storageRevision: stored?.revision ?? 0,
        raw: initial?.card ?? doc.imported?.card, conflict: !!(avatar && doc.revision !== initial.revision && (dirty(doc) || doc.editor || doc.proposal)),
        profiles, prefs: { ...defaults, profile: profiles.profiles.find(item => item.id === profiles.selectedProfileId)?.id ?? '', ...upgradedPrefs },
        presets: preferences?.doc.presets ?? [], portraitPresets: preferences?.doc.portraitPresets ?? [], prefRevision: preferences?.revision ?? 0,
        field: doc.editor?.field ?? 'description', editor: 'card', pane: 'chat', chat: 'copilot', test: doc.tests.length - 1,
    };
    if (avatar && doc.revision !== initial.revision && !state.conflict) {
        const fresh = makeDraft(avatar, initial.revision, initial.card.data ?? initial.card);
        const working = current(fresh);
        addVersion(doc, working, 'external');
        doc.saved = working;
        doc.revision = initial.revision;
        doc.editor = null;
    }
    active = state;
    wire(state);
    renderWork(state);
    renderChat(state);
    files.updatePortrait(state);
    view.showModal();
    ui(state, 'input').focus();
    if (doc.createdAvatar) {
        await operation(state, 'save', async () => {
            await files.adoptCreated(state);
            notice(state, 'saved-status');
        });
    } else if (stored) notice(state, state.conflict ? 'card-conflict' : 'restored');
}

export async function openCharacterStudio(avatar = null, opener = document.activeElement) {
    if (active || opening) return;
    opening = open(avatar, opener);
    try { await opening; }
    catch (error) {
        const code = ['helper', 'storage', 'card-conflict'].includes(error.message) ? error.message : 'card-error';
        Core.showToast(tr(code), 'error');
    } finally { opening = null; }
}
