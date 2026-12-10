// ese-cc: dal sorgente C all'immagine della Flash, con mappa della memoria e righe del sorgente.
//   ESE.cc.compile(sorgente) → { ok, errors, warnings, asm, bytes, hex, lineOf, addrOfLine, size, debug }
'use strict';
(function (G) {
const ESE = G.ESE = G.ESE || {};

function compile(src, opts = {}) {
  const res = { ok: false, errors: [], warnings: [] };
  try {
    const pp = ESE.CcFront.preprocess(src, opts);
    const included = new Set();
    // l'insieme degli header inclusi serve al parser per i messaggi su _delay_ms ecc.
    for (const m of src.matchAll(/#\s*include\s*[<"]([^>"]+)[>"]/g)) included.add(m[1]);
    const prog = ESE.CcParse.parse(pp.tokens, { ...opts, included });
    const g = new ESE.CcGen.Gen(prog, opts).generate();
    const asm = ESE.Asm.assemble(g.asm, { symbols: g.ramSyms });
    const flashMax = ESE.ATMEGA328P.FLASHEND + 1;
    if (asm.size > flashMax) throw new ESE.CcFront.CcError(`Il programma occupa ${asm.size} byte, la Flash ne ha ${flashMax}`, 1);
    const sym = asm.symbols;
    // righe C ↔ indirizzi (in parole)
    const lineOf = new Map(asm.lines), addrOfLine = new Map();
    for (const [pc, line] of asm.lines) if (!addrOfLine.has(line) || addrOfLine.get(line) > pc) addrOfLine.set(line, pc);
    const fnRanges = prog.functions.map(f => ({ name: f.isr !== null ? f.displayName : f.name, label: f.label, start: sym[f.label] >> 1, f }))
      .sort((a, b) => a.start - b.start);
    const ends = [...fnRanges.map(r => r.start), (sym.__data_load_start >> 1)].sort((a, b) => a - b);
    for (const r of fnRanges) r.end = ends.find(x => x > r.start) || r.start + 1;
    const L = g.layout;
    Object.assign(res, {
      ok: true, asm: g.asm, asmLines: asm.asmLines, bytes: asm.bytes, hex: ESE.Hex.emit(asm.bytes), lineOf, addrOfLine,
      warnings: [...pp.warnings, ...prog.warnings],
      size: { text: sym.__data_load_start, data: L.dataEnd - L.dataStart, bss: L.bssEnd - L.dataEnd, flash: asm.size, ram: L.bssEnd - L.dataStart },
      layout: { dataStart: L.dataStart, dataEnd: L.dataEnd, bssEnd: L.bssEnd, ramEnd: ESE.ATMEGA328P.RAMEND },
      symbols: sym,
      debug: {
        globals: prog.globals.filter(x => x.addr !== undefined || x.progmem).map(x => ({ name: x.name, addr: x.progmem ? sym[x.label] : x.addr, size: x.type.size, type: ESE.CcParse.tname(x.type), progmem: !!x.progmem, volatile: !!x.type.volatile, elem: x.type.k === 'arr' ? x.type.of.size : x.type.size, signed: x.type.k === 'int' && !x.type.uns })),
        functions: fnRanges.map(r => ({ name: r.name, label: r.label, start: r.start, end: r.end, frame: r.f.frame, isr: r.f.isr,
          locals: r.f.locals.map(l => ({ name: l.name, off: l.off, size: l.type.size, type: ESE.CcParse.tname(l.type), signed: l.type.k === 'int' && !l.type.uns })),
          params: r.f.params.map(p => ({ name: p.name, off: r.f.frame + 5 + p.poff, size: p.type.size, type: ESE.CcParse.tname(p.type), signed: p.type.k === 'int' && !p.type.uns })),
          usesY: r.f.frame > 0 || r.f.params.length > 0 })),
        stop: sym.__stop_program >> 1, divZero: sym.__div_by_zero !== undefined ? sym.__div_by_zero >> 1 : null, badIrq: sym.__bad_interrupt >> 1,
      },
    });
  } catch (e) {
    if (e instanceof ESE.CcFront.CcError || e instanceof ESE.Asm.AsmError) res.errors.push({ line: e.line || 0, msg: e.message, hint: e.hint, asm: e instanceof ESE.Asm.AsmError });
    else { res.errors.push({ line: 0, msg: 'Errore interno del compilatore: ' + e.message }); res.internal = e; }
  }
  return res;
}

// Carica il risultato in un microcontrollore e collega le diagnosi che dipendono dal programma
function load(mcu, r) {
  mcu.loadImage(r.bytes);
  mcu.cpu.stackLimit = r.layout.bssEnd;
  mcu.program = r;
  return mcu;
}

ESE.cc = { compile, load };
})(typeof globalThis !== 'undefined' ? globalThis : this);
