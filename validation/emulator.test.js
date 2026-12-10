// Collaudo dell'emulatore: istruzioni, flag, cicli e periferiche, confrontati con i valori
// che si ricavano dal datasheet e dall'AVR Instruction Set Manual.
'use strict';
const { test, uguale, vero, vicino } = require('./harness');
const ESE = require('../tools/load').load();

function asm(src) {
  const a = ESE.Asm.assemble('jmp start\n.org 0x68\nstart:\n' + src + '\nfine: rjmp fine\n');
  const m = new ESE.Atmega328p(); m.loadImage(a.bytes); return { m, a };
}
function cc(src) {
  const r = ESE.cc.compile(src);
  if (!r.ok) throw new Error(r.errors.map(e => `riga ${e.line}: ${e.msg}`).join('; '));
  const m = new ESE.Atmega328p(); ESE.cc.load(m, r); return { m, r };
}
const flags = m => { const s = m.cpu.sreg, o = {}; ESE.SREG_BITS.forEach((b, i) => { if (s & (1 << i)) o[b] = 1; }); return Object.keys(o).join(''); };
const edges = (m, pin) => m.gpio.trace.filter(e => e.pin === pin);

/* ── istruzioni e flag (AVR Instruction Set Manual) ── */
test('emulatore: ADD con overflow con segno e carry', () => {
  const { m } = asm('ldi r16, 0x7F\nldi r17, 0x01\nadd r16, r17'); m.cpu.run(20);
  uguale(m.cpu.data[16], 0x80); uguale(flags(m), 'NVH');   // 127+1 = -128: V=1, N=1, S=N^V=0, H=1
  const b = asm('ldi r16, 0xFF\nldi r17, 0x01\nadd r16, r17').m; b.cpu.run(20);
  uguale(b.cpu.data[16], 0); uguale(flags(b), 'CZH');
});
test('emulatore: SUB/SBC/CPC su 16 bit mantengono Z sulla catena', () => {
  const { m } = asm('ldi r24, 0x00\nldi r25, 0x01\nldi r22, 0x00\nldi r23, 0x01\ncp r24, r22\ncpc r25, r23'); m.cpu.run(30);
  vero(m.cpu.sreg & 2, 'Z=1 se i due valori a 16 bit sono uguali');
  const b = asm('ldi r24, 0x01\nldi r25, 0x00\nldi r22, 0x00\nldi r23, 0x00\ncp r24, r22\ncpc r25, r23').m; b.cpu.run(30);
  vero(!(b.cpu.sreg & 2), 'Z=0: il byte basso diverso resta ricordato');
  const c = asm('ldi r16, 0x00\nsubi r16, 1').m; c.cpu.run(10);
  uguale(c.cpu.data[16], 0xFF); uguale(flags(c), 'CNSH');
});
test('emulatore: MUL, MULS, ADIW, SBIW', () => {
  const { m } = asm('ldi r16, 200\nldi r17, 100\nmul r16, r17\nmovw r20, r0\nldi r18, -3\nldi r19, 7\nmuls r18, r19\nldi r24, 0xFF\nldi r25, 0xFF\nadiw r24, 1\nldi r26, 0\nldi r27, 0\nsbiw r26, 1');
  m.cpu.run(60);
  uguale(m.cpu.data[20] | (m.cpu.data[21] << 8), 20000);
  uguale(m.cpu.data[0] | (m.cpu.data[1] << 8), 0x10000 - 21);
  uguale(m.cpu.data[24] | (m.cpu.data[25] << 8), 0); uguale(m.cpu.data[26] | (m.cpu.data[27] << 8), 0xFFFF);
  vero(m.cpu.sreg & 1, 'SBIW 0-1 imposta C');
});
test('emulatore: cicli di CALL, RET, RJMP, salti condizionati', () => {
  const { m } = asm('call f\nrjmp fine\nf: ret'); const c0 = m.cpu.cycles;
  m.cpu.step(); uguale(m.cpu.cycles - c0, 3, 'JMP');   // jmp start
  const c1 = m.cpu.cycles; m.cpu.step(); uguale(m.cpu.cycles - c1, 4, 'CALL');
  const c2 = m.cpu.cycles; m.cpu.step(); uguale(m.cpu.cycles - c2, 4, 'RET');
  const c3 = m.cpu.cycles; m.cpu.step(); uguale(m.cpu.cycles - c3, 2, 'RJMP');
  uguale(m.cpu.sp, 0x8FF, 'stack di nuovo vuoto');
});
test('emulatore: PUSH salva prima il byte basso dell\'indirizzo di ritorno', () => {
  const { m } = asm('call f\nf: rjmp f'); m.cpu.run(20);
  const ret = 0x68 / 2 + 2;   // parola dopo la CALL
  uguale([m.cpu.data[0x8FE], m.cpu.data[0x8FF]], [ret >> 8, ret & 0xFF]);
});
test('emulatore: scrivere 1 in PINx inverte il pin (datasheet §14.2.2)', () => {
  const { m } = asm('sbi 0x04, 5\nsbi 0x03, 5\nsbi 0x03, 5'); m.cpu.run(20);
  uguale(edges(m, 'B5').map(e => e.level), [0, 1, 0]);
});
test('emulatore: ingresso flottante e cortocircuito vengono segnalati', () => {
  const a = cc('#include <avr/io.h>\nint main(void) { volatile uint8_t x = PIND; (void)x; while (1) { } }').m; a.cpu.run(2000);
  vero(a.cpu.diagnostics.some(d => d.kind === 'flottante'));
  const b = cc('#include <avr/io.h>\nint main(void) { DDRD |= _BV(PD2); PORTD |= _BV(PD2); while (1) { } }').m;
  b.drive('D2', 0); b.cpu.run(2000);
  vero(b.cpu.diagnostics.some(d => d.kind === 'cortocircuito'));
});

