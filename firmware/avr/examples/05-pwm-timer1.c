// PWM a 20 kHz su OC1A (PB1, pin 9) con Timer1 in fast PWM e TOP = ICR1: duty 25 %.
// PROVA:
// m.runMs(2);
// const e = m.gpio.trace.filter(x => x.pin === 'B1' && x.cycle > 2000);
// const r = e.filter(x => x.level === 1).map(x => x.cycle), f = e.filter(x => x.level === 0).map(x => x.cycle);
// assert(r[2] - r[1] === 800, 'periodo 800 cicli = 20 kHz, misurato ' + (r[2] - r[1]));
// const fall = f.find(x => x > r[1]);
// assert(fall - r[1] === 200, 'alto 200 cicli = 25 %, misurato ' + (fall - r[1]));
#include <avr/io.h>

int main(void) {
    DDRB |= _BV(PB1);
    ICR1 = 799;                                  // TOP: 16 MHz / 800 = 20 kHz
    OCR1A = 199;                                 // (199 + 1) / 800 = 25 %
    TCCR1A = _BV(COM1A1) | _BV(WGM11);           // non invertente, modo 14 (fast PWM, TOP = ICR1)
    TCCR1B = _BV(WGM13) | _BV(WGM12) | _BV(CS10);
    while (1) { }
}
