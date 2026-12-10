// Motore di verifica deterministico. Nessuna IA, nessun confronto «a occhio»:
//  - il programma dello studente viene compilato ed eseguito nell'emulatore in più scenari
//    (ingressi diversi, casi limite, guasti iniettati), così un risultato scritto «a mano» non passa;
//  - i valori attesi si ottengono eseguendo la soluzione di riferimento nelle stesse condizioni,
//    oppure da formule del datasheet scritte nel codice dell'esercizio;
//  - si controllano registri, segnali, tempi, latenze, memoria, uscita seriale, reazione ai guasti.
'use strict';
(function (G) {
const ESE = G.ESE = G.ESE || {};

const stripComments = s => s.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
const cache = new Map();
function compileCached(src) { if (!cache.has(src)) cache.set(src, ESE.cc.compile(src)); return cache.get(src); }

function makeMcu(r) { const m = new ESE.Atmega328p(); ESE.cc.load(m, r); return m; }

// Esegue uno scenario su un programma già compilato
function runScenario(r, sc) {
  const m = makeMcu(r);
  if (sc.setup) sc.setup(m);
  const ms = sc.ms || 100;
  const stepMs = sc.everyMs || 0;
  if (sc.during && stepMs) { for (let t = 0; t < ms && !m.cpu.halted; t += stepMs) { sc.during(m, t); m.runMs(Math.min(stepMs, ms - t)); } }
  else m.runMs(ms);
  return m;
}

const BLOCKING = { cortocircuito: 'Cortocircuito su un pin', opcode: 'Istruzione non valida', stack: 'Lo stack ha invaso le variabili globali' };

function runExercise(ex, source, opts = {}) {
  const out = { ok: false, stage: 'compile', compile: null, scenarios: [], notes: [], mcu: null };
  const r = ESE.cc.compile(source);
  out.compile = r;
  if (!r.ok) return out;
  out.stage = 'rules';
  const bare = stripComments(source);
  for (const [re, msg] of ex.require || []) if (!re.test(bare)) { out.notes.push({ ok: false, msg }); }
  for (const [re, msg] of ex.forbid || []) if (re.test(bare)) { out.notes.push({ ok: false, msg }); }
  if (out.notes.some(n => !n.ok)) return out;
  out.stage = 'run';
  // compareRef: false quando le verifiche non confrontano con l'esecuzione della soluzione (si risparmia metà del tempo)
  const ref = ex.solution && ex.compareRef !== false ? compileCached(ex.solution) : null;
  if (ex.solution && !ref.ok) throw new Error(`La soluzione di «${ex.id}» non compila: ${ref.errors[0].msg} (riga ${ref.errors[0].line})`);
  let allOk = true;
  for (const sc of ex.scenarios || []) {
    const m = runScenario(r, sc);
    const mref = ref ? runScenario(ref, sc) : null;
    let items;
    try { items = (sc.check ? sc.check(m, mref, ESE.probe, r) : []).map(x => Array.isArray(x) ? { ok: !!x[0], msg: x[1], got: x[2] } : x); }
    catch (e) { items = [{ ok: false, msg: 'Errore durante la verifica: ' + e.message }]; }
    for (const d of m.cpu.diagnostics) {
      if (BLOCKING[d.kind] && !(sc.allowDiag || []).includes(d.kind)) items.push({ ok: false, msg: `${BLOCKING[d.kind]}: ${d.msg}` });
    }
    if (m.cpu.halted && m.cpu.haltReason === 'BREAK' && r.debug.divZero !== null && m.cpu.pc - 1 === r.debug.divZero) items.push({ ok: false, msg: 'Divisione per zero durante l\'esecuzione.' });
    const ok = items.length > 0 && items.every(i => i.ok);
    out.scenarios.push({ name: sc.name, ok, items, mcu: m });
    if (!ok) { allOk = false; if (!out.mcu) out.mcu = m; if (opts.stopOnFail) break; }
  }
  const L = ex.limits || {};
  const last = out.scenarios.length ? out.scenarios[out.scenarios.length - 1].mcu : null;
  if (L.flash && r.size.flash > L.flash) { allOk = false; out.notes.push({ ok: false, msg: `Il programma occupa ${r.size.flash} byte di Flash, il limite è ${L.flash}.` }); }
  if (L.ram && r.size.ram > L.ram) { allOk = false; out.notes.push({ ok: false, msg: `Le variabili globali occupano ${r.size.ram} byte di SRAM, il limite è ${L.ram}.` }); }
  if (L.stack && last) { const s = ESE.probe.stackUsed(last); if (s > L.stack) { allOk = false; out.notes.push({ ok: false, msg: `Lo stack è arrivato a ${s} byte, il limite è ${L.stack}.` }); } }
  out.ok = allOk && out.scenarios.length > 0;
  if (!out.mcu && out.scenarios.length) out.mcu = out.scenarios[out.scenarios.length - 1].mcu;
  out.stage = 'done';
  return out;
}

// Esercizi senza codice dello studente: la risposta giusta viene calcolata eseguendo il programma o la formula
function expectedAnswers(ex) {
  if (ex.program) {
    const r = compileCached(ex.program);
    if (!r.ok) throw new Error(`Il programma di «${ex.id}» non compila: ${r.errors[0].msg} (riga ${r.errors[0].line})`);
    const m = runScenario(r, ex);
    return { values: ex.ask.map(a => a.value(m, ESE.probe)), mcu: m, compiled: r };
  }
  if (ex.ask) return { values: ex.ask.map(a => a.value(null, ESE.probe)) };
  return { values: [] };
}
function parseNumber(s) {
  if (typeof s === 'number') return s;
  const t = String(s).trim().replace(',', '.').replace(/_/g, '');
  if (/^0x[0-9a-f]+$/i.test(t)) return parseInt(t, 16);
  if (/^0b[01]+$/i.test(t)) return parseInt(t.slice(2), 2);
  const v = Number(t);
  return Number.isFinite(v) ? v : NaN;
}
function checkAnswers(ex, answers) {
  const exp = expectedAnswers(ex);
  const items = ex.ask.map((a, i) => {
    const want = exp.values[i], got = answers[i];
    if (a.kind === 'text') { const ok = String(got || '').trim() === String(want).trim(); return { ok, msg: a.label, want, got }; }
    const g = parseNumber(got);
    const tol = a.tol === undefined ? 0 : a.tol;
    const ok = Number.isFinite(g) && (a.rel ? Math.abs(g - want) <= Math.abs(want) * a.rel : Math.abs(g - want) <= tol);
    return { ok, msg: a.label, want, got };
  });
  return { ok: items.every(x => x.ok), items, mcu: exp.mcu };
}

// Esercizi sui circuiti (WIRE, REPAIR, MEASURE sul banco): le scelte dello studente costruiscono una netlist,
// il simulatore la risolve, ex.goal(soluzione, scelte) dice cosa è giusto. Nessuna risposta scritta nel codice.
function checkCircuit(ex, choices) {
  const parts = ex.build(choices);
  let items, sol = null;
  try { sol = new ESE.Circuit(parts).dc(); items = ex.goal(sol, choices).map(x => Array.isArray(x) ? { ok: !!x[0], msg: x[1], got: x[2] } : x); }
  catch (e) { items = [{ ok: false, msg: 'Il circuito non si risolve: ' + e.message }]; }
  return { ok: items.length > 0 && items.every(i => i.ok), items, sol, parts };
}

ESE.verify = { checkCircuit, runExercise, runScenario, compileCached, expectedAnswers, checkAnswers, parseNumber, stripComments };
})(typeof globalThis !== 'undefined' ? globalThis : this);
