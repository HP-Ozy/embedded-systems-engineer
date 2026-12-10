// Confronto con un compilatore C reale (avr-gcc).
//   node validation/avr-gcc-diff.js
// 1. Ogni caso di validation/compiler-cases.js viene compilato con avr-gcc -Os ed eseguito
//    nell'emulatore: i byte scritti su GPIOR0 devono coincidere con le attese e con ese-cc.
//    Se coincidono, sono giusti insieme l'emulatore (che esegue codice di avr-gcc),
//    il compilatore didattico e le attese scritte a mano.
// 2. I firmware di firmware/avr/examples vengono compilati con avr-gcc e collaudati
//    nell'emulatore con le prove descritte nel commento «// PROVA:» di ogni file.
// Senza avr-gcc installato lo script lo dice e termina con codice 2 (in CI è obbligatorio).
'use strict';
const fs = require('fs'), path = require('path'), os = require('os');
const { execFileSync } = require('child_process');
const ESE = require('../tools/load').load();
const { CASES, source, expectedBytes } = require('./compiler-cases');

function have(cmd) { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } }
if (!have('avr-gcc') || !have('avr-objcopy')) {
  console.log('avr-gcc non trovato: installa gcc-avr, binutils-avr e avr-libc (in CI lo fa .github/workflows/ci.yml).');
  process.exit(2);
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ese-'));
function gcc(src, name, extra = []) {
  const c = path.join(tmp, name + '.c'), elf = path.join(tmp, name + '.elf'), hex = path.join(tmp, name + '.hex');
  fs.writeFileSync(c, src);
  execFileSync('avr-gcc', ['-mmcu=atmega328p', '-DF_CPU=16000000UL', '-Os', '-std=gnu11', '-Wall', '-o', elf, c, ...extra], { stdio: 'pipe' });
  execFileSync('avr-objcopy', ['-O', 'ihex', '-R', '.eeprom', elf, hex]);
  const size = execFileSync('avr-size', [elf]).toString().trim().split('\n')[1].trim().split(/\s+/).slice(0, 3).map(Number);
  return { hex: fs.readFileSync(hex, 'utf8'), size };
}
let ok = 0, ko = 0;
const fail = (what, msg) => { ko++; console.log(`✗ ${what}: ${msg}`); };

for (const c of CASES) {
  const src = source(c), want = expectedBytes(c);
  try {
    const g = gcc(src, 'case');
    const m = new ESE.Atmega328p(); m.loadHex(g.hex); m.cpu.run(3e6);
    const e = ESE.cc.compile(src); const m2 = new ESE.Atmega328p(); ESE.cc.load(m2, e); m2.cpu.run(3e6);
    const a = JSON.stringify(m.debugOut), b = JSON.stringify(m2.debugOut), w = JSON.stringify(want);
    if (a !== w) fail(`avr-gcc: ${c.name}`, `avr-gcc+emulatore ${a}, attesa ${w}`);
    else if (b !== w) fail(`ese-cc: ${c.name}`, `ese-cc ${b}, avr-gcc ${a}`);
    else { ok++; console.log(`✓ ${c.name}  (Flash: avr-gcc -Os ${g.size[0] + g.size[1]} B, ese-cc ${e.size.flash} B)`); }
  } catch (err) { fail(c.name, err.stderr ? err.stderr.toString() : err.message); }
}

// Firmware di riferimento
const exDir = path.join(__dirname, '..', 'firmware', 'avr', 'examples');
for (const f of fs.readdirSync(exDir).filter(f => f.endsWith('.c')).sort()) {
  const src = fs.readFileSync(path.join(exDir, f), 'utf8');
  const probe = /\/\/ PROVA:([\s\S]*?)\n(?!\/\/)/.exec(src);
  if (!probe) { fail(f, 'manca il blocco // PROVA:'); continue; }
  const code = probe[1].split('\n').map(l => l.replace(/^\/\/\s?/, '')).join('\n');
  try {
    const g = gcc(src, f.replace('.c', ''));
    const m = new ESE.Atmega328p(); m.loadHex(g.hex);
    const check = new Function('m', 'ESE', 'assert', code);
    check(m, ESE, (cond, msg) => { if (!cond) throw new Error(msg); });
    // lo stesso sorgente deve compilare anche con ese-cc e superare la stessa prova
    const e = ESE.cc.compile(src);
    if (!e.ok) throw new Error('ese-cc: ' + e.errors.map(x => `riga ${x.line}: ${x.msg}`).join('; '));
    const m2 = new ESE.Atmega328p(); ESE.cc.load(m2, e);
    check(m2, ESE, (cond, msg) => { if (!cond) throw new Error('(ese-cc) ' + msg); });
    ok++; console.log(`✓ firmware ${f}  (avr-gcc ${g.size[0] + g.size[1]} B, ese-cc ${e.size.flash} B)`);
  } catch (err) { fail(`firmware ${f}`, err.stderr ? err.stderr.toString() : err.message); }
}
// 3. Le soluzioni di riferimento del curriculum e delle macchine devono compilare anche con avr-gcc
//    (C standard più le estensioni della avr-libc), senza errori. Gli avvisi vengono mostrati.
//    Il comportamento con avr-gcc si collauda nei punti 1 e 2; qui si verifica la portabilità del codice.
const sols = [];
for (const L of ESE.curriculum.LAYERS) for (const ex of L.exercises || []) if (ex.solution) sols.push([`${L.id}/${ex.id}`, ex.solution]);
for (const M of ESE.machines.MACHINES) if (M.solution) sols.push([`macchina ${M.id}`, M.solution]);
for (const [name, src] of sols) {
  try {
    const c = path.join(tmp, 'sol.c'), o = path.join(tmp, 'sol.elf');
    fs.writeFileSync(c, src);
    const r = require('child_process').spawnSync('avr-gcc', ['-mmcu=atmega328p', '-DF_CPU=16000000UL', '-Os', '-std=gnu11', '-Wall', '-o', o, c], { encoding: 'utf8' });
    if (r.status !== 0) fail(`soluzione ${name}`, r.stderr.split('\n').filter(l => /error/.test(l)).slice(0, 3).join(' | '));
    else { ok++; const w = (r.stderr.match(/warning:/g) || []).length; console.log(`✓ soluzione ${name}${w ? `  (${w} avvisi)` : ''}`); }
  } catch (err) { fail(`soluzione ${name}`, err.message); }
}
console.log(`\n${ok} confronti superati, ${ko} falliti`);
process.exit(ko ? 1 : 0);
