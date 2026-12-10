'use strict';
const { test, uguale, vero, vicino } = require('./harness');
const ESE = require('../tools/load').load();
const C = parts => new ESE.Circuit(parts);

test('circuiti: legge di Ohm e partitore', () => {
  const s = C([{ id: 'V1', type: 'V', a: 'vcc', b: '0', value: 5 }, { id: 'R1', type: 'R', a: 'vcc', b: 'out', value: 10000 }, { id: 'R2', type: 'R', a: 'out', b: '0', value: 4700 }]).dc();
  vicino(s.v('out'), 5 * 4700 / 14700, 1e-6); vicino(s.i('R1'), 5 / 14700, 1e-9);
  vicino(s.i('V1'), 5 / 14700, 1e-9, 'la sorgente eroga la stessa corrente');
});
test('circuiti: legge di Kirchhoff delle correnti in un nodo', () => {
  const s = C([{ id: 'V1', type: 'V', a: 'a', b: '0', value: 12 }, { id: 'R1', type: 'R', a: 'a', b: 'n', value: 100 },
    { id: 'R2', type: 'R', a: 'n', b: '0', value: 200 }, { id: 'R3', type: 'R', a: 'n', b: '0', value: 300 }]).dc();
  vicino(s.i('R1'), s.i('R2') + s.i('R3'), 1e-9);
});
test('circuiti: LED rosso con 220 Ω a 5 V', () => {
  const s = C([{ id: 'V1', type: 'V', a: 'vcc', b: '0', value: 5 }, { id: 'R1', type: 'R', a: 'vcc', b: 'a', value: 220 }, { id: 'D1', type: 'D', a: 'a', b: '0', model: 'led-rosso' }]).dc();
  const i = s.i('D1'), vf = s.v('a');
  vero(vf > 1.8 && vf < 2.1, 'Vf ' + vf); vicino(i, (5 - vf) / 220, 1e-5); vero(i > 0.012 && i < 0.015, 'I ' + i);
});
test('circuiti: un LED senza resistenza supera la corrente massima', () => {
  const s = C([{ id: 'V1', type: 'V', a: 'vcc', b: '0', value: 5 }, { id: 'D1', type: 'D', a: 'vcc', b: '0', model: 'led-rosso' }]).dc();
  vero(s.warnings.some(w => /supera/.test(w)));
});
test('circuiti: pull-up e pulsante', () => {
  const mk = closed => C([{ id: 'V1', type: 'V', a: 'vcc', b: '0', value: 5 }, { id: 'R1', type: 'R', a: 'vcc', b: 'pin', value: 10000 }, { id: 'S1', type: 'SW', a: 'pin', b: '0', closed }]).dc();
  vero(mk(false).v('pin') > 4.99, 'aperto: il pin legge 5 V'); vero(mk(true).v('pin') < 0.01, 'premuto: il pin legge 0 V');
  vicino(mk(true).i('R1'), 0.0005, 1e-5, 'corrente nel pull-up a pulsante premuto: 0,5 mA');
});
test('circuiti: MOSFET come interruttore lato basso', () => {
  const mk = vg => C([{ id: 'V1', type: 'V', a: 'vm', b: '0', value: 12 }, { id: 'VG', type: 'V', a: 'g', b: '0', value: vg },
    { id: 'RL', type: 'R', a: 'vm', b: 'd', value: 24 }, { id: 'Q1', type: 'NMOS', a: 'd', b: '0', g: 'g', vth: 2.0, ron: 0.05 }]).dc();
  vicino(mk(5).i('RL'), 12 / 24.05, 1e-3); vero(mk(0).i('RL') < 1e-6);
});
test('circuiti: carica di un condensatore, 63,2 % dopo τ = RC', () => {
  const c = C([{ id: 'V1', type: 'V', a: 'in', b: '0', value: 5 }, { id: 'R1', type: 'R', a: 'in', b: 'c', value: 10000 }, { id: 'C1', type: 'C', a: 'c', b: '0', value: 100e-6 }]);
  const tau = 1.0, r = c.transient(5 * tau, tau / 500, ['c']);
  const at = t => r.series.c[Math.round(t / (tau / 500))];
  vicino(at(tau), 5 * (1 - Math.exp(-1)), 0.02); vicino(at(5 * tau), 5 * (1 - Math.exp(-5)), 0.02);
});
