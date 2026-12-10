// Dominio 10 — Affidabilità, sicurezza, security (strati x01–x03).
// Le verifiche eseguono il firmware nell'emulatore e iniettano guasti: perdita di comunicazione,
// blocco del programma, sensori guasti, cali di tensione, immagine del firmware corrotta.
// NOTA DIDATTICA: nessun firmware di questo corso è una funzione di sicurezza certificata.
'use strict';
(function (G) {
const ESE = G.ESE;

const cyc = ms => Math.round(ms * 16000);                       // ms → cicli a 16 MHz
const sendAt = (m, txt, ms) => m.uartSend(txt, 9600, cyc(ms));  // restituisce il ciclo di fine dell'ultimo bit di stop
const hex2 = v => '0x' + v.toString(16).toUpperCase().padStart(2, '0');
// Onda quadra su un pin d'ingresso: semiperiodo halfMs, da fromMs a toMs, poi resta al livello «rest»
function square(m, pin, halfMs, fromMs, toMs, rest) {
  let lv = 1;
  for (let t = fromMs; t < toMs; t += halfMs) { const v = lv; m.atMs(t, mm => mm.drive(pin, v)); lv ^= 1; }
  m.atMs(toMs, mm => mm.drive(pin, rest));
}

// ───────────────────────────── x01 ─────────────────────────────
const FMEA = [
  { modo: 'Encoder del nastro scollegato', S: 8, O: 3, D: 4 },
  { modo: 'Contatti del relè di potenza incollati', S: 9, O: 2, D: 7 },
  { modo: 'Perdita della comunicazione con il supervisore', S: 7, O: 5, D: 2 },
  { modo: 'Sensore di temperatura in deriva lenta', S: 6, O: 4, D: 6 },
];
const rpn = r => r.S * r.O * r.D;

const X01_TIMEOUT_SOL = `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

#define TIMEOUT_MS 100

volatile uint8_t ms_since_rx = 0;      // 8 bit: la lettura è atomica

ISR(TIMER0_COMPA_vect) {               // ogni 1 ms
    if (ms_since_rx < 255) ms_since_rx++;
}

int main(void) {
    DDRB = (1 << DDB0) | (1 << DDB5);  // PB0 motore, PB5 allarme
    UBRR0 = 103;                       // 9600 baud a 16 MHz
    UCSR0B = (1 << RXEN0);
    UCSR0C = (1 << UCSZ01) | (1 << UCSZ00);
    TCCR0A = (1 << WGM01);             // CTC
    OCR0A = 249;                       // 16 MHz / 64 / 250 = 1 kHz
    TIMSK0 = (1 << OCIE0A);
    TCCR0B = (1 << CS01) | (1 << CS00);
    sei();

    uint8_t armed = 0, tripped = 0, run = 0;
    while (1) {
        if (UCSR0A & (1 << RXC0)) {
            uint8_t c = UDR0;
            if (c == 'A' || c == 'B') {          // solo i comandi validi rinfrescano il timeout
                ms_since_rx = 0;
                armed = 1;
                if (c == 'B') { run = 0; tripped = 0; }   // lo stop esplicito riarma
                else if (!tripped) run = 1;              // dopo un intervento 'A' da solo non riparte
            }
        }
        if (armed && ms_since_rx >= TIMEOUT_MS) { tripped = 1; run = 0; }
        if (run) PORTB |= (1 << PB0); else PORTB &= ~(1 << PB0);
        if (tripped) PORTB |= (1 << PB5); else PORTB &= ~(1 << PB5);
    }
}`;

const X01_TIMEOUT_STARTER = `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

#define TIMEOUT_MS 100

int main(void) {
    DDRB = (1 << DDB0) | (1 << DDB5);  // PB0 motore, PB5 allarme
    UBRR0 = 103;                       // 9600 baud a 16 MHz
    UCSR0B = (1 << RXEN0);
    UCSR0C = (1 << UCSZ01) | (1 << UCSZ00);

    // TODO: base dei tempi da 1 ms, timeout di comunicazione, allarme, riarmo con 'B'
    while (1) {
        if (UCSR0A & (1 << RXC0)) {
            uint8_t c = UDR0;
            if (c == 'A') PORTB |= (1 << PB0);
            if (c == 'B') PORTB &= ~(1 << PB0);
        }
    }
}`;

// 'A' ogni periodMs da fromMs fino a toMs (escluso); restituisce il ciclo di fine dell'ultimo byte
function sendEvery(m, ch, fromMs, toMs, periodMs) { let end = 0; for (let t = fromMs; t < toMs; t += periodMs) end = sendAt(m, ch, t); return end; }

const X01_WDT_STARTER = `#include <avr/io.h>
#include <avr/interrupt.h>
#include <avr/wdt.h>
#include <stdint.h>

ISR(TIMER0_COMPA_vect) {
    wdt_reset();                       // «così il watchdog non scatta mai»
}

static void wait_sensor(uint8_t level) {
    while (((PIND >> PD3) & 1) != level) { }   // attende il segnale «dato pronto» su D3
}

int main(void) {
    DDRB = (1 << DDB0) | (1 << DDB5);  // PB0 processo in marcia, PB5 allarme
    TCCR0A = (1 << WGM01);
    OCR0A = 249;
    TIMSK0 = (1 << OCIE0A);
    TCCR0B = (1 << CS01) | (1 << CS00);
    wdt_enable(WDTO_60MS);
    sei();
    PORTB |= (1 << PB0);
    while (1) {
        wait_sensor(1);
        wait_sensor(0);
    }
}`;

const X01_WDT_SOL = `#include <avr/io.h>
#include <avr/wdt.h>
#include <stdint.h>

static void wait_sensor(uint8_t level) {
    while (((PIND >> PD3) & 1) != level) { }
}

int main(void) {
    uint8_t cause = MCUSR;             // causa dell'ultimo reset
    MCUSR = 0;                         // i flag restano finché non li azzeri
    DDRB = (1 << DDB0) | (1 << DDB5);
    if (cause & (1 << WDRF)) {         // il programma si era bloccato
        PORTB = (1 << PB5);            // stato sicuro: uscita spenta, allarme acceso
        wdt_enable(WDTO_60MS);
        while (1) { wdt_reset(); }     // resta qui fino all'intervento dell'operatore
    }
    wdt_enable(WDTO_60MS);
    PORTB |= (1 << PB0);
    while (1) {
        wait_sensor(1);
        wait_sensor(0);
        wdt_reset();                   // solo dopo un ciclo completo e corretto
    }
}`;

ESE.layer({
  id: 'x01', domain: 10, title: 'FMEA, stati sicuri, timeout e watchdog di sicurezza', en: 'FMEA, safe states, safety timeouts and watchdog',
  requires: ['f01', 'p09', 'p07'],
  objectives: [
    'Compilare una tabella FMEA e calcolare il Risk Priority Number (RPN = S × O × D), conoscendone i limiti.',
    'Definire lo stato sicuro di una macchina e applicare il principio «de-energize to trip» (diseccitare per intervenire).',
    'Scrivere un timeout di perdita di comunicazione con riarmo esplicito, senza ripartenza automatica.',
    'Usare il watchdog nel punto giusto del programma e leggere la causa del reset in MCUSR.',
  ],
  observe: {
    text: 'Il programma comanda un motore (D8 = PB0) con i byte \'A\' (marcia) e \'B\' (arresto) ricevuti dalla seriale. Invia qualche \'A\' dal terminale e poi smetti: dopo 100 ms il motore si ferma e si accende l\'allarme su D13. Prova a mandare di nuovo \'A\': non riparte finché non arriva un \'B\'.',
    program: X01_TIMEOUT_SOL,
  },
  theory: `## Che cosa vuol dire «sicuro»
Un sistema embedded che muove qualcosa (un nastro, una pressa, una valvola) deve chiedersi sempre: **che cosa succede quando qualcosa si guasta?** Non «se», ma «quando»: un filo si stacca, un sensore deriva, il programma si blocca, la rete cade. La disciplina che studia queste domande è la **sicurezza funzionale** (functional safety): la parte della sicurezza che dipende dal corretto funzionamento di un sistema di comando.

> nota: in questo corso scrivi firmware **didattico**. Una funzione di sicurezza reale (arresto di emergenza, barriera, interblocco di un riparo) si progetta secondo norme precise, con hardware e software qualificati, analisi documentate e validazione indipendente. Il firmware degli esercizi mostra i principi, non va mai usato per proteggere persone.

## FMEA: elencare i guasti prima che accadano
La **FMEA** (Failure Mode and Effects Analysis) è una tabella: per ogni componente si scrivono i **modi di guasto** (failure mode: «contatto incollato», «filo interrotto»), l'**effetto** sulla macchina, la **causa**, e tre voti da 1 a 10:

- **S** (Severity): gravità dell'effetto;
- **O** (Occurrence): probabilità che la causa si presenti;
- **D** (Detection): difficoltà di accorgersene prima che produca l'effetto (10 = non lo vedi mai).

Il prodotto **RPN = S × O × D** (Risk Priority Number, da 1 a 1000) ordina gli interventi. Ha limiti noti: un guasto con S = 9 e RPN basso può essere più importante di uno con S = 5 e RPN alto, e voti diversi danno lo stesso prodotto. Per questo il manuale FMEA AIAG-VDA (2019) ha introdotto la **Action Priority** (AP), una tabella che pesa soprattutto la gravità. La regola pratica resta: **gravità alta = si interviene comunque**.

## Lo stato sicuro e il «de-energize to trip»
Lo **stato sicuro** (safe state) è la condizione in cui la macchina non può fare danni: di solito motori fermi, riscaldatori spenti, valvole nella posizione che non alimenta il processo. Si raggiunge **togliendo energia**, non dandola: l'uscita che comanda il motore è attiva a 1, quindi un pin a 0, un filo tagliato, un microcontrollore in reset (tutti i pin tornano ingressi, DDRx = 0) portano tutti allo stato sicuro. È il principio **de-energize to trip**, e vale anche per i contatti: un pulsante di arresto si collega normalmente chiuso (NC), così un filo interrotto equivale a premere l'arresto.

## Timeout di comunicazione
Un comando ricevuto via rete è valido **solo finché arriva**. Il firmware deve misurare il tempo dall'ultima trama valida e, oltre un limite, andare nello stato sicuro:

\`\`\`
ogni 1 ms (timer):   ms_since_rx++  (saturato)
a ogni comando valido: ms_since_rx = 0
nel ciclo principale:  se ms_since_rx >= TIMEOUT → stato sicuro, allarme
\`\`\`

Tre dettagli fanno la differenza: (1) solo i **comandi validi** rinfrescano il timeout, non qualunque byte (un disturbo non deve tenere viva la macchina); (2) dopo l'intervento la macchina **non riparte da sola** quando la comunicazione torna: serve un comando esplicito di riarmo (è lo stesso principio della protezione contro il riavvio inatteso); (3) il timeout va scelto più lungo del periodo normale delle trame, con margine, ma più corto del tempo in cui il guasto diventa pericoloso.

## Il watchdog: dove si rinfresca
Il **watchdog** (WDT) dell'ATmega328P è un contatore con un oscillatore suo, a 128 kHz, indipendente dal quarzo: se il programma non esegue \`wdr\` (\`wdt_reset()\`) entro il tempo scelto, il chip si resetta. Funziona solo se il rinfresco sta nel punto che dimostra che il programma **sta facendo il suo lavoro**:

- **sbagliato**: in un'interruzione del timer. Il timer continua a funzionare anche quando il ciclo principale è bloccato in un \`while\` che non finisce più: il watchdog non scatta mai;
- **giusto**: nel ciclo principale, dopo che tutti i compiti hanno completato il loro giro. Con più compiti, ciascuno mette un bit «sono vivo» e il ciclo principale rinfresca solo se ci sono tutti.

Dopo il reset il firmware deve **chiedersi perché è ripartito**: il registro **MCUSR** contiene i flag PORF (accensione), EXTRF (pin di reset), BORF (brown-out), WDRF (watchdog). I flag restano finché non li azzeri scrivendo 0. Attenzione alla trappola del datasheet: dopo un reset da watchdog il bit WDE resta forzato a 1 finché WDRF è 1, quindi il watchdog riparte con il tempo minimo e, se non lo gestisci, il programma entra in un ciclo di reset continui.

## Watchdog a finestra
Un watchdog semplice controlla solo che il rinfresco non arrivi **troppo tardi**. Un **watchdog a finestra** (window watchdog) rifiuta anche il rinfresco **troppo presto**: così un programma impazzito che chiama \`wdt_reset()\` in un ciclo stretto viene scoperto. L'ATmega328P non ce l'ha; molti microcontrollori ARM sì (per esempio gli STM32 hanno sia un watchdog indipendente, IWDG, sia uno a finestra, WWDG). Nei sistemi di sicurezza si usa spesso un watchdog **esterno**, un chip separato con il suo oscillatore.`,
  schematic: `
              ATmega328P
   PC ──USB/seriale── RXD (PD0)
                       PB0 (D8) ──[1 kΩ]──► driver/relè del motore  (attivo = 1: diseccitato = sicuro)
                       PB5 (D13) ──[330 Ω]──►|── GND   LED di allarme
   sensore «pronto» ── PD3 (D3)
   pulsante STOP NC ── contatto normalmente chiuso: filo rotto = arresto`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «System Control and Reset», paragrafi «Watchdog System Reset» e «MCUSR – MCU Status Register»', what: 'flag PORF, EXTRF, BORF, WDRF e come si azzerano' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «System Control and Reset», tabella «Watchdog Timer Prescale Select»', what: 'numero di cicli dell\'oscillatore a 128 kHz e tempo tipico per ogni valore di WDP3..0' },
    { doc: 'AIAG & VDA FMEA Handbook (2019)', ref: 'capitolo sulla Action Priority', what: 'perché l\'RPN da solo non basta a ordinare gli interventi' },
  ],
  terms: { 'analisi dei modi di guasto e dei loro effetti': 'Failure Mode and Effects Analysis (FMEA)', 'gravità': 'severity', 'probabilità di accadimento': 'occurrence', 'rilevabilità': 'detection', 'stato sicuro': 'safe state', 'diseccitare per intervenire': 'de-energize to trip', 'perdita di comunicazione': 'communication loss', 'cane da guardia': 'watchdog timer', 'riarmo': 'reset / re-arm', 'causa del reset': 'reset cause' },
  exercises: [
    {
      id: 'x01-fmea', type: 'PREDICT', title: 'Ordina i rischi del nastro trasportatore',
      text: 'Tabella FMEA di un nastro trasportatore:\n' + FMEA.map((r, i) => `${i + 1}. ${r.modo} — S = ${r.S}, O = ${r.O}, D = ${r.D}`).join('\n') + '\nCalcola gli RPN e rispondi. La soglia d\'azione dell\'azienda è RPN > 100.',
      ask: [
        { label: 'RPN del modo di guasto 2', value: () => rpn(FMEA[1]) },
        { label: 'Numero (1–4) del modo di guasto con l\'RPN più alto', value: () => FMEA.reduce((b, r, i) => rpn(r) > rpn(FMEA[b]) ? i : b, 0) + 1 },
        { label: 'Quanti modi di guasto superano la soglia RPN > 100', value: () => FMEA.filter(r => rpn(r) > 100).length },
      ],
      hints: ['RPN è il prodotto dei tre voti, senza pesi.', 'Calcola tutti e quattro i prodotti e mettili in ordine.', `Gli RPN sono ${FMEA.map(rpn).join(', ')}.`],
      explain: 'Il modo 4 ha l\'RPN più alto, ma il modo 2 (relè incollato, S = 9) è quello da trattare con più cura: un relè che non si apre impedisce lo stato sicuro. Si mitiga con due contattori in serie e con il controllo del contatto ausiliario (feedback), che abbassa D.',
    },
    {
      id: 'x01-timeout', type: 'WRITE', title: 'Timeout di perdita di comunicazione', final: true,
      text: 'Un supervisore comanda il motore via seriale (9600 baud, 8N1): \'A\' = marcia, \'B\' = arresto, ogni 50 ms. Requisiti:\n- PB0 (motore) a 1 solo in marcia; PB5 = allarme.\n- La supervisione si attiva con il primo comando valido. Se per 100 ms non arriva un comando valido (\'A\' o \'B\'), PB0 va a 0 e PB5 a 1. Gli altri byte non contano.\n- Dopo l\'intervento, \'A\' viene ignorato: solo un \'B\' spegne l\'allarme e riarma; poi un nuovo \'A\' rimette in marcia.\nUsa il Timer0 per una base dei tempi da 1 ms.',
      starter: X01_TIMEOUT_STARTER,
      solution: X01_TIMEOUT_SOL,
      scenarios: [
        {
          name: 'Traffico regolare: il motore resta in marcia', ms: 600,
          setup: m => sendEvery(m, 'A', 10, 600, 50),
          check: (m, ref, P) => {
            const falls = P.edges(m, 'B0', 20, 600).filter(e => e.level === 0).length;
            return [
              [P.levelAt(m, 'B0', 20) === 1 && falls === 0, 'PB0 sempre a 1 con trame ogni 50 ms', falls ? `${falls} arresti` : 'PB0 = ' + P.levelAt(m, 'B0', 20)],
              [P.edges(m, 'B5', 0, 600).filter(e => e.level === 1).length === 0, 'Nessun allarme', 'PB5 = ' + P.levelAt(m, 'B5', 600)],
            ];
          },
        },
        {
          name: 'Il supervisore tace dopo 210 ms', ms: 500,
          setup: m => { m._end = sendEvery(m, 'A', 10, 220, 50); },
          check: (m, ref, P) => {
            const endMs = m._end / 16000, f = P.firstEdgeAfter(m, 'B0', endMs, 0);
            const dt = f === null ? null : f - endMs;
            return [
              [dt !== null && dt >= 97 && dt <= 103, 'PB0 va a 0 circa 100 ms dopo l\'ultimo comando (97–103 ms)', dt === null ? 'il motore non si ferma' : P.fmt(dt, 1) + ' ms'],
              [P.levelAt(m, 'B5', 480) === 1, 'Allarme acceso', 'PB5 = ' + P.levelAt(m, 'B5', 480)],
            ];
          },
        },
        {
          name: 'Arrivano solo byte non validi', ms: 400,
          setup: m => { sendAt(m, 'A', 10); m._end = sendAt(m, 'A', 60); for (let t = 80; t < 400; t += 20) sendAt(m, 'x', t); },
          check: (m, ref, P) => {
            const endMs = m._end / 16000, f = P.firstEdgeAfter(m, 'B0', endMs, 0);
            const dt = f === null ? null : f - endMs;
            return [[dt !== null && dt >= 97 && dt <= 103, 'I byte \'x\' non rinfrescano il timeout: arresto 100 ms dopo l\'ultimo \'A\'', dt === null ? 'il motore resta in marcia' : P.fmt(dt, 1) + ' ms']];
          },
        },
        {
          name: 'Ritorno della comunicazione e riarmo', ms: 650,
          setup: m => { sendEvery(m, 'A', 10, 220, 50); sendAt(m, 'A', 400); sendAt(m, 'B', 450); sendEvery(m, 'A', 470, 650, 50); },
          check: (m, ref, P) => [
            [P.levelAt(m, 'B0', 440) === 0 && P.levelAt(m, 'B5', 440) === 1, 'A 440 ms: un \'A\' dopo l\'intervento non fa ripartire', `PB0 = ${P.levelAt(m, 'B0', 440)}, PB5 = ${P.levelAt(m, 'B5', 440)}`],
            [P.levelAt(m, 'B5', 465) === 0 && P.levelAt(m, 'B0', 465) === 0, 'A 465 ms: \'B\' spegne l\'allarme, motore fermo', `PB0 = ${P.levelAt(m, 'B0', 465)}, PB5 = ${P.levelAt(m, 'B5', 465)}`],
            [P.levelAt(m, 'B0', 640) === 1 && P.levelAt(m, 'B5', 640) === 0, 'A 640 ms: di nuovo in marcia', `PB0 = ${P.levelAt(m, 'B0', 640)}, PB5 = ${P.levelAt(m, 'B5', 640)}`],
          ],
        },
      ],
      hints: [
        'Ti serve un contatore che cresce ogni millisecondo e torna a zero a ogni comando valido.',
        'Timer0 in CTC con prescaler 64 e OCR0A = 249 dà un\'interruzione ogni 1 ms; nell\'ISR incrementa una variabile volatile uint8_t (saturata a 255).',
        'Tieni tre variabili di stato: armed (primo comando ricevuto), tripped (intervento avvenuto), run. Nel ciclo: se armed e contatore >= 100 → tripped = 1, run = 0. \'B\' azzera run e tripped; \'A\' mette run = 1 solo se !tripped.',
      ],
      explain: 'Il comportamento è quello di una funzione di supervisione: fail-safe (il silenzio porta allo stato sicuro), nessuna ripartenza automatica, riarmo esplicito. Il contatore a 8 bit si legge con una sola istruzione, quindi non serve disabilitare le interruzioni per leggerlo (con 16 bit servirebbe, lo vedrai in r03).',
    },
    {
      id: 'x01-watchdog', type: 'DEBUG', title: 'Il watchdog che non morde',
      text: 'Il firmware aspetta il segnale «dato pronto» di un sensore su D3 (un\'onda quadra da 50 Hz). Se il sensore si guasta, il ciclo principale resta bloccato e il processo (PB0) continua a girare alla cieca. Il collega ha messo wdt_reset() nell\'interruzione del timer. Correggi: il watchdog (60 ms) deve resettare il chip quando il ciclo principale si blocca, e dopo un reset da watchdog il firmware deve restare nello stato sicuro (PB0 = 0, allarme PB5 = 1) senza resettarsi di nuovo.',
      starter: X01_WDT_STARTER,
      solution: X01_WDT_SOL,
      scenarios: [
        {
          name: 'Sensore funzionante', ms: 400,
          setup: m => square(m, 'D3', 10, 5, 400, 0),
          check: (m, ref, P) => [
            [m.resets.length === 0, 'Nessun reset durante il funzionamento normale', m.resets.length + ' reset'],
            [P.levelAt(m, 'B0', 390) === 1 && P.levelAt(m, 'B5', 390) === 0, 'Processo in marcia, nessun allarme', `PB0 = ${P.levelAt(m, 'B0', 390)}, PB5 = ${P.levelAt(m, 'B5', 390)}`],
          ],
        },
        {
          name: 'Il sensore si ferma a 150 ms', ms: 450,
          setup: m => square(m, 'D3', 10, 5, 150, 0),
          check: (m, ref, P) => {
            const wd = m.resets.filter(r => r.cause === 'watchdog');
            const t = wd.length ? wd[0].cycle / 16000 : null;
            return [
              [wd.length >= 1 && t > 150 && t < 260, 'Il watchdog resetta il chip dopo il blocco', t === null ? 'nessun reset' : 'reset a ' + P.fmt(t, 1) + ' ms'],
              [m.resets.length === 1, 'Un solo reset: dopo il riavvio il firmware resta nello stato sicuro', m.resets.length + ' reset'],
              [P.levelAt(m, 'B0', 440) === 0 && P.levelAt(m, 'B5', 440) === 1, 'Dopo il reset: PB0 = 0, PB5 = 1', `PB0 = ${P.levelAt(m, 'B0', 440)}, PB5 = ${P.levelAt(m, 'B5', 440)}`],
            ];
          },
        },
      ],
      hints: [
        'Chi continua a funzionare quando il ciclo principale è bloccato in wait_sensor()?',
        'Togli wdt_reset() dall\'ISR e mettilo nel ciclo principale dopo un giro completo. Poi chiediti che cosa fa il programma dopo il reset.',
        'All\'inizio di main leggi MCUSR in una variabile e azzeralo; se il bit WDRF era a 1, metti PORTB = (1 << PB5) e resta in un ciclo che rinfresca il watchdog.',
      ],
      explain: 'Il timer è hardware e non sa nulla del ciclo principale: rinfrescare il watchdog in un\'ISR periodica lo rende inutile. Il secondo errore, più sottile, è non leggere la causa del reset: il programma ripartirebbe, si bloccherebbe di nuovo e la macchina entrerebbe in un ciclo di reset in cui il processo si riaccende ogni volta.',
    },
    {
      id: 'x01-datasheet', type: 'DATASHEET', title: 'I tempi del watchdog',
      text: 'Apri il capitolo «System Control and Reset» del datasheet dell\'ATmega328P, tabella «Watchdog Timer Prescale Select», e il paragrafo del registro MCUSR.',
      ask: [
        { label: 'Cicli dell\'oscillatore del watchdog con WDP3..0 = 0100 (WDTO_250MS)', value: () => 32768 },
        { label: 'Tempo tipico di intervento con WDP3..0 = 0110, a VCC = 5 V (s)', value: () => 1.0, tol: 0.01 },
        { label: 'Posizione del bit WDRF in MCUSR (0–7)', value: () => ESE.ATMEGA328P.regs.find(r => r.name === 'MCUSR').bits.WDRF },
      ],
      hints: ['La tabella indica i cicli come «2K», «4K»… dove K = 1024.', 'Ogni passo di WDP raddoppia i cicli: 0000 → 2K (16 ms). Per MCUSR guarda la figura del registro: PORF è il bit 0.', '0100 → 32K cicli = 32768; 0110 → 128K cicli ≈ 1,0 s; WDRF è il bit 3.'],
      explain: 'Il tempo è «tipico» perché l\'oscillatore a 128 kHz non è preciso: varia con tensione e temperatura. Il timeout si sceglie con margine rispetto al tempo di ciclo più lungo del programma.',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'led', 'resistori', 'breadboard'],
    safety: ['Nessun motore reale: il «motore» è un LED con resistore da 330 Ω su D8.', 'La seriale passa dal cavo USB della scheda: nessuna tensione esterna.', 'Il caricamento del firmware sulla scheda parte solo dopo la tua conferma.'],
    steps: ['Carica la soluzione del timeout e apri un terminale seriale a 9600 baud.', 'Configura il terminale per inviare \'A\' ripetutamente (o tieni premuto il tasto): il LED su D8 resta acceso.', 'Smetti di inviare e osserva il LED di allarme su D13; prova \'A\', poi \'B\' e di nuovo \'A\'.', 'Stacca il cavo USB mentre il «motore» è acceso: la scheda si spegne e l\'uscita va a 0, che è lo stato sicuro.'],
    measure: [{ key: 'periodo', label: 'Intervallo massimo fra due tasti senza intervento', unit: 'ms' }],
    compare: m => [`Il timeout del firmware è 100 ms: se ${m.periodo} ms è vicino a 100, la ripetizione automatica del terminale è al limite e serve margine.`],
  },
  next: 'x02 inietta guasti più subdoli (sensori bloccati, cali di tensione) e mostra la ridondanza; i02 riusa il timeout per la telemetria verso lo SCADA; il watchdog torna nel bootloader (f05).',
});

