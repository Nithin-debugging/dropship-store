import { randomBytes } from 'node:crypto';
import Stripe from 'stripe';
import nodemailer from 'nodemailer';
import { loadConfig } from './config.js';
import { openDb } from './db.js';
import { createCj } from './cj.js';
import { createAi } from './ai.js';
import { createApp } from './app.js';

const cfg = loadConfig();
if (cfg.production) {
  const missing = [];
  if (cfg.adminPassword.length < 12) missing.push('ADMIN_PASSWORD (12 characters or more)');
  if (!cfg.baseUrl.startsWith('https:')) missing.push('BASE_URL (your https address)');
  if (cfg.stripeKey && !cfg.stripeWebhookSecret) missing.push('STRIPE_WEBHOOK_SECRET');
  if (missing.length) { console.error(`Cannot start. Set: ${missing.join(', ')}`); process.exit(1); }
} else if (!cfg.adminPassword) {
  cfg.adminPassword = randomBytes(9).toString('base64url');
  console.log(`ADMIN_PASSWORD is not set. For this run, log in at /admin with: ${cfg.adminPassword}`);
}

const db = openDb(cfg.dbPath);
// A crash in the middle of a supplier call leaves an order half sent. Put it back for a person to check.
db.run(`UPDATE orders SET status='paid', supplier_error='Interrupted while sending. Check your CJ account before sending again.' WHERE status='submitting'`);

const stripe = cfg.stripeKey ? new Stripe(cfg.stripeKey) : null;
const transport = cfg.smtpUrl ? nodemailer.createTransport(cfg.smtpUrl) : null;
const mail = (to, subject, text) => {
  if (!transport || !to) return;
  transport.sendMail({ from: cfg.mailFrom, to, subject, text }).catch((err) => console.error('Email failed:', err.message));
};
const { app, orders } = createApp({ cfg, db, stripe, cj: createCj(cfg, db), ai: createAi(cfg), mail });

const every = (ms, name, fn) => {
  let busy = false;
  setInterval(async () => {
    if (busy) return;
    busy = true;
    try { await fn(); } catch (err) { console.error(`${name}:`, err.message); } finally { busy = false; }
  }, ms).unref();
};
every(60 * 60_000, 'Tracking sync', orders.syncTracking);
every(24 * 60 * 60_000, 'Cost sync', orders.syncCosts);

const server = app.listen(cfg.port, () => console.log(`${cfg.storeName} is running on port ${cfg.port} (${cfg.stripeLive ? 'LIVE payments' : stripe ? 'Stripe test mode' : cfg.demoCheckout ? 'demo checkout' : 'checkout closed'})`));
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 8000).unref(); });
