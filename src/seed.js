import { loadConfig } from './config.js';
import { openDb, insertProduct } from './db.js';
import { starters } from './catalog.js';

// Adds real CJ products as previews. They cannot be sold with a live Stripe key until live data is fetched.
export function seed(db) {
  // Clear out the invented samples that earlier versions added.
  db.run('DELETE FROM products WHERE sample = 1 AND supplier_pid IS NULL');
  let added = 0;
  for (const s of starters) {
    if (db.get('SELECT 1 FROM products WHERE supplier_pid = ?', s.pid)) continue;
    insertProduct(db, {
      title: s.title, tagline: s.tagline, category: s.category, description: s.description, bullets: s.bullets, seo_description: s.tagline,
      images: [`/art/${s.art}.svg`], supplier_pid: s.pid, ship_cost: s.ship_guess ?? 0, sample: true, active: s.cost !== null,
      variants: s.options.map((name) => ({ name, cost: s.cost ?? 0, price: s.price ?? 0 })),
    });
    added++;
  }
  return added;
}
if (import.meta.filename === process.argv[1]) {
  const n = seed(openDb(loadConfig().dbPath));
  console.log(n ? `Added ${n} starter products from CJ Dropshipping.` : 'The starter products are already there.');
}
