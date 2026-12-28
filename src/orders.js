import { randomBytes } from 'node:crypto';

export class UserError extends Error {}

// Prices always come from the database. The browser only sends variant IDs and quantities.
export function priceCart(cfg, db, raw) {
  const wanted = new Map();
  for (const line of Array.isArray(raw) ? raw.slice(0, 30) : []) {
    const id = Number(line?.variant_id), qty = Number(line?.qty);
    if (!Number.isInteger(id) || !Number.isInteger(qty) || qty < 1) continue;
    wanted.set(id, Math.min(10, (wanted.get(id) ?? 0) + qty));
  }
  const items = [];
  for (const [id, qty] of wanted) {
    const v = db.get(`SELECT v.*, p.title, p.slug, p.images, p.ship_cost, p.sample FROM variants v JOIN products p ON p.id = v.product_id
                      WHERE v.id = ? AND v.active = 1 AND v.in_stock = 1 AND p.active = 1`, id);
    if (v) items.push({ variant_id: v.id, product_id: v.product_id, title: v.title, slug: v.slug, image: JSON.parse(v.images)[0] ?? '', variant: v.name, supplier_vid: v.supplier_vid, qty, price: v.price, cost: v.cost, ship_cost: v.ship_cost, sample: v.sample });
  }
  const subtotal = items.reduce((s, i) => s + i.price * i.qty, 0);
  const shipping = !items.length || subtotal >= cfg.freeShippingOver ? 0 : cfg.shippingFee;
  return { items, subtotal, shipping, total: subtotal + shipping };
}

// Starting price: about 3x landed cost, never less than $8 over it, ending in .99
export const suggestPrice = (cost, ship) => Math.ceil(Math.max((cost + ship) * 2.8, cost + ship + 800) / 100) * 100 - 1;
export const PAID = `('paid','submitting','ordered','shipped')`;
export const estFee = (total) => (total > 0 ? Math.round(total * 0.029) + 30 : 0);
export const profit = (o) => o.total - o.tax - o.refunded - o.supplier_cost - estFee(o.total);

