// ACEWAVE by Ace of Aura — Google Cloud Run server + Firestore Enterprise global cache.
// Serves the web app, the Lab recordings and the live API:
//   GET  /api/status  -> server health, edition, AI/cache availability
//   POST /api/read    -> global Firestore cache + live lyrics/translation + 5-dimension calibrated reader (or Gemini 2.5 Flash when configured)
//   POST /api/cache   -> validates and stores Gemini AI readings in shared Firestore cache (re-checked through calibrateScore guardrails)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { Firestore } from '@google-cloud/firestore';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 8080);
const DATABASE_ID = process.env.FIRESTORE_DATABASE_ID || 'acewave-db';
const EDITION = 'v8';
const COLLECTION = 'readings_v8';

// Load static assets into memory once for fast serving (pre-gzip index.html for instant mobile load)
const INDEX_HTML = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
const INDEX_HTML_BUF = Buffer.from(INDEX_HTML, 'utf8');
const INDEX_HTML_GZ = zlib.gzipSync(INDEX_HTML_BUF, { level: 6 });
const LOGO_PNG = fs.existsSync(path.join(rootDir, 'logo.png')) ? fs.readFileSync(path.join(rootDir, 'logo.png')) : null;
const FREQ_ASSETS = new Map(
  [396, 432, 528, 639, 741, 852].map((hz) => {
    const p = path.join(rootDir, 'assets', 'freq', `${hz}.webp`);
    return [`/assets/freq/${hz}.webp`, fs.existsSync(p) ? fs.readFileSync(p) : null];
  }).filter(([, buf]) => buf)
);
const LAB_AUDIO = new Map(['birds.mp3', ...['breathe-in', 'breathe-out', 'hold-your-breath']
  .flatMap(name => [name + '.m4a', name + '.wav'])].map(name => {
  const type = { '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.wav': 'audio/wav' }[path.extname(name)];
  return ['/public/audio/' + name, { type, bytes: fs.readFileSync(path.join(rootDir, 'public', 'audio', name)) }];
}));
const SERVER_SCORES = JSON.parse(fs.readFileSync(path.join(rootDir, 'server/scores.json'), 'utf8'));

// Bootstrap pure 5-dimension scoring + Dark Energy scanner + lyrics + translation functions directly from index.html (single source of truth)
function loadEngine() {
  const mindJson = INDEX_HTML.match(/<script type="application\/json" id="mindData">([\s\S]*?)<\/script>/)?.[1] || '{}';
  const toldJson = INDEX_HTML.match(/<script type="application\/json" id="toldData">([\s\S]*?)<\/script>/)?.[1] || '{}';
  const mainScript = INDEX_HTML.match(/<script>([\s\S]*?)<\/script>/g)
    .sort((a, b) => b.length - a.length)[0]
    .replace(/^<script>|<\/script>$/g, '');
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
  const mem = new Map();
  const sandbox = {
    console, Math, Date, JSON, RegExp, Map, Set, WeakMap, Array, Object, Number, String, Boolean, Promise, URL, URLSearchParams, AbortController, performance,
    setTimeout, clearTimeout, setInterval: () => 0, clearInterval: noop, requestAnimationFrame: noop, fetch,
    navigator: { onLine: true, userAgent: 'acewave-cloudrun/2.0' },
    location: { protocol: 'https:', hostname: 'acewave.cloud.run', href: 'https://acewave.cloud.run/', hash: '', search: '' },
    history: { replaceState: noop, pushState: noop },
    localStorage: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) },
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
  const code = mainScript.replace(
    /if \(hot\?\.ready\) hot\.ready\(start\); else start\(hot\?\.data \?\? \{\}\);/,
    'window.__ENGINE__ = { findCurated, readSong, scoreSong, rejectedAlignment, calibrateScore, scanDarkEnergy, normalizeDarkEnergy, verifyAndMergeDarkEnergy, mapTranslatedDarkEnergy, readOnDevice, readCurated, readWithLyrics, completeReading, findLyrics, translateLyricsToEnglish, mapTranslatedQuotes, songKey, baseTitle, songName, plain, isForeign, rankActs, titlesMatch, artistsMatch, primaryArtist, isOtherVersion, REMIX_ARTIST, THEMES };'
  );
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  return sandbox.__ENGINE__;
}

const ENGINE = loadEngine();
const LINKS_COLLECTION = 'track_links_v1';

// Initialize Firestore Enterprise client (uses Cloud Run ADC automatically; REST mode avoids heavy gRPC cold starts on Starter Tier)
let db = null;
if (process.env.K_SERVICE || process.env.GOOGLE_CLOUD_PROJECT || process.env.FIRESTORE_EMULATOR_HOST) {
  try {
    db = new Firestore({ databaseId: DATABASE_ID, preferRest: true, ignoreUndefinedProperties: true });
  } catch (err) {
    console.warn('Firestore init deferred to memory cache:', err?.message);
  }
}
const MEM_CACHE = new Map();
const MEM_LINKS = new Map();
const LINK_INFLIGHT = new Map();
const RATE = new Map();

function checkRate(ip, limit = 30, windowMs = 60000, bucket = 'api') {
  const now = Date.now();
  const k = `${bucket}:${ip}`;
  const entry = RATE.get(k);
  if (!entry || now > entry.reset) {
    RATE.set(k, { count: 1, reset: now + windowMs });
    return true;
  }
  if (entry.count >= limit) return false;
  entry.count += 1;
  return true;
}

const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
const cleanText = (v, max = 600) => (typeof v === 'string' ? v.replace(/\s*[—–]\s*/g, ', ').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const range = (v, low, high) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Math.round(clamp(Number(v), low, high)) : null);
const VALID_THEMES = new Set(Object.keys(ENGINE.THEMES || {}));

function corsHeaders(req) {
  const origin = req.headers.origin || '';
  if (!origin) return {};
  const host = req.headers.host || '';
  const ok = origin === `https://${host}` || origin === `http://${host}`
    || origin === 'https://leaderpicks.github.io'
    || /^https:\/\/[a-z0-9.-]+\.(?:run\.app|cloud\.run)$/i.test(origin)
    || /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(origin);
  return ok ? {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
    'vary': 'Origin'
  } : {};
}

function sendJson(res, status, data, headers = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(body);
}

