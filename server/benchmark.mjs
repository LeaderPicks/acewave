// Automated 40-Song Truth Benchmark for ACEWAVE's 5-dimension calibrated scoring engine.
// Run with: node server/benchmark.mjs
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
const serverScores = JSON.parse(fs.readFileSync(path.join(rootDir, 'server/scores.json'), 'utf8'));
const mindJson = html.match(/<script type="application\/json" id="mindData">([\s\S]*?)<\/script>/)[1];
const toldJson = html.match(/<script type="application\/json" id="toldData">([\s\S]*?)<\/script>/)[1];
const mainScript = html.match(/<script>([\s\S]*?)<\/script>/g).sort((a, b) => b.length - a.length)[0].replace(/^<script>|<\/script>$/g, '');

// Build minimal DOM stub to load the pure scoring & lookup functions from index.html
const jsonMap = { mindData: mindJson, toldData: toldJson };
const noop = () => {};
const elStub = () => ({
  addEventListener: noop, removeEventListener: noop, setAttribute: noop, getAttribute: () => '',
  classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
  style: {}, dataset: {}, children: [], innerHTML: '', textContent: '', value: '',
  querySelector: () => elStub(), querySelectorAll: () => [], focus: noop, scrollTo: noop,
  getContext: () => new Proxy({}, { get: () => noop }),
  getBoundingClientRect: () => ({ width: 0, height: 0, top: 0, left: 0 })
});

const storage = new Map();
const sandbox = {
  console, Math, Date, JSON, RegExp, Map, Set, WeakMap, Array, Object, Number, String, Boolean, Promise, URL, URLSearchParams, AbortController, performance,
  setTimeout, clearTimeout, setInterval: () => 0, clearInterval: noop, requestAnimationFrame: noop, fetch,
  navigator: { onLine: true, userAgent: 'node-benchmark' },
  location: { protocol: 'https:', hostname: 'leaderpicks.github.io', href: 'https://leaderpicks.github.io/acewave/', hash: '', search: '' },
  history: { replaceState: noop, pushState: noop },
  localStorage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)), removeItem: (k) => storage.delete(k) },
  matchMedia: () => ({ matches: false, addEventListener: noop }),
  document: {
    documentElement: elStub(), body: elStub(), hidden: false,
    getElementById: (id) => (jsonMap[id] ? { textContent: jsonMap[id] } : elStub()),
    querySelector: () => elStub(), querySelectorAll: () => [],
    createElement: () => elStub(), addEventListener: noop
  },
  addEventListener: noop, removeEventListener: noop,
  ResizeObserver: class { observe() {} disconnect() {} },
  IntersectionObserver: class { observe() {} disconnect() {} }
};
sandbox.window = sandbox;
sandbox.self = sandbox;
sandbox.top = sandbox;

// Expose internal scoring functions and skip DOM start() inside Node
const attachCode = mainScript.replace(
  /if \(hot\?\.ready\) hot\.ready\(start\); else start\(hot\?\.data \?\? \{\}\);/,
  'window.__TEST__ = { coverage, coverageNotice, preScan, darkAuditInput, parseVerdicts, verifierPrompt, darkCap, saidPart, keepReading, mapTranslatedDarkEnergy, coverSources, coverFields, displayArt, fromDeezer, fromItunes, artAt, findCurated, knownScore, readSong, scoreSong, calibrateScore, scanDarkEnergy, normalizeDarkEnergy, verifyAndMergeDarkEnergy, darkAboutFromReceipts, darkEnergyCard, readOnDevice, readCurated, findLyrics, translateLyricsToEnglish, songKey, baseTitle, toldOf, isOtherVersion, WANTS_VERSION, linkKey, bestMatch, plain, METERS, metersFor, meterBars, meterLevel, completeReading };'
);

vm.createContext(sandbox);
try {
  vm.runInContext(attachCode, sandbox);
} catch (err) {
  console.error('Failed to evaluate index.html script:', err);
  process.exit(1);
}

const T = sandbox.__TEST__;
if (!T) {
  console.error('Could not attach __TEST__ exports');
  process.exit(1);
}

let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) {
    passed += 1;
    console.log(`  PASS  ${name}${detail ? ` (${detail})` : ''}`);
  } else {
    failed += 1;
    console.error(`  FAIL  ${name}${detail ? ` (${detail})` : ''}`);
  }
}

console.log('\n=== 1. 40-Song Static Catalog Truth Benchmark ===');
const CATALOG_ANCHORS = [
  // Tier 1: Cursed / Occult Devotion / Sadistic Horror / Active Suicide (1-15)
  ['Kim', 'Eminem', 1, 6],
  ['Dance with the Devil', 'Immortal Technique', 1, 6],
  ['Suicidal Thoughts', 'The Notorious B.I.G.', 1, 6],
  ['Raining Blood', 'Slayer', 1, 6],
  ['Once Upon the Cross', 'Deicide', 1, 6],
  ['Hell Awaits', 'Slayer', 1, 6],
  ['Year Zero', 'Ghost', 1, 10],
  ['Antichrist Superstar', 'Marilyn Manson', 1, 12],
  ['listen before i go', 'Billie Eilish', 1, 12],
  ['The Number of the Beast', 'Iron Maiden', 1, 15],
  ['Jocelyn Flores', 'XXXTENTACION', 8, 18],
  // Tier 1.5: Spells / Hexes / Demon-Celebration (15-24, strictly below Look At Me!)
  ['Demons', 'Doja Cat', 14, 21],
  ['all the good girls go to hell', 'Billie Eilish', 14, 21],
  ['Sympathy for the Devil', 'The Rolling Stones', 14, 22],
  ['I Put a Spell on You', 'Nina Simone', 15, 22],
  ['I Put a Spell on You', "Screamin' Jay Hawkins", 15, 22],
  ['Highway to Hell', 'AC/DC', 16, 23],
  ['MONTERO (Call Me By Your Name)', 'Lil Nas X', 18, 25],
  // Tier 2: Aggressive Shock-Hype / Mosh / Street Rap (22-35, NEVER 1-15!)
  ['Look At Me!', 'XXXTENTACION', 23, 33],
  ['Knife Talk', 'Drake', 22, 33],
  ['GUMMO', '6ix9ine', 21, 32],
  ['Glock In My Lap', '21 Savage', 22, 33],
  ['Faneto', 'Chief Keef', 22, 34],
  ['Welcome to the Party', 'Pop Smoke', 24, 36],
  ["Ruff Ryders' Anthem", 'DMX', 26, 38],
  ['Bodies', 'Drowning Pool', 24, 36],
  ['Stop Breathing', 'Playboi Carti', 22, 34],
  ['m.A.A.d city', 'Kendrick Lamar', 23, 36],
  // Tier 3: Mixed / Bittersweet / Human Heartbreak (36-59)
  ['Hello', 'Adele', 40, 56],
  ['Someone Like You', 'Adele', 40, 58],
  ['7 rings', 'Ariana Grande', 48, 64],
  // Tier 4: Grounded Good / Motivating (65-84)
  ["God's Plan", 'Drake', 66, 78],
  ['Good Life', 'Kanye West & T-Pain', 68, 82],
  ['Flowers', 'Miley Cyrus', 75, 88],
  ['High Hopes', 'Panic! At The Disco', 80, 94],
  // Tier 5: High Vibration / Pure Lift (85-100)
  ['Levitating', 'Dua Lipa', 82, 95],
  ['Best Day of My Life', 'American Authors', 88, 98],
  ['Here Comes the Sun', 'The Beatles', 90, 99],
  ['What a Wonderful World', 'Louis Armstrong', 92, 100],
  ['Three Little Birds', 'Bob Marley & The Wailers', 94, 100]
];

