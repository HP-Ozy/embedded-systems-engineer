// Dominio 12 — Mestiere dell'ingegnere embedded (strati q01–q03).
// Le misure si ricavano dalla traccia dell'emulatore con gli stessi strumenti dell'analizzatore logico;
// le domande di metodo (impostazioni dello strumento, consumi, tracciabilità, versioni) si calcolano con formule nel codice.
'use strict';
(function (G) {
const ESE = G.ESE;

const ADC_FN = `static uint16_t adc_read(uint8_t ch) {
    ADMUX = (1 << REFS0) | ch;
    ADCSRA |= (1 << ADSC);
    while (ADCSRA & (1 << ADSC)) { }
    return ADC;
}`;

// ───────────────────────────── q01 ─────────────────────────────
const Q01_PWM = `#include <avr/io.h>

int main(void) {
    DDRB |= (1 << DDB1);                                   // OC1A = PB1 (D9)
    ICR1 = 3999;                                           // TOP
    OCR1A = 1199;
    TCCR1A = (1 << COM1A1) | (1 << WGM11);                 // fast PWM, modo 14 (TOP = ICR1)
    TCCR1B = (1 << WGM13) | (1 << WGM12) | (1 << CS11) | (1 << CS10);   // prescaler 64
    while (1) { }
}`;

const Q01_JITTER = `#include <avr/io.h>
#include <avr/interrupt.h>
#include <util/delay.h>

ISR(TIMER0_COMPA_vect) {
    PINB = (1 << PINB0);               // inverte D8 a ogni interruzione
}

int main(void) {
    DDRB = (1 << DDB0);
    TCCR0A = (1 << WGM01);             // CTC
    OCR0A = 249;                       // 1 ms con prescaler 64
    TIMSK0 = (1 << OCIE0A);
    TCCR0B = (1 << CS01) | (1 << CS00);
    sei();
    while (1) {
        cli();                         // sezione critica di 30 µs
        _delay_us(30);
        sei();
        _delay_us(170);
    }
}`;

ESE.layer({
  id: 'q01', domain: 12, title: 'Strumenti: oscilloscopio, analizzatore logico, debugger, JTAG/SWD/GDB', en: 'Instruments: oscilloscope, logic analyzer, debugger, JTAG/SWD/GDB',
  requires: ['p05', 'r01'],
  objectives: [
    'Impostare un oscilloscopio: base dei tempi, sensibilità verticale, trigger, banda, sonda 10x.',
    'Scegliere la frequenza di campionamento di un analizzatore logico e usare la decodifica dei protocolli.',
    'Misurare periodo, duty cycle e jitter di un segnale prodotto dal firmware.',
    'Conoscere le interfacce di debug (debugWIRE sull\'ATmega328P, JTAG e SWD sui Cortex-M) e i comandi base di GDB.',
  ],
  observe: {
    text: 'Il programma genera con il Timer1 un PWM su D9. Apri l\'analizzatore logico del banco: misura il periodo fra due fronti di salita e la larghezza dell\'impulso, poi confronta con i valori calcolati da ICR1, OCR1A e dal prescaler.',
    program: Q01_PWM,
  },
  theory: `## Oscilloscopio
L'**oscilloscopio** mostra la tensione in funzione del tempo. Le impostazioni fondamentali:

- **base dei tempi** (time/div): il tempo rappresentato da una divisione orizzontale. Lo schermo ha di solito 10 divisioni orizzontali: per vedere 4 periodi di un segnale a 1 kHz (4 ms) servono 0,4 ms/div;
- **sensibilità verticale** (V/div), su 8 divisioni verticali tipiche, e **accoppiamento** DC (tutto il segnale) o AC (solo la parte variabile);
- **trigger**: la condizione che «ferma» l'immagine, per esempio un fronte di salita che attraversa 1,5 V. Senza trigger un segnale periodico scorre e non si legge. Il trigger a impulso (larghezza minore o maggiore di un valore) cattura i glitch;
- **banda** (bandwidth): la frequenza a cui l'ampiezza misurata cala di 3 dB. Per un fronte, la relazione approssimata è **banda ≈ 0,35 / tempo di salita**: per vedere fronti da 7 ns servono circa 50 MHz, e la regola pratica chiede una banda da 3 a 5 volte maggiore della frequenza più alta di interesse;
- **frequenza di campionamento**: negli oscilloscopi digitali deve essere molto più alta della banda (tipicamente 2,5–5 volte almeno).

La **sonda 10x** attenua il segnale di 10 volte ma carica molto meno il circuito (tipicamente 10 MΩ invece di 1 MΩ, e capacità molto più bassa) e ha più banda. L'oscilloscopio deve sapere che la sonda è 10x: se è impostato su 1x, mostra un valore 10 volte più piccolo. La sonda 10x va **compensata** con il segnale quadro del connettore di calibrazione (vite di regolazione: angoli né arrotondati né con picchi). E la massa della sonda è collegata alla terra di protezione dell'oscilloscopio: **mai** collegare il coccodrillo di massa a un punto che non sia a potenziale di terra (per esempio in un circuito alimentato da rete senza trasformatore di isolamento).

## Analizzatore logico
L'**analizzatore logico** campiona molti canali digitali (8, 16 o più) e registra solo 0 e 1. Si sceglie la **frequenza di campionamento** almeno **4 volte** la frequenza del segnale più veloce (regola pratica; con 10 volte i tempi si misurano meglio): per un clock SPI a 4 MHz servono almeno 16 MS/s. Il punto forte è la **decodifica dei protocolli** (UART, SPI, I2C, CAN): l'analizzatore trasforma i bit in byte e trame, e mostra errori di framing, ACK mancanti, tempi fuori specifica. Sul banco virtuale l'analizzatore legge la traccia dell'emulatore: le misure sono esatte al ciclo di clock.

## Debugger
Un **debugger** ferma la CPU e permette di guardarci dentro. Concetti:

- **breakpoint**: si ferma quando il PC raggiunge un indirizzo. Quelli hardware sono pochi (comparatori nel chip); quelli software sostituiscono un'istruzione con \`break\`;
- **watchpoint**: si ferma quando una variabile viene letta o scritta (serve supporto hardware);
- **passo singolo** (step), **stack delle chiamate**, lettura di registri e memoria.

Fermare la CPU non ferma le periferiche: un timer continua a contare, una UART perde byte, un motore continua a girare. Per questo sui sistemi in movimento si preferiscono il **tracing** e i messaggi di log a basso costo.

## JTAG, SWD, debugWIRE e GDB
- **JTAG** (IEEE 1149.1) è nato per il collaudo delle schede (boundary scan) ed è usato anche per il debug: 4 o 5 fili (TCK, TMS, TDI, TDO, opzionale TRST).
- **SWD** (Serial Wire Debug) è l'interfaccia di debug a 2 fili (SWDIO, SWCLK) dei processori ARM Cortex-M, che supportano in genere anche JTAG.
- L'**ATmega328P non ha JTAG**: ha **debugWIRE**, un protocollo a un filo che usa il pin di RESET. Si abilita con il fuse DWEN; mentre è attivo il pin di reset non funziona come reset, e si torna alla programmazione ISP disabilitandolo dal debugger. Servono strumenti che lo supportano (per esempio Atmel-ICE o MPLAB SNAP).

**GDB** è il debugger a riga di comando della toolchain GNU. Si collega al chip attraverso un server (OpenOCD, pyOCD, avarice o il server del produttore) con \`target remote :porta\`. Comandi base:

\`\`\`
break main          (b)  breakpoint su una funzione o file:riga
continue            (c)  riparte fino al prossimo breakpoint
step / next         (s/n) una riga, entrando o no nelle funzioni
stepi               (si) una istruzione macchina
print var           (p)  valore di una variabile;  p/x var in esadecimale
x/8xb 0x100              esamina 8 byte di memoria in esadecimale
info registers           registri della CPU
backtrace           (bt) stack delle chiamate
watch var                watchpoint sulla scrittura
\`\`\`

> nota: il banco virtuale ha già un debugger (passo singolo, registri, memoria) e misure esatte al ciclo. Uno strumento vero aggiunge ciò che l'emulatore non ha: rumore, rimbalzi, tempi di salita, accoppiamenti fra tracce. Imparare a misurare sul banco fisico resta indispensabile.`,
  schematic: `
   oscilloscopio CH1 ──sonda 10x── punta su D9 (OC1A), coccodrillo di massa su GND della scheda
   analizzatore logico: CH0 ── D8, CH1 ── D9, CH2 ── D1 (TXD), GND ── GND
   debug: ATmega328P ── debugWIRE sul pin RESET (PC6, piedino 1 del PDIP)
          Cortex-M   ── SWD: SWDIO, SWCLK, GND (+ VTref)`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «debugWIRE On-chip Debug System»', what: 'debugWIRE sul pin di RESET, abilitazione con il fuse DWEN, limitazioni' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «Memory Programming», tabella «Fuse High Byte»', what: 'posizione del fuse DWEN' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «16-bit Timer/Counter1 with PWM», paragrafo «Fast PWM Mode»', what: 'frequenza del PWM = fclk / (N · (1 + TOP))' },
    { doc: 'GDB User Manual', ref: 'capitoli «Stopping and Continuing» ed «Examining Data»', what: 'break, continue, step, print, x' },
  ],
  terms: { 'oscilloscopio': 'oscilloscope', 'base dei tempi': 'timebase (time/div)', 'banda passante': 'bandwidth', 'sonda attenuatrice 10x': '10x probe', 'compensazione della sonda': 'probe compensation', 'analizzatore logico': 'logic analyzer', 'frequenza di campionamento': 'sample rate', 'decodifica del protocollo': 'protocol decode', 'punto di arresto': 'breakpoint', 'passo singolo': 'single step', 'tremolio temporale': 'jitter' },
  exercises: [
    {
      id: 'q01-pwm', type: 'MEASURE', title: 'Periodo e duty cycle all\'analizzatore logico',
      text: 'Esegui il programma, apri l\'analizzatore logico su D9 e misura il segnale. Poi verifica le misure con le formule del datasheet.',
      program: Q01_PWM,
      ms: 60,
      ask: [
        { label: 'Periodo (ms)', value: (m, P) => P.signal(m, 'B1', 5, 60).periodMs, tol: 0.05 },
        { label: 'Durata dell\'impulso alto (ms)', value: (m, P) => P.signal(m, 'B1', 5, 60).highMs, tol: 0.02 },
        { label: 'Duty cycle (%)', value: (m, P) => P.signal(m, 'B1', 5, 60).dutyPct, tol: 0.3 },
      ],
      hints: ['Nell\'analizzatore il periodo è la distanza fra due fronti di salita consecutivi.', 'Con prescaler 64 il timer conta a 16 MHz / 64 = 250 kHz, cioè 4 µs per passo; il periodo è (ICR1 + 1) passi.', 'Periodo = 4000 × 4 µs = 16 ms; in fast PWM non invertente l\'uscita resta alta per OCR1A + 1 = 1200 passi = 4,8 ms; duty = 1200 / 4000.'],
      explain: 'Misura e calcolo coincidono perché il timer è sincrono con il clock. Su una scheda vera l\'errore del quarzo sposta la frequenza di qualche decina di ppm, e l\'oscilloscopio mostra in più i tempi di salita e discesa del pin.',
    },
    {
      id: 'q01-scope', type: 'PREDICT', title: 'Impostare gli strumenti',
      text: 'Devi osservare: (a) un segnale quadro da 2,5 kHz, 3,3 V picco-picco, volendo 5 periodi sullo schermo da 10 divisioni orizzontali; (b) lo stesso segnale con una sonda 10x, ma con l\'oscilloscopio lasciato su «1x»; (c) fronti con tempo di salita di 3,5 ns; (d) un bus SPI con clock a 8 MHz all\'analizzatore logico, con la regola delle 4 volte.',
      ask: [
        { label: '(a) Base dei tempi (µs/div)', value: () => 5 / 2500 / 10 * 1e6, tol: 1 },
        { label: '(b) Ampiezza picco-picco mostrata (V)', value: () => 3.3 / 10, tol: 0.01 },
        { label: '(c) Banda minima con banda ≈ 0,35 / tr (MHz)', value: () => 0.35 / 3.5e-9 / 1e6, tol: 1 },
        { label: '(d) Frequenza di campionamento minima (MS/s)', value: () => 8 * 4, tol: 0.5 },
      ],
      hints: ['Ogni domanda è una sola formula: tempo totale / divisioni, fattore della sonda, 0,35 / tr, 4 × frequenza.', '5 periodi da 400 µs = 2 ms su 10 divisioni; la sonda divide per 10 e l\'oscilloscopio non lo sa.', '(a) 200 µs/div; (b) 0,33 V; (c) 0,35 / 3,5 ns = 100 MHz; (d) 32 MS/s.'],
      explain: 'L\'errore (b) è il più frequente in laboratorio: una tensione dieci volte più piccola del previsto fa pensare a un guasto che non c\'è. Per (c), con 100 MHz il fronte si vede appena: in pratica si sceglie uno strumento con banda maggiore, perché anche la sonda e l\'oscilloscopio hanno il loro tempo di salita.',
    },
    {
      id: 'q01-datasheet', type: 'DATASHEET', title: 'L\'interfaccia di debug dell\'ATmega328P',
      text: 'Apri il datasheet dell\'ATmega328P: capitolo «debugWIRE On-chip Debug System», tabella «Fuse High Byte» nel capitolo «Memory Programming» e la piedinatura del package PDIP a 28 piedini.',
      ask: [
        { label: 'Numero del piedino PDIP-28 usato da debugWIRE (RESET/PC6)', value: () => 1 },
        { label: 'Posizione del bit DWEN nel Fuse High Byte (0–7)', value: () => 6 },
      ],
      hints: ['debugWIRE usa un solo filo: quello di reset.', 'Nella piedinatura PDIP il piedino 1 è contrassegnato dalla tacca; nel Fuse High Byte i bit sono, dal 7 in giù, RSTDISBL, DWEN, SPIEN, …', 'Piedino 1; DWEN è il bit 6.'],
      explain: 'Poiché debugWIRE occupa il pin di reset, sulla scheda Arduino Uno il condensatore che collega il reset al convertitore USB per l\'auto-reset disturba il protocollo: per usare debugWIRE va scollegato (c\'è un ponticello da tagliare, «RESET EN»). Chi cerca il JTAG sull\'ATmega328P non lo trova: c\'è su altri AVR come l\'ATmega32 o l\'ATmega1284P.',
    },
    {
      id: 'q01-jitter', type: 'MEASURE', title: 'Il jitter causato da una sezione critica', final: true,
      text: 'L\'interruzione del Timer0 inverte D8 ogni 1 ms. Il ciclo principale disabilita le interruzioni per 30 µs ogni 200 µs circa. Misura dalla traccia (analizzatore logico su D8 e vista «Interruzioni») frequenza, jitter del periodo e latenza massima dell\'interruzione.',
      program: Q01_JITTER,
      ms: 200,
      ask: [
        { label: 'Frequenza del segnale su D8 (Hz)', value: (m, P) => P.signal(m, 'B0', 2, 200).freqHz, tol: 1 },
        { label: 'Jitter del periodo, massimo − minimo (µs)', value: (m, P) => P.signal(m, 'B0', 2, 200).jitterUs, tol: 2 },
        { label: 'Latenza massima di TIMER0_COMPA (cicli di clock)', value: (m, P) => P.irqLatencyCycles(m, 'TIMER0_COMPA').max, tol: 8 },
      ],
      hints: ['Il pin si inverte a ogni interruzione: due interruzioni fanno un periodo.', 'Il jitter è la differenza fra il periodo più lungo e il più corto misurati; la latenza è il tempo fra il flag OCF0A e l\'ingresso nell\'ISR, nella vista «Interruzioni».', 'La frequenza è 500 Hz; la latenza peggiore è circa la durata della sezione critica, 30 µs × 16 cicli/µs = 480 cicli; il jitter del periodo può arrivare quasi al doppio, perché un fronte in ritardo allunga un periodo e accorcia il successivo.'],
      explain: 'Il periodo medio resta esatto (il timer in CTC non perde il passo), ma ogni fronte può arrivare in ritardo fino alla durata della sezione critica. È il motivo per cui le sezioni critiche si tengono brevissime (r03) e le uscite con requisiti di tempo stretti si generano in hardware (Output Compare, PWM), non con un\'ISR che commuta un pin.',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'oscilloscopio', 'analizzatore-logico', 'breadboard'],
    safety: ['Misure solo sui segnali a 5 V della scheda alimentata da USB.', 'Il coccodrillo di massa della sonda va sul GND della scheda: mai su un punto a potenziale diverso.', 'Il caricamento del firmware sulla scheda parte solo dopo la tua conferma.'],
    steps: ['Compensa la sonda 10x sul segnale di calibrazione dell\'oscilloscopio.', 'Carica il programma del PWM e misura periodo e duty su D9 con l\'oscilloscopio (trigger sul fronte di salita).', 'Collega l\'analizzatore logico a D8 con il programma del jitter e misura il periodo minimo e massimo con la persistenza o con le statistiche dello strumento.', 'Misura il tempo di salita del fronte su D9 (10 %–90 %).'],
    measure: [{ key: 'per', label: 'Periodo del PWM misurato', unit: 'ms' }, { key: 'tr', label: 'Tempo di salita del fronte', unit: 'ns' }],
    compare: m => [`Periodo atteso 16 ms: scarto ${((m.per / 16 - 1) * 100).toFixed(2)} %. Il tempo di salita misurato (${m.tr} ns) include quello della sonda e dello strumento: con una banda di 0,35 / ${m.tr} ns ≈ ${(350 / m.tr).toFixed(0)} MHz sei al limite di ciò che il tuo oscilloscopio può mostrare?`],
  },
  next: 'q02 usa le stesse misure per ottimizzare il codice e per i test automatici; r02 e r04 misurano il WCET con il pin di debug che hai usato qui.',
});

// ───────────────────────────── q02 ─────────────────────────────
const Q02_SAT_SOL = `#include <avr/io.h>
#include <stdint.h>

${ADC_FN}

// Funzioni pure: stesso ingresso, stessa uscita, nessun registro. Si possono provare anche sul PC.
uint8_t sat_add_u8(uint8_t a, uint8_t b) {
    uint16_t s = (uint16_t)a + b;
    return (s > 255U) ? 255U : (uint8_t)s;
}

uint8_t sat_sub_u8(uint8_t a, uint8_t b) {
    return (a > b) ? (uint8_t)(a - b) : 0U;
}

int main(void) {
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
    uint8_t a = (uint8_t)(adc_read(0) >> 2);   // vettori di prova dagli ingressi analogici
    uint8_t b = (uint8_t)(adc_read(1) >> 2);
    GPIOR0 = sat_add_u8(a, b);                 // risultati sul canale di debug
    GPIOR0 = sat_sub_u8(a, b);
    while (1) { }
}`;
const Q02_SAT_STARTER = Q02_SAT_SOL
  .replace(/uint8_t sat_add_u8[\s\S]*?\n}\n/, 'uint8_t sat_add_u8(uint8_t a, uint8_t b) {\n    return a + b;            // TODO: saturare a 255\n}\n')
  .replace(/uint8_t sat_sub_u8[\s\S]*?\n}\n/, 'uint8_t sat_sub_u8(uint8_t a, uint8_t b) {\n    return a - b;            // TODO: saturare a 0\n}\n');
