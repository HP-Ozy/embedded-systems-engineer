'use strict';
const { test, uguale, vero } = require('./harness');
const ESE = require('../tools/load').load();
const { CASES, source, expectedBytes } = require('./compiler-cases');

function runC(src, cycles = 3e6) {
  const r = ESE.cc.compile(src);
  if (!r.ok) throw new Error('non compila: ' + r.errors.map(e => `riga ${e.line}: ${e.msg}`).join('; '));
  const m = new ESE.Atmega328p(); ESE.cc.load(m, r);
  m.cpu.run(cycles);
  return { m, r };
}

for (const c of CASES) {
  test(`compilatore: ${c.name}`, () => {
    const { m } = runC(source(c));
    uguale(m.debugOut, expectedBytes(c));
    vero(!m.cpu.diagnostics.some(d => d.kind === 'stack' || d.kind === 'opcode'), JSON.stringify(m.cpu.diagnostics));
  });
}

const err = (src, re) => { const r = ESE.cc.compile(src); vero(!r.ok, 'doveva dare errore'); vero(re.test(r.errors[0].msg + ' ' + (r.errors[0].hint || '')), r.errors[0].msg); return r.errors[0]; };
const M = b => `#include <avr/io.h>\n#include <stdint.h>\nint main(void) {\n${b}\n}\n`;

test('compilatore: errori spiegati in italiano', () => {
  uguale(err(M('uint8_t x = 5\nx++;'), /punto e virgola/).line, 4);
  err(M('pinMode(13, 1);'), /API Arduino/);
  err(M('digitalWrite(13, 1);'), /PORTB/);
  err(M('float t = 1.5;'), /virgola mobile/);
  err('#include <Arduino.h>\nint main(void){}', /C\+\+/);
  err(M('uint8_t a[3]; a[3] = 1;'), /cella|celle da 0 a 2/);
  err(M('const uint8_t k = 1; k = 2;'), /const/);
  err(M('_delay_ms(10);'), /util\/delay\.h/);
  err('#include <util/delay.h>\nint main(void){ int t = 5; _delay_ms(t); }', /costante/);
  err(M('contatore = 1;'), /non è stato dichiarato/);
  err(M('goto fine;'), /goto/);
  err('int main(void) { return 0; }\nvoid f(void) { g(); }', /non è stato dichiarato|dichiarata/);
});

test('compilatore: avvisi didattici', () => {
  const r = ESE.cc.compile(`#include <avr/io.h>\n#include <avr/interrupt.h>\n#include <stdint.h>\nuint8_t flag;\nISR(INT0_vect) { flag = 1; }\nint main(void) { while (!flag) { } return 0; }\n`);
  vero(r.ok); vero(r.warnings.some(w => /volatile/.test(w.msg)), 'avviso su volatile');
  const r2 = ESE.cc.compile(M('uint32_t x = 1 << 20; (void)x;'));
  vero(r2.warnings.some(w => /16/.test(w.msg + w.hint)), 'avviso sullo spostamento oltre int');
  const r3 = ESE.cc.compile(M('uint8_t x = 300; (void)x;'));
  vero(r3.warnings.some(w => /300/.test(w.msg)), 'avviso sul troncamento');
});

test('compilatore: PORTB |= _BV(n) diventa sbi, come in avr-gcc', () => {
  const r = ESE.cc.compile(M('DDRB |= _BV(PB5); PORTB &= ~_BV(PB5); if (PIND & _BV(PD2)) PORTB |= 1;'));
  vero(/sbi 0x4, 5/.test(r.asm), 'sbi DDRB'); vero(/cbi 0x5, 5/.test(r.asm), 'cbi PORTB'); vero(/sbi[cs] 0x9, 2/.test(r.asm), 'sbis/sbic PIND');
});

test('compilatore: _delay_ms dura esattamente i cicli attesi', () => {
  for (const ms of [1, 7, 250]) {
    const r = ESE.cc.compile(`#include <avr/io.h>\n#include <util/delay.h>\nint main(void) { DDRB = 1; PORTB = 1; _delay_ms(${ms}); PORTB = 0; while (1) { } }\n`);
    const m = new ESE.Atmega328p(); ESE.cc.load(m, r); m.runMs(ms + 2);
    const t = m.gpio.trace.filter(e => e.pin === 'B0');
    const width = t[2].cycle - t[1].cycle;   // t[0] è il pin che diventa uscita
    vero(Math.abs(width - ms * 16000) <= 2, `${ms} ms: ${width} cicli`);
  }
});

test('compilatore: mappa della memoria e codice di avvio', () => {
  const r = ESE.cc.compile('#include <stdint.h>\nuint8_t a = 7; uint16_t b; uint8_t buf[100];\nint main(void) { return a; }\n');
  uguale(r.size.data, 1); uguale(r.size.bss, 102); uguale(r.layout.dataStart, 0x100);
  const m = new ESE.Atmega328p(); ESE.cc.load(m, r); m.cpu.run(2000);
  uguale(m.cpu.data[0x100], 7, '.data copiata');
  vero(m.cpu.pc === r.debug.stop || m.cpu.pc === r.debug.stop + 1, 'dopo main il chip resta in __stop_program');
});
test('compilatore: offsetof di <stddef.h> è una costante (struct senza padding su AVR)', () => {
  const E = ESE;
  const r = E.cc.compile('#include <avr/io.h>\n#include <stddef.h>\nstruct S { char a; int b; long c; };\nstatic const unsigned int k = offsetof(struct S, c);\nint main(void) { GPIOR0 = offsetof(struct S, b); GPIOR0 = k; while (1) { } }');
  vero(r.ok, JSON.stringify(r.errors[0]));
  const m = new E.Atmega328p(); E.cc.load(m, r); m.runMs(1);
  uguale(m.debugOut, [1, 3]);
});
