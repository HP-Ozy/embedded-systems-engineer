// Dominio 4 — Periferiche e driver: strati p01–p10.
// Le verifiche eseguono il firmware dello studente nell'emulatore ATmega328P e misurano i pin dalla traccia reale.
'use strict';
(function (G) {
const ESE = G.ESE;

// Campiona PB0..PB3 a istanti fissi e restituisce la sequenza dei valori a 4 bit
const nibbleAt = (m, P, ms) => [0, 1, 2, 3].reduce((v, b) => v | (P.levelAt(m, 'B' + b, ms) << b), 0);

ESE.layer({
  id: 'p01', domain: 4, title: 'GPIO in uscita', en: 'GPIO output',
  requires: ['e03', 'c02'],
  objectives: [
    'Configurare un pin come uscita con il registro DDRx e pilotarlo con PORTx.',
    'Modificare un solo bit senza disturbare gli altri (lettura-modifica-scrittura).',
    'Invertire un pin scrivendo 1 nel registro PINx, come previsto dal datasheet.',
    'Misurare frequenza e duty cycle di un segnale con l\'analizzatore logico.',
  ],
  observe: {
    text: 'Esegui il programma, poi apri «Registri»: DDRB ha il bit 5 a 1, e a ogni scrittura in PINB il bit 5 di PORTB si inverte. L\'analizzatore logico mostra il pin D13 che commuta ogni 250 ms.',
    program: `#include <avr/io.h>
#include <util/delay.h>

int main(void) {
    DDRB |= (1 << DDB5);        // PB5 (D13) in uscita
    while (1) {
        PINB = (1 << PINB5);    // scrivere 1 in PINB inverte PORTB5
        _delay_ms(250);
    }
}`,
  },
  theory: `## Tre registri per porta
Ogni porta dell'ATmega328P (B, C, D) ha tre registri a 8 bit, uno per pin:

- **DDRx** (Data Direction Register): 1 = uscita, 0 = ingresso. Dopo il reset vale 0: tutti i pin sono ingressi, che è lo stato più sicuro.
- **PORTx**: se il pin è un'uscita, il valore da mettere sul pin; se è un ingresso, 1 attiva il pull-up interno.
- **PINx**: in lettura restituisce il livello reale del pin; in scrittura, un 1 **inverte** il bit corrispondente di PORTx (capitolo «I/O-Ports», paragrafo «Toggling the Pin»).

Sono registri mappati in memoria (memory-mapped I/O): per la CPU sono indirizzi come gli altri. Nel file \`<avr/io.h>\`, generato dalla avr-libc, \`PORTB\` è una macro che dereferenzia un puntatore \`volatile uint8_t *\` all'indirizzo 0x25.

## Lettura-modifica-scrittura
\`PORTB = 0x01\` scrive **tutti** gli 8 bit. Per toccarne uno solo:

\`\`\`
PORTB |=  (1 << PB3);   // mette a 1 il bit 3
PORTB &= ~(1 << PB3);   // mette a 0 il bit 3
PORTB ^=  (1 << PB3);   // lo inverte
\`\`\`

Ogni riga legge PORTB, modifica un bit, riscrive. Il compilatore, per i registri fra 0x20 e 0x3F, può tradurla in una sola istruzione \`sbi\`/\`cbi\`, che è anche atomica: guardalo nella vista «Assembly». Su un registro più alto la lettura-modifica-scrittura è di tre istruzioni e un'interruzione nel mezzo può rovinarla (lo vedrai in r03).

## Quanto può dare un pin
Un pin in uscita è un piccolo interruttore verso VCC o verso GND. Il massimo assoluto è 40 mA, ma il datasheet garantisce i livelli di tensione a 20 mA o meno: un LED con 330 Ω (circa 9 mA) va bene, un motore o un relè **mai** direttamente (servono un transistor, e05, o un driver, a01).

## C standard, C embedded, Arduino
\`DDRB |= (1 << DDB5);\` è C standard: un'espressione su un lvalue. Ciò che è specifico della piattaforma sono i nomi dei registri, che vengono dall'header del costruttore. \`pinMode(13, OUTPUT)\` di Arduino fa la stessa cosa passando da tabelle in Flash: più comodo, più lento, e nasconde quale registro tocchi. Qui le API Arduino non sono disponibili, di proposito.`,
  schematic: `
  ATmega328P
   PB5 (D13) ──[330 Ω]──►|── GND
                         LED`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «I/O-Ports», paragrafi «Configuring the Pin» e «Toggling the Pin»', what: 'significato di DDRx, PORTx, PINx; tabella delle configurazioni dei pin' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «Register Summary»', what: 'indirizzi di PINB (0x23), DDRB (0x24), PORTB (0x25)' },
  ],
  terms: { 'uscita': 'output', 'registro di direzione': 'data direction register', 'lettura-modifica-scrittura': 'read-modify-write', 'commutare': 'toggle', 'duty cycle': 'duty cycle' },
  exercises: [
    {
      id: 'p01-write', type: 'WRITE', title: 'Un lampeggio da 1 Hz',
      text: 'Fai lampeggiare il LED su D13 (PB5) a 1 Hz con duty cycle del 50 %: 500 ms acceso, 500 ms spento. Solo PB5 deve essere un\'uscita: gli altri pin della porta B restano ingressi.',
      starter: `#include <avr/io.h>
#include <util/delay.h>

int main(void) {
    // configura PB5 come uscita

    while (1) {
        // inverti PB5 e aspetta
    }
}`,
      solution: `#include <avr/io.h>
#include <util/delay.h>

int main(void) {
    DDRB |= (1 << DDB5);
    while (1) {
        PINB = (1 << PINB5);
        _delay_ms(500);
    }
}`,
      forbid: [[/pinMode|digitalWrite|delay\s*\(/, 'Le API Arduino non sono disponibili: usa i registri DDRB e PORTB/PINB.']],
      scenarios: [{
        name: 'Tre secondi di funzionamento', ms: 3100,
        check: (m, ref, P) => {
          const s = P.signal(m, 'B5', 50, 3100);
          return [
            [m.reg('DDRB') === 0x20, 'DDRB = 0x20: solo PB5 in uscita', '0x' + m.reg('DDRB').toString(16).padStart(2, '0')],
            [s.freqHz !== null && Math.abs(s.freqHz - 1) < 0.01, 'Frequenza 1 Hz ± 1 %', s.freqHz === null ? 'nessun periodo completo' : P.fmt(s.freqHz, 3) + ' Hz'],
            [s.dutyPct !== null && Math.abs(s.dutyPct - 50) < 1, 'Duty cycle 50 % ± 1', s.dutyPct === null ? '—' : P.fmt(s.dutyPct, 1) + ' %'],
          ];
        },
      }],
      hints: ['Il periodo è 1 s: ogni stato dura metà periodo.', 'Per mettere a 1 solo il bit 5 di DDRB usa |= con una maschera (1 << DDB5).', 'Nel ciclo: inverti il pin (PINB = 1 << PINB5, oppure PORTB ^= ...) e poi _delay_ms(500).'],
      explain: 'L\'analizzatore logico misura il periodo fra due fronti di salita consecutivi dalla traccia dell\'emulatore: con _delay_ms(500) è esattamente 1000 ms più i pochi cicli del ciclo while.',
    },
    {
      id: 'p01-predict', type: 'PREDICT', title: 'Che cosa esce dalla porta D',
      text: 'Leggi il programma e prevedi lo stato finale dei registri e dei pin. Poi eseguilo e controlla nella vista «Registri».',
      program: `#include <avr/io.h>

int main(void) {
    DDRD = 0xF0;
    PORTD = 0x5A;
    PORTD ^= 0x0F;
    PORTD &= ~(1 << PD6);
    while (1) { }
}`,
      ms: 1,
      ask: [
        { label: 'Valore finale di PORTD (esadecimale, es. 0x3C)', value: m => m.reg('PORTD') },
        { label: 'Livello del pin PD4 (0 o 1)', value: (m, P) => P.levelAt(m, 'D4', 1) },
        { label: 'Livello del pin PD6 (0 o 1)', value: (m, P) => P.levelAt(m, 'D6', 1) },
      ],
      hints: ['Calcola un passo per volta in binario: 0x5A = 0101 1010.', 'XOR con 0x0F inverte solo i 4 bit bassi; poi l\'AND con ~(1<<6) azzera il bit 6.', 'I pin PD0–PD3 sono ingressi: per loro PORTD attiva il pull-up, non fissa un\'uscita.'],
      explain: 'PORTD passa da 0x5A a 0x55 e poi a 0x15. PD4 è un\'uscita a 1, PD6 un\'uscita a 0. I bit bassi di PORTD a 1 attivano i pull-up sugli ingressi PD0 e PD2: è una conseguenza che spesso si dimentica.',
    },
    {
      id: 'p01-debug', type: 'DEBUG', title: 'Il LED che non si spegne',
      text: 'Questo programma dovrebbe far lampeggiare D13 a 2 Hz (250 ms acceso, 250 ms spento), ma il LED resta sempre acceso e, misurando, anche altri pin della porta B sono diventati uscite. Trova e correggi gli errori.',
      starter: `#include <avr/io.h>
#include <util/delay.h>

int main(void) {
    DDRB = PB5;
    while (1) {
        PORTB |= (1 << PB5);
        _delay_ms(250);
        PORTB &= (1 << PB5);
        _delay_ms(250);
    }
}`,
      solution: `#include <avr/io.h>
#include <util/delay.h>

int main(void) {
    DDRB = (1 << PB5);
    while (1) {
        PORTB |= (1 << PB5);
        _delay_ms(250);
        PORTB &= ~(1 << PB5);
        _delay_ms(250);
    }
}`,
      scenarios: [{
        name: 'Due secondi', ms: 2100,
        check: (m, ref, P) => {
          const s = P.signal(m, 'B5', 10, 2100);
          return [
            [m.reg('DDRB') === 0x20, 'Solo PB5 è un\'uscita (DDRB = 0x20)', '0x' + m.reg('DDRB').toString(16).padStart(2, '0')],
            [s.freqHz !== null && Math.abs(s.freqHz - 2) < 0.02, 'D13 lampeggia a 2 Hz', s.freqHz === null ? 'nessun lampeggio' : P.fmt(s.freqHz, 3) + ' Hz'],
          ];
        },
      }],
      hints: ['Guarda DDRB nella vista «Registri»: quanti bit sono a 1? Quanto vale la costante PB5?', 'PB5 vale 5, cioè 0b101: non è una maschera ma un numero di bit.', 'Per spegnere un bit serve l\'AND con la maschera negata: &= ~(1 << PB5).'],
      explain: 'Due errori classici: usare il numero del bit come maschera (DDRB = 5 rende uscite PB0 e PB2) e dimenticare la negazione nell\'AND, che azzera tutti i bit tranne PB5 lasciandolo acceso.',
    },
    {
      id: 'p01-final', type: 'WRITE', title: 'Contatore binario senza disturbare il LED di stato', final: true,
      text: 'D13 (PB5) è il LED di stato della scheda: il programma lo accende all\'avvio e nessun\'altra parte deve toccarlo. Su PB0–PB3 (D8–D11) mostra un contatore binario a 4 bit che parte da 0 e avanza di 1 ogni 100 ms, ricominciando da 0 dopo 15. PB4 resta un ingresso.',
      starter: `#include <avr/io.h>
#include <util/delay.h>
#include <stdint.h>

int main(void) {
    DDRB = (1 << DDB5);
    PORTB |= (1 << PB5);       // LED di stato acceso: non va più toccato

    uint8_t n = 0;
    while (1) {
        PORTB = n;             // ATTENZIONE: questa riga non rispetta le specifiche
        n = n + 1;
        _delay_ms(100);
    }
}`,
      solution: `#include <avr/io.h>
#include <util/delay.h>
#include <stdint.h>

int main(void) {
    DDRB = (1 << DDB5) | 0x0F;
    PORTB |= (1 << PB5);
    uint8_t n = 0;
    while (1) {
        PORTB = (PORTB & 0xF0) | (n & 0x0F);
        n = (n + 1) & 0x0F;
        _delay_ms(100);
    }
}`,
      scenarios: [{
        name: 'Due giri completi del contatore', ms: 3300,
        check: (m, ref, P) => {
          const times = []; for (let k = 0; k < 32; k++) times.push(50 + 100 * k);
          const got = times.map(t => nibbleAt(m, P, t)), want = times.map(t => nibbleAt(ref, P, t));
          const bad = got.findIndex((v, i) => v !== want[i]);
          const statoFisso = P.edges(m, 'B5', 1, 3300).length === 0 && P.levelAt(m, 'B5', 3300) === 1;
          return [
            [(m.reg('DDRB') & 0x3F) === 0x2F, 'PB0–PB3 e PB5 in uscita, PB4 ingresso', '0x' + m.reg('DDRB').toString(16).padStart(2, '0')],
            [bad < 0, 'Sequenza 0, 1, …, 15, 0, … con un passo ogni 100 ms', bad < 0 ? 'corretta' : `a ${times[bad]} ms PB3..PB0 = ${got[bad].toString(2).padStart(4, '0')}, atteso ${want[bad].toString(2).padStart(4, '0')}`],
            [statoFisso, 'Il LED di stato su PB5 resta acceso per tutto il tempo', statoFisso ? 'sempre acceso' : 'è stato modificato'],
          ];
        },
      }],
      hints: ['Che cosa fa PORTB = n al bit 5? E al bit 4?', 'Ti serve un\'operazione che conservi i 4 bit alti di PORTB e sostituisca solo i 4 bassi: maschera, poi OR.', 'PORTB = (PORTB & 0xF0) | (n & 0x0F); e ricorda di rendere uscite PB0–PB3 in DDRB.'],
      explain: 'È il modello di ogni driver che condivide una porta con altre funzioni: si modificano solo i bit di propria competenza. Su un microcontrollore con registri di set/reset atomici (BSRR sugli STM32) la stessa operazione si fa senza leggere il registro.',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'led', 'resistori', 'breadboard'],
    safety: ['Ogni LED con il suo resistore da 330 Ω o più.', 'Nessun carico oltre 20 mA direttamente su un pin.', 'Il caricamento del firmware sulla scheda parte solo dopo la tua conferma.'],
    steps: ['Collega quattro LED con resistore su D8–D11 verso GND.', 'Compila la soluzione del contatore e caricala sulla scheda.', 'Con il multimetro misura la tensione di un pin a 1 con il LED collegato.'],
    measure: [{ key: 'voh', label: 'Tensione del pin a 1 con il LED', unit: 'V' }],
    compare: m => [`Caduta interna del driver del pin: ${(5 - m.voh).toFixed(2)} V. Il datasheet garantisce VOH ≥ 4,2 V a 20 mA con VCC = 5 V (tabella «DC Characteristics»).`],
  },
  next: 'p02 legge i pin in ingresso (pulsanti, pull-up); p03 usa il timer per generare il lampeggio senza bloccare la CPU con _delay_ms.',
});
})(typeof globalThis !== 'undefined' ? globalThis : this);
