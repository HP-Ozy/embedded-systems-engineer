// USART a 9600 baud 8N1: rimanda indietro ogni carattere ricevuto, in maiuscolo.
// PROVA:
// const end = m.uartSend('ciao', 9600, 20000);
// m.cpu.run(end + 16 * 1042 * 12);
// assert(m.uartText() === 'CIAO', 'eco in maiuscolo, ricevuto «' + m.uartText() + '»');
#include <avr/io.h>
#include <stdint.h>

void uart_init(void) {
    UBRR0 = 103;                               // 16e6 / (16 * 9600) - 1 = 103,17
    UCSR0B = _BV(RXEN0) | _BV(TXEN0);
    UCSR0C = _BV(UCSZ01) | _BV(UCSZ00);        // 8 bit, nessuna parità, 1 stop
}

void uart_putc(uint8_t c) {
    while (!(UCSR0A & _BV(UDRE0))) { }
    UDR0 = c;
}

uint8_t uart_getc(void) {
    while (!(UCSR0A & _BV(RXC0))) { }
    return UDR0;
}

int main(void) {
    uart_init();
    while (1) {
        uint8_t c = uart_getc();
        if (c >= 'a' && c <= 'z') c = c - 'a' + 'A';
        uart_putc(c);
    }
}