const satCase = (va, vb) => ({
  name: `A0 = ${String(va).replace('.', ',')} V, A1 = ${String(vb).replace('.', ',')} V`, ms: 2,
  setup: m => { m.analog[0] = va; m.analog[1] = vb; },
  check: (m, ref) => {
    const g = m.debugOut.slice(-2), w = ref.debugOut.slice(-2);
    return [[g.length === 2 && g[0] === w[0] && g[1] === w[1], `sat_add = ${w[0]}, sat_sub = ${w[1]}`, g.length === 2 ? `${g[0]}, ${g[1]}` : 'nessun risultato in GPIOR0']];
  },
});

const Q02_OPT_STARTER = `#include <avr/io.h>
#include <stdint.h>

${ADC_FN}

uint16_t buf[16];
uint8_t idx = 0;

int main(void) {
    DDRB = (1 << DDB0);                    // PB0: misura del tempo di calcolo
    DDRD = 0xFF;                           // PORTD: percentuale 0–100
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
    while (1) {
        uint16_t raw = adc_read(0);
        PORTB |= (1 << PB0);               // inizio del calcolo
        buf[idx] = raw;
        idx = (idx + 1) % 16;
        int32_t sum = 0;
        for (uint8_t i = 0; i < 16; i++) sum += buf[i];
        int32_t avg = sum / 16;
        uint8_t pct = (uint8_t)(avg * 100 / 1023);
        PORTB &= ~(1 << PB0);              // fine del calcolo
        PORTD = pct;
    }
}`;
const Q02_OPT_SOL = `#include <avr/io.h>
#include <stdint.h>

${ADC_FN}

uint16_t buf[16];
uint8_t idx = 0;
uint16_t sum = 0;                          // somma mantenuta: 16 × 1023 = 16368, sta in 16 bit

int main(void) {
    DDRB = (1 << DDB0);
    DDRD = 0xFF;
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
    while (1) {
        uint16_t raw = adc_read(0);
        PORTB |= (1 << PB0);
        sum = sum - buf[idx] + raw;        // media mobile in O(1)
        buf[idx] = raw;
        idx = (idx + 1) & 0x0F;            // % 16 → maschera
        uint16_t avg = sum >> 4;           // / 16 → scorrimento
        uint8_t pct = (uint8_t)((avg * 25U) >> 8);   // ≈ avg · 100 / 1024, errore ≤ 1
        PORTB &= ~(1 << PB0);
        PORTD = pct;
    }
}`;
const optCase = v => ({
  name: `Ingresso a ${String(v).replace('.', ',')} V`, ms: 12,
  setup: m => { m.analog[0] = v; },
  check: (m, ref, P) => {
    const w = P.pulses(m, 'B0', 1, 1, 12).map(p => p.ms * 1000), max = w.length ? Math.max(...w) : null;
    const g = m.reg('PORTD'), r = ref.reg('PORTD');
    return [
      [Math.abs(g - r) <= 1, `Percentuale = ${r} ± 1`, String(g)],
      [max !== null && max <= 20, 'Tempo di calcolo (impulso su PB0) ≤ 20 µs', max === null ? 'nessun impulso' : P.fmt(max, 2) + ' µs'],
    ];
  },
});

