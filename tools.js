// Ultron's everyday tools: unit conversion, calendar events, phone actions
// (messages, email, calls, maps, apps) and reading documents.

// ---------- unit conversion ----------
const U = {
  km: ['len', 1000], kilometer: ['len', 1000], kilometre: ['len', 1000], m: ['len', 1], meter: ['len', 1], metre: ['len', 1], cm: ['len', .01], centimeter: ['len', .01], mm: ['len', .001],
  mi: ['len', 1609.344], mile: ['len', 1609.344], ft: ['len', .3048], foot: ['len', .3048], feet: ['len', .3048], in: ['len', .0254], inch: ['len', .0254], inches: ['len', .0254], yd: ['len', .9144], yard: ['len', .9144],
  kg: ['mass', 1], kilogram: ['mass', 1], g: ['mass', .001], gram: ['mass', .001], lb: ['mass', .45359237], lbs: ['mass', .45359237], pound: ['mass', .45359237], oz: ['mass', .028349523], ounce: ['mass', .028349523], stone: ['mass', 6.35029318], ton: ['mass', 1000], tonne: ['mass', 1000],
  l: ['vol', 1], liter: ['vol', 1], litre: ['vol', 1], ml: ['vol', .001], gal: ['vol', 3.785411784], gallon: ['vol', 3.785411784], cup: ['vol', .2365882365], tbsp: ['vol', .0147868], tsp: ['vol', .00492892],
  kmh: ['spd', 1], 'km/h': ['spd', 1], kph: ['spd', 1], mph: ['spd', 1.609344], knot: ['spd', 1.852],
  c: ['temp'], celsius: ['temp'], '°c': ['temp'], f: ['temp'], fahrenheit: ['temp'], '°f': ['temp'], k: ['temp'], kelvin: ['temp'],
  kb: ['data', 1e3], mb: ['data', 1e6], gb: ['data', 1e9], tb: ['data', 1e12],
};
const norm = u => { u = u.toLowerCase().replace(/\.$/, ''); if (U[u]) return u; if (u.endsWith('es') && U[u.slice(0, -2)]) return u.slice(0, -2); if (u.endsWith('s') && U[u.slice(0, -1)]) return u.slice(0, -1); return null };
export function convertUnits(text) {
  const m = text.toLowerCase().replace(/,/g, '').match(/(-?[\d.]+)\s*(°?[a-z/]+)\s+(?:to|in|into|as)\s+(°?[a-z/]+)\??$/);
  if (!m) return null;
  const v = parseFloat(m[1]), a = norm(m[2]), b = norm(m[3]);
  if (!a || !b || U[a][0] !== U[b][0]) return null;
  let r;
  if (U[a][0] === 'temp') {
    const t = a[a.length - 1] === 'c' || a === 'celsius' ? 'c' : a.startsWith('f') || a === '°f' ? 'f' : 'k', to = b[b.length - 1] === 'c' || b === 'celsius' ? 'c' : b.startsWith('f') || b === '°f' ? 'f' : 'k';
    const c = t === 'c' ? v : t === 'f' ? (v - 32) * 5 / 9 : v - 273.15;
    r = to === 'c' ? c : to === 'f' ? c * 9 / 5 + 32 : c + 273.15;
  } else r = v * U[a][1] / U[b][1];
  return `${v} ${m[2]} is ${+r.toPrecision(6)} ${m[3]}.`;
}

// ---------- dates in plain English ----------
const WD = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MO = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
export function parseWhen(text, now = new Date()) {
  const s = text.toLowerCase(); let d = new Date(now), hasDate = false, hasTime = false, used = [];
  let m;
  if ((m = s.match(/\bin (\d+|an?|one|two|three) (minute|min|hour|hr|day|week)s?\b/))) {
    const n = { a: 1, an: 1, one: 1, two: 2, three: 3 }[m[1]] || +m[1], k = m[2][0] === 'm' ? 6e4 : m[2][0] === 'h' ? 36e5 : m[2][0] === 'd' ? 864e5 : 6048e5;
    return { date: new Date(+now + n * k), used: [m[0]], timed: true };
  }
  if ((m = s.match(/\b(today|tonight|tomorrow|day after tomorrow)\b/))) { if (m[1] === 'tomorrow') d.setDate(d.getDate() + 1); if (m[1] === 'day after tomorrow') d.setDate(d.getDate() + 2); if (m[1] === 'tonight') { d.setHours(20, 0, 0, 0); hasTime = true } hasDate = true; used.push(m[0]) }
  else if ((m = s.match(/\b(?:on |this |next )?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/))) { let diff = (WD.indexOf(m[1]) - d.getDay() + 7) % 7; if (diff === 0 || /next/.test(m[0])) diff += 7; d.setDate(d.getDate() + diff); hasDate = true; used.push(m[0]) }
  else if ((m = s.match(/\b(?:on )?(\d{1,2})(?:st|nd|rd|th)? (?:of )?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/)) || (m = s.match(/\b(?:on )?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* (\d{1,2})(?:st|nd|rd|th)?\b/))) {
    const day = +(isNaN(m[1]) ? m[2] : m[1]), mon = MO.indexOf((isNaN(m[1]) ? m[1] : m[2]).slice(0, 3));
    d = new Date(now.getFullYear(), mon, day, 9); if (d < now) d.setFullYear(d.getFullYear() + 1); hasDate = true; used.push(m[0]);
  }
  if ((m = s.match(/\b(?:at |@ ?)(\d{1,2})(?::(\d{2}))? ?(am|pm|a\.m\.|p\.m\.)?\b/)) || (m = s.match(/\b(\d{1,2})(?::(\d{2}))? ?(am|pm)\b/))) {
    let h = +m[1]; const min = +(m[2] || 0), ap = (m[3] || '').replace(/\./g, '');
    if (ap === 'pm' && h < 12) h += 12; if (ap === 'am' && h === 12) h = 0; if (!ap && h < 7) h += 12;
    d.setHours(h, min, 0, 0); hasTime = true; used.push(m[0]);
    if (!hasDate && d < now) d.setDate(d.getDate() + 1);
  } else if (/\b(morning)\b/.test(s)) { d.setHours(9, 0, 0, 0); hasTime = true; used.push('morning') }
  else if (/\b(afternoon)\b/.test(s)) { d.setHours(15, 0, 0, 0); hasTime = true; used.push('afternoon') }
  else if (/\b(evening)\b/.test(s)) { d.setHours(18, 0, 0, 0); hasTime = true; used.push('evening') }
  if (!hasDate && !hasTime) return null;
  if (!hasTime) d.setHours(9, 0, 0, 0);
  return { date: d, used, timed: hasTime };
}