// ───────────────────────────── x02 ─────────────────────────────
const X02_VOTE_SOL = `#include <avr/io.h>
#include <stdint.h>

#define TOL        41      // 0,2 V: massima differenza ammessa fra i due canali
#define LOW_LIMIT  20      // sotto: filo interrotto o cortocircuito a massa
#define HIGH_LIMIT 1003    // sopra: cortocircuito verso l'alimentazione
#define FILTER_MS  50      // un'anomalia conta solo se dura almeno 50 ms

static uint16_t adc_read(uint8_t ch) {
    ADMUX = (1 << REFS0) | ch;
    ADCSRA |= (1 << ADSC);
    while (ADCSRA & (1 << ADSC)) { }
    return ADC;
}

static uint8_t in_range(uint16_t v) {
    return (v >= LOW_LIMIT) && (v <= HIGH_LIMIT);
}

int main(void) {
    DDRB = (1 << DDB0) | (1 << DDB5);              // PB0 riscaldatore, PB5 allarme
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
    TCCR0A = (1 << WGM01);                         // Timer0 CTC, 1 ms, letto a polling
    OCR0A = 249;
    TCCR0B = (1 << CS01) | (1 << CS00);
    uint8_t bad_ms = 0, fault = 0;
    while (1) {
        if (!(TIFR0 & (1 << OCF0A))) continue;
        TIFR0 = (1 << OCF0A);                      // il flag si azzera scrivendo 1
        uint16_t a = adc_read(0), b = adc_read(1);
        uint16_t diff = (a > b) ? (a - b) : (b - a);
        if (diff > TOL || !in_range(a) || !in_range(b)) {
            if (bad_ms < 255) bad_ms++;
        } else {
            bad_ms = 0;
        }
        if (bad_ms >= FILTER_MS) fault = 1;        // memorizzato: si esce solo con un reset
        if (fault) {
            PORTB = (PORTB & ~(1 << PB0)) | (1 << PB5);
            continue;
        }
        uint16_t v = (a + b) >> 1;
        if (v < 500) PORTB |= (1 << PB0);
        else if (v > 524) PORTB &= ~(1 << PB0);
    }
}`;