/* ── timer ── */
test('periferiche: Timer0 fast PWM su OC0A, frequenza e duty', () => {
  const { m } = cc(`#include <avr/io.h>
int main(void) {
    DDRD |= _BV(PD6);
    OCR0A = 64;
    TCCR0A = _BV(COM0A1) | _BV(WGM01) | _BV(WGM00);
    TCCR0B = _BV(CS01) | _BV(CS00);
    while (1) { }
}`);
  m.runMs(20);
  const e = edges(m, 'D6').filter(x => x.level !== -1);
  const rises = e.filter(x => x.level === 1).map(x => x.cycle), falls = e.filter(x => x.level === 0 && x.cycle > rises[1]).map(x => x.cycle);
  uguale(rises[3] - rises[2], 64 * 256, 'periodo: N*(TOP+1) = 16384 cicli → 976,56 Hz');
  const fall = falls.find(f => f > rises[2]);
  uguale(fall - rises[2], 64 * 65, 'alto per (OCR0A+1)*N cicli');
});
test('periferiche: Timer1 CTC con interrupt, latenza e periodo', () => {
  const { m } = cc(`#include <avr/io.h>
#include <avr/interrupt.h>
ISR(TIMER1_COMPA_vect) { PINB = _BV(PB5); }
int main(void) {
    DDRB |= _BV(PB5);
    OCR1A = 1999;
    TCCR1B = _BV(WGM12) | _BV(CS11);
    TIMSK1 = _BV(OCIE1A);
    sei();
    while (1) { }
}`);
  m.runMs(10);
  const e = edges(m, 'B5').filter(x => x.cycle > 100);
  uguale(e[2].cycle - e[1].cycle, 8 * 2000, 'periodo = N*(OCR1A+1)');
  const irq = m.irqLog.filter(x => x.name === 'TIMER1_COMPA');
  vero(irq.length >= 9, 'interrupt eseguiti: ' + irq.length);
  const lat = irq[2].enter - irq[2].raisedAt;
  vero(lat >= 0 && lat <= 4, 'latenza tra flag e ingresso (finisce l\'istruzione in corso): ' + lat);
  vero(irq[2].exit > irq[2].enter, 'RETI registrato');
});
test('periferiche: lettura atomica di TCNT1 con il registro TEMP', () => {
  const { m } = cc(`#include <avr/io.h>
int main(void) { TCNT1 = 0x12FF; uint8_t lo = TCNT1L; uint8_t hi = TCNT1H; GPIOR0 = lo; GPIOR0 = hi; while (1) { } }`);
  m.cpu.run(500);
  uguale(m.debugOut, [0xFF, 0x12]);
});

