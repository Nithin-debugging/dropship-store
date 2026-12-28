// CJ Dropshipping client (API 2.0). Everything supplier-specific lives here, so another
// supplier can be added by exporting the same methods.
const BASE = 'https://developers.cjdropshipping.com/api2.0/v1';

const cents = (v) => {
  // CJ sometimes returns a range such as "3.21 -- 5.40"; the high end keeps margins honest.
  const nums = String(v ?? '').match(/\d+(\.\d+)?/g);
  return nums ? Math.round(Math.max(...nums.map(Number)) * 100) : 0;
};
const imageList = (v) => {
  if (Array.isArray(v)) return v;
  if (typeof v === 'string' && v.trim().startsWith('[')) { try { return JSON.parse(v); } catch { return []; } }
  return v ? [v] : [];
};
export const htmlToText = (html) => String(html ?? '')
  .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
  .replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr)>/gi, '\n')
  .replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
  .replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();

export function createCj(cfg, db, fetchFn = fetch) {
  if (!cfg.cjKey) return null;

  async function send(method, path, { body, query, token } = {}) {
    const url = new URL(BASE + path);
    for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== '') url.searchParams.set(k, v);
    const res = await fetchFn(url, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token && { 'CJ-Access-Token': token }) },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json || json.result === false || (json.code && json.code !== 200)) {
      throw new Error(`CJ: ${json?.message || `HTTP ${res.status}`}`);
    }
    return json.data;
  }

  let pending;
  async function token() {
    const saved = db.kvGet('cj_token');
    if (saved && saved.expires > Date.now() + 3600_000) return saved.token;
    // The token endpoint is tightly rate limited, so share one request and store the result.
    pending ??= send('POST', '/authentication/getAccessToken', { body: { apiKey: cfg.cjKey } })
      .then((d) => {
        const expires = Date.parse(d.accessTokenExpiryDate) || Date.now() + 7 * 86400_000;
        db.kvSet('cj_token', { token: d.accessToken, expires });
        return d.accessToken;
      })
      .finally(() => { pending = undefined; });
    return pending;
  }
  const call = async (method, path, opts) => send(method, path, { ...opts, token: await token() });

  // totalPostageFee includes import taxes and customs fees where CJ charges them.
  async function freight(items, country) {
    const options = await call('POST', '/logistic/freightCalculate', {
      body: { startCountryCode: cfg.cjFrom, endCountryCode: country, products: items.map((i) => ({ vid: i.supplier_vid, quantity: i.qty })) },
    });
    return (options ?? [])
      .map((o) => ({ name: o.logisticName, cost: Math.max(cents(o.totalPostageFee), cents(o.logisticPrice)), days: o.logisticAging }))
      .filter((o) => o.name).sort((a, b) => a.cost - b.cost);
  }

  return {
    freight,

    async search(keyWord) {
      const d = await call('GET', '/product/listV2', { query: { keyWord, page: 1, size: 20 } });
      const rows = d?.list ?? (d?.content ?? []).flatMap((c) => c.productList ?? c);
      return rows.map((r) => ({
        pid: r.pid ?? r.id,
        title: r.productNameEn ?? r.nameEn ?? '',
        image: imageList(r.productImage ?? r.bigImage)[0] ?? '',
        cost: cents(r.sellPrice),
      })).filter((r) => r.pid);
    },

    async product(pid) {
      const d = await call('GET', '/product/query', { query: { pid } });
      if (!d) throw new Error('CJ: product not found');
      const title = d.productNameEn || 'Untitled product';
      return {
        supplier_pid: String(d.pid ?? pid),
        title,
        onSale: d.status === undefined || String(d.status) === '3',
        text: htmlToText(d.description).slice(0, 8000),
        images: [...new Set([...imageList(d.productImageSet), ...imageList(d.bigImage), ...imageList(d.productImage)])].filter((u) => /^https:/.test(u)).slice(0, 8),
        variants: (d.variants ?? []).map((v) => ({
          supplier_vid: String(v.vid),
          name: v.variantKey || String(v.variantNameEn || 'Standard').replace(title, '').trim() || 'Standard',
          cost: cents(v.variantSellPrice),
          stock: Array.isArray(v.inventories) ? v.inventories.reduce((s, i) => s + (Number(i.totalInventory) || 0), 0) : null,
        })),
      };
    },

    async createOrder(order, items) {
      const a = JSON.parse(order.address);
      const [route] = await freight(items, a.country);
      if (!route) throw new Error(`CJ: no shipping route to ${a.country} for this order`);
      const countryName = new Intl.DisplayNames(['en'], { type: 'region' }).of(a.country);
      const d = await call('POST', '/shopping/order/createOrderV2', {
        body: {
          orderNumber: order.number, // sending the same number again returns the first order, so a retry is safe
          shippingCustomerName: order.name,
          shippingAddress: a.line1,
          shippingAddress2: a.line2 || '',
          shippingCity: a.city,
          shippingProvince: a.state || a.city,
          shippingZip: a.postal_code || '',
          shippingCountryCode: a.country,
          shippingCountry: countryName,
          shippingPhone: order.phone || '',
          email: order.email || '',
          fromCountryCode: cfg.cjFrom,
          logisticName: route.name,
          payType: cfg.cjPayFromBalance ? 2 : 3,
          ...(cfg.cjSandbox && { isSandbox: 1 }),
          products: items.map((i) => ({ vid: i.supplier_vid, quantity: i.qty })),
        },
      });
      const id = typeof d === 'string' ? d : d?.orderId;
      if (!id) throw new Error('CJ: order response had no order ID. Check your CJ account before retrying.');
      if (d?.logisticsMiss === true) throw new Error(`CJ made order ${id} without a shipping method. Choose one in your CJ account.`);
      return { id: String(id), carrier: route.name };
    },

    async tracking(orderId) {
      const d = await call('GET', '/shopping/order/getOrderDetail', { query: { orderId } });
      return { number: d?.trackNumber || null, carrier: d?.logisticName || null };
    },
  };
}