// ---------- calendar events (.ics opens the iPhone "Add to Calendar" sheet) ----------
export function eventFrom(text) {
  const m = text.match(/^(?:please )?(?:remind me (?:to |about )?|set a reminder (?:to |for )?|add (?:an? )?(?:event|meeting|appointment|reminder)(?: for| to)?|schedule (?:an? )?|create (?:an? )?(?:event|reminder)(?: for| to)?|put (.+?) (?:in|on) my calendar)(.*)$/i);
  if (!m) return null;
  const noun = (text.match(/^(?:please )?(?:add|schedule|create) (?:an? )?(meeting|appointment)\b/i) || [])[1];
  const rest = (m[1] || m[2] || '').trim(), body = (noun && !new RegExp('^' + noun, 'i').test(rest) ? noun + ' ' + rest : rest).trim(); const when = parseWhen(body);
  if (!when) return { needTime: true, title: body };
  let title = body; for (const u of when.used) title = title.replace(new RegExp(u.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), '');
  title = title.replace(/\b(on|at|for|this|next)\s*$/i, '').replace(/^\s*(to|about)\s+/i, '').replace(/\s{2,}/g, ' ').trim() || 'Reminder';
  return { title: title[0].toUpperCase() + title.slice(1), date: when.date };
}
const icsDate = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
export function icsURL(ev) {
  const end = new Date(+ev.date + 30 * 6e4), esc = s => s.replace(/[\\;,]/g, m => '\\' + m);
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Ultron//EN', 'BEGIN:VEVENT', `UID:${Date.now()}@ultron`, `DTSTAMP:${icsDate(new Date())}`, `DTSTART:${icsDate(ev.date)}`, `DTEND:${icsDate(end)}`, `SUMMARY:${esc(ev.title)}`,
    'BEGIN:VALARM', 'TRIGGER:-PT10M', 'ACTION:DISPLAY', `DESCRIPTION:${esc(ev.title)}`, 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  return 'data:text/calendar;charset=utf-8,' + encodeURIComponent(ics);
}