async function readBody(req, maxBytes = 65536) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) throw new Error('body_too_large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

function docIdOf(songKey) {
  return encodeURIComponent(songKey).replace(/%/g, '_').slice(0, 240);
}

async function cacheGet(songKey) {
  if (MEM_CACHE.has(EDITION + ':' + songKey)) return MEM_CACHE.get(EDITION + ':' + songKey);
  if (!db) return null;
  try {
    const snap = await db.collection(COLLECTION).doc(docIdOf(songKey)).get();
    if (snap.exists) {
      const data = snap.data();
      if (data?.reading?.deSchema === 4 && data.edition === EDITION) {
        MEM_CACHE.set(EDITION + ':' + songKey, data.reading);
        return data.reading;
      }
    }
  } catch (err) {
    console.warn('Firestore get fallback:', err?.message);
  }
  return null;
}

async function cacheSet(songKey, reading, meta = {}) {
  MEM_CACHE.set(EDITION + ':' + songKey, reading);
  if (MEM_CACHE.size > 2000) {
    const oldest = MEM_CACHE.keys().next().value;
    if (oldest) MEM_CACHE.delete(oldest);
  }
  if (!db) return;
  try {
    await db.collection(COLLECTION).doc(docIdOf(songKey)).set({
      songKey,
      edition: EDITION,
      title: cleanText(meta.title, 120),
      artist: cleanText(meta.artist, 120),
      engine: cleanText(reading.engine, 80),
      reading,
      updatedAt: new Date()
    }, { merge: true });
  } catch (err) {
    console.warn('Firestore set fallback:', err?.message);
  }
}

const GEMINI_PROMPT = `You are ACEWAVE by Ace of Aura. Read a song's full lyrics in their original language (English, Turkish, Spanish, Arabic, French, Korean, etc.), prioritizing a strict "Dark Energy & Full Lyric Receipts" audit, and tell everyday listeners in plain English what the song does to THEM.

1. STRICT SPIRITUAL EVIDENCE REQUIRED (all languages, before scoring).
Separate emotional heaviness from spiritual alignment. Rage, grief, depression, self-harm, violence, addiction, street conflict and revenge belong only in the ordinary five dimensions and the main "What it does to you" breakdown. Explain their emotional effects honestly. They never set flags.cursed, the dark theme or spiritual score caps. A title, genre, symbol, aesthetic or mention alone is insufficient.
- NEVER flag prayers, asking God/Mary/saints for forgiveness, guilt, or crying out for mercy as Blasphemy (Example: "Hail Mary, forgive me" is a plea for forgiveness -> NOT Blasphemy, NOT Dark Energy).
- NEVER flag everyday violent/revenge idioms as Rituals or Soul Pacts (Example: "Blood for blood" means revenge -> NOT a ritual).
- NEVER flag depression, suicide, substance abuse, or physical blood/injury lyrics as "Possession / Underworld".
- NEVER flag dramatic emo/metal/hip-hop metaphors ("shadows", "darkness", "ghost", "haunted by my past", "bleeding inside") as demonic invocation unless literal demons/spirits/rituals are clearly invoked.
- Keep REBUKE_OR_PROTECTION ("The devil my opp, can't pay me to stop") and CASUAL_IDIOM ("hell yeah", "speak of the devil") at ZERO dark penalty.
- HIGH-CONFIDENCE RULE: When in doubt, DO NOT stretch or force a lyric into an occult category. If there are zero literal, undeniable occult/satanic/blasphemous lyrics, return darkEnergy.detected = false and receipts = [].
Only direct, unmistakable alignment counts. Require actual praise or invocation of Satan, 666, demons or spirits, practicing witchcraft, a literal curse, hex, spell or voodoo rite, performing an occult ritual, a soul pact, explicit demonic possession, or deliberately mocking, cursing, hating or rejecting God or the sacred. Never infer these from mood, ordinary blood imagery, a prayer, a figure of speech or the song's reputation. With no lyric sheet do not claim alignment or supply spiritual receipts.

2. STRICT "EVERY RECEIPT, NO FULL LYRICS" RULE:
- NEVER return the full lyrics of the song.
- Return EVERY unique DARK_ALIGNMENT lyric exactly ONCE in darkEnergy.receipts. Quote the first occurrence verbatim. Ignore case, outer quotes, spacing and trailing punctuation when matching repeats. Each "count" must be a positive integer equal to the exact number of aligned occurrences in the supplied lyrics. Count every repeated hook toward severity and score. Never stop at a sample.
- Each reason must give a different, line-specific interpretation in 1–2 brief, natural English sentences. Explain what the speaker wants, implies or encourages here, using a concrete detail and its context. No generic spiritual labels, stock judgments, restating the lyric, invented intent, repeated openings or paraphrased templates. Compare all reasons and rewrite overlaps before responding. Preserve English translations for non-English lines.
- NEVER claim dark energy, demons, Satan, witchcraft, or blasphemy unless you provide the exact verbatim lines in darkEnergy.receipts. Describe ONLY what the quoted lyrics actually say. If darkEnergy.receipts is empty, set darkEnergy.detected to false, severity to "none", dark to "none", and DO NOT include "dark" in "themes".
- For non-English lyrics, quote the original verbatim line in "lyric" and open "reason" with: In English: "<plain translation>."

3. MANDATORY 3-BUCKET INTENT & CONTEXT CHECK (NO FALSE POSITIVES):
- DARK_ALIGNMENT: Invokes, glorifies, worships, brags about, performs, threatens with, or willingly aligns with demons, Satan, witchcraft, rituals, curses, blasphemy, or dark spirits -> put in darkEnergy.receipts (HEAVY PENALTY).
- REBUKE_OR_PROTECTION: Mentions the devil, demons, or witchcraft ONLY to reject, fight, expose, pray against, or rebuke them (e.g., "The devil my opp, can't pay me to stop") -> put ONLY in darkEnergy.rebukes (ZERO PENALTY; slight positive boost; NEVER label as Dark Energy).
- CASUAL_IDIOM: Everyday figures of speech with zero occult weight ("speak of the devil", "hell yeah", "beat the hell out of", "work like a demon" purely about sports/hustle) -> omit from receipts, 0 dark penalty.

4. SCORING IMPACT RULES (TOP PRIORITY):
- 1-2 mild/passing DARK_ALIGNMENT lines: Heavy deduction; cap score at 35/100 max (severity: "low").
- Explicit, repeated, or severe DARK_ALIGNMENT (satanic praise, rituals, witchcraft, curses, soul-selling, demonic invocation, explicit repeated blasphemy): Massive deduction; cap score at 15/100 max (severity: "high"), and push toward 1-10 for overtly satanic/ritualistic tracks (severity: "extreme").
- Only REBUKE_OR_PROTECTION lines found: 0 dark penalty + slight protective boost (detected: false, severity: "none").
- Non-cursed aggressive shock-hype rap (no dark spiritual alignment, curses, sadism, or active suicide) belongs in 20-34, NOT 1-15. Heartbreak/sadness belongs in 36-54.
- Quote 2-3 representative uncensored lines in "lines" for overall vibe.

Reply with JSON only:
{"message":"2-3 sentences","score":0,"dimensions":{"malice":0,"toxicity":0,"uplift":0,"wave":0,"aftermath":50},"flags":{"cursed":false,"suicidal":false,"sadistic":false,"hype":false},"darkEnergy":{"detected":false,"severity":"none","summary":"Plain-English verdict on the song's dark/occult presence.","receipts":[{"lyric":"Exact verbatim line","category":"Witchcraft / Hex | Ritual / Soul Pact | Demonic Entity | Satanic / 666 | Possession / Underworld | Blasphemy | Coded Occult","intent":"DARK_ALIGNMENT","count":1,"reason":"One or two sentences explaining this specific line in context."}],"rebukes":[{"lyric":"Exact verbatim line that rejects darkness","reason":"Rebukes negative energy — no score penalty applied."}]},"label":"3-5 words","lines":[{"line":"","side":"up or down","why":"15-35 words"}],"up":["Lead: sentence"],"down":["Lead: sentence"],"after":"1-2 sentences","often":"1 sentence","advice":"1-2 sentences","weight":0,"lift":0,"strain":0,"themes":["1-3 valid themes"],"dark":"none, touch, plays or calls"}`;

async function readWithGemini(title, artist, lyricsText, refScore) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  // Preserve full lyrics including repeated hooks so Gemini extracts every single dark receipt
  const fullWords = String(lyricsText || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).join('\n').slice(0, 9500);
  const models = [process.env.GEMINI_MODEL || 'gemini-2.5-flash', 'gemini-2.5-flash-lite'];
  for (const model of models) {
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        signal: AbortSignal.timeout(24000),
        headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: GEMINI_PROMPT }] },
          contents: [{ role: 'user', parts: [{ text: `Read "${title}" by ${artist}.${refScore === null ? '' : ` Catalog baseline is around ${refScore}, judge honestly from the lyrics, Dark Energy Receipts rules, and 5 dimensions.`}\n\n<lyrics>\n${fullWords.replace(/<\/?lyrics>/gi, '')}\n</lyrics>` }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0 }
        })
      });
      if (!res.ok) continue;
      const data = await res.json();
      const rawText = (data?.candidates?.[0]?.content?.parts || []).filter((p) => p.text && !p.thought).map((p) => p.text).join('');
      const clean = rawText.replace(/```(?:json)?/gi, '').trim();
      const raw = JSON.parse(clean.slice(clean.indexOf('{'), clean.lastIndexOf('}') + 1));
      const rawScore = range(raw.score, 1, 100);
      const summary = cleanText(raw.message, 600);
      if (rawScore === null || summary.length < 30) continue;
      const darkEnergy = ENGINE.verifyAndMergeDarkEnergy(raw.darkEnergy, lyricsText, title);
      const hasDarkReceipts = Boolean(darkEnergy?.detected && darkEnergy.receipts.length > 0);
      if (ENGINE.rejectedAlignment(raw, darkEnergy)) continue;
      const dims = raw.dimensions ? {
        malice: range(raw.dimensions.malice, 0, 100) ?? 0,
        toxicity: range(raw.dimensions.toxicity, 0, 100) ?? 0,
        uplift: range(raw.dimensions.uplift, 0, 100) ?? 0,
        wave: range(raw.dimensions.wave, -20, 20) ?? 0,
        aftermath: range(raw.dimensions.aftermath, 0, 100) ?? 50
      } : null;
      const flags = raw.flags ? {
        cursed: Boolean(raw.flags.cursed),
        suicidal: Boolean(raw.flags.suicidal),
        sadistic: Boolean(raw.flags.sadistic),
        hype: Boolean(raw.flags.hype)
      } : {};
      const auraScore = !hasDarkReceipts && refScore != null ? refScore : dims
        ? ENGINE.calibrateScore({ rawScore, ...dims, flags, darkEnergy })
        : ENGINE.calibrateScore({ rawScore, darkEnergy });
      // Coherence guardrail if model praised a track while verified dark alignment capped the score
      if (hasDarkReceipts && rawScore >= 45 && auraScore <= 35 && rawScore - auraScore >= 20) {
        const coherent = ENGINE.readOnDevice({ title, artist }, { text: lyricsText, instrumental: false }, { score: auraScore });
        return ENGINE.completeReading({
          ...coherent,
          auraScore,
          ...(dims ? { dimensions: dims, flags } : {}),
          darkEnergy,
          engine: 'ACEWAVE AI, line by line',
          confidence: 'solid'
        }, { title, artist });
      }
      const themes = (Array.isArray(raw.themes) ? raw.themes : []).filter((t) => VALID_THEMES.has(t)).slice(0, 3);
      const lines = (Array.isArray(raw.lines) ? raw.lines : [])
        .map((l) => ({ line: cleanText(l?.line, 200), impact: /up/i.test(l?.side) ? 'high' : 'low', why: cleanText(l?.why, 320) }))
        .filter((l) => l.line && l.why).slice(0, 3);
      const pts = (arr) => (Array.isArray(arr) ? arr : []).map((p) => cleanText(p, 300)).filter((p) => p.length > 8).slice(0, 3);
      return ENGINE.completeReading({
        auraScore, ...(dims ? { dimensions: dims, flags } : {}),
        ...(darkEnergy ? { darkEnergy } : {}),
        verdictLabel: cleanText(raw.label, 80),
        summary,
        emotionalResidue: cleanText(raw.after, 320),
        manifestation: cleanText(raw.often, 260),
        takeaway: cleanText(raw.advice, 320),
        positiveParts: pts(raw.up),
        negativeParts: pts(raw.down),
        lyricExamples: lines,
        meters: { weight: range(raw.weight, 1, 99), lift: range(raw.lift, 1, 99), strain: range(raw.strain, 1, 99) },
        themes,
        engine: 'ACEWAVE AI, line by line',
        confidence: 'solid'
      }, { title, artist });
    } catch { /* try next model */ }
  }
  return null;
}

async function computeServerReading(title, artist, pastedLyrics = '', fresh = false) {
  const track = { title, artist };
  const curated = pastedLyrics ? null : ENGINE.findCurated(ENGINE.songName(title), artist);
  const lyrics = pastedLyrics
    ? { text: pastedLyrics, instrumental: false }
    : await ENGINE.findLyrics(ENGINE.songName(title), artist, 9000).catch(() => ({ text: '', instrumental: false }));

  // 1. If Gemini API key is configured server-side & lyrics exist, run full native multilingual Gemini 2.5 Flash
  if (lyrics.text && process.env.GEMINI_API_KEY && (fresh || curated?.kind !== 'vault')) {
    const ref = pastedLyrics ? null : SERVER_SCORES[ENGINE.songKey(title, artist)] ?? null;
    const aiReading = await readWithGemini(title, artist, lyrics.text, ref);
    if (aiReading) return aiReading;
  }

  // 2. Otherwise run our Dark Energy + 5-dimension calibrated server engine + automatic multilingual translation
  if (curated) {
    let reading = ENGINE.readCurated(track, curated, lyrics);
    if (lyrics.text && (!(reading.lyricExamples || []).length || !reading.darkEnergy?.detected) && ENGINE.isForeign(ENGINE.readSong(lyrics.text))) {
      const tr = await ENGINE.translateLyricsToEnglish(lyrics.text).catch(() => null);
      if (tr?.text) {
        reading = ENGINE.readCurated(track, curated, { text: tr.text, sourceText: lyrics.text, instrumental: false });
        reading.lyricExamples = ENGINE.mapTranslatedQuotes(reading.lyricExamples, tr);
        if (reading.darkEnergy) reading.darkEnergy = ENGINE.mapTranslatedDarkEnergy(reading.darkEnergy, tr);
      }
    }
    return ENGINE.completeReading(reading, track);
  }

  if (lyrics.text) {
    const rawRead = ENGINE.readSong(lyrics.text);
    if (ENGINE.isForeign(rawRead)) {
      const tr = await ENGINE.translateLyricsToEnglish(lyrics.text).catch(() => null);
      if (!tr?.text) return null; // never return or cache an untranslated "Not in English" reading
      const trRead = ENGINE.readSong(tr.text);
      const { score, confidence, dimensions, darkEnergy } = ENGINE.scoreSong(trRead, title, lyrics.text);
      const r = ENGINE.readWithLyrics({
        ...track, score, acts: ENGINE.rankActs(trRead),
        darkEnergy: ENGINE.mapTranslatedDarkEnergy(darkEnergy, tr),
        engine: 'ACEWAVE Cloud, 5-dimension calibrated', confidence
      }, trRead);
      r.lyricExamples = ENGINE.mapTranslatedQuotes(r.lyricExamples, tr);
      r.dimensions = dimensions;
      return ENGINE.completeReading(r, track);
    }
    const { score, confidence, dimensions, darkEnergy } = ENGINE.scoreSong(rawRead, title, lyrics.text);
    const r = ENGINE.readWithLyrics({
      ...track, score, acts: ENGINE.rankActs(rawRead), darkEnergy,
      engine: 'ACEWAVE Cloud, 5-dimension calibrated', confidence
    }, rawRead);
    r.dimensions = dimensions;
    return ENGINE.completeReading(r, track);
  }

  if (lyrics.instrumental) {
    return ENGINE.completeReading(ENGINE.readOnDevice(track, lyrics), track);
  }
  return null;
}

// ------------------------------------------------------------
// Multi-platform direct track link resolver (Spotify, Apple Music, YouTube, YouTube Music)
// ------------------------------------------------------------
const LINK_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const SPOTIFY_ID_RE = /open\.spotify\.com\/(?:intl-[a-z-]+\/)?(?:embed\/)?track\/([A-Za-z0-9]{22})|spotify:track:([A-Za-z0-9]{22})/;
const YT_BAD_RE = /\b(?:karaoke|instrumental|reaction|tutorial|lesson|piano cover|guitar cover|drum cover|bass cover|violin cover|acoustic cover|vocal cover|cover by|nightcore|slowed|reverb|sped up|8d audio|1 hour|10 hours|loop|teaser|trailer|shorts|#shorts|ringtone|parody|mashup)\b/i;

function cleanSpId(val) {
  const s = String(val || '').trim();
  if (/^[A-Za-z0-9]{22}$/.test(s)) return s;
  const m = SPOTIFY_ID_RE.exec(s);
  return m ? (m[1] || m[2] || null) : null;
}

async function fetchJsonSafe(url, opts = {}, timeoutMs = 4500) {
  try {
    const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function confirmSpotifyServer(id, title) {
  const data = await fetchJsonSafe(`https://open.spotify.com/oembed?url=${encodeURIComponent(`https://open.spotify.com/track/${id}`)}`, {}, 3500);
  if (!data?.title) return { ok: false, title: '' };
  const match = ENGINE.titlesMatch(data.title, title) || ENGINE.baseTitle(data.title) === ENGINE.baseTitle(title);
  if (!match) return { ok: false, title: data.title };
  const wantVar = ENGINE.isOtherVersion(title);
  const isVar = ENGINE.isOtherVersion(data.title);
  return { ok: true, original: wantVar || !isVar, title: data.title };
}

