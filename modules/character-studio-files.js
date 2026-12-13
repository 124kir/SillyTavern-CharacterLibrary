import * as Core from './core-api.js';
import { cardEnvelope, changedFields, checkEdits, current, dirty, makeDraft, validValue } from './character-studio-core.js';
import { readWorkspace, saveWorkspace } from './character-studio-storage.js';
import { tr } from './character-studio-view.js';

const fileLimit = 12_000_000;
const asJson = value => new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' });

function exportCard(state) {
    const { doc, raw } = state;
    return cardEnvelope(raw, raw ? changedFields(doc.saved, current(doc)) : current(doc));
}

async function draftPng(state) {
    const original = state.doc.portrait ?? state.doc.imported?.png ?? await fetch('/img/ai4.png').then(response => {
        if (!response.ok) throw new Error('invalid-file');
        return response.blob();
    });
    const card = exportCard(state);
    if (!state.doc.portrait && state.doc.imported?.png && !dirty(state.doc)) return original;
    const bytes = await original.arrayBuffer();
    let fallback = card;
    if (card.spec === 'chara_card_v3') {
        const previous = state.doc.imported?.v2;
        fallback = previous ? cardEnvelope(previous, changedFields(state.doc.saved, current(state.doc))) : {
            ...card, spec: 'chara_card_v2', spec_version: '2.0', data: { ...card.data },
        };
        if (fallback.data) {
            fallback.spec = 'chara_card_v2';
            fallback.spec_version = '2.0';
        }
        if (!previous) for (const key of ['assets', 'nickname', 'creator_notes_multilingual', 'source', 'group_only_greetings', 'creation_date', 'modification_date']) delete fallback.data[key];
    }
    const data = Core.embedCharacterDataInPng(bytes, fallback, { v3: card.spec === 'chara_card_v3' ? card : undefined });
    return new Blob([data], { type: 'image/png' });
}