export function createOrders({ cfg, db, stripe, cj, mail, log = console }) {
  const itemsOf = (id) => db.all('SELECT * FROM order_items WHERE order_id = ?', id);
  const byId = (id) => db.get('SELECT * FROM orders WHERE id = ?', id);

  function createPending(cart) {
    const number = `T${randomBytes(4).toString('hex').toUpperCase()}`;
    const token = randomBytes(18).toString('base64url');
    const supplierCost = cart.items.reduce((s, i) => s + (i.cost + i.ship_cost) * i.qty, 0);
    return db.tx(() => {
      const { lastInsertRowid } = db.run('INSERT INTO orders (number,token,demo,subtotal,shipping,total,supplier_cost) VALUES (?,?,?,?,?,?,?)',
        number, token, stripe ? 0 : 1, cart.subtotal, cart.shipping, cart.total, supplierCost);
      const id = Number(lastInsertRowid);
      for (const i of cart.items) {
        db.run('INSERT INTO order_items (order_id,product_id,title,variant,supplier_vid,qty,price,cost) VALUES (?,?,?,?,?,?,?,?)',
          id, i.product_id, i.title, i.variant, i.supplier_vid, i.qty, i.price, i.cost);
      }
      return byId(id);
    });
  }

  async function checkout(raw) {
    const cart = priceCart(cfg, db, raw);
    if (!cart.items.length) throw new UserError('Your cart is empty, or its items are no longer available.');
    if (cfg.stripeLive && cart.items.some((i) => i.sample)) throw new UserError('This product is a preview and is not on sale yet.');
    if (!stripe && !cfg.demoCheckout) throw new UserError('Checkout is not open yet. Please come back soon.');
    db.count('checkout');
    const order = createPending(cart);

    if (!stripe) {
      markPaid(order.id, {
        email: 'demo@example.com', name: 'Demo Customer', phone: '5555550100',
        address: { line1: '1 Demo Street', line2: '', city: 'Springfield', state: 'IL', postal_code: '62701', country: 'US' }, total: order.total, tax: 0,
      });
      return `${cfg.baseUrl}/order/${order.token}`;
    }

    try {
      const session = await stripe.checkout.sessions.create({
        mode: 'payment',
        client_reference_id: String(order.id),
        metadata: { order_id: String(order.id) },
        payment_intent_data: { metadata: { order_number: order.number } },
        line_items: cart.items.map((i) => ({
          quantity: i.qty,
          price_data: {
            currency: cfg.currency, unit_amount: i.price,
            product_data: {
              name: i.title,
              ...(i.variant !== 'Standard' && { description: i.variant }),
              ...(/^https:/.test(i.image) && { images: [i.image] }),
            },
          },
        })),
        shipping_address_collection: { allowed_countries: cfg.shipCountries },
        shipping_options: [{ shipping_rate_data: {
          type: 'fixed_amount',
          display_name: cart.shipping ? 'Standard shipping' : 'Free shipping',
          fixed_amount: { amount: cart.shipping, currency: cfg.currency },
          delivery_estimate: { minimum: { unit: 'business_day', value: cfg.deliveryMin }, maximum: { unit: 'business_day', value: cfg.deliveryMax } },
        } }],
        phone_number_collection: { enabled: true }, // carriers need it
        allow_promotion_codes: true,
        ...(cfg.stripeTax && { automatic_tax: { enabled: true } }),
        success_url: `${cfg.baseUrl}/order/${order.token}?paid=1`,
        cancel_url: `${cfg.baseUrl}/cart`,
      });
      db.run('UPDATE orders SET stripe_session = ? WHERE id = ?', session.id, order.id);
      return session.url;
    } catch (err) {
      log.error('Stripe checkout failed:', err.message);
      throw new UserError('We could not start checkout. Please try again in a minute.');
    }
  }

  // Safe to call many times: Stripe can deliver an event twice, and the thank-you page calls it too.
  function markPaid(id, d) {
    const { changes } = db.run(
      `UPDATE orders SET status='paid', paid_at=datetime('now'), email=?, name=?, phone=?, address=?, total=?, tax=?, payment_intent=? WHERE id=? AND status='pending'`,
      d.email ?? null, d.name ?? null, d.phone ?? null, JSON.stringify(d.address ?? {}), d.total, d.tax, d.payment_intent ?? null, id);
    if (!changes) return false;
    db.count('purchase');
    const o = byId(id);
    mail(o.email, `Order ${o.number} confirmed`, `Thanks for your order with ${cfg.storeName}.\n\nWe'll email you when it ships. Follow it here:\n${cfg.baseUrl}/order/${o.token}`);
    if (cfg.autoFulfill && cj && !o.demo) fulfill(id).catch((err) => log.error(`Auto-fulfil ${o.number}:`, err.message));
    return true;
  }

  function fromSession(s) {
    if (!['paid', 'no_payment_required'].includes(s.payment_status)) return false;
    const ship = s.collected_information?.shipping_details ?? s.shipping_details ?? {};
    return markPaid(Number(s.metadata?.order_id), {
      email: s.customer_details?.email, phone: s.customer_details?.phone,
      name: ship.name ?? s.customer_details?.name, address: ship.address ?? s.customer_details?.address,
      total: s.amount_total, tax: s.total_details?.amount_tax ?? 0,
      payment_intent: typeof s.payment_intent === 'string' ? s.payment_intent : s.payment_intent?.id,
    });
  }

  function handleEvent(event) {
    const obj = event.data.object;
    if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') fromSession(obj);
    if (event.type === 'checkout.session.expired') db.run(`UPDATE orders SET status='expired' WHERE id=? AND status='pending'`, Number(obj.metadata?.order_id));
    if (event.type === 'charge.refunded') recordRefund(typeof obj.payment_intent === 'string' ? obj.payment_intent : obj.payment_intent?.id, obj.amount_refunded);
  }

  function recordRefund(paymentIntent, amount) {
    if (!paymentIntent) return;
    db.run(`UPDATE orders SET refunded=MAX(refunded, ?1), status=CASE WHEN ?1 >= total THEN 'refunded' ELSE status END WHERE payment_intent=?2`, amount, paymentIntent);
  }

  // Covers a late or missing webhook when the shopper lands on the thank-you page.
  async function reconcile(order) {
    if (order.status !== 'pending' || !order.stripe_session || !stripe) return order;
    try { fromSession(await stripe.checkout.sessions.retrieve(order.stripe_session)); } catch (err) { log.error('Reconcile failed:', err.message); }
    return byId(order.id);
  }

  async function fulfill(id) {
    if (!cj) throw new UserError('Add your CJ API key first, or place this order with your supplier by hand.');
    const items = itemsOf(id);
    if (byId(id)?.demo) throw new UserError('This is a demo order, so it was not sent to the supplier.');
    if (items.some((i) => !i.supplier_vid)) throw new UserError('An item here is not linked to CJ. Place this order by hand.');
    // Claiming the row first means two clicks cannot place two orders.
    const { changes } = db.run(`UPDATE orders SET status='submitting', supplier_error=NULL WHERE id=? AND status='paid'`, id);
    if (!changes) throw new UserError('This order has already been sent or is not paid.');
    try {
      const r = await cj.createOrder(byId(id), items);
      db.run(`UPDATE orders SET supplier_order=?, carrier=?, status=CASE WHEN status='submitting' THEN 'ordered' ELSE status END WHERE id=?`, r.id, r.carrier, id);
    } catch (err) {
      db.run(`UPDATE orders SET supplier_error=?, status=CASE WHEN status='submitting' THEN 'paid' ELSE status END WHERE id=?`, err.message, id);
      throw new UserError(err.message);
    }
  }

  function ship(id, tracking, carrier) {
    const { changes } = db.run(`UPDATE orders SET status='shipped', tracking=?, carrier=COALESCE(?, carrier), shipped_at=datetime('now') WHERE id=? AND status IN ('paid','ordered')`, tracking, carrier || null, id);
    if (!changes) throw new UserError('Only paid orders that have not shipped can be marked as shipped.');
    const o = byId(id);
    mail(o.email, `Order ${o.number} is on its way`, `Good news: your ${cfg.storeName} order has shipped.\n\nCarrier: ${o.carrier || 'see tracking'}\nTracking number: ${tracking}\n\nOrder page: ${cfg.baseUrl}/order/${o.token}`);
  }

  async function refund(id) {
    const o = byId(id);
    if (!o || !['paid', 'ordered', 'shipped'].includes(o.status)) throw new UserError('This order cannot be refunded now.');
    if (o.demo) return db.run(`UPDATE orders SET status='refunded', refunded=total WHERE id=?`, id);
    if (!stripe || !o.payment_intent) throw new UserError('This order has no Stripe payment to refund.');
    try {
      await stripe.refunds.create({ payment_intent: o.payment_intent }, { idempotencyKey: `refund-${o.number}-${o.refunded}` });
    } catch (err) { throw new UserError(`Stripe: ${err.message}`); }
    recordRefund(o.payment_intent, o.total);
  }

  async function syncTracking() {
    if (!cj) return;
    for (const o of db.all(`SELECT * FROM orders WHERE status='ordered' AND supplier_order IS NOT NULL`)) {
      try { const t = await cj.tracking(o.supplier_order); if (t.number) ship(o.id, t.number, t.carrier); } catch (err) { log.error(`Tracking ${o.number}:`, err.message); }
      await pause();
    }
  }

  const pause = () => new Promise((r) => setTimeout(r, 1200)); // stay under CJ's rate limit

  // Turns a preview into a sellable draft with CJ's real options, photos, stock, cost and shipping.
  // For products already on sale it refreshes cost and stock and leaves the owner's prices alone.
  async function refreshProduct(id) {
    const p = db.get('SELECT * FROM products WHERE id = ?', id);
    if (!cj) throw new UserError('Set CJ_API_KEY first.');
    if (!p?.supplier_pid) throw new UserError('This product is not linked to CJ.');
    let live;
    try { live = await cj.product(p.supplier_pid); } catch (err) { throw new UserError(err.message); }
    if (!live.onSale || !live.variants.length) {
      db.run('UPDATE products SET active = 0 WHERE id = ?', id);
      throw new UserError('CJ no longer sells this product, so it is now a draft.');
    }
    const stocked = (v) => (v.stock === null || v.stock > 0 ? 1 : 0);
    if (p.sample) {
      let ship;
      try { ship = (await cj.freight([{ supplier_vid: live.variants[0].supplier_vid, qty: 1 }], cfg.shipCountries[0]))[0]?.cost; } catch (err) { throw new UserError(err.message); }
      if (!ship) throw new UserError(`CJ has no shipping price to ${cfg.shipCountries[0]} for this product.`);
      db.tx(() => {
        db.run('DELETE FROM variants WHERE product_id = ?', id);
        for (const v of live.variants) db.run('INSERT INTO variants (product_id,name,supplier_vid,cost,price,in_stock) VALUES (?,?,?,?,?,?)', id, v.name, v.supplier_vid, v.cost, suggestPrice(v.cost, ship), stocked(v));
        db.run('UPDATE products SET sample=0, active=0, ship_cost=?, images=?, supplier_title=?, supplier_text=? WHERE id=?', ship, live.images.length ? JSON.stringify(live.images) : p.images, live.title, live.text, id);
      });
      return 'Live data added. Check the listing against the supplier text, set your prices, then put it live.';
    }
    const byVid = new Map(live.variants.map((v) => [v.supplier_vid, v]));
    for (const v of db.all('SELECT * FROM variants WHERE product_id=? AND supplier_vid IS NOT NULL', id)) {
      const now = byVid.get(v.supplier_vid);
      db.run('UPDATE variants SET cost=?, in_stock=? WHERE id=?', now?.cost || v.cost, now ? stocked(now) : 0, v.id);
    }
    return 'Cost and stock are up to date.';
  }

  async function refreshMany(where) {
    const failed = [];
    const rows = db.all(`SELECT id, title FROM products WHERE supplier_pid IS NOT NULL AND ${where}`);
    for (const p of rows) {
      try { await refreshProduct(p.id); } catch (err) { failed.push(p.title); log.error(`CJ refresh ${p.title}:`, err.message); }
      await pause();
    }
    return { done: rows.length - failed.length, failed };
  }
  const syncCosts = async () => { if (cj) await refreshMany('active = 1 AND sample = 0'); };

  return { checkout, handleEvent, reconcile, fulfill, ship, refund, syncTracking, syncCosts, refreshProduct, refreshMany, itemsOf, byId };
}