const X02_VOTE_STARTER = `#include <avr/io.h>
#include <stdint.h>

static uint16_t adc_read(uint8_t ch) {
    ADMUX = (1 << REFS0) | ch;
    ADCSRA |= (1 << ADSC);
    while (ADCSRA & (1 << ADSC)) { }
    return ADC;
}

int main(void) {
    DDRB = (1 << DDB0) | (1 << DDB5);              // PB0 riscaldatore, PB5 allarme
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
    TCCR0A = (1 << WGM01);                         // Timer0 CTC, 1 ms, letto a polling
    OCR0A = 249;
    TCCR0B = (1 << CS01) | (1 << CS00);
    while (1) {
        if (!(TIFR0 & (1 << OCF0A))) continue;
        TIFR0 = (1 << OCF0A);
        uint16_t v = adc_read(0);                  // un solo sensore: nessuna diagnosi
        if (v < 500) PORTB |= (1 << PB0);
        else if (v > 524) PORTB &= ~(1 << PB0);
    }
}`;

// Verifica comune agli scenari con guasto: l'allarme scatta quando scatta nella soluzione (± 3 ms) e resta
const tripCheck = (m, ref, P, end) => {
  const t = P.firstEdgeAfter(m, 'B5', 0, 1), tr = P.firstEdgeAfter(ref, 'B5', 0, 1);
  return [
    [t !== null && Math.abs(t - tr) <= 3, `Allarme PB5 a ${P.fmt(tr, 0)} ms circa (± 3 ms)`, t === null ? 'nessun allarme' : P.fmt(t, 1) + ' ms'],
    [P.levelAt(m, 'B5', end) === 1 && P.levelAt(m, 'B0', end) === 0, 'Allarme memorizzato e riscaldatore spento alla fine', `PB5 = ${P.levelAt(m, 'B5', end)}, PB0 = ${P.levelAt(m, 'B0', end)}`],
  ];
};
const noTrip = (m, P, end) => [P.edges(m, 'B5', 0, end).filter(e => e.level === 1).length === 0, 'Nessun allarme', 'PB5 = ' + P.levelAt(m, 'B5', end)];

