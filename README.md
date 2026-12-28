# Dropship store

A shop with Stripe checkout, CJ Dropshipping import and fulfilment, an admin area, and AI that writes listings and ads and helps shoppers choose.

## Try it on your computer

Needs Node 22.13 or newer.

```bash
npm install
```

```bash
cp .env.example .env
```

```bash
npm run seed
```

```bash
npm start
```

Open http://localhost:3000. The admin is at `/admin`; if you did not set `ADMIN_PASSWORD`, the terminal prints one. Without a Stripe key, checkout is simulated.

## Go live

1. **Stripe.** Create an account and put the *test* secret key in `STRIPE_SECRET_KEY`.
2. **CJ Dropshipping.** Create an account, generate an API key, and set `CJ_API_KEY`.
3. **AI.** Create a key at platform.claude.com, set `ANTHROPIC_API_KEY`, and set a monthly spend limit there. The default model, Claude Opus 5.6, needs 30-day data retention on your account.
4. **Business details.** Set `BUSINESS_NAME`, `BUSINESS_ADDRESS` and `SUPPORT_EMAIL`. Read the policy pages (text is in `src/views.js`) and change anything that is not true for you.
5. **Host it.** Any host that runs Docker and has a persistent disk mounted at `/data` works. `render.yaml` sets this up on Render. The store picks up its Render address by itself; on another host, or once you have your own domain, set `BASE_URL` to the https address. Run one copy only, because the database is a single file.
6. **Stripe webhook.** In Stripe, add an event destination with **Snapshot** payloads (not Thin) and the endpoint `https://YOUR-ADDRESS/webhooks/stripe` with the events `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.expired` and `charge.refunded`. Put its signing secret in `STRIPE_WEBHOOK_SECRET`.
7. **Test.** Buy something with card `4242 4242 4242 4242`. Check the order in the admin. Set `CJ_SANDBOX=1`, send the order to CJ, confirm it looks right there, then set it back to `0`.
8. **Open.** Switch to the live Stripe key and the live webhook secret, and delete any previews left in Products. Buy one item yourself with a real card, then refund it.

## Products

`npm run seed`, or **Products > Add starter products**, adds seven real CJ listings from `src/catalog.js` as previews. Their pictures are illustrations and their shipping costs are guesses, so a live Stripe key cannot sell them. With `CJ_API_KEY` set, **Get live data for previews** replaces the options, photos, cost, stock and shipping with CJ's own. Each becomes a draft for you to check, price and put live.

## Each day

- **Orders > Send to CJ** places the supplier order. By default it is created unpaid, and you pay in CJ. `CJ_PAY_FROM_BALANCE=1` pays it from your CJ balance, and `AUTO_FULFILL=1` sends orders without a click. Leave both off until several orders have gone right.
- Tracking numbers are fetched from CJ hourly and emailed to the customer. You can also enter one by hand.
- Supplier costs and stock refresh daily, and sold-out options are hidden. Your prices don't change by themselves, so check the profit column on **Products**.
- `/feed.xml` is a product feed for Google Merchant Center.
- Back up the `/data` folder.

## Know before you sell

- Profit figures estimate card fees at 2.9% + 30 cents, and leave out ads, returns and chargebacks.
- `DELIVERY_MIN_DAYS` and `DELIVERY_MAX_DAYS` are promises to customers. In the US you must ship in the time you state, or offer a refund.
- Sales tax, VAT, import duty and product safety rules depend on where you and your customers are. Stripe Tax is supported (`STRIPE_TAX=1`), but you have to register.

## Code

`src/orders.js` holds pricing, payment and fulfilment. `src/cj.js` is the only supplier-specific file. `src/ai.js` holds the prompts. `npm test` runs the tests.
