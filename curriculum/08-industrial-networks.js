// Dominio 8 — Comunicazione industriale (strati n01–n04).
// Il livello fisico è la USART emulata dell'ATmega328P: i test fanno da «master» o da nodo remoto,
// trasmettono byte sul pin RXD con m.uartSend e leggono le risposte da m.usart.sent.
// Le risposte attese sono calcolate da implementazioni di riferimento in JS scritte qui sotto
// (CRC-8, CRC-16/MODBUS, SLIP, slave Modbus RTU e TCP, bit stuffing e arbitraggio CAN).
'use strict';
(function (G) {
const ESE = G.ESE;

/* ─────────── Algoritmi di riferimento ─────────── */
const B = s => typeof s === 'string' ? [...s].map(c => c.charCodeAt(0)) : [...s];
// CRC-8, polinomio 0x07 (x^8 + x^2 + x + 1), non riflesso; init è anche il CRC parziale per il calcolo a flusso
function crc8(data, poly = 0x07, init = 0) {
  let c = init;
  for (const b of B(data)) { c ^= b; for (let i = 0; i < 8; i++) c = c & 0x80 ? ((c << 1) ^ poly) & 0xFF : (c << 1) & 0xFF; }
  return c;
}
// CRC-16/MODBUS: polinomio 0x8005 riflesso (0xA001), valore iniziale 0xFFFF, nessuno XOR finale
function crc16(data) {
  let c = 0xFFFF;
  for (const b of B(data)) { c ^= b; for (let i = 0; i < 8; i++) c = c & 1 ? (c >>> 1) ^ 0xA001 : c >>> 1; }
  return c;
}
// Valori di controllo pubblicati (check value sulla stringa ASCII «123456789»): se non tornano, il file non si carica.
if (crc16('123456789') !== 0x4B37 || crc8('123456789') !== 0xF4) throw new Error('08-industrial-networks: CRC di riferimento errati');
// SLIP (RFC 1055): END = 0xC0, ESC = 0xDB, ESC_END = 0xDC, ESC_ESC = 0xDD; END solo in coda
function slip(data) {
  const out = [];
  for (const b of data) { if (b === 0xC0) out.push(0xDB, 0xDC); else if (b === 0xDB) out.push(0xDB, 0xDD); else out.push(b); }
  out.push(0xC0); return out;
}
const hex = a => a.length ? a.map(x => x.toString(16).toUpperCase().padStart(2, '0')).join(' ') : '(nessun byte)';
const h2 = v => '0x' + v.toString(16).toUpperCase().padStart(2, '0');
const sentBytes = m => m.usart.sent.map(s => s.byte);

// Pianifica blocchi di byte sul pin RXD: ogni blocco parte «gap» ms dopo la fine del precedente.
// Restituisce gli istanti (cicli) di inizio e fine di ogni blocco, utili per attribuire le risposte.
function sendChunks(m, chunks, opts = {}) {
  const baud = opts.baud || 9600;
  m.drive('D0', 1);                                  // linea a riposo: livello alto
  let t = Math.round((opts.t0 || 5) * m.fcpu / 1000); const marks = [];
  for (const c of chunks) {
    const end = m.uartSend(c.bytes, baud, t, opts.parity ? { parity: opts.parity } : {});
    marks.push({ start: t, end });
    t = end + Math.round((c.gap || 0) * m.fcpu / 1000);
  }
  return marks;
}
// Durata di uno scenario con quei blocchi (ms), con un margine finale
const chunksMs = (chunks, bitsPerChar = 10, tail = 30) => Math.ceil(5 + chunks.reduce((s, c) => s + c.bytes.length * bitsPerChar * 1000 / 9600 + (c.gap || 0), 0) + tail);
// Byte trasmessi dal firmware fra la fine del blocco i e l'inizio del successivo
function repliesPerChunk(m) {
  const mk = m.marks || [];
  return mk.map((k, i) => m.usart.sent.filter(s => s.cycle >= k.end && s.cycle < (mk[i + 1] ? mk[i + 1].start : Infinity)));
}

/* ─────────── n01: protocollo con start byte, lunghezza, CRC-8 e timeout ─────────── */
const frame01 = payload => [0x7E, payload.length, ...payload, crc8([payload.length, ...payload])];
// Modello del parser richiesto in n01-final: 'A'+somma, 'C' CRC errato, 'L' lunghezza fuori campo, 'T' timeout
function parser01(chunks) {
  const out = []; let st = 0, len = 0, idx = 0, crc = 0, sum = 0;
  for (const c of chunks) {
    for (const b of c.bytes) {
      if (st === 0) { if (b === 0x7E) st = 1; }
      else if (st === 1) { if (b === 0 || b > 16) { out.push(0x4C); st = 0; } else { len = b; idx = 0; sum = 0; crc = crc8([b]); st = 2; } }
      else if (st === 2) { crc = crc8([b], 0x07, crc); sum = (sum + b) & 0xFF; if (++idx === len) st = 3; }
      else { if (b === crc) out.push(0x41, sum); else out.push(0x43); st = 0; }
    }
    if (st !== 0 && (c.gap || 0) >= 10) { out.push(0x54); st = 0; }
  }
  return out;
}
const sc01 = (name, chunks) => ({
  name, ms: chunksMs(chunks), setup: m => { m.marks = sendChunks(m, chunks); },
  check: m => {
    const want = parser01(chunks), got = sentBytes(m);
    const ok = got.length === want.length && got.every((v, i) => v === want[i]);
    return [[ok, 'Risposte del parser: ' + hex(want), hex(got)]];
  },
});

ESE.layer({
  id: 'n01', domain: 8, title: 'Framing, CRC, timeout e livelli OSI', en: 'Framing, CRC, timeouts and OSI layers',
  requires: ['p07', 'c02'],
  objectives: [
    'Collocare un protocollo di campo nei livelli OSI: fisico, collegamento dati (data link), trasporto, applicazione.',
    'Delimitare i messaggi su un flusso di byte: byte di inizio e lunghezza, byte stuffing (SLIP), silenzio sulla linea.',
    'Calcolare un CRC-8 bit a bit e capire che cosa rileva e che cosa no.',
    'Scrivere un parser a stati che rifiuta frame con CRC errato, lunghezza fuori campo o troncati (timeout) e si risincronizza.',
  ],
  observe: {
    text: 'Il programma calcola il CRC-8 della stringa «123456789», lo scrive in GPIOR0 (canale di debug) e trasmette un frame completo sulla seriale: 0x7E, lunghezza, i 9 byte, CRC. Apri il terminale seriale in esadecimale e l\'analizzatore logico su D1 (TXD): ogni byte è un bit di start, 8 bit di dati dal meno significativo, un bit di stop. Il CRC atteso è 0xF4, il valore di controllo pubblicato per questo polinomio.',
    program: `#include <avr/io.h>
#include <stdint.h>

uint8_t crc8_update(uint8_t crc, uint8_t data) {
    uint8_t i;
    crc ^= data;
    for (i = 0; i < 8; i++) {
        if (crc & 0x80) crc = (crc << 1) ^ 0x07;
        else crc <<= 1;
    }
    return crc;
}

void putc0(uint8_t c) {
    while (!(UCSR0A & (1 << UDRE0))) { }
    UDR0 = c;
}

int main(void) {
    const char msg[] = "123456789";
    uint8_t i, crc = 0;
    UBRR0 = 103;                                  // 9600 baud a 16 MHz
    UCSR0B = (1 << TXEN0);
    UCSR0C = (1 << UCSZ01) | (1 << UCSZ00);       // 8N1
    for (i = 0; i < 9; i++) crc = crc8_update(crc, msg[i]);
    GPIOR0 = crc;                                 // 0xF4
    putc0(0x7E); putc0(9);
    crc = crc8_update(0, 9);                      // il CRC del frame copre anche la lunghezza
    for (i = 0; i < 9; i++) { putc0(msg[i]); crc = crc8_update(crc, msg[i]); }
    putc0(crc);
    while (1) { }
}`,
  },
  theory: `## Dal bit al messaggio: i livelli
Il modello OSI divide la comunicazione in sette livelli; nei bus di campo se ne usano davvero pochi, e conviene saperli riconoscere:

- **Fisico** (physical): livelli elettrici, connettori, codifica dei bit, velocità. La USART dell'ATmega328P con un transceiver RS-232 o RS-485 è un livello fisico: trasporta **byte**, non messaggi.
- **Collegamento dati** (data link): delimita i messaggi (framing), indirizza il destinatario, rileva gli errori (CRC), decide chi parla (accesso al mezzo).
- **Rete e trasporto** (network, transport): instradamento e consegna affidabile fra reti diverse. Esistono solo nelle reti IP (IP, TCP, UDP: strato n04); un bus seriale non ne ha bisogno.
- **Applicazione** (application): il significato dei dati. Modbus, CANopen, OPC UA vivono qui.

Modbus RTU, per esempio, è RS-485 (fisico) + indirizzo, CRC-16 e silenzio di 3,5 caratteri (data link) + funzioni e registri (applicazione).

## Framing: dove inizia e dove finisce un messaggio
Una UART consegna un byte alla volta. Ci sono tre modi classici per ricostruire i messaggi:

- **Byte di inizio + lunghezza**: \`0x7E, LEN, dati..., CRC\`. Semplice e veloce; ma se il byte di lunghezza arriva corrotto il ricevitore aspetta byte che non arriveranno mai: serve un **timeout** per tornare in attesa dell'inizio.
- **Delimitatore con byte stuffing**: un valore riservato chiude il frame e, se compare nei dati, viene sostituito da una sequenza di escape. SLIP (RFC 1055) usa END = 0xC0 ed ESC = 0xDB: un 0xC0 nei dati diventa \`DB DC\`, un 0xDB diventa \`DB DD\`. HDLC fa lo stesso con 0x7E e 0x7D; COBS elimina gli zeri con overhead limitato. Il ricevitore si risincronizza da solo al primo delimitatore.
- **Silenzio sulla linea**: Modbus RTU considera finito un frame dopo 3,5 tempi di carattere senza byte (strato n02).

## Il CRC
Un **CRC** (cyclic redundancy check) tratta il messaggio come un polinomio a coefficienti binari e ne calcola il resto della divisione per un polinomio generatore. Il CRC-8 con polinomio 0x07 (x⁸ + x² + x + 1) si calcola bit a bit così:

\`\`\`
crc ^= byte;
for (i = 0; i < 8; i++)
    crc = (crc & 0x80) ? (crc << 1) ^ 0x07 : (crc << 1);
\`\`\`

Un CRC di grado n con termine noto rileva tutti gli errori su un bit, tutti i burst di errori lunghi fino a n bit e gran parte di quelli più lunghi. Una semplice somma (checksum) non si accorge, per esempio, di due byte scambiati di posto. Un CRC **non** è una protezione contro chi manomette i dati di proposito: per quello servono firme e MAC (strato x03).

Un CRC è definito da polinomio, valore iniziale, verso dei bit (riflesso o no) e XOR finale. Per non sbagliare si usa il **valore di controllo** (check value) sulla stringa ASCII \`123456789\`: 0xF4 per il CRC-8 qui sopra con valore iniziale 0, 0x4B37 per il CRC-16/MODBUS. Le varianti «riflesse» scorrono a destra con il polinomio a bit invertiti: 0xA001 è 0x8005 letto al contrario.

## Timeout e gestione degli errori
Due timeout diversi: il **timeout fra byte** (inter-byte) del ricevitore, che scarta un frame rimasto a metà, e il **timeout di risposta** del master, che decide quando ritrasmettere. Si misurano con un timer a 1 ms (p03), non con cicli di attesa.

Un buon parser:

- è una **macchina a stati** alimentata un byte alla volta, possibilmente dall'interrupt di ricezione;
- non si blocca mai: ogni stato ha un'uscita per errore o timeout e torna ad aspettare l'inizio;
- conta gli errori per tipo (CRC, lunghezza, timeout, overrun DOR0, frame error FE0): sono la prima diagnostica di un cavo disturbato;
- risponde in modo che il mittente possa ritrasmettere senza effetti doppi (comandi **idempotenti**, numeri di sequenza).

> Nell'emulatore la linea è perfetta: gli errori (CRC sbagliati, frame troncati, byte spuri) sono iniettati dal test. La USART emulata campiona un solo punto a metà bit, il chip reale ne prende tre e decide a maggioranza.`,
  schematic: `
  Frame dello strato:
  ┌──────┬──────┬───────────────────┬───────┐
  │ 0x7E │ LEN  │ payload (LEN byte)│ CRC-8 │   CRC su LEN + payload
  └──────┴──────┴───────────────────┴───────┘
  Byte sulla linea UART (8N1, LSB per primo):
   ‾‾‾‾\\_S_/ d0 d1 d2 d3 d4 d5 d6 d7 /‾P‾‾‾‾
        start                        stop

  PC (terminale) ──USB── convertitore USB-seriale ── RXD/TXD ATmega328P`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «USART0», paragrafi «Frame Formats» e «Receiver Error Flags»', what: 'formato del carattere (start, dati, parità, stop) e flag FE0, DOR0, UPE0' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «USART0», sezione «Data Reception – The USART Receiver»', what: 'flag RXC0 e interrupt di ricezione per alimentare il parser byte per byte' },
    { doc: 'IETF RFC 1055', ref: '«A Nonstandard for Transmission of IP Datagrams over Serial Lines: SLIP»', what: 'valori END, ESC, ESC_END, ESC_ESC del byte stuffing' },
  ],
  terms: { 'livello fisico': 'physical layer', 'collegamento dati': 'data link layer', 'delimitazione dei messaggi': 'framing', 'riempimento di byte': 'byte stuffing', 'controllo a ridondanza ciclica': 'cyclic redundancy check (CRC)', 'tempo scaduto': 'timeout', 'risincronizzazione': 'resynchronization', 'valore di controllo': 'check value' },
  exercises: [
    {
      id: 'n01-predict-crc', type: 'PREDICT', title: 'CRC-8 a mano',
      text: 'Con il CRC-8 dello strato (polinomio 0x07, valore iniziale 0x00, nessuna riflessione, nessuno XOR finale) calcola a mano il CRC dei messaggi di un solo byte indicati. Poi rispondi alla domanda sui burst.',
      ask: [
        { label: 'CRC-8 del byte 0x01 (esadecimale)', value: () => crc8([0x01]) },
        { label: 'CRC-8 del byte 0x80 (esadecimale)', value: () => crc8([0x80]) },
        { label: 'CRC-8 del messaggio di due byte 0x01 0x07 (esadecimale)', value: () => crc8([0x01, 0x07]) },
        { label: 'Lunghezza massima (bit) di un burst di errori che questo CRC rileva sempre', value: () => 8 },
      ],
      hints: [
        'Ogni passo: guarda il bit 7; spostalo a sinistra; se prima era 1, fai lo XOR con 0x07.',
        'Con 0x01 il bit 1 arriva in cima solo all\'ottavo passo: fino a lì sono solo scorrimenti. Con 0x80 lo XOR scatta subito.',
        'Per il messaggio di due byte: il CRC del primo byte (0x07) va in XOR con il secondo (0x07) prima degli 8 passi. Un CRC di grado n rileva tutti i burst lunghi fino a n bit.',
      ],
      explain: 'Il CRC di 0x01 è proprio il polinomio (0x07). Il CRC di 0x80 è 0x89. Accodare a un messaggio il suo stesso CRC dà resto zero: 0x01 0x07 ha CRC 0x00. È così che molti ricevitori verificano: calcolano il CRC di tutto il frame, CRC compreso, e controllano che sia zero.',
    },
    {
      id: 'n01-slip', type: 'PREDICT', title: 'Byte stuffing con SLIP',
      text: 'Codifica con SLIP (RFC 1055, END = 0xC0 solo in coda) il messaggio 01 C0 02 DB DC. Rispondi senza eseguire nulla.',
      ask: [
        { label: 'Numero di byte del frame codificato, END compreso', value: () => slip([0x01, 0xC0, 0x02, 0xDB, 0xDC]).length },
        { label: 'Quante volte compare 0xDB nel frame codificato', value: () => slip([0x01, 0xC0, 0x02, 0xDB, 0xDC]).filter(b => b === 0xDB).length },
        { label: 'Terzo byte del frame codificato (esadecimale)', value: () => slip([0x01, 0xC0, 0x02, 0xDB, 0xDC])[2] },
      ],
      hints: [
        'Solo due valori vanno sostituiti: END (0xC0) ed ESC (0xDB). Gli altri, 0xDC compreso, passano invariati.',
        '0xC0 diventa DB DC, 0xDB diventa DB DD; in coda si aggiunge un END.',
        'Frame: 01 DB DC 02 DB DD DC C0.',
      ],
      explain: 'Il frame cresce da 5 a 8 byte. Nel caso peggiore (tutti byte speciali) SLIP raddoppia la lunghezza: è il prezzo della risincronizzazione automatica. COBS limita l\'overhead a circa un byte ogni 254.',
    },
    {
      id: 'n01-debug', type: 'DEBUG', title: 'Il CRC che non torna',
      text: 'Il firmware riceve byte dalla seriale (9600 baud, 8N1) e, dopo ognuno, scrive in GPIOR0 il CRC-8 aggiornato di tutti i byte ricevuti fino a lì (polinomio 0x07, valore iniziale 0x00). I valori non coincidono con quelli del PC. Correggi il calcolo: il test confronta ogni valore con l\'implementazione di riferimento su più messaggi.',
      starter: `#include <avr/io.h>
#include <stdint.h>

uint8_t crc8_update(uint8_t crc, uint8_t data) {
    uint8_t i;
    crc ^= data;
    for (i = 0; i < 8; i++) {
        if (crc & 0x01) crc = (crc << 1) ^ 0x07;
        else crc <<= 1;
    }
    return crc;
}

int main(void) {
    uint8_t crc = 0xFF;
    UBRR0 = 103;
    UCSR0B = (1 << RXEN0);
    UCSR0C = (1 << UCSZ01) | (1 << UCSZ00);
    while (1) {
        while (!(UCSR0A & (1 << RXC0))) { }
        crc = crc8_update(crc, UDR0);
        GPIOR0 = crc;
    }
}`,
      solution: `#include <avr/io.h>
#include <stdint.h>

uint8_t crc8_update(uint8_t crc, uint8_t data) {
    uint8_t i;
    crc ^= data;
    for (i = 0; i < 8; i++) {
        if (crc & 0x80) crc = (crc << 1) ^ 0x07;
        else crc <<= 1;
    }
    return crc;
}

int main(void) {
    uint8_t crc = 0x00;
    UBRR0 = 103;
    UCSR0B = (1 << RXEN0);
    UCSR0C = (1 << UCSZ01) | (1 << UCSZ00);
    while (1) {
        while (!(UCSR0A & (1 << RXC0))) { }
        crc = crc8_update(crc, UDR0);
        GPIOR0 = crc;
    }
}`,
      scenarios: [B('123456789'), [0x00, 0xFF, 0x80, 0x01, 0x7E, 0xC3], B('Modbus')].map((msg, k) => ({
        name: ['Stringa di controllo «123456789»', 'Byte binari ai bordi', 'Testo «Modbus»'][k], ms: chunksMs([{ bytes: msg }]),
        setup: m => { m.marks = sendChunks(m, [{ bytes: msg }]); },
        check: m => {
          const want = msg.map((_, i) => crc8(msg.slice(0, i + 1)));
          const ok = m.debugOut.length === want.length && m.debugOut.every((v, i) => v === want[i]);
          return [[ok, 'CRC parziali dopo ogni byte: ' + hex(want), hex(m.debugOut)]];
        },
      })),
      hints: [
        'Confronta il codice con la formula della teoria riga per riga: quale bit si guarda prima di scorrere? Da quale valore parte il CRC?',
        'Scorrendo a sinistra esce il bit 7, non il bit 0: è lui che decide lo XOR con il polinomio.',
        'Due correzioni: if (crc & 0x80) e crc = 0x00 all\'inizio. Il risultato su «123456789» deve finire con 0xF4.',
      ],
      explain: 'Valore iniziale e bit esaminato fanno parte della definizione del CRC: CRC-8 con init 0xFF è un altro algoritmo, e guardare il bit 0 mentre si scorre a sinistra non è nemmeno un CRC. Il valore di controllo su «123456789» è il modo più rapido per accorgersene.',
    },
    {
      id: 'n01-final', type: 'WRITE', title: 'Un parser di frame robusto', final: true,
      text: `Scrivi il ricevitore del protocollo dello strato (9600 baud, 8N1). Frame: 0x7E, LEN (1–16), LEN byte di payload, CRC-8 (polinomio 0x07, init 0) calcolato su LEN e payload. Per ogni evento il firmware trasmette:
- frame valido: 'A' seguito da un byte con la somma dei byte del payload (modulo 256);
- CRC errato: 'C';
- LEN uguale a 0 o maggiore di 16: 'L' (appena ricevuto LEN, poi torna ad aspettare 0x7E);
- frame rimasto a metà per più di 5 ms senza byte: 'T'.
I byte che arrivano mentre si aspetta 0x7E vanno ignorati. Il test invia frame corretti, CRC sbagliati, lunghezze fuori campo, frame troncati, rumore e frame consecutivi senza pausa.`,
      starter: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

uint8_t crc8_update(uint8_t crc, uint8_t data) {
    uint8_t i;
    crc ^= data;
    for (i = 0; i < 8; i++) {
        if (crc & 0x80) crc = (crc << 1) ^ 0x07;
        else crc <<= 1;
    }
    return crc;
}

void putc0(uint8_t c) {
    while (!(UCSR0A & (1 << UDRE0))) { }
    UDR0 = c;
}

int main(void) {
    UBRR0 = 103;
    UCSR0B = (1 << RXEN0) | (1 << TXEN0);
    UCSR0C = (1 << UCSZ01) | (1 << UCSZ00);
    // TODO: macchina a stati del parser, timeout di 5 ms con un timer, risposte
    while (1) {
    }
}`,
      solution: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

#define START 0x7E
#define MAXLEN 16
#define TIMEOUT_MS 5

enum { WAIT_START, WAIT_LEN, PAYLOAD, WAIT_CRC };

volatile uint8_t state = WAIT_START;
volatile uint8_t idle_ms;
uint8_t len, idx, crc, sum;
volatile uint8_t outq[8];
volatile uint8_t out_head;
uint8_t out_tail;

uint8_t crc8_update(uint8_t c, uint8_t data) {
    uint8_t i;
    c ^= data;
    for (i = 0; i < 8; i++) {
        if (c & 0x80) c = (c << 1) ^ 0x07;
        else c <<= 1;
    }
    return c;
}

static void post(uint8_t b) {        // chiamata solo dagli interrupt
    outq[out_head & 7] = b;
    out_head++;
}

ISR(USART_RX_vect) {
    uint8_t b = UDR0;
    idle_ms = 0;
    switch (state) {
    case WAIT_START:
        if (b == START) state = WAIT_LEN;
        break;
    case WAIT_LEN:
        if (b == 0 || b > MAXLEN) { post('L'); state = WAIT_START; }
        else { len = b; idx = 0; sum = 0; crc = crc8_update(0, b); state = PAYLOAD; }
        break;
    case PAYLOAD:
        crc = crc8_update(crc, b);
        sum += b;
        if (++idx == len) state = WAIT_CRC;
        break;
    default:
        if (b == crc) { post('A'); post(sum); }
        else post('C');
        state = WAIT_START;
        break;
    }
}

ISR(TIMER0_COMPA_vect) {             // ogni 1 ms
    if (state != WAIT_START) {
        if (++idle_ms >= TIMEOUT_MS) { state = WAIT_START; post('T'); }
    }
}

int main(void) {
    UBRR0 = 103;
    UCSR0B = (1 << RXEN0) | (1 << TXEN0) | (1 << RXCIE0);
    UCSR0C = (1 << UCSZ01) | (1 << UCSZ00);
    OCR0A = 249;                                  // 16 MHz / 64 / 250 = 1 kHz
    TCCR0A = (1 << WGM01);
    TCCR0B = (1 << CS01) | (1 << CS00);
    TIMSK0 = (1 << OCIE0A);
    sei();
    while (1) {
        if (out_tail != out_head) {
            uint8_t b = outq[out_tail & 7];
            out_tail++;
            while (!(UCSR0A & (1 << UDRE0))) { }
            UDR0 = b;
        }
    }
}`,
      scenarios: [
        sc01('Frame corretti di varie lunghezze', [
          { bytes: frame01([0x05]), gap: 20 },
          { bytes: frame01([0x10, 0x7E, 0x22, 0x33, 0x44]), gap: 20 },
          { bytes: frame01([...Array(16)].map((_, i) => (i * 37 + 11) & 0xFF)), gap: 20 },
        ]),
        sc01('CRC errato e lunghezze fuori campo', [
          { bytes: (f => { f[f.length - 1] ^= 0x01; return f; })(frame01([1, 2, 3])), gap: 20 },
          { bytes: [0x7E, 0x00], gap: 20 },
          { bytes: [0x7E, 20, 1, 2, 3], gap: 20 },
          { bytes: frame01([0xAA, 0x55]), gap: 20 },
        ]),
        sc01('Rumore, frame troncato e risincronizzazione', [
          { bytes: [0x11, 0x22, 0x33], gap: 10 },
          { bytes: frame01([9, 8, 7, 6]).slice(0, 4), gap: 20 },
          { bytes: frame01([0x01, 0x02]), gap: 20 },
          { bytes: [0x7E], gap: 20 },
          { bytes: frame01([0xFE, 0xFE, 0xFE]), gap: 20 },
        ]),
        sc01('Frame consecutivi senza pausa', [
          { bytes: [...frame01([3, 4]), ...frame01([0x80, 0x81, 0x82]), ...frame01([0x42])], gap: 20 },
        ]),
      ],
      hints: [
        'Il parser è una macchina a stati con quattro stati: attesa di 0x7E, attesa di LEN, payload, attesa del CRC. Ogni byte ricevuto fa al massimo una transizione.',
        'Metti il parser nell\'interrupt USART_RX_vect, così non perdi byte mentre trasmetti; usa Timer0 in CTC a 1 ms (OCR0A = 249, prescaler 64) per contare i millisecondi di silenzio, azzerando il contatore a ogni byte.',
        'Il timeout scatta solo se lo stato non è «attesa di 0x7E». Le risposte prodotte negli interrupt vanno in una piccola coda (array di 8 byte con indice di scrittura e di lettura) che il main svuota con UDR0.',
      ],
      explain: 'Il parser è guidato dagli eventi (byte ricevuto, tick del timer) e non si blocca mai: ogni stato ha un\'uscita. Il byte 0x7E dentro il payload non disturba perché la fine del frame la decide LEN, non il delimitatore; il prezzo è che un LEN corrotto si recupera solo con il timeout. Con SLIP o COBS il recupero sarebbe immediato al delimitatore successivo.',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'cavo-usb'],
    safety: ['Si usa solo la porta USB della scheda: nessun segnale esterno sui pin RXD/TXD.', 'Il caricamento del firmware sulla scheda parte solo dopo la tua conferma.'],
    steps: ['Carica la soluzione del parser sulla scheda.', 'Da un terminale seriale che sa inviare byte esadecimali, a 9600 baud, invia 7E 01 05 e il CRC giusto (calcolalo con l\'esercizio n01-predict-crc), poi lo stesso frame con un CRC sbagliato.', 'Invia solo 7E 03 01 e aspetta: deve tornare «T». Conta quanti frame su 100 inviati in sequenza ottengono la risposta «A».'],
    measure: [{ key: 'ok', label: 'Frame con risposta «A» su 100 inviati', unit: 'frame' }],
    compare: m => [`Nell'emulatore la linea è perfetta e la risposta è 100 su 100. Sul banco ne hai ottenuti ${m.ok}: se sono meno, cerca overrun (DOR0) o un terminale che inserisce pause oltre i 5 ms dentro un frame.`],
  },
  next: 'n02 porta lo stesso schema su RS-485 con Modbus RTU (CRC-16 e silenzio di 3,5 caratteri); n03 mostra come CAN risolve framing, CRC e accesso al mezzo direttamente in hardware; f02 riprende la coda fra interrupt e main come ring buffer.',
});

