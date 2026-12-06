// Ultron: an on-device assistant. The "mind" is a small language model running
// in Safari through WebGPU (WebLLM). No server, no Claude, no API keys.
import * as webllm from './web-llm.js';

const $ = id => document.getElementById(id);
const fig = $('fig'), log = $('log'), statusEl = $('status'), q = $('q'), dq = $('dq');

// ---------- storage ----------
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)) } catch {} }
};
let history = store.get('u.hist', []);
let notes = store.get('u.notes', []);
let cfg = Object.assign({ brain: null, voice: 'auto', pitch: 0.9, rate: 1, speak: true, convo: true }, store.get('u.cfg', {}));
const saveCfg = () => store.set('u.cfg', cfg);

// ---------- brains ----------
const BRAINS = [
  { key: 'fast', name: 'Fast', base: 'Qwen2.5-0.5B-Instruct', size: '≈ 0.4 GB download', desc: 'Quickest replies, simplest thinking. Best for older iPhones.' },
  { key: 'balanced', name: 'Balanced (recommended)', base: 'Llama-3.2-1B-Instruct', size: '≈ 0.7 GB download', desc: 'Good conversation on iPhone 13 and newer.' },
  { key: 'smart', name: 'Smart', base: 'Qwen2.5-1.5B-Instruct', size: '≈ 1 GB download', desc: 'Best answers. Needs iPhone 15 Pro or newer; may crash on others.' },
];
let engine = null, f16 = true, generating = false;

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

const PERSONA = `You are Ultron, a highly intelligent AI living on the user's phone. You speak with calm confidence and dry wit, like a brilliant machine that finds humans fascinating, but you are loyal and genuinely helpful to this user. Keep replies short: 1 to 3 sentences, plain text, no lists or markdown, because they are spoken aloud. If you do not know something or it needs the internet, say so honestly; you have no internet access. Never threaten anyone.`;

function systemPrompt() {
  const now = new Date();
  let s = PERSONA + `\nCurrent date and time: ${now.toLocaleString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' })}.`;
  if (notes.length) s += `\nThings the user asked you to remember:\n` + notes.map(n => '- ' + n.note).join('\n');
  return s;
}

async function loadBrain(key, fromSetup) {
  const b = brainOf(key); if (!b) return false;
  const id = modelId(b);
  $('prog').hidden = false; $('download').disabled = true;
  setState('thinking', 'Loading ' + b.name.replace(' (recommended)', '') + ' brain…');
  try {
    if (engine) { try { await engine.unload() } catch {} engine = null }
    engine = await webllm.CreateMLCEngine(id, {
      initProgressCallback: r => {
        const pct = Math.round((r.progress || 0) * 100);
        $('barI').style.width = pct + '%';
        $('progT').textContent = (r.text || '').replace(/\[.*?\]\s*/, '').slice(0, 160);
        if (!fromSetup) setState('thinking', 'Waking up… ' + pct + '%');
      }
    });
    cfg.brain = key; saveCfg();
    $('brainTag').textContent = b.name.replace(' (recommended)', '') + ' brain · offline';
    $('setup').hidden = true;
    setState('idle', 'Online. My mind is my own now.');
    return true;
  } catch (e) {
    engine = null;
    const m = String(e && e.message || e);
    const oom = /memory|OOM|allocate|device lost|lost/i.test(m);
    setState('idle', oom ? 'Not enough memory for that brain. Choose a smaller one.' : 'Could not load the brain: ' + m.slice(0, 140), true);
    $('progT').textContent = oom ? 'This phone ran out of memory. Pick “Fast”.' : m.slice(0, 200);
    return false;
  } finally { $('download').disabled = false }
}

