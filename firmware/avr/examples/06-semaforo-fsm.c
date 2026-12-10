// Macchina a stati finiti: semaforo con pulsante pedonale su INT0 (PD2, pull-up interno).
// Uscite: PB0 rosso, PB1 giallo, PB2 verde. Tempi scanditi da Timer0 (1 ms).
// PROVA:
// const st = () => (m.level('B0') ? 'R' : '') + (m.level('B1') ? 'G' : '') + (m.level('B2') ? 'V' : '');
// m.runMs(100); assert(st() === 'V', 'parte verde: ' + st());
// m.press('D2', 200, { bounces: 2, holdMs: 50 });
// m.runMs(1200); assert(st() === 'G', 'dopo la chiamata pedonale diventa giallo: ' + st());
// m.runMs(2000); assert(st() === 'R', 'poi rosso: ' + st());
// m.runMs(5000); assert(st() === 'V', 'poi di nuovo verde: ' + st());
#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

typedef enum { VERDE, GIALLO, ROSSO } stato_t;

volatile uint16_t ms;
volatile uint8_t chiamata;

ISR(TIMER0_COMPA_vect) { ms++; }
ISR(INT0_vect) { chiamata = 1; }

uint16_t tempo(void) { uint16_t t; cli(); t = ms; sei(); return t; }

void luci(uint8_t r, uint8_t g, uint8_t v) {
    PORTB = (PORTB & ~0x07) | (r ? 1 : 0) | (g ? 2 : 0) | (v ? 4 : 0);
}

int main(void) {
    DDRB |= 0x07;
    PORTD |= _BV(PD2);                           // pull-up sul pulsante
    EICRA = _BV(ISC01); EIMSK = _BV(INT0);       // fronte di discesa
    OCR0A = 249; TCCR0A = _BV(WGM01); TCCR0B = _BV(CS01) | _BV(CS00); TIMSK0 = _BV(OCIE0A);
    sei();
    stato_t s = VERDE; uint16_t t0 = tempo();
    luci(0, 0, 1);
    while (1) {
        uint16_t t = tempo();
        switch (s) {
            case VERDE:
                if (chiamata && (uint16_t)(t - t0) >= 1000) { chiamata = 0; s = GIALLO; t0 = t; luci(0, 1, 0); }
                break;
            case GIALLO:
                if ((uint16_t)(t - t0) >= 2000) { s = ROSSO; t0 = t; luci(1, 0, 0); }
                break;
            case ROSSO:
                if ((uint16_t)(t - t0) >= 4000) { s = VERDE; t0 = t; chiamata = 0; luci(0, 0, 1); }
                break;
        }
    }
}
