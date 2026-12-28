import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function openDb(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      tagline TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      bullets TEXT NOT NULL DEFAULT '[]',
      seo_description TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'Other',
      images TEXT NOT NULL DEFAULT '[]',
      supplier_pid TEXT,
      supplier_title TEXT NOT NULL DEFAULT '',
      supplier_text TEXT NOT NULL DEFAULT '',
      ship_cost INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 0,
      sample INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS variants (
      id INTEGER PRIMARY KEY,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      supplier_vid TEXT,
      cost INTEGER NOT NULL DEFAULT 0,
      price INTEGER NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      in_stock INTEGER NOT NULL DEFAULT 1
    );
    CREATE INDEX IF NOT EXISTS variants_product ON variants(product_id);
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY,
      number TEXT NOT NULL UNIQUE,
      token TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'pending',
      demo INTEGER NOT NULL DEFAULT 0,
      email TEXT,
      name TEXT,
      phone TEXT,
      address TEXT,
      subtotal INTEGER NOT NULL,
      shipping INTEGER NOT NULL,
      tax INTEGER NOT NULL DEFAULT 0,
      total INTEGER NOT NULL,
      supplier_cost INTEGER NOT NULL DEFAULT 0,
      refunded INTEGER NOT NULL DEFAULT 0,
      stripe_session TEXT,
      payment_intent TEXT,
      supplier_order TEXT,
      supplier_error TEXT,
      carrier TEXT,
      tracking TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      paid_at TEXT,
      shipped_at TEXT
    );
    CREATE INDEX IF NOT EXISTS orders_pi ON orders(payment_intent);
    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      product_id INTEGER,
      title TEXT NOT NULL,
      variant TEXT NOT NULL,
      supplier_vid TEXT,
      qty INTEGER NOT NULL,
      price INTEGER NOT NULL,
      cost INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS daily (
      day TEXT NOT NULL, metric TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (day, metric)
    );
    CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, expires INTEGER NOT NULL);
  `);

  // Databases made before stock tracking lack this column.
  if (!db.prepare('PRAGMA table_info(variants)').all().some((c) => c.name === 'in_stock')) db.exec('ALTER TABLE variants ADD COLUMN in_stock INTEGER NOT NULL DEFAULT 1');

  const q = {};
  const prep = (sql) => (q[sql] ??= db.prepare(sql));
  const api = {
    raw: db,
    all: (sql, ...a) => prep(sql).all(...a),
    get: (sql, ...a) => prep(sql).get(...a),
    run: (sql, ...a) => prep(sql).run(...a),
    tx(fn) {
      db.exec('BEGIN IMMEDIATE');
      try { const r = fn(); db.exec('COMMIT'); return r; } catch (err) { db.exec('ROLLBACK'); throw err; }
    },
    count(metric) {
      api.run(`INSERT INTO daily VALUES (date('now'), ?, 1) ON CONFLICT(day, metric) DO UPDATE SET n = n + 1`, metric);
    },
    today: (metric) => api.get(`SELECT n FROM daily WHERE day = date('now') AND metric = ?`, metric)?.n ?? 0,
    kvGet: (k) => { const r = api.get('SELECT value FROM kv WHERE key = ?', k); return r ? JSON.parse(r.value) : null; },
    kvSet: (k, v) => api.run('INSERT INTO kv VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, JSON.stringify(v)),
  };
  return api;
}

const hydrate = (db, p, onlyActive) => p && {
  ...p,
  bullets: JSON.parse(p.bullets),
  images: JSON.parse(p.images),
  variants: db.all(`SELECT * FROM variants WHERE product_id = ? ${onlyActive ? 'AND active = 1 AND in_stock = 1' : ''} ORDER BY id`, p.id),
};

export const listProducts = (db) =>
  db.all('SELECT * FROM products WHERE active = 1 ORDER BY id').map((p) => hydrate(db, p, true)).filter((p) => p.variants.length);
export const listAllProducts = (db) => db.all('SELECT * FROM products ORDER BY id DESC').map((p) => hydrate(db, p, false));
export const productBySlug = (db, slug) => {
  const p = hydrate(db, db.get('SELECT * FROM products WHERE slug = ? AND active = 1', slug), true);
  return p?.variants.length ? p : null;
};
export const productById = (db, id) => hydrate(db, db.get('SELECT * FROM products WHERE id = ?', id), false);

export function insertProduct(db, p) {
  const base = p.title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'product';
  let slug = base;
  for (let i = 2; db.get('SELECT 1 FROM products WHERE slug = ?', slug); i++) slug = `${base}-${i}`;
  return db.tx(() => {
    const { lastInsertRowid } = db.run(
      `INSERT INTO products (slug,title,tagline,description,bullets,seo_description,category,images,supplier_pid,supplier_title,supplier_text,ship_cost,active,sample)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      slug, p.title, p.tagline ?? '', p.description ?? '', JSON.stringify(p.bullets ?? []), p.seo_description ?? '',
      p.category || 'Other', JSON.stringify(p.images ?? []), p.supplier_pid ?? null, p.supplier_title ?? '', p.supplier_text ?? '',
      p.ship_cost ?? 0, p.active ? 1 : 0, p.sample ? 1 : 0);
    const id = Number(lastInsertRowid);
    for (const v of p.variants) {
      db.run('INSERT INTO variants (product_id,name,supplier_vid,cost,price) VALUES (?,?,?,?,?)', id, v.name, v.supplier_vid ?? null, v.cost, v.price);
    }
    return id;
  });
}