const X02_BO_SOL = `#include <avr/io.h>
#include <stdint.h>

static uint8_t ee_read(uint16_t addr) {
    while (EECR & (1 << EEPE)) { }
    EEAR = addr;
    EECR |= (1 << EERE);
    return EEDR;
}

static void ee_write(uint16_t addr, uint8_t v) {
    while (EECR & (1 << EEPE)) { }
    EEAR = addr;
    EEDR = v;
    EECR |= (1 << EEMPE);
    EECR |= (1 << EEPE);
}

int main(void) {
    uint8_t cause = MCUSR;                 // perché siamo ripartiti?
    MCUSR = 0;
    DDRB = 0x3F;                           // PB0..PB3 conteggio, PB4 motore, PB5 «brown-out»
    PORTD |= (1 << PD3);                   // pull-up sul pulsante di marcia
    uint8_t count = ee_read(0);
    if (count > 15) count = 0;             // cella vergine (0xFF) o dato non valido
    uint8_t run = 0;                       // dopo OGNI reset il motore resta fermo
    uint8_t prev = (PIND >> PD2) & 1;
    while (1) {
        uint8_t s = (PIND >> PD2) & 1;
        if (s && !prev) {
            count = (count + 1) & 0x0F;
            ee_write(0, count);
        }
        prev = s;
        if (!(PIND & (1 << PD3))) run = 1;
        PORTB = (count & 0x0F) | (run ? (1 << PB4) : 0) | ((cause & (1 << BORF)) ? (1 << PB5) : 0);
    }
}`;

const X02_BO_STARTER = `#include <avr/io.h>
#include <stdint.h>

uint8_t count = 0;

int main(void) {
    DDRB = 0x3F;                           // PB0..PB3 conteggio, PB4 motore, PB5 «brown-out»
    PORTD |= (1 << PD3);                   // pull-up sul pulsante di marcia
    uint8_t run = 1;
    uint8_t prev = (PIND >> PD2) & 1;
    while (1) {
        uint8_t s = (PIND >> PD2) & 1;
        if (s && !prev) count = (count + 1) & 0x0F;
        prev = s;
        if (!(PIND & (1 << PD3))) run = 1;
        PORTB = (count & 0x0F) | (run ? (1 << PB4) : 0);
    }
}`;
// Pezzi sul sensore D2: impulsi alti da 5 ms
const pieces = (m, times) => { m.atMs(1, mm => mm.drive('D2', 0)); for (const t of times) { m.atMs(t, mm => mm.drive('D2', 1)); m.atMs(t + 5, mm => mm.drive('D2', 0)); } };
const startBtn = (m, t) => { m.atMs(t, mm => mm.drive('D3', 0)); m.atMs(t + 10, mm => mm.drive('D3', null)); };
// Calo di tensione sotto la soglia di brown-out per 5 ms: il chip resta in reset, poi riparte con BORF = 1
const dip = (m, t) => { m.atMs(t, mm => mm.setVcc(2.2)); m.atMs(t + 5, mm => mm.setVcc(5.0)); };
const boState = (m, P, t) => { const v = [0, 1, 2, 3, 4, 5].map(b => P.levelAt(m, 'B' + b, t)); return { count: v[0] | v[1] << 1 | v[2] << 2 | v[3] << 3, motor: v[4], bo: v[5] }; };
const boCheck = (m, P, t, want, what) => {
  const s = boState(m, P, t);
  return [s.count === want.count && s.motor === want.motor && s.bo === want.bo, `A ${t} ms ${what}: conteggio ${want.count}, motore ${want.motor}, LED brown-out ${want.bo}`, `conteggio ${s.count}, motore ${s.motor}, LED ${s.bo}`];
};