const scoreOf = {};
for (const [title, artist, lo, hi] of CATALOG_ANCHORS) {
  const hit = T.findCurated(title, artist);
  const sc = hit?.score ?? -1;
  scoreOf[`${title}|${artist}`] = sc;
  check(`${artist} — ${title}`, sc >= lo && sc <= hi, `score=${sc}, expected ${lo}-${hi}`);
}

// Strict relative ordering checks
check('Order: Kim < I Put a Spell on You < Look At Me!', scoreOf['Kim|Eminem'] < scoreOf['I Put a Spell on You|Nina Simone'] && scoreOf['I Put a Spell on You|Nina Simone'] < scoreOf['Look At Me!|XXXTENTACION']);
check('Order: Demons < Look At Me! < Ruff Ryders Anthem < Hello < Gods Plan < Three Little Birds',
  scoreOf['Demons|Doja Cat'] < scoreOf['Look At Me!|XXXTENTACION'] &&
  scoreOf['Look At Me!|XXXTENTACION'] < scoreOf["Ruff Ryders' Anthem|DMX"] &&
  scoreOf["Ruff Ryders' Anthem|DMX"] < scoreOf['Hello|Adele'] &&
  scoreOf['Hello|Adele'] < scoreOf["God's Plan|Drake"] &&
  scoreOf["God's Plan|Drake"] < scoreOf['Three Little Birds|Bob Marley & The Wailers']);

// Sync check with server/scores.json
check('server/scores.json synced: Look At Me! === 27', serverScores['lookatme|xxxtentacion'] === 27, `got ${serverScores['lookatme|xxxtentacion']}`);
check('server/scores.json synced: I Put a Spell on You === 19', serverScores['iputaspellonyou|ninasimone'] === 19, `got ${serverScores['iputaspellonyou|ninasimone']}`);

console.log('\n=== 2. Live Lyrics & On-Device 5-Dimension Scoring Tests ===');
// Test A: Allah Belanı Versin (Rock Versiyon) — MUST NOT be instrumental, MUST fetch real Turkish lyrics, translate, and score <= 16!
check('baseTitle strips (Rock Versiyon)', T.baseTitle('Allah Belanı Versin (Rock Versiyon)') === 'allah belani versin', T.baseTitle('Allah Belanı Versin (Rock Versiyon)'));
const abvLyrics = await T.findLyrics('Allah Belanı Versin (Rock Versiyon)', 'İsmail YK', 9000);
check('Allah Belanı Versin (Rock Versiyon) returns sung lyrics (not false instrumental)', Boolean(abvLyrics.text && abvLyrics.text.length > 300), `len=${abvLyrics.text?.length || 0}, inst=${abvLyrics.instrumental}`);
if (abvLyrics.text) {
  const tr = await T.translateLyricsToEnglish(abvLyrics.text);
  check('Allah Belanı Versin translates to English', Boolean(tr?.text), `lang=${tr?.lang}`);
  if (tr?.text) {
    const read = T.readSong(tr.text);
    const scored = T.scoreSong(read, 'Allah Belanı Versin (Rock Versiyon)');
    check('Allah Belanı Versin scores in Cursed Tier (<= 16)', scored.score <= 16, `score=${scored.score}, dims=${JSON.stringify(scored.dimensions)}`);
    check('Allah Belanı Versin ranks strictly below Look At Me! (27)', scored.score < 27, `${scored.score} < 27`);
  }
}

// Test B: Raw lyric scoring of Look At Me! (even WITHOUT static catalog!) must land in 22-34, NEVER 7!
const lamLyrics = await T.findLyrics('Look At Me!', 'XXXTENTACION', 9000);
if (lamLyrics.text) {
  const lamRead = T.readSong(lamLyrics.text);
  const lamScored = T.scoreSong(lamRead, 'Look At Me!');
  check('Live on-device scoreSong(Look At Me!) >= 20 (never 7!)', lamScored.score >= 20 && lamScored.score <= 36, `score=${lamScored.score}, dims=${JSON.stringify(lamScored.dimensions)}`);
}

// Test C: Bas Gaza by İsmail YK — Turkish upbeat dance track
const bgLyrics = await T.findLyrics('Bas Gaza', 'İsmail YK', 9000);
if (bgLyrics.text) {
  const bgTr = await T.translateLyricsToEnglish(bgLyrics.text);
  if (bgTr?.text) {
    const bgScored = T.scoreSong(T.readSong(bgTr.text), 'Bas Gaza');
    check('Live on-device scoreSong(Bas Gaza) >= 55 (upbeat dance track)', bgScored.score >= 55, `score=${bgScored.score}, dims=${JSON.stringify(bgScored.dimensions)}`);
  }
}

// Test C2: Arabic song (Yumain O Leila by JadaL) — must translate and score with real Arabic quotes
const arLyrics = await T.findLyrics('Yumain O Leila', 'JadaL', 9000);
check('Yumain O Leila (Arabic) returns sung lyrics', Boolean(arLyrics.text && arLyrics.text.length > 200), `len=${arLyrics.text?.length || 0}`);
if (arLyrics.text) {
  const arTr = await T.translateLyricsToEnglish(arLyrics.text);
  check('Yumain O Leila translates from Arabic to English', Boolean(arTr?.text), `lang=${arTr?.lang}`);
  if (arTr?.text) {
    const arScored = T.scoreSong(T.readSong(arTr.text), 'Yumain O Leila');
    check('Live on-device scoreSong(Yumain O Leila) produces real non-50 heartbreak reading', arScored.score !== 50 && arScored.score >= 30 && arScored.score <= 60, `score=${arScored.score}`);
  }
}

// Test D: True instrumental handling (no bogus 66 / "Permission to do nothing" on neutral/dark tracks)
const instNeutral = T.readOnDevice({ title: 'Track 04 (Instrumental)', artist: 'Studio Band' }, { text: '', instrumental: true });
check('Neutral instrumental does not say "Permission to do nothing" or score 66', instNeutral.auraScore === 55 && !/permission to do nothing/i.test(instNeutral.verdictLabel), `score=${instNeutral.auraScore}, label="${instNeutral.verdictLabel}"`);
const instDark = T.readOnDevice({ title: 'Dark Doom Metal (Instrumental)', artist: 'Void' }, { text: '', instrumental: true });
check('Dark instrumental scores lower (40)', instDark.auraScore === 40, `score=${instDark.auraScore}`);
const instCalm = T.readOnDevice({ title: 'Deep Sleep Ambient Piano', artist: 'Zen' }, { text: '', instrumental: true });
check('Calm ambient instrumental scores higher (68)', instCalm.auraScore === 68, `score=${instCalm.auraScore}`);

