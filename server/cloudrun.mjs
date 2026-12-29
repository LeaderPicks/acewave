// ACEWAVE by Ace of Aura — Google Cloud Run server + Firestore Enterprise global cache.
// Serves the web app (index.html, logo.png) and the live API:
//   GET  /api/status  -> server health, edition, AI/cache availability
//   POST /api/read    -> global Firestore cache + live lyrics/translation + 5-dimension calibrated reader (or Gemini 2.5 Flash when configured)
//   POST /api/cache   -> validates and stores Gemini AI readings in shared Firestore cache (re-checked through calibrateScore guardrails)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { Firestore } from '@google-cloud/firestore';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 8080);
const DATABASE_ID = process.env.FIRESTORE_DATABASE_ID || 'acewave-db';
const EDITION = 'v3';
const COLLECTION = 'readings_v3';

// Load static assets into memory once for fast serving
const INDEX_HTML = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
const LOGO_PNG = fs.existsSync(path.join(rootDir, 'logo.png')) ? fs.readFileSync(path.join(rootDir, 'logo.png')) : null;
const FREQ_ASSETS = new Map(
  [396, 432, 528, 639, 741, 852].map((hz) => {
    const p = path.join(rootDir, 'assets', 'freq', `${hz}.webp`);
    return [`/assets/freq/${hz}.webp`, fs.existsSync(p) ? fs.readFileSync(p) : null];
  }).filter(([, buf]) => buf)
);
const SERVER_SCORES = JSON.parse(fs.readFileSync(path.join(rootDir, 'server/scores.json'), 'utf8'));

// Bootstrap pure 5-dimension scoring + lyrics + translation functions directly from index.html (single source of truth)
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
    'window.__ENGINE__ = { findCurated, readSong, scoreSong, calibrateScore, readOnDevice, readCurated, readWithLyrics, completeReading, findLyrics, translateLyricsToEnglish, mapTranslatedQuotes, songKey, baseTitle, songName, plain, isForeign, rankActs, THEMES };'
  );
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  return sandbox.__ENGINE__;
}

const ENGINE = loadEngine();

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
const RATE = new Map();