ESE.layer({
  id: 'x02', domain: 10, title: 'Fault injection, sensori ridondanti, brown-out, reset recovery', en: 'Fault injection, redundant sensors, brown-out, reset recovery',
  requires: ['x01', 's01'],
  objectives: [
    'Iniettare guasti realistici (stuck-at, deriva, circuito aperto, calo di tensione) e verificare la reazione del firmware.',
    'Confrontare due canali ridondanti con tolleranza e filtro temporale, e distinguere 1oo1, 1oo2, 2oo2, 2oo3.',
    'Leggere la causa del reset in MCUSR e ripartire in modo controllato dopo un brown-out, ripristinando lo stato dalla EEPROM.',
    'Riconoscere i guasti di causa comune, che la ridondanza da sola non copre.',
  ],
  observe: {
    text: 'Il firmware legge due sensori di temperatura su A0 e A1. Nel banco di lavoro sposta uno dei due ingressi analogici: finché la differenza resta sotto 0,2 V non succede nulla; se la superi per più di 50 ms si accende l\'allarme su D13 e il riscaldatore (D8) si spegne, e resta così fino al reset.',
    program: X02_VOTE_SOL,
  },
  theory: `## Provocare i guasti apposta
Un firmware che funziona con ingressi perfetti non è ancora un firmware affidabile. La **fault injection** (iniezione di guasti) consiste nel provocare deliberatamente i guasti previsti dalla FMEA e verificare che la reazione sia quella progettata. In questo banco i guasti si iniettano sul modello: \`m.analog[1] = 2.0\` blocca un sensore, una funzione del tempo lo fa derivare, \`m.setVcc(2.2)\` simula un calo di tensione. I guasti tipici di un sensore analogico:

- **stuck-at** (bloccato): il valore non cambia più, per esempio un amplificatore saturo o un convertitore guasto;
- **deriva** (drift): il valore si allontana lentamente da quello vero (invecchiamento, umidità);
- **circuito aperto** (open circuit): il filo si interrompe e l'ingresso va a 0 V (con un pull-down) o a fondo scala (con un pull-up);
- **cortocircuito** verso massa o verso l'alimentazione.

Il primo strumento è il **controllo di plausibilità** (range check): un segnale di misura ben progettato non arriva mai esattamente a 0 V o a 5 V. Per questo i sensori industriali usano 4–20 mA (s04): 0 mA vuol dire filo rotto, non «misura zero».

## Ridondanza: MooN
Con più canali si usa la notazione **MooN** (M out of N): servono M canali su N per comandare l'intervento.

- **1oo1**: un canale. Un guasto pericoloso non viene scoperto.
- **1oo2**: basta uno dei due per intervenire. Più **sicuro** (un canale guasto non impedisce l'intervento) ma meno **disponibile** (un canale guasto provoca interventi intempestivi).
- **2oo2**: servono entrambi. Più disponibile, meno sicuro.
- **2oo3**: votazione a maggioranza su tre canali; tollera un guasto in entrambe le direzioni. Per i valori analogici l'equivalente è la **mediana** dei tre.

Con due canali analogici si fa il **confronto di discrepanza**: se |A − B| supera una **tolleranza** (qui 41 conteggi, circa 0,2 V) per un tempo superiore a un **filtro temporale** (qui 50 ms), il sistema va nello stato sicuro. La tolleranza assorbe le differenze normali fra due sensori; il filtro evita che un disturbo di pochi millisecondi fermi la macchina. Entrambi si scelgono dall'analisi: un filtro troppo lungo ritarda la reazione al guasto vero.

## Guasti di causa comune
Due sensori identici, sullo stesso cavo, alimentati dallo stesso regolatore, possono guastarsi **insieme e nello stesso modo**: è il **guasto di causa comune** (Common Cause Failure, CCF). Se entrambi i fili si staccano, i due canali leggono 0 V e concordano perfettamente: il confronto di discrepanza non vede nulla, solo il controllo di plausibilità salva la situazione. Contro i CCF si usano diversità (sensori di tecnologia diversa), separazione fisica, alimentazioni indipendenti.

## Brown-out: quando la tensione cala
Sotto una certa tensione la CPU non è più garantita: può eseguire istruzioni sbagliate e scrivere valori casuali in EEPROM. Il **Brown-out Detector** (BOD) dell'ATmega328P tiene il chip in reset finché VCC è sotto la soglia V_BOT, scelta con i fuse BODLEVEL. Quando la tensione torna, il chip riparte da capo con il flag **BORF** acceso in MCUSR.

La **ripartenza dopo un reset** (reset recovery) va progettata:

- la SRAM non è affidabile dopo un calo di tensione, e la \`.bss\` viene comunque azzerata dal codice di avvio: lo stato che deve sopravvivere va in **EEPROM**, con un controllo di validità (una cella mai scritta vale 0xFF);
- la causa del reset (MCUSR) va letta **e azzerata** all'inizio, altrimenti i flag si accumulano e al reset successivo non sai più che cosa è successo;
- dopo un reset le uscite pericolose restano spente fino a un comando esplicito dell'operatore: niente ripartenze automatiche.

La EEPROM ha un numero limitato di cicli di scrittura (il datasheet garantisce 100 000 cicli): un contatore salvato a ogni pezzo la consuma in fretta. Nei prodotti reali si usa il livellamento dell'usura (wear leveling) su più celle, oppure si salva solo quando la tensione inizia a calare. E una scrittura interrotta da un calo di tensione può lasciare un dato corrotto: per questo la configurazione persistente si protegge con un CRC (x03, f04).

> nota: nell'emulatore il calo è un gradino: \`m.setVcc(2.2)\` mette il chip in reset (pin come ingressi) finché \`m.setVcc(5)\` non riporta la tensione sopra 2,7 V; allora riparte con BORF = 1. Sul chip vero la tensione scende e risale con una rampa, la soglia ha un'isteresi e un calo più breve di un tempo minimo può non essere rilevato.`,
  schematic: `
   sensore 1 ── A0 (PC0)          ATmega328P        PB0 (D8)  ── riscaldatore (attivo = 1)
   sensore 2 ── A1 (PC1)                            PB5 (D13) ── LED di allarme
                                                    PB0..PB3  ── conteggio (esercizio brown-out)
   sensore pezzi ── D2 (PD2)                        PB4 (D12) ── motore
   pulsante marcia ── D3 (PD3) ── GND (pull-up interno)
   VCC ── BOD interno: sotto V_BOT il chip resta in reset, poi MCUSR.BORF = 1`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «System Control and Reset», paragrafi «Brown-out Detection» e «MCUSR – MCU Status Register»', what: 'funzionamento del BOD e flag BORF' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «Electrical Characteristics», tabella «BODLEVEL Fuse Coding»', what: 'soglie V_BOT minime, tipiche e massime' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «Memories», paragrafo «EEPROM Data Memory»', what: 'durata di 100 000 cicli di scrittura e precauzioni contro la corruzione a bassa tensione' },
  ],
  terms: { 'iniezione di guasti': 'fault injection', 'bloccato': 'stuck-at', 'deriva': 'drift', 'circuito aperto': 'open circuit', 'controllo di plausibilità': 'plausibility / range check', 'discrepanza': 'discrepancy', 'votazione a maggioranza': 'majority voting', 'guasto di causa comune': 'common cause failure (CCF)', 'calo di tensione': 'brown-out', 'ripartenza dopo il reset': 'reset recovery', 'livellamento dell\'usura': 'wear leveling' },
  exercises: [
    {
      id: 'x02-vote', type: 'FAULT', title: 'Due sensori che si controllano a vicenda', final: true,
      text: 'Un riscaldatore (PB0) è comandato con isteresi: acceso sotto 500 conteggi, spento sopra 524. La temperatura è misurata da due sensori su A0 e A1 (ADC a 10 bit, riferimento AVCC). Il campionamento avviene ogni 1 ms. Aggiungi la diagnosi:\n- se |A0 − A1| > 41 conteggi, oppure uno dei due è fuori dal campo 20…1003, per almeno 50 campioni consecutivi → guasto;\n- in guasto: PB0 = 0 e PB5 = 1, memorizzato fino al reset;\n- senza guasto, il valore usato è la media dei due canali.\nGli scenari iniettano guasti diversi sugli ingressi analogici.',
      starter: X02_VOTE_STARTER,
      solution: X02_VOTE_SOL,
      scenarios: [
        {
          name: 'Sensori sani, temperatura che sale e scende', ms: 600,
          setup: m => { const v = t => 1.5 + 2 * (t < 0.3 ? t / 0.3 : (0.6 - t) / 0.3); m.analog[0] = v; m.analog[1] = t => v(t) + 0.05; m._v = v; },
          check: (m, ref, P) => {
            const bad = [];
            for (let ms = 10; ms < 600; ms += 10) {
              const v = m._v(ms / 1000) + 0.025;
              const want = v < 2.3 ? 1 : v > 2.7 ? 0 : null;
              if (want !== null && P.levelAt(m, 'B0', ms) !== want) bad.push(ms);
            }
            return [noTrip(m, P, 600), [bad.length === 0, 'Riscaldatore acceso sotto 2,3 V e spento sopra 2,7 V', bad.length ? 'sbagliato a ' + bad.slice(0, 3).join(', ') + ' ms' : 'corretto']];
          },
        },
        {
          name: 'Disturbo di 20 ms su A1', ms: 400,
          setup: m => { m.analog[0] = 2.0; m.analog[1] = t => (t >= 0.2 && t < 0.22) ? 3.0 : 2.0; },
          check: (m, ref, P) => [noTrip(m, P, 400), [P.levelAt(m, 'B0', 390) === 1, 'Il riscaldatore resta acceso', 'PB0 = ' + P.levelAt(m, 'B0', 390)]],
        },
        {
          name: 'A1 bloccato a 2,0 V (stuck-at), A0 sale', ms: 400,
          setup: m => { m.analog[0] = t => t < 0.1 ? 2.0 : 2.0 + 2 * (t - 0.1); m.analog[1] = 2.0; },
          check: (m, ref, P) => tripCheck(m, ref, P, 395),
        },
        {
          name: 'A1 in deriva lenta (+0,5 V/s)', ms: 600,
          setup: m => { m.analog[0] = 2.0; m.analog[1] = t => 2.0 + 0.5 * t; },
          check: (m, ref, P) => tripCheck(m, ref, P, 595),
        },
        {
          name: 'Entrambi i fili interrotti a 150 ms (causa comune)', ms: 350,
          setup: m => { m.analog[0] = t => t < 0.15 ? 2.0 : 0; m.analog[1] = t => t < 0.15 ? 2.02 : 0; },
          check: (m, ref, P) => tripCheck(m, ref, P, 345),
        },
      ],
      hints: [
        'Ti servono due controlli (discrepanza e campo di misura) e un contatore che dica da quanti campioni consecutivi c\'è un\'anomalia.',
        'Calcola diff = a > b ? a − b : b − a (attenzione: con uint16_t una sottrazione negativa diventa un numero enorme). Se c\'è anomalia incrementa un contatore saturato, altrimenti azzeralo.',
        'Quando il contatore arriva a 50 metti fault = 1 e da lì in poi forza PB0 = 0, PB5 = 1 a ogni giro; senza guasto usa v = (a + b) >> 1 con la stessa isteresi di prima.',
      ],
      explain: 'Lo scenario dei due fili interrotti è il più istruttivo: i canali concordano (0 V e 0 V) e solo il controllo di plausibilità scopre il guasto. Senza di esso il riscaldatore resterebbe acceso per sempre, perché «0 conteggi» sembra una temperatura bassissima.',
    },
    {
      id: 'x02-brownout', type: 'FAULT', title: 'Ripartire dopo un calo di tensione',
      text: 'Il firmware conta i pezzi (fronti di salita su D2) e li mostra in binario su PB0–PB3 (modulo 16). Il motore (PB4) parte con il pulsante su D3 (attivo basso, pull-up interno). Modifica il programma perché:\n- il conteggio sopravviva ai reset: salvalo nella EEPROM all\'indirizzo 0 a ogni pezzo e rileggilo all\'avvio (un valore > 15 vale 0);\n- dopo QUALSIASI reset il motore resti fermo fino a una nuova pressione di D3;\n- PB5 si accenda se l\'ultimo reset è stato un brown-out e resti spento dopo gli altri reset (leggi e azzera MCUSR).',
      starter: X02_BO_STARTER,
      solution: X02_BO_SOL,
      scenarios: [
        {
          name: 'Accensione, pezzi, brown-out a 160 ms, reset esterno a 400 ms', ms: 470,
          setup: m => { pieces(m, [20, 50, 80, 110, 140, 300, 330]); startBtn(m, 10); dip(m, 160); startBtn(m, 250); m.atMs(400, mm => mm.resetFrom('external')); },
          check: (m, ref, P) => [
            boCheck(m, P, 150, { count: 5, motor: 1, bo: 0 }, 'prima del calo'),
            boCheck(m, P, 200, { count: 5, motor: 0, bo: 1 }, 'dopo il brown-out'),
            boCheck(m, P, 360, { count: 7, motor: 1, bo: 1 }, 'dopo la nuova marcia'),
            boCheck(m, P, 460, { count: 7, motor: 0, bo: 0 }, 'dopo il reset esterno'),
          ],
        },
        {
          name: 'EEPROM con un valore salvato in precedenza', ms: 200,
          setup: m => { m.eeprom.mem[0] = 9; pieces(m, [60]); dip(m, 120); },
          check: (m, ref, P) => [
            boCheck(m, P, 40, { count: 9, motor: 0, bo: 0 }, 'all\'accensione (motore mai avviato)'),
            boCheck(m, P, 180, { count: 10, motor: 0, bo: 1 }, 'dopo il brown-out'),
          ],
        },
      ],
      hints: [
        'Tre cose da aggiungere: lettura di MCUSR all\'avvio, lettura/scrittura della EEPROM, run che parte da 0.',
        'La scrittura in EEPROM richiede la sequenza temporizzata: aspetta EEPE = 0, scrivi EEAR ed EEDR, poi EECR |= (1 << EEMPE) e subito EECR |= (1 << EEPE). Per leggere: EEAR, poi EECR |= (1 << EERE), poi EEDR.',
        'All\'inizio di main: uint8_t cause = MCUSR; MCUSR = 0; poi PB5 = (cause & (1 << BORF)) ? 1 : 0. Il conteggio letto dalla EEPROM va riportato a 0 se è maggiore di 15.',
      ],
      explain: 'Il reset esterno finale smaschera chi non azzera MCUSR: BORF resterebbe a 1 e il LED segnalerebbe un brown-out che non c\'è stato. Il secondo scenario parte con una EEPROM già scritta, così un conteggio che riparte sempre da 0 non può passare.',
    },
    {
      id: 'x02-predict', type: 'PREDICT', title: 'Mediana e votazione',
      text: 'Il programma applica la mediana di tre canali analogici (l\'equivalente di 2oo3 per le misure) e due votazioni booleane. Prevedi il valore finale delle variabili globali, poi controlla nella vista «Memoria».',
      program: `#include <avr/io.h>
#include <stdint.h>

uint16_t m1, m2;
uint8_t v2oo3, v1oo2, v2oo2;

static uint16_t median3(uint16_t a, uint16_t b, uint16_t c) {
    uint16_t t;
    if (a > b) { t = a; a = b; b = t; }
    if (b > c) { b = c; }
    if (a > b) { b = a; }
    return b;
}

int main(void) {
    m1 = median3(512, 1023, 498);     // il canale 2 è bloccato a fondo scala
    m2 = median3(0, 301, 297);        // il canale 1 ha il filo interrotto
    uint8_t a = 0, b = 1, c = 0;      // richieste di intervento dei tre canali
    v2oo3 = (a & b) | (a & c) | (b & c);
    v1oo2 = a | b;
    v2oo2 = a & b;
    while (1) { }
}`,
      ms: 1,
      ask: [
        { label: 'm1', value: (m, P) => P.variable(m, 'm1') },
        { label: 'm2', value: (m, P) => P.variable(m, 'm2') },
        { label: 'v2oo3 (0 o 1)', value: (m, P) => P.variable(m, 'v2oo3') },
        { label: 'v1oo2 (0 o 1)', value: (m, P) => P.variable(m, 'v1oo2') },
        { label: 'v2oo2 (0 o 1)', value: (m, P) => P.variable(m, 'v2oo2') },
      ],
      hints: ['La mediana di tre numeri è quello che sta in mezzo quando li metti in ordine.', 'Ordina: (498, 512, 1023) e (0, 297, 301). Per le votazioni conta quanti canali chiedono l\'intervento.', 'm1 = 512, m2 = 297; un solo canale su tre chiede l\'intervento: 2oo3 → 0, 1oo2 (a, b) → 1, 2oo2 (a, b) → 0.'],
      explain: 'La mediana ignora un canale guasto in qualunque direzione, senza sapere quale sia: è il motivo per cui le misure critiche usano tre trasmettitori. Le tre votazioni mostrano il compromesso: 1oo2 interviene anche per un solo canale (sicuro, ma più fermi macchina), 2oo2 non interviene (disponibile, ma un canale guasto «muto» basta a perdere la funzione).',
    },
    {
      id: 'x02-datasheet', type: 'DATASHEET', title: 'Le soglie del brown-out',
      text: 'Apri il datasheet dell\'ATmega328P: tabella «BODLEVEL Fuse Coding» nel capitolo «Electrical Characteristics» e registro MCUSR nel capitolo «System Control and Reset».',
      ask: [
        { label: 'V_BOT tipica con BODLEVEL2..0 = 101 (V)', value: () => 2.7, tol: 0.01 },
        { label: 'V_BOT tipica con BODLEVEL2..0 = 100 (V)', value: () => 4.3, tol: 0.01 },
        { label: 'Posizione del bit BORF in MCUSR (0–7)', value: () => ESE.ATMEGA328P.regs.find(r => r.name === 'MCUSR').bits.BORF },
      ],
      hints: ['I fuse BODLEVEL sono tre bit; 111 vuol dire BOD disattivato.', 'Le tre soglie disponibili sono vicine a 1,8 V, 2,7 V e 4,3 V. Nel registro MCUSR i flag sono in ordine PORF, EXTRF, BORF, WDRF.', '101 → 2,7 V tipici; 100 → 4,3 V tipici; BORF è il bit 2.'],
      explain: 'Una scheda a 5 V e 16 MHz va protetta con la soglia a 4,3 V: il datasheet garantisce 10 MHz da 2,7 V e 20 MHz da 4,5 V, con una retta in mezzo (grafico «Maximum Frequency vs. VCC»): a 16 MHz servono circa 3,8 V, quindi a 2,7 V la CPU potrebbe già sbagliare. L\'emulatore assume la soglia di 2,7 V.',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'led', 'resistori', 'breadboard', 'potenziometro'],
    safety: ['Due potenziometri da 10 kΩ fra 5 V e GND simulano i due sensori: nessuna tensione esterna sugli ingressi analogici.', 'Il «riscaldatore» è un LED con resistore: nessun carico reale.', 'Non provocare cali di tensione con alimentatori di laboratorio sulla scheda collegata al PC.'],
    steps: ['Collega i cursori dei due potenziometri ad A0 e A1 e carica la soluzione di x02-vote.', 'Porta i due cursori alla stessa posizione; poi ruotane uno lentamente fino all\'allarme.', 'Premi reset; stacca il filo del cursore di A0 (lascialo libero): che cosa legge l\'ADC su un ingresso flottante?', 'Aggiungi una resistenza da 100 kΩ fra A0 e GND (pull-down) e ripeti: ora il filo staccato porta a 0 V e il controllo di plausibilità interviene sempre.'],
    measure: [{ key: 'dv', label: 'Differenza fra i cursori all\'intervento', unit: 'V' }],
    compare: m => [`Tolleranza del firmware: 41 conteggi ≈ ${(41 * 5 / 1024).toFixed(3)} V. Hai misurato ${m.dv} V: la differenza dipende dalla tensione reale di AVCC, che sulla scheda alimentata da USB è spesso un po' sotto 5 V.`],
  },
  next: 'x03 protegge il firmware stesso (CRC dell\'immagine) e introduce le norme; i03 usa la stessa logica di plausibilità in un impianto co-simulato; f04 approfondisce la configurazione persistente.',
});

