// Ultron's internet skills. Every service here is free, needs no key and allows
// requests straight from a web page (CORS), so the app needs no server.
const T = 9000; // ms timeout per request
async function getJSON(url) {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), T);
  try { const r = await fetch(url, { signal: c.signal }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.json() }
  finally { clearTimeout(t) }
}
const strip = h => String(h || '').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
const WIKI = 'https://en.wikipedia.org';

// ---------- which skill does a message need? ----------
const CUR = { dollar: 'USD', dollars: 'USD', usd: 'USD', rupee: 'INR', rupees: 'INR', inr: 'INR', euro: 'EUR', euros: 'EUR', eur: 'EUR', pound: 'GBP', pounds: 'GBP', gbp: 'GBP', yen: 'JPY', jpy: 'JPY', dirham: 'AED', dirhams: 'AED', aed: 'AED', yuan: 'CNY', cny: 'CNY', riyal: 'SAR', sar: 'SAR', cad: 'CAD', aud: 'AUD', sgd: 'SGD', chf: 'CHF', bitcoin: 'BTC', btc: 'BTC' };
export function route(text) {
  const s = text.toLowerCase().trim();
  if (/\b(weather|temperature|forecast|rain(ing)?|snow(ing)?|humid|how (hot|cold)|sunny)\b/.test(s)) return { kind: 'weather' };
  if (/\b(news|headlines|what'?s happening|current events|latest (news|events))\b/.test(s)) return { kind: 'news', tech: /\b(tech|technology|ai|startup|programming)\b/.test(s) };
  const fx = s.match(/(?:convert\s+)?([\d.,]+)?\s*([a-z]{3}|[a-z]+)\s+(?:to|in|into)\s+([a-z]{3}|[a-z]+)\b/);
  if (fx && CUR[fx[2]] && CUR[fx[3]] && (/convert|rate|exchange|how much|worth/.test(s) || fx[1])) return { kind: 'fx', amount: parseFloat((fx[1] || '1').replace(/,/g, '')) || 1, from: CUR[fx[2]], to: CUR[fx[3]] };
  let m = s.match(/^(?:define|definition of|what does (.+?) mean|meaning of)\s*(.*?)\??$/);
  if (m) { const w = (m[1] || m[2] || '').replace(/^(the word )/, '').trim(); if (w && w.split(' ').length <= 3) return { kind: 'dict', word: w } }
  m = s.match(/^(?:search|look up|google|search for|find out|look online for)\s+(?:about\s+)?(.+)/);
  if (m) return { kind: 'wiki', q: m[1] };
  if (/\b(who (is|was|are|were|invented|founded|won|wrote|made|discovered)|what (is|was|are|were) (a |an |the )?[a-z]+|what happened|explain|when (did|was|is|were)|where (is|was|are)|how (many|much|old|tall|far|big|long)|which|tell me about|history of|population|capital of|president|prime minister|ceo|latest|current|recent|released|born)\b/.test(s)
      && !/\b(you|your|yourself|my|me|i)\b/.test(s.replace(/tell me about/, ''))) return { kind: 'wiki', q: text };
  return null;
}

// ---------- Wikipedia ----------
function cleanQuery(q) {
  return q.replace(/^(please\s+)?(tell me about|search( for)?|look up|google|who|what|when|where|which|how)\s+(is|was|are|were|did|does|do|the|many|much|old|tall|far|big|long)?\s*/i, '').replace(/[?.!]+$/, '').trim() || q;
}
export async function wiki(q) {
  const search = async term => (await getJSON(`${WIKI}/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(term)}&srlimit=3&format=json&origin=*`)).query?.search || [];
  let hits = await search(q);
  if (!hits.length) hits = await search(cleanQuery(q));
  if (!hits.length) return null;
  const titles = hits.map(h => h.title);
  const ex = await getJSON(`${WIKI}/w/api.php?action=query&prop=extracts&exintro=1&explaintext=1&exlimit=3&redirects=1&titles=${encodeURIComponent(titles.join('|'))}&format=json&origin=*`);
  const pages = Object.values(ex.query?.pages || {}).filter(p => p.extract);
  pages.sort((a, b) => titles.indexOf(a.title) - titles.indexOf(b.title));
  if (!pages.length) return null;
  return {
    context: pages.map(p => `[${p.title}] ${p.extract.slice(0, 1400)}`).join('\n\n'),
    sources: pages.map(p => ({ title: 'Wikipedia: ' + p.title, url: `${WIKI}/wiki/${encodeURIComponent(p.title.replace(/ /g, '_'))}` })),
    plain: pages[0].extract.split(/(?<=\.)\s/).slice(0, 2).join(' ')
  };
}

// ---------- News: Wikipedia "In the news" + Hacker News for tech ----------
export async function news(tech) {
  const items = [], sources = [];
  if (tech) {
    try {
      const hn = await getJSON('https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=8');
      for (const h of hn.hits || []) if (h.title) items.push(h.title);
      sources.push({ title: 'Hacker News front page', url: 'https://news.ycombinator.com/' });
    } catch {}
  }
  for (let back = 0; back < 3 && items.length < 4; back++) {
    const d = new Date(Date.now() - back * 864e5);
    const ymd = `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
    try {
      const f = await getJSON(`${WIKI}/api/rest_v1/feed/featured/${ymd}`);
      for (const n of f.news || []) items.push(strip(n.story));
      if (f.news?.length) sources.push({ title: 'Wikipedia: In the news', url: `${WIKI}/wiki/Portal:Current_events` });
    } catch {}
  }
  const uniq = [...new Set(items)], srcs = sources.filter((x, i) => sources.findIndex(y => y.title === x.title) === i);
  if (!uniq.length) return null;
  items.length = 0; items.push(...uniq); sources.length = 0; sources.push(...srcs);
  return { context: 'Current headlines:\n' + items.slice(0, 10).map(i => '- ' + i).join('\n'), sources, plain: 'Here are the headlines. ' + items.slice(0, 3).join(' ') };
}

// ---------- Weather (Open-Meteo) ----------
const WMO = { 0: 'clear sky', 1: 'mostly clear', 2: 'partly cloudy', 3: 'overcast', 45: 'fog', 48: 'freezing fog', 51: 'light drizzle', 53: 'drizzle', 55: 'heavy drizzle', 61: 'light rain', 63: 'rain', 65: 'heavy rain', 66: 'freezing rain', 67: 'freezing rain', 71: 'light snow', 73: 'snow', 75: 'heavy snow', 77: 'snow grains', 80: 'rain showers', 81: 'rain showers', 82: 'violent rain showers', 85: 'snow showers', 86: 'snow showers', 95: 'thunderstorms', 96: 'thunderstorms with hail', 99: 'thunderstorms with hail' };
function here() {
  return new Promise((res, rej) => {
    if (!navigator.geolocation) return rej(new Error('no location'));
    navigator.geolocation.getCurrentPosition(p => res({ lat: p.coords.latitude, lon: p.coords.longitude, name: 'your location' }), rej, { timeout: 10000, maximumAge: 6e5 });
  });
}
export async function weather(text, savedCity) {
  const m = text.match(/\b(?:in|at|for|of)\s+([a-zA-Z][a-zA-Z .'-]{1,40}?)(?:\s+(?:today|tomorrow|now|right now|this week|tonight))?\s*[?.!]*$/i);
  let place = null, city = m ? m[1].trim() : null;
  if (city && /^(the )?(week|weekend|morning|evening|today|tomorrow)$/i.test(city)) city = null;
  if (!city && savedCity) city = savedCity;
  if (city) {
    const g = await getJSON(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=en&format=json`);
    const r = g.results?.[0]; if (!r) return { plain: `I could not find a place called ${city}.`, sources: [] };
    place = { lat: r.latitude, lon: r.longitude, name: [r.name, r.admin1, r.country].filter(Boolean).join(', ') };
  } else {
    try { place = await here() } catch { return { plain: 'Tell me the city, for example: weather in Mumbai. Or allow location access.', sources: [] } }
  }
  const w = await getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=3`);
  const c = w.current, d = w.daily, u = w.current_units?.temperature_2m || '°C';
  const day = i => `${i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : new Date(d.time[i]).toLocaleDateString(undefined, { weekday: 'long' })}: ${WMO[d.weather_code[i]] || 'mixed'}, ${Math.round(d.temperature_2m_min[i])} to ${Math.round(d.temperature_2m_max[i])}${u}, ${d.precipitation_probability_max[i] ?? 0}% chance of rain.`;
  const plain = `In ${place.name} it is ${Math.round(c.temperature_2m)}${u} and ${WMO[c.weather_code] || 'mixed'}, feels like ${Math.round(c.apparent_temperature)}${u}. ` + (/tomorrow/i.test(text) ? day(1) : /week|days/i.test(text) ? [0, 1, 2].map(day).join(' ') : day(0));
  return { plain, sources: [{ title: 'Open-Meteo forecast', url: 'https://open-meteo.com/' }], city: place.name };
}

// ---------- Currency (open.er-api.com) ----------
export async function fx({ amount, from, to }) {
  const r = await getJSON(`https://open.er-api.com/v6/latest/${from}`);
  const rate = r.rates?.[to]; if (!rate) return { plain: `I could not get a rate for ${from} to ${to}.`, sources: [] };
  const val = amount * rate;
  return { plain: `${amount.toLocaleString()} ${from} is about ${val.toLocaleString(undefined, { maximumFractionDigits: val < 1 ? 6 : 2 })} ${to}, at today's rate of ${rate.toFixed(4)}.`, sources: [{ title: 'ExchangeRate-API', url: 'https://www.exchangerate-api.com/' }] };
}

// ---------- Dictionary ----------
export async function dict(word) {
  try {
    const r = await getJSON(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`);
    const m = r[0]?.meanings?.[0]; const def = m?.definitions?.[0]?.definition;
    if (!def) throw 0;
    return { plain: `${word}, ${m.partOfSpeech}: ${def}`, sources: [{ title: 'Free Dictionary', url: 'https://dictionaryapi.dev/' }] };
  } catch { return wiki(word) }
}
