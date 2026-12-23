import { assertSafeOutboundUrl } from '@ownvero-rank/contracts';
import { safeFetch } from './safe-http.js';

export type EcommercePlatform = 'shopify' | 'woocommerce';
export type StockAvailability = 'in_stock' | 'out_of_stock' | 'preorder' | 'backorder';

export interface SyncedEcommerceProduct {
  platform: EcommercePlatform;
  externalProductId: string;
  sku: string;
  variant: string;
  title: string;
  productUrl: string;
  priceAmount: number;
  currency: string;
  availability: StockAvailability;
  inventoryQuantity: number | null;
}

export interface EcommerceSyncConfig {
  platform: EcommercePlatform;
  storeBaseUrl: string;
  /** Shopify Admin API access token or WooCommerce "consumerKey:consumerSecret". */
  credential: string;
  currency?: string;
  limit?: number;
  /** Test seam ONLY for local loopback contract servers. */
  allowLoopbackForTests?: boolean;
}

function normalizeAvailability(inStock: boolean, backorder = false, preorder = false): StockAvailability {
  if (preorder) return 'preorder';
  if (inStock) return 'in_stock';
  if (backorder) return 'backorder';
  return 'out_of_stock';
}

async function fetchJsonSafe(
  url: string,
  headers: Record<string, string>,
  allowLoopbackForTests: boolean,
): Promise<unknown> {
  if (allowLoopbackForTests) {
    const parsed = new URL(url);
    if (!['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname)) {
      assertSafeOutboundUrl(url);
    }
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`ECOMMERCE_SYNC_HTTP_${res.status}`);
    return await res.json();
  }
  const res = await safeFetch(url, { headers, timeoutMs: 12_000, maxBytes: 5 * 1024 * 1024, maxRedirects: 2 });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`ECOMMERCE_SYNC_HTTP_${res.status}`);
  }
  return JSON.parse(res.body) as unknown;
}

/**
 * Normalises Shopify Admin REST `/admin/api/2025-01/products.json` payload into
 * SKU/variant rows for catalogue & schema reconciliation.
 */
export function parseShopifyProductsPayload(
  raw: unknown,
  storeBaseUrl: string,
  defaultCurrency = 'GBP',
): SyncedEcommerceProduct[] {
  const base = storeBaseUrl.replace(/\/+$/, '');
  const list = Array.isArray((raw as { products?: unknown[] })?.products)
    ? ((raw as { products: Array<Record<string, unknown>> }).products)
    : [];
  const out: SyncedEcommerceProduct[] = [];
  for (const prod of list) {
    const prodId = String(prod.id ?? '');
    const title = String(prod.title ?? 'Untitled product');
    const handle = String(prod.handle ?? prodId);
    const productUrl = `${base}/products/${encodeURIComponent(handle)}`;
    const variants = Array.isArray(prod.variants) ? (prod.variants as Array<Record<string, unknown>>) : [];
    for (const v of variants) {
      const sku = String(v.sku ?? '').trim() || `shopify-${prodId}-${String(v.id ?? '0')}`;
      const variant = String(v.title ?? 'default').trim() || 'default';
      const priceAmount = Number(v.price ?? NaN);
      if (!Number.isFinite(priceAmount)) continue;
      const qty = typeof v.inventory_quantity === 'number' ? v.inventory_quantity : null;
      const policy = String(v.inventory_policy ?? 'deny');
      const inStock = qty === null ? true : qty > 0;
      out.push({
        platform: 'shopify',
        externalProductId: prodId,
        sku,
        variant,
        title,
        productUrl,
        priceAmount,
        currency: String(v.currency ?? defaultCurrency).toUpperCase(),
        availability: normalizeAvailability(inStock, policy === 'continue'),
        inventoryQuantity: qty,
      });
    }
  }
  return out;
}

/**
 * Normalises WooCommerce REST `/wp-json/wc/v3/products` payload into SKU/variant rows.
 */
export function parseWooCommerceProductsPayload(
  raw: unknown,
  defaultCurrency = 'GBP',
): SyncedEcommerceProduct[] {
  const list = Array.isArray(raw) ? (raw as Array<Record<string, unknown>>) : [];
  const out: SyncedEcommerceProduct[] = [];
  for (const prod of list) {
    const prodId = String(prod.id ?? '');
    const sku = String(prod.sku ?? '').trim() || `wc-${prodId}`;
    const title = String(prod.name ?? 'Untitled product');
    const productUrl = String(prod.permalink ?? '');
    const priceAmount = Number(prod.price ?? prod.regular_price ?? NaN);
    if (!Number.isFinite(priceAmount) || !productUrl) continue;
    const stockStatus = String(prod.stock_status ?? 'instock').toLowerCase();
    const availability: StockAvailability =
      stockStatus === 'instock'
        ? 'in_stock'
        : stockStatus === 'onbackorder'
          ? 'backorder'
          : 'out_of_stock';
    const qty = typeof prod.stock_quantity === 'number' ? prod.stock_quantity : null;
    out.push({
      platform: 'woocommerce',
      externalProductId: prodId,
      sku,
      variant: String(prod.type ?? 'default'),
      title,
      productUrl,
      priceAmount,
      currency: String(prod.currency ?? defaultCurrency).toUpperCase(),
      availability,
      inventoryQuantity: qty,
    });
  }
  return out;
}

/**
 * Fetches and normalises live product catalogue records from Shopify Admin REST API
 * or WooCommerce REST API over SSRF-protected HTTP.
 */
export async function syncEcommerceCatalogue(config: EcommerceSyncConfig): Promise<{
  platform: EcommercePlatform;
  endpoint: string;
  products: SyncedEcommerceProduct[];
}> {
  const base = config.storeBaseUrl.replace(/\/+$/, '');
  const limit = Math.max(1, Math.min(250, config.limit ?? 100));
  const currency = (config.currency ?? 'GBP').toUpperCase();
  const allowLoopback = config.allowLoopbackForTests === true;

  if (config.platform === 'shopify') {
    const endpoint = `${base}/admin/api/2025-01/products.json?limit=${limit}&status=active`;
    const raw = await fetchJsonSafe(
      endpoint,
      { 'X-Shopify-Access-Token': config.credential, Accept: 'application/json' },
      allowLoopback,
    );
    return {
      platform: 'shopify',
      endpoint,
      products: parseShopifyProductsPayload(raw, base, currency),
    };
  }

  const endpoint = `${base}/wp-json/wc/v3/products?per_page=${Math.min(100, limit)}&status=publish`;
  const basic = Buffer.from(config.credential, 'utf8').toString('base64');
  const raw = await fetchJsonSafe(
    endpoint,
    { Authorization: `Basic ${basic}`, Accept: 'application/json' },
    allowLoopback,
  );
  return {
    platform: 'woocommerce',
    endpoint,
    products: parseWooCommerceProductsPayload(raw, currency),
  };
}