/* ─────────── n02: RS-485 e Modbus RTU ─────────── */
const SLAVE = 0x11, NREG = 8;
const REG0 = [100, 200, 300, 400, 500, 600, 700, 800];
// PDU di risposta di uno slave con 8 holding register (funzioni 03 e 06, eccezioni 01, 02, 03); null = nessuna risposta
function mbPdu(p, regs) {
  const fn = p[0];
  if (fn === 3 || fn === 6) {
    if (p.length !== 5) return null;
    const a = (p[1] << 8) | p[2], v = (p[3] << 8) | p[4];
    if (fn === 3) {
      if (v < 1 || v > 125) return [0x83, 3];
      if (a >= NREG || v > NREG - a) return [0x83, 2];
      const r = [3, 2 * v]; for (let i = 0; i < v; i++) r.push(regs[a + i] >> 8, regs[a + i] & 0xFF);
      return r;
    }
    if (a >= NREG) return [0x86, 2];
    regs[a] = v; return p.slice(0, 5);
  }
  return [(fn | 0x80) & 0xFF, 1];
}
const rtu = (addr, pdu) => { const f = [addr, ...pdu], c = crc16(f); return [...f, c & 0xFF, c >> 8]; };
function rtuSlave(f, regs) {
  if (f.length < 4) return null;
  const c = crc16(f.slice(0, -2));
  if (f[f.length - 2] !== (c & 0xFF) || f[f.length - 1] !== (c >> 8) || f[0] !== SLAVE) return null;
  const r = mbPdu(f.slice(1, -2), regs);
  return r ? rtu(SLAVE, r) : null;
}
const rd = (a, q) => [3, a >> 8, a & 0xFF, q >> 8, q & 0xFF];
const wr = (a, v) => [6, a >> 8, a & 0xFF, v >> 8, v & 0xFF];
const t35us = baud => baud > 19200 ? 1750 : 3.5 * 11 * 1e6 / baud;

