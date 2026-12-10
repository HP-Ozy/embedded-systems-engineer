// Collaudo delle macchine: la soluzione di riferimento soddisfa tutti i requisiti in tutti gli scenari,
// il firmware iniziale no; l'impianto è deterministico (due esecuzioni identiche danno lo stesso risultato).
'use strict';
const { test, vero, uguale } = require('./harness');
const ESE = require('../tools/load').load();

for (const mc of ESE.machines.MACHINES) {
  test(`macchine:${mc.id} la soluzione di riferimento supera tutti gli scenari`, () => {
    const r = ESE.verify.runExercise(mc, mc.solution);
    vero(r.compile.ok, 'non compila: ' + JSON.stringify(r.compile.errors[0]));
    const fails = r.scenarios.flatMap(s => s.items.filter(i => !i.ok).map(i => `[${s.name}] ${i.msg}: ${i.got}`));
    vero(r.ok, fails.join('\n'));
  });
  test(`macchine:${mc.id} il firmware iniziale non basta`, () => {
    vero(!ESE.verify.runExercise(mc, mc.starter).ok);
  });
  test(`macchine:${mc.id} impianto deterministico`, () => {
    const r = ESE.cc.compile(mc.solution), sc = mc.scenarios[0];
    const a = ESE.verify.runScenario(r, sc), b = ESE.verify.runScenario(r, sc);
    uguale(a.cpu.cycles, b.cpu.cycles); uguale(a.gpio.trace.length, b.gpio.trace.length);
    uguale(JSON.stringify(a.plant.events), JSON.stringify(b.plant.events));
  });
}
