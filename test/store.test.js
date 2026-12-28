import test from 'node:test';
import assert from 'node:assert/strict';
import Stripe from 'stripe';
import { loadConfig } from '../src/config.js';
import { openDb, insertProduct } from '../src/db.js';
import { createApp } from '../src/app.js';
import { createCj } from '../src/cj.js';

const SECRET = 'whsec_test';
const addr = { line1: '5 Main St', city: 'Austin', state: 'TX', postal_code: '78701', country: 'US' };

async function start(t, { env = {}, cj, ai, sample, stripe: withStripe = true } = {}) {
  const cfg = loadConfig({ ADMIN_PASSWORD: 'correct horse battery', ...(withStripe && { STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: SECRET }), ...env });
  const db = openDb(':memory:');
  insertProduct(db, { title: 'Tray <b>', active: true, sample, ship_cost: 300, supplier_pid: 'P1', variants: [{ name: 'White', supplier_vid: 'V1', cost: 500, price: 2000 }, { name: 'Black', supplier_vid: 'V2', cost: 500, price: 2200 }] });
  const stripe = withStripe ? new Stripe('sk_test_x') : null;
  const calls = { sessions: [], refunds: [], mail: [] };
  if (stripe) {
    stripe.checkout.sessions.create = async (p) => { calls.sessions.push(p); return { id: 'cs_1', url: 'https://checkout.stripe.com/x' }; };
    stripe.refunds.create = async (p) => { calls.refunds.push(p); return {}; };
  }
  const { app, orders } = createApp({ cfg, db, stripe, cj, ai, mail: (...a) => calls.mail.push(a), log: { error() {} } });
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  t.after(() => server.close());
  const url = `http://localhost:${server.address().port}`;
  const post = (path, body, headers = {}) => fetch(url + path, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const hook = (type, object, secret = SECRET) => {
    const payload = JSON.stringify({ id: 'evt', object: 'event', type, data: { object } });
    return fetch(`${url}/webhooks/stripe`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'stripe-signature': stripe.webhooks.generateTestHeaderString({ payload, secret }) }, body: payload });
  };
  const paid = (id = '1') => ({ id: 'cs_1', payment_status: 'paid', metadata: { order_id: id }, amount_total: 4495, total_details: { amount_tax: 0 }, payment_intent: 'pi_1', customer_details: { email: 'Ann@example.com', phone: '555' }, collected_information: { shipping_details: { name: 'Ann', address: addr } } });
  const login = async () => (await post('/admin/login', { password: 'correct horse battery' })).headers.get('set-cookie').split(';')[0];
  return { cfg, db, url, post, hook, paid, calls, orders, login, order: () => db.get('SELECT * FROM orders WHERE id = 1') };
}
const items = [{ variant_id: 1, qty: 2, price: 1 }];

test('checkout uses database prices, not the browser\'s', async (t) => {
  const s = await start(t);
  const r = await s.post('/api/checkout', { items });
  assert.equal((await r.json()).url, 'https://checkout.stripe.com/x');
  assert.equal(s.calls.sessions[0].line_items[0].price_data.unit_amount, 2000);
  assert.equal(s.calls.sessions[0].shipping_options[0].shipping_rate_data.fixed_amount.amount, 495);
  assert.equal(s.order().status, 'pending');
  assert.equal(s.order().supplier_cost, 1600);
});

test('bad cart input is refused', async (t) => {
  const s = await start(t);
  for (const bad of [undefined, 'x', [], [{ variant_id: 99, qty: 1 }], [{ variant_id: 1, qty: -5 }], [null]]) assert.equal((await s.post('/api/checkout', { items: bad })).status, 400);
});

test('a signed webhook marks the order paid once; a forged one does nothing', async (t) => {
  const s = await start(t);
  await s.post('/api/checkout', { items });
  assert.equal((await s.hook('checkout.session.completed', s.paid(), 'whsec_wrong')).status, 400);
  assert.equal(s.order().status, 'pending');
  await s.hook('checkout.session.completed', { ...s.paid(), payment_status: 'unpaid' });
  assert.equal(s.order().status, 'pending');
  await s.hook('checkout.session.completed', s.paid());
  await s.hook('checkout.session.completed', s.paid());
  assert.equal(s.order().status, 'paid');
  assert.equal(JSON.parse(s.order().address).city, 'Austin');
  assert.equal(s.calls.mail.length, 1);
});

test('a paid order goes to the supplier only once, even on a double click', async (t) => {
  let n = 0;
  const s = await start(t, { cj: { createOrder: async () => { n++; await new Promise((r) => setTimeout(r, 30)); return { id: 'CJ1', carrier: 'CJPacket' }; } } });
  await s.post('/api/checkout', { items });
  await s.hook('checkout.session.completed', s.paid());
  const cookie = await s.login();
  await Promise.all([1, 2].map(() => s.post('/admin/orders/1/fulfill', {}, { cookie })));
  assert.equal(n, 1);
  assert.equal(s.order().status, 'ordered');
});

