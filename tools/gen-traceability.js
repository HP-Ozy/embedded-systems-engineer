// Genera docs/TRACCIABILITA.md: requisiti del progetto ↔ implementazione ↔ esercizi ↔ collaudi.
//   node tools/gen-traceability.js          scrive il file
//   node tools/gen-traceability.js --check  esce con errore se il file non è aggiornato (usato in CI)
// La parte sugli strati e sulle macchine è ricavata dal curriculum caricato, non scritta a mano.
'use strict';
const fs = require('fs'), path = require('path');
const ESE = require('./load').load();
const C = ESE.curriculum;
const root = path.join(__dirname, '..');
const exists = f => fs.existsSync(path.join(root, f));

// Requisiti del progetto (dal documento di missione) → dove sono implementati → come sono collaudati
const REQ = [
  ['Emulazione del microcontrollore (ATmega328P, cicli del datasheet)', 'engine/avr/cpu.js, engine/avr/mcu.js, engine/avr/peripherals.js', 'validation/emulator.test.js; validation/avr-gcc-diff.js (codice di avr-gcc eseguito nell\'emulatore)'],
  ['Compilazione del C nel browser', 'engine/compiler/', 'validation/compiler.test.js, validation/compiler-cases.js'],
  ['Confronto con un compilatore C reale', 'validation/avr-gcc-diff.js', 'job «Confronto con avr-gcc» in .github/workflows/ci.yml'],
  ['Registri, memoria, stack, segnali, interrupt, passo-passo, assembly', 'arena/workbench.js', 'dati presi dall\'emulatore in esecuzione; verifica manuale nel browser'],
  ['Simulazione di circuiti, multimetro', 'engine/circuits/circuit.js, arena/bench.js', 'validation/circuit.test.js; esercizi WIRE/REPAIR/MEASURE del dominio 1'],
  ['Iniezione di guasti', 'arena/workbench.js (vista Guasti), machines/*.js (faults), scenari degli esercizi FAULT', 'scenari con guasti in validation/curriculum.test.js e validation/machines.test.js'],
  ['Validazione deterministica senza IA', 'engine/validation/runner.js, engine/validation/probe.js', 'validation/curriculum.test.js: ogni soluzione passa, ogni codice iniziale fallisce'],
  ['Grafo delle competenze verificato', 'curriculum/core.js (checkGraph, CONCEPTS)', 'prova «curriculum: grafo»'],
  ['Inventario hardware e profili delle schede', 'hardware/inventory.js, arena/lab.js', 'prova «curriculum: campi» (lab.needs) e verifica manuale'],
  ['Caricamento del firmware sulla scheda fisica', 'arena/lab.js (STK500v1 via Web Serial)', 'NON collaudato su hardware reale: dichiarato nell\'interfaccia'],
  ['Misure reali distinte dalla simulazione', 'arena/lab.js, arena/app.js (sezione Laboratorio)', 'verifica manuale'],
  ['Macchine industriali simulate', 'machines/core.js e una macchina per file', 'validation/machines.test.js'],
  ['Progressi locali, nessun account', 'arena/ui.js (store, localStorage)', 'verifica manuale; esportazione e importazione nella pagina Progressi'],
  ['Funzionamento offline, nessuna dipendenza', 'index.html carica solo file locali', 'nessuna richiesta di rete nel codice dell\'arena (controllo nella CI)'],
];

const lines = [];
const P = s => lines.push(s);
P('# Matrice di tracciabilità');
P('');
P('File generato da `node tools/gen-traceability.js`: non modificarlo a mano.');
P('');
P('## Requisiti del progetto');
P('');
P('| Requisito | Implementazione | Collaudo |');
P('|---|---|---|');
for (const [r, i, t] of REQ) {
  for (const f of i.split(/, | \(/)) { const p = f.replace(/\).*$/, '').trim(); if (/^[a-z]+\/[\w./-]*$/.test(p) && !p.includes('*') && !exists(p)) throw new Error(`Il requisito «${r}» cita ${p}, che non esiste`); }
  P(`| ${r} | ${i} | ${t} |`);
}
P('');

// Tipi di sfida coperti
const byType = {};
for (const L of C.LAYERS) for (const ex of L.exercises || []) (byType[ex.type] = byType[ex.type] || []).push(ex.id);
// Le macchine sono le sfide BUILD: un dispositivo completo con impianto, requisiti e scenari
byType.BUILD = (byType.BUILD || []).concat(ESE.machines.MACHINES.map(m => 'macchina ' + m.id));
P('## Tipologie di sfida');
P('');
P('| Tipo | Esercizi | Esempi |');
P('|---|---|---|');
for (const t of Object.keys(C.TYPES)) P(`| ${t} | ${(byType[t] || []).length} | ${(byType[t] || []).slice(0, 4).join(', ') || '—'} |`);
P('');

// Strati
P('## Strati del curriculum');
P('');
P('Collaudo di ogni strato: `node validation/run.js curriculum:<id>`.');
P('');
P('| Strato | Dominio | Titolo | Prerequisiti | Esercizi (tipo) | Stato |');
P('|---|---|---|---|---|---|');
const counts = {};
for (const L of C.LAYERS) {
  const st = C.status(L); counts[st] = (counts[st] || 0) + 1;
  P(`| ${L.id} | ${L.domain} | ${L.title} | ${(L.requires || []).join(', ') || '—'} | ${(L.exercises || []).map(e => `${e.id.replace(L.id + '-', '')} (${e.type}${e.final ? ', finale' : ''})`).join('; ')} | ${st} |`);
}
P('');
P(`Totale: ${C.LAYERS.length} strati — ` + Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(', ') + '.');
P('');

// Progetti e macchine
P('## Progetti e macchine');
P('');
P('| Progetto | Macchina | Requisiti | Scenari di collaudo |');
P('|---|---|---|---|');
for (const M of ESE.machines.MACHINES) {
  const reqs = [...M.text.matchAll(/\*\*(R\d+)[^*]*\*\*/g)].map(x => x[1]).join(', ');
  P(`| ${M.project} | ${M.title} (\`machines/${M.id}.js\`) | ${reqs} | ${M.scenarios.map(s => s.name).join('; ')} |`);
}
P('');
P('Progetti senza una macchina simulata dedicata: le loro parti sono esercitate nelle sfide finali degli strati.');
P('');
P('| Progetto | Dove |');
P('|---|---|');
for (const [n, t, w] of [[1, 'Industrial Sensor Node', 's01–s04, n01, f04'], [2, 'Motor Controller', 'a01–a03'], [3, 'Distributed Embedded Network', 'n01–n04, f02 (rete fra più microcontrollori emulati: ROADMAP)'], [5, 'Mini CNC Controller', 'a04 (macchina simulata completa: ROADMAP)'], ['finale', 'Complete Industrial Machine', 'docs/PROGETTO-FINALE.md']])
  P(`| ${n} ${t} | ${w} |`);
P('');

const out = lines.join('\n');
const file = path.join(root, 'docs', 'TRACCIABILITA.md');
if (process.argv.includes('--check')) {
  const cur = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (cur !== out) { console.log('docs/TRACCIABILITA.md non è aggiornato: esegui node tools/gen-traceability.js'); process.exit(1); }
  console.log('docs/TRACCIABILITA.md è aggiornato');
} else { fs.writeFileSync(file, out); console.log(`scritto docs/TRACCIABILITA.md (${C.LAYERS.length} strati)`); }
