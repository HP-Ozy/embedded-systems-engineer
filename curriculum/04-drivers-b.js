// Dominio 4 — Periferiche e driver: strati p05–p10 (PWM, ADC, UART, SPI/I2C, watchdog ed EEPROM, scrivere un driver).
// Le verifiche eseguono il firmware nell'emulatore ATmega328P e misurano pin, registri, seriale e memoria dalla traccia reale.
'use strict';
(function (G) {
const ESE = G.ESE;

const hex2 = v => '0x' + (v & 0xFF).toString(16).toUpperCase().padStart(2, '0');
const hex4 = v => '0x' + (v & 0xFFFF).toString(16).toUpperCase().padStart(4, '0');
const rev8 = v => { let r = 0; for (let i = 0; i < 8; i++) r |= ((v >> i) & 1) << (7 - i); return r; };
const fmtF = (s, P) => s.freqHz === null ? 'nessun periodo completo' : P.fmt(s.freqHz, 2) + ' Hz';
const fmtD = (s, P) => s.dutyPct === null ? '—' : P.fmt(s.dutyPct, 2) + ' %';
// Controllo di un segnale PWM: frequenza e duty attesi, con tolleranze
function pwmCheck(m, P, pin, from, to, f, d, tf = 0.005, td = 0.3, label = '') {
  const s = P.signal(m, pin, from, to);
  return [
    [s.freqHz !== null && Math.abs(s.freqHz - f) <= f * tf, `${label}Frequenza su ${pin} ${P.fmt(f, 1)} Hz (${from}–${to} ms)`, fmtF(s, P)],
    [s.dutyPct !== null && Math.abs(s.dutyPct - d) <= td, `${label}Duty cycle ${P.fmt(d, 1)} % (${from}–${to} ms)`, fmtD(s, P)],
  ];
}
// Codice ADC ideale, come lo calcola il convertitore (capitolo «Analog-to-Digital Converter», «ADC Conversion Result»)
const adcCode = (v, vref = 5) => Math.max(0, Math.min(1023, Math.floor(v * 1024 / vref)));
// Un dispositivo esterno invia più righe sul pin RXD, distanziate di gapMs
function sendLines(m, lines, baud = 9600, startMs = 1, gapMs = 12) {
  let t = Math.round(startMs * m.fcpu / 1000);
  for (const l of lines) t = m.uartSend(l, baud, t) + Math.round(gapMs * m.fcpu / 1000);
}
// Modello di registri a scorrimento sul bus SPI: 74HC595 (uscite, latch RCLK su PB2) e 74HC165 (ingressi, /PL su PB1).
// I byte entrano nel 595 quando il trasferimento SPI è COMPLETO (registro m.spi.log); il latch copia il registro sulle uscite.
// Con DORD = 1 (LSB per primo) il 595 riceve i bit in ordine inverso, come succederebbe sul circuito vero.
function shiftBus(m, opts = {}) {
  const chips = opts.chips || 1, mask = chips === 2 ? 0xFFFF : 0xFF;
  const st = { sr: 0, out: 0, history: [], times: [], seen: 0, in165: opts.in165 || 0, sr165: 0 };
  const absorb = () => {
    const log = m.spi.log;
    for (; st.seen < log.length; st.seen++) {
      let b = log[st.seen].mosi; if (m.reg('SPCR') & 0x20) b = rev8(b);
      st.sr = ((st.sr << 8) | b) & mask;
    }
  };
  m.spi.slave = () => { let r = st.sr165; st.sr165 = 0; if (m.reg('SPCR') & 0x20) r = rev8(r); return r; };
  m.gpio.onChange(ev => {
    if (ev.pin === 'B2' && ev.level === 1) { absorb(); st.out = st.sr; st.history.push(st.sr); st.times.push(ev.cycle * 1000 / m.fcpu); }
    if (ev.pin === 'B1' && ev.level === 0) st.sr165 = st.in165;
  });
  st.outAt = ms => { let v = null; for (let i = 0; i < st.times.length; i++) if (st.times[i] <= ms) v = st.history[i]; return v; };
  return st;
}
const spiPinsOk = m => (m.reg('DDRB') & 0x2C) === 0x2C;
const spiChecks = (m, P) => {
  const cr = m.reg('SPCR');
  return [
    [spiPinsOk(m), 'PB2 (latch/SS), PB3 (MOSI) e PB5 (SCK) in uscita', '0x' + m.reg('DDRB').toString(16).padStart(2, '0')],
    [(cr & 0x50) === 0x50, 'SPI abilitata in modo master (SPE e MSTR)', '0x' + cr.toString(16).padStart(2, '0')],
    [(cr & 0x0C) === 0 || (cr & 0x0C) === 0x0C, 'Modo SPI 0 (o 3): il 74HC595 campiona sul fronte di salita di SCK', 'CPOL=' + ((cr >> 3) & 1) + ' CPHA=' + ((cr >> 2) & 1)],
    [P.edges(m, 'B5').length > 0, 'Il clock SCK compare sul pin D13 (PB5)', P.edges(m, 'B5').length + ' fronti'],
  ];
};

/* ═══════════════════════════════ p05 — PWM ═══════════════════════════════ */
ESE.layer({
  id: 'p05', domain: 4, title: 'PWM con i timer', en: 'Pulse-width modulation',
  requires: ['p04'],
  objectives: [
    'Configurare Timer0, Timer1 e Timer2 in fast PWM e in phase correct PWM con i bit WGM e COM.',
    'Calcolare frequenza e duty cycle dalle formule del datasheet, e scegliere prescaler e TOP per una frequenza data.',
    'Cambiare il duty cycle mentre il timer gira, sapendo che OCRnx è bufferizzato fino al TOP o al BOTTOM.',
    'Riconoscere i casi limite (OCR = 0, OCR = TOP) e i limiti di duty imposti dai driver di potenza.',
  ],
  observe: {
    text: 'Il programma genera un PWM a 976,6 Hz su D11 con il Timer2. Apri l\'analizzatore logico: il periodo resta fisso a 1,024 ms, mentre la larghezza dell\'impulso cresce di 1/8 ogni 200 ms. Nella vista «Registri» guarda OCR2A cambiare.',
    program: `#include <avr/io.h>
#include <util/delay.h>
#include <stdint.h>

int main(void) {
    DDRB |= (1 << DDB3);                                   // OC2A = PB3 (D11)
    TCCR2A = (1 << COM2A1) | (1 << WGM21) | (1 << WGM20);  // fast PWM, non invertente
    TCCR2B = (1 << CS22);                                  // prescaler 64
    uint8_t k = 1;
    while (1) {
        OCR2A = k * 32 - 1;                                // duty = k/8
        _delay_ms(200);
        k = (k == 7) ? 1 : k + 1;
    }
}`,
  },
  theory: `## Che cos'è il PWM
Un pin digitale ha due soli livelli, ma se lo si commuta abbastanza in fretta il carico «vede» la media: con un periodo fisso **T** e un tempo alto **t_on**, il **duty cycle** è D = t_on / T e la tensione media è D · VCC. Un LED sembra più o meno luminoso (l'occhio integra), un motore DC gira più o meno veloce (l'induttanza dell'avvolgimento integra la corrente), un filtro RC ne ricava una tensione quasi continua. È la PWM (pulse-width modulation), e sull'ATmega328P la fanno i timer **in hardware**: una volta configurata, la CPU non fa più nulla.

## Come la genera il timer
Il contatore TCNTn conta da BOTTOM (0) a TOP e viene confrontato a ogni passo con OCRnx. I bit **COMnx1:0** dicono cosa fare sul pin OCnx al confronto. I bit **WGM** scelgono il modo (capitolo «8-bit Timer/Counter0 with PWM», paragrafi «Fast PWM Mode» e «Phase Correct PWM Mode»; per il Timer1 la tabella «Waveform Generation Mode Bit Description»).

- **Fast PWM** (Timer0/2: WGM = 3, TOP = 0xFF; WGM = 7, TOP = OCRnA): il contatore sale e riparte da 0. In modo non invertente (COMnx = 2) il pin va a 1 al BOTTOM e a 0 al confronto.
- **Phase correct PWM** (WGM = 1, TOP = 0xFF): il contatore sale fino a TOP e poi scende; il pin cambia al confronto in salita e in discesa. Frequenza dimezzata, ma l'impulso è centrato nel periodo: utile per i motori e i ponti H.

## Formule del datasheet
Con f_clk = 16 MHz e prescaler N:

\`\`\`
fast PWM:          f = f_clk / (N · (TOP + 1))      duty = (OCR + 1) / (TOP + 1)
phase correct:     f = f_clk / (2 · N · TOP)        duty = OCR / TOP
\`\`\`

Esempi: Timer2 fast PWM, N = 64, TOP = 255 → 16 000 000 / (64 · 256) = 976,56 Hz. Timer0 phase correct, N = 8 → 16 000 000 / (2 · 8 · 255) = 3921,6 Hz. Il Timer1 a 16 bit nel modo 14 usa **ICR1 come TOP**: con N = 8 e ICR1 = 1999 si ottiene esattamente 1 kHz, con 2000 passi di risoluzione.

## Pin e prescaler
- OC0A = PD6 (D6), OC0B = PD5 (D5): Timer0, prescaler 1, 8, 64, 256, 1024
- OC1A = PB1 (D9), OC1B = PB2 (D10): Timer1 a 16 bit, stessi prescaler
- OC2A = PB3 (D11), OC2B = PD3 (D3): Timer2, prescaler 1, 8, 32, 64, 128, 256, 1024

Il pin deve essere un'uscita in DDRx: il segnale del timer arriva al pin solo così.

## Doppio buffer e casi limite
In PWM **OCRnx è bufferizzato**: il valore scritto diventa attivo al TOP (fast) o al TOP/BOTTOM (phase correct). Così cambiare il duty a metà periodo non produce impulsi spezzati. Il datasheet avverte su due estremi del fast PWM: con OCR = 0 non si ottiene 0 % ma un impulso stretto di un ciclo del timer per periodo (0,39 % su 8 bit); con OCR = TOP l'uscita resta fissa. Per uno 0 % vero si scollegano i bit COM e si porta il pin a 0 con PORTx.

> Nei driver di potenza con condensatore di bootstrap il duty non può arrivare al 100 % (il condensatore deve ricaricarsi) e spesso c'è un tempo minimo di accensione: i firmware limitano il duty fra un minimo e un massimo. È quello che fa la sfida finale.

> Nota sull'emulatore: il PWM dei tre timer è emulato ciclo per ciclo, con i registri OCR bufferizzati. Anche i casi estremi seguono il datasheet: con OCR = BOTTOM resta un impulso di un ciclo del timer a ogni periodo, con OCR = TOP l'uscita è fissa, e azzerando i bit COM il pin torna subito a seguire PORTx. Per spegnere davvero un'uscita PWM si scollega il pin dal timer, non basta OCR = 0.`,
  schematic: `
  ATmega328P                     carico
   OC2A PB3 (D11) ──[330 Ω]──►|── GND        LED: luminosità ∝ duty
   OC1A PB1 (D9)  ──[1 kΩ]──┬──── Vmedia      filtro RC: Vmedia ≈ D · 5 V
                           [C 10 µF]
                            │
                           GND
         ┌──────── T ────────┐
   5 V ──┐████████┐          ┌████████┐
   0 V   └        └──────────┘        └───   D = t_on / T`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «8-bit Timer/Counter0 with PWM», paragrafi «Fast PWM Mode» e «Phase Correct PWM Mode»', what: 'formule di frequenza, comportamento ai valori estremi di OCR0A, tabelle «Compare Output Mode»' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «16-bit Timer/Counter1 with PWM», tabella «Waveform Generation Mode Bit Description»', what: 'modi 5, 8, 10, 14 del Timer1 e il TOP in ICR1 o OCR1A' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «8-bit Timer/Counter2 with PWM and Asynchronous Operation», tabella «Clock Select Bit Description»', what: 'prescaler del Timer2 (1, 8, 32, 64, 128, 256, 1024)' },
  ],
  terms: { 'modulazione a larghezza d\'impulso': 'pulse-width modulation (PWM)', 'duty cycle': 'duty cycle', 'confronto': 'output compare', 'doppio buffer': 'double buffering', 'fronte': 'edge', 'valore massimo del contatore': 'TOP', 'invertente': 'inverting', 'a fase corretta': 'phase correct' },
  exercises: [
    {
      id: 'p05-predict', type: 'PREDICT', title: 'Tre uscite PWM da prevedere',
      text: 'Il programma configura il Timer2 in fast PWM su D11 e D3 e il Timer0 in phase correct PWM su D5. Calcola con le formule del datasheet frequenze e duty cycle, poi esegui e confronta con l\'analizzatore logico.',
      program: `#include <avr/io.h>

int main(void) {
    DDRB |= (1 << DDB3);                        // OC2A = PB3 (D11)
    DDRD |= (1 << DDD3) | (1 << DDD5);          // OC2B = PD3 (D3), OC0B = PD5 (D5)
    OCR2A = 63;
    OCR2B = 0;
    TCCR2A = (1 << COM2A1) | (1 << COM2B1) | (1 << WGM21) | (1 << WGM20);
    TCCR2B = (1 << CS22);                       // Timer2: prescaler 64
    OCR0B = 51;
    TCCR0A = (1 << COM0B1) | (1 << WGM00);      // phase correct, TOP = 0xFF
    TCCR0B = (1 << CS01);                       // Timer0: prescaler 8
    while (1) { }
}`,
      ms: 12,
      ask: [
        { label: 'Frequenza su D11 (Hz)', value: (m, P) => P.signal(m, 'B3', 2, 12).freqHz, tol: 1 },
        { label: 'Duty cycle su D11 (%)', value: (m, P) => P.signal(m, 'B3', 2, 12).dutyPct, tol: 0.5 },
        { label: 'Duty cycle su D3 con OCR2B = 0 (%)', value: (m, P) => P.signal(m, 'D3', 2, 12).dutyPct, tol: 0.1 },
        { label: 'Frequenza su D5 (Hz)', value: (m, P) => P.signal(m, 'D5', 2, 12).freqHz, tol: 2 },
        { label: 'Duty cycle su D5 (%)', value: (m, P) => P.signal(m, 'D5', 2, 12).dutyPct, tol: 0.5 },
      ],
      hints: ['Prima riconosci il modo dai bit WGM di ciascun timer, poi applica la formula giusta.', 'Fast PWM: f = 16 MHz / (N · 256), duty = (OCR + 1) / 256. Phase correct: f = 16 MHz / (2 · N · 255), duty = OCR / 255.', 'D11: 16e6 / (64 · 256) e 64/256; D3: (0 + 1)/256; D5: 16e6 / (8 · 510) e 51/255.'],
      explain: 'D11: 976,56 Hz al 25 %. D3: OCR2B = 0 non dà 0 % ma un impulso di un ciclo del timer ogni 256, cioè 0,39 %: è il caso limite descritto nel paragrafo «Fast PWM Mode». D5: 3921,6 Hz al 20 %, con l\'impulso centrato nel periodo.',
    },
    {
      id: 'p05-write', type: 'WRITE', title: 'PWM a 1 kHz con duty scelto dagli interruttori',
      text: 'Genera su D9 (OC1A) un PWM a **1 kHz esatti** con il Timer1 in fast PWM, modo 14 (TOP = ICR1). Due interruttori su D2 (bit 0) e D3 (bit 1) scelgono il duty: 00 → 10 %, 01 → 25 %, 10 → 50 %, 11 → 90 %. Se gli interruttori cambiano, il duty deve cambiare subito, senza fermare il timer.',
      starter: `#include <avr/io.h>
#include <stdint.h>

int main(void) {
    // 1. PB1 in uscita
    // 2. Timer1: modo 14 (WGM13, WGM12, WGM11), COM1A1, prescaler, ICR1 = TOP
    while (1) {
        // 3. leggi D2 e D3 e aggiorna OCR1A
    }
}`,
      solution: `#include <avr/io.h>
#include <stdint.h>

static const uint16_t duty_ocr[4] = { 199, 499, 999, 1799 };   // (OCR+1)/2000 = 10, 25, 50, 90 %

int main(void) {
    DDRB |= (1 << DDB1);                                    // OC1A = PB1 (D9)
    ICR1 = 1999;                                            // TOP: 16 MHz / (8 · 2000) = 1 kHz
    OCR1A = duty_ocr[0];
    TCCR1A = (1 << COM1A1) | (1 << WGM11);                  // non invertente, modo 14
    TCCR1B = (1 << WGM13) | (1 << WGM12) | (1 << CS11);     // prescaler 8
    while (1) {
        uint8_t sel = (PIND >> PD2) & 0x03;                 // D2 = bit 0, D3 = bit 1
        OCR1A = duty_ocr[sel];
    }
}`,
      forbid: [[/analogWrite/, 'analogWrite non esiste qui: configura TCCR1A, TCCR1B, ICR1 e OCR1A.']],
      scenarios: [
        { name: 'Interruttori 00 → 10 %', ms: 30, setup: m => { m.drive('D2', 0); m.drive('D3', 0); }, check: (m, ref, P) => pwmCheck(m, P, 'B1', 5, 30, 1000, 10) },
        { name: 'Interruttori 01 → 25 %', ms: 30, setup: m => { m.drive('D2', 1); m.drive('D3', 0); }, check: (m, ref, P) => pwmCheck(m, P, 'B1', 5, 30, 1000, 25) },
        { name: 'Interruttori 11 → 90 %', ms: 30, setup: m => { m.drive('D2', 1); m.drive('D3', 1); }, check: (m, ref, P) => pwmCheck(m, P, 'B1', 5, 30, 1000, 90) },
        {
          name: 'Cambio al volo da 00 a 10 (50 %)', ms: 40,
          setup: m => { m.drive('D2', 0); m.drive('D3', 0); m.atMs(15, x => x.drive('D3', 1)); },
          check: (m, ref, P) => [...pwmCheck(m, P, 'B1', 2, 14, 1000, 10, 0.005, 0.3, 'prima: '), ...pwmCheck(m, P, 'B1', 18, 40, 1000, 50, 0.005, 0.3, 'dopo: ')],
        },
      ],
      hints: ['Con il modo 14 la frequenza dipende da ICR1 e dal prescaler: f = 16 MHz / (N · (ICR1 + 1)).', 'Con N = 8 serve ICR1 + 1 = 2000. Il duty è (OCR1A + 1) / 2000: per il 10 % OCR1A = 199.', 'TCCR1A = (1<<COM1A1)|(1<<WGM11); TCCR1B = (1<<WGM13)|(1<<WGM12)|(1<<CS11); poi nel ciclo sel = (PIND >> PD2) & 3 e una tabella di quattro valori per OCR1A.'],
      explain: 'Il Timer1 con TOP in ICR1 permette frequenze esatte che un timer a 8 bit con TOP fisso non può dare. Scrivere OCR1A di continuo nel ciclo è innocuo: il doppio buffer applica il valore solo al BOTTOM successivo, quindi non nascono impulsi spezzati.',
    },
    {
      id: 'p05-debug', type: 'DEBUG', title: 'Il LED che non si regola',
      text: 'Il programma dovrebbe regolare la luminosità di un LED su D6 con il Timer0 in fast PWM: 976,6 Hz e duty del 75 %. Il LED invece resta spento. Trova i due errori.',
      starter: `#include <avr/io.h>

int main(void) {
    DDRD |= (1 << DDD5);
    OCR0A = 191;                                            // (191 + 1) / 256 = 75 %
    TCCR0A = (1 << COM0A0) | (1 << WGM01) | (1 << WGM00);   // fast PWM
    TCCR0B = (1 << CS01) | (1 << CS00);                     // prescaler 64
    while (1) { }
}`,
      solution: `#include <avr/io.h>

int main(void) {
    DDRD |= (1 << DDD6);                                    // OC0A è PD6 (D6)
    OCR0A = 191;
    TCCR0A = (1 << COM0A1) | (1 << WGM01) | (1 << WGM00);   // COM0A = 2: non invertente
    TCCR0B = (1 << CS01) | (1 << CS00);
    while (1) { }
}`,
      scenarios: [{ name: 'Dieci millisecondi', ms: 12, check: (m, ref, P) => pwmCheck(m, P, 'D6', 2, 12, 976.5625, 75) }],
      hints: ['Guarda la tabella «Compare Output Mode, Fast PWM Mode» del Timer0: che cosa fa COM0A = 1 quando WGM02 = 0?', 'COM0A1:0 = 01 con WGM02 = 0 lascia il pin scollegato dal timer. E poi: quale pin è OC0A?', 'Usa COM0A1 (modo non invertente) e rendi uscita PD6, non PD5 (che è OC0B).'],
      explain: 'Due errori tipici: il bit COM sbagliato (in fast PWM a TOP fisso COM0A = 1 equivale a «pin scollegato») e il pin sbagliato. Nella vista «Registri» TCCR0A sembra giusto a colpo d\'occhio: conviene sempre confrontare i bit con la tabella del datasheet.',
    },
    {
      id: 'p05-final', type: 'WRITE', title: 'Regolatore con pulsanti e limiti di duty', final: true,
      text: 'Un driver di motore con bootstrap accetta duty fra il 12,5 % e l\'87,5 %. Genera su D11 (OC2A) un PWM fast a 8 bit a **7812,5 Hz** con il Timer2. Il duty parte dal 50 % e va a gradini di 1/8: ogni pressione del pulsante su D2 lo alza di un gradino, ogni pressione su D4 lo abbassa, **senza mai uscire da 12,5 %–87,5 %**. I pulsanti chiudono verso GND (usa i pull-up interni) e **rimbalzano**: una pressione deve contare una volta sola, anche se lunga.',
      starter: `#include <avr/io.h>
#include <stdint.h>

int main(void) {
    DDRB |= (1 << DDB3);
    PORTD |= (1 << PD2) | (1 << PD4);
    uint8_t level = 4;
    OCR2A = 127;
    TCCR2A = (1 << COM2A1) | (1 << WGM21) | (1 << WGM20);
    TCCR2B = (1 << CS21);
    while (1) {
        if (!(PIND & (1 << PD2))) level++;      // conta ogni lettura, non ogni pressione
        if (!(PIND & (1 << PD4))) level--;
        OCR2A = level * 32 - 1;
    }
}`,
      solution: `#include <avr/io.h>
#include <util/delay.h>
#include <stdint.h>

static void set_level(uint8_t level) { OCR2A = (uint8_t)(level * 32 - 1); }   // duty = level/8

int main(void) {
    DDRB |= (1 << DDB3);                          // OC2A = PB3 (D11)
    PORTD |= (1 << PD2) | (1 << PD4);             // pull-up sui pulsanti
    uint8_t level = 4;
    set_level(level);
    TCCR2A = (1 << COM2A1) | (1 << WGM21) | (1 << WGM20);
    TCCR2B = (1 << CS21);                         // 16 MHz / (8 · 256) = 7812,5 Hz
    uint8_t prev = PIND;
    while (1) {
        _delay_ms(5);                             // campionare ogni 5 ms filtra rimbalzi più brevi
        uint8_t now = PIND;
        uint8_t pressed = prev & ~now;            // bit passati da 1 a 0: fronti di pressione
        if ((pressed & (1 << PD2)) && level < 7) level++;
        if ((pressed & (1 << PD4)) && level > 1) level--;
        set_level(level);
        prev = now;
    }
}`,
      scenarios: [
        { name: 'All\'avvio: 50 %', ms: 30, check: (m, ref, P) => pwmCheck(m, P, 'B3', 5, 30, 7812.5, 50, 0.002, 0.5) },
        {
          name: 'Due pressioni su D2, con rimbalzi', ms: 180,
          setup: m => { m.press('D2', 20, { bounces: 4, holdMs: 25 }); m.press('D2', 90, { bounces: 4, holdMs: 25 }); },
          check: (m, ref, P) => [...pwmCheck(m, P, 'B3', 55, 85, 7812.5, 62.5, 0.002, 0.5, 'dopo una: '), ...pwmCheck(m, P, 'B3', 140, 180, 7812.5, 75, 0.002, 0.5, 'dopo due: ')],
        },
        {
          name: 'Saturazione in alto, con una pressione lunga', ms: 520,
          setup: m => { for (const t of [20, 70, 120]) m.press('D2', t, { bounces: 3, holdMs: 25 }); m.press('D2', 170, { bounces: 3, holdMs: 200 }); m.press('D2', 420, { bounces: 3, holdMs: 25 }); },
          check: (m, ref, P) => [...pwmCheck(m, P, 'B3', 100, 118, 7812.5, 75, 0.002, 0.5, 'dopo due: '), ...pwmCheck(m, P, 'B3', 480, 520, 7812.5, 87.5, 0.002, 0.5, 'al limite: ')],
        },
        {
          name: 'Saturazione in basso', ms: 330,
          setup: m => { for (const t of [20, 70, 120, 170, 220]) m.press('D4', t, { bounces: 4, holdMs: 25 }); },
          check: (m, ref, P) => pwmCheck(m, P, 'B3', 290, 330, 7812.5, 12.5, 0.002, 0.5, 'al limite: '),
        },
      ],
      hints: ['Due problemi separati: contare le pressioni (fronti da 1 a 0, non livelli) e ignorare i rimbalzi, che durano un paio di millisecondi.', 'Se leggi i pulsanti ogni 5 ms, un rimbalzo più breve non può produrre due fronti. Confronta la lettura attuale con la precedente: pressed = prev & ~now.', 'level da 1 a 7 e OCR2A = level · 32 − 1, così (OCR2A + 1)/256 = level/8; incrementa solo se level < 7, decrementa solo se level > 1.'],
      explain: 'Il campionamento lento è la forma più semplice di antirimbalzo: funziona se il periodo è più lungo dei rimbalzi e più corto della pressione più breve. Il limite sul duty, oltre a proteggere il driver, mostra un principio generale: il firmware non deve mai portare un attuatore fuori dal campo di funzionamento sicuro, qualunque cosa faccia l\'operatore.',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'led', 'resistori', 'condensatori', 'breadboard', 'multimetro'],
    safety: ['LED sempre con il resistore da 330 Ω.', 'Un motore non va mai collegato direttamente al pin PWM: serve un driver (strato a01).', 'Il caricamento del firmware sulla scheda parte solo dopo la tua conferma.'],
    steps: ['Carica la soluzione di p05-write e collega un LED con resistore su D9.', 'Aggiungi un filtro RC (1 kΩ e 10 µF) fra D9 e GND e misura la tensione sul condensatore con il multimetro, con gli interruttori su 10 % e 90 %.', 'Se hai un oscilloscopio, misura periodo e larghezza dell\'impulso.'],
    measure: [{ key: 'v10', label: 'Tensione media con duty 10 %', unit: 'V' }, { key: 'v90', label: 'Tensione media con duty 90 %', unit: 'V' }],
    compare: m => [`Atteso circa 0,50 V e 4,50 V (D · 5 V). Misurato ${m.v10} V e ${m.v90} V: la differenza dipende dalla tensione reale di VCC e dalla caduta interna del driver del pin.`],
  },
  next: 'a01 userà il PWM per la velocità dei motori DC attraverso un ponte H; q01 misurerà gli stessi segnali con oscilloscopio e analizzatore logico.',
});

/* ═══════════════════════════════ p06 — ADC ═══════════════════════════════ */
const adcInit = `    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);   // 16 MHz / 128 = 125 kHz`;
const adcRead = `static uint16_t adc_read(uint8_t ch) {
    ADMUX = (1 << REFS0) | (ch & 0x07);    // riferimento AVcc, canale ch
    ADCSRA |= (1 << ADSC);                 // avvia la conversione
    while (ADCSRA & (1 << ADSC)) { }       // ADSC torna a 0 alla fine
    return ADC;                            // ADCL e poi ADCH, nell'ordine giusto
}`;
const adcCfgChecks = m => [
  [(m.reg('ADCSRA') & 7) === 7, 'Prescaler dell\'ADC 128: clock ADC 125 kHz (fra 50 e 200 kHz)', 'ADPS = ' + (m.reg('ADCSRA') & 7)],
  [(m.reg('ADMUX') >> 6) === 1, 'Riferimento AVcc (REFS1:0 = 01)', 'REFS = ' + (m.reg('ADMUX') >> 6)],
];
ESE.layer({
  id: 'p06', domain: 4, title: 'Convertitore analogico-digitale (ADC)', en: 'Analog-to-digital converter',
  requires: ['p04', 'e02'],
  objectives: [
    'Configurare ADMUX e ADCSRA: riferimento, canale, allineamento, prescaler per un clock ADC fra 50 e 200 kHz.',
    'Convertire un codice a 10 bit in tensione con aritmetica intera senza overflow.',
    'Gestire i casi limite: 0 V, fondo scala, ingresso scollegato o in corto.',
    'Leggere i tempi di conversione dal datasheet e stimare quante conversioni al secondo sono possibili.',
  ],
  observe: {
    text: 'Il programma legge A0 e accende D13 sopra 2,5 V. Nel banco muovi il cursore della tensione su A0 e guarda nella vista «Registri» ADCL e ADCH: insieme formano il codice a 10 bit, che vale circa V · 1024 / 5.',
    program: `#include <avr/io.h>
#include <stdint.h>

int main(void) {
    DDRB |= (1 << DDB5);
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
    ADMUX = (1 << REFS0);                       // AVcc, canale 0
    while (1) {
        ADCSRA |= (1 << ADSC);
        while (ADCSRA & (1 << ADSC)) { }
        if (ADC >= 512) PORTB |= (1 << PB5);
        else PORTB &= ~(1 << PB5);
    }
}`,
  },
  theory: `## Dal volt al numero
L'ADC dell'ATmega328P è un convertitore **ad approssimazioni successive** (SAR) a 10 bit, con un multiplexer davanti: un solo convertitore, otto ingressi (ADC0–ADC5 sui pin PC0–PC5, cioè A0–A5 della scheda; ADC6 e ADC7 solo nei package TQFP/QFN). Prima della conversione un condensatore di campionamento (sample and hold) si carica alla tensione d'ingresso; poi la logica SAR confronta, bit per bit dal più significativo, la tensione con frazioni del riferimento.

Il risultato (capitolo «Analog-to-Digital Converter», paragrafo «ADC Conversion Result»):

\`\`\`
ADC = Vin · 1024 / Vref        (0 … 1023)
\`\`\`

Con Vref = 5 V un passo (LSB) vale 5 / 1024 = 4,88 mV. 1023 significa «Vin ≥ Vref − 1 LSB»: il convertitore non distingue 4,996 V da 5 V o da 7 V (che però danneggerebbe il pin).

## I registri
- **ADMUX**: REFS1:0 sceglie il riferimento (00 = pin AREF, 01 = **AVcc** con condensatore su AREF, 11 = riferimento interno da 1,1 V); **ADLAR** = 1 allinea a sinistra (gli 8 bit alti in ADCH, comodo se bastano 8 bit); MUX3:0 sceglie il canale.
- **ADCSRA**: **ADEN** accende l'ADC, **ADSC** avvia una conversione e torna a 0 alla fine, **ADATE** abilita l'avvio automatico (free running o da timer), **ADIF**/**ADIE** flag e interrupt di fine conversione, **ADPS2:0** il prescaler.
- **ADCL/ADCH**: il risultato. Va letto **prima ADCL e poi ADCH**: la lettura di ADCL blocca il registro finché non si legge ADCH. In C la macro \`ADC\` lo fa da sola.

## Il clock dell'ADC
Il datasheet chiede un clock ADC fra **50 e 200 kHz** per avere la risoluzione piena. Da 16 MHz l'unico prescaler possibile è 128 → **125 kHz**. Una conversione normale dura **13 cicli** di clock ADC (104 µs), la prima dopo ADEN **25 cicli**: circa 9600 conversioni al secondo.

## Il circuito davanti al pin
Il campionatore va caricato in fretta: il datasheet raccomanda una sorgente con impedenza d'uscita di circa **10 kΩ o meno**. Un partitore da 100 kΩ funziona male; uno da 10 kΩ o un buffer a operazionale vanno bene. AVcc va collegato a VCC (con un filtro LC se si cercano le prestazioni migliori) e AREF ha un condensatore verso GND. Mai oltre VCC + 0,5 V né sotto −0,5 V su un pin (massimi assoluti): per segnali industriali servono partitori e protezioni (s04).

## Aritmetica intera senza sorprese
Per avere millivolt: \`mv = adc · 5000 / 1024\`. Con \`adc\` a 16 bit il prodotto arriva a 5 115 000 e **trabocca** (overflow) un \`unsigned int\` da 16 bit: si fa il calcolo a 32 bit con un cast, \`(uint32_t)adc * 5000 / 1024\`. Lo stesso vale per i confronti: \`mis < set - 20\` con valori senza segno diventa vero per magia quando set < 20; meglio \`mis + 20 < set\`.

## Diagnostica dell'ingresso
Un sensore ben progettato non usa gli estremi: 0 e 1023 diventano allora indizi di guasto (filo interrotto con pull-down, corto verso VCC). È la base della diagnostica dei sensori (s01, s04).

> Nota sull'emulatore: il convertitore è ideale (nessun errore di offset, guadagno, non linearità, rumore) e campiona all'avvio della conversione invece che 1,5 cicli ADC dopo. Il prescaler fuori dal campo 50–200 kHz non degrada il risultato come sul chip vero: per questo gli esercizi lo verificano leggendo ADCSRA. Con REFS = 00 il modello assume 5 V su AREF.`,
  schematic: `
   5 V ──┬─────────── AVcc
         │            AREF ──┤├── GND  (100 nF)
        [POT 10 kΩ]
         │◄────────── A0 / ADC0 (PC0)
         │
   GND ──┴─────────── GND
   codice = Vin · 1024 / 5 V      1 LSB = 4,88 mV`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «Analog-to-Digital Converter», paragrafi «Prescaling and Conversion Timing» e tabella «ADC Conversion Time»', what: 'clock ADC fra 50 e 200 kHz, 13 cicli per conversione, 25 per la prima' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «Analog-to-Digital Converter», paragrafi «ADC Conversion Result» e «Analog Input Circuitry»', what: 'formula del risultato, impedenza della sorgente consigliata (10 kΩ o meno)' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «Analog-to-Digital Converter», «Register Description» (ADMUX, ADCSRA, ADCL e ADCH)', what: 'bit REFS1:0, ADLAR, MUX3:0, ADEN, ADSC, ADPS2:0; ordine di lettura di ADCL e ADCH' },
  ],
  terms: { 'convertitore analogico-digitale': 'analog-to-digital converter (ADC)', 'approssimazioni successive': 'successive approximation (SAR)', 'campionamento e tenuta': 'sample and hold', 'riferimento di tensione': 'voltage reference', 'fondo scala': 'full scale', 'bit meno significativo': 'least significant bit (LSB)', 'traboccamento': 'overflow' },
  exercises: [
    {
      id: 'p06-datasheet', type: 'DATASHEET', title: 'Quanto è veloce l\'ADC',
      text: 'Nel capitolo «Analog-to-Digital Converter» trova il campo di frequenza del clock ADC per avere la risoluzione piena e la durata di una conversione nella tabella «ADC Conversion Time».',
      ask: [
        { label: 'Frequenza minima del clock ADC per la risoluzione piena (kHz)', value: () => 50 },
        { label: 'Frequenza massima del clock ADC per la risoluzione piena (kHz)', value: () => 200 },
        { label: 'Cicli di clock ADC di una conversione normale', value: () => 13 },
        { label: 'Cicli di clock ADC della prima conversione dopo ADEN', value: () => 25 },
      ],
      hints: ['Il campo di frequenza è nel paragrafo «Prescaling and Conversion Timing».', 'La tabella distingue «First conversion», «Normal conversions, single ended» e le conversioni ad avvio automatico.'],
      explain: 'Da 16 MHz solo il prescaler 128 cade nel campo (125 kHz): 13 cicli fanno 104 µs per conversione. La prima conversione è più lunga perché inizializza la parte analogica.',
    },
    {
      id: 'p06-predict', type: 'PREDICT', title: 'Destra o sinistra',
      text: 'Su A0 ci sono 3,3 V, su A1 1,2 V; il riferimento è AVcc = 5 V. Prevedi i valori delle due variabili globali, poi esegui e guardale nella vista «Variabili».',
      program: `#include <avr/io.h>
#include <stdint.h>

volatile uint16_t v;
volatile uint8_t h;

int main(void) {
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
    ADMUX = (1 << REFS0);                       // canale 0, allineato a destra
    ADCSRA |= (1 << ADSC);
    while (ADCSRA & (1 << ADSC)) { }
    v = ADC;
    ADMUX = (1 << REFS0) | (1 << ADLAR) | 1;    // canale 1, allineato a sinistra
    ADCSRA |= (1 << ADSC);
    while (ADCSRA & (1 << ADSC)) { }
    h = ADCH;
    while (1) { }
}`,
      ms: 2,
      setup: m => { m.analog[0] = 3.3; m.analog[1] = 1.2; },
      ask: [
        { label: 'Valore di v', value: (m, P) => P.variable(m, 'v') },
        { label: 'Valore di h', value: (m, P) => P.variable(m, 'h') },
      ],
      hints: ['Il codice è la parte intera di Vin · 1024 / Vref.', 'Con ADLAR = 1 il risultato a 10 bit è spostato a sinistra di 6 posizioni: ADCH contiene gli 8 bit più significativi.', 'v = int(3,3 · 204,8); per h calcola prima il codice di 1,2 V e poi dividilo per 4.'],
      explain: 'v = 675 e h = 245 / 4 = 61. Con ADLAR si rinuncia ai due bit meno significativi in cambio di una sola lettura a 8 bit: utile quando 20 mV di risoluzione bastano.',
    },
    {
      id: 'p06-write', type: 'WRITE', title: 'Indicatore a barra',
      text: 'Quattro LED su D8–D11 (PB0–PB3) fanno da barra: con il codice ADC di A0 accendi k LED, a partire da PB0, con **k = ADC · 5 / 1024** (da 0 a 4). Riferimento AVcc, clock ADC nel campo del datasheet. Gli altri bit di PORTB non vanno toccati.',
      starter: `#include <avr/io.h>
#include <stdint.h>

int main(void) {
    DDRB |= 0x0F;
    ADCSRA = (1 << ADEN);
    while (1) {
        ADMUX = (1 << REFS0);
        ADCSRA |= (1 << ADSC);
        while (ADCSRA & (1 << ADSC)) { }
        uint16_t v = ADC;
        uint8_t k = v >> 8;                 // da 0 a 3: ma i LED sono 4
        PORTB = (PORTB & 0xF0) | ((1 << k) - 1);
    }
}`,
      solution: `#include <avr/io.h>
#include <stdint.h>

${adcRead}

int main(void) {
    DDRB |= 0x0F;
${adcInit}
    while (1) {
        uint16_t v = adc_read(0);
        uint8_t k = (uint8_t)((v * 5) >> 10);              // 0..4; 1023 · 5 = 5115 sta in 16 bit
        PORTB = (PORTB & 0xF0) | ((1 << k) - 1);
    }
}`,
      scenarios: [
        ...[[0, 0x0], [5, 0xF], [2.5, 0x3], [1.0, 0x0], [1.01, 0x1]].map(([v, want]) => ({
          name: `A0 = ${String(v).replace('.', ',')} V`, ms: 4, setup: m => { m.analog[0] = v; },
          check: m => [[(m.reg('PORTB') & 0x0F) === want, `LED su PB3..PB0 = ${want.toString(2).padStart(4, '0')}`, (m.reg('PORTB') & 0x0F).toString(2).padStart(4, '0')], [(m.reg('DDRB') & 0x0F) === 0x0F, 'PB0–PB3 in uscita', '0x' + m.reg('DDRB').toString(16)], ...adcCfgChecks(m)],
        })),
        {
          name: 'Gradini 0,5 → 1,8 → 3,2 → 4,5 V', ms: 40,
          setup: m => { m.analog[0] = 0.5; m.atMs(10, x => { x.analog[0] = 1.8; }); m.atMs(20, x => { x.analog[0] = 3.2; }); m.atMs(30, x => { x.analog[0] = 4.5; }); },
          check: (m, ref, P) => {
            const at = [8, 18, 28, 38], want = [0x0, 0x1, 0x7, 0xF];
            const got = at.map(t => [0, 1, 2, 3].reduce((a, b) => a | (P.levelAt(m, 'B' + b, t) << b), 0));
            return [[got.every((g, i) => g === want[i]), 'La barra segue la tensione (0000, 0001, 0111, 1111)', got.map(g => g.toString(2).padStart(4, '0')).join(', ')]];
          },
        },
      ],
      hints: ['Il prescaler va scelto per un clock ADC fra 50 e 200 kHz: da 16 MHz l\'unica scelta è 128 (ADPS2:0 = 111).', 'k = (ADC · 5) >> 10 dà 0..4: a 5 V il codice è 1023 e 1023 · 5 / 1024 = 4,99. Il prodotto massimo 5115 sta in un unsigned int.', 'La maschera con k bit a 1 è (1 << k) − 1; scrivi PORTB = (PORTB & 0xF0) | maschera.'],
      explain: 'Il caso 1,0 V contro 1,01 V mostra la quantizzazione: la soglia del primo LED è a 1024/5 = 204,8, cioè fra il codice 204 (0,996 V) e 205. Un indicatore a soglie fisse ha sempre un punto in cui un millivolt cambia l\'uscita: per evitare lo sfarfallio servirà l\'isteresi (sfida finale).',
    },
    {
      id: 'p06-debug', type: 'DEBUG', title: 'Millivolt impazziti',
      text: 'Il programma converte la lettura di A0 in millivolt nella variabile globale `mv`. A 0 V va bene, ma a 1 V segna 36 mV e a 5 V numeri senza senso. Trova e correggi l\'errore.',
      starter: `#include <avr/io.h>
#include <stdint.h>

volatile uint16_t mv;

int main(void) {
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
    ADMUX = (1 << REFS0);
    while (1) {
        ADCSRA |= (1 << ADSC);
        while (ADCSRA & (1 << ADSC)) { }
        uint16_t adc = ADC;
        mv = adc * 5000 / 1024;
    }
}`,
      solution: `#include <avr/io.h>
#include <stdint.h>

volatile uint16_t mv;

int main(void) {
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
    ADMUX = (1 << REFS0);
    while (1) {
        ADCSRA |= (1 << ADSC);
        while (ADCSRA & (1 << ADSC)) { }
        uint16_t adc = ADC;
        mv = (uint32_t)adc * 5000 / 1024;       // il prodotto arriva a 5 115 000: serve un calcolo a 32 bit
    }
}`,
      scenarios: [0, 1.0, 3.3, 5.0].map(v => ({
        name: `A0 = ${String(v).replace('.', ',')} V`, ms: 3, setup: m => { m.analog[0] = v; },
        check: (m, ref, P) => { const want = Math.floor(adcCode(v) * 5000 / 1024), got = P.variable(m, 'mv'); return [[Math.abs(got - want) <= 1, `mv = ${want} (± 1)`, got]]; },
      })),
      hints: ['Calcola a mano 204 · 5000: quanto vale? Quanto può contenere un unsigned int sull\'AVR?', 'In C il prodotto di due int a 16 bit è a 16 bit: il risultato viene troncato modulo 65536 prima della divisione.', 'Forza il calcolo a 32 bit con un cast su uno degli operandi: (uint32_t)adc * 5000 / 1024.'],
      explain: '204 · 5000 = 1 020 000, che modulo 65 536 fa 36 960, e diviso 1024 dà 36. Sull\'AVR int è a 16 bit: ogni prodotto fra letture e costanti va controllato. Il calcolo a 32 bit costa qualche decina di cicli in più: si vede nella vista «Assembly».',
    },
    {
      id: 'p06-final', type: 'WRITE', title: 'Termostato con isteresi e diagnostica', final: true,
      text: 'A0 è il setpoint (potenziometro), A1 la misura di temperatura (tensione 0–5 V). Il riscaldatore è su D8 (PB0), la spia di guasto su D9 (PB1). Regole: **guasto** se la misura è sotto 10 o sopra 1013 (filo interrotto o corto): riscaldatore spento e spia accesa. Altrimenti spia spenta e: riscaldatore acceso se misura < setpoint − 20, spento se misura > setpoint + 20, invariato in mezzo (isteresi). Riferimento AVcc, clock ADC 125 kHz.',
      starter: `#include <avr/io.h>
#include <stdint.h>

static uint16_t adc_read(uint8_t ch) {
    ADMUX = (1 << REFS0) | (ch & 0x07);
    ADCSRA |= (1 << ADSC);
    while (ADCSRA & (1 << ADSC)) { }
    return ADC;
}

int main(void) {
    DDRB |= (1 << DDB0) | (1 << DDB1);
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
    while (1) {
        uint16_t set = adc_read(0);
        uint16_t mis = adc_read(1);
        if (mis < set) PORTB |= (1 << PB0);     // niente isteresi, niente diagnostica
        else PORTB &= ~(1 << PB0);
    }
}`,
      solution: `#include <avr/io.h>
#include <stdint.h>

#define ISTERESI 20
#define GUASTO_MIN 10
#define GUASTO_MAX 1013

${adcRead}

int main(void) {
    DDRB |= (1 << DDB0) | (1 << DDB1);
${adcInit}
    while (1) {
        uint16_t set = adc_read(0);
        uint16_t mis = adc_read(1);
        if (mis < GUASTO_MIN || mis > GUASTO_MAX) {
            PORTB &= ~(1 << PB0);               // stato sicuro: riscaldatore spento
            PORTB |= (1 << PB1);
        } else {
            PORTB &= ~(1 << PB1);
            if (mis + ISTERESI < set) PORTB |= (1 << PB0);        // niente set - 20: con set < 20 andrebbe sotto zero
            else if (mis > set + ISTERESI) PORTB &= ~(1 << PB0);
        }
    }
}`,
      scenarios: [
        { name: 'Sotto il setpoint', ms: 5, setup: m => { m.analog[0] = 2.5; m.analog[1] = 2.0; }, check: m => [[m.level('D8') === 1, 'Riscaldatore acceso', m.level('D8')], [m.level('D9') === 0, 'Nessun guasto', m.level('D9')], ...adcCfgChecks(m)] },
        {
          name: 'Isteresi: 2,30 → 2,55 → 2,70 → 2,45 → 2,35 V con setpoint 2,5 V', ms: 50,
          setup: m => { m.analog[0] = 2.5; m.analog[1] = t => t < 0.01 ? 2.3 : t < 0.02 ? 2.55 : t < 0.03 ? 2.7 : t < 0.04 ? 2.45 : 2.35; },
          check: (m, ref, P) => { const at = [8, 18, 28, 38, 48], got = at.map(t => P.levelAt(m, 'D8', t)), want = [1, 1, 0, 0, 1]; return [[got.join('') === want.join(''), 'Riscaldatore: acceso, resta acceso, spento, resta spento, acceso', got.join(' ')]]; },
        },
        { name: 'Setpoint quasi a zero', ms: 5, setup: m => { m.analog[0] = 0.05; m.analog[1] = 1.0; }, check: m => [[m.level('D8') === 0, 'Riscaldatore spento (misura sopra il setpoint)', m.level('D8')]] },
        { name: 'Sensore scollegato: 0 V', ms: 5, setup: m => { m.analog[0] = 4.0; m.analog[1] = 0; }, check: m => [[m.level('D8') === 0, 'Riscaldatore spento (stato sicuro)', m.level('D8')], [m.level('D9') === 1, 'Spia di guasto accesa', m.level('D9')]] },
        { name: 'Corto verso 5 V', ms: 5, setup: m => { m.analog[0] = 4.0; m.analog[1] = 5.0; }, check: m => [[m.level('D8') === 0, 'Riscaldatore spento', m.level('D8')], [m.level('D9') === 1, 'Spia di guasto accesa', m.level('D9')]] },
        {
          name: 'Guasto che rientra', ms: 30,
          setup: m => { m.analog[0] = 2.5; m.analog[1] = t => t < 0.015 ? 0 : 2.0; },
          check: (m, ref, P) => [[P.levelAt(m, 'D9', 10) === 1 && P.levelAt(m, 'D8', 10) === 0, 'Durante il guasto: spia accesa, riscaldatore spento', `spia ${P.levelAt(m, 'D9', 10)}, riscaldatore ${P.levelAt(m, 'D8', 10)}`], [m.level('D9') === 0 && m.level('D8') === 1, 'Dopo: spia spenta, riscaldatore acceso', `spia ${m.level('D9')}, riscaldatore ${m.level('D8')}`]],
        },
      ],
      hints: ['Prima la diagnostica, poi il controllo: se la misura è fuori dal campo plausibile, nessuna decisione basata su di essa ha senso.', 'L\'isteresi ha tre casi: sotto la banda accendi, sopra spegni, dentro non toccare nulla. Attenzione alle sottrazioni fra valori senza segno.', 'if (mis < 10 || mis > 1013) { spegni PB0; accendi PB1; } else { spegni PB1; if (mis + 20 < set) accendi; else if (mis > set + 20) spegni; }'],
      explain: 'Tre idee che torneranno ovunque: lo **stato sicuro** in caso di guasto (riscaldatore spento), l\'**isteresi** contro lo sfarfallio vicino alla soglia, e il **campo plausibile** dei valori come diagnostica. Lo scenario «setpoint quasi a zero» smaschera set − 20 con numeri senza segno: 10 − 20 diventa 65 526.',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'potenziometro', 'led', 'resistori', 'breadboard', 'multimetro'],
    safety: ['Il potenziometro va fra 5 V e GND della scheda: nessuna alimentazione esterna sui pin analogici.', 'Mai più di 5 V su un ingresso dell\'ADC.'],
    steps: ['Collega un potenziometro da 10 kΩ con il cursore su A0 e carica la soluzione di p06-write.', 'Misura con il multimetro la tensione del cursore nel punto in cui si accende il secondo LED.', 'Ripeti con il cursore in fondo corsa verso 5 V e verso GND.'],
    measure: [{ key: 'v2', label: 'Tensione alla quale si accende il secondo LED', unit: 'V' }, { key: 'vcc', label: 'Tensione reale di VCC', unit: 'V' }],
    compare: m => [`La soglia teorica è 2 · VCC / 5 = ${(2 * m.vcc / 5).toFixed(3)} V; misurata ${m.v2} V. Con riferimento AVcc la soglia segue VCC: è una misura **raziometrica**, utile con i sensori alimentati dalla stessa tensione (s01).`],
  },
  next: 's01 trasforma i codici ADC in grandezze fisiche calibrate; s02 campiona a cadenza fissa e filtra il rumore; s04 porta all\'ADC segnali 0–10 V e 4–20 mA.',
});

