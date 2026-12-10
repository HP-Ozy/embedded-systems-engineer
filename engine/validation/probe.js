// Strumenti di misura sui risultati di un'esecuzione: sono gli stessi che usano le visualizzazioni
// (analizzatore logico, oscilloscopio) e il motore di verifica. Tutto è calcolato dalla traccia
// reale dell'emulatore: nessun valore è inventato.
'use strict';
(function (G) {
const ESE = G.ESE = G.ESE || {};

const pinOf = (m, p) => m.pin(p);
function edges(m, pin, fromMs = 0, toMs = Infinity) {
  const p = pinOf(m, pin), f = fromMs * m.fcpu / 1000, t = toMs * m.fcpu / 1000;
  return m.gpio.trace.filter(e => e.pin === p && e.cycle >= f && e.cycle <= t);
}
// Livello del pin a un dato istante (ms), ricostruito dalla traccia
function levelAt(m, pin, ms) {
  const p = pinOf(m, pin), c = ms * m.fcpu / 1000; let v = m.gpio.initial[p];
  for (const e of m.gpio.trace) { if (e.cycle > c) break; if (e.pin === p) v = e.level; }
  return v;
}
// Statistiche di un segnale periodico tra fromMs e toMs: frequenza, periodo, duty, larghezze
function signal(m, pin, fromMs = 0, toMs = m.ms) {
  const e = edges(m, pin, fromMs, toMs).filter(x => x.level !== -1);
  const rises = [], falls = [];
  let prev = null;
  for (const x of e) { if (prev !== null && x.level !== prev) (x.level === 1 ? rises : falls).push(x.cycle); prev = x.level; }
  const res = { edges: rises.length + falls.length, rises: rises.length, falls: falls.length, freqHz: null, periodMs: null, dutyPct: null, highMs: null, lowMs: null, jitterUs: null };
  if (rises.length >= 2) {
    const periods = []; for (let i = 1; i < rises.length; i++) periods.push(rises[i] - rises[i - 1]);
    const avg = periods.reduce((a, b) => a + b, 0) / periods.length;
    res.periodMs = avg * 1000 / m.fcpu; res.freqHz = m.fcpu / avg;
    res.jitterUs = (Math.max(...periods) - Math.min(...periods)) * 1e6 / m.fcpu;
    const highs = [];
    for (let i = 0; i < rises.length - 1; i++) { const f = falls.find(x => x > rises[i] && x < rises[i + 1]); if (f !== undefined) highs.push(f - rises[i]); }
    if (highs.length) { const h = highs.reduce((a, b) => a + b, 0) / highs.length; res.highMs = h * 1000 / m.fcpu; res.lowMs = res.periodMs - res.highMs; res.dutyPct = 100 * h / avg; }
  }
  return res;
}
// Durate (ms) degli impulsi a livello «level»
function pulses(m, pin, level = 1, fromMs = 0, toMs = m.ms) {
  const e = edges(m, pin, fromMs, toMs).filter(x => x.level !== -1); const out = [];
  for (let i = 0; i < e.length; i++) if (e[i].level === level && e[i + 1]) out.push({ atMs: e[i].cycle * 1000 / m.fcpu, ms: (e[i + 1].cycle - e[i].cycle) * 1000 / m.fcpu });
  return out;
}
function firstEdgeAfter(m, pin, ms, level) {
  const c = ms * m.fcpu / 1000;
  const e = m.gpio.trace.find(x => x.pin === pinOf(m, pin) && x.cycle >= c && (level === undefined || x.level === level));
  return e ? e.cycle * 1000 / m.fcpu : null;
}
function uart(m) { return m.uartText(); }
function uartLines(m) { return m.uartText().split(/\r?\n/).filter(Boolean); }
function irqs(m, name) { return m.irqLog.filter(x => !name || x.name === name); }
function irqLatencyCycles(m, name) {
  const l = irqs(m, name).filter(x => x.raisedAt !== null).map(x => x.enter - x.raisedAt);
  return l.length ? { max: Math.max(...l), min: Math.min(...l), avg: l.reduce((a, b) => a + b, 0) / l.length, n: l.length } : null;
}
function isrDurationCycles(m, name) {
  const d = irqs(m, name).filter(x => x.exit !== null).map(x => x.exit - x.enter);
  return d.length ? { max: Math.max(...d), min: Math.min(...d), avg: d.reduce((a, b) => a + b, 0) / d.length, n: d.length } : null;
}
function stackUsed(m) { return ESE.ATMEGA328P.RAMEND - m.cpu.minSp; }
function reg(m, name) { return m.reg(name); }
function ramByte(m, addr) { return m.cpu.data[addr]; }
// Valore di una variabile globale del programma compilato con ese-cc
function variable(m, name) {
  const g = m.program && m.program.debug.globals.find(x => x.name === name);
  if (!g) return undefined;
  let v = 0; for (let i = 0; i < Math.min(g.size, 4); i++) v |= m.cpu.data[g.addr + i] << (8 * i);
  if (g.signed && g.size < 4 && (v & (1 << (g.size * 8 - 1)))) v -= 1 << (g.size * 8);
  return g.size === 4 ? (g.signed ? v | 0 : v >>> 0) : v;
}
const fmt = (v, d = 2) => v === null || v === undefined ? '—' : Number(v).toFixed(d).replace('.', ',');

ESE.probe = { edges, levelAt, signal, pulses, firstEdgeAfter, uart, uartLines, irqs, irqLatencyCycles, isrDurationCycles, stackUsed, reg, ramByte, variable, fmt };
})(typeof globalThis !== 'undefined' ? globalThis : this);