// Consumi: valori del circuito (misurati sul prototipo), non del datasheet
const PW = { ia: 15, ta: 2, is: 0.005, T: 1000, cap: 1000 };   // mA, ms, mA, ms, mAh
const iavg = () => (PW.ia * PW.ta + PW.is * (PW.T - PW.ta)) / PW.T;   // mA

ESE.layer({
  id: 'q02', domain: 12, title: 'Testing, analisi statica, ottimizzazione di memoria, CPU e consumi', en: 'Testing, static analysis, memory/CPU/power optimization',
  requires: ['q01', 'c05', 'p06'],
  objectives: [
    'Distinguere test unitari sul PC (host) e sul microcontrollore (target), test di integrazione e test hardware.',
    'Scrivere funzioni pure e provarle con vettori di prova che includono i casi limite.',
    'Ottimizzare un ciclo critico misurandone il tempo con un pin, rispettando limiti di Flash, RAM e stack.',
    'Stimare il consumo medio di un dispositivo a batteria con i modi di sospensione.',
  ],
  observe: {
    text: 'Il programma calcola una media mobile su 16 campioni e la converte in percentuale. PB0 resta alto durante il calcolo: misuralo con l\'analizzatore logico. Poi guarda nella vista «Assembly» quante istruzioni costano la divisione a 32 bit e il ciclo di somma.',
    program: Q02_OPT_STARTER,
  },
  theory: `## La piramide dei test
- **Test unitari** (unit test): provano una funzione isolata con ingressi noti e confrontano l'uscita con quella attesa. Le funzioni **pure** (senza registri, senza variabili globali nascoste) si provano facilmente anche **sul PC** (host), compilate con il gcc del PC e un framework come Unity o CppUTest: migliaia di casi in un secondo, a ogni modifica, nella CI. Attenzione alle differenze: sul PC \`int\` è a 32 bit, sull'AVR a 16, quindi un overflow può comparire solo sul target. Per questo si usano i tipi a dimensione fissa (c01) e si ripetono i test critici **sul target** (o in un emulatore come questo).
- **Test di integrazione**: più moduli insieme, con le periferiche vere o simulate (un driver con il suo protocollo, il firmware con un modello d'impianto come in i03).
- **Test hardware e di sistema**: sulla scheda vera, con strumenti, banchi di prova automatici, HIL. Comprendono le prove ambientali e di EMC (x03).

Un test vale per i casi che copre: vanno provati i **casi limite** (0, il massimo, il massimo + 1, valori negativi), non solo quelli «normali». Gli scenari di questo corso sono test di integrazione automatici: lo stesso programma eseguito con ingressi diversi e confrontato con una soluzione di riferimento.

## Analisi statica
L'**analisi statica** esamina il codice senza eseguirlo: avvisi del compilatore (\`-Wall -Wextra\`, da trattare come errori), strumenti come cppcheck, clang-tidy, o analizzatori commerciali che verificano anche le regole MISRA (x03). Trova variabili non inizializzate, overflow evidenti, conversioni sospette, codice irraggiungibile. L'**analisi dello stack** calcola il consumo massimo sommando i frame lungo la catena di chiamate più profonda (con avr-gcc, \`-fstack-usage\`); con le interruzioni va aggiunto il caso peggiore dell'ISR.

## Ottimizzare: prima misurare
La regola è **misurare, poi ottimizzare** solo dove serve. Si misura con un pin che va alto all'inizio del blocco e basso alla fine (lo hai fatto in q01), con il contatore di cicli del simulatore o con un timer. Sull'AVR, che non ha divisione hardware né unità in virgola mobile, le trappole classiche sono:

- **divisioni e moduli** per costanti non potenze di 2, peggio se a 32 bit e con segno: diventano chiamate a routine da centinaia di cicli. Per le potenze di 2 su valori senza segno si usano \`>>\` e \`&\`;
- **ricalcolare** ciò che si potrebbe aggiornare: una media mobile si mantiene con una somma corrente (togli il vecchio, aggiungi il nuovo) invece di risommare tutto;
- **funzioni costose** (radici, seni, curve di linearizzazione) che si sostituiscono con **tabelle di ricerca** (lookup table) in Flash con \`PROGMEM\` e \`pgm_read_byte\`: si paga in Flash, si guadagna in tempo e RAM;
- **tipi troppo grandi**: \`int32_t\` dove basta \`uint16_t\` raddoppia istruzioni e registri.

L'ottimizzazione cambia spesso il risultato di poco (qui \`·25 >> 8\` approssima \`·100 / 1023\` con un errore di al massimo 1): va deciso se l'errore è accettabile e va **provato** con i test.

## Consumi
Un microcontrollore a batteria passa quasi tutto il tempo addormentato. La corrente media è la media pesata sui tempi:

\`\`\`
I_media = (I_attivo · t_attivo + I_sleep · t_sleep) / T
autonomia [h] = capacità [mAh] / I_media [mA]
\`\`\`

L'ATmega328P ha sei modi di sospensione (Idle, ADC Noise Reduction, Power-down, Power-save, Standby, Extended Standby), scelti con i bit SM2..0 del registro SMCR e attivati con l'istruzione \`sleep\` dopo aver messo a 1 il bit SE. In Power-down l'oscillatore principale è fermo e lo risvegliano solo le interruzioni asincrone (INT0/INT1 a livello, cambiamento dei pin, watchdog, indirizzo TWI). Il registro **PRR** spegne il clock delle periferiche non usate, e il BOD si può disattivare durante il sonno. Le correnti tipiche si leggono nei grafici del capitolo «Typical Characteristics» del datasheet; ma su una scheda come Arduino Uno il consumo è dominato dal regolatore, dal LED di alimentazione e dal convertitore USB, non dal microcontrollore.

> nota: l'emulatore esegue \`sleep\` (modo Idle) e il risveglio con le interruzioni, ma **non modella i consumi**: le correnti vanno misurate sul circuito vero, con un amperometro in serie o uno strumento per profili di corrente.`,
  schematic: `
   test sul PC (host):  funzioni pure ── gcc del PC + framework di test ── CI a ogni commit
   test sul target:     firmware ── emulatore o scheda ── scenari (ingressi, guasti) ── confronto con il riferimento
   misura del tempo:    PB0 (D8) ──► analizzatore logico: alto durante il blocco da misurare
   misura dei consumi:  alimentazione ──[amperometro in serie]── VCC del circuito`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «Power Management and Sleep Modes», tabella «Sleep Mode Select» e registro PRR', what: 'bit SM2..0 di SMCR, sorgenti di risveglio, spegnimento delle periferiche' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «Typical Characteristics», grafici della corrente di alimentazione', what: 'correnti tipiche in modo attivo, Idle e Power-down in funzione di tensione e frequenza' },
    { doc: 'GCC manual', ref: 'opzioni -Wall, -Wextra, -fstack-usage', what: 'avvisi e analisi dello stack in fase di compilazione' },
  ],
  terms: { 'test unitario': 'unit test', 'sul PC di sviluppo': 'on host', 'sul microcontrollore': 'on target', 'test di integrazione': 'integration test', 'caso limite': 'edge case', 'funzione pura': 'pure function', 'analisi statica': 'static analysis', 'tabella di ricerca': 'lookup table (LUT)', 'aritmetica a saturazione': 'saturating arithmetic', 'modo di sospensione': 'sleep mode', 'corrente media': 'average current' },
  exercises: [
    {
      id: 'q02-unit', type: 'WRITE', title: 'Aritmetica a saturazione, provata come in un unit test',
      text: 'Scrivi sat_add_u8 (a + b, ma al massimo 255) e sat_sub_u8 (a − b, ma al minimo 0). Il main, già scritto, prende i vettori di prova dagli ingressi analogici e scrive i due risultati in GPIOR0. Gli scenari sono i casi di test: normali, overflow, underflow, estremi.',
      starter: Q02_SAT_STARTER,
      solution: Q02_SAT_SOL,
      scenarios: [satCase(1.0, 1.5), satCase(4.0, 3.0), satCase(0.5, 2.0), satCase(5.0, 5.0), satCase(0, 0), satCase(2.5, 2.5)],
      hints: [
        'Il problema è che a + b può superare 255 e a − b può diventare negativo, e uint8_t si «arrotola».',
        'Per la somma calcola in 16 bit: uint16_t s = (uint16_t)a + b; poi confronta con 255. Per la differenza confronta prima di sottrarre.',
        'return (s > 255U) ? 255U : (uint8_t)s;  e  return (a > b) ? (uint8_t)(a - b) : 0U;',
      ],
      explain: 'L\'aritmetica a saturazione è quella giusta per i segnali di controllo: un PWM che va in overflow passa da 255 a 0, cioè da massimo a spento. Funzioni pure come queste si provano sul PC con migliaia di vettori; qui gli scenari fanno lo stesso sul target.',
    },
    {
      id: 'q02-optimize', type: 'OPTIMIZE', title: 'Il ciclo critico sotto i 20 µs', final: true,
      text: 'Il calcolo fra l\'acquisizione e l\'uscita (impulso su PB0) dura circa 180 µs: troppo per l\'anello di controllo, che ne concede 20. Ottimizzalo senza cambiare la funzione (media degli ultimi 16 campioni, convertita in percentuale 0–100; è ammesso un errore di ±1). Limiti: Flash ≤ 700 byte, variabili globali ≤ 40 byte, stack ≤ 24 byte.',
      starter: Q02_OPT_STARTER,
      solution: Q02_OPT_SOL,
      limits: { flash: 700, ram: 40, stack: 24 },
      scenarios: [optCase(3.3), optCase(1.0), optCase(4.9)],
      hints: [
        'Tre sprechi: la somma ricalcolata da capo a ogni campione, la divisione con segno a 32 bit, il modulo % 16. E i tipi sono più grandi del necessario.',
        'Tieni una somma globale uint16_t: sum = sum − buf[idx] + raw. Poi avg = sum >> 4 e idx = (idx + 1) & 0x0F. Per la percentuale, 100 / 1024 = 25 / 256.',
        'pct = (uint8_t)((avg * 25U) >> 8); avg * 25 al massimo vale 25575, sta in uint16_t. In alternativa: una tabella PROGMEM di 256 byte indicizzata con avg >> 2 (ma controlla il limite di Flash).',
      ],
      explain: 'Si passa da circa 180 µs a meno di 10, e la Flash scende perché spariscono le routine di divisione a 32 bit. L\'approssimazione 25/256 al posto di 100/1023 sbaglia al massimo di un punto percentuale: va dichiarata nei requisiti e coperta dai test (qui gli scenari confrontano con il riferimento ±1).',
    },
    {
      id: 'q02-power', type: 'PREDICT', title: 'Quanto dura la batteria',
      text: `Un sensore a batteria si sveglia ogni ${PW.T / 1000} s, lavora per ${PW.ta} ms assorbendo ${PW.ia} mA, poi dorme assorbendo ${PW.is * 1000} µA. Correnti misurate sul prototipo con un amperometro. La batteria ha ${PW.cap} mAh (ignora autoscarica e calo di capacità).`,
      ask: [
        { label: 'Corrente media (µA)', value: () => iavg() * 1000, tol: 0.5 },
        { label: 'Autonomia (giorni)', value: () => PW.cap / iavg() / 24, tol: 10 },
        { label: 'Autonomia se nel sonno restasse acceso un LED da 2 mA (giorni)', value: () => PW.cap / ((PW.ia * PW.ta + (PW.is + 2) * (PW.T - PW.ta)) / PW.T) / 24, tol: 0.5 },
      ],
      hints: ['La corrente media è una media pesata sui tempi in un periodo.', `I_media = (${PW.ia} mA × ${PW.ta} ms + ${PW.is} mA × ${PW.T - PW.ta} ms) / ${PW.T} ms.`, 'Circa 35 µA; l\'autonomia in ore è capacità / I_media, poi dividi per 24. Con il LED la corrente nel sonno passa a 2,005 mA.'],
      explain: 'La parte attiva pesa 30 µA, il sonno solo 5: per allungare l\'autonomia conviene accorciare il tempo attivo. Un LED dimenticato acceso riduce l\'autonomia da anni a meno di tre settimane: è il motivo per cui le schede di sviluppo non sono adatte ai prodotti a batteria.',
    },
    {
      id: 'q02-datasheet', type: 'DATASHEET', title: 'I modi di sospensione',
      text: 'Apri il capitolo «Power Management and Sleep Modes» del datasheet dell\'ATmega328P, tabella «Sleep Mode Select».',
      ask: [
        { label: 'Quanti modi di sospensione ha l\'ATmega328P', value: () => 6 },
        { label: 'Valore di SM2..0 per Power-down (in decimale)', value: () => 2 },
        { label: 'Posizione del bit SE in SMCR (0–7)', value: () => ESE.ATMEGA328P.regs.find(r => r.name === 'SMCR').bits.SE },
      ],
      hints: ['Conta le righe della tabella che non sono «Reserved».', 'Idle è 000, ADC Noise Reduction 001; il modo successivo è Power-down.', 'Sei modi; Power-down = 010 = 2; SE è il bit 0 di SMCR.'],
      explain: 'Per dormire in Power-down: SMCR = (1 << SM1) | (1 << SE), poi l\'istruzione sleep. Prima di dormire si spengono le periferiche inutili (PRR, ADEN = 0) e si sceglie una sorgente di risveglio compatibile con il modo.',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'analizzatore-logico', 'multimetro', 'breadboard'],
    safety: ['Per misurare la corrente il multimetro va in serie all\'alimentazione, sulla portata mA, e mai direttamente ai capi dell\'alimentatore.', 'Alimentazione solo da USB o da una pila: nessuna tensione di rete.', 'Il caricamento del firmware sulla scheda parte solo dopo la tua conferma.'],
    steps: ['Carica lo starter di q02-optimize e misura con l\'analizzatore logico l\'impulso su D8.', 'Carica la tua versione ottimizzata e ripeti: confronta i due tempi con quelli dell\'emulatore.', 'Facoltativo: con il multimetro in serie al cavo di alimentazione (adattatore USB con morsetti) misura la corrente della scheda con il programma che gira e con il chip in reset (pulsante premuto).'],
    measure: [{ key: 't1', label: 'Impulso prima dell\'ottimizzazione', unit: 'µs' }, { key: 't2', label: 'Impulso dopo l\'ottimizzazione', unit: 'µs' }],
    compare: m => [`Fattore di accelerazione misurato: ${(m.t1 / m.t2).toFixed(1)}×. Se è diverso da quello dell\'emulatore, ricorda che avr-gcc -Os genera codice diverso da ese-cc: la misura vale per il compilatore e le opzioni con cui è stata fatta.`],
  },
  next: 'q03 chiude il percorso: leggere schemi e datasheet, revisionare il codice, documentare, tracciare i requisiti fino ai test e rilasciare una versione.',
});