/* ═══════════════════════════════ p07 — UART ═══════════════════════════════ */
const uartTx = `static void uart_putc(char c) {
    while (!(UCSR0A & (1 << UDRE0))) { }   // aspetta che il buffer di trasmissione sia libero
    UDR0 = c;
}

static void uart_puts(const char *s) {
    while (*s) uart_putc(*s++);
}`;
ESE.layer({
  id: 'p07', domain: 4, title: 'Comunicazione seriale UART', en: 'UART serial communication',
  requires: ['p04'],
  objectives: [
    'Calcolare UBRR0 per un baud rate dato e l\'errore percentuale che ne risulta.',
    'Configurare la USART0 per il formato 8N1 e trasmettere e ricevere per polling.',
    'Riconoscere i sintomi di un baud rate sbagliato e di un buffer di ricezione che trabocca.',
    'Scrivere un interprete di comandi a righe robusto (righe vuote, troppo lunghe, sconosciute).',
  ],
  observe: {
    text: 'Il programma rimanda indietro in maiuscolo ogni carattere ricevuto. Scrivi nel terminale seriale del banco e guarda nell\'analizzatore logico i pin D0 (RX) e D1 (TX): ogni carattere è un bit di start a 0, otto bit di dati dal meno significativo e un bit di stop a 1, ciascuno lungo 104 µs a 9600 baud.',
    program: `#include <avr/io.h>
#include <stdint.h>

int main(void) {
    UBRR0 = 103;                                   // 16e6 / (16 · 9600) − 1
    UCSR0B = (1 << RXEN0) | (1 << TXEN0);
    UCSR0C = (1 << UCSZ01) | (1 << UCSZ00);        // 8N1
    while (1) {
        while (!(UCSR0A & (1 << RXC0))) { }
        char c = UDR0;
        if (c >= 'a' && c <= 'z') c = c - 'a' + 'A';
        while (!(UCSR0A & (1 << UDRE0))) { }
        UDR0 = c;
    }
}`,
  },
  theory: `## Seriale asincrona
UART (universal asynchronous receiver-transmitter) trasmette un bit alla volta su un filo, **senza clock**: trasmettitore e ricevitore si accordano prima sulla velocità (baud rate, bit al secondo) e sul formato. A riposo la linea è a 1. Ogni carattere (frame) è:

\`\`\`
riposo 1 | start 0 | D0 D1 D2 D3 D4 D5 D6 D7 | (parità) | stop 1 | riposo
\`\`\`

Il formato più comune è **8N1**: 8 bit di dati, nessuna parità, 1 bit di stop; 10 bit per carattere, quindi a 9600 baud passano 960 caratteri al secondo. Il ricevitore si sincronizza sul fronte di discesa dello start e campiona ogni bit **al centro**: se i due orologi differiscono di qualche percento, l'ultimo bit viene campionato fuori posto. In pratica l'errore complessivo deve restare entro circa ±2 %, e il datasheet riporta l'errore di ogni combinazione.

## Il baud rate dell'ATmega328P
La USART0 divide il clock (capitolo «USART0», tabella «Equations for Calculating Baud Rate Register Setting»):

\`\`\`
modo normale (U2X0 = 0):   BAUD = f_osc / (16 · (UBRR0 + 1))    UBRR0 = f_osc / (16 · BAUD) − 1
doppia velocità (U2X0 = 1): BAUD = f_osc / (8 · (UBRR0 + 1))
\`\`\`

A 16 MHz e 9600 baud: 16 000 000 / 153 600 − 1 = 103,17 → UBRR0 = 103, baud reale 9615 (+0,2 %). A 115 200 baud UBRR0 = 8 dà 111 111 baud (−3,5 %, al limite); con U2X0 = 1 e UBRR0 = 16 si ottiene 117 647 (+2,1 %). Per questo esistono quarzi «strani» come 14,7456 MHz: dividono esattamente i baud standard.

## I registri
- **UCSR0A**: flag **RXC0** (c'è un byte ricevuto), **UDRE0** (il buffer di trasmissione è vuoto, si può scrivere), **TXC0** (trasmissione completa, anche lo shift register è vuoto), errori **FE0** (frame: stop a 0), **DOR0** (data overrun: byte perso), **UPE0** (parità); **U2X0**.
- **UCSR0B**: **RXEN0**, **TXEN0** accendono ricevitore e trasmettitore; RXCIE0, UDRIE0, TXCIE0 gli interrupt.
- **UCSR0C**: formato. UCSZ01:00 = 11 → 8 bit; UPM01:00 parità; USBS0 bit di stop. Dopo il reset vale già 8N1 (0x06), ma scriverlo rende il codice esplicito.
- **UDR0**: scrivendolo si trasmette, leggendolo si riceve. Il ricevitore ha un buffer di **due byte**: se il firmware non legge in tempo, il terzo carattere va perso e si alza DOR0.

## Polling e i suoi limiti
Trasmettere per polling (aspettare UDRE0) blocca la CPU per 1,04 ms a carattere a 9600 baud: una risposta di 20 caratteri sono 20 ms in cui il programma non fa altro, e intanto possono arrivare altri byte. È accettabile in un interprete di comandi semplice; nei sistemi veri si usano interrupt e buffer circolari (p10, f02).

## Livelli elettrici
I pin TXD (PD1) e RXD (PD0) lavorano a livelli logici 0/5 V («TTL»). Lo standard **RS-232** usa invece tensioni bipolari fino a ±15 V con logica invertita: collegarlo direttamente a un pin lo danneggia, serve un transceiver (n02). Sull'Arduino Uno i pin D0 e D1 sono collegati anche al convertitore USB-seriale (l'ATmega16U2): se un altro dispositivo pilota D0 durante il caricamento del firmware, il caricamento fallisce.

> Nota sull'emulatore: la USART è emulata bit per bit con il baud rate che risulta da UBRR0, quindi un baud sbagliato produce davvero caratteri sbagliati. Semplificazioni: il ricevitore prende un solo campione a metà bit invece dei tre a maggioranza del chip, e non c'è rumore sulla linea.`,
  schematic: `
  ATmega328P                       adattatore USB-seriale (5 V, TTL)
   PD1 / TXD (D1) ───────────────► RX
   PD0 / RXD (D0) ◄─────────────── TX
   GND ─────────────────────────── GND
   «A» = 0x41 a 9600 8N1:
   ‾‾‾‾|_|‾|_ _ _ _ _|‾|_|‾‾‾‾      start, 1 0 0 0 0 0 1 0 (LSB prima), stop
        104 µs per bit`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «USART0», tabella «Equations for Calculating Baud Rate Register Setting»', what: 'formule di UBRR0 in modo normale e a doppia velocità' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «USART0», paragrafo «Examples of Baud Rate Setting» e tabelle di UBRRn per f_osc = 16 MHz', what: 'valori di UBRR0 ed errore percentuale per i baud standard' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «USART0», «Register Description» (UCSR0A, UCSR0B, UCSR0C)', what: 'flag RXC0, UDRE0, TXC0, FE0, DOR0; bit RXEN0, TXEN0, UCSZ01:00' },
  ],
  terms: { 'velocità di trasmissione': 'baud rate', 'trama': 'frame', 'bit di start / di stop': 'start / stop bit', 'parità': 'parity', 'errore di trama': 'framing error', 'dato perso': 'data overrun', 'interrogazione ciclica': 'polling', 'interprete di comandi': 'command parser' },
  exercises: [
    {
      id: 'p07-predict', type: 'PREDICT', title: 'Calcola UBRR0 e l\'errore',
      text: 'Con un quarzo da 16 MHz calcola il valore di UBRR0 (intero più vicino) e l\'errore di baud rate che ne risulta. Le risposte sono calcolate dalle formule del datasheet.',
      ask: [
        { label: 'UBRR0 per 9600 baud (U2X0 = 0)', value: () => Math.round(16e6 / (16 * 9600) - 1) },
        { label: 'UBRR0 per 38 400 baud (U2X0 = 0)', value: () => Math.round(16e6 / (16 * 38400) - 1) },
        { label: 'Errore a 115 200 baud con UBRR0 = 8, U2X0 = 0 (%)', value: () => (16e6 / (16 * 9) / 115200 - 1) * 100, tol: 0.1 },
        { label: 'Errore a 115 200 baud con UBRR0 = 16, U2X0 = 1 (%)', value: () => (16e6 / (8 * 17) / 115200 - 1) * 100, tol: 0.1 },
      ],
      hints: ['UBRR0 = f_osc / (16 · BAUD) − 1, arrotondato all\'intero più vicino.', 'Errore = (baud reale / baud desiderato − 1) · 100, con baud reale = f_osc / (16 · (UBRR0 + 1)), oppure 8 al posto di 16 con U2X0.', '115 200 con UBRR0 = 8: 16e6 / 144 = 111 111 baud; con U2X0 e UBRR0 = 16: 16e6 / 136 = 117 647 baud.'],
      explain: '103 e 25; −3,5 % e +2,1 %. Le stesse cifre sono nella tabella degli esempi del datasheet: −3,5 % è troppo per un collegamento affidabile, la doppia velocità lo rende accettabile.',
    },
    {
      id: 'p07-write', type: 'WRITE', title: 'Telemetria a 19 200 baud',
      text: 'Configura la USART0 a **19 200 baud, 8N1** e invia una riga `T=<n>` seguita da `\\r\\n` circa ogni 20 ms, con n che parte da 0 e cresce di 1 a ogni riga, scritto in decimale (T=0, T=1, …, T=10, …). Non esiste printf: scrivi tu la conversione in cifre.',
      starter: `#include <avr/io.h>
#include <util/delay.h>
#include <stdint.h>

static void uart_init(void) {
    UBRR0 = 103;
    UCSR0B = (1 << TXEN0);
}

static void uart_putc(char c) {
    while (!(UCSR0A & (1 << UDRE0))) { }
    UDR0 = c;
}

int main(void) {
    uart_init();
    while (1) {
        uart_putc('T');
        _delay_ms(20);
    }
}`,
      solution: `#include <avr/io.h>
#include <util/delay.h>
#include <stdint.h>

static void uart_init(void) {
    UBRR0 = 51;                                    // 16e6 / (16 · 19200) − 1 = 51,08
    UCSR0B = (1 << TXEN0);
    UCSR0C = (1 << UCSZ01) | (1 << UCSZ00);        // 8N1
}

${uartTx}

static void uart_putu(uint16_t n) {
    char d[5];
    uint8_t i = 0;
    do { d[i++] = '0' + n % 10; n /= 10; } while (n);   // cifre dalla meno significativa
    while (i) uart_putc(d[--i]);
}

int main(void) {
    uart_init();
    uint16_t n = 0;
    while (1) {
        uart_puts("T=");
        uart_putu(n);
        uart_puts("\\r\\n");
        n++;
        _delay_ms(20);
    }
}`,
      scenarios: [{
        name: 'Trecento millisecondi di telemetria', ms: 300,
        check: (m, ref, P) => {
          const lines = P.uartLines(m), want = Array.from({ length: 11 }, (_, i) => 'T=' + i);
          const bad = want.findIndex((w, i) => lines[i] !== w);
          const bc = m.usart.sent.length ? m.usart.sent.map(s => s.baudCycles) : [0];
          const starts = m.usart.sent.filter(s => s.byte === 84).map(s => s.cycle * 1000 / m.fcpu);
          const gaps = starts.slice(1).map((t, i) => t - starts[i]);
          return [
            [bc.every(c => c === 832), 'Baud rate 19 231 (UBRR0 = 51, 832 cicli per bit)', bc[0] ? P.fmt(m.fcpu / bc[0], 0) + ' baud' : 'nessun byte'],
            [m.reg('UCSR0C') === 0x06, 'Formato 8N1 (UCSR0C = 0x06)', '0x' + m.reg('UCSR0C').toString(16).padStart(2, '0')],
            [bad < 0, 'Righe T=0 … T=10 nell\'ordine', bad < 0 ? 'corrette' : `riga ${bad + 1}: «${lines[bad] || ''}», attesa «${want[bad]}»`],
            [gaps.length >= 5 && gaps.every(g => g >= 19 && g <= 26), 'Una riga circa ogni 20 ms', gaps.length ? gaps.slice(0, 4).map(g => P.fmt(g, 1)).join(', ') + ' ms' : '—'],
          ];
        },
      }],
      hints: ['UBRR0 = 16 000 000 / (16 · 19 200) − 1 = 51,08: usa 51.', 'Per le cifre: n % 10 è l\'ultima cifra, n / 10 toglie l\'ultima cifra. Mettile in un piccolo array e trasmettile al contrario.', 'Funzione uart_putu: do { d[i++] = \'0\' + n % 10; n /= 10; } while (n); poi while (i) uart_putc(d[--i]); — il do-while gestisce anche n = 0.'],
      explain: 'Il periodo misurato è un po\' più di 20 ms: la trasmissione per polling di 5–6 caratteri a 19 200 baud costa circa 3 ms che si sommano al ritardo. Per una cadenza esatta servirebbe un timer (p03) e una trasmissione a interrupt (p10).',
    },
    {
      id: 'p07-debug', type: 'DEBUG', title: 'Il terminale mostra solo spazzatura',
      text: 'Il firmware deve rimandare in maiuscolo ogni carattere ricevuto a **9600 baud 8N1**. Il codice è stato copiato da un progetto con quarzo da 8 MHz: il PC non riceve nulla di sensato. Correggi gli errori (sono due).',
      starter: `#include <avr/io.h>
#include <stdint.h>

int main(void) {
    UBRR0 = 51;                                    // 8e6 / (16 · 9600) − 1 = 51
    UCSR0B = (1 << TXEN0);
    UCSR0C = (1 << UCSZ01) | (1 << UCSZ00);
    while (1) {
        while (!(UCSR0A & (1 << RXC0))) { }
        char c = UDR0;
        if (c >= 'a' && c <= 'z') c = c - 'a' + 'A';
        while (!(UCSR0A & (1 << UDRE0))) { }
        UDR0 = c;
    }
}`,
      solution: `#include <avr/io.h>
#include <stdint.h>

int main(void) {
    UBRR0 = 103;                                   // 16e6 / (16 · 9600) − 1 = 103
    UCSR0B = (1 << RXEN0) | (1 << TXEN0);          // anche il ricevitore va acceso
    UCSR0C = (1 << UCSZ01) | (1 << UCSZ00);
    while (1) {
        while (!(UCSR0A & (1 << RXC0))) { }
        char c = UDR0;
        if (c >= 'a' && c <= 'z') c = c - 'a' + 'A';
        while (!(UCSR0A & (1 << UDRE0))) { }
        UDR0 = c;
    }
}`,
      scenarios: [['ciao\r', 'CIAO\r'], ['Prova 123!', 'PROVA 123!']].map(([tx, want]) => ({
        name: `Il PC invia «${tx.replace('\r', '\\r')}» a 9600 baud`, ms: 16,
        setup: m => { m.uartSend(tx, 9600, 1600); },
        check: m => [[m.uartText() === want, `Eco «${want.replace('\r', '\\r')}»`, JSON.stringify(m.uartText())]],
      })),
      hints: ['Quale quarzo ha la scheda? Ricalcola UBRR0 con 16 MHz.', 'Con UBRR0 = 51 a 16 MHz la USART lavora a 19 200 baud. E poi: il flag RXC0 può mai diventare 1 se il ricevitore è spento?', 'UBRR0 = 103 e UCSR0B = (1 << RXEN0) | (1 << TXEN0).'],
      explain: 'Un baud rate sbagliato di un fattore 2 non dà silenzio ma caratteri sbagliati e errori di trama (FE0): è il sintomo da riconoscere al primo sguardo sul terminale. Il registro UBRR0 dipende da F_CPU: nei progetti veri si calcola con una macro da F_CPU, così cambiare quarzo non rompe la seriale.',
    },
    {
      id: 'p07-final', type: 'WRITE', title: 'Interprete di comandi', final: true,
      text: 'Scrivi un interprete di comandi a righe su seriale a **9600 baud 8N1**. Una riga termina con `\\r` o `\\n`; le righe vuote si ignorano (così CR+LF conta una volta). Comandi, sensibili alle maiuscole: `LED ON` (accende D13, risponde `OK`), `LED OFF` (spegne, `OK`), `STATO?` (risponde `LED=1` o `LED=0`). Qualunque altra riga non vuota risponde `ERR`. Una riga con **più di 16 caratteri** risponde `ERR` una volta e non viene eseguita. Ogni risposta termina con `\\r\\n`.',
      starter: `#include <avr/io.h>
#include <stdint.h>

static void uart_init(void) {
    UBRR0 = 103;
    UCSR0B = (1 << RXEN0) | (1 << TXEN0);
    UCSR0C = (1 << UCSZ01) | (1 << UCSZ00);
}

static char uart_getc(void) {
    while (!(UCSR0A & (1 << RXC0))) { }
    return UDR0;
}

static void uart_putc(char c) {
    while (!(UCSR0A & (1 << UDRE0))) { }
    UDR0 = c;
}

int main(void) {
    DDRB |= (1 << DDB5);
    uart_init();
    while (1) {
        char c = uart_getc();
        uart_putc(c);          // per ora fa solo l'eco
    }
}`,
      solution: `#include <avr/io.h>
#include <stdint.h>

#define MAXLEN 16

static void uart_init(void) {
    UBRR0 = 103;
    UCSR0B = (1 << RXEN0) | (1 << TXEN0);
    UCSR0C = (1 << UCSZ01) | (1 << UCSZ00);
}

static char uart_getc(void) {
    while (!(UCSR0A & (1 << RXC0))) { }
    return UDR0;
}

${uartTx}

static uint8_t streq(const char *a, const char *b) {
    while (*a && *a == *b) { a++; b++; }
    return *a == *b;
}

static void esegui(const char *cmd) {
    if (streq(cmd, "LED ON")) { PORTB |= (1 << PB5); uart_puts("OK\\r\\n"); }
    else if (streq(cmd, "LED OFF")) { PORTB &= ~(1 << PB5); uart_puts("OK\\r\\n"); }
    else if (streq(cmd, "STATO?")) uart_puts((PORTB & (1 << PB5)) ? "LED=1\\r\\n" : "LED=0\\r\\n");
    else uart_puts("ERR\\r\\n");
}

int main(void) {
    DDRB |= (1 << DDB5);
    uart_init();
    char line[MAXLEN + 1];
    uint8_t len = 0, troppo = 0;
    while (1) {
        char c = uart_getc();
        if (c == '\\r' || c == '\\n') {
            if (troppo) uart_puts("ERR\\r\\n");
            else if (len > 0) { line[len] = 0; esegui(line); }
            len = 0;
            troppo = 0;
        } else if (len < MAXLEN) line[len++] = c;
        else troppo = 1;                              // riga troppo lunga: si scarta fino al terminatore
    }
}`,
      scenarios: [
        [['LED ON\r', 'STATO?\r'], ['OK', 'LED=1'], 1],
        [['LED ON\r\n', 'led off\r\n', 'LED OFF\n', 'STATO?\n'], ['OK', 'ERR', 'OK', 'LED=0'], 0],
        [['LED ON ADESSO PER FAVORE\r', 'STATO?\r'], ['ERR', 'LED=0'], 0],
        [['\r\n\r\n', 'RESET\r', 'LED ON\r'], ['ERR', 'OK'], 1],
      ].map(([tx, want, led], i) => ({
        name: ['Accendi e chiedi lo stato', 'CR+LF, minuscole, solo LF', 'Riga troppo lunga', 'Righe vuote e comando sconosciuto'][i], ms: 140,
        setup: m => sendLines(m, tx),
        check: (m, ref, P) => {
          const got = P.uartLines(m);
          return [
            [got.join('|') === want.join('|'), 'Risposte ' + want.join(', '), got.join(', ') || '(nessuna)'],
            [m.uartText().endsWith('\r\n'), 'Ogni risposta termina con \\r\\n', JSON.stringify(m.uartText().slice(-4))],
            [m.level('D13') === led, `D13 ${led ? 'acceso' : 'spento'} alla fine`, m.level('D13')],
          ];
        },
      })),
      hints: ['Accumula i caratteri in un array finché non arriva \\r o \\n; solo allora confronta la riga con i comandi.', 'Tieni una lunghezza len e un flag «troppo lunga»: oltre 16 caratteri smetti di memorizzare ma continui a leggere fino al terminatore. Una riga con len = 0 si ignora.', 'Scrivi una streq(a, b) che confronta carattere per carattere; al terminatore: if (troppo) ERR; else if (len) { line[len] = 0; esegui(line); } e poi azzera len e troppo.'],
      explain: 'È la struttura di quasi ogni protocollo testuale: accumulo con limite, terminatore, confronto, risposta. Il limite di lunghezza non è un dettaglio: senza, una riga lunga scriverebbe oltre la fine dell\'array (buffer overflow), uno dei difetti più sfruttati nella sicurezza del software. In n01 il framing diventerà binario, con CRC e timeout.',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'usb-seriale'],
    safety: ['Il collegamento passa dal convertitore USB-seriale della scheda: nessun adattatore RS-232 sui pin D0 e D1.', 'Scollega eventuali dispositivi su D0/D1 prima di caricare il firmware.'],
    steps: ['Carica la soluzione dell\'interprete di comandi.', 'Apri un terminale seriale a 9600 baud 8N1 e prova i comandi, anche con il terminale impostato a 19 200 baud.', 'Se hai un analizzatore logico, misura la durata di un bit su D1.'],
    measure: [{ key: 'tbit', label: 'Durata di un bit misurata', unit: 'µs' }],
    compare: m => [`Atteso 1 / 9615 = 104,0 µs; misurato ${m.tbit} µs (errore ${((m.tbit / 104.0 - 1) * 100).toFixed(1)} %).`],
  },
  next: 'p08 usa la seriale per stampare i dati letti da SPI; p10 riscrive la trasmissione con interrupt e buffer circolare; n01 e n02 costruiscono sopra la UART protocolli con CRC e il bus RS-485 di Modbus RTU.',
});

