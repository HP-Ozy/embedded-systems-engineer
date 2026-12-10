// Dominio 11 — Integrazione di sistema (strati i01–i03).
// Il firmware viene provato contro ingressi «di campo» (pulsanti, contatti NC, supervisore seriale)
// e, in i03, contro un modello di impianto co-simulato con l'emulatore (Software-in-the-Loop).
'use strict';
(function (G) {
const ESE = G.ESE;

const cyc = ms => Math.round(ms * 16000);
const lv = (m, P, pin, t) => P.levelAt(m, pin, t);
// Pulsante «pulito» attivo basso: premuto per holdMs, poi rilasciato (torna a 1)
const tap = (m, pin, t, holdMs = 30) => { m.atMs(t, x => x.drive(pin, 0)); m.atMs(t + holdMs, x => x.drive(pin, 1)); };

// ───────────────────────────── i01 ─────────────────────────────
const I01_SOL = `#include <avr/io.h>
#include <stdint.h>

#define T_RUN_MS 500                       // preset del TON della lampada «a regime»

int main(void) {
    DDRB = (1 << DDB0) | (1 << DDB1);      // PB0 = KM1 (motore), PB1 = H1 (lampada a regime)
    PORTD |= (1 << PD2) | (1 << PD3) | (1 << PD4);   // pull-up sugli ingressi
    TCCR0A = (1 << WGM01);                 // Timer0 CTC: OCF0A ogni 1 ms
    OCR0A = 249;
    TCCR0B = (1 << CS01) | (1 << CS00);
    uint8_t motor = 0, lamp = 0;
    uint16_t ton_et = 0;                   // tempo trascorso del TON (ms)
    while (1) {
        // 1) lettura dell'immagine degli ingressi: una sola lettura per ciclo
        uint8_t in = PIND;
        uint8_t start = !(in & (1 << PD2));        // S1 marcia, NA verso GND: premuto = 0
        uint8_t stop_ok = !(in & (1 << PD3));      // S0 arresto, NC verso GND: chiuso = 0
        uint8_t th_ok = !(in & (1 << PD4));        // F1 termico, NC verso GND
        uint8_t tick = 0;
        if (TIFR0 & (1 << OCF0A)) { TIFR0 = (1 << OCF0A); tick = 1; }
        // 2) esecuzione della logica (rung del Ladder)
        motor = (start || motor) && stop_ok && th_ok;      // autoritenuta
        if (!motor) ton_et = 0;
        else if (tick && ton_et < T_RUN_MS) ton_et++;
        lamp = (ton_et >= T_RUN_MS);
        // 3) scrittura dell'immagine delle uscite: una sola scrittura per ciclo
        uint8_t out = PORTB & ~((1 << PB0) | (1 << PB1));
        if (motor) out |= (1 << PB0);
        if (lamp) out |= (1 << PB1);
        PORTB = out;
    }
}`;

const I01_STARTER = `#include <avr/io.h>
#include <stdint.h>

#define T_RUN_MS 500

int main(void) {
    DDRB = (1 << DDB0) | (1 << DDB1);      // PB0 = KM1 (motore), PB1 = H1 (lampada a regime)
    PORTD |= (1 << PD2) | (1 << PD3) | (1 << PD4);
    TCCR0A = (1 << WGM01);
    OCR0A = 249;
    TCCR0B = (1 << CS01) | (1 << CS00);
    uint8_t motor = 0;
    while (1) {
        uint8_t in = PIND;
        uint8_t start = !(in & (1 << PD2));
        uint8_t stop_ok = !(in & (1 << PD3));
        motor = start && stop_ok;          // TODO: autoritenuta, termico, TON della lampada
        if (motor) PORTB |= (1 << PB0); else PORTB &= ~(1 << PB0);
    }
}`;

const I01_TOF_STARTER = `#include <avr/io.h>
#include <stdint.h>

#define T_OFF_MS 300                       // il ventilatore resta acceso 300 ms dopo l'arresto

int main(void) {
    DDRB = (1 << DDB2);                    // PB2 = ventilatore
    TCCR0A = (1 << WGM01);
    OCR0A = 249;
    TCCR0B = (1 << CS01) | (1 << CS00);
    uint8_t fan = 0;
    uint8_t et = 0;
    while (1) {
        uint8_t in = (PIND >> PD5) & 1;    // motore in marcia (dal contatto ausiliario)
        uint8_t tick = 0;
        if (TIFR0 & (1 << OCF0A)) { TIFR0 = (1 << OCF0A); tick = 1; }
        if (in) {
            fan = 1;
        } else if (fan) {
            if (tick && et < T_OFF_MS) et++;
            if (et >= T_OFF_MS) fan = 0;
        }
        if (fan) PORTB |= (1 << PB2); else PORTB &= ~(1 << PB2);
    }
}`;

const I01_TOF_SOL = `#include <avr/io.h>
#include <stdint.h>

#define T_OFF_MS 300

int main(void) {
    DDRB = (1 << DDB2);
    TCCR0A = (1 << WGM01);
    OCR0A = 249;
    TCCR0B = (1 << CS01) | (1 << CS00);
    uint8_t fan = 0;
    uint16_t et = 0;                       // 300 non sta in 8 bit
    while (1) {
        uint8_t in = (PIND >> PD5) & 1;
        uint8_t tick = 0;
        if (TIFR0 & (1 << OCF0A)) { TIFR0 = (1 << OCF0A); tick = 1; }
        if (in) {
            fan = 1;
            et = 0;                        // ingresso vero: il TOF si ricarica
        } else if (fan) {
            if (tick && et < T_OFF_MS) et++;
            if (et >= T_OFF_MS) fan = 0;
        }
        if (fan) PORTB |= (1 << PB2); else PORTB &= ~(1 << PB2);
    }
}`;
const pulse = (m, pin, from, to) => { m.atMs(from, x => x.drive(pin, 1)); m.atMs(to, x => x.drive(pin, 0)); };

ESE.layer({
  id: 'i01', domain: 11, title: 'PLC, ciclo di scansione, Ladder e Structured Text', en: 'PLC, scan cycle, Ladder and Structured Text',
  requires: ['f01', 'p02'],
  objectives: [
    'Spiegare il ciclo di scansione di un PLC: immagine degli ingressi, esecuzione della logica, immagine delle uscite.',
    'Tradurre un circuito Ladder (autoritenuta, contatti NA e NC) e il suo equivalente in Structured Text in C sull\'AVR.',
    'Emulare i temporizzatori TON e TOF con una base dei tempi da 1 ms.',
    'Cablare arresti e protezioni con contatti NC, così un filo interrotto ferma la macchina.',
  ],
  observe: {
    text: 'Il programma è un ciclo di scansione «alla PLC». Premi il pulsante di marcia su D2 (tieni D3 e D4 collegati a GND: sono contatti NC chiusi): il motore su D8 si accende e resta acceso anche quando rilasci. Dopo 500 ms si accende la lampada «a regime» su D9. Staccando D3 da GND (come se il filo dell\'arresto si rompesse) il motore si ferma.',
    program: I01_SOL,
  },
  theory: `## Il PLC
Il **PLC** (Programmable Logic Controller, controllore logico programmabile) è il calcolatore industriale che comanda le macchine. Nato negli anni '60 per sostituire i quadri a relè, è un microcontrollore robusto con ingressi e uscite a 24 V isolati, un sistema operativo che garantisce un comportamento ciclico deterministico e linguaggi di programmazione standardizzati dalla norma **IEC 61131-3**: Ladder Diagram (LD), Function Block Diagram (FBD), Structured Text (ST), Sequential Function Chart (SFC) e Instruction List (IL, dichiarato obsoleto nella terza edizione).

## Il ciclo di scansione
Un PLC esegue sempre lo stesso ciclo (scan cycle):

\`\`\`
┌──► 1. legge TUTTI gli ingressi e li copia nell'immagine di processo (%I)
│    2. esegue il programma dall'inizio alla fine, usando solo l'immagine
│    3. copia l'immagine delle uscite (%Q) sui morsetti fisici
└──── diagnostica, comunicazione, poi di nuovo
\`\`\`

Il motivo è la **coerenza**: durante l'esecuzione della logica gli ingressi non cambiano, anche se il pulsante viene premuto a metà. Se il programma leggesse \`PIND\` in punti diversi, due rung potrebbero vedere valori diversi dello stesso ingresso. Allo stesso modo le uscite cambiano tutte insieme alla fine del ciclo. Il **tempo di ciclo** (scan time) è tipicamente di qualche millisecondo; un ingresso più breve del tempo di ciclo può non essere visto (per gli impulsi veloci ci sono ingressi a interruzione o contatori veloci). Un watchdog di ciclo ferma il PLC se la scansione supera un tempo massimo.

Sull'AVR lo stesso schema è un super loop: una lettura di \`PIND\` all'inizio, la logica su variabili, una scrittura di \`PORTB\` alla fine.

## Ladder: logica a contatti
Il Ladder disegna la logica come un quadro elettrico: due barre verticali di alimentazione e dei rung orizzontali. \`--| |--\` è un contatto normalmente aperto (passa se la variabile è 1), \`--|/|--\` un contatto normalmente chiuso (passa se è 0), \`--( )--\` una bobina (scrive la variabile). Serie = AND, parallelo = OR.

Il circuito più famoso è la **marcia-arresto con autoritenuta**:

\`\`\`
     S1 marcia    S0 arresto   F1 termico      KM1
 ──┬──| |──┬───────| |──────────| |──────────( )──
   │  KM1  │
   └──| |──┘
\`\`\`

Il contatto di KM1 in parallelo alla marcia «tiene» la bobina dopo il rilascio del pulsante. Attenzione: S0 e F1 sono contatti fisici **NC** (chiusi a riposo), quindi nel programma compaiono come contatti **NA** del loro ingresso: l'ingresso vale 1 quando tutto è a posto. Se il filo si rompe, l'ingresso va a 0 e il motore si ferma: è il principio de-energize to trip di x01. In C, con gli ingressi verso GND e pull-up:

\`\`\`
motor = (start || motor) && stop_ok && th_ok;
\`\`\`

## Structured Text
Lo stesso rung in ST, il linguaggio testuale simile al Pascal:

\`\`\`
KM1 := (S1 OR KM1) AND S0_OK AND F1_OK;
T_RUN(IN := KM1, PT := T#500MS);
H1 := T_RUN.Q;
\`\`\`

\`:=\` è l'assegnamento, \`AND OR NOT XOR\` gli operatori booleani, \`T#500MS\` una costante di tempo.

## Temporizzatori
- **TON** (ritardo all'eccitazione): Q diventa 1 quando IN è rimasto a 1 per il tempo PT; IN a 0 azzera tutto.
- **TOF** (ritardo alla diseccitazione): Q diventa 1 subito con IN e torna a 0 solo dopo che IN è rimasto a 0 per PT; se IN torna a 1 il conteggio riparte.
- **TP** (impulso): Q resta a 1 per PT a partire dal fronte di salita di IN.

Si emulano con un contatore di millisecondi ET (elapsed time) aggiornato da una base dei tempi. Qui il flag OCF0A del Timer0 in CTC si alza ogni 1 ms e il ciclo di scansione lo legge e lo azzera (scrivendo 1): niente interruzioni, come nel modello PLC più semplice. Il tipo di ET deve contenere il preset: 300 ms non stanno in un \`uint8_t\`.

> nota: un PLC vero ha ingressi a 24 V con filtri e isolamento galvanico, e uscite a transistor o relè. **Mai** collegare segnali a 24 V direttamente ai pin dell'ATmega328P: servono interfacce come quelle di s04 (partitori, optoisolatori). Negli esercizi i «contatti» sono pulsanti verso GND a 5 V.`,
  schematic: `
           ATmega328P (pull-up interni)
   S1 marcia (NA)   ── PD2 (D2) ──┐
   S0 arresto (NC)  ── PD3 (D3) ──┤── GND attraverso i contatti
   F1 termico (NC)  ── PD4 (D4) ──┘
   KM1 ausiliario   ── PD5 (D5)        (esercizio TOF, attivo alto)
                       PB0 (D8) ── KM1 bobina (tramite transistor/relè, mai diretto)
                       PB1 (D9) ── H1 lampada «a regime»
                       PB2 (D10) ── ventilatore (esercizio TOF)`,
  datasheet: [
    { doc: 'IEC 61131-3', ref: 'linguaggi LD, FBD, ST, SFC; blocchi funzionali standard TON, TOF, TP, R_TRIG, F_TRIG', what: 'semantica dei temporizzatori e dei contatti' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «8-bit Timer/Counter0 with PWM», paragrafo «Clear Timer on Compare Match (CTC) Mode» e registro TIFR0', what: 'flag OCF0A e come si azzera scrivendo 1' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «I/O-Ports», paragrafo «Configuring the Pin»', what: 'pull-up interni per gli ingressi da contatti verso GND' },
  ],
  terms: { 'controllore logico programmabile': 'programmable logic controller (PLC)', 'ciclo di scansione': 'scan cycle', 'immagine di processo': 'process image', 'tempo di ciclo': 'scan time', 'autoritenuta': 'self-holding / latching circuit', 'contatto normalmente aperto': 'normally open (NO) contact', 'contatto normalmente chiuso': 'normally closed (NC) contact', 'ritardo all\'eccitazione': 'on-delay timer (TON)', 'ritardo alla diseccitazione': 'off-delay timer (TOF)', 'testo strutturato': 'Structured Text (ST)' },
  exercises: [
    {
      id: 'i01-predict', type: 'PREDICT', title: 'Dal Structured Text alle uscite',
      text: 'Il programma è la traduzione in C di queste righe ST, con gli ingressi letti una volta all\'inizio della scansione:\nA := NOT %IX0.2;  B := %IX0.3;  C := %IX0.4;\nQ0 := A AND NOT B;\nQ1 := (A OR C) AND B;\nQ2 := NOT (A AND B) OR C;\nAl momento della lettura: D2 è collegato a GND (pulsante premuto), D3 è a 1, D4 è a 0. Prevedi le uscite PB0, PB1, PB2.',
      program: `#include <avr/io.h>
#include <stdint.h>

int main(void) {
    DDRB = 0x07;
    PORTD |= (1 << PD2);
    while (1) {
        uint8_t in = PIND;                 // immagine degli ingressi
        uint8_t a = !(in & (1 << PD2));
        uint8_t b = (in >> PD3) & 1;
        uint8_t c = (in >> PD4) & 1;
        uint8_t q0 = a && !b;
        uint8_t q1 = (a || c) && b;
        uint8_t q2 = !(a && b) || c;
        PORTB = (uint8_t)(q0 | (q1 << 1) | (q2 << 2));   // immagine delle uscite
    }
}`,
      ms: 5,
      setup: m => { m.drive('D2', 0); m.drive('D3', 1); m.drive('D4', 0); },
      ask: [
        { label: 'PB0 (Q0)', value: (m, P) => P.levelAt(m, 'B0', 5) },
        { label: 'PB1 (Q1)', value: (m, P) => P.levelAt(m, 'B1', 5) },
        { label: 'PB2 (Q2)', value: (m, P) => P.levelAt(m, 'B2', 5) },
      ],
      hints: ['Prima ricava A, B e C: attenzione al NOT su A, perché il pulsante premuto porta il pin a 0.', 'A = 1, B = 1, C = 0. Ora valuta ogni espressione come una serie (AND) e un parallelo (OR) di contatti.', 'Q0 = 1 AND 0 = 0; Q1 = (1 OR 0) AND 1 = 1; Q2 = NOT(1) OR 0 = 0.'],
      explain: 'Le tre righe ST corrispondono a tre rung Ladder. Il NOT davanti all\'ingresso del pulsante esiste solo perché il pulsante è cablato verso GND con pull-up: nel PLC la scheda di ingresso a 24 V fornisce già 1 quando il pulsante è premuto.',
    },
    {
      id: 'i01-write', type: 'WRITE', title: 'Marcia-arresto con autoritenuta e TON', final: true,
      text: 'Scrivi il ciclo di scansione completo (ingressi con pull-up, contatti verso GND):\n- S1 marcia NA su D2 (premuto = 0); S0 arresto NC su D3 e F1 termico NC su D4 (a posto = 0, aperto o filo rotto = 1).\n- KM1 (PB0) := (S1 OR KM1) AND S0 a posto AND F1 a posto.\n- H1 (PB1): TON con PT = 500 ms su KM1.\n- Leggi PIND una sola volta per scansione e scrivi PORTB una sola volta. Base dei tempi: flag OCF0A del Timer0 (già configurato).',
      starter: I01_STARTER,
      solution: I01_SOL,
      scenarios: [
        {
          name: 'Marcia, autoritenuta, lampada, arresto', ms: 900,
          setup: m => { m.drive('D2', 1); m.drive('D3', 0); m.drive('D4', 0); tap(m, 'D2', 20); m.atMs(800, x => x.drive('D3', 1)); m.atMs(830, x => x.drive('D3', 0)); },
          check: (m, ref, P) => {
            const on = P.firstEdgeAfter(m, 'B0', 0, 1), lamp = P.firstEdgeAfter(m, 'B1', 0, 1);
            const dl = on !== null && lamp !== null ? lamp - on : null;
            return [
              [lv(m, P, 'B0', 300) === 1, 'Il motore resta acceso dopo il rilascio di S1 (autoritenuta)', 'PB0 = ' + lv(m, P, 'B0', 300)],
              [dl !== null && Math.abs(dl - 500) <= 3, 'H1 si accende 500 ms dopo KM1 (± 3 ms)', dl === null ? 'H1 mai acceso' : P.fmt(dl, 1) + ' ms'],
              [lv(m, P, 'B0', 880) === 0 && lv(m, P, 'B1', 880) === 0, 'S0 ferma il motore e spegne H1; al rilascio non riparte', `PB0 = ${lv(m, P, 'B0', 880)}, PB1 = ${lv(m, P, 'B1', 880)}`],
            ];
          },
        },
        {
          name: 'Filo dell\'arresto interrotto', ms: 200,
          setup: m => { m.drive('D2', 1); m.drive('D3', null); m.drive('D4', 0); tap(m, 'D2', 20, 100); },
          check: (m, ref, P) => [[P.edges(m, 'B0', 0, 200).filter(e => e.level === 1).length === 0, 'Con S0 scollegato la marcia non parte', 'PB0 = ' + lv(m, P, 'B0', 60)]],
        },
        {
          name: 'Intervento del termico a 300 ms, poi nuova marcia', ms: 600,
          setup: m => { m.drive('D2', 1); m.drive('D3', 0); m.drive('D4', 0); tap(m, 'D2', 20); m.atMs(300, x => x.drive('D4', 1)); tap(m, 'D2', 400); },
          check: (m, ref, P) => [
            [lv(m, P, 'B0', 250) === 1 && lv(m, P, 'B0', 310) === 0, 'Il termico ferma il motore', `PB0 a 250 ms = ${lv(m, P, 'B0', 250)}, a 310 ms = ${lv(m, P, 'B0', 310)}`],
            [lv(m, P, 'B0', 420) === 0 && P.edges(m, 'B1', 0, 600).filter(e => e.level === 1).length === 0, 'Con il termico aperto la marcia non riparte, H1 mai acceso (KM1 è durato meno di 500 ms)', `PB0 a 420 ms = ${lv(m, P, 'B0', 420)}`],
          ],
        },
      ],
      hints: [
        'L\'autoritenuta è un OR fra il pulsante e lo stato attuale della bobina; i contatti di arresto vanno in serie (AND).',
        'Con contatti NC verso GND, «a posto» vuol dire bit a 0: stop_ok = !(in & (1 << PD3)). Il TON è un contatore uint16_t che cresce di 1 a ogni tick finché KM1 è vero e torna a 0 quando KM1 è falso.',
        'tick: if (TIFR0 & (1 << OCF0A)) { TIFR0 = (1 << OCF0A); tick = 1; }. motor = (start || motor) && stop_ok && th_ok; if (!motor) et = 0; else if (tick && et < 500) et++; lamp = et >= 500; poi una sola scrittura di PORTB.',
      ],
      explain: 'È il primo programma che ogni tecnico di automazione scrive su un PLC. Lo scenario del filo interrotto mostra perché arresti e protezioni sono contatti NC: un guasto del cablaggio porta allo stato sicuro invece di rendere inefficace il pulsante.',
    },
    {
      id: 'i01-debug', type: 'DEBUG', title: 'Il TOF del ventilatore',
      text: 'Il ventilatore di raffreddamento (PB2) deve accendersi con il motore (D5 a 1) e restare acceso 300 ms dopo che il motore si è fermato (TOF, PT = 300 ms). Se il motore riparte prima dello scadere, il conteggio deve ricominciare da capo al successivo arresto. Oggi il ventilatore non si spegne mai. Trova i due errori.',
      starter: I01_TOF_STARTER,
      solution: I01_TOF_SOL,
      scenarios: [
        {
          name: 'Un ciclo di marcia', ms: 600,
          setup: m => { m.drive('D5', 0); pulse(m, 'D5', 20, 200); },
          check: (m, ref, P) => {
            const off = P.firstEdgeAfter(m, 'B2', 201, 0), d = off === null ? null : off - 200;
            return [[d !== null && Math.abs(d - 300) <= 3, 'Ventilatore spento 300 ms dopo l\'arresto (± 3 ms)', d === null ? 'non si spegne' : P.fmt(d, 1) + ' ms']];
          },
        },
        {
          name: 'Ripartenza durante il ritardo', ms: 800,
          setup: m => { m.drive('D5', 0); pulse(m, 'D5', 20, 100); pulse(m, 'D5', 250, 300); },
          check: (m, ref, P) => {
            const off = P.firstEdgeAfter(m, 'B2', 101, 0), d = off === null ? null : off - 300;
            return [
              [P.levelAt(m, 'B2', 240) === 1, 'Durante la pausa di 150 ms il ventilatore resta acceso', 'PB2 = ' + P.levelAt(m, 'B2', 240)],
              [d !== null && Math.abs(d - 300) <= 3, 'Spento 300 ms dopo il SECONDO arresto (± 3 ms)', d === null ? 'non si spegne' : P.fmt(d, 1) + ' ms dopo il secondo arresto'],
            ];
          },
        },
      ],
      hints: [
        'Quanto vale al massimo una variabile uint8_t? E che cosa succede a et quando il motore riparte?',
        'et < 300 è sempre vero per un uint8_t: il confronto non arriva mai. Inoltre et non torna a zero quando IN torna a 1.',
        'Dichiara uint16_t et e aggiungi et = 0 nel ramo if (in).',
      ],
      explain: 'Due errori tipici della traduzione di un blocco funzionale IEC 61131-3 in C: il tipo del tempo trascorso troppo piccolo per il preset (nei PLC il tipo TIME è a 32 bit) e la mancata ricarica del temporizzatore quando l\'ingresso torna vero.',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'pulsanti', 'led', 'resistori', 'breadboard'],
    safety: ['Pulsanti verso GND con i pull-up interni: nessuna tensione esterna, mai segnali a 24 V sui pin.', 'KM1 e H1 sono LED con resistore da 330 Ω: nessun contattore reale.', 'Il caricamento del firmware sulla scheda parte solo dopo la tua conferma.'],
    steps: ['Monta un pulsante fra D2 e GND (marcia) e un ponticello fra D3 e GND che fa da contatto NC di arresto; un altro ponticello fra D4 e GND (termico).', 'Carica la soluzione di i01-write e premi la marcia: KM1 si accende e resta acceso, H1 dopo mezzo secondo.', 'Togli il ponticello di D3: il motore si ferma. Rimettilo: non riparte da solo.', 'Con l\'oscilloscopio o l\'analizzatore logico misura il ritardo fra KM1 e H1.'],
    measure: [{ key: 'ton', label: 'Ritardo misurato fra KM1 e H1', unit: 'ms' }],
    compare: m => [`Il preset è 500 ms; hai misurato ${m.ton} ms. Lo scarto massimo atteso è di 1 ms (la risoluzione della base dei tempi) più la precisione del quarzo (circa 0,005 % su un Arduino Uno con quarzo; con il risonatore ceramico può arrivare allo 0,5 %).`],
  },
  next: 'i02 collega questo «PLC» a un supervisore (HMI/SCADA) con un protocollo di telemetria; i03 lo prova contro un modello d\'impianto; n02 introduce Modbus RTU, con cui i PLC parlano davvero.',
});

// ───────────────────────────── i02 ─────────────────────────────
const UART_INIT = `    UBRR0 = 103;                               // 9600 baud a 16 MHz
    UCSR0C = (1 << UCSZ01) | (1 << UCSZ00);    // 8N1`;
const ADC_FN = `static uint16_t adc_read(uint8_t ch) {
    ADMUX = (1 << REFS0) | ch;
    ADCSRA |= (1 << ADSC);
    while (ADCSRA & (1 << ADSC)) { }
    return ADC;
}`;
const I02_SOL = `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

volatile uint8_t ms = 0;                   // millisecondi dall'ultima trama
volatile uint16_t new_sp = 0;
volatile uint8_t sp_ready = 0;
volatile uint8_t err_count = 0;            // contatore diagnostico: comandi rifiutati
static uint8_t rx_state = 0, rx_digits = 0;
static uint16_t rx_val = 0;
static uint8_t cs;

ISR(TIMER0_COMPA_vect) { if (ms < 255) ms++; }

// Parser del comando «S=nnn\\n», un carattere per volta
ISR(USART_RX_vect) {
    uint8_t c = UDR0;
    if (c == '\\n') {
        if (rx_state == 2 && rx_digits > 0 && rx_val <= 1023) { new_sp = rx_val; sp_ready = 1; }
        else if (err_count < 255) err_count++;
        rx_state = 0; rx_val = 0; rx_digits = 0;
    } else if (rx_state == 0 && c == 'S') rx_state = 1;
    else if (rx_state == 1 && c == '=') rx_state = 2;
    else if (rx_state == 2 && c >= '0' && c <= '9' && rx_digits < 4) { rx_val = rx_val * 10 + (c - '0'); rx_digits++; }
    else rx_state = 3;                     // errore: si scarta fino a fine riga
}

${ADC_FN}

static void tx(uint8_t c) { while (!(UCSR0A & (1 << UDRE0))) { } UDR0 = c; }
static void tx_cs(uint8_t c) { cs ^= c; tx(c); }
static void tx_num(uint16_t v) {
    char b[5]; uint8_t n = 0;
    do { b[n++] = '0' + v % 10; v /= 10; } while (v);
    while (n) tx_cs(b[--n]);
}
static void tx_hex(uint8_t d) { tx(d < 10 ? '0' + d : 'A' + d - 10); }

int main(void) {
    DDRB = (1 << DDB0);                    // PB0 = riscaldatore
${UART_INIT}
    UCSR0B = (1 << RXEN0) | (1 << TXEN0) | (1 << RXCIE0);
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
    TCCR0A = (1 << WGM01); OCR0A = 249; TIMSK0 = (1 << OCIE0A);
    TCCR0B = (1 << CS01) | (1 << CS00);
    sei();
    uint16_t sp = 600;
    while (1) {
        if (sp_ready) { cli(); sp = new_sp; sp_ready = 0; sei(); }
        uint16_t t = adc_read(0);
        uint8_t out = t < sp;
        if (out) PORTB |= (1 << PB0); else PORTB &= ~(1 << PB0);
        if (ms >= 100) {
            cli(); ms -= 100; sei();
            cs = 0;
            tx_cs('T'); tx_cs('='); tx_num(t); tx_cs(';');
            tx_cs('S'); tx_cs('='); tx_num(sp); tx_cs(';');
            tx_cs('O'); tx_cs('='); tx_num(out); tx_cs(';');
            tx_cs('E'); tx_cs('='); tx_num(err_count);
            tx('*'); tx_hex(cs >> 4); tx_hex(cs & 0x0F); tx('\\n');
        }
    }
}`;

const I02_STARTER = `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

volatile uint8_t ms = 0;

ISR(TIMER0_COMPA_vect) { if (ms < 255) ms++; }

${ADC_FN}

static void tx(uint8_t c) { while (!(UCSR0A & (1 << UDRE0))) { } UDR0 = c; }
static void tx_num(uint16_t v) {
    char b[5]; uint8_t n = 0;
    do { b[n++] = '0' + v % 10; v /= 10; } while (v);
    while (n) tx(b[--n]);
}

int main(void) {
    DDRB = (1 << DDB0);                    // PB0 = riscaldatore
${UART_INIT}
    UCSR0B = (1 << TXEN0);                 // TODO: ricezione dei comandi
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
    TCCR0A = (1 << WGM01); OCR0A = 249; TIMSK0 = (1 << OCIE0A);
    TCCR0B = (1 << CS01) | (1 << CS00);
    sei();
    uint16_t sp = 600;
    while (1) {
        uint16_t t = adc_read(0);
        uint8_t out = t < sp;
        if (out) PORTB |= (1 << PB0); else PORTB &= ~(1 << PB0);
        if (ms >= 100) {
            cli(); ms -= 100; sei();
            tx('T'); tx('='); tx_num(t); tx(';');
            tx('S'); tx('='); tx_num(sp); tx('\\n');   // TODO: O, E, checksum
        }
    }
}`;

// Decodifica e controlla le righe di telemetria dalla traccia della USART
const LINE = /^T=(\d+);S=(\d+);O=([01]);E=(\d+)\*([0-9A-F]{2})$/;
function telemetry(m) {
  const sent = m.usart.sent, out = []; let cur = '', start = null;
  for (const s of sent) {
    const ch = String.fromCharCode(s.byte);
    if (start === null) start = s.cycle;
    if (ch === '\n') { out.push({ text: cur, atMs: s.end / 16000, startMs: start / 16000 }); cur = ''; start = null; } else cur += ch;
  }
  return out.map(l => {
    const r = LINE.exec(l.text); if (!r) return { ...l, ok: false };
    let cs = 0; for (const c of l.text.slice(0, l.text.indexOf('*'))) cs ^= c.charCodeAt(0);
    return { ...l, ok: cs === parseInt(r[5], 16), T: +r[1], S: +r[2], O: +r[3], E: +r[4] };
  });
}
const telemCheck = (m, want) => {
  const L = telemetry(m), res = [];
  const bad = L.find(l => !l.ok);
  res.push([L.length >= want.minLines && !bad, `Almeno ${want.minLines} righe nel formato T=..;S=..;O=..;E=..*HH con checksum giusto`, bad ? `riga non valida: «${bad.text}»` : L.length + ' righe']);
  const tail = L.filter(l => l.startMs >= want.fromMs);
  if (!bad && tail.length) {
    const wrong = tail.find(l => Math.abs(l.T - want.T) > 3 || l.S !== want.S || l.O !== want.O || l.E !== want.E);
    res.push([!wrong, `Dopo ${want.fromMs} ms: T ≈ ${want.T}, S = ${want.S}, O = ${want.O}, E = ${want.E}`, wrong ? `«${wrong.text}»` : 'corretto']);
  } else res.push([false, `Righe valide dopo ${want.fromMs} ms`, 'nessuna']);
  return res;
};

ESE.layer({
  id: 'i02', domain: 11, title: 'HMI, SCADA, telemetria e diagnostica', en: 'HMI, SCADA, telemetry and diagnostics',
  requires: ['i01', 'n02', 'p06'],
  objectives: [
    'Distinguere HMI, SCADA, historian e MES e il loro posto nella piramide dell\'automazione.',
    'Progettare un protocollo di telemetria a righe di testo con checksum, verificabile da un supervisore.',
    'Accettare comandi di setpoint con validazione e contare gli errori in contatori diagnostici.',
    'Stimare l\'occupazione del canale seriale e il periodo di aggiornamento dei dati.',
  ],
  observe: {
    text: 'Il firmware invia ogni 100 ms una riga come «T=512;S=600;O=1;E=0*37»: misura, setpoint, uscita, errori, checksum. Apri il terminale seriale del banco: cambia la tensione su A0 e osserva T e O; invia «S=300» seguito da a capo e guarda cambiare S; invia una riga sbagliata e guarda crescere E.',
    program: I02_SOL,
  },
  theory: `## La piramide dell'automazione
Una fabbrica è organizzata a livelli (il modello ISA-95 li numera da 0 a 4): al livello 0 il processo fisico con sensori e attuatori, al livello 1 i controllori (PLC, firmware embedded, azionamenti) che chiudono gli anelli in millisecondi, al livello 2 la supervisione, al livello 3 la gestione della produzione (**MES**, Manufacturing Execution System), al livello 4 la pianificazione aziendale (ERP). Salendo, i tempi diventano più lunghi e i dati più aggregati.

- **HMI** (Human-Machine Interface): il pannello operatore accanto alla macchina. Mostra stati e allarmi, permette di cambiare setpoint e ricette.
- **SCADA** (Supervisory Control And Data Acquisition): il sistema che supervisiona molti controllori, spesso distribuiti su un territorio (acquedotti, reti elettriche) o su un intero stabilimento. Raccoglie dati, gestisce allarmi ed eventi, invia comandi di supervisione.
- **Historian**: il database che archivia le serie temporali per analisi e tracciabilità.

Il principio fondamentale: **le funzioni critiche restano nel controllore**. Lo SCADA può mandare un setpoint, ma se la comunicazione cade il controllore deve continuare a lavorare in modo sicuro (timeout di x01). Lo SCADA non è un anello di controllo.

## Telemetria
La **telemetria** è la trasmissione periodica di misure e stati. Due modelli: **polling** (il supervisore chiede, il dispositivo risponde: è il modello di Modbus, n02) e **pubblicazione** (il dispositivo invia da solo a intervalli regolari o al cambiamento). Qui il firmware pubblica ogni 100 ms una riga di testo:

\`\`\`
T=512;S=600;O=1;E=0*37\\n
\`\`\`

Un protocollo a testo si legge con un terminale ed è facile da analizzare; uno binario è più compatto. In entrambi i casi servono: un **delimitatore** di trama (qui \`\\n\`), campi con nome o posizione fissi, e un **controllo di integrità**. Qui è lo XOR di tutti i caratteri prima di \`*\`, scritto in due cifre esadecimali maiuscole, lo stesso schema delle frasi NMEA 0183 dei ricevitori GPS. Uno XOR non rileva tutti gli errori (due errori nello stesso bit si annullano): per i protocolli industriali si usa il CRC (n01).

## Comandi e validazione
Un comando dal supervisore va **validato** prima di essere applicato: sintassi (\`S=\`, solo cifre, a capo), campo ammesso (0…1023), lunghezza massima. Un comando non valido si scarta senza toccare lo stato e si conta. La ricezione si fa nell'interruzione \`USART_RX\`, con un piccolo automa a stati (f01) che consuma un carattere per volta: così un byte non va perso mentre il ciclo principale è occupato a trasmettere (il buffer hardware della USART contiene solo due byte).

## Diagnostica
Un dispositivo ben fatto si **racconta**: contatori di errori di comunicazione, di comandi rifiutati, di reset per causa (x01), tempo di funzionamento, valore massimo del tempo di ciclo. Questi **contatori diagnostici** viaggiano con la telemetria e permettono la manutenzione predittiva: un contatore di errori che cresce lentamente indica un cavo che si sta deteriorando prima che si rompa.

## Quanto occupa il canale
A 9600 baud con trama 8N1 ogni carattere occupa 10 bit, cioè circa 1,04 ms. Una riga di 23 caratteri dura circa 24 ms: inviandola ogni 100 ms il canale è occupato per il 24 % circa. Se il periodo scende o le righe si allungano, il canale si satura e la trasmissione bloccante rallenta tutto il ciclo principale. Per questo si sceglie il periodo in base alla dinamica del processo (una temperatura non cambia in 10 ms) e si trasmette con interruzioni e buffer (f02).

> nota: nell'emulatore la seriale è ideale, senza rumore né cavi. Sul campo i collegamenti verso SCADA passano da RS-485 o Ethernet industriale (n02, n04), con isolamento galvanico e protezioni.`,
  schematic: `
   livello 2   SCADA / HMI (PC)  ── seriale USB 9600 8N1 ──┐
                                                           │ RXD/TXD
   livello 1   ATmega328P: anello di controllo, validazione, diagnostica
                 A0 (PC0) ◄── sensore di temperatura (0–5 V)
                 PB0 (D8) ──► riscaldatore (tramite driver)
   livello 0   processo fisico`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «USART0», paragrafi «Receive Complete Flag and Interrupt» e «Examples of Baud Rate Setting»', what: 'interruzione di ricezione e UBRR0 = 103 per 9600 baud a 16 MHz' },
    { doc: 'ANSI/ISA-95 (IEC 62264)', ref: 'modello gerarchico delle funzioni (livelli 0–4)', what: 'dove stanno PLC, SCADA, MES ed ERP' },
    { doc: 'NMEA 0183', ref: 'struttura della frase e checksum XOR dopo «*»', what: 'lo schema di checksum imitato dal protocollo di telemetria' },
  ],
  terms: { 'interfaccia uomo-macchina': 'human-machine interface (HMI)', 'supervisione e acquisizione dati': 'supervisory control and data acquisition (SCADA)', 'telemetria': 'telemetry', 'valore di riferimento': 'setpoint', 'contatore diagnostico': 'diagnostic counter', 'interrogazione ciclica': 'polling', 'somma di controllo': 'checksum', 'occupazione del canale': 'bus load / channel utilization', 'archivio storico': 'historian' },
  exercises: [
    {
      id: 'i02-predict', type: 'PREDICT', title: 'Il checksum di una riga',
      text: 'Il programma calcola lo XOR di tutti i caratteri della stringa "T=512;S=600;O=1;E=0" e lo salva nella variabile globale cs. Prevedi il risultato, come numero decimale o esadecimale (es. 0x1F). Usa la tabella ASCII: \'0\' = 0x30, \'=\' = 0x3D, \';\' = 0x3B, \'E\' = 0x45, \'O\' = 0x4F, \'S\' = 0x53, \'T\' = 0x54.',
      program: `#include <avr/io.h>
#include <stdint.h>

const char msg[] = "T=512;S=600;O=1;E=0";
uint8_t cs;

int main(void) {
    uint8_t i = 0;
    cs = 0;
    while (msg[i] != 0) {
        cs ^= (uint8_t)msg[i];
        i++;
    }
    while (1) { }
}`,
      ms: 1,
      ask: [{ label: 'Valore di cs', value: (m, P) => P.variable(m, 'cs') }],
      hints: ['Lo XOR è associativo e commutativo: puoi raggruppare i caratteri come preferisci, e due caratteri uguali si annullano.', 'I due \'=\' delle coppie si annullano a due a due, così come i tre \';\' lasciano un solo \';\'. Restano T, S, O, E, quattro \'=\', tre \';\' e le cifre 5,1,2,6,0,0,1,0.', 'Le cifre: 0x35^0x31^0x32^0x36^0x30^0x30^0x31^0x30 = 0x01 ... poi continua con le lettere: T^S^O^E = 0x54^0x53^0x4F^0x45.'],
      explain: 'Il risultato si scrive in due cifre esadecimali dopo «*». Il supervisore ricalcola lo XOR sulla riga ricevuta e scarta quelle che non tornano: con il terminale puoi vedere a occhio che la riga è arrivata intera.',
    },
    {
      id: 'i02-telemetry', type: 'INTEGRATE', title: 'Telemetria e setpoint dal supervisore', final: true,
      text: 'Completa il firmware del termoregolatore perché parli con lo SCADA (9600 baud, 8N1):\n- ogni 100 ms invia «T=<adc>;S=<setpoint>;O=<0|1>;E=<errori>*HH\\n», numeri in decimale senza zeri iniziali, HH = XOR di tutti i caratteri prima di \'*\' in esadecimale maiuscolo;\n- accetta righe «S=<n>\\n» con n da 0 a 1023 (al massimo 4 cifre): il nuovo setpoint vale da subito;\n- qualsiasi altra riga terminata da \\n è un errore: non cambia nulla e incrementa E;\n- uscita PB0 = 1 se T < setpoint (setpoint iniziale 600).\nRicevi con l\'interruzione USART_RX.',
      starter: I02_STARTER,
      solution: I02_SOL,
      scenarios: [
        {
          name: 'Solo telemetria, ingresso a 2,5 V', ms: 650,
          setup: m => { m.analog[0] = 2.5; },
          check: (m, ref, P) => {
            const L = telemetry(m), per = L.length > 2 ? (L[L.length - 1].startMs - L[1].startMs) / (L.length - 2) : null;
            return [...telemCheck(m, { minLines: 5, fromMs: 0, T: 512, S: 600, O: 1, E: 0 }),
              [per !== null && Math.abs(per - 100) <= 3, 'Una riga ogni 100 ms (± 3 ms)', per === null ? '—' : P.fmt(per, 1) + ' ms']];
          },
        },
        {
          name: 'Nuovo setpoint «S=300»', ms: 650,
          setup: m => { m.analog[0] = 2.5; m.uartSend('S=300\n', 9600, cyc(150)); },
          check: (m, ref, P) => [...telemCheck(m, { minLines: 5, fromMs: 230, T: 512, S: 300, O: 0, E: 0 }), [P.levelAt(m, 'B0', 640) === 0, 'PB0 spento: 512 > 300', 'PB0 = ' + P.levelAt(m, 'B0', 640)]],
        },
        {
          name: 'Comandi non validi', ms: 650,
          setup: m => { m.analog[0] = 4.0; m.uartSend('S=2000\n', 9600, cyc(120)); m.uartSend('X\n', 9600, cyc(220)); m.uartSend('S=\n', 9600, cyc(300)); m.uartSend('S=900\n', 9600, cyc(380)); },
          check: (m, ref, P) => [...telemCheck(m, { minLines: 5, fromMs: 450, T: 819, S: 900, O: 1, E: 3 })],
        },
      ],
      hints: [
        'Due parti indipendenti: un automa nella ISR di ricezione che riconosce «S=», le cifre e il \\n; e una funzione di trasmissione che accumula lo XOR di ogni carattere inviato.',
        'Automa: stato 0 attende \'S\', 1 attende \'=\', 2 accumula cifre (val = val * 10 + c − \'0\', al massimo 4), 3 = errore fino al \\n. Al \\n: se stato 2, almeno una cifra e val ≤ 1023 → nuovo setpoint, altrimenti err_count++. Riporta sempre lo stato a 0.',
        'Per il checksum: cs = 0 prima della riga, tx_cs(c) { cs ^= c; tx(c); } per tutti i caratteri fino a E=n, poi tx(\'*\'), le due cifre esadecimali di cs (d < 10 ? \'0\' + d : \'A\' + d − 10) e \'\\n\'. Ricordati RXCIE0 e RXEN0 in UCSR0B.',
      ],
      explain: 'Il supervisore controlla ogni riga: formato, checksum, coerenza dei valori. È lo stesso lavoro di un driver SCADA. Il contatore E è un esempio di diagnostica: in un impianto vero lo si trenda nell\'historian e si interviene quando cresce.',
    },
    {
      id: 'i02-measure', type: 'MEASURE', title: 'Quanto occupa la telemetria',
      text: 'Il programma pubblica una riga di telemetria ogni 50 ms a 9600 baud. Esegui e misura dalla traccia della seriale (analizzatore logico su D1/TXD): la durata di un bit, la durata di una riga completa (dal fronte di discesa del primo bit di start alla fine dell\'ultimo bit di stop) e l\'occupazione del canale in percentuale.',
      program: `#include <avr/io.h>
#include <stdint.h>
#include <util/delay.h>

static void tx(uint8_t c) { while (!(UCSR0A & (1 << UDRE0))) { } UDR0 = c; }

int main(void) {
    UBRR0 = 103;
    UCSR0C = (1 << UCSZ01) | (1 << UCSZ00);
    UCSR0B = (1 << TXEN0);
    const char line[] = "T=512;S=600;O=1;E=0*37\\n";
    while (1) {
        for (uint8_t i = 0; line[i] != 0; i++) tx((uint8_t)line[i]);
        while (!(UCSR0A & (1 << TXC0))) { }
        UCSR0A = (1 << TXC0);
        _delay_ms(26);                 // completa i 50 ms del periodo
    }
}`,
      ms: 260,
      ask: [
        { label: 'Durata di un bit (µs)', value: m => m.usart.sent[0].baudCycles / 16, tol: 1 },
        { label: 'Durata di una riga (ms)', value: m => { const s = m.usart.sent, n = s.findIndex(x => x.byte === 10); return (s[n].end - s[0].cycle) / 16000; }, tol: 0.2 },
        { label: 'Occupazione del canale (%)', value: m => { const s = m.usart.sent, n = s.findIndex(x => x.byte === 10), k = s.findIndex((x, i) => i > n && x.byte === 10); const busy = (s[n].end - s[0].cycle), per = s[k].end - s[n].end; return 100 * busy / per; }, tol: 1 },
      ],
      hints: ['Il bit dura 1/baud, ma il baud reale dipende da UBRR0: fosc / (16 · (UBRR0 + 1)).', '16 MHz / (16 · 104) = 9615 baud: un bit dura 104 µs. Una riga è di 23 caratteri (a capo compreso) da 10 bit (start, 8 dati, stop).', '23 × 10 × 104 µs ≈ 24 ms; l\'occupazione è la durata della riga divisa per il periodo fra due righe consecutive, misurato dalla traccia.'],
      explain: 'Con UBRR0 = 103 il baud reale è 9615, lo 0,16 % in più del nominale: un errore accettabile (il datasheet tabula gli errori per ogni combinazione). Occupare metà del canale con la sola telemetria lascia poco spazio ai comandi: in un progetto vero si riduce la frequenza o si aumenta il baud rate.',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'potenziometro', 'led', 'resistori', 'breadboard'],
    safety: ['Il potenziometro da 10 kΩ è collegato fra 5 V e GND della scheda, il cursore su A0.', 'Il «riscaldatore» è un LED con resistore su D8: nessun carico reale.', 'Il caricamento del firmware sulla scheda parte solo dopo la tua conferma.'],
    steps: ['Carica la soluzione di i02-telemetry e apri un terminale seriale a 9600 baud.', 'Ruota il potenziometro e osserva T e O cambiare nelle righe.', 'Invia «S=300» con a capo (LF): S cambia. Invia «S=abc»: E cresce.', 'Facoltativo: scrivi un piccolo script sul PC che legge le righe, verifica il checksum e disegna T nel tempo, come farebbe uno SCADA.'],
    measure: [{ key: 'righe', label: 'Righe ricevute in 10 s', unit: '' }],
    compare: m => [`Attese circa 100 righe in 10 s (una ogni 100 ms più il tempo di trasmissione, che qui non si somma perché il conteggio riparte dal tick). Ne hai contate ${m.righe}.`],
  },
  next: 'i03 sostituisce il potenziometro con un modello di impianto che reagisce alle uscite del firmware; n04 porta la telemetria su Ethernet con Modbus TCP e OPC UA.',
});

// ───────────────────────────── i03 ─────────────────────────────
// Modello di impianto: serbatoio con pompa di carico (PB0) e scarico continuo.
// Co-simulazione a passi di 1 ms: a ogni passo legge l'uscita della pompa dal pin, integra il livello,
// aggiorna la tensione del sensore di livello su A0 e il galleggiante di massimo su D2.
// Il galleggiante è un contatto NC verso GND: chiuso (0) sotto il 90 %, aperto (pull-up → 1) da 90 % in su.
function tankPlant(m, o) {
  const st = { h: o.h0, maxH: o.h0, log: [], qin: o.qin || 80, qout: o.qout || 30 };
  const sense = (ms, h) => (o.sensor ? o.sensor(ms, h) : null);
  const apply = mm => {
    const s = sense(mm.ms, st.h);
    mm.analog[0] = s === null ? st.h / 100 * 5 : s;
    mm.drive('D2', st.h >= 90 ? null : 0);
  };
  const step = mm => {
    const pump = mm.level('B0') === 1;
    const qout = typeof st.qout === 'function' ? st.qout(mm.ms) : st.qout;
    st.h = Math.min(100, Math.max(0, st.h + ((pump ? st.qin : 0) - qout) * 0.001));
    if (st.h > st.maxH) st.maxH = st.h;
    if (Math.round(mm.ms) % 10 === 0) st.log.push({ ms: mm.ms, h: st.h, pump });
    apply(mm);
    mm.at(mm.cpu.cycles + 16000, step);
  };
  apply(m);
  m.at(16000, step);
  m._tank = st;
  return st;
}
const levelBand = (m, from, lo, hi) => {
  const l = m._tank.log.filter(x => x.ms >= from);
  const mn = Math.min(...l.map(x => x.h)), mx = Math.max(...l.map(x => x.h));
  return [mn >= lo && mx <= hi, `Dopo ${from} ms il livello resta fra ${lo} e ${hi} %`, `${mn.toFixed(1)} … ${mx.toFixed(1)} %`];
};

const I03_SOL = `#include <avr/io.h>
#include <stdint.h>

#define LOW_ON     410     // 40 %: sotto, la pompa parte
#define HIGH_OFF   614     // 60 %: sopra, la pompa si ferma
#define SENSOR_MIN 20      // sotto ~2 %: sensore scollegato o guasto

${ADC_FN}

int main(void) {
    DDRB = (1 << DDB0) | (1 << DDB5);      // PB0 pompa, PB5 allarme
    PORTD |= (1 << PD2);                   // pull-up: galleggiante di massimo (NC verso GND)
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
    uint8_t pump = 0, fault = 0;
    while (1) {
        uint16_t lvl = adc_read(0);
        uint8_t high = (PIND >> PD2) & 1;  // 1 = galleggiante aperto: livello massimo o filo rotto
        if (high || lvl < SENSOR_MIN) fault = 1;
        if (fault) pump = 0;
        else if (lvl < LOW_ON) pump = 1;
        else if (lvl > HIGH_OFF) pump = 0;
        PORTB = (pump ? (1 << PB0) : 0) | (fault ? (1 << PB5) : 0);
    }
}`;

const I03_STARTER = `#include <avr/io.h>
#include <stdint.h>

#define LOW_ON     410     // 40 %
#define HIGH_OFF   614     // 60 %

${ADC_FN}

int main(void) {
    DDRB = (1 << DDB0) | (1 << DDB5);      // PB0 pompa, PB5 allarme
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
    uint8_t pump = 0;
    while (1) {
        uint16_t lvl = adc_read(0);
        if (lvl < LOW_ON) pump = 1;
        else if (lvl > HIGH_OFF) pump = 0;
        // TODO: galleggiante di massimo su D2, plausibilità del sensore, allarme su PB5
        if (pump) PORTB |= (1 << PB0); else PORTB &= ~(1 << PB0);
    }
}`;

const I03_CHATTER_STARTER = `#include <avr/io.h>
#include <stdint.h>

#define SETPOINT 512       // 50 %

${ADC_FN}

int main(void) {
    DDRB = (1 << DDB0);                    // PB0 pompa
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
    while (1) {
        uint16_t lvl = adc_read(0);
        if (lvl < SETPOINT) PORTB |= (1 << PB0);
        else PORTB &= ~(1 << PB0);
    }
}`;

const I03_CHATTER_SOL = `#include <avr/io.h>
#include <stdint.h>

#define LOW_ON   410       // 40 %
#define HIGH_OFF 614       // 60 %

${ADC_FN}

int main(void) {
    DDRB = (1 << DDB0);
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
    while (1) {
        uint16_t lvl = adc_read(0);
        if (lvl < LOW_ON) PORTB |= (1 << PB0);
        else if (lvl > HIGH_OFF) PORTB &= ~(1 << PB0);
    }
}`;

const QIN = 80, QOUT = 30;   // %/s

ESE.layer({
  id: 'i03', domain: 11, title: 'SIL, HIL, virtual commissioning e controllo distribuito', en: 'SIL, HIL, virtual commissioning and distributed control',
  requires: ['i02', 'a03'],
  objectives: [
    'Distinguere Model-in-the-Loop, Software-in-the-Loop, Hardware-in-the-Loop e virtual commissioning.',
    'Scrivere un modello d\'impianto semplice (serbatoio) e co-simularlo con il firmware a passi di tempo fissi.',
    'Provare il firmware contro guasti dell\'impianto impossibili o pericolosi da provocare sulla macchina vera.',
    'Descrivere i compromessi del controllo distribuito: latenza, sincronizzazione, perdita di comunicazione.',
  ],
  observe: {
    text: 'Il firmware comanda la pompa di un serbatoio (PB0) leggendo il livello su A0. Il serbatoio non esiste: è un modello in JavaScript che ogni millisecondo legge il pin della pompa, calcola il nuovo livello e scrive la tensione del sensore. Nella traccia vedi la pompa accendersi sotto il 40 % e spegnersi sopra il 60 %.',
    program: I03_SOL,
  },
  theory: `## Questo banco è già un SIL
Fin dal primo esercizio hai lavorato in **Software-in-the-Loop** (SIL, da non confondere con il Safety Integrity Level di x03): il tuo firmware viene compilato in codice macchina vero ed eseguito in un microcontrollore emulato, collegato a un **modello** del mondo esterno (pulsanti, sensori, un supervisore seriale). Le varianti, in ordine di realismo:

- **MIL** (Model-in-the-Loop): sia il controllore sia l'impianto sono modelli (per esempio in Simulink): si prova l'algoritmo.
- **SIL** (Software-in-the-Loop): il codice vero del controllore gira su un calcolatore o un emulatore, l'impianto è un modello.
- **PIL** (Processor-in-the-Loop): il codice gira sul processore vero, l'impianto è simulato su PC.
- **HIL** (Hardware-in-the-Loop): la centralina vera, con i suoi ingressi e uscite elettrici, è collegata a un simulatore in tempo reale che genera i segnali dei sensori e legge quelli degli attuatori. È la prassi nell'automotive per provare migliaia di casi, guasti compresi, senza un veicolo.

## Co-simulazione
Controllore e impianto avanzano **a passi**: qui ogni passo dura 1 ms. A ogni passo il modello legge le uscite del firmware (il pin della pompa), integra le equazioni dell'impianto e scrive gli ingressi (la tensione del sensore, il contatto del galleggiante). Nell'emulatore si fa con un evento che si ripianifica:

\`\`\`
const step = m => {
  const pump = m.level('B0') === 1;
  h += ((pump ? qin : 0) - qout) * 0.001;    // integrazione di Eulero, dt = 1 ms
  m.analog[0] = h / 100 * 5;                 // sensore 0–5 V = 0–100 %
  m.at(m.cpu.cycles + 16000, step);          // fra 16 000 cicli = 1 ms
};
\`\`\`

Il passo va scelto molto più piccolo delle costanti di tempo dell'impianto (qui il livello cambia di pochi decimi di punto percentuale per millisecondo). Un modello può essere semplice: un serbatoio è un integratore, un nastro è un ritardo, un motore è un sistema del primo ordine (a01). Ciò che conta è che riproduca i comportamenti che il firmware deve gestire, **guasti compresi**.

## Virtual commissioning
La **messa in servizio virtuale** (virtual commissioning) collega il software vero del PLC a un **gemello digitale** (digital twin) della macchina, spesso un modello 3D con cinematica e sensori, prima che la macchina esista. Si scoprono in ufficio gli errori di sequenza, gli interblocchi dimenticati, i tempi sbagliati, che altrimenti si troverebbero in cantiere con la macchina ferma e il cliente che aspetta. Si provano anche le situazioni pericolose: un sensore bloccato che farebbe traboccare un serbatoio, un finecorsa che non arriva.

> nota: un modello è sempre una semplificazione. Il serbatoio di questo strato non ha onde, ritardi del sensore, rumore né isteresi del galleggiante; la pompa parte e si ferma istantaneamente. Il collaudo finale sull'impianto vero resta indispensabile: la simulazione riduce il rischio, non lo elimina.

## Strati di protezione
Nel serbatoio il controllo normale (isteresi 40–60 %) usa il sensore analogico. Se il sensore si blocca, il controllo normale riempie il serbatoio fino a farlo traboccare. Per questo esiste un **secondo strato** indipendente: il galleggiante di massimo, un contatto NC che si apre al 90 %. È il principio delle protezioni a strati (layers of protection): il controllo di processo, gli allarmi, la funzione di sicurezza indipendente, le protezioni meccaniche. Nell'esercizio il galleggiante è letto dallo stesso microcontrollore, per semplicità: in un impianto vero agirebbe su un circuito di sicurezza separato, indipendente dal firmware.

## Controllo distribuito
Negli impianti grandi la logica è divisa fra più controllori collegati in rete (DCS, Distributed Control System, nell'industria di processo; PLC e azionamenti su bus di campo nella manifattura). Vantaggi: modularità, cablaggi corti, guasti localizzati. Problemi nuovi: la **latenza** della rete entra negli anelli di controllo, gli orologi dei nodi vanno **sincronizzati** (per esempio con IEEE 1588 PTP), e ogni nodo deve sapere cosa fare se perde la comunicazione (x01). La regola pratica: gli anelli veloci si chiudono localmente, la rete porta setpoint e stati.`,
  schematic: `
        modello d'impianto (JavaScript, passo 1 ms)          firmware (ATmega328P emulato)
   ┌───────────────────────────────────────┐
   │ livello h (%)  dh/dt = qin·pompa − qout │◄── PB0 (D8)  pompa
   │ sensore: V = h/100 · 5 V              │──► A0 (PC0)  livello
   │ galleggiante NC: aperto se h ≥ 90 %   │──► PD2 (D2)  massimo (pull-up)
   └───────────────────────────────────────┘    PB5 (D13) allarme`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «Analog-to-Digital Converter», paragrafo «ADC Conversion Result»', what: 'ADC = Vin · 1024 / Vref: 40 % di 5 V → 410, 60 % → 614' },
    { doc: 'VDI/VDE 3693', ref: 'linee guida sulla messa in servizio virtuale', what: 'definizioni di modello, simulazione e virtual commissioning' },
  ],
  terms: { 'software nell\'anello': 'software-in-the-loop (SIL)', 'hardware nell\'anello': 'hardware-in-the-loop (HIL)', 'messa in servizio virtuale': 'virtual commissioning', 'gemello digitale': 'digital twin', 'modello d\'impianto': 'plant model', 'co-simulazione': 'co-simulation', 'passo di integrazione': 'time step', 'strati di protezione': 'layers of protection', 'controllo distribuito': 'distributed control (DCS)', 'pendolamento': 'chattering' },
  exercises: [
    {
      id: 'i03-predict', type: 'PREDICT', title: 'Il ciclo della pompa',
      text: `Il serbatoio si riempie a ${QIN} %/s con la pompa accesa e si svuota a ${QOUT} %/s sempre (scarico continuo). Il controllo accende la pompa sotto il 40 % e la spegne sopra il 60 %. Calcola i tempi del ciclo a regime.`,
      ask: [
        { label: 'Tempo di riempimento da 40 % a 60 % (s)', value: () => 20 / (QIN - QOUT), tol: 0.01 },
        { label: 'Tempo di svuotamento da 60 % a 40 % (s)', value: () => 20 / QOUT, tol: 0.01 },
        { label: 'Avviamenti della pompa in un\'ora', value: () => 3600 / (20 / (QIN - QOUT) + 20 / QOUT), tol: 10 },
      ],
      hints: ['Con la pompa accesa il livello cresce alla velocità netta qin − qout.', `Riempimento: 20 punti a ${QIN - QOUT} %/s; svuotamento: 20 punti a ${QOUT} %/s.`, 'Il periodo è la somma dei due tempi; gli avviamenti in un\'ora sono 3600 diviso il periodo.'],
      explain: 'Più di tremila avviamenti all\'ora sono troppi per una pompa vera: i costruttori indicano un numero massimo di avviamenti orari. Si allarga la banda di isteresi o si regola la portata con un inverter (PWM, a01). È un risultato che conviene scoprire in simulazione.',
    },
    {
      id: 'i03-debug', type: 'DEBUG', title: 'La pompa che pendola',
      text: 'Il controllo del serbatoio confronta il livello con un solo setpoint (50 %). Co-simulato con il modello, la pompa si accende e si spegne centinaia di volte al secondo (chattering): una pompa vera si brucerebbe. Correggi usando un\'isteresi: accendi sotto il 40 % (410 conteggi), spegni sopra il 60 % (614), altrimenti lascia la pompa com\'è. Al massimo 12 commutazioni in 2,5 s, livello sempre fra 35 % e 65 % dopo il primo secondo.',
      starter: I03_CHATTER_STARTER,
      solution: I03_CHATTER_SOL,
      scenarios: [{
        name: 'Serbatoio che parte al 20 %', ms: 2500,
        setup: m => tankPlant(m, { h0: 20, qin: QIN, qout: QOUT }),
        check: (m, ref, P) => {
          const n = P.edges(m, 'B0', 0, 2500).length;
          return [[n >= 2 && n <= 12, 'Da 2 a 12 commutazioni della pompa', n + ' commutazioni'], levelBand(m, 1000, 35, 65)];
        },
      }],
      hints: ['Che cosa succede quando il livello è esattamente sul setpoint? Basta un millisecondo di pompa per superarlo.', 'Servono due soglie: una per accendere, una per spegnere. Fra le due la pompa conserva lo stato precedente.', 'if (lvl < 410) accendi; else if (lvl > 614) spegni; (nessun else: lo stato resta).'],
      explain: 'L\'isteresi trasforma una commutazione ogni millisecondo in una ogni mezzo secondo circa. Lo stesso problema si presenta con qualunque uscita on/off su una misura che cambia lentamente: termostati, compressori, elettrovalvole.',
    },
    {
      id: 'i03-plant', type: 'INTEGRATE', title: 'Serbatoio con strati di protezione', final: true,
      text: 'Il controllo con isteresi funziona finché il sensore funziona. Aggiungi due protezioni, entrambe memorizzate fino al reset (pompa PB0 = 0, allarme PB5 = 1):\n- galleggiante di massimo su D2, contatto NC verso GND: chiuso (0) se il livello è sotto il 90 %, aperto (1, con il pull-up interno) al 90 % o con il filo rotto;\n- plausibilità del sensore: una lettura sotto 20 conteggi vuol dire sensore scollegato.\nGli scenari co-simulano il serbatoio e iniettano un sensore bloccato e un sensore scollegato.',
      starter: I03_STARTER,
      solution: I03_SOL,
      scenarios: [
        {
          name: 'Funzionamento normale', ms: 2000,
          setup: m => tankPlant(m, { h0: 20, qin: QIN, qout: QOUT }),
          check: (m, ref, P) => [levelBand(m, 1000, 35, 65), [P.edges(m, 'B5', 0, 2500).filter(e => e.level === 1).length === 0, 'Nessun allarme', 'PB5 = ' + P.levelAt(m, 'B5', 2000)]],
        },
        {
          name: 'Domanda che raddoppia a 1,0 s', ms: 2000,
          setup: m => tankPlant(m, { h0: 50, qin: QIN, qout: ms => ms < 1000 ? QOUT : 2 * QOUT }),
          check: (m, ref, P) => [levelBand(m, 500, 35, 65), [P.edges(m, 'B5', 0, 2500).filter(e => e.level === 1).length === 0, 'Nessun allarme', 'PB5 = ' + P.levelAt(m, 'B5', 2500)]],
        },
        {
          name: 'Sensore bloccato a 1,5 V (30 %)', ms: 1800,
          setup: m => tankPlant(m, { h0: 20, qin: QIN, qout: QOUT, sensor: () => 1.5 }),
          check: (m, ref, P) => [
            [m._tank.maxH <= 92, 'Il serbatoio non trabocca: livello massimo ≤ 92 %', m._tank.maxH.toFixed(1) + ' %'],
            [P.levelAt(m, 'B5', 1790) === 1 && P.levelAt(m, 'B0', 1790) === 0, 'Allarme acceso e pompa ferma', `PB5 = ${P.levelAt(m, 'B5', 1790)}, PB0 = ${P.levelAt(m, 'B0', 1790)}`],
          ],
        },
        {
          name: 'Sensore scollegato a 1,0 s', ms: 1300,
          setup: m => tankPlant(m, { h0: 20, qin: QIN, qout: QOUT, sensor: (ms, h) => ms < 1000 ? null : 0 }),
          check: (m, ref, P) => {
            const t = P.firstEdgeAfter(m, 'B5', 0, 1);
            return [[t !== null && t >= 1000 && t <= 1010, 'Allarme entro 10 ms dal guasto del sensore', t === null ? 'nessun allarme' : P.fmt(t, 1) + ' ms'],
              [P.levelAt(m, 'B0', 1290) === 0, 'Pompa ferma', 'PB0 = ' + P.levelAt(m, 'B0', 1290)]];
          },
        },
      ],
      hints: [
        'Ti serve una variabile fault che, una volta a 1, forza la pompa spenta e l\'allarme acceso a ogni giro.',
        'Attiva il pull-up su PD2 (PORTD |= 1 << PD2): con il galleggiante chiuso il pin legge 0, aperto o scollegato legge 1. La condizione di guasto è (PIND >> PD2) & 1 oppure lvl < 20.',
        'if (high || lvl < 20) fault = 1; if (fault) pump = 0; else if (lvl < 410) pump = 1; else if (lvl > 614) pump = 0; PORTB = (pump ? 1 << PB0 : 0) | (fault ? 1 << PB5 : 0);',
      ],
      explain: 'Lo scenario del sensore bloccato è quello che in fabbrica non si può provare: si dovrebbe far traboccare un serbatoio vero. In co-simulazione si prova in due secondi. Se dimentichi il pull-up, l\'ingresso del galleggiante resta flottante e la protezione non funziona: anche questo un errore che la simulazione scopre (qui l\'ingresso flottante legge 0, sul chip vero sarebbe casuale).',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'potenziometro', 'pulsanti', 'led', 'resistori', 'breadboard'],
    safety: ['Nessun liquido e nessuna pompa: il livello è simulato da un potenziometro su A0, il galleggiante da un ponticello fra D2 e GND.', 'La «pompa» è un LED con resistore su D8; l\'allarme è il LED di D13.', 'Il caricamento del firmware sulla scheda parte solo dopo la tua conferma.'],
    steps: ['Carica la soluzione di i03-plant con il ponticello D2–GND inserito.', 'Fai tu da impianto: con la pompa accesa ruota lentamente il potenziometro verso l\'alto, con la pompa spenta verso il basso (stai facendo una simulazione «umana» nell\'anello).', 'Togli il ponticello di D2: allarme. Premi reset, rimettilo, porta il cursore a 0: allarme di sensore.', 'Confronta con lo scenario dell\'emulatore: quale dei due è più facile da ripetere identico cento volte?'],
    measure: [{ key: 'v', label: 'Tensione sul cursore all\'accensione della pompa', unit: 'V' }],
    compare: m => [`Soglia di accensione: 410 conteggi = ${(410 * 5 / 1024).toFixed(2)} V con AVCC = 5 V. Hai misurato ${m.v} V.`],
  },
  next: 'q01 porta gli strumenti di misura sul banco fisico (oscilloscopio, analizzatore logico, debugger); q02 trasforma questi scenari in test automatici di regressione; il progetto finale integra controllo, sicurezza e comunicazione.',
});
})(typeof globalThis !== 'undefined' ? globalThis : this);
