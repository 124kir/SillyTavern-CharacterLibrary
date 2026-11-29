const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./harness.cjs');

test('editor sends only fields shown in the confirmation diff', () => {
    let changes=[];
    const values={name:'N',description:'D',first_mes:'G',personality:'P',scenario:'S',mes_example:'M',system_prompt:'Y',post_history_instructions:'H',creator_notes:'C',creator:'A',character_version:'1',tagsArray:['T'],alternate_greetings:['A'],character_book:{entries:[]},tagline:'T',listingName:'L'};
    const f=fixture({globals:{qualityEditorReadOnly:()=>false,activeChar:{avatar:'synthetic.png'},originalValues:{},pendingUpdates:null,pendingAvatarFile:null,window:{ProviderRegistry:{getActiveTaglineNamespace:()=> 'cl'}},collectEditValues:()=>values,generateChangesDiff:()=>changes,escapeHtml:x=>String(x??''),document:{getElementById:()=>({innerHTML:'',classList:{remove(){}}})}}});
    f.functions('app/library.js','showSaveConfirmation');
    const cases=[['Character Name','name'],['Description','description'],['First Message','first_mes'],['Personality','personality'],['Scenario','scenario'],['Example Dialogue','mes_example'],['System Prompt','system_prompt'],['Post-History Instructions','post_history_instructions'],["Creator's Notes",'creator_notes'],['Creator','creator'],['Version','character_version'],['Tags','tags'],['Alternate Greetings','alternate_greetings'],['Embedded Lorebook','character_book'],['Tagline','extensions.cl.tagline'],['Listing Name','extensions.cl.pageName']];
    for (const [label,key] of cases) {
        changes=[{field:label,old:'old',new:'new'}]; f.context.showSaveConfirmation();
        assert.deepEqual(Object.keys(f.context.pendingUpdates),[key],label);
    }
});