test('a supplier failure keeps the order open and shows why', async (t) => {
  const s = await start(t, { cj: { createOrder: async () => { throw new Error('CJ: out of stock'); } } });
  await s.post('/api/checkout', { items });
  await s.hook('checkout.session.completed', s.paid());
  await s.post('/admin/orders/1/fulfill', {}, { cookie: await s.login() });
  assert.equal(s.order().status, 'paid');
  assert.equal(s.order().supplier_error, 'CJ: out of stock');
});

test('refunds go through Stripe and block fulfilment', async (t) => {
  let sent = 0;
  const s = await start(t, { cj: { createOrder: async () => { sent++; } } });
  await s.post('/api/checkout', { items });
  await s.hook('checkout.session.completed', s.paid());
  await s.hook('charge.refunded', { payment_intent: 'pi_1', amount_refunded: 1000 });
  assert.equal(s.order().status, 'paid');
  assert.equal(s.order().refunded, 1000);
  const cookie = await s.login();
  await s.post('/admin/orders/1/refund', {}, { cookie });
  assert.equal(s.order().status, 'refunded');
  assert.equal(s.calls.refunds[0].payment_intent, 'pi_1');
  await s.post('/admin/orders/1/fulfill', {}, { cookie });
  assert.equal(sent, 0);
});

test('admin needs a login, refuses other sites, and limits guesses', async (t) => {
  const s = await start(t);
  assert.equal((await fetch(`${s.url}/admin/orders`, { redirect: 'manual' })).status, 303);
  assert.equal((await s.post('/admin/orders/1/refund', {})).headers.get('location'), '/admin/login');
  const cookie = await s.login();
  assert.equal((await fetch(`${s.url}/admin`, { headers: { cookie } })).status, 200);
  assert.equal((await s.post('/admin/products/1/delete', {}, { cookie, origin: 'https://evil.example' })).status, 403);
  let last; for (let i = 0; i < 9; i++) last = await s.post('/admin/login', { password: 'no' });
  assert.equal(last.status, 429);
});

test('tracking needs the matching email', async (t) => {
  const s = await start(t);
  await s.post('/api/checkout', { items });
  await s.hook('checkout.session.completed', s.paid());
  const { number, token } = s.order();
  assert.equal((await s.post('/track', { number, email: 'other@example.com' })).status, 404);
  assert.equal((await s.post('/track', { number, email: 'ann@example.com' })).headers.get('location'), `/order/${token}`);
});

test('every page renders and product text is escaped', async (t) => {
  const s = await start(t);
  for (const p of ['/', '/cart', '/track', '/shipping', '/returns', '/privacy', '/terms', '/contact', '/robots.txt', '/sitemap.xml', '/feed.xml']) assert.equal((await fetch(s.url + p)).status, 200, p);
  const html = await (await fetch(`${s.url}/p/tray-b`)).text();
  assert.ok(html.includes('Tray &lt;b&gt;') && !html.includes('Tray <b>'));
  assert.equal((await fetch(`${s.url}/p/nope`)).status, 404);
  const cookie = await s.login();
  for (const p of ['/admin', '/admin/orders', '/admin/products', '/admin/products/1', '/admin/products/new']) assert.equal((await fetch(s.url + p, { headers: { cookie } })).status, 200, p);
});

test('production without Stripe keeps checkout shut; samples cannot be sold live', async (t) => {
  const a = await start(t, { stripe: false, env: { NODE_ENV: 'production' } });
  assert.equal((await a.post('/api/checkout', { items })).status, 400);
  const b = await start(t, { sample: true, env: { STRIPE_SECRET_KEY: 'sk_live_x' } });
  assert.equal((await b.post('/api/checkout', { items })).status, 400);
});

test('chat stops at the daily limit and only sends clean history', async (t) => {
  let seen;
  const s = await start(t, { env: { AI_CHAT_DAILY_LIMIT: '1' }, ai: { chat: async (h) => { seen = h; return { reply: 'Try the tray', product_ids: [1] }; } } });
  const messages = [{ role: 'assistant', content: 'x' }, { role: 'system', content: 'cables' }];
  const r = await (await s.post('/api/chat', { messages })).json();
  assert.equal(r.products[0].url, '/p/tray-b');
  assert.deepEqual(seen, [{ role: 'user', content: 'cables' }]);
  assert.equal((await s.post('/api/chat', { messages })).status, 429);
});

