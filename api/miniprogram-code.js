'use strict';

// Vercel Node Function. Credentials must exist only in platform environment variables.
// Caches/limits below are per warm instance; platform firewall limits remain advisable.
const CATALOGUE_URL = 'https://www.collectiondemaman.com/miniprogram-catalogue-cn.json';
const tokenState = { value: '', until: 0, pending: null };
const codeCache = new Map();
const codePending = new Map();
const clients = new Map();
let cataloguePending = null;
let generationWindow = { start: 0, count: 0 };
let blockedUntil = 0;

class ServiceError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}
function fail(res, status, code) {
  res.setHeader('Cache-Control', 'no-store');
  if (status === 429) res.setHeader('Retry-After', '60');
  return res.status(status).json({ error: code });
}
async function request(url, options = {}) {
  return fetch(url, { ...options, signal: AbortSignal.timeout(12000) });
}
async function catalogue() {
  // Coalesce concurrent checks but do not cache availability across requests.
  if (!cataloguePending) {
    cataloguePending = (async () => {
      const r = await request(CATALOGUE_URL, { cache: 'no-store', headers: { 'Cache-Control': 'no-cache' } });
      if (!r.ok) throw new ServiceError(503, 'CATALOGUE_UNAVAILABLE');
      const data = await r.json();
      if (!Array.isArray(data) || data.some(x => !x || typeof x.id !== 'string')) {
        throw new ServiceError(503, 'CATALOGUE_UNAVAILABLE');
      }
      return new Set(data.map(x => x.id));
    })().finally(() => { cataloguePending = null; });
  }
  return cataloguePending;
}
function upstreamError(data) {
  const code = Number(data.errcode);
  if (code === 40164) return new ServiceError(503, 'WECHAT_IP_NOT_ALLOWED');
  if ([40013, 40125, 40001].includes(code)) return new ServiceError(503, 'WECHAT_CREDENTIALS_INVALID');
  if ([45009, 45011, 45010].includes(code)) return new ServiceError(429, 'WECHAT_RATE_LIMITED');
  if (code === 41030) return new ServiceError(503, 'WECHAT_PAGE_NOT_PUBLISHED');
  return new ServiceError(502, 'WECHAT_SERVICE_UNAVAILABLE');
}
async function getToken(appid, secret) {
  if (tokenState.value && Date.now() < tokenState.until) return tokenState.value;
  if (!tokenState.pending) {
    tokenState.pending = (async () => {
      // Stable token with force_refresh:false avoids invalidating other consumers.
      const r = await request('https://api.weixin.qq.com/cgi-bin/stable_token', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ grant_type: 'client_credential', appid, secret, force_refresh: false })
      });
      if (!r.ok) throw new ServiceError(502, 'WECHAT_SERVICE_UNAVAILABLE');
      const data = await r.json();
      if (!data.access_token) throw upstreamError(data);
      tokenState.value = data.access_token;
      tokenState.until = Date.now() + Math.max(0, Number(data.expires_in || 0) - 300) * 1000;
      return tokenState.value;
    })().finally(() => { tokenState.pending = null; });
  }
  return tokenState.pending;
}
function allowClient(req) {
  const now = Date.now();
  const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();
  for (const [k, v] of clients) if (now - v.start >= 60000) clients.delete(k);
  if (!clients.has(ip) && clients.size >= 1000) return false;
  const bucket = clients.get(ip) || { start: now, count: 0 };
  bucket.count++; clients.set(ip, bucket);
  return bucket.count <= 30;
}
async function generate(id, env, appid, secret) {
  const key = `${appid}:${env}:${id}`;
  const cached = codeCache.get(key);
  if (cached && Date.now() < cached.until) return cached;
  if (codePending.has(key)) return codePending.get(key);
  const now = Date.now();
  if (now < blockedUntil) throw new ServiceError(503, 'WECHAT_TEMPORARILY_UNAVAILABLE');
  if (now - generationWindow.start >= 60000) generationWindow = { start: now, count: 0 };
  if (++generationWindow.count > 30) throw new ServiceError(429, 'TOO_MANY_REQUESTS');
  const pending = (async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await getToken(appid, secret);
      const r = await request('https://api.weixin.qq.com/wxa/getwxacodeunlimit?access_token=' + encodeURIComponent(token), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scene: id, page: 'pages/detail/detail', check_path: true, env_version: env, width: 430 })
      });
      if (!r.ok) throw new ServiceError(502, 'WECHAT_SERVICE_UNAVAILABLE');
      const bytes = Buffer.from(await r.arrayBuffer());
      if (bytes.length > 512 * 1024) throw new ServiceError(502, 'INVALID_CODE_IMAGE');
      const png = bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
      const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
      if (png || jpeg) {
        const result = { bytes, type: png ? 'image/png' : 'image/jpeg', until: Date.now() + 86400000 };
        if (codeCache.size >= 64) codeCache.delete(codeCache.keys().next().value);
        codeCache.set(key, result);
        return result;
      }
      let data;
      try { data = JSON.parse(bytes.toString('utf8')); } catch (_) { throw new ServiceError(502, 'INVALID_CODE_IMAGE'); }
      if (attempt === 0 && [40001, 40014, 42001].includes(Number(data.errcode))) {
        tokenState.value = ''; tokenState.until = 0;
        continue;
      }
      throw upstreamError(data);
    }
    throw new ServiceError(502, 'WECHAT_SERVICE_UNAVAILABLE');
  })().catch(error => { blockedUntil = Date.now() + 15000; throw error; })
    .finally(() => { codePending.delete(key); });
  codePending.set(key, pending);
  return pending;
}
module.exports = async function handler(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return fail(res, 405, 'METHOD_NOT_ALLOWED'); }
  const id = req.query?.id;
  if (typeof id !== 'string' || !/^\d{1,20}$/.test(id)) return fail(res, 400, 'INVALID_PRODUCT');
  if (!allowClient(req)) return fail(res, 429, 'TOO_MANY_REQUESTS');
  const appid = process.env.WECHAT_APPID;
  const secret = process.env.WECHAT_APPSECRET;
  const env = process.env.WECHAT_CODE_ENV || 'release';
  if (!appid || !secret || !['release', 'trial', 'develop'].includes(env)) return fail(res, 503, 'WECHAT_NOT_CONFIGURED');
  try {
    if (!(await catalogue()).has(id)) return fail(res, 404, 'PRODUCT_UNAVAILABLE');
    const result = await generate(id, env, appid, secret);
    res.setHeader('Content-Type', result.type);
    res.setHeader('X-Miniprogram-Environment', env);
    // Revalidate sale status each time; never let CDN serve a sold item's cached code.
    return res.status(200).send(result.bytes);
  } catch (error) {
    return fail(res, error instanceof ServiceError ? error.status : 502,
      error instanceof ServiceError ? error.code : 'CODE_SERVICE_UNAVAILABLE');
  }
};