// ───────────────────────────── q03 ─────────────────────────────
// Matrice requisiti ↔ test (la risposta si calcola da qui)
const REQS = ['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8'];
const SAFETY_REQ = 'R6';
const TESTS = { T1: ['R1', 'R2'], T2: ['R2'], T3: ['R4'], T4: ['R5', 'R1'], T5: ['R7'], T6: ['R4', 'R8'] };
const covered = new Set(Object.values(TESTS).flat());
const uncovered = REQS.filter(r => !covered.has(r));
// Versionamento semantico MAJOR.MINOR.PATCH
function bump(v, changes) {
  const [M, m, p] = v.split('.').map(Number);
  if (changes.includes('breaking')) return `${M + 1}.0.0`;
  if (changes.includes('feature')) return `${M}.${m + 1}.0`;
  return `${M}.${m}.${p + 1}`;
}

const Q03_REVIEW_STARTER = `#include <avr/io.h>
#include <stdint.h>

int main(void) {
    DDRB = 0x07;                           // PB0..PB2: tre uscite di modo
    PORTD |= (1 << PD2) | (1 << PD3) | (1 << PD4);   // pull-up: abilitazione e selettore
    while (1) {
        uint8_t in = PIND;
        uint8_t mode = (in >> PD3) & 0x03;
        uint8_t out = 0;
        if (in & 1 << PD2 == 0) {          // abilitazione premuta (attiva bassa)
            switch (mode) {
                case 0: out = 0; break;
                case 1: out = (1 << PB0);
                case 2: out = (1 << PB1); break;
                case 3: out = (1 << PB2); break;
            }
        }
        PORTB = (PORTB & ~0x07) | out;
    }
}`;
const Q03_REVIEW_SOL = `#include <avr/io.h>
#include <stdint.h>

int main(void) {
    DDRB = 0x07;
    PORTD |= (1 << PD2) | (1 << PD3) | (1 << PD4);
    while (1) {
        uint8_t in = PIND;
        uint8_t mode = (in >> PD3) & 0x03;
        uint8_t out = 0;
        if ((in & (1 << PD2)) == 0) {
            switch (mode) {
                case 1: out = (1 << PB0); break;
                case 2: out = (1 << PB1); break;
                case 3: out = (1 << PB2); break;
                default: out = 0; break;
            }
        }
        PORTB = (PORTB & ~0x07) | out;
    }
}`;
const reviewCase = (en, mode) => ({
  name: `Abilitazione ${en ? 'premuta' : 'rilasciata'}, modo ${mode}`, ms: 3,
  setup: m => { m.drive('D2', en ? 0 : 1); m.drive('D3', mode & 1); m.drive('D4', (mode >> 1) & 1); },
  check: (m, ref) => {
    const g = m.reg('PORTB') & 7, w = ref.reg('PORTB') & 7;
    return [[g === w, `PB2..PB0 = ${w.toString(2).padStart(3, '0')}`, g.toString(2).padStart(3, '0')]];
  },
});