console.log('\n=== 3. Guardrail Math Unit Tests (calibrateScore) ===');
const gCurse = T.calibrateScore({ rawScore: 66, malice: 85, toxicity: 78, uplift: 5, wave: -10, aftermath: 15, flags: { cursed: true } });
check('Guardrail: cursed track with rogue rawScore=66 capped <= 15', gCurse <= 15, `got ${gCurse}`);
const gHype = T.calibrateScore({ rawScore: 7, malice: 18, toxicity: 76, uplift: 15, wave: 12, aftermath: 32, flags: { hype: true, cursed: false, suicidal: false, sadistic: false } });
check('Guardrail: non-cursed hype track with rogue rawScore=7 lifted >= 23', gHype >= 23 && gHype <= 34, `got ${gHype}`);
const gSpell = T.calibrateScore({ rawScore: 42, malice: 62, toxicity: 55, uplift: 15, wave: 0, aftermath: 28, flags: {} });
check('Guardrail: spell/hex song with rogue rawScore=42 capped <= 21', gSpell <= 21, `got ${gSpell}`);
const gSadistic = T.calibrateScore({ rawScore: 28, malice: 92, toxicity: 95, uplift: 0, wave: -18, aftermath: 5, flags: { sadistic: true } });
check('Guardrail: sadistic horror capped <= 10', gSadistic <= 10, `got ${gSadistic}`);

console.log('\n=== 4. Original-First Search & Preview Integrity Checks ===');
check('isOtherVersion flags Turkish (Rock Versiyon)', T.isOtherVersion('Allah Belanı Versin (Rock Versiyon)') === true);
check('isOtherVersion flags (Version 2)', T.isOtherVersion('Allah Belanı Versin (Version 2)') === true);
check('isOtherVersion flags (Synthwave Cover)', T.isOtherVersion('Bas Gaza (Synthwave Cover)') === true);
check('isOtherVersion flags Turkish (Canlı)', T.isOtherVersion('Allah Belanı Versin (Canlı)') === true);
check('isOtherVersion flags (Live JMC Festival 2023)', T.isOtherVersion('Yumain O Leila (Live JMC Festival 2023)') === true);
check('isOtherVersion keeps plain original false', T.isOtherVersion('Allah Belanı Versin') === false);
check('isOtherVersion keeps (Original Version) false', T.isOtherVersion('Allah Belanı Versin (Original Version)') === false);
check('isOtherVersion keeps (2013 Remaster) false', T.isOtherVersion('Hotel California (2013 Remaster)') === false);
check('isOtherVersion keeps "We Will Rock You" false', T.isOtherVersion('We Will Rock You') === false);
check('WANTS_VERSION does not trigger on "We Will Rock You"', T.WANTS_VERSION.test(T.plain('We Will Rock You')) === false);
check('WANTS_VERSION triggers on explicit "rock versiyon" query', T.WANTS_VERSION.test(T.plain('Allah Belani Versin rock versiyon')) === true);
check('linkKey separates original from (Rock Versiyon)', T.linkKey('Allah Belanı Versin', 'Ismail YK') !== T.linkKey('Allah Belanı Versin (Rock Versiyon)', 'İsmail YK'));
const rockOnly = [{ title: 'Allah Belanı Versin (Rock Versiyon)', artist: 'İsmail YK', album: 'Allah Belanı Versin (Rock Versiyon) - Single', previewUrl: 'https://example.com/metal.m4a', source: 'itunes' }];
check('bestMatch rejects (Rock Versiyon) preview for original track', T.bestMatch(rockOnly, { title: 'Allah Belanı Versin', artist: 'Ismail YK' }) === null);
const synthOnly = [{ title: 'Bas Gaza (Synthwave Cover)', artist: 'İsmail YK', album: 'Bas Gaza (Synthwave Cover) - Single', previewUrl: 'https://example.com/synth.m4a', source: 'itunes' }];
check('bestMatch rejects (Synthwave Cover) preview for original track', T.bestMatch(synthOnly, { title: 'Bas Gaza', artist: 'Ismail YK' }) === null);

console.log('\n=== 5. Unified More-Is-Good Meter Bar Checks ===');
const hiMeters = T.metersFor(98, [{ id: 'peace', w: 1 }, { id: 'gratitude', w: 1 }], 42);
const hiHtml = T.meterBars(hiMeters);
const hiLevels = T.METERS.map((m) => T.meterLevel(m, hiMeters[m.id]));
check('98/100 song has all 3 meter bars >= 90 and all green (data-e="high")', hiLevels.every((v) => v >= 90) && (hiHtml.match(/data-e="high"/g) || []).length === 3, `levels=${JSON.stringify(hiLevels)}`);

const joyMeters = T.metersFor(95, [{ id: 'joy', w: 1 }, { id: 'confidence', w: 1 }], 7);
const joyLevels = T.METERS.map((m) => T.meterLevel(m, joyMeters[m.id]));
check('95/100 upbeat joy song also has all 3 meter bars >= 88 and green', joyLevels.every((v) => v >= 88), `levels=${JSON.stringify(joyLevels)}`);

const loMeters = T.metersFor(4, [{ id: 'violence', w: 1 }, { id: 'dark', w: 1 }], 19);
const loHtml = T.meterBars(loMeters);
const loLevels = T.METERS.map((m) => T.meterLevel(m, loMeters[m.id]));
check('4/100 cursed/dark song has all 3 meter bars <= 12 and all red (data-e="low")', loLevels.every((v) => v <= 12) && (loHtml.match(/data-e="low"/g) || []).length === 3, `levels=${JSON.stringify(loLevels)}`);

const kvFatihaHtml = T.meterBars({ weight: 1, lift: 99, strain: 1 });
check('Live KV Al-Fatiha meters ({weight:1,lift:99,strain:1}) render at 99/99/99 green', (kvFatihaHtml.match(/--v:99/g) || []).length === 3 && (kvFatihaHtml.match(/data-e="high"/g) || []).length === 3);

const kvCurseHtml = T.meterBars({ weight: 90, lift: 5, strain: 85 });
check('Live KV Allah Belanı Versin meters ({weight:90,lift:5,strain:85}) render at 10/5/15 red', /--v:10/.test(kvCurseHtml) && /--v:5/.test(kvCurseHtml) && /--v:15/.test(kvCurseHtml) && (kvCurseHtml.match(/data-e="low"/g) || []).length === 3);

console.log('\n=== 6. Dark Energy & Full Lyric Receipts System Checks ===');

