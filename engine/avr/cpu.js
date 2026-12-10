// Core AVR (famiglia AVRe+, come l'ATmega328P).
// Esegue codice macchina vero: lo stesso file .hex prodotto da avr-gcc o dal compilatore didattico.
// Fonti: AVR Instruction Set Manual (Microchip DS40002198), datasheet ATmega328P (DS40002061),
// conteggi dei cicli confrontati con simavr (sim_core.c).
//
// Mappa dello spazio dati (datasheet, "SRAM Data Memory"):
//   0x000-0x01F  registri r0..r31
//   0x020-0x05F  64 registri I/O (raggiungibili anche con IN/OUT all'indirizzo -0x20)
//   0x060-0x0FF  160 registri I/O estesi (solo LD/ST/LDS/STS)
//   0x100-0x8FF  2048 byte di SRAM
'use strict';
(function (G) {
const ESE = G.ESE = G.ESE || {};

const C = 0, Z = 1, N = 2, V = 3, S = 4, H = 5, T = 6, I = 7;
const SINGLE_BIT = new Set([0x23, 0x26, 0x29, 0x35, 0x36, 0x37, 0x3B, 0x3C]);   // PINB/C/D, TIFR0/1/2, PCIFR, EIFR
const SREG = 0x5F, SPL = 0x5D, SPH = 0x5E;

class AvrCpu {
  constructor(opts = {}) {
    this.flashWords = (opts.flashBytes || 32768) >> 1;
    this.ramEnd = opts.ramEnd || 0x8FF;
    this.flash = new Uint16Array(this.flashWords);
    this.data = new Uint8Array(this.ramEnd + 1);
    this.readHooks = new Array(0x100).fill(null);   // lettura di un registro I/O
    this.writeHooks = new Array(0x100).fill(null);  // scrittura di un registro I/O
    this.dec = new Array(this.flashWords);          // istruzioni già decodificate
    this.irqSources = [];                           // [{ vec, pending(), ack() }] in ordine di priorità
    this.peripherals = [];
    this.listeners = { irq: [], reti: [], diag: [], halt: [] };
    this.reset('power-on');
  }

  on(ev, f) { this.listeners[ev].push(f); return this; }
  emit(ev, x) { for (const f of this.listeners[ev]) f(x); }
  diag(kind, msg, extra) {
    const d = { kind, msg, pc: this.pc, cycle: this.cycles, ...extra };
    this.diagnostics.push(d);
    this.emit('diag', d);
  }

  reset(cause) {
    // La SRAM non viene azzerata da un reset (datasheet): solo i registri I/O tornano ai valori iniziali.
    if (cause === 'power-on') { this.data.fill(0); this.cycles = 0; this.diagnostics = []; }
    else this.data.fill(0, 0x20, 0x100);
    this.pc = 0;
    this.halted = false; this.sleeping = false;
    this.irqDelay = 0; this.irqCheck = true;
    this.minSp = this.ramEnd;
    this.depth = 0;           // annidamento degli interrupt in corso (per la timeline)
    this.lastReset = cause;
    for (const p of this.peripherals) p.reset && p.reset(cause);
    // Lo stack pointer parte da RAMEND sul 328P (datasheet: valore iniziale di SP).
    this.data[SPL] = this.ramEnd & 0xFF; this.data[SPH] = this.ramEnd >> 8;
  }

  loadProgram(words, byteOffset = 0) {
    this.flash.fill(0xFFFF);
    for (let i = 0; i < words.length && i + (byteOffset >> 1) < this.flashWords; i++) this.flash[i + (byteOffset >> 1)] = words[i];
    this.dec.fill(undefined);
  }
  loadBytes(bytes) {  // immagine binaria little-endian
    const w = new Uint16Array(Math.ceil(bytes.length / 2));
    for (let i = 0; i < bytes.length; i++) w[i >> 1] |= bytes[i] << ((i & 1) * 8);
    this.loadProgram(w);
  }

  get sp() { return this.data[SPL] | (this.data[SPH] << 8); }
  set sp(v) { this.data[SPL] = v & 0xFF; this.data[SPH] = (v >> 8) & 0xFF; }
  get sreg() { return this.data[SREG]; }

  /* ── accesso allo spazio dati, con i registri delle periferiche ── */
  read(a) {
    if (a >= 0x20 && a < 0x100) { const h = this.readHooks[a]; return h ? h(a) & 0xFF : this.data[a]; }
    if (a > this.ramEnd) { this.diag('memoria', `Lettura all'indirizzo 0x${a.toString(16)}, oltre la fine della SRAM (0x${this.ramEnd.toString(16)}).`); return 0; }
    return this.data[a];
  }
  write(a, v) {
    v &= 0xFF;
    if (a >= 0x20 && a < 0x100) {
      const h = this.writeHooks[a];
      if (h) h(v, a); else this.data[a] = v;
      if (a === SREG && (v & 0x80)) this.irqCheck = true;
      if (a === SPL || a === SPH) this.trackSp();
      return;
    }
    if (a > this.ramEnd) { this.diag('memoria', `Scrittura all'indirizzo 0x${a.toString(16)}, oltre la fine della SRAM: il dato va perso.`); return; }
    this.data[a] = v;
  }
  trackSp() { const s = this.sp; if (s < this.minSp) this.minSp = s; if (this.stackLimit && s < this.stackLimit && !this.stackWarned) { this.stackWarned = true; this.diag('stack', `Lo stack è sceso a 0x${s.toString(16)}, dentro le variabili globali (che finiscono a 0x${(this.stackLimit - 1).toString(16)}): collisione stack/dati.`); } }
  push(v) { const s = this.sp; this.data[s] = v; this.sp = s - 1; this.trackSp(); }
  pop() { const s = this.sp + 1; this.sp = s; return this.data[s]; }
  pushPc(pc) { this.push(pc & 0xFF); this.push((pc >> 8) & 0xFF); }  // come la CPU vera: prima il byte basso
  popPc() { const h = this.pop(); const l = this.pop(); return (h << 8) | l; }

  /* ── esecuzione ── */
  step() {
    if (this.halted) return 0;
    // Tenuto in reset (per esempio dal brown-out): la CPU non esegue, ma il tempo e il mondo esterno vanno avanti.
    if (this.resetHold) { this.cycles += 16; if (this.onHold) this.onHold(16, this.cycles); return 16; }
    // Gli interrupt vengono serviti tra un'istruzione e l'altra. Dopo SEI e RETI viene sempre
    // eseguita almeno un'altra istruzione (datasheet, "Reset and Interrupt Handling").
    if (this.irqCheck && (this.data[SREG] & 0x80)) {
      if (this.irqDelay) this.irqDelay--;
      else if (this.serviceIrq()) return 4;
    }
    if (this.sleeping) { this.tick(1); return 1; }
    if (this.pc >= this.flashWords) this.pc &= this.flashWords - 1;   // il PC a 14 bit del 328P si riavvolge
    let f = this.dec[this.pc];
    if (f === undefined) f = this.dec[this.pc] = this.decode(this.pc);
    const pc0 = this.pc;
    const n = f(this);
    if (this.breakAt && this.breakAt.has(this.pc) && this.pc !== pc0) this.hitBreak = true;
    this.tick(n);
    return n;
  }
  tick(n) {
    this.cycles += n;
    const ps = this.peripherals;
    for (let i = 0; i < ps.length; i++) ps[i].tick(n, this.cycles);
  }
  serviceIrq() {
    for (const s of this.irqSources) {
      if (s.pending()) {
        if (s.ack) s.ack();
        this.sleeping = false;
        this.pushPc(this.pc);
        this.data[SREG] &= 0x7F;
        const from = this.pc;
        this.pc = s.vec * 2;     // ogni vettore occupa 2 parole (una JMP)
        this.depth++;
        this.tick(4);            // risposta minima: 4 cicli (datasheet)
        this.emit('irq', { vec: s.vec, name: s.name, cycle: this.cycles, from });
        return true;
      }
    }
    this.irqCheck = false;
    return false;
  }
  run(maxCycles, stopFn) {
    const end = this.cycles + maxCycles;
    this.hitBreak = false;
    while (this.cycles < end && !this.halted) {
      this.step();
      if (this.hitBreak || (stopFn && stopFn(this))) break;
    }
  }
  halt(reason) { this.halted = true; this.haltReason = reason; this.emit('halt', reason); }

  /* ── flag ── */
  setFlags(mask, vals) { this.data[SREG] = (this.data[SREG] & ~mask) | (vals & mask); }

  /* ── decodifica ── */
  isTwoWord(pc) {
    const o = this.flash[pc];
    return (o & 0xFE0E) === 0x940C || (o & 0xFE0E) === 0x940E || (o & 0xFE0F) === 0x9000 || (o & 0xFE0F) === 0x9200;
  }
  decode(pc) {
    const op = this.flash[pc];
    const d5 = (op >> 4) & 0x1F, r5 = (op & 0x0F) | ((op >> 5) & 0x10);
    const d4 = 16 + ((op >> 4) & 0x0F), K8 = ((op >> 4) & 0xF0) | (op & 0x0F);
    // Salta l'istruzione successiva: 2 cicli, o 3 se è lunga due parole (JMP, CALL, LDS, STS).
    const skipNext = (c) => { const two = c.isTwoWord(c.pc + 1); c.pc += two ? 3 : 2; return two ? 3 : 2; };

    if (op === 0x0000) return c => { c.pc++; return 1; };                              // NOP
    switch (op & 0xFC00) {
      case 0x0400: return c => { cmp(c, c.data[d5], c.data[r5], true); c.pc++; return 1; };  // CPC
      case 0x0800: return c => { c.data[d5] = sub(c, c.data[d5], c.data[r5], true); c.pc++; return 1; };  // SBC
      case 0x0C00: return c => { c.data[d5] = add(c, c.data[d5], c.data[r5], 0); c.pc++; return 1; };   // ADD / LSL
      case 0x1000: return c => { if (c.data[d5] === c.data[r5]) return skipNext(c); c.pc++; return 1; };  // CPSE
      case 0x1400: return c => { cmp(c, c.data[d5], c.data[r5], false); c.pc++; return 1; };  // CP
      case 0x1800: return c => { c.data[d5] = sub(c, c.data[d5], c.data[r5], false); c.pc++; return 1; };  // SUB
      case 0x1C00: return c => { c.data[d5] = add(c, c.data[d5], c.data[r5], c.data[SREG] & 1); c.pc++; return 1; };  // ADC / ROL
      case 0x2000: return c => { c.data[d5] = logic(c, c.data[d5] & c.data[r5]); c.pc++; return 1; };  // AND / TST
      case 0x2400: return c => { c.data[d5] = logic(c, c.data[d5] ^ c.data[r5]); c.pc++; return 1; };  // EOR / CLR
      case 0x2800: return c => { c.data[d5] = logic(c, c.data[d5] | c.data[r5]); c.pc++; return 1; };  // OR
      case 0x2C00: return c => { c.data[d5] = c.data[r5]; c.pc++; return 1; };                        // MOV
      case 0x9C00: return c => { const r = c.data[d5] * c.data[r5]; mulRes(c, r); c.pc++; return 2; }; // MUL
    }
    switch (op & 0xFF00) {
      case 0x0100: { const d = ((op >> 4) & 0xF) * 2, r = (op & 0xF) * 2;                       // MOVW
        return c => { c.data[d] = c.data[r]; c.data[d + 1] = c.data[r + 1]; c.pc++; return 1; }; }
      case 0x0200: { const d = 16 + ((op >> 4) & 0xF), r = 16 + (op & 0xF);                    // MULS
        return c => { mulRes(c, (s8(c.data[d]) * s8(c.data[r])) & 0xFFFF); c.pc++; return 2; }; }
      case 0x0300: { const d = 16 + ((op >> 4) & 7), r = 16 + (op & 7), k = op & 0x88;
        if (k === 0x00) return c => { mulRes(c, (s8(c.data[d]) * c.data[r]) & 0xFFFF); c.pc++; return 2; };   // MULSU
        if (k === 0x08) return c => { fmulRes(c, c.data[d] * c.data[r]); c.pc++; return 2; };                // FMUL
        if (k === 0x80) return c => { fmulRes(c, (s8(c.data[d]) * s8(c.data[r])) & 0xFFFF); c.pc++; return 2; }; // FMULS
        return c => { fmulRes(c, (s8(c.data[d]) * c.data[r]) & 0xFFFF); c.pc++; return 2; };                    // FMULSU
      }
      case 0x9600: case 0x9700: { const d = 24 + ((op >> 4) & 3) * 2, K = ((op >> 2) & 0x30) | (op & 0xF), isSub = op & 0x100;
        return c => { adiw(c, d, K, isSub); c.pc++; return 2; }; }                                // ADIW / SBIW
      case 0x9800: case 0x9A00: { const a = 0x20 + ((op >> 3) & 0x1F), b = op & 7, set = op & 0x200;   // CBI / SBI
        // Sui registri PINx e sui registri dei flag SBI/CBI agiscono sul solo bit indicato (datasheet: «The CBI and SBI
        // instructions will only operate on the specified bit»): SBI su PINx inverte un solo pin, non tutti quelli a 1.
        if (SINGLE_BIT.has(a)) return c => { c.write(a, set ? (1 << b) : 0); c.pc++; return 2; };
        return c => { const v = c.read(a); c.write(a, set ? v | (1 << b) : v & ~(1 << b)); c.pc++; return 2; }; }
      case 0x9900: case 0x9B00: { const a = 0x20 + ((op >> 3) & 0x1F), b = op & 7, want = (op & 0x200) ? 1 : 0;  // SBIC / SBIS
        return c => { if (((c.read(a) >> b) & 1) === want) return skipNext(c); c.pc++; return 1; }; }
    }
    switch (op & 0xF000) {
      case 0x3000: return c => { cmp(c, c.data[d4], K8, false); c.pc++; return 1; };               // CPI
      case 0x4000: return c => { c.data[d4] = sub(c, c.data[d4], K8, true); c.pc++; return 1; };    // SBCI
      case 0x5000: return c => { c.data[d4] = sub(c, c.data[d4], K8, false); c.pc++; return 1; };   // SUBI
      case 0x6000: return c => { c.data[d4] = logic(c, c.data[d4] | K8); c.pc++; return 1; };       // ORI / SBR
      case 0x7000: return c => { c.data[d4] = logic(c, c.data[d4] & K8); c.pc++; return 1; };       // ANDI / CBR
      case 0xE000: return c => { c.data[d4] = K8; c.pc++; return 1; };                              // LDI
      case 0xC000: { const k = sx(op & 0xFFF, 12); return c => { c.pc = (c.pc + 1 + k) & (c.flashWords - 1); return 2; }; }  // RJMP
      case 0xD000: { const k = sx(op & 0xFFF, 12); return c => { c.pushPc(c.pc + 1); c.pc = (c.pc + 1 + k) & (c.flashWords - 1); return 3; }; } // RCALL
    }
    if ((op & 0xD000) === 0x8000) {                                                                  // LDD / STD (anche LD/ST Y e Z senza spostamento)
      const q = (op & 7) | ((op >> 7) & 0x18) | ((op >> 8) & 0x20), base = (op & 8) ? 28 : 30, st = op & 0x200;
      return st ? c => { c.write(rw(c, base) + q, c.data[d5]); c.pc++; return 2; }
                : c => { c.data[d5] = c.read(rw(c, base) + q); c.pc++; return 2; };
    }
    if ((op & 0xF800) === 0xB000) { const a = 0x20 + (((op >> 5) & 0x30) | (op & 0xF));            // IN
      return c => { c.data[d5] = c.read(a); c.pc++; return 1; }; }
    if ((op & 0xF800) === 0xB800) { const a = 0x20 + (((op >> 5) & 0x30) | (op & 0xF));            // OUT
      return c => { c.write(a, c.data[d5]); c.pc++; return 1; }; }
    if ((op & 0xFC00) === 0xF000 || (op & 0xFC00) === 0xF400) {                                       // BRBS / BRBC
      const b = op & 7, k = sx((op >> 3) & 0x7F, 7), want = (op & 0x400) ? 0 : 1;
      return c => { if (((c.data[SREG] >> b) & 1) === want) { c.pc += 1 + k; return 2; } c.pc++; return 1; };
    }
    if ((op & 0xFE08) === 0xF800) { const b = op & 7;                                                 // BLD
      return c => { c.data[d5] = (c.data[SREG] & 0x40) ? c.data[d5] | (1 << b) : c.data[d5] & ~(1 << b); c.pc++; return 1; }; }
    if ((op & 0xFE08) === 0xFA00) { const b = op & 7;                                                 // BST
      return c => { c.setFlags(1 << T, ((c.data[d5] >> b) & 1) << T); c.pc++; return 1; }; }
    if ((op & 0xFC08) === 0xFC00) { const b = op & 7, want = (op & 0x200) ? 1 : 0;                  // SBRC / SBRS
      return c => { if (((c.data[d5] >> b) & 1) === want) return skipNext(c); c.pc++; return 1; }; }

    switch (op & 0xFE0F) {
      case 0x9000: { const k = this.flash[pc + 1]; return c => { c.data[d5] = c.read(k); c.pc += 2; return 2; }; }   // LDS
      case 0x9200: { const k = this.flash[pc + 1]; return c => { c.write(k, c.data[d5]); c.pc += 2; return 2; }; }   // STS
      case 0x9001: return ldPost(d5, 30); case 0x9002: return ldPre(d5, 30);
      case 0x9009: return ldPost(d5, 28); case 0x900A: return ldPre(d5, 28);
      case 0x900C: return c => { c.data[d5] = c.read(rw(c, 26)); c.pc++; return 2; };
      case 0x900D: return ldPost(d5, 26); case 0x900E: return ldPre(d5, 26);
      case 0x9201: return stPost(d5, 30); case 0x9202: return stPre(d5, 30);
      case 0x9209: return stPost(d5, 28); case 0x920A: return stPre(d5, 28);
      case 0x920C: return c => { c.write(rw(c, 26), c.data[d5]); c.pc++; return 2; };
      case 0x920D: return stPost(d5, 26); case 0x920E: return stPre(d5, 26);
      case 0x9004: return c => { c.data[d5] = lpm(c, rw(c, 30)); c.pc++; return 3; };                                // LPM Rd,Z
      case 0x9005: return c => { const z = rw(c, 30); c.data[d5] = lpm(c, z); ww(c, 30, z + 1); c.pc++; return 3; };  // LPM Rd,Z+
      case 0x900F: return c => { c.data[d5] = c.pop(); c.pc++; return 2; };                                          // POP
      case 0x920F: return c => { c.push(c.data[d5]); c.pc++; return 2; };                                            // PUSH
      case 0x9400: return c => { const r = (~c.data[d5]) & 0xFF; c.data[d5] = r; com(c, r); c.pc++; return 1; };  // COM
      case 0x9401: return c => { const d = c.data[d5], r = (-d) & 0xFF; c.data[d5] = r;                              // NEG
        flagsSub(c, 0, d, r, false); c.pc++; return 1; };
      case 0x9402: return c => { const d = c.data[d5]; c.data[d5] = ((d << 4) | (d >> 4)) & 0xFF; c.pc++; return 1; }; // SWAP
      case 0x9403: return c => { const r = (c.data[d5] + 1) & 0xFF; c.data[d5] = r; incdec(c, r, r === 0x80); c.pc++; return 1; }; // INC
      case 0x940A: return c => { const r = (c.data[d5] - 1) & 0xFF; c.data[d5] = r; incdec(c, r, r === 0x7F); c.pc++; return 1; }; // DEC
      case 0x9405: return c => { const d = c.data[d5], r = (d & 0x80) | (d >> 1); c.data[d5] = r; shiftFlags(c, r, d & 1); c.pc++; return 1; }; // ASR
      case 0x9406: return c => { const d = c.data[d5], r = d >> 1; c.data[d5] = r; shiftFlags(c, r, d & 1); c.pc++; return 1; };   // LSR
      case 0x9407: return c => { const d = c.data[d5], r = ((c.data[SREG] & 1) << 7) | (d >> 1); c.data[d5] = r; shiftFlags(c, r, d & 1); c.pc++; return 1; }; // ROR
    }
    if ((op & 0xFE0E) === 0x940C) { const k = (((op >> 3) & 0x3E) | (op & 1)) << 16 | this.flash[pc + 1];                // JMP
      return c => { c.pc = k & (c.flashWords - 1); return 3; }; }
    if ((op & 0xFE0E) === 0x940E) { const k = (((op >> 3) & 0x3E) | (op & 1)) << 16 | this.flash[pc + 1];                // CALL
      return c => { c.pushPc(c.pc + 2); c.pc = k & (c.flashWords - 1); return 4; }; }
    if ((op & 0xFF8F) === 0x9408) { const s = (op >> 4) & 7;                                                             // BSET (SEC, SEI, ...)
      return c => { c.data[SREG] |= 1 << s; if (s === I) { c.irqDelay = 1; c.irqCheck = true; } c.pc++; return 1; }; }
    if ((op & 0xFF8F) === 0x9488) { const s = (op >> 4) & 7;                                                             // BCLR (CLC, CLI, ...)
      return c => { c.data[SREG] &= ~(1 << s); c.pc++; return 1; }; }
    switch (op) {
      case 0x9508: return c => { c.pc = c.popPc(); return 4; };                                                          // RET
      case 0x9518: return c => { c.pc = c.popPc(); c.data[SREG] |= 0x80; c.irqDelay = 1; c.irqCheck = true;             // RETI
        if (c.depth > 0) c.depth--; c.emit('reti', { cycle: c.cycles + 4 }); return 4; };
      case 0x9409: return c => { c.pc = rw(c, 30); return 2; };                                                          // IJMP
      case 0x9509: return c => { c.pushPc(c.pc + 1); c.pc = rw(c, 30); return 3; };                                      // ICALL
      case 0x95C8: return c => { c.data[0] = lpm(c, rw(c, 30)); c.pc++; return 3; };                                     // LPM
      case 0x9588: return c => { c.pc++; if (c.sleepEnabled && c.sleepEnabled()) c.sleeping = true; return 1; };          // SLEEP
      case 0x95A8: return c => { c.pc++; c.wdr && c.wdr(); return 1; };                                                  // WDR
      case 0x9598: return c => { c.pc++; c.halt('BREAK'); return 1; };                                                   // BREAK
      case 0x95E8: return c => { c.diag('spm', 'SPM (scrittura della Flash) non è emulata in questa versione.'); c.pc++; return 1; };
    }
    if (op === undefined) return c => { c.diag('opcode', `Il program counter (0x${(c.pc * 2).toString(16)}) è fuori dalla Flash: probabilmente un indirizzo di ritorno sbagliato sullo stack.`); c.halt('opcode'); return 1; };
    return c => { c.diag('opcode', `Istruzione non valida 0x${op.toString(16).padStart(4, '0')} all'indirizzo 0x${(c.pc * 2).toString(16)}.`); c.halt('opcode'); return 1; };
  }
}

/* ── aiuti per le istruzioni ── */
function s8(v) { return v & 0x80 ? v - 256 : v; }
function sx(v, bits) { return v & (1 << (bits - 1)) ? v - (1 << bits) : v; }
function rw(c, r) { return c.data[r] | (c.data[r + 1] << 8); }
function ww(c, r, v) { c.data[r] = v & 0xFF; c.data[r + 1] = (v >> 8) & 0xFF; }
function lpm(c, z) { const w = c.flash[z >> 1]; return z & 1 ? w >> 8 : w & 0xFF; }
function ldPost(d, base) { return c => { const a = rw(c, base); c.data[d] = c.read(a); ww(c, base, a + 1); c.pc++; return 2; }; }
function ldPre(d, base) { return c => { const a = (rw(c, base) - 1) & 0xFFFF; ww(c, base, a); c.data[d] = c.read(a); c.pc++; return 2; }; }
function stPost(d, base) { return c => { const a = rw(c, base); c.write(a, c.data[d]); ww(c, base, a + 1); c.pc++; return 2; }; }
function stPre(d, base) { return c => { const a = (rw(c, base) - 1) & 0xFFFF; ww(c, base, a); c.write(a, c.data[d]); c.pc++; return 2; }; }

function add(c, d, r, cin) {
  const R = (d + r + cin) & 0xFF;
  const h = ((d & r) | (r & ~R) | (~R & d)) & 0x08;
  const cy = ((d & r) | (r & ~R) | (~R & d)) & 0x80;
  const v = ((d & r & ~R) | (~d & ~r & R)) & 0x80;
  const n = R & 0x80;
  let f = (cy ? 1 : 0) | (R === 0 ? 2 : 0) | (n ? 4 : 0) | (v ? 8 : 0) | ((!!n !== !!v) ? 16 : 0) | (h ? 32 : 0);
  c.setFlags(0x3F, f);
  return R;
}
function flagsSub(c, d, r, R, keepZ) {
  const h = ((~d & r) | (r & R) | (R & ~d)) & 0x08;
  const cy = ((~d & r) | (r & R) | (R & ~d)) & 0x80;
  const v = ((d & ~r & ~R) | (~d & r & R)) & 0x80;
  const n = R & 0x80;
  const z = keepZ ? (R === 0 && (c.data[SREG] & 2)) : R === 0;
  c.setFlags(0x3F, (cy ? 1 : 0) | (z ? 2 : 0) | (n ? 4 : 0) | (v ? 8 : 0) | ((!!n !== !!v) ? 16 : 0) | (h ? 32 : 0));
}
function sub(c, d, r, withCarry) {
  const R = (d - r - (withCarry ? c.data[SREG] & 1 : 0)) & 0xFF;
  flagsSub(c, d, r, R, withCarry);
  return R;
}
function cmp(c, d, r, withCarry) { sub(c, d, r, withCarry); }
function logic(c, R) {
  const n = R & 0x80;
  c.setFlags(0x1E, (R === 0 ? 2 : 0) | (n ? 4 | 16 : 0));   // V = 0, S = N
  return R;
}
function com(c, R) {   // COM: C = 1, V = 0
  const n = R & 0x80;
  c.setFlags(0x1F, 1 | (R === 0 ? 2 : 0) | (n ? 4 | 16 : 0));
}
function incdec(c, R, v) {
  const n = R & 0x80;
  c.setFlags(0x1E, (R === 0 ? 2 : 0) | (n ? 4 : 0) | (v ? 8 : 0) | ((!!n !== !!v) ? 16 : 0));
}
function shiftFlags(c, R, cy) {
  const n = R & 0x80 ? 1 : 0, v = n ^ cy;
  c.setFlags(0x1F, cy | (R === 0 ? 2 : 0) | (n << 2) | (v << 3) | ((n ^ v) << 4));
}
function adiw(c, d, K, isSub) {
  const a = rw(c, d), R = (isSub ? a - K : a + K) & 0xFFFF;
  ww(c, d, R);
  const r15 = R & 0x8000, ah7 = a & 0x8000;
  const v = isSub ? (ah7 && !r15) : (!ah7 && r15);
  const cy = isSub ? (r15 && !ah7) : (!r15 && ah7);
  const n = !!r15;
  c.setFlags(0x1F, (cy ? 1 : 0) | (R === 0 ? 2 : 0) | (n ? 4 : 0) | (v ? 8 : 0) | (n !== !!v ? 16 : 0));
}
function mulRes(c, r) { c.data[0] = r & 0xFF; c.data[1] = (r >> 8) & 0xFF; c.setFlags(3, ((r >> 15) & 1) | ((r & 0xFFFF) === 0 ? 2 : 0)); }
function fmulRes(c, r) { const cy = (r >> 15) & 1; r = (r << 1) & 0xFFFF; c.data[0] = r & 0xFF; c.data[1] = r >> 8; c.setFlags(3, cy | (r === 0 ? 2 : 0)); }

ESE.AvrCpu = AvrCpu;
ESE.SREG_BITS = ['C', 'Z', 'N', 'V', 'S', 'H', 'T', 'I'];
})(typeof globalThis !== 'undefined' ? globalThis : this);