// Finestre (in cicli) in cui il pin DE (PD2) è alto
function deWindows(m) {
  const out = []; let s = null;
  for (const e of m.gpio.trace) if (e.pin === 'D2') {
    if (e.level === 1 && s === null) s = e.cycle;
    else if (e.level !== 1 && s !== null) { out.push([s, e.cycle]); s = null; }
  }
  if (s !== null) out.push([s, Infinity]);
  return out;
}
// Controllo del pin di direzione del transceiver RS-485 dalla traccia reale
function rs485Check(m) {
  const w = deWindows(m), sent = m.usart.sent, bit = sent.length ? sent[0].baudCycles : 1;
  const outside = sent.filter(s => !w.some(([a, b]) => a <= s.cycle && b >= s.end));
  const tails = w.map(([a, b]) => { const ins = sent.filter(s => s.cycle >= a && s.end <= b); return ins.length ? (b - Math.max(...ins.map(s => s.end))) / bit : null; }).filter(x => x !== null);
  const maxTail = tails.length ? Math.max(...tails) : 0;
  return [
    [sent.length > 0 && outside.length === 0, 'DE (PD2) alto prima del bit di start del primo byte e fino alla fine del bit di stop dell\'ultimo',
      !sent.length ? 'nessun byte trasmesso' : outside.length ? `${outside.length} byte su ${sent.length} trasmessi con DE basso, il primo è ${h2(outside[0].byte)}` : 'tutti i byte dentro la finestra di DE'],
    [maxTail <= 2, 'DE torna basso entro 2 tempi di bit dalla fine dell\'ultimo bit di stop (il bus resta libero per il master)',
      maxTail === Infinity ? 'DE resta alto' : P_fmt(maxTail) + ' tempi di bit'],
  ];
}
const P_fmt = v => Number(v).toFixed(1).replace('.', ',');

const sc02 = (name, frames) => {
  const chunks = frames.map(f => ({ bytes: f.bytes, gap: f.gap || 45 }));
  return {
    name, ms: chunksMs(chunks, 11), setup: m => { m.marks = sendChunks(m, chunks, { parity: 'even' }); },
    check: m => {
      const regs = REG0.slice(), rep = repliesPerChunk(m), out = [];
      let bad = null;
      chunks.forEach((c, i) => {
        const want = rtuSlave(c.bytes, regs) || [], got = rep[i].map(s => s.byte);
        if (!bad && (got.length !== want.length || got.some((v, j) => v !== want[j]))) bad = { i, want, got, req: c.bytes };
      });
      out.push([!bad, `Risposte a ${chunks.length} richieste confrontate byte per byte con lo slave di riferimento`,
        bad ? `richiesta ${bad.i + 1} (${hex(bad.req)}): atteso ${hex(bad.want)}, ricevuto ${hex(bad.got)}` : 'tutte corrette']);
      const firsts = rep.map((r, i) => r.length ? (r[0].cycle - m.marks[i].end) * 1000 / m.fcpu : null).filter(x => x !== null);
      const minGap = firsts.length ? Math.min(...firsts) : null;
      out.push([minGap === null || minGap >= 3.9, 'Ogni risposta parte dopo il silenzio di 3,5 caratteri (4,01 ms a 9600 baud, 11 bit per carattere)', minGap === null ? 'nessuna risposta' : P_fmt(minGap) + ' ms']);
      return out.concat(rs485Check(m));
    },
  };
};
const corrupt = (f, i) => { const g = f.slice(); g[i] ^= 0x20; return g; };

