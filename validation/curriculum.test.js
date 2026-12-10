// Collaudo del curriculum: grafo coerente e ogni esercizio verificabile davvero.
//  - le soluzioni di riferimento superano le proprie verifiche;
//  - il codice iniziale (starter) NON le supera: altrimenti l'esercizio sarebbe già risolto;
//  - le risposte attese di PREDICT/MEASURE/DATASHEET si calcolano e sono numeri finiti, e una risposta sbagliata non passa;
//  - negli esercizi sui circuiti le scelte giuste passano e quelle iniziali no.
// Filtrare con: node validation/run.js curriculum:p01
'use strict';
const { test, vero } = require('./harness');
const ESE = require('../tools/load').load();
const C = ESE.curriculum;
const TYPES = Object.keys(C.TYPES);

test('curriculum: grafo delle dipendenze coerente', () => {
  const e = C.checkGraph();
  vero(e.length === 0, e.join('\n'));
  vero(C.path().length === C.LAYERS.length, 'il percorso consigliato deve contenere tutti gli strati');
});

test('curriculum: campi obbligatori di ogni strato', () => {
  const bad = [];
  for (const l of C.LAYERS) {
    for (const k of ['id', 'title', 'en', 'theory', 'objectives', 'next']) if (!l[k] || (Array.isArray(l[k]) && !l[k].length)) bad.push(`${l.id}: manca «${k}»`);
    if (!/^[a-z]\d\d$/.test(l.id)) bad.push(`${l.id}: id non nel formato lettera + due cifre`);
    for (const ex of l.exercises || []) {
      if (!TYPES.includes(ex.type)) bad.push(`${ex.id}: tipo «${ex.type}» sconosciuto`);
      if (!ex.id || !ex.id.startsWith(l.id + '-')) bad.push(`${l.id}: l'id dell'esercizio «${ex.id}» deve iniziare con «${l.id}-»`);
      if (!(ex.hints || []).length) bad.push(`${ex.id}: nessun indizio`);
      if (!ex.text) bad.push(`${ex.id}: manca il testo`);
    }
  }
  vero(bad.length === 0, bad.join('\n'));
});

const kind = ex => ex.build ? 'circuito' : (ex.solution ? 'firmware' : (ex.ask ? 'domande' : 'altro'));

for (const l of C.LAYERS) {
  for (const ex of l.exercises || []) {
    test(`curriculum:${ex.id} (${ex.type}, ${kind(ex)})`, () => {
      if (kind(ex) === 'firmware') {
        const r = ESE.verify.runExercise(ex, ex.solution);
        vero(r.compile.ok, 'la soluzione non compila: ' + (r.compile.errors[0] || {}).msg + ' riga ' + (r.compile.errors[0] || {}).line);
        const fails = [...r.notes.filter(n => !n.ok).map(n => n.msg), ...r.scenarios.flatMap(s => s.items.filter(i => !i.ok).map(i => `[${s.name}] ${i.msg}: ${i.got}`))];
        vero(r.ok, 'la soluzione non supera le verifiche:\n' + fails.join('\n'));
        if (ex.starter !== undefined) {
          const s = ESE.verify.runExercise(ex, ex.starter);
          vero(!s.ok, 'il codice iniziale supera già le verifiche');
        }
      } else if (kind(ex) === 'circuito') {
        vero(ESE.verify.checkCircuit(ex, ex.solutionChoices).ok, 'le scelte di soluzione non passano: ' + JSON.stringify(ESE.verify.checkCircuit(ex, ex.solutionChoices).items));
        vero(!ESE.verify.checkCircuit(ex, ex.starterChoices).ok, 'le scelte iniziali passano già');
      } else if (kind(ex) === 'domande') {
        const exp = ESE.verify.expectedAnswers(ex);
        exp.values.forEach((v, i) => vero(ex.ask[i].kind === 'text' ? typeof v === 'string' && v.length > 0 : Number.isFinite(v), `risposta attesa non valida per «${ex.ask[i].label}»: ${v}`));
        vero(ESE.verify.checkAnswers(ex, exp.values).ok, 'le risposte attese non passano');
        const wrong = exp.values.map((v, i) => ex.ask[i].kind === 'text' ? v + '_' : v + Math.max(1, Math.abs(v)) * 0.5 + (ex.ask[i].tol || 0) + 1);
        vero(!ESE.verify.checkAnswers(ex, wrong).ok, 'risposte sbagliate vengono accettate');
      } else throw new Error('esercizio senza modo di verificarlo (manca solution, ask o build)');
    });
  }
}

test('curriculum: stato degli strati calcolato dal contenuto', () => {
  const by = {};
  for (const l of C.LAYERS) { const s = C.status(l); (by[s] = by[s] || []).push(l.id); }
  if (!process.env.QUIET) console.log('    strati: ' + C.LAYERS.length + ' — ' + Object.entries(by).map(([k, v]) => `${k} ${v.length}`).join(', '));
  vero(C.LAYERS.length > 0);
});
test('curriculum: i componenti del laboratorio fisico esistono nell\'inventario', () => {
  const inv = new Set(ESE.INVENTORY.map(x => x.id)), bad = [];
  for (const L of ESE.curriculum.LAYERS) for (const n of (L.lab && L.lab.needs) || []) if (!inv.has(n)) bad.push(`${L.id}: ${n}`);
  vero(bad.length === 0, 'componenti sconosciuti: ' + bad.join(', '));
});