async function resolveSpotifyIdServer(title, artist, isrc = '') {
  const t = String(title || '').trim();
  const a = String(artist || '').trim();
  if (!t) return null;
  const bare = t.replace(/\s*[([{][^)\]}]*[)\]}]\s*/g, ' ').replace(/\s+/g, ' ').trim() || t;
  const prim = a ? ENGINE.primaryArtist(a) : '';
  const wantVar = ENGINE.isOtherVersion(t);

  const candidates = [];
  const pushId = (raw) => {
    const id = cleanSpId(raw);
    if (id && !candidates.includes(id)) candidates.push(id);
  };

  // 1. ListenBrainz exact metadata lookup (batch variants)
  if (a) {
    const variants = [];
    const seenV = new Set();
    const addV = (an, tn) => {
      if (!an || !tn) return;
      const k = `${ENGINE.plain(an)}|${ENGINE.plain(tn)}`;
      if (seenV.has(k)) return;
      seenV.add(k);
      variants.push({ artist_name: an, track_name: tn, release_name: '' });
    };
    addV(a, t);
    if (prim && prim !== a) addV(prim, t);
    if (bare !== t) { addV(a, bare); if (prim && prim !== a) addV(prim, bare); }

    const rows = await fetchJsonSafe('https://labs.api.listenbrainz.org/spotify-id-from-metadata/json', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(variants)
    }, 4500);
    if (Array.isArray(rows)) {
      for (const row of rows) {
        for (const raw of (Array.isArray(row?.spotify_track_ids) ? row.spotify_track_ids : [])) pushId(raw);
      }
    }
  }

  // 2. ListenBrainz recording search -> MBID -> Spotify IDs (handles "Bob Marley" vs "Bob Marley & The Wailers", Turkish, Arabic, etc.)
  if (!candidates.length) {
    const query = `${bare} ${prim || a}`.trim();
    const recs = await fetchJsonSafe('https://labs.api.listenbrainz.org/recording-search/json', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify([{ query }])
    }, 4500);
    if (Array.isArray(recs) && recs.length) {
      const mbids = [];
      const matching = recs.filter((r) => {
        if (!r?.recording_mbid) return false;
        const tOk = ENGINE.titlesMatch(r.recording_name || '', t) || ENGINE.baseTitle(r.recording_name || '') === ENGINE.baseTitle(t);
        const aOk = !a || ENGINE.artistsMatch(r.artist_credit_name || '', a);
        return tOk && aOk;
      });
      // Prefer original recordings first unless caller asked for remix/live/cover
      matching.sort((x, y) => Number(ENGINE.isOtherVersion(x.recording_name || '')) - Number(ENGINE.isOtherVersion(y.recording_name || '')));
      for (const r of matching) {
        if (!mbids.includes(r.recording_mbid)) mbids.push(r.recording_mbid);
        if (mbids.length >= 6) break;
      }
      if (mbids.length) {
        const mapped = await fetchJsonSafe('https://labs.api.listenbrainz.org/spotify-id-from-mbid/json', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(mbids.map((recording_mbid) => ({ recording_mbid })))
        }, 4500);
        if (Array.isArray(mapped)) {
          for (const row of mapped) {
            for (const raw of (Array.isArray(row?.spotify_track_ids) ? row.spotify_track_ids : [])) pushId(raw);
          }
        }
      }
    }
  }

  // 3. Fallback: Deezer ISRC -> MusicBrainz / Wikidata Spotify track ID
  if (!candidates.length) {
    let code = String(isrc || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    if (code.length < 10) {
      const dz = await fetchJsonSafe(`https://api.deezer.com/search?limit=8&q=${encodeURIComponent(`${bare} ${prim || a}`.trim())}`, {}, 3500);
      const hits = (dz?.data || []).filter((d) => d?.title && d?.artist?.name);
      const hit = hits.find((d) => (wantVar || !ENGINE.isOtherVersion(d.title)) && ENGINE.titlesMatch(d.title, t) && (!a || ENGINE.artistsMatch(d.artist.name, a)));
      if (hit?.id) {
        const full = await fetchJsonSafe(`https://api.deezer.com/track/${hit.id}`, {}, 3000);
        if (full?.isrc) code = String(full.isrc).replace(/[^A-Za-z0-9]/g, '').toUpperCase();
      }
    }
    if (code.length >= 10) {
      const [wd, mb] = await Promise.all([
        fetchJsonSafe(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(`SELECT ?id WHERE { ?item wdt:P1243 "${code}" . ?item wdt:P2207 ?id . } LIMIT 3`)}`, {
          headers: { Accept: 'application/sparql-results+json', 'User-Agent': 'ACEWAVE/3.0 (https://acewave.cloud.run)' }
        }, 3500),
        fetchJsonSafe(`https://musicbrainz.org/ws/2/isrc/${encodeURIComponent(code)}?inc=url-rels&fmt=json`, {
          headers: { 'User-Agent': 'ACEWAVE/3.0 (https://acewave.cloud.run)' }
        }, 3500)
      ]);
      for (const b of wd?.results?.bindings || []) pushId(b?.id?.value);
      for (const rec of mb?.recordings || []) {
        for (const rel of rec?.relations || []) pushId(rel?.url?.resource);
      }
    }
  }

  if (!candidates.length) return null;

  // Verify up to 4 candidates via Spotify oEmbed in parallel; prefer exact original match
  const checks = await Promise.all(candidates.slice(0, 4).map(async (id) => ({ id, ...(await confirmSpotifyServer(id, t)) })));
  const bestOrig = checks.find((c) => c.ok && c.original);
  if (bestOrig) return bestOrig.id;
  const bestAny = checks.find((c) => c.ok);
  return bestAny ? bestAny.id : null;
}