ESE.layer({
  id: 'n02', domain: 8, title: 'RS-232, RS-485 e Modbus RTU', en: 'RS-232, RS-485 and Modbus RTU',
  requires: ['n01'],
  objectives: [
    'Distinguere RS-232 (single-ended, punto-punto) e RS-485 (differenziale, multipunto, half duplex).',
    'Pilotare il pin di direzione DE/RE del transceiver attorno alla trasmissione, aspettando TXC0 dopo l\'ultimo byte.',
    'Delimitare i frame Modbus RTU con il silenzio di 3,5 caratteri misurato da un timer.',
    'Implementare uno slave Modbus RTU con le funzioni 03 e 06 e le risposte di eccezione 01, 02, 03.',
  ],
  observe: {
    text: 'Il programma trasmette tre byte con il protocollo corretto per un transceiver RS-485: alza DE (D2), scrive i byte, aspetta TXC0 e solo allora abbassa DE. Nell\'analizzatore logico confronta D1 (TXD) e D2 (DE): DE sale prima del primo bit di start e scende dopo l\'ultimo bit di stop. Poi sposta l\'istruzione che abbassa DE subito dopo il ciclo for e guarda l\'ultimo byte troncato.',
    program: `#include <avr/io.h>
#include <stdint.h>

void rs485_send(const uint8_t *p, uint8_t n) {
    uint8_t i;
    PORTD |= (1 << PD2);                  // DE = 1: il transceiver pilota il bus
    UCSR0A = (1 << TXC0);                 // scrivere 1 cancella TXC0
    for (i = 0; i < n; i++) {
        while (!(UCSR0A & (1 << UDRE0))) { }
        UDR0 = p[i];
    }
    while (!(UCSR0A & (1 << TXC0))) { }   // l'ultimo bit di stop è uscito
    PORTD &= ~(1 << PD2);                 // DE = 0: si torna in ricezione
}

int main(void) {
    const uint8_t msg[3] = { 0x11, 0x03, 0x00 };
    DDRD |= (1 << PD2);
    UBRR0 = 103;
    UCSR0B = (1 << TXEN0);
    UCSR0C = (1 << UPM01) | (1 << UCSZ01) | (1 << UCSZ00);   // 8E1
    rs485_send(msg, 3);
    while (1) { }
}`,
  },
  theory: `## RS-232: un filo per verso, riferito a massa
RS-232 (TIA-232) è **single-ended**: ogni segnale è una tensione rispetto alla massa comune, con livelli invertiti rispetto alla logica (un 1 logico è una tensione negativa). Collega due soli dispositivi, su distanze di pochi metri. La USART dell'ATmega328P lavora a livelli TTL (0/5 V): verso una vera porta RS-232 serve un traslatore di livello (famiglia MAX232 o equivalenti). **Mai** collegare una porta RS-232 direttamente a un pin.

## RS-485: differenziale, multipunto, half duplex
RS-485 (TIA-485) trasmette ogni bit come **differenza di tensione** fra due fili intrecciati, A e B. Un disturbo che entra uguale sui due fili (modo comune) si cancella nella differenza: per questo RS-485 regge cavi lunghi (fino a circa 1200 m a basse velocità) in ambienti industriali rumorosi. Caratteristiche da ricordare:

- **multipunto** (multidrop): fino a 32 carichi unitari sullo stesso doppino, di più con transceiver a frazione di carico;
- **terminazione**: un resistore pari all'impedenza del cavo (tipicamente 120 Ω) ai due estremi della linea, non su ogni nodo; resistori di polarizzazione (fail-safe biasing) tengono la linea in uno stato definito quando nessuno trasmette;
- **half duplex** a due fili: un solo nodo per volta può trasmettere. Il transceiver ha un ingresso **DE** (driver enable, attivo alto) e uno **/RE** (receiver enable, attivo basso), spesso collegati insieme a un solo pin del microcontrollore.

## Il pin di direzione: l'errore più comune
Il firmware deve alzare DE **prima** del primo bit di start e abbassarlo **dopo** l'ultimo bit di stop. L'errore tipico è abbassarlo appena scritto l'ultimo byte in UDR0: in quel momento il byte è ancora nel registro di trasmissione e l'ultimo carattere esce troncato. Il flag giusto è **TXC0** (USART Transmit Complete), che si alza quando lo shift register si è svuotato e non ci sono altri dati in UDR0; UDRE0 dice solo che il buffer è libero. TXC0 si cancella scrivendoci 1, oppure entrando nell'interrupt USART_TX_vect. Lasciare DE alto troppo a lungo è l'errore opposto: il nodo occupa il bus e non sente la risposta.

## Modbus RTU
Modbus è un protocollo master/slave (nelle specifiche recenti client/server) del livello applicazione. In RTU, su linea seriale:

- il frame è \`indirizzo | PDU | CRC-16\`; la PDU è \`codice funzione | dati\`; il CRC-16/MODBUS (polinomio 0xA001 riflesso, init 0xFFFF) si trasmette **byte basso per primo**, mentre registri e indirizzi dentro la PDU sono **big-endian**;
- gli indirizzi degli slave vanno da 1 a 247; lo 0 è il broadcast (nessuno risponde);
- un frame finisce dopo un **silenzio di 3,5 caratteri**; un buco di più di 1,5 caratteri dentro un frame lo rende invalido. Con 11 bit per carattere (start, 8 dati, parità, stop) a 9600 baud t3,5 = 3,5 · 11 / 9600 ≈ 4,01 ms; sopra 19200 baud la specifica fissa t3,5 = 1,75 ms e t1,5 = 0,75 ms;
- formato predefinito 8E1 (parità pari); senza parità si usano 2 bit di stop, così il carattere resta di 11 bit.

Funzioni di questo strato:

- **03 Read Holding Registers**: richiesta \`03 | indirizzo iniziale (2) | quantità (2)\`, quantità da 1 a 125; risposta \`03 | numero di byte | registri\`.
- **06 Write Single Register**: richiesta \`06 | indirizzo (2) | valore (2)\`; la risposta è l'eco della richiesta.
- **Eccezioni**: codice funzione con il bit 7 a 1 e un byte di codice: 01 funzione non supportata (illegal function), 02 indirizzo non valido (illegal data address), 03 valore non valido (illegal data value), per esempio una quantità fuori da 1–125.

Uno slave **non risponde** a frame con CRC sbagliato o indirizzati ad altri: sarà il timeout del master a decidere se ritrasmettere.

> Il bus RS-485 qui non è simulato elettricamente: il test inietta i byte direttamente sul pin RXD e legge il pin DE dalla traccia dell'emulatore. Lo slave dell'esercizio è un prototipo didattico: un dispositivo Modbus commerciale implementa anche t1,5, broadcast, diagnostica e contatori previsti dalla specifica.`,
  schematic: `
          ATmega328P              transceiver RS-485 (5 V)
   TXD (D1) ───────────────────► DI          A ──┬───────── doppino ───── A  altri nodi
   RXD (D0) ◄─────────────────── RO          B ──┼──┬────── intrecciato ── B
   PD2 (D2) ───────────┬───────► DE              [120 Ω]                [120 Ω]  ai due estremi
                       └───────► /RE             │  │
                                                 └──┘
   Frame Modbus RTU:  ≥3,5 car | ADDR | FN | dati ... | CRC lo | CRC hi | ≥3,5 car`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «USART0», paragrafo «Transmitter Flags and Interrupts» e descrizione del registro UCSR0A', what: 'differenza fra UDRE0 e TXC0; TXC0 si cancella scrivendo 1' },
    { doc: 'Modbus Organization, «MODBUS over Serial Line Specification and Implementation Guide» V1.02', ref: 'paragrafi «RTU Transmission Mode» e «MODBUS Message RTU Framing»', what: 't3,5 e t1,5, valori fissi sopra 19200 baud, formato 11 bit, indirizzi 1–247' },
    { doc: 'Modbus Organization, «MODBUS Application Protocol Specification» V1.1b3', ref: 'descrizioni delle funzioni «03 (0x03) Read Holding Registers», «06 (0x06) Write Single Register» e capitolo «MODBUS Exception Responses»', what: 'formato di richieste, risposte ed eccezioni; quantità 1–125' },
  ],
  terms: { 'differenziale': 'differential', 'multipunto': 'multidrop', 'semi-duplex': 'half duplex', 'abilitazione del driver': 'driver enable (DE)', 'terminazione': 'termination', 'registro di mantenimento': 'holding register', 'risposta di eccezione': 'exception response', 'silenzio fra frame': 'inter-frame silent interval' },
  exercises: [
    {
      id: 'n02-predict', type: 'PREDICT', title: 'CRC e lunghezze di Modbus RTU',
      text: 'Un master interroga lo slave 1 con la richiesta 01 03 00 00 00 0A (lettura di 10 holding register dall\'indirizzo 0). Calcola il CRC (puoi usare l\'algoritmo della teoria nel banco di lavoro) e la lunghezza della risposta.',
      ask: [
        { label: 'Primo byte del CRC trasmesso (esadecimale)', value: () => crc16([1, 3, 0, 0, 0, 10]) & 0xFF },
        { label: 'Secondo byte del CRC trasmesso (esadecimale)', value: () => crc16([1, 3, 0, 0, 0, 10]) >> 8 },
        { label: 'Lunghezza della risposta corretta, CRC compreso (byte)', value: () => rtu(1, [3, 20, ...Array(20).fill(0)]).length },
        { label: 'Tempo di trasmissione della risposta a 9600 baud, 8E1 (ms)', value: () => rtu(1, [3, 20, ...Array(20).fill(0)]).length * 11 / 9.6, tol: 0.2 },
      ],
      hints: [
        'Il CRC-16/MODBUS parte da 0xFFFF; per ogni byte fai XOR nel byte basso e 8 passi: se il bit 0 è 1, scorri a destra e fai XOR con 0xA001, altrimenti scorri e basta.',
        'Il CRC si trasmette byte basso per primo. La risposta è indirizzo, funzione, numero di byte, 2 byte per registro, 2 byte di CRC.',
        'Il CRC vale 0xCDC5: sulla linea vanno C5 e poi CD. La risposta è 1 + 1 + 1 + 20 + 2 = 25 byte, ognuno di 11 bit.',
      ],
      explain: 'La risposta da 25 byte occupa la linea per circa 28,6 ms: a 9600 baud un ciclo di lettura di 10 registri, con richiesta, silenzi e risposta, costa più di 40 ms. È uno dei motivi per cui si alza il baud rate o si passa a Modbus TCP (n04).',
    },
    {
      id: 'n02-datasheet', type: 'DATASHEET', title: 'Numeri dalla specifica Modbus',
      text: 'Ricava dalle specifiche Modbus (Serial Line Implementation Guide e Application Protocol) i valori richiesti.',
      ask: [
        { label: 'Silenzio t3,5 fisso per baud rate maggiori di 19200 (µs)', value: () => 1750 },
        { label: 'Numero massimo di registri leggibili con una funzione 03', value: () => 125 },
        { label: 'Indirizzo di slave più alto assegnabile', value: () => 247 },
      ],
      hints: [
        'Il primo valore è nel paragrafo sul framing RTU della Serial Line Implementation Guide; gli altri nella descrizione della funzione 03 e nel capitolo sull\'indirizzamento.',
        'Sopra 19200 baud si usano 750 µs per t1,5 e un valore poco più che doppio per t3,5; la quantità della funzione 03 va da 1 a 0x7D.',
      ],
      explain: 'Il valore fisso esiste perché, ad alte velocità, 3,5 caratteri durerebbero così poco che un microcontrollore con interrupt di latenza normale non riuscirebbe a distinguerli. 125 registri = 250 byte di dati: la PDU Modbus è limitata a 253 byte.',
    },
    {
      id: 'n02-timing', type: 'TIMING', title: 'Il pin DE al momento giusto',
      text: 'Il nodo risponde a ogni byte ricevuto b (9600 baud, 8N1) con tre byte: b, b XOR 0xFF, 0x0A. La risposta va su un bus RS-485 con il pin di direzione DE su PD2 (D2). Così com\'è il master riceve l\'ultimo byte troncato e a volte il primo. Correggi la gestione di DE: alto prima del primo bit di start, basso solo dopo che l\'ultimo bit di stop è uscito, e non oltre 2 tempi di bit dopo.',
      starter: `#include <avr/io.h>
#include <stdint.h>

void tx_frame(const uint8_t *p, uint8_t n) {
    uint8_t i;
    for (i = 0; i < n; i++) {
        while (!(UCSR0A & (1 << UDRE0))) { }
        UDR0 = p[i];
        if (i == 0) PORTD |= (1 << PD2);      // DE alto
    }
    PORTD &= ~(1 << PD2);                     // DE basso
}

int main(void) {
    uint8_t f[3];
    DDRD |= (1 << PD2);
    UBRR0 = 103;
    UCSR0B = (1 << RXEN0) | (1 << TXEN0);
    UCSR0C = (1 << UCSZ01) | (1 << UCSZ00);
    while (1) {
        while (!(UCSR0A & (1 << RXC0))) { }
        f[0] = UDR0;
        f[1] = f[0] ^ 0xFF;
        f[2] = 0x0A;
        tx_frame(f, 3);
    }
}`,
      solution: `#include <avr/io.h>
#include <stdint.h>

void tx_frame(const uint8_t *p, uint8_t n) {
    uint8_t i;
    PORTD |= (1 << PD2);                      // DE alto prima di tutto
    UCSR0A = (1 << TXC0);                     // cancella un TXC0 rimasto dalla trasmissione precedente
    for (i = 0; i < n; i++) {
        while (!(UCSR0A & (1 << UDRE0))) { }
        UDR0 = p[i];
    }
    while (!(UCSR0A & (1 << TXC0))) { }       // fine dell'ultimo bit di stop
    PORTD &= ~(1 << PD2);
}

int main(void) {
    uint8_t f[3];
    DDRD |= (1 << PD2);
    UBRR0 = 103;
    UCSR0B = (1 << RXEN0) | (1 << TXEN0);
    UCSR0C = (1 << UCSZ01) | (1 << UCSZ00);
    while (1) {
        while (!(UCSR0A & (1 << RXC0))) { }
        f[0] = UDR0;
        f[1] = f[0] ^ 0xFF;
        f[2] = 0x0A;
        tx_frame(f, 3);
    }
}`,
      scenarios: [[0x41], [0x00, 0x7F], [0xFF, 0x11, 0x5A]].map((req, k) => {
        const chunks = req.map(b => ({ bytes: [b], gap: 8 }));
        return {
          name: ['Una richiesta', 'Due richieste', 'Tre richieste'][k], ms: chunksMs(chunks, 10, 10),
          setup: m => { m.marks = sendChunks(m, chunks); },
          check: m => {
            const want = req.flatMap(b => [b, b ^ 0xFF, 0x0A]), got = sentBytes(m);
            return [[got.length === want.length && got.every((v, i) => v === want[i]), 'Byte trasmessi: ' + hex(want), hex(got)], ...rs485Check(m)];
          },
        };
      }),
      hints: [
        'Apri l\'analizzatore logico su D1 e D2: dove sale DE rispetto al primo bit di start? Dove scende rispetto all\'ultimo bit di stop?',
        'UDRE0 = 1 vuol dire «puoi scrivere il prossimo byte», non «la trasmissione è finita». Il flag che segnala la fine dell\'ultimo bit è TXC0.',
        'Alza DE prima del ciclo; cancella TXC0 scrivendo UCSR0A = (1 << TXC0); dopo il ciclo aspetta while (!(UCSR0A & (1 << TXC0))); poi abbassa DE.',
      ],
      explain: 'TXC0 si alza solo quando lo shift register è vuoto e UDR0 non contiene altri dati, quindi non scatta fra un byte e l\'altro se li carichi in tempo. Va cancellato prima di iniziare, altrimenti il valore rimasto dalla risposta precedente farebbe abbassare DE subito. Molti microcontrollori più recenti (e alcuni transceiver) gestiscono DE in hardware proprio per questo errore.',
    },
    {
      id: 'n02-final', type: 'WRITE', title: 'Uno slave Modbus RTU', final: true,
      text: `Completa lo slave Modbus RTU con indirizzo 0x11 (17), 9600 baud, 8E1, 8 holding register (indirizzi 0–7) con i valori iniziali dati, transceiver RS-485 con DE su PD2.
- Il frame finisce dopo 3,5 caratteri di silenzio: usa Timer1 (con prescaler 64 un tick dura 4 µs).
- Funzione 03: quantità 1–125 altrimenti eccezione 03; registri fuori da 0–7 eccezione 02.
- Funzione 06: indirizzo fuori da 0–7 eccezione 02; risposta = eco della richiesta.
- Altre funzioni: eccezione 01.
- CRC sbagliato o indirizzo diverso: nessuna risposta.
Il test fa da master e confronta ogni risposta, byte per byte, con uno slave di riferimento; controlla anche il pin DE e il silenzio prima della risposta.`,
      starter: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

#define SLAVE 0x11
#define NREG 8

uint16_t regs[NREG] = { 100, 200, 300, 400, 500, 600, 700, 800 };

uint16_t crc16(const uint8_t *p, uint8_t n) {
    uint16_t c = 0xFFFF;
    uint8_t i, b;
    for (i = 0; i < n; i++) {
        c ^= p[i];
        for (b = 0; b < 8; b++) {
            if (c & 1) c = (c >> 1) ^ 0xA001;
            else c >>= 1;
        }
    }
    return c;
}

int main(void) {
    DDRD |= (1 << PD2);                                       // DE
    UBRR0 = 103;                                              // 9600 baud
    UCSR0C = (1 << UPM01) | (1 << UCSZ01) | (1 << UCSZ00);    // 8E1
    UCSR0B = (1 << RXEN0) | (1 << TXEN0);
    // TODO: ricezione con silenzio di 3,5 caratteri, funzioni 03 e 06, eccezioni, DE
    while (1) {
    }
}`,
      solution: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

#define SLAVE 0x11
#define NREG 8
#define T35_TICKS 1003            // 3,5 * 11 / 9600 s = 4,010 ms; 4 us per tick

uint16_t regs[NREG] = { 100, 200, 300, 400, 500, 600, 700, 800 };
volatile uint8_t rx[32];
volatile uint8_t rx_len;
volatile uint8_t frame_ready;
uint8_t frame[32];
uint8_t tx[40];

uint16_t crc16(const uint8_t *p, uint8_t n) {
    uint16_t c = 0xFFFF;
    uint8_t i, b;
    for (i = 0; i < n; i++) {
        c ^= p[i];
        for (b = 0; b < 8; b++) {
            if (c & 1) c = (c >> 1) ^ 0xA001;
            else c >>= 1;
        }
    }
    return c;
}

ISR(USART_RX_vect) {
    uint8_t b = UDR0;
    if (!frame_ready && rx_len < 32) rx[rx_len++] = b;
    TCNT1 = 0;                                   // riparte il conteggio del silenzio
    TIFR1 = (1 << OCF1A);
    TCCR1B = (1 << CS11) | (1 << CS10);          // prescaler 64
}

ISR(TIMER1_COMPA_vect) {                         // 3,5 caratteri senza byte: fine del frame
    TCCR1B = 0;
    if (rx_len) frame_ready = 1;
}

static uint8_t exception(uint8_t fn, uint8_t code) {
    tx[1] = fn | 0x80;
    tx[2] = code;
    return 3;
}

// Restituisce la lunghezza della risposta senza CRC; 0 = non rispondere
static uint8_t handle(uint8_t n) {
    uint16_t c, a, v;
    uint8_t i;
    if (n < 4) return 0;
    c = crc16(frame, n - 2);
    if (frame[n - 2] != (c & 0xFF) || frame[n - 1] != (c >> 8)) return 0;
    if (frame[0] != SLAVE) return 0;
    tx[0] = SLAVE;
    if (frame[1] != 3 && frame[1] != 6) return exception(frame[1], 1);
    if (n != 8) return 0;
    a = ((uint16_t)frame[2] << 8) | frame[3];
    v = ((uint16_t)frame[4] << 8) | frame[5];
    if (frame[1] == 3) {
        if (v < 1 || v > 125) return exception(3, 3);
        if (a >= NREG || v > NREG - a) return exception(3, 2);
        tx[1] = 3;
        tx[2] = v * 2;
        for (i = 0; i < v; i++) {
            tx[3 + 2 * i] = regs[a + i] >> 8;
            tx[4 + 2 * i] = regs[a + i] & 0xFF;
        }
        return 3 + 2 * v;
    }
    if (a >= NREG) return exception(6, 2);
    regs[a] = v;
    for (i = 1; i < 6; i++) tx[i] = frame[i];
    return 6;
}

static void send(uint8_t n) {
    uint16_t c = crc16(tx, n);
    uint8_t i;
    tx[n] = c & 0xFF;                            // CRC: byte basso per primo
    tx[n + 1] = c >> 8;
    n += 2;
    PORTD |= (1 << PD2);
    UCSR0A = (1 << TXC0);
    for (i = 0; i < n; i++) {
        while (!(UCSR0A & (1 << UDRE0))) { }
        UDR0 = tx[i];
    }
    while (!(UCSR0A & (1 << TXC0))) { }
    PORTD &= ~(1 << PD2);
}

int main(void) {
    uint8_t n, i;
    DDRD |= (1 << PD2);
    UBRR0 = 103;
    UCSR0C = (1 << UPM01) | (1 << UCSZ01) | (1 << UCSZ00);
    UCSR0B = (1 << RXEN0) | (1 << TXEN0) | (1 << RXCIE0);
    TCCR1A = 0;
    OCR1A = T35_TICKS;
    TIMSK1 = (1 << OCIE1A);
    sei();
    while (1) {
        if (frame_ready) {
            cli();
            n = rx_len;
            for (i = 0; i < n; i++) frame[i] = rx[i];
            rx_len = 0;
            frame_ready = 0;
            sei();
            n = handle(n);
            if (n) send(n);
        }
    }
}`,
      scenarios: [
        sc02('Letture e scritture', [
          { bytes: rtu(SLAVE, rd(0, 4)) }, { bytes: rtu(SLAVE, wr(2, 0xBEEF)) },
          { bytes: rtu(SLAVE, rd(1, 3)) }, { bytes: rtu(SLAVE, rd(7, 1)) }, { bytes: rtu(SLAVE, rd(0, 8)) },
        ]),
        sc02('Risposte di eccezione', [
          { bytes: rtu(SLAVE, [4, 0, 0, 0, 1]) }, { bytes: rtu(SLAVE, rd(6, 3)) },
          { bytes: rtu(SLAVE, wr(8, 1)) }, { bytes: rtu(SLAVE, rd(0, 0)) }, { bytes: rtu(SLAVE, rd(0, 126)) }, { bytes: rtu(SLAVE, rd(0xFFFF, 1)) },
        ]),
        sc02('Errori di linea e frame per altri', [
          { bytes: corrupt(rtu(SLAVE, rd(0, 2)), 3) }, { bytes: rtu(0x12, rd(0, 2)) },
          { bytes: rtu(SLAVE, wr(5, 0x0102)).slice(0, 4), gap: 10 }, { bytes: rtu(SLAVE, wr(5, 0x0102)).slice(4) },
          { bytes: rtu(SLAVE, rd(4, 4)) },
        ]),
      ],
      hints: [
        'Dividi il lavoro in tre parti: la ricezione (interrupt USART_RX_vect che accumula i byte), la fine del frame (un timer che scade dopo 3,5 caratteri di silenzio), l\'elaborazione nel main (CRC, indirizzo, funzione, risposta).',
        'A ogni byte ricevuto azzera TCNT1, cancella OCF1A e avvia Timer1 con prescaler 64; con OCR1A = 1003 (4,01 ms / 4 µs) l\'interrupt TIMER1_COMPA_vect segnala che il frame è completo. Nel main copia il buffer con gli interrupt disabilitati.',
        'Indirizzo e quantità sono big-endian: (frame[2] << 8) | frame[3]. Per la funzione 03 controlla prima 1 ≤ quantità ≤ 125 (eccezione 03), poi indirizzo < 8 e quantità ≤ 8 − indirizzo (eccezione 02). La risposta va inviata con il CRC byte basso per primo e con DE gestito come in n02-timing.',
      ],
      explain: 'Hai separato i livelli: fisico (USART, DE), collegamento dati (silenzio, indirizzo, CRC) e applicazione (funzioni ed eccezioni). Il controllo «quantità ≤ 8 − indirizzo» evita l\'overflow di «indirizzo + quantità» a 16 bit (prova con indirizzo 0xFFFF). Uno slave vero aggiunge t1,5, il broadcast con indirizzo 0 e i contatori diagnostici della funzione 08.',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'modulo-rs485', 'adattatore-usb-rs485', 'resistori', 'breadboard'],
    safety: ['Transceiver RS-485 alimentati a 5 V dalla scheda: nessun bus industriale esistente collegato al banco.', 'Un solo resistore da 120 Ω per estremo della linea.', 'Il caricamento del firmware sulla scheda parte solo dopo la tua conferma.'],
    steps: ['Collega il modulo RS-485 (DI a D1, RO a D0, DE e /RE insieme a D2) e l\'adattatore USB-RS485 del PC con un doppino A-A, B-B.', 'Carica lo slave Modbus. Con un programma master Modbus sul PC (8E1, 9600) leggi i registri 0–7 dello slave 17.', 'Con l\'analizzatore logico misura il ritardo fra la discesa di DE e la fine dell\'ultimo bit di stop.'],
    measure: [{ key: 'tail', label: 'Ritardo fra fine dell\'ultimo bit di stop e discesa di DE', unit: 'µs' }],
    compare: m => [`Nell'emulatore il ritardo è di pochi cicli (meno di 1 µs) più la latenza del ciclo di attesa. Hai misurato ${m.tail} µs; a 9600 baud un bit dura 104 µs: se il ritardo supera un tempo di bit rischi di coprire l'inizio della prossima richiesta del master.`],
  },
  next: 'n03 presenta CAN, dove l\'accesso al bus è risolto in hardware dall\'arbitraggio; n04 porta la stessa PDU Modbus su TCP/IP; i02 usa Modbus per collegare il controllore a un pannello HMI.',
});