function checkRate(ip, limit = 30, windowMs = 60000) {
  const now = Date.now();
  const entry = RATE.get(ip);
  if (!entry || now > entry.reset) {
    RATE.set(ip, { count: 1, reset: now + windowMs });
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
  if (MEM_CACHE.has(songKey)) return MEM_CACHE.get(songKey);
  if (!db) return null;
  try {
    const snap = await db.collection(COLLECTION).doc(docIdOf(songKey)).get();
    if (snap.exists) {
      const data = snap.data();
      if (data?.reading && data.edition === EDITION) {
        MEM_CACHE.set(songKey, data.reading);
        return data.reading;
      }
    }
  } catch (err) {
    console.warn('Firestore get fallback:', err?.message);
  }
  return null;
}

async function cacheSet(songKey, reading, meta = {}) {
  MEM_CACHE.set(songKey, reading);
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

const GEMINI_PROMPT = `You are ACEWAVE by Ace of Aura. Read a song's full lyrics in their original language (English, Turkish, Spanish, Arabic, French, Korean, etc.), perceive its deeper meaning, musical wave, and emotional aftermath, and tell everyday listeners in plain English what the song does to THEM.

5-DIMENSION TRUTH MODEL:
1. Tier 1 — Spiritual Intent & Malice (the ONLY thing that pushes a song into 1-15): active curses and wishing calamity/blindness/suffering/death on someone ("May God curse you", "Allah belanı versin"), calling on/celebrating Satan/demons/spells/hexes/rituals/selling your soul, glorified sadistic killing/abuse, or active suicidal despair.
2. Tier 2 — Heavy / Aggressive / Shock-Hype (20-34, NOT 1-15): loud mosh/hype rap, street bravado, explicit sex talk, shock-value bars, or aggressive gym/party energy. NEVER score non-cursed hype/shock below 20.
3. Musical wave & aftermath ("5 minutes later"): energizing production separates chaotic adrenaline (22-34) from genuinely soul-crushing curses/horror (1-15), without making toxic lyrics high-vibration.
4. Everyday human weights: casual swearing costs very little; heartbreak/sadness are gentle human weights (36-54).
5. Quote 2-3 exact uncensored lines from <lyrics>. For non-English songs, quote the original line and begin "why" with: In English: "<plain translation>."

Reply with JSON only:
{"message":"2-3 sentences","score":0,"dimensions":{"malice":0,"toxicity":0,"uplift":0,"wave":0,"aftermath":50},"flags":{"cursed":false,"suicidal":false,"sadistic":false,"hype":false},"label":"3-5 words","lines":[{"line":"","side":"up or down","why":"15-35 words"}],"up":["Lead: sentence"],"down":["Lead: sentence"],"after":"1-2 sentences","often":"1 sentence","advice":"1-2 sentences","weight":0,"lift":0,"strain":0,"themes":["1-3 valid themes"],"dark":"none, mentions, refuses, plays or calls"}`;

async function readWithGemini(title, artist, lyricsText, refScore) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  const uniqueWords = [...new Set(lyricsText.split('\n').map((l) => l.trim()).filter(Boolean))].join('\n').slice(0, 4200);
  const models = [process.env.GEMINI_MODEL || 'gemini-2.5-flash', 'gemini-2.5-flash-lite'];
  for (const model of models) {
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        signal: AbortSignal.timeout(20000),
        headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: GEMINI_PROMPT }] },
          contents: [{ role: 'user', parts: [{ text: `Read "${title}" by ${artist}.${refScore === null ? '' : ` Catalog baseline is around ${refScore}, judge honestly from the lyrics and 5 dimensions.`}\n\n<lyrics>\n${uniqueWords.replace(/<\/?lyrics>/gi, '')}\n</lyrics>` }] }],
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
      const auraScore = dims ? ENGINE.calibrateScore({ rawScore, ...dims, flags }) : rawScore;
      const themes = (Array.isArray(raw.themes) ? raw.themes : []).filter((t) => VALID_THEMES.has(t)).slice(0, 3);
      const lines = (Array.isArray(raw.lines) ? raw.lines : [])
        .map((l) => ({ line: cleanText(l?.line, 200), impact: /up/i.test(l?.side) ? 'high' : 'low', why: cleanText(l?.why, 320) }))
        .filter((l) => l.line && l.why).slice(0, 3);
      const pts = (arr) => (Array.isArray(arr) ? arr : []).map((p) => cleanText(p, 300)).filter((p) => p.length > 8).slice(0, 3);
      return ENGINE.completeReading({
        auraScore, ...(dims ? { dimensions: dims, flags } : {}),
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

async function computeServerReading(title, artist) {
  const track = { title, artist };
  const curated = ENGINE.findCurated(ENGINE.songName(title), artist);
  const lyrics = await ENGINE.findLyrics(ENGINE.songName(title), artist, 9000).catch(() => ({ text: '', instrumental: false }));

  // 1. If Gemini API key is configured server-side & lyrics exist, run full native multilingual Gemini 2.5 Flash
  if (lyrics.text && process.env.GEMINI_API_KEY && curated?.kind !== 'vault') {
    const ref = SERVER_SCORES[ENGINE.songKey(title, artist)] ?? null;
    const aiReading = await readWithGemini(title, artist, lyrics.text, ref);
    if (aiReading) return aiReading;
  }

  // 2. Otherwise run our 5-dimension calibrated server engine + automatic multilingual translation
  if (curated) {
    let reading = ENGINE.readCurated(track, curated, lyrics);
    if (lyrics.text && !(reading.lyricExamples || []).length && ENGINE.isForeign(ENGINE.readSong(lyrics.text))) {
      const tr = await ENGINE.translateLyricsToEnglish(lyrics.text).catch(() => null);
      if (tr?.text) {
        reading = ENGINE.readCurated(track, curated, { text: tr.text, instrumental: false });
        reading.lyricExamples = ENGINE.mapTranslatedQuotes(reading.lyricExamples, tr);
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
      const { score, confidence, dimensions } = ENGINE.scoreSong(trRead, title);
      const r = ENGINE.readWithLyrics({
        ...track, score, acts: ENGINE.rankActs(trRead),
        engine: 'ACEWAVE Cloud, 5-dimension calibrated', confidence
      }, trRead);
      r.lyricExamples = ENGINE.mapTranslatedQuotes(r.lyricExamples, tr);
      r.dimensions = dimensions;
      return ENGINE.completeReading(r, track);
    }
    const { score, confidence, dimensions } = ENGINE.scoreSong(rawRead, title);
    const r = ENGINE.readWithLyrics({
      ...track, score, acts: ENGINE.rankActs(rawRead),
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
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=60' });
      return res.end(INDEX_HTML);
    }
    if (url.pathname === '/logo.png' && LOGO_PNG) {
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' });
      return res.end(LOGO_PNG);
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
    if (!checkRate(ip)) return sendJson(res, 429, { error: 'busy' }, cors);

    if (url.pathname === '/api/read') {
      const body = await readBody(req);
      const title = cleanText(body?.title, 120);
      const artist = cleanText(body?.artist, 120);
      const key = ENGINE.songKey(title, artist);
      if (!title || !artist || key.startsWith('|') || key.endsWith('|')) {
        return sendJson(res, 400, { error: 'song' }, cors);
      }
      const cached = await cacheGet(key);
      if (cached) return sendJson(res, 200, cached, cors);
      if (body.peek) return sendJson(res, 404, { error: 'unread' }, cors);
      const reading = await computeServerReading(title, artist);
      if (!reading) return sendJson(res, 404, { error: 'words' }, cors);
      if (!reading.foreign && !reading.provisional) {
        cacheSet(key, reading, { title, artist }).catch(() => {});
      }
      return sendJson(res, 200, reading, cors);
    }

    if (url.pathname === '/api/cache') {
      // Allows verified Gemini AI readings (with structured 5-dimension guardrails) to upgrade the shared Firestore cache
      const body = await readBody(req);
      const title = cleanText(body?.title, 120);
      const artist = cleanText(body?.artist, 120);
      const r = body?.reading;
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
      const calibrated = ENGINE.calibrateScore({ rawScore, ...dims, flags });
      const cleanReading = ENGINE.completeReading({
        auraScore: calibrated,
        dimensions: dims,
        flags,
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
