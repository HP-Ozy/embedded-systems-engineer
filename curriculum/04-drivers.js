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

// Strati p02–p04 in un blocco proprio: le funzioni di supporto restano locali.
{
// ───────────────────────────── p02 ─────────────────────────────
// Nibble mostrato su PB0..PB3 a un istante dato
const nibbleP = (m, P, ms) => [0, 1, 2, 3].reduce((v, b) => v | ((P.levelAt(m, 'B' + b, ms) === 1 ? 1 : 0) << b), 0);
// Diagnosi «ingresso flottante» su un pin preciso
const floatingOn = (m, pin) => m.cpu.diagnostics.some(d => d.kind === 'flottante' && d.pin === pin);
const hx = v => '0x' + (v & 0xFF).toString(16).toUpperCase().padStart(2, '0');

ESE.layer({
  id: 'p02', domain: 4, title: 'GPIO in ingresso, pull-up, pulsanti', en: 'GPIO input, pull-ups, push buttons',
  requires: ['p01', 'e07', 'c03'],
  objectives: [
    'Configurare un pin come ingresso e leggerne il livello dal registro PINx.',
    'Attivare il pull-up interno e spiegare perché un ingresso flottante legge valori casuali.',
    'Leggere un pulsante verso massa con logica attiva bassa (premuto = 0).',
    'Riconoscere i fronti (premuto/rilasciato) e filtrare i rimbalzi meccanici campionando nel tempo.',
  ],
  observe: {
    text: 'Esegui il programma e premi il pulsante virtuale su D2: il LED su D13 si accende finché lo tieni premuto. Nella vista «Registri» guarda PIND: il bit 2 vale 1 a riposo (pull-up) e 0 quando premi. Poi togli la riga del pull-up: l\'emulatore segnala che D2 è flottante.',
    program: `#include <avr/io.h>

int main(void) {
    DDRB |= (1 << DDB5);            // LED su PB5 (D13) in uscita
    DDRD &= ~(1 << DDD2);           // PD2 (D2) in ingresso (è già così dopo il reset)
    PORTD |= (1 << PORTD2);         // pull-up interno su PD2
    while (1) {
        if ((PIND & (1 << PIND2)) == 0)   // pulsante verso GND: premuto = 0
            PORTB |= (1 << PORTB5);
        else
            PORTB &= ~(1 << PORTB5);
    }
}`,
  },
  theory: `## Leggere un pin
Un pin con il bit di **DDRx a 0** è un ingresso: il suo buffer d'uscita è spento e il pin presenta un'alta impedenza. Il livello logico si legge dal registro **PINx**: \`PIND & (1 << PIND2)\` è diverso da zero se D2 è alto. Le soglie sono quelle della tabella «DC Characteristics»: con VCC = 5 V un ingresso è garantito basso sotto 0,3·VCC (1,5 V) e alto sopra 0,6·VCC (3 V); in mezzo il valore non è definito.

PINx passa da un **sincronizzatore** a due stadi (paragrafo «Reading the Pin»): la lettura arriva con un ritardo fino a circa un ciclo e mezzo di clock, che evita la metastabilità quando il segnale esterno cambia vicino al fronte del clock. PINx è un registro che cambia senza che il programma lo scriva: è il caso tipico in cui serve \`volatile\` (c03), già incluso nella macro di \`<avr/io.h>\`.

## Ingresso flottante
Un ingresso CMOS non collegato a nulla non è «a 0»: il suo livello dipende da cariche residue, dai disturbi e dal dito che si avvicina. Legge valori casuali e, se resta a metà fra le soglie, fa anche aumentare il consumo. Un pulsante collegato fra pin e GND, a riposo, lascia il pin **flottante** (floating): serve una resistenza che lo porti a un livello definito.

## Pull-up interno
Con il pin in ingresso, scrivere **1 in PORTx** collega una resistenza di **pull-up** interna verso VCC, compresa fra 20 e 50 kΩ (tabella «DC Characteristics»). Così:

- pulsante rilasciato → il pull-up porta il pin a 1;
- pulsante premuto → il pin è collegato a GND e legge 0.

È la **logica attiva bassa** (active-low): premuto = 0. Sembra scomoda ma è la scelta standard, perché il pulsante va verso massa, la corrente è di pochi centinaia di µA e un filo interrotto si legge come «non premuto». Il bit PUD di MCUCR disattiva tutti i pull-up insieme. Per cavi lunghi o ambienti disturbati il pull-up interno è troppo debole: si usa una resistenza esterna da 4,7–10 kΩ e un filtro RC (e07). Gli ingressi da campo industriali a 24 V **non** vanno mai collegati direttamente a un GPIO: servono partitori, optoisolatori o circuiti di adattamento (s04).

## Rimbalzi
I contatti metallici di un pulsante, chiudendosi, rimbalzano: per qualche centinaio di microsecondi o qualche millisecondo il segnale commuta più volte. La CPU è abbastanza veloce da vederle tutte: un programma che conta i fronti conta tre o quattro pressioni invece di una. Il rimedio più semplice è **campionare** il pin a intervalli regolari (1–10 ms) e accettare un nuovo livello solo quando è rimasto uguale per un certo tempo (antirimbalzo, debouncing). Rivedrai il problema con gli interrupt in p04 e con i sensori digitali in s03.

## Riconoscere un fronte
Per agire una volta per pressione bisogna confrontare la lettura attuale con la precedente:

\`\`\`
uint8_t ora = (PIND & (1 << PIND2)) == 0;   // 1 = premuto
if (ora && !prima) { ... }                  // fronte di pressione
prima = ora;
\`\`\`

Le parentesi intorno a \`PIND & (1 << PIND2)\` sono obbligatorie: \`==\` lega più di \`&\` (c02).

> Nota sulla simulazione: l'emulatore modella il pull-up come un 1 logico, non come una resistenza, e un ingresso flottante legge sempre 0 con un avviso «flottante»; sul chip vero leggerebbe valori casuali. Il sincronizzatore non è modellato: la lettura è immediata. I rimbalzi del pulsante virtuale seguono un modello deterministico di qualche commutazione distanziata 150–450 µs.`,
  schematic: `
          VCC
           │
          [Rpu] 20–50 kΩ  (interna, attiva con PORTD2 = 1)
           │
  PD2 ─────┼──────┐
  (D2)     │      │
       buffer    ─┴─  pulsante
       d'ingresso ─┬─
           │      │
          PIND2  GND

  rilasciato → PD2 = 1      premuto → PD2 = 0   (attivo basso)`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «I/O-Ports», paragrafi «Configuring the Pin», «Reading the Pin» e «Digital Input Enable and Sleep Modes»', what: 'tabella delle configurazioni DDxn/PORTxn/PUD, sincronizzatore, pull-up' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «Electrical Characteristics», tabella «DC Characteristics»', what: 'soglie VIL/VIH e resistenza di pull-up RPU 20–50 kΩ' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'paragrafo «MCUCR – MCU Control Register»', what: 'bit PUD, che disattiva tutti i pull-up' },
  ],
  terms: { 'ingresso': 'input', 'resistenza di pull-up': 'pull-up resistor', 'ingresso flottante': 'floating input', 'attivo basso': 'active-low', 'rimbalzo': 'contact bounce', 'antirimbalzo': 'debouncing', 'fronte': 'edge' },
  exercises: [
    {
      id: 'p02-predict', type: 'PREDICT', title: 'Che cosa legge PIND',
      text: 'Il programma configura la porta D e la legge. All\'esterno un circuito porta D6 a GND e D7 a 5 V; D4 e D5 non sono collegati a nulla. Prevedi il valore letto e quanti pin l\'emulatore segnalerà come flottanti.',
      program: `#include <avr/io.h>
#include <stdint.h>

uint8_t letto, premuto;

int main(void) {
    DDRD = 0x0F;                 // PD0..PD3 uscite, PD4..PD7 ingressi
    PORTD = 0x1A;                // 0001 1010
    letto = PIND;
    premuto = (letto & (1 << PIND6)) == 0;
    while (1) { }
}`,
      setup: m => { m.drive('D6', 0); m.drive('D7', 1); },
      ms: 1,
      ask: [
        { label: 'letto = PIND (esadecimale)', value: (m, P) => P.variable(m, 'letto') },
        { label: 'premuto (0 o 1)', value: (m, P) => P.variable(m, 'premuto') },
        { label: 'Numero di pin segnalati come flottanti', value: m => m.cpu.diagnostics.filter(d => d.kind === 'flottante').length },
      ],
      hints: [
        'Per ogni pin chiediti: è un\'uscita? Se è un ingresso, qualcuno lo forza dall\'esterno? Se no, ha il pull-up?',
        'PD0–PD3 sono uscite e mostrano i bit bassi di PORTD (1010). PD4 ha il pull-up (bit 4 di PORTD a 1), PD5 no.',
        'PD7 = 1, PD6 = 0, PD5 flottante (qui legge 0), PD4 = 1, PD3..PD0 = 1010: letto = 1001 1010 = 0x9A; un solo pin flottante.',
      ],
      explain: 'letto = 0x9A. PD5 è l\'unico ingresso senza pull-up e senza segnale: l\'emulatore legge 0 e lo segnala, il chip vero leggerebbe un valore che può cambiare da una lettura all\'altra. premuto = 1 perché PD6 è a GND: logica attiva bassa.',
    },
    {
      id: 'p02-write', type: 'WRITE', title: 'Il LED segue il pulsante',
      text: 'Un pulsante collega D2 (PD2) a GND, senza resistenze esterne. Accendi il LED su D13 (PB5) finché il pulsante è premuto e spegnilo quando è rilasciato. Il pin non deve mai restare flottante.',
      starter: `#include <avr/io.h>

int main(void) {
    DDRB |= (1 << DDB5);
    while (1) {
        if (PIND & (1 << PIND2))
            PORTB |= (1 << PORTB5);
        else
            PORTB &= ~(1 << PORTB5);
    }
}`,
      solution: `#include <avr/io.h>

int main(void) {
    DDRB |= (1 << DDB5);
    PORTD |= (1 << PORTD2);
    while (1) {
        if ((PIND & (1 << PIND2)) == 0)
            PORTB |= (1 << PORTB5);
        else
            PORTB &= ~(1 << PORTB5);
    }
}`,
      forbid: [[/digitalRead|pinMode/, 'Le API Arduino non sono disponibili: usa PIND e PORTD.']],
      scenarios: [
        {
          name: 'Due pressioni', ms: 150,
          setup: m => { m.press('D2', 20, { holdMs: 30 }); m.press('D2', 90, { holdMs: 25 }); },
          check: (m, ref, P) => {
            const times = [10, 35, 45, 60, 85, 100, 110, 130, 145];
            const want = [0, 1, 1, 0, 0, 1, 1, 0, 0];
            const got = times.map(t => P.levelAt(m, 'B5', t) === 1 ? 1 : 0);
            const bad = got.findIndex((v, i) => v !== want[i]);
            return [
              [!floatingOn(m, 'D2'), 'D2 non è mai flottante (pull-up attivo)', floatingOn(m, 'D2') ? 'D2 flottante' : 'ok'],
              [(m.reg('DDRD') & 0x04) === 0, 'D2 è un ingresso', hx(m.reg('DDRD'))],
              [bad < 0, 'LED acceso solo mentre il pulsante è premuto', bad < 0 ? 'corretto' : `a ${times[bad]} ms LED = ${got[bad]}, atteso ${want[bad]}`],
            ];
          },
        },
        {
          name: 'Pulsante mai premuto', ms: 60,
          check: (m, ref, P) => [
            [!floatingOn(m, 'D2'), 'D2 non è flottante', floatingOn(m, 'D2') ? 'D2 flottante' : 'ok'],
            [P.levelAt(m, 'B5', 59) === 0 && P.edges(m, 'B5', 1, 60).length === 0, 'Il LED resta spento', P.levelAt(m, 'B5', 59) === 1 ? 'acceso' : 'spento'],
          ],
        },
      ],
      hints: [
        'A riposo il pulsante lascia D2 scollegato: che cosa legge un ingresso senza nulla attaccato?',
        'Attiva il pull-up interno scrivendo 1 nel bit 2 di PORTD con D2 in ingresso. Poi ricorda che premuto significa 0.',
        'PORTD |= (1 << PORTD2); e nel ciclo if ((PIND & (1 << PIND2)) == 0) accendi il LED, altrimenti spegnilo.',
      ],
      explain: 'Due correzioni: il pull-up rende definito il livello a riposo, la condizione invertita rispetta la logica attiva bassa. Il pulsante virtuale non ha rimbalzi in questo esercizio; con i rimbalzi il LED tremolerebbe per un millisecondo, invisibile all\'occhio ma non a un contatore.',
    },
    {
      id: 'p02-debug', type: 'DEBUG', title: 'Il LED che non cambia mai',
      text: 'Il programma dovrebbe invertire il LED su D13 a ogni pressione del pulsante su D2 (verso GND), campionando il pin ogni 10 ms. Il LED non cambia mai, e l\'emulatore segnala un ingresso flottante. Ci sono due errori.',
      starter: `#include <avr/io.h>
#include <util/delay.h>
#include <stdint.h>

int main(void) {
    DDRB |= (1 << DDB5);
    PORTD |= (1 << PORTD3);              // pull-up del pulsante
    uint8_t prima = 0;
    while (1) {
        uint8_t ora = PIND & (1 << PIND2) == 0;    // 1 = premuto
        if (ora && !prima) PINB = (1 << PINB5);
        prima = ora;
        _delay_ms(10);
    }
}`,
      solution: `#include <avr/io.h>
#include <util/delay.h>
#include <stdint.h>

int main(void) {
    DDRB |= (1 << DDB5);
    PORTD |= (1 << PORTD2);
    uint8_t prima = 0;
    while (1) {
        uint8_t ora = (PIND & (1 << PIND2)) == 0;
        if (ora && !prima) PINB = (1 << PINB5);
        prima = ora;
        _delay_ms(10);
    }
}`,
      scenarios: [{
        name: 'Tre pressioni con rimbalzi', ms: 700,
        setup: m => { m.press('D2', 50, { holdMs: 100, bounces: 3 }); m.press('D2', 300, { holdMs: 80, bounces: 3 }); m.press('D2', 520, { holdMs: 120, bounces: 3 }); },
        check: (m, ref, P) => {
          const n = P.edges(m, 'B5', 1, 700).length;
          return [
            [!floatingOn(m, 'D2'), 'D2 non è flottante', floatingOn(m, 'D2') ? 'D2 flottante' : 'ok'],
            [n === 3, 'Il LED cambia stato una volta per pressione (3 volte)', n + ' cambi'],
            [P.levelAt(m, 'B5', 699) === 1, 'Dopo tre pressioni il LED è acceso', P.levelAt(m, 'B5', 699) === 1 ? 'acceso' : 'spento'],
          ];
        },
      }],
      hints: [
        'Guarda le diagnosi: quale pin è flottante? E quanto vale ora nella vista «Variabili» mentre premi?',
        'Il pull-up è attivo sul pin sbagliato. Nella riga di ora, == viene valutato prima di &.',
        'PORTD |= (1 << PORTD2); e uint8_t ora = (PIND & (1 << PIND2)) == 0;',
      ],
      explain: 'ora valeva PIND & ((1 << 2) == 0), cioè PIND & 0: sempre 0. E il pull-up su PD3 lasciava D2 flottante. Campionare ogni 10 ms è già un antirimbalzo: i rimbalzi durano meno di 2 ms, quindi due campioni consecutivi non possono vedere premuto-rilasciato-premuto per la stessa pressione.',
    },
    {
      id: 'p02-final', type: 'WRITE', title: 'Contapezzi con antirimbalzo', final: true,
      text: 'Un finecorsa meccanico su D2 (verso GND, contatto che rimbalza) segnala il passaggio di un pezzo. Conta i passaggi e mostra il conteggio in binario su PB0–PB3 (D8–D11), modulo 16. Ogni pressione deve contare esattamente una volta, anche con i rimbalzi in chiusura e in apertura, e il conteggio deve aggiornarsi entro 25 ms dall\'inizio della pressione.',
      starter: `#include <avr/io.h>
#include <stdint.h>

int main(void) {
    DDRB |= 0x0F;
    PORTD |= (1 << PORTD2);
    uint8_t conteggio = 0, prima = 0;
    while (1) {
        uint8_t ora = (PIND & (1 << PIND2)) == 0;
        if (ora && !prima) conteggio++;        // conta ogni fronte, anche i rimbalzi
        prima = ora;
        PORTB = (PORTB & 0xF0) | (conteggio & 0x0F);
    }
}`,
      solution: `#include <avr/io.h>
#include <util/delay.h>
#include <stdint.h>

int main(void) {
    DDRB |= 0x0F;
    PORTD |= (1 << PORTD2);
    uint8_t conteggio = 0;
    uint8_t stabile = 0;        // stato accettato: 1 = premuto
    uint8_t uguali = 0;         // da quanti ms la lettura è diversa dallo stato accettato
    while (1) {
        uint8_t ora = (PIND & (1 << PIND2)) == 0;
        if (ora != stabile) {
            if (++uguali >= 10) {           // 10 ms di lettura stabile
                stabile = ora;
                uguali = 0;
                if (stabile) conteggio++;
            }
        } else {
            uguali = 0;
        }
        PORTB = (PORTB & 0xF0) | (conteggio & 0x0F);
        _delay_ms(1);
    }
}`,
      scenarios: [
        [5, 4, 60, 150, 'Cinque pezzi, rimbalzi forti'],
        [11, 2, 40, 100, 'Undici pezzi ravvicinati'],
        [18, 3, 30, 80, 'Diciotto pezzi: il conteggio riparte da 0'],
      ].map(([n, b, hold, gap, name]) => ({
        name, ms: 40 + n * gap + 60,
        setup: m => { for (let k = 0; k < n; k++) m.press('D2', 40 + k * gap, { bounces: b, holdMs: hold }); },
        check: (m, ref, P) => {
          const end = 40 + n * gap + 59;
          const fin = nibbleP(m, P, end);
          let late = -1;
          for (let k = 0; k < n && late < 0; k++) if (nibbleP(m, P, 40 + k * gap + 25) !== (k + 1) % 16) late = k;
          return [
            [!floatingOn(m, 'D2'), 'D2 non è flottante', floatingOn(m, 'D2') ? 'D2 flottante' : 'ok'],
            [fin === n % 16, `Conteggio finale ${n} mod 16 = ${n % 16}`, String(fin)],
            [late < 0, 'Ogni pezzo è contato una volta, entro 25 ms', late < 0 ? 'sempre' : `dopo il pezzo ${late + 1} il conteggio vale ${nibbleP(m, P, 40 + late * gap + 25)}`],
          ];
        },
      })),
      hints: [
        'Conta quante volte cambia D2 durante una sola pressione nell\'analizzatore logico: ogni rimbalzo è un fronte.',
        'Campiona il pin a intervalli fissi (per esempio 1 ms) e accetta il nuovo stato solo quando la lettura è rimasta diversa da quello vecchio per un certo numero di campioni.',
        'Tieni uno stato «stabile» e un contatore di campioni diversi; quando arriva a 10, aggiorna stabile e, se è diventato premuto, incrementa il conteggio. Chiudi il ciclo con _delay_ms(1).',
      ],
      explain: 'L\'antirimbalzo a campionamento ignora qualunque impulso più breve di 10 ms e ritarda la risposta di soli 10 ms, invisibili per un operatore e accettabili per un nastro trasportatore lento. Su una macchina veloce il ritardo va confrontato con il tempo minimo fra due pezzi: è un requisito da scrivere, non un dettaglio di codice. In s03 lo stesso filtro diventa una piccola macchina a stati riutilizzabile.',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'pulsanti', 'led', 'resistori', 'breadboard', 'multimetro'],
    safety: ['Il pulsante va fra il pin e GND: mai fra il pin e 5 V con il pin configurato come uscita a 0, sarebbe un cortocircuito.', 'Solo i 5 V della scheda: nessun segnale esterno a 12 o 24 V direttamente sul pin.', 'Il caricamento del firmware sulla scheda parte solo dopo la tua conferma.'],
    steps: ['Collega un pulsante fra D2 e GND e carica la soluzione del contapezzi con quattro LED su D8–D11.', 'Con il multimetro misura la tensione di D2 a pulsante rilasciato.', 'Metti il multimetro in serie fra D2 e GND (portata µA o mA) al posto del pulsante e misura la corrente del pull-up.', 'Carica il codice iniziale (senza antirimbalzo) e conta quante pressioni su dieci producono più di un incremento.'],
    measure: [{ key: 'v', label: 'Tensione di D2 a riposo', unit: 'V' }, { key: 'iua', label: 'Corrente del pull-up verso GND', unit: 'µA' }],
    compare: m => { const r = m.v / (m.iua / 1e6) / 1000; return [`Resistenza di pull-up ricavata: ${r.toFixed(1)} kΩ. Il datasheet la garantisce fra 20 e 50 kΩ (tabella «DC Characteristics»)${r < 20 || r > 50 ? ': il valore è fuori, ricontrolla la misura (portata, contatti)' : ''}.`]; },
  },
  next: 'p03 sostituisce _delay_ms con un timer, così il campionamento non blocca la CPU; p04 riceve il pulsante con un interrupt; s03 generalizza l\'antirimbalzo ai sensori digitali.',
});