/* ─────────── n03: CAN (simulazione didattica, non emulazione) ─────────── */
function stuffBits(bits) {
  const out = []; let run = 0, last = -1;
  for (const b of bits) {
    out.push(b);
    if (b === last) run++; else { last = b; run = 1; }
    if (run === 5) { const s = 1 - b; out.push(s); last = s; run = 1; }
  }
  return out;
}
const bitsOf = s => [...s].map(Number);
// Arbitraggio CSMA/CR su bus wired-AND (0 dominante): restituisce vincitore e bit (0 = MSB dell'ID) in cui ogni nodo perde
function arbitrate(ids) {
  const active = ids.map(() => true), lost = ids.map(() => 0xFF);
  for (let k = 0; k < 11; k++) {
    const mask = 0x400 >> k;
    const bus = ids.every((id, i) => !active[i] || (id & mask)) ? 1 : 0;
    ids.forEach((id, i) => { if (active[i] && (id & mask) && bus === 0) { active[i] = false; lost[i] = k; } });
  }
  return { winner: active.indexOf(true), lost };
}
const packBits = bits => { const out = []; for (let i = 0; i < bits.length; i += 8) { let v = 0; for (let j = 0; j < 8; j++) v = (v << 1) | (bits[i + j] || 0); out.push(v); } return out; };
const unpack = (bytes, n) => { const out = []; for (let i = 0; i < n; i++) out.push((bytes[i >> 3] >> (7 - (i & 7))) & 1); return out; };
// Vettori di bit pseudo-casuali ma fissi, con lunghe sequenze uguali per mettere alla prova lo stuffing
const runsVec = (seed, n) => { const out = []; let s = seed, b = 0; while (out.length < n) { s = (s * 1103515245 + 12345) & 0x7FFFFFFF; const len = 1 + ((s >> 16) % 9); for (let i = 0; i < len && out.length < n; i++) out.push(b); b ^= 1; } return out; };

const stuffSc = (name, vectors) => {
  const chunks = vectors.map(v => ({ bytes: [v.length, ...packBits(v)], gap: 6 }));
  return {
    name, ms: chunksMs(chunks, 10, 10), setup: m => { m.marks = sendChunks(m, chunks); },
    check: m => {
      const want = vectors.flatMap(v => { const s = stuffBits(v); return [s.length, ...packBits(s)]; });
      const got = m.debugOut, ok = got.length === want.length && got.every((x, i) => x === want[i]);
      return [[ok, `Uscita in GPIOR0 per ${vectors.length} sequenze (lunghezza e bit con stuffing)`, ok ? hex(got) : `atteso ${hex(want)}, ottenuto ${hex(got)}`]];
    },
  };
};
const arbSc = (name, sets) => {
  const chunks = sets.map(ids => ({ bytes: [ids.length, ...ids.flatMap(id => [id >> 8, id & 0xFF])], gap: 6 }));
  return {
    name, ms: chunksMs(chunks, 10, 10), setup: m => { m.marks = sendChunks(m, chunks); },
    check: m => {
      const want = sets.flatMap(ids => { const r = arbitrate(ids); return [r.winner, ...r.lost]; });
      const got = m.debugOut, ok = got.length === want.length && got.every((x, i) => x === want[i]);
      return [[ok, 'Vincitore e bit di perdita per ' + sets.map(s => '{' + s.map(x => '0x' + x.toString(16).toUpperCase()).join(', ') + '}').join(' '), ok ? hex(got) : `atteso ${hex(want)}, ottenuto ${hex(got)}`]];
    },
  };
};

