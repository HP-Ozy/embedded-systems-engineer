// Simulatore di circuiti a parametri concentrati: analisi nodale modificata (MNA).
// È una SIMULAZIONE DIDATTICA: modelli ideali o semplificati (diodo di Shockley con resistenza serie,
// MOSFET come interruttore comandato, condensatori e induttori con Eulero all'indietro).
// Basta per le leggi di Ohm e Kirchhoff, le resistenze di limitazione dei LED, i pull-up,
// i partitori e la carica di un condensatore; non sostituisce SPICE.
'use strict';
(function (G) {
const ESE = G.ESE = G.ESE || {};

// Modelli dei diodi: Is (A), n (fattore d'idealità), Rs (Ω). Tarati per dare la tensione diretta
// tipica dei datasheet a 10 mA: LED rosso ~1,9 V, verde ~2,1 V (tipo «standard»), blu ~3,0 V, 1N4148 ~0,7 V.
const DIODES = {
  'led-rosso': { Is: 1.1e-18, n: 2, Rs: 8, imax: 0.03, label: 'LED rosso' },
  'led-verde': { Is: 1.6e-20, n: 2, Rs: 10, imax: 0.03, label: 'LED verde' },
  'led-blu': { Is: 3.5e-28, n: 2, Rs: 12, imax: 0.03, label: 'LED blu' },
  '1n4148': { Is: 2.5e-9, n: 1.75, Rs: 0.6, imax: 0.3, label: '1N4148' },
  '1n4007': { Is: 7e-9, n: 1.9, Rs: 0.04, imax: 1, label: '1N4007' },
};
const VT = 0.025852;   // tensione termica a 27 °C

function solve(A, b) {
  const n = b.length;
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-18) throw new Error('Il circuito non ha una soluzione unica: c\'è un nodo scollegato o un anello di sole sorgenti di tensione.');
    [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
    for (let r = c + 1; r < n; r++) { const f = A[r][c] / A[c][c]; if (!f) continue; for (let k = c; k < n; k++) A[r][k] -= f * A[c][k]; b[r] -= f * b[c]; }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) { let s = b[r]; for (let k = r + 1; k < n; k++) s -= A[r][k] * x[k]; x[r] = s / A[r][r]; }
  return x;
}

class Circuit {
  // parts: [{ id, type: R|V|I|D|SW|NMOS|C|L, a, b, (g), value, model }]
  constructor(parts) {
    this.parts = parts.map((p, i) => ({ id: p.id || p.type + (i + 1), ...p }));
    // La resistenza serie di un diodo diventa una resistenza vera verso un nodo interno:
    // così Newton-Raphson linearizza la sola giunzione, che è l'unica parte non lineare.
    for (const p of this.parts.slice()) if (p.type === 'D') {
      const m = DIODES[p.model] || DIODES['1n4148'];
      const j = p.id + '#j';
      this.parts.push({ id: p.id + '#rs', type: 'R', a: p.a, b: j, value: m.Rs, hidden: true });
      p.term = p.a; p.a = j;
    }
    const names = new Set();
    for (const p of this.parts) { names.add(p.a); names.add(p.b); if (p.g) names.add(p.g); }
    names.delete('0'); names.delete('GND');
    this.nodes = [...names];
    this.idx = n => (n === '0' || n === 'GND') ? -1 : this.nodes.indexOf(n);
    this.vsrc = this.parts.filter(p => p.type === 'V' || (p.type === 'L' && !this.transientMode));
    this.state = {};   // tensioni dei condensatori e correnti degli induttori
  }
  build(x, dt) {
    const N = this.nodes.length, vs = this.parts.filter(p => p.type === 'V' || (p.type === 'L' && !dt));
    const M = N + vs.length;
    const A = Array.from({ length: M }, () => new Array(M).fill(0)), b = new Array(M).fill(0);
    const V = n => { const i = this.idx(n); return i < 0 ? 0 : x[i]; };
    const stamp = (a, c, g) => { const i = this.idx(a), j = this.idx(c); if (i >= 0) A[i][i] += g; if (j >= 0) A[j][j] += g; if (i >= 0 && j >= 0) { A[i][j] -= g; A[j][i] -= g; } };
    const inj = (a, c, cur) => { const i = this.idx(a), j = this.idx(c); if (i >= 0) b[i] -= cur; if (j >= 0) b[j] += cur; };   // corrente da a verso c
    for (let i = 0; i < N; i++) A[i][i] += 1e-12;   // conduttanza minima verso massa: nodi isolati non rompono il calcolo
    for (const p of this.parts) {
      switch (p.type) {
        case 'R': stamp(p.a, p.b, 1 / Math.max(p.value, 1e-6)); break;
        case 'SW': stamp(p.a, p.b, p.closed ? 1 / 0.01 : 1e-9); break;
        case 'I': inj(p.a, p.b, p.value); break;
        case 'D': {
          const m = DIODES[p.model] || DIODES['1n4148'];
          // giunzione linearizzata attorno al punto attuale: i ≈ gd·v + ieq (Newton-Raphson)
          const nvt = m.n * VT;
          const vd = Math.min(V(p.a) - V(p.b), nvt * Math.log(1 / m.Is));   // limita l'esponenziale
          const ex = Math.exp(vd / nvt), id = m.Is * (ex - 1), gd = m.Is * ex / nvt + 1e-12;
          stamp(p.a, p.b, gd); inj(p.a, p.b, id - gd * vd);
          break;
        }
        case 'NMOS': {
          const vgs = V(p.g) - V(p.b), on = vgs > (p.vth || 2.0);
          stamp(p.a, p.b, on ? 1 / (p.ron || 0.05) : 1e-9); break;   // a = drain, b = source
        }
        case 'C': if (dt) { const g = p.value / dt; stamp(p.a, p.b, g); inj(p.a, p.b, -g * (this.state[p.id] || 0)); } break;   // aperto in continua
        case 'L': if (dt) { const g = dt / p.value; stamp(p.a, p.b, g); inj(p.a, p.b, this.state[p.id] || 0); } break;
      }
    }
    vs.forEach((p, k) => {
      const i = this.idx(p.a), j = this.idx(p.b), r = N + k;
      if (i >= 0) { A[i][r] += 1; A[r][i] += 1; } if (j >= 0) { A[j][r] -= 1; A[r][j] -= 1; }
      b[r] = p.type === 'V' ? p.value : 0;   // un induttore in continua è un corto
    });
    return { A, b, vs };
  }
  // Punto di lavoro (o un passo di transitorio se dt è dato)
  operatingPoint(dt, guess) {
    let x = guess ? guess.slice() : new Array(this.nodes.length + 10).fill(0);
    const nonlinear = this.parts.some(p => p.type === 'D' || p.type === 'NMOS');
    let it = 0, vs;
    for (; it < 200; it++) {
      const sys = this.build(x, dt); vs = sys.vs;
      const nx = solve(sys.A, sys.b);
      if (!nonlinear) { x = nx; break; }
      let diff = 0; for (let i = 0; i < this.nodes.length; i++) diff = Math.max(diff, Math.abs(nx[i] - (x[i] || 0)));
      // smorzamento: passi di al massimo 0,5 V per non far esplodere l'esponenziale del diodo
      for (let i = 0; i < nx.length; i++) { const d = nx[i] - (x[i] || 0); x[i] = (x[i] || 0) + Math.max(-0.5, Math.min(0.5, d)); }
      if (diff < 1e-7) break;
    }
    return this.result(x, vs, dt, it);
  }
  result(x, vs, dt, iterations) {
    const V = n => { const i = this.idx(n); return i < 0 ? 0 : x[i]; };
    const N = this.nodes.length, cur = {};
    for (const p of this.parts) {
      const vab = V(p.a) - V(p.b);
      switch (p.type) {
        case 'R': cur[p.id] = vab / p.value; break;
        case 'SW': cur[p.id] = vab * (p.closed ? 100 : 1e-9); break;
        case 'I': cur[p.id] = p.value; break;
        case 'V': case 'L': { const k = vs.indexOf(p); cur[p.id] = k >= 0 ? -x[N + k] : (this.state[p.id] || 0) + (dt ? vab * dt / p.value : 0); break; }
        case 'D': break;   // vedi sotto: è la corrente della sua resistenza serie
        case 'NMOS': cur[p.id] = vab * ((V(p.g) - V(p.b)) > (p.vth || 2.0) ? 1 / (p.ron || 0.05) : 1e-9); break;
        case 'C': cur[p.id] = dt ? (vab - (this.state[p.id] || 0)) * p.value / dt : 0; break;
      }
    }
    for (const p of this.parts) if (p.type === 'D') cur[p.id] = cur[p.id + '#rs'];
    const res = { v: n => V(n), i: id => cur[id], p: id => { const q = this.parts.find(x => x.id === id); return (V(q.term || q.a) - V(q.b)) * cur[id]; }, nodes: Object.fromEntries(this.nodes.filter(n => !n.includes('#')).map(n => [n, V(n)])), currents: cur, iterations, x };
    // avvisi sui limiti dei componenti
    res.warnings = [];
    for (const p of this.parts) {
      if (p.type === 'D') { const m = DIODES[p.model] || DIODES['1n4148']; if (cur[p.id] > m.imax) res.warnings.push(`${p.id}: ${(cur[p.id] * 1000).toFixed(1)} mA supera il massimo di ${(m.imax * 1000).toFixed(0)} mA del ${m.label}.`); }
      if (p.type === 'R' && p.watt && Math.abs(res.p(p.id)) > p.watt) res.warnings.push(`${p.id}: dissipa ${res.p(p.id).toFixed(3)} W, oltre i ${p.watt} W ammessi.`);
      if (p.gpio && Math.abs(cur[p.id]) > 0.04) res.warnings.push(`${p.id}: ${(Math.abs(cur[p.id]) * 1000).toFixed(1)} mA da un pin del 328P: oltre il massimo assoluto di 40 mA (datasheet §28.1).`);
    }
    return res;
  }
  dc() { return this.operatingPoint(0); }
  // Transitorio: parte dal punto di lavoro (o da zero se from0) e avanza con passo dt
  transient(tEnd, dt, probes, opts = {}) {
    for (const p of this.parts) if (p.type === 'C') this.state[p.id] = opts.ic && opts.ic[p.id] || 0;
    for (const p of this.parts) if (p.type === 'L') this.state[p.id] = 0;
    const out = { t: [], series: Object.fromEntries(probes.map(p => [p, []])) };
    let guess = null;
    for (let t = 0; t <= tEnd + 1e-15; t += dt) {
      if (opts.at) opts.at(t, this);
      const r = this.operatingPoint(dt, guess); guess = r.x;
      for (const p of this.parts) {
        if (p.type === 'C') this.state[p.id] = r.v(p.a) - r.v(p.b);
        if (p.type === 'L') this.state[p.id] = r.i(p.id);
      }
      out.t.push(t);
      for (const pr of probes) out.series[pr].push(pr.startsWith('I:') ? r.i(pr.slice(2)) : r.v(pr));
    }
    return out;
  }
}

ESE.Circuit = Circuit;
ESE.DIODES = DIODES;
})(typeof globalThis !== 'undefined' ? globalThis : this);
