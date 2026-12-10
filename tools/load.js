// Carica in Node gli stessi file che index.html carica nel browser, nello stesso ordine.
// Così i collaudi provano esattamente il codice che usa lo studente.
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..');

function scriptsFromIndex() {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  return [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]).filter(s => !s.startsWith('arena/'));
}

function load(files = scriptsFromIndex()) {
  for (const f of files) vm.runInThisContext(fs.readFileSync(path.join(root, f), 'utf8'), { filename: f });
  return globalThis.ESE;
}

module.exports = { load, root, scriptsFromIndex };
