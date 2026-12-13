
import * as CoreAPI from './core-api.js';

export function publicOrigin(value) {
    try {
        const url = new URL(value);
        return /^(https?):$/.test(url.protocol) ? url.origin : '';
    } catch {
        return '';
    }
}

export function checkedCustomUrl(value) {
    const url = new URL(value);
    if (!publicOrigin(value) || url.username || url.password || url.search || url.hash) {
        throw new Error('Enter an HTTP(S) endpoint without credentials, query parameters or a fragment.');
    }
    return url.href;
}

export function estimateInputTokens(batches) {
    const encoder = new TextEncoder();
    return batches.reduce((sum, messages) => sum + messages.reduce((total, message) =>
        total + Math.ceil(encoder.encode(message.content).length / 4) + 4, 2), 0);
}

let dialog;
function reviewDialog() {
    if (dialog) return dialog;
    dialog = document.createElement('dialog');
    dialog.id = 'recommenderReview';
    dialog.className = 'cl-recommender-review';
    dialog.setAttribute('aria-labelledby', 'recommenderReviewTitle');
    dialog.innerHTML = `
        <form method="dialog">
            <h2 data-cl-i18n-text="ui.review-ai-request" id="recommenderReviewTitle" data-review="title" tabindex="-1">Review AI request</h2>
            <dl><dt data-cl-i18n-text="ui.connection">Connection</dt><dd data-review="connection"></dd>
                <dt data-cl-i18n-text="ui.model">Model</dt><dd data-review="model"></dd>
                <dt data-cl-i18n-text="ui.recipient">Recipient</dt><dd data-review="recipient"></dd>
                <dt data-cl-i18n-text="ui.search-request">Search request</dt><dd data-review="request"></dd>
                <dt data-cl-i18n-text="ui.cards">Cards</dt><dd data-review="count"></dd>
                <dt data-cl-i18n-text="ui.data-categories">Data categories</dt><dd data-review="fields"></dd>
                <dt data-cl-i18n-text="ui.estimated-input">Estimated input</dt><dd data-review="tokens"></dd></dl>
            <p data-review="note"></p>
            <details><summary data-cl-i18n-text="ui.view-prompt-and-card-data" data-review="summary">View prompt and card data</summary><pre data-review="payload" tabindex="0"></pre></details>
            <div><button data-cl-i18n-text="ui.cancel" class="action-btn secondary" value="cancel" autofocus>Cancel</button>
            <button data-cl-i18n-text="ui.send-ai-request" class="action-btn primary" value="send">Send AI request</button></div>
        </form>`;
    document.body.append(dialog);
    window.registerOverlay?.({ id: dialog.id, tier: 0, close: () => dialog.close('cancel'), visible: element => element.open });
    return dialog;
}

export async function reviewRequest({ connection, batches, count, fields, note = '', reduceEstimate = 0, title, summary, request }, signal) {
    signal?.throwIfAborted();
    const modal = reviewDialog();
    if (modal.open) throw new Error('Another AI request is being reviewed.');
    const set = (key, value) => { modal.querySelector('[data-review="' + key + '"]').textContent = value; };
    set('title', title || 'Review AI request');
    set('summary', summary || 'View prompt and card data');
    for (const [key, value] of [['count', count], ['request', request]]) {
        const field = modal.querySelector('[data-review="' + key + '"]');
        field.hidden = field.previousElementSibling.hidden = value == null;
    }
    set('request', request || '');
    set('connection', connection.label);
    set('model', connection.model || 'Provider default / unavailable');
    set('recipient', connection.recipient);
    set('count', count?.toLocaleString() ?? '');
    set('fields', fields.join(', '));
    set('tokens', '~' + estimateInputTokens(batches).toLocaleString() + ' tokens' +
        (reduceEstimate ? ' + up to roughly ' + reduceEstimate.toLocaleString() + ' for final ranking' : ''));
    set('note', note);
    set('payload', batches.map((messages, i) =>
        (batches.length > 1 ? 'Batch ' + (i + 1) + '\n' : '') + messages.map(message => message.role.toUpperCase() + '\n' + message.content).join('\n\n')
    ).join('\n\n'));
    modal.querySelector('details').open = false;
    modal.returnValue = 'cancel';

    const stop = () => modal.close('cancel');
    return new Promise(resolve => {
        modal.addEventListener('close', () => {
            signal?.removeEventListener('abort', stop);
            set('payload', '');
            resolve(modal.returnValue === 'send' && !signal?.aborted);
        }, { once: true });
        signal?.addEventListener('abort', stop, { once: true });
        modal.showModal();
        if (request) {
            modal.querySelector('[data-review="title"]').focus({ preventScroll:true });
            modal.scrollTop = 0;
        }
    });
}

export function customReviewSelection({ includeKey = true } = {}) {
    return {
        mode:'custom',
        url:CoreAPI.getSetting('recommender_customApiUrl') || '',
        model:CoreAPI.getSetting('recommender_customModel') || '',
        apiKey:includeKey ? CoreAPI.getSetting('recommender_customApiKey') || '' : '',
    };
}

export async function connectionForReview(selection) {
    if (selection.mode === 'custom') {
        const url = checkedCustomUrl(selection.url);
        return {
            label: 'Custom API', model: selection.model, recipient: publicOrigin(url),
            send: (messages, signal, maxTokens = 2000) => CoreAPI.callCustomLLM(messages, {
                url, model: selection.model, apiKey: selection.apiKey, temperature: selection.temperature,
                maxTokens, signal, rejectRedirects: true,
            }),
        };
    }
    const { profile, activeSource, activeModel, activePreset } = selection;
    const source = profile?.api || activeSource;
    if (!source) throw new Error('Select a Chat Completion connection in SillyTavern.');
    const proxy = await CoreAPI.resolveProxyForProfile(profile);
    if (selection.finder && proxy?.url) throw new Error('Choose a direct SillyTavern connection without a reverse proxy.');
    const proxyOrigin = publicOrigin(proxy?.url);
    const endpointOrigin = publicOrigin(profile?.['api-url'] || activePreset?.custom_url);
    const recipient = proxyOrigin ? 'SillyTavern → ' + proxyOrigin + ' (reverse proxy)'
        : source === 'custom' && endpointOrigin ? 'SillyTavern → ' + endpointOrigin
        : (selection.finder || selection.compare) && source === 'openai' ? 'SillyTavern → https://api.openai.com'
        : (selection.finder || selection.compare) && source === 'openrouter' ? 'SillyTavern → https://openrouter.ai (routes to model providers)'
        : 'SillyTavern → ' + source + ' (upstream address unavailable)';
    return {
        label: 'SillyTavern · ' + source,
        model: profile?.model || activeModel, recipient,
        send: (messages, signal, maxTokens = 4000, options = {}) => CoreAPI.callLLM(messages, {
            profile, activeSource, activeModel, activePreset,
            resolvedProxy: proxy ?? {}, temperature: selection.temperature, maxTokens, signal, rejectRedirects: true, onUsage:options.onUsage, checkFinishReason:options.checkFinishReason,
            ...((selection.finder || selection.summaryQueue) && { allowEndpointFallback:false }),
            ...(selection.summaryQueue && { preserveProviderFailure:true, reasoningEffort:'none' }),
        }),
    };
}
