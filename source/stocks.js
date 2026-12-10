// Market data + technical analysis for Ultron.
// Crypto: CoinGecko (free, no key). Stocks: Twelve Data (free key, 800 calls/day).
const T = 12000;
async function getJSON(url) {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), T);
  try { const r = await fetch(url, { signal: c.signal }); if (r.status === 429) throw new Error('Too many requests. Wait a minute.'); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.json() }
  finally { clearTimeout(t) }
}

// ---------- recognising a market request ----------
const NAMES = { apple: 'AAPL', tesla: 'TSLA', microsoft: 'MSFT', google: 'GOOGL', alphabet: 'GOOGL', amazon: 'AMZN', nvidia: 'NVDA', meta: 'META', facebook: 'META', netflix: 'NFLX', amd: 'AMD', intel: 'INTC', disney: 'DIS', coca: 'KO', 'coca-cola': 'KO', nike: 'NKE', boeing: 'BA', paypal: 'PYPL', uber: 'UBER', spotify: 'SPOT', palantir: 'PLTR', berkshire: 'BRK.B', walmart: 'WMT', visa: 'V', mastercard: 'MA', jpmorgan: 'JPM', 'jp morgan': 'JPM', samsung: '005930.KS',
  reliance: 'RELIANCE:NSE', tcs: 'TCS:NSE', infosys: 'INFY', hdfc: 'HDB', 'tata motors': 'TATAMOTORS:NSE', wipro: 'WIT', icici: 'IBN', 'sp500': 'SPY', 's&p 500': 'SPY', 's&p': 'SPY', nasdaq: 'QQQ', 'dow jones': 'DIA', dow: 'DIA', gold: 'GLD', silver: 'SLV' };
const CRYPTO = { btc: 'bitcoin', bitcoin: 'bitcoin', eth: 'ethereum', ethereum: 'ethereum', sol: 'solana', solana: 'solana', doge: 'dogecoin', dogecoin: 'dogecoin', xrp: 'ripple', ripple: 'ripple', ada: 'cardano', cardano: 'cardano', bnb: 'binancecoin', ltc: 'litecoin', litecoin: 'litecoin', dot: 'polkadot', polkadot: 'polkadot', avax: 'avalanche-2', avalanche: 'avalanche-2', shib: 'shiba-inu', matic: 'matic-network', polygon: 'matic-network', link: 'chainlink', chainlink: 'chainlink', ton: 'the-open-network', trx: 'tron', tron: 'tron', pepe: 'pepe', sui: 'sui' };
const AMBIG = new Set(['dot', 'link', 'ton', 'sol', 'ada']); // everyday words: only in capitals
const STOP = new Set(['I', 'A', 'AN', 'THE', 'AND', 'OR', 'OF', 'TO', 'IN', 'IS', 'IT', 'ME', 'MY', 'ON', 'FOR', 'BUY', 'SELL', 'HOLD', 'SHOULD', 'STOCK', 'CHART', 'PRICE', 'WHAT', 'HOW', 'DO', 'YOU', 'THINK', 'ABOUT', 'ADD', 'REMOVE', 'WATCHLIST', 'AI', 'NOW', 'TODAY', 'USD', 'INR', 'OK', 'PLEASE', 'ANALYSE', 'ANALYZE', 'SHOW', 'GIVE', 'CAN', 'TELL']);