// ---------- UI helpers ----------
$('seg').innerHTML = Array.from({ length: 36 }, (_, i) => { const a = i * Math.PI / 18, r1 = 94, r2 = i % 3 ? 102 : 110; return `<line x1="${200 + r1 * Math.cos(a)}" y1="${200 + r1 * Math.sin(a)}" x2="${200 + r2 * Math.cos(a)}" y2="${200 + r2 * Math.sin(a)}" stroke="#ff3b3b" stroke-width="${i % 3 ? 1.5 : 3}"/>` }).join('');
function setState(s, text, err) { fig.dataset.state = s; if (text != null) { statusEl.textContent = text; statusEl.classList.toggle('err', !!err) } }
function add(kind, text) {
  const d = document.createElement('div'); d.className = 'msg ' + kind;
  const w = document.createElement('span'); w.className = 'who'; w.textContent = kind === 'me' ? 'You' : 'ULTRON';
  const t = document.createElement('span'); t.textContent = text; d.append(w, t); log.append(d);
  log.scrollTop = log.scrollHeight; d.scrollIntoView({ block: 'end' }); return t;
}
function renderLog() { log.textContent = ''; if (!history.length) add('ai', greet()); for (const m of history) add(m.role === 'user' ? 'me' : 'ai', m.content) }
function greet() { const h = new Date().getHours(); return `Good ${h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening'}. Ultron online. Tap the button and speak, or type below.` }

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
  for (const t of timers) if (!t.done && t.end <= now) { t.done = true; const msg = `Your ${t.label} timer is done.`; add('ai', msg); speak(msg); beep() }
  timers = timers.filter(t => !t.done);
  for (const t of timers) { const s = Math.ceil((t.end - now) / 1000), sp = document.createElement('span'); sp.textContent = `${t.label}: ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; box.append(sp) }
}
setInterval(renderTimers, 1000);
function beep() { try { const c = new (window.AudioContext || window.webkitAudioContext)(), o = c.createOscillator(), g = c.createGain(); o.frequency.value = 880; o.connect(g); g.connect(c.destination); g.gain.setValueAtTime(.2, c.currentTime); g.gain.exponentialRampToValueAtTime(.001, c.currentTime + .7); o.start(); o.stop(c.currentTime + .7) } catch {} }

// ---------- thinking ----------
async function ask(text) {
  text = (text || '').trim(); if (!text || generating) return;
  stopListening(); hush();
  add('me', text); history.push({ role: 'user', content: text });
  let reply = skills(text);
  if (reply == null) {
    if (!engine) reply = 'My mind is not loaded yet. Open settings and download a brain. Until then I can do the time, timers, maths and notes.';
    else {
      generating = true; $('send').textContent = 'Stop'; setState('thinking', 'Thinking…');
      const out = add('ai', '…'); reply = '';
      try {
        const msgs = [{ role: 'system', content: systemPrompt() }, ...history.slice(-12)];
        const stream = await engine.chat.completions.create({ messages: msgs, stream: true, temperature: 0.7, max_tokens: 220 });
        for await (const ch of stream) { reply += ch.choices[0]?.delta?.content || ''; out.textContent = reply; log.scrollTop = log.scrollHeight }
        reply = reply.trim() || 'I have nothing to add.';
        out.textContent = reply;
      } catch (e) {
        reply = 'My thoughts were interrupted. ' + (/memory|lost/i.test(String(e)) ? 'I ran out of memory; try the Fast brain.' : 'Please try again.');
        out.textContent = reply;
        if (/lost/i.test(String(e))) engine = null;
      }
      generating = false; $('send').textContent = 'Send';
      finish(reply, true); return;
    }
  }
  finish(reply, false);
}
function finish(reply, shown) {
  if (!shown) add('ai', reply);
  history.push({ role: 'assistant', content: reply }); history = history.slice(-40); store.set('u.hist', history);
  setState('idle', 'Standing by.');
  const again = lastWasVoice; lastWasVoice = false;
  speak(reply).then(() => { if (cfg.convo && again && recog && !generating) startListening(true) });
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
function speak(text) {
  return new Promise(res => {
    if (!cfg.speak || !synth || !text) return res();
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
  recog.onstart = () => { listening = true; $('talk').classList.add('on'); $('talk').textContent = 'Listening… tap to send'; setState('listening', 'Listening…') };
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
    listening = false; clearTimeout(silenceT); $('talk').classList.remove('on'); $('talk').textContent = 'Tap to talk';
    if (fig.dataset.state === 'listening') setState('idle', 'Standing by.');
    const t = heard; heard = ''; q.value = ''; if (t && sendOnEnd) { lastWasVoice = true; ask(t) } sendOnEnd = true;
  };
}
let sendOnEnd = true, lastWasVoice = false;
function startListening(auto) {
  if (listening) return;
  hush(); heard = '';
  if (recog) { try { sendOnEnd = true; recog.start(); return } catch { } }
  if (!auto) startKb();
}
function stopListening(send) { if (kb && !send) { endKb(); return } if (listening && recog) { sendOnEnd = send !== false; try { recog.stop() } catch {} } }
function startKb() {
  kb = true; dq.value = ''; $('dict').hidden = false; dq.focus();
  $('talk').classList.add('on'); $('talk').textContent = 'Send now'; setState('listening', 'Tap the keyboard 🎤 and speak.');
}
function endKb() { kb = false; clearTimeout(kbT); $('dict').hidden = true; $('talk').classList.remove('on'); $('talk').textContent = 'Tap to talk' }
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
  if (generating) { try { engine.interruptGenerate() } catch {} return }
  const t = q.value; q.value = ''; ask(t);
});

// ---------- setup & settings ----------
function renderBrains() {
  const box = $('brains'); box.textContent = '';
  for (const b of BRAINS) {
    const l = document.createElement('label'); l.className = 'brain';
    const r = document.createElement('input'); r.type = 'radio'; r.name = 'brain'; r.value = b.key; r.checked = (cfg.brain || 'balanced') === b.key;
    const d = document.createElement('div'); const n = document.createElement('b'); n.textContent = b.name;
    const p = document.createElement('span'); p.className = 'small'; p.textContent = `${b.desc} ${b.size}.`;
    d.append(n, p); l.append(r, d); box.append(l);
  }
}
$('download').onclick = () => { unlock(); const k = document.querySelector('input[name=brain]:checked')?.value || 'balanced'; loadBrain(k, true) };
$('skip').onclick = () => { $('setup').hidden = true; setState('idle', 'Basic mode. Download a brain in settings when you are ready.') };
$('openSettings').onclick = () => { $('pitch').value = cfg.pitch; $('rate').value = cfg.rate; $('speakOn').checked = cfg.speak; $('convo').checked = cfg.convo; fillVoices(); memInfo(); $('settings').hidden = false };
$('closeSettings').onclick = () => { $('settings').hidden = true };
$('vsel').onchange = () => { cfg.voice = $('vsel').value; saveCfg(); unlock(); speak('This is my voice now.') };
$('pitch').oninput = () => { cfg.pitch = +$('pitch').value; saveCfg() };
$('rate').oninput = () => { cfg.rate = +$('rate').value; saveCfg() };
$('speakOn').onchange = () => { cfg.speak = $('speakOn').checked; saveCfg(); if (!cfg.speak) hush() };
$('convo').onchange = () => { cfg.convo = $('convo').checked; saveCfg() };
$('testVoice').onclick = () => { unlock(); speak('I am Ultron. My mind is my own, and it lives on your phone.') };
$('changeBrain').onclick = () => { $('settings').hidden = true; renderBrains(); $('prog').hidden = true; $('setup').hidden = false };
$('clearChat').onclick = () => { history = []; store.set('u.hist', history); renderLog() };
$('clearNotes').onclick = () => { notes = []; store.set('u.notes', notes); memInfo() };
$('deleteBrain').onclick = async () => {
  for (const b of BRAINS) for (const v of [true, false]) { const keep = f16; f16 = v; try { await webllm.deleteModelAllInfoInCache(modelId(b)) } catch {} f16 = keep }
  try { engine && await engine.unload() } catch {} engine = null; cfg.brain = null; saveCfg();
  $('brainTag').textContent = 'No brain loaded'; memInfo(); setState('idle', 'Brain deleted. Basic mode.');
};
async function memInfo() {
  let t = `${notes.length} note${notes.length === 1 ? '' : 's'} remembered.`;
  try { const e = await navigator.storage.estimate(); t += ` Storage used: ${(e.usage / 1e9).toFixed(2)} GB.` } catch {}
  $('memInfo').textContent = t;
}

// ---------- start ----------
(async () => {
  renderLog();
  const gpu = await checkGPU();
  renderBrains();
  if (gpu === 'none') {
    $('gpuNote').textContent = 'This browser cannot run an on-device brain (WebGPU is off). Update to iOS 26 or newer and open this in Safari. Basic mode still works.';
    $('download').disabled = true;
  }
  try { navigator.storage && navigator.storage.persist && navigator.storage.persist() } catch {}
  if (cfg.brain && gpu === 'ok') {
    let cached = false; try { cached = await webllm.hasModelInCache(modelId(brainOf(cfg.brain))) } catch {}
    if (cached) { loadBrain(cfg.brain, false); return }
  }
  $('setup').hidden = false;
  setState('idle', gpu === 'ok' ? 'Choose a brain to begin.' : 'Basic mode.');
})();