ESE.layer({
  id: 'n03', domain: 8, title: 'CAN bus e introduzione a CANopen', en: 'CAN bus and introduction to CANopen',
  requires: ['n01'],
  objectives: [
    'Spiegare livelli dominante e recessivo e perché il bus CAN si comporta come un AND cablato (wired-AND).',
    'Prevedere l\'esito dell\'arbitraggio per identificatore e il bit in cui ogni nodo perde.',
    'Applicare il bit stuffing e calcolare la lunghezza di un frame classico, anche nel caso peggiore.',
    'Riconoscere i servizi di base di CANopen: NMT, PDO, SDO, dizionario degli oggetti.',
  ],
  observe: {
    text: 'L\'ATmega328P non ha un controller CAN e questo emulatore non simula un bus CAN: qui il protocollo è studiato con modelli. Il programma esegue in C il modello dell\'arbitraggio fra tre identificatori e scrive in GPIOR0, bit per bit, il livello del bus (0 dominante, 1 recessivo). Confronta la sequenza con l\'identificatore più piccolo: è lui il vincitore.',
    program: `#include <avr/io.h>
#include <stdint.h>

int main(void) {
    const uint16_t id[3] = { 0x123, 0x120, 0x1A0 };
    uint8_t active = 0x07, k, i, bus;
    for (k = 0; k < 11; k++) {
        uint16_t mask = 0x400 >> k;
        bus = 1;                                     // recessivo se nessuno impone lo 0
        for (i = 0; i < 3; i++)
            if ((active & (1 << i)) && !(id[i] & mask)) bus = 0;
        for (i = 0; i < 3; i++)                      // chi trasmette 1 e legge 0 smette
            if ((active & (1 << i)) && (id[i] & mask) && !bus) active &= ~(1 << i);
        GPIOR0 = bus;
    }
    GPIOR0 = active;                                 // resta un solo bit: il vincitore
    while (1) { }
}`,
  },
  theory: `## Un bus senza master
CAN (Controller Area Network, ISO 11898) nasce nell'automotive e si usa nelle macchine industriali (CANopen, DeviceNet). Tutti i nodi sono collegati a un doppino differenziale (CAN_H, CAN_L) terminato con 120 Ω ai due estremi. Il bus ha due stati:

- **dominante** (0 logico): almeno un nodo pilota il bus, CAN_H e CAN_L si separano;
- **recessivo** (1 logico): nessuno pilota, i due fili tornano alla stessa tensione.

Se un nodo trasmette 0 e un altro 1, vince lo 0: il bus si comporta come un **AND cablato** (wired-AND). Ogni nodo rilegge il bus mentre trasmette.

## Arbitraggio per identificatore
I messaggi non hanno un indirizzo di destinazione ma un **identificatore** (11 bit nel formato base, 29 nell'esteso) che ne indica contenuto e priorità. Quando più nodi iniziano insieme, ognuno trasmette l'identificatore dal bit più significativo e confronta: chi trasmette recessivo ma legge dominante ha perso, smette e riprova quando il bus si libera. Il nodo con l'identificatore **numericamente più basso** vince senza perdere tempo: l'arbitraggio è **non distruttivo** (CSMA/CR). Conseguenza progettuale: due nodi non devono mai trasmettere lo stesso identificatore, e i messaggi urgenti (allarmi, sincronismo) ricevono identificatori bassi.

## Il frame classico (CAN 2.0A)
\`\`\`
SOF | ID (11) | RTR | IDE | r0 | DLC (4) | dati (0–8 byte) | CRC (15) | del | ACK | del | EOF (7) | IFS (3)
\`\`\`

- **DLC**: numero di byte di dati, da 0 a 8.
- **CRC a 15 bit** (polinomio 0x4599) calcolato su tutti i campi da SOF ai dati.
- **ACK**: il trasmettitore mette recessivo, ogni ricevitore che ha ricevuto correttamente impone dominante. Un nodo da solo sul bus non vede mai l'ACK.
- Senza stuffing un frame base con n byte dura 44 + 8n bit, più 3 bit di intermissione.

## Bit stuffing
Il ricevitore si sincronizza sui fronti. Per garantirne abbastanza, dopo **5 bit uguali consecutivi** il trasmettitore inserisce un bit di valore opposto, che il ricevitore toglie. Il bit inserito conta per la sequenza successiva. Lo stuffing vale da SOF alla fine del CRC (34 + 8n bit); sei bit uguali in quella zona sono un **errore di stuffing**. Nel caso peggiore il frame cresce di ⌊(34 + 8n − 1)/4⌋ bit: per 8 byte, con l'intermissione, si arriva a 135 bit.

## Errori e confinamento
CAN rileva errori di bit, di stuffing, di CRC, di forma e di ACK; chi li vede trasmette un **error frame** e il messaggio viene ritrasmesso. Contatori di errore in trasmissione e ricezione portano un nodo guasto negli stati error passive e poi **bus off**, così non blocca il bus degli altri.

## CANopen in breve
CANopen (CiA 301) è un protocollo di livello applicazione sopra CAN:

- **Dizionario degli oggetti** (object dictionary): ogni parametro del dispositivo ha un indice a 16 bit e un sottoindice a 8 bit. Il file EDS lo descrive.
- **NMT** (network management): un master porta i nodi negli stati pre-operational, operational, stopped; l'identificatore 0 ha la priorità più alta.
- **PDO** (process data object): dati di processo in tempo reale, fino a 8 byte, senza protocollo di conferma, mappati su voci del dizionario.
- **SDO** (service data object): lettura e scrittura confermata di qualsiasi voce del dizionario, per configurazione e diagnostica.
- **Heartbeat** e **SYNC** per sorvegliare i nodi e sincronizzare il campionamento.

> CAN qui è una **simulazione didattica**: l'ATmega328P non ha un controller CAN e l'emulatore non modella il bus. Arbitraggio e stuffing sono calcolati da modelli (in JS nei test, in C negli esercizi). Su una scheda reale servono un controller (per esempio un MCP2515 via SPI, o un microcontrollore con CAN integrato) e un transceiver.`,
  schematic: `
   nodo 1          nodo 2          nodo 3
  ┌───────┐       ┌───────┐       ┌───────┐
  │ ctrl  │       │ ctrl  │       │ ctrl  │      0 = dominante (vince)
  │ trcv  │       │ trcv  │       │ trcv  │      1 = recessivo
  └─┬───┬─┘       └─┬───┬─┘       └─┬───┬─┘
 ┌──┴───┼───────────┴───┼───────────┴───┼──┐ CAN_H
[120 Ω] │               │               │ [120 Ω]
 └──────┴───────────────┴───────────────┴──┘ CAN_L
  Arbitraggio: bus = AND dei bit trasmessi; chi manda 1 e legge 0 smette.`,
  datasheet: [
    { doc: 'ISO 11898-1', ref: 'descrizione del data frame, del bit stuffing e dell\'arbitraggio', what: 'campi del frame classico, regola dei 5 bit, livelli dominante e recessivo' },
    { doc: 'CiA 301 (CANopen application layer and communication profile)', ref: 'capitoli su object dictionary, NMT, PDO, SDO', what: 'servizi CANopen di base' },
    { doc: 'R. I. Davis, A. Burns et al., «Controller Area Network (CAN) schedulability analysis: refuted, revisited and revised», Real-Time Systems, 2007', ref: 'formula della lunghezza massima del frame', what: 'bit di stuffing nel caso peggiore' },
  ],
  terms: { 'dominante': 'dominant', 'recessivo': 'recessive', 'AND cablato': 'wired-AND', 'arbitraggio': 'arbitration', 'identificatore': 'identifier', 'inserimento di bit': 'bit stuffing', 'dizionario degli oggetti': 'object dictionary', 'oggetto dati di processo': 'process data object (PDO)', 'oggetto dati di servizio': 'service data object (SDO)', 'gestione della rete': 'network management (NMT)' },
  exercises: [
    {
      id: 'n03-predict', type: 'PREDICT', title: 'Stuffing e arbitraggio a mano',
      text: 'Parte 1: applica il bit stuffing alla sequenza 0000 0111 1100 0001 1111 1 (21 bit, da sinistra a destra). Parte 2: tre nodi iniziano insieme con gli identificatori 0x123, 0x120 e 0x1A0.',
      ask: [
        { label: 'Bit di stuffing inseriti nella sequenza', value: () => { const v = bitsOf('000001111100000111111'); return stuffBits(v).length - v.length; } },
        { label: 'Lunghezza della sequenza dopo lo stuffing (bit)', value: () => stuffBits(bitsOf('000001111100000111111')).length },
        { label: 'Identificatore vincitore (esadecimale)', value: () => { const ids = [0x123, 0x120, 0x1A0]; return ids[arbitrate(ids).winner]; } },
        { label: 'Bit in cui perde 0x1A0 (0 = bit più significativo dell\'ID)', value: () => arbitrate([0x123, 0x120, 0x1A0]).lost[2] },
        { label: 'Bit in cui perde 0x123', value: () => arbitrate([0x123, 0x120, 0x1A0]).lost[0] },
      ],
      hints: [
        'Stuffing: conta i bit uguali consecutivi; al quinto inserisci il bit opposto, che diventa il primo della sequenza successiva. Arbitraggio: scrivi i tre ID in binario su 11 bit, uno sotto l\'altro.',
        '0x123 = 001 0010 0011, 0x120 = 001 0010 0000, 0x1A0 = 001 1010 0000. Il bus fa l\'AND colonna per colonna.',
        'Lo stuff bit dopo 00000 è un 1, che si somma agli 11111 seguenti: anche la sequenza successiva arriva a 5 prima di quanto sembri. 0x1A0 perde alla colonna 3, 0x123 alla colonna 9.',
      ],
      explain: 'Lo stuff bit conta nella sequenza successiva: è il dettaglio che fa sbagliare quasi tutti la prima volta. Nell\'arbitraggio vince il valore numericamente più basso, ma solo il modello bit per bit dice quando ciascuno perde: 0x123 resta in gara fino al bit 9.',
    },
    {
      id: 'n03-frame', type: 'PREDICT', title: 'Quanto dura un frame CAN',
      text: 'Frame classico con identificatore a 11 bit e 8 byte di dati, bus a 500 kbit/s.',
      ask: [
        { label: 'Bit del frame senza stuffing, da SOF a EOF compreso (intermissione esclusa)', value: () => 44 + 8 * 8 },
        { label: 'Bit nel caso peggiore, con stuffing e 3 bit di intermissione', value: () => 47 + 64 + Math.floor((34 + 64 - 1) / 4) },
        { label: 'Durata del caso peggiore a 500 kbit/s (µs)', value: () => (47 + 64 + Math.floor((34 + 64 - 1) / 4)) * 2, tol: 1 },
      ],
      hints: [
        'Somma i campi dello schema della teoria: SOF 1, ID 11, RTR 1, IDE 1, r0 1, DLC 4, dati 8n, CRC 15, delimitatore 1, ACK 1, delimitatore 1, EOF 7.',
        'Lo stuffing riguarda 34 + 8n bit; nel caso peggiore ne aggiunge ⌊(34 + 8n − 1)/4⌋. A 500 kbit/s un bit dura 2 µs.',
        '44 + 64 = 108 bit; caso peggiore 108 + 3 + 24 = 135 bit; 135 × 2 µs.',
      ],
      explain: 'Con 8 byte utili su 135 bit l\'efficienza è sotto il 50 %: CAN paga in banda la sua robustezza e l\'arbitraggio non distruttivo. Il calcolo del caso peggiore serve per verificare che i messaggi periodici rispettino le scadenze (r02).',
    },
    {
      id: 'n03-write', type: 'WRITE', title: 'Bit stuffing in C',
      text: 'Il firmware riceve dalla seriale (9600 baud, 8N1) un byte N (1–64, numero di bit) seguito da ⌈N/8⌉ byte con i bit, il più significativo per primo. Deve applicare il bit stuffing CAN e scrivere in GPIOR0 il numero M di bit risultanti seguito da ⌈M/8⌉ byte con i bit (il più significativo per primo, bit non usati a 0). La parte di ingresso e uscita è già scritta: completa la funzione stuff(). Il test confronta l\'uscita con un modello di riferimento su molte sequenze.',
      starter: `#include <avr/io.h>
#include <stdint.h>

uint8_t in[8];
uint8_t out[10];

uint8_t get_bit(const uint8_t *buf, uint8_t i) {
    return (buf[i >> 3] >> (7 - (i & 7))) & 1;
}

void put_bit(uint8_t *buf, uint8_t i, uint8_t v) {
    if (v) buf[i >> 3] |= (0x80 >> (i & 7));
    else buf[i >> 3] &= ~(0x80 >> (i & 7));
}

// Copia n bit da in[] a out[] inserendo i bit di stuffing; restituisce il numero di bit scritti
uint8_t stuff(uint8_t n) {
    uint8_t i;
    for (i = 0; i < n; i++) put_bit(out, i, get_bit(in, i));   // TODO: stuffing
    return n;
}

uint8_t getc0(void) {
    while (!(UCSR0A & (1 << RXC0))) { }
    return UDR0;
}

int main(void) {
    uint8_t n, m, i;
    UBRR0 = 103;
    UCSR0B = (1 << RXEN0);
    UCSR0C = (1 << UCSZ01) | (1 << UCSZ00);
    while (1) {
        n = getc0();
        for (i = 0; i < (n + 7) / 8; i++) in[i] = getc0();
        for (i = 0; i < 10; i++) out[i] = 0;
        m = stuff(n);
        GPIOR0 = m;
        for (i = 0; i < (m + 7) / 8; i++) GPIOR0 = out[i];
    }
}`,
      solution: `#include <avr/io.h>
#include <stdint.h>

uint8_t in[8];
uint8_t out[10];

uint8_t get_bit(const uint8_t *buf, uint8_t i) {
    return (buf[i >> 3] >> (7 - (i & 7))) & 1;
}

void put_bit(uint8_t *buf, uint8_t i, uint8_t v) {
    if (v) buf[i >> 3] |= (0x80 >> (i & 7));
    else buf[i >> 3] &= ~(0x80 >> (i & 7));
}

uint8_t stuff(uint8_t n) {
    uint8_t i, b, m = 0, run = 0, last = 2;
    for (i = 0; i < n; i++) {
        b = get_bit(in, i);
        put_bit(out, m++, b);
        if (b == last) run++;
        else { last = b; run = 1; }
        if (run == 5) {                  // cinque uguali: inserisci il bit opposto
            last = !b;
            put_bit(out, m++, last);
            run = 1;                     // lo stuff bit apre la sequenza successiva
        }
    }
    return m;
}

uint8_t getc0(void) {
    while (!(UCSR0A & (1 << RXC0))) { }
    return UDR0;
}

int main(void) {
    uint8_t n, m, i;
    UBRR0 = 103;
    UCSR0B = (1 << RXEN0);
    UCSR0C = (1 << UCSZ01) | (1 << UCSZ00);
    while (1) {
        n = getc0();
        for (i = 0; i < (n + 7) / 8; i++) in[i] = getc0();
        for (i = 0; i < 10; i++) out[i] = 0;
        m = stuff(n);
        GPIOR0 = m;
        for (i = 0; i < (m + 7) / 8; i++) GPIOR0 = out[i];
    }
}`,
      scenarios: [
        stuffSc('Sequenze brevi e casi limite', [bitsOf('00000'), bitsOf('1111'), bitsOf('0000011111'), bitsOf('101010101')]),
        stuffSc('Lunghe sequenze uguali', [Array(64).fill(0), Array(23).fill(1), bitsOf('000001111100000111111')]),
        stuffSc('Sequenze pseudo-casuali', [runsVec(7, 40), runsVec(1234, 64), runsVec(99, 17)]),
      ],
      hints: [
        'Ti servono due indici (bit letto, bit scritto) e un contatore della sequenza di bit uguali con il valore dell\'ultimo bit scritto.',
        'Quando il contatore arriva a 5, scrivi un bit opposto all\'ultimo e fai ripartire il contatore da 1, con «ultimo bit» uguale allo stuff bit.',
        'Inizializza last con un valore che non è né 0 né 1 (per esempio 2), così il primo bit apre una sequenza di lunghezza 1. Dopo lo stuff bit: last = !b; run = 1.',
      ],
      explain: 'Con 64 zeri si inserisce uno stuff bit ogni 5 bit di dati (76 bit in tutto). Il caso peggiore è una sequenza come 00000 1111 0000 1111 …: ogni stuff bit si unisce ai 4 bit che seguono e ne serve uno ogni 4 bit di dati. È la stessa logica che un controller CAN esegue in hardware, bit per bit, a 1 Mbit/s.',
    },
    {
      id: 'n03-final', type: 'WRITE', title: 'Il modello dell\'arbitraggio', final: true,
      text: 'Il firmware riceve dalla seriale (9600 baud, 8N1) un byte n (2–6) e poi n identificatori a 11 bit, due byte ciascuno (prima il byte alto). Simula l\'arbitraggio CAN bit per bit, dal bit 10 al bit 0, su un bus wired-AND, e scrivi in GPIOR0: l\'indice (da 0) del nodo vincitore, poi per ogni nodo il numero del bit (0 = bit più significativo dell\'ID) in cui ha perso, oppure 0xFF per il vincitore. Ingresso e uscita sono già scritti: completa arbitrate().',
      starter: `#include <avr/io.h>
#include <stdint.h>

uint16_t id[6];
uint8_t lost[6];

// Restituisce l'indice del vincitore e riempie lost[]
uint8_t arbitrate(uint8_t n) {
    uint8_t i, w = 0;
    for (i = 0; i < n; i++) {
        lost[i] = 0;
        if (id[i] < id[w]) w = i;          // TODO: simulare il bus bit per bit
    }
    lost[w] = 0xFF;
    return w;
}

uint8_t getc0(void) {
    while (!(UCSR0A & (1 << RXC0))) { }
    return UDR0;
}

int main(void) {
    uint8_t n, i, w;
    UBRR0 = 103;
    UCSR0B = (1 << RXEN0);
    UCSR0C = (1 << UCSZ01) | (1 << UCSZ00);
    while (1) {
        n = getc0();
        for (i = 0; i < n; i++) { id[i] = (uint16_t)getc0() << 8; id[i] |= getc0(); }
        w = arbitrate(n);
        GPIOR0 = w;
        for (i = 0; i < n; i++) GPIOR0 = lost[i];
    }
}`,
      solution: `#include <avr/io.h>
#include <stdint.h>

uint16_t id[6];
uint8_t lost[6];

uint8_t arbitrate(uint8_t n) {
    uint8_t active = 0, i, k, bus;
    uint16_t mask;
    for (i = 0; i < n; i++) { active |= (1 << i); lost[i] = 0xFF; }
    for (k = 0; k < 11; k++) {
        mask = 0x400 >> k;
        bus = 1;                                        // recessivo
        for (i = 0; i < n; i++)
            if ((active & (1 << i)) && !(id[i] & mask)) bus = 0;
        for (i = 0; i < n; i++)
            if ((active & (1 << i)) && (id[i] & mask) && bus == 0) {
                active &= ~(1 << i);                    // ha trasmesso 1 e letto 0
                lost[i] = k;
            }
    }
    for (i = 0; i < n; i++) if (active & (1 << i)) return i;
    return 0xFF;
}

uint8_t getc0(void) {
    while (!(UCSR0A & (1 << RXC0))) { }
    return UDR0;
}

int main(void) {
    uint8_t n, i, w;
    UBRR0 = 103;
    UCSR0B = (1 << RXEN0);
    UCSR0C = (1 << UCSZ01) | (1 << UCSZ00);
    while (1) {
        n = getc0();
        for (i = 0; i < n; i++) { id[i] = (uint16_t)getc0() << 8; id[i] |= getc0(); }
        w = arbitrate(n);
        GPIOR0 = w;
        for (i = 0; i < n; i++) GPIOR0 = lost[i];
    }
}`,
      scenarios: [
        arbSc('Due e tre nodi', [[0x123, 0x120, 0x1A0], [0x7FF, 0x000]]),
        arbSc('Identificatori quasi uguali', [[0x2A4, 0x2A5, 0x2A6, 0x2A7], [0x400, 0x3FF]]),
        arbSc('Sei nodi', [[0x555, 0x2AA, 0x0F0, 0x0F1, 0x7F0, 0x100], [0x010, 0x011, 0x012, 0x008, 0x009, 0x00C]]),
      ],
      hints: [
        'Tieni una maschera dei nodi ancora in gara. Per ogni bit, dal più significativo: calcola il livello del bus, poi elimina chi ha trasmesso 1 mentre il bus era 0.',
        'Il bus è 0 (dominante) se almeno un nodo attivo trasmette 0. Il bit k-esimo (k = 0 per il bit 10 dell\'ID) si isola con la maschera 0x400 >> k.',
        'Inizializza lost[i] = 0xFF per tutti; quando elimini il nodo i al passo k scrivi lost[i] = k. Alla fine il vincitore è l\'unico bit rimasto nella maschera degli attivi.',
      ],
      explain: 'Il risultato coincide con «vince l\'ID più basso», ma il modello bit per bit dice anche quanto presto ogni nodo libera il bus. In un controller reale questo avviene in hardware a ogni bit, e il nodo che perde diventa subito ricevitore del messaggio che ha vinto: nessun bit di banda è sprecato.',
    },
  ],
  next: 'n04 passa alle reti Ethernet industriali; r02 usa la durata dei frame per verificare le scadenze dei messaggi periodici; x01 tratta la perdita di comunicazione (heartbeat, timeout) come guasto da gestire.',
});