export function findAsset(text) {
  const low = text.toLowerCase();
  for (const [k, id] of Object.entries(CRYPTO)) if ((AMBIG.has(k) && !/crypto|coin/.test(low) ? new RegExp(`\\b${k.toUpperCase()}\\b`).test(text) : new RegExp(`\\b${k}\\b`).test(low))) return { type: 'crypto', id, symbol: k.length <= 5 ? k.toUpperCase() : id };
  for (const [k, sym] of Object.entries(NAMES)) if (new RegExp('(?<![a-z0-9])' + k.replace(/[&-]/g, '\\$&') + '(?![a-z0-9])').test(low)) return { type: 'stock', symbol: sym };
  const m = text.match(/\$?\b([A-Z]{1,5}(?:\.[A-Z]{1,2})?(?::[A-Z]{2,5})?)\b/g);
  if (m) for (const raw of m) { const s = raw.replace('$', ''); if (!STOP.has(s)) return { type: 'stock', symbol: s } }
  const m2 = low.match(/(?:analy[sz]e|chart (?:of|for)|price of|how is|stock|shares? of|ticker)\s+([a-z0-9.&-]{1,15})/);
  if (m2 && !['the', 'my', 'a', 'stock', 'this'].includes(m2[1])) return { type: 'stock', symbol: m2[1].toUpperCase(), guess: true };
  return null;
}
export function marketRoute(text) {
  const s = text.toLowerCase();
  if (/\b(watch ?list)\b/.test(s)) {
    const a = findAsset(text);
    if (/\b(add|track|watch)\b/.test(s) && a) return { kind: 'wl-add', asset: a };
    if (/\b(remove|delete|drop)\b/.test(s) && a) return { kind: 'wl-remove', asset: a };
    return { kind: 'wl-show' };
  }
  if (/\b(stock|stocks|share price|shares|chart|ticker|analy[sz]e|technical|rsi|macd|moving average|support|resistance|crypto|coin|price of|market cap|should i (buy|sell|hold)|bullish|bearish|trend)\b/.test(s) || /\$[A-Za-z]{1,5}\b/.test(text)) {
    const a = findAsset(text); if (a) return { kind: 'analyse', asset: a };
  }
  return null;
}

// ---------- data ----------
async function cryptoSeries(id) {
  const [chart, info] = await Promise.all([
    getJSON(`https://api.coingecko.com/api/v3/coins/${id}/market_chart?vs_currency=usd&days=365&interval=daily`),
    getJSON(`https://api.coingecko.com/api/v3/coins/${id}?localization=false&tickers=false&community_data=false&developer_data=false`).catch(() => null)
  ]);
  const pts = (chart.prices || []).map(([t, p], i) => ({ t, c: p, v: chart.total_volumes?.[i]?.[1] || 0 }));
  if (pts.length < 30) throw new Error('Not enough price history for ' + id);
  return { name: info?.name || id, symbol: (info?.symbol || id).toUpperCase(), currency: 'USD', pts, extra: info ? { marketCap: info.market_data?.market_cap?.usd, rank: info.market_cap_rank } : {} };
}
async function stockSeries(symbol, key) {
  if (!key) { const e = new Error('NEED_KEY'); e.needKey = true; throw e }
  let [sym, ex] = symbol.split(':');
  const q = `symbol=${encodeURIComponent(sym)}${ex ? '&exchange=' + ex : ''}&apikey=${encodeURIComponent(key)}`;
  let d = await getJSON(`https://api.twelvedata.com/time_series?${q}&interval=1day&outputsize=300`);
  if (d.status === 'error') {
    // maybe a company name: try symbol search
    const s = await getJSON(`https://api.twelvedata.com/symbol_search?symbol=${encodeURIComponent(sym)}&outputsize=1`).catch(() => null);
    const hit = s?.data?.[0];
    if (hit && hit.symbol !== sym) { sym = hit.symbol; ex = hit.exchange; d = await getJSON(`https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(sym)}&exchange=${encodeURIComponent(ex)}&interval=1day&outputsize=300&apikey=${encodeURIComponent(key)}`) }
    if (d.status === 'error') throw new Error(d.message || 'Unknown symbol ' + symbol);
  }
  const pts = (d.values || []).map(v => ({ t: Date.parse(v.datetime), o: +v.open, h: +v.high, l: +v.low, c: +v.close, v: +v.volume || 0 })).reverse();
  if (pts.length < 30) throw new Error('Not enough price history for ' + symbol);
  return { name: d.meta?.symbol + (d.meta?.exchange ? ' (' + d.meta.exchange + ')' : ''), symbol: d.meta?.symbol || sym, currency: d.meta?.currency || 'USD', pts, extra: {} };
}
export async function series(asset, key) { return asset.type === 'crypto' ? cryptoSeries(asset.id) : stockSeries(asset.symbol, key) }

