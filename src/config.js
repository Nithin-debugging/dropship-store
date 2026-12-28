const e = process.env;
const int = (v, d) => (v === undefined || v === '' || !Number.isFinite(Number(v)) ? d : Math.round(Number(v)));

export function loadConfig(env = e) {
  const c = {
    production: env.NODE_ENV === 'production',
    storeName: env.STORE_NAME || 'Tidy Desk',
    headline: env.STORE_HEADLINE || 'Clear the desk. Keep the good stuff.',
    intro: env.STORE_INTRO || 'Simple things that hold, hide and light what you work with.',
    port: int(env.PORT, 3000),
    baseUrl: (env.BASE_URL || env.RENDER_EXTERNAL_URL || `http://localhost:${int(env.PORT, 3000)}`).replace(/\/+$/, ''),
    adminPassword: env.ADMIN_PASSWORD || '',
    businessName: env.BUSINESS_NAME || '',
    businessAddress: env.BUSINESS_ADDRESS || '',
    supportEmail: env.SUPPORT_EMAIL || '',
    stripeKey: env.STRIPE_SECRET_KEY || '',
    stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET || '',
    stripeTax: env.STRIPE_TAX === '1',
    aiKey: env.ANTHROPIC_API_KEY || '',
    aiModel: env.AI_MODEL || 'claude-opus-5-6',
    aiChatDailyLimit: int(env.AI_CHAT_DAILY_LIMIT, 200),
    cjKey: env.CJ_API_KEY || '',
    cjFrom: env.CJ_FROM_COUNTRY || 'CN',
    autoFulfill: env.AUTO_FULFILL === '1',
    cjPayFromBalance: env.CJ_PAY_FROM_BALANCE === '1',
    cjSandbox: env.CJ_SANDBOX === '1',
    currency: (env.CURRENCY || 'usd').toLowerCase(),
    shipCountries: (env.SHIP_COUNTRIES || 'US').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean),
    shippingFee: int(env.SHIPPING_FEE_CENTS, 495),
    freeShippingOver: int(env.FREE_SHIPPING_OVER_CENTS, 5000),
    deliveryMin: int(env.DELIVERY_MIN_DAYS, 8),
    deliveryMax: int(env.DELIVERY_MAX_DAYS, 15),
    returnDays: int(env.RETURN_DAYS, 30),
    smtpUrl: env.SMTP_URL || '',
    mailFrom: env.MAIL_FROM || env.SUPPORT_EMAIL || '',
    dbPath: env.DB_PATH || './data/store.db',
    trustProxy: env.TRUST_PROXY === '1',
  };
  c.stripeLive = /^(sk|rk)_live_/.test(c.stripeKey);
  // Without a Stripe key, local runs get a simulated checkout. Never in production.
  c.demoCheckout = !c.stripeKey && !c.production;
  return c;
}
