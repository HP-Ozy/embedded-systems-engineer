// Banco di lavoro: editor C, compilazione con ese-cc, esecuzione nell'emulatore ATmega328P,
// passo-passo, breakpoint e strumenti (scheda, registri, memoria, analizzatore logico, oscilloscopio,
// interrupt, seriale, assembly, guasti). Ogni strumento legge lo stato reale dell'emulatore.
'use strict';
(function (G) {
const ESE = G.ESE;
const { h, s, num, si, hex, bin } = ESE.ui;
const PINS = Object.keys(ESE.UNO_PINS);

// ---------- editor con numeri di riga, breakpoint, righe evidenziate ----------
class Editor {
  constructor(text, onChange) {
    this.breaks = new Set(); this.marks = {}; this.onChange = onChange; this.onBreak = null;
    this.ta = h('textarea.ed-text', { spellcheck: false, autocapitalize: 'off', autocomplete: 'off', wrap: 'off' });
    this.ta.value = text;
    this.gutter = h('div.ed-gutter'); this.bg = h('div.ed-bg');
    this.el = h('div.editor', this.gutter, h('div.ed-main', this.bg, this.ta));
    this.ta.addEventListener('input', () => { this.render(); this.onChange && this.onChange(this.ta.value); });
    this.ta.addEventListener('scroll', () => { this.gutter.scrollTop = this.ta.scrollTop; this.bg.style.transform = `translate(${-this.ta.scrollLeft}px, ${-this.ta.scrollTop}px)`; });
    this.ta.addEventListener('keydown', e => {
      if (e.key === 'Tab') { e.preventDefault(); const a = this.ta.selectionStart; this.ta.setRangeText('    ', a, this.ta.selectionEnd, 'end'); this.ta.dispatchEvent(new Event('input')); }
      if (e.key === 'Enter') { const a = this.ta.selectionStart, line = this.ta.value.slice(0, a).split('\n').pop(); const ind = line.match(/^\s*/)[0] + (/\{\s*$/.test(line) ? '    ' : ''); e.preventDefault(); this.ta.setRangeText('\n' + ind, a, this.ta.selectionEnd, 'end'); this.ta.dispatchEvent(new Event('input')); }
    });
    this.gutter.addEventListener('click', e => { const n = +e.target.dataset.line; if (!n) return; this.breaks.has(n) ? this.breaks.delete(n) : this.breaks.add(n); this.render(); this.onBreak && this.onBreak(); });
    this.render();
  }
  get value() { return this.ta.value; }
  set value(v) { this.ta.value = v; this.render(); }
  mark(kind, lines) { this.marks[kind] = new Set(lines); this.render(); }
  render() {
    const n = this.ta.value.split('\n').length; const g = [], b = [];
    for (let i = 1; i <= n; i++) {
      const cls = ['gl']; for (const k in this.marks) if (this.marks[k].has(i)) cls.push('m-' + k);
      if (this.breaks.has(i)) cls.push('brk');
      g.push(`<div class="${cls.join(' ')}" data-line="${i}">${i}</div>`);
      b.push(`<div class="${cls.join(' ')}"></div>`);
    }
    this.gutter.innerHTML = g.join(''); this.bg.innerHTML = b.join('');
  }
  scrollTo(line) { const lh = 19; const top = (line - 1) * lh; if (top < this.ta.scrollTop || top > this.ta.scrollTop + this.ta.clientHeight - 2 * lh) this.ta.scrollTop = top - this.ta.clientHeight / 3; }
}

// ---------- gruppi di registri per periferica ----------
const GROUPS = [
  ['CPU', /^(SREG|SPL|SPH|GPIOR\d|MCUCR|MCUSR|SMCR|CLKPR|PRR|OSCCAL)$/],
  ['Porta B', /^(PINB|DDRB|PORTB)$/], ['Porta C', /^(PINC|DDRC|PORTC)$/], ['Porta D', /^(PIND|DDRD|PORTD)$/],
  ['Interrupt esterni', /^(EICRA|EIMSK|EIFR|PCICR|PCIFR|PCMSK\d)$/],
  ['Timer0', /^(TCCR0[AB]|TCNT0|OCR0[AB]|TIMSK0|TIFR0)$/], ['Timer1', /^(TCCR1[ABC]|TCNT1[LH]?|OCR1[AB][LH]?|ICR1[LH]?|TIMSK1|TIFR1)$/],
  ['Timer2', /^(TCCR2[AB]|TCNT2|OCR2[AB]|TIMSK2|TIFR2|ASSR)$/], ['Prescaler', /^GTCCR$/],
  ['ADC', /^(ADMUX|ADCSR[AB]|ADC[LH]?|DIDR[01]|ACSR)$/], ['USART0', /^(UDR0|UCSR0[ABC]|UBRR0[LH]?)$/],
  ['SPI', /^(SPCR|SPSR|SPDR)$/], ['TWI (non emulato)', /^TW/], ['EEPROM', /^(EECR|EEDR|EEAR[LH]?)$/], ['Watchdog', /^WDTCSR$/],
];

class Workbench {
  // opts: { source, onChange, setup(m), ms, title, readonly }
  constructor(opts = {}) {
    this.opts = opts; this.m = null; this.r = null; this.running = false; this.speed = 1; this.view = opts.view || 'scheda';
    this.faults = []; this.inputs = {}; this.analog = {}; this.prevRegs = {}; this.la = { from: 0, to: null, cursors: [] };
    this.editor = new Editor(opts.source || '', v => { this.r = null; this.status('Modificato: ricompila per eseguire.'); opts.onChange && opts.onChange(v); });
    this.editor.onBreak = () => this.syncBreaks();
    this.msg = h('div.wb-msg');
    this.views = h('div.wb-view');
    this.tabs = h('div.tabs');
    const V = [['scheda', 'Scheda'], ['registri', 'Registri'], ['memoria', 'Memoria'], ['segnali', 'Analizzatore logico'], ['oscilloscopio', 'Oscilloscopio'], ['interrupt', 'Interrupt'], ['seriale', 'Seriale'], ['assembly', 'Assembly'], ['guasti', 'Guasti']];
    for (const v of (opts.extraViews || []).slice().reverse()) { V.unshift([v.key, v.label]); this['v_' + v.key] = v.render; }
    for (const [k, t] of V) this.tabs.append(h('button.tab', { 'data-v': k, onclick: () => { this.view = k; this.refresh(true); } }, t));
    const btn = (t, f, title) => h('button.btn', { onclick: f, title }, t);
    this.speedSel = h('select', { onchange: e => { this.speed = +e.target.value; } },
      [['0.001', '× 0,001'], ['0.01', '× 0,01'], ['0.1', '× 0,1'], ['1', 'tempo reale'], ['10', '× 10'], ['1000', 'massima']].map(([v, t]) => h('option', { value: v, selected: v === '1' }, t)));
    this.clock = h('span.clock');
    this.toolbar = h('div.toolbar',
      btn('Compila', () => this.compile(), 'Compila con ese-cc'),
      btn('▶ Esegui', () => this.start(), 'Esegui (riprende dopo una pausa)'),
      btn('❚❚ Pausa', () => this.pause()),
      btn('Passo', () => this.step(), 'Esegue una sola istruzione macchina'),
      btn('Passo C', () => this.stepLine(), 'Esegue fino alla prossima riga del sorgente C'),
      btn('↺ Reset', () => this.reset(), 'Reset all\'accensione'),
      h('label.sp', 'Velocità ', this.speedSel), this.clock);
    this.el = h('div.workbench', h('div.wb-left', this.toolbar, this.editor.el, this.msg), h('div.wb-right', this.tabs, this.views));
  }
  get source() { return this.editor.value; }
  status(t, kind) { this.msg.className = 'wb-msg ' + (kind || ''); this.msg.replaceChildren(...(Array.isArray(t) ? t : [t])); }

  compile() {
    const r = ESE.cc.compile(this.source);
    this.editor.mark('err', r.errors.map(e => e.line)); this.editor.mark('warn', r.warnings.map(w => w.line));
    if (!r.ok) {
      this.r = null;
      this.status(r.errors.map(e => h('div.err', `Riga ${e.line}: ${e.msg}`, e.hint ? h('div.hint', e.hint) : null)), 'bad');
      return null;
    }
    this.r = r;
    this.status([h('div', `Compilato: ${r.size.flash} byte di Flash (${num(100 * r.size.flash / 32768, 1)} %), ${r.size.ram} byte di SRAM statica (.data ${r.size.data} + .bss ${r.size.bss}).`),
      ...r.warnings.map(w => h('div.warn', `Riga ${w.line}: ${w.msg}`))], 'ok');
    this.reset();
    return r;
  }
  reset() {
    this.pause();
    if (!this.r) { this.compile(); return; }
    const m = new ESE.Atmega328p(); ESE.cc.load(m, this.r);
    if (this.opts.setup) this.opts.setup(m);
    this.m = m; this.readonly = false;
    for (const [pin, v] of Object.entries(this.inputs)) if (v !== null) m.drive(pin, v);
    for (const [ch, v] of Object.entries(this.analog)) m.analog[ch] = v;
    for (const f of this.faults) this.applyFault(f);
    this.syncBreaks(); this.prevRegs = {}; this.la = { from: 0, to: null, cursors: [] };
    this.refresh(true);
  }
  // Mostra un'esecuzione già conclusa (per esempio lo scenario della verifica che è fallito)
  showRun(m, r, label) {
    this.pause(); this.m = m; this.r = r; this.readonly = true; this.la = { from: 0, to: null, cursors: [] };
    this.status(`Stai osservando l'esecuzione della verifica: ${label}. Premi Reset per tornare all'esecuzione interattiva.`, 'info');
    this.refresh(true);
  }
  syncBreaks() {
    if (!this.m || !this.r) return;
    const set = new Set(); for (const l of this.editor.breaks) { const a = this.r.addrOfLine.get(l); if (a !== undefined) set.add(a); }
    this.m.cpu.breakAt = set;
  }
  start() {
    if (!this.m || this.readonly) { this.reset(); if (!this.m) return; }
    if (this.running) return;
    this.running = true; let last = performance.now();
    const loop = now => {
      if (!this.running) return;
      // tempo reale: si esegue il tempo simulato corrispondente al tempo trascorso (al massimo 1 s per volta),
      // in fette, senza bloccare il browser per più di ~30 ms
      const dt = Math.min(1, (now - last) / 1000); last = now;
      const cpu = this.m.cpu;
      let todo = this.speed >= 1000 ? Infinity : Math.max(1, Math.round(this.m.fcpu * dt * this.speed));
      const t0 = performance.now();
      while (todo > 0 && performance.now() - t0 < 30 && !cpu.halted) {
        const n = Math.min(todo, 200000), c0 = cpu.cycles;
        cpu.run(n); todo -= cpu.cycles - c0;
        if (cpu.hitBreak) break;
      }
      if (cpu.hitBreak) { this.pause(); this.status(`Breakpoint alla riga ${this.lineAt(cpu.pc)}.`, 'info'); }
      if (cpu.halted) { this.pause(); this.status(this.haltText(), cpu.haltReason === 'BREAK' ? 'info' : 'bad'); }
      this.lag = todo > 0 && todo !== Infinity;
      this.refresh();
      if (this.running) requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }
  pause() { this.running = false; if (this.m) this.refresh(true); }
  haltText() {
    const c = this.m.cpu, r = this.r;
    if (r && c.haltReason === 'BREAK' && r.debug.divZero !== null && c.pc - 1 === r.debug.divZero) return 'Divisione per zero: il programma si è fermato.';
    if (r && (c.pc === r.debug.stop || c.pc === r.debug.stop + 1)) return 'main() è terminata: il microcontrollore resta fermo nel ciclo __stop_program.';
    return 'Esecuzione fermata: ' + (c.haltReason || '');
  }
  lineAt(pc) { return this.r && this.r.lineOf.get(pc); }
  step() { if (!this.m) this.reset(); if (!this.m) return; this.pause(); this.m.cpu.step(); this.refresh(true); }
  stepLine() {
    if (!this.m) this.reset(); if (!this.m) return; this.pause();
    const c = this.m.cpu, l0 = this.lineAt(c.pc); let n = 0;
    do { c.step(); n++; } while (n < 2e6 && !c.halted && (this.lineAt(c.pc) === undefined || this.lineAt(c.pc) === l0));
    this.refresh(true);
  }

  // ---------- guasti ----------
  applyFault(f) {
    const m = this.m; if (!m) return;
    if (f.kind === 'stuck') m.drive(f.pin, f.level);
    if (f.kind === 'open') m.drive(f.pin, null);
    if (f.kind === 'vcc') { m.atMs(m.ms + f.at, x => x.setVcc(f.v)); m.atMs(m.ms + f.at + f.dur, x => x.setVcc(f.back)); }
    if (f.kind === 'analog') {
      const base = this.analog[f.ch] !== undefined ? this.analog[f.ch] : 0; let seed = 12345;
      const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff - 0.5; };
      m.analog[f.ch] = f.mode === 'aperto' ? 0 : f.mode === 'corto-5V' ? 5 : f.mode === 'rumore' ? () => Math.max(0, Math.min(5, base + rnd() * f.amp)) : t => Math.max(0, Math.min(5, base + f.amp * t));
    }
  }

  // ---------- aggiornamento delle viste ----------
  refresh(force) {
    const now = performance.now();
    if (!force && now - (this.lastDraw || 0) < 100) return;
    this.lastDraw = now;
    for (const b of this.tabs.children) b.classList.toggle('on', b.dataset.v === this.view);
    const m = this.m;
    this.clock.textContent = m ? `t = ${num(m.ms, 3)} ms · ${m.cpu.cycles.toLocaleString('it-IT')} cicli${this.running ? (this.lag ? ' · in esecuzione, più lento del tempo reale' : ' · in esecuzione') : ''}` : '';
    if (m && this.r) { const l = this.lineAt(m.cpu.pc); this.editor.mark('pc', l ? [l] : []); if (!this.running && l && force) this.editor.scrollTo(l); }
    // non ridisegnare mentre lo studente usa un controllo della vista (menu, cursore, campo di testo)
    const ae = document.activeElement;
    if (!force && ae && this.views.contains(ae) && /SELECT|INPUT|TEXTAREA/.test(ae.tagName)) return;
    const v = this['v_' + this.view];
    if (!m) { this.views.replaceChildren(h('div.empty', 'Compila il programma per avviare il microcontrollore virtuale.')); return; }
    const keepScroll = this.views.scrollTop;
    this.views.replaceChildren(v.call(this, m));
    this.views.scrollTop = keepScroll;
  }

  v_scheda(m) {
    const rows = PINS.map(name => {
      const p = m.pin(name), L = p[0], b = +p.slice(1), port = m.gpio.ports[L];
      const lv = port.level[b], out = m.gpio.isOutput(p) || (port.override[b] && port.override[b].out);
      const by = port.override[b] && port.override[b].by;
      const pull = !out && ((m.cpu.data[port.port] >> b) & 1);
      const ext = port.ext[b];
      const mode = out ? (by ? `uscita (${by})` : 'uscita') : (pull ? 'ingresso, pull-up' : 'ingresso');
      const ctrl = [];
      if (!out && !this.readonly) {
        const set = v => { this.inputs[name] = v; m.drive(name, v); this.refresh(true); };
        ctrl.push(h('select.mini', { onchange: e => set(e.target.value === '' ? null : +e.target.value) },
          h('option', { value: '', selected: ext === null }, 'scollegato'), h('option', { value: '0', selected: ext === 0 }, 'a GND (0)'), h('option', { value: '1', selected: ext === 1 }, 'a 5 V (1)')));
        ctrl.push(h('button.mini', { onpointerdown: () => { m.drive(name, 0); this.refresh(true); window.addEventListener('pointerup', () => { const v = this.inputs[name] === undefined ? null : this.inputs[name]; m.drive(name, v); this.refresh(true); }, { once: true }); }, title: 'Pulsante verso GND: premuto finché tieni premuto' }, 'premi'));
      }
      if (name[0] === 'A' && !this.readonly) {
        const ch = +name.slice(1); const cur = typeof m.analog[ch] === 'number' ? m.analog[ch] : (this.analog[ch] || 0);
        ctrl.push(h('input.mini', { type: 'range', min: 0, max: 5, step: 0.01, value: cur, oninput: e => { this.analog[ch] = +e.target.value; m.analog[ch] = +e.target.value; e.target.nextSibling.textContent = num(+e.target.value) + ' V'; } }), h('span.mono', num(cur) + ' V'));
      }
      return h('tr', h('td.mono', name), h('td.mono.dim', 'P' + p), h('td', h('span.led' + (lv === 1 ? '.on' : lv === -1 ? '.float' : ''), { title: lv === -1 ? 'flottante' : String(lv) })), h('td', mode), h('td', ctrl));
    });
    const d13 = m.gpio.ports.B.level[5] === 1;
    const diag = m.cpu.diagnostics.slice(-8).map(d => h('div.diag.' + d.kind, `${d.kind}: ${d.msg}`));
    return h('div',
      h('div.board-head', h('span.led.big' + (d13 ? '.on' : '')), ' LED «L» della scheda su D13 (PB5)', h('span.dim', ` · VCC ${num(m.vcc, 2)} V`)),
      h('table.grid', h('tr', ['Pin', 'Porta', 'Livello', 'Modo', 'Ingresso esterno'].map(t => h('th', t))), rows),
      diag.length ? h('div.panel', h('h4', 'Diagnosi dell\'emulatore'), diag) : null,
      h('p.dim.small', 'I livelli sono quelli calcolati dall\'emulatore da DDRx, PORTx, pull-up, periferiche e segnali esterni. Un ingresso flottante sul chip vero legge valori casuali: qui legge 0 e viene segnalato.'));
  }

  v_registri(m) {
    const c = m.cpu, regs = ESE.ATMEGA328P.regs;
    const editable = !this.running && !this.readonly;
    const row = r => {
      const v = r.size === 2 ? c.data[r.addr] | (c.data[r.addr + 1] << 8) : c.data[r.addr];
      const changed = this.prevRegs[r.name] !== undefined && this.prevRegs[r.name] !== v; this.prevRegs[r.name] = v;
      const names = []; for (const [n, b] of Object.entries(r.bits || {})) names[b] = n;
      const cells = r.size === 2 ? [h('td.mono', { colspan: 8 }, bin(v, 16))] : [7, 6, 5, 4, 3, 2, 1, 0].map(b => h('td.bit' + ((v >> b) & 1 ? '.one' : '') + (editable ? '.ed' : ''), {
        title: (names[b] || 'bit ' + b) + (editable ? ' — clic per invertire (scrittura come da debugger: gli effetti collaterali del registro avvengono davvero)' : ''),
        onclick: editable ? () => { c.write(r.addr, c.data[r.addr] ^ (1 << b)); this.refresh(true); } : null,
      }, h('div.bn', names[b] || b), (v >> b) & 1));
      return h('tr' + (changed ? '.chg' : ''), h('td.mono', r.name), h('td.mono.dim', hex(r.addr, 2)), h('td.mono', r.size === 2 ? hex(v, 4) : hex(v)), cells);
    };
    const sreg = c.data[0x5F];
    const cpu = h('div.panel',
      h('div.kv', h('span', 'PC'), h('b.mono', hex(c.pc * 2, 4) + ` (parola ${c.pc})`), h('span', 'SP'), h('b.mono', hex(c.sp, 4)), h('span', 'Cicli'), h('b.mono', c.cycles.toLocaleString('it-IT')), h('span', 'Riga C'), h('b.mono', this.lineAt(c.pc) || '—')),
      h('div.flags', ESE.SREG_BITS.map((f, i) => h('span.flag' + ((sreg >> i) & 1 ? '.on' : ''), { title: 'SREG bit ' + i }, f)).reverse()),
      h('div.rf', Array.from({ length: 32 }, (_, i) => h('span.mono', { title: 'r' + i }, h('i', 'r' + i), hex(c.data[i])))));
    const groups = GROUPS.map(([t, re]) => { const rs = regs.filter(r => re.test(r.name) && !(r.size === 1 && regs.some(x => x.size === 2 && (x.addr === r.addr || x.addr + 1 === r.addr) && /^(TCNT1|OCR1A|OCR1B|ICR1|ADC|UBRR0|EEAR)$/.test(x.name)))); return rs.length ? h('details.reg', { open: /CPU|Porta B|Timer|ADC|USART/.test(t) }, h('summary', t), h('table.regs', rs.map(row))) : null; });
    return h('div', cpu, groups, h('p.dim.small', 'Nomi e indirizzi dei registri generati dagli header della avr-libc (iom328p.h). Le righe evidenziate sono cambiate dall\'ultimo aggiornamento.'));
  }

  v_memoria(m) {
    const c = m.cpu, r = this.r, L = r.layout, top = ESE.ATMEGA328P.RAMEND + 1, start = 0x100, W = 640;
    const x = a => (a - start) / (top - start) * W;
    const bar = s('svg', { viewBox: `0 0 ${W} 46`, class: 'membar' },
      s('rect', { x: 0, y: 6, width: W, height: 24, class: 'free' }),
      s('rect', { x: x(L.dataStart), y: 6, width: x(L.dataEnd) - x(L.dataStart), height: 24, class: 'data' }),
      s('rect', { x: x(L.dataEnd), y: 6, width: x(L.bssEnd) - x(L.dataEnd), height: 24, class: 'bss' }),
      s('rect', { x: x(c.minSp + 1), y: 6, width: W - x(c.minSp + 1), height: 24, class: 'stackmax' }),
      s('rect', { x: x(c.sp + 1), y: 6, width: W - x(c.sp + 1), height: 24, class: 'stack' }),
      s('text', { x: 2, y: 44 }, '0x0100'), s('text', { x: W - 44, y: 44 }, '0x08FF'));
    const used = ESE.probe.stackUsed(m);
    const gv = g => {
      if (g.progmem) return '(in Flash)';
      const n = g.size / g.elem, vals = [];
      for (let k = 0; k < Math.min(n, 16); k++) { let v = 0; for (let i = 0; i < Math.min(g.elem, 4); i++) v |= c.data[g.addr + k * g.elem + i] << (8 * i); if (g.signed && g.elem < 4 && (v & (1 << (g.elem * 8 - 1)))) v -= 1 << (g.elem * 8); vals.push(g.elem === 4 ? (g.signed ? v | 0 : v >>> 0) : v); }
      return (n > 1 ? '{ ' + vals.join(', ') + (n > 16 ? ', …' : '') + ' }' : String(vals[0]));
    };
    const fn = r.debug.functions.find(f => c.pc >= f.start && c.pc < f.end);
    const dump = [];
    const from = Math.max(0x100, (c.sp - 48) & ~15);
    for (let a = from; a < Math.min(top, from + 128); a += 16) dump.push(h('div.mono', h('span.dim', hex(a, 4) + '  '), Array.from({ length: 16 }, (_, i) => h('span' + (a + i === c.sp ? '.sp' : a + i > c.sp ? '.stk' : ''), hex(c.data[a + i]).slice(2) + ' '))));
    return h('div',
      h('div.panel', h('h4', 'SRAM (2048 byte, 0x0100–0x08FF)'), bar,
        h('div.legend', h('span.k.data', '.data ' + r.size.data + ' B'), h('span.k.bss', '.bss ' + r.size.bss + ' B'), h('span.k.stack', 'stack ora ' + (ESE.ATMEGA328P.RAMEND - c.sp) + ' B'), h('span.k.stackmax', 'stack massimo ' + used + ' B'), h('span.k.free', 'libera ' + (c.minSp + 1 - L.bssEnd) + ' B')),
        h('p.dim.small', 'Non c\'è heap: ese-cc non fornisce malloc. Lo stack cresce dall\'alto (RAMEND) verso le variabili globali; il massimo raggiunto è misurato durante l\'esecuzione.')),
      h('div.panel', h('h4', 'Flash'), h('p', `${r.size.flash} byte usati su 32768 (testo ${r.size.text} B + copia iniziale di .data ${r.size.data} B). EEPROM: 1024 byte.`)),
      h('div.panel', h('h4', 'Variabili globali'), h('table.grid', h('tr', ['Nome', 'Tipo', 'Indirizzo', 'Byte', 'Valore'].map(t => h('th', t))),
        r.debug.globals.map(g => h('tr', h('td.mono', g.name + (g.volatile ? ' (volatile)' : '')), h('td.mono', g.type), h('td.mono', g.progmem ? 'Flash ' + hex(g.addr, 4) : hex(g.addr, 4)), h('td', g.size), h('td.mono', gv(g))))),
        r.debug.globals.length ? null : h('p.dim', 'Nessuna variabile globale.')),
      fn ? h('div.panel', h('h4', `Funzione corrente: ${fn.name}`), fn.locals.length || fn.params.length ? h('p.dim.small', 'Variabili locali e parametri vivono nello stack frame (puntato da Y = r29:r28) o nei registri.') : null) : null,
      h('div.panel', h('h4', 'SRAM intorno allo stack pointer'), dump));
  }

  // ---------- analizzatore logico ----------
  v_segnali(m) {
    const fc = m.fcpu, total = m.ms;
    const tr = m.gpio.trace;
    const used = [...new Set(tr.map(e => e.pin))];
    const names = PINS.filter(n => used.includes(m.pin(n)));
    if (!this.la.pins) this.la.pins = names.slice(0, 8);
    for (const n of names) if (!this.la.pins.includes(n) && this.la.pins.length < 8 && !this.la.userPicked) this.la.pins.push(n);
    const to = this.la.to === null ? total : Math.min(this.la.to, total), from = Math.max(0, Math.min(this.la.from, to - 0.001));
    const W = 760, LH = 34, X0 = 70, H = LH * this.la.pins.length + 30;
    const tx = t => X0 + (t - from) / (to - from) * (W - X0 - 8);
    const kids = [];
    // griglia temporale
    const span = to - from, step = Math.pow(10, Math.floor(Math.log10(span / 6))); const st = span / step > 30 ? step * 5 : span / step > 12 ? step * 2 : step;
    for (let t = Math.ceil(from / st) * st; t <= to; t += st) kids.push(s('line', { x1: tx(t), x2: tx(t), y1: 0, y2: H - 18, class: 'grid' }), s('text', { x: tx(t) + 2, y: H - 4, class: 'tl' }, si(t / 1000, 's')));
    this.la.pins.forEach((name, i) => {
      const p = m.pin(name), y0 = i * LH + 8, yH = y0 + 4, yL = y0 + LH - 12;
      kids.push(s('text', { x: 4, y: y0 + 16, class: 'ch' }, name), s('text', { x: 36, y: y0 + 16, class: 'chd' }, p));
      let lv = ESE.probe.levelAt(m, p, from), t = from; let d = '';
      const yv = v => v === 1 ? yH : v === 0 ? yL : (yH + yL) / 2;
      d += `M${tx(from)},${yv(lv)}`;
      let drawn = 0;
      for (const e of tr) {
        if (e.pin !== p) continue; const te = e.cycle * 1000 / fc; if (te <= from) continue; if (te > to) break;
        d += `H${tx(te)}V${yv(e.level)}`; lv = e.level; t = te; if (++drawn > 4000) break;
      }
      d += `H${tx(to)}`;
      kids.push(s('path', { d, class: 'wave' + (drawn > 4000 ? ' dense' : '') }));
      void t;
    });
    // decodifica UART sul pin TXD
    if (this.la.pins.includes('D1')) {
      const i = this.la.pins.indexOf('D1'), y0 = i * LH + 8;
      for (const b of m.usart.sent) { const a = b.cycle * 1000 / fc, e = b.end * 1000 / fc; if (e < from || a > to) continue; const ch = b.byte >= 32 && b.byte < 127 ? `'${String.fromCharCode(b.byte)}'` : hex(b.byte); kids.push(s('rect', { x: tx(a), y: y0 - 2, width: Math.max(1, tx(e) - tx(a)), height: LH - 10, class: 'dec' }), s('text', { x: tx(a) + 2, y: y0 + 10, class: 'dect' }, ch)); }
    }
    for (const [k, c] of this.la.cursors.entries()) kids.push(s('line', { x1: tx(c), x2: tx(c), y1: 0, y2: H - 18, class: 'cursor c' + k }));
    const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'la' }, kids);
    const toT = ev => { const r = svg.getBoundingClientRect(); return from + ((ev.clientX - r.left) / r.width * W - X0) / (W - X0 - 8) * (to - from); };
    svg.addEventListener('wheel', ev => { ev.preventDefault(); const t = toT(ev), k = ev.deltaY > 0 ? 1.4 : 1 / 1.4; this.la.from = Math.max(0, t - (t - from) * k); this.la.to = Math.min(total, t + (to - t) * k); this.refresh(true); }, { passive: false });
    svg.addEventListener('click', ev => { const t = toT(ev); if (t < from) return; this.la.cursors = this.la.cursors.length >= 2 ? [t] : [...this.la.cursors, t]; this.refresh(true); });
    const cur = this.la.cursors;
    const meas = this.la.pins.map(n => { const sg = ESE.probe.signal(m, m.pin(n), from, to); return h('tr', h('td.mono', n), h('td', sg.edges), h('td', sg.freqHz ? si(sg.freqHz, 'Hz', 5) : '—'), h('td', sg.periodMs ? si(sg.periodMs / 1000, 's', 5) : '—'), h('td', sg.highMs !== null ? si(sg.highMs / 1000, 's', 4) : '—'), h('td', sg.dutyPct !== null ? num(sg.dutyPct, 2) + ' %' : '—'), h('td', sg.jitterUs !== null ? si(sg.jitterUs / 1e6, 's', 3) : '—')); });
    const picker = h('div.pick', names.length ? names.map(n => h('label', h('input', { type: 'checkbox', checked: this.la.pins.includes(n), onchange: e => { this.la.userPicked = true; this.la.pins = e.target.checked ? [...this.la.pins, n] : this.la.pins.filter(x => x !== n); this.la.pins.sort((a, b) => PINS.indexOf(a) - PINS.indexOf(b)); this.refresh(true); } }), n)) : h('span.dim', 'Nessun pin ha ancora cambiato livello.'));
    return h('div',
      h('div.row', h('button.btn.small', { onclick: () => { this.la = { ...this.la, from: 0, to: null }; this.refresh(true); } }, 'Tutto'), h('button.btn.small', { onclick: () => { const c = (from + to) / 2, w = (to - from) / 4; this.la.from = c - w; this.la.to = c + w; this.refresh(true); } }, 'Zoom +'), h('span.dim.small', ' rotella: zoom · clic: cursori A/B'), cur.length === 2 ? h('b.mono', ` Δt = ${si(Math.abs(cur[1] - cur[0]) / 1000, 's', 5)} · 1/Δt = ${si(1000 / Math.abs(cur[1] - cur[0]), 'Hz', 4)}`) : null),
      picker, svg,
      m.gpio.truncatedBefore ? h('p.warn.small', `La traccia conserva solo gli eventi più recenti: prima di ${num(m.gpio.truncatedBefore * 1000 / fc, 3)} ms i dati sono stati scartati.`) : null,
      h('table.grid', h('tr', ['Canale', 'Fronti', 'Frequenza', 'Periodo', 'Livello alto', 'Duty', 'Jitter'].map(t => h('th', t))), meas),
      h('p.dim.small', 'Misure calcolate dalla traccia dei pin registrata dall\'emulatore, con la risoluzione di un ciclo di clock (62,5 ns). Sono tempi simulati, non misure su hardware.'));
  }

  // ---------- oscilloscopio ----------
  v_oscilloscopio(m) {
    const o = this.osc = this.osc || { ch: ['D9', 'A0'], div: 0.5, rc: 0, trig: true };
    const total = m.ms, span = o.div * 10;
    const fc = m.fcpu, vcc = m.vcc;
    // istante di trigger: primo fronte di salita del canale 1 nell'ultima finestra disponibile
    let t0 = Math.max(0, total - span);
    if (o.trig && o.ch[0][0] === 'D') { const p = m.pin(o.ch[0]); const ups = m.gpio.trace.filter(e => e.pin === p && e.level === 1).map(e => e.cycle * 1000 / fc).filter(t => t <= total - span); if (ups.length) t0 = ups[ups.length - 1]; }
    const N = 600, W = 760, H = 260;
    const series = o.ch.map(name => {
      if (!name) return null;
      const out = new Array(N);
      if (name[0] === 'A' && m.analog[+name.slice(1)] !== undefined) { const src = m.analog[+name.slice(1)]; for (let i = 0; i < N; i++) { const t = (t0 + span * i / N) / 1000; out[i] = typeof src === 'function' ? src(t) : src; } return out; }
      const p = m.pin(name); const ev = m.gpio.trace.filter(e => e.pin === p);
      let k = 0, lv = m.gpio.initial[p];
      for (; k < ev.length && ev[k].cycle * 1000 / fc <= t0; k++) lv = ev[k].level;
      let y = (lv === 1 ? vcc : 0);
      // filtro RC del primo ordine applicato al segnale digitale (simulato): mostra la media di un PWM
      const tau = o.rc / 1000; const dt = span / N / 1000;
      if (tau > 0) { // pre-carica: parte dal valor medio dell'ultimo periodo visibile
        const sg = ESE.probe.signal(m, p, Math.max(0, t0 - 20), t0); if (sg.dutyPct !== null) y = vcc * sg.dutyPct / 100;
      }
      for (let i = 0; i < N; i++) {
        const t = t0 + span * i / N;
        while (k < ev.length && ev[k].cycle * 1000 / fc <= t) lv = ev[k++].level;
        const v = lv === 1 ? vcc : lv === -1 ? NaN : 0;
        y = tau > 0 ? y + (v - y) * (1 - Math.exp(-dt / tau)) : v; out[i] = y;
      }
      return out;
    });
    const yv = v => H - 10 - v / 5.5 * (H - 20);
    const kids = [];
    for (let i = 0; i <= 10; i++) kids.push(s('line', { x1: i * W / 10, x2: i * W / 10, y1: 0, y2: H, class: 'grid' }));
    for (let v = 0; v <= 5; v++) kids.push(s('line', { x1: 0, x2: W, y1: yv(v), y2: yv(v), class: 'grid' }), s('text', { x: 3, y: yv(v) - 2, class: 'tl' }, v + ' V'));
    series.forEach((ser, j) => { if (!ser) return; const d = ser.map((v, i) => (Number.isNaN(v) ? 'M' : (i ? 'L' : 'M')) + (i * W / N).toFixed(1) + ',' + yv(Number.isNaN(v) ? 0 : v).toFixed(1)).join(''); kids.push(s('path', { d, class: 'trace t' + j })); });
    const sel = j => h('select', { onchange: e => { o.ch[j] = e.target.value; this.refresh(true); } }, h('option', { value: '' }, '—'), PINS.map(n => h('option', { value: n, selected: o.ch[j] === n }, n)));
    const stats = series.map((ser, j) => { if (!ser) return null; const v = ser.filter(x => !Number.isNaN(x)); if (!v.length) return null; const mean = v.reduce((a, b) => a + b, 0) / v.length; return h('span.k.t' + j, `CH${j + 1} ${o.ch[j]}: media ${num(mean, 3)} V · min ${num(Math.min(...v), 2)} · max ${num(Math.max(...v), 2)}`); });
    return h('div',
      h('div.row', 'CH1 ', sel(0), ' CH2 ', sel(1), ' tempo/div ', h('select', { onchange: e => { o.div = +e.target.value; this.refresh(true); } }, [0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1, 5, 10, 50, 100].map(v => h('option', { value: v, selected: v === o.div }, si(v / 1000, 's')))),
        ' filtro RC ', h('select', { onchange: e => { o.rc = +e.target.value; this.refresh(true); } }, [[0, 'nessuno'], [0.1, 'τ = 0,1 ms'], [1, 'τ = 1 ms'], [10, 'τ = 10 ms']].map(([v, t]) => h('option', { value: v, selected: v === o.rc }, t))),
        h('label', h('input', { type: 'checkbox', checked: o.trig, onchange: e => { o.trig = e.target.checked; this.refresh(true); } }), ' trigger sul fronte di salita di CH1')),
      s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'scope' }, kids), h('div.legend', stats),
      h('p.dim.small', 'Simulazione didattica: i pin digitali sono rappresentati come livelli ideali 0 V / VCC (senza tempi di salita né rumore), gli ingressi analogici con la tensione imposta dal banco o dallo scenario. Il filtro RC è un passa-basso del primo ordine calcolato numericamente sulla traccia del pin.'));
  }

  v_interrupt(m) {
    const log = m.irqLog, fc = m.fcpu;
    if (!log.length) return h('div.empty', 'Nessun interrupt servito finora.');
    const names = [...new Set(log.map(x => x.name))];
    const to = m.ms, from = Math.max(0, to - (this.irqSpan || 20));
    const W = 760, LH = 26, X0 = 120, H = names.length * LH + 24;
    const tx = t => X0 + (t - from) / (to - from) * (W - X0 - 6);
    const kids = names.map((n, i) => s('text', { x: 4, y: i * LH + 18, class: 'ch' }, n));
    let drawn = 0;
    for (const e of log) { const a = e.enter * 1000 / fc; if (a < from) continue; const b = (e.exit === null ? m.cpu.cycles : e.exit) * 1000 / fc; const i = names.indexOf(e.name); kids.push(s('rect', { x: tx(a), y: i * LH + 5, width: Math.max(1.5, tx(b) - tx(a)), height: LH - 10, class: 'irq' + (e.depth > 1 ? ' nested' : '') })); if (e.raisedAt !== null) kids.push(s('line', { x1: tx(e.raisedAt * 1000 / fc), x2: tx(a), y1: i * LH + 13, y2: i * LH + 13, class: 'lat' })); if (++drawn > 3000) break; }
    kids.push(s('text', { x: X0, y: H - 4, class: 'tl' }, si(from / 1000, 's')), s('text', { x: W - 60, y: H - 4, class: 'tl' }, si(to / 1000, 's')));
    const rows = names.map(n => { const L = ESE.probe.irqLatencyCycles(m, n), D = ESE.probe.isrDurationCycles(m, n); const cnt = log.filter(x => x.name === n).length; return h('tr', h('td.mono', n), h('td', cnt), h('td', L ? `${L.min}–${L.max} cicli (${num(L.max / 16, 2)} µs max)` : '—'), h('td', D ? `${D.min}–${D.max} cicli (${num(D.max / 16, 2)} µs max)` : '—')); });
    return h('div',
      h('div.row', 'Finestra ', h('select', { onchange: e => { this.irqSpan = +e.target.value; this.refresh(true); } }, [0.1, 1, 5, 20, 100, 1000].map(v => h('option', { value: v, selected: v === (this.irqSpan || 20) }, si(v / 1000, 's'))))),
      s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'irqtl' }, kids),
      h('table.grid', h('tr', ['Vettore', 'Volte', 'Latenza (dal flag all\'ingresso)', 'Durata della ISR'].map(t => h('th', t))), rows),
      h('p.dim.small', 'La latenza parte dall\'istante in cui la periferica alza il flag e arriva alla prima istruzione del vettore (4 cicli di ingresso compresi); la durata va dall\'ingresso al RETI. Valori in cicli simulati.'));
  }

  v_seriale(m) {
    const out = m.uartText();
    const inp = h('input.mono', { placeholder: 'testo da inviare al pin RXD (PD0)' });
    const baud = h('select', [300, 1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200].map(b => h('option', { value: b, selected: b === 9600 }, b)));
    const nl = h('select', h('option', { value: '\n' }, 'LF'), h('option', { value: '\r\n' }, 'CR LF'), h('option', { value: '' }, 'nessuno'));
    const u = m.usart, ubrr = m.reg('UBRR0L') | (m.reg('UBRR0H') << 8), u2x = (m.reg('UCSR0A') >> 1) & 1;
    const fw = Math.round(m.fcpu / ((u2x ? 8 : 16) * (ubrr + 1)));
    void u;
    return h('div',
      h('div.panel', h('h4', 'Terminale (byte trasmessi da TXD)'), h('pre.term', out || ' '),
        h('p.dim.small', `Il firmware ha configurato UBRR0 = ${ubrr}${u2x ? ' con U2X0' : ''}: circa ${fw} baud. ${m.usart.sent.length} byte trasmessi.`)),
      this.readonly ? null : h('div.row', inp, ' baud ', baud, ' fine riga ', nl, h('button.btn', { onclick: () => { m.uartSend(inp.value + nl.value, +baud.value); inp.value = ''; if (!this.running) this.status('Byte in coda sul pin RXD: premi Esegui per farli ricevere.', 'info'); } }, 'Invia')),
      h('p.dim.small', 'L\'invio genera la forma d\'onda sul pin RXD con il baud scelto: se non coincide con quello configurato dal firmware, i caratteri ricevuti saranno sbagliati, come su una linea reale.'));
  }

  v_assembly(m) {
    const r = this.r, c = m.cpu;
    const names = {}; for (const x of ESE.ATMEGA328P.regs) if (x.size === 1) names[x.addr] = x.name;
    const fn = r.debug.functions.find(f => c.pc >= f.start && c.pc < f.end) || r.debug.functions.find(f => f.name === 'main');
    const from = Math.max(0, Math.min(c.pc - 20, fn ? fn.start : 0)), to = Math.min(r.size.text >> 1, Math.max(c.pc + 30, from + 50));
    const list = ESE.Asm.disassemble(c.flash, from, to, names);
    const lines = this.source.split('\n'); let lastLine = null;
    const sym = {}; for (const [k, v] of Object.entries(r.symbols)) if (!k.startsWith('.') && v % 2 === 0) sym[v >> 1] = sym[v >> 1] || k;
    const rows = [];
    for (const d of list) {
      const l = r.lineOf.get(d.addr);
      if (sym[d.addr]) rows.push(h('div.asm-sym', sym[d.addr] + ':'));
      if (l && l !== lastLine) { rows.push(h('div.asm-src', `${l}: ${(lines[l - 1] || '').trim()}`)); lastLine = l; }
      const bp = c.breakAt && c.breakAt.has(d.addr);
      rows.push(h('div.asm' + (d.addr === c.pc ? '.pc' : '') + (bp ? '.bp' : ''), h('span.dim', hex(d.addr * 2, 4) + '  '), h('span.dim', d.words.map(w => hex(w, 4).slice(2)).join(' ').padEnd(10) + ' '), d.text));
    }
    return h('div', h('div.panel', h('h4', fn ? `Funzione ${fn.name}` : 'Codice'), h('div.asmlist', rows)), h('p.dim.small', 'Disassemblato direttamente dalla Flash dell\'emulatore (formato di avr-objdump). Le righe in corsivo sono il sorgente C da cui provengono le istruzioni.'));
  }

  v_guasti(m) {
    const list = h('div', this.faults.length ? this.faults.map((f, i) => h('div.fault', h('span', this.faultText(f)), h('button.mini', { onclick: () => { this.faults.splice(i, 1); this.reset(); } }, 'rimuovi'))) : h('p.dim', 'Nessun guasto attivo.'));
    const pin = h('select', PINS.map(n => h('option', n)));
    const kind = h('select', h('option', { value: 'stuck0' }, 'bloccato a 0 (corto a GND)'), h('option', { value: 'stuck1' }, 'bloccato a 1 (corto a 5 V)'), h('option', { value: 'open' }, 'aperto (filo interrotto)'));
    const ach = h('select', [0, 1, 2, 3, 4, 5].map(n => h('option', { value: n }, 'A' + n)));
    const amode = h('select', ['aperto', 'corto-5V', 'rumore', 'deriva'].map(x => h('option', x)));
    const amp = h('input', { type: 'number', value: 0.5, step: 0.1, style: { width: '5em' } });
    const vcc = h('input', { type: 'number', value: 2.5, step: 0.1, style: { width: '5em' } }), vat = h('input', { type: 'number', value: 10, style: { width: '5em' } }), vdur = h('input', { type: 'number', value: 5, style: { width: '5em' } });
    const add = f => { this.faults.push(f); this.reset(); };
    return h('div',
      h('div.panel', h('h4', 'Guasti attivi (applicati a ogni reset)'), list),
      h('div.panel', h('h4', 'Pin'), h('div.row', pin, kind, h('button.btn.small', { onclick: () => add(kind.value === 'open' ? { kind: 'open', pin: pin.value } : { kind: 'stuck', pin: pin.value, level: kind.value === 'stuck1' ? 1 : 0 }) }, 'Inietta'))),
      h('div.panel', h('h4', 'Ingresso analogico'), h('div.row', ach, amode, ' ampiezza (V o V/s) ', amp, h('button.btn.small', { onclick: () => add({ kind: 'analog', ch: +ach.value, mode: amode.value, amp: +amp.value }) }, 'Inietta'))),
      h('div.panel', h('h4', 'Alimentazione'), h('div.row', 'VCC a ', vcc, ' V dopo ', vat, ' ms per ', vdur, ' ms', h('button.btn.small', { onclick: () => add({ kind: 'vcc', v: +vcc.value, at: +vat.value, dur: +vdur.value, back: 5 }) }, 'Inietta')),
        h('p.dim.small', 'Sotto 2,7 V interviene il brown-out (livello BODLEVEL assunto): il chip resta in reset e riparte quando la tensione torna sopra soglia.')),
      h('div.panel', h('h4', 'Diagnosi registrate'), m.cpu.diagnostics.length ? m.cpu.diagnostics.slice(-30).map(d => h('div.diag.' + d.kind, `${num(d.cycle / 16000, 3)} ms · ${d.kind}: ${d.msg}`)) : h('p.dim', 'Nessuna.'), m.resets.length ? h('p', 'Reset: ' + m.resets.map(x => `${x.cause} a ${num(x.cycle / 16000, 2)} ms`).join(', ')) : null));
  }
  faultText(f) {
    if (f.kind === 'stuck') return `${f.pin} bloccato a ${f.level}`;
    if (f.kind === 'open') return `${f.pin} aperto`;
    if (f.kind === 'analog') return `A${f.ch}: ${f.mode}${f.mode === 'rumore' || f.mode === 'deriva' ? ' ' + f.amp : ''}`;
    if (f.kind === 'vcc') return `VCC a ${f.v} V da ${f.at} ms per ${f.dur} ms`;
    return f.kind;
  }
}

ESE.Workbench = Workbench;
ESE.Editor = Editor;
})(typeof globalThis !== 'undefined' ? globalThis : this);
