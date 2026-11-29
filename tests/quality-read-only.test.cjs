const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./harness.cjs');

test('Quality editor is read-only for embedded and connected host contexts', () => {
    const f = fixture({ globals: { _qualityLocalOnlyOpen: true, isEmbedded: false, getHostWindow: () => null } });
    f.functions('app/library.js', 'qualityEditorReadOnly');
    assert.equal(f.context.qualityEditorReadOnly(), false);
    f.context.getHostWindow = () => ({});
    assert.equal(f.context.qualityEditorReadOnly(), true);
    f.context.getHostWindow = () => null;
    f.context.isEmbedded = true;
    assert.equal(f.context.qualityEditorReadOnly(), true);
    f.context._qualityLocalOnlyOpen = false;
    assert.equal(f.context.qualityEditorReadOnly(), false);
});

test('connected Quality editor rejects both confirmation and direct save', async () => {
    let warnings = 0;
    const f = fixture({ globals: {
        qualityEditorReadOnly: () => true,
        activeChar: { avatar: 'synthetic.png' }, pendingUpdates: { name: 'changed' },
        showToast: () => { warnings++; },
    } });
    f.functions('app/library.js', 'showSaveConfirmation', 'performSave');
    f.context.showSaveConfirmation();
    await f.context.performSave();
    assert.equal(warnings, 2);
});


test('direct tag actions cannot mutate the read-only Quality editor', () => {
    let changes = 0;
    const f = fixture({globals:{qualityEditorReadOnly:()=>true, getCurrentTagsArray:()=>['one'], setTagsFromArray:()=>{changes++;}}});
    f.functions('app/library.js','addTag','removeTag');
    f.context.addTag('two'); f.context.removeTag('one');
    assert.equal(changes,0);
});


test('Quality rejects direct lorebook and gallery actions before accessing their dependencies', async () => {
    const f = fixture({globals:{_qualityLocalOnlyOpen:true, activeChar:{avatar:'synthetic.png',data:{extensions:{world:'Synthetic'}}}}});
    f.functions('app/library.js','unlinkLorebookFromCharacter','openLinkLorebookPicker','linkLorebookToCharacter','addAuxLorebookToCharacter','removeAuxLorebookFromCharacter','openLorebookModal','uploadImages');
    await f.context.unlinkLorebookFromCharacter(); await f.context.openLinkLorebookPicker(); await f.context.linkLorebookToCharacter('Synthetic');
    await f.context.addAuxLorebookToCharacter('Synthetic'); await f.context.removeAuxLorebookFromCharacter('Synthetic');
    f.context.openLorebookModal(); await f.context.uploadImages([{}]);
});

test('read-only Quality rejects direct avatar selection', () => {
    const f = fixture({globals:{qualityEditorReadOnly:()=>true,activeChar:{avatar:'synthetic.png'}}});
    f.functions('app/library.js','handlePendingAvatarSelected');
    f.context.handlePendingAvatarSelected({type:'image/png',size:1});
});