/* ─────────── n04: TCP/IP, Modbus TCP, Ethernet industriale, OPC UA ─────────── */
const mbap = (tid, unit, pdu) => [tid >> 8, tid & 0xFF, 0, 0, (pdu.length + 1) >> 8, (pdu.length + 1) & 0xFF, unit, ...pdu];
// Server Modbus TCP di riferimento su un flusso di byte (nessun confine di messaggio, come TCP)
function tcpServer(stream, regs) {
  const out = []; let i = 0;
  while (i + 7 <= stream.length) {
    const h = stream.slice(i, i + 7), len = (h[4] << 8) | h[5];
    if (len < 2 || len > 33) { i += 7; continue; }
    if (i + 6 + len > stream.length) break;
    const p = stream.slice(i + 7, i + 6 + len); i += 6 + len;
    if (h[2] || h[3]) continue;
    const r = mbPdu(p, regs);
    if (r) out.push(...mbap((h[0] << 8) | h[1], h[6], r));
  }
  return out;
}
const sc04 = (name, chunks) => ({
  name, ms: chunksMs(chunks, 10, 45), setup: m => { m.marks = sendChunks(m, chunks); },
  check: m => {
    const want = tcpServer(chunks.flatMap(c => c.bytes), REG0.slice()), got = sentBytes(m);
    const bad = want.findIndex((v, i) => got[i] !== v);
    const ok = bad < 0 && got.length === want.length;
    return [[ok, 'Risposte Modbus TCP (MBAP + PDU) confrontate con il server di riferimento',
      ok ? hex(got) : `primo byte diverso in posizione ${bad < 0 ? want.length : bad}: atteso ${hex(want)}, ricevuto ${hex(got)}`]];
  },
});