// ---------- indicators ----------
export function sma(a, n) { const o = Array(a.length).fill(null); let s = 0; for (let i = 0; i < a.length; i++) { s += a[i]; if (i >= n) s -= a[i - n]; if (i >= n - 1) o[i] = s / n } return o }
export function ema(a, n) { const o = Array(a.length).fill(null), k = 2 / (n + 1); let e = null; for (let i = 0; i < a.length; i++) { if (i === n - 1) e = a.slice(0, n).reduce((x, y) => x + y, 0) / n; else if (i >= n) e = a[i] * k + e * (1 - k); if (i >= n - 1) o[i] = e } return o }
export function rsi(a, n = 14) {
  const o = Array(a.length).fill(null); if (a.length <= n) return o;
  let g = 0, l = 0; for (let i = 1; i <= n; i++) { const d = a[i] - a[i - 1]; d > 0 ? g += d : l -= d }
  g /= n; l /= n; o[n] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  for (let i = n + 1; i < a.length; i++) { const d = a[i] - a[i - 1]; g = (g * (n - 1) + Math.max(d, 0)) / n; l = (l * (n - 1) + Math.max(-d, 0)) / n; o[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l) }
  return o;
}
export function macd(a) {
  const e12 = ema(a, 12), e26 = ema(a, 26), line = a.map((_, i) => e12[i] != null && e26[i] != null ? e12[i] - e26[i] : null);
  const start = line.findIndex(v => v != null), sig = Array(a.length).fill(null);
  if (start >= 0) { const s = ema(line.slice(start), 9); s.forEach((v, i) => sig[start + i] = v) }
  return { line, sig, hist: line.map((v, i) => v != null && sig[i] != null ? v - sig[i] : null) };
}
const last = a => { for (let i = a.length - 1; i >= 0; i--) if (a[i] != null) return a[i]; return null };
const pct = (a, b) => (a / b - 1) * 100;

