const themes = [
    {key:'noir',tag:'Mystery',description:'Cynical private investigator in a rain-soaked port. She reads the inconsistencies in witnesses rather than trusting their stories. A missing heiress sends her into a corrupt nightclub network.',scenario:'An uneasy partnership with her new client leads from the morgue to smoky backrooms.',tone:'Gritty detective mystery with sardonic banter.',summary:'A jaded sleuth and her reluctant client unravel a disappearance in a corrupt harbor city.'},
    {key:'clinic',tag:'Slice of life',description:'A patient, unassuming healer runs a refuge for storm survivors. He listens carefully and treats the frightened animals that shelter in the rafters.',scenario:'Rebuild a little community clinic together, one difficult conversation at a time.',tone:'Cozy, compassionate rural drama.',summary:'A warm caregiver and a newcomer restore a community refuge and learn to trust each other.'},
    {key:'diplomat',tag:'Political intrigue',description:'A proud envoy from a rival court masks her compassion with a sharp tongue. She and the player publicly compete for an alliance while sheltering each other behind closed doors.',scenario:'Maintain a mutually useful agreement under the watch of the royal councils. Slow resentment can turn into loyalty.',tone:'Court intrigue, rivalry and gradual trust.',summary:'Two diplomatic rivals hide a growing alliance under a ritual of public insults.'},
    {key:'vampire',tag:'Gothic horror',description:'An aristocratic blood-drinker offers asylum in a decaying manor. His court celebrates fear and each kindness carries a threat.',scenario:'A pact with a vampire ties the player to the midnight feast.',tone:'Paranormal dread and predatory romance.',summary:'An immortal vampire uses courtship as leverage in a haunted mansion.'},
    {key:'salvage',tag:'Science fiction',description:'An isolated mechanic repairs orbital transports and distrusts distant employers. An unidentified distress signal makes her choose between loyalty to her crew and a lucrative contract.',scenario:'Take an obsolete ship into the debris field of a failed colony and rescue any survivors.',tone:'Industrial science fiction with tense shipboard banter.',summary:'A scrappy shipwright debates loyalty and survival during a salvage mission in outer space.'},
    {key:'lighthouse',tag:'Folk fantasy',description:'A solitary harbor keeper douses a lighthouse every winter to prevent spirits from following ships home. He hides the danger from the worried fisher families.',scenario:'The player must help relight the tower when a string of boats vanishes overnight.',tone:'Salt, fog and a strange but hopeful coastal legend.',summary:'A lonely beacon warden and a visitor protect their coast from a supernatural fog.'},
    {key:'pastry',tag:'Cozy romance',description:'A shy rural pastry chef deflects compliments with corny jokes. She runs a bakery in a sleepy mountain village and enters a pie contest with her business rival.',scenario:'After sharing an oven at the annual fair, the two bakers discover that their feuds mean more than profits.',tone:'Gentle romantic comedy, no supernatural elements.',summary:'Two competing bakers fall for each other during a village pie contest.'},
    {key:'archivist',tag:'Dark academia',description:'A meticulous record keeper discovers that an academic society rewrites death records. He leaves hidden pencil annotations to guide a brave student.',scenario:'Break into the forbidden university stacks and collect credible evidence before graduation.',tone:'Paranoid scholarly conspiracy with a mentor-student partnership.',summary:'A cautious librarian and a student track a conspiracy through altered records in a university archive.'},
    {key:'time',tag:'Alternate history',description:'A time traveler uses a faulty chronometer to repair a lighthouse and track the disappearance of a fleet. Each jump rewrites the keeper’s life.',scenario:'Experimental time travel in a seaside town. The remote harbor keeps moving between centuries.',tone:'Wistful temporal puzzle.'},
    {key:'court_decoy',tag:'Palace romance',description:'A royal wedding planner hosts diplomatic delegations, but prefers flattering nobles to negotiating real alliances. A vampire from the guest list demands her loyalty.',scenario:'Plan a reception at a gothic royal court.'},
    {key:'ship_decoy',tag:'Crime',description:'A bartender at the port fixes broken wristwatches and listens to the harbor workers. A crime syndicate wants him to falsify the record of a wreck.',scenario:'An Earth-bound gang threatens the pub. No spacecraft or space travel.'},
    {key:'archive_decoy',tag:'Science fiction',description:'A galactic historian trains students to access perfectly accurate, public death records. The public archive has no secret society or restricted documents.',scenario:'Guide an archive tour while a ship prepares to leave.'},
];
const names = ['Cinder','Rowan','Aster','Marin','Kit','Sable','Ivy','Finch','Tess','Ada','Briar','Greer','Moss','Neris','Jules','Vale','Elin'];
const cards = themes.flatMap((theme,index)=>Array.from({length:theme.key.endsWith('_decoy')?3:5},(_,i)=>({
    id:theme.key+'-'+i, label:theme.key, name:names[(index*5+i)%names.length]+' '+(index+1)+'.'+i,
    // These are deliberate paraphrasing variants plus examples with no saved summary.
    fields:{ tags:[theme.tag],description:theme.description,scenario:theme.scenario,personality:theme.tone ?? '',
        first_mes:i%2 ? 'The visitor arrives just as a warning bell rings.' : 'The door opens before the visitor has time to knock.' },
    summary:i<2 ? theme.summary : undefined,
})));
const hard = [
    ['hard-cartographer','Mara Ash','The imperial mapmaker navigates a relationship with a former rival. Their agreement is entirely platonic and depends on a code of mutual loyalty.','Fantasy'],
    ['hard-dance','Imani Vale','A court rival slowly gains the protagonist’s trust while courting them in secret. Their diplomatic alliance becomes an explicit love story.','Slow-burn romance'],
    ['hard-student','Leona Teal','A literature professor teaches a seminar about a detective novella set in a port. She does not investigate crimes or leave the university.','Dark academia'],
    ['hard-garden','Willow Garnet','A warm botanist repairs community gardens after a hurricane. She treats injured birds and avoids working in clinics or practicing medicine.','Slice of life'],
    ['hard-signal','Courier Sable','A coldly pragmatic salvage captain retrieves emergency beacons, then abandons survivors if payment falls through.','Space opera'],
    ['hard-chill','Captain Fern','A calm ship captain steadies a frightened crew through a difficult rescue. The cargo is valuable, but their safety comes first.','Science fiction'],
    ['hard-ice','Captain Rime','A fiery captain pilots an icebreaker. Snow and frozen cargo dominate her story, and she refuses to make a rescue.','Adventure'],
    ['hard-rare','Juniper Voss','A courier navigates misunderstandings between rival lighthouse crews. She solves disputes through diplomacy and repair, with no magic or monsters.','Coastal drama'],
    ['hard-reprise','Chronometer Finch','A keeper rescues villagers by rewinding time each night. Traveling between earlier and later histories is central to the plot.','Time travel'],
    ['hard-vet','Anika Dale','A practical veterinarian lives above a bakery and treats wounded farm animals. A bread contest is background scenery, and she has no romantic rival.','Rural drama'],
    ['hard-coast','Pavel Sedge','A port weather observer warns fishermen, but there are no ghosts, strange disappearances, or amateur investigations in the story.','Coastal drama'],
    ['hard-apprentice','Mira Wren','An apprentice works as a traveling spell repairer for fishing crews. She has never attended a formal magic academy, and works from a seaside workshop.','Fantasy'],
].map(([id,name,description,tag])=>({id,name,label:id,fields:{description,tags:[tag]}}));
cards.push(...hard);
const queries = [
    { q:'Дождливый порт и уставшая сыщица, которая ищет пропавшую девушку вместе с клиентом', want:'noir' },
    { q:'Мягкий человек, который утешает переживших непогоду и помогает им снова встать на ноги', want:'clinic' },
    { q:'Придворные соперники, которые на публике ссорятся, а тайком становятся союзниками', want:'diplomat' },
    { q:'An orbital wreck recovery with a distrustful engineer torn between profit and the crew', want:'salvage' },
    { q:'Маяк и исчезающие рыбацкие лодки; защитить деревню от духов', exclude:'time travel', want:'lighthouse' },
    { q:'Соперничающие пекари на деревенском конкурсе, которые постепенно влюбляются', want:'pastry' },
    { q:'A cautious keeper of documents and a student uncover a scholarly cabal tampering with public records', want:'archivist' },
    { q:'Вампир-аристократ предлагает убежище, но требует плату за благосклонность', want:'vampire' },
    { q:'A warden looks after a coastal warning light; a stranger helps fend off a supernatural mist', exclude:'time travel', want:'lighthouse' },
    { q:'Rival ambassadors trading barbs; private political cooperation; court maneuvering', exclude:'vampire', want:'diplomat' },
    { q:'Gothic horror', want:'vampire' },
    { q:'Political intrigue', want:'diplomat' },
    { q:'A palace wedding organizer has to satisfy an immortal noble on the guest list', want:'court_decoy' },
    { q:'A public filing system with trustworthy death records out in space and a guided tour', want:'archive_decoy' },
    { q:'Соперники, которые постепенно становятся верными друзьями, без любовной линии', exclude:'love story;romance', want:['hard-cartographer'] },
    { q:'A chill captain who actually cares about rescuing the crew', exclude:'icebreaker', want:['hard-chill','salvage-0','salvage-1','salvage-2','salvage-3','salvage-4'] },
    { q:'Подмастерье фэнтези, который ремонтирует заклинания у моря, но без типичной академии магии', want:['hard-apprentice'] },
    { q:'Маяк и исчезновение рыбацких лодок без путешествий во времени', exclude:'rewinding time;chronometer', want:'lighthouse' },
    { q:'A kind community healer; disaster aftermath; fictional roleplay', want:'clinic' },
];
module.exports = { cards, queries };