/* ═══════════════════════════════ p08 — SPI e I2C ═══════════════════════════════ */
const spiCore = `static void spi_init(void) {
    DDRB |= (1 << DDB2) | (1 << DDB3) | (1 << DDB5);   // RCLK del 595 (= SS), MOSI, SCK in uscita
    SPCR = (1 << SPE) | (1 << MSTR);                    // master, modo 0, MSB per primo, f_osc/4
}

static uint8_t spi_transfer(uint8_t b) {
    SPDR = b;
    while (!(SPSR & (1 << SPIF))) { }                    // 8 colpi di clock
    return SPDR;                                         // leggere SPDR completa l'azzeramento di SPIF
}

static void latch(void) {
    PORTB |= (1 << PB2);                                 // fronte di salita su RCLK: il 595 aggiorna le uscite
    PORTB &= ~(1 << PB2);
}`;
ESE.layer({
  id: 'p08', domain: 4, title: 'SPI e introduzione a I2C', en: 'SPI and introduction to I2C',
  requires: ['p07'],
  objectives: [
    'Configurare l\'ATmega328P come master SPI con SPCR, SPSR e SPDR: velocità, ordine dei bit, modo (CPOL, CPHA).',
    'Pilotare registri a scorrimento 74HC595 (uscite) e 74HC165 (ingressi), anche in cascata.',
    'Spiegare le differenze fra SPI e I2C: fili, indirizzi, open drain, pull-up, velocità.',
    'Calcolare TWBR per una frequenza I2C e il byte d\'indirizzo per lettura e scrittura.',
  ],
  observe: {
    text: 'Il programma fa scorrere una luce sugli otto LED di un 74HC595. Nell\'analizzatore logico guarda D11 (MOSI), D13 (SCK) e D10 (latch): otto colpi di clock a 4 MHz, poi un impulso sul latch.',
    program: `#include <avr/io.h>
#include <util/delay.h>
#include <stdint.h>

int main(void) {
    DDRB |= (1 << DDB2) | (1 << DDB3) | (1 << DDB5);
    SPCR = (1 << SPE) | (1 << MSTR);
    uint8_t v = 1;
    while (1) {
        SPDR = v;
        while (!(SPSR & (1 << SPIF))) { }
        GPIOR1 = SPDR;                               // leggere SPDR completa l'azzeramento di SPIF
        PORTB |= (1 << PB2);                         // latch: le uscite del 595 cambiano adesso
        PORTB &= ~(1 << PB2);
        v = (v << 1) | (v >> 7);                     // rotazione a sinistra di un bit
        _delay_ms(100);
    }
}`,
  },
  theory: `## SPI: quattro fili e un registro a scorrimento
SPI (Serial Peripheral Interface) è un bus **sincrono**: il master genera il clock **SCK** e a ogni colpo un bit esce su **MOSI** (master out, slave in) e uno entra da **MISO** (master in, slave out). Un filo **SS/CS** (slave select, attivo basso) per ogni dispositivo dice chi è interpellato. In realtà master e slave sono due registri a scorrimento collegati ad anello: dopo 8 colpi si sono scambiati un byte. Non ci sono indirizzi, conferme né controllo d'errore: è semplice e veloce (MHz).

## SPI sull'ATmega328P
Pin fissi: SS = PB2 (D10), MOSI = PB3 (D11), MISO = PB4 (D12), SCK = PB5 (D13). Registri (capitolo «SPI – Serial Peripheral Interface»):

- **SPCR**: **SPE** accende l'SPI, **MSTR** modo master, **DORD** = 1 manda prima il bit meno significativo, **CPOL** e **CPHA** il modo, **SPR1:0** la velocità, SPIE l'interrupt.
- **SPSR**: **SPIF** (trasferimento completo), **WCOL** (scrittura durante un trasferimento), **SPI2X** (raddoppia la velocità).
- **SPDR**: scriverlo avvia il trasferimento; dopo SPIF contiene il byte ricevuto. SPIF si azzera leggendo SPSR e poi accedendo a SPDR.

Velocità: f_osc / 4, 16, 64, 128 (con SPI2X: / 2, 8, 32, 64). Da 16 MHz: da 8 MHz a 125 kHz.

**Modi**: CPOL è il livello di SCK a riposo, CPHA dice se si campiona sul primo o sul secondo fronte. Modo 0 (CPOL = 0, CPHA = 0): SCK a riposo basso, dato campionato sul fronte di salita. Il modo giusto è scritto nel datasheet dello slave; sbagliarlo sposta i dati di un bit o li rende casuali.

**La trappola di SS**: in modo master, se PB2 è un **ingresso** e viene portato basso, l'hardware commuta da solo in slave (MSTR torna a 0). Per questo PB2 si configura sempre come uscita, anche quando non serve: qui lo usiamo come latch del 595.

## 74HC595 e 74HC165
Il **74HC595** ha un registro a scorrimento (dati su SER, clock SRCLK) e un registro d'uscita copiato sul fronte di salita di **RCLK**: le uscite cambiano tutte insieme solo al latch. L'uscita seriale QH' permette la **cascata**: il primo byte trasmesso finisce nel chip più lontano. Il **74HC165** fa il contrario: un impulso basso su /PL carica gli 8 ingressi paralleli, poi il clock li fa uscire in serie, QH (l'ingresso H) per primo.

## I2C (TWI): due fili e gli indirizzi
I2C usa solo **SDA** (dati) e **SCL** (clock), condivisi da tutti i dispositivi. Le uscite sono **open drain**: i dispositivi possono solo tirare la linea a 0, l'1 lo danno i **resistori di pull-up** (valori tipici da 2,2 a 10 kΩ, secondo velocità e capacità del bus). Ogni transazione inizia con START, poi un byte con **indirizzo a 7 bit + bit R/W** (0 = scrittura, 1 = lettura), e ogni byte è seguito da un bit di **ACK** dato dal ricevitore. Velocità standard 100 kHz, fast mode 400 kHz.

Sull'ATmega328P l'I2C si chiama **TWI** (SDA = PC4/A4, SCL = PC5/A5). La frequenza di SCL è (capitolo «2-wire Serial Interface», paragrafo «Bit Rate Generator Unit»):

\`\`\`
f_SCL = f_CPU / (16 + 2 · TWBR · prescaler)
\`\`\`

con prescaler 1, 4, 16 o 64 scelto da TWPS1:0 in TWSR. Per 100 kHz a 16 MHz con prescaler 1: TWBR = (16 000 000 / 100 000 − 16) / 2 = 72.

Confronto:

- Fili: SPI 3 + uno SS per slave; I2C 2 in tutto
- Indirizzamento: SPI con i fili SS; I2C con l'indirizzo nel primo byte
- Conferma: SPI nessuna; I2C ACK a ogni byte
- Velocità tipica: SPI MHz; I2C 100–400 kHz

> Nota sull'emulatore: l'SPI è emulato solo in modo master. Il modello genera sempre i fronti del modo 0 (CPOL e CPHA non cambiano la forma d'onda), DORD invece è rispettato. I 74HC595 e 74HC165 degli esercizi sono modelli comportamentali scritti nella verifica. Il modulo **TWI (I2C) non è emulato**: in questo strato l'I2C si studia con la teoria e con esercizi di calcolo; il firmware I2C si proverà sul banco fisico.`,
  schematic: `
  ATmega328P              74HC595 (U1)            74HC595 (U2)
   PB3 MOSI (D11) ──────► SER          QH' ─────► SER
   PB5 SCK  (D13) ──────► SRCLK ─────────────────► SRCLK
   PB2 SS   (D10) ──────► RCLK ──────────────────► RCLK
                          /OE = GND, /SRCLR = 5 V
                          QA..QH → 8 LED           QA..QH → 8 LED
  I2C:  5 V ──[4,7 kΩ]──┬── SDA (A4)     5 V ──[4,7 kΩ]──┬── SCL (A5)
                        └── dispositivi (open drain) ─────┘`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «SPI – Serial Peripheral Interface», paragrafi «SS Pin Functionality» e «Data Modes»; tabella «Relationship Between SCK and the Oscillator Frequency»', what: 'registri SPCR, SPSR, SPDR; comportamento di SS in modo master; modi CPOL/CPHA; velocità' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «2-wire Serial Interface», paragrafo «Bit Rate Generator Unit»', what: 'formula di f_SCL con TWBR e prescaler' },
    { doc: 'Datasheet 74HC595 e 74HC165 (Nexperia o Texas Instruments)', ref: 'tabella funzionale e diagramma temporale', what: 'scorrimento sul fronte di salita del clock, latch su RCLK, caricamento parallelo con /PL' },
    { doc: 'NXP UM10204, I2C-bus specification and user manual', ref: 'paragrafi su START/STOP, formato dell\'indirizzo a 7 bit e ACK', what: 'protocollo I2C, modi standard (100 kHz) e fast (400 kHz)' },
  ],
  terms: { 'registro a scorrimento': 'shift register', 'selezione dello slave': 'slave select / chip select', 'fronte di salita': 'rising edge', 'in cascata': 'daisy chain', 'aggancio delle uscite': 'latch', 'uscita a collettore aperto': 'open drain', 'conferma': 'acknowledge (ACK)', 'polarità e fase del clock': 'clock polarity and phase (CPOL, CPHA)' },
  exercises: [
    {
      id: 'p08-predict', type: 'PREDICT', title: 'Un byte sul bus',
      text: 'Il programma invia 0x96 sul bus SPI. Prevedi la frequenza di SCK, la durata del trasferimento e il primo bit che compare su MOSI. Poi esegui e controlla con l\'analizzatore logico (D11 = MOSI, D13 = SCK).',
      program: `#include <avr/io.h>

int main(void) {
    DDRB |= (1 << DDB2) | (1 << DDB3) | (1 << DDB5);   // SS, MOSI, SCK in uscita
    SPCR = (1 << SPE) | (1 << MSTR) | (1 << SPR0);      // master, modo 0, MSB prima, f_osc/16
    SPDR = 0x96;
    while (!(SPSR & (1 << SPIF))) { }
    while (1) { }
}`,
      ms: 1,
      ask: [
        { label: 'Frequenza di SCK (kHz)', value: (m, P) => P.signal(m, 'B5', 0, 1).freqHz / 1000, tol: 10 },
        { label: 'Durata del trasferimento di un byte (µs)', value: (m, P) => 8 / P.signal(m, 'B5', 0, 1).freqHz * 1e6, tol: 0.5 },
        { label: 'Primo bit su MOSI al primo fronte di salita di SCK (0 o 1)', value: (m, P) => { const r = P.edges(m, 'B5', 0, 1).find(e => e.level === 1); return P.levelAt(m, 'B3', r.cycle * 1000 / m.fcpu); } },
      ],
      hints: ['SPR1:0 = 01 e SPI2X = 0: guarda la tabella del divisore.', 'f_SCK = 16 MHz / 16. Otto bit, uno per periodo di SCK.', 'Con DORD = 0 esce prima il bit 7: 0x96 = 1001 0110.'],
      explain: '1 MHz, 8 µs, primo bit 1. Con DORD = 1 il primo bit sarebbe stato il bit 0 (cioè 0): un 595 collegato riceverebbe il byte rovesciato.',
    },
    {
      id: 'p08-i2c', type: 'PREDICT', title: 'Calcoli per l\'I2C (solo teoria)',
      text: 'Il modulo TWI non è emulato: questo esercizio si risolve con le formule. Con f_CPU = 16 MHz e prescaler TWI = 1, calcola TWBR per le due velocità standard e il primo byte di una transazione con un dispositivo all\'indirizzo a 7 bit 0x48 (per esempio un sensore di temperatura).',
      ask: [
        { label: 'TWBR per f_SCL = 100 kHz', value: () => (16e6 / 100e3 - 16) / 2 },
        { label: 'TWBR per f_SCL = 400 kHz', value: () => (16e6 / 400e3 - 16) / 2 },
        { label: 'Primo byte per scrivere al dispositivo 0x48 (decimale o 0x..)', value: () => (0x48 << 1) | 0 },
        { label: 'Primo byte per leggere dal dispositivo 0x48', value: () => (0x48 << 1) | 1 },
      ],
      hints: ['Ricava TWBR dalla formula f_SCL = f_CPU / (16 + 2 · TWBR · prescaler).', 'TWBR = (f_CPU / f_SCL − 16) / 2 con prescaler 1.', 'Il byte d\'indirizzo è l\'indirizzo spostato a sinistra di un bit, con R/W nel bit 0: (0x48 << 1) | R/W.'],
      explain: 'TWBR = 72 e 12; 0x90 per scrivere e 0x91 per leggere. Confondere l\'indirizzo a 7 bit con il byte a 8 bit è l\'errore più comune con l\'I2C: alcuni datasheet riportano 0x48, altri 0x90/0x91 per lo stesso dispositivo.',
    },
    {
      id: 'p08-write', type: 'WRITE', title: 'Luce che scorre su un 74HC595',
      text: 'Un 74HC595 è collegato al bus SPI (SER su MOSI, SRCLK su SCK) con RCLK su D10 (PB2). Mostra sulle sue uscite un solo bit acceso che scorre: 0x01, 0x02, 0x04, …, 0x80, poi di nuovo 0x01, con un passo ogni 10 ms. Ogni latch deve mostrare il byte completo.',
      starter: `#include <avr/io.h>
#include <util/delay.h>
#include <stdint.h>

static void spi_init(void) {
    DDRB |= (1 << DDB2) | (1 << DDB3) | (1 << DDB5);
    SPCR = (1 << SPE);
}

static void spi_send(uint8_t b) {
    SPDR = b;
    while (!(SPSR & (1 << SPIF))) { }
}

int main(void) {
    spi_init();
    uint8_t i = 0;
    while (1) {
        spi_send(1 << i);
        i = (i + 1) & 7;
        _delay_ms(10);
    }
}`,
      solution: `#include <avr/io.h>
#include <util/delay.h>
#include <stdint.h>

${spiCore}

int main(void) {
    spi_init();
    uint8_t i = 0;
    while (1) {
        spi_transfer(1 << i);
        latch();
        i = (i + 1) & 7;
        _delay_ms(10);
    }
}`,
      scenarios: [{
        name: 'Centotrenta millisecondi', ms: 130,
        setup: m => { m.bus = shiftBus(m); },
        check: (m, ref, P) => {
          const want = [1, 2, 4, 8, 16, 32, 64, 128, 1, 2, 4, 8], got = m.bus.history.slice(0, 12);
          return [
            ...spiChecks(m, P),
            [got.length === 12 && got.every((g, i) => g === want[i]), 'Uscite del 595: 0x01, 0x02, … 0x80, 0x01, …', got.map(hex2).join(' ') || '(nessun latch)'],
          ];
        },
      }],
      hints: ['Il trasferimento parte solo se l\'SPI è in modo master: controlla i bit di SPCR.', 'Dopo il byte serve un impulso sul latch (RCLK = PB2): fronte di salita, poi di nuovo basso. Senza latch le uscite non cambiano.', 'SPCR = (1<<SPE)|(1<<MSTR); dopo l\'attesa di SPIF leggi SPDR; poi PORTB |= (1<<PB2); PORTB &= ~(1<<PB2);'],
      explain: 'Il 595 trasforma tre fili in otto uscite, e in cascata in sedici, ventiquattro… Il latch separato è importante: durante lo scorrimento le uscite restano ferme, quindi nessun LED (o relè) vede i valori intermedi.',
    },
    {
      id: 'p08-debug', type: 'DEBUG', title: 'Due 595 in cascata mostrano numeri sbagliati',
      text: 'Due 74HC595 in cascata formano 16 uscite: U2 (il più lontano) deve mostrare il byte alto. Il programma deve mostrare in sequenza 0x00FF, 0xA5C3, 0x1234, e ogni latch deve presentare un valore completo a 16 bit. Sulle uscite invece compaiono valori scambiati e valori intermedi. Correggi.',
      starter: `#include <avr/io.h>
#include <util/delay.h>
#include <stdint.h>

${spiCore}

static const uint16_t valori[3] = { 0x00FF, 0xA5C3, 0x1234 };

static void hc595_write16(uint16_t v) {
    spi_transfer(v & 0xFF);
    latch();
    spi_transfer(v >> 8);
    latch();
}

int main(void) {
    spi_init();
    for (uint8_t i = 0; i < 3; i++) {
        hc595_write16(valori[i]);
        _delay_ms(5);
    }
    while (1) { }
}`,
      solution: `#include <avr/io.h>
#include <util/delay.h>
#include <stdint.h>

${spiCore}

static const uint16_t valori[3] = { 0x00FF, 0xA5C3, 0x1234 };

static void hc595_write16(uint16_t v) {
    spi_transfer(v >> 8);          // il primo byte trasmesso finisce nel chip più lontano (U2)
    spi_transfer(v & 0xFF);
    latch();                       // un solo latch, dopo tutti i 16 bit
}

int main(void) {
    spi_init();
    for (uint8_t i = 0; i < 3; i++) {
        hc595_write16(valori[i]);
        _delay_ms(5);
    }
    while (1) { }
}`,
      scenarios: [{
        name: 'Tre valori', ms: 20,
        setup: m => { m.bus = shiftBus(m, { chips: 2 }); },
        check: (m, ref, P) => {
          const got = m.bus.history, want = [0x00FF, 0xA5C3, 0x1234];
          return [...spiChecks(m, P), [got.length === 3 && got.every((g, i) => g === want[i]), 'Latch: 0x00FF, 0xA5C3, 0x1234 e nient\'altro', got.map(hex4).join(' ') || '(nessun latch)']];
        },
      }],
      hints: ['Disegna i due registri come un unico registro da 16 bit: dove finisce il primo byte dopo che ne sono entrati due?', 'Il primo byte trasmesso viene spinto in U2 dal secondo. E ogni impulso su RCLK copia sulle uscite quello che c\'è in quel momento nei registri.', 'Trasmetti prima v >> 8, poi v & 0xFF, e fai un solo latch alla fine.'],
      explain: 'In una catena di registri a scorrimento i dati si spingono come in un tubo: il primo entrato è il più lontano. Il latch a metà mostrava per un istante metà del valore vecchio e metà del nuovo: con dei relè sarebbe un comando spurio.',
    },
    {
      id: 'p08-final', type: 'INTEGRATE', title: 'Ingressi da 74HC165, uscite su 74HC595, eventi su seriale', final: true,
      text: 'Sullo stesso bus SPI ci sono un 74HC165 (8 ingressi; /PL su D9 = PB1, QH su MISO) e un 74HC595 (8 uscite; RCLK su D10 = PB2). Ogni 5 ms circa: carica gli ingressi del 165 con un impulso basso su /PL, leggili via SPI, copiali sulle uscite del 595. Quando il valore letto cambia (e all\'avvio) stampa sulla seriale, a 9600 baud 8N1, la riga `IN=0xHH` con due cifre esadecimali maiuscole e `\\r\\n`.',
      starter: `#include <avr/io.h>
#include <util/delay.h>
#include <stdint.h>

static void spi_init(void) {
    DDRB |= (1 << DDB2) | (1 << DDB3) | (1 << DDB5);
    SPCR = (1 << SPE) | (1 << MSTR);
}

static uint8_t spi_transfer(uint8_t b) {
    SPDR = b;
    while (!(SPSR & (1 << SPIF))) { }
    return SPDR;
}

int main(void) {
    spi_init();
    while (1) {
        uint8_t in = spi_transfer(0);       // legge il 165... o no?
        spi_transfer(in);
        _delay_ms(5);
    }
}`,
      solution: `#include <avr/io.h>
#include <util/delay.h>
#include <stdint.h>

static void uart_init(void) {
    UBRR0 = 103;
    UCSR0B = (1 << TXEN0);
    UCSR0C = (1 << UCSZ01) | (1 << UCSZ00);
}

${uartTx}

static void uart_hex(uint8_t v) {
    const char *h = "0123456789ABCDEF";
    uart_putc(h[v >> 4]);
    uart_putc(h[v & 0x0F]);
}

static void spi_init(void) {
    DDRB |= (1 << DDB1) | (1 << DDB2) | (1 << DDB3) | (1 << DDB5);   // /PL, RCLK, MOSI, SCK
    PORTB |= (1 << PB1);                                              // /PL a riposo alto
    SPCR = (1 << SPE) | (1 << MSTR) | (1 << SPR0);                    // modo 0, f_osc/16
}

static uint8_t spi_transfer(uint8_t b) {
    SPDR = b;
    while (!(SPSR & (1 << SPIF))) { }
    return SPDR;
}

static uint8_t hc165_read(void) {
    PORTB &= ~(1 << PB1);           // impulso basso su /PL: carica gli 8 ingressi
    PORTB |= (1 << PB1);
    return spi_transfer(0x00);      // anche il 595 riceve questo byte, ma senza latch non lo mostra
}

static void hc595_write(uint8_t v) {
    spi_transfer(v);
    PORTB |= (1 << PB2);
    PORTB &= ~(1 << PB2);
}

int main(void) {
    uart_init();
    spi_init();
    uint16_t prec = 0x100;          // valore impossibile: forza la prima stampa
    while (1) {
        uint8_t in = hc165_read();
        hc595_write(in);
        if (in != prec) {
            uart_puts("IN=0x");
            uart_hex(in);
            uart_puts("\\r\\n");
            prec = in;
        }
        _delay_ms(5);
    }
}`,
      scenarios: [
        [[0x5A, 0x5B, 0xFF, 0x00], 40],
        [[0x81, 0x7E, 0x81], 30],
      ].map(([seq, step], k) => ({
        name: `Ingressi ${seq.map(hex2).join(' → ')}`, ms: step * seq.length,
        setup: m => { m.bus = shiftBus(m, { in165: seq[0] }); seq.forEach((v, i) => { if (i) m.atMs(step * i, () => { m.bus.in165 = v; }); }); },
        check: (m, ref, P) => {
          const lines = P.uartLines(m), want = seq.map(v => 'IN=' + hex2(v));
          const outs = seq.map((v, i) => m.bus.outAt(step * (i + 1) - 4));
          return [
            [(m.reg('DDRB') & 0x2E) === 0x2E, 'PB1 (/PL), PB2 (RCLK), PB3, PB5 in uscita', '0x' + m.reg('DDRB').toString(16)],
            [outs.every((o, i) => o === seq[i]), 'Le uscite del 595 seguono gli ingressi del 165', outs.map(o => o === null ? '—' : hex2(o)).join(' ')],
            [lines.join('|') === want.join('|'), 'Righe seriali: ' + want.join(', '), lines.join(', ') || '(nessuna)'],
          ];
          void k;
        },
      })),
      hints: ['Il 165 non sa quando leggere gli ingressi: glielo dice l\'impulso basso su /PL. Senza, il registro resta con il contenuto vecchio.', 'Sequenza: /PL basso e alto, spi_transfer(0) restituisce gli ingressi; spi_transfer(valore) e impulso su RCLK per il 595. Il byte fittizio della lettura entra anche nel 595, ma conta solo quello presente al latch.', 'Tieni il valore precedente in una variabile a 16 bit inizializzata a 0x100, così il primo confronto è sempre «diverso»; per l\'esadecimale usa la stringa "0123456789ABCDEF" indicizzata con v >> 4 e v & 15.'],
      explain: 'Un bus condiviso funziona perché ogni dispositivo ha il proprio segnale di controllo (/PL, RCLK, oppure i chip select). È anche un primo esempio di **I/O remoto** come nei moduli dei PLC: ingressi campionati a cadenza fissa, uscite aggiornate in blocco, eventi trasmessi solo quando qualcosa cambia.',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'shift-register', 'led', 'resistori', 'breadboard'],
    safety: ['Ogni LED del 595 con il suo resistore da 330 Ω o più: il 74HC595 ha anche un limite di corrente complessivo sui pin di alimentazione (vedi il suo datasheet).', 'Condensatore da 100 nF fra VCC e GND vicino al 595.'],
    steps: ['Collega il 595: SER a D11, SRCLK a D13, RCLK a D10, /OE a GND, /SRCLR a 5 V, otto LED con resistore sulle uscite.', 'Carica la soluzione di p08-write e verifica la luce che scorre.', 'Cambia SPCR aggiungendo DORD e osserva il verso.'],
    measure: [{ key: 'verso', label: 'Con DORD = 1 la luce scorre al contrario? (1 = sì, 0 = no)', unit: '' }],
    compare: m => [m.verso == 1 ? 'Corretto: con DORD = 1 il 595 riceve i bit in ordine inverso, quindi 0x01 diventa 0x80.' : 'Atteso un verso invertito: controlla di aver modificato SPCR e ricaricato il firmware.'],
  },
  next: 'p10 trasforma queste funzioni in un driver con interfaccia ed errori; n01 riprende framing e controllo d\'errore che SPI non ha; i sensori digitali I2C/SPI compariranno nei progetti sul banco fisico.',
});