export function analyse(data) {
  const c = data.pts.map(p => p.c), n = c.length, px = c[n - 1];
  const s20 = sma(c, 20), s50 = sma(c, 50), s200 = sma(c, 200), r = rsi(c), m = macd(c);
  const sd20 = (() => { const w = c.slice(-20), mu = w.reduce((x, y) => x + y, 0) / w.length; return Math.sqrt(w.reduce((x, y) => x + (y - mu) ** 2, 0) / w.length) })();
  const rets = c.slice(1).map((v, i) => Math.log(v / c[i])).slice(-60);
  const vol = Math.sqrt(rets.reduce((x, y) => x + y * y, 0) / rets.length) * Math.sqrt(data.pts[0].o != null ? 252 : 365) * 100;
  const back = k => n > k ? pct(px, c[n - 1 - k]) : null;
  const yr = c.slice(-Math.min(n, 252));
  const hi = Math.max(...yr), lo = Math.min(...yr);
  const sup = Math.min(...c.slice(-20)), res = Math.max(...c.slice(-20));
  const v50 = last(s50), v200 = last(s200), v20 = last(s20), R = last(r), M = last(m.line), S = last(m.sig), H = m.hist;
  let cross = null;
  for (let i = n - 1; i > n - 30 && i > 0; i--) { if (s50[i] != null && s200[i] != null && s50[i - 1] != null && s200[i - 1] != null) { if (s50[i - 1] <= s200[i - 1] && s50[i] > s200[i]) { cross = 'golden cross (50-day moved above 200-day) ' + (n - 1 - i) + ' days ago'; break } if (s50[i - 1] >= s200[i - 1] && s50[i] < s200[i]) { cross = 'death cross (50-day fell below 200-day) ' + (n - 1 - i) + ' days ago'; break } } }
  const sig = [];
  const add = (score, text) => sig.push({ score, text });
  if (v50 != null) add(px > v50 ? 1 : -1, `Price is ${px > v50 ? 'above' : 'below'} its 50-day average (${fmt(v50)})`);
  if (v200 != null) add(px > v200 ? 1 : -1, `Price is ${px > v200 ? 'above' : 'below'} its 200-day average (${fmt(v200)})`);
  if (v50 != null && v200 != null) add(v50 > v200 ? 1 : -1, `50-day average is ${v50 > v200 ? 'above' : 'below'} the 200-day: long-term trend ${v50 > v200 ? 'up' : 'down'}`);
  if (R != null) add(R > 70 ? -1 : R < 30 ? 1 : 0, `RSI(14) is ${R.toFixed(0)}: ${R > 70 ? 'overbought, a pullback is common' : R < 30 ? 'oversold, a bounce is common' : 'neutral'}`);
  if (M != null && S != null) { const turn = H[n - 2] != null && Math.sign(H[n - 1]) !== Math.sign(H[n - 2]); add(M > S ? 1 : -1, `MACD is ${M > S ? 'above' : 'below'} its signal line${turn ? ' (just crossed)' : ''}: momentum ${M > S ? 'rising' : 'falling'}`) }
  if (v20 != null) { const up = v20 + 2 * sd20, dn = v20 - 2 * sd20; if (px > up) add(-1, 'Price is above the upper Bollinger band: stretched'); else if (px < dn) add(1, 'Price is below the lower Bollinger band: stretched to the downside') }
  if (cross) add(/golden/.test(cross) ? 1 : -1, 'Recent ' + cross);
  const score = sig.reduce((x, y) => x + y.score, 0), max = sig.length || 1;
  const outlook = score >= 3 ? 'Bullish' : score >= 1 ? 'Mildly bullish' : score <= -3 ? 'Bearish' : score <= -1 ? 'Mildly bearish' : 'Neutral';
  function fmt(v) { return (data.currency === 'USD' ? '$' : '') + (v >= 1 ? v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : v.toPrecision(4)) + (data.currency !== 'USD' ? ' ' + data.currency : '') }
  return {
    px, fmt, outlook, score, max, signals: sig, s20, s50, s200, r, m, hi, lo, sup, res, vol,
    changes: { '1 day': back(1), '1 week': back(5), '1 month': back(21), '3 months': back(63), '1 year': n > 250 ? back(Math.min(n - 1, 252)) : null },
    facts() {
      const ch = Object.entries(this.changes).filter(([, v]) => v != null).map(([k, v]) => `${k} ${v >= 0 ? '+' : ''}${v.toFixed(1)}%`).join(', ');
      return `${data.name} last price ${fmt(px)}. Changes: ${ch}. 52-week range ${fmt(lo)} to ${fmt(hi)} (now ${pct(px, hi).toFixed(1)}% from the high). Short-term support near ${fmt(sup)}, resistance near ${fmt(res)}. Annualised volatility ${vol.toFixed(0)}%.` +
        (data.extra.marketCap ? ` Market cap $${(data.extra.marketCap / 1e9).toFixed(1)}B, rank #${data.extra.rank}.` : '') +
        `\nSignals:\n${sig.map(s => `- ${s.text} [${s.score > 0 ? 'bullish' : s.score < 0 ? 'bearish' : 'neutral'}]`).join('\n')}\nOverall technical outlook: ${outlook} (${score > 0 ? '+' : ''}${score} of ${max}).`;
    }
  };
}

