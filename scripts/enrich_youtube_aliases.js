/**
 * Mengisi alias pengucapan / typo STT Whisper (Bahasa Indonesia <-> Inggris) untuk SELURUH 107
 * channel langganan di `data/youtube_channels.json` (masuk .gitignore, zero-leak!).
 */
'use strict';

const fs = require('fs');
const path = require('path');

const DATA_FILE = path.resolve(__dirname, '..', 'data', 'youtube_channels.json');

const ALIAS_MAP = {
  '@KokBisa': ['kok bisa', 'kokbisa', 'ko bisa', 'kokbisah', 'kok biso'],
  '@Crayon_Capital': ['crayon capital', 'krayon kapital', 'crayon kapital', 'krayon capital'],
  '@EdwardHalim': ['edward halim', 'edwar halim', 'eduard halim', 'edward alim'],
  '@OpenAI': ['openai', 'open ai', 'open al', 'open e ai', 'open ei', 'open a i'],
  '@DasiGantung': ['dasi gantung', 'dasigantung', 'dasi gantug', 'dasigantug'],
  '@SamuelChrist': ['samuel christ', 'samuel kris', 'samuel krist', 'samuel crist'],
  '@MrBeast': ['mrbeast', 'mr beast', 'mister beast', 'mister bist', 'mister bis', 'mr bist', 'mr bis'],
  '@Itssssss_Jack': ['jack roberts', 'jek roberts', 'jack robert', 'jek robert', 'its jack'],
  '@Monsta': ['monsta', 'monster', 'boboiboy', 'animasea'],
  '@googleantigravity': ['google antigravity', 'google anti grafiti', 'gugel antigravity', 'gugel anti grafiti', 'google anti graffiti', 'antigravity'],
  '@davidalfasunarna': ['david alfa sunarna', 'david alfa', 'dafid alfa', 'david alpha'],
  '@theschoolofhardknocks': ['school of hard knocks', 'skul of hard noks', 'hard knocks', 'hard noks', 'sekolah hard knocks'],
  '@seefluencer': ['seefluencer', 'si fluencer', 'sifluencer', 'see fluencer', 'c fluencer', 'sifluenser'],
  '@TheDiaryOfACEO': ['the diary of a ceo', 'diary of a ceo', 'diari of a sio', 'diary ceo', 'steven bartlett', 'diari ceo'],
  '@leon.hartono': ['leon hartono', 'leon artono', 'leonhartono'],
  '@danmartell': ['dan martell', 'den martel', 'dan martel', 'danmartel'],
  '@RaymondChins': ['raymond chin', 'reimon cin', 'raymond cin', 'raymond chins', 'reimon chin', 'raymon chin'],
  '@NASA': ['nasa', 'nasah', 'nassa'],
  '@nateherk': ['nate herk', 'net herk', 'nate herk ai', 'nateherk', 'nate her'],
  '@wef': ['world economic forum', 'wef', 'forum ekonomi dunia', 'world ekonom', 'world economic'],
  '@JoshRafG': ['josh gultom', 'jos gultom', 'josh raft', 'joshgultom'],
  '@NgomonginUang': ['ngomongin uang', 'ngomong uang', 'ngomongin duit'],
  '@TernakUang': ['ternak uang', 'ternakuang', 'ternak duit'],
  '@Theresalearns': ['theresalearns', 'theresa learns', 'teresa learns', 'teresa lerns', 'theresa'],
  '@TimothyRonald': ['timothy ronald', 'timoti ronal', 'timoti ronald', 'timothy ronal', 'timoty ronald'],
  '@CNBCtelevision': ['cnbc television', 'cnbc', 'si en bi si', 'cnbc tv', 'cn bc'],
  '@sb30health': ['sb30health', 'sb30 health', 'sb 30 health', 'es bi 30 health', 'sb30 kesehatan'],
  '@AgusleoHalim': ['agusleo halim', 'agus leo halim', 'agusleo', 'agus leo'],
  '@suliantoindriaputra': ['sulianto indria putra', 'sulianto', 'sulianto putra', 'sulianto indra'],
  '@LeonardoEdwin': ['leonardo edwin', 'leonardo eduin', 'leo edwin', 'leonardoedwin'],
  '@markets': ['bloomberg television', 'bloomberg', 'blumberg', 'bloomberg tv', 'blumberg tv'],
  '@corbuzier': ['deddy corbuzier', 'dedi korbuzer', 'dedi korbuser', 'deddy corbuser', 'om deddy', 'corbuzier', 'close the door'],
  '@DidikArwinsyah': ['didik arwinsyah', 'didik arwinsah', 'didik arwin'],
  '@Leo_giovannii': ['leo giovanni', 'leo giovany', 'leo jiovani', 'leogiovanni'],
  '@jamuotak': ['jamu otak', 'jamuotak'],
  '@AcaraInfografis': ['acara infografis', 'infografis', 'acarainfografis'],
  '@htanoko': ['hermanto tanoko', 'hermanto tanoko official', 'h tanoko', 'hermanto'],
  '@MuseIndonesia': ['muse indonesia', 'myus indonesia', 'muse indo', 'museindonesia', 'mjus indonesia'],
  '@vasco_ruseimy': ['macan idealis', 'macanidealis', 'vasco ruseimy'],
  '@airevolutionx': ['ai revolution', 'ai refolusion', 'ai revolusi', 'e ai revolution', 'airevolution'],
  '@Archdigest': ['architectural digest', 'arsitektural daijes', 'arch digest', 'archdigest', 'architect digest'],
  '@kasisolusi': ['kasisolusi', 'kasi solusi', 'kasih solusi', 'kasihsolusi'],
  '@nikhil.kamath': ['nikhil kamath', 'nikil kamat', 'nikhil kamat', 'nikil kamath'],
  '@tungdesemwaringin-tdw': ['tung desem waringin', 'tung desem', 'tdw', 'tungdesem'],
  '@TurahParthayana': ['turah parthayana', 'turah partayana', 'turah', 'tura partayana'],
  '@mikeynocode': ['mikey no code', 'maiki no kod', 'miki no code', 'mikey nocode', 'mikeynocode'],
  '@cinemazrecap': ['cinema z recap', 'sinema set rikep', 'cinema recap', 'sinema z recap', 'cinemazrecap'],
  '@HendraSetyoChannel': ['hendra setyo', 'hendra setio', 'hendrasetyo'],
  '@rajshamani': ['rajshamani', 'raj shamani', 'raj samani', 'raj syamani'],
  '@williamjakfar': ['william jakfar', 'wiliam jakfar', 'william jafar', 'williamjakfar'],
  '@djojohadikusumo': ['prabowo subianto', 'prabowo', 'prabowo tv', 'djojohadikusumo'],
  '@Merry-Riana': ['merry riana', 'meri riana', 'merryriana', 'meririana'],
  '@BangTutorial': ['bang tutorial', 'bangtutorial', 'bang tutor'],
  '@sejengkalpeta': ['sejengkal peta', 'sejengkalpeta'],
  '@HelmyYahyaBicara': ['helmy yahya bicara', 'helmi yahya', 'helmy yahya', 'helmi yahya bicara'],
  '@Indodax': ['indodax', 'indodaks', 'indo dax', 'indo daks'],
  '@AkademiCrypto': ['akademi crypto', 'akademi kripto', 'akademicrypto', 'akademikripto'],
  '@davidnoahl': ['david noah', 'dafid noah', 'david noa'],
  '@Theoderick_': ['theo derick', 'teo derik', 'theo derik', 'theoderick'],
  '@CharlieChang': ['charlie chang', 'carli cang', 'charli chang', 'charlie cang'],
  '@BusinessSch001101': ['business school 101', 'bisnis skul 101', 'business school', 'bisnis school 101'],
  '@TwoMinutePapers': ['two minute papers', 'tu minit pepers', 'two minute paper', '2 minute papers', 'dua menit paper'],
  '@sb300fficial': ['success before 30', 'sakses bifor 30', 'sukses before 30', 'sb30', 'sb30 official', 'es bi 30'],
  '@IndrawanNugroho': ['dr indrawan nugroho', 'indrawan nugroho', 'dokter indrawan', 'indrawan'],
  '@aichandre': ['kristian ekachandra', 'kristian eka chandra', 'ekachandra', 'aichandre'],
  '@KevinHendrawanInvesting': ['kevin hendrawan investing', 'kevin hendrawan', 'kefin hendrawan', 'kevin investing'],
  '@Covalence-Tv': ['covalence', 'kovalens', 'kovalence', 'covalence tv'],
  '@AppleDeveloper': ['apple developer', 'epel developer', 'apel developer', 'apple dev'],
  '@googledeepmind': ['google deepmind', 'gugel dipmain', 'google deep mind', 'deepmind', 'dipmain'],
  '@MetaDevelopers': ['meta developers', 'meta developer', 'meta dev'],
  '@aryaa': ['arya', 'aria', 'aryaa'],
  '@relevanceai': ['relevance ai', 'relevan ai', 'relevans ai', 'relevance'],
  '@anthropic-ai': ['anthropic', 'antropik', 'antropic', 'anthropic ai'],
  '@ai-foundations': ['ai foundations', 'ai foundasion', 'ai foundation', 'ai fandesen'],
  '@Tajrih856': ['tajri h', 'tajri', 'tajrih'],
  '@IndiaAI': ['indiaai', 'india ai', 'india al'],
  '@HomelessPelican': ['homeless pelican', 'homles pelikan', 'homeless pelikan', 'pelican'],
  '@liamottley': ['liamottley', 'liam ottley', 'liam otli', 'liam otley', 'liam ottli'],
  '@aiDotEngineer': ['ai engineer', 'ai enjiner', 'ai injiner', 'ai enginer', 'aidotengineer'],
  '@krishnaik06': ['krish naik', 'kris naik', 'krishnaik', 'krish naek'],
  '@sentdex': ['sentdex', 'sentdeks', 'sen deks', 'sen dex'],
  '@DeepLearningAI': ['deeplearningai', 'deep learning ai', 'dip lerning ai', 'deep learning', 'deeplearning'],
  '@artodipro': ['artodipro', 'artodi pro', 'artodi'],
  '@hhassyarbaini': ['hamdi hassyarbaini', 'hamdi hasyarbaini', 'hamdi'],
  '@Gabrey99': ['gabriel rey', 'gabriel rai', 'gabrey', 'gabrielrey'],
  '@cryptowaveidn': ['cryptowave', 'kriptowef', 'crypto wave', 'kripto wave'],
  '@ferryirwandi': ['ferry irwandi', 'feri irwandi', 'ferryirwandi', 'feriirwandi'],
  '@creatorlynk': ['lynk', 'link', 'creator lynk'],
  '@drRichardLeeMARS': ['dr richard lee', 'dokter richard lee', 'richard lee', 'ricard li', 'richard li', 'dokter ricard'],
  '@katatalkinc': ['katatalkinc', 'kata talk inc', 'kata talk', 'katatalk'],
  '@principlesbyraydalio': ['principles by ray dalio', 'ray dalio', 'rei dalio', 'prinsipel ray dalio', 'principles ray dalio'],
  '@PersonabyRipppleEffect': ['rippple effect', 'ripple effect', 'ripel efek', 'rippel effect'],
  '@VictoriaWong68': ['victoria wong', 'fiktoria wong', 'viktoria wong', 'victoria'],
  '@GibranTV': ['gibran rakabuming', 'gibran', 'gibran tv'],
  '@SahamdariNol': ['saham dari nol', 'sahamdarinol', 'saham nol'],
  '@SandiunoTV': ['sandi uno tv', 'sandiaga uno', 'sandi uno', 'sandiuno'],
  '@ArifHidayat': ['arif hidayat', 'arif hidayat channel', 'arief hidayat'],
  '@w3schools': ['w3schools', 'w3schools com', 'w3 school', 'we tri skul', 'w3skul'],
  '@RumahEditor': ['rumaheditor', 'rumah editor', 'rumah edit'],
  '@Jason.Stanleyy': ['jason stanley', 'jeson stenli', 'jason stanli', 'jasonstanley'],
  '@Ridhoo': ['ridhoo', 'ridho', 'rido'],
  '@zahidsyak': ['zahidsyak', 'zahid syak', 'sahid syak', 'zahid'],
  '@dp.': ['pavel drabek', 'pavel drabek architecture', 'pavel', 'pafel drabek'],
  '@justgilang': ['justgilang', 'just gilang', 'jas gilang', 'gilang'],
  '@vmuliana': ['vina muliana', 'fina muliana', 'vina muliyana', 'vinamuliana'],
  '@MiIndonesiaXiaomi': ['xiaomi indonesia', 'siomi indonesia', 'xaomi indonesia', 'xiaomi indo', 'syomi indonesia'],
  '@GadgetIn': ['gadgetin', 'gadget in', 'gajetin', 'gajet in', 'david gadgetin', 'gadget ln']
};

const data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
let enrichedCount = 0;
const channels = (data.channels || []).map((ch) => {
  const mapped = ALIAS_MAP[ch.handle] || [];
  const baseAliases = Array.isArray(ch.aliases) ? ch.aliases : [];
  const merged = Array.from(new Set([...baseAliases, ...mapped].map((x) => x.trim()).filter(Boolean)));
  if (merged.length > 0) enrichedCount++;
  return {
    ...ch,
    aliases: merged
  };
});

fs.writeFileSync(DATA_FILE, JSON.stringify({
  updatedAt: new Date().toISOString(),
  total: channels.length,
  channels
}, null, 2), 'utf8');

console.log(`ENRICHED: ${enrichedCount}/${channels.length} channels with Whisper typo aliases.`);
