// Blink bare-metal: LED su PB5 (pin 13 dell'Arduino Uno), 2 Hz.
// Compila sia con avr-gcc sia con il compilatore didattico ese-cc.
// PROVA:
// m.runMs(2100);
// const e = m.gpio.trace.filter(x => x.pin === 'B5' && x.cycle > 100);
// assert(e.length >= 4, 'almeno 4 commutazioni in 2,1 s, trovate ' + e.length);
// const half = (e[2].cycle - e[1].cycle) / 16000;
// assert(Math.abs(half - 250) < 0.1, 'mezzo periodo di 250 ms, misurato ' + half);
#include <avr/io.h>
#include <util/delay.h>

int main(void) {
    DDRB |= _BV(PB5);
    while (1) {
        PINB = _BV(PB5);      // scrivere 1 in PINB inverte il pin (datasheet §14.2.2)
        _delay_ms(250);
    }
}
