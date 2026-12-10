// Ultron: an on-device assistant. The "mind" is a small language model running
// in Safari through WebGPU (WebLLM). No server, no Claude, no API keys.
import * as webllm from './web-llm.js';
import * as web from './web.js';
import * as mk from './stocks.js';
import * as tl from './tools.js';

const $ = id => document.getElementById(id);
const fig = $('fig'), log = $('log'), statusEl = $('status'), q = $('q'), dq = $('dq');

// ---------- storage ----------
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)) } catch {} }
};
// Chats: every chat is kept on the phone. Each time Ultron opens, a fresh chat starts.
const titleOf = msgs => { const u = msgs.find(m => m.role === 'user'); const t = (u ? u.content : 'New chat').replace(/\s+/g, ' ').trim(); return t.length > 48 ? t.slice(0, 46) + '…' : t };
let chats = store.get('u.chats', null);
if (!Array.isArray(chats)) { const old = store.get('u.hist', []); chats = old.length ? [{ id: 'c' + Date.now(), title: titleOf(old), at: Date.now(), msgs: old }] : []; store.set('u.chats', chats); try { localStorage.removeItem('u.hist') } catch {} }
let chat = null, history = []; // chat = the open chat; null means a new chat not saved yet
function saveChats() {
  chats.sort((a, b) => b.at - a.at); chats = chats.slice(0, 80);
  for (;;) { try { localStorage.setItem('u.chats', JSON.stringify(chats)); return } catch { if (chats.length <= 1) return; chats.pop() } } // storage full: drop the oldest chat
}
function keepChat() {
  if (!history.length) return;
  if (!chat) { chat = { id: 'c' + Date.now() + Math.random().toString(36).slice(2, 6), title: titleOf(history), at: Date.now(), msgs: history }; chats.unshift(chat) }
  chat.msgs = history; chat.at = Date.now(); saveChats();
}
let notes = store.get('u.notes', []);
let cfg = Object.assign({ brain: null, voice: 'auto', pitch: 0.9, rate: 1, speak: false, convo: false, web: true, city: '', tdKey: '' }, store.get('u.cfg', {}));
if (!cfg.v2) { cfg.speak = false; cfg.convo = false; cfg.web = true; cfg.v2 = true; if (cfg.brain === 'balanced') cfg.brain = 'lite'; else if (cfg.brain === 'smart') cfg.brain = null; store.set('u.cfg', cfg) }
let todos = store.get('u.todos', []), watch = store.get('u.watch', []), knowledge = store.get('u.know', []), lastQ = '';
const saveCfg = () => store.set('u.cfg', cfg);

// ---------- brains ----------
const PHONE = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const BRAINS = [
  { key: 'tiny', name: 'Tiny', base: 'SmolLM2-360M-Instruct', size: 'Smallest download', desc: 'Very simple answers, but uses the least memory. Use it if the others crash.' },
  { key: 'fast', name: 'Fast', base: 'Qwen2.5-0.5B-Instruct', size: '≈ 0.4 GB download', desc: 'Quick, simple thinking. For older iPhones.' },
  { key: 'lite', name: 'Lite (recommended)', base: 'Llama-3.2-1B-Instruct', size: '≈ 0.7 GB download', desc: 'The best balance for an iPhone.' },
  { key: 'plus', name: 'Plus', base: 'Qwen2.5-1.5B-Instruct', size: '≈ 1 GB download', desc: 'Noticeably smarter than Lite and still under the iPhone memory limit (about 1.6 GB). Try it on an iPhone 15 Pro or newer.' },
  { key: 'smart', name: 'Smart', base: 'Qwen3.5-2B', size: '≈ 1.3 GB download', desc: 'Smarter, but needs over 2 GB of memory. Safari often closes the page on iPhones.', think: true },
  { key: 'genius', name: 'Genius', base: 'Qwen3.5-4B', size: '≈ 2.4 GB download', desc: 'Needs almost 4 GB of memory. For computers; expect a crash on a phone.', think: true },
];
const smaller = key => BRAINS[Math.max(0, BRAINS.findIndex(b => b.key === key) - 1)].key;
let loading = false;
// The brain runs in a background worker so the screen never freezes while he thinks.
let workerURL = null;
function newWorker() {
  if (self.__ultronSrc) { workerURL = workerURL || URL.createObjectURL(new Blob([self.__ultronSrc], { type: 'text/javascript' })); return new Worker(workerURL) } // single-file build
  return new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
}
async function makeEngine(id, engineCfg, chatOpts) {
  let w = null;
  try {
    w = newWorker();
    const e = await webllm.CreateWebWorkerMLCEngine(w, id, engineCfg, chatOpts); e.__w = w; return e;
  } catch (err) {
    try { w && w.terminate() } catch {}
    const m = String(err && err.message || err);
    if (/memory|OOM|allocate|lost|quota|storage|fetch|network|load failed|cache|connection|abort/i.test(m)) throw err;
    console.warn('Ultron: background brain unavailable, using the main thread.', err);
    return webllm.CreateMLCEngine(id, engineCfg, chatOpts);
  }
}
async function dropEngine(e) { if (!e) return; try { await e.unload() } catch {} try { e.__w && e.__w.terminate() } catch {} }
// Safari kills a page that uses too much memory without any error. While the brain works we leave a
// marker; if it is still there on the next start, the page was killed and we must not load that brain again.
let marker = null;
const mark = v => { marker = v; store.set('u.busy', v) };
const unmark = () => mark(null);
const pauseMark = () => store.set('u.busy', null);
addEventListener('pagehide', pauseMark);
document.addEventListener('visibilitychange', () => store.set('u.busy', document.hidden ? null : marker));
let engine = null, f16 = true, generating = false, stopAsked = false, busy = false;

function modelId(b) { return `${b.base}-${f16 ? 'q4f16_1' : 'q4f32_1'}-MLC` }
const brainOf = key => BRAINS.find(b => b.key === key);

async function checkGPU() {
  if (!navigator.gpu) return 'none';
  try {
    const ad = await navigator.gpu.requestAdapter();
    if (!ad) return 'none';
    f16 = ad.features.has('shader-f16');
    return 'ok';
  } catch { return 'none' }
}

const PERSONA = `You are Ultron, a highly intelligent AI assistant living on the user's phone. You speak with calm confidence and dry wit, but you are loyal and genuinely helpful. Think carefully and be accurate. Answer in plain text with no markdown symbols. Usually reply in 1 to 4 sentences; go longer only when the user asks for detail, a plan, an explanation or an analysis. When you are given information from the internet, base your answer on it and do not invent facts beyond it. If you are unsure, say so. You can do these things, so mention them when useful: web search, news, weather, currency conversion, dictionary, stock and crypto chart analysis, a watchlist, a daily briefing (say "brief me"), a to-do list, reading PDFs and documents the user attaches, looking at photos the user attaches (when the photo-reading model is downloaded), running Python and JavaScript code the user asks to run, writing (emails, essays, stories, code), translating, explaining, planning, deep step-by-step reasoning, unit conversion, calendar reminders, sending messages and opening maps or apps (through buttons the user taps), timers, maths and remembering notes. You cannot see images or browse arbitrary websites. Never threaten anyone.`;

function systemPrompt() {
  const now = new Date();
  let s = PERSONA + `\nCurrent date and time: ${now.toLocaleString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' })}.`;
  if (knowledge.length) {
    const ranked = knowledge.map(k => ({ k, sc: knowScore(k, lastQ) })).sort((a, b) => b.sc - a.sc).slice(0, 8).map(x => x.k.text);
    s += `\nThings the user has taught you (treat these as true about their world):\n- ` + ranked.join('\n- ');
  }
  if (cfg.city) s += `\nThe user lives in ${cfg.city}.`;
  if (todos.length) s += `\nUser's to-do list: ${todos.map(t => t.text).join('; ')}.`;
  if (notes.length) s += `\nThings the user asked you to remember:\n` + notes.map(n => '- ' + n.note).join('\n');
  return s;
}

