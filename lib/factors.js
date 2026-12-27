// 月頻選股模型的因子。每個因子都先換成「在當天所有股票中的百分位」再合成，避免極端值主導
// 數值方向一律是「越大越好」
const FACTORS = [
  ['revYoY', '月營收年增'],
  ['revAccel', '營收成長加速'],
  ['revHigh', '營收接近或創一年新高'],
  ['high52', '股價接近一年高點'],
  ['mom12', '過去一年走勢（不含近一月）'],
  ['lowVol', '股價波動小'],
  ['ep', '本益比低'],
  ['dy', '殖利率高'],
];
// 只有回測用得到的候選因子
const EXTRA = [
  ['bp', '股價淨值比低'],
  ['rev1m', '近一月跌幅大（反轉）'],
  ['trust', '投信買超占量'],
  ['foreign', '外資買超占量'],
  ['value', '成交金額大'],
];

const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;

// s: { close, high, vol }（由舊到新、已還原），i: 評分日位置
function priceFactors(s, i) {
  if (i < 130) return null; // 至少半年資料
  const from = Math.max(0, i - 249);
  let hi = 0;
  for (let k = from; k <= i; k++) if (s.high[k] > hi) hi = s.high[k];
  const rets = [];
  for (let k = i - 59; k <= i; k++) rets.push(s.close[k] / s.close[k - 1] - 1);
  const m = mean(rets);
  const vol = Math.sqrt(mean(rets.map((r) => (r - m) ** 2)));
  return {
    high52: s.close[i] / hi,
    mom12: s.close[i - 20] / s.close[from] - 1,
    lowVol: -vol,
    rev1m: -(s.close[i] / s.close[i - 20] - 1),
  };
}

// months: 由新到舊的 [當月營收, 去年同月營收]，需要 13 個月；缺太多就回傳 null
function revenueFactors(months) {
  const yoy = (arr) => {
    const ok = arr.filter((x) => x && x[1] > 0);
    if (ok.length < arr.length) return null;
    const now = ok.reduce((a, x) => a + x[0], 0);
    const old = ok.reduce((a, x) => a + x[1], 0);
    return now / old - 1;
  };
  const y1 = yoy(months.slice(0, 1));
  const y3 = yoy(months.slice(0, 3));
  const y12 = yoy(months.slice(0, 12));
  const prev = months.slice(1, 13).filter((x) => x && x[0] > 0).map((x) => x[0]);
  return {
    revYoY: y1,
    revAccel: y3 === null || y12 === null ? null : y3 - y12,
    revHigh: prev.length >= 11 && months[0] ? months[0][0] / Math.max(...prev) : null,
  };
}

// 把每個因子換成 0~1 的百分位；缺值給中間值 0.5
function toRanks(rows, names) {
  for (const n of names) {
    const ok = rows.filter((r) => Number.isFinite(r.x[n])).sort((a, b) => a.x[n] - b.x[n]);
    for (const r of rows) (r.z = r.z || {})[n] = 0.5;
    for (let i = 0; i < ok.length; ) {
      let j = i;
      while (j + 1 < ok.length && ok[j + 1].x[n] === ok[i].x[n]) j++;
      for (let k = i; k <= j; k++) ok[k].z[n] = ok.length > 1 ? (i + j) / 2 / (ok.length - 1) : 0.5;
      i = j + 1;
    }
  }
}

module.exports = { FACTORS, EXTRA, priceFactors, revenueFactors, toRanks };
