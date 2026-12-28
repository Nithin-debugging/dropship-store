const $ = (s, r = document) => r.querySelector(s);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const post = async (url, body) => {
  let r, d;
  try { r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); d = await r.json(); } catch { throw new Error('We could not reach the shop. Check your connection and try again.'); }
  if (!r.ok) throw new Error(d.error || 'Something went wrong. Please try again.');
  return d;
};

// --- cart, kept in this browser ---
const load = () => { try { const c = JSON.parse(localStorage.getItem('cart')); return Array.isArray(c) ? c : []; } catch { return []; } };
const save = (c) => { try { localStorage.setItem('cart', JSON.stringify(c)); } catch { /* storage is off */ } badge(); };
const badge = () => { const n = load().reduce((s, i) => s + i.qty, 0), b = $('[data-cart-count]'); if (b) { b.textContent = n; b.hidden = !n; } };
if ($('[data-clear-cart]')) save([]);
badge();

const add = $('[data-add]');
if (add) {
  add.addEventListener('change', (e) => { if (e.target.dataset.price) $('[data-price]').textContent = e.target.dataset.price; });
  add.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = new FormData(add), variant_id = Number(f.get('variant')), qty = Number(f.get('qty')), cart = load();
    const line = cart.find((i) => i.variant_id === variant_id);
    if (line) line.qty = Math.min(10, line.qty + qty); else cart.push({ variant_id, qty });
    save(cart);
    $('[data-added]').replaceChildren('Added. ', el('a', { href: '/cart', textContent: 'Go to cart' }));
    post('/api/cart', { items: [], added: true }).catch(() => {});
  });
}
document.querySelectorAll('[data-img]').forEach((b) => b.addEventListener('click', () => { $('[data-main]').src = b.dataset.img; }));

const box = $('[data-cart]');
async function drawCart() {
  let c;
  try { c = await post('/api/cart', { items: load() }); } catch (err) { return box.replaceChildren(el('p', { className: 'err', textContent: err.message })); }
  save(c.items.map(({ variant_id, qty }) => ({ variant_id, qty })));
  if (!c.items.length) return box.replaceChildren(el('p', { textContent: 'Nothing in here yet.' }), el('a', { className: 'btn', href: '/#shop', textContent: 'Look around the shop' }));
  const set = (id, qty) => { save(load().map((i) => (i.variant_id === id ? { ...i, qty } : i)).filter((i) => i.qty > 0)); drawCart(); };
  const lines = c.items.map((i) => {
    const sel = el('select', { ariaLabel: `Quantity of ${i.title}` }, ...Array.from({ length: 10 }, (_, n) => el('option', { value: n + 1, textContent: n + 1 })));
    sel.value = i.qty; sel.onchange = () => set(i.variant_id, Number(sel.value));
    return el('div', { className: 'line' }, el('img', { src: i.image || '/art/blank.svg', alt: '' }),
      el('div', {}, el('p', {}, el('a', { href: `/p/${i.slug}`, textContent: i.title }), i.variant === 'Standard' ? '' : `, ${i.variant}`), el('div', { className: 'row' }, sel, el('button', { className: 'link', textContent: 'Remove', onclick: () => set(i.variant_id, 0) }))),
      el('p', { textContent: i.line }));
  });
  const row = (k, v, cls = '') => [el('dt', { className: cls, textContent: k }), el('dd', { className: cls, textContent: v })];
  const err = el('p', { className: 'err', role: 'alert' });
  const btn = el('button', { className: 'btn', textContent: 'Check out' });
  btn.onclick = async () => {
    btn.disabled = true; err.textContent = '';
    try { location.href = (await post('/api/checkout', { items: load() })).url; } catch (e) { err.textContent = e.message; btn.disabled = false; }
  };
  box.replaceChildren(...lines, el('dl', { className: 'totals' }, ...row('Subtotal', c.subtotal), ...row('Shipping', c.shipping), ...row('Total', c.total, 't')),
    ...(c.toFree ? [el('p', { textContent: `Add ${c.toFree} more for free shipping.` })] : []), err, btn);
}
if (box) drawCart();
addEventListener('pageshow', (e) => { if (e.persisted) { badge(); if (box) drawCart(); } });

// --- assistant ---
const chat = $('#chat');
if (chat) {
  const open = $('[data-chat-open]'), log = $('[data-chat-log]'), form = $('[data-chat-form]'), history = [];
  const show = (on) => { chat.hidden = !on; open.hidden = on; open.ariaExpanded = String(on); (on ? form.m : open).focus(); };
  open.onclick = () => show(true); $('[data-chat-close]').onclick = () => show(false);
  chat.addEventListener('keydown', (e) => { if (e.key === 'Escape') show(false); });
  const say = (cls, text) => { const p = el('p', { className: `msg ${cls}`, textContent: text }); log.append(p); log.scrollTop = log.scrollHeight; return p; };
  let busy = false;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = form.m.value.trim(); if (!text || busy) return;
    busy = true; form.m.value = ''; say('me', text); history.push({ role: 'user', content: text });
    const wait = say('bot', 'Looking…');
    try {
      const r = await post('/api/chat', { messages: history.slice(-9) });
      wait.textContent = r.reply; history.push({ role: 'assistant', content: r.reply });
      r.products.forEach((p) => log.append(el('a', { href: p.url, textContent: `${p.title}, ${p.price}` })));
    } catch (err) { wait.textContent = err.message; history.pop(); }
    log.scrollTop = log.scrollHeight; busy = false;
  });
}
