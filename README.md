# ACEWAVE by Ace of Aura

Type a song and see what its words do to your mood, your subconscious and your energy.

- `index.html` contains the app. Serve it alongside `logo.png`, `assets/freq/` and `public/audio/` on the same origin. The Lab uses local M4A voice clips, WAV copies for browsers without AAC decoding, and a filtered bird recording.
- `server/` is the small server behind it: it reads new songs line by line, remembers every reading for everyone, and looks after ACEWAVE+ memberships.
- `wrangler.jsonc` holds the settings, including the prices in cents.

## Put it online with the live AI server (free)

1. Make a free account at cloudflare.com and choose the **Free** plan.
2. Open **Workers & Pages**, press **Create application**, choose **GitHub** and pick this repository.
3. Leave every setting as it is (Cloudflare automatically provisions the `AI` binding and `READINGS` KV cache from `wrangler.jsonc`) and press **Save and Deploy**. The app opens at an address ending in `workers.dev`.
4. *(Optional — connect GitHub Pages too)* Paste your deployed `https://acewave.<you>.workers.dev` URL into `SERVER_URL` near the top of `index.html` so `https://leaderpicks.github.io/acewave/` also uses the live 5-dimension AI server and shared KV cache.
5. *(Optional — Gemini 2.5 Flash)* Add a Cloudflare Worker secret named `GEMINI_API_KEY` if you want Gemini 2.5 Flash as the primary reader ahead of Cloudflare Workers AI.

From then on every change in this repository goes live by itself.

On the Free plan the daily allowance for reading new songs stops when it is used up and never turns into a bill. Songs that were read before are cached globally in KV for instant results, and any uncached song falls back to the 5-dimension on-device engine.

## Truth Benchmark

Run `node server/benchmark.mjs` to verify the 40-song calibration hierarchy, live multilingual lyrics lookup, and guardrail math before pushing changes.

## Switch on payments

1. Make an account at stripe.com and finish its questions about your business.
2. In Stripe, open **Developers**, then **API keys**, and copy the secret key.
3. In Cloudflare, open the **acewave** worker, then **Settings**, then **Variables and Secrets**. Add a **Secret** named `STRIPE_SECRET_KEY` with that key as its value.

The plans, the checkout page and the page where members cancel are set up by themselves. Never put the key in a file or send it to anyone. To try it without real money, use Stripe's test key first.

Prices: change `PRICE_MONTH_CENTS` and `PRICE_YEAR_CENTS` in `wrangler.jsonc`. Existing members keep the price they joined at.
