// Assembler e disassembler AVR, guidati dalla stessa tabella delle codifiche
// (AVR Instruction Set Manual, DS40002198). Sintassi compatibile con quella di avr-as per
// i casi usati qui: etichette "nome:", commenti ";", lo8()/hi8()/pm(), .org .word .byte .ascii .line
'use strict';
(function (G) {
const ESE = G.ESE = G.ESE || {};

// fmt: come sono disposti gli operandi nella parola di 16 bit
const OPS = {
  // Rd, Rr (5 bit ciascuno)
  add: ['dr', 0x0C00], adc: ['dr', 0x1C00], sub: ['dr', 0x1800], sbc: ['dr', 0x0800], and: ['dr', 0x2000],
  or: ['dr', 0x2800], eor: ['dr', 0x2400], mov: ['dr', 0x2C00], cp: ['dr', 0x1400], cpc: ['dr', 0x0400],
  cpse: ['dr', 0x1000], mul: ['dr', 0x9C00],
  // Rd (r16..r31), K 8 bit
  ldi: ['dK', 0xE000], cpi: ['dK', 0x3000], subi: ['dK', 0x5000], sbci: ['dK', 0x4000], ori: ['dK', 0x6000], andi: ['dK', 0x7000],
  // un solo registro
  com: ['d', 0x9400], neg: ['d', 0x9401], swap: ['d', 0x9402], inc: ['d', 0x9403], asr: ['d', 0x9405], lsr: ['d', 0x9406],
  ror: ['d', 0x9407], dec: ['d', 0x940A], push: ['d', 0x920F], pop: ['d', 0x900F],
  // salti
  rjmp: ['k12', 0xC000], rcall: ['k12', 0xD000], jmp: ['k22', 0x940C], call: ['k22', 0x940E],
  brbs: ['sk', 0xF000], brbc: ['sk', 0xF400],
  // bit nei registri I/O bassi e nei registri generali
  sbi: ['Ab', 0x9A00], cbi: ['Ab', 0x9800], sbic: ['Ab', 0x9900], sbis: ['Ab', 0x9B00],
  sbrc: ['db', 0xFC00], sbrs: ['db', 0xFE00], bst: ['db', 0xFA00], bld: ['db', 0xF800],
  in: ['in', 0xB000], out: ['out', 0xB800], lds: ['lds', 0x9000], sts: ['sts', 0x9200],
  ld: ['ld', 0], st: ['st', 0], ldd: ['ldd', 0x8000], std: ['std', 0x8200],
  adiw: ['wK', 0x9600], sbiw: ['wK', 0x9700], movw: ['movw', 0x0100],
  muls: ['muls', 0x0200], mulsu: ['mulsu', 0x0300], fmul: ['mulsu', 0x0308], fmuls: ['mulsu', 0x0380], fmulsu: ['mulsu', 0x0388],
  lpm: ['lpm', 0x95C8],
  nop: ['', 0x0000], ret: ['', 0x9508], reti: ['', 0x9518], sleep: ['', 0x9588], wdr: ['', 0x95A8], break: ['', 0x9598],
  ijmp: ['', 0x9409], icall: ['', 0x9509], spm: ['', 0x95E8],
};
['c', 'z', 'n', 'v', 's', 'h', 't', 'i'].forEach((f, s) => { OPS['se' + f] = ['', 0x9408 | (s << 4)]; OPS['cl' + f] = ['', 0x9488 | (s << 4)]; });
const BR = { breq: [1, 1], brne: [1, 0], brcs: [0, 1], brlo: [0, 1], brcc: [0, 0], brsh: [0, 0], brmi: [2, 1], brpl: [2, 0],
  brvs: [3, 1], brvc: [3, 0], brlt: [4, 1], brge: [4, 0], brhs: [5, 1], brhc: [5, 0], brts: [6, 1], brtc: [6, 0], brie: [7, 1], brid: [7, 0] };
const ALIAS = { lsl: r => ['add', [r[0], r[0]]], rol: r => ['adc', [r[0], r[0]]], tst: r => ['and', [r[0], r[0]]],
  clr: r => ['eor', [r[0], r[0]]], ser: r => ['ldi', [r[0], '0xff']], sbr: r => ['ori', r], cbr: r => ['andi', [r[0], `~(${r[1]})`]] };
const TWO_WORD = new Set(['jmp', 'call', 'lds', 'sts']);

class AsmError extends Error { constructor(msg, line) { super(msg); this.line = line; } }

function reg(s, line) {
  const m = /^r(\d+)$/i.exec(String(s).trim());
  if (!m || +m[1] > 31) throw new AsmError(`registro non valido «${s}»`, line);
  return +m[1];
}

function splitArgs(s) {
  const out = []; let depth = 0, cur = '';
  for (const ch of s) {
    if (ch === '(') depth++; if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

// Valuta un'espressione con numeri, simboli, + - * / << >> & | ~ ( ) e le funzioni lo8 hi8 pm
function evalExpr(e, sym, line) {
  const src = String(e).replace(/\b(lo8|hi8|pm|hlo8|hh8)\s*\(/g, '$1(');
  let i = 0;
  const peek = () => { while (src[i] === ' ') i++; return src[i]; };
  const num = () => {
    peek();
    const m = /^(0x[0-9a-f]+|0b[01]+|\d+|'.'|[A-Za-z_.$][\w.$]*)/i.exec(src.slice(i));
    if (!m) throw new AsmError(`espressione non valida «${e}»`, line);
    i += m[0].length;
    const t = m[0];
    if (/^0b/i.test(t)) return parseInt(t.slice(2), 2);
    if (/^0x|^\d/i.test(t)) return Number(t);
    if (t[0] === "'") return t.charCodeAt(1);
    if (['lo8', 'hi8', 'pm', 'hlo8', 'hh8'].includes(t) && peek() === '(') {
      i++; const v = expr(); if (peek() !== ')') throw new AsmError(`manca ')' in «${e}»`, line); i++;
      return t === 'lo8' ? v & 0xFF : t === 'hi8' ? (v >> 8) & 0xFF : t === 'pm' ? v >> 1 : (v >> 16) & 0xFF;
    }
    if (!(t in sym)) throw new AsmError(`simbolo sconosciuto «${t}»`, line);
    return sym[t];
  };
  const unary = () => {
    const c = peek();
    if (c === '-') { i++; return -unary(); }
    if (c === '~') { i++; return ~unary(); }
    if (c === '(') { i++; const v = expr(); if (peek() !== ')') throw new AsmError(`manca ')' in «${e}»`, line); i++; return v; }
    return num();
  };
  const mulv = () => { let v = unary(); for (;;) { const c = peek(); if (c === '*') { i++; v *= unary(); } else if (c === '/') { i++; v = Math.trunc(v / unary()); } else return v; } };
  const addv = () => { let v = mulv(); for (;;) { const c = peek(); if (c === '+') { i++; v += mulv(); } else if (c === '-') { i++; v -= mulv(); } else return v; } };
  const shv = () => { let v = addv(); for (;;) { peek(); if (src.startsWith('<<', i)) { i += 2; v <<= addv(); } else if (src.startsWith('>>', i)) { i += 2; v >>= addv(); } else return v; } };
  const andv = () => { let v = shv(); while (peek() === '&') { i++; v &= shv(); } return v; };
  const expr = () => { let v = andv(); while (peek() === '|') { i++; v |= andv(); } return v; };
  const v = expr();
  if (peek() !== undefined) throw new AsmError(`espressione non valida «${e}»`, line);
  return v;
}

function parse(source) {
  const items = []; let line = 0, srcLine = null;
  for (const raw of source.split('\n')) {
    line++;
    let s = raw.replace(/;.*$/, '').replace(/\/\/.*$/, '').trim();
    if (!s) continue;
    let m;
    while ((m = /^([A-Za-z_.$][\w.$]*):\s*/.exec(s))) { items.push({ kind: 'label', name: m[1], line, srcLine }); s = s.slice(m[0].length); }
    if (!s) continue;
    if ((m = /^\.line\s+(\d+)/.exec(s))) { srcLine = +m[1]; continue; }
    if ((m = /^\.(\w+)\s*(.*)$/.exec(s))) { items.push({ kind: 'dir', name: m[1].toLowerCase(), arg: m[2], line, srcLine }); continue; }
    m = /^(\w+)\s*(.*)$/.exec(s);
    let mn = m[1].toLowerCase(), args = splitArgs(m[2]);
    if (ALIAS[mn]) [mn, args] = ALIAS[mn](args);
    if (BR[mn]) { args = [String(BR[mn][0]), args[0]]; mn = BR[mn][1] ? 'brbs' : 'brbc'; }
    if (!OPS[mn]) throw new AsmError(`istruzione sconosciuta «${m[1]}»`, line);
    const size = TWO_WORD.has(mn) ? 2 : 1;
    items.push({ kind: 'ins', mn, args, size, line, srcLine });
  }
  return items;
}

function assemble(source, opts = {}) {
  const items = parse(source);
  const sym = Object.assign({}, opts.symbols || {});
  // passo 1: indirizzi (in byte) delle etichette
  let pc = 0;
  const sizeOfDir = it => {
    if (it.name === 'word') return splitArgs(it.arg).length * 2;
    if (it.name === 'byte') return splitArgs(it.arg).length;
    if (it.name === 'ascii' || it.name === 'asciz') return JSON.parse(it.arg).length + (it.name === 'asciz' ? 1 : 0);
    return 0;
  };
  for (const it of items) {
    if (it.kind === 'label') sym[it.name] = pc;
    else if (it.kind === 'dir') {
      if (it.name === 'org') pc = evalExpr(it.arg, sym, it.line);
      else if (it.name === 'equ' || it.name === 'set') { const [n, v] = splitArgs(it.arg); sym[n] = evalExpr(v, sym, it.line); }
      else if (it.name === 'align') pc += pc & 1;
      else pc += sizeOfDir(it);
    } else pc += it.size * 2;
  }
  // passo 2: codifica
  const bytes = []; const lines = new Map(); const asmLines = new Map();
  pc = 0;
  const put16 = w => { bytes[pc] = w & 0xFF; bytes[pc + 1] = (w >> 8) & 0xFF; pc += 2; };
  for (const it of items) {
    if (it.kind === 'label') continue;
    if (it.kind === 'dir') {
      if (it.name === 'org') { pc = evalExpr(it.arg, sym, it.line); continue; }
      if (it.name === 'word') { for (const a of splitArgs(it.arg)) put16(evalExpr(a, sym, it.line)); continue; }
      if (it.name === 'byte') { for (const a of splitArgs(it.arg)) bytes[pc++] = evalExpr(a, sym, it.line) & 0xFF; continue; }
      if (it.name === 'ascii' || it.name === 'asciz') { for (const ch of JSON.parse(it.arg)) bytes[pc++] = ch.charCodeAt(0) & 0xFF; if (it.name === 'asciz') bytes[pc++] = 0; continue; }
      if (it.name === 'align') { if (pc & 1) bytes[pc++] = 0; continue; }
      continue;
    }
    if (it.srcLine != null) lines.set(pc >> 1, it.srcLine);
    asmLines.set(pc >> 1, it.line);
    sym['.'] = pc;   // "." è l'indirizzo dell'istruzione corrente (rjmp .+0)
    const words = encode(it, pc, sym);
    for (const w of words) put16(w);
  }
  for (let i = 0; i < bytes.length; i++) if (bytes[i] === undefined) bytes[i] = 0xFF;
  if (bytes.length & 1) bytes.push(0xFF);
  return { bytes: Uint8Array.from(bytes), symbols: sym, lines, asmLines, size: bytes.length };
}

function encode(it, pc, sym) {
  const [fmt, base] = OPS[it.mn], a = it.args, L = it.line;
  const E = x => evalExpr(x, sym, L);
  const need = n => { if (a.length !== n) throw new AsmError(`«${it.mn}» vuole ${n} operandi`, L); };
  const range = (v, lo, hi, what) => { if (v < lo || v > hi) throw new AsmError(`${what} fuori intervallo (${v}, ammesso ${lo}..${hi})`, L); return v; };
  switch (fmt) {
    case '': need(0); return [base];
    case 'dr': { need(2); const d = reg(a[0], L), r = reg(a[1], L); return [base | (d << 4) | (r & 0xF) | ((r & 0x10) << 5)]; }
    case 'dK': { need(2); const d = reg(a[0], L); if (d < 16) throw new AsmError(`«${it.mn}» funziona solo con r16..r31`, L);
      const K = E(a[1]) & 0xFF; return [base | ((K & 0xF0) << 4) | ((d - 16) << 4) | (K & 0xF)]; }
    case 'd': { need(1); return [base | (reg(a[0], L) << 4)]; }
    case 'k12': { need(1); const k = range((E(a[0]) - pc - 2) >> 1, -2048, 2047, 'salto relativo'); return [base | (k & 0xFFF)]; }
    case 'k22': { need(1); const k = E(a[0]) >> 1; return [base | ((k >> 13) & 0x1F0) | ((k >> 16) & 1), k & 0xFFFF]; }
    case 'sk': { need(2); const s = E(a[0]); const k = range((E(a[1]) - pc - 2) >> 1, -64, 63, 'salto condizionato'); return [base | ((k & 0x7F) << 3) | s]; }
    case 'Ab': { need(2); const A = range(E(a[0]), 0, 31, 'indirizzo I/O'), b = range(E(a[1]), 0, 7, 'bit'); return [base | (A << 3) | b]; }
    case 'db': { need(2); return [base | (reg(a[0], L) << 4) | range(E(a[1]), 0, 7, 'bit')]; }
    case 'in': { need(2); const A = range(E(a[1]), 0, 63, 'indirizzo I/O'); return [base | (reg(a[0], L) << 4) | ((A & 0x30) << 5) | (A & 0xF)]; }
    case 'out': { need(2); const A = range(E(a[0]), 0, 63, 'indirizzo I/O'); return [base | (reg(a[1], L) << 4) | ((A & 0x30) << 5) | (A & 0xF)]; }
    case 'lds': { need(2); return [base | (reg(a[0], L) << 4), E(a[1]) & 0xFFFF]; }
    case 'sts': { need(2); return [base | (reg(a[1], L) << 4), E(a[0]) & 0xFFFF]; }
    case 'ld': case 'st': {
      need(2);
      const [rs, ps] = fmt === 'ld' ? [a[0], a[1]] : [a[1], a[0]];
      const r = reg(rs, L), p = ps.replace(/\s/g, '').toUpperCase();
      const code = { X: 0x900C, 'X+': 0x900D, '-X': 0x900E, Y: 0x8008, 'Y+': 0x9009, '-Y': 0x900A, Z: 0x8000, 'Z+': 0x9001, '-Z': 0x9002 }[p];
      if (code === undefined) throw new AsmError(`puntatore non valido «${ps}»`, L);
      return [(code | (fmt === 'st' ? 0x0200 : 0)) | (r << 4)];
    }
    case 'ldd': case 'std': {
      need(2);
      const [rs, ps] = fmt === 'ldd' ? [a[0], a[1]] : [a[1], a[0]];
      const m = /^([YZ])\s*\+\s*(.+)$/i.exec(ps.trim());
      if (!m) throw new AsmError(`«${it.mn}» vuole Y+q o Z+q`, L);
      const q = range(E(m[2]), 0, 63, 'spostamento'), r = reg(rs, L);
      return [base | (m[1].toUpperCase() === 'Y' ? 8 : 0) | (r << 4) | (q & 7) | ((q & 0x18) << 7) | ((q & 0x20) << 8)];
    }
    case 'wK': { need(2); const d = reg(a[0], L); if (![24, 26, 28, 30].includes(d)) throw new AsmError(`«${it.mn}» funziona con r24, r26, r28, r30`, L);
      const K = range(E(a[1]), 0, 63, 'costante'); return [base | ((K & 0x30) << 2) | (((d - 24) >> 1) << 4) | (K & 0xF)]; }
    case 'movw': { need(2); const d = reg(a[0], L), r = reg(a[1], L); if ((d | r) & 1) throw new AsmError('movw vuole registri pari', L); return [base | ((d >> 1) << 4) | (r >> 1)]; }
    case 'muls': { need(2); const d = reg(a[0], L) - 16, r = reg(a[1], L) - 16; if (d < 0 || r < 0) throw new AsmError('muls vuole r16..r31', L); return [base | (d << 4) | r]; }
    case 'mulsu': { need(2); const d = reg(a[0], L) - 16, r = reg(a[1], L) - 16; if (d < 0 || r < 0 || d > 7 || r > 7) throw new AsmError(`«${it.mn}» vuole r16..r23`, L); return [base | (d << 4) | r]; }
    case 'lpm': {
      if (a.length === 0) return [0x95C8];
      need(2); const r = reg(a[0], L), p = a[1].replace(/\s/g, '').toUpperCase();
      if (p === 'Z') return [0x9004 | (r << 4)]; if (p === 'Z+') return [0x9005 | (r << 4)];
      throw new AsmError('lpm vuole Z o Z+', L);
    }
  }
  throw new AsmError(`formato sconosciuto per «${it.mn}»`, L);
}

/* ── disassembler ── */
function disasm1(words, i, names = {}) {
  const op = words[i], next = words[i + 1];
  const d5 = (op >> 4) & 0x1F, r5 = (op & 0xF) | ((op >> 5) & 0x10);
  const io = A => names[A + 0x20] ? names[A + 0x20] : '0x' + A.toString(16).padStart(2, '0');
  const hex = (v, n = 2) => '0x' + v.toString(16).padStart(n, '0');
  const sx = (v, b) => v & (1 << (b - 1)) ? v - (1 << b) : v;
  const R = n => 'r' + n;
  if (op === 0) return { text: 'nop', size: 1 };
  const dr = { 0x0C00: 'add', 0x1C00: 'adc', 0x1800: 'sub', 0x0800: 'sbc', 0x2000: 'and', 0x2800: 'or', 0x2400: 'eor', 0x2C00: 'mov', 0x1400: 'cp', 0x0400: 'cpc', 0x1000: 'cpse', 0x9C00: 'mul' }[op & 0xFC00];
  if (dr) {
    if (d5 === r5) { const al = { add: 'lsl', adc: 'rol', and: 'tst', eor: 'clr' }[dr]; if (al) return { text: `${al} ${R(d5)}`, size: 1 }; }
    return { text: `${dr} ${R(d5)}, ${R(r5)}`, size: 1 };
  }
  const dK = { 0xE000: 'ldi', 0x3000: 'cpi', 0x5000: 'subi', 0x4000: 'sbci', 0x6000: 'ori', 0x7000: 'andi' }[op & 0xF000];
  if (dK) return { text: `${dK} ${R(16 + ((op >> 4) & 0xF))}, ${hex(((op >> 4) & 0xF0) | (op & 0xF))}`, size: 1 };
  if ((op & 0xF000) === 0xC000 || (op & 0xF000) === 0xD000) { const k = sx(op & 0xFFF, 12); return { text: `${(op & 0x1000) ? 'rcall' : 'rjmp'} .${k >= 0 ? '+' : ''}${k * 2}`, target: i + 1 + k, size: 1 }; }
  if ((op & 0xFE0E) === 0x940C || (op & 0xFE0E) === 0x940E) { const k = ((((op >> 3) & 0x3E) | (op & 1)) << 16) | next; return { text: `${(op & 2) ? 'call' : 'jmp'} ${hex(k * 2, 4)}`, target: k, size: 2 }; }
  if ((op & 0xF800) === 0xF000) {
    const b = op & 7, k = sx((op >> 3) & 0x7F, 7), set = !(op & 0x400);
    const nm = [['brcc', 'brcs'], ['brne', 'breq'], ['brpl', 'brmi'], ['brvc', 'brvs'], ['brge', 'brlt'], ['brhc', 'brhs'], ['brtc', 'brts'], ['brid', 'brie']][b][set ? 1 : 0];
    return { text: `${nm} .${k >= 0 ? '+' : ''}${k * 2}`, target: i + 1 + k, size: 1 };
  }
  const one = { 0x9400: 'com', 0x9401: 'neg', 0x9402: 'swap', 0x9403: 'inc', 0x9405: 'asr', 0x9406: 'lsr', 0x9407: 'ror', 0x940A: 'dec', 0x920F: 'push', 0x900F: 'pop' }[op & 0xFE0F];
  if (one) return { text: `${one} ${R(d5)}`, size: 1 };
  if ((op & 0xFE0F) === 0x9000) return { text: `lds ${R(d5)}, ${names[next] || hex(next, 4)}`, size: 2 };
  if ((op & 0xFE0F) === 0x9200) return { text: `sts ${names[next] || hex(next, 4)}, ${R(d5)}`, size: 2 };
  const ptr = { 0xC: 'X', 0xD: 'X+', 0xE: '-X', 0x9: 'Y+', 0xA: '-Y', 0x1: 'Z+', 0x2: '-Z' }[op & 0xF];
  if (ptr && ((op & 0xFE00) === 0x9000 || (op & 0xFE00) === 0x9200)) return { text: (op & 0x200) ? `st ${ptr}, ${R(d5)}` : `ld ${R(d5)}, ${ptr}`, size: 1 };
  if ((op & 0xFE0E) === 0x9004) return { text: `lpm ${R(d5)}, Z${op & 1 ? '+' : ''}`, size: 1 };
  if ((op & 0xD000) === 0x8000) {
    const q = (op & 7) | ((op >> 7) & 0x18) | ((op >> 8) & 0x20), p = (op & 8) ? 'Y' : 'Z', st = op & 0x200;
    const ref = q ? `${p}+${q}` : p;
    return { text: st ? `${q ? 'std' : 'st'} ${ref}, ${R(d5)}` : `${q ? 'ldd' : 'ld'} ${R(d5)}, ${ref}`, size: 1 };
  }
  if ((op & 0xF800) === 0xB000) return { text: `in ${R(d5)}, ${io(((op >> 5) & 0x30) | (op & 0xF))}`, size: 1 };
  if ((op & 0xF800) === 0xB800) return { text: `out ${io(((op >> 5) & 0x30) | (op & 0xF))}, ${R(d5)}`, size: 1 };
  const ab = { 0x9A00: 'sbi', 0x9800: 'cbi', 0x9900: 'sbic', 0x9B00: 'sbis' }[op & 0xFF00];
  if (ab) return { text: `${ab} ${io((op >> 3) & 0x1F)}, ${op & 7}`, size: 1 };
  const db = { 0xFC00: 'sbrc', 0xFE00: 'sbrs', 0xFA00: 'bst', 0xF800: 'bld' }[op & 0xFE08];
  if (db) return { text: `${db} ${R(d5)}, ${op & 7}`, size: 1 };
  if ((op & 0xFE00) === 0x9600) return { text: `${(op & 0x100) ? 'sbiw' : 'adiw'} ${R(24 + ((op >> 4) & 3) * 2)}, ${((op >> 2) & 0x30) | (op & 0xF)}`, size: 1 };
  if ((op & 0xFF00) === 0x0100) return { text: `movw ${R(((op >> 4) & 0xF) * 2)}, ${R((op & 0xF) * 2)}`, size: 1 };
  if ((op & 0xFF00) === 0x0200) return { text: `muls ${R(16 + ((op >> 4) & 0xF))}, ${R(16 + (op & 0xF))}`, size: 1 };
  if ((op & 0xFF00) === 0x0300) return { text: `${['mulsu', 'fmul', 'fmuls', 'fmulsu'][((op >> 6) & 2) | ((op >> 3) & 1)]} ${R(16 + ((op >> 4) & 7))}, ${R(16 + (op & 7))}`, size: 1 };
  if ((op & 0xFF0F) === 0x9408) return { text: ['sec', 'sez', 'sen', 'sev', 'ses', 'seh', 'set', 'sei'][(op >> 4) & 7], size: 1 };
  if ((op & 0xFF0F) === 0x9488) return { text: ['clc', 'clz', 'cln', 'clv', 'cls', 'clh', 'clt', 'cli'][(op >> 4) & 7], size: 1 };
  const fixed = { 0x9508: 'ret', 0x9518: 'reti', 0x9588: 'sleep', 0x95A8: 'wdr', 0x9598: 'break', 0x9409: 'ijmp', 0x9509: 'icall', 0x95C8: 'lpm', 0x95E8: 'spm' }[op];
  if (fixed) return { text: fixed, size: 1 };
  return { text: `.word ${hex(op, 4)}`, size: 1 };
}

function disassemble(words, from = 0, to = words.length, names = {}) {
  const out = [];
  for (let i = from; i < to;) { const d = disasm1(words, i, names); out.push({ addr: i, words: Array.from(words.slice(i, i + d.size)), ...d }); i += d.size; }
  return out;
}

ESE.Asm = { assemble, disassemble, disasm1, evalExpr, AsmError, OPS };
})(typeof globalThis !== 'undefined' ? globalThis : this);
