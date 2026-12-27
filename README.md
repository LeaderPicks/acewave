# ACEWAVE by Ace of Aura

Type a song and see what its words do to your mood, your subconscious and your energy.

- `index.html` is the whole app.
- `server/` is the small server behind it: it reads new songs line by line, remembers every reading for everyone, and looks after ACEWAVE+ memberships.
- `wrangler.jsonc` holds the settings, including the prices in cents.

## Put it online with the server (free)

1. Make a free account at cloudflare.com and choose the **Free** plan.
2. Open **Workers & Pages**, press **Create application**, choose **GitHub** and pick this repository.
3. Leave every setting as it is and press **Save and Deploy**. The app opens at an address ending in `workers.dev`.

From then on every change in this repository goes live by itself.

On the Free plan the daily allowance for reading new songs stops when it is used up and never turns into a bill. Songs that were read before keep working, and new ones are read on the listener's own device until the next day.

## Switch on payments

1. Make an account at stripe.com and finish its questions about your business.
2. In Stripe, open **Developers**, then **API keys**, and copy the secret key.
3. In Cloudflare, open the **acewave** worker, then **Settings**, then **Variables and Secrets**. Add a **Secret** named `STRIPE_SECRET_KEY` with that key as its value.

The plans, the checkout page and the page where members cancel are set up by themselves. Never put the key in a file or send it to anyone. To try it without real money, use Stripe's test key first.

Prices: change `PRICE_MONTH_CENTS` and `PRICE_YEAR_CENTS` in `wrangler.jsonc`. Existing members keep the price they joined at.
