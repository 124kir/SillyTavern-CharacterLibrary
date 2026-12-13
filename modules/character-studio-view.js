import { bindText, localizeExtensionRoot, t } from './i18n.js';
import { current, fields, listFields, localAudit } from './character-studio-core.js';

export const tr = (key, values) => t('studio.' + key, values);
export const fieldLabel = field => tr('field.' + field);

export function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
}

export function button(key, action) {
    const node = bindText(element('button', '', 'action-btn secondary'), 'studio.' + key);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
}

export function makeView() {
    if (!document.getElementById('characterStudioStyle')) {
        const style = element('link');
        style.id = 'characterStudioStyle';
        style.rel = 'stylesheet';
        style.href = new URL('./character-studio.css', import.meta.url).href;
        document.head.append(style);
    }
    const dialog = element('dialog', '', 'cl-studio');
    dialog.id = 'characterStudio';
    dialog.setAttribute('aria-labelledby', 'studioTitle');
    dialog.innerHTML = `
        <header class="cls-header">
            <button type="button" class="action-btn secondary cls-portrait-launch" data-action="portrait" data-cl-i18n-aria-label="portrait.title">
                <img class="cls-avatar" data-ui="avatar" alt="" hidden>
                <span data-cl-i18n="portrait.title">Portrait Studio</span>
            </button>
            <div class="cls-heading">
                <h2 id="studioTitle" data-cl-i18n="studio.title">Character Studio</h2>
                <span data-ui="name"></span>
            </div>
            <div class="cls-toolbar">
                <button type="button" class="action-btn primary" data-action="save" data-cl-i18n="studio.save"></button>
                <details class="cls-more">
                    <summary data-cl-i18n="studio.more"></summary>
                    <div class="cls-menu">
                        <button type="button" data-action="copy" data-cl-i18n="studio.copy"></button>
                        <button type="button" data-action="export-json" data-cl-i18n="studio.export-json"></button>
                        <button type="button" data-action="export-png" data-cl-i18n="studio.export-png"></button>
                        <button type="button" data-action="reload" data-cl-i18n="studio.reload"></button>
                        <button type="button" data-action="recover" data-cl-i18n="studio.recover"></button>
                        <button type="button" data-action="portrait" data-cl-i18n="portrait.title"></button>
                        <button type="button" data-action="settings" data-cl-i18n="studio.settings"></button>
                    </div>
                </details>
                <button type="button" class="action-btn secondary cls-close" data-action="close" data-cl-i18n-aria-label="studio.close">×</button>
            </div>
        </header>
        <div class="cls-status" data-ui="status" role="status" aria-live="polite"></div>
        <nav class="cls-mobile-nav" aria-label="Character Studio">
            <button type="button" data-pane="chat" data-cl-i18n="studio.copilot"></button>
            <button type="button" data-pane="card" data-cl-i18n="studio.card"></button>
            <button type="button" data-pane="review" data-ui="mobile-review" data-cl-i18n="studio.review"></button>
        </nav>
        <div class="cls-body" data-ui="body">
            <nav class="cls-fields" data-ui="fields" data-cl-i18n-aria-label="studio.fields"></nav>
            <section class="cls-work" data-ui="work" data-cl-i18n-aria-label="studio.card">
                <div class="cls-tabs">
                    <button type="button" data-editor="card" data-cl-i18n="studio.card"></button>
                    <button type="button" data-editor="review" data-ui="desktop-review" data-cl-i18n="studio.review"></button>
                    <button type="button" data-editor="history" data-cl-i18n="studio.history"></button>
                    <button type="button" data-editor="audit" data-cl-i18n="studio.audit"></button>
                </div>
                <div class="cls-scroll cls-content" data-ui="editor"></div>
            </section>
            <section class="cls-chat" data-ui="chat" data-cl-i18n-aria-label="studio.copilot">
                <div class="cls-tabs">
                    <button type="button" data-chat="copilot" data-cl-i18n="studio.copilot"></button>
                    <button type="button" data-chat="test" data-cl-i18n="studio.test"></button>
                </div>
                <div class="cls-testbar" data-ui="testbar" hidden></div>
                <div class="cls-scroll cls-transcript" data-ui="transcript" role="log" tabindex="0"></div>
                <div class="cls-context" data-ui="context"></div>
                <form class="cls-composer" data-ui="composer">
                    <textarea rows="3" maxlength="16000" data-ui="input" data-cl-i18n-aria-label="studio.request"></textarea>
                    <div class="cls-compose-actions">
                        <button type="button" class="action-btn secondary" data-action="settings" data-cl-i18n="studio.context"></button>
                        <button type="button" class="action-btn secondary" data-action="stop" data-cl-i18n="studio.stop" hidden></button>
                        <button type="submit" class="action-btn primary" data-ui="send" data-cl-i18n="studio.send"></button>
                    </div>
                </form>
            </section>
        </div>`;
    document.body.append(dialog);
    localizeExtensionRoot(dialog);
    return dialog;
}

export function makeFieldInput(field, value) {
    const node = element(field === 'name' ? 'input' : 'textarea');
    node.value = value;
    node.maxLength = field === 'name' ? 160 : 112_000;
    node.rows = listFields.has(field) ? 8 : 13;
    node.setAttribute('aria-label', fieldLabel(field));
    return node;
}

export const printValue = (field, value) => listFields.has(field) ? JSON.stringify(value, null, 2) : value;
export const readValue = (field, text) => listFields.has(field) ? JSON.parse(text) : text;

export function diffColumns(container, before, proposed, field) {
    const diff = element('div', '', 'cls-diff');
    const original = element('div');
    original.append(element('h4', tr('before')), element('pre', printValue(field, before) || '—'));
    const next = element('div');
    next.append(element('h4', tr('after')), element('pre', printValue(field, proposed) || '—'));
    diff.append(original, next);
    container.append(diff);
    return next;
}

export function auditView(state) {
    const panel = element('div');
    const raw = state.raw?.data ?? state.raw ?? {};
    const card = current(state.doc);
    const data = { ...raw };
    for (const field of fields) if (JSON.stringify(state.doc.saved[field]) !== JSON.stringify(card[field]) || !state.raw) data[field] = card[field];
    const structural = localAudit(data, state.raw?.spec, !!state.doc.avatar);
    panel.append(element('h3', tr('checks')));
    if (!structural.length) panel.append(element('p', tr('no-checks')));
    for (const issue of structural) panel.append(element('p', tr('check.' + issue.code) === 'studio.check.' + issue.code ? issue.reason : tr('check.' + issue.code)));
    panel.append(element('h3', tr('recommendations')));
    const findings = state.doc.findings;
    if (!findings.length) panel.append(element('p', tr('no-findings')));
    for (const issue of findings) {
        const node = element('article', '', 'cls-finding');
        node.append(element('strong', tr('severity.' + issue.severity) + ' · ' + fieldLabel(issue.field)),
            element('p', issue.explanation), element('p', issue.suggestion));
        panel.append(node);
    }
    return panel;
}
