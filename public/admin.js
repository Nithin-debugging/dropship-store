const el = (tag, text) => Object.assign(document.createElement(tag), { textContent: text ?? '' });
document.querySelectorAll('[data-confirm]').forEach((f) => f.addEventListener('submit', (e) => { if (!confirm(f.dataset.confirm)) e.preventDefault(); }));

const form = document.querySelector('[data-product]');
if (form) {
  const calc = () => form.querySelectorAll('.variants tbody tr').forEach((tr) => {
    const price = +tr.querySelector('[data-price]').value || 0, cost = +tr.querySelector('[data-cost]').value || 0, cell = tr.querySelector('[data-profit]');
    if (!price) { cell.textContent = ''; return; }
    const p = price - cost - (+form.querySelector('[data-ship]').value || 0) - price * 0.029 - 0.3;
    cell.textContent = `${p.toFixed(2)} (${Math.round((p / price) * 100)}%)`; cell.className = p < 5 ? 'low' : '';
  });
  form.addEventListener('input', calc); calc();
}

const out = document.querySelector('[data-ai-out]');
document.querySelectorAll('[data-ai]').forEach((b) => b.addEventListener('click', async () => {
  const kind = b.dataset.ai, box = el('div'); box.className = 'ai';
  b.disabled = true; box.append(el('p', 'Writing. This can take up to a minute.')); out.replaceChildren(box);
  try {
    const r = await fetch(`/admin/api/ai/${kind}/${b.dataset.id}`, { method: 'POST' }), d = await r.json();
    if (!r.ok) throw new Error(d.error);
    box.replaceChildren();
    const list = (title, items, tag = 'ul') => { if (!items.length) return; const l = el(tag); items.forEach((i) => l.append(el('li', i))); box.append(el('h2', title), l); };
    if (kind === 'listing') {
      for (const k of ['title', 'tagline', 'description', 'seo_description', 'category']) form.elements[k].value = d[k];
      form.elements.bullets.value = d.bullets.join('\n');
      box.append(el('p', 'The form below is filled in. Read it, then save.'));
      list('Check before publishing', d.check_before_publishing);
    } else {
      box.append(el('h2', 'Is it worth advertising?'), el('p', d.verdict), el('h2', 'Who to target'), el('p', d.target_customer));
      d.ads.forEach((a) => box.append(el('h2', a.headline), el('p', a.body), el('p', `Angle: ${a.angle}`)));
      list('Video script', d.video_script, 'ol'); list('Search keywords', d.search_keywords);
    }
  } catch (err) { const p = el('p', err.message || 'That did not work. Try again.'); p.className = 'err'; box.replaceChildren(p); }
  b.disabled = false;
}));