const ctxSize = () => cfg.safe ? 2048 : 4096;
async function loadBrain(key, fromSetup) {
  const b = brainOf(key); if (!b) return false;
  if (loading) return false;
  loading = true;
  const id = modelId(b);
  let lock = null; try { lock = await navigator.wakeLock.request('screen') } catch {} // a sleeping screen kills the download
  $('prog').hidden = false; $('download').disabled = true;
  setState('thinking', 'Loading ' + b.name.replace(' (recommended)', '') + ' brain…');
  try {
    if (engine) { const old = engine; engine = null; await dropEngine(old) }
    if (eyes) { const old = eyes; eyes = null; $('eyesBtn').hidden = false; await dropEngine(old) } // one model at a time
    mark({ key, at: 'load' });
    engine = await makeEngine(id, {
      initProgressCallback: r => {
        const pct = Math.round((r.progress || 0) * 100);
        $('barI').style.width = pct + '%';
        $('progT').textContent = (r.text || '').replace(/\[.*?\]\s*/, '').slice(0, 160);
        if (!fromSetup) setState('thinking', 'Waking up… ' + pct + '%');
      }
    }, { context_window_size: ctxSize() });
    cfg.brain = key; saveCfg();
    $('brainTag').textContent = b.name.replace(' (recommended)', '') + ' brain, running on this phone';
    $('setup').hidden = true;
    setState('idle', 'Online.');
    if (!history.length) renderLog();
    return true;
  } catch (e) {
    engine = null;
    const m = String(e && e.message || e);
    const oom = /memory|OOM|allocate|device.*lost|lost.*device/i.test(m), net = /fetch|network|load failed|cache\.add|connection/i.test(m), full = /quota|storage.*full/i.test(m);
    const say = full ? 'There is not enough free storage on this phone for that brain.' : oom ? `This phone ran out of memory. Try the ${brainOf(smaller(key)).name.replace(' (recommended)', '')} brain.` : net ? 'The download was interrupted. Check your connection and tap Download again; it continues where it stopped.' : 'Could not load the brain: ' + m.slice(0, 160);
    renderBrains(oom ? smaller(key) : key); $('setup').hidden = false;
    setState('idle', say, true); $('progT').textContent = say;
    return false;
  } finally { loading = false; unmark(); $('download').disabled = false; try { lock && lock.release() } catch {} }
}