// ---------- chart ----------
export function drawChart(canvas, data, a) {
  const dpr = window.devicePixelRatio || 1, W = canvas.clientWidth || 320, H = canvas.clientHeight || 240;
  canvas.width = W * dpr; canvas.height = H * dpr;
  const g = canvas.getContext('2d'); g.scale(dpr, dpr); g.clearRect(0, 0, W, H);
  const pts = data.pts.slice(-180), off = data.pts.length - pts.length, c = pts.map(p => p.c);
  const pick = arr => arr.slice(off);
  const s50 = pick(a.s50), s200 = pick(a.s200), r = pick(a.r);
  const mainH = H * 0.7, rsiTop = mainH + 14, rsiH = H - rsiTop - 4, L = 4, R = W - 44;
  const vals = [...c, ...s50.filter(v => v != null), ...s200.filter(v => v != null)];
  const mn = Math.min(...vals), mx = Math.max(...vals), pad = (mx - mn) * 0.06 || 1;
  const x = i => L + (R - L) * i / (pts.length - 1), y = v => 8 + (mainH - 16) * (1 - (v - mn + pad) / (mx - mn + 2 * pad));
  // grid + price labels
  g.font = '11px -apple-system,system-ui,sans-serif'; g.fillStyle = '#c98a8a'; g.strokeStyle = 'rgba(255,59,59,.12)'; g.lineWidth = 1;
  for (let k = 0; k <= 3; k++) { const v = mn - pad + (mx - mn + 2 * pad) * k / 3, yy = y(v); g.beginPath(); g.moveTo(L, yy); g.lineTo(R, yy); g.stroke(); g.fillText(v >= 1000 ? new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(v) : v >= 1 ? v.toFixed(v >= 100 ? 0 : 2) : v.toPrecision(3), R + 4, yy + 4) }
  // area under price
  const up = c[c.length - 1] >= c[0], col = up ? '#3ddc84' : '#ff5a5a';
  const grad = g.createLinearGradient(0, 8, 0, mainH); grad.addColorStop(0, up ? 'rgba(61,220,132,.28)' : 'rgba(255,90,90,.28)'); grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.beginPath(); c.forEach((v, i) => i ? g.lineTo(x(i), y(v)) : g.moveTo(x(i), y(v))); g.lineTo(x(c.length - 1), mainH); g.lineTo(x(0), mainH); g.closePath(); g.fillStyle = grad; g.fill();
  const line = (arr, color, w, dash) => { g.beginPath(); let s = false; arr.forEach((v, i) => { if (v == null) return; s ? g.lineTo(x(i), y(v)) : (g.moveTo(x(i), y(v)), s = true) }); g.strokeStyle = color; g.lineWidth = w; g.setLineDash(dash || []); g.stroke(); g.setLineDash([]) };
  line(s200, '#9b8cff', 1.5, [5, 4]); line(s50, '#ffb020', 1.5); line(c, col, 2);
  // support / resistance
  for (const [v, t] of [[a.sup, 'support'], [a.res, 'resistance']]) { g.strokeStyle = 'rgba(255,227,227,.35)'; g.setLineDash([2, 4]); g.beginPath(); g.moveTo(L, y(v)); g.lineTo(R, y(v)); g.stroke(); g.setLineDash([]); g.fillStyle = 'rgba(255,227,227,.6)'; g.fillText(t, L + 4, y(v) + (t === 'support' ? 13 : -4)) }
  // RSI panel
  const ry = v => rsiTop + rsiH * (1 - v / 100);
  g.fillStyle = 'rgba(255,59,59,.06)'; g.fillRect(L, ry(70), R - L, ry(30) - ry(70));
  g.strokeStyle = 'rgba(255,59,59,.2)'; for (const v of [30, 70]) { g.beginPath(); g.moveTo(L, ry(v)); g.lineTo(R, ry(v)); g.stroke(); g.fillStyle = '#c98a8a'; g.fillText(String(v), R + 4, ry(v) + 4) }
  g.beginPath(); let s = false; r.forEach((v, i) => { if (v == null) return; s ? g.lineTo(x(i), ry(v)) : (g.moveTo(x(i), ry(v)), s = true) }); g.strokeStyle = '#ffe3e3'; g.lineWidth = 1.2; g.stroke();
  g.fillStyle = '#c98a8a'; g.fillText('RSI', L + 2, rsiTop + 10);
}