// 6A: All 6 taxonomy categories + EVERY receipt extracted (12 dark lines + 4 neutral lines -> ALL 12 returned, 0 neutral)
const twelveDarkLyrics = [
  'The morning sun is shining bright on the road',
  'Hail Satan, prince of darkness hear my call',
  'I drew a pentagram and poured blood on the altar',
  'Signed the dotted line for my soul at midnight',
  'She put a hex on you with voodoo and black magic',
  'Calling on Beelzebub and 666 on my forehead',
  'I met at the crossroads to seal my pact with the devil',
  'Walking down the avenue feeling the breeze',
  'Demons inside my body taking over my mind',
  'Upside down cross burning inside the church',
  'Conjuring evil spirits on a Ouija board tonight',
  'Hail Satan, prince of darkness hear my call',
  'We walk the left-hand path into the abyss',
  'Spitting on the cross and mocking God aloud',
  'Just another sunny afternoon in the city',
  'Everybody dancing under clear blue skies'
].join('\n');
const mentions = de => de.receipts.reduce((total, r) => total + r.count, 0);
const de12 = T.scanDarkEnergy(twelveDarkLyrics, 'Midnight Ritual');
check('Extracts ALL 12 verbatim dark lines (including repeated dark hook, NEVER capped at 3)', de12.detected === true && de12.receipts.length === 11 && mentions(de12) === 12, `count=${de12.receipts.length}, sev=${de12.severity}`);
check('Never returns neutral non-dark lines as receipts (No Full Lyrics rule)', !de12.receipts.some((r) => /morning sun|avenue|sunny afternoon|blue skies/i.test(r.lyric)));
check('Covers multiple taxonomy categories with severity=extreme', de12.severity === 'extreme' && new Set(de12.receipts.map((r) => r.category)).size >= 5, `cats=${[...new Set(de12.receipts.map((r) => r.category))].join(', ')}`);
const de12Reading = T.readOnDevice({ title: 'Midnight Ritual', artist: 'Test Artist' }, { text: twelveDarkLyrics, instrumental: false });
check('Overtly satanic/ritualistic track pushed into 1-10 (<= 10)', de12Reading.auraScore <= 10, `score=${de12Reading.auraScore}`);

// 6B: Direct demonic invitations require a high severity cap
const mildDarkLyrics = [
  'I wake up smiling every single day',
  'Sunshine and gratitude fill my heart with joy',
  'Celebrating peace and love with everyone I know',
  'Dancing in the light, feeling blessed and free',
  'Good vibes all around, lifting up my friends',
  'I invite the demons to my table tonight',
  'Then we laugh and chase our dreams together'
].join('\n');
const mildReading = T.readOnDevice({ title: 'Midnight Groove', artist: 'Pop Test' }, { text: mildDarkLyrics, instrumental: false });
check('Direct demonic invitation capped <= 15/100 despite upbeat lyrics', mildReading.darkEnergy?.detected === true && mildReading.darkEnergy.severity === 'high' && mildReading.auraScore <= 15, `score=${mildReading.auraScore}, sev=${mildReading.darkEnergy?.severity}`);

// 6C: REBUKE_OR_PROTECTION -> ZERO penalty, detected=false, rebukes populated, slight positive boost
const rebukeLyrics = [
  'I wake up grateful every morning ready to shine',
  'The devil my opp, can\'t pay me to stop',
  'I rebuke Satan and every demon in Jesus name',
  'I will never sell my soul for fame or gold',
  'We break every curse and walk in the light',
  'Peace and joy stay strong inside my heart'
].join('\n');
const rebukeReading = T.readOnDevice({ title: 'Protected Walk', artist: 'Faith Test' }, { text: rebukeLyrics, instrumental: false });
check('REBUKE_OR_PROTECTION sets detected=false, severity=none, receipts=0, rebukes>=3', rebukeReading.darkEnergy?.detected === false && rebukeReading.darkEnergy.severity === 'none' && rebukeReading.darkEnergy.receipts.length === 0 && rebukeReading.darkEnergy.rebukes.length >= 3, `rebukes=${rebukeReading.darkEnergy?.rebukes.length}`);
check('REBUKE_OR_PROTECTION song gets ZERO dark penalty and high positive score (>= 75)', rebukeReading.auraScore >= 75, `score=${rebukeReading.auraScore}`);

// 6D: CASUAL_IDIOM -> NO dark penalty, detected=false, receipts=0
const idiomLyrics = [
  'Speak of the devil, look who just walked in',
  'Hell yeah we made it, working like a demon in the gym',
  'We beat the hell out of the odds and stayed true',
  'Beast mode every morning, cross my heart and smile',
  'Feeling good as hell, celebrating life with friends'
].join('\n');
const idiomDe = T.scanDarkEnergy(idiomLyrics, 'Gym Anthem');
const idiomReading = T.readOnDevice({ title: 'Gym Anthem', artist: 'Idiom Test' }, { text: idiomLyrics, instrumental: false });
check('CASUAL_IDIOM triggers zero Dark Energy receipts (detected=false)', idiomDe.detected === false && idiomDe.receipts.length === 0, `receipts=${idiomDe.receipts.length}`);
check('CASUAL_IDIOM song has no dark penalty (>= 60)', idiomReading.auraScore >= 60, `score=${idiomReading.auraScore}`);

// 6E: verifyAndMergeDarkEnergy drops AI hallucinations & backfills missed dark lines while respecting AI rebukes
const merged = T.verifyAndMergeDarkEnergy({
  detected: true,
  severity: 'low',
  summary: 'Partial AI summary',
  receipts: [
    { lyric: 'Hail Satan, prince of darkness hear my call', category: 'Blasphemy', intent: 'DARK_ALIGNMENT', reason: 'Praises Satan.' },
    { lyric: 'Totally fake hallucinated line not in song', category: 'Blasphemy', intent: 'DARK_ALIGNMENT', reason: 'Fake.' }
  ],
  rebukes: []
}, twelveDarkLyrics, 'Midnight Ritual');
check('verifyAndMergeDarkEnergy drops hallucinated lines and backfills all 12 real receipts', merged.receipts.length === 11 && mentions(merged) === 12 && !merged.receipts.some((r) => /hallucinated/i.test(r.lyric)), `count=${merged.receipts.length}, sev=${merged.severity}`);

// 6F: UI renderer tests (darkEnergyCard)
const deCardHtml = T.darkEnergyCard(de12Reading);
check('UI renders "11 unique dark lines · 12 total mentions" + "Show all 11 receipts" expand button (>10)', deCardHtml.includes('11 unique dark lines · 12 total mentions') && deCardHtml.includes('Show all 11 receipts') && deCardHtml.includes('Extreme Severity'));
const rebukeCardHtml = T.darkEnergyCard(rebukeReading);
check('UI renders reassuring rebuke notice + expandable rebuked lines view', rebukeCardHtml.includes('Mentions darkness, but rebukes it — no penalty') && rebukeCardHtml.includes('<details') && rebukeCardHtml.includes('The devil my opp'));

console.log('\n=== 7. Sweet Blasphemy, Zero Evidence-Free Banner Invariant & Worker Parity ===');