async function resolveAppleTrackServer(title, artist) {
  const t = String(title || '').trim();
  const a = String(artist || '').trim();
  if (!t) return null;
  const bare = t.replace(/\s*[([{][^)\]}]*[)\]}]\s*/g, ' ').replace(/\s+/g, ' ').trim() || t;
  const prim = a ? ENGINE.primaryArtist(a) : '';
  const wantVar = ENGINE.isOtherVersion(t);

  const term = `${bare} ${prim || a}`.trim();
  const data = await fetchJsonSafe(`https://itunes.apple.com/search?entity=song&country=US&limit=25&term=${encodeURIComponent(term)}`, {}, 4500);
  const rows = (data?.results || []).filter((r) => r?.trackViewUrl && r?.trackName);
  if (!rows.length) return null;

  const pool = wantVar
    ? rows
    : rows.filter((r) => !ENGINE.isOtherVersion(r.trackName) && !ENGINE.isOtherVersion(r.collectionName || '') && !ENGINE.REMIX_ARTIST.test(r.artistName || ''));
  const pickFrom = (arr) =>
    arr.find((r) => ENGINE.baseTitle(r.trackName) === ENGINE.baseTitle(t) && (!a || ENGINE.artistsMatch(r.artistName || '', a)))
    || arr.find((r) => ENGINE.titlesMatch(r.trackName, t) && (!a || ENGINE.artistsMatch(r.artistName || '', a)));

  const hit = pickFrom(pool);
  if (!hit?.trackViewUrl) return null;
  // Clean &uo=4 parameter while keeping exact ?i=<trackId> so Apple Music opens the exact song directly
  try {
    const u = new URL(hit.trackViewUrl);
    u.searchParams.delete('uo');
    return { appleUrl: u.toString(), artwork: hit.artworkUrl100 || hit.artworkUrl60 };
  } catch {
    return { appleUrl: hit.trackViewUrl, artwork: hit.artworkUrl100 || hit.artworkUrl60 };
  }
}

