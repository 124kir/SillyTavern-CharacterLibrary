// Hand-labelled synthetic pairs. Scores are not estimates for real collections.
const { fixture } = require('../tests/harness.cjs');
const sets = {
  english: [
    [true, 'The copper clockmaker repairs delicate mechanisms inside a quiet observatory', 'The copper clockmaker repairs delicate mechanisms inside a quiet observatory every winter'],
    [true, 'A wandering botanist collects luminous orchids beside the frozen mountain lake', 'A wandering botanist collects luminous orchids beside the frozen mountain lake at dawn'],
    [true, 'The captain studies ancient maps before leading sailors through dangerous storms', 'A brave commander navigates ships across stormy seas using old charts'],
    [false, 'The librarian catalogues rare books beneath the abandoned railway station', 'The librarian catalogues rare books beneath the abandoned railway station with a dragon'],
    [false, 'A pastry chef prepares cinnamon rolls for the village market', 'A dancer rehearses ballet each morning near the harbor theatre'],
    [true, 'Patient mechanic restores broken instruments for the traveling orchestra', 'Patient mechanic restores broken instruments for the traveling orchestra'],
  ],
  russian: [
    [true, 'Молодая исследовательница собирает редкие растения возле заброшенной северной станции', 'Молодая исследовательница собирает редкие растения возле заброшенной северной станции зимой'],
    [true, 'Старый смотритель охраняет маяк среди скалистого побережья во время бури', 'Пожилой хранитель следит за огнём сигнальной башни на берегу'],
    [true, 'Отважный пилот ремонтирует космический корабль после аварийной посадки', 'Отважный пилот ремонтирует космический корабль после аварийной посадки ночью'],
    [false, 'Таинственный кузнец создаёт серебряные мечи для королевской стражи', 'Таинственный кузнец создаёт серебряные мечи для королевской стражи и продаёт цветы'],
    [false, 'Весёлая учительница объясняет ученикам законы физики', 'Молчаливый рыбак ловит форель на горной реке'],
    [true, 'Скромный архивариус хранит древние документы под городской библиотекой', 'Скромный архивариус хранит древние документы под городской библиотекой'],
  ],
};
(async () => {
  const {summarizeDuplicates, findContentCandidates} = await fixture().load('modules/library-quality-duplicates.js');
  for (const [name, labelled] of Object.entries(sets)) {
    let tp=0,fp=0,fn=0,tn=0;
    for (const [same,a,b] of labelled) {
      const rows=await Promise.all([a,b].map((description,i)=>summarizeDuplicates({name:'Synthetic '+i,description},[],async s=>s)));
      const found=findContentCandidates(rows).length>0;
      if(same && found)tp++; else if(same)fn++; else if(found)fp++; else tn++;
    }
    console.log(JSON.stringify({set:name,tp,fp,fn,tn,precision:tp/(tp+fp),recall:tp/(tp+fn)}));
  }
})().catch(e=>{console.error(e);process.exitCode=1});