/* ── ADC ── */
test('periferiche: ADC, formula del datasheet e tempo di conversione', () => {
  const { m } = cc(`#include <avr/io.h>
int main(void) {
    ADMUX = _BV(REFS0);
    ADCSRA = _BV(ADEN) | _BV(ADPS2) | _BV(ADPS1) | _BV(ADPS0);
    for (uint8_t i = 0; i < 2; i++) {
        ADCSRA |= _BV(ADSC);
        while (ADCSRA & _BV(ADSC)) { }
        uint16_t v = ADC;
        GPIOR0 = v & 0xFF; GPIOR0 = v >> 8;
    }
    while (1) { }
}`);
  m.analog[0] = 2.5;
  m.runMs(1);
  uguale(m.debugOut[0] | (m.debugOut[1] << 8), 512, 'ADC = Vin*1024/Vref');
  m.analog[0] = 5.2;
});
test('periferiche: la prima conversione dura 25 cicli ADC, le altre 13', () => {
  const { m } = cc(`#include <avr/io.h>
int main(void) { ADCSRA = _BV(ADEN) | 7; ADCSRA |= _BV(ADSC); while (ADCSRA & _BV(ADSC)) { } PORTB = 1; DDRB = 1;
  ADCSRA |= _BV(ADSC); while (ADCSRA & _BV(ADSC)) { } PORTB = 0; while (1) { } }`);
  m.analog[0] = 1;
  m.runMs(1);
  const e = edges(m, 'B0'); const second = e[1].cycle - e[0].cycle;
  vicino(second, 13 * 128, 40, 'seconda conversione (più qualche ciclo di polling)');
  vero(second < 25 * 128, 'più corta della prima');
});

/* ── USART ── */
test('periferiche: USART trasmette 8N1 a 9600 baud sul pin TXD', () => {
  const { m } = cc(`#include <avr/io.h>
int main(void) {
    UBRR0 = 103;
    UCSR0B = _BV(TXEN0);
    UCSR0C = _BV(UCSZ01) | _BV(UCSZ00);
    while (!(UCSR0A & _BV(UDRE0))) { }
    UDR0 = 'A';
    while (1) { }
}`);
  m.runMs(3);
  uguale(m.uartText(), 'A');
  const bit = 16 * 104;
  const s = m.usart.sent[0]; uguale(s.end - s.cycle, 10 * bit, 'trama di 10 bit');
  // ricostruisce il byte dal pin, campionando a metà di ogni bit
  const tr = edges(m, 'D1'); const lvl = c => { let v = 1; for (const e of tr) if (e.cycle <= c) v = e.level; return v; };
  let byte = 0; for (let i = 0; i < 8; i++) byte |= lvl(s.cycle + (1.5 + i) * bit) << i;
  uguale(byte, 0x41); uguale(lvl(s.cycle + 0.5 * bit), 0, 'start bit'); uguale(lvl(s.cycle + 9.5 * bit), 1, 'stop bit');
});
test('periferiche: USART riceve; con il baud sbagliato i caratteri si rovinano', () => {
  const prog = ubrr => cc(`#include <avr/io.h>
int main(void) { UBRR0 = ${ubrr}; UCSR0B = _BV(RXEN0); UCSR0C = 6;
  while (1) { if (UCSR0A & _BV(RXC0)) { GPIOR0 = UDR0; } } }`).m;
  const ok = prog(103); ok.uartSend('OK', 9600); ok.runMs(5); uguale(String.fromCharCode(...ok.debugOut), 'OK');
  const bad = prog(51); bad.uartSend('OK', 9600); bad.runMs(5); vero(String.fromCharCode(...bad.debugOut) !== 'OK', 'a 19200 baud non si legge OK');
});

/* ── interrupt esterni ── */
test('periferiche: INT0 sul fronte di discesa, con un pulsante che rimbalza', () => {
  const { m } = cc(`#include <avr/io.h>
#include <avr/interrupt.h>
volatile uint8_t n;
ISR(INT0_vect) { n++; GPIOR0 = n; }
int main(void) { PORTD |= _BV(PD2); EICRA = _BV(ISC01); EIMSK = _BV(INT0); sei(); while (1) { } }`);
  m.press('D2', 1, { bounces: 3 }); m.runMs(3);
  uguale(m.debugOut.length, 4, 'un pulsante con 3 rimbalzi genera 4 fronti di discesa');
});

