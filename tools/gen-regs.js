// Genera engine/avr/regs-atmega328p.js a partire dall'header ufficiale di avr-libc
// (tools/vendor/iom328p.h, Copyright (c) 2007 Atmel Corporation, licenza BSD a 3 clausole).
// Così nessun indirizzo, bit o vettore di interrupt viene scritto a mano.
//   node tools/gen-regs.js
'use strict';
const fs = require('fs'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, 'vendor', 'iom328p.h'), 'utf8');

const regs = [];       // { name, addr (spazio dati), size, bits: {nome: n} }
const vectors = [];    // { name, num }
let cur = null;
for (const line of src.split(/\r?\n/)) {
  let m;
  if ((m = line.match(/^#define\s+(\w+)\s+_SFR_(IO|MEM)(8|16)\((0x[0-9A-Fa-f]+)\)/))) {
    const addr = parseInt(m[4], 16) + (m[2] === 'IO' ? 0x20 : 0);
    cur = { name: m[1], addr, size: +m[3] / 8, bits: {} };
    regs.push(cur);
    continue;
  }
  if ((m = line.match(/^#define\s+(\w+)_vect_num\s+(\d+)/))) { vectors.push({ name: m[1], num: +m[2] }); continue; }
  if (cur && (m = line.match(/^#define\s+(\w+)\s+([0-7])\s*$/))) { cur.bits[m[1]] = +m[2]; continue; }
  if (/^\s*$/.test(line) || /^#endif|^\/\*/.test(line)) cur = cur && line.trim() === '' ? cur : null;
}
// SPL, SPH e SREG sono in avr/common.h (Copyright (c) 2007 Eric B. Weddington, BSD-3-Clause):
// per i megaAVR come il 328P sono registri nello spazio I/O (_SFR_IO8).
const common = fs.readFileSync(path.join(__dirname, 'vendor', 'common.h'), 'utf8');
for (const n of ['SPL', 'SPH', 'SREG']) {
  const m = common.match(new RegExp(`define\\s+${n}\\s+_SFR_IO8\\((0x[0-9A-F]+)\\)`));
  const r = { name: n, addr: parseInt(m[1], 16) + 0x20, size: 1, bits: {} };
  if (n === 'SREG') for (const b of common.matchAll(/define\s+SREG_([A-Z])\s+\((\d)\)/g)) r.bits[b[1]] = +b[2];
  regs.push(r);
}
regs.sort((a, b) => a.addr - b.addr);
const num = re => +src.match(re)[1];
const out = {
  device: 'ATmega328P',
  source: 'avr-libc include/avr/iom328p.h (Copyright (c) 2007 Atmel Corporation) e include/avr/common.h (Copyright (c) 2007 Eric B. Weddington), BSD-3-Clause',
  RAMSTART: 0x100, RAMEND: parseInt(src.match(/#define RAMEND\s+(0x[0-9A-F]+)/)[1], 16),
  FLASHEND: parseInt(src.match(/#define FLASHEND\s+(0x[0-9A-F]+)/)[1], 16),
  E2END: parseInt(src.match(/#define E2END\s+(0x[0-9A-F]+)/)[1], 16),
  vectorCount: num(/_VECTORS_SIZE\s*\((\d+)\s*\*\s*4\)/) || 26,
  regs, vectors,
};
const js = `// FILE GENERATO da tools/gen-regs.js: non modificare a mano.
// Fonte: ${out.source}
'use strict';
(function (G) {
  const ESE = G.ESE = G.ESE || {};
  ESE.ATMEGA328P = ${JSON.stringify(out)};
})(typeof globalThis !== 'undefined' ? globalThis : this);
`;
fs.writeFileSync(path.join(__dirname, '..', 'engine', 'avr', 'regs-atmega328p.js'), js);
console.log(`${regs.length} registri, ${vectors.length} vettori, RAMEND=0x${out.RAMEND.toString(16)}`);
