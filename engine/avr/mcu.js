// L'ATmega328P completo: core + periferiche + registro degli eventi.
// È un'EMULAZIONE: esegue il codice macchina vero ciclo per ciclo. Dove il modello è
// semplificato rispetto al chip, lo dice docs/FEDELTA.md.
'use strict';
(function (G) {
const ESE = G.ESE = G.ESE || {};

// Pin della scheda Arduino Uno R3 ↔ pin del chip (schema elettrico Arduino Uno Rev3)
const UNO_PINS = {
  D0: 'D0', D1: 'D1', D2: 'D2', D3: 'D3', D4: 'D4', D5: 'D5', D6: 'D6', D7: 'D7',
  D8: 'B0', D9: 'B1', D10: 'B2', D11: 'B3', D12: 'B4', D13: 'B5',
  A0: 'C0', A1: 'C1', A2: 'C2', A3: 'C3', A4: 'C4', A5: 'C5',
};

class Atmega328p {
  constructor(opts = {}) {
    const dev = ESE.ATMEGA328P;
    this.fcpu = opts.fcpu || 16000000;
    this.cpu = new ESE.AvrCpu({ flashBytes: dev.FLASHEND + 1, ramEnd: dev.RAMEND });
    const P = ESE.Periph;
    this.gpio = new P.Gpio(this);
    this.timer0 = new P.Timer(this, 0, 8);
    this.timer1 = new P.Timer(this, 1, 16);
    this.timer2 = new P.Timer(this, 2, 8);
    this.extint = new P.ExtInt(this);
    this.adc = new P.Adc(this);
    this.usart = new P.Usart(this);
    this.wdt = new P.Watchdog(this);
    this.eeprom = new P.Eeprom(this);
    this.spi = new P.Spi(this);
    // GPIOR0 è un registro libero: qui fa anche da canale di debug (ogni scrittura viene registrata).
    // debugLog conserva anche l'istante di ogni scrittura (serve per esempio al visualizzatore delle macchine a stati).
    this.debugOut = []; this.debugLog = [];
    { const g0 = ESE.ATMEGA328P.regs.find(r => r.name === 'GPIOR0').addr;
      this.cpu.writeHooks[g0] = v => { this.cpu.data[g0] = v; this.debugOut.push(v); if (this.debugLog.length < 100000) this.debugLog.push({ v, cycle: this.cpu.cycles }); }; }
    // Eventi del mondo esterno (pulsanti, segnali, modelli fisici) in ordine di tempo, in cicli di clock.
    const mcu = this;
    this.scheduler = { events: [], isActive() { return this.events.length > 0; }, reset() {},
      tick(n, now) { const ev = this.events; while (ev.length && ev[0].at <= now) { const e = ev.shift(); e.fn(mcu); } if (!ev.length) mcu.refresh(); } };
    // Solo le periferiche attive vengono aggiornate a ogni istruzione: un timer fermo non costa nulla.
    this.cpu.onHold = (n, now) => this.scheduler.tick(n, now);
    this.allPeripherals = [this.scheduler, this.gpio, this.timer0, this.timer1, this.timer2, this.extint, this.adc, this.usart, this.wdt, this.eeprom, this.spi];
    this.cpu.peripherals = [];
    const cpuReset = this.cpu.reset.bind(this.cpu);
    this.cpu.reset = cause => { this.cpu.peripherals = this.allPeripherals; cpuReset(cause); this.refresh(); };
    for (let a = 0x20; a < 0x100; a++) {
      const h = this.cpu.writeHooks[a];
      const flagReg = ['TIFR0', 'TIFR1', 'TIFR2', 'EIFR', 'PCIFR'].find(n => ESE.ATMEGA328P.regs.find(r => r.name === n).addr === a);
      this.cpu.writeHooks[a] = h ? (v, ad) => { if (flagReg) this.flagsCleared(flagReg, v); h(v, ad); this.refresh(); } : null;
    }
    const t = (tm, nm) => {
      const d = this.cpu.data, A = tm.A, v = tm.vec, list = [];
      const mk = (vec, bit, name) => ({ vec, name, pending: () => ((d[A.msk] >> bit) & 1) && ((d[A.ifr] >> bit) & 1), ack: () => { d[A.ifr] &= ~(1 << bit); } });
      if (v.CAPT) list.push(mk(v.CAPT, 5, nm + '_CAPT'));
      list.push(mk(v.A, 1, nm + '_COMPA'), mk(v.B, 2, nm + '_COMPB'), mk(v.OVF, 0, nm + '_OVF'));
      return list;
    };
    // Priorità: vettore più basso = priorità più alta (datasheet §12 "Interrupts")
    this.cpu.irqSources = [
      ...this.extint.sources(), ...this.wdt.sources(), ...t(this.timer2, 'TIMER2'), ...t(this.timer1, 'TIMER1'), ...t(this.timer0, 'TIMER0'),
      ...this.spi.sources(), ...this.usart.sources(), ...this.adc.sources(), ...this.eeprom.sources(),
    ].sort((a, b) => a.vec - b.vec);
    this.cpu.sleepEnabled = () => this.cpu.data[0x53] & 1;   // SMCR.SE
    this.analog = {};            // tensione sugli ingressi analogici: { 0: 2.5, ... } oppure funzioni del tempo
    this.vcc = 5.0;
    this.irqLog = []; this.raisedAt = {}; this.floating = new Set();
    this.names = {}; for (const r of ESE.ATMEGA328P.regs) this.names[r.addr] = r.name;
    this.cpu.on('irq', e => {
      const key = e.name; const raised = this.raisedAt[key];
      this.irqLog.push({ vec: e.vec, name: e.name, enter: e.cycle - 4, raisedAt: raised !== undefined ? raised : null, exit: null, depth: this.cpu.depth });
      delete this.raisedAt[key];
    });
    this.cpu.on('reti', e => { for (let i = this.irqLog.length - 1; i >= 0; i--) if (this.irqLog[i].exit === null) { this.irqLog[i].exit = e.cycle; break; } });
    this.resets = [];
    this.cpu.reset('power-on');
  }

  refresh() {
    if (!this.allPeripherals) return;
    const prev = this.cpu.peripherals;
    const next = this.allPeripherals.filter(p => p.isActive());
    for (const p of next) if (!prev.includes(p) && p.activate) p.activate();
    this.cpu.peripherals = next;
  }
  // Una periferica ha alzato un flag d'interrupt: ricorda quando, per misurare la latenza.
  raised(src, bit) {
    const names = { 0: ['TIMER0_OVF', 'TIMER0_COMPA', 'TIMER0_COMPB'], 1: ['TIMER1_OVF', 'TIMER1_COMPA', 'TIMER1_COMPB'], 2: ['TIMER2_OVF', 'TIMER2_COMPA', 'TIMER2_COMPB'] };
    let key;
    if (typeof src === 'number') key = bit === 5 ? 'TIMER1_CAPT' : names[src][bit];
    else key = { INT: 'INT' + bit, PCINT: 'PCINT' + bit, ADC: 'ADC', UDRE: 'USART_UDRE', TXC: 'USART_TX', RX: 'USART_RX', WDT: 'WDT', SPI: 'SPI_STC' }[src];
    if (key && !(key in this.raisedAt)) this.raisedAt[key] = this.cpu.cycles;
  }
  // Il software ha azzerato dei flag (scrivendo 1 nei registri dei flag): l'istante registrato non vale più,
  // altrimenti l'interrupt successivo mostrerebbe una latenza falsa.
  flagsCleared(reg, mask) {
    const T = { TIFR0: ['TIMER0_OVF', 'TIMER0_COMPA', 'TIMER0_COMPB'], TIFR1: ['TIMER1_OVF', 'TIMER1_COMPA', 'TIMER1_COMPB', , , 'TIMER1_CAPT'], TIFR2: ['TIMER2_OVF', 'TIMER2_COMPA', 'TIMER2_COMPB'], EIFR: ['INT0', 'INT1'], PCIFR: ['PCINT0', 'PCINT1', 'PCINT2'] }[reg];
    if (T) for (let b = 0; b < 8; b++) if ((mask >> b) & 1 && T[b]) delete this.raisedAt[T[b]];
  }
  analogIn(ch) {
    const pinV = this.gpio.ports.C.volt[ch];
    let v = this.analog[ch];
    if (typeof v === 'function') v = v(this.cpu.cycles / this.fcpu);
    if (v === undefined || v === null) v = pinV;
    if (v === undefined || v === null) { const lv = ch < 7 ? this.gpio.ports.C.level[ch] : -1; v = lv === 1 ? this.vcc : 0; }
    return v;
  }
  noteFloating(pin) {
    if (this.floating.has(pin)) return;
    this.floating.add(pin);
    this.cpu.diag('flottante', `Il pin P${pin} è un ingresso senza pull-up e senza nulla collegato: sul chip vero leggerebbe valori casuali. Qui legge 0.`, { pin });
  }
  pullupDisabled() { return (this.cpu.data[0x55] >> 4) & 1; }   // MCUCR.PUD

  loadHex(text) { const img = ESE.Hex.parse(text); this.cpu.loadBytes(img.bytes); this.cpu.reset('power-on'); return img; }
  loadImage(bytes) { this.cpu.loadBytes(bytes); this.cpu.reset('power-on'); }

  resetFrom(cause) {
    this.resets.push({ cause, cycle: this.cpu.cycles });
    this.cpu.reset(cause);
    this.cpu.emit('diag', { kind: 'reset', msg: `Reset (${cause}) al ciclo ${this.cpu.cycles}.`, cycle: this.cpu.cycles });
  }
  // Brown-out: sotto la soglia il chip resta in reset (BODLEVEL 2,7 V assunto, Tabella 29-12: VBOT tip. 2,7 V)
  setVcc(v) {
    const was = this.vcc; this.vcc = v; this.adc.avcc = v;
    if (v < 2.7 && was >= 2.7) {
      // il chip va in reset (i pin tornano ingressi) e ci resta finché la tensione non risale
      this.brownout = true; this.cpu.reset('brown-out'); this.cpu.resetHold = true;
      this.cpu.emit('diag', { kind: 'brown-out', msg: `VCC a ${v} V, sotto la soglia di brown-out: il chip resta in reset.`, cycle: this.cpu.cycles });
    }
    if (v >= 2.7 && this.brownout) { this.brownout = false; this.cpu.resetHold = false; this.resetFrom('brown-out'); }
  }
  // Pianifica fn(mcu) al ciclo «at» (assoluto)
  at(cycle, fn) {
    const ev = this.scheduler.events, e = { at: cycle, fn };
    let i = ev.length; while (i > 0 && ev[i - 1].at > cycle) i--;
    ev.splice(i, 0, e); this.refresh();
  }
  atMs(ms, fn) { this.at(Math.round(ms * this.fcpu / 1000), fn); }
  // Un dispositivo esterno trasmette dei byte sul pin RXD (PD0), col proprio baud rate:
  // se il firmware ha configurato un baud diverso, riceve caratteri sbagliati, come nella realtà.
  uartSend(bytes, baud = 9600, startCycle = this.cpu.cycles + 100, opts = {}) {
    const bit = this.fcpu / baud; let t = startCycle;
    const data = typeof bytes === 'string' ? [...bytes].map(c => c.charCodeAt(0)) : bytes;
    this.at(t, m => { if (m.gpio.ports.D.ext[0] === null) m.drive('D0', 1); });
    for (const b of data) {
      const bits = [0]; for (let i = 0; i < 8; i++) bits.push((b >> i) & 1);
      if (opts.parity) { let p = 0; for (let i = 0; i < 8; i++) p ^= (b >> i) & 1; bits.push(opts.parity === 'odd' ? p ^ 1 : p); }
      bits.push(1); if (opts.stop2) bits.push(1);
      for (const v of bits) { const at = Math.round(t); this.at(at, m => m.drive('D0', v)); t += bit; }
      t += (opts.gapBits || 0) * bit;
    }
    return Math.round(t);
  }
  // Pulsante con rimbalzi: una sequenza di commutazioni rapide prima di stabilizzarsi (modello deterministico).
  press(pin, atMs, opts = {}) {
    const level = opts.activeLow === false ? 1 : 0, rest = level ^ 1;
    const bounces = opts.bounces === undefined ? 0 : opts.bounces, gap = opts.bounceUs || 150;
    let t = atMs * 1000;
    for (let i = 0; i < bounces; i++) { this.atMs(t / 1000, m => m.drive(pin, level)); t += gap * (1 + (i % 3)); this.atMs(t / 1000, m => m.drive(pin, rest)); t += gap; }
    this.atMs(t / 1000, m => m.drive(pin, level));
    if (opts.holdMs) {
      let r = t + opts.holdMs * 1000;
      for (let i = 0; i < bounces; i++) { this.atMs(r / 1000, m => m.drive(pin, rest)); r += gap; this.atMs(r / 1000, m => m.drive(pin, level)); r += gap * (1 + (i % 2)); }
      this.atMs(r / 1000, m => m.drive(pin, rest));
    }
  }

  // Comodità per chi scrive i test e le visualizzazioni
  pin(name) { return UNO_PINS[name] || name; }
  level(name) { return this.gpio.level(this.pin(name)); }
  drive(name, v) { this.gpio.setExternal(this.pin(name), v); }
  reg(name) { const r = ESE.ATMEGA328P.regs.find(x => x.name === name); return this.cpu.data[r.addr]; }
  get ms() { return this.cpu.cycles * 1000 / this.fcpu; }
  runMs(ms, stopFn) { this.cpu.run(Math.round(ms * this.fcpu / 1000), stopFn); }
  uartText() { return this.usart.sent.map(s => String.fromCharCode(s.byte)).join(''); }
}

ESE.Atmega328p = Atmega328p;
ESE.UNO_PINS = UNO_PINS;
})(typeof globalThis !== 'undefined' ? globalThis : this);