function parseDurationSec(text) {
  const parts = String(text || '').trim().split(':').map(Number);
  if (!parts.length || parts.some((n) => !Number.isFinite(n))) return 0;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

async function resolveYoutubeIdsServer(title, artist) {
  const t = String(title || '').trim();
  const a = String(artist || '').trim();
  if (!t) return { youtubeId: null, ytMusicId: null };
  const bare = t.replace(/\s*[([{][^)\]}]*[)\]}]\s*/g, ' ').replace(/\s+/g, ' ').trim() || t;
  const prim = a ? ENGINE.primaryArtist(a) : '';
  const wantVar = ENGINE.isOtherVersion(t);
  const query = `${bare} ${prim || a}`.trim();

  let html = '';
  try {
    const res = await fetch(`https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`, {
      headers: { 'User-Agent': LINK_UA, 'Accept-Language': 'en-US,en;q=0.9' },
      signal: AbortSignal.timeout(5000)
    });
    if (res.ok) html = await res.text();
  } catch {
    return { youtubeId: null, ytMusicId: null };
  }

  const m = html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/);
  if (!m) return { youtubeId: null, ytMusicId: null };

  let data;
  try { data = JSON.parse(m[1]); } catch { return { youtubeId: null, ytMusicId: null }; }

  const videos = [];
  const sections = data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];
  for (const sec of sections) {
    for (const item of sec?.itemSectionRenderer?.contents || []) {
      const v = item?.videoRenderer;
      if (!v?.videoId || !/^[A-Za-z0-9_-]{11}$/.test(v.videoId)) continue;
      const vTitle = (v.title?.runs || []).map((r) => r.text).join('').trim();
      const channel = (v.ownerText?.runs || []).map((r) => r.text).join('').trim();
      const lenSec = parseDurationSec(v.lengthText?.simpleText);
      const badges = (v.ownerBadges || []).map((b) => b?.metadataBadgeRenderer?.tooltip || '').join(' ');
      videos.push({ id: v.videoId, title: vTitle, channel, lenSec, officialBadge: /official artist|verified/i.test(badges) });
      if (videos.length >= 14) break;
    }
    if (videos.length >= 14) break;
  }
  if (!videos.length) return { youtubeId: null, ytMusicId: null };

  const pTitle = ENGINE.plain(bare);
  const titleWords = pTitle.split(' ').filter((w) => w.length >= 2);
  const pArtist = ENGINE.plain(prim || a);
  const artistWords = pArtist.split(' ').filter((w) => w.length >= 2);

  const scored = [];
  for (const v of videos) {
    if (v.lenSec > 0 && (v.lenSec < 45 || v.lenSec > 900)) continue;
    const pV = ENGINE.plain(v.title);
    const pC = ENGINE.plain(v.channel);
    const combined = `${pV} ${pC}`;

    // Title word overlap check so we never pick an unrelated video
    const matchedWords = titleWords.filter((w) => pV.includes(w));
    const titleRatio = titleWords.length ? matchedWords.length / titleWords.length : 1;
    if (titleRatio < 0.5 && !ENGINE.titlesMatch(v.title, bare)) continue;

    const artistHit = !artistWords.length
      || artistWords.some((w) => combined.includes(w))
      || ENGINE.artistsMatch(v.channel.replace(/\s*-\s*topic$/i, '').replace(/vevo$/i, ''), a);

    const isTopic = /\s-\s*topic$/i.test(v.channel);
    const isOfficialAudio = /\b(?:official\s+audio|audio\s+only)\b|\(audio\)|\[audio\]/i.test(v.title);
    const isOfficialVideo = /\b(?:official\s+(?:music\s+)?video|music\s+video)\b/i.test(v.title);
    const isLyrics = /\b(?:lyrics?|lyric\s+video|s[oö]zleri)\b/i.test(v.title);
    const isBad = !wantVar && (YT_BAD_RE.test(v.title) || ENGINE.isOtherVersion(v.title));

    let baseScore = titleRatio * 40 + (artistHit ? 28 : -15) + (v.officialBadge ? 18 : 0);
    if (isBad) baseScore -= 55;

    let ytScore = baseScore + (isOfficialVideo ? 24 : 0) + (isOfficialAudio ? 20 : 0) + (isTopic ? 14 : 0) - (isLyrics ? 8 : 0);
    let ytmScore = baseScore + (isTopic ? 36 : 0) + (isOfficialAudio ? 28 : 0) + (isOfficialVideo ? 12 : 0) - (isLyrics ? 14 : 0);
    if (v.lenSec > 360 && isOfficialVideo) ytmScore -= 12;

    scored.push({ ...v, ytScore, ytmScore });
  }

  if (!scored.length) {
    // Fallback to top non-short result if everything failed strict filtering (e.g. different script transliteration)
    const first = videos.find((v) => v.lenSec === 0 || (v.lenSec >= 60 && v.lenSec <= 720)) || videos[0];
    return { youtubeId: first?.id || null, ytMusicId: first?.id || null };
  }

  const bestYt = [...scored].sort((x, y) => y.ytScore - x.ytScore)[0];
  const bestYtm = [...scored].sort((x, y) => y.ytmScore - x.ytmScore)[0];
  return {
    youtubeId: bestYt?.id || null,
    ytMusicId: bestYtm?.id || bestYt?.id || null
  };
}

