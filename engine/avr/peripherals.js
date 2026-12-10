// Periferiche dell'ATmega328P. Ogni comportamento rimanda alla sezione del datasheet
// (Microchip DS40002061, "ATmega48A/PA/88A/PA/168A/PA/328/P") da cui è preso.
// Le semplificazioni rispetto al chip vero sono dichiarate nei commenti marcati SEMPLIFICAZIONE
// e riassunte in docs/FEDELTA.md.
'use strict';
(function (G) {
const ESE = G.ESE = G.ESE || {};
const RG = () => {
  const map = {};
  for (const r of ESE.ATMEGA328P.regs) map[r.name] = r;
  return map;
};

/* ─────────── Porte digitali (datasheet §14 "I/O-Ports") ─────────── */
class Gpio {
  constructor(mcu) {
    this.mcu = mcu; const R = RG();
    this.ports = {};
    for (const [L, n] of [['B', 8], ['C', 7], ['D', 8]]) {
      this.ports[L] = { pin: R['PIN' + L].addr, ddr: R['DDR' + L].addr, port: R['PORT' + L].addr, n,
        ext: new Array(8).fill(null), level: new Array(8).fill(0), volt: new Array(8).fill(null), override: new Array(8).fill(null) };
    }
    for (const L in this.ports) {
      const p = this.ports[L], cpu = mcu.cpu;
      cpu.readHooks[p.pin] = () => this.readPin(L);
      // Scrivere 1 in PINx inverte il bit corrispondente di PORTx (§14.2.2 "Toggling the Pin").
      cpu.writeHooks[p.pin] = v => { cpu.data[p.port] ^= v; this.update(L); };
      cpu.writeHooks[p.ddr] = v => { cpu.data[p.ddr] = v; this.update(L); };
      cpu.writeHooks[p.port] = v => { cpu.data[p.port] = v; this.update(L); };
    }
    this.listeners = [];
    this.trace = []; this.maxTrace = 400000; this.truncatedBefore = 0;
  }
  reset(cause) {
    for (const L in this.ports) { this.ports[L].override.fill(null); this.ports[L].dirty = true; this.update(L, true); }
    if (cause === 'power-on' || !this.initial) { this.initial = {}; for (const L in this.ports) for (let b = 0; b < this.ports[L].n; b++) this.initial[L + b] = this.ports[L].level[b]; }
  }
  isActive() { return false; }
  tick() {}
  onChange(f) { this.listeners.push(f); }
  // Valore elettrico del pin: 1, 0 oppure -1 (flottante: ingresso senza pull-up né segnale esterno).
  compute(L, b) {
    const p = this.ports[L], d = this.mcu.cpu.data;
    const ov = p.override[b];
    if (ov !== null && ov.out) return ov.value;
    const isOut = (d[p.ddr] >> b) & 1;
    if (isOut) return (d[p.port] >> b) & 1;
    if (p.ext[b] !== null) return p.ext[b];
    if ((d[p.port] >> b) & 1 && !this.mcu.pullupDisabled()) return 1;   // pull-up interno (§14.2.1)
    return -1;
  }
  update(L, silent) {
    const p = this.ports[L], d = this.mcu.cpu.data;
    // scorciatoia: se nessun ingresso del calcolo è cambiato, nessun pin può essere cambiato
    const key = d[p.ddr] | (d[p.port] << 8);
    if (key === p.lastKey && !p.dirty && !silent) return;
    p.lastKey = key; p.dirty = false;
    for (let b = 0; b < p.n; b++) {
      const v = this.compute(L, b);
      const isOut = ((d[p.ddr] >> b) & 1) || (p.override[b] && p.override[b].out);
      const drv = isOut ? (p.override[b] && p.override[b].out ? p.override[b].value : (d[p.port] >> b) & 1) : null;
      if (isOut && p.ext[b] !== null && p.ext[b] !== drv && !p.shortWarned) {
        p.shortWarned = true;
        this.mcu.cpu.diag('cortocircuito', `Il pin P${L}${b} è un'uscita a ${drv} ma all'esterno è collegato a ${p.ext[b]}: scorre una corrente senza limite. Sul chip vero il pin può danneggiarsi.`, { pin: L + b });
      }
      if (v !== p.level[b]) {
        p.level[b] = v;
        if (!silent) {
          const ev = { cycle: this.mcu.cpu.cycles, pin: L + b, level: v };
          // La traccia tiene gli ultimi eventi: un programma che commuta i pin di continuo non riempie la memoria.
          if (this.trace.length >= this.maxTrace) { this.trace.splice(0, this.maxTrace >> 1); this.truncatedBefore = this.trace[0].cycle; }
          this.trace.push(ev);
          for (const f of this.listeners) f(ev);
        }
      }
    }
  }
  readPin(L) {
    // SEMPLIFICAZIONE: il sincronizzatore d'ingresso (§14.2.4) introduce sul chip 1/2..1+1/2 cicli di ritardo; qui la lettura è immediata.
    const p = this.ports[L]; let v = 0;
    for (let b = 0; b < p.n; b++) {
      const lv = p.level[b];
      if (lv === -1) { this.mcu.noteFloating(L + b); continue; }   // un ingresso flottante legge un valore casuale: qui 0, con un avviso
      v |= lv << b;
    }
    return v;
  }
  setExternal(pin, value) {  // un circuito esterno forza il pin: 0, 1 oppure null (scollegato)
    const L = pin[0], b = +pin.slice(1), p = this.ports[L];
    p.ext[b] = value; p.dirty = true; this.update(L);
  }
  setVoltage(pin, volts) { const L = pin[0], b = +pin.slice(1); this.ports[L].volt[b] = volts; }
  setOverride(pin, ov) { const L = pin[0], b = +pin.slice(1); this.ports[L].override[b] = ov; this.ports[L].dirty = true; this.update(L); }
  level(pin) { return this.ports[pin[0]].level[+pin.slice(1)]; }
  isOutput(pin) { const p = this.ports[pin[0]], b = +pin.slice(1); return ((this.mcu.cpu.data[p.ddr] >> b) & 1) === 1; }
}

/* ─────────── Timer/Counter (datasheet §15 Timer0, §16 Timer1, §18 Timer2) ─────────── */
const PRESC_01 = [0, 1, 8, 64, 256, 1024, -1, -1];          // §15.9.2 Tabella 15-9 (Timer0) e §16.11.2 (Timer1)
const PRESC_2 = [0, 1, 8, 32, 64, 128, 256, 1024];          // §18.11.2 Tabella 18-9 (Timer2)

class Timer {
  constructor(mcu, n, bits) {
    this.mcu = mcu; this.n = n; this.bits = bits; this.max = bits === 16 ? 0xFFFF : 0xFF;
    const R = RG(), cpu = mcu.cpu, s = String(n);
    this.A = { a: R['TCCR' + s + 'A'].addr, b: R['TCCR' + s + 'B'].addr, msk: R['TIMSK' + s].addr, ifr: R['TIFR' + s].addr };
    this.presc = n === 2 ? PRESC_2 : PRESC_01;
    this.pins = { 0: ['D6', 'D5'], 1: ['B1', 'B2'], 2: ['B3', 'D3'] }[n];   // OCnA, OCnB (§14.3 "Alternate Port Functions")
    this.vec = { 0: { A: 14, B: 15, OVF: 16 }, 1: { CAPT: 10, A: 11, B: 12, OVF: 13 }, 2: { A: 7, B: 8, OVF: 9 } }[n];
    this.cnt = 0; this.ocr = [0, 0]; this.ocrBuf = [0, 0]; this.icr = 0; this.up = true; this.block = false; this.temp = 0;
    this.out = [0, 0];
    if (bits === 8) {
      const tc = R['TCNT' + s].addr, oa = R['OCR' + s + 'A'].addr, ob = R['OCR' + s + 'B'].addr;
      cpu.readHooks[tc] = () => this.cnt;
      cpu.writeHooks[tc] = v => { this.cnt = v; this.block = true; };
      cpu.readHooks[oa] = () => this.ocrBuf[0]; cpu.writeHooks[oa] = v => this.writeOcr(0, v);
      cpu.readHooks[ob] = () => this.ocrBuf[1]; cpu.writeHooks[ob] = v => this.writeOcr(1, v);
    } else {
      // Registri a 16 bit: accesso tramite il registro TEMP condiviso (§16.3 "Accessing 16-bit Registers").
      // Si scrive prima il byte alto, poi il basso; si legge prima il basso, poi l'alto.
      const pair = (lo, get, set) => {
        cpu.readHooks[lo] = () => { const v = get(); this.temp = v >> 8; return v & 0xFF; };
        cpu.readHooks[lo + 1] = () => this.temp;
        cpu.writeHooks[lo + 1] = v => { this.temp = v; };
        cpu.writeHooks[lo] = v => set((this.temp << 8) | v);
      };
      pair(R.TCNT1L.addr, () => this.cnt, v => { this.cnt = v; this.block = true; });
      pair(R.OCR1AL.addr, () => this.ocrBuf[0], v => this.writeOcr(0, v));
      pair(R.OCR1BL.addr, () => this.ocrBuf[1], v => this.writeOcr(1, v));
      pair(R.ICR1L.addr, () => this.icr, v => { this.icr = v; });
      // Cattura dell'ingresso ICP1 = PB0 (§16.6 "Input Capture Unit").
      mcu.gpio.onChange(ev => {
        if (ev.pin !== 'B0' || ev.level === -1) return;
        const rising = (cpu.data[this.A.b] >> 6) & 1;   // ICES1
        if (ev.level === rising) { this.icr = this.cnt; this.flag(5); }
      });
    }
    // I flag si cancellano scrivendo 1 (§15.9.8 "TIFR0").
    cpu.writeHooks[this.A.ifr] = v => { cpu.data[this.A.ifr] &= ~v; };
    cpu.writeHooks[this.A.msk] = v => { cpu.data[this.A.msk] = v; cpu.irqCheck = true; };
    cpu.writeHooks[this.A.b] = v => {
      // FOCnx: forza un confronto senza alzare il flag (§15.9.2)
      cpu.data[this.A.b] = v & (bits === 8 ? 0x3F : 0xDF);
      if (bits === 8 && (v & 0xC0)) for (const ch of [0, 1]) if (v & (0x80 >> ch)) this.compareOutput(ch, true);
      this.applyPins();
    };
    // Cambiare i bit COMnx collega o scollega subito il pin dal timer: con COMnx = 0 il pin torna a seguire PORTx (§15.7.1)
    cpu.writeHooks[this.A.a] = v => { cpu.data[this.A.a] = v; this.applyPins(); };
    this.lastTick = 0;
  }
  reset() { this.cnt = 0; this.ocr = [0, 0]; this.ocrBuf = [0, 0]; this.icr = 0; this.up = true; this.out = [0, 0]; this.lastTick = this.mcu.cpu.cycles; this.applyPins(); }
  isActive() { return (this.mcu.cpu.data[this.A.b] & 7) !== 0; }
  activate() { this.lastTick = this.mcu.cpu.cycles; }
  wgm() {
    const d = this.mcu.cpu.data, a = d[this.A.a] & 3, b = (d[this.A.b] >> 3) & (this.bits === 16 ? 3 : 1);
    return a | (b << 2);
  }
  // Modo di funzionamento: { kind: normal|ctc|fast|pc, top }
  mode() {
    const w = this.wgm();
    if (this.bits === 8) return [
      { kind: 'normal', top: 0xFF }, { kind: 'pc', top: 0xFF }, { kind: 'ctc', top: this.ocr[0] }, { kind: 'fast', top: 0xFF },
      { kind: 'reserved', top: 0xFF }, { kind: 'pc', top: this.ocr[0], topA: true }, { kind: 'reserved', top: 0xFF }, { kind: 'fast', top: this.ocr[0], topA: true }][w];
    return [  // Timer1, Tabella 16-4
      { kind: 'normal', top: 0xFFFF }, { kind: 'pc', top: 0xFF }, { kind: 'pc', top: 0x1FF }, { kind: 'pc', top: 0x3FF },
      { kind: 'ctc', top: this.ocr[0] }, { kind: 'fast', top: 0xFF }, { kind: 'fast', top: 0x1FF }, { kind: 'fast', top: 0x3FF },
      { kind: 'pc', top: this.icr, pfc: true, topIcr: true }, { kind: 'pc', top: this.ocr[0], pfc: true, topA: true },
      { kind: 'pc', top: this.icr, topIcr: true }, { kind: 'pc', top: this.ocr[0], topA: true },
      { kind: 'ctc', top: this.icr, topIcr: true }, { kind: 'reserved', top: 0xFFFF },
      { kind: 'fast', top: this.icr, topIcr: true }, { kind: 'fast', top: this.ocr[0], topA: true }][w];
  }
  writeOcr(ch, v) {
    this.ocrBuf[ch] = v & this.max;
    const k = this.mode().kind;
    // In PWM i registri OCR sono doppiamente bufferizzati: il nuovo valore vale dal TOP (o dal BOTTOM) successivo (§15.6.1).
    if (k === 'normal' || k === 'ctc' || k === 'reserved') this.ocr[ch] = this.ocrBuf[ch];
  }
  flag(bit) {
    const cpu = this.mcu.cpu;
    if (!((cpu.data[this.A.ifr] >> bit) & 1)) this.mcu.raised(this.n, bit);
    cpu.data[this.A.ifr] |= 1 << bit; cpu.irqCheck = true;
  }
  com(ch) { return (this.mcu.cpu.data[this.A.a] >> (ch ? 4 : 6)) & 3; }
  // Azione sul pin OCnx a un confronto riuscito (Tabelle 15-2..15-7, 16-1..16-3)
  compareOutput(ch, forced) {
    const m = this.mode(), c = this.com(ch);
    if (!c) return;
    if (m.kind === 'normal' || m.kind === 'ctc' || forced) {
      this.out[ch] = c === 1 ? this.out[ch] ^ 1 : c === 2 ? 0 : 1;
    } else if (m.kind === 'fast') {
      if (c === 1) { if (ch === 0 && m.topA) this.out[0] ^= 1; }
      else if (this.ocr[ch] !== m.top) this.out[ch] = c === 2 ? 0 : 1;   // OCR = TOP: uscita fissa, nessun impulso (§15.7.3)
    } else if (m.kind === 'pc') {
      if (c === 1) { if (ch === 0 && m.topA) this.out[0] ^= 1; }
      else this.out[ch] = (c === 2) === this.up ? 0 : 1;
    }
    this.applyPins();
  }
  applyPins() {
    for (const ch of [0, 1]) {
      const c = this.com(ch), m = this.mode();
      const active = c && !(c === 1 && !(ch === 0 && m.topA) && (m.kind === 'fast' || m.kind === 'pc'));
      // L'uscita OCnx raggiunge il pin solo se il pin è configurato come uscita in DDR (§15.5.3).
      const pin = this.pins[ch];
      const want = active && this.mcu.gpio.isOutput(pin) ? { out: true, value: this.out[ch], by: `OC${this.n}${'AB'[ch]}` } : null;
      const p = this.mcu.gpio.ports[pin[0]].override[+pin[1]];
      if (JSON.stringify(p) !== JSON.stringify(want)) this.mcu.gpio.setOverride(pin, want);
    }
  }
  tick(n, now) {
    const cs = this.mcu.cpu.data[this.A.b] & 7, N = this.presc[cs];
    if (N <= 0) { this.lastTick = now; return; }  // fermo (SEMPLIFICAZIONE: il clock esterno su T0/T1 non è emulato)
    // Il prescaler è un contatore libero condiviso (§17 "Timer/Counter0 and Timer/Counter1 Prescalers"):
    // il timer avanza quando il numero di cicli dall'avvio è multiplo di N.
    let k = Math.floor(now / N) - Math.floor(this.lastTick / N);
    this.lastTick = now;
    while (k-- > 0) this.clock();
  }
  clock() {
    const m = this.mode(), top = m.top;
    // 1) confronti sul valore attuale (il flag si alza al clock del timer successivo al confronto: §15.8 "Timing Diagrams")
    if (!this.block) {
      for (const ch of [0, 1]) if (this.cnt === this.ocr[ch] && !(m.kind === 'pc' && false)) {
        this.flag(ch === 0 ? (this.bits === 16 ? 1 : 1) : 2);
        this.compareOutput(ch);
      }
      if (m.topIcr && m.kind === 'ctc' && this.cnt === top) this.flag(5);
    }
    this.block = false;
    // 2) avanzamento del contatore
    if (m.kind === 'pc') {
      if (this.up) {
        if (this.cnt >= top) { this.up = false; this.loadOcr(); this.cnt = Math.max(0, top - 1); if (m.topIcr) this.flag(5); if (m.topA) {} }
        else this.cnt++;
      } else {
        if (this.cnt === 0) { this.up = true; this.cnt = 1; }
        else { this.cnt--; if (this.cnt === 0) { this.flag(0); if (m.pfc) this.loadOcr(); } }
      }
      return;
    }
    if (this.cnt === top && m.kind !== 'normal') {
      this.cnt = 0;
      if (m.kind === 'fast') { this.flag(0); this.loadOcr(); for (const ch of [0, 1]) this.bottomOutput(ch); if (m.topIcr) this.flag(5); }
    } else if (this.cnt === this.max) { this.cnt = 0; this.flag(0); if (m.kind === 'fast') { this.loadOcr(); for (const ch of [0, 1]) this.bottomOutput(ch); } }
    else this.cnt = (this.cnt + 1) & this.max;
  }
  bottomOutput(ch) {  // Fast PWM: al BOTTOM l'uscita torna attiva (Tabella 15-3)
    const c = this.com(ch); if (c < 2) return;
    // se OCR == TOP il confronto e il BOTTOM coincidono: vince il BOTTOM (uscita fissa, §15.7.3)
    this.out[ch] = c === 2 ? 1 : 0; this.applyPins();
  }
  loadOcr() { this.ocr[0] = this.ocrBuf[0]; this.ocr[1] = this.ocrBuf[1]; }
}

/* ─────────── Interrupt esterni INT0/INT1 e pin change (datasheet §13) ─────────── */
class ExtInt {
  constructor(mcu) {
    this.mcu = mcu; const R = RG(), cpu = mcu.cpu;
    this.A = { eicra: R.EICRA.addr, eimsk: R.EIMSK.addr, eifr: R.EIFR.addr, pcicr: R.PCICR.addr, pcifr: R.PCIFR.addr,
      pcmsk: [R.PCMSK0.addr, R.PCMSK1.addr, R.PCMSK2.addr] };
    cpu.writeHooks[this.A.eifr] = v => { cpu.data[this.A.eifr] &= ~v; };
    cpu.writeHooks[this.A.pcifr] = v => { cpu.data[this.A.pcifr] &= ~v; };
    cpu.writeHooks[this.A.eimsk] = v => { cpu.data[this.A.eimsk] = v & 3; cpu.irqCheck = true; };
    cpu.writeHooks[this.A.pcicr] = v => { cpu.data[this.A.pcicr] = v & 7; cpu.irqCheck = true; };
    mcu.gpio.onChange(ev => this.change(ev));
  }
  isActive() { return false; }
  tick() {}
  change(ev) {
    const cpu = this.mcu.cpu, d = cpu.data;
    const ints = { D2: 0, D3: 1 };
    if (ev.pin in ints) {
      const k = ints[ev.pin], isc = (d[this.A.eicra] >> (2 * k)) & 3;
      const hit = (isc === 1 && ev.level !== -1) || (isc === 2 && ev.level === 0) || (isc === 3 && ev.level === 1);
      if (hit) { if (!((d[this.A.eifr] >> k) & 1)) this.mcu.raised('INT', k); d[this.A.eifr] |= 1 << k; cpu.irqCheck = true; }
      if (isc === 0) cpu.irqCheck = true;
    }
    // PCINT: gruppo 0 = PB0..7, 1 = PC0..6, 2 = PD0..7
    const grp = { B: 0, C: 1, D: 2 }[ev.pin[0]], bit = +ev.pin.slice(1);
    if ((d[this.A.pcmsk[grp]] >> bit) & 1) { d[this.A.pcifr] |= 1 << grp; this.mcu.raised('PCINT', grp); cpu.irqCheck = true; }
  }
  sources() {
    const cpu = this.mcu.cpu, d = cpu.data, A = this.A;
    const intSrc = k => ({ vec: 1 + k, name: 'INT' + k,
      pending: () => {
        if (!((d[A.eimsk] >> k) & 1)) return false;
        const isc = (d[A.eicra] >> (2 * k)) & 3;
        if (isc === 0) return this.mcu.gpio.level(k ? 'D3' : 'D2') === 0;   // livello basso: nessun flag, resta attivo finché il pin è basso
        return (d[A.eifr] >> k) & 1;
      },
      ack: () => { d[A.eifr] &= ~(1 << k); } });
    const pcSrc = g => ({ vec: 3 + g, name: 'PCINT' + g, pending: () => ((d[A.pcicr] >> g) & 1) && ((d[A.pcifr] >> g) & 1), ack: () => { d[A.pcifr] &= ~(1 << g); } });
    return [intSrc(0), intSrc(1), pcSrc(0), pcSrc(1), pcSrc(2)];
  }
}

/* ─────────── ADC (datasheet §24) ─────────── */
const ADPS = [2, 2, 4, 8, 16, 32, 64, 128];
class Adc {
  constructor(mcu) {
    this.mcu = mcu; const R = RG(), cpu = mcu.cpu;
    this.A = { admux: R.ADMUX.addr, sra: R.ADCSRA.addr, srb: R.ADCSRB.addr, l: R.ADCL.addr, h: R.ADCH.addr };
    this.result = 0; this.busyUntil = -1; this.first = true; this.locked = false; this.latched = 0;
    this.aref = 5.0; this.avcc = 5.0;
    cpu.writeHooks[this.A.sra] = v => {
      const d = cpu.data, old = d[this.A.sra];
      let nv = (v & ~0x10) | (old & 0x10);   // ADIF (bit 4) si cancella scrivendo 1
      if (v & 0x10) nv &= ~0x10;
      if (!(nv & 0x80)) { nv &= ~0x40; this.first = true; this.busyUntil = -1; }   // ADEN=0 ferma tutto
      d[this.A.sra] = nv;
      if ((nv & 0xC0) === 0xC0 && this.busyUntil < 0) this.start();
      cpu.irqCheck = true;
    };
    // Lettura protetta: dopo ADCL, ADCH resta bloccato sullo stesso risultato finché non lo si legge (§24.9.3).
    cpu.readHooks[this.A.l] = () => { this.locked = true; this.latched = this.format(); return this.latched & 0xFF; };
    cpu.readHooks[this.A.h] = () => { const v = this.locked ? this.latched : this.format(); this.locked = false; return v >> 8; };
  }
  reset() { this.result = 0; this.busyUntil = -1; this.first = true; this.locked = false; }
  isActive() { return this.busyUntil >= 0; }
  format() { return (this.mcu.cpu.data[this.A.admux] & 0x20) ? (this.result << 6) & 0xFFFF : this.result; }  // ADLAR
  start() {
    const d = this.mcu.cpu.data, div = ADPS[d[this.A.sra] & 7];
    // 13 cicli di clock ADC, 25 per la prima conversione dopo ADEN (§24.4 "Starting a Conversion", Tabella 24-1)
    this.busyUntil = this.mcu.cpu.cycles + (this.first ? 25 : 13) * div;
    // SEMPLIFICAZIONE: il campione viene preso all'avvio invece che 1,5 cicli ADC dopo.
    this.sample = this.measure();
    this.first = false;
  }
  vref() {
    const refs = (this.mcu.cpu.data[this.A.admux] >> 6) & 3;
    return refs === 0 ? this.aref : refs === 1 ? this.avcc : refs === 3 ? 1.1 : this.avcc;   // Tabella 24-3; 10 è riservato
  }
  measure() {
    const mux = this.mcu.cpu.data[this.A.admux] & 0x0F;
    let vin;
    if (mux <= 7) vin = this.mcu.analogIn(mux);
    else if (mux === 14) vin = 1.1;       // bandgap
    else if (mux === 15) vin = 0;         // GND
    else if (mux === 8) vin = 0.314;      // sensore di temperatura, circa 25 °C (Tabella 24-2: 314 mV tipici)
    else vin = 0;
    const code = Math.floor(vin * 1024 / this.vref());   // ADC = Vin·1024/Vref (§24.7)
    return Math.max(0, Math.min(1023, code));
  }
  tick(n, now) {
    if (this.busyUntil < 0 || now < this.busyUntil) return;
    const d = this.mcu.cpu.data;
    if (!this.locked) this.result = this.sample;
    this.busyUntil = -1;
    d[this.A.sra] = (d[this.A.sra] & ~0x40) | 0x10;   // ADSC torna a 0, ADIF a 1
    this.mcu.raised('ADC', 0);
    this.mcu.cpu.irqCheck = true;
    // Auto-trigger in modalità free running (ADATE=1, ADTS=000): riparte subito (§24.4)
    if ((d[this.A.sra] & 0x20) && (d[this.A.srb] & 7) === 0) { d[this.A.sra] |= 0x40; this.start(); }
    this.mcu.refresh();
  }
  sources() {
    const d = this.mcu.cpu.data, A = this.A;
    return [{ vec: 21, name: 'ADC', pending: () => (d[A.sra] & 0x18) === 0x18, ack: () => { d[A.sra] &= ~0x10; } }];
  }
}

/* ─────────── USART0 (datasheet §20) ─────────── */
class Usart {
  constructor(mcu) {
    this.mcu = mcu; const R = RG(), cpu = mcu.cpu;
    this.A = { a: R.UCSR0A.addr, b: R.UCSR0B.addr, c: R.UCSR0C.addr, ubrrl: R.UBRR0L.addr, ubrrh: R.UBRR0H.addr, udr: R.UDR0.addr };
    this.sent = []; this.rxFifo = []; this.txBuf = null; this.shiftEnd = -1; this.txBits = []; this.rx = null;
    cpu.writeHooks[this.A.udr] = v => this.writeUdr(v);
    cpu.readHooks[this.A.udr] = () => this.readUdr();
    cpu.writeHooks[this.A.a] = v => { const d = cpu.data; d[this.A.a] = (d[this.A.a] & 0xBC) | (v & 0x03); if (v & 0x40) d[this.A.a] &= ~0x40; };  // TXC si cancella scrivendo 1
    cpu.writeHooks[this.A.b] = v => { cpu.data[this.A.b] = v; this.pins(); cpu.irqCheck = true; };
    mcu.gpio.onChange(ev => { if (ev.pin === 'D0') this.rxEdge(ev); });
  }
  reset() { const d = this.mcu.cpu.data; d[this.A.a] = 0x20; d[this.A.c] = 0x06; this.txBuf = null; this.shiftEnd = -1; this.txBits = []; this.rxFifo = []; this.rx = null; }
  isActive() { return this.shiftEnd >= 0 || this.txBits.length > 0 || this.rx !== null; }
  bitCycles() {
    const d = this.mcu.cpu.data, ubrr = ((d[this.A.ubrrh] & 0x0F) << 8) | d[this.A.ubrrl];
    return (d[this.A.a] & 2 ? 8 : 16) * (ubrr + 1);   // Tabella 20-1: BAUD = fosc / (16 (UBRR+1)), /8 con U2X
  }
  frame() {
    const d = this.mcu.cpu.data, c = d[this.A.c], sz = ((c >> 1) & 3) | ((d[this.A.b] & 4) ? 4 : 0);
    const bits = [5, 6, 7, 8, 8, 8, 8, 9][sz], parity = (c >> 4) & 3, stop = c & 8 ? 2 : 1;
    return { bits, parity, stop };
  }
  pins() {
    const d = this.mcu.cpu.data;
    // Con TXEN il pin PD1 diventa l'uscita della USART, indipendentemente da DDRD (§20.6)
    if (d[this.A.b] & 0x08) { if (!this.mcu.gpio.ports.D.override[1]) this.mcu.gpio.setOverride('D1', { out: true, value: 1, by: 'TXD' }); }
    else if (this.mcu.gpio.ports.D.override[1]) this.mcu.gpio.setOverride('D1', null);
  }
  writeUdr(v) {
    const d = this.mcu.cpu.data;
    if (!(d[this.A.b] & 0x08)) return;            // trasmettitore spento
    if (!(d[this.A.a] & 0x20)) { this.mcu.cpu.diag('usart', 'Scrittura in UDR0 mentre UDRE0 è 0: il byte precedente non era ancora partito, questo viene perso.'); return; }
    this.txBuf = v; d[this.A.a] &= ~0x20;
    if (this.shiftEnd < 0) this.load();
  }
  load() {
    const d = this.mcu.cpu.data, f = this.frame(), bc = this.bitCycles(), v = this.txBuf;
    this.txBuf = null; d[this.A.a] |= 0x20; this.mcu.raised('UDRE', 0);
    const bits = [0];
    for (let i = 0; i < f.bits; i++) bits.push((v >> i) & 1);
    if (f.parity >= 2) { let p = 0; for (let i = 0; i < f.bits; i++) p ^= (v >> i) & 1; bits.push(f.parity === 3 ? p ^ 1 : p); }
    for (let i = 0; i < f.stop; i++) bits.push(1);
    const t0 = this.mcu.cpu.cycles;
    this.txBits = bits.map((b, i) => ({ at: t0 + i * bc, b }));
    this.shiftEnd = t0 + bits.length * bc;
    this.sent.push({ byte: v, cycle: t0, end: this.shiftEnd, baudCycles: bc });
    this.mcu.cpu.irqCheck = true;
  }
  tick(n, now) {
    while (this.txBits.length && this.txBits[0].at <= now) {
      const b = this.txBits.shift().b;
      this.mcu.gpio.setOverride('D1', { out: true, value: b, by: 'TXD' });
    }
    if (this.shiftEnd >= 0 && now >= this.shiftEnd) {
      this.shiftEnd = -1;
      if (this.txBuf !== null) this.load();
      else { this.mcu.cpu.data[this.A.a] |= 0x40; this.mcu.raised('TXC', 0); this.mcu.cpu.irqCheck = true; }
      this.mcu.refresh();
    }
    if (this.rx && now >= this.rx.next) this.rxSample(now);
  }
  // Ricezione: campiona il pin RXD al centro di ogni bit, col baud rate configurato dal firmware.
  // SEMPLIFICAZIONE: il chip vero prende 3 campioni a metà bit e decide a maggioranza (§20.8.1).
  rxEdge(ev) {
    const d = this.mcu.cpu.data;
    if (!(d[this.A.b] & 0x10) || this.rx || ev.level !== 0) return;
    const bc = this.bitCycles();
    this.rx = { next: ev.cycle + bc / 2, idx: 0, bits: [], bc, f: this.frame() };
    this.mcu.refresh();
  }
  rxSample(now) {
    const r = this.rx, lv = this.mcu.gpio.level('D0') === 0 ? 0 : 1;
    r.bits.push(lv); r.idx++; r.next += r.bc;
    const total = 1 + r.f.bits + (r.f.parity >= 2 ? 1 : 0) + 1;
    if (r.idx === 1 && lv !== 0) { this.rx = null; this.mcu.refresh(); return; }   // falso start bit
    if (r.idx < total) return;
    let v = 0; for (let i = 0; i < r.f.bits; i++) v |= r.bits[1 + i] << i;
    const fe = r.bits[total - 1] !== 1;
    const d = this.mcu.cpu.data;
    if (this.rxFifo.length >= 2) d[this.A.a] |= 0x08;   // DOR: dato perso, buffer pieno
    else this.rxFifo.push({ v, fe });
    d[this.A.a] = (d[this.A.a] & ~0x10) | 0x80 | (fe ? 0x10 : 0);
    this.mcu.raised('RX', 0);
    this.mcu.cpu.irqCheck = true;
    this.rx = null;
    this.mcu.refresh();
    void now;
  }
  readUdr() {
    const d = this.mcu.cpu.data, it = this.rxFifo.shift();
    if (!this.rxFifo.length) d[this.A.a] &= ~0x80;
    return it ? it.v : 0;
  }
  sources() {
    const d = this.mcu.cpu.data, A = this.A;
    return [
      { vec: 18, name: 'USART_RX', pending: () => (d[A.b] & 0x80) && (d[A.a] & 0x80) },             // livello: resta finché non si legge UDR0
      { vec: 19, name: 'USART_UDRE', pending: () => (d[A.b] & 0x20) && (d[A.a] & 0x20) },
      { vec: 20, name: 'USART_TX', pending: () => (d[A.b] & 0x40) && (d[A.a] & 0x40), ack: () => { d[A.a] &= ~0x40; } },
    ];
  }
}

/* ─────────── Watchdog (datasheet §10.9) ─────────── */
class Watchdog {
  constructor(mcu) {
    this.mcu = mcu; const R = RG(), cpu = mcu.cpu;
    this.A = { cs: R.WDTCSR.addr, mcusr: R.MCUSR.addr };
    this.changeUntil = -1; this.last = 0;
    cpu.wdr = () => { this.last = cpu.cycles; };
    cpu.writeHooks[this.A.cs] = v => this.write(v);
    cpu.writeHooks[this.A.mcusr] = v => { cpu.data[this.A.mcusr] &= v; };   // i flag di reset si cancellano scrivendo 0
  }
  reset(cause) {
    const d = this.mcu.cpu.data;
    if (cause === 'power-on') d[this.A.mcusr] = 1;
    else if (cause === 'watchdog') d[this.A.mcusr] |= 8;
    else if (cause === 'brown-out') d[this.A.mcusr] |= 4;
    else if (cause === 'external') d[this.A.mcusr] |= 2;
    // Dopo un reset del watchdog WDE resta a 1 finché WDRF è 1 (§10.9.2): trappola classica.
    d[this.A.cs] = (d[this.A.mcusr] & 8) ? 0x08 : 0;
    this.last = this.mcu.cpu.cycles; this.changeUntil = -1;
  }
  isActive() { return (this.mcu.cpu.data[this.A.cs] & 0x48) !== 0; }
  activate() { this.last = this.mcu.cpu.cycles; }
  write(v) {
    const cpu = this.mcu.cpu, d = cpu.data, old = d[this.A.cs];
    let nv = v & ~0x80; if (v & 0x80) nv &= ~0x80; else nv |= old & 0x80;   // WDIF si cancella scrivendo 1
    const timed = cpu.cycles <= this.changeUntil;
    // Sequenza temporizzata: WDCE e WDE insieme, poi entro 4 cicli il valore nuovo (§10.9.2)
    if ((v & 0x18) === 0x18) { this.changeUntil = cpu.cycles + 4; d[this.A.cs] = (old & ~0x10) | 0x10 | (old & 0x08) | (v & 0x40); return; }
    if (!timed) {
      // senza sequenza si possono solo accendere WDE e cambiare WDIE, non spegnere WDE né cambiare il prescaler
      nv = (old & 0x2F) | (nv & 0x40) | (nv & 0x08) | (old & 0x08);
    }
    if ((d[this.A.mcusr] & 8) && !(nv & 0x08)) { nv |= 0x08; cpu.diag('watchdog', 'WDE non si spegne: MCUSR.WDRF è ancora 1. Va azzerato prima.'); }
    d[this.A.cs] = nv & ~0x10;
    this.changeUntil = -1;
  }
  period() {
    const v = this.mcu.cpu.data[this.A.cs], wdp = (v & 7) | ((v >> 2) & 8);
    // Oscillatore del watchdog a 128 kHz: 2K cicli con WDP=0 (16 ms) ... 1024K (8 s), Tabella 10-3
    const osc = Math.min(wdp, 9);
    return (2048 << osc) * (this.mcu.fcpu / 128000);
  }
  tick(n, now) {
    const d = this.mcu.cpu.data, v = d[this.A.cs];
    if (!(v & 0x48)) { this.last = now; return; }
    if (now - this.last < this.period()) return;
    this.last = now;
    if (v & 0x40) {   // modo interrupt (o interrupt + reset)
      d[this.A.cs] |= 0x80; this.mcu.raised('WDT', 0); this.mcu.cpu.irqCheck = true;
      if ((v & 0x08) && (v & 0x80)) this.mcu.resetFrom('watchdog');
    } else if (v & 0x08) this.mcu.resetFrom('watchdog');
  }
  sources() {
    const d = this.mcu.cpu.data, A = this.A;
    // Nel modo interrupt+reset, entrare nell'interrupt spegne WDIE: il timeout successivo resetta.
    return [{ vec: 6, name: 'WDT', pending: () => (d[A.cs] & 0xC0) === 0xC0, ack: () => { d[A.cs] &= ~0x80; if (d[A.cs] & 0x08) d[A.cs] &= ~0x40; } }];
  }
}

/* ─────────── EEPROM (datasheet §8.4 e §8.6) ─────────── */
class Eeprom {
  constructor(mcu) {
    this.mcu = mcu; const R = RG(), cpu = mcu.cpu;
    this.A = { cr: R.EECR.addr, dr: R.EEDR.addr, arl: R.EEARL.addr, arh: R.EEARH.addr };
    this.mem = new Uint8Array(ESE.ATMEGA328P.E2END + 1).fill(0xFF);  // una EEPROM nuova vale 0xFF
    this.mpeUntil = -1; this.busyUntil = -1; this.writes = 0;
    cpu.writeHooks[this.A.cr] = v => this.write(v);
  }
  reset() { this.mpeUntil = -1; }
  isActive() { return this.busyUntil >= 0; }
  addr() { const d = this.mcu.cpu.data; return ((d[this.A.arh] << 8) | d[this.A.arl]) & ESE.ATMEGA328P.E2END; }
  write(v) {
    const cpu = this.mcu.cpu, d = cpu.data;
    if (v & 1) {   // EERE: lettura, la CPU si ferma 4 cicli
      if (this.busyUntil >= 0) { cpu.diag('eeprom', 'Lettura della EEPROM mentre una scrittura è in corso: va prima atteso che EEPE torni a 0.'); return; }
      d[this.A.dr] = this.mem[this.addr()]; cpu.tick(4); return;
    }
    if ((v & 4) && !(v & 2)) { d[this.A.cr] = (d[this.A.cr] & 0x0A) | (v & 0x38) | 4; this.mpeUntil = cpu.cycles + 4; return; }
    if (v & 2) {   // EEPE: parte solo entro 4 cicli da EEMPE (§8.6.3)
      if (cpu.cycles > this.mpeUntil || this.busyUntil >= 0) { d[this.A.cr] = (d[this.A.cr] & ~4) | (v & 0x38); return; }
      const mode = (d[this.A.cr] >> 4) & 3, a = this.addr();
      if (mode === 0 || mode === 1) this.pending = { a, v: mode === 1 ? 0xFF : d[this.A.dr] };
      if (mode === 2) this.pending = { a, v: this.mem[a] & d[this.A.dr] };
      // 3,4 ms per cancellazione + scrittura (Tabella 8-2); 1,8 ms per solo una delle due
      this.busyUntil = cpu.cycles + Math.round((mode === 0 ? 3.4e-3 : 1.8e-3) * this.mcu.fcpu);
      d[this.A.cr] = (d[this.A.cr] & 0x38) | 2;
      return;
    }
    d[this.A.cr] = (d[this.A.cr] & 0x06) | (v & 0x38);
  }
  tick(n, now) {
    if (this.busyUntil >= 0 && now >= this.busyUntil) {
      this.mem[this.pending.a] = this.pending.v; this.writes++;
      this.busyUntil = -1; this.mcu.cpu.data[this.A.cr] &= ~2; this.mcu.cpu.irqCheck = true;
      this.mcu.refresh();
    }
  }
  sources() { const d = this.mcu.cpu.data, A = this.A; return [{ vec: 22, name: 'EE_READY', pending: () => (d[A.cr] & 8) && !(d[A.cr] & 2) }]; }
}

/* ─────────── SPI master (datasheet §19) ─────────── */
class Spi {
  constructor(mcu) {
    this.mcu = mcu; const R = RG(), cpu = mcu.cpu;
    this.A = { cr: R.SPCR.addr, sr: R.SPSR.addr, dr: R.SPDR.addr };
    this.busy = null; this.rx = 0; this.slave = null; this.log = [];
    // SPIF si cancella leggendo SPSR con SPIF a 1 e poi accedendo (in lettura o in scrittura) a SPDR (§19.5.2 «SPSR»)
    cpu.writeHooks[this.A.dr] = v => { this.mcu.cpu.data[this.A.sr] &= ~0x80; this.start(v); };
    cpu.readHooks[this.A.dr] = () => { this.mcu.cpu.data[this.A.sr] &= ~0x80; return this.rx; };   // leggere SPDR dopo SPSR cancella SPIF
    cpu.readHooks[this.A.sr] = () => this.mcu.cpu.data[this.A.sr];
    cpu.writeHooks[this.A.sr] = v => { const d = cpu.data; d[this.A.sr] = (d[this.A.sr] & 0xFE) | (v & 1); };
  }
  reset() { this.busy = null; }
  isActive() { return this.busy !== null; }
  start(v) {
    const d = this.mcu.cpu.data, cr = d[this.A.cr];
    if (!(cr & 0x40) || !(cr & 0x10)) return;   // SPE e MSTR
    if (this.busy) { d[this.A.sr] |= 0x40; return; }   // WCOL
    const div = [4, 16, 64, 128][cr & 3] / ((d[this.A.sr] & 1) ? 2 : 1);   // Tabella 19-5
    const lsb = cr & 0x20, t0 = this.mcu.cpu.cycles;
    const miso = this.slave ? this.slave(v) & 0xFF : 0xFF;
    const ev = [];
    for (let i = 0; i < 8; i++) {
      const bit = lsb ? i : 7 - i;
      ev.push({ at: t0 + i * div, pin: 'B3', v: (v >> bit) & 1 });       // MOSI
      ev.push({ at: t0 + i * div + div / 2, pin: 'B5', v: 1 });           // SCK sale (modo 0)
      ev.push({ at: t0 + i * div + div, pin: 'B5', v: 0 });
    }
    this.busy = { end: t0 + 8 * div, ev, miso, v };
  }
  tick(n, now) {
    const b = this.busy; if (!b) return;
    while (b.ev.length && b.ev[0].at <= now) { const e = b.ev.shift(); if (this.mcu.gpio.isOutput(e.pin)) this.mcu.gpio.setOverride(e.pin, { out: true, value: e.v, by: 'SPI' }); }
    if (now >= b.end) {
      this.rx = b.miso; this.log.push({ mosi: b.v, miso: b.miso, cycle: now });
      this.mcu.cpu.data[this.A.sr] |= 0x80; this.mcu.raised('SPI', 0); this.busy = null; this.mcu.cpu.irqCheck = true;
      this.mcu.gpio.setOverride('B3', null); this.mcu.gpio.setOverride('B5', null);
      this.mcu.refresh();
    }
  }
  sources() { const d = this.mcu.cpu.data, A = this.A; return [{ vec: 17, name: 'SPI_STC', pending: () => (d[A.cr] & 0x80) && (d[A.sr] & 0x80), ack: () => { d[A.sr] &= ~0x80; } }]; }
}

ESE.Periph = { Gpio, Timer, ExtInt, Adc, Usart, Watchdog, Eeprom, Spi };
})(typeof globalThis !== 'undefined' ? globalThis : this);
