// Compilatore didattico «ese-cc», parte 3: generazione del codice AVR.
//
// È un compilatore volutamente semplice: niente ottimizzazioni, ogni espressione passa
// per gli stessi registri, così l'assembly si legge accanto al C. avr-gcc -Os produce
// codice più piccolo e veloce: confrontarli è uno degli esercizi.
//
// Convenzione di chiamata di ese-cc (diversa da quella di avr-gcc, documentata in docs/COMPILATORE.md):
//   accumulatore A = r18..r21 (byte 0..3), secondo operando B = r22..r25
//   argomenti sullo stack, da destra a sinistra; li toglie chi chiama
//   valore restituito in A; la funzione chiamata conserva solo Y (r28:r29) e r1 = 0
//   Z (r30:r31) serve per gli indirizzi, X (r26:r27), r16, r17 e r2..r5 sono temporanei
'use strict';
(function (G) {
const ESE = G.ESE = G.ESE || {};
const { CcError } = ESE.CcFront;
const { T } = ESE.CcParse;

const A = [18, 19, 20, 21], B = [22, 23, 24, 25];
const R = n => 'r' + n;
const SREG = 0x3F, SPL = 0x3D, SPH = 0x3E;   // indirizzi I/O (per IN/OUT)

class Gen {
  constructor(prog, opts) {
    this.prog = prog; this.opts = opts; this.out = []; this.n = 0; this.used = new Set();
    this.ramSyms = {};
  }
  emit(s) { this.out.push('    ' + s); }
  lab(l) { this.out.push(l + ':'); }
  newL() { return `.L${++this.n}`; }
  err(m, line, h) { throw new CcError(m, line, h); }

  /* ───────── programma ───────── */
  generate() {
    const P = this.prog, dev = ESE.ATMEGA328P;
    // disposizione della SRAM: .data (con valore iniziale), poi .bss (azzerata), poi lo stack che scende da RAMEND
    let addr = dev.RAMSTART; const data = [], bss = [], prog = [];
    const items = P.globals.filter(g => !g.extern || g.init);
    for (const g of items) if (g.progmem) prog.push(g);
    for (const g of items) if (!g.progmem && g.init) { g.addr = addr; addr += g.type.size; data.push(g); }
    for (const s of P.strings) { s.addr = addr; addr += s.value.length + 1; this.ramSyms[s.label] = s.addr; }
    const dataEnd = addr;
    for (const g of items) if (!g.progmem && !g.init) { g.addr = addr; addr += g.type.size; bss.push(g); }
    const bssEnd = addr;
    for (const g of P.globals) if (!g.progmem && g.addr !== undefined) this.ramSyms[g.label] = g.addr;
    for (const g of P.globals) if (g.extern && !g.init && g.addr === undefined) {
      const def = items.find(x => x.name === g.name);
      if (!def) this.err(`La variabile extern «${g.name}» non è definita da nessuna parte`, g.line);
    }
    if (bssEnd > dev.RAMEND - 64) this.err(`Le variabili globali occupano ${bssEnd - dev.RAMSTART} byte su 2048: non resta spazio per lo stack`, 1);
    const main = P.functions.find(f => f.name === 'main');
    if (!main) this.err('Manca la funzione main', 1, 'Il codice di avvio, dopo aver preparato la memoria, chiama main.');
    for (const f of P.functions) for (const c of f.calls) if (!P.functions.some(x => x.name === c)) this.err(`La funzione «${c}» è dichiarata ma non definita`, f.line);

    // tabella dei vettori: una JMP per vettore (datasheet §12.1, Tabella 12-6)
    this.out.push('; ── tabella dei vettori d\'interrupt (indirizzo 0x0000) ──');
    const isrs = new Map(P.functions.filter(f => f.isr !== null).map(f => [f.isr, f]));
    const bad = isrs.has('default') ? '__vector_default' : '__bad_interrupt';
    for (let v = 0; v < dev.vectorCount; v++) {
      const vn = v === 0 ? 'RESET' : (dev.vectors.find(x => x.num === v) || {}).name;
      this.emit(`jmp ${v === 0 ? '__init' : isrs.has(v) ? '__vector_' + v : bad}`.padEnd(28) + `; ${v} ${vn}`);
    }
    // costanti nella Flash (PROGMEM)
    if (prog.length) {
      this.out.push('; ── costanti nella Flash (PROGMEM) ──');
      for (const g of prog) { this.lab(g.label); this.dataBytes(g); }
      this.emit('.align');
    }
    // codice di avvio
    this.out.push('; ── codice di avvio: prepara lo stack e la memoria, poi chiama main ──');
    this.lab('__init');
    this.emit('clr r1                      ; r1 vale sempre 0');
    this.emit(`out 0x${SREG.toString(16)}, r1                  ; SREG = 0`);
    this.emit(`ldi r28, lo8(${dev.RAMEND})`); this.emit(`ldi r29, hi8(${dev.RAMEND})`);
    this.emit(`out 0x${SPH.toString(16)}, r29                 ; SP = RAMEND`); this.emit(`out 0x${SPL.toString(16)}, r28`);
    if (data.length || P.strings.length) {
      this.out.push('__do_copy_data:              ; copia i valori iniziali dalla Flash alla SRAM');
      this.emit(`ldi r17, hi8(${dataEnd})`); this.emit(`ldi r26, lo8(${dev.RAMSTART})`); this.emit(`ldi r27, hi8(${dev.RAMSTART})`);
      this.emit('ldi r30, lo8(__data_load_start)'); this.emit('ldi r31, hi8(__data_load_start)');
      this.emit('rjmp .Lcopy_test');
      this.lab('.Lcopy_loop'); this.emit('lpm r0, Z+'); this.emit('st X+, r0');
      this.lab('.Lcopy_test'); this.emit(`cpi r26, lo8(${dataEnd})`); this.emit('cpc r27, r17'); this.emit('brne .Lcopy_loop');
    }
    if (bss.length) {
      this.out.push('__do_clear_bss:              ; azzera le variabili senza valore iniziale');
      this.emit(`ldi r18, hi8(${bssEnd})`); this.emit(`ldi r26, lo8(${dataEnd})`); this.emit(`ldi r27, hi8(${dataEnd})`);
      this.emit('rjmp .Lbss_test');
      this.lab('.Lbss_loop'); this.emit('st X+, r1');
      this.lab('.Lbss_test'); this.emit(`cpi r26, lo8(${bssEnd})`); this.emit('cpc r27, r18'); this.emit('brne .Lbss_loop');
    }
    this.emit('call main');
    this.lab('__stop_program'); this.emit('cli                         ; main è finito: il chip resta qui per sempre'); this.emit('rjmp __stop_program');
    this.lab('__bad_interrupt'); this.emit('jmp 0                       ; interrupt abilitato senza ISR: si riparte da capo');

    for (const f of P.functions) this.func(f);
    this.runtime();

    this.out.push('; ── valori iniziali di .data (copiati in SRAM da __do_copy_data) ──');
    this.lab('__data_load_start');
    for (const g of data) this.dataBytes(g);
    for (const s of P.strings) this.emit(`.byte ${[...s.value].map(c => c.charCodeAt(0) & 0xFF).concat(0).join(', ')}`);
    this.emit('.align');
    this.lab('__data_load_end');

    return {
      asm: this.out.join('\n') + '\n',
      layout: { dataStart: dev.RAMSTART, dataEnd, bssEnd, data, bss, prog },
      ramSyms: this.ramSyms,
    };
  }
  dataBytes(g) {
    const b = g.init.bytes.map(x => String(x & 0xFF));
    for (const r of g.init.relocs || []) { b[r.off] = r.pm ? `lo8(pm(${r.label}))` : `lo8(${r.label})`; b[r.off + 1] = r.pm ? `hi8(pm(${r.label}))` : `hi8(${r.label})`; }
    for (let i = 0; i < b.length; i += 16) this.emit(`.byte ${b.slice(i, i + 16).join(', ')}`);
  }

  /* ───────── funzioni ───────── */
  func(f) {
    this.f = f; this.retL = this.newL(); this.breakS = []; this.contS = [];
    const isr = f.isr !== null;
    this.out.push(`; ── ${isr ? f.displayName : f.name} ──`);
    this.lab(f.label);
    const needY = f.frame > 0 || f.params.length > 0;
    const saved = isr ? [0, 1, 2, 3, 4, 5, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 30, 31].concat(needY ? [28, 29] : []) : [];
    if (isr) {
      // L'interrupt può arrivare in qualunque istante: va salvato tutto ciò che si tocca, SREG compreso.
      this.emit('push r0'); this.emit(`in r0, 0x${SREG.toString(16)}`); this.emit('push r0'); this.emit('push r1'); this.emit('clr r1');
      for (const r of saved.slice(2)) this.emit(`push ${R(r)}`);
    } else if (needY) { this.emit('push r28'); this.emit('push r29'); }
    if (needY) {
      this.emit(`in r28, 0x${SPL.toString(16)}`); this.emit(`in r29, 0x${SPH.toString(16)}`);
      if (f.frame > 0) {
        this.emit(`subi r28, lo8(${f.frame})              ; spazio per le variabili locali`); this.emit(`sbci r29, hi8(${f.frame})`);
        this.setSpFromY();
      }
    }
    this.stmt(f.body);
    if (f.name === 'main' && f.type.ret.k === 'int') { this.emit('clr r18'); this.emit('clr r19'); }
    this.lab(this.retL);
    if (needY && f.frame > 0) { this.emit(`subi r28, lo8(${-f.frame})`); this.emit(`sbci r29, hi8(${-f.frame})`); this.setSpFromY(); }
    if (isr) {
      for (const r of saved.slice(2).reverse()) this.emit(`pop ${R(r)}`);
      this.emit('pop r1'); this.emit('pop r0'); this.emit(`out 0x${SREG.toString(16)}, r0`); this.emit('pop r0'); this.emit('reti');
    } else { if (needY) { this.emit('pop r29'); this.emit('pop r28'); } this.emit('ret'); }
  }
  // Aggiorna SP da Y senza che un interrupt veda uno stack pointer a metà (stessa sequenza di avr-gcc):
  // l'istruzione dopo "out SREG" viene eseguita prima di qualunque interrupt.
  setSpFromY() {
    this.emit(`in r0, 0x${SREG.toString(16)}`); this.emit('cli'); this.emit(`out 0x${SPH.toString(16)}, r29`); this.emit(`out 0x${SREG.toString(16)}, r0`); this.emit(`out 0x${SPL.toString(16)}, r28`);
  }
  yOff(sym) { return sym.kind === 'local' ? sym.off : this.f.frame + 5 + sym.poff; }

  /* ───────── istruzioni ───────── */
  stmt(s) {
    if (!s) return;
    if (s.line && s.k !== 'block') this.emit(`.line ${s.line}`);
    switch (s.k) {
      case 'block': for (const x of s.items) this.stmt(x); return;
      case 'empty': return;
      case 'expr': if (!this.ioBitOp(s.e)) this.gen(s.e, A, true); return;
      case 'initbytes': {
        const q0 = this.yOff(s.sym);
        for (let i = 0; i < s.bytes.length; i++) { this.emit(`ldi r18, ${s.bytes[i] & 0xFF}`); this.storeY(q0 + i, [18], 1); }
        return;
      }
      case 'if': {
        const Lelse = this.newL(), Lend = this.newL();
        this.jumpFalse(s.c, Lelse);
        this.stmt(s.a);
        if (s.b) { this.emit(`rjmp ${Lend}`); this.lab(Lelse); this.stmt(s.b); this.lab(Lend); }
        else this.lab(Lelse);
        return;
      }
      case 'while': {
        const Ltop = this.newL(), Lend = this.newL();
        this.lab(Ltop); this.jumpFalse(s.c, Lend);
        this.breakS.push(Lend); this.contS.push(Ltop); this.stmt(s.body); this.breakS.pop(); this.contS.pop();
        this.emit(`rjmp ${Ltop}`); this.lab(Lend); return;
      }
      case 'dowhile': {
        const Ltop = this.newL(), Lc = this.newL(), Lend = this.newL();
        this.lab(Ltop);
        this.breakS.push(Lend); this.contS.push(Lc); this.stmt(s.body); this.breakS.pop(); this.contS.pop();
        this.lab(Lc); this.emit(`.line ${s.line}`); this.jumpTrue(s.c, Ltop); this.lab(Lend); return;
      }
      case 'for': {
        const Ltop = this.newL(), Lc = this.newL(), Lend = this.newL();
        this.stmt(s.init);
        this.lab(Ltop); if (s.c) { this.emit(`.line ${s.line}`); this.jumpFalse(s.c, Lend); }
        this.breakS.push(Lend); this.contS.push(Lc); this.stmt(s.body); this.breakS.pop(); this.contS.pop();
        this.lab(Lc); if (s.step) { this.emit(`.line ${s.line}`); this.gen(s.step, A, true); }
        this.emit(`rjmp ${Ltop}`); this.lab(Lend); return;
      }
      case 'switch': {
        const Lend = this.newL(), w = s.e.type.size;
        s.labels = s.cases.map(() => this.newL()); s.defL = this.newL();
        this.gen(s.e, A);
        for (const c of s.cases) {
          for (let i = 0; i < w; i++) {
            const byte = (c.v >>> (8 * i)) & 0xFF;
            if (i === 0) this.emit(`cpi r18, ${byte}`); else { this.emit(`ldi r16, ${byte}`); this.emit(`cpc ${R(A[i])}, r16`); }
          }
          const skip = this.newL(); this.emit(`brne ${skip}`); this.emit(`rjmp ${s.labels[c.id]}`); this.lab(skip);
        }
        this.emit(`rjmp ${s.def ? s.defL : Lend}`);
        this.swStack = this.swStack || []; this.swStack.push(s);
        this.breakS.push(Lend); this.stmt(s.body); this.breakS.pop();
        this.swStack.pop();
        this.lab(Lend); return;
      }
      case 'case': { const sw = this.swStack[this.swStack.length - 1]; this.lab(sw.labels[s.c.id]); return; }
      case 'default': { const sw = this.swStack[this.swStack.length - 1]; this.lab(sw.defL); return; }
      case 'break': this.emit(`rjmp ${this.breakS[this.breakS.length - 1]}`); return;
      case 'continue': if (!this.contS.length) this.err('continue fuori da un ciclo', s.line); this.emit(`rjmp ${this.contS[this.contS.length - 1]}`); return;
      case 'return': if (s.e) this.gen(s.e, A); this.emit(`rjmp ${this.retL}`); return;
      case 'asm': for (const l of s.text.split('\n')) if (l.trim()) this.emit(l.trim()); return;
    }
    this.err(`Istruzione non gestita (${s.k})`, s.line);
  }

  // PORTB |= _BV(5) → sbi; PORTB &= ~_BV(5) → cbi (solo per i registri I/O 0x20..0x3F, come fa avr-gcc)
  ioBitOp(e) {
    if (e.k !== 'opassign' || (e.op !== '|' && e.op !== '&')) return false;
    const a = this.constAddr(e.l); if (a === null || a < 0x20 || a > 0x3F || e.l.type.size !== 1) return false;
    if (e.r.k !== 'num') return false;
    const m = e.op === '|' ? e.r.v & 0xFF : (~e.r.v) & 0xFF;
    if (m === 0 || (m & (m - 1))) return false;
    this.emit(`${e.op === '|' ? 'sbi' : 'cbi'} 0x${(a - 0x20).toString(16)}, ${Math.log2(m)}`);
    return true;
  }

  /* ───────── salti condizionati ───────── */
  jumpFalse(e, L) { this.cond(e, L, false); }
  jumpTrue(e, L) { this.cond(e, L, true); }
  cond(e, L, when) {
    if (e.k === 'num') { if (!!e.v === when) this.emit(`rjmp ${L}`); return; }
    if (e.k === 'not') return this.cond(e.e, L, !when);
    if (e.k === 'and' || e.k === 'or') {
      // a && b salta a «falso» appena a è falso; a || b salta a «vero» appena a è vero
      if ((e.k === 'and') !== when) { this.cond(e.l, L, when); this.cond(e.r, L, when); }
      else { const Ls = this.newL(); this.cond(e.l, Ls, !when); this.cond(e.r, L, when); this.lab(Ls); }
      return;
    }
    // if (PIND & _BV(PD2)) → sbic/sbis
    if (e.k === 'bin' && e.op === '&') {
      const bt = this.ioBitTest(e);
      if (bt) { this.emit(`${when ? 'sbic' : 'sbis'} 0x${(bt.a - 0x20).toString(16)}, ${bt.bit}`); this.emit(`rjmp ${L}`); return; }
    }
    if (e.k === 'cmp') {
      const w = e.l.type.size, uns = e.ctype.uns || e.ctype.k === 'ptr';
      let op = e.op;
      this.operands(e.l, e.r, w);
      const zeroR = e.r.k === 'num' && e.r.v === 0;
      let x = A, y = zeroR ? null : B;
      if (op === '>' || op === '<=') { [x, y] = [y, x]; op = op === '>' ? '<' : '>='; }
      for (let i = 0; i < w; i++) this.emit(`${i ? 'cpc' : 'cp'} ${x ? R(x[i]) : 'r1'}, ${y ? R(y[i]) : 'r1'}`);
      const br = { '==': 'breq', '!=': 'brne', '<': uns ? 'brlo' : 'brlt', '>=': uns ? 'brsh' : 'brge' }[op];
      const inv = { breq: 'brne', brne: 'breq', brlo: 'brsh', brsh: 'brlo', brlt: 'brge', brge: 'brlt' };
      const Ls = this.newL();
      this.emit(`${when ? inv[br] : br} ${Ls}`); this.emit(`rjmp ${L}`); this.lab(Ls);
      return;
    }
    this.gen(e, A);
    this.testZero(A, e.type.size);
    const Ls = this.newL();
    this.emit(`${when ? 'breq' : 'brne'} ${Ls}`); this.emit(`rjmp ${L}`); this.lab(Ls);
  }
  ioBitTest(e) {
    const tryIt = (x, k) => {
      const v = k.k === 'num' ? k.v & 0xFFFF : null;
      if (v === null || !v || (v & (v - 1)) || v > 0x80) return null;
      let base = x; while (base.k === 'cast') base = base.e;
      const a = this.constAddr(base); if (a === null || a < 0x20 || a > 0x3F || base.type.size !== 1) return null;
      return { a, bit: Math.log2(v) };
    };
    return tryIt(e.l, e.r) || tryIt(e.r, e.l);
  }
  testZero(regs, w) {
    if (w === 1) { this.emit(`tst ${R(regs[0])}`); return; }
    this.emit(`mov r16, ${R(regs[0])}`);
    for (let i = 1; i < w; i++) this.emit(`or r16, ${R(regs[i])}`);
  }

  /* ───────── espressioni ───────── */
  isSimple(e) {
    if (e.k === 'num' || (e.k === 'var' && e.type.k !== 'struct' && e.type.k !== 'arr')) return true;
    if (e.k === 'cast' && e.type.k !== 'void' && !e.type.bool) return this.isSimple(e.e);
    if (e.k === 'deref' && this.constAddr(e) !== null) return true;
    if (e.k === 'fnaddr') return true;
    return false;
  }
  // l in A, r in B (entrambi larghi w)
  operands(l, r, w) {
    if (r.k === 'num' && r.v === 0) { this.gen(l, A); return; }
    if (this.isSimple(r)) { this.gen(l, A); this.gen(r, B); return; }
    if (this.isSimple(l)) { this.gen(r, A); this.mov(B, A, w); this.gen(l, A); return; }
    this.gen(l, A); this.pushR(A, w); this.gen(r, A); this.mov(B, A, w); this.popR(A, w);
  }
  pushR(regs, w) { for (let i = 0; i < w; i++) this.emit(`push ${R(regs[i])}`); }
  popR(regs, w) { for (let i = w - 1; i >= 0; i--) this.emit(`pop ${R(regs[i])}`); }
  mov(dst, src, w) {
    if (w >= 2) this.emit(`movw ${R(dst[0])}, ${R(src[0])}`); else this.emit(`mov ${R(dst[0])}, ${R(src[0])}`);
    if (w === 4) this.emit(`movw ${R(dst[2])}, ${R(src[2])}`);
  }
  ldi(regs, v, w) { for (let i = 0; i < w; i++) { const b = (v >>> (8 * i)) & 0xFF; this.emit(b === 0 && i > 0 && ((v >>> (8 * (i - 1))) & 0xFF) === 0 ? `ldi ${R(regs[i])}, 0` : `ldi ${R(regs[i])}, ${b}`); } }

  // Indirizzo costante dietro a un *(... *)0x25 (i registri di <avr/io.h>), altrimenti null
  constAddr(e) {
    if (e.k !== 'deref') return null;
    let p = e.e; while (p.k === 'cast') p = p.e;
    return p.k === 'num' ? p.v & 0xFFFF : null;
  }

  loadY(q, regs, w) {
    if (q + w - 1 <= 63) { for (let i = 0; i < w; i++) this.emit(`ldd ${R(regs[i])}, Y+${q + i}`); return; }
    this.emit('movw r30, r28'); this.emit(`subi r30, lo8(${-q})`); this.emit(`sbci r31, hi8(${-q})`);
    this.loadZ(regs, w);
  }
  storeY(q, regs, w) {
    if (q + w - 1 <= 63) { for (let i = w - 1; i >= 0; i--) this.emit(`std Y+${q + i}, ${R(regs[i])}`); return; }
    this.emit('movw r30, r28'); this.emit(`subi r30, lo8(${-q})`); this.emit(`sbci r31, hi8(${-q})`);
    this.storeZ(regs, w);
  }
  // Lettura dal byte basso, scrittura dal byte alto: è l'ordine richiesto dai registri a 16 bit
  // con il registro TEMP (datasheet §16.3) e avr-gcc lo usa sempre.
  loadZ(regs, w) { for (let i = 0; i < w; i++) this.emit(i ? `ldd ${R(regs[i])}, Z+${i}` : `ld ${R(regs[0])}, Z`); }
  storeZ(regs, w) { for (let i = w - 1; i >= 0; i--) this.emit(i ? `std Z+${i}, ${R(regs[i])}` : `st Z, ${R(regs[0])}`); }
  loadAbs(a, regs, w) { for (let i = 0; i < w; i++) { const x = a + i; this.emit(x >= 0x20 && x <= 0x5F ? `in ${R(regs[i])}, 0x${(x - 0x20).toString(16)}` : `lds ${R(regs[i])}, 0x${x.toString(16)}`); } }
  storeAbs(a, regs, w) { for (let i = w - 1; i >= 0; i--) { const x = a + i; this.emit(x >= 0x20 && x <= 0x5F ? `out 0x${(x - 0x20).toString(16)}, ${R(regs[i])}` : `sts 0x${x.toString(16)}, ${R(regs[i])}`); } }

  // È un'espressione che si legge e si scrive senza calcolare prima un indirizzo?
  simpleLv(l) { return (l.k === 'var' && (l.sym.kind !== 'global' || true)) || this.constAddr(l) !== null; }
  loadLv(l, regs) {
    const w = l.type.size;
    if (l.k === 'var') {
      if (l.sym.kind === 'global') { for (let i = 0; i < w; i++) this.emit(`lds ${R(regs[i])}, ${l.sym.label}${i ? '+' + i : ''}`); return; }
      this.loadY(this.yOff(l.sym), regs, w); return;
    }
    this.loadAbs(this.constAddr(l), regs, w);
  }
  storeLv(l, regs) {
    const w = l.type.size;
    if (l.k === 'var') {
      if (l.sym.kind === 'global') { for (let i = w - 1; i >= 0; i--) this.emit(`sts ${l.sym.label}${i ? '+' + i : ''}, ${R(regs[i])}`); return; }
      this.storeY(this.yOff(l.sym), regs, w); return;
    }
    this.storeAbs(this.constAddr(l), regs, w);
  }

  // Calcola l'indirizzo di un lvalue in A (r18:r19)
  genAddr(e) {
    switch (e.k) {
      case 'var':
        if (e.sym.kind === 'global') { this.emit(`ldi r18, lo8(${e.sym.label})`); this.emit(`ldi r19, hi8(${e.sym.label})`); return; }
        { const q = this.yOff(e.sym); this.emit('movw r18, r28'); this.emit(`subi r18, lo8(${-q})`); this.emit(`sbci r19, hi8(${-q})`); return; }
      case 'str': this.emit(`ldi r18, lo8(${e.label})`); this.emit(`ldi r19, hi8(${e.label})`); return;
      case 'deref': this.gen(e.e, A); return;
    }
    this.err('Indirizzo di un\'espressione non supportata', e.line);
  }

  gen(e, dst = A, discard = false) {
    const w = e.type ? e.type.size : 0;
    switch (e.k) {
      case 'num': this.ldi(dst, e.v, w); return;
      case 'var':
        if (e.type.k === 'struct') this.err('Una struct intera non sta in un registro: usa i suoi campi o un puntatore', e.line);
        if (e.sym.kind === 'global' && e.sym.progmem) this.warn(e.line, `«${e.sym.name}» sta nella Flash (PROGMEM) ma viene letta come se fosse in SRAM: si legge un indirizzo sbagliato.`, 'Per leggere dalla Flash serve pgm_read_byte(&' + e.sym.name + '[i]), che usa l\'istruzione LPM.');
        this.loadLv(e, dst); return;
      case 'fnaddr': this.emit(`ldi ${R(dst[0])}, lo8(pm(${e.name}))`); this.emit(`ldi ${R(dst[1])}, hi8(pm(${e.name}))`); return;
      case 'str': this.genAddr(e); return;
      case 'addr':
        if (e.e.k === 'var' || e.e.k === 'str') { this.genAddr(e.e); if (dst !== A) this.mov(dst, A, 2); return; }
        if (e.e.k === 'deref') { this.gen(e.e.e, dst); return; }
        this.err('& su questa espressione non è supportato', e.line);
        return;
      case 'deref': {
        if (e.type.k === 'struct') this.err('Una struct intera non sta in un registro: usa i suoi campi', e.line);
        const ca = this.constAddr(e);
        if (ca !== null) { this.loadAbs(ca, dst, w); return; }
        if (e.progmem || (e.e.k === 'padd' && e.e.p.progmem)) this.warn(e.line, 'Si legge una tabella PROGMEM con un normale accesso alla SRAM: il valore letto è sbagliato.', 'Usa pgm_read_byte(&tabella[i]).');
        this.gen(e.e, A); this.emit('movw r30, r18'); this.loadZ(dst, w); return;
      }
      case 'offset': this.gen(e.e, A); if (e.off) { this.emit(`subi r18, lo8(${-e.off})`); this.emit(`sbci r19, hi8(${-e.off})`); } return;
      case 'padd': {
        // p ± i*scala
        if (e.i.k === 'num') { this.gen(e.p, A); const k = (e.sub ? -1 : 1) * e.i.v * e.scale; if (k) { this.emit(`subi r18, lo8(${-k})`); this.emit(`sbci r19, hi8(${-k})`); } return; }
        if (this.isSimple(e.p)) { this.gen(e.i, A); this.scale(e.scale); this.gen(e.p, B); }
        else { this.gen(e.p, A); this.pushR(A, 2); this.gen(e.i, A); this.scale(e.scale); this.mov(B, A, 2); this.popR(A, 2); this.emit('movw r16, r22'); this.emit('movw r22, r18'); this.emit('movw r18, r16'); }
        // ora A = i scalato, B = p
        if (e.sub) { this.emit('sub r22, r18'); this.emit('sbc r23, r19'); this.emit('movw r18, r22'); }
        else { this.emit('add r18, r22'); this.emit('adc r19, r23'); }
        return;
      }
      case 'pdiff': {
        this.operands(e.l, e.r, 2); this.emit('sub r18, r22'); this.emit('sbc r19, r23');
        if (e.scale > 1) { if (e.scale & (e.scale - 1)) { this.ldi(B, e.scale, 2); this.call('__divmodhi4'); } else for (let s = e.scale; s > 1; s >>= 1) { this.emit('asr r19'); this.emit('ror r18'); } }
        return;
      }
      case 'cast': {
        if (e.type.k === 'void') { this.gen(e.e, A, true); return; }
        const from = e.e.type;
        this.gen(e.e, dst);
        if (e.type.bool) { this.toBool(dst, from.size); return; }
        this.extend(dst, from.size, w, from.k === 'int' && !from.uns);
        return;
      }
      case 'bin': return this.genBin(e, dst);
      case 'neg': this.gen(e.e, A); for (let i = 0; i < w; i++) this.emit(`com ${R(A[i])}`); this.emit(`subi r18, 0xFF`); for (let i = 1; i < w; i++) this.emit(`sbci ${R(A[i])}, 0xFF`); return;
      case 'com': this.gen(e.e, A); for (let i = 0; i < w; i++) this.emit(`com ${R(A[i])}`); return;
      case 'cmp': case 'and': case 'or': case 'not': {
        const Lf = this.newL(), Le = this.newL();
        this.jumpFalse(e, Lf); this.emit('ldi r18, 1'); this.emit(`rjmp ${Le}`); this.lab(Lf); this.emit('ldi r18, 0'); this.lab(Le); this.emit('clr r19');
        return;
      }
      case 'cond': {
        const Lb = this.newL(), Le = this.newL();
        this.jumpFalse(e.c, Lb); this.gen(e.a, A); this.emit(`rjmp ${Le}`); this.lab(Lb); this.gen(e.b, A); this.lab(Le); return;
      }
      case 'comma': this.gen(e.l, A, true); this.gen(e.r, A, discard); return;
      case 'assign': return this.genAssign(e);
      case 'opassign': return this.genOpAssign(e);
      case 'incdec': return this.genIncDec(e, discard);
      case 'call': return this.genCall(e);
      case 'builtin': return this.genBuiltin(e);
    }
    this.err(`Espressione non gestita (${e.k})`, e.line);
  }
  warn(line, msg, hint) { if (!this.prog.warnings.some(x => x.line === line && x.msg === msg)) this.prog.warnings.push({ line, msg, hint }); }
  toBool(regs, w) {
    this.testZero(regs, w);   // Z = 1 se tutti zero
    this.emit(`ldi ${R(regs[0])}, 0`); const L = this.newL(); this.emit(`breq ${L}`); this.emit(`ldi ${R(regs[0])}, 1`); this.lab(L);
  }
  extend(regs, from, to, signed) {
    if (to <= from) return;
    if (signed) {
      this.emit(`mov ${R(regs[from])}, ${R(regs[from - 1])}`); this.emit(`lsl ${R(regs[from])}`); this.emit(`sbc ${R(regs[from])}, ${R(regs[from])}`);
      for (let i = from + 1; i < to; i++) this.emit(`mov ${R(regs[i])}, ${R(regs[from])}`);
    } else for (let i = from; i < to; i++) this.emit(`ldi ${R(regs[i])}, 0`);
  }
  scale(s) {  // A(16 bit) *= s
    if (s === 1) return;
    if (!(s & (s - 1))) { for (let k = s; k > 1; k >>= 1) { this.emit('lsl r18'); this.emit('rol r19'); } return; }
    this.ldi(B, s, 2); this.mul16();
  }
  mul16() {  // A = A * B (16 bit, solo la parte bassa del prodotto)
    this.emit('mul r18, r22'); this.emit('movw r26, r0'); this.emit('mul r18, r23'); this.emit('add r27, r0');
    this.emit('mul r19, r22'); this.emit('add r27, r0'); this.emit('clr r1'); this.emit('movw r18, r26');
  }
  call(name) { this.used.add(name); this.emit(`call ${name}`); }

  genBin(e, dst) {
    const w = e.type.size, op = e.op, uns = e.type.uns;
    if (dst !== A) this.err('interno: genBin solo in A', e.line);
    const k = e.r.k === 'num' ? e.r.v : null;
    if (k !== null && ['+', '-', '&', '|', '^', '<<', '>>'].includes(op)) {
      this.gen(e.l, A);
      const byte = (v, i) => (v >>> (8 * i)) & 0xFF;
      switch (op) {
        case '+': case '-': { const v = op === '+' ? -k : k; if (!v) return; this.emit(`subi r18, ${byte(v, 0)}`); for (let i = 1; i < w; i++) this.emit(`sbci ${R(A[i])}, ${byte(v, i)}`); return; }
        case '&': for (let i = 0; i < w; i++) { const b = byte(k, i); if (b === 0) this.emit(`ldi ${R(A[i])}, 0`); else if (b !== 0xFF) this.emit(`andi ${R(A[i])}, ${b}`); } return;
        case '|': for (let i = 0; i < w; i++) { const b = byte(k, i); if (b) this.emit(`ori ${R(A[i])}, ${b}`); } return;
        case '^': for (let i = 0; i < w; i++) { const b = byte(k, i); if (b) { this.emit(`ldi r16, ${b}`); this.emit(`eor ${R(A[i])}, r16`); } } return;
        case '<<': case '>>': return this.shiftConst(op, k, w, uns);
      }
    }
    this.operands(e.l, e.r, w);
    switch (op) {
      case '+': this.emit('add r18, r22'); for (let i = 1; i < w; i++) this.emit(`adc ${R(A[i])}, ${R(B[i])}`); return;
      case '-': this.emit('sub r18, r22'); for (let i = 1; i < w; i++) this.emit(`sbc ${R(A[i])}, ${R(B[i])}`); return;
      case '&': case '|': case '^': { const m = { '&': 'and', '|': 'or', '^': 'eor' }[op]; for (let i = 0; i < w; i++) this.emit(`${m} ${R(A[i])}, ${R(B[i])}`); return; }
      case '*': if (w === 2) this.mul16(); else this.call('__mulsi3'); return;
      case '/': case '%': {
        const fn = w === 2 ? (uns ? '__udivmodhi4' : '__divmodhi4') : (uns ? '__udivmodsi4' : '__divmodsi4');
        this.call(fn);
        if (op === '%') { if (w === 2) this.emit('movw r18, r26'); else { this.emit('movw r18, r2'); this.emit('movw r20, r4'); } }
        return;
      }
      case '<<': case '>>': {
        const Ll = this.newL(), Ld = this.newL();
        this.emit('mov r16, r22');
        this.lab(Ll); this.emit('dec r16'); this.emit(`brmi ${Ld}`);
        this.shiftOnce(op, w, uns); this.emit(`rjmp ${Ll}`); this.lab(Ld);
        return;
      }
    }
    this.err(`Operatore ${op} non gestito`, e.line);
  }
  shiftOnce(op, w, uns) {
    if (op === '<<') { this.emit('lsl r18'); for (let i = 1; i < w; i++) this.emit(`rol ${R(A[i])}`); }
    else { this.emit(`${uns ? 'lsr' : 'asr'} ${R(A[w - 1])}`); for (let i = w - 2; i >= 0; i--) this.emit(`ror ${R(A[i])}`); }
  }
  shiftConst(op, k, w, uns) {
    if (k <= 0) return;
    if (k >= w * 8) { if (op === '<<' || uns) { for (let i = 0; i < w; i++) this.emit(`ldi ${R(A[i])}, 0`); return; } }
    let n = Math.min(k, w * 8 - 1);
    // spostamenti di 8 bit alla volta spostando interi byte
    while (n >= 8) {
      if (op === '<<') { for (let i = w - 1; i > 0; i--) this.emit(`mov ${R(A[i])}, ${R(A[i - 1])}`); this.emit('ldi r18, 0'); }
      else {
        for (let i = 0; i < w - 1; i++) this.emit(`mov ${R(A[i])}, ${R(A[i + 1])}`);
        if (uns) this.emit(`ldi ${R(A[w - 1])}, 0`); else { this.emit(`lsl ${R(A[w - 1])}`); this.emit(`sbc ${R(A[w - 1])}, ${R(A[w - 1])}`); }
      }
      n -= 8;
    }
    for (let i = 0; i < n; i++) this.shiftOnce(op, w, uns);
  }

  genAssign(e) {
    const l = e.l, w = l.type.size;
    if (l.type.k === 'struct') {
      this.genAddr(l); this.pushR(A, 2); this.genAddr(e.r); this.emit('movw r26, r18'); this.popR([30, 31], 2);
      const L = this.newL(); this.emit(`ldi r16, ${w}`); this.lab(L); this.emit('ld r0, X+'); this.emit('st Z+, r0'); this.emit('dec r16'); this.emit(`brne ${L}`);
      return;
    }
    if (this.simpleLv(l)) { this.gen(e.r, A); this.storeLv(l, A); return; }
    // indirizzo calcolato: prima l'indirizzo (sullo stack), poi il valore
    this.genAddr(l); this.pushR(A, 2); this.gen(e.r, A); this.popR([30, 31], 2); this.storeZ(A, w);
  }
  genOpAssign(e) {
    const l = e.l, lw = l.type.size, pt = e.pt, w = pt.size;
    const lsigned = l.type.k === 'int' && !l.type.uns;
    const apply = () => {
      if (e.scale) { // puntatore += intero
        if (e.r.k === 'num') { const k = (e.op === '-' ? -1 : 1) * e.r.v * e.scale; this.emit(`subi r18, lo8(${-k})`); this.emit(`sbci r19, hi8(${-k})`); return; }
        this.pushR(A, 2); this.gen(e.r, A); this.scale(e.scale); this.mov(B, A, 2); this.popR(A, 2);
        if (e.op === '-') { this.emit('sub r18, r22'); this.emit('sbc r19, r23'); } else { this.emit('add r18, r22'); this.emit('adc r19, r23'); }
        return;
      }
      this.extend(A, lw, w, lsigned);
      const fake = { k: 'bin', op: e.op, l: { k: '__inA', type: pt }, r: e.r, type: pt, line: e.line };
      this.binInA(fake);
    };
    if (this.simpleLv(l)) { this.loadLv(l, A); apply(); this.storeLv(l, A); return; }
    this.genAddr(l); this.pushR(A, 2);
    this.emit('movw r30, r18'); this.loadZ(A, lw); apply();
    this.popR([30, 31], 2); this.storeZ(A, lw);
  }
  // l è già in A: calcola A op r
  binInA(e) {
    const w = e.type.size, op = e.op, k = e.r.k === 'num' ? e.r.v : null;
    if (k !== null && ['+', '-', '&', '|', '^', '<<', '>>'].includes(op)) {
      const save = this.gen; this.gen = (x, d) => { if (x.k === '__inA') return; return save.call(this, x, d); };
      try { this.genBin(e, A); } finally { this.gen = save; }
      return;
    }
    if (this.isSimple(e.r)) this.gen(e.r, B);
    else { this.pushR(A, w); this.gen(e.r, A); this.mov(B, A, w); this.popR(A, w); }
    const save = this.operands; this.operands = () => {};
    try { this.genBin(e, A); } finally { this.operands = save; }
  }
  genIncDec(e, discard) {
    const l = e.l, w = l.type.size, d = e.delta;
    const bump = () => { const v = -d; this.emit(`subi r18, ${v & 0xFF}`); for (let i = 1; i < w; i++) this.emit(`sbci ${R(A[i])}, ${(v >>> (8 * i)) & 0xFF}`); };
    const simple = this.simpleLv(l);
    if (!simple) { this.genAddr(l); this.emit('movw r30, r18'); }
    if (simple) this.loadLv(l, A); else this.loadZ(A, w);
    const keep = !e.pre && !discard;
    if (keep) this.mov(B, A, w);
    bump();
    if (simple) this.storeLv(l, A); else this.storeZ(A, w);
    if (keep) this.mov(A, B, w);
  }
  genCall(e) {
    let bytes = 0;
    for (let i = e.args.length - 1; i >= 0; i--) {
      const a = e.args[i], w = a.type.size;
      this.gen(a, A);
      for (let b = w - 1; b >= 0; b--) this.emit(`push ${R(A[b])}`);
      bytes += w;
    }
    if (typeof e.target === 'string') this.emit(`call ${e.target}`);
    else { this.gen(e.target, A); this.emit('movw r30, r18'); this.emit('icall'); }
    if (bytes) {
      if (bytes <= 6) for (let i = 0; i < bytes; i++) this.emit('pop r0');
      else {
        if (bytes > 63) this.err('Troppi byte di argomenti in una chiamata', e.line);
        this.emit(`in r30, 0x${SPL.toString(16)}`); this.emit(`in r31, 0x${SPH.toString(16)}`); this.emit(`adiw r30, ${bytes}`);
        this.emit(`in r0, 0x${SREG.toString(16)}`); this.emit('cli'); this.emit(`out 0x${SPH.toString(16)}, r31`); this.emit(`out 0x${SREG.toString(16)}, r0`); this.emit(`out 0x${SPL.toString(16)}, r30`);
      }
    }
  }
  genBuiltin(e) {
    switch (e.name) {
      case '__builtin_sei': this.emit('sei'); return;
      case '__builtin_cli': this.emit('cli'); return;
      case '__builtin_wdr': this.emit('wdr'); return;
      case '__builtin_sleep': this.emit('sleep'); return;
      case '__builtin_reti': this.emit('reti'); return;
      case '__builtin_lpm8': this.gen(e.args[0], A); this.emit('movw r30, r18'); this.emit('lpm r18, Z'); return;
      case '__builtin_lpm16': this.gen(e.args[0], A); this.emit('movw r30, r18'); this.emit('lpm r18, Z+'); this.emit('lpm r19, Z'); return;
      case '_delay_ms': case '_delay_us': return this.delay(e.cycles);
      case 'wdt_enable': {
        // stessa sequenza temporizzata di avr-libc: WDCE|WDE, poi entro 4 cicli il valore definitivo
        const v = e.value, wdp = (v & 7) | ((v & 8) << 2);
        this.emit(`ldi r16, ${0x18}`); this.emit(`ldi r17, ${0x08 | wdp}`); this.emit(`in r0, 0x${SREG.toString(16)}`); this.emit('cli'); this.emit('wdr');
        this.emit('sts 0x60, r16'); this.emit('sts 0x60, r17'); this.emit(`out 0x${SREG.toString(16)}, r0`); return;
      }
      case 'wdt_disable': {
        this.emit(`in r0, 0x${SREG.toString(16)}`); this.emit('cli'); this.emit('wdr');
        this.emit('in r16, 0x34'); this.emit('andi r16, 0xF7'); this.emit('out 0x34, r16');      // MCUSR.WDRF = 0
        this.emit('ldi r16, 0x18'); this.emit('sts 0x60, r16'); this.emit('sts 0x60, r1'); this.emit(`out 0x${SREG.toString(16)}, r0`); return;
      }
    }
    this.err(`Funzione interna non gestita ${e.name}`, e.line);
  }
  // Attesa di esattamente n cicli: ciclo con contatore a 24 bit (5 cicli per giro, 4 l'ultimo) + riempitivo
  delay(n) {
    this.emit(`; attesa di ${n} cicli`);
    if (n >= 9) {
      const k = Math.min(Math.floor((n - 3 + 1) / 5), 0xFFFFFF); // 3 ldi + 5k - 1
      const used = 3 + 5 * k - 1;
      if (k > 0 && used <= n) {
        const L = this.newL();
        this.emit(`ldi r16, ${k & 0xFF}`); this.emit(`ldi r17, ${(k >> 8) & 0xFF}`); this.emit(`ldi r26, ${(k >> 16) & 0xFF}`);
        this.lab(L); this.emit('subi r16, 1'); this.emit('sbci r17, 0'); this.emit('sbci r26, 0'); this.emit(`brne ${L}`);
        n -= used;
        if (k === 0xFFFFFF && n > 0) return this.delay(n);
      }
    }
    while (n >= 2) { const L = this.newL(); this.emit(`rjmp ${L}                  ; 2 cicli, non fa nulla`); this.lab(L); n -= 2; }
    if (n) this.emit('nop');
  }

  /* ───────── libreria di supporto (scritta per questo corso) ───────── */
  runtime() {
    const u = this.used;
    if (u.has('__divmodhi4')) u.add('__udivmodhi4');
    if (u.has('__divmodsi4')) u.add('__udivmodsi4');
    if (u.size) this.out.push('; ── libreria di supporto: moltiplicazione e divisione ──');
    const lines = [];
    const L = s => lines.push(s.includes(':') && !s.startsWith(' ') ? s : '    ' + s);
    if (u.has('__udivmodhi4') || u.has('__udivmodsi4') || u.has('__divmodhi4') || u.has('__divmodsi4')) {
      L('__div_by_zero:'); L('break                       ; divisione per zero: ese-cc ferma il programma (avr-gcc restituirebbe un valore senza senso)');
    }
    if (u.has('__udivmodhi4')) {
      // divisione con resto a 16 bit, «a scuola»: un bit di quoziente per giro
      L('__udivmodhi4:                ; A / B -> quoziente in r18:r19, resto in r26:r27');
      L('cp r22, r1'); L('cpc r23, r1'); L('breq __div_by_zero');
      L('clr r26'); L('clr r27'); L('ldi r16, 16');
      L('.Ludiv16_loop:'); L('lsl r18'); L('rol r19'); L('rol r26'); L('rol r27');
      L('cp r26, r22'); L('cpc r27, r23'); L('brlo .Ludiv16_skip'); L('sub r26, r22'); L('sbc r27, r23'); L('ori r18, 1');
      L('.Ludiv16_skip:'); L('dec r16'); L('brne .Ludiv16_loop'); L('ret');
    }
    if (u.has('__divmodhi4')) {
      L('__divmodhi4:                 ; con segno: si dividono i valori assoluti e poi si sistemano i segni');
      L('clr r17'); L('sbrs r19, 7'); L('rjmp .Ldiv16_a'); L('ldi r17, 3'); L('com r19'); L('neg r18'); L('sbci r19, 0xFF');
      L('.Ldiv16_a:'); L('sbrs r23, 7'); L('rjmp .Ldiv16_b'); L('ldi r16, 1'); L('eor r17, r16'); L('com r23'); L('neg r22'); L('sbci r23, 0xFF');
      L('.Ldiv16_b:'); L('push r17'); L('call __udivmodhi4'); L('pop r17');
      L('sbrs r17, 0'); L('rjmp .Ldiv16_c'); L('com r19'); L('neg r18'); L('sbci r19, 0xFF');
      L('.Ldiv16_c:'); L('sbrs r17, 1'); L('ret'); L('com r27'); L('neg r26'); L('sbci r27, 0xFF'); L('ret');
    }
    if (u.has('__udivmodsi4')) {
      L('__udivmodsi4:                ; A / B a 32 bit -> quoziente in A, resto in r2..r5');
      L('mov r16, r22'); L('or r16, r23'); L('or r16, r24'); L('or r16, r25'); L('breq __div_by_zero');
      L('clr r2'); L('clr r3'); L('clr r4'); L('clr r5'); L('ldi r16, 32');
      L('.Ludiv32_loop:'); L('lsl r18'); L('rol r19'); L('rol r20'); L('rol r21'); L('rol r2'); L('rol r3'); L('rol r4'); L('rol r5');
      L('cp r2, r22'); L('cpc r3, r23'); L('cpc r4, r24'); L('cpc r5, r25'); L('brlo .Ludiv32_skip');
      L('sub r2, r22'); L('sbc r3, r23'); L('sbc r4, r24'); L('sbc r5, r25'); L('ori r18, 1');
      L('.Ludiv32_skip:'); L('dec r16'); L('brne .Ludiv32_loop'); L('ret');
    }
    if (u.has('__divmodsi4')) {
      const neg = (a, b, c, d) => { L(`com ${d}`); L(`com ${c}`); L(`com ${b}`); L(`neg ${a}`); L(`sbci ${b}, 0xFF`); L(`sbci ${c}, 0xFF`); L(`sbci ${d}, 0xFF`); };
      L('__divmodsi4:');
      L('clr r17'); L('sbrs r21, 7'); L('rjmp .Ldiv32_a'); L('ldi r17, 3'); neg('r18', 'r19', 'r20', 'r21');
      L('.Ldiv32_a:'); L('sbrs r25, 7'); L('rjmp .Ldiv32_b'); L('ldi r16, 1'); L('eor r17, r16'); neg('r22', 'r23', 'r24', 'r25');
      L('.Ldiv32_b:'); L('push r17'); L('call __udivmodsi4'); L('pop r17');
      L('sbrs r17, 0'); L('rjmp .Ldiv32_c'); neg('r18', 'r19', 'r20', 'r21');
      L('.Ldiv32_c:'); L('sbrs r17, 1'); L('ret');
      // r2..r5 non accettano sbci: si nega il resto passando da A
      L('push r18'); L('push r19'); L('push r20'); L('push r21');
      L('movw r18, r2'); L('movw r20, r4'); neg('r18', 'r19', 'r20', 'r21'); L('movw r2, r18'); L('movw r4, r20');
      L('pop r21'); L('pop r20'); L('pop r19'); L('pop r18'); L('ret');
    }
    if (u.has('__mulsi3')) {
      // prodotto a 32 bit: somma dei prodotti parziali a_i * b_j spostati di 8(i+j) bit, con l'istruzione MUL
      L('__mulsi3:                    ; A * B -> A (32 bit)');
      L('clr r2'); L('clr r3'); L('clr r4'); L('clr r5'); L('clr r17');
      for (let i = 0; i < 4; i++) for (let j = 0; i + j < 4; j++) {
        const k = i + j;
        L(`mul ${R(A[i])}, ${R(B[j])}`);
        L(`add ${R(2 + k)}, r0`);
        if (k + 1 <= 3) L(`adc ${R(3 + k)}, r1`);
        for (let m = k + 2; m <= 3; m++) L(`adc ${R(2 + m)}, r17`);
      }
      L('clr r1'); L('movw r18, r2'); L('movw r20, r4'); L('ret');
    }
    this.out.push(...lines);
  }
}

ESE.CcGen = { Gen };
})(typeof globalThis !== 'undefined' ? globalThis : this);