test('CJ client: reuses its token, reads products, picks the cheapest route', async () => {
  const db = openDb(':memory:'), seen = [];
  const reply = (path) => ({
    '/authentication/getAccessToken': { accessToken: 'tok', accessTokenExpiryDate: new Date(Date.now() + 9e8).toISOString() },
    // Shapes copied from CJ's API documentation, read 2026-12-28.
    '/product/query': { pid: 'P1', productNameEn: 'Tray', status: '3', bigImage: 'https://a/1.jpg', productImageSet: ['https://a/1.jpg', 'https://a/2.jpg'], description: '<p>Steel&nbsp;tray</p>', variants: [{ vid: 'V1', variantKey: 'White', variantSellPrice: 5.25, inventories: [{ countryCode: 'CN', totalInventory: 12 }, { countryCode: 'US', totalInventory: 3 }] }] },
    '/product/listV2': { content: [{ productList: [{ id: 'P1', nameEn: 'Tray', bigImage: 'https://a/1.jpg', sellPrice: '11.85' }] }] },
    '/logistic/freightCalculate': [{ logisticName: 'Taxed', logisticPrice: 3, totalPostageFee: 8 }, { logisticName: 'Slow', logisticPrice: 4 }],
    '/shopping/order/createOrderV2': { orderId: 'CJ9' },
  })[path];
  const cj = createCj(loadConfig({ CJ_API_KEY: 'k' }), db, async (url, opts) => {
    const path = url.pathname.replace('/api2.0/v1', ''); seen.push([path, opts.body && JSON.parse(opts.body)]);
    return Response.json({ code: 200, result: true, data: reply(path) });
  });
  assert.deepEqual(await cj.search('tray'), [{ pid: 'P1', title: 'Tray', image: 'https://a/1.jpg', cost: 1185 }]);
  const p = await cj.product('P1');
  assert.deepEqual([p.text, p.images, p.variants], ['Steel tray', ['https://a/1.jpg', 'https://a/2.jpg'], [{ supplier_vid: 'V1', name: 'White', cost: 525, stock: 15 }]]);
  assert.deepEqual(await cj.createOrder({ number: 'T1', name: 'Ann', address: JSON.stringify(addr) }, [{ supplier_vid: 'V1', qty: 2 }]), { id: 'CJ9', carrier: 'Slow' });
  const body = seen.at(-1)[1];
  assert.equal(body.logisticName, 'Slow'); assert.equal(body.payType, 3); assert.equal(body.shippingCountry, 'United States');
  assert.equal(seen.filter(([x]) => x.includes('getAccessToken')).length, 1);
});

test('previews become sellable drafts with live data; sold-out options cannot be bought', async (t) => {
  let stock = 5;
  const product = async () => ({ onSale: true, title: 'Real', text: 'Real text', images: ['https://cf.cjdropshipping.com/a.jpg'], variants: [{ supplier_vid: 'R1', name: 'White', cost: 160, stock }] });
  const s = await start(t, { sample: true, cj: { product, freight: async () => [{ name: 'CJPacket', cost: 420 }] } });
  assert.match(await s.orders.refreshProduct(1), /Live data/);
  const p = s.db.get('SELECT * FROM products WHERE id = 1'), v = s.db.get('SELECT * FROM variants WHERE product_id = 1');
  assert.deepEqual([p.sample, p.active, p.ship_cost, JSON.parse(p.images)[0]], [0, 0, 420, 'https://cf.cjdropshipping.com/a.jpg']);
  assert.deepEqual([v.supplier_vid, v.cost, v.price], ['R1', 160, 1699]);
  s.db.run('UPDATE products SET active = 1'); s.db.run('UPDATE variants SET price = 1500');
  const buy = () => s.post('/api/checkout', { items: [{ variant_id: v.id, qty: 1 }] });
  assert.equal((await buy()).status, 200);
  stock = 0; await s.orders.refreshProduct(1);
  assert.equal((await buy()).status, 400);
  stock = 9; await s.orders.refreshProduct(1);
  assert.equal((await buy()).status, 200);
  assert.equal(s.db.get('SELECT price FROM variants').price, 1500);
});

test('starter products load once and unpriced ones stay hidden', async (t) => {
  const s = await start(t);
  const cookie = await s.login();
  await s.post('/admin/starters', {}, { cookie }); await s.post('/admin/starters', {}, { cookie });
  assert.equal(s.db.get('SELECT COUNT(*) n FROM products WHERE sample = 1').n, 7);
  const home = await (await fetch(s.url)).text();
  assert.ok(home.includes('Folding Laptop Riser') && !home.includes('Desktop Cable Holder'));
  assert.ok((await (await fetch(`${s.url}/p/folding-laptop-riser`)).text()).includes('not on sale yet'));
  assert.ok(!(await (await fetch(`${s.url}/feed.xml`)).text()).includes('Folding Laptop Riser'));
});
