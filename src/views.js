import { starterUrl } from './catalog.js';
import { estFee, profit } from './orders.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const json = (o) => JSON.stringify(o).replace(/</g, '\\u003c');

export function createViews(cfg, { hasAi, hasCj }) {
  const fmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: cfg.currency.toUpperCase() });
  const money = (c) => fmt.format(c / 100);
  const abs = (u) => (/^https?:/.test(u) ? u : cfg.baseUrl + u);
  const paras = (t) => String(t).split(/\n\s*\n/).filter(Boolean).map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
  const fromPrice = (p) => {
    const prices = p.variants.map((v) => v.price), min = Math.min(...prices);
    return (Math.max(...prices) > min ? 'From ' : '') + money(min);
  };
  const delivery = `${cfg.deliveryMin} to ${cfg.deliveryMax} business days`;

  const head = (title, { desc = '', image = '', path = '', noindex = false, extra = '' } = {}) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
${desc ? `<meta name="description" content="${esc(desc)}"><meta property="og:description" content="${esc(desc)}">` : ''}
<meta property="og:title" content="${esc(title)}">${image ? `<meta property="og:image" content="${esc(abs(image))}">` : ''}
${noindex ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${esc(cfg.baseUrl + path)}">`}
<link rel="icon" href="/favicon.svg"><link rel="stylesheet" href="/style.css">${extra}</head>`;

  const page = (title, body, opts) => `${head(title, opts)}
<body>
<a class="skip" href="#main">Skip to content</a>
${cfg.demoCheckout ? '<p class="notice">Demo mode: checkout is simulated and no money moves. Add a Stripe key to take payments.</p>' : ''}
<header class="top"><a class="brand" href="/">${esc(cfg.storeName)}</a>
<nav aria-label="Main"><a href="/#shop">Shop</a><a href="/track">Track order</a><a href="/cart">Cart <span class="count" data-cart-count hidden></span></a></nav></header>
<main id="main">${body}</main>
<footer class="foot"><nav aria-label="Policies"><a href="/shipping">Shipping</a><a href="/returns">Returns</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="/contact">Contact</a></nav>
<p>${esc(cfg.businessName || cfg.storeName)}</p></footer>
${hasAi ? `<button class="chat-open" data-chat-open aria-expanded="false" aria-controls="chat">Help me choose</button>
<section class="chat" id="chat" hidden aria-label="AI shopping assistant"><header><strong>Shopping assistant</strong><button data-chat-close aria-label="Close chat">Close</button></header>
<div class="log" data-chat-log role="log" aria-live="polite"><p class="msg bot">I'm an AI assistant. Tell me what's cluttering your desk, or ask about shipping and returns.</p></div>
<form data-chat-form><label class="vh" for="chat-in">Message</label><input id="chat-in" name="m" maxlength="500" autocomplete="off" placeholder="My cables are a mess" required><button>Send</button></form></section>` : ''}
<script src="/app.js" defer></script></body></html>`;

  const card = (p) => `<li class="card"><a href="/p/${esc(p.slug)}"><span class="pic"><img src="${esc(p.images[0] || '/art/blank.svg')}" alt="" loading="lazy" width="600" height="600"></span>
<span class="card-t">${esc(p.title)}</span><span class="price">${fromPrice(p)}</span></a></li>`;

  const v = {
    money,
    page,
    home(products, category) {
      const cats = [...new Set(products.map((p) => p.category))];
      const shown = category ? products.filter((p) => p.category === category) : products;
      return page(cfg.storeName, `
<section class="hero"><div><h1>${esc(cfg.headline)}</h1><p>${esc(cfg.intro)}</p><a class="btn" href="#shop">See everything</a></div>
<div class="shelf" aria-hidden="true">${products.slice(0, 3).map((p) => `<img src="${esc(p.images[0] || '/art/blank.svg')}" alt="" width="600" height="600">`).join('')}</div></section>
<section id="shop" class="shop"><div class="shop-h"><h2>${esc(category || 'Everything')}</h2>
${cats.length > 1 ? `<nav aria-label="Categories"><a href="/#shop" ${!category ? 'aria-current="page"' : ''}>All</a>${cats.map((c) => `<a href="/?c=${encodeURIComponent(c)}#shop" ${c === category ? 'aria-current="page"' : ''}>${esc(c)}</a>`).join('')}</nav>` : ''}</div>
${shown.length ? `<ul class="grid">${shown.map(card).join('')}</ul>` : '<p>Nothing here yet. New products are on the way.</p>'}</section>
<section class="facts"><div><h2>Delivery</h2><p>Orders usually arrive in ${delivery}. Shipping is ${money(cfg.shippingFee)}, or free from ${money(cfg.freeShippingOver)}.</p></div>
<div><h2>Returns</h2><p>Not right for your desk? You have ${cfg.returnDays} days after delivery to return it. <a href="/returns">How returns work</a></p></div></section>`,
      { desc: cfg.intro, path: '/', image: products[0]?.images[0] });
    },

    product(p, related) {
      const ld = { '@context': 'https://schema.org', '@type': 'Product', name: p.title, description: p.seo_description || p.tagline, image: p.images.map(abs), sku: String(p.id),
        offers: p.variants.map((x) => ({ '@type': 'Offer', name: x.name, price: (x.price / 100).toFixed(2), priceCurrency: cfg.currency.toUpperCase(), availability: 'https://schema.org/InStock', url: `${cfg.baseUrl}/p/${p.slug}` })) };
      return page(`${p.title} | ${cfg.storeName}`, `
<article class="product"><div class="gallery"><span class="pic"><img data-main src="${esc(p.images[0] || '/art/blank.svg')}" alt="${esc(p.title)}" width="900" height="900"></span>
${p.images.length > 1 ? `<div class="thumbs">${p.images.map((u, i) => `<button data-img="${esc(u)}" aria-label="Show photo ${i + 1}"><img src="${esc(u)}" alt="" width="90" height="90" loading="lazy"></button>`).join('')}</div>` : ''}</div>
<div class="buy"><h1>${esc(p.title)}</h1>${p.tagline ? `<p class="lede">${esc(p.tagline)}</p>` : ''}
${p.sample ? '<p class="preview">Preview: not on sale yet. The picture is an illustration, and the price may change.</p>' : ''}<p class="price big" data-price>${money(p.variants[0].price)}</p>
<form data-add>${p.variants.length > 1 ? `<fieldset><legend>Option</legend>${p.variants.map((x, i) => `<label class="opt"><input type="radio" name="variant" value="${x.id}" data-price="${esc(money(x.price))}" ${i ? '' : 'checked'}><span>${esc(x.name)}</span></label>`).join('')}</fieldset>` : `<input type="hidden" name="variant" value="${p.variants[0].id}">`}
<div class="row"><label>Quantity <select name="qty">${[1, 2, 3, 4, 5].map((n) => `<option>${n}</option>`).join('')}</select></label><button class="btn">Add to cart</button></div><p data-added role="status"></p></form>
<p class="ship">Arrives in ${delivery}. ${money(cfg.shippingFee)} shipping, free from ${money(cfg.freeShippingOver)}. ${cfg.returnDays}-day returns.</p>
${p.bullets.length ? `<ul class="bullets">${p.bullets.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>` : ''}<div class="desc">${paras(p.description)}</div></div></article>
${related.length ? `<section class="shop"><h2>Goes well with it</h2><ul class="grid">${related.map(card).join('')}</ul></section>` : ''}`,
      { desc: p.seo_description || p.tagline, image: p.images[0], path: `/p/${p.slug}`, noindex: !!p.sample, extra: `<script type="application/ld+json">${json(ld)}</script>` });
    },

    cart: () => page(`Cart | ${cfg.storeName}`, `<section class="narrow"><h1>Your cart</h1><div data-cart><p>Loading your cart.</p></div><noscript><p>The cart needs JavaScript turned on.</p></noscript></section>`, { noindex: true }),

    order(o, items, justPaid) {
      const a = o.address ? JSON.parse(o.address) : {};
      const text = { pending: ['Waiting for payment', 'We have not received your payment confirmation yet. If you just paid, refresh this page in a minute.'], expired: ['Checkout expired', 'This order was never paid, so nothing was charged.'], paid: ['Order confirmed', 'We are getting it ready.'], submitting: ['Order confirmed', 'We are getting it ready.'], ordered: ['Being prepared', 'Your order is with our warehouse partner. We will email tracking details when it ships.'], shipped: ['On its way', 'Your order has shipped.'], refunded: ['Refunded', 'Your money is on its way back. Banks usually take 5 to 10 days.'] }[o.status];
      return page(`Order ${o.number}`, `<section class="narrow"${justPaid && o.paid_at ? ' data-clear-cart' : ''}><h1>${text[0]}</h1><p>${text[1]}</p>
<p>Order <strong>${esc(o.number)}</strong></p>${o.tracking ? `<p>${esc(o.carrier || 'Tracking')}: <a href="https://t.17track.net/en#nums=${encodeURIComponent(o.tracking)}" rel="noopener" target="_blank">${esc(o.tracking)}</a></p>` : ''}
<table class="lines"><tbody>${items.map((i) => `<tr><td>${esc(i.title)}${i.variant !== 'Standard' ? `, ${esc(i.variant)}` : ''}</td><td>× ${i.qty}</td><td>${money(i.price * i.qty)}</td></tr>`).join('')}
<tr><td colspan="2">Shipping</td><td>${o.shipping ? money(o.shipping) : "Free"}</td></tr>${o.tax ? `<tr><td colspan="2">Tax</td><td>${money(o.tax)}</td></tr>` : ''}<tr class="sum"><td colspan="2">Total</td><td>${money(o.total)}</td></tr></tbody></table>
${a.city ? `<p>Shipping to ${esc(o.name)}, ${esc([a.city, a.state, a.country].filter(Boolean).join(', '))}</p>` : ''}</section>`, { noindex: true });
    },

    track: (error) => page(`Track order | ${cfg.storeName}`, `<section class="narrow"><h1>Track your order</h1><form method="post" action="/track" class="stack">
<label>Order number <input name="number" required placeholder="T1A2B3C4D" autocomplete="off"></label><label>Email <input type="email" name="email" required autocomplete="email"></label>
${error ? `<p class="err" role="alert">${esc(error)}</p>` : ''}<button class="btn">Find order</button></form></section>`, { path: '/track' }),

    policy(key) {
      const contact = cfg.supportEmail ? `<a href="mailto:${esc(cfg.supportEmail)}">${esc(cfg.supportEmail)}</a>` : '<strong>[support email not set]</strong>';
      const who = esc(cfg.businessName || cfg.storeName);
      const d = {
        shipping: ['Shipping', `<p>We ship to: ${esc(cfg.shipCountries.map((c) => new Intl.DisplayNames(['en'], { type: 'region' }).of(c)).join(', '))}.</p><p>Orders usually arrive in ${delivery}, including the time needed to prepare them. Products ship directly from our suppliers' warehouses, some of which are overseas, and items in one order can arrive separately.</p><p>Shipping costs ${money(cfg.shippingFee)}, or nothing on orders of ${money(cfg.freeShippingOver)} or more.</p><p>If we can't ship in the time we promised, we will tell you, and you can cancel for a full refund. If your order has not arrived after ${cfg.deliveryMax} business days, write to ${contact}.</p>`],
        returns: ['Returns and refunds', `<p>You can return an unused item within ${cfg.returnDays} days of delivery. Write to ${contact} with your order number first, and we will send you the return address.</p><p>If an item arrives damaged, faulty or wrong, send us a photo. We will replace or refund it, and you won't pay for return postage. For other returns, the buyer pays return postage.</p><p>Refunds go back to the card you paid with once we have received and checked the return.</p>`],
        privacy: ['Privacy', `<p>${who} collects what we need to deliver your order: your name, email, phone number, address and what you bought.</p><p>We share it with Stripe, which processes payments, and with the suppliers and carriers that ship your order. We never see or store your card number.</p>${hasAi ? '<p>Messages you send to the shopping assistant are processed by Anthropic to write a reply. Please don\'t put personal details in the chat.</p>' : ''}<p>Your cart is stored in your own browser. We count page views in total and don't use advertising cookies.</p><p>To see, correct or delete your information, write to ${contact}.</p>`],
        terms: ['Terms', `<p>By ordering you agree to buy the listed items at the price shown at checkout. If we can't supply an item, or a price was clearly wrong, we will cancel the order and refund you in full.</p><p>Product colours can look slightly different on your screen.</p><p>Nothing here limits the rights you have under consumer law where you live.</p><p>This shop is run by ${who}${cfg.businessAddress ? `, ${esc(cfg.businessAddress)}` : ''}.</p>`],
        contact: ['Contact', `<p>Email ${contact}. If it's about an order, include the order number.</p>${cfg.businessAddress ? `<p>${who}<br>${esc(cfg.businessAddress)}</p>` : ''}`],
      }[key];
      return page(`${d[0]} | ${cfg.storeName}`, `<section class="narrow prose"><h1>${d[0]}</h1>${d[1]}</section>`, { path: `/${key}` });
    },
    message: (title, text) => page(title, `<section class="narrow"><h1>${esc(title)}</h1><p>${esc(text)}</p><p><a href="/">Back to the shop</a></p></section>`, { noindex: true }),
  };

  // ---------- admin ----------
  const admin = (title, body, flash) => `${head(`${title} | Admin`, { noindex: true })}<body class="admin"><header class="top"><a class="brand" href="/admin">${esc(cfg.storeName)} admin</a>
<nav aria-label="Admin"><a href="/admin">Overview</a><a href="/admin/orders">Orders</a><a href="/admin/products">Products</a><a href="/" target="_blank">View shop</a><form method="post" action="/admin/logout"><button class="link">Log out</button></form></nav></header>
<main id="main">${flash ? `<p class="flash" role="status">${esc(flash)}</p>` : ''}${body}</main><script src="/admin.js" defer></script></body></html>`;
  const label = { pending: 'Not paid', expired: 'Abandoned', paid: 'To fulfil', submitting: 'Sending', ordered: 'At supplier', shipped: 'Shipped', refunded: 'Refunded' };
  const margin = (p, x) => x.price - x.cost - p.ship_cost - estFee(x.price);
  const orderTable = (orders) => orders.length ? `<div class="scroll"><table><thead><tr><th>Order</th><th>Placed (UTC)</th><th>Customer</th><th>Status</th><th>Total</th><th>Est. profit</th></tr></thead><tbody>${orders.map((o) => `<tr><td><a href="/admin/orders/${o.id}">${esc(o.number)}</a>${o.demo ? ' (demo)' : ''}</td><td>${esc(o.created_at.slice(0, 16))}</td><td>${esc(o.name || o.email || '')}</td><td><span class="tag ${o.status}">${label[o.status]}</span></td><td>${money(o.total)}</td><td>${o.paid_at ? money(profit(o)) : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p>No orders yet.</p>';

  v.admin = {
    login: (error) => `${head('Admin login', { noindex: true })}<body class="admin"><main id="main"><section class="narrow"><h1>${esc(cfg.storeName)} admin</h1><form method="post" action="/admin/login" class="stack"><label>Password <input type="password" name="password" required autofocus autocomplete="current-password"></label>${error ? `<p class="err" role="alert">${esc(error)}</p>` : ''}<button class="btn">Log in</button></form></section></main></body></html>`,

    overview(s, checks, orders, flash) {
      const rate = (a, b) => (b ? `${((a / b) * 100).toFixed(1)}%` : 'n/a');
      const open = checks.filter((c) => !c.ok);
      return admin('Overview', `<h1>Last 30 days</h1><dl class="stats"><div><dt>Sales</dt><dd>${money(s.revenue)}</dd></div><div><dt>Est. profit before ads</dt><dd>${money(s.profit)}</dd></div><div><dt>Orders</dt><dd>${s.orders}</dd></div><div><dt>Average order</dt><dd>${money(s.orders ? s.revenue / s.orders : 0)}</dd></div></dl>
<p>${s.view} product views, ${s.cart} adds to cart (${rate(s.cart, s.view)} of views), ${s.checkout} checkouts started, ${s.purchase} purchases (${rate(s.purchase, s.view)} of views). View counts can include some bots. Demo orders are left out of sales.</p>
${open.length ? `<h2>Before you can sell (${checks.length - open.length} of ${checks.length} done)</h2><ul class="checks">${open.map((c) => `<li><strong>${esc(c.name)}</strong> ${esc(c.how)}</li>`).join('')}</ul>` : ''}
<h2>Recent orders</h2>${orderTable(orders)}`, flash);
    },
    orders: (orders, flash) => admin('Orders', `<h1>Orders</h1>${orderTable(orders)}`, flash),
    order(o, items, flash) {
      const a = o.address ? JSON.parse(o.address) : {};
      const btn = (action, text, confirm) => `<form method="post" action="/admin/orders/${o.id}/${action}"${confirm ? ` data-confirm="${esc(confirm)}"` : ''}><button class="btn${action === 'refund' ? ' quiet' : ''}">${text}</button></form>`;
      return admin(o.number, `<h1>Order ${esc(o.number)} <span class="tag ${o.status}">${label[o.status]}</span></h1>
${o.supplier_error ? `<p class="err">Supplier error: ${esc(o.supplier_error)}</p>` : ''}
<table><thead><tr><th>Item</th><th>Supplier variant</th><th>Qty</th><th>Price</th><th>Cost</th></tr></thead><tbody>${items.map((i) => `<tr><td>${esc(i.title)}, ${esc(i.variant)}</td><td>${esc(i.supplier_vid || 'not linked')}</td><td>${i.qty}</td><td>${money(i.price)}</td><td>${money(i.cost)}</td></tr>`).join('')}</tbody></table>
<div class="cols"><div><h2>Ship to</h2><p>${[o.name, a.line1, a.line2, [a.city, a.state, a.postal_code].filter(Boolean).join(', '), a.country, o.phone, o.email].filter(Boolean).map(esc).join('<br>') || 'No address yet'}</p></div>
<div><h2>Money</h2><p>Customer paid ${money(o.paid_at ? o.total : 0)}<br>Tax collected ${money(o.tax)}<br>Product and supplier shipping ${money(o.supplier_cost)}<br>Card fee (estimate) ${money(estFee(o.total))}<br>Refunded ${money(o.refunded)}<br><strong>Profit ${money(o.paid_at ? profit(o) : 0)}</strong></p></div>
<div><h2>Supplier</h2><p>Order ID ${esc(o.supplier_order || 'none')}<br>Carrier ${esc(o.carrier || 'none')}<br>Tracking ${esc(o.tracking || 'none')}</p></div></div>
<div class="actions">${o.status === 'paid' && hasCj ? btn('fulfill', 'Send to CJ', cfg.cjPayFromBalance ? 'Create this order at CJ and pay from your CJ balance?' : 'Create this order at CJ? You will pay for it in your CJ account.') : ''}
${['paid', 'ordered', 'shipped'].includes(o.status) ? btn('refund', 'Refund in full', `Refund ${money(o.total - o.refunded)} to the customer? This does not cancel the supplier order.`) : ''}</div>
${['paid', 'ordered'].includes(o.status) ? `<h2>Mark as shipped</h2><form method="post" action="/admin/orders/${o.id}/ship" class="inline"><label>Tracking number <input name="tracking" required></label><label>Carrier <input name="carrier"></label><button class="btn">Save and email customer</button></form>` : ''}
<p><a href="/order/${esc(o.token)}" target="_blank">See what the customer sees</a></p>`, flash);
    },
    products: (products, flash) => admin('Products', `<div class="shop-h"><h1>Products</h1><a class="btn" href="/admin/products/new">Add product</a></div>
<div class="actions"><form method="post" action="/admin/starters"><button class="btn quiet">Add starter products</button></form>${hasCj && products.some((p) => p.sample && p.supplier_pid) ? '<form method="post" action="/admin/refresh"><button class="btn">Get live data for previews</button></form>' : ''}</div>
${products.length ? `<div class="scroll"><table><thead><tr><th>Product</th><th>Status</th><th>Price</th><th>Lowest profit per sale</th></tr></thead><tbody>${products.map((p) => { const act = p.variants.filter((x) => x.active); const m = act.length ? Math.min(...act.map((x) => margin(p, x))) : null; return `<tr><td><a href="/admin/products/${p.id}">${esc(p.title)}</a>${p.sample ? ' (preview)' : ''}</td><td><span class="tag ${p.active ? 'shipped' : ''}">${p.active ? 'Live' : 'Draft'}</span></td><td>${act.length ? fromPrice({ variants: act }) : 'No options'}</td><td class="${m !== null && m < 500 ? 'low' : ''}">${m === null ? '' : money(m)}</td></tr>`; }).join('')}</tbody></table></div><p>Profit is after product cost, supplier shipping and card fees, and before ads. It ignores any shipping fee the customer pays.</p>` : '<p>No products yet.</p>'}`, flash),
    newProduct: (results, q, flash) => admin('Add product', `<h1>Add product</h1><h2>Import from CJ</h2>
${hasCj ? `<form class="inline" action="/admin/products/new"><label>Search CJ <input name="q" value="${esc(q)}" required></label><button class="btn">Search</button></form>
<form class="inline" method="post" action="/admin/products/import"><label>Or paste a CJ product ID <input name="pid" required></label><button class="btn">Import</button></form>
${results ? (results.length ? `<ul class="grid results">${results.map((r) => `<li class="card">${r.image ? `<img src="${esc(r.image)}" alt="" loading="lazy">` : ''}<span>${esc(r.title)}</span><span class="price">Costs ${money(r.cost)}</span><form method="post" action="/admin/products/import"><input type="hidden" name="pid" value="${esc(r.pid)}"><button class="btn">Import as draft</button></form></li>`).join('')}</ul>` : '<p>CJ returned no matches. Try fewer words.</p>') : ''}` : '<p>Set <code>CJ_API_KEY</code> to search and import supplier products here.</p>'}
<h2>Or enter it by hand</h2><form method="post" action="/admin/products" class="stack"><label>Title <input name="title" required maxlength="120"></label><label>Supplier description, for the AI to work from <textarea name="supplier_text" rows="5"></textarea></label><div class="row"><label>Your cost <input name="cost" type="number" step="0.01" min="0" required></label><label>Supplier shipping <input name="ship_cost" type="number" step="0.01" min="0" value="0"></label></div><button class="btn">Create draft</button></form>`, flash),
    product: (p, flash) => admin(p.title, `<h1>${esc(p.title)}</h1>
<div class="actions">${hasAi ? `<button class="btn" data-ai="listing" data-id="${p.id}">Write listing with AI</button><button class="btn quiet" data-ai="ads" data-id="${p.id}">Make ads with AI</button>` : '<p>Set <code>ANTHROPIC_API_KEY</code> to write listings and ads with AI.</p>'}${p.active ? `<a href="/p/${esc(p.slug)}" target="_blank">See it in the shop</a>` : ''}${starterUrl(p.supplier_pid) ? `<a href="${esc(starterUrl(p.supplier_pid))}" target="_blank" rel="noopener">See it at CJ</a>` : ''}</div>
${p.supplier_pid ? (hasCj ? `<form method="post" action="/admin/products/${p.id}/refresh"><button class="btn quiet">${p.sample ? 'Get live data from CJ' : 'Refresh cost and stock'}</button></form>` : '<p>Set <code>CJ_API_KEY</code> to fetch live cost, stock and photos.</p>') : ''}
${p.sample ? '<p class="err">Preview: shipping cost is a guess and the picture is an illustration. It cannot be sold with a live Stripe key.</p>' : ''}<div data-ai-out role="status"></div>
<form method="post" action="/admin/products/${p.id}" class="stack wide" data-product>
<label>Title <input name="title" value="${esc(p.title)}" required maxlength="120"></label><label>Tagline <input name="tagline" value="${esc(p.tagline)}"></label>
<label>Description <textarea name="description" rows="8">${esc(p.description)}</textarea></label><label>Key facts, one per line <textarea name="bullets" rows="5">${esc(p.bullets.join('\n'))}</textarea></label>
<label>Search engine description <input name="seo_description" value="${esc(p.seo_description)}" maxlength="200"></label><label>Category <input name="category" value="${esc(p.category)}" required></label>
<label>Image addresses, one per line <textarea name="images" rows="4">${esc(p.images.join('\n'))}</textarea></label>
<label>Supplier shipping cost per item <input name="ship_cost" type="number" step="0.01" min="0" value="${(p.ship_cost / 100).toFixed(2)}" data-ship></label>
<div class="scroll"><table class="variants"><thead><tr><th>Sell</th><th>Option</th><th>CJ variant ID</th><th>Cost</th><th>Price</th><th>Profit</th></tr></thead><tbody>
${[...p.variants, { id: 'new', name: '', supplier_vid: '', cost: 0, price: 0, active: 0 }].map((x) => `<tr><td><input type="checkbox" aria-label="Sell this option" name="v_${x.id}_active" value="1" ${x.active ? 'checked' : ''}></td><td><input aria-label="Option name" name="v_${x.id}_name" value="${esc(x.name)}" ${x.id === 'new' ? 'placeholder="Add an option"' : 'required'}></td><td><input aria-label="CJ variant ID" name="v_${x.id}_vid" value="${esc(x.supplier_vid || '')}"></td><td><input aria-label="Cost" data-cost type="number" step="0.01" min="0" name="v_${x.id}_cost" value="${(x.cost / 100).toFixed(2)}"></td><td><input aria-label="Price" data-price type="number" step="0.01" min="0" name="v_${x.id}_price" value="${(x.price / 100).toFixed(2)}"></td><td><span data-profit></span>${x.id !== 'new' && !x.in_stock ? ' Out of stock at CJ' : ''}</td></tr>`).join('')}</tbody></table></div>
<label class="check"><input type="checkbox" name="active" value="1" ${p.active ? 'checked' : ''}> Live in the shop</label><button class="btn">Save</button></form>
<form method="post" action="/admin/products/${p.id}/delete" data-confirm="Delete this product? Past orders keep their details."><button class="btn quiet">Delete product</button></form>
${p.supplier_text ? `<details><summary>Original supplier text</summary><p>${esc(p.supplier_title)}</p>${paras(p.supplier_text)}</details>` : ''}`, flash),
  };
  return v;
}
