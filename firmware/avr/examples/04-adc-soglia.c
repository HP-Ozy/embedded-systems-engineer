// ADC con isteresi: LED acceso sopra 3,0 V, spento sotto 2,5 V (riferimento AVcc = 5 V).
// PROVA:
// const lvl = () => m.level('D13');
// m.analog[0] = 1.0; m.runMs(5); assert(lvl() === 0, 'a 1 V spento');
// m.analog[0] = 2.8; m.runMs(5); assert(lvl() === 0, 'a 2,8 V ancora spento (isteresi)');
// m.analog[0] = 3.2; m.runMs(5); assert(lvl() === 1, 'a 3,2 V acceso');
// m.analog[0] = 2.7; m.runMs(5); assert(lvl() === 1, 'a 2,7 V resta acceso');
// m.analog[0] = 2.3; m.runMs(5); assert(lvl() === 0, 'a 2,3 V spento');
#include <avr/io.h>
#include <stdint.h>

uint16_t adc_read(uint8_t ch) {
    ADMUX = _BV(REFS0) | (ch & 0x07);
    ADCSRA |= _BV(ADSC);
    while (ADCSRA & _BV(ADSC)) { }
    return ADC;
}

int main(void) {
    DDRB |= _BV(PB5);
    ADCSRA = _BV(ADEN) | _BV(ADPS2) | _BV(ADPS1) | _BV(ADPS0);   // clock ADC = 125 kHz
    const uint16_t on = 614;    // 3,0 V * 1024 / 5 V
    const uint16_t off = 512;   // 2,5 V
    while (1) {
        uint16_t v = adc_read(0);
        if (v >= on) PORTB |= _BV(PB5);
        else if (v < off) PORTB &= ~_BV(PB5);
    }
}