// ───────────────────────────── p03 ─────────────────────────────
ESE.layer({
  id: 'p03', domain: 4, title: 'Timer/counter: modo normale e CTC, prescaler, base dei tempi', en: 'Timer/counters: normal and CTC modes, prescaler, time base',
  requires: ['p02'],
  objectives: [
    'Calcolare prescaler e valore di confronto per ottenere un periodo o una frequenza con Timer0 e Timer1.',
    'Configurare i modi normale e CTC con i bit WGM nei registri giusti.',
    'Usare i flag TOV e OCF in polling, cancellandoli scrivendo 1.',
    'Generare un\'onda quadra in hardware sul pin OCnA, senza CPU e senza jitter.',
  ],
  observe: {
    text: 'Il LED su D9 (OC1A) lampeggia a 0,5 Hz, eppure il ciclo while è vuoto: è il Timer1 che inverte il pin a ogni confronto. Apri la vista «Registri» e guarda TCNT1 che conta da 0 a 31249 e riparte. Cambia il prescaler (bit CS12..CS10) e guarda cambiare la frequenza.',
    program: `#include <avr/io.h>

int main(void) {
    DDRB |= (1 << DDB1);                     // OC1A = PB1 (D9) in uscita
    OCR1A = 31249;                           // 16 MHz / 256 / 31250 = 2 Hz di confronti
    TCCR1A = (1 << COM1A0);                  // inverti OC1A a ogni confronto
    TCCR1B = (1 << WGM12) | (1 << CS12);     // modo CTC, prescaler 256
    while (1) { }                            // la CPU non fa nulla
}`,
  },
  theory: `## Un contatore che va da solo
Un timer/counter è un registro che si incrementa a ogni impulso di un clock, indipendentemente dalla CPU. L'ATmega328P ne ha tre: **Timer0** e **Timer2** a 8 bit, **Timer1** a 16 bit. Il valore corrente è in **TCNTn**; il clock arriva dal **prescaler**, un divisore del clock di sistema scelto con i bit **CSn2..CSn0** di TCCRnB. Per Timer0 e Timer1 le divisioni sono 1, 8, 64, 256, 1024 (CS = 0 ferma il timer); Timer2 ha anche 32 e 128.

Con 16 MHz e prescaler 64 il timer avanza ogni 4 µs: 250 conteggi fanno 1 ms.

## Modo normale
Nel modo normale (WGM = 0) il contatore va da 0 al massimo (0xFF o 0xFFFF), poi torna a 0 e alza il flag di overflow **TOVn** in TIFRn. Il periodo di overflow è fisso:

\`\`\`
T_ovf = N · 2^bit / f_clk      Timer1, N = 8:  8 · 65536 / 16 MHz = 32,768 ms
\`\`\`

## Modo CTC
Nel modo **CTC** (Clear Timer on Compare match) il contatore torna a 0 quando raggiunge **OCRnA**: il periodo diventa programmabile. Il flag **OCFnA** si alza a ogni confronto. Il periodo fra due confronti è N·(1 + OCRnA) cicli: il «+1» c'è perché il contatore passa anche per lo 0.

\`\`\`
T = N · (1 + OCRnA) / f_clk
OCRnA = f_clk · T / N − 1        1 ms con N = 64:  16 000 000 · 0,001 / 64 − 1 = 249
\`\`\`

Il modo si sceglie con i bit **WGM**, divisi fra due registri: WGM01..WGM00 (o WGM11..WGM10) in TCCRnA e WGM02 (o WGM13..WGM12) in TCCRnB. Per Timer0 il CTC è WGM01 = 1 in **TCCR0A**; per Timer1 è WGM12 = 1 in **TCCR1B**. Scrivere WGM12 in TCCR1A è un errore che il compilatore non vede: il bit 3 di TCCR1A non esiste e il timer resta in modo normale.

## Flag in polling
Il programma può aspettare un flag:

\`\`\`
while (!(TIFR1 & (1 << OCF1A))) { }    // aspetta il confronto
TIFR1 = (1 << OCF1A);                  // cancella il flag scrivendo 1
\`\`\`

I flag dei timer si cancellano **scrivendo 1** nella loro posizione (paragrafo «TIFR1»): scrivere 0 non ha effetto, e \`TIFR1 |= (1 << OCF1A)\` cancellerebbe anche gli altri flag eventualmente alzati. A differenza di \`_delay_ms\`, il tempo è misurato dall'hardware: il programma può fare altro fra un controllo e l'altro, e la base dei tempi non si allunga con il codice eseguito nel frattempo.

## Uscita in hardware
Ogni canale di confronto ha un pin, **OCnA** e **OCnB** (OC0A = PD6, OC0B = PD5, OC1A = PB1, OC1B = PB2, OC2A = PB3, OC2B = PD3). Con i bit **COMnA1..COMnA0 = 01** in modo CTC il pin si inverte a ogni confronto, senza nessuna istruzione: l'onda quadra ha frequenza

\`\`\`
f_OCnA = f_clk / (2 · N · (1 + OCRnA))
\`\`\`

e un jitter nullo, perché non dipende da quando la CPU arriva a eseguire il codice. Il pin deve comunque essere un'uscita in DDRx.

## Registri a 16 bit
TCNT1, OCR1A, OCR1B e ICR1 sono a 16 bit su un bus a 8: si accede tramite un registro temporaneo condiviso, scrivendo **prima il byte alto** e leggendo **prima il byte basso** (paragrafo «Accessing 16-bit Registers»). Il compilatore lo fa da solo con \`OCR1A = 31249;\`, ma un interrupt che usa lo stesso registro temporaneo nel mezzo può corrompere l'accesso (r03).

> Nota sulla simulazione: l'emulatore conta i cicli esatti del prescaler e modella i modi normale, CTC e PWM; il clock esterno sui pin T0/T1 non è emulato. Il quarzo virtuale è perfetto: sulla scheda reale la frequenza ha l'errore del risonatore (lo misuri nel laboratorio).`,
  schematic: `
  TCNT0 in modo CTC, OCR0A = 4, COM0A = 01 (toggle)

  TCNT0   0 1 2 3 4 0 1 2 3 4 0 1 2 3 4 0
                  ↑         ↑         ↑      confronto: OCF0A = 1, TCNT0 → 0
  OC0A  ──────────┐         ┌─────────┐
  (PD6)           └─────────┘         └────

  periodo di OC0A = 2 · N · (1 + OCR0A) cicli di clock`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «8-bit Timer/Counter0 with PWM», paragrafi «Normal Mode», «Clear Timer on Compare Match (CTC) Mode» e tabella «Waveform Generation Mode Bit Description»', what: 'modi, formula della frequenza in CTC, bit WGM e COM' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «16-bit Timer/Counter1 with PWM», paragrafi «Accessing 16-bit Registers» e «TIFR1 – Timer/Counter1 Interrupt Flag Register»', what: 'accesso ai registri a 16 bit, flag TOV1 e OCF1A cancellati scrivendo 1' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «Timer/Counter0 and Timer/Counter1 Prescalers», tabella «Clock Select Bit Description»', what: 'divisioni del prescaler selezionate con CSn2..CSn0' },
  ],
  terms: { 'temporizzatore/contatore': 'timer/counter', 'prescaler': 'prescaler', 'confronto': 'compare match', 'traboccamento': 'overflow', 'base dei tempi': 'time base', 'interrogazione ciclica': 'polling', 'onda quadra': 'square wave' },
  exercises: [
    {
      id: 'p03-predict', type: 'PREDICT', title: 'Due timer, due frequenze',
      text: 'Timer0 genera un\'onda in hardware su D6; il ciclo principale aspetta l\'overflow di Timer1 e inverte D13. Prevedi le frequenze dei due segnali.',
      program: `#include <avr/io.h>

int main(void) {
    DDRD |= (1 << DDD6);
    DDRB |= (1 << DDB5);
    OCR0A = 124;
    TCCR0A = (1 << COM0A0) | (1 << WGM01);   // toggle OC0A, CTC
    TCCR0B = (1 << CS01) | (1 << CS00);      // prescaler 64
    TCCR1A = 0;
    TCCR1B = (1 << CS11);                    // Timer1 normale, prescaler 8
    while (1) {
        if (TIFR1 & (1 << TOV1)) {
            TIFR1 = (1 << TOV1);
            PINB = (1 << PINB5);
        }
    }
}`,
      ms: 400,
      ask: [
        { label: 'Frequenza su D6 (Hz)', value: (m, P) => P.signal(m, 'D6', 5, 400).freqHz, tol: 1 },
        { label: 'Frequenza su D13 (Hz, due decimali)', value: (m, P) => P.signal(m, 'D13', 5, 400).freqHz, tol: 0.05 },
        { label: 'Periodo di overflow di Timer1 (ms)', value: (m, P) => P.signal(m, 'D13', 5, 400).periodMs / 2, tol: 0.01 },
      ],
      hints: [
        'Timer0 è in CTC con uscita in toggle; Timer1 conta fino a 65535 e il programma inverte D13 a ogni overflow.',
        'f_OC0A = f_clk / (2 · N · (1 + OCR0A)). Overflow di Timer1 ogni N · 65536 cicli; D13 fa un periodo ogni due overflow.',
        '16 MHz / (2 · 64 · 125) = 1000 Hz. 8 · 65536 / 16 MHz = 32,768 ms, quindi D13 ha periodo 65,536 ms: 15,26 Hz.',
      ],
      explain: 'D6 a 1000 Hz esatti, con jitter nullo; D13 a 15,26 Hz. Il polling di TOV1 introduce un ritardo di pochi cicli, che però non si accumula: il timer continua a contare mentre la CPU risponde.',
    },
    {
      id: 'p03-write', type: 'WRITE', title: 'Due cose insieme senza _delay_ms',
      text: 'Fai lampeggiare D13 (PB5) a 2 Hz esatti (250 ms acceso, 250 ms spento) usando Timer1 in modo CTC e il polling del flag OCF1A; nello stesso tempo il LED su D12 (PB4) deve seguire il pulsante su D2 (verso GND, logica attiva bassa) con un ritardo inferiore a 1 ms. _delay_ms e _delay_us non sono ammessi.',
      starter: `#include <avr/io.h>
#include <util/delay.h>

int main(void) {
    DDRB |= (1 << DDB5) | (1 << DDB4);
    PORTD |= (1 << PORTD2);
    while (1) {
        PINB = (1 << PINB5);
        _delay_ms(250);           // mentre aspetta, il pulsante è ignorato
        if ((PIND & (1 << PIND2)) == 0) PORTB |= (1 << PORTB4);
        else PORTB &= ~(1 << PORTB4);
    }
}`,
      solution: `#include <avr/io.h>

int main(void) {
    DDRB |= (1 << DDB5) | (1 << DDB4);
    PORTD |= (1 << PORTD2);
    OCR1A = 62499;                           // 16 MHz / 64 / 62500 = 4 confronti al secondo
    TCCR1A = 0;
    TCCR1B = (1 << WGM12) | (1 << CS11) | (1 << CS10);   // CTC, prescaler 64
    while (1) {
        if (TIFR1 & (1 << OCF1A)) {
            TIFR1 = (1 << OCF1A);
            PINB = (1 << PINB5);
        }
        if ((PIND & (1 << PIND2)) == 0) PORTB |= (1 << PORTB4);
        else PORTB &= ~(1 << PORTB4);
    }
}`,
      forbid: [[/_delay_(ms|us)/, '_delay_ms e _delay_us bloccano la CPU: usa il timer.']],
      require: [[/OCF1A/, 'Il tempo va misurato con il flag OCF1A di Timer1.']],
      scenarios: [
        {
          name: 'Lampeggio e pulsante', ms: 2100,
          setup: m => { m.press('D2', 333, { holdMs: 211 }); m.press('D2', 1207, { holdMs: 95 }); },
          check: (m, ref, P) => {
            const s = P.signal(m, 'B5', 10, 2100);
            const lag = [[333, 0], [544, 1], [1207, 0], [1302, 1]].map(([t, rel]) => { const e = P.firstEdgeAfter(m, 'B4', t, rel ? 0 : 1); return e === null ? Infinity : e - t; });
            const worst = Math.max(...lag);
            return [
              [s.freqHz !== null && Math.abs(s.freqHz - 2) < 0.002, 'D13 a 2 Hz ± 0,1 %', s.freqHz === null ? 'nessun lampeggio' : P.fmt(s.freqHz, 4) + ' Hz'],
              [s.dutyPct !== null && Math.abs(s.dutyPct - 50) < 0.5, 'Duty cycle 50 %', s.dutyPct === null ? '—' : P.fmt(s.dutyPct, 2) + ' %'],
              [worst < 1, 'D12 segue il pulsante entro 1 ms', worst === Infinity ? 'non segue il pulsante' : P.fmt(worst, 3) + ' ms'],
            ];
          },
        },
      ],
      hints: [
        'Il ciclo principale non deve mai fermarsi: controlla il flag del timer e il pulsante a ogni giro.',
        'Con prescaler 64 il timer conta 250 000 volte al secondo: 250 ms sono 62 500 conteggi. In CTC OCR1A = conteggi − 1, e WGM12 sta in TCCR1B.',
        'OCR1A = 62499; TCCR1B = (1 << WGM12) | (1 << CS11) | (1 << CS10); nel ciclo: if (TIFR1 & (1 << OCF1A)) { TIFR1 = (1 << OCF1A); PINB = (1 << PINB5); }',
      ],
      explain: 'È il primo passo verso un super loop (r02): il timer misura il tempo, il ciclo principale controlla gli eventi senza mai bloccarsi. La precisione del lampeggio non dipende più da quanto codice c\'è nel ciclo.',
    },
    {
      id: 'p03-debug', type: 'DEBUG', title: 'Doveva essere 500 Hz',
      text: 'Il programma deve generare in hardware un\'onda quadra a 500 Hz su D9 (OC1A) con Timer1 in CTC e prescaler 8. L\'oscilloscopio mostra circa 15 Hz. Correggi la configurazione: la frequenza deve essere esatta (± 0,01 %).',
      starter: `#include <avr/io.h>

int main(void) {
    DDRB |= (1 << DDB1);
    OCR1A = 2000;
    TCCR1A = (1 << COM1A0) | (1 << WGM12);
    TCCR1B = (1 << CS11);
    while (1) { }
}`,
      solution: `#include <avr/io.h>

int main(void) {
    DDRB |= (1 << DDB1);
    OCR1A = 1999;
    TCCR1A = (1 << COM1A0);
    TCCR1B = (1 << WGM12) | (1 << CS11);
    while (1) { }
}`,
      scenarios: [{
        name: 'Un quarto di secondo', ms: 250,
        check: (m, ref, P) => {
          const s = P.signal(m, 'B1', 5, 250);
          return [[s.freqHz !== null && Math.abs(s.freqHz - 500) < 0.05, 'D9 a 500 Hz ± 0,01 %', s.freqHz === null ? 'nessun segnale' : P.fmt(s.freqHz, 3) + ' Hz']];
        },
      }],
      hints: [
        '15 Hz è la frequenza che otterresti con il timer in modo normale: 16 MHz / (2 · 8 · 65536). Perché il CTC non è attivo?',
        'Controlla nel datasheet in quale registro sta WGM12. Poi rifai il conto di OCR1A con la formula: c\'è un +1.',
        'WGM12 va in TCCR1B; OCR1A = 16 000 000 / (2 · 8 · 500) − 1 = 1999.',
      ],
      explain: 'Due errori tipici: un bit scritto nel registro sbagliato (il nome WGM12 vale 3 ovunque, il compilatore non può sapere a quale registro appartiene) e l\'errore di uno nel valore di confronto, che con OCR1A = 2000 dava 499,75 Hz: 0,05 % di errore, abbastanza per far derivare un orologio di 43 secondi al giorno.',
    },
    {
      id: 'p03-final', type: 'TIMING', title: 'Generatore di frequenza a due portate', final: true,
      text: 'Genera in hardware un\'onda quadra su D6 (OC0A) con Timer0: 1 kHz quando il ponticello su D4 è aperto (nessun collegamento: usa il pull-up), 500 Hz quando D4 è collegato a GND. Il ponticello può cambiare mentre il programma gira: la nuova frequenza deve arrivare entro pochi millisecondi. Errore massimo 0,1 %, jitter inferiore a 1 µs.',
      starter: `#include <avr/io.h>
#include <util/delay.h>

int main(void) {
    DDRD |= (1 << DDD6);
    while (1) {
        PIND = (1 << PIND6);       // onda generata dalla CPU
        _delay_us(500);
    }
}`,
      solution: `#include <avr/io.h>

int main(void) {
    DDRD |= (1 << DDD6);
    PORTD |= (1 << PORTD4);                    // pull-up sul ponticello
    TCCR0A = (1 << COM0A0) | (1 << WGM01);     // toggle OC0A, CTC
    TCCR0B = (1 << CS01) | (1 << CS00);        // prescaler 64
    while (1) {
        uint8_t top = (PIND & (1 << PIND4)) ? 124 : 249;
        if (OCR0A != top) OCR0A = top;
    }
}`,
      scenarios: [
        { name: 'Ponticello aperto', ms: 120, check: (m, ref, P) => freqChecks(m, P, 20, 120, 1000) },
        { name: 'Ponticello a GND', ms: 120, setup: m => m.drive('D4', 0), check: (m, ref, P) => freqChecks(m, P, 20, 120, 500) },
        {
          name: 'Ponticello chiuso dopo 100 ms', ms: 260, setup: m => m.atMs(100, x => x.drive('D4', 0)),
          check: (m, ref, P) => [...freqChecks(m, P, 20, 95, 1000), ...freqChecks(m, P, 110, 260, 500)],
        },
      ],
      hints: [
        'Prima la portata fissa: quale prescaler e quale OCR0A danno 1 kHz in toggle? Poi leggi il ponticello e cambia solo OCR0A.',
        'f = 16 MHz / (2 · 64 · (1 + OCR0A)): 1 kHz con OCR0A = 124, 500 Hz con 249. CTC = WGM01 in TCCR0A, toggle = COM0A0. D4 in ingresso con pull-up.',
        'TCCR0A = (1 << COM0A0) | (1 << WGM01); TCCR0B = (1 << CS01) | (1 << CS00); nel ciclo OCR0A = (PIND & (1 << PIND4)) ? 124 : 249;',
      ],
      explain: 'L\'onda è prodotta dal comparatore del timer: la CPU interviene solo quando cambia la portata. Il jitter è zero perché nessuna istruzione si trova fra il confronto e il pin. Attenzione a un dettaglio reale: se si scrive in OCR0A un valore minore di TCNT0, il contatore arriva fino a 255 prima di ripartire, e un semiperiodo si allunga; per questo la soluzione scrive OCR0A solo quando cambia.',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'multimetro', 'breadboard', 'oscilloscopio'],
    safety: ['Sonda dell\'oscilloscopio con la massa sul GND della scheda: mai su un altro potenziale.', 'Solo i 5 V della scheda.', 'Il caricamento del firmware sulla scheda parte solo dopo la tua conferma.'],
    steps: ['Carica la soluzione del generatore di frequenza.', 'Misura la frequenza su D6 con l\'oscilloscopio o con la funzione Hz del multimetro, ponticello aperto.', 'Collega D4 a GND con un filo e misura di nuovo.'],
    measure: [{ key: 'f1', label: 'Frequenza misurata, ponticello aperto', unit: 'Hz' }, { key: 'f2', label: 'Frequenza misurata, ponticello a GND', unit: 'Hz' }],
    compare: m => [`Errore rispetto a 1000 Hz: ${((m.f1 / 1000 - 1) * 1e6).toFixed(0)} ppm; rispetto a 500 Hz: ${((m.f2 / 500 - 1) * 1e6).toFixed(0)} ppm. Gli errori sono quasi uguali in proporzione: non vengono dal programma, ma dal clock della scheda (sull\'Arduino Uno l\'ATmega328P usa un risonatore ceramico, meno preciso di un quarzo).`],
  },
  next: 'p04 sostituisce il polling dei flag con gli interrupt; p05 usa gli stessi timer per la PWM; f01 costruisce macchine a stati sulla base dei tempi.',
});

