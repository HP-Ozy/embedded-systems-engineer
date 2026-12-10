// Mini-framework di collaudo, senza dipendenze: test(nome, fn), uguale(a, b), vero(x).
'use strict';
const results = [];
let current = null;
function test(name, fn) { results.push({ name, fn }); }
function uguale(a, b, msg) {
  const sa = JSON.stringify(a), sb = JSON.stringify(b);
  if (sa !== sb) throw new Error(`${msg ? msg + ': ' : ''}atteso ${sb}, ottenuto ${sa}`);
}
function vero(x, msg) { if (!x) throw new Error(msg || 'condizione falsa'); }
function vicino(a, b, tol, msg) { if (Math.abs(a - b) > tol) throw new Error(`${msg ? msg + ': ' : ''}atteso ${b} ± ${tol}, ottenuto ${a}`); }
async function run(filter) {
  let ok = 0, ko = 0;
  for (const t of results) {
    if (filter && !t.name.includes(filter)) continue;
    current = t.name;
    try { await t.fn(); ok++; }
    catch (e) { ko++; console.log(`✗ ${t.name}\n    ${e.message.split('\n').join('\n    ')}`); }
  }
  void current;
  return { ok, ko };
}
module.exports = { test, uguale, vero, vicino, run, results };
