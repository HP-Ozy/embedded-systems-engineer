// Banco dei circuiti: cursori sui componenti, multimetro, tabella di nodi e correnti.
// Ogni valore è calcolato dal simulatore di circuiti (analisi nodale modificata) a ogni modifica.
'use strict';
(function (G) {
const ESE = G.ESE;
const { h, si, num } = ESE.ui;

const UNITS = { R: 'Ω', V: 'V', I: 'A', C: 'F', L: 'H' };
const KIND = { R: 'resistore', V: 'generatore di tensione', I: 'generatore di corrente', D: 'diodo', SW: 'interruttore', NMOS: 'MOSFET N', C: 'condensatore', L: 'induttore' };

class CircuitBench {
  // cfg: { parts, sliders: [{ part, key, label, unit, min, max, step, log, options }], meters: [{ kind: V|I|P, node, part, label }] }
  constructor(cfg) {
    this.cfg = cfg; this.parts = JSON.parse(JSON.stringify(cfg.parts));
    this.out = h('div.bench-out');
    this.dmm = { mode: 'V', a: null, b: '0', part: null };
    this.el = h('div.bench', h('div.bench-ctrl', this.controls()), this.out);
    this.update();
  }
  part(id) { return this.parts.find(p => p.id === id); }
  controls() {
    return (this.cfg.sliders || []).map(sl => {
      const p = this.part(sl.part);
      if (sl.options) return h('label.slider', h('span', sl.label), h('select', { onchange: e => { p[sl.key] = e.target.value; this.update(); } }, sl.options.map(o => h('option', { selected: p[sl.key] === o }, o))));
      if (sl.key === 'closed') return h('label.slider', h('span', sl.label), h('input', { type: 'checkbox', checked: !!p.closed, onchange: e => { p.closed = e.target.checked; this.update(); } }));
      const val = h('b.mono'); const show = () => { val.textContent = si(p[sl.key], sl.unit || UNITS[p.type] || '', 3); };
      const toPos = v => sl.log ? Math.log(v / sl.min) / Math.log(sl.max / sl.min) * 1000 : v;
      const fromPos = x => sl.log ? sl.min * Math.pow(sl.max / sl.min, x / 1000) : x;
      const inp = h('input', { type: 'range', min: sl.log ? 0 : sl.min, max: sl.log ? 1000 : sl.max, step: sl.log ? 1 : sl.step, value: toPos(p[sl.key]), oninput: e => { let v = fromPos(+e.target.value); if (sl.log) v = +v.toPrecision(3); p[sl.key] = v; show(); this.update(); } });
      show();
      return h('label.slider', h('span', sl.label), inp, val);
    });
  }
  update() {
    let sol;
    try { sol = new ESE.Circuit(this.parts).dc(); } catch (e) { this.out.replaceChildren(h('div.bad', 'Il circuito non ha soluzione: ' + e.message)); return; }
    this.sol = sol;
    const meter = mt => {
      let v, unit;
      if (mt.kind === 'V') { v = sol.v(mt.node) - (mt.ref ? sol.v(mt.ref) : 0); unit = 'V'; }
      if (mt.kind === 'I') { v = sol.i(mt.part); unit = 'A'; }
      if (mt.kind === 'P') { v = sol.p(mt.part); unit = 'W'; }
      return h('div.meter', h('div.mlabel', mt.label), h('div.mval', si(v, unit, 4)));
    };
    const nodes = Object.keys(sol.nodes);
    const sel = (val, on) => h('select', { onchange: e => on(e.target.value) }, ['0', ...nodes].map(n => h('option', { value: n, selected: val === n }, n === '0' ? 'GND' : n)));
    const d = this.dmm; if (d.a === null) d.a = nodes[0];
    let dv;
    if (d.mode === 'V') dv = si(sol.v(d.a) - sol.v(d.b), 'V', 4);
    else { const p = d.part || this.parts[0].id; dv = si(sol.i(p), 'A', 4); }
    const dmm = h('div.panel.dmm', h('h4', 'Multimetro'),
      h('div.row', h('select', { onchange: e => { d.mode = e.target.value; this.update(); } }, h('option', { value: 'V', selected: d.mode === 'V' }, 'Volt (in parallelo)'), h('option', { value: 'I', selected: d.mode === 'I' }, 'Ampere (in serie)')),
        d.mode === 'V' ? [' puntale rosso ', sel(d.a, v => { d.a = v; this.update(); }), ' nero ', sel(d.b, v => { d.b = v; this.update(); })] : [' in serie a ', h('select', { onchange: e => { d.part = e.target.value; this.update(); } }, this.parts.map(p => h('option', { selected: (d.part || this.parts[0].id) === p.id }, p.id)))]),
      h('div.mval.big', dv));
    const rows = this.parts.map(p => h('tr', h('td.mono', p.id), h('td', KIND[p.type] || p.type), h('td.mono', p.type === 'D' ? p.model : p.type === 'SW' ? (p.closed ? 'chiuso' : 'aperto') : p.type === 'NMOS' ? `Vth ${p.vth} V` : si(p.value, UNITS[p.type] || '', 3)),
      h('td.mono', `${p.a === '0' ? 'GND' : p.a} → ${p.b === '0' ? 'GND' : p.b}`), h('td.mono', si(sol.i(p.id), 'A', 4)), h('td.mono', si(sol.p(p.id), 'W', 3))));
    this.out.replaceChildren(
      h('div.meters', (this.cfg.meters || []).map(meter)),
      sol.warnings.length ? h('div.panel.warnbox', sol.warnings.map(w => h('div', '⚠ ' + w))) : null,
      dmm,
      h('details', h('summary', 'Tutti i componenti e i nodi'),
        h('table.grid', h('tr', ['Id', 'Componente', 'Valore', 'Nodi', 'Corrente', 'Potenza'].map(t => h('th', t))), rows),
        h('p.mono.small', nodes.map(n => `${n} = ${num(sol.v(n), 4)} V`).join(' · '))),
      h('p.dim.small', 'Simulazione didattica in corrente continua: componenti ideali, diodi con il modello di Shockley e resistenza serie, MOSFET come interruttore con soglia. Le tolleranze dei componenti reali non sono modellate.'));
  }
}

// Banco per un esercizio sui circuiti: le scelte dello studente costruiscono la netlist e il risultato è mostrato dal vivo
function circuitExercise(ex, choices, onChange) {
  const out = h('div');
  const draw = () => {
    let sol = null, parts = ex.build(choices), err = null;
    try { sol = new ESE.Circuit(parts).dc(); } catch (e) { err = e.message; }
    out.replaceChildren(err ? h('div.bad', 'Il circuito non ha soluzione: ' + err) : h('div',
      h('p.mono.small', Object.entries(sol.nodes).map(([n, v]) => `${n} = ${num(v, 3)} V`).join(' · ')),
      h('p.mono.small', parts.filter(p => p.type !== 'V').map(p => `I(${p.id}) = ${si(sol.i(p.id), 'A', 3)}`).join(' · ')),
      sol.warnings.map(w => h('div.warn', '⚠ ' + w))));
  };
  const ctrls = ex.choices.map(c => h('label.slider', h('span', c.label), h('select', { onchange: e => { const o = c.options.find(x => String(x) === e.target.value); choices[c.key] = o; onChange && onChange(choices); draw(); } },
    c.options.map(o => h('option', { value: String(o), selected: String(choices[c.key]) === String(o) }, typeof o === 'number' && c.unit ? si(o, c.unit, 3) : String(o))))));
  draw();
  return h('div.bench', h('div.bench-ctrl', ctrls), h('div.bench-out', h('h4', 'Il circuito con le tue scelte, simulato'), out));
}

ESE.CircuitBench = CircuitBench;
ESE.circuitExercise = circuitExercise;
})(typeof globalThis !== 'undefined' ? globalThis : this);
