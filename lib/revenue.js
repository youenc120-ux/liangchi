// 歷史月營收（公開資訊觀測站彙總表，上市與上櫃）
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const GAP_MS = 1500;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36';

async function page(market, y, m, foreign) {
  const url = `https://mopsov.twse.com.tw/nas/t21/${market}/t21sc03_${y - 1911}_${m}_${foreign}.html`;
  let err;
  for (let i = 0; i < 4; i++) {
    await sleep(GAP_MS * (i * 3 + 1));
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) });
      if (res.status === 404) return '';
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return new TextDecoder('big5').decode(await res.arrayBuffer());
    } catch (e) {
      err = e;
    }
  }
  throw new Error(`月營收抓取失敗 ${url}: ${err.message}`);
}

// { code: [當月營收, 去年同月營收]（仟元） }
async function fetchMonth(y, m) {
  const out = {};
  for (const market of ['sii', 'otc']) {
    for (const foreign of [0, 1]) {
      const html = await page(market, y, m, foreign);
      for (const row of html.split(/<tr/i)) {
        const cells = [...row.matchAll(/<td[^>]*>([^<]*)<\/td>/gi)].map((x) => x[1].trim());
        if (!/^\d{4}$/.test(cells[0] || '') || cells.length < 8) continue;
        const n = (v) => Number(v.replace(/,/g, '')) || 0;
        out[cells[0]] = [n(cells[2]), n(cells[4])];
      }
    }
  }
  return Object.keys(out).length > 100 ? out : null;
}

module.exports = { fetchMonth };
