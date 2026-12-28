import express from 'express';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createViews, esc } from './views.js';
import { createOrders, priceCart, profit, estFee, suggestPrice, UserError, PAID } from './orders.js';
import { AiError } from './ai.js';
import { listProducts, listAllProducts, productBySlug, productById, insertProduct } from './db.js';
import { seed } from './seed.js';

const dir = (p) => fileURLToPath(new URL(p, import.meta.url));

function limiter(max, windowMs) {
  const hits = new Map();
  setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (v.reset < now) hits.delete(k); }, windowMs).unref();
  return (key) => {
    const now = Date.now();
    let h = hits.get(key);
    if (!h || h.reset < now) hits.set(key, (h = { n: 0, reset: now + windowMs }));
    return ++h.n <= max;
  };
}
const toCents = (v) => { const n = Math.round(Number(v) * 100); return Number.isFinite(n) && n > 0 ? n : 0; };
const str = (v, max = 500) => String(v ?? '').trim().slice(0, max);

export function createApp({ cfg, db, stripe = null, cj = null, ai = null, mail = () => {}, log = console }) {
  const orders = createOrders({ cfg, db, stripe, cj, mail, log });
  const views = createViews(cfg, { hasAi: !!ai, hasCj: !!cj });
  const app = express();
  app.disable('x-powered-by');
  if (cfg.trustProxy) app.set('trust proxy', 1);

  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; img-src 'self' https: data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin',
      ...(cfg.baseUrl.startsWith('https:') && { 'Strict-Transport-Security': 'max-age=31536000' }),
    });
    next();
  });

  // Needs the raw body, so it is registered before the JSON parser.
  app.post('/webhooks/stripe', express.raw({ type: 'application/json', limit: '1mb' }), (req, res) => {
    if (!stripe || !cfg.stripeWebhookSecret) return res.sendStatus(503);
    let event;
    try { event = stripe.webhooks.constructEvent(req.body, req.get('stripe-signature'), cfg.stripeWebhookSecret); } catch { return res.status(400).send('Bad signature'); }
    orders.handleEvent(event);
    res.json({ received: true });
  });

  app.use(express.json({ limit: '50kb' }));
  app.use(express.urlencoded({ extended: false, limit: '200kb', parameterLimit: 2000 }));
  // Browsers send Origin on cross-site posts; refuse any that is not ours.
  app.use((req, res, next) => {
    const origin = req.get('origin');
    if (req.method === 'POST' && origin && origin !== new URL(cfg.baseUrl).origin && origin !== `${req.protocol}://${req.get('host')}`) return res.status(403).send('Cross-site request refused');
    next();
  });
  app.use(express.static(dir('../public'), { maxAge: cfg.production ? '1h' : 0 }));
  app.use('/fonts', express.static(dir('../node_modules/@fontsource-variable/bricolage-grotesque/files'), { maxAge: '30d' }));

  app.get('/healthz', (req, res) => res.json({ ok: true }));

  // ---------- shop ----------
  app.get('/', (req, res) => {
    const products = listProducts(db), c = str(req.query.c);
    res.send(views.home(products, products.some((p) => p.category === c) ? c : ''));
  });
  app.get('/p/:slug', (req, res, next) => {
    const p = productBySlug(db, req.params.slug);
    if (!p) return next();
    if (!/bot|crawl|spider|preview/i.test(req.get('user-agent') || 'bot')) db.count('view');
    const others = listProducts(db).filter((x) => x.id !== p.id);
    res.send(views.product(p, [...others.filter((x) => x.category === p.category), ...others.filter((x) => x.category !== p.category)].slice(0, 4)));
  });
  app.get('/cart', (req, res) => res.send(views.cart()));
  for (const k of ['shipping', 'returns', 'privacy', 'terms', 'contact']) app.get(`/${k}`, (req, res) => res.send(views.policy(k)));

  app.post('/api/cart', (req, res) => {
    const c = priceCart(cfg, db, req.body?.items);
    if (req.body?.added) db.count('cart');
    res.json({
      items: c.items.map((i) => ({ variant_id: i.variant_id, title: i.title, slug: i.slug, image: i.image, variant: i.variant, qty: i.qty, line: views.money(i.price * i.qty) })),
      subtotal: views.money(c.subtotal), shipping: c.shipping ? views.money(c.shipping) : 'Free', total: views.money(c.total),
      toFree: c.shipping ? views.money(cfg.freeShippingOver - c.subtotal) : null,
    });
  });
  const checkoutLimit = limiter(20, 10 * 60_000);
  app.post('/api/checkout', async (req, res) => {
    if (!checkoutLimit(req.ip)) return res.status(429).json({ error: 'Too many tries. Please wait a few minutes.' });
    res.json({ url: await orders.checkout(req.body?.items) });
  });

  app.get('/order/:token', async (req, res, next) => {
    let o = db.get('SELECT * FROM orders WHERE token = ?', req.params.token);
    if (!o) return next();
    o = await orders.reconcile(o);
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).send(views.order(o, orders.itemsOf(o.id), req.query.paid === '1' || !!o.demo));
  });
  app.get('/track', (req, res) => res.send(views.track()));
  const trackLimit = limiter(15, 10 * 60_000);
  app.post('/track', (req, res) => {
    if (!trackLimit(req.ip)) return res.status(429).send(views.track('Too many tries. Please wait a few minutes.'));
    const o = db.get('SELECT token FROM orders WHERE number = ? AND lower(email) = ?', str(req.body?.number, 20).toUpperCase(), str(req.body?.email, 200).toLowerCase());
    if (!o) return res.status(404).send(views.track('No order matches that number and email. Check your confirmation email and try again.'));
    res.redirect(303, `/order/${o.token}`);
  });

  const chatLimit = limiter(15, 10 * 60_000);
  app.post('/api/chat', async (req, res) => {
    if (!ai) return res.status(404).json({ error: 'Chat is off.' });
    const history = (Array.isArray(req.body?.messages) ? req.body.messages : []).slice(-9)
      .map((m) => ({ role: m?.role === 'assistant' ? 'assistant' : 'user', content: str(m?.content, 500) })).filter((m) => m.content);
    while (history.length && history[0].role !== 'user') history.shift();
    if (history.at(-1)?.role !== 'user') return res.status(400).json({ error: 'Write a message first.' });
    if (!chatLimit(req.ip) || db.today('chat') >= cfg.aiChatDailyLimit) return res.status(429).json({ error: 'The assistant is taking a break. Please try again later.' });
    db.count('chat');
    const products = listProducts(db);
    try {
      const out = await ai.chat(history, products);
      res.json({ reply: out.reply, products: out.product_ids.map((id) => products.find((p) => p.id === id)).map((p) => ({ title: p.title, url: `/p/${p.slug}`, price: views.money(Math.min(...p.variants.map((v) => v.price))) })) });
    } catch (err) {
      log.error('Chat failed:', err.message);
      res.status(502).json({ error: 'The assistant could not answer just now. Please try again.' });
    }
  });

  // ---------- search engines and Google Merchant Center ----------
  app.get('/robots.txt', (req, res) => res.type('text').send(`User-agent: *\nDisallow: /admin\nDisallow: /order/\nSitemap: ${cfg.baseUrl}/sitemap.xml\n`));
  const real = () => listProducts(db).filter((p) => !p.sample);
  app.get('/sitemap.xml', (req, res) => res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${['/', '/shipping', '/returns', '/contact', ...real().map((p) => `/p/${p.slug}`)].map((u) => `<url><loc>${esc(cfg.baseUrl + u)}</loc></url>`).join('')}</urlset>`));
  app.get('/feed.xml', (req, res) => res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:g="http://base.google.com/ns/1.0"><channel><title>${esc(cfg.storeName)}</title><link>${esc(cfg.baseUrl)}</link><description>${esc(cfg.intro)}</description>${real().filter((p) => p.images.length).flatMap((p) => p.variants.map((v) => `<item><g:id>${v.id}</g:id><g:item_group_id>${p.id}</g:item_group_id><g:title>${esc(p.title + (v.name === 'Standard' ? '' : `, ${v.name}`))}</g:title><g:description>${esc(p.description || p.tagline)}</g:description><g:link>${esc(`${cfg.baseUrl}/p/${p.slug}`)}</g:link><g:image_link>${esc(new URL(p.images[0], cfg.baseUrl).href)}</g:image_link><g:availability>in_stock</g:availability><g:condition>new</g:condition><g:price>${(v.price / 100).toFixed(2)} ${cfg.currency.toUpperCase()}</g:price><g:identifier_exists>no</g:identifier_exists></item>`)).join('')}</channel></rss>`));

  // ---------- admin ----------
  const admin = express.Router();
  const sha = (s) => createHash('sha256').update(s).digest();
  const cookie = (req) => /(?:^|;\s*)admin=([\w-]+)/.exec(req.get('cookie') || '')?.[1];
  const cookieOpts = { httpOnly: true, sameSite: 'strict', secure: cfg.baseUrl.startsWith('https:'), path: '/admin' };
  const loginLimit = limiter(8, 15 * 60_000);
  const loggedIn = (req) => { const c = cookie(req); return !!c && !!db.get('SELECT 1 FROM sessions WHERE id = ? AND expires > ?', sha(c).toString('hex'), Date.now()); };

  admin.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  admin.get('/login', (req, res) => res.send(views.admin.login()));
  admin.post('/login', (req, res) => {
    if (!loginLimit(req.ip)) return res.status(429).send(views.admin.login('Too many tries. Wait 15 minutes.'));
    if (!cfg.adminPassword || !timingSafeEqual(sha(String(req.body?.password ?? '')), sha(cfg.adminPassword))) return res.status(401).send(views.admin.login('Wrong password.'));
    const id = randomBytes(32).toString('base64url'), ms = 7 * 86400_000;
    db.run('DELETE FROM sessions WHERE expires < ?', Date.now());
    db.run('INSERT INTO sessions VALUES (?, ?)', sha(id).toString('hex'), Date.now() + ms);
    res.cookie('admin', id, { ...cookieOpts, maxAge: ms }).redirect(303, '/admin');
  });
  admin.use((req, res, next) => (loggedIn(req) ? next() : req.path.startsWith('/api/') ? res.status(401).json({ error: 'Log in again.' }) : res.redirect(303, '/admin/login')));
  admin.post('/logout', (req, res) => { db.run('DELETE FROM sessions WHERE id = ?', sha(cookie(req)).toString('hex')); res.clearCookie('admin', cookieOpts).redirect(303, '/admin/login'); });

  const go = (res, path, msg) => res.redirect(303, `${path}?msg=${encodeURIComponent(msg)}`);
  const flash = (req) => str(req.query.msg, 300);

  admin.get('/', (req, res) => {
    const paid = db.all(`SELECT * FROM orders WHERE demo = 0 AND status IN ${PAID} AND paid_at > datetime('now', '-30 days')`);
    const n = Object.fromEntries(db.all(`SELECT metric, SUM(n) n FROM daily WHERE day > date('now', '-30 days') GROUP BY metric`).map((r) => [r.metric, r.n]));
    const live = listProducts(db);
    const checks = [
      { name: 'Real products.', ok: live.length > 0 && live.every((p) => !p.sample), how: 'Get live CJ data for the previews, or import your own products, then delete any previews left.' },
      { name: 'Stripe.', ok: !!stripe && !!cfg.stripeWebhookSecret, how: 'Set STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET.' },
      { name: 'Live payments.', ok: cfg.stripeLive, how: 'Swap the Stripe test key for the live one once a test order works.' },
      { name: 'Supplier.', ok: !!cj, how: 'Set CJ_API_KEY, or plan to place supplier orders by hand.' },
      { name: 'AI.', ok: !!ai, how: 'Set ANTHROPIC_API_KEY for listings, ads and the shopping assistant.' },
      { name: 'Business details.', ok: !!(cfg.businessName && cfg.businessAddress && cfg.supportEmail), how: 'Set BUSINESS_NAME, BUSINESS_ADDRESS and SUPPORT_EMAIL. They appear on the policy pages.' },
      { name: 'Customer emails.', ok: !!cfg.smtpUrl, how: 'Set SMTP_URL and MAIL_FROM to send order and shipping emails.' },
      { name: 'Public address.', ok: cfg.baseUrl.startsWith('https:'), how: 'Deploy, then set BASE_URL to your https address.' },
    ];
    res.send(views.admin.overview({
      revenue: paid.reduce((s, o) => s + o.total - o.tax - o.refunded, 0), profit: paid.reduce((s, o) => s + profit(o), 0), orders: paid.length,
      view: n.view ?? 0, cart: n.cart ?? 0, checkout: n.checkout ?? 0, purchase: n.purchase ?? 0,
    }, checks, db.all(`SELECT * FROM orders WHERE status NOT IN ('pending','expired') ORDER BY id DESC LIMIT 10`), flash(req)));
  });

  admin.get('/orders', (req, res) => res.send(views.admin.orders(db.all('SELECT * FROM orders ORDER BY id DESC LIMIT 300'), flash(req))));
  admin.get('/orders/:id', (req, res, next) => { const o = orders.byId(Number(req.params.id) || 0); o ? res.send(views.admin.order(o, orders.itemsOf(o.id), flash(req))) : next(); });
  const orderAction = (name, fn, done) => admin.post(`/orders/:id/${name}`, async (req, res) => {
    const id = Number(req.params.id) || 0;
    try { await fn(id, req); go(res, `/admin/orders/${id}`, done); } catch (err) { if (!(err instanceof UserError)) throw err; go(res, `/admin/orders/${id}`, err.message); }
  });
  orderAction('fulfill', (id) => orders.fulfill(id), 'Sent to CJ.');
  orderAction('refund', (id) => orders.refund(id), 'Refunded.');
  orderAction('ship', (id, req) => { const t = str(req.body?.tracking, 80); if (!t) throw new UserError('Enter a tracking number.'); orders.ship(id, t, str(req.body?.carrier, 80)); }, 'Marked as shipped.');

  admin.get('/products', (req, res) => res.send(views.admin.products(listAllProducts(db), flash(req))));
  admin.get('/products/new', async (req, res) => {
    const q = str(req.query.q, 100);
    let results = null, msg = flash(req);
    if (q && cj) try { results = await cj.search(q); } catch (err) { msg = err.message; }
    res.send(views.admin.newProduct(results, q, msg));
  });
  admin.post('/products/import', async (req, res) => {
    if (!cj) return go(res, '/admin/products/new', 'Set CJ_API_KEY first.');
    try {
      const p = await cj.product(str(req.body?.pid, 80));
      if (!p.variants.length) throw new Error('CJ returned no options for this product.');
      const dup = db.get('SELECT id FROM products WHERE supplier_pid = ?', p.supplier_pid);
      if (dup) return go(res, `/admin/products/${dup.id}`, 'You already have this product.');
      let ship = 0, note = 'Imported as a draft. Check prices and shipping cost, write the listing, then set it live.';
      try { ship = (await cj.freight([{ supplier_vid: p.variants[0].supplier_vid, qty: 1 }], cfg.shipCountries[0]))[0]?.cost ?? 0; } catch (err) { log.error('Freight:', err.message); }
      if (!ship) note = 'Imported as a draft, but CJ gave no shipping cost. Enter it yourself before pricing.';
      const id = insertProduct(db, { title: p.title.slice(0, 120), description: p.text, images: p.images, supplier_pid: p.supplier_pid, supplier_title: p.title, supplier_text: p.text, ship_cost: ship, variants: p.variants.map((v) => ({ ...v, price: suggestPrice(v.cost, ship) })) });
      go(res, `/admin/products/${id}`, note);
    } catch (err) { log.error('Import:', err.message); go(res, '/admin/products/new', err.message); }
  });
  admin.post('/products', (req, res) => {
    const b = req.body ?? {}, title = str(b.title, 120), cost = toCents(b.cost), ship = toCents(b.ship_cost);
    if (!title) return go(res, '/admin/products/new', 'Enter a title.');
    const id = insertProduct(db, { title, supplier_title: title, supplier_text: str(b.supplier_text, 8000), description: str(b.supplier_text, 8000), ship_cost: ship, variants: [{ name: 'Standard', cost, price: suggestPrice(cost, ship) }] });
    go(res, `/admin/products/${id}`, 'Draft created with a suggested price.');
  });
  admin.post('/starters', (req, res) => { const n = seed(db); go(res, '/admin/products', n ? `${n} real CJ products added as previews. Get live data before selling them.` : 'The starter products are already here.'); });
  admin.post('/refresh', async (req, res) => {
    if (!cj) return go(res, '/admin/products', 'Set CJ_API_KEY first.');
    const r = await orders.refreshMany('sample = 1');
    go(res, '/admin/products', `${r.done} products now have live CJ data and are drafts to review.${r.failed.length ? ` These failed: ${r.failed.join(', ')}.` : ''}`);
  });
  admin.post('/products/:id/refresh', async (req, res) => {
    const id = Number(req.params.id) || 0;
    try { go(res, `/admin/products/${id}`, await orders.refreshProduct(id)); } catch (err) { if (!(err instanceof UserError)) throw err; go(res, `/admin/products/${id}`, err.message); }
  });
  admin.get('/products/:id', (req, res, next) => { const p = productById(db, Number(req.params.id) || 0); p ? res.send(views.admin.product(p, flash(req))) : next(); });
  admin.post('/products/:id', (req, res, next) => {
    const id = Number(req.params.id) || 0, p = productById(db, id), b = req.body ?? {};
    if (!p) return next();
    const lines = (v) => String(v ?? '').split('\n').map((s) => s.trim()).filter(Boolean);
    const images = lines(b.images).filter((u) => /^(https:\/\/|\/(?!\/))/.test(u)).slice(0, 12);
    const ship = toCents(b.ship_cost);
    let active = b.active === '1', msg = 'Saved.', selling = 0, losing = 0;
    db.tx(() => {
      for (const v of [...p.variants, { id: 'new' }]) {
        const f = (k) => b[`v_${v.id}_${k}`];
        const name = str(f('name'), 120), cost = toCents(f('cost')), price = toCents(f('price'));
        if (!name) continue;
        const on = f('active') === '1' && price >= 50 ? 1 : 0; // Stripe's minimum charge is $0.50
        if (on) { selling++; if (price - cost - ship - estFee(price) <= 0) losing++; }
        if (v.id === 'new') db.run('INSERT INTO variants (product_id,name,supplier_vid,cost,price,active) VALUES (?,?,?,?,?,?)', id, name, str(f('vid'), 80) || null, cost, price, on);
        else db.run('UPDATE variants SET name=?, supplier_vid=?, cost=?, price=?, active=? WHERE id=?', name, str(f('vid'), 80) || null, cost, price, on, v.id);
      }
      if (active && !selling) { active = false; msg = 'Saved as a draft: tick at least one option with a price of 0.50 or more to go live.'; }
      else if (losing) msg = `Saved, but ${losing} option${losing > 1 ? 's lose' : ' loses'} money on each sale after costs and card fees.`;
      db.run('UPDATE products SET title=?, tagline=?, description=?, bullets=?, seo_description=?, category=?, images=?, ship_cost=?, active=? WHERE id=?',
        str(b.title, 120) || p.title, str(b.tagline, 300), str(b.description, 10000), JSON.stringify(lines(b.bullets).slice(0, 10)), str(b.seo_description, 200), str(b.category, 60) || 'Other', JSON.stringify(images), ship, active ? 1 : 0, id);
    });
    go(res, `/admin/products/${id}`, msg);
  });
  admin.post('/products/:id/delete', (req, res) => { db.run('DELETE FROM products WHERE id = ?', Number(req.params.id) || 0); go(res, '/admin/products', 'Product deleted.'); });

  admin.post('/api/ai/:kind/:id', async (req, res) => {
    const p = productById(db, Number(req.params.id) || 0);
    if (!ai || !p || !['listing', 'ads'].includes(req.params.kind)) return res.status(404).json({ error: 'Not found.' });
    if (req.params.kind === 'listing') return res.json(await ai.listing(p, db.all('SELECT DISTINCT category FROM products').map((r) => r.category)));
    const v = p.variants.find((x) => x.active) ?? p.variants[0], d = (c) => (c / 100).toFixed(2), left = v.price - v.cost - p.ship_cost - estFee(v.price);
    res.json(await ai.ads(p, { currency: cfg.currency, price: d(v.price), product_cost: d(v.cost), supplier_shipping: d(p.ship_cost), card_fee: d(estFee(v.price)), profit_per_order_before_ads: d(left), break_even_cost_per_purchase: d(left), delivery_days: `${cfg.deliveryMin}-${cfg.deliveryMax}` }));
  });
  app.use('/admin', admin);

  app.use((req, res) => res.status(404).send(views.message('Page not found', 'That page does not exist, or the product is no longer sold.')));
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const known = err instanceof UserError || err instanceof AiError;
    const status = known ? (err instanceof AiError ? 502 : 400) : err.status >= 400 && err.status < 500 ? err.status : 500;
    if (status >= 500) log.error(known ? err.message : err);
    const text = known ? err.message : 'Something went wrong on our side. Please try again.';
    if (req.originalUrl.includes('/api/')) res.status(status).json({ error: text });
    else res.status(status).send(views.message('Something went wrong', text));
  });
  return { app, orders };
}
