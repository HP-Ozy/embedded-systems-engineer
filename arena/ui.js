// Strumenti comuni dell'interfaccia: costruzione del DOM, testo delle lezioni, progressi salvati in locale.
// Nessuna dipendenza esterna, nessuna rete: i progressi restano nel browser (localStorage).
'use strict';
(function (G) {
const ESE = G.ESE;

// h('div.classe#id', { attributi, onclick }, figli...)
function h(sel, attrs, ...kids) {
  const m = sel.match(/^([a-z0-9]+)?((?:[.#][\w-]+)*)$/i) || [];
  const el = document.createElement(m[1] || 'div');
  for (const t of (m[2] || '').match(/[.#][\w-]+/g) || []) t[0] === '.' ? el.classList.add(t.slice(1)) : (el.id = t.slice(1));
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) { kids.unshift(attrs); attrs = null; }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'html') el.innerHTML = v;
    else if (k in el && k !== 'list' && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  const add = k => { if (k === null || k === undefined || k === false) return; if (Array.isArray(k)) k.forEach(add); else el.append(k instanceof Node ? k : document.createTextNode(String(k))); };
  kids.forEach(add);
  return el;
}
const svgNS = 'http://www.w3.org/2000/svg';
function s(tag, attrs, ...kids) {
  const el = document.createElementNS(svgNS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v !== undefined && v !== null) { if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v); }
  for (const k of kids.flat()) if (k !== null && k !== undefined) el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return el;
}
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Testo delle lezioni: ## titoli, - elenchi, ``` codice ```, `codice`, **grassetto**, > note
function inline(t) {
  return esc(t).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
}
function richText(src) {
  const out = []; const lines = String(src).replace(/\r/g, '').split('\n');
  for (let i = 0; i < lines.length;) {
    const l = lines[i];
    if (/^```/.test(l)) { const code = []; i++; while (i < lines.length && !/^```/.test(lines[i])) code.push(lines[i++]); i++; out.push(`<pre class="code">${esc(code.join('\n'))}</pre>`); continue; }
    if (/^## /.test(l)) { out.push(`<h3>${inline(l.slice(3))}</h3>`); i++; continue; }
    if (/^- /.test(l)) { const it = []; while (i < lines.length && /^- /.test(lines[i])) it.push(`<li>${inline(lines[i++].slice(2))}</li>`); out.push(`<ul>${it.join('')}</ul>`); continue; }
    if (/^> /.test(l)) { const q = []; while (i < lines.length && /^> /.test(lines[i])) q.push(inline(lines[i++].slice(2))); out.push(`<div class="note">${q.join(' ')}</div>`); continue; }
    if (!l.trim()) { i++; continue; }
    const p = []; while (i < lines.length && lines[i].trim() && !/^(## |- |> |```)/.test(lines[i])) p.push(lines[i++]);
    out.push(`<p>${inline(p.join(' '))}</p>`);
  }
  return h('div.rich', { html: out.join('\n') });
}

// Progressi locali
const KEY = 'ese.progressi.v1';
const store = {
  data: null,
  load() {
    if (this.data) return this.data;
    try { this.data = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { this.data = {}; }
    for (const k of ['done', 'attempts', 'hints', 'code', 'answers', 'lab', 'shown']) this.data[k] = this.data[k] || {};
    this.data.inventory = this.data.inventory || null;
    return this.data;
  },
  save() { try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch (e) { /* spazio esaurito o archivio disattivato: i progressi restano per questa sessione */ } },
  get(k, id, def) { const d = this.load()[k]; return id in d ? d[id] : def; },
  set(k, id, v) { this.load()[k][id] = v; this.save(); },
  isDone(exId) { return !!this.load().done[exId]; },
  layerProgress(l) { const ex = l.exercises || []; const n = ex.filter(e => this.isDone(e.id)).length; return { n, of: ex.length, complete: ex.length > 0 && n === ex.length }; },
  layerUnlocked(l) { return (l.requires || []).every(r => { const x = ESE.curriculum.byId(r); return !x || this.layerProgress(x).complete; }); },
  export() { return JSON.stringify(this.load(), null, 1); },
  import(txt) { const d = JSON.parse(txt); if (typeof d !== 'object' || !d) throw new Error('file non valido'); this.data = d; this.load(); this.save(); },
  reset() { this.data = {}; this.load(); this.save(); },
};

const num = (v, d = 2) => v === null || v === undefined || Number.isNaN(v) ? '—' : Number(v).toFixed(d).replace('.', ',');
// Valore con prefisso SI: 0.0123 A → 12,3 mA
function si(v, unit, d = 3) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const a = Math.abs(v); const P = [[1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n']];
  let [f, p] = P.find(([f]) => a >= f) || [1e-9, 'n'];
  if (a === 0) { f = 1; p = ''; }
  return (v / f).toPrecision(d).replace(/\.?0+$/, m => m.includes('.') ? '' : m).replace('.', ',') + ' ' + p + unit;
}
const hex = (v, n = 2) => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(n, '0');
const bin = (v, n = 8) => (v >>> 0).toString(2).padStart(n, '0');

ESE.ui = { h, s, esc, richText, inline, store, num, si, hex, bin };
})(typeof globalThis !== 'undefined' ? globalThis : this);
