// Dominio 9 — Architettura del firmware (strati f01–f05).
// Le verifiche eseguono il firmware nell'emulatore: modelli fisici semplici (una porta motorizzata),
// byte iniettati sulla seriale, contenuti della EEPROM preparati prima dell'avvio. I valori attesi
// vengono dalla soluzione di riferimento eseguita negli stessi scenari o da modelli scritti qui in JS.
'use strict';
(function (G) {
const ESE = G.ESE;

const hex = a => a.length ? a.map(x => x.toString(16).toUpperCase().padStart(2, '0')).join(' ') : '(nessun byte)';
const cyc = (m, ms) => Math.round(ms * m.fcpu / 1000);
// CRC-8 (polinomio 0x07, init 0) e CRC-16/MODBUS, come in n01/n02
function crc8(data, init = 0) { let c = init; for (const b of data) { c ^= b; for (let i = 0; i < 8; i++) c = c & 0x80 ? ((c << 1) ^ 0x07) & 0xFF : (c << 1) & 0xFF; } return c; }
function crc16(data) { let c = 0xFFFF; for (const b of data) { c ^= b; for (let i = 0; i < 8; i++) c = c & 1 ? (c >>> 1) ^ 0xA001 : c >>> 1; } return c; }
if (crc8([...'123456789'].map(c => c.charCodeAt(0))) !== 0xF4 || crc16([...'123456789'].map(c => c.charCodeAt(0))) !== 0x4B37) throw new Error('09-firmware-architecture: CRC di riferimento errati');

/* ─────────── f01: porta del garage con modello fisico ─────────── */
const DOOR_MS = 600;                      // corsa completa in 0,6 s
const CODE_NAMES = { 0: 'motore fermo', 1: 'apre', 2: 'chiude', 4: 'guasto', 3: 'APRE E CHIUDE INSIEME' };
// Avanza il modello della porta: PB0 = motore in salita, PB1 = in discesa; finecorsa attivi bassi su PD3 (aperta) e PD4 (chiusa)
function doorStep(m) {
  const d = m.door, up = m.level('B0') === 1, dn = m.level('B1') === 1;
  if (!d.stuck) { if (up && !dn) d.pos = Math.min(DOOR_MS, d.pos + 5); if (dn && !up) d.pos = Math.max(0, d.pos - 5); }
  m.drive('D4', d.pos <= 0 ? 0 : 1);
  m.drive('D3', d.pos >= DOOR_MS ? 0 : 1);
}
// Sequenza dei codici di uscita (bit0 = su, bit1 = giù, bit2 = guasto) con gli istanti, dalla traccia dei pin
function outSeq(m) {
  const bit = { B0: 1, B1: 2, B5: 4 }; let code = 0; const out = [{ code: 0, ms: 0 }];
  const ev = m.gpio.trace.filter(e => bit[e.pin]);
  for (let i = 0; i < ev.length; i++) {
    const e = ev[i];
    code = e.level === 1 ? code | bit[e.pin] : code & ~bit[e.pin];
    if (ev[i + 1] && ev[i + 1].cycle === e.cycle) continue;          // stessa scrittura di PORTB
    if (code !== out[out.length - 1].code) out.push({ code, ms: e.cycle * 1000 / m.fcpu });
  }
  return out;
}
const seqTxt = s => s.map(x => `${CODE_NAMES[x.code] || x.code} @${Math.round(x.ms)} ms`).join(' → ');
const doorSc = (name, ms, opts) => ({
  name, ms, everyMs: 5,
  setup: m => {
    m.door = { pos: opts.pos || 0, stuck: !!opts.stuck };
    m.drive('D2', 1); m.drive('D5', 1); doorStep(m);
    for (const t of opts.presses || []) m.press('D2', t, { holdMs: 80 });
    for (const [a, b] of opts.beam || []) { m.atMs(a, x => x.drive('D5', 0)); m.atMs(b, x => x.drive('D5', 1)); }
  },
  during: m => doorStep(m),
  check: (m, ref) => {
    const got = outSeq(m), want = outSeq(ref);
    const same = got.length === want.length && got.every((x, i) => x.code === want[i].code && Math.abs(x.ms - want[i].ms) <= 25);
    const both = got.some(x => (x.code & 3) === 3);
    return [
      [same, 'Sequenza delle uscite uguale al riferimento (tolleranza 25 ms): ' + seqTxt(want), seqTxt(got)],
      [!both, 'Mai salita e discesa comandate insieme', both ? 'PB0 e PB1 alti nello stesso momento' : 'mai'],
    ];
  },
});

ESE.layer({
  id: 'f01', domain: 9, title: 'Macchine a stati finiti (FSM) e gerarchiche', en: 'Finite and hierarchical state machines',
  requires: ['p03'],
  objectives: [
    'Modellare un comportamento con stati, eventi, transizioni e azioni, e disegnarne il diagramma.',
    'Implementare una FSM con switch e con tabella di transizione, guidata da un tick periodico.',
    'Gestire timeout di stato e condizioni di sicurezza (guardie) come transizioni esplicite.',
    'Capire le macchine a stati gerarchiche: un superstato gestisce gli eventi comuni ai suoi sottostati.',
  ],
  observe: {
    text: 'Una FSM a tabella: la matrice next[stato][evento] contiene tutta la logica, il codice è un solo ciclo. Il programma applica una sequenza fissa di eventi e scrive in GPIOR0 lo stato dopo ognuno. Cambia una casella della tabella e osserva come cambia la sequenza senza toccare il codice.',
    program: `#include <avr/io.h>
#include <stdint.h>

enum { FERMO, MARCIA, PAUSA, ALLARME, NSTATI };
enum { EV_START, EV_STOP, EV_GUASTO, EV_RESET, NEVENTI };

static const uint8_t next[NSTATI][NEVENTI] = {
    /*            START    STOP   GUASTO   RESET  */
    /* FERMO   */ { MARCIA, FERMO, ALLARME, FERMO  },
    /* MARCIA  */ { MARCIA, PAUSA, ALLARME, MARCIA },
    /* PAUSA   */ { MARCIA, FERMO, ALLARME, PAUSA  },
    /* ALLARME */ { ALLARME, ALLARME, ALLARME, FERMO },
};
static const uint8_t eventi[6] = { EV_START, EV_STOP, EV_START, EV_GUASTO, EV_START, EV_RESET };

int main(void) {
    uint8_t s = FERMO, i;
    for (i = 0; i < 6; i++) {
        s = next[s][eventi[i]];
        GPIOR0 = s;
    }
    while (1) { }
}`,
  },
  theory: `## Stati, eventi, transizioni
Una **macchina a stati finiti** (finite state machine, FSM) descrive un sistema che in ogni istante si trova in uno solo di un numero finito di **stati**. Gli **eventi** (un pulsante premuto, un finecorsa raggiunto, un tempo scaduto, un byte ricevuto) provocano **transizioni** verso altri stati; le **azioni** sono ciò che il firmware fa entrando in uno stato o durante una transizione (accendere un motore, far partire un timer). Una **guardia** (guard) è una condizione che abilita una transizione: «chiudi solo se la fotocellula è libera».

Quasi ogni macchina industriale è una FSM: il ciclo di una pressa, un semaforo, una porta automatica, il parser di n01. Disegnare il **diagramma degli stati** prima di scrivere codice costringe a chiedersi, per ogni stato, che cosa succede a **ogni** evento, compresi quelli «impossibili».

## Due implementazioni
**Con switch**: una variabile di stato e un \`switch\` che, per lo stato corrente, esamina gli eventi.

\`\`\`
switch (stato) {
case APERTA:  if (pulsante && fotocellula_libera) { stato = CHIUSURA; motore_giu(); } break;
case CHIUSURA: if (finecorsa_chiusa) { stato = CHIUSA; motore_stop(); } ... break;
}
\`\`\`

Leggibile e flessibile (guardie, azioni diverse per transizione), ma la logica è sparsa nel codice.

**A tabella** (table-driven): una matrice \`next[stato][evento]\` contiene lo stato successivo, eventualmente con un puntatore all'azione. Il codice è un ciclo di tre righe; la tabella si verifica a colpo d'occhio, si genera da uno strumento e si può mettere in Flash. Le guardie complesse sono meno naturali.

## Il tick e i timeout
La FSM gira in un ciclo guidato da un **tick** periodico (qui 1 ms, dal flag OCF0A del Timer0 in modalità CTC, senza interrupt): a ogni tick si leggono gli ingressi, si calcolano gli eventi (per esempio il **fronte** di un pulsante, non il livello) e si esegue al più una transizione. Ogni stato «di movimento» deve avere un **timeout**: se il motore è acceso da troppo tempo senza raggiungere il finecorsa, qualcosa è guasto (motore bloccato, finecorsa rotto) e la macchina deve andare in uno stato sicuro. Il contatore del tempo di stato si azzera a ogni transizione.

Regole pratiche:

- le uscite dipendono solo dallo stato (macchina di **Moore**) oppure si cambiano solo nelle transizioni (macchina di **Mealy**): mai sparse a caso;
- uscite incompatibili (salita e discesa) si scrivono insieme in un solo accesso al registro, così non esiste un istante in cui sono entrambe attive;
- lo stato iniziale dopo il reset si ricava dagli ingressi (dov'è la porta?) e non si dà per scontato;
- uno stato di guasto si lascia solo con un intervento esplicito (reset, manutenzione).

## Macchine a stati gerarchiche
Con molti stati le transizioni comuni esplodono: «arresto di emergenza» deve portare in EMERGENZA da qualunque stato operativo. Le **macchine a stati gerarchiche** (hierarchical state machines, HSM, introdotte con gli statechart di Harel e riprese da UML) annidano gli stati: MANUALE e AUTOMATICO sono **sottostati** del superstato OPERATIVO. Un evento non gestito dal sottostato risale al genitore; la transizione su ARRESTO si scrive una volta sola in OPERATIVO. Si implementano con una tabella dei genitori e una funzione che prova a gestire l'evento risalendo la gerarchia.

> La porta del garage dell'esercizio finale è un modello: posizione che avanza di 5 ms in 5 ms quando un'uscita motore è attiva, finecorsa ideali. Un automatismo reale per porte e cancelli deve rispettare norme di sicurezza specifiche (limitazione delle forze, dispositivi di protezione certificati) che questo prototipo non soddisfa.`,
  schematic: `
                 pulsante                  fc aperta
   ┌────────┐ ───────────► ┌──────────┐ ───────────► ┌────────┐
   │ CHIUSA │              │ APERTURA │              │ APERTA │
   └────────┘              └──────────┘              └────────┘
       ▲                 pulsante │  ▲  │ 1500 ms        │ pulsante
       │ fc chiusa                ▼  │  └──► GUASTO     │ e fotocellula libera
       │                  ┌───────┐  │ fotocellula      ▼
       │                  │ FERMA │  │ interrotta  ┌──────────┐
       │                  └───────┘  └─────────────│ CHIUSURA │
       │      pulsante e fotocellula libera ─────► └──────────┘
       └──────────────────────────────────────────────┘  (pulsante → FERMA, 1500 ms → GUASTO)
  Ingressi (pull-up, attivi bassi): D2 pulsante, D3 fc aperta, D4 fc chiusa, D5 fotocellula
  Uscite: D8 (PB0) salita, D9 (PB1) discesa, D13 (PB5) guasto`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «8-bit Timer/Counter0 with PWM», paragrafo «Clear Timer on Compare Match (CTC) Mode» e descrizione di TIFR0', what: 'tick periodico con OCR0A e flag OCF0A, che si cancella scrivendo 1' },
    { doc: 'D. Harel, «Statecharts: a visual formalism for complex systems», Science of Computer Programming, 1987', ref: 'stati annidati (gerarchia) e transizioni di gruppo', what: 'origine delle macchine a stati gerarchiche' },
  ],
  terms: { 'macchina a stati finiti': 'finite state machine (FSM)', 'stato': 'state', 'evento': 'event', 'transizione': 'transition', 'guardia': 'guard condition', 'tabella di transizione': 'transition table', 'superstato': 'superstate', 'macchina a stati gerarchica': 'hierarchical state machine (HSM)', 'finecorsa': 'limit switch', 'tempo scaduto': 'timeout' },
  exercises: [
    {
      id: 'f01-predict', type: 'PREDICT', title: 'Seguire una tabella di transizione',
      text: 'Leggi il programma: la FSM parte da IDLE e riceve nove eventi. Prevedi gli stati senza eseguirlo, poi verifica nel banco di lavoro.',
      program: `#include <avr/io.h>
#include <stdint.h>

enum { IDLE, RUN, PAUSE, ALARM, NSTATES };
enum { EV_START, EV_STOP, EV_FAULT, EV_RESET, NEVENTS };

static const uint8_t next[NSTATES][NEVENTS] = {
    /*           START  STOP   FAULT  RESET */
    /* IDLE  */ { RUN,   IDLE,  ALARM, IDLE  },
    /* RUN   */ { RUN,   PAUSE, ALARM, RUN   },
    /* PAUSE */ { RUN,   IDLE,  ALARM, PAUSE },
    /* ALARM */ { ALARM, ALARM, ALARM, IDLE  },
};
static const uint8_t events[9] = { EV_START, EV_STOP, EV_STOP, EV_START, EV_FAULT,
                                   EV_START, EV_RESET, EV_START, EV_STOP };

int main(void) {
    uint8_t s = IDLE, i;
    for (i = 0; i < 9; i++) {
        s = next[s][events[i]];
        GPIOR0 = s;
    }
    while (1) { }
}`,
      ms: 1,
      ask: [
        { label: 'Stato (numero) dopo il quinto evento', value: m => m.debugOut[4] },
        { label: 'Stato finale (numero)', value: m => m.debugOut[8] },
        { label: 'Quante volte lo stato è davvero cambiato', value: m => m.debugOut.filter((s, i) => s !== (i ? m.debugOut[i - 1] : 0)).length },
      ],
      hints: [
        'Gli enum valgono 0, 1, 2, … nell\'ordine: IDLE = 0, RUN = 1, PAUSE = 2, ALARM = 3.',
        'Per ogni evento leggi la riga dello stato corrente e la colonna dell\'evento. Conta un cambiamento solo se la casella contiene uno stato diverso da quello attuale.',
        'Sequenza: RUN, PAUSE, IDLE, RUN, ALARM, ALARM, IDLE, RUN, PAUSE.',
      ],
      explain: 'In ALARM l\'evento START non ha effetto: la riga di ALARM porta altrove solo con RESET. In una tabella questi «non fare nulla» sono espliciti e si controllano uno per uno; in uno switch sono semplicemente assenti, ed è lì che si nascondono i casi dimenticati.',
    },
    {
      id: 'f01-hsm', type: 'PREDICT', title: 'Chi gestisce l\'evento?',
      text: 'Macchina gerarchica: MANUALE e AUTOMATICO sono sottostati di OPERATIVO; EMERGENZA è allo stesso livello di OPERATIVO. Un evento non gestito da uno stato risale al genitore. Prevedi l\'esito della sequenza di dieci eventi, partendo da MANUALE.',
      program: `#include <avr/io.h>
#include <stdint.h>

enum { TOP, OPERATIVO, MANUALE, AUTOMATICO, EMERGENZA };
enum { E_MODO, E_CICLO, E_ARRESTO, E_RIPRISTINO };
#define NON_GESTITO 0xFF

static const uint8_t genitore[5] = { TOP, TOP, OPERATIVO, OPERATIVO, TOP };
uint8_t cicli;          // cicli automatici eseguiti
uint8_t dal_genitore;   // eventi gestiti da un superstato

static uint8_t gestisci(uint8_t s, uint8_t e) {
    switch (s) {
    case MANUALE:
        if (e == E_MODO) return AUTOMATICO;
        break;
    case AUTOMATICO:
        if (e == E_MODO) return MANUALE;
        if (e == E_CICLO) { cicli++; return AUTOMATICO; }
        break;
    case OPERATIVO:
        if (e == E_ARRESTO) return EMERGENZA;
        break;
    case EMERGENZA:
        if (e == E_RIPRISTINO) return MANUALE;
        break;
    }
    return NON_GESTITO;
}

static uint8_t smista(uint8_t s, uint8_t e) {
    uint8_t h = s, r;
    while (h != TOP) {
        r = gestisci(h, e);
        if (r != NON_GESTITO) {
            if (h != s) dal_genitore++;
            return r;
        }
        h = genitore[h];                 // risale la gerarchia
    }
    return s;                            // nessuno lo gestisce: ignorato
}

static const uint8_t eventi[10] = { E_CICLO, E_MODO, E_CICLO, E_CICLO, E_ARRESTO,
                                    E_CICLO, E_MODO, E_RIPRISTINO, E_MODO, E_ARRESTO };

int main(void) {
    uint8_t s = MANUALE, i;
    for (i = 0; i < 10; i++) {
        s = smista(s, eventi[i]);
        GPIOR0 = s;
    }
    while (1) { }
}`,
      ms: 1,
      ask: [
        { label: 'Stato finale (numero)', value: m => m.debugOut[9] },
        { label: 'Valore finale di cicli', value: (m, P) => P.variable(m, 'cicli') },
        { label: 'Valore finale di dal_genitore', value: (m, P) => P.variable(m, 'dal_genitore') },
        { label: 'Stato dopo il settimo evento (numero)', value: m => m.debugOut[6] },
      ],
      hints: [
        'Numeri degli stati: TOP 0, OPERATIVO 1, MANUALE 2, AUTOMATICO 3, EMERGENZA 4. In MANUALE l\'evento CICLO non è gestito da nessuno.',
        'ARRESTO non compare in MANUALE né in AUTOMATICO: lo gestisce il genitore OPERATIVO, e ogni volta dal_genitore aumenta. EMERGENZA non ha OPERATIVO come genitore.',
        'Stati dopo ogni evento: 2, 3, 3, 3, 4, 4, 4, 2, 3, 4.',
      ],
      explain: 'La transizione verso EMERGENZA è scritta una sola volta, nel superstato, e vale per tutti i sottostati presenti e futuri. Senza gerarchia andrebbe ripetuta in ogni stato operativo, e prima o poi qualcuno se ne dimentica una.',
    },
    {
      id: 'f01-final', type: 'WRITE', title: 'La porta del garage', final: true,
      text: `Scrivi la FSM di una porta motorizzata. Ingressi con pull-up interno, attivi bassi: pulsante D2 (PD2), finecorsa «aperta» D3 (PD3), finecorsa «chiusa» D4 (PD4), fotocellula D5 (PD5, 0 = fascio interrotto). Uscite: PB0 salita, PB1 discesa, PB5 LED di guasto. Un modello fisico muove la porta (0,6 s di corsa).
- All'avvio: finecorsa chiusa attivo → CHIUSA; finecorsa aperta attivo → APERTA; altrimenti FERMA.
- CHIUSA: pulsante → APERTURA.
- APERTURA (PB0): finecorsa aperta → APERTA; altrimenti pulsante → FERMA; altrimenti dopo 1500 ms nello stato → GUASTO.
- APERTA: pulsante con fotocellula libera → CHIUSURA.
- CHIUSURA (PB1): finecorsa chiusa → CHIUSA; altrimenti fotocellula interrotta → APERTURA; altrimenti pulsante → FERMA; altrimenti dopo 1500 ms → GUASTO.
- FERMA: pulsante con fotocellula libera → CHIUSURA.
- GUASTO (PB5, motori spenti): ci resta fino al reset.
«Pulsante» significa fronte di pressione, non livello. Usa un tick di 1 ms dal Timer0, senza interrupt.`,
      starter: `#include <avr/io.h>
#include <stdint.h>

enum { CHIUSA, APERTURA, APERTA, CHIUSURA, FERMA, GUASTO };

// Uscite in funzione dello stato, scritte con un solo accesso a PORTB
static void uscite(uint8_t s) {
    uint8_t v = PORTB & ~((1 << PB0) | (1 << PB1) | (1 << PB5));
    if (s == APERTURA) v |= (1 << PB0);
    if (s == CHIUSURA) v |= (1 << PB1);
    if (s == GUASTO) v |= (1 << PB5);
    PORTB = v;
}

int main(void) {
    uint8_t s = CHIUSA;
    DDRB |= (1 << DDB0) | (1 << DDB1) | (1 << DDB5);
    PORTD |= (1 << PD2) | (1 << PD3) | (1 << PD4) | (1 << PD5);   // pull-up
    OCR0A = 249;                                                  // tick di 1 ms
    TCCR0A = (1 << WGM01);
    TCCR0B = (1 << CS01) | (1 << CS00);
    uscite(s);
    while (1) {
        if (!(TIFR0 & (1 << OCF0A))) continue;
        TIFR0 = (1 << OCF0A);
        // TODO: eventi (fronte del pulsante, finecorsa, fotocellula, timeout) e transizioni
    }
}`,
      solution: `#include <avr/io.h>
#include <stdint.h>

#define TIMEOUT_MS 1500

enum { CHIUSA, APERTURA, APERTA, CHIUSURA, FERMA, GUASTO };

static void uscite(uint8_t s) {
    uint8_t v = PORTB & ~((1 << PB0) | (1 << PB1) | (1 << PB5));
    if (s == APERTURA) v |= (1 << PB0);
    if (s == CHIUSURA) v |= (1 << PB1);
    if (s == GUASTO) v |= (1 << PB5);
    PORTB = v;
}

int main(void) {
    uint8_t s, n, in, prec = 1, premuto, fc_aperta, fc_chiusa, libera;
    uint16_t t_stato = 0;
    DDRB |= (1 << DDB0) | (1 << DDB1) | (1 << DDB5);
    PORTD |= (1 << PD2) | (1 << PD3) | (1 << PD4) | (1 << PD5);
    OCR0A = 249;
    TCCR0A = (1 << WGM01);
    TCCR0B = (1 << CS01) | (1 << CS00);
    if (!(PIND & (1 << PIND4))) s = CHIUSA;              // stato iniziale dagli ingressi
    else if (!(PIND & (1 << PIND3))) s = APERTA;
    else s = FERMA;
    uscite(s);
    while (1) {
        if (!(TIFR0 & (1 << OCF0A))) continue;
        TIFR0 = (1 << OCF0A);
        if (t_stato < 0xFFFF) t_stato++;
        in = PIND;
        premuto = prec && !(in & (1 << PIND2));          // fronte di discesa
        prec = (in >> PIND2) & 1;
        fc_aperta = !(in & (1 << PIND3));
        fc_chiusa = !(in & (1 << PIND4));
        libera = (in >> PIND5) & 1;
        n = s;
        switch (s) {
        case CHIUSA:
            if (premuto) n = APERTURA;
            break;
        case APERTURA:
            if (fc_aperta) n = APERTA;
            else if (premuto) n = FERMA;
            else if (t_stato >= TIMEOUT_MS) n = GUASTO;
            break;
        case APERTA:
            if (premuto && libera) n = CHIUSURA;
            break;
        case CHIUSURA:
            if (fc_chiusa) n = CHIUSA;
            else if (!libera) n = APERTURA;
            else if (premuto) n = FERMA;
            else if (t_stato >= TIMEOUT_MS) n = GUASTO;
            break;
        case FERMA:
            if (premuto && libera) n = CHIUSURA;
            break;
        default:
            break;                                       // GUASTO: solo il reset ne esce
        }
        if (n != s) { s = n; t_stato = 0; uscite(s); }
    }
}`,
      scenarios: [
        doorSc('Apertura e chiusura complete', 1700, { presses: [100, 900] }),
        doorSc('Ostacolo, fotocellula e arresto a metà', 2400, { presses: [100, 800, 1300, 1500, 1700, 1850], beam: [[1000, 1100], [1250, 1450]] }),
        doorSc('Motore bloccato: timeout e guasto', 1900, { stuck: true, presses: [100, 1800] }),
        doorSc('Avvio a metà corsa', 600, { pos: 300, presses: [100] }),
      ],
      hints: [
        'Disegna prima il diagramma: sei stati, e per ognuno gli eventi che lo fanno uscire, nell\'ordine di priorità del testo. Gli altri eventi non fanno nulla.',
        'A ogni tick calcola gli eventi: premuto = livello precedente alto e livello attuale basso; finecorsa e fotocellula si leggono a livello. Tieni un contatore dei millisecondi passati nello stato corrente e azzeralo a ogni transizione.',
        'Lo stato iniziale si decide prima del ciclo leggendo PIND4 e PIND3. Nel case CHIUSURA l\'ordine è: finecorsa chiusa, fotocellula interrotta (torna in APERTURA), pulsante (FERMA), timeout (GUASTO). Chiama uscite(s) solo quando lo stato cambia.',
      ],
      explain: 'La FSM separa ciò che il sistema «sa» (lo stato) da ciò che «vede» (gli ingressi del tick). Timeout, fotocellula e stato iniziale sono le parti che rendono la macchina sicura: senza timeout un motore bloccato resterebbe alimentato per sempre, senza lettura iniziale dei finecorsa la porta potrebbe partire nella direzione sbagliata dopo un reset.',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'pulsanti', 'led', 'resistori', 'breadboard'],
    safety: ['Le uscite motore sono simulate da LED con resistore da 330 Ω: nessun motore collegato ai pin.', 'Un motore vero richiede un ponte H o un driver di potenza (strato a01), mai un pin diretto.', 'Il caricamento del firmware sulla scheda parte solo dopo la tua conferma.'],
    steps: ['Collega quattro pulsanti verso GND su D2, D3, D4, D5 (pull-up interni) e tre LED con resistore su D8, D9, D13.', 'Carica la soluzione. Tieni premuto il pulsante di D4 (porta chiusa) durante il reset, poi premi D2: si accende il LED di salita.', 'Non premere il finecorsa D3 e misura con un cronometro dopo quanto si accende il LED di guasto.'],
    measure: [{ key: 't', label: 'Tempo fra l\'accensione del LED di salita e il LED di guasto', unit: 's' }],
    compare: m => [`Nel firmware il timeout è di 1500 ms contati a tick di 1 ms dal Timer0, cioè 1,5 s nell'emulatore. Hai misurato ${m.t} s: la differenza è soprattutto il tuo tempo di reazione con il cronometro, il quarzo della scheda sbaglia di poche parti per milione.`],
  },
  next: 'f02 rende la FSM guidata da eventi in coda; i01 mostra la stessa logica nel ciclo di scansione di un PLC; x01 parte dagli stati sicuri e dai timeout per l\'analisi dei guasti.',
});

/* ─────────── f02: ring buffer fra ISR e main ─────────── */
// Scenari del ring buffer: blocchi di byte a istanti assoluti; quelli che arrivano entro INIT_MS trovano il main ancora occupato
const INIT_MS = 60, RB_N = 16;
function ringExpected(blocks) {
  let stored = 0, drop = 0, kept = [];
  for (const b of blocks) for (const c of b.bytes) {
    if (b.atMs < INIT_MS) { if (stored < RB_N) { stored++; kept.push(c); } else drop++; }
    else kept.push(c);
  }
  const up = kept.map(c => (c >= 97 && c <= 122) ? c - 32 : c);
  return { text: String.fromCharCode(...up), drop };
}
const ringSc = (name, ms, blocks) => ({
  name, ms,
  setup: m => {
    m.drive('D0', 1);
    for (const b of blocks) { let t = cyc(m, b.atMs); for (const c of b.bytes) { t = m.uartSend([c], 9600, t) + cyc(m, b.gapMs || 0); } }
  },
  check: (m, ref, P) => {
    const want = ringExpected(blocks), got = m.uartText(), ov = P.variable(m, 'overflows');
    return [
      [got === want.text, `Eco in maiuscolo di ${want.text.length} caratteri, nell'ordine di arrivo`, JSON.stringify(got)],
      [ov === want.drop, `overflows = ${want.drop} (byte scartati perché il buffer era pieno)`, ov === undefined ? 'variabile globale «overflows» non trovata' : String(ov)],
    ];
  },
});
const txt = s => [...s].map(c => c.charCodeAt(0));

ESE.layer({
  id: 'f02', domain: 9, title: 'Ring buffer, eventi, architettura event-driven e memory pool', en: 'Ring buffers, events, event-driven architecture and memory pools',
  requires: ['f01', 'p07'],
  objectives: [
    'Implementare un ring buffer con dimensione potenza di due, indici liberi a 8 bit e distinzione fra pieno e vuoto.',
    'Collegare un produttore in interrupt e un consumatore nel main senza sezioni critiche, con un solo scrittore per indice.',
    'Gestire l\'overflow in modo esplicito e contato.',
    'Organizzare il firmware attorno a una coda di eventi e allocare memoria con un pool di blocchi fissi.',
  ],
  observe: {
    text: 'L\'interrupt di ricezione mette ogni byte in un ring buffer da 8 posti; il main, che all\'inizio è occupato per 30 ms, li ritrasmette quando può. Invia dal terminale seriale «abcdefghij» tutto d\'un fiato: i primi 8 caratteri arrivano, gli ultimi 2 vengono scartati e contati in GPIOR0. Guarda nella vista «Memoria» gli indici head e tail che crescono senza mai essere riportati a zero.',
    program: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <util/delay.h>
#include <stdint.h>

#define N 8
volatile uint8_t buf[N];
volatile uint8_t head, tail;     // head lo scrive solo l'ISR, tail solo il main

ISR(USART_RX_vect) {
    uint8_t b = UDR0;
    if ((uint8_t)(head - tail) < N) { buf[head & (N - 1)] = b; head++; }
    else GPIOR0 = GPIOR0 + 1;    // conta i byte persi
}

int main(void) {
    UBRR0 = 103;
    UCSR0B = (1 << RXEN0) | (1 << TXEN0) | (1 << RXCIE0);
    UCSR0C = (1 << UCSZ01) | (1 << UCSZ00);
    sei();
    _delay_ms(30);
    while (1) {
        if (tail != head) {
            uint8_t c = buf[tail & (N - 1)];
            tail++;
            while (!(UCSR0A & (1 << UDRE0))) { }
            UDR0 = c;
        }
    }
}`,
  },
  theory: `## Il problema: velocità diverse
Un byte arriva dalla seriale ogni 1,04 ms a 9600 baud, ma il main può essere occupato per decine di millisecondi (un calcolo, una scrittura in EEPROM). Il registro UDR0 tiene solo due byte: senza un buffer i dati si perdono (flag DOR0). La soluzione classica è un **ring buffer** (buffer circolare, coda FIFO) fra chi produce (l'interrupt) e chi consuma (il main).

## Ring buffer con indici liberi
L'implementazione più robusta su un microcontrollore usa:

- una dimensione **potenza di due** (8, 16, 32…), così la posizione è \`indice & (N − 1)\` invece di una divisione;
- due indici a 8 bit, **head** (scrittura) e **tail** (lettura), che crescono sempre e tornano a 0 da soli dopo 255;
- il numero di elementi è \`(uint8_t)(head − tail)\`, corretto anche dopo il giro grazie all'aritmetica modulo 256;
- **vuoto** se head == tail, **pieno** se head − tail == N: tutti gli N posti sono utilizzabili.

La variante con indici già ridotti (0…N−1) deve sacrificare un posto o tenere un contatore separato per distinguere pieno da vuoto. Con indici a 8 bit N può arrivare al massimo a 128 (N deve dividere 256 e head − tail deve poter valere N).

## Un produttore, un consumatore, nessuna sezione critica
Se **head lo scrive solo l'ISR** e **tail solo il main**, e ogni indice è un byte (letto e scritto con un'istruzione), non servono \`cli()\`/\`sei()\`:

- il produttore scrive prima il dato nel buffer, **poi** incrementa head: il consumatore non vede mai un posto occupato prima che il dato ci sia;
- il consumatore legge il dato, **poi** incrementa tail: il produttore non riusa il posto troppo presto.

Le variabili condivise vanno dichiarate **volatile** (c03), altrimenti il compilatore può tenere head in un registro e il main non vedrebbe mai arrivare nulla. Con indici a 16 bit su un AVR a 8 bit la lettura non sarebbe più atomica: è un caso di race condition (r03).

## Overflow: decidere che cosa perdere
Quando il buffer è pieno qualcosa va perso. Si può scartare il dato nuovo (il più semplice in un'ISR), sovrascrivere il più vecchio (utile per i log, f04), o fermare il mittente (controllo di flusso, RTS/CTS o XON/XOFF). In ogni caso l'evento va **contato**: un contatore di overflow diverso da zero in campo è un'informazione diagnostica preziosa e dice che il buffer è sottodimensionato o il consumatore troppo lento.

## Architettura guidata dagli eventi
Generalizzando: le ISR e i timer non fanno lavoro, **pubblicano eventi** (piccoli codici, magari con un parametro) in una **coda di eventi**; il main li estrae uno alla volta e li passa alle macchine a stati (f01). Vantaggi: ISR brevi e latenza bassa, un solo punto in cui avviene l'elaborazione, ordine degli eventi conservato, facile da testare iniettando eventi. È lo schema dei framework «active object» e, in grande, dei sistemi operativi real-time (r04).

## Memory pool
\`malloc\` su un microcontrollore con 2 KB di SRAM è rischiosa: tempi non deterministici e **frammentazione** (la memoria libera c'è, ma a pezzi troppo piccoli). Un **memory pool** divide un'area statica in blocchi di dimensione fissa; i blocchi liberi formano una lista (free list): allocare e liberare costano poche istruzioni, sempre le stesse, e la frammentazione non esiste. Si usa per messaggi ed eventi con dati allegati.

> L'emulatore riproduce l'interrupt di ricezione e il flag DOR0; la USART ha comunque un buffer di ricezione a due livelli come il chip, quindi un main lento senza ring buffer perde dati esattamente come sulla scheda.`,
  schematic: `
        ISR(USART_RX)                         main()
        produttore                            consumatore
            │                                     ▲
            ▼ buf[head & 15], head++              │ buf[tail & 15], tail++
   ┌───┬───┬───┬───┬───┬───┬───┬───┬───┬───┬───┬───┬───┬───┬───┬───┐
   │   │   │ x │ x │ x │ x │ x │   │   │   │   │   │   │   │   │   │  N = 16
   └───┴───┴───┴───┴───┴───┴───┴───┴───┴───┴───┴───┴───┴───┴───┴───┘
             ▲ tail                ▲ head      elementi = head − tail (mod 256)
   vuoto: head == tail     pieno: head − tail == 16`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «USART0», paragrafi «Receiving Frames with 5 to 8 Data Bits» e «Receiver Error Flags»', what: 'buffer di ricezione a due livelli e flag di overrun DOR0' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «Interrupts», tabella «Reset and Interrupt Vectors in ATmega328P»', what: 'vettore USART_RX dell\'interrupt di ricezione' },
  ],
  terms: { 'buffer circolare': 'ring buffer / circular buffer', 'produttore': 'producer', 'consumatore': 'consumer', 'coda di eventi': 'event queue', 'guidato dagli eventi': 'event-driven', 'traboccamento': 'overflow', 'lista dei liberi': 'free list', 'pool di memoria': 'memory pool', 'frammentazione': 'fragmentation' },
  exercises: [
    {
      id: 'f02-predict', type: 'PREDICT', title: 'Indici e posti di un ring buffer',
      text: 'Ring buffer da 8 posti con indici liberi a 8 bit, che scarta i dati nuovi quando è pieno. Prevedi lo stato finale.',
      program: `#include <avr/io.h>
#include <stdint.h>

#define RB_SIZE 8
#define RB_MASK (RB_SIZE - 1)

uint8_t buf[RB_SIZE];
uint8_t head, tail, dropped;

uint8_t rb_put(uint8_t v) {
    if ((uint8_t)(head - tail) == RB_SIZE) { dropped++; return 0; }
    buf[head & RB_MASK] = v;
    head++;
    return 1;
}

uint8_t rb_get(uint8_t *v) {
    if (head == tail) return 0;
    *v = buf[tail & RB_MASK];
    tail++;
    return 1;
}

int main(void) {
    uint8_t i, x = 0;
    for (i = 1; i <= 10; i++) rb_put(i * 10);
    for (i = 0; i < 3; i++) rb_get(&x);
    for (i = 0; i < 5; i++) rb_put(200 + i);
    rb_get(&x);
    GPIOR0 = x;
    while (1) { }
}`,
      ms: 1,
      ask: [
        { label: 'Valore finale di dropped', value: (m, P) => P.variable(m, 'dropped') },
        { label: 'Valore finale di head', value: (m, P) => P.variable(m, 'head') },
        { label: 'Elementi ancora nel buffer alla fine', value: (m, P) => (P.variable(m, 'head') - P.variable(m, 'tail')) & 0xFF },
        { label: 'Valore letto dall\'ultima rb_get (scritto in GPIOR0)', value: m => m.debugOut[0] },
      ],
      hints: [
        'Dei primi 10 inserimenti solo 8 trovano posto; head si ferma quando head − tail vale 8.',
        'Tre letture liberano tre posti; dei 5 inserimenti successivi ne entrano 3. I dati escono nell\'ordine in cui sono entrati.',
        'Alla fine head = 11, tail = 4, dropped = 4; l\'ultima lettura restituisce il quarto valore inserito.',
      ],
      explain: 'head e tail non vengono mai riportati a zero: è la loro differenza a contare. Con indici a 8 bit e N = 8 il conto resta giusto anche dopo 255 inserimenti, perché sia la differenza sia la maschera lavorano modulo una potenza di due.',
    },
    {
      id: 'f02-pool', type: 'PREDICT', title: 'Un pool di blocchi fissi',
      text: 'Un pool di 4 blocchi da 8 byte con lista dei liberi gestita da indici. alloc() restituisce l\'indice del blocco (0xFF se non ce ne sono), release() lo rimette in testa alla lista. Prevedi gli indici restituiti.',
      program: `#include <avr/io.h>
#include <stdint.h>

#define NBLK 4
#define NIL 0xFF

uint8_t pool[NBLK][8];
uint8_t next_free[NBLK];
uint8_t free_head;
uint8_t nfree;

void pool_init(void) {
    uint8_t i;
    for (i = 0; i < NBLK; i++) next_free[i] = i + 1;
    next_free[NBLK - 1] = NIL;
    free_head = 0;
    nfree = NBLK;
}

uint8_t alloc(void) {
    uint8_t b = free_head;
    if (b == NIL) return NIL;
    free_head = next_free[b];
    nfree--;
    return b;
}

void release(uint8_t b) {
    next_free[b] = free_head;
    free_head = b;
    nfree++;
}

int main(void) {
    uint8_t a, b, c, d, e, f;
    pool_init();
    a = alloc(); b = alloc(); c = alloc();
    release(b);
    d = alloc(); e = alloc(); f = alloc();
    release(a);
    GPIOR0 = a; GPIOR0 = b; GPIOR0 = c; GPIOR0 = d; GPIOR0 = e; GPIOR0 = f;
    pool[d][0] = 0x55;
    while (1) { }
}`,
      ms: 1,
      ask: [
        { label: 'Indice restituito a d', value: m => m.debugOut[3] },
        { label: 'Indice restituito a e', value: m => m.debugOut[4] },
        { label: 'Valore restituito a f (decimale)', value: m => m.debugOut[5] },
        { label: 'Valore finale di nfree', value: (m, P) => P.variable(m, 'nfree') },
      ],
      hints: [
        'All\'inizio la lista dei liberi è 0 → 1 → 2 → 3 → NIL. alloc() prende sempre la testa.',
        'release(b) rimette il blocco 1 in testa: la lista diventa 1 → 3 → NIL.',
        'd riceve il blocco appena liberato, e l\'ultimo libero, f trova la lista vuota (0xFF = 255). Alla fine viene liberato a.',
      ],
      explain: 'Allocare e liberare costano poche istruzioni, sempre le stesse: tempo deterministico, nessuna frammentazione. Il blocco appena liberato viene riusato per primo (LIFO), il che è anche favorevole alla cache sui processori che ne hanno una. Il limite è che tutti i blocchi hanno la stessa dimensione: per messaggi di taglie diverse si usano più pool.',
    },
    {
      id: 'f02-final', type: 'WRITE', title: 'Ricezione seriale senza perdite', final: true,
      text: `Il main all'avvio resta occupato per 60 ms (la riga _delay_ms(60) va lasciata), poi ritrasmette ogni carattere ricevuto convertendo le minuscole in maiuscole. Così com'è il firmware perde quasi tutto. Riscrivi la ricezione con un ring buffer:
- 16 posti, indici liberi a 8 bit, head scritto solo dall'interrupt USART_RX_vect e tail solo dal main;
- se il buffer è pieno il byte nuovo viene scartato e la variabile globale volatile uint8_t overflows aumenta di 1.
Il test invia raffiche durante l'inizializzazione, flussi continui e caratteri distanziati, e controlla l'eco e il valore di overflows.`,
      starter: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <util/delay.h>
#include <stdint.h>

volatile uint8_t last;
volatile uint8_t has_data;
volatile uint8_t overflows;

ISR(USART_RX_vect) {
    if (has_data) overflows++;
    last = UDR0;
    has_data = 1;
}

int main(void) {
    uint8_t c;
    UBRR0 = 103;
    UCSR0B = (1 << RXEN0) | (1 << TXEN0) | (1 << RXCIE0);
    UCSR0C = (1 << UCSZ01) | (1 << UCSZ00);
    sei();
    _delay_ms(60);                       // inizializzazione lenta: va lasciata
    while (1) {
        if (has_data) {
            c = last;
            has_data = 0;
            if (c >= 'a' && c <= 'z') c = c - 'a' + 'A';
            while (!(UCSR0A & (1 << UDRE0))) { }
            UDR0 = c;
        }
    }
}`,
      solution: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <util/delay.h>
#include <stdint.h>

#define RB_SIZE 16
#define RB_MASK (RB_SIZE - 1)

volatile uint8_t rb[RB_SIZE];
volatile uint8_t rb_head;        // scritto solo dall'ISR
volatile uint8_t rb_tail;        // scritto solo dal main
volatile uint8_t overflows;

ISR(USART_RX_vect) {
    uint8_t b = UDR0;
    if ((uint8_t)(rb_head - rb_tail) == RB_SIZE) {
        overflows++;                     // pieno: scarta il nuovo e conta
    } else {
        rb[rb_head & RB_MASK] = b;       // prima il dato...
        rb_head++;                       // ...poi l'indice
    }
}

static uint8_t rb_get(uint8_t *b) {
    if (rb_tail == rb_head) return 0;
    *b = rb[rb_tail & RB_MASK];
    rb_tail++;
    return 1;
}

int main(void) {
    uint8_t c;
    UBRR0 = 103;
    UCSR0B = (1 << RXEN0) | (1 << TXEN0) | (1 << RXCIE0);
    UCSR0C = (1 << UCSZ01) | (1 << UCSZ00);
    sei();
    _delay_ms(60);
    while (1) {
        if (rb_get(&c)) {
            if (c >= 'a' && c <= 'z') c = c - 'a' + 'A';
            while (!(UCSR0A & (1 << UDRE0))) { }
            UDR0 = c;
        }
    }
}`,
      require: [[/_delay_ms\s*\(\s*60\s*\)/, 'L\'attesa iniziale _delay_ms(60) fa parte della specifica: va lasciata.']],
      scenarios: [
        ringSc('Raffica di 24 caratteri durante l\'inizializzazione', 110, [{ atMs: 5, bytes: txt('abcdefghijklmnopqrstuvwx') }]),
        ringSc('Raffica che entra tutta, poi 30 caratteri distanziati', 240, [{ atMs: 5, bytes: txt('ring-16!') }, { atMs: 100, gapMs: 3, bytes: txt('the quick brown fox jumps over') }]),
        ringSc('Due raffiche: con il main occupato e con il main libero', 175, [{ atMs: 4, bytes: txt('primaraffica-lunga!!') }, { atMs: 120, bytes: txt('secondaraffica-zz09') }]),
      ],
      hints: [
        'Il problema dello starter: una sola variabile può tenere un byte, mentre durante i 60 ms ne arrivano molti. Serve una coda con un indice di scrittura e uno di lettura.',
        'Con indici liberi a 8 bit: elementi = (uint8_t)(head − tail); pieno se vale 16; posizione = indice & 15. L\'ISR scrive il dato e poi incrementa head; il main legge il dato e poi incrementa tail.',
        'Dichiara volatile il buffer, i due indici e overflows. Nell\'ISR: se pieno, overflows++; altrimenti rb[rb_head & 15] = b; rb_head++. Nel main: se rb_tail != rb_head, prendi rb[rb_tail & 15] e incrementa rb_tail.',
      ],
      explain: 'Durante i 60 ms di inizializzazione la coda assorbe 16 caratteri; gli altri sono persi, ma contati. Dopo, il consumatore svuota la coda alla stessa velocità della linea. Nessuna sezione critica: ogni indice ha un solo scrittore ed è lungo un byte, quindi letture e scritture sono atomiche.',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'usb-seriale'],
    safety: ['Si usa solo la porta USB della scheda.', 'Il caricamento del firmware sulla scheda parte solo dopo la tua conferma.'],
    steps: ['Carica la soluzione del ring buffer.', 'Subito dopo il reset incolla nel terminale seriale (9600 baud) una riga di 40 caratteri.', 'Conta quanti caratteri tornano indietro; poi incolla la stessa riga a scheda già avviata.'],
    measure: [{ key: 'n', label: 'Caratteri ricevuti in eco dopo il reset', unit: 'caratteri' }],
    compare: m => [`Se tutti i 40 caratteri arrivano entro i primi 60 ms il modello prevede 16 caratteri in eco; hai contato ${m.n}. Sulla scheda vera il reset via USB e il bootloader allungano l'avvio, e il terminale può spezzare l'invio: per questo il numero reale può essere diverso.`],
  },
  next: 'f03 separa i driver dalla logica con un\'interfaccia (HAL); f04 riusa il ring buffer per il registro dei guasti; r03 analizza le race condition che qui sono state evitate per costruzione.',
});

/* ─────────── f03: HAL con puntatori a funzione, due schede ─────────── */
// Scheda A: LED PB5 (D13), pulsante PD2 (D2). Scheda B: LED PB0 (D8), pulsante PC3 (A3). Strap di revisione su PD7 (D7): 0 = scheda B.
const halSc = (name, board, presses, decoys = []) => ({
  name, ms: Math.max(...presses, ...decoys, 0) + 200,
  setup: m => {
    m.drive('D2', 1); m.drive('A3', 1);
    if (board === 'B') m.drive('D7', 0);
    const pin = board === 'A' ? 'D2' : 'A3';
    for (const t of presses) m.press(pin, t, { holdMs: 60 });
    for (const t of decoys) m.press(board === 'A' ? 'A3' : 'D2', t, { holdMs: 60 });
  },
  check: (m, ref, P) => {
    const led = board === 'A' ? 'B5' : 'B0', other = board === 'A' ? 'B0' : 'B5';
    const all = [...presses.map(t => ({ t, real: true })), ...decoys.map(t => ({ t, real: false }))].sort((a, b) => a.t - b.t);
    let k = 0; const want = [], got = [];
    for (const p of all) { if (p.real) k++; want.push(k % 2); got.push(P.levelAt(m, led, p.t + 100)); }
    const otherOut = (m.reg('DDRB') >> (other === 'B5' ? 5 : 0)) & 1;
    return [
      [got.every((v, i) => v === want[i]), `LED della scheda ${board} (${led}) dopo ogni pressione: ${want.join(' ')}`, got.join(' ')],
      [otherOut === 0, `Il pin del LED dell'altra scheda (${other}) resta un ingresso`, otherOut ? `${other} configurato come uscita` : 'ingresso'],
    ];
  },
});

ESE.layer({
  id: 'f03', domain: 9, title: 'HAL, BSP, driver layer, application layer e portabilità', en: 'HAL, BSP, driver layer, application layer and portability',
  requires: ['f02', 'p10'],
  objectives: [
    'Distinguere i livelli di un firmware: application, servizi, driver, HAL, BSP, e le loro dipendenze ammesse.',
    'Definire un\'interfaccia hardware con una struct di puntatori a funzione.',
    'Far girare la stessa applicazione su due schede con pin diversi, scegliendo la scheda all\'avvio.',
    'Riconoscere il costo (Flash, cicli, indirezione) e il beneficio (test, portabilità) dell\'astrazione.',
  ],
  observe: {
    text: 'Una «HAL» minima: la struct contiene due puntatori a funzione. L\'applicazione chiama hw->led() senza sapere su quale pin si trova il LED. Il programma usa la scheda A (LED su D13); metti SCHEDA_B a 1 e il LED passa su D8 senza toccare blink().',
    program: `#include <avr/io.h>
#include <util/delay.h>
#include <stdint.h>

struct hal {
    void (*init)(void);
    void (*led)(uint8_t on);
};

static void a_init(void) { DDRB |= (1 << DDB5); }
static void a_led(uint8_t on) { if (on) PORTB |= (1 << PB5); else PORTB &= ~(1 << PB5); }
static void b_init(void) { DDRB |= (1 << DDB0); }
static void b_led(uint8_t on) { if (on) PORTB |= (1 << PB0); else PORTB &= ~(1 << PB0); }

static const struct hal scheda_a = { a_init, a_led };
static const struct hal scheda_b = { b_init, b_led };

static void blink(const struct hal *hw) {       // applicazione: nessun registro
    uint8_t on = 0;
    hw->init();
    while (1) { on = !on; hw->led(on); _delay_ms(200); }
}

#define SCHEDA_B 0                              // metti 1 per la scheda B

int main(void) {
    const struct hal *hw = SCHEDA_B ? &scheda_b : &scheda_a;
    blink(hw);
    return 0;
}`,
  },
  theory: `## Perché dividere il firmware in livelli
Un firmware industriale vive più a lungo della sua scheda: il microcontrollore va fuori produzione, una revisione sposta un pin, un cliente vuole un'altra variante. Se la logica della macchina scrive direttamente \`PORTB |= (1 << PB5)\`, ogni cambio hardware tocca tutto il codice. La soluzione è dividere in **livelli**, ognuno dei quali usa solo quello sotto:

- **Application layer**: la logica della macchina (FSM, ricette, allarmi). Non conosce registri né pin.
- **Servizi / middleware**: protocolli (Modbus, n02), registro dei guasti, configurazione (f04), scheduler.
- **Driver**: un dispositivo con il suo stato e i suoi errori (il sensore di temperatura, il display, p10).
- **HAL** (hardware abstraction layer): un'interfaccia uniforme verso le periferiche del microcontrollore: «scrivi un pin», «invia un byte», «leggi l'ADC». I produttori ne forniscono una per famiglia (per esempio la HAL di STM32Cube o CMSIS-Driver per i Cortex-M).
- **BSP** (board support package): ciò che è proprio della **scheda**: quale pin ha il LED, quale UART va al connettore RS-485, la frequenza del quarzo.

Regola d'oro: le dipendenze vanno solo verso il basso. Se un driver chiama una funzione dell'applicazione, i livelli si sono rotti.

## Interfacce con puntatori a funzione
In C un'interfaccia si esprime con una **struct di puntatori a funzione** (in C++ sarebbe una classe astratta):

\`\`\`
struct board {
    void    (*init)(void);
    void    (*led)(uint8_t on);
    uint8_t (*button)(void);
};
\`\`\`

Ogni scheda fornisce la propria istanza \`const\` (che il compilatore può mettere in Flash); l'applicazione riceve un puntatore e chiama \`hw->led(1)\`. In alternativa la scelta si fa **a tempo di compilazione** con file diversi per scheda o con \`#define\` nel BSP: zero costo a run time, ma un binario per scheda. Il puntatore a funzione costa qualche ciclo (una chiamata indiretta con \`icall\`, nessun inlining) e qualche byte di Flash: si paga volentieri per le funzioni chiamate raramente, meno nei cicli stretti dei driver.

## Una sola immagine per più revisioni
Un trucco diffuso: un **pin di strap** (o un partitore letto dall'ADC) codifica la revisione della scheda. All'avvio il firmware lo legge e sceglie il BSP giusto: la produzione gestisce un solo file da programmare. Il pin di strap si legge una volta, con il pull-up acceso e dopo un breve tempo di assestamento.

## Testabilità
Con l'hardware dietro un'interfaccia, l'applicazione si può compilare sul PC con una scheda **finta** (mock) che registra le chiamate e simula gli ingressi: è la base del test unitario del firmware (q02). Questo stesso corso fa qualcosa di simile: i test pilotano i pin dell'emulatore come farebbe un banco di collaudo.

## Portabilità vera
Astrarre i pin non basta: sono specifici anche la dimensione di \`int\`, l'ordine dei byte (endianness), l'allineamento delle struct, l'accesso alla Flash (\`PROGMEM\` esiste solo sugli AVR), la gestione degli interrupt. Codice portabile usa \`stdint.h\`, serializza i dati byte per byte invece di copiare struct in memoria, e confina il resto nel BSP.

> L'esercizio usa due «schede» con mappature diverse dello stesso ATmega328P: è un modello della portabilità, non un porting su un altro microcontrollore, che cambierebbe anche registri, clock e toolchain.`,
  schematic: `
  ┌──────────────────────────────────────────┐
  │ application:  app_run(const struct board*)│   nessun registro
  ├──────────────────────────────────────────┤
  │ interfaccia:  struct board { init, led,   │
  │               button }                    │
  ├────────────────────┬─────────────────────┤
  │ BSP scheda A       │ BSP scheda B         │
  │ LED  PB5 (D13)     │ LED  PB0 (D8)        │
  │ tasto PD2 (D2)     │ tasto PC3 (A3)       │
  ├────────────────────┴─────────────────────┤
  │ registri ATmega328P (DDRx, PORTx, PINx)   │
  └──────────────────────────────────────────┘
  strap di revisione: PD7 (D7) libero = scheda A, a GND = scheda B`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «Pin Configurations» e capitolo «I/O-Ports», paragrafo «Alternate Port Functions»', what: 'quali funzioni condivide ogni pin: vincoli che il BSP deve rispettare' },
    { doc: 'Arduino Uno Rev3, schema elettrico', ref: 'collegamenti dei connettori digitali e analogici', what: 'corrispondenza fra D0–D13, A0–A5 e i pin delle porte B, C, D' },
  ],
  terms: { 'livello di astrazione dell\'hardware': 'hardware abstraction layer (HAL)', 'pacchetto di supporto della scheda': 'board support package (BSP)', 'livello applicativo': 'application layer', 'puntatore a funzione': 'function pointer', 'interfaccia': 'interface', 'portabilità': 'portability', 'pin di configurazione': 'strap pin', 'oggetto finto': 'mock' },
  exercises: [
    {
      id: 'f03-predict', type: 'PREDICT', title: 'Una tabella di puntatori a funzione',
      text: 'Il programma esegue una piccola «ricetta» chiamando le operazioni attraverso una tabella di puntatori a funzione, e scrive l\'accumulatore in GPIOR0 dopo ogni passo. Prevedi i valori (aritmetica a 8 bit senza segno).',
      program: `#include <avr/io.h>
#include <stdint.h>

typedef uint8_t (*op_t)(uint8_t a, uint8_t b);

static uint8_t op_add(uint8_t a, uint8_t b) { return a + b; }
static uint8_t op_sub(uint8_t a, uint8_t b) { return a - b; }
static uint8_t op_xor(uint8_t a, uint8_t b) { return a ^ b; }
static uint8_t op_max(uint8_t a, uint8_t b) { return a > b ? a : b; }

static const op_t ops[4] = { op_add, op_sub, op_xor, op_max };
static const uint8_t ricetta[6][2] = { { 0, 5 }, { 2, 0x0F }, { 1, 3 }, { 3, 40 }, { 0, 250 }, { 2, 0xFF } };

int main(void) {
    uint8_t acc = 10, i;
    for (i = 0; i < 6; i++) {
        acc = ops[ricetta[i][0]](acc, ricetta[i][1]);
        GPIOR0 = acc;
    }
    while (1) { }
}`,
      ms: 1,
      ask: [
        { label: 'Accumulatore dopo il terzo passo', value: m => m.debugOut[2] },
        { label: 'Accumulatore dopo il quinto passo', value: m => m.debugOut[4] },
        { label: 'Valore finale', value: m => m.debugOut[5] },
      ],
      hints: [
        'Il primo numero di ogni riga sceglie la funzione nella tabella (0 somma, 1 sottrazione, 2 XOR, 3 massimo), il secondo è l\'operando.',
        '10 + 5 = 15; 15 XOR 0x0F = 0; poi 0 − 3 in aritmetica a 8 bit senza segno fa il giro.',
        'Valori: 15, 0, 253, 253, 247 (503 − 256), e infine 247 XOR 255.',
      ],
      explain: 'ops[i](a, b) è una chiamata indiretta: il compilatore legge l\'indirizzo dalla tabella e usa icall. È lo stesso meccanismo della struct di una HAL e delle tabelle di vettori di interrupt: dati che dicono dove saltare.',
    },
    {
      id: 'f03-datasheet', type: 'DATASHEET', title: 'Il BSP dell\'Arduino Uno',
      text: 'Dallo schema elettrico dell\'Arduino Uno Rev3 e dal capitolo «Pin Configurations» del datasheet ricava la mappatura dei pin usati nell\'esercizio finale.',
      ask: [
        { label: 'Numero del bit della porta B collegato a D13', value: () => 5 },
        { label: 'Numero del bit della porta B collegato a D8', value: () => 0 },
        { label: 'Numero del bit della porta C collegato ad A3', value: () => 3 },
        { label: 'Numero del bit della porta D collegato a D7', value: () => 7 },
      ],
      hints: [
        'Sull\'Uno D0–D7 sono la porta D nell\'ordine, D8–D13 sono PB0–PB5, A0–A5 sono PC0–PC5.',
        'D13 è il pin del LED integrato e anche SCK della SPI; D8 è il primo pin della porta B.',
      ],
      explain: 'Questa tabella è esattamente il contenuto di un BSP: una corrispondenza fra nomi «di scheda» e risorse del microcontrollore. Un\'altra scheda con lo stesso chip ha un altro BSP e la stessa applicazione.',
    },
    {
      id: 'f03-final', type: 'WRITE', title: 'Un firmware, due schede', final: true,
      text: `La stessa applicazione deve girare su due revisioni della scheda: ogni pressione del pulsante (fronte) inverte il LED, che parte spento.
- Scheda A: LED su PB5 (D13), pulsante su PD2 (D2).
- Scheda B: LED su PB0 (D8), pulsante su PC3 (A3).
Pulsanti verso GND con pull-up interno. La revisione si legge all'avvio dal pin di strap PD7 (D7) con pull-up: alto = scheda A, basso = scheda B. Definisci una struct con puntatori a funzione (init, led, button), un'istanza per scheda, e un'applicazione che usa solo l'interfaccia. Sull'altra scheda il pin del LED che non le appartiene non va configurato come uscita, e il pulsante dell'altra scheda va ignorato.`,
      starter: `#include <avr/io.h>
#include <util/delay.h>
#include <stdint.h>

int main(void) {
    uint8_t led = 0, prec = 0, ora;
    DDRB |= (1 << DDB5);
    PORTD |= (1 << PD2);
    while (1) {
        ora = !(PIND & (1 << PIND2));
        if (ora && !prec) {
            led = !led;
            if (led) PORTB |= (1 << PB5); else PORTB &= ~(1 << PB5);
        }
        prec = ora;
        _delay_ms(5);
    }
}`,
      solution: `#include <avr/io.h>
#include <util/delay.h>
#include <stdint.h>

struct board {
    void (*init)(void);
    void (*led)(uint8_t on);
    uint8_t (*button)(void);              // 1 = premuto
};

/* BSP scheda A: LED PB5 (D13), pulsante PD2 (D2) */
static void a_init(void) { DDRB |= (1 << DDB5); PORTD |= (1 << PD2); }
static void a_led(uint8_t on) { if (on) PORTB |= (1 << PB5); else PORTB &= ~(1 << PB5); }
static uint8_t a_button(void) { return !(PIND & (1 << PIND2)); }

/* BSP scheda B: LED PB0 (D8), pulsante PC3 (A3) */
static void b_init(void) { DDRB |= (1 << DDB0); PORTC |= (1 << PC3); }
static void b_led(uint8_t on) { if (on) PORTB |= (1 << PB0); else PORTB &= ~(1 << PB0); }
static uint8_t b_button(void) { return !(PINC & (1 << PINC3)); }

static const struct board board_a = { a_init, a_led, a_button };
static const struct board board_b = { b_init, b_led, b_button };

/* Applicazione: conosce solo l'interfaccia */
static void app_run(const struct board *hw) {
    uint8_t led = 0, prec = 0, ora;
    hw->init();
    hw->led(0);
    while (1) {
        ora = hw->button();
        if (ora && !prec) { led = !led; hw->led(led); }
        prec = ora;
        _delay_ms(5);
    }
}

int main(void) {
    const struct board *hw;
    PORTD |= (1 << PD7);                  // pull-up sul pin di strap
    _delay_us(20);                        // assestamento prima della lettura
    hw = (PIND & (1 << PIND7)) ? &board_a : &board_b;
    app_run(hw);
    return 0;
}`,
      require: [[/struct\s+\w+\s*\{[^}]*\(\s*\*\s*\w+\s*\)\s*\(/, 'Definisci l\'interfaccia della scheda come struct con puntatori a funzione, per esempio void (*led)(uint8_t on);']],
      scenarios: [
        halSc('Scheda A (strap libero)', 'A', [100, 300, 500]),
        halSc('Scheda B (strap a GND)', 'B', [100, 300, 500, 700]),
        halSc('Scheda B con pressioni sul pulsante della scheda A', 'B', [150, 550], [350, 750]),
        halSc('Scheda A con pressioni sul pulsante della scheda B', 'A', [150], [350, 550]),
      ],
      hints: [
        'Separa ciò che cambia fra le schede (quale pin, quale registro) da ciò che non cambia (inverti il LED a ogni fronte). Le parti che cambiano diventano funzioni del BSP.',
        'struct board { void (*init)(void); void (*led)(uint8_t on); uint8_t (*button)(void); }; e due istanze const, ognuna con le sue tre funzioni. L\'applicazione riceve const struct board *hw e chiama hw->button(), hw->led().',
        'In main: accendi il pull-up su PD7, aspetta qualche microsecondo, scegli hw = (PIND & (1 << PIND7)) ? &board_a : &board_b; poi chiama l\'applicazione. Solo init() della scheda scelta tocca DDRB.',
      ],
      explain: 'L\'applicazione non contiene più nessun nome di registro: per una scheda C basta scrivere tre funzioni e un\'istanza della struct. Il costo è una chiamata indiretta ogni 5 ms, trascurabile. Lo stesso schema si usa per sostituire la scheda con un mock nei test sul PC.',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'pulsanti', 'led', 'resistori', 'breadboard'],
    safety: ['LED sempre con resistore da 330 Ω.', 'Il ponticello di strap collega D7 a GND: mai a 5 V senza resistore.', 'Il caricamento del firmware sulla scheda parte solo dopo la tua conferma.'],
    steps: ['Monta un LED con resistore su D8 e due pulsanti verso GND su D2 e A3.', 'Carica la soluzione con D7 libero: deve rispondere il pulsante su D2 e il LED su D13.', 'Spegni, collega D7 a GND con un ponticello, riaccendi: ora rispondono A3 e il LED su D8. Conta quante pressioni su 20 cambiano il LED una volta sola.'],
    measure: [{ key: 'ok', label: 'Pressioni su 20 con un solo cambio di stato del LED', unit: 'pressioni' }],
    compare: m => [`Nell'emulatore i pulsanti non rimbalzano e il risultato è 20 su 20. Sul banco ne hai contate ${m.ok}: i rimbalzi più lunghi di 5 ms producono cambi doppi, e la cura (debouncing, s03) si scrive una volta sola nell'applicazione, per tutte le schede.`],
  },
  next: 'f04 aggiunge alla struttura a livelli il servizio di configurazione persistente e la gestione dei guasti; q02 usa le interfacce per il test unitario su PC; i03 porta l\'idea della scheda finta al test hardware-in-the-loop.',
});

/* ─────────── f04: configurazione in EEPROM con versione e CRC ─────────── */
const CFG_MAGIC = 0xC5, CFG_VER = 2;
const cfgImage = (sp, mode, ver = CFG_VER, magic = CFG_MAGIC) => { const b = [magic, ver, sp & 0xFF, sp >> 8, mode]; return [...b, crc8(b)]; };
const DEFAULT_IMG = cfgImage(500, 1);
// Modello del caricamento: restituisce origine (0 EEPROM, 1 valori di fabbrica), setpoint, modo, contenuto finale
function cfgModel(img) {
  const ok = img[0] === CFG_MAGIC && img[1] === CFG_VER && crc8(img.slice(0, 5)) === img[5] && img[4] <= 3;
  if (ok) return { src: 0, sp: img[2] | (img[3] << 8), mode: img[4], final: img.slice(0, 6) };
  return { src: 1, sp: 500, mode: 1, final: DEFAULT_IMG };
}
const cfgSc = (name, img) => ({
  name, ms: 40,
  setup: m => { m.eeprom.mem.fill(0xFF); m.eeprom.mem.set(img, 0); },
  check: m => {
    const w = cfgModel(img), want = [w.src, w.sp & 0xFF, w.sp >> 8, w.mode];
    const got = m.debugOut, fin = [...m.eeprom.mem.slice(0, 6)];
    const okOut = got.length === 4 && got.every((v, i) => v === want[i]);
    const okFin = fin.every((v, i) => v === w.final[i]);
    const items = [
      [okOut, `Uscita in GPIOR0 (origine, setpoint basso, alto, modo): ${hex(want)}`, hex(got)],
      [okFin, 'Contenuto finale della EEPROM (indirizzi 0–5): ' + hex(w.final), hex(fin)],
    ];
    if (w.src === 0) items.push([m.eeprom.writes === 0, 'Configurazione valida: nessuna scrittura in EEPROM all\'avvio', m.eeprom.writes + ' scritture']);
    return items;
  },
});

ESE.layer({
  id: 'f04', domain: 9, title: 'Configurazione persistente, fault management e logging', en: 'Persistent configuration, fault management and logging',
  requires: ['f03', 'p09'],
  objectives: [
    'Progettare un blocco di configurazione in EEPROM con numero magico, versione, dati e CRC.',
    'Validare la configurazione all\'avvio e ricadere sui valori di fabbrica quando è assente, vecchia o corrotta.',
    'Limitare le scritture in EEPROM tenendo conto della durata (endurance) e del tempo di scrittura.',
    'Definire codici di errore, un registro dei guasti circolare e la distinzione fra primo guasto e storico.',
  ],
  observe: {
    text: 'Il programma conta le accensioni in un byte della EEPROM: lo legge, lo incrementa, lo riscrive e lo mostra in GPIOR0. Premi più volte «Reset» nel banco di lavoro: la EEPROM emulata conserva il valore fra un reset e l\'altro. Nella vista «Registri» osserva EECR durante la scrittura (EEPE resta a 1 per circa 3,4 ms).',
    program: `#include <avr/io.h>
#include <stdint.h>

static uint8_t ee_read(uint16_t a) {
    while (EECR & (1 << EEPE)) { }
    EEAR = a;
    EECR |= (1 << EERE);
    return EEDR;
}

static void ee_write(uint16_t a, uint8_t v) {
    while (EECR & (1 << EEPE)) { }
    EEAR = a;
    EEDR = v;
    EECR |= (1 << EEMPE);        // entro 4 cicli deve seguire EEPE
    EECR |= (1 << EEPE);
}

int main(void) {
    uint8_t n = ee_read(0x10);
    if (n == 0xFF) n = 0;        // EEPROM vergine
    n++;
    ee_write(0x10, n);
    GPIOR0 = n;
    while (1) { }
}`,
  },
  theory: `## Che cosa va in EEPROM
Parametri di taratura, setpoint, modo di funzionamento, contatori di ore, numero di serie: tutto ciò che deve sopravvivere a uno spegnimento ma cambia raramente. L'EEPROM dell'ATmega328P è di 1 KB, si scrive byte per byte con la sequenza EEMPE → EEPE (p09) e ogni scrittura dura alcuni millisecondi. Ha una **durata limitata**: il datasheet garantisce 100 000 cicli di scrittura/cancellazione. Un firmware che riscrive la configurazione a ogni avvio, o peggio a ogni ciclo del main, la consuma: si scrive solo quando un valore **cambia**.

## Un blocco di configurazione robusto
Non basta scrivere i valori: al prossimo avvio bisogna poter dire se ciò che si legge è affidabile. Un layout tipico:

\`\`\`
offset 0  magic     0xC5      «questo è un mio blocco» (una EEPROM vergine vale 0xFF)
offset 1  version   2         layout dei dati
offset 2  setpoint  (2 byte, little-endian)
offset 4  mode
offset 5  crc8      su 0..4
\`\`\`

All'avvio il firmware legge il blocco e lo accetta solo se **tutte** le verifiche passano: numero magico, versione, CRC, e **controllo di plausibilità** dei campi (un modo 7 su 4 possibili è un errore anche con il CRC giusto: magari l'ha scritto un firmware difettoso). Altrimenti carica i **valori di fabbrica** (defaults), li usa e li riscrive, così all'avvio successivo il blocco è valido.

La **versione** serve quando un aggiornamento del firmware cambia il layout: il nuovo firmware riconosce un blocco vecchio e può **migrarlo** (convertire i campi) o, come nell'esercizio, ripartire dai valori di fabbrica. Senza versione interpreterebbe byte vecchi con un significato nuovo.

## Spegnimenti durante la scrittura
Se l'alimentazione cade a metà di una scrittura, il blocco resta mezzo vecchio e mezzo nuovo: il CRC lo rivela al riavvio. Per non perdere del tutto la configurazione si usano **due copie** (A/B) con un contatore di sequenza: si scrive sempre la copia più vecchia e si legge la più recente valida. Il rilevatore di brown-out (BOD) evita di scrivere con una tensione troppo bassa (x02).

## Gestione dei guasti
Un firmware industriale non si limita a «funzionare o no»:

- ogni anomalia ha un **codice di errore** documentato (sensore fuori campo, timeout di comunicazione, CRC della configurazione, watchdog);
- la reazione è definita per gravità: segnalare, degradare (funzionare con limiti), portare la macchina nello **stato sicuro** (x01);
- si registra il **primo guasto** (first fault), che spesso è la causa, separato dallo **storico** degli eventi successivi, che spesso ne sono le conseguenze;
- lo storico è un **ring buffer** (f02) che sovrascrive gli eventi più vecchi, con un contatore saturante del numero di eventi.

## Logging
Un registro utile contiene codice, momento (tick o contatore di ore), un parametro (il valore letto, lo stato della FSM) e non rallenta il sistema: si scrive in RAM e si copia in EEPROM solo per gli eventi gravi o allo spegnimento controllato. Il registro si legge dall'esterno con un comando di diagnostica (per esempio via Modbus, n02).

> L'EEPROM dell'emulatore conserva i dati fra un reset e l'altro e conta le scritture (m.eeprom.writes); i test la preparano con contenuti vergini, validi o corrotti prima dell'avvio. Il consumo per usura e la perdita dei dati per spegnimento a metà scrittura non sono simulati.`,
  schematic: `
  EEPROM (1 KB)
  0x000 ┌──────┬─────────┬────────────────┬──────┬──────┐
        │ 0xC5 │ ver = 2 │ setpoint lo/hi │ mode │ crc8 │   blocco di configurazione
        └──────┴─────────┴────────────────┴──────┴──────┘
  avvio:  leggi → magic? versione? CRC? campi plausibili?
             │ tutto sì                  │ un no
             ▼                           ▼
        usa la configurazione      carica i valori di fabbrica e riscrivili
        (nessuna scrittura)        (6 scritture da circa 3,4 ms)`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «AVR Memories», paragrafo «EEPROM Data Memory» e tabella «EEPROM Mode Bits»', what: 'sequenza EEMPE/EEPE, tempi di scrittura (3,4 ms per cancellazione e scrittura)' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'pagina iniziale «Features»', what: '1 KB di EEPROM e durata di 100 000 cicli di scrittura/cancellazione' },
  ],
  terms: { 'configurazione persistente': 'persistent configuration', 'numero magico': 'magic number', 'valori di fabbrica': 'factory defaults', 'migrazione': 'migration', 'durata in cicli di scrittura': 'write endurance', 'gestione dei guasti': 'fault management', 'primo guasto': 'first fault', 'registro degli eventi': 'event log', 'controllo di plausibilità': 'plausibility check' },
  exercises: [
    {
      id: 'f04-predict', type: 'PREDICT', title: 'Primo guasto e storico circolare',
      text: 'Il registro dei guasti ha 8 posti e sovrascrive il più vecchio; first_fault memorizza solo il primo codice. Il programma registra 11 codici e scrive in GPIOR0: log_head, log_count, il codice più vecchio ancora presente, first_fault.',
      program: `#include <avr/io.h>
#include <stdint.h>

#define LOG_N 8

uint8_t log_code[LOG_N];
uint8_t log_head, log_count, first_fault;

void log_fault(uint8_t code) {
    if (first_fault == 0) first_fault = code;
    log_code[log_head] = code;
    log_head = (log_head + 1) & (LOG_N - 1);
    if (log_count < LOG_N) log_count++;
}

static const uint8_t codici[11] = { 0x21, 0x10, 0x33, 0x34, 0x45, 0x10, 0x52, 0x61, 0x70, 0x21, 0x13 };

int main(void) {
    uint8_t i;
    for (i = 0; i < 11; i++) log_fault(codici[i]);
    GPIOR0 = log_head;
    GPIOR0 = log_count;
    GPIOR0 = log_code[(log_head - log_count) & (LOG_N - 1)];
    GPIOR0 = first_fault;
    while (1) { }
}`,
      ms: 1,
      ask: [
        { label: 'log_head finale', value: m => m.debugOut[0] },
        { label: 'log_count finale', value: m => m.debugOut[1] },
        { label: 'Codice più vecchio ancora nel registro (esadecimale)', value: m => m.debugOut[2] },
        { label: 'first_fault (esadecimale)', value: m => m.debugOut[3] },
      ],
      hints: [
        'log_head avanza di 1 a ogni codice e torna a 0 dopo 7; log_count si ferma a 8.',
        'Dopo 11 codici i primi 3 sono stati sovrascritti: il più vecchio rimasto è il quarto della lista.',
        'log_head = 11 & 7 = 3; il più vecchio è codici[3]; first_fault non cambia mai dopo il primo codice.',
      ],
      explain: 'Il registro circolare ha perso i primi tre eventi, compreso quello che probabilmente ha causato gli altri: per questo il primo guasto si conserva a parte. Nota che first_fault usa 0 come «nessun guasto»: il codice 0x00 non deve quindi essere un codice di errore valido.',
    },
    {
      id: 'f04-datasheet', type: 'DATASHEET', title: 'Limiti della EEPROM',
      text: 'Ricava dal datasheet dell\'ATmega328P i valori richiesti.',
      ask: [
        { label: 'Dimensione della EEPROM (byte)', value: () => 1024 },
        { label: 'Cicli di scrittura/cancellazione garantiti', value: () => 100000 },
        { label: 'Tempo di cancellazione e scrittura atomica di un byte (ms)', value: () => 3.4, tol: 0.05 },
      ],
      hints: [
        'Dimensione e durata sono nella prima pagina, fra le caratteristiche (Features).',
        'Il tempo è nella tabella dei bit EEPM1/EEPM0 (EEPROM Mode Bits), per la modalità 00 «Erase and Write in one operation».',
      ],
      explain: 'Con 100 000 cicli, un parametro riscritto una volta al minuto dura circa 70 giorni; riscritto solo quando cambia, decenni. E 3,4 ms per byte significa che salvare 100 byte blocca la scrittura per un terzo di secondo: va fatto fuori dai percorsi critici.',
    },
    {
      id: 'f04-final', type: 'FAULT', title: 'Configurazione corrotta: ripartire dai valori di fabbrica', final: true,
      text: `All'avvio il firmware legge il blocco di configurazione dagli indirizzi 0–5 della EEPROM (layout nella teoria: magic 0xC5, versione 2, setpoint little-endian, mode, CRC-8 polinomio 0x07 init 0 sui byte 0–4). Il blocco è valido solo se magic, versione e CRC sono giusti e mode ≤ 3. Se è valido lo usa senza scrivere nulla; altrimenti usa i valori di fabbrica (setpoint 500, mode 1) e riscrive il blocco completo e corretto. Poi scrive in GPIOR0: origine (0 = EEPROM, 1 = valori di fabbrica), setpoint byte basso, setpoint byte alto, mode.
Il test prepara la EEPROM vergine, valida, con un bit sbagliato, con versione vecchia e con un mode non plausibile.`,
      starter: `#include <avr/io.h>
#include <stdint.h>

struct config { uint16_t setpoint; uint8_t mode; };
struct config cfg;

static uint8_t ee_read(uint16_t a) {
    while (EECR & (1 << EEPE)) { }
    EEAR = a;
    EECR |= (1 << EERE);
    return EEDR;
}

static void ee_write(uint16_t a, uint8_t v) {
    while (EECR & (1 << EEPE)) { }
    EEAR = a;
    EEDR = v;
    EECR |= (1 << EEMPE);
    EECR |= (1 << EEPE);
}

static uint8_t crc8(const uint8_t *p, uint8_t n) {
    uint8_t c = 0, i, b;
    for (i = 0; i < n; i++) {
        c ^= p[i];
        for (b = 0; b < 8; b++) c = (c & 0x80) ? (c << 1) ^ 0x07 : (c << 1);
    }
    return c;
}

int main(void) {
    uint8_t raw[6], i;
    for (i = 0; i < 6; i++) raw[i] = ee_read(i);
    cfg.setpoint = raw[2] | ((uint16_t)raw[3] << 8);    // TODO: validare prima di usare
    cfg.mode = raw[4];
    GPIOR0 = 0;
    GPIOR0 = cfg.setpoint & 0xFF;
    GPIOR0 = cfg.setpoint >> 8;
    GPIOR0 = cfg.mode;
    while (1) { }
}`,
      solution: `#include <avr/io.h>
#include <stdint.h>

#define CFG_MAGIC   0xC5
#define CFG_VERSION 2
#define CFG_SIZE    6
#define DEF_SETPOINT 500
#define DEF_MODE    1

struct config { uint16_t setpoint; uint8_t mode; };
struct config cfg;

static uint8_t ee_read(uint16_t a) {
    while (EECR & (1 << EEPE)) { }
    EEAR = a;
    EECR |= (1 << EERE);
    return EEDR;
}

static void ee_write(uint16_t a, uint8_t v) {
    while (EECR & (1 << EEPE)) { }
    EEAR = a;
    EEDR = v;
    EECR |= (1 << EEMPE);
    EECR |= (1 << EEPE);
}

static uint8_t crc8(const uint8_t *p, uint8_t n) {
    uint8_t c = 0, i, b;
    for (i = 0; i < n; i++) {
        c ^= p[i];
        for (b = 0; b < 8; b++) c = (c & 0x80) ? (c << 1) ^ 0x07 : (c << 1);
    }
    return c;
}

int main(void) {
    uint8_t raw[CFG_SIZE], i, origine = 0;
    for (i = 0; i < CFG_SIZE; i++) raw[i] = ee_read(i);
    if (raw[0] != CFG_MAGIC || raw[1] != CFG_VERSION || crc8(raw, 5) != raw[5] || raw[4] > 3) {
        origine = 1;                                    // assente, vecchia o corrotta
        raw[0] = CFG_MAGIC;
        raw[1] = CFG_VERSION;
        raw[2] = DEF_SETPOINT & 0xFF;
        raw[3] = DEF_SETPOINT >> 8;
        raw[4] = DEF_MODE;
        raw[5] = crc8(raw, 5);
        for (i = 0; i < CFG_SIZE; i++) ee_write(i, raw[i]);
    }
    cfg.setpoint = raw[2] | ((uint16_t)raw[3] << 8);    // deserializzazione byte per byte
    cfg.mode = raw[4];
    GPIOR0 = origine;
    GPIOR0 = cfg.setpoint & 0xFF;
    GPIOR0 = cfg.setpoint >> 8;
    GPIOR0 = cfg.mode;
    while (1) { }
}`,
      scenarios: [
        cfgSc('EEPROM vergine (tutto 0xFF)', [0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF]),
        cfgSc('Configurazione valida: setpoint 1234, mode 2', cfgImage(1234, 2)),
        cfgSc('Un bit cambiato nel setpoint', (b => { b[3] ^= 0x04; return b; })(cfgImage(1234, 2))),
        cfgSc('Blocco della versione 1 con CRC corretto', cfgImage(800, 0, 1)),
        cfgSc('Mode 7 non plausibile con CRC corretto', cfgImage(300, 7)),
        cfgSc('Configurazione valida: setpoint 65535, mode 3', cfgImage(65535, 3)),
      ],
      hints: [
        'Prima di usare qualunque campo chiediti: questi byte li ho scritti io, con questo layout, e sono arrivati integri? Ci sono quattro condizioni da verificare.',
        'Il blocco è valido se raw[0] == 0xC5, raw[1] == 2, crc8(raw, 5) == raw[5] e raw[4] <= 3. Se anche una sola condizione fallisce, ricostruisci raw con i valori di fabbrica e un CRC nuovo.',
        'Scrivi i 6 byte con ee_write solo nel ramo dei valori di fabbrica: con una configurazione valida il test controlla che non ci sia nessuna scrittura. Il setpoint 500 è 0x01F4: byte basso 0xF4, alto 0x01.',
      ],
      explain: 'Il CRC protegge dagli errori casuali (bit cambiati, scritture interrotte), il controllo di plausibilità dagli errori «coerenti» (un firmware difettoso che scrive un valore sbagliato con il CRC giusto), la versione dai cambi di layout. Leggere byte per byte e ricomporre il setpoint con gli shift rende il codice indipendente dall\'ordine dei byte e dal layout della struct in memoria.',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'usb-seriale'],
    safety: ['Si usa solo la porta USB della scheda.', 'Il programma di osservazione scrive un solo byte a ogni avvio: non lasciarlo in un ciclo di reset continuo.', 'Il caricamento del firmware sulla scheda parte solo dopo la tua conferma.'],
    steps: ['Carica il programma dell\'osservazione (contatore di accensioni) aggiungendo la trasmissione del valore sulla seriale.', 'Scollega e ricollega il cavo USB cinque volte, annotando il valore stampato.', 'Ricarica il firmware dalla USB e verifica che il contatore non riparta: il bootloader non cancella la EEPROM. Con un programmatore ISP, invece, la cancellazione del chip (chip erase) la azzera a meno che il fusibile EESAVE sia programmato.'],
    measure: [{ key: 'n', label: 'Valore del contatore dopo cinque riaccensioni', unit: 'accensioni' }],
    compare: m => [`Il modello prevede che il contatore aumenti di 1 a ogni accensione. Hai letto ${m.n}: tieni conto che anche l'apertura del terminale seriale resetta l'Arduino Uno e conta come un'accensione.`],
  },
  next: 'f05 applica numero magico, versione e CRC alle immagini del firmware; x01 e x02 usano codici di errore e primo guasto nell\'analisi dei guasti; i02 legge il registro dei guasti da un pannello HMI.',
});

