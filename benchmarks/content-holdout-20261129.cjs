// Fixed synthetic holdout, created independently of the previous six-pair sample.
// Labels come from the generator's declared character identity, never from the scorer.
const {fixture}=require('../tests/harness.cjs');
const nouns={en:['astronomer','gardener','navigator','historian','musician','engineer','merchant','physician','sculptor','translator','archivist','cartographer','baker','pilot','chemist','tailor','glazier','librarian','locksmith','herbalist','captain','watchmaker','fisher','painter','biologist'],ru:['астроном','садовник','штурман','историк','музыкант','инженер','торговец','лекарь','скульптор','переводчик','архивариус','картограф','пекарь','пилот','химик','портной','стекольщик','библиотекарь','слесарь','травник','капитан','часовщик','рыбак','художник','биолог']};
const places={en:['harbor','observatory','mountain','orchard','island','library','workshop','railway','theatre','garden','museum','academy','market','station','lighthouse','village','forest','castle','bridge','tower','river','desert','valley','palace','factory'],ru:['гавани','обсерватории','горы','сада','острова','библиотеки','мастерской','вокзала','театра','парка','музея','академии','рынка','станции','маяка','деревни','леса','замка','моста','башни','реки','пустыни','долины','дворца','завода']};
const cases=['renamed','greeting','paraphrase','short','long','similar_independent','shared_template','unrelated'];
const truth={renamed:true,greeting:true,paraphrase:true,short:true,long:true,similar_independent:false,shared_template:false,unrelated:false};
function make(lang,i,kind){
 const n=nouns[lang][i],m=nouns[lang][(i+9)%25],p=places[lang][i],q=places[lang][(i+11)%25];
 const en=lang==='en';
 const base=en?`A ${n} keeps meticulous notes beside the ${p}, studies forgotten instruments and helps travelers through difficult winters.`:`Опытный ${n} хранит подробные записи возле ${p}, изучает забытые инструменты и помогает путешественникам пережить суровую зиму.`;
 const greet=en?'Welcome traveler, rest beside the lantern.':'Добро пожаловать, путник, отдохни возле фонаря.';
 const other=en?`A ${m} keeps meticulous notes beside the ${p}, studies forgotten instruments and helps travelers through difficult winters.`:`Опытный ${m} хранит подробные записи возле ${p}, изучает забытые инструменты и помогает путешественникам пережить суровую зиму.`;
 const unrelated=en?`The ${m} repairs wooden boats at the ${q} and dislikes thunderstorms.`:`Молодой ${m} чинит деревянные лодки возле ${q} и боится грозы.`;
 let a={name:`Original ${i}`,description:base,first_mes:greet}, b={name:`Renamed ${i}`,description:base,first_mes:greet};
 if(kind==='greeting') b.first_mes=en?'The moon is bright; follow the river home.':'Луна яркая, следуй вдоль реки до дома.';
 if(kind==='paraphrase') b.description=en?`Working near the ${p}, this ${n} records discoveries, examines old devices and shelters visitors in cold weather.`:`Работая возле ${p}, этот ${n} записывает открытия, рассматривает старые приборы и укрывает гостей от холода.`;
 if(kind==='short') {a.description=en?`${n} near ${p}`:`${n} возле ${p}`;b.description=a.description;a.first_mes='';b.first_mes='';}
 if(kind==='long'){ const filler=en?' The ancient corridor contains stone lanterns, painted screens, wooden shelves and brass locks.':' В старинном коридоре стоят каменные фонари, расписные ширмы, деревянные полки и латунные замки.'; a.description=base+filler.repeat(40);b.description=base+filler.repeat(39)+(en?' A single window faces the sea.':' Одно окно выходит к морю.');}
 if(kind==='similar_independent') b.description=other;
 if(kind==='shared_template') {a.description=en?`Character profile and roleplay template: friendly personality, kind smile, helpful manner. ${n} lives near ${p}.`:`Общий шаблон персонажа: дружелюбный характер, добрая улыбка, готовность помочь. ${n} живет возле ${p}.`;b.description=en?`Character profile and roleplay template: friendly personality, kind smile, helpful manner. ${m} lives near ${q}.`:`Общий шаблон персонажа: дружелюбный характер, добрая улыбка, готовность помочь. ${m} живет возле ${q}.`;}
 if(kind==='unrelated') {b.description=unrelated;b.first_mes=en?'Quiet water lies beyond the bridge.':'Тихая вода видна за мостом.';}
 return [a,b];
}
module.exports = { make, cases, truth };

if (require.main === module) (async()=>{
 const {summarizeDuplicates,findContentCandidates}=await fixture().load('modules/library-quality-duplicates.js');
 for(const lang of ['en','ru']){
  const cards=[], pairs=[]; for(const kind of cases) for(let i=0;i<25;i++){const [a,b]=make(lang,i,kind);let start=cards.length;cards.push(a,b);pairs.push({a:start,b:start+1,kind,truth:truth[kind]});}
  const summaries=await Promise.all(cards.map(card=>summarizeDuplicates(card,[],async s=>require('node:crypto').createHash('sha256').update(s).digest('hex'))));
  const found=new Set(findContentCandidates(summaries).map(g=>g.indexes.join(':')));
  const counts={tp:0,fp:0,fn:0,tn:0}, isolated={tp:0,fp:0,fn:0,tn:0}; const by={};
  for(const x of pairs){const detected=found.has(`${x.a}:${x.b}`); const label=x.truth?(detected?'tp':'fn'):(detected?'fp':'tn');counts[label]++;(by[x.kind]??={tp:0,fp:0,fn:0,tn:0})[label]++; const single=findContentCandidates([summaries[x.a],summaries[x.b]]).length>0; isolated[x.truth?(single?'tp':'fn'):(single?'fp':'tn')]++;}
  console.log(JSON.stringify({lang,pairs:pairs.length,cards:cards.length,...counts,precision:counts.tp+counts.fp ? counts.tp/(counts.tp+counts.fp) : null,recall:counts.tp/(counts.tp+counts.fn)||0,isolated,by}));
 }
})().catch(e=>{console.error(e);process.exitCode=1});