// ───────────────────────────── x03 ─────────────────────────────
// Immagine «applicativa» di prova e suoi controlli, calcolati qui (non scritti a mano)
const IMG = [0x0C, 0x94, 0x34, 0x00, 0x0C, 0x94, 0x51, 0x00, 0x11, 0x24, 0x1F, 0xBE, 0xCF, 0xEF, 0xD8, 0xE0,
  0xDE, 0xBF, 0xCD, 0xBF, 0x25, 0x9A, 0x2D, 0x9A, 0x8F, 0xEF, 0x95, 0xE0, 0x01, 0x97, 0xF1, 0xF7];
function crc16ccitt(bytes) {
  let crc = 0xFFFF;
  for (const b of bytes) { crc ^= b << 8; for (let i = 0; i < 8; i++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xFFFF : (crc << 1) & 0xFFFF; }
  return crc;
}
const IMG_CRC = crc16ccitt(IMG), IMG_SUM = IMG.reduce((a, b) => (a + b) & 0xFF, 0);
const hex4 = v => '0x' + v.toString(16).toUpperCase().padStart(4, '0');
const imgDecl = `#define IMAGE_LEN 32
#define IMAGE_CRC ${hex4(IMG_CRC)}      // CRC-16/CCITT-FALSE calcolato al momento della build
#define IMAGE_SUM ${hex2(IMG_SUM)}        // somma a 8 bit dei byte

const uint8_t app_image[IMAGE_LEN] PROGMEM = {
    ${IMG.slice(0, 16).map(hex2).join(', ')},
    ${IMG.slice(16).map(hex2).join(', ')}
};`;
// Accesso ai byte dell'immagine nella Flash dell'emulatore (la Flash è un array di parole a 16 bit)
function imgAddr(m) { const g = m.program && m.program.debug.globals.find(x => x.name === 'app_image'); return g ? g.addr : null; }
function flashByte(m, a, v) {
  const w = m.cpu.flash[a >> 1], sh = (a & 1) * 8;
  if (v === undefined) return (w >> sh) & 0xFF;
  m.cpu.flash[a >> 1] = (w & ~(0xFF << sh)) | ((v & 0xFF) << sh); m.cpu.dec.fill(undefined);
}
const corrupt = fn => m => { const a = imgAddr(m); if (a === null) { m._noimg = true; return; } fn(m, a); };
const bootCheck = (wantOk) => (m, ref, P) => {
  if (m._noimg) return [[false, 'La tabella deve chiamarsi app_image', 'non trovata']];
  const run = P.levelAt(m, 'B0', 18), alarm = P.levelAt(m, 'B5', 18);
  return [[wantOk ? (run === 1 && alarm === 0) : (run === 0 && alarm === 1), wantOk ? 'Immagine integra: PB0 = 1, PB5 = 0' : 'Immagine corrotta: PB0 = 0, PB5 = 1', `PB0 = ${run}, PB5 = ${alarm}`]];
};

const X03_CRC_SOL = `#include <avr/io.h>
#include <avr/pgmspace.h>
#include <stdint.h>

${imgDecl}

static uint16_t crc16_ccitt(uint16_t len) {
    uint16_t crc = 0xFFFF;
    for (uint16_t i = 0; i < len; i++) {
        crc ^= (uint16_t)pgm_read_byte(&app_image[i]) << 8;
        for (uint8_t b = 0; b < 8; b++) {
            if (crc & 0x8000) crc = (crc << 1) ^ 0x1021;
            else crc = crc << 1;
        }
    }
    return crc;
}

int main(void) {
    DDRB = (1 << DDB0) | (1 << DDB5);
    if (crc16_ccitt(IMAGE_LEN) != IMAGE_CRC) {
        PORTB = (1 << PB5);            // immagine corrotta: l'applicazione non parte
        while (1) { }
    }
    PORTB = (1 << PB0);                // integrità verificata
    while (1) { }
}`;

const X03_CRC_STARTER = `#include <avr/io.h>
#include <avr/pgmspace.h>
#include <stdint.h>

${imgDecl}

static uint8_t sum8(uint16_t len) {
    uint8_t s = 0;
    for (uint16_t i = 0; i < len; i++) s += pgm_read_byte(&app_image[i]);
    return s;
}

int main(void) {
    DDRB = (1 << DDB0) | (1 << DDB5);
    if (sum8(IMAGE_LEN) != IMAGE_SUM) {   // TODO: sostituire con il CRC-16
        PORTB = (1 << PB5);
        while (1) { }
    }
    PORTB = (1 << PB0);
    while (1) { }
}`;

// Regola «nessun effetto collaterale nelle condizioni di if/while» (MISRA C:2012, regole 13.x):
// estrae la condizione con le parentesi bilanciate e cerca ++, -- o assegnamenti.
const sideEffectInCondition = {
  test(src) {
    const re = /\b(if|while)\s*\(/g; let mt;
    while ((mt = re.exec(src))) {
      let i = re.lastIndex, depth = 1; const start = i;
      while (i < src.length && depth) { if (src[i] === '(') depth++; else if (src[i] === ')') depth--; i++; }
      const cond = src.slice(start, i - 1);
      if (/\+\+|--/.test(cond) || /(^|[^=!<>])=(?!=)/.test(cond)) return true;
    }
    return false;
  },
};

const X03_MISRA_STARTER = `#include <avr/io.h>
#include <stdint.h>

static uint16_t adc_read(void) {
    ADCSRA |= (1 << ADSC);
    while (ADCSRA & (1 << ADSC)) { }
    return ADC;
}

int main(void) {
    DDRB = (1 << DDB0) | (1 << DDB1);      // PB0: livello >= 50 %, PB1: allarme >= 90 %
    ADMUX = (1 << REFS0);
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
    uint16_t raw;
    uint8_t percent;
    uint8_t hi_count = 0;
    while (1) {
        if ((raw = adc_read()) > 1023) continue;
        percent = raw * 100 / 1023;
        if (percent >= 50) PORTB |= (1 << PB0); else PORTB &= ~(1 << PB0);
        if (percent >= 90 && ++hi_count >= 3) {   // allarme dopo 3 campioni consecutivi
            PORTB |= (1 << PB1);
        } else {
            hi_count = 0;
            PORTB &= ~(1 << PB1);
        }
    }
}`;

const X03_MISRA_SOL = `#include <avr/io.h>
#include <stdint.h>

static uint16_t adc_read(void) {
    ADCSRA |= (1 << ADSC);
    while ((ADCSRA & (1 << ADSC)) != 0U) { }
    return ADC;
}

int main(void) {
    DDRB = (1 << DDB0) | (1 << DDB1);
    ADMUX = (1 << REFS0);
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
    uint16_t raw;
    uint8_t percent;
    uint8_t hi_count = 0U;
    while (1) {
        raw = adc_read();
        percent = (uint8_t)(((uint32_t)raw * 100UL) / 1023UL);
        if (percent >= 50U) { PORTB |= (1 << PB0); } else { PORTB &= ~(1 << PB0); }
        if (percent >= 90U) {
            if (hi_count < 255U) { hi_count++; }
        } else {
            hi_count = 0U;
        }
        if (hi_count >= 3U) { PORTB |= (1 << PB1); } else { PORTB &= ~(1 << PB1); }
    }
}`;
const misraCase = (v) => ({
  name: `Ingresso a ${String(v).replace('.', ',')} V`, ms: 30,
  setup: m => { m.analog[0] = v; },
  check: (m, ref, P) => {
    const got = [P.levelAt(m, 'B0', 29), P.levelAt(m, 'B1', 29)], want = [P.levelAt(ref, 'B0', 29), P.levelAt(ref, 'B1', 29)];
    return [[got[0] === want[0] && got[1] === want[1], `PB0 = ${want[0]}, PB1 = ${want[1]} (${Math.floor(Math.round(v * 1024 / 5) * 100 / 1023)} %)`, `PB0 = ${got[0]}, PB1 = ${got[1]}`]];
  },
});

// Tabelle delle norme (valori normativi consolidati): PFH per ora, modo ad alta domanda o continuo
const silOf = pfh => pfh >= 1e-9 && pfh < 1e-8 ? 4 : pfh < 1e-7 ? 3 : pfh < 1e-6 ? 2 : pfh < 1e-5 ? 1 : 0;
const plOf = pfh => pfh >= 1e-8 && pfh < 1e-7 ? 'e' : pfh < 1e-6 ? 'd' : pfh < 3e-6 ? 'c' : pfh < 1e-5 ? 'b' : pfh < 1e-4 ? 'a' : '-';

ESE.layer({
  id: 'x03', domain: 10, title: 'Integrità del firmware, secure boot, EMC, MISRA C e norme di sicurezza', en: 'Firmware integrity, secure boot, EMC, MISRA C and safety standards (introduction)',
  requires: ['x02', 'f05'],
  objectives: [
    'Verificare all\'avvio l\'integrità dell\'immagine del firmware con un CRC-16 e capire perché una somma non basta.',
    'Distinguere integrità (errori casuali) da autenticità (attacchi): firma digitale, catena di fiducia, root of trust.',
    'Riconoscere costrutti vietati da MISRA C (conversioni implicite, effetti collaterali nelle condizioni) e riscriverli.',
    'Orientarsi fra IEC 61508, IEC 62061, ISO 13849 e IEC 62443: che cosa regolano, SIL, PL e categorie, zone e condotti.',
  ],
  observe: {
    text: 'Il programma calcola il CRC-16 della tabella app_image nella Flash e lo confronta con quello registrato alla build. Eseguilo: D8 si accende. Poi apri la vista «Memoria» sulla Flash, cambia un solo bit della tabella e riesegui dal reset: ora si accende D13 e l\'applicazione non parte.',
    program: X03_CRC_SOL,
  },
  theory: `## L'immagine del firmware può rovinarsi
La Flash si scrive e si cancella: un aggiornamento interrotto (f05), un bit invecchiato, un errore di programmazione possono lasciare un'immagine diversa da quella rilasciata. Eseguire codice corrotto è imprevedibile, quindi il firmware (o il bootloader) **verifica l'immagine prima di avviarla**: calcola un codice di controllo su tutti i byte e lo confronta con quello calcolato al momento della build e memorizzato accanto all'immagine.

Una **somma** dei byte è debole: due byte scambiati, o un bit che sale in un byte e scende in un altro, danno la stessa somma. Il **CRC** (Cyclic Redundancy Check, n01) tratta i dati come un polinomio e ne calcola il resto della divisione per un polinomio generatore; il CRC-16/CCITT-FALSE (polinomio 0x1021, valore iniziale 0xFFFF) rileva tutti gli errori su un bit, su due bit, tutti i burst fino a 16 bit e gli scambi di byte. Per immagini grandi si usa il CRC-32.

## Integrità non è autenticità: secure boot
Il CRC protegge dagli errori **casuali**, non dagli attacchi: chi modifica il firmware ricalcola il CRC in un attimo. Per l'**autenticità** serve una **firma digitale**: il produttore calcola un hash crittografico (per esempio SHA-256) dell'immagine e lo firma con la sua chiave **privata** (ECDSA, RSA); il dispositivo verifica la firma con la chiave **pubblica**, che può essere nota a tutti ma non deve poter essere sostituita.

Il **secure boot** è una **catena di fiducia** (chain of trust): un primo codice immutabile (ROM o area protetta in scrittura) con la chiave pubblica, la **root of trust**, verifica il bootloader; il bootloader verifica l'applicazione; ogni anello si fida solo di ciò che ha verificato. Si aggiungono la protezione contro il **rollback** (impedire di installare una versione vecchia e vulnerabile) e il blocco della lettura e del debug.

> nota: l'ATmega328P **non ha** supporto hardware per il secure boot né acceleratori crittografici. Ha i **lock bit**, che impediscono di rileggere e riprogrammare la Flash con un programmatore esterno, e i boot lock bit, che proteggono la sezione del bootloader. Una verifica di firma in software è possibile ma lenta, e senza una root of trust protetta un attaccante con accesso fisico può comunque sostituire tutto. I microcontrollori più recenti (molti Cortex-M) offrono ROM di avvio con verifica della firma, memorie di chiavi e TrustZone.

## EMI ed EMC, in breve
La **compatibilità elettromagnetica** (EMC) ha due facce: l'apparecchio non deve **emettere** disturbi oltre i limiti (emissioni) e deve **resistere** a quelli dell'ambiente (immunità). In fabbrica i disturbi sono forti: scariche elettrostatiche, transitori veloci (burst) dalle commutazioni di carichi induttivi, sovratensioni (surge), campi irradiati. Le prove di immunità sono descritte dalla serie **IEC 61000-4-x** (per esempio 61000-4-2 per le scariche elettrostatiche, 61000-4-4 per i burst). L'hardware fa la parte maggiore: condensatori di disaccoppiamento da 100 nF vicino a ogni pin di alimentazione, piano di massa continuo, filtri e protezioni sugli ingressi, cavi schermati. Il firmware aiuta: filtra gli ingressi, usa timeout e watchdog, rilegge periodicamente i registri di configurazione critici, protegge i dati importanti con CRC o copie ridondanti.

## MISRA C
**MISRA C** è un insieme di linee guida (la versione di riferimento è MISRA C:2012, con emendamenti successivi) che restringe il C ai costrutti con comportamento prevedibile. Molte regole riguardano ciò che hai visto in c01:

- **conversioni implicite**: \`percent = raw * 100 / 1023;\` mescola tipi diversi e restringe il risultato senza dirlo. Con \`int\` a 16 bit, \`raw * 100\` supera 65535 quando raw > 655 e il risultato è sbagliato. MISRA chiede che il calcolo avvenga nel tipo giusto e che i restringimenti siano espliciti: \`(uint8_t)(((uint32_t)raw * 100UL) / 1023UL)\`;
- **effetti collaterali nelle condizioni**: \`if ((raw = adc_read()) > 1023)\` oppure \`if (a && ++n >= 3)\`: con la valutazione a corto circuito \`++n\` viene eseguito solo a volte, ed è facile sbagliare;
- **niente** \`goto\`, niente memoria dinamica, un solo punto di uscita consigliato, \`switch\` con \`default\`, parentesi graffe sempre.

Le regole si controllano con strumenti di **analisi statica** (q02). Una deviazione è ammessa solo se documentata e motivata.

## Le norme di sicurezza funzionale
- **IEC 61508**: la norma «madre», per sistemi elettrici, elettronici e programmabili legati alla sicurezza. Definisce il ciclo di vita di sicurezza e quattro livelli di integrità, **SIL 1–4**. Per una funzione in modo ad alta domanda o continuo, la probabilità di guasto pericoloso all'ora (PFH) deve stare in: SIL 1 da 10⁻⁶ a 10⁻⁵, SIL 2 da 10⁻⁷ a 10⁻⁶, SIL 3 da 10⁻⁸ a 10⁻⁷, SIL 4 da 10⁻⁹ a 10⁻⁸. Il SIL dipende anche dai vincoli architetturali (tolleranza ai guasti hardware, frazione di guasti sicuri) e dalle misure contro i guasti sistematici, software compreso.
- **IEC 62061**: applicazione della 61508 ai sistemi di comando delle **macchine**, fino a SIL 3.
- **ISO 13849-1**: parti dei sistemi di comando delle macchine legate alla sicurezza. Usa i **Performance Level** PL a–e (PFH: a da 10⁻⁵ a 10⁻⁴, b da 3·10⁻⁶ a 10⁻⁵, c da 10⁻⁶ a 3·10⁻⁶, d da 10⁻⁷ a 10⁻⁶, e da 10⁻⁸ a 10⁻⁷) e le **categorie** B, 1, 2, 3, 4: B e 1 a canale singolo (1 con componenti «ben provati»), 2 con test periodico, 3 ridondante (un singolo guasto non fa perdere la funzione), 4 ridondante con rilevamento dei guasti e tenendo conto del loro accumulo. Il PL risulta da categoria, MTTFd dei canali, copertura diagnostica (DC) e misure contro i guasti di causa comune.
- **IEC 62443**: **cybersecurity** dei sistemi di automazione industriale. Divide l'impianto in **zone** (gruppi di componenti con gli stessi requisiti di sicurezza) collegate da **condotti** (conduits, i canali di comunicazione controllati fra zone) e definisce i **Security Level** SL 1–4, dalla protezione contro violazioni casuali (SL 1) fino a quella contro attacchi sofisticati con molte risorse e alta motivazione (SL 4).

> nota: questo strato è un'introduzione. Progettare una funzione di sicurezza significa applicare la norma completa, con analisi dei rischi, calcoli, documentazione e validazione indipendente. **Il firmware didattico di questo corso non deve mai implementare funzioni di sicurezza reali**: un arresto di emergenza vero passa da componenti di sicurezza certificati.`,
  schematic: `
   Flash dell'ATmega328P
   ┌──────────────────────────────┐ 0x0000
   │ vettori + codice applicativo │
   │ app_image (dati PROGMEM)     │ ← CRC-16 calcolato all'avvio
   │ CRC atteso (dalla build)     │
   ├──────────────────────────────┤
   │ sezione bootloader (BOOTSZ)  │ ← protetta dai boot lock bit
   └──────────────────────────────┘ 0x7FFF
   catena di fiducia (secure boot, su MCU che lo supportano):
   ROM (root of trust, chiave pubblica) → verifica bootloader → verifica applicazione → avvio`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «Memory Programming», paragrafo «Program And Data Memory Lock Bits»', what: 'lock bit e boot lock bit: protezione dalla lettura e dalla scrittura della Flash' },
    { doc: 'IEC 61508-1', ref: 'tabelle dei livelli di integrità della sicurezza (modo a bassa domanda e ad alta domanda/continuo)', what: 'intervalli di PFD e PFH per SIL 1–4' },
    { doc: 'ISO 13849-1', ref: 'tabella dei Performance Level e requisiti delle categorie', what: 'intervalli di PFH per PL a–e, categorie B, 1, 2, 3, 4' },
    { doc: 'MISRA C:2012', ref: 'regole sul modello dei tipi essenziali e sugli effetti collaterali', what: 'conversioni implicite e condizioni con effetti collaterali' },
  ],
  terms: { 'integrità dell\'immagine': 'image integrity', 'controllo di ridondanza ciclica': 'cyclic redundancy check (CRC)', 'avvio sicuro': 'secure boot', 'catena di fiducia': 'chain of trust', 'radice di fiducia': 'root of trust', 'firma digitale': 'digital signature', 'compatibilità elettromagnetica': 'electromagnetic compatibility (EMC)', 'interferenza elettromagnetica': 'electromagnetic interference (EMI)', 'livello di integrità della sicurezza': 'safety integrity level (SIL)', 'livello di prestazione': 'performance level (PL)', 'zone e condotti': 'zones and conduits', 'effetto collaterale': 'side effect' },
  exercises: [
    {
      id: 'x03-crc', type: 'WRITE', title: 'Verifica dell\'immagine con il CRC-16', final: true,
      text: `All'avvio il firmware verifica la tabella app_image (32 byte in Flash) prima di far partire l'applicazione. Oggi usa una somma a 8 bit, che non vede lo scambio di due byte. Sostituiscila con il CRC-16/CCITT-FALSE (polinomio 0x1021, valore iniziale 0xFFFF, bit più significativo per primo, nessuna inversione finale) e confronta con IMAGE_CRC. Integra → PB0 = 1; corrotta → PB0 = 0 e PB5 = 1. Non rinominare app_image: gli scenari la corrompono direttamente nella Flash.`,
      starter: X03_CRC_STARTER,
      solution: X03_CRC_SOL,
      scenarios: [
        { name: 'Immagine integra', ms: 20, check: bootCheck(true) },
        { name: 'Un bit cambiato nel primo byte', ms: 20, setup: corrupt((m, a) => flashByte(m, a, flashByte(m, a) ^ 0x80)), check: bootCheck(false) },
        { name: 'Un bit cambiato nell\'ultimo byte', ms: 20, setup: corrupt((m, a) => flashByte(m, a + 31, flashByte(m, a + 31) ^ 0x01)), check: bootCheck(false) },
        { name: 'Due byte scambiati (somma invariata)', ms: 20, setup: corrupt((m, a) => { const x = flashByte(m, a + 3), y = flashByte(m, a + 10); flashByte(m, a + 3, y); flashByte(m, a + 10, x); }), check: bootCheck(false) },
        { name: 'Due bit compensati in byte diversi', ms: 20, setup: corrupt((m, a) => { flashByte(m, a + 5, flashByte(m, a + 5) + 1); flashByte(m, a + 20, flashByte(m, a + 20) - 1); }), check: bootCheck(false) },
      ],
      hints: [
        'Il CRC si calcola byte per byte: ogni byte entra nella parte alta del registro a 16 bit, poi si fanno 8 passi di scorrimento.',
        'crc ^= (uint16_t)pgm_read_byte(&app_image[i]) << 8; poi per 8 volte: se il bit 15 è 1, crc = (crc << 1) ^ 0x1021, altrimenti crc = crc << 1.',
        'Parti con crc = 0xFFFF, ripeti per i 32 byte e confronta il risultato con IMAGE_CRC al posto della somma.',
      ],
      explain: `Il valore atteso, ${hex4(IMG_CRC)}, è calcolato dal codice dell'esercizio con lo stesso algoritmo, come farebbe lo script di build. La somma (${hex2(IMG_SUM)}) non cambia né con lo scambio di due byte né con +1 su un byte e −1 su un altro: il CRC sì. Ricorda però che un CRC non ferma un attaccante, che lo ricalcola: per quello serve la firma.`,
    },
    {
      id: 'x03-misra', type: 'DEBUG', title: 'Una revisione secondo MISRA C',
      text: 'Il firmware legge un livello su A0, lo converte in percentuale (0–100) e accende PB0 sopra il 50 % e l\'allarme PB1 quando il livello resta ≥ 90 % per 3 campioni consecutivi. In collaudo PB0 si spegne verso il 70 % e l\'allarme non scatta mai. Riscrivi il codice eliminando i costrutti vietati da MISRA C: nessun assegnamento, ++ o -- dentro le condizioni di if e while; calcolo nel tipo giusto e restringimento esplicito con un cast (uint8_t).',
      starter: X03_MISRA_STARTER,
      solution: X03_MISRA_SOL,
      forbid: [[sideEffectInCondition, 'C\'è ancora un assegnamento, un ++ o un -- dentro la condizione di un if o di un while (MISRA C: le condizioni non devono avere effetti collaterali).']],
      require: [[/percent\s*=\s*\(uint8_t\)/, 'Il restringimento verso uint8_t deve essere esplicito: percent = (uint8_t)(...).']],
      scenarios: [misraCase(1.0), misraCase(3.0), misraCase(3.5), misraCase(4.8)],
      hints: [
        'Calcola a mano raw * 100 per raw = 716 (3,5 V): sta in 16 bit? E che cosa succede a ++hi_count quando la prima parte dell\'AND è vera ma la seconda è falsa?',
        'Il prodotto va fatto a 32 bit: (uint32_t)raw * 100UL. Per il contatore separa le due decisioni: prima aggiorna hi_count (incrementa se ≥ 90, altrimenti azzera), poi decidi l\'uscita.',
        'raw = adc_read(); percent = (uint8_t)(((uint32_t)raw * 100UL) / 1023UL); if (percent >= 90U) { if (hi_count < 255U) { hi_count++; } } else { hi_count = 0U; } if (hi_count >= 3U) ... ',
      ],
      explain: 'Due guasti reali nati da costrutti che MISRA vieta. Il prodotto in int a 16 bit va in overflow sopra raw = 655 (circa 3,2 V), quindi la percentuale crolla. Nell\'AND, il ramo else azzera hi_count proprio mentre lo si sta contando: con 1, 2 e di nuovo 0 la soglia di 3 non arriva mai. Uno strumento di analisi statica avrebbe segnalato entrambi prima del collaudo.',
    },
    {
      id: 'x03-standards', type: 'PREDICT', title: 'SIL e PL da una PFH',
      text: 'Due funzioni di sicurezza di una macchina, in modo ad alta domanda, hanno questa probabilità di guasto pericoloso all\'ora (PFH) calcolata: funzione A 4,0·10⁻⁷ /h, funzione B 2,0·10⁻⁶ /h. Considera solo la PFH (senza vincoli architetturali) e usa gli intervalli di IEC 61508 e ISO 13849-1 riportati nella teoria.',
      ask: [
        { label: 'SIL massimo compatibile con la PFH della funzione A (1–4)', value: () => silOf(4.0e-7) },
        { label: 'PL della funzione A (una lettera a–e)', value: () => plOf(4.0e-7), kind: 'text' },
        { label: 'SIL massimo compatibile con la PFH della funzione B (1–4)', value: () => silOf(2.0e-6) },
        { label: 'PL della funzione B (una lettera a–e)', value: () => plOf(2.0e-6), kind: 'text' },
      ],
      hints: ['Scrivi le PFH come potenze di 10 e cerca l\'intervallo che le contiene, estremo inferiore incluso.', '4·10⁻⁷ sta fra 10⁻⁷ e 10⁻⁶; 2·10⁻⁶ sta fra 10⁻⁶ e 10⁻⁵ per il SIL, e fra 10⁻⁶ e 3·10⁻⁶ per il PL.', 'A: SIL 2 e PL d. B: SIL 1 e PL c.'],
      explain: 'Le due scale si sovrappongono solo in parte: il PL c (da 10⁻⁶ a 3·10⁻⁶) e il PL b (da 3·10⁻⁶ a 10⁻⁵) stanno entrambi dentro il SIL 1. In un progetto vero la PFH è solo uno dei requisiti: servono anche categoria (o tolleranza ai guasti), copertura diagnostica, misure contro i guasti di causa comune e contro gli errori sistematici.',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'led', 'resistori', 'breadboard'],
    safety: ['Esperimento solo software: due LED con resistore su D8 e D13.', 'Non modificare i fuse né i lock bit della scheda: un lock bit sbagliato può impedire di riprogrammarla con il bootloader.', 'Il caricamento del firmware sulla scheda parte solo dopo la tua conferma.'],
    steps: ['Carica la soluzione di x03-crc: si accende D8.', 'Cambia un valore nella tabella app_image senza aggiornare IMAGE_CRC, ricompila e ricarica: si accende D13.', 'Ripristina il valore, scambia due byte della tabella e verifica con la versione «somma» dello starter che l\'errore non viene visto.'],
    measure: [{ key: 'tboot', label: 'Tempo di avvio misurato fra reset e accensione di D8 (con l\'oscilloscopio, facoltativo)', unit: 'ms' }],
    compare: m => [`Il CRC di 32 byte richiede pochi decimi di millisecondo; su 32 KiB di Flash diventa centinaia di millisecondi (hai misurato ${m.tboot} ms per 32 byte, incluso il ritardo di avvio del bootloader Arduino). Per immagini grandi si usa un CRC con tabella o un acceleratore hardware.`],
  },
  next: 'i01–i03 portano il firmware dentro un impianto (PLC, SCADA, simulazione); q02 riprende l\'analisi statica e il testing; q03 il processo di rilascio con versioni e checksum.',
});
})(typeof globalThis !== 'undefined' ? globalThis : this);
