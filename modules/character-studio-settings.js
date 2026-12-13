import { fields, guidance } from './character-studio-core.js';
import { button, element, fieldLabel, tr } from './character-studio-view.js';

function control(type, attrs = {}) {
    return Object.assign(element(type), attrs);
}

function labeled(key, input, parent) {
    const row = element('label', '', 'cls-setting');
    row.append(element('span', tr(key)), input);
    parent.append(row);
    return input;
}

export function renderSettings(state, parent, save, files) {
    parent.append(element('h3', tr('settings')), element('p', tr('provider-note'), 'cls-muted'));
    const form = element('form', '', 'cls-settings');
    const config = element('div', '', 'cls-settings-grid');
    form.append(config);
    const profile = labeled('profile', control('select'), config);
    profile.append(new Option(tr('active-profile'), ''));
    for (const item of state.profiles.profiles) profile.append(new Option(item.name || item.api, item.id));
    if (state.prefs.profile && !state.profiles.profiles.some(item => item.id === state.prefs.profile)) {
        profile.append(new Option(tr('unavailable-profile'), state.prefs.profile));
    }
    profile.value = state.prefs.profile;
    const model = labeled('model', control('input', { value: state.prefs.model, maxLength: 180 }), config);
    const replyLanguage = labeled('reply-language', control('input', { value: state.prefs.replyLanguage, maxLength: 60 }), config);
    const cardLanguage = labeled('card-language', control('input', { value: state.prefs.cardLanguage, maxLength: 60 }), config);
    const budget = labeled('budget', control('input', { type: 'number', min: 4000, max: 120000, value: state.prefs.budget, required: true }), config);
    const output = labeled('output', control('input', { type: 'number', min: 256, max: 12000, value: state.prefs.output, required: true }), config);

    const data = element('details');
    data.append(element('summary', tr('included')));
    const toggles = element('div', '', 'cls-settings-grid');
    const boxes = fields.map(field => {
        const label = element('label', '', 'cls-checkbox');
        const box = control('input', { type: 'checkbox', checked: !state.prefs.exclude.includes(field) });
        label.append(box, fieldLabel(field));
        toggles.append(label);
        return [field, box];
    });
    const lore = control('input', { type: 'checkbox', checked: state.prefs.lore });
    const loreLabel = element('label', '', 'cls-checkbox');
    loreLabel.append(lore, tr('lore-include'));
    data.append(toggles, loreLabel);
    form.append(data);

    const presets = element('details');
    presets.append(element('summary', tr('authoring')));
    const select = control('select');
    select.append(new Option(tr('default-prompt'), ''));
    for (const preset of state.presets) select.append(new Option(preset.name, preset.name));
    const prompt = labeled('prompt', control('textarea', { value: state.prefs.prompt, placeholder: guidance, rows: 8, maxLength: 6000 }), presets);
    const title = control('input', { maxLength: 45, placeholder: tr('preset-name') });
    title.setAttribute('aria-label', tr('preset-name'));
    select.setAttribute('aria-label', tr('authoring'));
    select.onchange = () => { prompt.value = state.presets.find(preset => preset.name === select.value)?.prompt ?? ''; };
    const actions = element('div', '', 'cls-row');
    actions.append(select, title);
    presets.insertBefore(actions, prompt.parentElement);
    form.append(presets);
    const submit = element('button', tr('save-settings'), 'action-btn primary');
    submit.type = 'submit';
    form.append(submit);
    form.onsubmit = async event => {
        event.preventDefault();
        if (state.busy || submit.disabled) return;
        const prefs = {
            profile: profile.value, model: model.value.trim(), replyLanguage: replyLanguage.value.trim(),
            cardLanguage: cardLanguage.value.trim(), budget: budget.valueAsNumber, output: output.valueAsNumber, outputLimitUpgraded: true,
            prompt: prompt.value.trim(), exclude: boxes.filter(([, box]) => !box.checked).map(([field]) => field),
            lore: lore.checked,
        };
        const name = title.value.trim();
        const next = name ? [...state.presets.filter(preset => preset.name !== name), { name, prompt: prefs.prompt }].slice(-20) : state.presets;
        submit.disabled = true;
        await save(state, prefs, next);
        submit.disabled = false;
        if (name && state.presets === next) {
            select.replaceChildren(new Option(tr('default-prompt'), ''), ...next.map(preset => new Option(preset.name, preset.name)));
            select.value = name;
            title.value = '';
        }
    };
    parent.append(form);
    if (!state.doc.avatar) {
        const importInput = control('input', { type: 'file', accept: '.json,.png' });
        const avatarInput = control('input', { type: 'file', accept: 'image/*' });
        importInput.hidden = avatarInput.hidden = true;
        importInput.onchange = () => void files.importFile(state, importInput.files[0]);
        avatarInput.onchange = () => void files.setPortrait(state, avatarInput.files[0]);
        const actions = element('div', '', 'cls-row');
        actions.append(button('import', () => importInput.click()), button('portrait', () => avatarInput.click()), importInput, avatarInput);
        parent.append(actions);
    }
}