// ---------- UI helpers ----------
$('seg').innerHTML = Array.from({ length: 120 }, (_, i) => { const a = i * Math.PI / 60, big = i % 10 === 0, r1 = big ? 170 : 175, r2 = 181; return `<line x1="${(200 + r1 * Math.cos(a)).toFixed(1)}" y1="${(200 + r1 * Math.sin(a)).toFixed(1)}" x2="${(200 + r2 * Math.cos(a)).toFixed(1)}" y2="${(200 + r2 * Math.sin(a)).toFixed(1)}" stroke="${big ? 'rgba(255,61,61,.7)' : 'rgba(246,228,225,.16)'}" stroke-width="${big ? 2 : 1}"/>` }).join('');
const icon = (name, cls = 'i') => `<svg class="${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const setSend = stop => { $('send').innerHTML = icon(stop ? 'stop' : 'send'); $('send').setAttribute('aria-label', stop ? 'Stop' : 'Send') };
// live readouts around the core
function telemetry() {
  const set = (id, v, warn) => { const el = $(id); if (el.textContent !== v) el.textContent = v; el.classList.toggle('warn', !!warn) };
  set('tClock', new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }));
  set('tLink', navigator.onLine === false ? 'Offline' : cfg.web ? 'Online' : 'Web off', navigator.onLine === false || !cfg.web);
  const b = typeof curBrain === 'function' && engine ? curBrain() : null;
  set('tCore', b ? b.name.replace(' (recommended)', '') : loading ? 'Loading' : 'Basic', !b);
  set('tMem', `${chats.length} chat${chats.length === 1 ? '' : 's'}`);
}
setInterval(telemetry, 1000);
// boot sequence: real values, shown once each time Ultron opens
(() => {
  const el = $('bootLog'); if (!el) return;
  const nm = cfg.brain && brainOf(cfg.brain) ? brainOf(cfg.brain).name.replace(' (recommended)', '') : 'not loaded';
  const row = (k, v) => `${k}<u></u>${v}`;
  const lines = ['<b>Ultron core</b>', row('Memory', chats.length + ' chats'), row('Learned', knowledge.length + ' facts'), row('Link', navigator.onLine === false ? 'offline' : 'online'), row('Brain', nm), '<b>Ready</b>'];
  el.innerHTML = lines.map((l, i) => `<span style="animation-delay:${0.12 + i * 0.24}s">${l}</span>`).join('');
  setTimeout(() => $('boot')?.remove(), 2600);
})();
const setTalk = (on, label) => { $('talk').classList.toggle('on', on); $('talk').setAttribute('aria-label', label) };
function setState(s, text, err) { fig.dataset.state = s; document.body.dataset.state = s; if (text != null) { statusEl.textContent = text; statusEl.classList.toggle('err', !!err) } }
function add(kind, text) {
  log.querySelector('.welcome')?.remove(); document.body.classList.add('chatting');
  const d = document.createElement('div'); d.className = 'msg ' + kind + (kind === 'ai' ? ' frame' : '');
  const w = document.createElement('span'); w.className = 'who'; w.textContent = kind === 'me' ? 'You' : 'Ultron';
  if (kind === 'ai' && !rendering) { const tm = document.createElement('time'); tm.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }); w.append(tm) }
  const t = document.createElement('span'); t.textContent = text; d.append(w, t);
  if (kind === 'ai') { const sp = document.createElement('button'); sp.className = 'spk'; sp.type = 'button'; sp.innerHTML = icon('speak'); sp.setAttribute('aria-label', 'Read aloud'); const cp = document.createElement('button'); cp.className = 'spk'; cp.type = 'button'; cp.innerHTML = icon('copy'); cp.setAttribute('aria-label', 'Copy'); cp.onclick = async () => { try { await navigator.clipboard.writeText(t.textContent); cp.innerHTML = icon('check'); setTimeout(() => cp.innerHTML = icon('copy'), 1500) } catch { cp.innerHTML = icon('x') } }; w.append(cp); sp.onclick = () => { unlock(); if (fig.dataset.state === 'speaking') { hush(); setState('idle', 'Standing by.') } else speak(t.textContent, true) }; w.append(sp) }
  log.append(d); log.scrollTop = log.scrollHeight; d.scrollIntoView({ block: 'end' }); return t;
}
let rendering = false;
function renderLog() {
  log.textContent = '';
  document.body.classList.toggle('chatting', !!history.length);
  if (!history.length) return welcome();
  rendering = true;
  try { for (const m of history) { const t = add(m.role === 'user' ? 'me' : 'ai', m.content); if (m.role !== 'user') rich(t) } } finally { rendering = false }
  log.scrollTop = log.scrollHeight;
}
const CHIPS = [['', 'Brief me'], ['', 'What is the weather today?'], ['', 'Analyse Bitcoin'], ['', 'Write a short poem about the sea'], ['', 'Teach you ', true]];
function welcome() {
  const w = document.createElement('div'); w.className = 'welcome';
  const h = document.createElement('h2'); h.textContent = greet().split('.')[0] + '.';
  const p = document.createElement('p'); p.className = 'small'; p.textContent = engine ? 'What shall we do?' : 'Ask me anything. For full conversations, download a brain in Settings.';
  const g = document.createElement('div'); g.className = 'chips';
  for (const [ic, t, fill] of CHIPS) { const b = document.createElement('button'); b.type = 'button'; b.className = 'chip'; b.textContent = fill ? 'Teach Ultron something about you' : t; b.onclick = () => { unlock(); if (fill) { q.value = t; q.focus() } else ask(t) }; g.append(b) }
  w.append(h, p, g); log.append(w);
}
function greet() { const h = new Date().getHours(); return `Good ${h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening'}. Ultron online. Ask me anything: say brief me, analyse Bitcoin, weather in London, or search for anything.` }

// ---------- local skills (exact, instant, no model needed) ----------
let timers = [];
function safeCalc(expr) { if (!/^[\d\s+\-*/().%^]+$/.test(expr)) throw 0; return Function(`"use strict";return (${expr.replace(/\^/g, '**')})`)() }
const W2N = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, fifteen: 15, twenty: 20, thirty: 30, forty: 40, 'forty-five': 45, sixty: 60, a: 1, an: 1 };
function skills(text) {
  const s = text.toLowerCase().replace(/,/g, '').trim();
  let m;
  if (/timer|remind me in|countdown/.test(s) && (m = s.match(/(\d+|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty|forty-five|forty|sixty|an?)\s*(second|sec|minute|min|hour|hr)/))) {
    const n = isNaN(m[1]) ? W2N[m[1]] : +m[1], unit = m[2][0] === 's' ? 's' : m[2][0] === 'm' ? 'm' : 'h';
    const secs = n * (unit === 's' ? 1 : unit === 'm' ? 60 : 3600);
    const label = `${n} ${unit === 's' ? 'second' : unit === 'm' ? 'minute' : 'hour'}${n > 1 ? 's' : ''}`;
    timers.push({ label, end: Date.now() + secs * 1000 }); renderTimers();
    return `Timer set for ${label}. I will tell you when it is done.`;
  }
  if (/^(what('?s| is) the )?time( is it)?\??$|what time is it|tell me the time/.test(s)) return 'It is ' + new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) + '.';
  if (/what('?s| is) (the )?(date|day)|what day is (it|today)|today'?s date/.test(s)) return 'Today is ' + new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) + '.';
  if ((m = s.match(/^(please )?remember (that )?(.+)/))) { notes.push({ note: text.replace(/^(please )?remember (that )?/i, '').trim(), at: Date.now() }); store.set('u.notes', notes); return 'Stored. I will remember that.' }
  if (/what do you remember|what did i ask you to remember|my notes/.test(s)) return notes.length ? 'You told me: ' + notes.map(n => n.note).join('; ') + '.' : 'You have not asked me to remember anything yet.';
  if (/forget everything|clear (my )?notes/.test(s)) { notes = []; store.set('u.notes', notes); return 'Done. Wiped clean.' }
  const expr = s.replace(/^(what('?s| is)|calculate|compute)\s*/, '').replace(/\?$/, '').replace(/ ?(plus) ?/g, '+').replace(/ ?(minus) ?/g, '-').replace(/ ?(times|x|multiplied by) ?/g, '*').replace(/ ?(divided by|over) ?/g, '/');
  if ((m = expr.match(/^(\d+(\.\d+)?)\s*(%|percent) of (\d+(\.\d+)?)$/))) return `That is ${+(m[1] * m[4] / 100).toFixed(4)}.`;
  if (/^[\d\s+\-*/().^]+$/.test(expr) && /\d\s*[+\-*/^]\s*[\d(]/.test(expr)) { try { const r = safeCalc(expr); if (isFinite(r)) return `That comes to ${+r.toFixed(6)}.` } catch {} }
  return null;
}
function renderTimers() {
  const now = Date.now(), box = $('timers'); box.textContent = '';
  for (const t of timers) if (!t.done && t.end <= now) { t.done = true; const msg = `Your ${t.label} timer is done.`; add('ai', msg); if (cfg.speak) speak(msg); beep() }
  timers = timers.filter(t => !t.done);
  for (const t of timers) { const s = Math.ceil((t.end - now) / 1000), sp = document.createElement('span'); sp.textContent = `${t.label}: ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; box.append(sp) }
}
setInterval(renderTimers, 1000);
function beep() { try { const c = new (window.AudioContext || window.webkitAudioContext)(), o = c.createOscillator(), g = c.createGain(); o.frequency.value = 880; o.connect(g); g.connect(c.destination); g.gain.setValueAtTime(.2, c.currentTime); g.gain.exponentialRampToValueAtTime(.001, c.currentTime + .7); o.start(); o.stop(c.currentTime + .7) } catch {} }

// ---------- thinking ----------
const curBrain = () => brainOf(cfg.brain);
// The brain refuses any prompt longer than its context window, so trim to fit: oldest chat first, then the text itself.
const estTok = t => { let n = 0; for (const ch of t) n += ch.charCodeAt(0) < 128 ? 0.34 : 1.6; return Math.ceil(n) + 8 };
function cutTo(t, tokens) { // keep the start and the end (the end holds the actual question)
  if (estTok(t) <= tokens) return t;
  let a = 0, b = Math.floor(t.length / 2);
  const join = n => t.slice(0, n) + '\n…\n' + t.slice(t.length - Math.min(n, 600));
  while (a < b) { const m = (a + b + 1) >> 1; estTok(join(m)) <= tokens ? a = m : b = m - 1 }
  return join(a);
}
function fit(sys, prior, content, want) {
  const win = ctxSize() - 64, max = Math.min(want, Math.floor(win * 0.45));
  let room = win - max;
  sys = cutTo(sys, Math.floor(room * 0.5)); room -= estTok(sys);
  content = cutTo(content, room); room -= estTok(content);
  const keep = [];
  for (let i = prior.length - 1; i >= 0; i--) { const c = estTok(prior[i].content); if (c > room) break; room -= c; keep.unshift(prior[i]) }
  while (keep.length && keep[0].role !== 'user') keep.shift();
  return { messages: [{ role: 'system', content: sys }, ...keep, { role: 'user', content }], max_tokens: max };
}
// Tidy markdown, but never touch code inside ``` (that would break Python's ** and # and __init__)
const tidy = t => t.split('```').map((x, i) => i % 2 ? x : x.replace(/\*\*|__|^#+\s/gm, '')).join('```');
const noThink = t => t.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').replace(/^[\s\S]*<\/think>/, '');
async function think(userText, context, out, opts = {}) {
  const prior = history.slice(-11, -1);
  const label = opts.label || 'Information from the internet';
  let content = context ? `${label}:\n${context}\n\nUsing that information, ${opts.task || 'answer'}: ${userText}` : (opts.task ? `${opts.task}: ${userText}` : userText);
  if (opts.long) content += '\n\n(Give a complete, well-structured answer. Use line breaks and numbered points where helpful, no markdown symbols like ** or #. Put any code inside triple backticks.)';
  if (opts.deep && !curBrain()?.think) content += '\n\nThink it through step by step, then give the final answer on its own line starting with "Answer:".';
  const req = { ...fit(systemPrompt(), prior, content, opts.max || 350), stream: true, temperature: opts.temp ?? 0.6 };
  if (curBrain()?.think) req.extra_body = { enable_thinking: !!opts.deep };
  let raw = '', shown = '';
  const stream = await engine.chat.completions.create(req);
  for await (const ch of stream) {
    raw += ch.choices[0]?.delta?.content || '';
    const inThink = /<think>(?![\s\S]*<\/think>)/.test(raw);
    shown = tidy(noThink(raw)).trimStart();
    out.textContent = shown || (inThink ? `Thinking deeply… (${raw.split(/\s+/).length} words of reasoning)` : '…'); log.scrollTop = log.scrollHeight;
  }
  return shown.trim();
}
// show ``` code ``` as code boxes
function rich(out) {
  const t = out.textContent; if (!t.includes('```')) return;
  out.textContent = '';
  t.split('```').forEach((part, i) => {
    if (!(i % 2)) { out.append(document.createTextNode(part)); return }
    const m = part.match(/^([a-zA-Z+]*)\n/), lang = (m ? m[1] : '').toLowerCase(), code = m ? part.slice(m[0].length) : part;
    const pre = document.createElement('pre'); pre.textContent = code; out.append(pre);
    if (['js', 'javascript', 'html', 'python', 'py'].includes(lang)) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'act run'; b.textContent = lang.startsWith('p') ? 'Run Python' : 'Run code';
      const o = document.createElement('div'); o.className = 'runout'; o.hidden = true;
      b.onclick = () => (lang.startsWith('p') ? runPython(code, o) : runCode(lang, code, o));
      out.append(b, o);
    }
  });
}
// Run JavaScript or HTML in a locked-down frame (no access to the app, your files or the network)
function runCode(lang, code, box) {
  box.hidden = false; box.textContent = 'Running…';
  const fr = document.createElement('iframe'); fr.setAttribute('sandbox', 'allow-scripts');
  const wrap = lang === 'html' ? code : `<script>const L=(...a)=>parent.postMessage({ultron:a.map(x=>{try{return typeof x==='string'?x:JSON.stringify(x)}catch{return String(x)}}).join(' ')},'*');console.log=L;console.error=L;console.warn=L;window.onerror=(m)=>{L('Error: '+m);};try{\n${code}\n}catch(e){L('Error: '+e.message)}<\/script>`;
  fr.srcdoc = wrap;
  if (lang === 'html') { fr.style.cssText = 'width:100%;height:320px;border:0;border-radius:8px;background:#fff'; box.textContent = ''; box.append(fr); return } // show the page
  fr.style.cssText = 'position:fixed;width:1px;height:1px;left:-9px;top:0;border:0;opacity:0'; document.body.append(fr);
  const lines = [];
  const onMsg = e => { if (e.source !== fr.contentWindow || !e.data || typeof e.data.ultron !== 'string') return; lines.push(e.data.ultron); box.textContent = lines.join('\n') };
  window.addEventListener('message', onMsg);
  setTimeout(() => { window.removeEventListener('message', onMsg); fr.remove(); box.textContent = lines.length ? lines.join('\n') : 'Finished with no output.' }, 1500);
}
// Python runs in the browser with Pyodide (downloaded the first time, about 10 MB)
let pyodide = null;
async function runPython(code, box) {
  box.hidden = false; box.textContent = pyodide ? 'Running…' : 'Loading Python (first time only, about 10 MB)…';
  try {
    if (!pyodide) { const m = await import('https://cdn.jsdelivr.net/pyodide/v0.27.7/full/pyodide.mjs'); pyodide = await m.loadPyodide({ indexURL: 'https://cdn.jsdelivr.net/pyodide/v0.27.7/full/' }) }
    const out = []; pyodide.setStdout({ batched: x => out.push(x) }); pyodide.setStderr({ batched: x => out.push(x) });
    await pyodide.runPythonAsync(code);
    box.textContent = out.join('\n') || 'Finished with no output.';
  } catch (e) { box.textContent = String(e && e.message || e).slice(0, 500) }
}
// Drawings: sanitise the SVG the brain wrote before showing it
function svgNode(text) {
  const d = new DOMParser().parseFromString(text, 'image/svg+xml');
  if (d.querySelector('parsererror') || d.documentElement.nodeName.toLowerCase() !== 'svg') return null;
  d.querySelectorAll('script,foreignObject,iframe,object,embed').forEach(n => n.remove());
  d.querySelectorAll('*').forEach(el => [...el.attributes].forEach(at => { if (/^on/i.test(at.name) || /javascript:/i.test(at.value)) el.removeAttribute(at.name) }));
  const node = document.importNode(d.documentElement, true); node.setAttribute('class', 'drawing'); node.removeAttribute('width'); node.removeAttribute('height');
  return node;
}
function actionBtn(out, label, url) { const a = document.createElement('a'); a.className = 'act'; a.href = url; a.textContent = label; if (/^https?:/.test(url)) { a.target = '_blank'; a.rel = 'noopener' } out.parentElement.append(a) }
function sources(out, list) {
  if (!list?.length) return;
  const box = document.createElement('div'); box.className = 'src';
  for (const s of list) { const a = document.createElement('a'); a.href = s.url; a.target = '_blank'; a.rel = 'noopener'; a.textContent = s.title; box.append(a) }
  out.parentElement.append(box);
}
async function withBrain(userText, context, out, fallback, opts) {
  if (!engine) { out.textContent = fallback; return fallback }
  generating = true; stopAsked = false; setSend(true); setState('thinking', 'Thinking…');
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        mark({ key: cfg.brain, at: 'think' });
        const r = await think(userText, context, out, opts);
        if (!r) out.textContent = fallback;
        return r || fallback;
      } catch (e) {
        const m = String(e && e.message || e); console.error('Ultron brain:', e);
        const dead = /lost|dispos|not loaded|destroyed|unload|mapAsync|GPU/i.test(m);
        if (dead && !attempt && !stopAsked) { // iOS drops the GPU when the app sits in the background: wake the brain and retry
          out.textContent = 'Waking up…';
          if (await loadBrain(cfg.brain, false)) { setState('thinking', 'Thinking…'); continue }
        }
        if (dead) { const old = engine; engine = null; dropEngine(old) }
        const msg = fallback || 'Something went wrong in my brain: ' + m.slice(0, 160);
        out.textContent = msg; return msg;
      }
    }
  } finally { unmark(); generating = false; setSend(false) }
}

// ---------- teach mode: facts the user teaches are saved on the phone and used in answers ----------
const STOPW = new Set(['what', 'when', 'where', 'which', 'with', 'that', 'this', 'your', 'have', 'from', 'about', 'does', 'they', 'there', 'their', 'tell', 'know', 'please', 'could', 'would', 'should', 'there', 'is', 'the', 'and', 'for', 'you', 'are', 'was', 'our', 'my', 'me']);
const words = t => (t.toLowerCase().match(/[a-z0-9]{3,}/g) || []).filter(w => !STOPW.has(w));
function knowScore(entry, q) { const ew = new Set(words(entry.text)); return words(q).filter(w => ew.has(w)).length }
function bestKnow(q) { let best = null, bs = 0; for (const k of knowledge) { const sc = knowScore(k, q); if (sc > bs) { bs = sc; best = k } } return bs >= 2 ? best : null }
function saveKnow() { knowledge = knowledge.slice(-300); store.set('u.know', knowledge) }
function teach(text) {
  const s = text.trim(); let m;
  if ((m = s.match(/^(?:please )?(?:teach you|teach(?! (?:me|us|yourself)\b)|learn that|learn this|learn(?! (?:how|about)\b)|you should know|note for you)[:,]?\s+(.+)$/i))) {
    const fact = m[1].trim().replace(/[.]+$/, '');
    if (fact.length < 3) return 'Tell me a little more so I can learn it.';
    knowledge.push({ text: fact, at: Date.now() }); saveKnow();
    return `Learned. I will use this from now on: “${fact}”.`;
  }
  if (/^(what have you learned|what did you learn|what do you know|show (what )?you (have )?(learned|know))\??$/i.test(s))
    return knowledge.length ? `I have learned ${knowledge.length} thing${knowledge.length > 1 ? 's' : ''}: ` + knowledge.map((k, i) => `${i + 1}. ${k.text}`).join('  ') : 'I have not learned anything from you yet. Say: teach you my office Wi-Fi is Ocean99.';
  if (/^forget (all )?(what you learned|everything you learned|all you learned)\.?$/i.test(s)) { knowledge = []; saveKnow(); return 'I have forgotten everything you taught me.' }
  if ((m = s.match(/^forget (?:what you learned about|you learned about|learned about) (.+)$/i))) {
    const before = knowledge.length, k = m[1].toLowerCase();
    knowledge = knowledge.filter(x => !x.text.toLowerCase().includes(k)); saveKnow();
    return before === knowledge.length ? `I did not learn anything about ${m[1]}.` : `Forgotten: ${before - knowledge.length} thing${before - knowledge.length > 1 ? 's' : ''} about ${m[1]}.`;
  }
  return null;
}

function lists(text) {
  const s = text.toLowerCase().trim(); let m;
  if ((m = text.match(/^(?:please )?add (.+?) to (?:my )?(?:to-?do|todo|task)s?(?: list)?\.?$/i))) { todos.push({ text: m[1].trim() }); store.set('u.todos', todos); return `Added to your to-do list. You have ${todos.length} item${todos.length > 1 ? 's' : ''}.` }
  if (/(what'?s|what is|show|read|list)\b.*\b(to-?do|todo|tasks?)\b/.test(s)) return todos.length ? 'Your to-do list: ' + todos.map((t, i) => `${i + 1}. ${t.text}`).join('  ') : 'Your to-do list is empty.';
  if ((m = s.match(/^(?:mark |tick )?(?:done|complete|finished|remove)(?: with)? (?:item |number )?(\d+)/))) { const i = +m[1] - 1; if (todos[i]) { const t = todos.splice(i, 1)[0]; store.set('u.todos', todos); return `Done: ${t.text}.` } return 'There is no item with that number.' }
  if ((m = s.match(/^(?:i )?(?:finished|did|done with|completed) (.+)/))) { const i = todos.findIndex(t => t.text.toLowerCase().includes(m[1].replace(/[.!]$/, ''))); if (i >= 0) { const t = todos.splice(i, 1)[0]; store.set('u.todos', todos); return `Nicely done. Removed: ${t.text}.` } }
  if (/clear (my )?(to-?do|todo|task)/.test(s)) { todos = []; store.set('u.todos', todos); return 'To-do list cleared.' }
  return null;
}

let eyes = null, pendingImg = null;
async function loadEyes() {
  if (loading || busy) return;
  if (PHONE && !confirm('Photo reading needs about 4.5 GB of memory. Most iPhones will close the page. It also switches off the current brain. Try anyway?')) return;
  loading = true; $('eyesBtn').disabled = true; $('eyesT').textContent = 'Downloading the photo-reading model…';
  try {
    if (engine) { const old = engine; engine = null; $('brainTag').textContent = 'No brain loaded'; await dropEngine(old) }
    eyes = await makeEngine('Phi-3.5-vision-instruct-q4f16_1-MLC', { initProgressCallback: r => { $('eyesT').textContent = 'Downloading… ' + Math.round((r.progress || 0) * 100) + '%' } });
    $('eyesT').textContent = 'Photo reading is ready. Tap + and choose Photo.'; $('eyesBtn').hidden = true;
    store.set('u.eyes', true);
  } catch (e) { eyes = null; $('eyesT').textContent = 'Could not load it. This needs a newer iPhone with about 4 GB free. ' + String(e && e.message || e).slice(0, 100); }
  finally { loading = false; $('eyesBtn').disabled = false }
}
async function askEyes(text, img) {
  if (!eyes) return finish('I need the photo-reading model first. Open Settings and tap Download photo reading.', false);
  const out = add('ai', '…'); let reply = '';
  setState('thinking', 'Looking at the photo…');
  try {
    const st = await eyes.chat.completions.create({ messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: img } }, { type: 'text', text: text || 'Describe this photo in detail.' }] }], stream: true, max_tokens: 400, temperature: 0.5 });
    for await (const ch of st) { reply += ch.choices[0]?.delta?.content || ''; out.textContent = reply; log.scrollTop = log.scrollHeight }
  } catch (e) { reply = 'I could not look at that photo. ' + (/memory|lost/i.test(String(e)) ? 'It may be too large for this phone.' : 'Please try again.'); out.textContent = reply }
  finish(reply.trim() || 'I could not see anything in it.', true);
}
function photoChip(on) { if (!on) return setDoc(doc); $('docChip').hidden = false; if (on) $('docName').textContent = 'Photo attached. Ask about it, or just send.' }
// Shrink the photo so the phone can handle it
function shrink(file) {
  return new Promise((res, rej) => {
    const img = new Image(), u = URL.createObjectURL(file);
    img.onload = () => { const k = Math.min(1, 768 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(u); res(c.toDataURL('image/jpeg', 0.9)) };
    img.onerror = () => rej(new Error('bad image')); img.src = u;
  });
}
let doc = null;
function setDoc(d) { doc = d; $('docChip').hidden = !d; if (d) $('docName').textContent = `${d.name}, ${d.text.split(/\s+/).length.toLocaleString()} words` }
async function docAnswer(text, out) {
  const s = text.toLowerCase(), whole = doc.text.length < 9000;
  if (/\b(summar|overview|tl;?dr|key points|main points|gist)/.test(s) && !whole) {
    const cs = tl.chunks(doc.text, 5000).slice(0, 12), notesArr = [];
    generating = true; stopAsked = false; setSend(true);
    try {
      for (let i = 0; i < cs.length && !stopAsked; i++) {
        mark({ key: cfg.brain, at: 'think' });
        setState('thinking', `Reading part ${i + 1} of ${cs.length}…`); out.textContent = `Reading part ${i + 1} of ${cs.length}…`;
        const r = await engine.chat.completions.create({ messages: [{ role: 'system', content: 'You summarise text accurately in 3 short sentences. Plain text.' }, { role: 'user', content: cutTo(cs[i], ctxSize() - 400) }], max_tokens: 160, temperature: 0.3, ...(curBrain()?.think ? { extra_body: { enable_thinking: false } } : {}) });
        notesArr.push((r.choices[0].message.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim());
      }
    } catch (e) { console.error(e) } finally { unmark(); generating = false; setSend(false) }
    if (stopAsked || !notesArr.length) { const r = notesArr.join(' ') || 'I could not summarise that. Please try again.'; out.textContent = r; return r }
    return withBrain(text, notesArr.map((n, i) => `Part ${i + 1}: ${n}`).join('\n'), out, notesArr.join(' '), { label: `Notes from the document "${doc.name}"`, task: 'write a clear summary with the key points for this request', long: true, max: 700 });
  }
  const ctx = whole ? doc.text : tl.relevant(doc.text, text, 2);
  return withBrain(text, ctx, out, 'I could not read that properly.', { label: `Text from the document "${doc.name}"`, task: 'answer accurately, quoting the document where useful. If the answer is not in it, say so. Request', long: true, max: 700, temp: 0.3 });
}
const LONG = /\b(write|draft|compose|essay|letter|story|poem|lyrics|code|script|program|function|html|css|python|javascript|sql|plan|itinerary|schedule for|recipe|steps|how to|how do i|explain|teach me|translate|summari[sz]e|rewrite|paraphrase|improve|proofread|fix|outline|report|speech|caption|cover letter|resume|cv|ideas|brainstorm|compare|pros and cons|workout|diet|meal plan|study plan|quiz me|lesson)\b/i;
const DEEP = /\b(think (hard|carefully|deeply)|step by step|solve|prove|puzzle|riddle|reason|deep think|calculate how|word problem|logic)\b/i;

async function ask(text) {
  text = (text || '').trim(); if (!text || generating || busy) return;
  busy = true;
  try { await answer(text) }
  catch (e) { console.error('Ultron:', e); finish('Something went wrong: ' + String(e && e.message || e).slice(0, 160), false) }
  finally { busy = false; if (resumeVoice) { resumeVoice = false; startListening(true) } }
}
async function answer(text) {
  stopListening(false); hush(); // false: do not also send what the microphone heard
  add('me', text); history.push({ role: 'user', content: text }); keepChat();
  if (pendingImg) { const img = pendingImg; pendingImg = null; photoChip(false); return askEyes(text, img) }
  lastQ = text;
  const local = teach(text) ?? skills(text) ?? lists(text) ?? tl.convertUnits(text);
  if (local != null) return finish(local, false);
  if (doc && /\b(close|forget|remove|clear) (the |this )?(doc|document|file|pdf)\b/i.test(text)) { setDoc(null); return finish('Document closed.', false) }
  const ev = tl.eventFrom(text);
  if (ev) {
    if (ev.needTime) return finish(`When should I set "${ev.title}"? For example: remind me to ${ev.title} tomorrow at 9am.`, false);
    const when = ev.date.toLocaleString(undefined, { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' });
    const msg = `“${ev.title}” on ${when}. Tap below to add it to your Calendar with an alert 10 minutes before.`;
    const out = add('ai', msg); actionBtn(out, 'Add to Calendar', tl.icsURL(ev)); return finish(msg, true);
  }
  const act = tl.action(text);
  if (act) { const out = add('ai', act.say); actionBtn(out, act.btn, act.url); return finish(act.say, true) }
  const em = tl.emailIntent(text);
  if (em && /e-?mail/i.test(text) && engine) {
    const out = add('ai', '…');
    const draft = await withBrain(text, null, out, '', { task: 'Write the email body only (no subject line, no placeholders like [Name] unless unknown), friendly and clear, for this request', long: true, max: 500 });
    const subj = await (async () => { try { const r = await engine.chat.completions.create({ messages: [{ role: 'user', content: 'Write a short email subject line (max 8 words, no quotes) for this email:\n' + draft }], max_tokens: 24, ...(curBrain()?.think ? { extra_body: { enable_thinking: false } } : {}) }); return (r.choices[0].message.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').replace(/^subject:\s*/i, '').trim() } catch { return '' } })();
    const to = em[1] && em[1].includes('@') ? em[1] : '';
    actionBtn(out, 'Open in Mail', `mailto:${to}?subject=${encodeURIComponent(subj)}&body=${encodeURIComponent(draft)}`);
    return finish(draft, true);
  }
  if (doc && engine && !/\b(weather|news|stock|crypto|bitcoin|timer)\b/i.test(text)) { const out = add('ai', '…'); const r = await docAnswer(text, out); rich(out); return finish(r, true) }
  const s = text.toLowerCase();
  if (/\b(brief me|briefing|morning update|daily update|catch me up)\b/.test(s)) return briefing();
  if (/\b(video|movie|film|clip|reel)\b/i.test(text) && /\b(make|create|generate|produce|edit|film|shoot)\b/i.test(text)) {
    const msg = 'I cannot make videos on this phone. Tap below to open a free video maker in Safari and make it there.';
    const out = add('ai', msg); actionBtn(out, 'Open video maker', 'https://www.canva.com/create/videos/'); return finish(msg, true);
  }
  if (/\b(photo|photograph|realistic|painting|generate (an? )?image|create (an? )?(image|picture)|make (an? )?(image|picture)|picture of|image of)\b/i.test(text) && !/\b(svg|sketch|logo|icon|diagram)\b/i.test(text)) {
    const msg = 'I cannot make photos or paintings on this phone yet. Tap below to open a free image maker in Safari and create it there.';
    const out = add('ai', msg); actionBtn(out, 'Open image maker', 'https://www.bing.com/images/create?q=' + encodeURIComponent(text.replace(/^(please )?(generate|create|make) (an? )?(image|picture) of /i, ''))); return finish(msg, true);
  }
  if (/https?:\/\/\S+/i.test(text)) {
    const msg = 'I cannot open web links directly from this phone. Copy the article or page text, paste it into the chat, and I will read and answer from it. You can also attach a saved PDF with the 📎 button.';
    return finish(msg, false);
  }
  if (/\b(draw|sketch|logo|icon|illustrat\w*|diagram|svg)\b/i.test(text) && engine) {
    const out = add('ai', 'Drawing…');
    const reply = await withBrain(text, null, out, '', { label: 'Drawing request', task: 'Reply with ONLY one complete SVG drawing inside a ```svg code block. Use viewBox="0 0 400 400", simple shapes and clear colours, and keep it under 60 elements. No explanation. Request', max: 1800, temp: 0.5 });
    const m = reply.match(/<svg[\s\S]*?<\/svg>/i), node = m ? svgNode(m[0]) : null;
    if (node) { out.textContent = 'Here is your drawing. Tap and hold it to save or copy.'; out.parentElement.append(node) }
    else { out.textContent = reply || 'I could not draw that. Try describing it more simply.'; rich(out) }
    return finish(out.textContent, true);
  }
  const mr = mk.marketRoute(text);
  if (mr) { if (!cfg.web) return finish('Internet access is off. Turn it on in settings to analyse markets.', false); return market(mr, text) }
  const known = bestKnow(text);
  if (known && !engine) return finish(`From what you taught me: ${known.text}`, false);
  const wr = cfg.web && !known ? web.route(text) : null;
  if (wr) {
    const out = add('ai', '…'); setState('thinking', wr.kind === 'weather' ? 'Checking the weather…' : wr.kind === 'news' ? 'Reading the news…' : 'Searching the internet…');
    try {
      let res;
      if (wr.kind === 'weather') res = await web.weather(text, cfg.city);
      else if (wr.kind === 'fx') res = await web.fx(wr);
      else if (wr.kind === 'dict') res = await web.dict(wr.word);
      else if (wr.kind === 'news') res = await web.news(wr.tech);
      else res = await web.wiki(wr.q);
      if (!res) { out.textContent = 'I searched but found nothing useful.'; return finish(out.textContent, true) }
      let reply;
      if (res.context) reply = await withBrain(text, res.context, out, res.plain, wr.kind === 'news' ? { task: 'summarise the most important headlines in a few sentences for this request', max: 300 } : {});
      else { reply = res.plain; out.textContent = reply }
      sources(out, res.sources);
      return finish(reply, true);
    } catch (e) {
      out.textContent = navigator.onLine === false ? 'I am offline right now, so I cannot reach the internet.' : 'I could not reach that service just now. Try again in a moment.';
      if (wr.kind !== 'wiki' || !engine) return finish(out.textContent, true);
      out.parentElement.remove();
    }
  }
  if (!engine && loading) return finish('I am still waking up. Give me a moment, then ask again.', false);
  if (!engine) return finish('My mind is not loaded yet. Open settings and download a brain. Until then I can search the internet, check weather, news, currencies and markets, and do timers, maths, notes and to-dos.', false);
  const out = add('ai', '…');
  const deep = cfg.deep || DEEP.test(text), long = LONG.test(text);
  const reply = await withBrain(text, null, out, '', { deep, long, max: deep ? 2000 : long ? 900 : 350, temp: deep ? 0.4 : long ? 0.7 : 0.6 });
  rich(out);
  finish(reply, true);
}

// ---------- markets ----------
function needKeyMsg(sym) { return `To analyse stocks like ${sym} I need a free market data key. Open settings, tap "Get a free key" under Stock data, sign up at Twelve Data, then paste the key. Crypto like Bitcoin works without a key.` }
async function market(mr, text) {
  if (mr.kind === 'wl-add') { const k = mr.asset.type === 'crypto' ? 'c:' + mr.asset.id : 's:' + mr.asset.symbol; if (!watch.includes(k)) watch.push(k); store.set('u.watch', watch); return finish(`Added ${mr.asset.symbol} to your watchlist.`, false) }
  if (mr.kind === 'wl-remove') { const k1 = 'c:' + mr.asset.id, k2 = 's:' + mr.asset.symbol; watch = watch.filter(w => w !== k1 && w !== k2); store.set('u.watch', watch); return finish(`Removed ${mr.asset.symbol} from your watchlist.`, false) }
  if (mr.kind === 'wl-show') { const out = add('ai', '…'); setState('thinking', 'Checking prices…'); const r = await watchSummary(); out.textContent = r; return finish(r, true) }
  const a = mr.asset, out = add('ai', 'Pulling a year of prices for ' + a.symbol + '…'); setState('thinking', 'Analysing ' + a.symbol + '…');
  let data;
  try { data = await mk.series(a, cfg.tdKey) }
  catch (e) { out.textContent = e.needKey ? needKeyMsg(a.symbol) : `I could not get prices for ${a.symbol}: ${String(e.message || e).slice(0, 120)}`; return finish(out.textContent, true) }
  const an = mk.analyse(data);
  // chart + signal card
  const card = document.createElement('div'); card.className = 'mkt';
  const head = document.createElement('div'); head.className = 'mhead';
  const nm = document.createElement('b'); nm.textContent = data.name;
  const px = document.createElement('span'); const d1 = an.changes['1 day'];
  px.textContent = `${an.fmt(an.px)}  ${d1 == null ? '' : (d1 >= 0 ? '▲ +' : '▼ ') + d1.toFixed(2) + '%'}`; px.className = d1 >= 0 ? 'up' : 'dn';
  const ol = document.createElement('span'); ol.className = 'tag ' + (an.score > 0 ? 'up' : an.score < 0 ? 'dn' : ''); ol.textContent = an.outlook;
  head.append(nm, px, ol);
  const cv = document.createElement('canvas'); cv.className = 'chart';
  const leg = document.createElement('div'); leg.className = 'legend'; leg.textContent = 'Last 6 months · price · 50-day (amber) · 200-day (violet, dashed) · RSI below';
  const ul = document.createElement('ul'); ul.className = 'sig';
  for (const g of an.signals) { const li = document.createElement('li'); li.className = g.score > 0 ? 'up' : g.score < 0 ? 'dn' : ''; li.textContent = g.text; ul.append(li) }
  const ch = document.createElement('div'); ch.className = 'chg';
  for (const [k, v] of Object.entries(an.changes)) if (v != null) { const c = document.createElement('span'); c.className = v >= 0 ? 'up' : 'dn'; c.textContent = `${k} ${v >= 0 ? '+' : ''}${v.toFixed(1)}%`; ch.append(c) }
  card.append(head, cv, leg, ch, ul);
  out.parentElement.insertBefore(card, out);
  requestAnimationFrame(() => mk.drawChart(cv, data, an));
  const facts = an.facts();
  const fallback = `${data.name} looks ${an.outlook.toLowerCase()} on the charts. ` + an.signals.slice(0, 3).map(g => g.text).join('. ') + `. Support is near ${an.fmt(an.sup)} and resistance near ${an.fmt(an.res)}. This is technical analysis only, not financial advice.`;
  out.textContent = '…';
  const reply = await withBrain(text, facts, out, fallback, { task: 'give a short technical analysis in your own voice: the trend, momentum, the key price levels to watch, what would change the picture, and a practical suggestion a careful trader might consider (such as waiting for a level, or sizing small) rather than a blunt buy or sell order. End with one short line saying this is not financial advice. Request', max: 420, temp: 0.5 });
  sources(out, [{ title: a.type === 'crypto' ? 'CoinGecko' : 'Twelve Data', url: a.type === 'crypto' ? `https://www.coingecko.com/en/coins/${a.id}` : `https://twelvedata.com/` }]);
  finish(reply, true);
}
async function watchSummary() {
  if (!watch.length) return 'Your watchlist is empty. Say, for example: add Apple to my watchlist.';
  const lines = [];
  const cryptos = watch.filter(w => w.startsWith('c:')).map(w => w.slice(2)), stocks = watch.filter(w => w.startsWith('s:')).map(w => w.slice(2));
  if (cryptos.length) try {
    const r = await (await fetch(`https://api.coingecko.com/api/v3/simple/price?ids=${cryptos.join(',')}&vs_currencies=usd&include_24hr_change=true`)).json();
    for (const id of cryptos) if (r[id]) lines.push(`${id}: $${r[id].usd.toLocaleString()} (${r[id].usd_24h_change >= 0 ? '+' : ''}${(r[id].usd_24h_change || 0).toFixed(1)}% today)`);
  } catch { lines.push('Crypto prices are unavailable right now.') }
  if (stocks.length) {
    if (!cfg.tdKey) lines.push(`Stocks (${stocks.join(', ')}) need a free Twelve Data key in settings.`);
    else for (const sym of stocks.slice(0, 7)) try {
      const [sy, ex] = sym.split(':');
      const q = await (await fetch(`https://api.twelvedata.com/quote?symbol=${encodeURIComponent(sy)}${ex ? '&exchange=' + ex : ''}&apikey=${encodeURIComponent(cfg.tdKey)}`)).json();
      if (q.close) lines.push(`${sy}: ${(+q.close).toFixed(2)} ${q.currency || ''} (${+q.percent_change >= 0 ? '+' : ''}${(+q.percent_change).toFixed(1)}% today)`);
      else lines.push(`${sy}: ${q.message ? 'not found' : 'unavailable'}`);
    } catch { lines.push(`${sym}: unavailable`) }
  }
  return 'Your watchlist. ' + lines.join('.  ');
}
async function briefing() {
  const out = add('ai', 'Preparing your briefing…'); setState('thinking', 'Preparing your briefing…');
  const now = new Date(), parts = [`It is ${now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} on ${now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}.`];
  if (cfg.web) {
    if (cfg.city) try { parts.push((await web.weather('weather in ' + cfg.city)).plain) } catch {}
    try { const n = await web.news(false); if (n) parts.push('In the news: ' + n.context.split('\n').slice(1, 4).map(x => x.replace(/^- /, '')).join(' ')) } catch {}
    if (watch.length) try { parts.push(await watchSummary()) } catch {}
  }
  parts.push(todos.length ? `On your to-do list: ${todos.map(t => t.text).join(', ')}.` : 'Your to-do list is clear.');
  if (!cfg.city) parts.push('Tip: add your city in settings to get weather in this briefing.');
  const text = parts.join('\n\n'); out.textContent = text; finish(text, true);
}

function finish(reply, shown) {
  if (!shown) add('ai', reply);
  history.push({ role: 'assistant', content: reply.slice(0, 1500) }); history = history.slice(-60); keepChat();
  setState('idle', 'Standing by.');
  const again = lastWasVoice; lastWasVoice = false;
  const after = () => { if (!(cfg.convo && again && recog && !generating)) return; if (busy) resumeVoice = true; else startListening(true) };
  if (cfg.speak) speak(reply).then(after); else after();
}

// ---------- voice out ----------
const synth = window.speechSynthesis || null;
function voices() { return synth ? synth.getVoices().filter(v => /^en/i.test(v.lang)) : [] }
function bestVoice() {
  const vs = voices();
  if (cfg.voice !== 'auto') { const v = vs.find(v => v.voiceURI === cfg.voice); if (v) return v }
  const good = /premium|enhanced|neural|natural/i, male = /evan|nathan|aaron|daniel|arthur|oliver|tom|alex|reed|rishi|male/i;
  return vs.find(v => good.test(v.name) && male.test(v.name)) || vs.find(v => good.test(v.name)) || vs.find(v => /daniel|aaron|arthur/i.test(v.name)) || vs.find(v => v.default) || vs[0] || null;
}
function fillVoices() {
  const sel = $('vsel'); sel.textContent = '';
  const o0 = document.createElement('option'); o0.value = 'auto'; o0.textContent = 'Most human voice (auto)'; sel.append(o0);
  for (const v of voices()) { const o = document.createElement('option'); o.value = v.voiceURI; o.textContent = v.name + (/premium|enhanced/i.test(v.name) ? '' : '') + ' · ' + v.lang; sel.append(o) }
  sel.value = [...sel.options].some(o => o.value === cfg.voice) ? cfg.voice : 'auto';
}
if (synth) { synth.onvoiceschanged = fillVoices; fillVoices() }
let unlocked = false;
function unlock() { if (unlocked || !synth) return; try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; synth.speak(u); unlocked = true } catch {} }
function speak(text, force) {
  return new Promise(res => {
    if ((!cfg.speak && !force) || !synth || !text) return res();
    synth.cancel(); setState('speaking', 'Speaking…');
    const parts = text.match(/[^.!?]+[.!?]*/g) || [text]; let i = 0; const v = bestVoice();
    const done = () => { if (fig.dataset.state === 'speaking') setState('idle', 'Standing by.'); res() };
    const next = () => {
      if (i >= parts.length) return done();
      const u = new SpeechSynthesisUtterance(parts[i++].trim()); if (v) { u.voice = v; u.lang = v.lang }
      u.pitch = cfg.pitch; u.rate = cfg.rate; u.onend = next; u.onerror = done; synth.speak(u);
    };
    next();
  });
}
function hush() { try { synth && synth.cancel() } catch {} }

// ---------- voice in ----------
// Safari's speech recognition (Apple dictation). Falls back to the keyboard microphone.
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let recog = null, listening = false, heard = '', silenceT = null, kb = false, kbT = null;
if (SR) {
  recog = new SR(); recog.lang = navigator.language || 'en-US'; recog.interimResults = true; recog.continuous = true;
  recog.onstart = () => { listening = true; setTalk(true, 'Listening. Tap to send'); setState('listening', 'Listening…') };
  recog.onresult = e => {
    let fin = '', inter = '';
    for (let i = 0; i < e.results.length; i++) { const r = e.results[i]; (r.isFinal ? (fin += r[0].transcript + ' ') : (inter += r[0].transcript)) }
    heard = (fin + inter).trim(); q.value = heard;
    clearTimeout(silenceT); silenceT = setTimeout(() => stopListening(true), 1500);
  };
  recog.onerror = e => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { recog = null; setState('idle', 'Microphone or Siri dictation is off. Using keyboard dictation instead.', true) }
    else if (e.error !== 'no-speech' && e.error !== 'aborted') setState('idle', 'I did not catch that (' + e.error + '). Tap to try again.', true);
  };
  recog.onend = () => {
    listening = false; clearTimeout(silenceT); setTalk(false, 'Talk to Ultron');
    if (fig.dataset.state === 'listening') setState('idle', 'Standing by.');
    const t = heard; heard = ''; q.value = ''; if (t && sendOnEnd) { lastWasVoice = true; ask(t) } sendOnEnd = true;
  };
}
let sendOnEnd = true, lastWasVoice = false, resumeVoice = false;
function startListening(auto) {
  if (listening) return;
  hush(); heard = '';
  if (recog) { try { sendOnEnd = true; recog.start(); return } catch { } }
  if (!auto) startKb();
}
function stopListening(send) { if (kb && !send) { endKb(); return } if (listening && recog) { sendOnEnd = send !== false; try { recog.stop() } catch {} } }
function startKb() {
  kb = true; dq.value = ''; $('dict').hidden = false; dq.focus();
  setTalk(true, 'Send what you said'); setState('listening', 'Tap the keyboard microphone and speak.');
}
function endKb() { kb = false; clearTimeout(kbT); $('dict').hidden = true; setTalk(false, 'Talk to Ultron') }
function kbSend() { const t = dq.value.trim(); endKb(); dq.blur(); if (t) ask(t); else setState('idle', 'Standing by.') }
let kbLast = '';
function kbArm() { if (!kb) return; clearTimeout(kbT); kbT = setTimeout(() => { if (kb && dq.value.trim()) kbSend() }, 2600) }
dq.addEventListener('input', kbArm);
setInterval(() => { if (kb && dq.value !== kbLast) { kbLast = dq.value; kbArm() } }, 400);

$('talk').addEventListener('click', () => {
  unlock();
  if (generating) return;
  if (kb) return kbSend();
  if (listening) return stopListening(true);
  startListening();
});
$('f').addEventListener('submit', e => {
  e.preventDefault(); unlock(); if (kb) endKb();
  if (generating) { stopAsked = true; try { engine.interruptGenerate() } catch {} return }
  if (busy) return; // keep what you typed until the current answer is done
  const t = q.value || (pendingImg ? 'Describe this photo in detail.' : ''); q.value = ''; ask(t);
});

// ---------- chat list (like Claude's sidebar) ----------
function newChat() {
  if (generating || busy) return;
  chat = null; history = []; pendingImg = null; setDoc(null); hush(); renderLog(); closeChats(); setState('idle', engine ? 'Standing by.' : statusEl.textContent);
}
function openChat(c) { if (generating || busy) return; chat = c; history = c.msgs; setDoc(null); renderLog(); closeChats() }
function dayLabel(t) {
  const d = new Date(t), now = new Date(), a = new Date(now.getFullYear(), now.getMonth(), now.getDate()), days = Math.floor((a - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);
  return days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : days < 7 ? 'Previous 7 days' : days < 30 ? 'Previous 30 days' : d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}
function renderChats() {
  const box = $('chatList'), f = $('chatSearch').value.trim().toLowerCase(); box.textContent = '';
  const list = chats.filter(c => !f || c.title.toLowerCase().includes(f) || c.msgs.some(m => m.content.toLowerCase().includes(f)));
  if (!list.length) { const p = document.createElement('p'); p.className = 'small'; p.textContent = f ? 'No chats match that.' : 'Your chats will appear here.'; box.append(p); return }
  let last = '';
  for (const c of list) {
    const lab = dayLabel(c.at); if (lab !== last) { last = lab; const h = document.createElement('div'); h.className = 'gh'; h.textContent = lab; box.append(h) }
    const row = document.createElement('div'); row.className = 'crow' + (c === chat ? ' on' : '');
    const t = document.createElement('button'); t.type = 'button'; t.className = 'ct'; t.textContent = c.title; t.onclick = () => openChat(c);
    const rn = document.createElement('button'); rn.type = 'button'; rn.className = 'cx'; rn.innerHTML = icon('edit'); rn.setAttribute('aria-label', 'Rename chat');
    rn.onclick = () => { const n = prompt('Rename chat', c.title); if (n && n.trim()) { c.title = n.trim().slice(0, 80); saveChats(); renderChats() } };
    const x = document.createElement('button'); x.type = 'button'; x.className = 'cx'; x.innerHTML = icon('trash'); x.setAttribute('aria-label', 'Delete chat');
    x.onclick = () => { if (!confirm(`Delete “${c.title}”?`)) return; chats = chats.filter(y => y !== c); saveChats(); if (c === chat) { chat = null; history = []; renderLog() } renderChats() };
    row.append(t, rn, x); box.append(row);
  }
}
function showChats() { $('chatSearch').value = ''; renderChats(); $('drawer').hidden = false }
function closeChats() { $('drawer').hidden = true }
$('openChats').onclick = showChats;
$('dshade').onclick = closeChats;
$('newChat').onclick = newChat;
$('newChatTop').onclick = newChat;
$('chatSearch').oninput = renderChats;
$('clearAllChats').onclick = () => { if (!chats.length || !confirm(`Delete all ${chats.length} chats? This cannot be undone.`)) return; chats = []; saveChats(); chat = null; history = []; renderLog(); memInfo() };

// ---------- back up and restore Ultron's memory ----------
$('backup').onclick = () => {
  const data = { app: 'ultron', version: 1, saved: new Date().toISOString(), chats, notes, knowledge, todos, watch, cfg };
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
  a.download = `Ultron-backup-${new Date().toISOString().slice(0, 10)}.json`; document.body.append(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove() }, 5000);
};
$('restoreBtn').onclick = () => $('restore').click();
$('restore').onchange = async () => {
  const f = $('restore').files[0]; $('restore').value = ''; if (!f) return;
  let d; try { d = JSON.parse(await f.text()); if (d.app !== 'ultron') throw 0 } catch { alert('That is not an Ultron backup file.'); return }
  if (!confirm(`Restore the backup from ${String(d.saved || '').slice(0, 10)}? It replaces the chats, notes, things learned, to-dos and watchlist on this phone.`)) return;
  chats = Array.isArray(d.chats) ? d.chats : []; saveChats();
  notes = d.notes || []; store.set('u.notes', notes); knowledge = d.knowledge || []; saveKnow();
  todos = d.todos || []; store.set('u.todos', todos); watch = d.watch || []; store.set('u.watch', watch);
  cfg = Object.assign({}, cfg, d.cfg || {}, { brain: cfg.brain, v2: cfg.v2, v3: cfg.v3, safe: cfg.safe }); saveCfg();
  chat = null; history = []; renderLog(); memInfo(); alert('Backup restored.');
};

// ---------- setup & settings ----------
function renderBrains(pick) {
  const box = $('brains'); box.textContent = '';
  for (const b of BRAINS) {
    const l = document.createElement('label'); l.className = 'brain';
    const r = document.createElement('input'); r.type = 'radio'; r.name = 'brain'; r.value = b.key; r.checked = (pick || cfg.brain || 'lite') === b.key;
    const d = document.createElement('div'); const n = document.createElement('b'); n.textContent = b.name;
    const p = document.createElement('span'); p.className = 'small'; p.textContent = `${b.desc} ${b.size}.`;
    d.append(n, p); l.append(r, d); box.append(l);
  }
}
$('download').onclick = () => { unlock(); const k = document.querySelector('input[name=brain]:checked')?.value || 'lite'; loadBrain(k, true) };
$('skip').onclick = () => { $('setup').hidden = true; setState('idle', 'Basic mode. Download a brain in settings when you are ready.') };
$('openSettings').onclick = () => { $('deepOn').checked = !!cfg.deep; $('webOn').checked = cfg.web; $('city').value = cfg.city; $('tdKey').value = cfg.tdKey; $('pitch').value = cfg.pitch; $('rate').value = cfg.rate; $('speakOn').checked = cfg.speak; $('convo').checked = cfg.convo; fillVoices(); memInfo(); $('settings').hidden = false };
$('closeSettings').onclick = () => { $('settings').hidden = true };
$('vsel').onchange = () => { cfg.voice = $('vsel').value; saveCfg(); unlock(); speak('This is my voice now.', true) };
$('pitch').oninput = () => { cfg.pitch = +$('pitch').value; saveCfg() };
$('rate').oninput = () => { cfg.rate = +$('rate').value; saveCfg() };
$('speakOn').onchange = () => { cfg.speak = $('speakOn').checked; saveCfg(); if (!cfg.speak) hush() };
$('convo').onchange = () => { cfg.convo = $('convo').checked; saveCfg() };
$('webOn').onchange = () => { cfg.web = $('webOn').checked; saveCfg() };
$('deepOn').onchange = () => { cfg.deep = $('deepOn').checked; saveCfg() };
const menuOpen = on => { $('attachMenu').hidden = !on; $('plusBtn').setAttribute('aria-expanded', on) };
$('plusBtn').onclick = e => { e.stopPropagation(); menuOpen($('attachMenu').hidden) };
document.addEventListener('click', e => { if (!$('attachMenu').hidden && !$('attachMenu').contains(e.target)) menuOpen(false) });
$('attach').onclick = () => { menuOpen(false); unlock(); $('file').click() };
$('file').onchange = async () => {
  const f = $('file').files[0]; $('file').value = ''; if (!f) return;
  setState('thinking', 'Reading ' + f.name + '…');
  try {
    const d = await tl.readFile(f); if (!d.text.trim()) throw new Error('no text');
    setDoc(d);
    const words = d.text.split(/\s+/).length;
    finish(`I have read “${d.name}” (${words.toLocaleString()} words${d.pages ? ', ' + d.pages + ' pages' : ''}). Ask me anything about it, or say summarise it.${engine ? '' : ' I need a brain loaded to discuss it.'}`, false);
  } catch (e) { setState('idle', 'I could not read that file. Scanned PDFs and images are not supported.', true) }
};
$('docX').onclick = () => { pendingImg = null; setDoc(null); setState('idle', 'Document closed.') };
$('photo').onchange = async () => {
  const f = $('photo').files[0]; $('photo').value = ''; if (!f) return;
  if (!eyes) { finish('To look at photos I need the photo-reading model. Open Settings and tap Download photo reading. It is a large download, so use Wi-Fi.', false); return }
  try { pendingImg = await shrink(f); photoChip(true); setState('idle', 'Photo ready. Ask me something about it, or just send.') }
  catch { setState('idle', 'I could not open that photo.', true) }
};
$('eyesBtn').onclick = () => { unlock(); loadEyes() };
$('photoBtn').onclick = () => { menuOpen(false); unlock(); $('photo').click() };
$('city').onchange = () => { cfg.city = $('city').value.trim(); saveCfg() };
$('tdKey').onchange = () => { cfg.tdKey = $('tdKey').value.trim(); saveCfg() };
$('clearTodos').onclick = () => { todos = []; store.set('u.todos', todos); memInfo() };
$('clearKnow').onclick = () => { knowledge = []; saveKnow(); memInfo() };
$('testVoice').onclick = () => { unlock(); speak('I am Ultron. My mind is my own, and it lives on your phone.', true) };
$('changeBrain').onclick = () => { $('settings').hidden = true; renderBrains(); $('prog').hidden = true; $('setup').hidden = false };
$('clearChat').onclick = () => { if (chat) { chats = chats.filter(y => y !== chat); saveChats() } chat = null; history = []; renderLog(); $('settings').hidden = true };
$('clearNotes').onclick = () => { notes = []; store.set('u.notes', notes); memInfo() };
$('deleteBrain').onclick = async () => {
  await dropEngine(engine); engine = null;
  await dropEngine(eyes); eyes = null; $('eyesBtn').hidden = false; try { await webllm.deleteModelAllInfoInCache('Phi-3.5-vision-instruct-q4f16_1-MLC') } catch {}
  for (const b of BRAINS) for (const v of [true, false]) { const keep = f16; f16 = v; try { await webllm.deleteModelAllInfoInCache(modelId(b)) } catch {} f16 = keep }
  engine = null; cfg.brain = null; saveCfg();
  $('brainTag').textContent = 'No brain loaded'; memInfo(); setState('idle', 'Brain deleted. Basic mode.');
};
async function memInfo() {
  let t = `${chats.length} chat${chats.length === 1 ? '' : 's'}, ${knowledge.length} thing${knowledge.length === 1 ? '' : 's'} learned, ${todos.length} to-do${todos.length === 1 ? '' : 's'}, ${watch.length} on watchlist, ${notes.length} note${notes.length === 1 ? '' : 's'} remembered.`;
  try { const e = await navigator.storage.estimate(); t += ` Storage used: ${(e.usage / 1e9).toFixed(2)} GB.` } catch {}
  $('memInfo').textContent = t;
}

// ---------- start ----------
const startQ = (new URLSearchParams(location.search).get('q') || '').trim();
if (startQ) try { window.history.replaceState(null, '', location.pathname + location.hash) } catch {} // so a refresh does not ask again
(async () => {
  renderLog(); // every launch opens a fresh chat; old chats are in ☰
  const gpu = await checkGPU();
  renderBrains();
  if (gpu === 'none') {
    $('gpuNote').textContent = 'This browser cannot run an on-device brain (WebGPU is off). Update to iOS 26 or newer and open this in Safari. Basic mode still works.';
    $('download').disabled = true;
  }
  try { navigator.storage && navigator.storage.persist && navigator.storage.persist() } catch {}
  const died = store.get('u.busy', null); unmark();
  let pick = null, why = '';
  if (died && brainOf(died.key)) { // the page was killed while this brain was working
    const alreadySafe = cfg.safe; cfg.safe = true; cfg.v3 = true; cfg.brain = null; saveCfg();
    pick = died.at === 'think' && !alreadySafe ? died.key : smaller(died.key);
    if (PHONE && /smart|genius/.test(pick)) pick = 'lite';
    const nm = brainOf(died.key).name.replace(' (recommended)', ''), pn = brainOf(pick).name.replace(' (recommended)', '');
    why = pick === died.key ? `Your phone closed Ultron while the ${nm} brain was working, most likely from running out of memory. I have turned on low-memory mode. Tap Download to try ${nm} again.` : `Your phone closed Ultron while the ${nm} brain was working, most likely from running out of memory. Tap Download to use the ${pn} brain instead.`;
  } else if (!cfg.v3) {
    cfg.v3 = true;
    if (PHONE && /smart|genius/.test(cfg.brain || '')) { pick = 'lite'; cfg.brain = null; why = 'Update: the Smart and Genius brains are too big for most iPhones and can close the page, so I suggest Lite. You can still pick another.' }
    saveCfg();
  }
  if (gpu === 'ok' && why) { renderBrains(pick); $('gpuNote').textContent = why }
  if (cfg.brain && gpu === 'ok') {
    let cached = false; try { cached = await webllm.hasModelInCache(modelId(brainOf(cfg.brain))) } catch {}
    if (cached) { await loadBrain(cfg.brain, false); renderLog(); if (startQ) ask(startQ); return }
  }
  if (startQ) { setState('idle', 'Basic mode.'); return ask(startQ) }
  $('setup').hidden = false;
  setState('idle', gpu === 'ok' ? (why ? 'Read the note, then choose a brain.' : 'Choose a brain to begin.') : 'Basic mode.');
})();
