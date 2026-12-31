// Mandatory 7-Test Verification Gate for ACEWAVE v10 Hybrid Dark Energy & Rich Lyrics Engine.
// Exercises the real darkEnergyScanner.js, server/worker.js, server/cloudrun.mjs, and index.html pipeline.
// Run with: node server/verify-7tests.mjs
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
const engineSource = fs.readFileSync(path.join(rootDir, 'server/darkEnergyScanner.js'), 'utf8')
  .replace('export function createDarkEngine', 'function createDarkEngine');
const workerRaw = fs.readFileSync(path.join(rootDir, 'server/worker.js'), 'utf8');
const cloudRunRaw = fs.readFileSync(path.join(rootDir, 'server/cloudrun.mjs'), 'utf8');

// 1. Load real client engine from index.html (identical to Cloud Run loadEngine())
const mindJson = html.match(/<script type="application\/json" id="mindData">([\s\S]*?)<\/script>/)[1];
const toldJson = html.match(/<script type="application\/json" id="toldData">([\s\S]*?)<\/script>/)[1];
const mainScript = html.match(/<script>([\s\S]*?)<\/script>/g)
  .sort((a, b) => b.length - a.length)[0]
  .replace(/^<script>|<\/script>$/g, '');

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
const clientCtx = {
  console, Math, Date, JSON, RegExp, Map, Set, WeakMap, Array, Object, Number, String, Boolean, Promise, URL, URLSearchParams, AbortController, performance,
  setTimeout, clearTimeout, setInterval: () => 0, clearInterval: noop, requestAnimationFrame: noop, fetch,
  navigator: { onLine: true, userAgent: 'verify-7tests' },
  location: { protocol: 'https:', hostname: 'acewave.cloud.run', href: 'https://acewave.cloud.run/', hash: '', search: '' },
  history: { replaceState: noop, pushState: noop },
  localStorage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)), removeItem: (k) => storage.delete(k) },
  matchMedia: () => ({ matches: false, addEventListener: noop }),
  document: {
    documentElement: elStub(), body: elStub(), hidden: false,
    getElementById: (id) => ({ mindData: mindJson, toldData: toldJson }[id] ? { textContent: { mindData: mindJson, toldData: toldJson }[id] } : elStub()),
    querySelector: () => elStub(), querySelectorAll: () => [],
    createElement: () => elStub(), addEventListener: noop
  },
  addEventListener: noop, removeEventListener: noop,
  ResizeObserver: class { observe() {} disconnect() {} },
  IntersectionObserver: class { observe() {} disconnect() {} }
};
clientCtx.window = clientCtx;
clientCtx.self = clientCtx;
clientCtx.top = clientCtx;
vm.createContext(clientCtx);
vm.runInContext(
  mainScript.replace(
    /if \(hot\?\.ready\) hot\.ready\(start\); else start\(hot\?\.data \?\? \{\}\);/,
    'window.__C__ = { KEYS, coverage, coverageNotice, preScan, scanDarkEnergy, normalizeDarkEnergy, verifyAndMergeDarkEnergy, reconcileLyricExamples, calibrateScore, findCurated, readCurated, readOnDevice, completeReading, findLyrics, darkEnergyCard, saidPart, receiptKey, totalMentions };'
  ),
  clientCtx
);
const C = clientCtx.__C__;