async function linksCacheGet(songKey) {
  if (MEM_LINKS.has(songKey)) return MEM_LINKS.get(songKey);
  if (!db) return null;
  try {
    const snap = await db.collection(LINKS_COLLECTION).doc(docIdOf(songKey)).get();
    if (snap.exists) {
      const data = snap.data();
      if (data?.links) {
        MEM_LINKS.set(songKey, data.links);
        return data.links;
      }
    }
  } catch (err) {
    console.warn('Firestore links get fallback:', err?.message);
  }
  return null;
}

async function linksCacheSet(songKey, linksObj, meta = {}) {
  MEM_LINKS.set(songKey, linksObj);
  if (MEM_LINKS.size > 4000) {
    const oldest = MEM_LINKS.keys().next().value;
    if (oldest) MEM_LINKS.delete(oldest);
  }
  if (!db) return;
  try {
    await db.collection(LINKS_COLLECTION).doc(docIdOf(songKey)).set({
      songKey,
      title: cleanText(meta.title, 120),
      artist: cleanText(meta.artist, 120),
      links: linksObj,
      updatedAt: Date.now()
    }, { merge: true });
  } catch (err) {
    console.warn('Firestore links set fallback:', err?.message);
  }
}

async function resolveTrackLinks(title, artist, opts = {}) {
  const t = cleanText(title, 120);
  const a = cleanText(artist, 120);
  const key = ENGINE.songKey(t, a || 'unknown');
  if (!t) return {};
  const wantAll = !opts.platforms || opts.platforms.includes('all');
  const wantSet = new Set(wantAll ? ['spotify', 'apple', 'youtube', 'ytmusic'] : opts.platforms);

  const cached = (await linksCacheGet(key)) || {};
  const out = { ...cached };
  if (opts.spotifyTrackId && !out.spotifyTrackId) out.spotifyTrackId = cleanSpId(opts.spotifyTrackId);
  if (opts.appleUrl && !out.appleUrl) out.appleUrl = opts.appleUrl;
  if (opts.youtubeId && !out.youtubeId) out.youtubeId = opts.youtubeId;
  if (opts.ytMusicId && !out.ytMusicId) out.ytMusicId = opts.ytMusicId;

  const needSp = wantSet.has('spotify') && !out.spotifyTrackId && !out._spMiss;
  const needAp = wantSet.has('apple') && !out.appleUrl && !out._apMiss;
  const needYt = (wantSet.has('youtube') || wantSet.has('ytmusic')) && (!out.youtubeId || !out.ytMusicId) && !out._ytMiss;
  if (!needSp && !needAp && !needYt) return stripLinkMeta(out);

  const flightKey = `${key}|${[...wantSet].sort().join(',')}`;
  if (LINK_INFLIGHT.has(flightKey)) return LINK_INFLIGHT.get(flightKey);

  const job = (async () => {
    const jobs = [];
    if (needSp) {
      jobs.push(resolveSpotifyIdServer(t, a, opts.isrc).then((id) => {
        if (id) out.spotifyTrackId = id; else out._spMiss = true;
      }));
    }
    if (needAp) {
      jobs.push(resolveAppleTrackServer(t, a).then(hit => {
        if (!hit) { out._apMiss = true; return; }
        out.appleUrl = hit.appleUrl;
        if (hit.artwork) out.artwork = hit.artwork;
      }));
    }
    if (needYt) {
      jobs.push(resolveYoutubeIdsServer(t, a).then(({ youtubeId, ytMusicId }) => {
        if (youtubeId) out.youtubeId = youtubeId;
        if (ytMusicId) out.ytMusicId = ytMusicId;
        if (!youtubeId && !ytMusicId) out._ytMiss = true;
      }));
    }
    await Promise.allSettled(jobs);
    // Persist when at least one real direct link was resolved
    if (out.spotifyTrackId || out.appleUrl || out.youtubeId || out.ytMusicId) {
      linksCacheSet(key, out, { title: t, artist: a }).catch(() => {});
    } else {
      MEM_LINKS.set(key, out);
    }
    return stripLinkMeta(out);
  })();

  LINK_INFLIGHT.set(flightKey, job);
  try {
    return await job;
  } finally {
    LINK_INFLIGHT.delete(flightKey);
  }
}

