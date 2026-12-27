// Cloudflare Worker：把證交所的即時報價轉給網頁。只轉公開報價，不記錄任何東西
// 部署後把 ALLOW 改成你的網頁網址，避免被別人拿去用
const ALLOW = 'https://youenc120-ux.github.io';
const MAX_CODES = 60;

export default {
  async fetch(req) {
    const origin = req.headers.get('Origin');
    const cors = { 'Access-Control-Allow-Origin': ALLOW, Vary: 'Origin' };
    if (origin !== ALLOW) return new Response('forbidden', { status: 403 });
    const codes = (new URL(req.url).searchParams.get('c') || '').split(',').filter((x) => /^(tse|otc)_[0-9A-Za-z]{2,7}$/.test(x)).slice(0, MAX_CODES);
    if (!codes.length) return new Response('[]', { headers: cors });
    const u = `https://mis.twse.com.tw/stock/api/getStockInfo.jsp?json=1&delay=0&ex_ch=${codes.map((c) => `${c}.tw`).join('%7C')}`;
    const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' }, cf: { cacheTtl: 4, cacheEverything: true } });
    return new Response(await r.text(), { status: r.status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'max-age=4' } });
  },
};