function freqChecks(m, P, from, to, f) {
  const s = P.signal(m, 'D6', from, to);
  const hw = (m.reg('TCCR0A') & 0xC0) === 0x40;
  return [
    [s.freqHz !== null && Math.abs(s.freqHz / f - 1) < 0.001, `${f} Hz ± 0,1 % fra ${from} e ${to} ms`, s.freqHz === null ? 'nessun segnale' : P.fmt(s.freqHz, 2) + ' Hz'],
    [s.jitterUs !== null && s.jitterUs < 1, 'Jitter inferiore a 1 µs', s.jitterUs === null ? '—' : P.fmt(s.jitterUs, 3) + ' µs'],
    [hw, 'Onda generata dall\'hardware (COM0A = 01, toggle di OC0A)', hw ? 'sì' : 'no, TCCR0A = ' + hx(m.reg('TCCR0A'))],
  ];
}

// ───────────────────────────── p04 ─────────────────────────────
const noVolatileWarning = compiled => !(compiled.warnings || []).some(w => /volatile/.test(w.msg));

ESE.layer({
  id: 'p04', domain: 4, title: 'Interrupt: vettori, ISR, INT0/PCINT, latenza', en: 'Interrupts: vectors, ISRs, INT0/PCINT, latency',
  requires: ['p03', 'c04'],
  objectives: [
    'Spiegare che cosa fa la CPU quando arriva un interrupt: flag, bit I di SREG, vettore, salvataggio del contesto, RETI.',
    'Scrivere una ISR per INT0/INT1 (fronte o livello) e per i pin change interrupt PCINT.',
    'Condividere dati fra ISR e programma principale con volatile, tenendo le ISR brevi.',
    'Misurare latenza e durata di una ISR e riconoscere gli effetti di cli/sei e dei rimbalzi.',
  ],
  observe: {
    text: 'Premi il pulsante virtuale su D2: a ogni pressione l\'ISR di INT0 inverte il LED su D13 e scrive il conteggio in GPIOR0. Nella vista «Interrupt» compare ogni ingresso nell\'ISR con la sua latenza in cicli. Aggiungi dei rimbalzi al pulsante: il LED a volte non cambia, perché l\'ISR scatta due volte.',
    program: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

volatile uint8_t pressioni;

ISR(INT0_vect) {                     // vettore 2, indirizzo 0x0002
    pressioni++;
    PINB = (1 << PINB5);
    GPIOR0 = pressioni;
}

int main(void) {
    DDRB |= (1 << DDB5);
    PORTD |= (1 << PORTD2);          // pull-up sul pulsante
    EICRA = (1 << ISC01);            // INT0 sul fronte di discesa
    EIMSK = (1 << INT0);             // abilita INT0
    sei();                           // abilita gli interrupt (bit I di SREG)
    while (1) { }
}`,
  },
  theory: `## Polling contro interrupt
In p02 e p03 il programma chiedeva continuamente «è successo?» (polling). Con un **interrupt** è l'hardware ad avvisare: quando una periferica alza un flag e l'interrupt è abilitato, la CPU sospende ciò che sta facendo, esegue una **ISR** (Interrupt Service Routine) e poi riprende esattamente da dove era.

## Che cosa succede, passo per passo
Perché un interrupt venga servito servono tre condizioni: il **flag** della sorgente è alzato (per esempio INTF0 in EIFR), il bit di **abilitazione** della sorgente è a 1 (INT0 in EIMSK) e il bit globale **I di SREG** è a 1 (\`sei()\`). Allora la CPU (capitolo «AVR CPU Core», paragrafo «Reset and Interrupt Handling»):

- finisce l'istruzione in corso;
- spinge sullo stack il program counter (2 byte), azzera il bit I e, per la maggior parte delle sorgenti, cancella il flag;
- salta al **vettore** della sorgente nella tabella vista in c04, che contiene un \`jmp\` alla ISR.

La **risposta minima è di 4 cicli** di clock, più il tempo per finire l'istruzione in corso (fino a 4–5 cicli per call, ret e simili) e il \`jmp\` del vettore. La ISR scritta in C salva poi i registri che usa (prologo) e li ripristina alla fine (epilogo); \`reti\` (4 cicli) torna al programma e rimette a 1 il bit I. Se più interrupt sono in attesa, vince quello con il vettore più basso: INT0 batte i timer, che battono la USART.

## ISR in C
\`\`\`
#include <avr/interrupt.h>
ISR(INT0_vect) { ... }       // il nome del vettore viene da <avr/io.h>
\`\`\`

Un nome di vettore sbagliato è un errore subdolo: la ISR viene compilata come una funzione qualunque, il vettore vero resta collegato a \`__bad_interrupt\`, e al primo interrupt il programma riparte da 0 (c04).

## Sorgenti esterne
- **INT0** (PD2) e **INT1** (PD3): EICRA sceglie per ciascuno livello basso, qualunque cambiamento, fronte di discesa o di salita (bit ISCn1..ISCn0); EIMSK li abilita; EIFR contiene i flag INTF0/INTF1, che si cancellano scrivendo 1.
- **PCINT0..23**: ogni pin può generare un «pin change interrupt», ma i pin sono raggruppati in tre vettori (PCINT0 per la porta B, PCINT1 per la C, PCINT2 per la D). PCICR abilita il gruppo, PCMSKn sceglie i pin. L'ISR scatta a ogni cambiamento, in entrambe le direzioni: per sapere quale pin è cambiato e come, la ISR legge PINx e lo confronta con la lettura precedente.

## Dati condivisi
Una variabile scritta in una ISR e letta nel main va dichiarata **volatile** (c03): senza, il compilatore ottimizzando può leggerla una volta sola. volatile non basta per le variabili di più byte: una lettura di un \`uint16_t\` richiede due istruzioni, e l'ISR può modificarlo fra le due. Si legge con gli interrupt disattivati (\`cli()\` … ripristino di SREG), come in r03.

## ISR brevi
Durante una ISR gli altri interrupt sono bloccati (il bit I è a 0): una ISR lunga aumenta la **latenza** di tutte le altre sorgenti e può far perdere eventi. Regola pratica: nell'ISR si registra l'evento (un contatore, un flag, un byte in un buffer) e si esce; l'elaborazione la fa il ciclo principale. Mai \`_delay_ms\` in una ISR. Allo stesso modo, ogni sezione con \`cli()\` nel main allunga la latenza peggiore di quanto dura.

## Rimbalzi e interrupt
Un pulsante che rimbalza su INT0 genera una raffica di interrupt: ogni rimbalzo è un fronte. Rimedi: filtro RC hardware, oppure disabilitare INT0 nella ISR e riabilitarlo dopo un tempo di stabilità (cancellando il flag rimasto alzato), oppure rinunciare all'interrupt e campionare con un timer.

> Nota sulla simulazione: l'emulatore registra per ogni interrupt il ciclo in cui il flag si è alzato, l'ingresso nella ISR e il \`reti\`: la latenza mostrata va dal flag all'inizio della risposta, cioè comprende il completamento dell'istruzione in corso ma **non** i 4 cicli fissi di risposta (che vanno aggiunti per sapere quando parte il \`jmp\` del vettore). Il sincronizzatore dei pin e l'eventuale risveglio dallo sleep, che sul chip aggiungono cicli, non sono modellati.`,
  schematic: `
  Programma principale        evento su PD2 (fronte di discesa)
      │                               │
      ▼                               ▼  INTF0 = 1, INT0 abilitato, I = 1
  ... istruzione n ──► fine istruzione
                         │  PC sullo stack, I = 0           ← 4 cicli
                         ▼
                  0x0002: jmp ISR_INT0                       ← vettore 2
                         │
                  prologo (push dei registri)
                  corpo della ISR
                  epilogo (pop)
                  reti  ── I = 1, PC dallo stack             ← 4 cicli
                         │
                         ▼
  ... istruzione n+1`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «AVR CPU Core», paragrafi «Reset and Interrupt Handling» e «Interrupt Response Time»', what: 'bit I, priorità, risposta minima di 4 cicli, reti di 4 cicli' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «Interrupts», tabella «Reset and Interrupt Vectors in ATmega328P»', what: 'numero e indirizzo dei vettori INT0, INT1, PCINT0..2, timer' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «External Interrupts», registri EICRA, EIMSK, EIFR, PCICR, PCIFR, PCMSK0..2', what: 'configurazione di INT0/INT1 e dei pin change interrupt' },
    { doc: 'avr-libc reference manual', ref: 'modulo «<avr/interrupt.h>: Interrupts»', what: 'macro ISR, nomi dei vettori, sei e cli' },
  ],
  terms: { 'interruzione': 'interrupt', 'routine di servizio': 'interrupt service routine (ISR)', 'vettore': 'vector', 'latenza': 'latency', 'abilitazione globale': 'global interrupt enable', 'interrupt su cambio di stato': 'pin change interrupt', 'sezione critica': 'critical section' },
  exercises: [
    {
      id: 'p04-datasheet', type: 'DATASHEET', title: 'Vettori e tempi di risposta',
      text: 'Trova nel datasheet (capitoli «Interrupts» e «AVR CPU Core») i valori richiesti.',
      ask: [
        { label: 'Numero del vettore INT0 nella tabella (RESET = 1)', value: () => 2 },
        { label: 'Indirizzo in parole del vettore PCINT2 (esadecimale)', value: () => 0x000A },
        { label: 'Tempo di risposta minimo a un interrupt (cicli di clock)', value: () => 4 },
        { label: 'Cicli di clock per il ritorno da una ISR (reti)', value: () => 4 },
      ],
      hints: [
        'La tabella dei vettori elenca numero, indirizzo e sorgente; il paragrafo «Interrupt Response Time» dà i tempi.',
        'INT0 viene subito dopo RESET. PCINT2 è il sesto vettore; ogni vettore occupa 2 parole.',
        'INT0 = vettore 2; PCINT2 = vettore 6, indirizzo 2 · (6 − 1) = 0x000A; risposta minima 4 cicli; reti 4 cicli.',
      ],
      explain: 'Il gruppo PCINT2 copre la porta D (PCINT16..23). I 4 cicli di risposta sono il minimo: si aggiungono il completamento dell\'istruzione in corso e il jmp del vettore, e poi il prologo della ISR scritta in C. Nella vista «Interrupt» del banco vedi la somma reale.',
    },
    {
      id: 'p04-measure', type: 'MEASURE', title: 'Misurare la latenza',
      text: 'Un segnale esterno commuta D4 dieci volte; ogni cambiamento genera un PCINT2, la cui ISR copia il livello di D4 su D13. Il ciclo principale, ogni tanto, disattiva gli interrupt per aggiornare una variabile a 32 bit. Esegui il programma e leggi nella vista «Interrupt» i valori richiesti.',
      program: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

volatile uint32_t giri;

ISR(PCINT2_vect) {
    if (PIND & (1 << PIND4)) PORTB |= (1 << PORTB5);
    else PORTB &= ~(1 << PORTB5);
}

int main(void) {
    DDRB |= (1 << DDB5);
    PCMSK2 = (1 << PCINT20);         // PD4
    PCICR = (1 << PCIE2);
    sei();
    while (1) {
        cli();
        giri++;                       // 32 bit: aggiornamento non atomico, protetto
        sei();
    }
}`,
      setup: m => { m.drive('D4', 0); for (let k = 0; k < 10; k++) m.atMs(1 + k * 1.37, x => x.drive('D4', (k + 1) % 2)); },
      ms: 16,
      ask: [
        { label: 'Numero di esecuzioni della ISR PCINT2', value: (m, P) => P.irqs(m, 'PCINT2').length },
        { label: 'Latenza minima (cicli dal cambiamento all\'ingresso nella ISR)', value: (m, P) => P.irqLatencyCycles(m, 'PCINT2').min },
        { label: 'Latenza massima (cicli)', value: (m, P) => P.irqLatencyCycles(m, 'PCINT2').max },
        { label: 'Durata massima della ISR (cicli, dall\'ingresso al reti)', value: (m, P) => P.isrDurationCycles(m, 'PCINT2').max },
      ],
      hints: [
        'Apri la vista «Interrupt»: ogni riga ha il ciclo del flag, l\'ingresso nella ISR e l\'uscita.',
        'La latenza è ingresso − flag; varia perché il cambiamento può arrivare mentre gli interrupt sono disattivati da cli().',
        'Leggi minimo e massimo sulle dieci righe; la durata è uscita − ingresso.',
      ],
      explain: 'La latenza minima corrisponde a un cambiamento arrivato con gli interrupt abilitati; la massima a uno arrivato appena dopo cli(), che deve aspettare la fine dell\'incremento a 32 bit. È la ragione per cui le sezioni critiche vanno tenute corte: la loro durata si somma alla latenza peggiore di tutti gli interrupt (r01).',
    },
    {
      id: 'p04-write', type: 'WRITE', title: 'Contatore su INT0',
      text: 'Conta le pressioni di un pulsante su D2 (verso GND, senza resistenze esterne) con l\'interrupt INT0 sul fronte di discesa e mostra il conteggio, modulo 16, su PB0–PB3 (D8–D11). Il pulsante di questo esercizio non rimbalza. La variabile condivisa fra ISR e main va dichiarata correttamente.',
      starter: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

uint8_t conteggio;

ISR(INT0_vect) {
    conteggio++;
}

int main(void) {
    DDRB |= 0x0F;
    PORTD |= (1 << PORTD2);
    // configura INT0
    while (1) {
        PORTB = (PORTB & 0xF0) | (conteggio & 0x0F);
    }
}`,
      solution: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

volatile uint8_t conteggio;

ISR(INT0_vect) {
    conteggio++;
}

int main(void) {
    DDRB |= 0x0F;
    PORTD |= (1 << PORTD2);
    EICRA = (1 << ISC01);          // fronte di discesa
    EIMSK = (1 << INT0);
    sei();
    while (1) {
        PORTB = (PORTB & 0xF0) | (conteggio & 0x0F);
    }
}`,
      require: [[/ISR\s*\(\s*INT0_vect\s*\)/, 'Serve una ISR per INT0_vect.']],
      scenarios: [3, 7, 19].map(n => ({
        name: `${n} pressioni`, ms: 30 + n * 20 + 20,
        setup: m => { for (let k = 0; k < n; k++) m.press('D2', 30 + k * 20, { holdMs: 8 }); },
        check: (m, ref, P, compiled) => {
          const fin = nibbleP(m, P, 30 + n * 20 + 19);
          const isr = P.irqs(m, 'INT0').length;
          return [
            [noVolatileWarning(compiled), 'La variabile condivisa con la ISR è volatile', noVolatileWarning(compiled) ? 'sì' : 'no: il compilatore avvisa'],
            [isr === n, 'Una ISR INT0 per pressione', isr + ' ISR'],
            [fin === n % 16, `PB0–PB3 mostrano ${n} mod 16 = ${n % 16}`, String(fin)],
          ];
        },
      })),
      hints: [
        'Tre condizioni perché la ISR parta: il flag, l\'abilitazione della sorgente, il bit I globale. Quali mancano?',
        'EICRA sceglie il fronte (ISC01 = 1, ISC00 = 0: discesa), EIMSK abilita INT0, sei() il bit I. E la variabile scritta nella ISR va dichiarata volatile.',
        'volatile uint8_t conteggio; EICRA = (1 << ISC01); EIMSK = (1 << INT0); sei();',
      ],
      explain: 'Il main non sa nulla del pulsante: legge una variabile che cambia «da sola». Il compilatore ese-cc rilegge sempre la memoria e funzionerebbe anche senza volatile, ma avvisa: con avr-gcc -Os il ciclo while potrebbe leggere conteggio una volta sola e non aggiornare mai i LED.',
    },
    {
      id: 'p04-debug', type: 'DEBUG', title: 'Il programma che riparte da capo',
      text: 'Timer1 in CTC dovrebbe chiamare una ISR ogni 10 ms; ogni 10 chiamate l\'ISR inverte D13, che quindi lampeggia a 5 Hz. All\'avvio il programma scrive 0xA5 in GPIOR0. Il LED non lampeggia mai e l\'uscita di debug è piena di 0xA5: il programma riparte continuamente.',
      starter: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

volatile uint8_t tick;

ISR(TIMER1_OVF_vect) {
    if (++tick >= 10) {
        tick = 0;
        PINB = (1 << PINB5);
    }
}

int main(void) {
    GPIOR0 = 0xA5;                   // segnale di avvio
    DDRB |= (1 << DDB5);
    OCR1A = 19999;                   // 16 MHz / 8 / 20000 = 100 Hz
    TCCR1B = (1 << WGM12) | (1 << CS11);
    TIMSK1 = (1 << OCIE1A);
    sei();
    while (1) { }
}`,
      solution: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

volatile uint8_t tick;

ISR(TIMER1_COMPA_vect) {
    if (++tick >= 10) {
        tick = 0;
        PINB = (1 << PINB5);
    }
}

int main(void) {
    GPIOR0 = 0xA5;                   // segnale di avvio
    DDRB |= (1 << DDB5);
    OCR1A = 19999;                   // 16 MHz / 8 / 20000 = 100 Hz
    TCCR1B = (1 << WGM12) | (1 << CS11);
    TIMSK1 = (1 << OCIE1A);
    sei();
    while (1) { }
}`,
      require: [[/GPIOR0\s*=\s*0xA5/, 'Il segnale di avvio (GPIOR0 = 0xA5) deve restare.']],
      scenarios: [{
        name: 'Un secondo e un decimo', ms: 1100,
        check: (m, ref, P) => {
          const boots = m.debugOut.filter(v => v === 0xA5).length;
          const s = P.signal(m, 'B5', 10, 1100);
          return [
            [boots === 1, 'Il programma parte una volta sola', boots + ' avvii'],
            [s.freqHz !== null && Math.abs(s.freqHz - 5) < 0.01, 'D13 lampeggia a 5 Hz', s.freqHz === null ? 'nessun lampeggio' : P.fmt(s.freqHz, 3) + ' Hz'],
          ];
        },
      }],
      hints: [
        'Guarda la tabella dei vettori nella vista «Assembly»: dove punta il vettore dell\'interrupt che hai abilitato?',
        'TIMSK1 abilita OCIE1A, l\'interrupt di confronto A; la ISR è collegata al vettore di overflow. Il vettore abilitato senza ISR salta a __bad_interrupt.',
        'Rinomina la ISR in TIMER1_COMPA_vect.',
      ],
      explain: 'Il vettore TIMER1_COMPA puntava a __bad_interrupt, cioè a un salto all\'indirizzo 0: il codice di avvio ripartiva, riscriveva 0xA5 e riabilitava l\'interrupt, all\'infinito. Non è un reset hardware (i registri delle periferiche non tornano ai valori iniziali), ed è per questo che il sintomo può essere così confuso. avr-gcc avvisa se il nome della ISR non è un vettore noto, ma non se è il vettore sbagliato.',
    },
    {
      id: 'p04-final', type: 'FAULT', title: 'Il pulsante che conta troppo', final: true,
      text: 'Il contatore su INT0 dell\'esercizio precedente, montato in macchina con un pulsante vero, conta due o tre volte per pressione: i rimbalzi generano più fronti di discesa. Correggi il firmware: una pressione = un incremento, anche con rimbalzi in chiusura e in apertura. Vincoli: la ISR deve restare breve (al massimo 200 cicli: niente attese nella ISR) e il conteggio sui LED deve aggiornarsi entro 2 ms dall\'inizio di ogni pressione.',
      starter: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

volatile uint8_t conteggio;

ISR(INT0_vect) {
    conteggio++;
}

int main(void) {
    DDRB |= 0x0F;
    PORTD |= (1 << PORTD2);
    EICRA = (1 << ISC01);
    EIMSK = (1 << INT0);
    sei();
    while (1) {
        PORTB = (PORTB & 0xF0) | (conteggio & 0x0F);
    }
}`,
      solution: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <util/delay.h>
#include <stdint.h>

volatile uint8_t conteggio;
volatile uint8_t in_attesa;

ISR(INT0_vect) {
    conteggio++;
    EIMSK &= ~(1 << INT0);           // ignora i rimbalzi successivi
    in_attesa = 1;
}

int main(void) {
    DDRB |= 0x0F;
    PORTD |= (1 << PORTD2);
    EICRA = (1 << ISC01);
    EIMSK = (1 << INT0);
    sei();
    while (1) {
        PORTB = (PORTB & 0xF0) | (conteggio & 0x0F);
        if (in_attesa) {
            // l'ISR può essere arrivata dopo la riga precedente: mostra subito il nuovo valore
            PORTB = (PORTB & 0xF0) | (conteggio & 0x0F);
            uint8_t alto = 0;
            while (alto < 20) {      // 20 ms consecutivi di pulsante rilasciato
                _delay_ms(1);
                if (PIND & (1 << PIND2)) alto++;
                else alto = 0;
            }
            EIFR = (1 << INTF0);     // cancella il flag alzato dai rimbalzi
            in_attesa = 0;
            EIMSK |= (1 << INT0);
        }
    }
}`,
      require: [[/ISR\s*\(\s*INT0_vect\s*\)/, 'Il conteggio deve restare nella ISR di INT0.']],
      scenarios: [
        [6, 4, 50, 150, 'Sei pressioni, rimbalzi forti'],
        [17, 2, 40, 110, 'Diciassette pressioni ravvicinate'],
      ].map(([n, b, hold, gap, name]) => ({
        name, ms: 30 + n * gap + 60,
        setup: m => { for (let k = 0; k < n; k++) m.press('D2', 30 + k * gap, { bounces: b, holdMs: hold }); },
        check: (m, ref, P, compiled) => {
          const fin = nibbleP(m, P, 30 + n * gap + 59);
          const d = P.isrDurationCycles(m, 'INT0');
          let late = -1;
          for (let k = 0; k < n && late < 0; k++) if (nibbleP(m, P, 30 + k * gap + 2) !== (k + 1) % 16) late = k;
          return [
            [fin === n % 16, `Conteggio ${n} mod 16 = ${n % 16}`, String(fin)],
            [late < 0, 'Ogni pressione conta una volta e compare sui LED entro 2 ms', late < 0 ? 'sempre' : `2 ms dopo la pressione ${late + 1} i LED mostrano ${nibbleP(m, P, 30 + late * gap + 2)}`],
            [d !== null && d.max <= 200, 'ISR INT0 al massimo 200 cicli', d === null ? 'nessuna ISR' : d.max + ' cicli'],
            [noVolatileWarning(compiled), 'Variabili condivise volatile', noVolatileWarning(compiled) ? 'sì' : 'no'],
          ];
        },
      })),
      hints: [
        'Guarda nella vista «Interrupt» quante volte entra la ISR per una sola pressione.',
        'Dopo il primo fronte disabilita INT0 dentro la ISR e segnala al main l\'evento; il main aspetta che il pulsante sia stabile e riabilita l\'interrupt. Non aspettare dentro la ISR.',
        'Nella ISR: conteggio++; EIMSK &= ~(1 << INT0); in_attesa = 1;. Nel main: quando in_attesa, aspetta 20 ms consecutivi con PIND2 a 1, poi EIFR = (1 << INTF0); EIMSK |= (1 << INT0);',
      ],
      explain: 'Il flag INTF0 resta memorizzato anche con INT0 disabilitato: se non lo si cancella prima di riabilitare, l\'ultimo rimbalzo produce subito un interrupt in più. La ISR resta di poche decine di cicli, quindi non ritarda gli altri interrupt. Per molti pulsanti si preferisce campionarli tutti con un interrupt di timer ogni 1–5 ms: un solo meccanismo, tempi deterministici (s03, r02).',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'pulsanti', 'led', 'resistori', 'breadboard'],
    safety: ['Pulsante fra D2 e GND, pull-up interno attivo.', 'Solo i 5 V della scheda.', 'Il caricamento del firmware sulla scheda parte solo dopo la tua conferma.'],
    steps: ['Carica il codice iniziale del contatore su INT0 con quattro LED su D8–D11.', 'Premi il pulsante 20 volte contando a voce e annota il valore finale (modulo 16).', 'Carica la soluzione con l\'antirimbalzo e ripeti.'],
    measure: [{ key: 'senza', label: 'Incrementi su 20 pressioni senza antirimbalzo (decodificati dai LED, tenendo conto del modulo 16)', unit: '' }, { key: 'con', label: 'Incrementi su 20 pressioni con antirimbalzo', unit: '' }],
    compare: m => [`Senza antirimbalzo: ${m.senza} incrementi per 20 pressioni (${(m.senza / 20).toFixed(2)} per pressione). Con antirimbalzo: ${m.con}. Il numero di rimbalzi dipende dal pulsante, dalla forza e dall\'usura: per questo il firmware deve gestirli sempre, anche se il prototipo sembrava funzionare.`],
  },
  next: 'p05–p07 usano gli interrupt di timer, ADC e USART; r01 misura latenza e jitter in modo sistematico; r03 affronta le race condition sulle variabili condivise.',
});
}
})(typeof globalThis !== 'undefined' ? globalThis : this);