function stripLinkMeta(obj) {
  const clean = {};
  if (obj.spotifyTrackId) clean.spotifyTrackId = obj.spotifyTrackId;
  if (obj.appleUrl) clean.appleUrl = obj.appleUrl;
  if (obj.artwork) clean.artwork = obj.artwork;
  if (obj.youtubeId) clean.youtubeId = obj.youtubeId;
  if (obj.ytMusicId) clean.ytMusicId = obj.ytMusicId;
  return clean;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const cors = corsHeaders(req);

  if (req.method === 'OPTIONS' && url.pathname.startsWith('/api/')) {
    res.writeHead(204, cors);
    return res.end();
  }

  if (url.pathname === '/healthz') {
    return sendJson(res, 200, { ok: true, edition: EDITION, database: DATABASE_ID });
  }

  // Static app hosting
  if (!url.pathname.startsWith('/api/')) {
    if (url.pathname === '/' || url.pathname === '/index.html') {
      const wantsGz = /\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''));
      const payload = wantsGz ? INDEX_HTML_GZ : INDEX_HTML_BUF;
      const headers = {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'public, max-age=60',
        'vary': 'Accept-Encoding',
        'content-length': payload.length
      };
      if (wantsGz) headers['content-encoding'] = 'gzip';
      res.writeHead(200, headers);
      return req.method === 'HEAD' ? res.end() : res.end(payload);
    }
    if (url.pathname === '/logo.png' && LOGO_PNG) {
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' });
      return res.end(LOGO_PNG);
    }
    if (LAB_AUDIO.has(url.pathname) && (req.method === 'GET' || req.method === 'HEAD')) {
      const { type, bytes } = LAB_AUDIO.get(url.pathname);
      res.writeHead(200, { 'content-type': type, 'content-length': bytes.length, 'cache-control': 'public, max-age=86400' });
      return req.method === 'HEAD' ? res.end() : res.end(bytes);
    }
    if (FREQ_ASSETS.has(url.pathname)) {
      res.writeHead(200, { 'content-type': 'image/webp', 'cache-control': 'public, max-age=31536000, immutable' });
      return res.end(FREQ_ASSETS.get(url.pathname));
    }
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    return res.end('Not found');
  }

  if (req.headers.origin && !cors['access-control-allow-origin']) {
    return sendJson(res, 403, { error: 'origin' });
  }

  try {
    if (url.pathname === '/api/status' && req.method === 'GET') {
      return sendJson(res, 200, {
        reader: true,
        cache: Boolean(db),
        ai: Boolean(process.env.GEMINI_API_KEY),
        edition: EDITION,
        database: DATABASE_ID,
        plans: null
      }, cors);
    }

    if (req.method !== 'POST') return sendJson(res, 405, { error: 'method' }, cors);

    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown').split(',')[0].trim();

    if (url.pathname === '/api/links') {
      if (!checkRate(ip, 80, 60000, 'links')) return sendJson(res, 429, { error: 'busy' }, cors);
      const body = await readBody(req);
      // Batch mode: { tracks: [{ title, artist, isrc? }], platforms?: ['spotify'] }
      if (Array.isArray(body?.tracks)) {
        const list = body.tracks.slice(0, 12).filter((x) => x && typeof x.title === 'string' && x.title.trim());
        const platforms = Array.isArray(body.platforms) && body.platforms.length
          ? body.platforms.filter((p) => ['spotify', 'apple', 'youtube', 'ytmusic', 'all'].includes(p))
          : ['spotify'];
        const results = {};
        // Controlled concurrency (4 at a time) to stay snappy and respectful of upstreams
        for (let i = 0; i < list.length; i += 4) {
          const slice = list.slice(i, i + 4);
          await Promise.all(slice.map(async (item) => {
            const t = cleanText(item.title, 120);
            const a = cleanText(item.artist || '', 120);
            const k = ENGINE.songKey(t, a || 'unknown');
            results[k] = await resolveTrackLinks(t, a, {
              platforms,
              isrc: cleanText(item.isrc || '', 24),
              spotifyTrackId: item.spotifyTrackId,
              appleUrl: item.appleUrl,
              youtubeId: item.youtubeId,
              ytMusicId: item.ytMusicId
            });
          }));
        }
        return sendJson(res, 200, { results }, cors);
      }
      // Single-track mode: resolves all 4 direct platforms in parallel
      const title = cleanText(body?.title, 120);
      const artist = cleanText(body?.artist || '', 120);
      if (!title) return sendJson(res, 400, { error: 'song' }, cors);
      const platforms = Array.isArray(body?.platforms) && body.platforms.length
        ? body.platforms.filter((p) => ['spotify', 'apple', 'youtube', 'ytmusic', 'all'].includes(p))
        : ['all'];
      const links = await resolveTrackLinks(title, artist, {
        platforms,
        isrc: cleanText(body?.isrc || '', 24),
        spotifyTrackId: body?.spotifyTrackId,
        appleUrl: body?.appleUrl,
        youtubeId: body?.youtubeId,
        ytMusicId: body?.ytMusicId
      });
      return sendJson(res, 200, links, cors);
    }

    if (!checkRate(ip, 30, 60000, 'read')) return sendJson(res, 429, { error: 'busy' }, cors);

    if (url.pathname === '/api/read') {
      const body = await readBody(req);
      const title = cleanText(body?.title, 120);
      const artist = cleanText(body?.artist, 120);
      const pastedLyrics = typeof body?.lyrics === 'string' ? body.lyrics.trim().slice(0, 14000) : '';
      const key = ENGINE.songKey(title, artist);
      if (!title || (!artist && !pastedLyrics) || key.startsWith('|')) {
        return sendJson(res, 400, { error: 'song' }, cors);
      }
      if (!pastedLyrics) {
        const cached = body.fresh === true && !body.peek ? null : await cacheGet(key);
        if (cached) return sendJson(res, 200, cached, cors);
        if (body.peek) return sendJson(res, 404, { error: 'unread' }, cors);
      }
      const reading = await computeServerReading(title, artist || 'Unknown', pastedLyrics, body.fresh === true);
      if (!reading) return sendJson(res, 404, { error: 'words' }, cors);
      if (!pastedLyrics && !reading.foreign && !reading.provisional) {
        cacheSet(key, reading, { title, artist }).catch(() => {});
      }
      return sendJson(res, 200, reading, cors);
    }

    if (url.pathname === '/api/cache') {
      // Allows verified Gemini AI readings (with Dark Energy Receipts + 5-dimension guardrails) to upgrade the shared Firestore cache
      const body = await readBody(req);
      const title = cleanText(body?.title, 120);
      const artist = cleanText(body?.artist, 120);
      const r = body?.reading;
      if (r?.deSchema !== 4) return sendJson(res, 400, { error: 'outdated' }, cors);
      const key = ENGINE.songKey(title, artist);
      if (!title || !artist || !r || typeof r !== 'object' || !r.dimensions || key.startsWith('|') || key.endsWith('|')) {
        return sendJson(res, 400, { error: 'invalid' }, cors);
      }
      const summary = cleanText(r.summary, 700);
      const rawScore = range(r.auraScore, 1, 100);
      if (summary.length < 30 || rawScore === null) return sendJson(res, 400, { error: 'incomplete' }, cors);
      const dims = {
        malice: range(r.dimensions.malice, 0, 100) ?? 0,
        toxicity: range(r.dimensions.toxicity, 0, 100) ?? 0,
        uplift: range(r.dimensions.uplift, 0, 100) ?? 0,
        wave: range(r.dimensions.wave, -20, 20) ?? 0,
        aftermath: range(r.dimensions.aftermath, 0, 100) ?? 50
      };
      const flags = r.flags && typeof r.flags === 'object' ? {
        cursed: Boolean(r.flags.cursed),
        suicidal: Boolean(r.flags.suicidal),
        sadistic: Boolean(r.flags.sadistic),
        hype: Boolean(r.flags.hype)
      } : {};
      // A submitted breakdown is not a source sheet. Recheck positive
      // claims against independently retrieved lyrics before sharing them.
      let darkEnergy = ENGINE.normalizeDarkEnergy(r.darkEnergy, title);
      if (darkEnergy?.detected) {
        const sheet = await ENGINE.findLyrics(ENGINE.songName(title), artist, 9000).catch(() => null);
        if (!sheet?.text) return sendJson(res, 400, { error: 'unverified' }, cors);
        darkEnergy = ENGINE.verifyAndMergeDarkEnergy(r.darkEnergy, sheet.text, title);
      }
      if (ENGINE.rejectedAlignment(r, darkEnergy)) return sendJson(res, 400, { error: 'unverified' }, cors);
      // Calibrate the original rating exactly once, never the displayed result again.
      const modelScore = range(r.modelScore, 1, 100) ?? rawScore;
      const calibrated = !darkEnergy?.detected && SERVER_SCORES[key] != null ? SERVER_SCORES[key]
        : ENGINE.calibrateScore({ rawScore: modelScore, ...dims, flags, darkEnergy });
      const cleanReading = ENGINE.completeReading({
        auraScore: calibrated,
        dimensions: dims,
        flags,
        ...(darkEnergy ? { darkEnergy } : {}),
        verdictLabel: cleanText(r.verdictLabel, 80),
        summary,
        emotionalResidue: cleanText(r.emotionalResidue, 320),
        manifestation: cleanText(r.manifestation, 260),
        takeaway: cleanText(r.takeaway, 320),
        positiveParts: (Array.isArray(r.positiveParts) ? r.positiveParts : []).map((p) => cleanText(p, 300)).filter(Boolean).slice(0, 3),
        negativeParts: (Array.isArray(r.negativeParts) ? r.negativeParts : []).map((p) => cleanText(p, 300)).filter(Boolean).slice(0, 3),
        lyricExamples: (Array.isArray(r.lyricExamples) ? r.lyricExamples : []).filter((x) => x?.line && x?.why && (x.impact === 'high' || x.impact === 'low')).slice(0, 3).map((x) => ({ line: cleanText(x.line, 200), impact: x.impact, why: cleanText(x.why, 320) })),
        themes: (Array.isArray(r.themes) ? r.themes : []).filter((t) => VALID_THEMES.has(t)).slice(0, 3),
        meters: r.meters ? { weight: range(r.meters.weight, 1, 99), lift: range(r.meters.lift, 1, 99), strain: range(r.meters.strain, 1, 99) } : undefined,
        engine: 'ACEWAVE AI, line by line',
        confidence: 'solid'
      }, { title, artist });
      await cacheSet(key, cleanReading, { title, artist });
      return sendJson(res, 200, { ok: true, auraScore: cleanReading.auraScore }, cors);
    }

    return sendJson(res, 404, { error: 'path' }, cors);
  } catch (err) {
    console.error(url.pathname, err?.message);
    return sendJson(res, err?.message === 'body_too_large' ? 413 : 502, { error: 'busy' }, cors);
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`ACEWAVE Cloud Run listening on 0.0.0.0:${PORT} (db=${DATABASE_ID}, edition=${EDITION})`);
});