/* ─────────── f05: bootloader e scelta dello slot A/B ─────────── */
const BOOT_MAGIC = 0xB007, SLOT_HDR = [0x000, 0x010], SLOT_IMG = [0x040, 0x0C0];
const imgData = (seed, n) => { const out = []; let s = seed; for (let i = 0; i < n; i++) { s = (s * 75 + 74) % 65537; out.push(s & 0xFF); } return out; };
// Costruisce il contenuto della EEPROM con due slot; ogni slot: { version, len, seed, magic?, state?, badCrc?, flip? }
function slotMem(spec) {
  const mem = new Array(1024).fill(0xFF);
  spec.forEach((s, k) => {
    if (!s) return;
    const len = s.len === undefined ? 64 : s.len, data = imgData(s.seed || k + 1, Math.min(len, 128));
    let crc = crc16(data); if (s.badCrc) crc ^= 0x0100;
    const magic = s.magic === undefined ? BOOT_MAGIC : s.magic, h = SLOT_HDR[k];
    const hdr = [magic & 0xFF, magic >> 8, s.version & 0xFF, s.version >> 8, len & 0xFF, len >> 8, crc & 0xFF, crc >> 8, s.state === undefined ? 0x01 : s.state];
    hdr.forEach((b, i) => { mem[h + i] = b; });
    data.forEach((b, i) => { mem[SLOT_IMG[k] + i] = b; });
    if (s.flip !== undefined) mem[SLOT_IMG[k] + s.flip] ^= 0x10;
  });
  return mem;
}
// Regole del bootloader di riferimento
function chooseSlot(mem) {
  const w = a => mem[a] | (mem[a + 1] << 8);
  const ver = [0, 1].map(k => {
    const h = SLOT_HDR[k], len = w(h + 4);
    if (w(h) !== BOOT_MAGIC || mem[h + 8] === 0x00 || len < 1 || len > 128) return null;
    if (crc16(mem.slice(SLOT_IMG[k], SLOT_IMG[k] + len)) !== w(h + 6)) return null;
    return w(h + 2);
  });
  if (ver[0] !== null && ver[1] !== null) return ver[1] > ver[0] ? 1 : 0;
  if (ver[0] !== null) return 0;
  if (ver[1] !== null) return 1;
  return 0xFF;
}
const SLOT_NAMES = { 0: 'A', 1: 'B', 255: 'nessuno (recupero)' };
const bootSc = (name, spec) => {
  const mem = slotMem(spec);
  return {
    name, ms: 25,
    setup: m => { m.eeprom.mem.set(mem, 0); },
    check: m => {
      const want = chooseSlot(mem), got = m.debugOut;
      return [[got.length === 1 && got[0] === want, `Slot scelto: ${SLOT_NAMES[want]} (${'0x' + want.toString(16).toUpperCase()})`, got.length ? got.map(v => SLOT_NAMES[v] || '0x' + v.toString(16)).join(', ') : 'niente in GPIOR0']];
    },
  };
};