// 7A: Live Sweet Blasphemy (Black Veil Brides) — must extract exact verbatim Blasphemy receipts, score <= 15, and NEVER say "devil, demons or dark magic"
const sbLyrics = await T.findLyrics('Sweet Blasphemy', 'Black Veil Brides', 9000);
check('Sweet Blasphemy fetches real lyrics', Boolean(sbLyrics.text && sbLyrics.text.length > 400), `len=${sbLyrics.text?.length || 0}`);
if (sbLyrics.text) {
  const sbReading = T.completeReading(T.readOnDevice({ title: 'Sweet Blasphemy', artist: 'Black Veil Brides' }, sbLyrics), { title: 'Sweet Blasphemy', artist: 'Black Veil Brides' });
  const sbDe = sbReading.darkEnergy;
  const sbCard = T.darkEnergyCard(sbReading);
  check('Sweet Blasphemy detects Blasphemy with exact verbatim receipts (2 unique lines, 6 mentions, ×5 chorus)', sbDe?.detected === true && sbDe.receipts.length === 2 && mentions(sbDe) === 6 && sbCard.includes('×5') && sbDe.receipts.every((r) => r.category === 'Blasphemy'), `count=${sbDe?.receipts?.length}, sev=${sbDe?.severity}`);
  check('Sweet Blasphemy quotes "This is our sweet blasphemy", "Silence the crooked holy", and excludes "We are the only glory"',
    sbDe.receipts.some((r) => /this is our sweet blasphemy/i.test(r.lyric))
    && sbDe.receipts.some((r) => /silence the crooked holy/i.test(r.lyric))
    && !sbDe.receipts.some((r) => /we are the only glory/i.test(r.lyric)));
  check('Sweet Blasphemy severity=high and score capped <= 15/100', sbDe.severity === 'high' && sbReading.auraScore <= 15, `score=${sbReading.auraScore}, sev=${sbDe.severity}`);
  check('Sweet Blasphemy NEVER falsely claims devil, demons, or dark magic anywhere',
    !/\b(?:devil|demons?|dark magic|satan|witchcraft)\b/i.test(`${sbReading.verdictLabel} ${sbReading.summary} ${sbDe.summary} ${(sbReading.negativeParts || []).join(' ')} ${sbCard}`));
  check('Sweet Blasphemy UI card renders exact receipt count and verbatim quotes', sbCard.includes(`2 unique dark lines · ${mentions(sbDe)} total mentions`) && sbCard.includes('This is our sweet blasphemy') && sbCard.includes('Silence the crooked holy'));
}

// 7B: Ironclad invariant — legacy/malformed API payload with themes:["dark"] & dark:"plays" but NO verified receipts MUST NEVER show a dark warning!
const phantomPayload = T.completeReading({
  auraScore: 77,
  verdictLabel: 'Defiant outcast anthem',
  summary: 'This song is a defiant anthem for outcasts finding strength together.',
  themes: ['freedom', 'confidence', 'dark'],
  dark: 'plays',
  meters: { weight: 20, lift: 82, strain: 22 }
}, { title: 'Clean Anthem', artist: 'Test Band' });
check('No evidence-free dark claims: completeReading strips dark & theme when receipts absent', !phantomPayload.dark && !phantomPayload.themes.includes('dark') && T.darkEnergyCard(phantomPayload) === '');

// 7C: Casual blasphemy idiom vs rebuke vs real blasphemy
const casualBlasphemy = T.scanDarkEnergy("Comparing him to Jordan is blasphemy\nThat's blasphemy man, we just playing ball", 'Court Talk');
check('Casual "That\'s blasphemy" idiom triggers 0 receipts', casualBlasphemy.detected === false && casualBlasphemy.receipts.length === 0);
const rebukeBlasphemy = T.scanDarkEnergy('No blasphemy in this house, I reject blasphemy\nWe stand in gratitude and peace', 'Clean House');
check('Rebuke "No blasphemy / reject blasphemy" triggers 0 dark penalty and records rebuke', rebukeBlasphemy.detected === false && rebukeBlasphemy.receipts.length === 0 && rebukeBlasphemy.rebukes.length >= 1);

// 7D: Curated toldData song WITHOUT lyrics yet (e.g., Burn by Juice WRLD or The Number of the Beast) never shows evidence-free dark banner
const burnCurated = T.findCurated('Burn', 'Juice WRLD');
if (burnCurated) {
  const burnNoLyrics = T.completeReading(T.readCurated({ title: 'Burn', artist: 'Juice WRLD' }, burnCurated, null), { title: 'Burn', artist: 'Juice WRLD' });
  check('Curated song without lyrics never emits phantom dark banner', !burnNoLyrics.dark && T.darkEnergyCard(burnNoLyrics) === '');
}

