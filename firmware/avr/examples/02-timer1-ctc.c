// Timer1 in modo CTC con interrupt ogni millisecondo e un contatore «millis» atomico.
// PROVA:
// m.runMs(1005);
// const ms = m.cpu.data[ESE.ATMEGA328P.regs.find(r => r.name === 'GPIOR1').addr];
// const e = m.gpio.trace.filter(x => x.pin === 'B5' && x.level === 1 && x.cycle > 100);
// assert(e.length === 2, 'il LED si accende 2 volte in 1 s, trovate ' + e.length);
// assert(Math.abs((e[1].cycle - e[0].cycle) / 16000 - 500) < 0.05, 'periodo 500 ms');
// const irq = m.irqLog.filter(x => x.name === 'TIMER1_COMPA');
// assert(irq.length >= 1000, 'almeno 1000 interrupt: ' + irq.length);
#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

volatile uint32_t ms_ticks;

ISR(TIMER1_COMPA_vect) {
    ms_ticks++;
}

uint32_t millis(void) {
    uint32_t t;
    uint8_t sreg = SREG;
    cli();                 // 4 byte letti con interrupt disattivati: lettura atomica
    t = ms_ticks;
    SREG = sreg;
    return t;
}

int main(void) {
    DDRB |= _BV(PB5);
    OCR1A = 1999;                          // 16 MHz / 8 / (1999 + 1) = 1 kHz
    TCCR1B = _BV(WGM12) | _BV(CS11);       // CTC, prescaler 8
    TIMSK1 = _BV(OCIE1A);
    sei();
    uint32_t last = 0;
    while (1) {
        uint32_t now = millis();
        if (now - last >= 250) {
            last += 250;
            PINB = _BV(PB5);
            GPIOR1 = (uint8_t)now;
        }
    }
}