ESE.layer({
  id: 'f05', domain: 9, title: 'Bootloader e aggiornamento del firmware', en: 'Bootloaders and firmware updates',
  requires: ['f04', 'c04'],
  objectives: [
    'Spiegare che cosa fa un bootloader e come l\'ATmega328P lo supporta: sezione di boot, fusibili BOOTSZ e BOOTRST, IVSEL, SPM.',
    'Ricavare dal datasheet dimensioni e indirizzi della sezione di boot e delle pagine di Flash.',
    'Verificare l\'integrità di un\'immagine con lunghezza e CRC prima di eseguirla.',
    'Progettare un aggiornamento A/B con versioni, stato di conferma e ritorno alla versione precedente (rollback).',
  ],
  observe: {
    text: 'Un «bootloader» didattico: calcola il CRC-16 di un\'immagine conservata in Flash (PROGMEM) e lo confronta con quello atteso, scrivendo in GPIOR0 1 se l\'immagine è integra. Cambia un byte dell\'immagine e riesegui: la verifica fallisce. È ciò che un bootloader fa prima di saltare all\'applicazione.',
    program: `#include <avr/io.h>
#include <avr/pgmspace.h>
#include <stdint.h>

const uint8_t image[8] PROGMEM = { 0x0C, 0x94, 0x34, 0x00, 0x0C, 0x94, 0x3E, 0x00 };
#define IMAGE_CRC 0x3FC3          // CRC-16/MODBUS degli 8 byte, calcolato al momento del rilascio

uint16_t crc16_flash(const uint8_t *p, uint16_t n) {
    uint16_t c = 0xFFFF, i;
    uint8_t b;
    for (i = 0; i < n; i++) {
        c ^= pgm_read_byte(p + i);
        for (b = 0; b < 8; b++) c = (c & 1) ? (c >> 1) ^ 0xA001 : (c >> 1);
    }
    return c;
}

int main(void) {
    uint16_t c = crc16_flash(image, 8);
    GPIOR0 = c & 0xFF;
    GPIOR0 = c >> 8;
    GPIOR0 = (c == IMAGE_CRC);    // 1 = immagine integra
    while (1) { }
}`,
  },
  theory: `## Che cos'è un bootloader
Un **bootloader** è un piccolo programma che parte al reset prima dell'applicazione: controlla se c'è un aggiornamento da installare (da seriale, CAN, rete, memoria esterna), lo scrive nella Flash, **verifica** l'immagine e poi salta all'applicazione. Permette di aggiornare il firmware in campo senza programmatore. Sull'Arduino Uno è Optiboot, che occupa 512 byte in cima alla Flash e riceve il programma dalla seriale.

## Il supporto dell'ATmega328P
Il capitolo «Boot Loader Support – Read-While-Write Self-Programming» descrive i meccanismi:

- La Flash (32 KB, cioè 16 K parole da 16 bit) è divisa in **sezione applicazione** e **sezione di boot**, in cima alla memoria. La dimensione della sezione di boot si sceglie con i fusibili **BOOTSZ1:0**: 256, 512, 1024 o 2048 parole.
- Il fusibile **BOOTRST**, se programmato, fa partire la CPU dal primo indirizzo della sezione di boot invece che da 0x0000.
- Il bit **IVSEL** di MCUCR sposta la **tabella dei vettori** di interrupt all'inizio della sezione di boot, così il bootloader può usare i propri interrupt. Si cambia con una sequenza temporizzata: prima IVCE, poi IVSEL entro quattro cicli; prima di saltare all'applicazione va rimesso a 0.
- Solo il codice nella sezione di boot può eseguire l'istruzione **SPM**, che scrive la Flash **a pagine** (64 parole, 128 byte) attraverso il registro SPMCSR: cancellazione della pagina, riempimento del buffer, scrittura.
- **Read-While-Write**: la Flash è divisa anche in una parte RWW e una NRWW; mentre si riprogramma la parte RWW la CPU può continuare a eseguire codice dalla NRWW (dove sta il bootloader).
- I **lock bit** possono impedire all'applicazione di sovrascrivere il bootloader e alla programmazione esterna di leggere il codice.

## Verificare prima di saltare
Un bootloader non deve mai eseguire un'immagine incompleta o danneggiata: un aggiornamento interrotto lascerebbe una macchina che al reset esegue spazzatura. L'immagine viaggia con un'**intestazione** (header): numero magico, versione, lunghezza, CRC (o, meglio ancora, una firma digitale: x03). Il bootloader ricalcola il CRC sui byte effettivamente scritti e salta solo se coincide. Altrimenti resta in modalità di recupero e aspetta un nuovo aggiornamento.

## Aggiornamento A/B
Con due slot di memoria (spesso uno in Flash interna e uno esterno, o due metà della Flash) l'aggiornamento non distrugge mai la versione funzionante:

- la nuova immagine si scrive nello slot **inattivo**, mentre il sistema continua a funzionare;
- il bootloader sceglie lo slot valido con la **versione più alta**;
- la nuova versione parte in prova; se si dimostra sana (ha comunicato, ha superato i propri test) si marca come **confermata**; se no, viene **invalidata** e al reset successivo si torna alla precedente (**rollback**);
- un'immagine invalidata non deve essere riscelta solo perché ha la versione più alta.

È lo schema di MCUboot, dei telefoni e delle centraline. Una protezione **anti-rollback** (rifiutare versioni più vecchie di una soglia) impedisce di reinstallare di proposito una versione con vulnerabilità note.

> **SPM non è emulata**: l'emulatore segnala l'istruzione e la salta, quindi qui non si riprogramma la Flash. Fusibili e sezione di boot non sono modellati. Nell'esercizio finale le immagini e le intestazioni stanno nella EEPROM, che fa le veci di una memoria esterna; la tabella che dice dove si trova ogni slot sta in Flash.`,
  schematic: `
  Flash ATmega328P (indirizzi in parole)          BOOTSZ1:0   boot   inizio boot
  0x0000 ┌──────────────────────────┐ ◄ reset        11       256    0x3F00
         │ vettori + applicazione   │   (BOOTRST       10       512    0x3E00
         │                          │    non progr.)  01      1024    0x3C00
         ├──────────────────────────┤                 00      2048    0x3800
         │ sezione di boot          │ ◄ reset con BOOTRST programmato
  0x3FFF └──────────────────────────┘
  Slot A/B (qui in EEPROM):  header A @0x000  immagine A @0x040
                             header B @0x010  immagine B @0x0C0
  header: magic 0xB007 | versione | lunghezza | CRC-16 | stato (FF nuova, 01 confermata, 00 invalidata)`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «Boot Loader Support – Read-While-Write Self-Programming», tabelle «Boot Size Configuration» e «Read-While-Write Limit»', what: 'dimensioni e indirizzi della sezione di boot, limiti RWW/NRWW, uso di SPM e SPMCSR' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «Memory Programming», tabella «No. of Words in a Page and No. of Pages in the Flash»', what: '64 parole per pagina, 256 pagine' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «Interrupts», paragrafo «Moving Interrupts Between Application and Boot Space»', what: 'bit IVSEL e IVCE di MCUCR' },
  ],
  terms: { 'caricatore di avvio': 'bootloader', 'sezione di boot': 'boot section', 'fusibile': 'fuse', 'autoprogrammazione': 'self-programming', 'tabella dei vettori': 'vector table', 'intestazione dell\'immagine': 'image header', 'ritorno alla versione precedente': 'rollback', 'aggiornamento in campo': 'field update', 'pagina di Flash': 'flash page' },
  exercises: [
    {
      id: 'f05-datasheet', type: 'DATASHEET', title: 'La sezione di boot nel datasheet',
      text: 'Dal capitolo «Boot Loader Support – Read-While-Write Self-Programming» e dal capitolo «Memory Programming» del datasheet dell\'ATmega328P ricava i valori richiesti.',
      ask: [
        { label: 'Parole (word) in una pagina di Flash', value: () => 64 },
        { label: 'Numero di pagine della Flash', value: () => 256 },
        { label: 'Indirizzo (in parole) di inizio della sezione di boot con BOOTSZ1:0 = 11 (esadecimale)', value: () => 0x3F00 },
      ],
      hints: [
        'La Flash è di 16 K parole; la tabella del capitolo «Memory Programming» dà la dimensione della pagina e il numero di pagine.',
        'Con BOOTSZ1:0 = 11 la sezione di boot è la più piccola, 256 parole, e finisce all\'ultimo indirizzo 0x3FFF.',
      ],
      explain: 'La sezione di boot più piccola (256 parole = 512 byte) è quella usata da Optiboot sull\'Arduino Uno. Gli indirizzi del datasheet sono in parole: nel file .map e negli strumenti che lavorano in byte vanno raddoppiati.',
    },
    {
      id: 'f05-predict', type: 'PREDICT', title: 'Conti da bootloader',
      text: 'Usa la tabella «Boot Size Configuration» (riportata nello schema) e la dimensione della pagina. La Flash è di 32 768 byte.',
      ask: [
        { label: 'Byte disponibili per l\'applicazione con BOOTSZ1:0 = 01', value: () => 32768 - 1024 * 2 },
        { label: 'Indirizzo in byte della prima istruzione del bootloader con BOOTSZ1:0 = 10 (esadecimale)', value: () => 0x3E00 * 2 },
        { label: 'Pagine da riscrivere per un\'immagine di 5000 byte', value: () => Math.ceil(5000 / 128) },
      ],
      hints: [
        'Le dimensioni e gli indirizzi della tabella sono in parole da 2 byte.',
        'Con 01 il boot occupa 1024 parole; con 10 inizia alla parola 0x3E00. Una pagina è di 64 parole, cioè 128 byte.',
        '32 768 − 2048; 0x3E00 × 2 = 0x7C00; 5000 / 128 arrotondato per eccesso.',
      ],
      explain: 'L\'ultima pagina dell\'immagine è riempita solo in parte: il bootloader deve comunque cancellarla e riscriverla tutta, e il CRC va calcolato sulla lunghezza dichiarata, non sulla pagina intera.',
    },
    {
      id: 'f05-final', type: 'WRITE', title: 'Quale immagine avviare?', final: true,
      text: `Scrivi choose_slot() del bootloader A/B. La tabella slots[] in Flash dice dove stanno intestazione e immagine di ogni slot nella memoria «esterna» (qui la EEPROM). Intestazione, little-endian: magic (2 byte, 0xB007), versione (2), lunghezza (2), CRC-16/MODBUS dell'immagine (2), stato (1 byte: 0xFF nuova, 0x01 confermata, 0x00 invalidata).
Uno slot è valido se: magic corretto, stato diverso da 0x00, lunghezza fra 1 e 128, CRC dei byte dell'immagine uguale a quello dell'intestazione. Fra due slot validi vince la versione più alta (a parità, A). main() scrive in GPIOR0 lo slot scelto: 0 (A), 1 (B) o 0xFF se nessuno è valido.`,
      starter: `#include <avr/io.h>
#include <avr/pgmspace.h>
#include <stdint.h>

#define MAGIC 0xB007

struct slot_desc { uint16_t hdr; uint16_t img; };
const struct slot_desc slots[2] PROGMEM = { { 0x000, 0x040 }, { 0x010, 0x0C0 } };

static uint8_t ee_read(uint16_t a) {
    while (EECR & (1 << EEPE)) { }
    EEAR = a;
    EECR |= (1 << EERE);
    return EEDR;
}

static uint16_t ee_word(uint16_t a) {          // little-endian
    return ee_read(a) | ((uint16_t)ee_read(a + 1) << 8);
}

uint8_t choose_slot(void) {
    uint16_t ha = pgm_read_word(&slots[0].hdr), hb = pgm_read_word(&slots[1].hdr);
    uint8_t a = ee_word(ha) == MAGIC, b = ee_word(hb) == MAGIC;
    // TODO: stato, lunghezza e CRC dell'immagine
    if (a && b) return ee_word(hb + 2) > ee_word(ha + 2) ? 1 : 0;
    if (a) return 0;
    if (b) return 1;
    return 0xFF;
}

int main(void) {
    GPIOR0 = choose_slot();
    while (1) { }
}`,
      solution: `#include <avr/io.h>
#include <avr/pgmspace.h>
#include <stdint.h>

#define MAGIC 0xB007
#define MAX_LEN 128
#define ST_INVALID 0x00

struct slot_desc { uint16_t hdr; uint16_t img; };
const struct slot_desc slots[2] PROGMEM = { { 0x000, 0x040 }, { 0x010, 0x0C0 } };

static uint8_t ee_read(uint16_t a) {
    while (EECR & (1 << EEPE)) { }
    EEAR = a;
    EECR |= (1 << EERE);
    return EEDR;
}

static uint16_t ee_word(uint16_t a) {
    return ee_read(a) | ((uint16_t)ee_read(a + 1) << 8);
}

static uint16_t crc16_ee(uint16_t a, uint16_t n) {
    uint16_t c = 0xFFFF, i;
    uint8_t b;
    for (i = 0; i < n; i++) {
        c ^= ee_read(a + i);
        for (b = 0; b < 8; b++) c = (c & 1) ? (c >> 1) ^ 0xA001 : (c >> 1);
    }
    return c;
}

// 1 se lo slot è avviabile; in *ver la sua versione
static uint8_t slot_valid(uint8_t s, uint16_t *ver) {
    uint16_t h = pgm_read_word(&slots[s].hdr);
    uint16_t img = pgm_read_word(&slots[s].img);
    uint16_t len;
    if (ee_word(h) != MAGIC) return 0;
    if (ee_read(h + 8) == ST_INVALID) return 0;         // invalidata dopo una prova fallita
    len = ee_word(h + 4);
    if (len == 0 || len > MAX_LEN) return 0;
    if (crc16_ee(img, len) != ee_word(h + 6)) return 0;  // immagine incompleta o danneggiata
    *ver = ee_word(h + 2);
    return 1;
}

uint8_t choose_slot(void) {
    uint16_t va = 0, vb = 0;
    uint8_t a = slot_valid(0, &va);
    uint8_t b = slot_valid(1, &vb);
    if (a && b) return vb > va ? 1 : 0;
    if (a) return 0;
    if (b) return 1;
    return 0xFF;                                         // nessuna immagine: modalità di recupero
}

int main(void) {
    GPIOR0 = choose_slot();
    while (1) { }
}`,
      scenarios: [
        bootSc('B più recente e integra', [{ version: 3 }, { version: 4, seed: 9 }]),
        bootSc('B più recente ma con un byte danneggiato', [{ version: 3 }, { version: 4, seed: 9, flip: 17 }]),
        bootSc('A senza numero magico, B più vecchia ma valida', [{ version: 7, magic: 0x1234 }, { version: 2, len: 128 }]),
        bootSc('Memoria vergine: nessuna immagine', [null, null]),
        bootSc('B più recente ma invalidata dopo la prova', [{ version: 5, state: 0xFF }, { version: 6, state: 0x00 }]),
        bootSc('Stessa versione nei due slot', [{ version: 9, len: 10 }, { version: 9, len: 100, seed: 5 }]),
        bootSc('B con lunghezza oltre 128 byte', [{ version: 1, len: 33 }, { version: 2, len: 200 }]),
        bootSc('A con CRC dell\'intestazione sbagliato, B valida e nuova', [{ version: 0x0100, badCrc: true }, { version: 0x0101, seed: 3, state: 0xFF }]),
      ],
      hints: [
        'Scrivi una funzione slot_valid(s, &versione) che applica le quattro verifiche nell\'ordine più economico: prima i campi dell\'intestazione, per ultimo il CRC che legge tutta l\'immagine.',
        'Gli indirizzi dell\'intestazione e dell\'immagine si leggono dalla tabella in Flash con pgm_read_word(&slots[s].hdr) e pgm_read_word(&slots[s].img). Lo stato è il byte all\'offset 8; la lunghezza la parola all\'offset 4; il CRC la parola all\'offset 6.',
        'Il CRC-16/MODBUS si calcola come in n02 ma leggendo i byte con ee_read(img + i), per i da 0 a lunghezza − 1. Poi: entrambi validi → versione più alta (B solo se strettamente maggiore), uno solo → quello, nessuno → 0xFF.',
      ],
      explain: 'Il bootloader non si fida di nulla: né dell\'intestazione (lunghezza fuori campo), né dell\'immagine (CRC), né della versione da sola (uno slot invalidato ha una versione alta proprio perché è l\'aggiornamento fallito). Un CRC protegge solo dagli errori casuali: per impedire che qualcuno installi un\'immagine modificata servono firme crittografiche e secure boot (x03).',
    },
  ],
  next: 'x03 aggiunge firme, secure boot e protezione contro il rollback malevolo; q03 tratta il rilascio delle versioni e la loro tracciabilità; i03 usa gli aggiornamenti in campo in un sistema distribuito.',
});
})(typeof globalThis !== 'undefined' ? globalThis : this);