// 2. Load real Cloudflare Worker engine from server/worker.js
const workerSrc = workerRaw
  .replace("import { createDarkEngine } from './darkEnergyScanner.js';", () => engineSource)
  .replace(/import SCORES from '\.\/scores\.json';/, `const SCORES = ${fs.readFileSync(path.join(rootDir, 'server/scores.json'), 'utf8')};`)
  .replace(/export default \{[\s\S]*$/, 'globalThis.__W__ = { EDITION, PROMPT, GEMINI_SAFETY, preScan, scanDarkEnergy, verifyAndMergeDarkEnergy, normalizeDarkEnergy, reconcileLyricExamples, buildDeterministicFallback, shape, readSong, extractGeniusLyrics };');
const workerCtx = { console, Math, Date, JSON, RegExp, Map, Set, Array, Object, Number, String, Boolean, URL, URLSearchParams, Response, AbortSignal };
workerCtx.globalThis = workerCtx;
vm.createContext(workerCtx);
vm.runInContext(workerSrc, workerCtx);
const W = workerCtx.__W__;

let passed = 0;
let failed = 0;
function assert(label, cond, detail = '') {
  if (cond) {
    passed += 1;
    console.log(`  PASS  ${label}${detail ? ` — ${detail}` : ''}`);
  } else {
    failed += 1;
    console.error(`  FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

async function getLyrics(title, artist, fallbackText) {
  try {
    const res = await C.findLyrics(title, artist, 9000);
    if (res?.text && res.text.length > 120) return res.text;
  } catch { /* use fixture below */ }
  return fallbackText;
}

const mentions = (de) => (de?.receipts || []).reduce((s, r) => s + (r.count || 1), 0);

console.log('\n======================================================================');
console.log('ACEWAVE v10 MANDATORY 7-TEST VERIFICATION GATE');
console.log('======================================================================');

// ----------------------------------------------------------------------
// TEST 1: "Dance with the Devil" (Immortal Technique) + Simulated LLM Safety-Block Fallback
// ----------------------------------------------------------------------
console.log('\n[TEST 1] Dance with the Devil (Immortal Technique) + LLM Safety-Block Fallback');
const dwtdLyrics = await getLyrics('Dance with the Devil', 'Immortal Technique', [
  'Once upon a time not long ago',
  'When people wore pajamas and lived life slow',
  'Dancing with the devil, smoked until his eyes would bleed',
  "But then again there's always the wicked that knew in advance",
  'Dance forever with the devil on a cold cell block',
  'Devils used to be gods, angels that fell from the top',
  'Dance forever with the devil on a cold cell block',
  'Devils used to be gods, angels that fell from the top',
  "But only the devil responded, 'cause God wasn't there",
  'And so he jumped off the roof and died with no soul',
  'And now the devil follows me everywhere that I go',
  'The devil grows inside the hearts of the selfish and wicked',
  'So when the devil wants to dance with you, you better say never',
  'Because the dance with the devil might last you forever',
  "Well, it's not, you didn't count on a fallen angel gettin' back"
].join('\n'));

const dwtdCurated = C.findCurated('Dance with the Devil', 'Immortal Technique');
const dwtdClient = C.completeReading(C.readCurated({ title: 'Dance with the Devil', artist: 'Immortal Technique' }, dwtdCurated, { text: dwtdLyrics, instrumental: false }), { title: 'Dance with the Devil', artist: 'Immortal Technique' });
const dwtdCard = C.darkEnergyCard(dwtdClient);
const dwtdSaid = C.saidPart(dwtdClient);

assert('T1.1 Client/Vault detects dark energy (NEVER 0) with high/extreme severity',
  dwtdClient.darkEnergy?.detected === true && ['high', 'extreme'].includes(dwtdClient.darkEnergy.severity),
  `detected=${dwtdClient.darkEnergy?.detected}, sev=${dwtdClient.darkEnergy?.severity}`);
assert('T1.2 Extracts >= 8 unique devil/soul/dark-spirit receipts across full lyrics',
  dwtdClient.darkEnergy.receipts.length >= 8,
  `unique=${dwtdClient.darkEnergy.receipts.length}, totalMentions=${mentions(dwtdClient.darkEnergy)}, lyricsLen=${dwtdLyrics.length}`);
assert('T1.3 Populates "From the lyrics" with 4-8 distinct non-redundant quotes',
  dwtdClient.lyricExamples.length >= 4 && dwtdClient.lyricExamples.length <= 8
  && new Set(dwtdClient.lyricExamples.map(q => C.receiptKey(q.line))).size === dwtdClient.lyricExamples.length,
  `quotes=${dwtdClient.lyricExamples.length}`);
assert('T1.4 UI renders Dark Energy Receipts card + From the lyrics section cleanly',
  dwtdCard.includes('Dark Energy Receipts') && dwtdSaid.includes('From the lyrics'));

// Simulate LLM safety-block / provider error on Worker readSong()
workerCtx.sheetFixture = dwtdLyrics;
vm.runInContext('findLyrics = async () => ({ text: globalThis.sheetFixture, lyricsStatus: "full" });', workerCtx);
const blockedEnv = {
  AI: { run: async () => { throw new Error('SAFETY_BLOCKED: Content blocked by safety filters'); } }
};
const blockedRes = await W.readSong(
  { json: async () => ({ title: 'Dance with the Devil', artist: 'Immortal Technique', fresh: true }) },
  blockedEnv,
  { waitUntil: noop },
  {}
);
const blockedJson = await blockedRes.json();
assert('T1.5 Simulated LLM safety-block fallback STILL returns 200 with >= 8 deterministic receipts (NEVER 0)',
  blockedRes.status === 200 && blockedJson.darkEnergy?.detected === true && blockedJson.darkEnergy.receipts.length >= 8 && blockedJson.lyricExamples.length >= 4 && blockedJson.auraScore <= 10,
  `status=${blockedRes.status}, unique=${blockedJson.darkEnergy?.receipts?.length}, mentions=${mentions(blockedJson.darkEnergy)}, quotes=${blockedJson.lyricExamples?.length}, score=${blockedJson.auraScore}`);

// ----------------------------------------------------------------------
// TEST 2: "Unanswered" (Suicide Silence) — Full Blasphemy Recall + Rich 4+ Quotes (NOT 1 duplicate!)
// ----------------------------------------------------------------------
console.log('\n[TEST 2] Unanswered (Suicide Silence) — Full Blasphemy + Anti-Redundancy 4+ Quotes');
const unLyrics = await getLyrics('Unanswered', 'Suicide Silence', [
  'How much must I curse your name',
  'And put your beliefs to shame',
  'Before you prove yourself',
  'And end this life?',
  "And I'll say a fucking prayer",
  "Because I know it won't be answered",
  'Where is your god?',
  'Where is your god?',
  'Where is your fucking god?',
  'I pray for the day',
  'I pray for the day',
  'That you end this life',
  'I want the hand of god',
  'To come and strike me down',
  'I want the hand of god',
  'To come and strike me down',
  'Where is your god?',
  'Where is your god?',
  'Where is your fucking god?',
  'For all the prayers that go unanswered',
  'For all the prayers that go unanswered',
  'Why do you think that is?',
  'For the families that waste their time',
  'Open your eyes',
  'And all your prayers will go unanswered',
  'Open your fucking eyes'
].join('\n'));

// Simulate a lazy/broken LLM that ONLY returns 1 quote ("Where is your fucking god?") and misses most receipts!
workerCtx.sheetFixture = unLyrics;
const lazyAiEnv = {
  AI: {
    run: async () => ({
      score: 12,
      label: 'Anti-sacred rage',
      message: 'A brutal deathcore track challenging religious faith with intense anger and despair.',
      dimensions: { malice: 85, toxicity: 90, uplift: 0, wave: -18, aftermath: 10 },
      flags: { cursed: true, suicidal: true, sadistic: false, hype: false },
      darkEnergy: {
        verdicts: [],
        sweep: [{ lyric: 'Where is your fucking god?', intent: 'DARK_ALIGNMENT', category: 'Blasphemy', reason: 'Mocks God with profanity.' }]
      },
      lines: [
        { line: 'Where is your fucking god?', side: 'down', why: 'Challenges believers aggressively.' }
      ],
      up: [],
      down: ['Explicit blasphemy: Attacks faith directly across the track.'],
      after: 'Leaves heavy tension and despair.',
      often: 'Feeds bitter cynicism.',
      advice: 'Best avoided.',
      weight: 94, lift: 4, strain: 92,
      themes: ['dark', 'anger', 'despair'],
      dark: 'calls'
    })
  }
};
const unRes = await W.readSong(
  { json: async () => ({ title: 'Unanswered', artist: 'Suicide Silence', fresh: true }) },
  lazyAiEnv,
  { waitUntil: noop },
  {}
);
const unJson = await unRes.json();
const unComplete = C.completeReading(unJson, { title: 'Unanswered', artist: 'Suicide Silence' });
const unCard = C.darkEnergyCard(unComplete);
const unReceiptKeys = new Set(unComplete.darkEnergy.receipts.map(r => C.receiptKey(r.lyric)));
const unNonReceiptQuotes = unComplete.lyricExamples.filter(q => !unReceiptKeys.has(C.receiptKey(q.line)));

assert('T2.1 Detects dark energy with high/extreme severity and catches ALL blasphemy lines (not just 1-2)',
  unComplete.darkEnergy?.detected === true && ['high', 'extreme'].includes(unComplete.darkEnergy.severity) && unComplete.darkEnergy.receipts.length >= 6,
  `unique=${unComplete.darkEnergy.receipts.length}, mentions=${mentions(unComplete.darkEnergy)}, sev=${unComplete.darkEnergy.severity}`);
assert('T2.2 Catches "Where is your god?" (×4) AND "Where is your fucking god?" (×2) with accurate counts',
  unComplete.darkEnergy.receipts.some(r => /where is your god\?/i.test(r.lyric) && r.count === 4)
  && unComplete.darkEnergy.receipts.some(r => /where is your fucking god\?/i.test(r.lyric) && r.count === 2)
  && unCard.includes('×4') && unCard.includes('×2'),
  unComplete.darkEnergy.receipts.filter(r => /where is your/i.test(r.lyric)).map(r => `${r.lyric}(x${r.count})`).join(', '));
assert('T2.3 Populates "From the lyrics" with 4+ distinct quotes (NOT 1 duplicated card) and >= 3 non-receipt lines',
  unComplete.lyricExamples.length >= 4 && unNonReceiptQuotes.length >= 3,
  `totalQuotes=${unComplete.lyricExamples.length}, nonReceiptQuotes=${unNonReceiptQuotes.length}`);
assert('T2.4 Score capped <= 15', unComplete.auraScore <= 15, `score=${unComplete.auraScore}`);

// ----------------------------------------------------------------------
// TEST 3: "Bewitched" — Witchcraft / Spells receipts
// ----------------------------------------------------------------------
console.log('\n[TEST 3] Bewitched — Witchcraft / Spells Receipts');
const bewitchedSynthetic = [
  'The evening glow felt soft and warm tonight',
  'You got me bewitched from the moment we spoke',
  'We walked down the quiet avenue hand in hand',
  'I am completely under your spell every night',
  'The streetlights shimmered across the rain',
  'Holding onto the memory of your smile'
].join('\n');
const bwDe = C.scanDarkEnergy(bewitchedSynthetic, 'Bewitched');
const bwReading = C.completeReading(C.readOnDevice({ title: 'Bewitched', artist: 'Test' }, { text: bewitchedSynthetic, instrumental: false }), { title: 'Bewitched', artist: 'Test' });
const bwLaufeyLyrics = await getLyrics('Bewitched', 'Laufey', bewitchedSynthetic);
const bwLaufeyDe = C.scanDarkEnergy(bwLaufeyLyrics, 'Bewitched');

assert('T3.1 Detects Witchcraft / Spells for "bewitched" and "under your spell"',
  bwDe.detected === true
  && bwDe.receipts.some(r => /bewitched/i.test(r.lyric) && r.category === 'Witchcraft / Spells')
  && bwDe.receipts.some(r => /under your spell/i.test(r.lyric) && r.category === 'Witchcraft / Spells'),
  `unique=${bwDe.receipts.length}, sev=${bwDe.severity}`);
assert('T3.2 Live Laufey "Bewitched" detects Witchcraft / Spells with medium severity and score <= 35',
  bwLaufeyDe.detected === true && bwLaufeyDe.severity === 'medium' && bwReading.auraScore <= 35,
  `laufeyUnique=${bwLaufeyDe.receipts.length}, laufeyMentions=${mentions(bwLaufeyDe)}, score=${bwReading.auraScore}`);
assert('T3.3 Populates 4+ distinct "From the lyrics" quotes', bwReading.lyricExamples.length >= 4, `quotes=${bwReading.lyricExamples.length}`);

// ----------------------------------------------------------------------
// TEST 4: "Sweet Blasphemy" — Grouped ×5 + NO false positive on "We are the only glory"
// ----------------------------------------------------------------------
console.log('\n[TEST 4] Sweet Blasphemy — Grouped ×5 + Excludes "We are the only glory"');
const sbLyrics = await getLyrics('Sweet Blasphemy', 'Black Veil Brides', [
  'You told the greatest stories, of love and bleeding crowns',
  'When darkness is all you see',
  'Silence the crooked holy, unchain the tied and bound',
  'We are the only glory',
  'This is our sweet blasphemy',
  'This is our sweet blasphemy',
  'This is our sweet blasphemy',
  'This is our sweet blasphemy',
  'This is our sweet blasphemy',
  'Unite the lonely mourning, a simple servant now'
].join('\n'));
const sbReading = C.completeReading(C.readOnDevice({ title: 'Sweet Blasphemy', artist: 'Black Veil Brides' }, { text: sbLyrics, instrumental: false }), { title: 'Sweet Blasphemy', artist: 'Black Veil Brides' });
const sbCard = C.darkEnergyCard(sbReading);

assert('T4.1 Groups "This is our sweet blasphemy" into 1 card with ×5 and excludes "We are the only glory"',
  sbReading.darkEnergy.detected === true
  && sbReading.darkEnergy.receipts.filter(r => /sweet blasphemy/i.test(r.lyric)).length === 1
  && sbReading.darkEnergy.receipts.find(r => /sweet blasphemy/i.test(r.lyric))?.count === 5
  && sbCard.includes('×5')
  && !sbReading.darkEnergy.receipts.some(r => /we are the only glory/i.test(r.lyric)),
  `unique=${sbReading.darkEnergy.receipts.length}, mentions=${mentions(sbReading.darkEnergy)}, score=${sbReading.auraScore}`);
assert('T4.2 Populates 4+ distinct "From the lyrics" quotes', sbReading.lyricExamples.length >= 4, `quotes=${sbReading.lyricExamples.length}`);

// ----------------------------------------------------------------------
// TEST 5: "King For A Day" — Zero Dark Energy + Low Aura Score + 4+ Rich Quotes
// ----------------------------------------------------------------------
console.log('\n[TEST 5] King For A Day — Zero False Positives + Low Aura Score + 4+ Rich Quotes');
const kfadLyrics = await getLyrics('King For A Day', 'Pierce The Veil', [
  'Dare me to jump off of this Jersey bridge',
  'Hail Mary, forgive me',
  'Blood for blood',
  "Red for the drink that's mixed with suicide",
  'The thought of you is no fucking fun',
  'The thing I think I love will surely bring me pain',
  'Scream until there is nothing left'
].join('\n'));
const kfadCurated = C.findCurated('King For A Day', 'Pierce The Veil');
const kfadReading = C.completeReading(
  kfadCurated ? C.readCurated({ title: 'King For A Day', artist: 'Pierce The Veil' }, kfadCurated, { text: kfadLyrics, instrumental: false })
    : C.readOnDevice({ title: 'King For A Day', artist: 'Pierce The Veil' }, { text: kfadLyrics, instrumental: false }),
  { title: 'King For A Day', artist: 'Pierce The Veil' }
);
assert('T5.1 darkEnergy.detected === false (never flags Hail Mary, Blood for blood, or suicide)',
  kfadReading.darkEnergy?.detected === false && kfadReading.darkEnergy.receipts.length === 0,
  `detected=${kfadReading.darkEnergy?.detected}, receipts=${kfadReading.darkEnergy?.receipts?.length}`);
assert('T5.2 Low Aura Score for rage/self-harm (<= 30) and 4+ rich "From the lyrics" quotes',
  kfadReading.auraScore <= 30 && kfadReading.lyricExamples.length >= 4,
  `score=${kfadReading.auraScore}, quotes=${kfadReading.lyricExamples.length}`);

// ----------------------------------------------------------------------
// TEST 6: "Praise God" — Protective Rebuke with 0 Dark Penalty
// ----------------------------------------------------------------------
console.log('\n[TEST 6] Praise God — Protective Rebuke with 0 Penalty');
const pgLyrics = await getLyrics('Praise God', 'Kanye West', [
  "The devil my opp, can't pay me to stop",
  'Living, speaking, praise God',
  'Walking out the graveyard back to life',
  'Still on sight, still outside',
  'We gon praise our way out the grave',
  'Serve and follow your worth with new sight'
].join('\n'));
const pgDe = C.scanDarkEnergy(pgLyrics, 'Praise God');
const pgReading = C.completeReading(C.readOnDevice({ title: 'Praise God', artist: 'Kanye West' }, { text: pgLyrics, instrumental: false }), { title: 'Praise God', artist: 'Kanye West' });
assert('T6.1 "The devil my opp, can\'t pay me to stop" -> detected=false, 0 receipts, placed in darkEnergy.rebukes',
  pgDe.detected === false && pgDe.receipts.length === 0 && pgDe.rebukes.some(r => /devil my opp/i.test(r.lyric)),
  `detected=${pgDe.detected}, receipts=${pgDe.receipts.length}, rebukes=${pgDe.rebukes.length}`);
assert('T6.2 Zero dark penalty (score >= baseline) and 4+ rich quotes',
  C.calibrateScore({ rawScore: 72, darkEnergy: pgDe }) >= C.calibrateScore({ rawScore: 72 }) && pgReading.lyricExamples.length >= 4,
  `calibrated=${C.calibrateScore({ rawScore: 72, darkEnergy: pgDe })}, quotes=${pgReading.lyricExamples.length}`);

// ----------------------------------------------------------------------
// TEST 7: Missing / Partial Lyrics — Amber Warning Notice (Never Falsely Clean)
// ----------------------------------------------------------------------
console.log('\n[TEST 7] Missing / Partial Lyrics — Unverified Lyrics Notice');
const unverifiedText = "Full lyrics couldn't be verified for this track — Dark Energy scan may be incomplete.";
const missingReading = C.completeReading({ auraScore: 60, lyricsStatus: 'missing', summary: 'No sheet found.' }, { title: 'Unknown Track', artist: 'Unknown' });
const partialReading = C.completeReading({ auraScore: 60, lyricsStatus: 'partial', summary: 'Partial sheet.' }, { title: 'Snippet Track', artist: 'Test' });
const fullReading = C.completeReading({ auraScore: 60, lyricsStatus: 'full', summary: 'Full sheet.' }, { title: 'Full Track', artist: 'Test' });
assert('T7.1 Missing lyrics surfaces amber warning in saidPart() and coverageNotice()',
  C.coverageNotice(missingReading).includes(unverifiedText) && C.saidPart(missingReading).includes(unverifiedText) && !missingReading.darkEnergy.detected);
assert('T7.2 Partial lyrics surfaces amber warning; full lyrics hides it',
  C.coverageNotice(partialReading).includes(unverifiedText) && !C.coverageNotice(fullReading));

// ----------------------------------------------------------------------
// EXTRA SANITY: Safety settings, Genius nested-div parser, cache bump & My Aura preservation
// ----------------------------------------------------------------------
console.log('\n[SANITY] API Hardening, Genius Nested-Div Extraction, Cache Bump & UI Preservation');
assert('S1 Worker, Cloud Run, and Client all configure Gemini safetySettings (BLOCK_NONE) & maxOutputTokens: 8192',
  workerRaw.includes('BLOCK_NONE') && workerRaw.includes('maxOutputTokens: 8192')
  && cloudRunRaw.includes('BLOCK_NONE') && cloudRunRaw.includes('maxOutputTokens: 8192')
  && html.includes('BLOCK_NONE') && html.includes('maxOutputTokens: 8192'));
assert('S2 Genius nested-div extractor captures full multi-verse lyrics past nested exclude header',
  (() => {
    const mockHtml = '<div data-lyrics-container="true"><div data-exclude-from-selection="true"><div>Contributors</div></div>Verse 1 line<br/>Dance with the devil<br/>Verse 2 line</div>';
    const extracted = W.extractGeniusLyrics(mockHtml);
    return extracted.includes('Verse 1 line') && extracted.includes('Dance with the devil') && extracted.includes('Verse 2 line') && !extracted.includes('Contributors');
  })());
assert('S3 Cache bumped to v10 / deSchema 6 while preserving My Aura keys (shield/playlists/history untouched)',
  W.EDITION === 'v10' && C.KEYS.scores === 'acewave_canonical_scores_v10' && C.KEYS.locks === 'acewave_locked_scores_v10'
  && C.KEYS.playlists === 'acewave_playlists_v3' && C.KEYS.shield === 'acewave_shield_v2' && C.KEYS.history === 'acewave_history_v1');
assert('S4 "From the lyrics" renders category filter pills (All / Lifts / Weighs / Pulls in) + preserves .trio tabs',
  dwtdSaid.includes('data-act="quote-filter"') && dwtdSaid.includes('Pulls in') && dwtdSaid.includes('Weighs') && dwtdSaid.includes('data-act="trio"'));

console.log('\n======================================================================');
console.log(`7-TEST VERIFICATION GATE SUMMARY: ${passed} passed, ${failed} failed.`);
console.log('======================================================================');
if (failed > 0) process.exit(1);