/* ═══════════════════════════════ p09 — Watchdog ed EEPROM ═══════════════════════════════ */
ESE.layer({
  id: 'p09', domain: 4, title: 'Watchdog ed EEPROM', en: 'Watchdog and EEPROM',
  requires: ['p04'],
  objectives: [
    'Abilitare il watchdog con la sequenza temporizzata (wdt_enable) e servirlo nel punto giusto del programma.',
    'Leggere la causa del reset in MCUSR e reagire diversamente a power-on, reset esterno, brown-out, watchdog.',
    'Leggere e scrivere la EEPROM con la sequenza EEMPE/EEPE, senza consumare cicli di scrittura inutili.',
    'Progettare un recupero da blocco del firmware con passaggio a uno stato sicuro.',
  ],
  observe: {
    text: 'Il programma scrive in GPIOR0 (canale di debug) la causa di ogni reset e non serve mai il watchdog. Esegui per 300 ms: nella cronologia compaiono un reset all\'accensione (MCUSR = 1, PORF) e poi un reset del watchdog ogni 64 ms circa (MCUSR = 8, WDRF).',
    program: `#include <avr/io.h>
#include <avr/wdt.h>

int main(void) {
    GPIOR0 = MCUSR;                 // causa del reset nel canale di debug
    MCUSR = 0;
    wdt_enable(WDTO_60MS);
    while (1) { }                   // manca wdt_reset(): il watchdog scade
}`,
  },
  theory: `## Il cane da guardia
Il watchdog timer (WDT) è un contatore con un **oscillatore proprio da 128 kHz**, indipendente dal quarzo. Se il firmware non lo azzera (istruzione \`wdr\`, in C \`wdt_reset()\`) entro il tempo impostato, il chip si resetta. Serve a uscire da blocchi che nessun test ha previsto: un ciclo che aspetta un segnale che non arriva, uno stack corrotto, un disturbo elettrico che ha fatto saltare il program counter.

Tempi (capitolo «System Control and Reset», tabella «Watchdog Timer Prescale Select»): da 2K cicli dell'oscillatore (circa 16 ms) a 1024K cicli (circa 8 s), scelti con i bit WDP3:0 di **WDTCSR**. Gli altri bit: **WDE** (reset), **WDIE** (interrupt: con entrambi, il primo timeout dà un interrupt e il secondo il reset), **WDCE** (abilitazione delle modifiche), **WDIF** (flag).

## La sequenza temporizzata
Per evitare che un programma impazzito spenga il watchdog, per cambiare WDE o il prescaler serve una sequenza: scrivere **WDCE e WDE insieme**, poi **entro 4 cicli** il valore definitivo, con gli interrupt disabilitati. \`wdt_enable(WDTO_250MS)\` di avr-libc fa esattamente questo; \`wdt_disable()\` lo spegne.

## Chi mi ha resettato?
**MCUSR** conserva la causa dell'ultimo reset: **PORF** (accensione), **EXTRF** (pin RESET), **BORF** (brown-out: VCC scesa sotto la soglia), **WDRF** (watchdog). I flag si azzerano scrivendo 0. Una trappola classica, scritta nel datasheet: **dopo un reset del watchdog WDE resta forzato a 1 finché WDRF è 1**. Se il firmware non azzera MCUSR all'inizio, il watchdog riparte con il tempo minimo (16 ms) e il chip entra in un ciclo di reset continui. La regola: leggere MCUSR, salvarlo, azzerarlo, poi configurare il watchdog.

## Dove servire il watchdog
\`wdt_reset()\` va messo in **un solo punto** del ciclo principale, dopo che il lavoro è stato fatto, non dentro un interrupt di timer (che continuerebbe a girare anche con il ciclo principale bloccato) né sparso ovunque. Il watchdog dice «il programma completa ancora il suo ciclo», non «il programma fa la cosa giusta»: i watchdog di sicurezza veri (x01) controllano anche la sequenza e la finestra temporale.

## EEPROM
L'ATmega328P ha **1 KB di EEPROM**: memoria non volatile scrivibile byte per byte dal programma, per tarature, contatori, configurazioni. Il datasheet garantisce almeno **100 000 cicli di scrittura/cancellazione** per cella e una scrittura dura circa **3,3 ms** (tabella «EEPROM Programming Time»).

Registri: **EEAR** (indirizzo), **EEDR** (dato), **EECR** con **EERE** (lettura), **EEMPE** e **EEPE** (scrittura), EEPM1:0 (modo), EERIE (interrupt).

\`\`\`
lettura:   attendi EEPE = 0; EEAR = indirizzo; EECR |= EERE; dato = EEDR
scrittura: attendi EEPE = 0; EEAR = indirizzo; EEDR = dato;
           EECR |= EEMPE;  EECR |= EEPE;    // EEPE entro 4 cicli da EEMPE, a interrupt disabilitati
\`\`\`

Anche qui una sequenza temporizzata protegge da scritture accidentali. Buone pratiche: **scrivere solo se il valore cambia** (una lettura non consuma la cella), distribuire le scritture frequenti su più celle (wear leveling), proteggersi dal brown-out durante la scrittura (il BOD tiene il chip in reset se VCC scende), validare i dati letti con un valore «vergine» (una EEPROM cancellata contiene 0xFF) o un CRC (f04).

> Nota sull'emulatore: watchdog, MCUSR ed EEPROM sono emulati con le sequenze temporizzate e il WDE forzato da WDRF. L'oscillatore del watchdog è ideale (sul chip vero varia con tensione e temperatura) e la scrittura in EEPROM dura 3,4 ms. La EEPROM dell'emulatore sopravvive ai reset ma, come il chip vero, non alla cancellazione del chip.`,
  schematic: `
              ┌──────────── ATmega328P ────────────┐
   128 kHz ──►│ WDT ── timeout ──► reset (WDRF)    │
   osc. WDT   │  ▲ wdt_reset() nel ciclo principale │
              │ MCUSR: PORF EXTRF BORF WDRF        │
              │ EEPROM 1 KB ◄─ EEAR, EEDR, EECR    │
              └────────────────────────────────────┘
   PB5 (D13) ── LED battito     PB4 (D12) ── LED guasto     PD2 (D2) ◄── sensore «pronto»`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «System Control and Reset», paragrafi «Watchdog Timer» e «Timed Sequences for Changing the Configuration of the Watchdog Timer»; tabella «Watchdog Timer Prescale Select»', what: 'tempi del watchdog, sequenza con WDCE, WDE forzato da WDRF' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «System Control and Reset», registro «MCUSR – MCU Status Register»', what: 'flag PORF, EXTRF, BORF, WDRF' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «AVR Memories», paragrafo «EEPROM Data Memory» e tabella «EEPROM Programming Time»', what: 'dimensione, sequenza EEMPE/EEPE, tempo di scrittura, durata garantita' },
  ],
  terms: { 'cane da guardia': 'watchdog timer', 'causa del reset': 'reset cause', 'sequenza temporizzata': 'timed sequence', 'sotto-tensione': 'brown-out', 'memoria non volatile': 'non-volatile memory', 'cicli di scrittura': 'write/erase endurance', 'distribuzione dell\'usura': 'wear leveling', 'stato sicuro': 'safe state' },
  exercises: [
    {
      id: 'p09-datasheet', type: 'DATASHEET', title: 'Numeri del watchdog e della EEPROM',
      text: 'Cerca nel datasheet i valori richiesti (capitoli «System Control and Reset» e «AVR Memories»).',
      ask: [
        { label: 'Timeout tipico del watchdog con WDP3:0 = 0110 (ms)', value: () => 1000 },
        { label: 'Dimensione della EEPROM dell\'ATmega328P (byte)', value: () => 1024 },
        { label: 'Cicli di scrittura/cancellazione garantiti della EEPROM', value: () => 100000 },
        { label: 'Tempo tipico di scrittura di un byte in EEPROM (ms)', value: () => 3.3, tol: 0.05 },
      ],
      hints: ['Il timeout è nella tabella «Watchdog Timer Prescale Select» (128K cicli dell\'oscillatore).', 'Dimensione e durata sono nelle prime pagine («Features») e nel paragrafo «EEPROM Data Memory»; il tempo di scrittura nella tabella «EEPROM Programming Time».'],
      explain: '1 s, 1024 byte, 100 000 cicli, 3,3 ms. Un contatore salvato in EEPROM ogni secondo consumerebbe una cella in poco più di un giorno: per questo si scrive solo quando serve e si distribuisce l\'usura.',
    },
    {
      id: 'p09-predict', type: 'PREDICT', title: 'Quante volte riparte',
      text: 'Questo programma non serve mai il watchdog. Prevedi cosa succede nei primi 220 ms, poi esegui e guarda la cronologia dei reset e il canale di debug (GPIOR0).',
      program: `#include <avr/io.h>
#include <avr/wdt.h>

int main(void) {
    GPIOR0 = MCUSR;
    MCUSR = 0;
    wdt_enable(WDTO_60MS);
    DDRB |= (1 << DDB5);
    while (1) {
        PORTB |= (1 << PB5);
    }
}`,
      ms: 220,
      ask: [
        { label: 'Numero di reset del watchdog in 220 ms', value: m => m.resets.filter(r => r.cause === 'watchdog').length },
        { label: 'Istante del primo reset (ms)', value: m => m.resets[0].cycle * 1000 / m.fcpu, tol: 2 },
        { label: 'Primo valore scritto in GPIOR0', value: m => m.debugOut[0] },
        { label: 'Secondo valore scritto in GPIOR0', value: m => m.debugOut[1] },
      ],
      hints: ['WDTO_60MS corrisponde a 8K cicli dell\'oscillatore da 128 kHz.', '8192 / 128 000 = 64 ms. In 220 ms quanti multipli di 64 ci stanno?', 'MCUSR vale 1 (PORF) all\'accensione e 8 (WDRF) dopo un reset del watchdog, perché il programma lo azzera ogni volta.'],
      explain: 'Tre reset, il primo a 64 ms; GPIOR0 riceve 1 e poi 8. Il nome WDTO_60MS è arrotondato: i tempi veri sono potenze di due dei cicli dell\'oscillatore, e sul chip vero variano con tensione e temperatura.',
    },
    {
      id: 'p09-debug', type: 'DEBUG', title: 'Il contatore di accensioni che non conta',
      text: 'Il firmware conta le accensioni in EEPROM (indirizzi 0 e 1, uint16_t little endian; una EEPROM vergine contiene 0xFFFF, da trattare come 0) e mostra i 4 bit bassi su D8–D11. Il conteggio però non sopravvive al reset. Inoltre il firmware deve scrivere un byte **solo se cambia**. Correggi.',
      starter: `#include <avr/io.h>
#include <stdint.h>

static uint8_t eeprom_read(uint16_t a) {
    while (EECR & (1 << EEPE)) { }
    EEAR = a;
    EECR |= (1 << EERE);
    return EEDR;
}

static void eeprom_write(uint16_t a, uint8_t v) {
    while (EECR & (1 << EEPE)) { }
    EEAR = a;
    EEDR = v;
    EECR |= (1 << EEPE);
}

int main(void) {
    DDRB |= 0x0F;
    uint16_t n = eeprom_read(0) | ((uint16_t)eeprom_read(1) << 8);
    if (n == 0xFFFF) n = 0;
    n++;
    eeprom_write(0, n & 0xFF);
    eeprom_write(1, n >> 8);
    PORTB = (PORTB & 0xF0) | (n & 0x0F);
    while (1) { }
}`,
      solution: `#include <avr/io.h>
#include <stdint.h>

static uint8_t eeprom_read(uint16_t a) {
    while (EECR & (1 << EEPE)) { }
    EEAR = a;
    EECR |= (1 << EERE);
    return EEDR;
}

static void eeprom_update(uint16_t a, uint8_t v) {
    if (eeprom_read(a) == v) return;            // una lettura non consuma la cella
    while (EECR & (1 << EEPE)) { }
    EEAR = a;
    EEDR = v;
    EECR |= (1 << EEMPE);                       // sequenza temporizzata: EEPE entro 4 cicli
    EECR |= (1 << EEPE);
}

int main(void) {
    DDRB |= 0x0F;
    uint16_t n = eeprom_read(0) | ((uint16_t)eeprom_read(1) << 8);
    if (n == 0xFFFF) n = 0;                     // EEPROM vergine
    n++;
    eeprom_update(0, n & 0xFF);
    eeprom_update(1, n >> 8);
    PORTB = (PORTB & 0xF0) | (n & 0x0F);
    while (1) { }
}`,
      scenarios: [
        { name: 'EEPROM vergine', pre: null, resets: [], want: 1, ms: 20 },
        { name: 'Da 41, con due reset esterni', pre: 41, resets: [30, 60], want: 44, ms: 90 },
        { name: 'Riporto sul byte alto: da 255', pre: 255, resets: [], want: 256, ms: 20 },
      ].map(s => ({
        name: s.name, ms: s.ms,
        setup: m => { if (s.pre !== null) { m.eeprom.mem[0] = s.pre & 0xFF; m.eeprom.mem[1] = s.pre >> 8; } for (const t of s.resets) m.atMs(t, x => x.resetFrom('external')); },
        check: (m, ref) => {
          const got = m.eeprom.mem[0] | (m.eeprom.mem[1] << 8);
          return [
            [got === s.want, `EEPROM[0..1] = ${s.want} dopo ${s.resets.length + 1} accensioni`, got],
            [(m.reg('PORTB') & 0x0F) === (s.want & 0x0F), `LED = ${(s.want & 0x0F).toString(2).padStart(4, '0')}`, (m.reg('PORTB') & 0x0F).toString(2).padStart(4, '0')],
            [m.eeprom.writes <= ref.eeprom.writes, `Scritture solo dei byte che cambiano (al massimo ${ref.eeprom.writes})`, m.eeprom.writes],
          ];
        },
      })),
      hints: ['Guarda nel datasheet la sequenza di scrittura: quale bit va messo a 1 prima di EEPE?', 'Senza EEMPE a 1 nei 4 cicli precedenti, scrivere EEPE non fa nulla. E per «solo se cambia» basta leggere la cella prima di scriverla.', 'EECR |= (1 << EEMPE); EECR |= (1 << EEPE); e all\'inizio della funzione: if (eeprom_read(a) == v) return;'],
      explain: 'La sequenza EEMPE → EEPE impedisce che un salto impazzito scriva la EEPROM per caso. Le due istruzioni devono essere consecutive: un interrupt fra le due farebbe scadere i 4 cicli (qui non ci sono interrupt attivi; in un programma con sei() si racchiude la sequenza fra cli() e il ripristino di SREG). Scrivere solo i byte che cambiano dimezza l\'usura del contatore.',
    },
    {
      id: 'p09-fault', type: 'FAULT', title: 'Il firmware si blocca: il watchdog deve salvarlo', final: true,
      text: 'Il firmware aspetta che il sensore su D2 sia «pronto» (alto), poi inverte il LED di battito su D13 ed attende 50 ms. Se il sensore si guasta (D2 resta basso), il programma resta bloccato per sempre. Aggiungi un watchdog che rilevi il blocco **entro 200 ms**. Dopo un reset del **watchdog** (e solo in quel caso) il firmware entra in **modo sicuro**: LED di guasto su D12 (PB4) acceso, nessuna attesa del sensore, D13 invertito ogni 100 ms, watchdog sempre servito. Dopo un reset all\'accensione o dal pulsante RESET funziona normalmente.',
      starter: `#include <avr/io.h>
#include <util/delay.h>
#include <stdint.h>

int main(void) {
    DDRB |= (1 << DDB4) | (1 << DDB5);
    while (1) {
        while (!(PIND & (1 << PIND2))) { }   // attende il sensore: se si guasta, resta qui
        PINB = (1 << PINB5);
        _delay_ms(50);
    }
}`,
      solution: `#include <avr/io.h>
#include <avr/wdt.h>
#include <util/delay.h>
#include <stdint.h>

int main(void) {
    uint8_t causa = MCUSR;
    MCUSR = 0;                                   // subito: con WDRF a 1 il watchdog non si può configurare
    wdt_enable(WDTO_120MS);
    DDRB |= (1 << DDB4) | (1 << DDB5);
    if (causa & (1 << WDRF)) {
        PORTB |= (1 << PB4);                     // modo sicuro: guasto segnalato, niente attesa del sensore
        while (1) {
            PINB = (1 << PINB5);
            _delay_ms(100);
            wdt_reset();
        }
    }
    while (1) {
        while (!(PIND & (1 << PIND2))) { }       // se il sensore si guasta, il watchdog scade
        PINB = (1 << PINB5);
        _delay_ms(50);
        wdt_reset();                             // un solo punto, a ciclo completato
    }
}`,
      scenarios: [
        {
          name: 'Sensore sano', ms: 600, setup: m => m.drive('D2', 1),
          check: (m, ref, P) => { const s = P.signal(m, 'D13', 50, 600); return [[m.resets.length === 0, 'Nessun reset', m.resets.length], [s.freqHz !== null && Math.abs(s.freqHz - 10) < 0.3, 'Battito a 10 Hz (inversione ogni 50 ms)', fmtF(s, P)], [m.level('D12') === 0, 'LED di guasto spento', m.level('D12')]]; },
        },
        {
          name: 'Sensore bloccato da 300 ms', ms: 900, setup: m => { m.drive('D2', 1); m.atMs(300, x => x.drive('D2', 0)); },
          check: (m, ref, P) => {
            const r = m.resets[0], t = r ? r.cycle * 1000 / m.fcpu : null, s = t ? P.signal(m, 'D13', t + 20, 900) : { freqHz: null };
            return [
              [m.resets.length === 1 && r.cause === 'watchdog', 'Un solo reset, causato dal watchdog', m.resets.map(x => x.cause).join(', ') || 'nessun reset'],
              [t !== null && t > 300 && t <= 500, 'Blocco rilevato entro 200 ms', t === null ? '—' : P.fmt(t, 1) + ' ms'],
              [m.level('D12') === 1, 'Modo sicuro: LED di guasto acceso', m.level('D12')],
              [s.freqHz !== null && Math.abs(s.freqHz - 5) < 0.25, 'Modo sicuro: D13 invertito ogni 100 ms (5 Hz)', fmtF(s, P)],
            ];
          },
        },
        {
          name: 'Reset esterno con sensore sano', ms: 600, setup: m => { m.drive('D2', 1); m.atMs(300, x => x.resetFrom('external')); },
          check: (m, ref, P) => { const s = P.signal(m, 'D13', 350, 600); return [[m.resets.length === 1 && m.resets[0].cause === 'external', 'Un reset esterno', m.resets.map(x => x.cause).join(', ')], [m.level('D12') === 0, 'Nessun modo sicuro dopo un reset esterno', m.level('D12')], [s.freqHz !== null && Math.abs(s.freqHz - 10) < 0.3, 'Battito normale a 10 Hz', fmtF(s, P)]]; },
        },
      ],
      hints: ['Il watchdog va abilitato all\'avvio e servito con wdt_reset() una volta per ciclo, dopo il lavoro. Con quale WDTO_ il blocco è rilevato entro 200 ms, senza scattare durante i 50 ms normali?', 'All\'avvio leggi MCUSR in una variabile e azzeralo subito; se contiene WDRF passa al modo sicuro, un ciclo separato che non legge il sensore.', 'uint8_t causa = MCUSR; MCUSR = 0; wdt_enable(WDTO_120MS); … if (causa & (1 << WDRF)) { PORTB |= (1 << PB4); while (1) { PINB = (1 << PINB5); _delay_ms(100); wdt_reset(); } }'],
      explain: 'Il watchdog trasforma un blocco silenzioso in un evento diagnosticabile: grazie a MCUSR il firmware sa che è ripartito per un guasto e sceglie lo stato sicuro invece di ripetere all\'infinito lo stesso blocco. È il primo mattone della gestione dei guasti (f04) e dei watchdog di sicurezza (x01).',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'led', 'resistori', 'pulsanti', 'breadboard'],
    safety: ['Un ciclo di reset continui non danneggia la scheda, ma può rendere difficile il caricamento del firmware: in quel caso tieni premuto RESET e rilascialo all\'inizio del caricamento.'],
    steps: ['Carica la soluzione di p09-fault con un pulsante fra D2 e 5 V e un resistore da 10 kΩ fra D2 e GND.', 'Tieni premuto il pulsante (sensore sano), poi rilascialo: osserva il passaggio al modo sicuro.', 'Premi RESET sulla scheda e verifica che il funzionamento normale riprenda.'],
    measure: [{ key: 'tr', label: 'Tempo fra il rilascio e l\'accensione del LED di guasto, stimato', unit: 'ms' }],
    compare: m => [`Atteso circa 128 ms (WDTO_120MS) più il tempo di avvio; stimato ${m.tr} ms. L\'oscillatore del watchdog sul chip vero ha una tolleranza ampia: i tempi del watchdog non vanno usati come base dei tempi.`],
  },
  next: 'f04 salva configurazione e diagnostica in EEPROM con CRC; x01 progetta watchdog di sicurezza, stati sicuri e timeout di comunicazione; x02 studia brown-out e recupero dai reset.',
});