ESE.layer({
  id: 'q03', domain: 12, title: 'Schemi, datasheet, code review, documentazione, tracciabilità e rilascio', en: 'Schematics, datasheets, code review, documentation, requirements traceability and release',
  requires: ['q02'],
  objectives: [
    'Leggere uno schema elettrico e la piedinatura di un datasheet per collegare un segnale al pin giusto.',
    'Condurre una revisione del codice con una lista di controllo e trovare errori di precedenza e di flusso.',
    'Costruire una matrice di tracciabilità requisiti ↔ test e trovare i requisiti non coperti.',
    'Rilasciare una versione: versionamento semantico, build riproducibile, checksum, note di rilascio.',
  ],
  observe: {
    text: 'Il programma seleziona un modo con due interruttori (D3, D4) e lo abilita con un pulsante (D2). Nel banco di lavoro prova le combinazioni: non funziona come dice il commento. Prima di leggere il codice riga per riga, scrivi che cosa ti aspetti per ogni combinazione: è il primo passo di una revisione.',
    program: Q03_REVIEW_SOL,
  },
  theory: `## Leggere uno schema elettrico
Uno schema è un documento, non un disegno: ogni simbolo ha un **riferimento** (R12, C3, U1), un **valore** e spesso un codice del componente; i collegamenti possono passare per **etichette di rete** (net label) con lo stesso nome invece che per fili disegnati; le alimentazioni sono simboli (VCC, +5V, GND) collegati ovunque abbiano lo stesso nome. Si legge per blocchi: alimentazione, microcontrollore, ingressi, uscite, comunicazione. Nello schema della scheda Arduino Uno, per esempio, il pin «D13» è la rete collegata a PB5/SCK dell'ATmega328P, che nel package PDIP a 28 piedini è il piedino 19, e alla stessa rete è collegato anche il LED della scheda tramite un amplificatore operazionale usato come buffer. La **distinta base** (BOM, Bill of Materials) elenca ogni componente con riferimento, valore, contenitore e codice del produttore.

## Leggere un datasheet
Un datasheet di microcontrollore ha molte centinaia di pagine: non si legge da capo a fondo. Si parte da: **caratteristiche** in prima pagina, **piedinatura**, **Absolute Maximum Ratings** (limiti da non raggiungere mai), **DC Characteristics** (livelli garantiti), il capitolo della periferica che serve, il **riepilogo dei registri**, e l'**errata** (errori noti del silicio, in un documento separato). Si distingue sempre fra valori **minimi/massimi garantiti** e valori **tipici** (un'indicazione, non una promessa). Si citano capitoli e tabelle per titolo, perché i numeri cambiano fra le revisioni (come in tutto questo corso).

## Revisione del codice
La **code review** è la lettura del codice da parte di un collega prima che entri nel ramo principale. Trova errori che i test non coprono e diffonde la conoscenza. Una lista di controllo (checklist) per il firmware:

- **precedenza degli operatori**: \`in & 1 << PD2 == 0\` si legge \`in & ((1 << PD2) == 0)\`, cioè \`in & 0\`. Le parentesi vanno sempre messe;
- **switch**: ogni \`case\` termina con \`break\` (o un commento esplicito «fall-through»), e c'è un \`default\`;
- variabili condivise con le ISR: \`volatile\` e accesso atomico (r03); tempi delle ISR brevi;
- conversioni e overflow (c01, x03), indici e dimensioni dei vettori;
- valori di ritorno e codici di errore controllati; timeout su ogni attesa di una periferica;
- numeri magici sostituiti da costanti con nome e unità;
- coerenza fra commenti, requisiti e codice.

La revisione si fa su modifiche piccole, con l'analisi statica e i test automatici già passati, così le persone si concentrano su ciò che le macchine non vedono.

## Documentazione tecnica
Un firmware industriale si accompagna a: specifica dei requisiti, architettura (moduli, interfacce, uso di memoria e tempi), descrizione delle interfacce (registri Modbus, protocollo di telemetria come in i02), piano e rapporti di prova, manuale di installazione e note di rilascio. La regola: documentare il **perché** delle scelte, non ripetere il codice.

## Tracciabilità dei requisiti
Ogni requisito ha un identificativo (R1, R2…) ed è **verificabile**: «il motore si ferma entro 100 ms dalla perdita di comunicazione», non «il sistema è sicuro». La **matrice di tracciabilità** collega ogni requisito al codice che lo realizza e ai test che lo verificano. Due domande la rendono utile: quali requisiti **non hanno test** (lacune di verifica) e quali test **non verificano alcun requisito** (lavoro superfluo, o un requisito mai scritto). Le norme di sicurezza (x03) e quelle di settore (automotive, medicale, ferroviario) chiedono la tracciabilità bidirezionale.

## Rilascio del firmware
Un rilascio è un evento formale:

- **versione** con il **versionamento semantico** MAJOR.MINOR.PATCH: PATCH per le correzioni compatibili, MINOR per le funzioni nuove compatibili (si azzera PATCH), MAJOR per le modifiche incompatibili, per esempio una mappa dei registri Modbus cambiata (si azzerano MINOR e PATCH);
- **etichetta** nel sistema di controllo delle versioni (tag) sul commit esatto;
- **build riproducibile**: dalla stessa revisione e con la stessa toolchain (versione del compilatore registrata, opzioni fissate, nessuna data o percorso dentro il binario) si ottiene lo stesso file bit per bit;
- **checksum** del file rilasciato (per esempio SHA-256) pubblicato con il file, e CRC dentro l'immagine per la verifica all'avvio (x03);
- **note di rilascio**: cosa cambia, problemi noti, compatibilità, istruzioni di aggiornamento (f05);
- archiviazione di sorgenti, toolchain, binari e rapporti di prova, per poter ricostruire e analizzare una versione anche dopo anni.

> nota: nessun esercizio di questo corso produce firmware «rilasciabile» in senso industriale: manca il processo (revisioni, validazione, gestione della configurazione) che lo renderebbe tale. Gli esercizi insegnano i singoli passi.`,
  schematic: `
   Arduino Uno (estratto, schema Rev3)         ATmega328P PDIP-28
   rete «D13» ─────────────────────────────── piedino 19  PB5 (SCK)
   rete «A0»  ─────────────────────────────── piedino 23  PC0 (ADC0)
   +5V ── piedini 7 (VCC) e 20 (AVCC); GND ── piedini 8 e 22
   RESET ── piedino 1 (PC6), pull-up e condensatore verso il convertitore USB (auto-reset)`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «Pin Configurations», figura del package PDIP a 28 piedini', what: 'corrispondenza fra piedini fisici e porte' },
    { doc: 'Arduino Uno Rev3 schematic', ref: 'collegamenti dei connettori digitali e analogici all\'ATmega328P', what: 'reti D0–D13, A0–A5 e loro piedini' },
    { doc: 'Semantic Versioning 2.0.0 (semver.org)', ref: 'specifica, punti sugli incrementi di MAJOR, MINOR e PATCH', what: 'regole del versionamento semantico' },
  ],
  terms: { 'schema elettrico': 'schematic', 'distinta base': 'bill of materials (BOM)', 'etichetta di rete': 'net label', 'piedinatura': 'pinout', 'revisione del codice': 'code review', 'lista di controllo': 'checklist', 'tracciabilità dei requisiti': 'requirements traceability', 'matrice di tracciabilità': 'traceability matrix', 'versionamento semantico': 'semantic versioning', 'build riproducibile': 'reproducible build', 'note di rilascio': 'release notes' },
  exercises: [
    {
      id: 'q03-trace', type: 'PREDICT', title: 'La matrice di tracciabilità',
      text: `Requisiti: ${REQS.join(', ')} (${SAFETY_REQ} è il requisito di sicurezza «arresto entro 100 ms dalla perdita di comunicazione»). Test e requisiti che verificano:\n` + Object.entries(TESTS).map(([t, r]) => `${t}: ${r.join(', ')}`).join('\n'),
      ask: [
        { label: 'Quanti requisiti non sono coperti da alcun test', value: () => uncovered.length },
        { label: 'Copertura dei requisiti (%)', value: () => 100 * covered.size / REQS.length, tol: 0.5 },
        { label: 'Il requisito di sicurezza è coperto? (1 = sì, 0 = no)', value: () => covered.has(SAFETY_REQ) ? 1 : 0 },
        { label: 'Quanti test verificano R4', value: () => Object.values(TESTS).filter(r => r.includes('R4')).length },
      ],
      hints: ['Costruisci la tabella al contrario: per ogni requisito, l\'elenco dei test che lo citano.', 'Segna ogni requisito che compare almeno una volta nell\'elenco dei test; quelli che restano senza segno sono le lacune.', `Non coperti: ${uncovered.join(' e ')}. Copertura = requisiti coperti / ${REQS.length}.`],
      explain: `Il requisito di sicurezza ${SAFETY_REQ} non ha alcun test: in un audit è una non conformità grave. Il test da aggiungere è proprio lo scenario «il supervisore tace» di x01-timeout. La copertura dei requisiti non è la copertura del codice: si possono avere tutte le righe eseguite e un requisito mai verificato.`,
    },
    {
      id: 'q03-semver', type: 'PREDICT', title: 'Il numero della prossima versione',
      text: 'Il firmware è alla versione 2.3.7. (a) Il prossimo rilascio contiene la correzione di un errore nel filtro e un nuovo comando di telemetria compatibile con i supervisori esistenti. (b) Il rilascio successivo a (a) contiene solo correzioni. (c) Quello dopo ancora cambia gli indirizzi dei registri Modbus, quindi gli SCADA esistenti vanno riconfigurati. Scrivi le versioni nel formato X.Y.Z.',
      ask: [
        { label: '(a) Versione', value: () => bump('2.3.7', ['fix', 'feature']), kind: 'text' },
        { label: '(b) Versione', value: () => bump(bump('2.3.7', ['fix', 'feature']), ['fix']), kind: 'text' },
        { label: '(c) Versione', value: () => bump(bump(bump('2.3.7', ['fix', 'feature']), ['fix']), ['breaking']), kind: 'text' },
      ],
      hints: ['Conta solo la modifica più «pesante» di ogni rilascio.', 'Una funzione nuova compatibile incrementa MINOR e azzera PATCH; una modifica incompatibile incrementa MAJOR e azzera gli altri due.', '(a) 2.4.0; (b) 2.4.1; (c) 3.0.0.'],
      explain: 'Il numero di versione è un contratto con chi integra il dispositivo: un MAJOR che cambia avvisa l\'integratore di sistema che deve ricontrollare la configurazione dello SCADA prima di aggiornare.',
    },
    {
      id: 'q03-datasheet', type: 'DATASHEET', title: 'Dallo schema al piedino',
      text: 'Con lo schema della scheda Arduino Uno Rev3 e la piedinatura PDIP-28 del datasheet dell\'ATmega328P, trova i piedini fisici richiesti.',
      ask: [
        { label: 'Piedino PDIP del segnale D13 (PB5)', value: () => 19 },
        { label: 'Piedino PDIP di AVCC', value: () => 20 },
        { label: 'Piedino PDIP del segnale A0 (PC0)', value: () => 23 },
      ],
      hints: ['Nel PDIP i piedini si contano in senso antiorario partendo dalla tacca: 1–14 a sinistra, 15–28 a destra dal basso.', 'PB0 è il piedino 14, poi PB1..PB5 seguono sul lato destro; AVCC, AREF e GND stanno fra PB5 e PC0.', 'PB5 = 19, AVCC = 20, PC0 = 23.'],
      explain: 'Saper passare dal nome «Arduino» al pin del chip e al piedino fisico serve quando si progetta una scheda propria con l\'ATmega328P, o quando si cerca un segnale con la sonda dell\'oscilloscopio direttamente sul circuito integrato.',
    },
    {
      id: 'q03-review', type: 'DEBUG', title: 'Una revisione con la checklist', final: true,
      text: 'Specifica: con l\'abilitazione premuta (D2 a GND) il selettore a due bit su D3 (bit 0) e D4 (bit 1) accende una sola uscita: modo 1 → PB0, modo 2 → PB1, modo 3 → PB2, modo 0 → nessuna; con l\'abilitazione rilasciata tutte spente. Il codice compila senza errori ma non rispetta la specifica. Applica la checklist della teoria e correggilo.',
      starter: Q03_REVIEW_STARTER,
      solution: Q03_REVIEW_SOL,
      scenarios: [reviewCase(true, 1), reviewCase(true, 2), reviewCase(true, 3), reviewCase(true, 0), reviewCase(false, 3)],
      hints: [
        'Due voci della checklist: precedenza degli operatori, switch con break e default.',
        'In C << ha precedenza su ==, che ha precedenza su &: la condizione dell\'if vale sempre 0. Nel case 1 manca il break, quindi l\'esecuzione prosegue nel case 2.',
        'if ((in & (1 << PD2)) == 0) { ... } e case 1: out = (1 << PB0); break; aggiungi default: out = 0; break;',
      ],
      explain: 'Entrambi gli errori sono segnalati dagli avvisi del compilatore (avr-gcc con -Wall avvisa sulle parentesi; -Wimplicit-fallthrough sul case senza break): un motivo in più per compilare con tutti gli avvisi attivi e trattarli come errori, prima ancora della revisione umana.',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'pulsanti', 'led', 'resistori', 'breadboard', 'multimetro'],
    safety: ['Scheda alimentata da USB; pulsanti e interruttori verso GND con i pull-up interni.', 'Per la prova di continuità il multimetro si usa a scheda spenta.', 'Il caricamento del firmware sulla scheda parte solo dopo la tua conferma.'],
    steps: ['A scheda spenta, con il multimetro in prova di continuità, verifica che il connettore D13 sia collegato al piedino 19 dell\'ATmega328P (sulle schede con chip in contenitore DIP).', 'Carica la soluzione di q03-review e prova le 8 combinazioni di D2, D3, D4 compilando una tabella: è un test di accettazione manuale.', 'Scrivi una nota di rilascio di cinque righe per la correzione: versione, cosa cambia, come verificarla.'],
    measure: [{ key: 'ok', label: 'Combinazioni conformi alla specifica (su 8)', unit: '' }],
    compare: m => [m.ok === 8 ? 'Tutte le combinazioni sono conformi: la tabella che hai compilato è il rapporto di prova da allegare al rilascio.' : `Solo ${m.ok} combinazioni su 8 conformi: ricontrolla il cablaggio prima del codice (pull-up attivi? interruttori verso GND?).`],
  },
  next: 'Fine del percorso: con questi strumenti puoi affrontare il progetto finale, dove un sottosistema completo (sensori, attuatori, controllo, sicurezza, comunicazione) va specificato, realizzato, provato e rilasciato.',
});
})(typeof globalThis !== 'undefined' ? globalThis : this);