ESE.layer({
  id: 'n04', domain: 8, title: 'TCP/IP, Modbus TCP, Ethernet industriale e OPC UA', en: 'TCP/IP, Modbus TCP, Industrial Ethernet and OPC UA',
  requires: ['n02'],
  objectives: [
    'Descrivere la pila TCP/IP e l\'incapsulamento: Ethernet, IP, TCP, applicazione.',
    'Costruire e interpretare l\'intestazione MBAP di Modbus TCP.',
    'Trattare TCP come un flusso di byte senza confini di messaggio: ricostruire le ADU dalla lunghezza.',
    'Distinguere a grandi linee Modbus TCP, EtherCAT, PROFINET e OPC UA e il loro ruolo nella fabbrica.',
  ],
  observe: {
    text: 'Il programma costruisce in memoria una ADU Modbus TCP (intestazione MBAP di 7 byte + PDU di lettura) e la scrive in GPIOR0 byte per byte. Confronta con lo schema: transaction id, protocol id 0, lunghezza = byte che seguono il campo lunghezza (unit id + PDU), unit id, PDU. Non c\'è CRC: l\'integrità la garantiscono TCP ed Ethernet.',
    program: `#include <avr/io.h>
#include <stdint.h>

uint8_t adu[12];

int main(void) {
    const uint8_t pdu[5] = { 0x03, 0x00, 0x10, 0x00, 0x02 };   // leggi 2 registri da 0x0010
    uint16_t tid = 0x002A;
    uint8_t i;
    adu[0] = tid >> 8;  adu[1] = tid & 0xFF;     // transaction identifier
    adu[2] = 0;         adu[3] = 0;              // protocol identifier: 0 = Modbus
    adu[4] = 0;         adu[5] = 1 + 5;          // length: unit id + PDU
    adu[6] = 0x01;                               // unit identifier
    for (i = 0; i < 5; i++) adu[7 + i] = pdu[i];
    for (i = 0; i < 12; i++) GPIOR0 = adu[i];
    while (1) { }
}`,
  },
  theory: `## La pila TCP/IP
Le reti di fabbrica moderne usano Ethernet e, sopra, la pila TCP/IP. Ogni livello aggiunge la sua intestazione al dato del livello superiore (**incapsulamento**):

- **Ethernet** (IEEE 802.3): indirizzi MAC di 6 byte, tipo del contenuto, payload da 46 a 1500 byte, controllo FCS (un CRC a 32 bit). Il frame minimo è di 64 byte, FCS compresa. Oggi è quasi sempre commutata (switch) e full duplex: niente collisioni.
- **IP**: indirizzi di rete e instradamento fra reti diverse.
- **TCP**: connessione affidabile e ordinata, con ritrasmissioni e controllo di flusso, identificata da porte. TCP consegna un **flusso di byte** (byte stream): non conserva i confini dei messaggi. Due richieste possono arrivare nello stesso segmento, una richiesta può arrivare divisa in due.
- **UDP**: datagrammi senza connessione né ritrasmissione; più leggero, usato per scoperta dei dispositivi e alcuni protocolli ciclici.

## Modbus TCP
Modbus TCP prende la stessa **PDU** di Modbus RTU (codice funzione + dati) e la precede con l'intestazione **MBAP** (Modbus Application Protocol header) di 7 byte, tutti i campi big-endian:

\`\`\`
transaction id (2) | protocol id (2) = 0 | length (2) | unit id (1) | PDU
\`\`\`

- **transaction id**: scelto dal client, il server lo ricopia nella risposta; serve ad abbinare risposte e richieste quando ce ne sono più in volo.
- **protocol id**: 0 per Modbus.
- **length**: numero di byte che seguono, cioè unit id + PDU.
- **unit id**: identifica uno slave dietro un gateway verso una linea seriale; un dispositivo nativo TCP di solito lo ignora o usa 0xFF.

Non ci sono CRC né silenzi: l'integrità è garantita da TCP ed Ethernet, e i confini delle ADU si ricostruiscono **solo dal campo length**. Il server ascolta sulla porta TCP **502**. Un gateway Modbus TCP ↔ RTU toglie l'MBAP, aggiunge indirizzo e CRC, e viceversa.

## Ethernet industriale
Ethernet standard non garantisce tempi di consegna: per il controllo del movimento sono nati protocolli che ne cambiano il comportamento.

- **EtherCAT** (ETG, IEC 61158): un solo frame Ethernet parte dal master e attraversa tutti gli slave in fila; ognuno legge e scrive i propri dati «al volo» mentre il frame passa, in hardware (ESC, EtherCAT Slave Controller), e il frame torna indietro al master. Cicli molto brevi e sincronizzazione con i distributed clock.
- **PROFINET** (PI, IEC 61158/61784): Ethernet con classi di comunicazione: dati ciclici in tempo reale (RT) trasportati direttamente su Ethernet, senza IP; la variante IRT riserva slot temporali negli switch per il controllo del movimento. Configurazione e diagnostica viaggiano su UDP/IP.
- **EtherNet/IP** (ODVA) porta il protocollo CIP su TCP e UDP.

Questi protocolli richiedono hardware dedicato (controller, switch con supporto specifico) e stack certificati: non si implementano «a mano» su un microcontrollore da 8 bit.

## OPC UA
**OPC UA** (IEC 62541) non è un bus di campo ma un'architettura di interoperabilità: un server espone un **modello informativo** (nodi, variabili, metodi, tipi) navigabile dai client, con sicurezza integrata (certificati, firma e cifratura dei messaggi). Il trasporto binario nativo usa TCP, porta registrata 4840; esiste anche il modello publish/subscribe. Tipicamente sta fra macchine, SCADA, MES e cloud, mentre Modbus, PROFINET o EtherCAT restano verso sensori e attuatori.

> Nell'esercizio finale la seriale dell'emulatore fa le veci di una connessione TCP già aperta: trasporta un flusso di byte, senza confini e senza perdite. La pila TCP/IP vera, gli indirizzi IP e Ethernet non sono emulati.`,
  schematic: `
  Incapsulamento di una richiesta Modbus TCP:
  ┌──────────┬────────┬─────────┬──────────────────────────────────┬─────┐
  │ Ethernet │   IP   │   TCP   │ MBAP (7)                │  PDU   │ FCS │
  │ MAC, tipo│ indir. │ porta   │ TID │ PID=0 │ LEN │ UID │ FN dati│ CRC │
  └──────────┴────────┴─────────┴──────────────────────────────────┴─────┘
                                 └── stessa PDU di Modbus RTU ───────┘
  Piramide:  ERP/MES ── OPC UA ── SCADA/HMI ── PLC ── EtherCAT/PROFINET/Modbus ── I/O, azionamenti`,
  datasheet: [
    { doc: 'Modbus Organization, «MODBUS Messaging on TCP/IP Implementation Guide» V1.0b', ref: 'paragrafo «MODBUS On TCP/IP Application Data Unit» (MBAP Header description)', what: 'campi dell\'intestazione MBAP, porta 502' },
    { doc: 'IEEE 802.3', ref: 'formato del frame MAC', what: 'payload 46–1500 byte, frame minimo 64 byte, FCS a 32 bit' },
    { doc: 'IEC 62541 (OPC Unified Architecture), parte 6 «Mappings»', ref: 'trasporto OPC UA TCP', what: 'protocollo binario su TCP e porta registrata 4840' },
  ],
  terms: { 'incapsulamento': 'encapsulation', 'flusso di byte': 'byte stream', 'intestazione': 'header', 'identificativo di transazione': 'transaction identifier', 'unità dati di protocollo': 'protocol data unit (PDU)', 'unità dati applicativa': 'application data unit (ADU)', 'passerella': 'gateway', 'modello informativo': 'information model' },
  exercises: [
    {
      id: 'n04-predict', type: 'PREDICT', title: 'Costruire un\'intestazione MBAP',
      text: 'Il client chiede allo unit 0x01, con transaction id 0x002A, la lettura di 2 holding register a partire da 0x0010 (PDU: 03 00 10 00 02). Costruisci l\'ADU Modbus TCP e confrontala con il frame RTU equivalente.',
      ask: [
        { label: 'Valore del campo length dell\'MBAP', value: () => { const a = mbap(0x2A, 1, rd(0x10, 2)); return (a[4] << 8) | a[5]; } },
        { label: 'Lunghezza totale dell\'ADU TCP (byte)', value: () => mbap(0x2A, 1, rd(0x10, 2)).length },
        { label: 'Secondo byte dell\'ADU (esadecimale)', value: () => mbap(0x2A, 1, rd(0x10, 2))[1] },
        { label: 'Lunghezza del frame Modbus RTU con la stessa PDU (byte)', value: () => rtu(1, rd(0x10, 2)).length },
        { label: 'Lunghezza dell\'ADU TCP della risposta corretta (byte)', value: () => mbap(0x2A, 1, [3, 4, 0, 0, 0, 0]).length },
      ],
      hints: [
        'L\'MBAP è lungo 7 byte; il campo length conta i byte che lo seguono, a partire dallo unit id compreso.',
        'Tutti i campi sono big-endian: il transaction id 0x002A si scrive 00 2A. Il frame RTU è indirizzo + PDU + 2 byte di CRC.',
        'length = 1 + 5 = 6; ADU = 7 + 5 = 12 byte; RTU = 1 + 5 + 2 = 8 byte. La risposta ha PDU 03 04 + 4 byte di dati.',
      ],
      explain: 'L\'ADU TCP è più lunga di quella RTU, ma i bit su una rete a 100 Mbit/s costano pochissimo: il collo di bottiglia diventa il tempo di elaborazione dei dispositivi, non la linea. Il transaction id permette al client di avere più richieste in volo sulla stessa connessione.',
    },
    {
      id: 'n04-datasheet', type: 'DATASHEET', title: 'Porte e dimensioni da ricordare',
      text: 'Ricava dalle specifiche citate nei riferimenti i valori richiesti.',
      ask: [
        { label: 'Porta TCP del server Modbus TCP', value: () => 502 },
        { label: 'Porta registrata del trasporto binario OPC UA TCP', value: () => 4840 },
        { label: 'Payload massimo di un frame Ethernet standard (byte)', value: () => 1500 },
        { label: 'Dimensione minima di un frame Ethernet, FCS compresa (byte)', value: () => 64 },
      ],
      hints: [
        'La porta Modbus è nella Implementation Guide di Modbus TCP; quella di OPC UA nella parte 6 della IEC 62541 (ed è registrata presso IANA).',
        'Il payload Ethernet va da 46 a 1500 byte; 46 byte di payload + 14 di intestazione + 4 di FCS danno il frame minimo.',
      ],
      explain: 'Una richiesta Modbus TCP da 12 byte viaggia comunque in un frame da 64 byte: per i dati piccoli e frequenti l\'efficienza di Ethernet è bassa. È una delle ragioni per cui EtherCAT mette i dati di tutti gli slave in un unico frame.',
    },
    {
      id: 'n04-final', type: 'WRITE', title: 'Un server Modbus TCP su un flusso di byte', final: true,
      text: `La seriale (9600 baud, 8N1) fa le veci di una connessione TCP già aperta. Scrivi il server: legge l'MBAP (7 byte), poi length − 1 byte di PDU, e risponde con MBAP (stesso transaction id e unit id, protocol id 0, length corretto) + PDU di risposta. Le funzioni 03 e 06 e le eccezioni sono quelle di n02 e la funzione pdu() è già scritta.
- Se protocol id ≠ 0, l'ADU va letta tutta e scartata senza risposta.
- Se length < 2 o > 33, scarta i 7 byte dell'intestazione e riprendi.
- Niente timeout: in TCP una richiesta può arrivare divisa in più segmenti, e due richieste possono arrivare attaccate.`,
      starter: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

#define NREG 8
uint16_t regs[NREG] = { 100, 200, 300, 400, 500, 600, 700, 800 };

volatile uint8_t rb[64];
volatile uint8_t rb_head;
uint8_t rb_tail;
uint8_t adu[40];
uint8_t resp[48];

ISR(USART_RX_vect) { rb[rb_head & 63] = UDR0; rb_head++; }

uint8_t getc0(void) {                 // attende il prossimo byte del flusso
    uint8_t b;
    while (rb_tail == rb_head) { }
    b = rb[rb_tail & 63];
    rb_tail++;
    return b;
}

void putc0(uint8_t c) {
    while (!(UCSR0A & (1 << UDRE0))) { }
    UDR0 = c;
}

// Elabora la PDU q (n byte) e scrive la PDU di risposta in r; restituisce la sua lunghezza (0 = nessuna risposta)
uint8_t pdu(const uint8_t *q, uint8_t n, uint8_t *r) {
    uint16_t a, v;
    uint8_t i;
    if (q[0] != 3 && q[0] != 6) { r[0] = q[0] | 0x80; r[1] = 1; return 2; }
    if (n != 5) return 0;
    a = ((uint16_t)q[1] << 8) | q[2];
    v = ((uint16_t)q[3] << 8) | q[4];
    if (q[0] == 3) {
        if (v < 1 || v > 125) { r[0] = 0x83; r[1] = 3; return 2; }
        if (a >= NREG || v > NREG - a) { r[0] = 0x83; r[1] = 2; return 2; }
        r[0] = 3; r[1] = v * 2;
        for (i = 0; i < v; i++) { r[2 + 2 * i] = regs[a + i] >> 8; r[3 + 2 * i] = regs[a + i] & 0xFF; }
        return 2 + 2 * v;
    }
    if (a >= NREG) { r[0] = 0x86; r[1] = 2; return 2; }
    regs[a] = v;
    for (i = 0; i < 5; i++) r[i] = q[i];
    return 5;
}

int main(void) {
    uint8_t i, n;
    UBRR0 = 103;
    UCSR0B = (1 << RXEN0) | (1 << TXEN0) | (1 << RXCIE0);
    UCSR0C = (1 << UCSZ01) | (1 << UCSZ00);
    sei();
    while (1) {
        for (i = 0; i < 12; i++) adu[i] = getc0();      // TODO: usare il campo length dell'MBAP
        n = pdu(adu + 7, 5, resp);
        for (i = 0; i < n; i++) putc0(resp[i]);         // TODO: manca l'intestazione MBAP
    }
}`,
      solution: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

#define NREG 8
uint16_t regs[NREG] = { 100, 200, 300, 400, 500, 600, 700, 800 };

volatile uint8_t rb[64];
volatile uint8_t rb_head;
uint8_t rb_tail;
uint8_t adu[40];
uint8_t resp[48];

ISR(USART_RX_vect) { rb[rb_head & 63] = UDR0; rb_head++; }

uint8_t getc0(void) {
    uint8_t b;
    while (rb_tail == rb_head) { }
    b = rb[rb_tail & 63];
    rb_tail++;
    return b;
}

void putc0(uint8_t c) {
    while (!(UCSR0A & (1 << UDRE0))) { }
    UDR0 = c;
}

uint8_t pdu(const uint8_t *q, uint8_t n, uint8_t *r) {
    uint16_t a, v;
    uint8_t i;
    if (q[0] != 3 && q[0] != 6) { r[0] = q[0] | 0x80; r[1] = 1; return 2; }
    if (n != 5) return 0;
    a = ((uint16_t)q[1] << 8) | q[2];
    v = ((uint16_t)q[3] << 8) | q[4];
    if (q[0] == 3) {
        if (v < 1 || v > 125) { r[0] = 0x83; r[1] = 3; return 2; }
        if (a >= NREG || v > NREG - a) { r[0] = 0x83; r[1] = 2; return 2; }
        r[0] = 3; r[1] = v * 2;
        for (i = 0; i < v; i++) { r[2 + 2 * i] = regs[a + i] >> 8; r[3 + 2 * i] = regs[a + i] & 0xFF; }
        return 2 + 2 * v;
    }
    if (a >= NREG) { r[0] = 0x86; r[1] = 2; return 2; }
    regs[a] = v;
    for (i = 0; i < 5; i++) r[i] = q[i];
    return 5;
}

int main(void) {
    uint8_t i, n;
    uint16_t len;
    UBRR0 = 103;
    UCSR0B = (1 << RXEN0) | (1 << TXEN0) | (1 << RXCIE0);
    UCSR0C = (1 << UCSZ01) | (1 << UCSZ00);
    sei();
    while (1) {
        for (i = 0; i < 7; i++) adu[i] = getc0();          // intestazione MBAP
        len = ((uint16_t)adu[4] << 8) | adu[5];
        if (len < 2 || len > 33) continue;                 // lunghezza impossibile: scarta l'intestazione
        for (i = 0; i < len - 1; i++) adu[7 + i] = getc0(); // PDU: il confine lo decide length
        if (adu[2] != 0 || adu[3] != 0) continue;          // non è Modbus: nessuna risposta
        n = pdu(adu + 7, len - 1, resp);
        if (n == 0) continue;
        putc0(adu[0]); putc0(adu[1]);                      // transaction id ricopiato
        putc0(0); putc0(0);                                // protocol id
        putc0(0); putc0(n + 1);                            // length = unit id + PDU
        putc0(adu[6]);                                     // unit id ricopiato
        for (i = 0; i < n; i++) putc0(resp[i]);
    }
}`,
      scenarios: [
        sc04('Una richiesta per volta', [
          { bytes: mbap(0x0001, 0x01, rd(0, 4)), gap: 40 },
          { bytes: mbap(0x0002, 0x01, wr(5, 0x0102)), gap: 40 },
          { bytes: mbap(0x1234, 0xFF, rd(4, 4)), gap: 40 },
        ]),
        sc04('Segmenti divisi e ADU attaccate', [
          { bytes: mbap(0x00A1, 0x07, rd(2, 3)).slice(0, 3), gap: 25 },
          { bytes: mbap(0x00A1, 0x07, rd(2, 3)).slice(3, 9), gap: 25 },
          { bytes: mbap(0x00A1, 0x07, rd(2, 3)).slice(9), gap: 40 },
          { bytes: [...mbap(0x00A2, 0x07, wr(0, 0xFFFF)), ...mbap(0x00A3, 0x07, rd(0, 2))], gap: 50 },
        ]),
        sc04('Protocollo estraneo ed eccezioni', [
          { bytes: (a => { a[3] = 1; return a; })(mbap(0x0010, 1, rd(0, 1))), gap: 20 },
          { bytes: mbap(0x0011, 1, [0x10, 0, 0, 0, 1, 2, 0, 9]), gap: 30 },
          { bytes: mbap(0x0012, 1, rd(3, 9)), gap: 30 },
          { bytes: mbap(0x0013, 1, rd(7, 1)), gap: 30 },
        ]),
      ],
      hints: [
        'Leggi sempre 7 byte, ricava length dai byte 4 e 5 (big-endian), poi leggi esattamente length − 1 byte di PDU: è l\'unico modo di trovare il confine in un flusso TCP.',
        'Scarta l\'ADU se protocol id (byte 2 e 3) non è zero, ma solo dopo averla letta tutta, altrimenti perdi il sincronismo con la richiesta successiva.',
        'Risposta: transaction id e unit id ricopiati dalla richiesta, protocol id 00 00, length = 1 + lunghezza della PDU di risposta (byte alto 0), poi la PDU calcolata da pdu().',
      ],
      explain: 'Hai riusato la stessa PDU di Modbus RTU cambiando solo il framing: dal silenzio e dal CRC si passa al campo length. Su un vero stack TCP, read() può restituire mezza ADU o due ADU insieme: un server che presuppone «un read() = una richiesta» funziona in laboratorio e si rompe in rete. Lo hai visto nello scenario con i segmenti divisi.',
    },
  ],
  next: 'i02 usa Modbus TCP e OPC UA per collegare macchine, HMI e SCADA; x03 introduce la sicurezza delle reti industriali (IEC 62443), che Modbus da solo non offre.',
});
})(typeof globalThis !== 'undefined' ? globalThis : this);