export function fileActions({ request, notice, operation, editorValue, persist, verifyScope, ui }) {
    function recovery(state) {
        const { doc } = state;
        Core.downloadBlobAsFile(asJson({
            card: exportCard(state), workspace: { ...doc, imported: undefined, portrait: undefined },
        }), 'character-studio-recovery.json');
    }

    function updatePortrait(state) {
        const img = ui(state, 'avatar');
        if (state.avatarUrl) URL.revokeObjectURL(state.avatarUrl);
        const image = state.doc.portrait ?? state.doc.imported?.png;
        state.avatarUrl = image ? URL.createObjectURL(image) : '';
        const src = state.avatarUrl || (state.doc.avatar && Core.getCharacterAvatarUrl(state.doc.avatar));
        img.hidden = !src;
        if (src) img.src = src;
        else img.removeAttribute('src');
    }

    async function setPortrait(state, file) {
        if (!file || state.doc.avatar) return;
        await operation(state, 'save', async () => {
            if (file.size > fileLimit) throw new Error('invalid-file');
            let png;
            try { png = await Core.convertImageToPng(await file.arrayBuffer()); } catch { throw new Error('invalid-file'); }
            if (!png || png.byteLength > 16_000_000) throw new Error('invalid-file');
            state.doc.portrait = new Blob([png], { type: 'image/png' });
            updatePortrait(state);
            await persist(state);
            notice(state, null);
        });
    }

    async function importFile(state, file) {
        if (!file || state.doc.avatar) return;
        await operation(state, 'save', async () => {
            if (file.size > fileLimit) throw new Error('invalid-file');
            editorValue(state);
            if ((dirty(state.doc) || state.doc.imported || state.doc.messages.length) && !window.confirm(tr('replace-draft'))) {
                return notice(state, null);
            }
            let card, png, v2;
            try {
                if (file.name.toLowerCase().endsWith('.png')) {
                    const bytes = await file.arrayBuffer();
                    card = Core.extractCharacterDataFromPng(bytes, { preferV3: true, quiet: true, validateCrc: true });
                    if (card?.spec === 'chara_card_v3') v2 = Core.extractCharacterDataFromPng(bytes, { quiet: true, validateCrc: true });
                    png = new Blob([bytes], { type: 'image/png' });
                } else {
                    const value = JSON.parse(await file.text());
                    card = value?.workspace?.version === 1 && value.card ? value.card : value;
                }
            } catch { throw new Error('invalid-file'); }
            const data = card?.data ?? card;
            if (!validValue('name', data?.name)) throw new Error('invalid-file');
            const next = makeDraft(null, null, data);
            next.imported = { card, png, v2 };
            state.doc = next;
            state.raw = card;
            state.editor = 'card';
            state.test = -1;
            updatePortrait(state);
            await persist(state);
            notice(state, null);
        });
    }

    async function adoptCreated(state) {
        const { doc } = state;
        const avatar = doc.createdAvatar;
        const loaded = await request('read', { scope: state.scope, avatar });
        const targetKey = [state.scope, 'card', avatar];
        const saved = makeDraft(avatar, loaded.revision, loaded.card.data ?? loaded.card);
        for (const key of ['messages', 'tests', 'testCount', 'findings', 'usage', 'versions', 'at', 'portraitStudio']) saved[key] = doc[key];
        if (!await readWorkspace(targetKey)) await saveWorkspace(targetKey, 0, saved);
        state.doc = makeDraft(null, null, undefined);
        try { await persist(state); }
        catch (error) { state.doc = doc; throw error; }
        const record = await readWorkspace(targetKey);
        state.doc = record.doc;
        state.storageRevision = record.revision;
        state.key = targetKey;
        state.raw = loaded.card;
        updatePortrait(state);
    }

    async function create(state) {
        const { doc } = state;
        const withPortrait = doc.portrait || doc.imported?.png;
        const type = withPortrait ? 'png' : 'json';
        const form = new FormData();
        form.append('file_type', type);
        form.append('avatar', withPortrait ? await draftPng(state) : asJson(exportCard(state)), 'character.' + type);
        let result;
        try {
            const response = await fetch('/api/characters/import', { method: 'POST', body: form, redirect: 'error', headers: { 'X-CSRF-Token': Core.getCSRFToken() } });
            if ([400, 403, 413].includes(response.status)) throw new Error('card-error');
            result = await response.json();
        } catch (error) {
            throw new Error(error.message === 'card-error' ? 'card-error' : 'uncertain');
        }
        if (!result.file_name) throw new Error('uncertain');
        // If read-back fails, reopening the draft continues verification.
        doc.createdAvatar = result.file_name + '.png';
        await persist(state);
        await adoptCreated(state);
    }

    async function save(state, copying = false) {
        await operation(state, 'save', async () => {
            editorValue(state);
            const { doc } = state;
            const card = current(doc);
            if (!validValue('name', card.name)) throw new Error('name-required');
            if (state.conflict) throw new Error('card-conflict');
            if (!copying && doc.avatar && !dirty(doc)) { notice(state, 'saved-status'); return; }
            if (!window.confirm(tr(copying ? 'confirm-copy' : 'confirm-save'))) { notice(state, null); return; }
            await persist(state);
            await verifyScope(state);
            const edits = checkEdits(changedFields(doc.saved, card));
            if (doc.createdAvatar) await adoptCreated(state);
            else if (!doc.avatar) await create(state);
            else if (copying) {
                const serial = JSON.stringify(edits);
                if (doc.copyIntent?.serial !== serial) {
                    const hex = [...crypto.getRandomValues(new Uint8Array(16))].map(byte => byte.toString(16).padStart(2, '0')).join('');
                    const id = hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-4' + hex.slice(13, 16) + '-a' + hex.slice(17, 20) + '-' + hex.slice(20);
                    doc.copyIntent = { serial, id };
                    await persist(state);
                }
                await request('copy', { scope: state.scope, avatar: doc.avatar, expected: doc.revision, edits, copyId: doc.copyIntent.id });
                doc.copyIntent = null;
                await persist(state);
            } else {
                const value = await request('update', { scope: state.scope, avatar: doc.avatar, expected: doc.revision, edits });
                doc.revision = value.revision;
                doc.saved = structuredClone(card);
                state.raw = value.card;
                await persist(state);
            }
            void Core.refreshCharacters(true);
            notice(state, copying ? 'copied' : 'saved-status');
        });
    }

    async function exportFile(state, png) {
        await operation(state, 'save', async () => {
            editorValue(state);
            const doc = state.doc;
            const card = current(doc);
            if (!validValue('name', card.name)) throw new Error('name-required');
            const name = card.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 96);
            if (!png) Core.downloadBlobAsFile(asJson(exportCard(state)), name + '.json');
            else {
                const blob = doc.avatar ? await request('png', { scope: state.scope, avatar: doc.avatar, expected: doc.revision, edits: checkEdits(changedFields(doc.saved, card)) })
                    : await draftPng(state);
                Core.downloadBlobAsFile(blob, name + '.png');
            }
            notice(state, null);
        });
    }

    return { recovery, updatePortrait, setPortrait, importFile, adoptCreated, save, exportFile };
}