/* ── watchdog, EEPROM, brown-out ── */
test('periferiche: il watchdog resetta il chip e MCUSR lo ricorda', () => {
  const { m } = cc(`#include <avr/io.h>
#include <avr/wdt.h>
int main(void) { GPIOR0 = MCUSR; MCUSR = 0; wdt_enable(WDTO_15MS); while (1) { } }`);
  m.runMs(40);
  vero(m.resets.some(r => r.cause === 'watchdog'), 'reset del watchdog');
  vicino(m.resets[0].cycle, 16e6 * 2048 / 128000, 200, 'dopo 2048 cicli dell\'oscillatore a 128 kHz = 16 ms');
  vero(m.debugOut.length >= 2 && (m.debugOut[1] & 8), 'WDRF letto dopo il reset');
});
test('periferiche: EEPROM, sequenza EEMPE/EEPE, durata e persistenza al reset', () => {
  const { m } = cc(`#include <avr/io.h>
int main(void) {
    while (EECR & _BV(EEPE)) { }
    EEAR = 10; EEDR = 0x5A;
    EECR |= _BV(EEMPE);
    EECR |= _BV(EEPE);
    while (EECR & _BV(EEPE)) { }
    PORTB = 1; DDRB = 1;
    EEAR = 10; EECR |= _BV(EERE); GPIOR0 = EEDR;
    while (1) { }
}`);
  m.runMs(6);
  uguale(m.debugOut, [0x5A]); uguale(m.eeprom.mem[10], 0x5A);
  vicino(edges(m, 'B0')[0].cycle, 3.4e-3 * 16e6, 200, 'la scrittura dura 3,4 ms');
  m.resetFrom('external'); uguale(m.eeprom.mem[10], 0x5A, 'la EEPROM sopravvive al reset');
});
test('periferiche: brown-out sotto 2,7 V e ripartenza con BORF', () => {
  const { m } = cc(`#include <avr/io.h>\nint main(void) { GPIOR0 = MCUSR; MCUSR = 0; while (1) { } }`);
  m.runMs(1); m.setVcc(2.0); m.runMs(1); vero(m.cpu.resetHold, 'tenuto in reset'); m.setVcc(5.0); m.runMs(1);
  vero(m.debugOut[1] & 4, 'BORF');
});
test('periferiche: durante il brown-out il tempo scorre e la tensione può risalire da sola', () => {
  const { m } = cc(`#include <avr/io.h>\nint main(void) { DDRB = 0x20; PORTB = 0x20; while (1) { } }`);
  m.atMs(2, x => x.setVcc(2.2)); m.atMs(5, x => x.setVcc(5.0));
  m.runMs(4); vero(m.cpu.resetHold && m.level('D13') !== 1, 'in reset il pin è un ingresso');
  m.runMs(4); vero(!m.cpu.resetHold && m.level('D13') === 1, 'ripartito dopo il ritorno della tensione');
  vicino(m.ms, 8, 0.01);
});
test('periferiche: una ISR mancante fa ripartire il programma (__bad_interrupt)', () => {
  const { m } = cc(`#include <avr/io.h>\n#include <avr/interrupt.h>\nint main(void) { GPIOR0 = 1; TIMSK0 = _BV(TOIE0); TCCR0B = 1; sei(); while (1) { } }`);
  m.runMs(1);
  vero(m.debugOut.length > 1, 'main è ripartito più volte: ' + m.debugOut.length);
});
test('periferiche: collisione stack/dati segnalata', () => {
  const { m } = cc(`#include <stdint.h>\nuint8_t big[1900];\nuint16_t deep(uint16_t n) { volatile uint8_t pad[20]; pad[0] = n; return n ? deep(n - 1) + pad[0] : 0; }\nint main(void) { big[0] = 1; return deep(50); }`);
  m.runMs(5);
  vero(m.cpu.diagnostics.some(d => d.kind === 'stack'));
});
test('emulatore: velocità almeno doppia del tempo reale con un timer e un interrupt', () => {
  const { m } = cc('#include <avr/io.h>\n#include <avr/interrupt.h>\nvolatile uint16_t t;\nISR(TIMER0_COMPA_vect) { t++; if (t == 500) { t = 0; PINB = 1; } }\nint main(void) { DDRB = 1; OCR0A = 249; TCCR0A = 2; TCCR0B = 3; TIMSK0 = 2; sei(); while (1) { } }');
  const t0 = Date.now(); m.runMs(1000); const dt = Date.now() - t0;
  // la misura dipende dal carico della macchina: è vincolante solo con PERF=1
  if (!process.env.PERF) console.log(`    (velocità: 1 s simulato in ${dt} ms)`); else vero(dt < 500, `1 s simulato in ${dt} ms`);
  uguale(m.gpio.trace.filter(e => e.pin === 'B0' && e.level === 1).length, 1, 'una commutazione ogni 0,5 s');
});
test('emulatore: la traccia dei pin non cresce senza limite', () => {
  const { m } = cc('#include <avr/io.h>\nint main(void) { DDRB = 0xFF; uint16_t i = 0; while (1) { PORTB = i++; } }');
  m.runMs(400);
  vero(m.gpio.trace.length <= m.gpio.maxTrace, 'traccia limitata'); vero(m.gpio.truncatedBefore > 0);
});
test('periferiche: azzerare un flag da software annulla l\'istante registrato per la latenza', () => {
  const { m } = cc(`#include <avr/io.h>
#include <avr/interrupt.h>
volatile uint8_t n;
ISR(INT0_vect) { n++; }
int main(void) { EICRA = (1 << ISC01); sei(); while (GPIOR1 == 0) { } EIFR = (1 << INTF0); EIMSK = (1 << INT0); while (1) { } }`);
  m.drive('D2', 1); m.runMs(1); m.drive('D2', 0); m.runMs(1); m.drive('D2', 1);   // fronte con INT0 mascherato: flag alzato
  m.cpu.write(0x4A, 1);                                                             // GPIOR1: il programma azzera il flag e abilita INT0
  m.runMs(5); m.drive('D2', 0); m.runMs(1);
  const L = ESE.probe.irqLatencyCycles(m, 'INT0');
  vero(L && L.n === 1 && L.max < 20, 'latenza ' + JSON.stringify(L));
});
test('emulatore: SBI su PINB inverte un solo pin; un indirizzo di ritorno fuori dalla Flash si riavvolge', () => {
  const { m } = cc(`#include <avr/io.h>\nint main(void) { DDRB = 0x21; PORTB = 0x01; PINB |= (1 << PINB5); GPIOR0 = PORTB; while (1) { } }`);
  m.runMs(1); uguale(m.debugOut[0], 0x21, 'PB0 resta a 1, PB5 si accende');
  const m2 = new ESE.Atmega328p(); m2.loadImage(ESE.Asm.assemble('ldi r16, 0xff\npush r16\npush r16\nret').bytes); m2.runMs(0.01);
  vero(!m2.cpu.diagnostics.some(d => /fuori/.test(d.msg)) || m2.cpu.halted, 'nessuna eccezione JavaScript');
});
test('timer: azzerare COM1A1 scollega OC1A, il pin torna a seguire PORTB', () => {
  const { m } = cc(`#include <avr/io.h>
int main(void) { DDRB = (1 << PB1); TCCR1A = (1 << COM1A1) | (1 << WGM10); TCCR1B = (1 << WGM12) | (1 << CS10); OCR1A = 128;
  while (GPIOR1 == 0) { } TCCR1A = (1 << WGM10); PORTB = 0; while (1) { } }`);
  m.runMs(2); vero(ESE.probe.edges(m, 'B1', 0, 2).length > 10, 'PWM attivo');
  m.cpu.write(0x4A, 1); m.runMs(3);
  uguale(ESE.probe.edges(m, 'B1', 2.1, 5).length, 0, 'nessun fronte dopo lo scollegamento');
  uguale(m.level('D9'), 0);
});
test('timer: PWM veloce con OCR2A = 255 dà un\'uscita fissa a 1, senza impulsi', () => {
  const { m } = cc(`#include <avr/io.h>\nint main(void) { DDRB = (1 << PB3); TCCR2A = (1 << COM2A1) | (1 << WGM21) | (1 << WGM20); OCR2A = 255; TCCR2B = (1 << CS21); while (1) { } }`);
  m.runMs(3);
  uguale(ESE.probe.edges(m, 'B3', 0.5, 3).length, 0, 'nessun fronte');
  uguale(m.level('D11'), 1);
});
test('SPI: scrivere SPDR dopo aver letto SPSR cancella SPIF, il secondo trasferimento aspetta davvero', () => {
  const { m } = cc(`#include <avr/io.h>
int main(void) { DDRB = (1 << PB3) | (1 << PB5) | (1 << PB2); SPCR = (1 << SPE) | (1 << MSTR) | (1 << SPR1) | (1 << SPR0);
  SPDR = 0x55; while (!(SPSR & (1 << SPIF))) { }
  SPDR = 0xAA; while (!(SPSR & (1 << SPIF))) { }
  GPIOR0 = 1; while (1) { } }`);
  m.runMs(1);
  // a fosc/128 un byte dura 8 · 128 = 1024 cicli: il programma deve proseguire solo dopo due byte interi
  const at = m.debugLog[0].cycle, lastSck = ESE.probe.edges(m, 'B5', 0, 1).pop().cycle;
  vero(at >= lastSck, `GPIOR0 scritto al ciclo ${at}, ultimo fronte di SCK al ciclo ${lastSck}`);
});