/* ═══════════════════════════════ p10 — Scrivere un driver ═══════════════════════════════ */
ESE.layer({
  id: 'p10', domain: 4, title: 'Scrivere un driver: interfaccia, stato, errori', en: 'Writing a driver: interface, state, errors',
  requires: ['p07', 'c05'],
  objectives: [
    'Separare l\'interfaccia di un driver (funzioni, tipi, codici d\'errore) dalla sua implementazione.',
    'Implementare un buffer circolare condiviso fra una ISR e il programma principale, con indici volatile.',
    'Scrivere un driver non bloccante: la CPU resta libera mentre la periferica lavora.',
    'Definire e restituire codici d\'errore invece di bloccarsi o perdere dati in silenzio.',
  ],
  observe: {
    text: 'Questo programma invia un messaggio con un buffer circolare e l\'interrupt UDRE: nella timeline guarda le brevi esecuzioni di USART_UDRE, una per carattere, mentre il ciclo principale continua a far lampeggiare D13. Confrontalo con la trasmissione per polling di p07, che bloccava tutto.',
    program: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <util/delay.h>
#include <stdint.h>

static const char msg[] = "trasmissione a interrupt\\r\\n";
static volatile uint8_t idx;

ISR(USART_UDRE_vect) {
    if (msg[idx]) UDR0 = msg[idx++];
    else UCSR0B &= ~(1 << UDRIE0);        // finito: spegni l'interrupt
}

int main(void) {
    DDRB |= (1 << DDB5);
    UBRR0 = 103;
    UCSR0B = (1 << TXEN0) | (1 << UDRIE0);
    UCSR0C = (1 << UCSZ01) | (1 << UCSZ00);
    sei();
    while (1) {
        PINB = (1 << PINB5);
        _delay_ms(1);
    }
}`,
  },
  theory: `## Che cos'è un driver
Un driver è il codice che sa parlare con **una** periferica e offre al resto del firmware un'**interfaccia** stabile: poche funzioni, tipi chiari, codici d'errore. Chi lo usa non tocca i registri; chi lo scrive può cambiarne l'implementazione (polling, interrupt, DMA su altri chip) senza rompere l'applicazione. In C l'interfaccia è un file header:

\`\`\`
/* uart.h */
typedef enum { UART_OK = 0, UART_ERR_FULL = -1, UART_ERR_ARG = -2 } uart_err_t;
void    uart_init(void);
int8_t  uart_write(const char *s);   /* non bloccante: copia nel buffer o rifiuta */
uint8_t uart_free(void);             /* byte liberi nel buffer */
\`\`\`

e lo **stato** è privato nel file .c (variabili \`static\`, spesso raccolte in una struct): nessun altro modulo può modificarlo.

## Le scelte di progetto da scrivere
- **Bloccante o no?** Una funzione bloccante è semplice ma ferma la CPU (p07). Una non bloccante restituisce subito: o il lavoro è accettato, o c'è un codice d'errore.
- **Cosa succede quando il buffer è pieno?** Bloccare, scartare il dato nuovo, sovrascrivere il vecchio, o rifiutare l'intero messaggio. Ogni scelta è legittima, ma va **documentata** e resa visibile con un codice d'errore o un contatore. Perdere dati in silenzio no.
- **Chi possiede cosa?** Quali variabili scrive la ISR e quali il programma principale.
- **Precondizioni**: puntatori nulli, lunghezze zero, chiamate prima di init.

## Il buffer circolare
Un array di N byte con due indici: **head** (dove scrive il produttore) e **tail** (dove legge il consumatore). Avanzano modulo N; con N potenza di due il modulo è un AND: \`(i + 1) & (N − 1)\`. Vuoto quando head == tail; pieno quando il prossimo head raggiungerebbe tail: con la convenzione «uno slot sempre vuoto» la capacità è **N − 1** e non serve un contatore condiviso.

Il punto delicato è la condivisione con l'interrupt: ogni indice deve essere **scritto da una sola parte** (head dal produttore, tail dal consumatore) e dichiarato \`volatile\`, perché il compilatore non tenga in un registro una copia che l'altra parte non vede. Con indici a 8 bit lettura e scrittura sono atomiche sull'AVR; con indici a 16 bit servirebbe una sezione critica (r03).

## Trasmissione guidata dall'interrupt UDRE
L'interrupt **USART_UDRE** scatta finché il registro dati è vuoto e UDRIE0 = 1. Il driver:
- \`uart_write\` copia i byte nel buffer, aggiorna head, **accende UDRIE0**;
- la ISR prende un byte da tail e lo scrive in UDR0; se il buffer è vuoto **spegne UDRIE0**, altrimenti l'interrupt scatterebbe all'infinito e ruberebbe quasi tutta la CPU.

Il ricevitore è simmetrico: la ISR **USART_RX** legge UDR0 e lo mette nel buffer; attenzione, l'interrupt RX resta attivo **finché UDR0 non viene letto**, anche quando il buffer è pieno.

## Codici d'errore
Valori negativi per gli errori, 0 per il successo, è una convenzione diffusa (per esempio nel kernel Linux, che restituisce -EINVAL, -ENOMEM…, e in molti HAL). Un'alternativa è un enum di stato con il valore restituito in un parametro. Ciò che conta: ogni funzione che può fallire lo dice, e il chiamante controlla.

> Nota sull'emulatore: gli interrupt USART sono emulati con le stesse condizioni di livello del chip (UDRE resta attivo finché UDR0 è vuoto e UDRIE0 = 1; RX finché UDR0 non è letto), quindi gli errori di progetto di un driver si vedono come sul chip vero: CPU rubata, byte persi, programma bloccato.`,
  schematic: `
        applicazione                 driver UART (stato privato)              hardware
   uart_write("ciao") ──►  buf[32]: [c][i][a][o][ ][ ]…          UDRE ──► ISR: UDR0 = buf[tail]
        ◄── UART_OK /              ▲head (main)   ▲tail (ISR)              tail++ ; vuoto → UDRIE0 = 0
            UART_ERR_FULL       capacità = 32 − 1 = 31 byte          TXD (D1) ──► 9600 8N1`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «USART0», paragrafi «Data Transmission – The USART Transmitter» (Transmitter Flags and Interrupts) e «Receive Complete Flag and Interrupt»', what: 'condizioni degli interrupt UDRE e RX, flag UDRE0 e RXC0' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «Interrupts», tabella «Reset and Interrupt Vectors in ATmega328P»', what: 'vettori USART_RX, USART_UDRE, USART_TX' },
  ],
  terms: { 'interfaccia': 'interface / API', 'buffer circolare': 'ring buffer', 'produttore / consumatore': 'producer / consumer', 'non bloccante': 'non-blocking', 'codice d\'errore': 'error code', 'stato privato': 'private (encapsulated) state', 'precondizione': 'precondition', 'sezione critica': 'critical section' },
  exercises: [
    {
      id: 'p10-predict', type: 'PREDICT', title: 'Dentro un buffer circolare',
      text: 'Il buffer ha N = 8 celle con la convenzione «uno slot sempre vuoto». Il programma inserisce i numeri da 0 a 9, ne toglie tre, poi inserisce 100 e 101. Prevedi i valori delle variabili globali, poi esegui e controlla nella vista «Variabili».',
      program: `#include <stdint.h>

#define N 8u
uint8_t buf[N];
volatile uint8_t head, tail, scartati, ultimo, presenti;

static uint8_t push(uint8_t v) {
    uint8_t next = (head + 1) & (N - 1);
    if (next == tail) { scartati++; return 0; }    // pieno: rifiuta il dato nuovo
    buf[head] = v;
    head = next;
    return 1;
}

static uint8_t pop(uint8_t *v) {
    if (tail == head) return 0;                     // vuoto
    *v = buf[tail];
    tail = (tail + 1) & (N - 1);
    return 1;
}

int main(void) {
    uint8_t i, x = 0;
    for (i = 0; i < 10; i++) push(i);
    for (i = 0; i < 3; i++) pop(&x);
    ultimo = x;
    push(100);
    push(101);
    presenti = (head - tail) & (N - 1);
    while (1) { }
}`,
      ms: 1,
      ask: [
        { label: 'scartati', value: (m, P) => P.variable(m, 'scartati') },
        { label: 'ultimo (l\'ultimo valore tolto)', value: (m, P) => P.variable(m, 'ultimo') },
        { label: 'presenti', value: (m, P) => P.variable(m, 'presenti') },
        { label: 'head', value: (m, P) => P.variable(m, 'head') },
      ],
      hints: ['Con uno slot sempre vuoto la capacità è N − 1 = 7.', 'Dopo i dieci inserimenti: head = 7, tail = 0, tre scartati. Togliendo tre valori si leggono 0, 1, 2.', 'Gli ultimi due inserimenti fanno girare head: 7 → 0 → 1. presenti = (1 − 3) & 7.'],
      explain: 'scartati = 3, ultimo = 2, presenti = 6, head = 1. La sottrazione (head − tail) & (N − 1) funziona anche quando head ha già fatto il giro: è il motivo per cui N si sceglie potenza di due.',
    },
    {
      id: 'p10-debug', type: 'DEBUG', title: 'Il driver di ricezione che blocca tutto',
      text: 'Il driver riceve i caratteri con l\'interrupt USART_RX in un buffer circolare da 16 celle (capacità 15). Se il buffer è pieno, il carattere va scartato e contato in `rx_persi`. L\'applicazione è occupata per 40 ms, poi scrive in GPIOR0 il numero di caratteri persi e rimanda in eco tutto ciò che è nel buffer. Con pochi caratteri funziona; con 20 caratteri il programma non risponde più. Trova l\'errore nel driver.',
      starter: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <util/delay.h>
#include <stdint.h>

#define RX_SIZE 16u
#define RX_MASK (RX_SIZE - 1u)

static volatile uint8_t rx_buf[RX_SIZE];
static volatile uint8_t rx_head, rx_tail, rx_persi;

ISR(USART_RX_vect) {
    uint8_t next = (rx_head + 1) & RX_MASK;
    if (next == rx_tail) { rx_persi++; return; }     // buffer pieno: scarta
    rx_buf[rx_head] = UDR0;
    rx_head = next;
}

static int16_t uart_getc(void) {
    if (rx_tail == rx_head) return -1;
    uint8_t c = rx_buf[rx_tail];
    rx_tail = (rx_tail + 1) & RX_MASK;
    return c;
}

static void uart_putc(char c) {
    while (!(UCSR0A & (1 << UDRE0))) { }
    UDR0 = c;
}

int main(void) {
    UBRR0 = 103;
    UCSR0B = (1 << RXEN0) | (1 << TXEN0) | (1 << RXCIE0);
    UCSR0C = (1 << UCSZ01) | (1 << UCSZ00);
    sei();
    _delay_ms(40);                    // elaborazione lunga: intanto i caratteri si accumulano
    GPIOR0 = rx_persi;
    while (1) {
        int16_t c = uart_getc();
        if (c >= 0) uart_putc((char)c);
    }
}`,
      solution: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <util/delay.h>
#include <stdint.h>

#define RX_SIZE 16u
#define RX_MASK (RX_SIZE - 1u)

static volatile uint8_t rx_buf[RX_SIZE];
static volatile uint8_t rx_head, rx_tail, rx_persi;

ISR(USART_RX_vect) {
    uint8_t c = UDR0;                                // leggere SEMPRE: è la lettura che abbassa RXC0
    uint8_t next = (rx_head + 1) & RX_MASK;
    if (next == rx_tail) { rx_persi++; return; }
    rx_buf[rx_head] = c;
    rx_head = next;
}

static int16_t uart_getc(void) {
    if (rx_tail == rx_head) return -1;
    uint8_t c = rx_buf[rx_tail];
    rx_tail = (rx_tail + 1) & RX_MASK;
    return c;
}

static void uart_putc(char c) {
    while (!(UCSR0A & (1 << UDRE0))) { }
    UDR0 = c;
}

int main(void) {
    UBRR0 = 103;
    UCSR0B = (1 << RXEN0) | (1 << TXEN0) | (1 << RXCIE0);
    UCSR0C = (1 << UCSZ01) | (1 << UCSZ00);
    sei();
    _delay_ms(40);
    GPIOR0 = rx_persi;
    while (1) {
        int16_t c = uart_getc();
        if (c >= 0) uart_putc((char)c);
    }
}`,
      scenarios: [['0123456789', '0123456789', 0], ['ABCDEFGHIJKLMNOPQRST', 'ABCDEFGHIJKLMNO', 5]].map(([tx, echo, lost]) => ({
        name: `Arrivano ${tx.length} caratteri durante l'elaborazione`, ms: 75,
        setup: m => { m.uartSend(tx, 9600, 16000); },
        check: m => [
          [m.debugOut.length === 1 && m.debugOut[0] === lost, `Caratteri persi segnalati in GPIOR0: ${lost}`, m.debugOut.length ? m.debugOut.join(', ') : 'GPIOR0 mai scritto: il programma è bloccato'],
          [m.uartText() === echo, `Eco «${echo}»`, JSON.stringify(m.uartText())],
        ],
      })),
      hints: ['Che cosa abbassa il flag RXC0? Che cosa succede all\'interrupt RX se la ISR esce senza averlo abbassato?', 'L\'interrupt RX è «a livello»: resta attivo finché UDR0 non viene letto. Se la ISR ritorna senza leggerlo, rientra subito, all\'infinito: il programma principale esegue un\'istruzione ogni tanto.', 'Leggi UDR0 come prima istruzione della ISR, in una variabile, e solo dopo decidi se memorizzarlo o scartarlo.'],
      explain: 'Questo difetto non si vede nei test «normali» (pochi caratteri) e blocca il sistema proprio sotto carico, quando serve di più. Regola generale per le ISR: azzerare sempre la causa dell\'interrupt, anche nel ramo d\'errore. Il contatore dei persi è la parte «diagnostica» del driver: un errore contato si può segnalare, uno silenzioso no.',
    },
    {
      id: 'p10-final', type: 'INTEGRATE', title: 'Driver di trasmissione UART non bloccante', final: true,
      text: 'Completa il driver con l\'interfaccia indicata. `uart_init()`: 9600 baud 8N1, solo trasmettitore. `uart_write(s)`: **non bloccante**; copia l\'intera stringa nel buffer circolare da 32 celle (capacità 31) e restituisce `UART_OK`; se non c\'è posto per **tutta** la stringa non copia nulla e restituisce `UART_ERR_FULL`; con `s == NULL` o stringa vuota restituisce `UART_ERR_ARG`. `uart_free()`: byte liberi. La trasmissione avviene nell\'interrupt UDRE, che va spento quando il buffer si svuota. L\'applicazione in fondo non va modificata: scrive prima di `sei()`, quindi il risultato non dipende dai tempi.',
      starter: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <util/delay.h>
#include <stdint.h>
#include <stddef.h>

/* ---------- interfaccia (sarebbe uart.h) ---------- */
typedef enum { UART_OK = 0, UART_ERR_FULL = -1, UART_ERR_ARG = -2 } uart_err_t;

/* ---------- implementazione (sarebbe uart.c) ---------- */
void uart_init(void) {
    UBRR0 = 103;
    UCSR0B = (1 << TXEN0);
    UCSR0C = (1 << UCSZ01) | (1 << UCSZ00);
}

uint8_t uart_free(void) {
    return 31;
}

int8_t uart_write(const char *s) {          // per ora bloccante, senza buffer
    while (*s) {
        while (!(UCSR0A & (1 << UDRE0))) { }
        UDR0 = *s++;
    }
    return UART_OK;
}

/* ---------- applicazione: non modificare ---------- */
int main(void) {
    DDRB |= (1 << DDB5);
    uart_init();
    int8_t r1, r2, r3;
    if (PIND & (1 << PIND2)) {
        r1 = uart_write("ciao driver\\r\\n");
        r2 = uart_write("questa riga non ci sta nel buffer\\r\\n");
    } else {
        r1 = uart_write("0123456789abcdefghijklmnopqrst\\n");
        r2 = uart_write("!");
    }
    r3 = uart_write(NULL);
    GPIOR0 = (uint8_t)r1;
    GPIOR0 = (uint8_t)r2;
    GPIOR0 = (uint8_t)r3;
    GPIOR0 = uart_free();
    sei();
    while (1) {
        PINB = (1 << PINB5);                  // il ciclo principale non deve mai restare fermo
        _delay_us(200);
    }
}`,
      solution: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <util/delay.h>
#include <stdint.h>
#include <stddef.h>

/* ---------- interfaccia (sarebbe uart.h) ---------- */
typedef enum { UART_OK = 0, UART_ERR_FULL = -1, UART_ERR_ARG = -2 } uart_err_t;

/* ---------- implementazione (sarebbe uart.c) ---------- */
#define TX_SIZE 32u                          /* potenza di 2 */
#define TX_MASK (TX_SIZE - 1u)

struct uart_tx {
    uint8_t buf[TX_SIZE];
    volatile uint8_t head;                   /* scritto solo da uart_write */
    volatile uint8_t tail;                   /* scritto solo dalla ISR */
};
static struct uart_tx tx;                    /* stato privato del driver */

void uart_init(void) {
    UBRR0 = 103;
    UCSR0B = (1 << TXEN0);
    UCSR0C = (1 << UCSZ01) | (1 << UCSZ00);
}

uint8_t uart_free(void) {
    return (uint8_t)(TX_MASK - ((tx.head - tx.tail) & TX_MASK));
}

int8_t uart_write(const char *s) {
    if (s == NULL || *s == 0) return UART_ERR_ARG;
    uint8_t n = 0;
    while (s[n]) n++;
    if (n > uart_free()) return UART_ERR_FULL;   /* tutto o niente */
    uint8_t h = tx.head;
    for (uint8_t i = 0; i < n; i++) {
        tx.buf[h] = s[i];
        h = (h + 1) & TX_MASK;
    }
    tx.head = h;                             /* pubblica i dati solo quando sono tutti nel buffer */
    UCSR0B |= (1 << UDRIE0);
    return UART_OK;
}

ISR(USART_UDRE_vect) {
    uint8_t t = tx.tail;
    if (t == tx.head) {                      /* buffer vuoto: spegni l'interrupt */
        UCSR0B &= ~(1 << UDRIE0);
        return;
    }
    UDR0 = tx.buf[t];
    tx.tail = (t + 1) & TX_MASK;
}

/* ---------- applicazione: non modificare ---------- */
int main(void) {
    DDRB |= (1 << DDB5);
    uart_init();
    int8_t r1, r2, r3;
    if (PIND & (1 << PIND2)) {
        r1 = uart_write("ciao driver\\r\\n");
        r2 = uart_write("questa riga non ci sta nel buffer\\r\\n");
    } else {
        r1 = uart_write("0123456789abcdefghijklmnopqrst\\n");
        r2 = uart_write("!");
    }
    r3 = uart_write(NULL);
    GPIOR0 = (uint8_t)r1;
    GPIOR0 = (uint8_t)r2;
    GPIOR0 = (uint8_t)r3;
    GPIOR0 = uart_free();
    sei();
    while (1) {
        PINB = (1 << PINB5);
        _delay_us(200);
    }
}`,
      scenarios: [
        { d2: 1, text: 'ciao driver\r\n', codes: [0, 255, 254, 18], name: 'D2 alto: un messaggio corto e uno troppo lungo' },
        { d2: 0, text: '0123456789abcdefghijklmnopqrst\n', codes: [0, 255, 254, 0], name: 'D2 basso: buffer riempito esattamente (31 byte)' },
      ].map(s => ({
        name: s.name, ms: 60, setup: m => m.drive('D2', s.d2),
        check: (m, ref, P) => {
          const sent = m.usart.sent, t0 = sent.length ? sent[0].cycle * 1000 / m.fcpu : 0, t1 = sent.length ? sent[sent.length - 1].end * 1000 / m.fcpu : 0;
          const during = sent.length ? P.edges(m, 'B5', t0 + 1, t1 - 1).length : 0, need = Math.floor((t1 - t0 - 2) / 0.25);
          const after = P.edges(m, 'B5', t1 + 2, 58).length, refAfter = P.edges(ref, 'B5', t1 + 2, 58).length;
          return [
            [m.debugOut.join(',') === s.codes.join(','), 'Codici restituiti (in GPIOR0): OK, ERR_FULL, ERR_ARG, poi i byte liberi ' + s.codes[3], m.debugOut.join(', ')],
            [m.uartText() === s.text, 'Testo trasmesso: ' + JSON.stringify(s.text), JSON.stringify(m.uartText())],
            [during >= need, 'Il ciclo principale gira durante la trasmissione (non bloccante)', during + ' inversioni di D13, ne servono almeno ' + need],
            [after >= 0.8 * refAfter && (m.reg('UCSR0B') & (1 << 5)) === 0, 'A trasmissione finita UDRIE0 è spento e la CPU è libera', `UDRIE0 = ${(m.reg('UCSR0B') >> 5) & 1}, ${after} inversioni (riferimento ${refAfter})`],
          ];
        },
      })),
      forbid: [[/while\s*\(\s*!\s*\(\s*UCSR0A\s*&\s*\(\s*1\s*<<\s*UDRE0/, 'Il driver non deve aspettare UDRE0 per polling: la trasmissione va fatta nell\'interrupt.']],
      hints: ['Ti servono: un array da 32 byte, due indici volatile (head per uart_write, tail per la ISR), una ISR(USART_UDRE_vect).', 'uart_free = 31 − ((head − tail) & 31). uart_write: controlla gli argomenti, conta i caratteri, se n > uart_free() rifiuta; altrimenti copia, aggiorna head alla fine e accendi UDRIE0.', 'Nella ISR: se tail == head spegni UDRIE0 e ritorna; altrimenti UDR0 = buf[tail]; tail = (tail + 1) & 31.'],
      explain: 'Hai scritto un driver vero: interfaccia stabile, stato privato, errori espliciti, nessuna attesa attiva. Il «tutto o niente» evita righe spezzate sul terminale quando il buffer è quasi pieno. head viene aggiornato solo alla fine della copia: se la ISR leggesse head a metà copia, vedrebbe solo dati completi. In f02 e f03 questo driver diventerà uno strato dell\'architettura (HAL), con code di eventi sopra.',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'usb-seriale', 'oscilloscopio'],
    safety: ['Solo la seriale USB della scheda: nessuna tensione esterna sui pin.'],
    steps: ['Carica la soluzione di p10-final con D2 collegato a 5 V.', 'Apri il terminale a 9600 baud: deve comparire «ciao driver».', 'Con un oscilloscopio o un analizzatore logico su D13 e D1 verifica che D13 continui a commutare durante la trasmissione.'],
    measure: [{ key: 'fd13', label: 'Frequenza di D13 durante la trasmissione', unit: 'Hz' }],
    compare: m => [`Senza interrupt la frequenza è circa 2,5 kHz (inversione ogni 200 µs più il ciclo); misurata ${m.fd13} Hz. Una frequenza molto più bassa durante la trasmissione indicherebbe che la ISR ruba troppo tempo alla CPU.`],
  },
  next: 'f02 generalizza il buffer circolare a code di eventi; f03 organizza i driver in uno strato HAL portabile; r03 tratta le sezioni critiche necessarie con indici più larghi di un byte; n01 costruisce sopra questo driver un protocollo con framing e CRC.',
});
})(typeof globalThis !== 'undefined' ? globalThis : this);