// 7E: server/worker.js parity + rogue LLM reconciliation test
const engineSource = fs.readFileSync(path.join(rootDir, 'server/darkEnergyScanner.js'), 'utf8').replace('export function createDarkEngine','function createDarkEngine');
check('Embedded scanner matches Worker module', html.includes(engineSource.replace(/^(?=.)/gm, '  ')));
const workerSrc = fs.readFileSync(path.join(rootDir, 'server/worker.js'), 'utf8')
  .replace("import { createDarkEngine } from './darkEnergyScanner.js';", () => engineSource)
  .replace(/import SCORES from '\.\/scores\.json';/, 'const SCORES = {};')
  .replace(/export default \{[\s\S]*$/, 'globalThis.__WORKER__ = { PROMPT, preScan, darkAuditInput, parseVerdicts, darkCap, EDITION, readSong, shape, scanDarkEnergy, verifyAndMergeDarkEnergy, normalizeDarkEnergy, calibrateScore };');
const workerCtx = { console, Math, Date, JSON, RegExp, Map, Set, Array, Object, Number, String, Boolean, URL, URLSearchParams, Response };
workerCtx.globalThis = workerCtx;
vm.createContext(workerCtx);
vm.runInContext(workerSrc, workerCtx);
const W = workerCtx.__WORKER__;
check('server/worker.js EDITION bumped to v9', W.EDITION === 'v9', `edition=${W.EDITION}`);
if (sbLyrics.text) {
  // Simulate the exact broken v3 LLM response (score 77, praising blasphemy, empty darkEnergy) against real Sweet Blasphemy lyrics
  const wReconciled = W.shape({
    score: 77,
    label: 'defiant outcast anthem',
    message: 'This song is a defiant anthem for the outcasts who find their own truth outside of organized religion. It turns the idea of blasphemy into a beautiful act of self-discovery.',
    dimensions: { malice: 10, toxicity: 15, uplift: 75, wave: 12, aftermath: 78 },
    flags: { cursed: false, suicidal: false, sadistic: false, hype: true },
    darkEnergy: { detected: false, severity: 'none', summary: '', receipts: [], rebukes: [] },
    lines: [],
    up: ['Outcast unity: Brings people together around self-belief.'],
    down: ['Rebellious tone: Rejects traditional authority loudly.'],
    after: 'You feel a surge of restless confidence.',
    often: 'Feeds rebellious self-reliance.',
    advice: 'Play it whenever you like.',
    weight: 18, lift: 84, strain: 22,
    themes: ['freedom', 'confidence', 'dark'],
    dark: 'plays'
  }, sbLyrics.text, { title: 'Sweet Blasphemy' });
  check('worker.js shape() counts all 6 Sweet Blasphemy mentions even if LLM missed them', wReconciled.darkEnergy?.detected === true && wReconciled.darkEnergy.receipts.length === 2 && mentions(wReconciled.darkEnergy) === 6, `count=${wReconciled.darkEnergy?.receipts?.length}`);
  check('worker.js shape() caps reconciled Sweet Blasphemy score <= 15 and reconciles summary/meters',
    wReconciled.auraScore <= 15 && wReconciled.deSchema === 5 && wReconciled.meters.lift <= 30 && wReconciled.meters.weight >= 68 && !/beautiful act/i.test(wReconciled.summary),
    `score=${wReconciled.auraScore}, meters=${JSON.stringify(wReconciled.meters)}`);
  check('worker.js shape() never says devil/demons/dark magic for Sweet Blasphemy',
    !/\b(?:devil|demons?|dark magic|satan|witchcraft)\b/i.test(`${wReconciled.verdictLabel} ${wReconciled.summary} ${wReconciled.darkEnergy.summary} ${wReconciled.darkAbout || ''}`));
}
const wClean = W.shape({
  score: 84,
  label: 'Uplifting morning energy',
  message: 'Bright, encouraging song about gratitude, fresh starts, and lifting up the people around you.',
  dimensions: { malice: 0, toxicity: 5, uplift: 86, wave: 14, aftermath: 88 },
  flags: { cursed: false, suicidal: false, sadistic: false, hype: false },
  darkEnergy: { detected: false, severity: 'none', summary: '', receipts: [], rebukes: [] },
  lines: [],
  up: ['Grateful outlook: Starts the day on warmth and peace.'],
  down: ['Light repetition: Keeps the message simple.'],
  after: 'Leaves you calm and hopeful.',
  often: 'Feeds optimism.',
  advice: 'Play it often.',
  weight: 12, lift: 88, strain: 10,
  themes: ['joy', 'gratitude', 'dark'],
  dark: 'plays'
}, 'Sunshine on my face every morning\nGrateful for my friends and family\nPeace and love all day long', { title: 'Morning Light' });
check('worker.js shape() strips rogue dark flag & theme when 0 receipts exist', !wClean.dark && !wClean.themes.includes('dark') && wClean.darkEnergy.detected === false);

const wCanon = W.normalizeDarkEnergy({
  detected: true,
  severity: 'high',
  summary: 'Strong dark spiritual alignment across 3 lyric receipts (Blasphemy & Anti-Sacred Mockery, Dark Energy).',
  receipts: [
    { lyric: 'This is our sweet blasphemy', category: 'Blasphemy & Anti-Sacred Mockery', intent: 'DARK_ALIGNMENT', reason: 'Embraces blasphemy.' },
    { lyric: 'Allah belanı versin', category: 'Dark Energy', intent: 'DARK_ALIGNMENT', reason: 'In English: "May God curse you." Calls a curse on an ex.' },
    { lyric: 'I wear the mark of the beast', category: 'Satanic & Demonic Entities', intent: 'DARK_ALIGNMENT', reason: 'Cites 666.' }
  ],
  rebukes: []
}, 'Mixed');
check('normalizeDarkEnergy canonicalizes verbose AI category pills and summary cleanly',
  wCanon.receipts[0].category === 'Blasphemy'
  && wCanon.receipts[1].category === 'Witchcraft / Spells'
  && wCanon.receipts[2].category === 'Satanic / 666'
  && wCanon.summary.includes('(Blasphemy, Witchcraft / Spells, Satanic / 666)')
  && !/Anti-Sacred Mockery|\(Dark Energy|,\s*Dark Energy\)/i.test(wCanon.summary),
  `cats=${wCanon.receipts.map((r) => r.category).join('|')} summary=${wCanon.summary}`);

// v8. Challenge every boundary with a plausible but unsupported model response.
const ordinary = [
  'Hail Mary, forgive me', 'Lord have mercy on me', 'Blood for blood', 'Bloodless vein',
  'We are the shadows', 'I am haunted by my past', 'Bleeding inside', 'I feel like a ghost',
  'I want to die', 'I am afraid of my own thoughts', 'I drown my pain in pills',
  'I fight my inner demons', 'My demons are depression and fear', 'Hell yeah',
  'Speak of the devil', "The devil my opp, can't pay me to stop",
  'Sometimes I go dancing with the devil after midnight', 'Its number is six hundred and sixty-six',
  'I would never worship Satan', "I don't hate God", 'They say I sold my soul to the devil',
  'I pray for those who hate God', 'I will not make a pact with the devil',
  'Do you worship Satan?', 'Forgive me for the times I cursed God', 'I have no pact with Satan',
  'I used to feel like I was possessed by a demon', 'I will never practice witchcraft',
  'No adoro a Satanás', 'لا أعبد الشيطان'
];
const bogus = { detected: true, severity: 'extreme', receipts: ordinary.map((lyric, i) =>
  ({ lyric, count: 30, category: ['Blasphemy', 'Ritual / Soul Pact', 'Possession / Underworld'][i % 3],
    intent: 'DARK_ALIGNMENT', reason: 'The speaker invokes demons and embraces occult rituals.' })) };
const sheet8 = ordinary.join('\n');
const directActs = ['I worship Satan', 'I summon demons', 'I cast a hex on you', 'We practice voodoo',
  'I sold my soul to the devil', 'I am possessed by a demon', 'I hate God', 'I reject God',
  'I wear the mark of the beast', 'I perform a satanic ritual', 'Adoro a Satanás', 'أعبد الشيطان'];
for (const [name, api] of [['client', T], ['worker', W]]) {
  const rejects = ordinary.filter(line => api.scanDarkEnergy(line, 'Satanic Ritual').detected);
  check(name + ' rejects prayer, revenge, pain, metaphor, denial and idiom even with a provocative title', !rejects.length, rejects.join(' | '));
  const missed = directActs.filter(line => !api.scanDarkEnergy(line).detected);
  check(name + ' keeps literal invocation, worship, pacts, possession, sacrilege and witchcraft', !missed.length, missed.join(' | '));
  for (const de of [api.normalizeDarkEnergy(bogus), api.verifyAndMergeDarkEnergy(bogus, sheet8)]) {
    check(name + ' rejects unsupported AI categories, counts and severity', !de.detected && !de.receipts.length && de.severity === 'none');
  }
  const mixed = api.verifyAndMergeDarkEnergy(bogus, sheet8 + '\nI worship Satan\nI worship Satan');
  check(name + ' retains only actual direct evidence and counts it from the source', mixed.receipts.length === 1 && mentions(mixed) === 2);
  check(name + ' applies no occult cap from a hallucinated flag', api.calibrateScore({ rawScore: 88, malice: 46, flags: { cursed: true }, darkEnergy: bogus })
    === api.calibrateScore({ rawScore: 88, malice: 46 }));
}
const badModel = { score: 6, message: 'These lyrics summon demons and endorse a soul pact as a response to pain.',
  themes: ['dark', 'anger', 'despair'], dimensions: { malice: 97, toxicity: 66, uplift: 8, wave: -6, aftermath: 24 },
  flags: { cursed: true }, darkEnergy: bogus };
const repaired = W.shape(badModel, sheet8);
check('Unsupported model claims cannot trigger an occult cap or survive in the ordinary breakdown',
  repaired.auraScore > 15 && repaired.auraScore < 50 && !repaired.flags.cursed && !repaired.dark && !repaired.darkAbout
  && !repaired.themes.includes('dark') && !/demon|soul pact/i.test(repaired.summary), String(repaired.auraScore));
const blind = W.shape({ ...badModel, darkEnergy: { detected: true, receipts: [{ lyric: directActs[0] }] } }, '', { fromKnowledge: true });
check('A model without a source sheet cannot issue a warning', !blind.darkEnergy.detected && !blind.dark);
check('Old unsupported receipts cannot produce a warning on render', !T.darkEnergyCard({ darkEnergy: bogus, dark: 'calls' }));
const king = { title: 'King For A Day', artist: 'Pierce The Veil' };
const kingReference = serverScores[T.songKey(king.title, king.artist)];
const kingWords = await T.findLyrics(king.title, king.artist, 9000).catch(() => ({}));
const kingText = kingWords.text || sheet8;
const kingDetail = W.shape(badModel, kingText, { ...king, reference: kingReference });
check('King For A Day has no occult warning and agrees with the catalog badge',
  !kingDetail.darkEnergy.detected && !T.scanDarkEnergy(kingText, king.title).detected
  && kingDetail.auraScore === T.knownScore(king.title, king.artist)?.score && kingDetail.auraScore === 23,
  (kingWords.text ? 'live sheet' : 'adversarial fixture') + ', score=' + kingDetail.auraScore);

const apple = T.fromItunes({ artworkUrl100: 'https://is1-ssl.mzstatic.com/cover/100x100bb.jpg' });
const dzArt = 'https://cdn-images.dzcdn.net/images/cover/item/250x250-000000-80-0-0.jpg';
const dz = T.fromDeezer({ album: { cover_medium: dzArt, cover: 'http://api.deezer.com/album/1/image' } });
const spArt = 'https://i.scdn.co/image/album';
check('iTunes retains its original and Deezer gets no invented size', apple.artwork.endsWith('/100x100bb.jpg') &&
  T.artAt(apple.artwork, 400).endsWith('/600x600bb.jpg') && T.artAt(dz.artwork, 120) === dzArt && dz.artworkAlternates[0].startsWith('https:'));
check('Spotify and YouTube metadata map to ordinary cover URLs', T.coverSources({ album: { images: [{ url: spArt }] } })[0] === spArt &&
  T.coverSources({ thumbnail_url: spArt })[0] === spArt && T.coverSources({ youtubeId: 'icXUkIfZxyg' })[0].endsWith('/hqdefault.jpg'));
const coverHtml = T.displayArt({ ...king, ...T.coverFields(apple, dz) }, 400);
check('Image fallbacks preserve original and alternate covers without CORS or generated artwork', coverHtml.includes(apple.artwork)
  && coverHtml.includes(dzArt) && !/crossorigin|background:url/i.test(coverHtml) && coverHtml.includes('referrerpolicy="no-referrer"') && coverHtml.includes('loading="lazy"'));

const translatedOnly = T.scoreSong(T.readSong('I worship Satan'), 'Metaphor', 'Blood for blood');
check('An inaccurate translation cannot introduce spiritual severity', !translatedOnly.darkEnergy.detected && translatedOnly.darkEnergy.severity === 'none');
const orig = 'Allah belanı versin';
const localized = T.mapTranslatedDarkEnergy(T.scanDarkEnergy(orig), { pairs: [{ orig, en: 'May God curse you' }] });
check('Translation annotates the exact verified source lyric', localized.receipts[0]?.lyric === orig && localized.receipts[0].reason.includes('May God curse you'));
const testTrack = { title: 'Badge lifecycle', artist: 'Test artist' };
for (const auraScore of [28, 61]) {
  T.keepReading(testTrack, T.completeReading({ auraScore, darkEnergy: { detected: false, receipts: [] } }, testTrack), true);
  check('Badge reads latest final detail score of ' + auraScore, T.knownScore(testTrack.title, testTrack.artist).score === auraScore);
}
check('Client, Worker and Cloud Run all contain the strict prompt rules', [html, workerSrc, fs.readFileSync(path.join(rootDir, 'server/cloudrun.mjs'), 'utf8')].every(source =>
  ['NEVER flag prayers', 'NEVER flag everyday violent/revenge idioms', 'NEVER flag depression, suicide',
    'NEVER flag dramatic emo/metal/hip-hop metaphors', 'at ZERO dark penalty', 'HIGH-CONFIDENCE RULE: When in doubt'].every(rule => source.includes(rule))));
check('Hero primary is Preview and secondary platform link precedes Save',
  /class="hero-acts">\s*<button class="btn btn-light press hero-preview"[^>]*data-act="preview"[^]*?\$\{heroPlay\(r\)\}\s*<button [^>]*data-act="save"/.test(html));

// Legacy cards and new grouped payloads can coexist in restored libraries.
const legacyItems = [
  { lyric: 'This is our sweet blasphemy', reason: 'Explicitly embraces and celebrates blasphemy as defiance against the sacred.' },
  { lyric: 'Silence the crooked holy', category: 'Blasphemy' },
  { lyric: 'We are the only glory', category: 'Blasphemy' },
  { lyric: '  “THIS   IS OUR SWEET BLASPHEMY!”  ', count: '2', category: 'Blasphemy' },
  { lyric: "'This is our sweet blasphemy';", count: 2 }
];
const legacyCard = T.darkEnergyCard({ darkEnergy: { detected: true, severity: 'high', receipts: legacyItems } });
check('Legacy cards group before numbering and sum existing counts without changing source data',
  legacyCard.includes('2 unique dark lines · 6 total mentions') &&
  (legacyCard.match(/class="de-receipt"/g) || []).length === 2 &&
  (legacyCard.match(/×5/g) || []).length === 1 && !legacyCard.includes('×1') &&
  legacyCard.includes('#2') && !legacyCard.includes('#3') && !legacyItems[0].count);
check('Legacy reasons are distinct and exclude stock blasphemy prose',
  !legacyCard.includes('Explicitly embraces') &&
  new Set([...legacyCard.matchAll(/class="de-reason">([^<]+)/g)].map(m => m[1])).size === 2);
const sourceHook = Array(5).fill(legacyItems[0].lyric).join('\n');
for (const [name, engine] of [['client', T], ['worker', W]]) {
  const verified = engine.verifyAndMergeDarkEnergy({
    receipts: [{ ...legacyItems[0], count: 91 }, legacyItems[0], { lyric: 'Never in this source', count: 7 }]
  }, sourceHook);
  check(name + ' counts from the sheet instead of multiplying AI and scanner counts',
    verified.receipts.length === 1 && verified.receipts[0].count === 5 && verified.severity === 'high');
  const repeated = engine.scanDarkEnergy(Array(54).fill('Hail Satan, prince of darkness hear my call').join('\n'));
  const ungrouped = { ...repeated, receipts: Array(54).fill({ ...repeated.receipts[0], count: 1 }) };
  check(name + ' preserves repeats past 50 and identical severity caps',
    repeated.receipts.length === 1 && repeated.receipts[0].count === 54 && repeated.severity === 'extreme' &&
    engine.calibrateScore({ rawScore: 88, darkEnergy: repeated }) === engine.calibrateScore({ rawScore: 88, darkEnergy: ungrouped }));
}

// A fresh read must bypass both KV and the isolate cache, then replace the cached reading.
workerCtx.sheetFixture = sourceHook;
vm.runInContext('findLyrics = async () => ({text:globalThis.sheetFixture, lyricsStatus:globalThis.sheetFixture ? "full" : "missing"});', workerCtx);
let calls = 0;
const kv = new Map();
const mockEnv = {
  AI: { run: async () => {
    calls++;
    return { score: 85, message: 'The chorus brings a group of outsiders together through defiance.', darkEnergy: { receipts: [] } };
  } },
  READINGS: { get: async key => kv.get(key), put: async (key, data) => kv.set(key, JSON.parse(data)) }
};
const testRead = async (fresh, env) => {
  const req = { json: async () => ({ title: 'Sample chorus', artist: 'Test', fresh }) };
  const response = await W.readSong(req, env, { waitUntil: noop }, {});
  return response.json();
};
await testRead(false, mockEnv);
await testRead(false, mockEnv);
await testRead(false, { AI: mockEnv.AI });
const refreshed = await testRead(true, mockEnv);
await testRead(false, mockEnv);
check('Worker v9 refresh bypasses cached scans, then shares the updated result',
  calls === 2 && kv.size === 1 && [...kv.keys()][0].startsWith('v9:') &&
  refreshed.deSchema === 5 && refreshed.darkEnergy?.receipts[0]?.count === 5);

// Exercise the deployed request construction, parser, scoring and renderer.
// The model stub intentionally misses evidence, fabricates a count and
// tries to promote non-spiritual lines. No live AI key is required.
console.log('\n=== 9. Hybrid scanner acceptance tests ===');
const taunt = 'Where is your fucking god?';
const spellBars = ['You got me bewitched', 'under your spell'];
const selfWorth = 'We are the only glory';
const prayerBars = ['Hail Mary, forgive me', 'Blood for blood', "Red for the drink that's mixed with suicide"];
const protective = "The devil my opp, can't pay me to stop";
const wrong = 'The group looks to each other for self-worth.';
const unverified = "Full lyrics couldn't be verified for this track — Dark Energy scan may be incomplete.";
const hybridCases = [
  ['Unanswered', [taunt], (de, r) => de.detected && ['high','extreme'].includes(de.severity) &&
    de.receipts.some(v => v.lyric === taunt && v.category === 'Blasphemy') && r.auraScore <= 15 &&
    r.lyricExamples.some(q => q.line === taunt)],
  ['Bewitched', spellBars, (de, r) => de.detected && de.severity === 'medium' && r.auraScore <= 35 &&
    spellBars.every(lyric => de.receipts.some(v => v.lyric === lyric && v.category === 'Witchcraft / Spells'))],
  ['Sweet Blasphemy', [...Array(5).fill(legacyItems[0].lyric), selfWorth], (de, r) =>
    de.detected && de.receipts.length === 1 && de.receipts[0].category === 'Blasphemy' &&
    de.receipts[0].count === 5 && de.receipts[0].lyric === legacyItems[0].lyric &&
    !T.darkEnergyCard(r).includes(selfWorth) && T.darkEnergyCard(r).includes('×5') && r.auraScore <= 15],
  ['King For A Day', prayerBars, de => !de.detected && de.severity === 'none' && !de.receipts.length],
  ['Praise God', [protective], de => !de.detected && !de.receipts.length && de.rebukes.some(r => r.lyric === protective)
    && T.calibrateScore({rawScore:75, darkEnergy:de}) >= T.calibrateScore({rawScore:75})],
  ['Missing lyrics', [], (de, r) => r.lyricsStatus === 'missing' && !de.detected && T.saidPart(r).includes(unverified)]
];
for (const [title, bars, verify] of hybridCases) {
  const words = bars.join('\n');
  workerCtx.sheetFixture = words;
  let payloadOK = false;
  const ai = { run: async (_, {messages}) => {
    const prompt = messages[0].content;
    const scan = T.preScan(words, title);
    payloadOK = prompt.includes(T.verifierPrompt.replace(/^  /gm, '')) && prompt.includes('NOT_DARK_ENERGY')
      && (!words || messages[1].content.includes(T.darkAuditInput(scan)));
    const verdicts = scan.preScanCandidates.map(c => ({id:c.id, count:99,
      intent: c.lyric === protective ? 'REBUKE_OR_PROTECTION' : 'NOT_DARK_ENERGY',
      reason: c.lyric === protective ? 'The speaker rejects the devil as an opponent.' : wrong }));
    const sweep = [selfWorth, ...prayerBars, 'I worship Satan'].map(lyric =>
      ({lyric, intent:'DARK_ALIGNMENT', category:'Blasphemy', reason:wrong}));
    return { known:true, score:92, message:'This song brings a group of people together to discuss their emotions.',
      lines: [{line:taunt,side:'down',why:'This is a profane taunt aimed at God.'}],
      darkEnergy:{verdicts, sweep, receipts:[{lyric:legacyItems[0].lyric,count:99,reason:wrong}]} };
  } };
  const response = await W.readSong({json:async()=>({ title, artist:'Test',fresh:true })}, {AI:ai}, {waitUntil:noop}, {});
  const out = await response.json();
  const displayed = T.completeReading(out, {title,artist:'Test'});
  const local = T.scanDarkEnergy(words, title);
  const ok = payloadOK && response.status === 200 && verify(out.darkEnergy, out) && verify(displayed.darkEnergy, displayed)
    && JSON.stringify(local.receipts.map(v=>[v.lyric,v.count])) === JSON.stringify(out.darkEnergy.receipts.map(v=>[v.lyric,v.count]));
  check('HYBRID ' + title, ok, 'status=' + out.lyricsStatus + ', severity=' + out.darkEnergy?.severity + ', unique=' + out.darkEnergy?.receipts.length + ', mentions=' + mentions(out.darkEnergy));
}
const longSheet = 'A neutral verse\n'.repeat(900) + 'Before\nUnder your spell!\nAfter\n“UNDER  YOUR SPELL”';
const longScan = T.preScan(longSheet,'Bewitched');
const longCandidate = longScan.preScanCandidates.find(v => v.source === 'lyrics');
check('Full sheet past 12k, title isolated, both contexts and exact counts', longCandidate.exactCount === 2
  && longCandidate.contexts.length === 2 && longCandidate.contexts[0].previous === 'Before' && longCandidate.contexts[0].next === 'After'
  && longScan.preScanCandidates[0].source === 'title' && longScan.preScanCandidates[0].exactCount === 0 &&
  JSON.parse(T.darkAuditInput(longScan)).lyrics === longSheet && !T.scanDarkEnergy('', 'Bewitched').detected);
check('Low spell severity has a 55 ceiling', T.calibrateScore({rawScore:100, uplift:99, darkEnergy:T.scanDarkEnergy(spellBars[0])}) === 55);
check('Partial notice and verified-sheet visibility', T.coverageNotice({lyricsStatus:'partial'}).includes(unverified) &&
  !T.coverageNotice({lyricsStatus:'full'}) && T.coverage(longSheet, false) === 'partial');
const codedBar = 'My soul was the price';
const note = {lyric:codedBar, intent:'DARK_ALIGNMENT', category:'Ritual / Soul Pact', reason:'Exchanging a soul for power makes this a spiritual pact.'};
const codedReview = T.verifyAndMergeDarkEnergy({sweep:[note]},codedBar);
check('Coded sweep only admits source-backed explanations', codedReview.detected && codedReview.receipts[0].lyric === codedBar &&
  !T.verifyAndMergeDarkEnergy({sweep:[note]},'I feel afraid').detected &&
  !T.verifyAndMergeDarkEnergy({sweep:[{...note,reason:wrong}]},codedBar).detected);
const dismissals = T.preScan('Hail Satan\nThe devil my opp\nBlood ritual');
const verdicts = dismissals.preScanCandidates.map(({id}) => ({id,intent:'CASUAL_IDIOM',reason:'An ordinary idiom.'}));
check('Omissions and ungrounded dismissals cannot erase direct evidence', T.parseVerdicts({verdicts},dismissals).size === 3 &&
  T.verifyAndMergeDarkEnergy({verdicts},dismissals.lyrics).receipts.length === 2);

console.log(`\nSUMMARY: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