// ---------- phone actions ----------
const APPS = { youtube: 'https://www.youtube.com/', instagram: 'https://www.instagram.com/', whatsapp: 'https://wa.me/', spotify: 'https://open.spotify.com/', maps: 'https://maps.apple.com/', gmail: 'https://mail.google.com/', twitter: 'https://x.com/', x: 'https://x.com/', netflix: 'https://www.netflix.com/', amazon: 'https://www.amazon.com/', facebook: 'https://www.facebook.com/', linkedin: 'https://www.linkedin.com/', reddit: 'https://www.reddit.com/', chatgpt: 'https://chatgpt.com/', claude: 'https://claude.ai/' };
export function action(text) {
  const s = text.trim(), low = s.toLowerCase(); let m;
  if (/^(?:text|message|call|ring) (?:me|you|us|it|this)\b|^play .*\bwith me\b|^(?:lets? )?play (?:a )?(?:game|quiz|chess)\b/i.test(s)) return null;
  if ((m = s.match(/^(?:text|message|sms|send (?:a )?(?:text|message) to)\s+(\+?[\d\s-]{6,}|\w+)(?:\s+(?:that|saying|and say|to say)?\s*(.+))?$/i))) {
    const num = /\d/.test(m[1]) ? m[1].replace(/[\s-]/g, '') : '', body = (m[2] || '').trim();
    return { say: num ? `Message to ${num} is ready. Tap to open Messages and send it.` : `Message ready${body ? ': “' + body + '”' : ''}. Tap to open Messages, pick ${m[1]} and send.`, btn: 'Open Messages', url: `sms:${num}${body ? '&body=' + encodeURIComponent(body) : ''}` };
  }
  if ((m = s.match(/^(?:whatsapp)\s+(\+?[\d\s-]{6,})(?:\s+(?:that|saying)?\s*(.+))?$/i))) return { say: 'WhatsApp message ready.', btn: 'Open WhatsApp', url: `https://wa.me/${m[1].replace(/[^\d]/g, '')}${m[2] ? '?text=' + encodeURIComponent(m[2]) : ''}` };
  if ((m = s.match(/^(?:call|phone|dial|ring)\s+(\+?[\d\s()-]{3,})$/i))) return { say: `Ready to call ${m[1].trim()}.`, btn: 'Call now', url: 'tel:' + m[1].replace(/[^\d+]/g, '') };
  if ((m = low.match(/^(?:call|phone|ring)\s+(.+)$/))) return { say: `I cannot see your contacts, so tap below to open the Phone app and choose ${m[1]}. Or give me the number.`, btn: 'Open Phone', url: 'tel:' };
  if ((m = s.match(/^(?:directions|navigate|take me|route|drive|how do i get) (?:to )?(.+)$/i))) return { say: `Here are directions to ${m[1]}.`, btn: 'Open in Maps', url: 'https://maps.apple.com/?daddr=' + encodeURIComponent(m[1]) };
  if ((m = s.match(/^(?:find|show me|where is|where's)(?: the)? (?:nearest|closest|nearby) (.+)$/i)) || (m = s.match(/^(.+?) near me\??$/i))) return { say: `Searching for ${m[1]} near you.`, btn: 'Open in Maps', url: 'https://maps.apple.com/?q=' + encodeURIComponent(m[1]) };
  if ((m = s.match(/^(?:play|watch|search youtube for|youtube)\s+(.+?)(?: on youtube)?$/i)) && (/youtube|^play|^watch/i.test(s))) return { say: `Here is ${m[1]} on YouTube.`, btn: 'Open YouTube', url: 'https://www.youtube.com/results?search_query=' + encodeURIComponent(m[1]) };
  if ((m = low.match(/^open (\w+)$/)) && APPS[m[1]]) return { say: `Opening ${m[1]}.`, btn: 'Open ' + m[1][0].toUpperCase() + m[1].slice(1), url: APPS[m[1]] };
  if ((m = s.match(/^(?:google|search (?:google|the web|online) for|search the web)\s+(.+)$/i))) return { say: `Here are web results for ${m[1]}.`, btn: 'Open Google', url: 'https://www.google.com/search?q=' + encodeURIComponent(m[1]) };
  return null;
}
export const emailIntent = text => text.match(/^(?:write|draft|compose|send)?\s*(?:an? )?e-?mail (?:to )?([^\s]+@[^\s]+|[a-z]+)?\s*(?:about|regarding|saying|that)?\s*(.*)$/i);

// ---------- documents ----------
export async function readFile(file) {
  const name = file.name, ext = name.split('.').pop().toLowerCase();
  if (ext === 'pdf' || file.type === 'application/pdf') {
    const pdfjs = await import('https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/pdf.worker.min.mjs';
    const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    const pages = [];
    for (let i = 1; i <= Math.min(doc.numPages, 150); i++) { const p = await doc.getPage(i); const c = await p.getTextContent(); pages.push(c.items.map(x => x.str + (x.hasEOL ? '\n' : ' ')).join('')) }
    return { name, text: pages.join('\n\n'), pages: doc.numPages };
  }
  let text = await file.text();
  if (ext === 'html' || ext === 'htm') text = new DOMParser().parseFromString(text, 'text/html').body.innerText;
  return { name, text };
}
export function chunks(text, size = 5000) {
  const out = []; const paras = text.replace(/\r/g, '').split(/\n{2,}/); let cur = '';
  for (const p of paras) { if ((cur + p).length > size && cur) { out.push(cur); cur = '' } if (p.length > size) { for (let i = 0; i < p.length; i += size) out.push(p.slice(i, i + size)) } else cur += (cur ? '\n\n' : '') + p }
  if (cur) out.push(cur); return out;
}
export function relevant(text, q, k = 2, size = 2500) {
  const cs = chunks(text, size), words = q.toLowerCase().match(/[a-z0-9]{3,}/g) || [];
  const stop = new Set(['the', 'and', 'what', 'does', 'this', 'that', 'with', 'from', 'about', 'document', 'file', 'pdf', 'tell', 'say', 'says', 'how', 'who', 'when', 'where', 'which', 'are', 'was', 'for']);
  const ws = words.filter(w => !stop.has(w));
  const scored = cs.map((c, i) => { const l = c.toLowerCase(); return { i, c, s: ws.reduce((a, w) => a + (l.split(w).length - 1) / (1 + Math.log(1 + l.length / 1000)), 0) } });
  scored.sort((a, b) => b.s - a.s || a.i - b.i);
  return scored.slice(0, k).sort((a, b) => a.i - b.i).map(x => x.c).join('\n...\n');
}
