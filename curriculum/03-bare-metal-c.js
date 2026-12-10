// Dominio 3 — C bare-metal (strati c01–c05).
// I primi due strati non usano ancora i GPIO: i programmi scrivono i risultati nel registro libero GPIOR0
// (l'emulatore li registra in m.debugOut) e ricevono un «seme» diverso per ogni scenario in GPIOR1,
// scritto dal banco di prova prima dell'avvio. Così un risultato scritto a mano non può passare.
'use strict';
(function (G) {
const ESE = G.ESE;

const regAddr = name => ESE.ATMEGA328P.regs.find(r => r.name === name).addr;
// Il banco di prova scrive il seme in GPIOR1 prima che il programma parta (il reset non lo tocca più)
const seed = v => m => { m.cpu.data[regAddr('GPIOR1')] = v; };
// Confronta i byte scritti in GPIOR0 dallo studente con quelli della soluzione di riferimento
function sameOut(m, ref, what) {
  const a = m.debugOut, b = ref.debugOut;
  let i = 0; while (i < b.length && a[i] === b[i]) i++;
  const ok = a.length === b.length && i === b.length && b.length > 0;
  const got = ok ? `${b.length} valori corretti`
    : i < b.length ? `valore n. ${i + 1}: ${a[i] === undefined ? 'mancante' : a[i]}, atteso ${b[i]}` : `${a.length} valori invece di ${b.length}`;
  return [ok, what, got];
}
const hex2 = v => '0x' + (v & 0xFF).toString(16).toUpperCase().padStart(2, '0');

// ───────────────────────────── c01 ─────────────────────────────
const C01_HARNESS = `
// ---- banco di prova: non modificare ----
void out8(uint8_t v) { GPIOR0 = v; }

int main(void) {
    uint8_t seme = GPIOR1;          // scritto dal banco di prova prima dell'avvio
    uint16_t i;
    for (i = 0; i < 256; i++) {
        uint8_t a = (uint8_t)i;
        uint8_t b = (uint8_t)(seme * 37u + i * 13u);
        out8(somma_sat(a, b));
        out8((uint8_t)somma_sat_s((int8_t)a, (int8_t)b));
    }
    out8(somma_sat(255, 255));
    out8((uint8_t)somma_sat_s(-128, -128));
    while (1) { }
}`;

const C01_MEDIA_HARNESS = `
// ---- banco di prova: non modificare ----
void out8(uint8_t v) { GPIOR0 = v; }
void out16(int16_t v) { uint16_t u = (uint16_t)v; out8((uint8_t)(u % 256)); out8((uint8_t)(u / 256)); }

int main(void) {
    uint16_t x = GPIOR1;            // seme scritto dal banco di prova
    uint16_t i;
    for (i = 0; i < 300; i++) {
        x = x * 25173u + 13849u;    // generatore pseudo-casuale lineare congruenziale
        campioni[i] = (int16_t)x;
    }
    out16(media(1));
    out16(media(10));
    out16(media(255));
    out16(media(256));
    out16(media(300));
    for (i = 0; i < 300; i++) campioni[i] = 32000 + (int16_t)(i % 7);
    out16(media(300));
    for (i = 0; i < 300; i++) campioni[i] = -32000 - (int16_t)(i % 5);
    out16(media(300));
    while (1) { }
}`;

ESE.layer({
  id: 'c01', domain: 3, title: 'Tipi a dimensione fissa, interi, overflow, promozioni', en: 'Fixed-width types, integers, overflow, promotions',
  requires: ['m02'],
  objectives: [
    'Scegliere il tipo intero giusto (uint8_t, int16_t, uint32_t...) sapendo quanti bit occupa sull\'AVR e quale intervallo rappresenta.',
    'Prevedere il risultato di un\'operazione che va in overflow, distinguendo l\'aritmetica modulare degli unsigned dal comportamento indefinito dei signed.',
    'Applicare le promozioni intere e le conversioni aritmetiche usuali, e riconoscere il confronto fra signed e unsigned che dà un risultato sorprendente.',
    'Scrivere aritmetica a saturazione e accumulatori di dimensione adeguata per somme e medie.',
  ],
  observe: {
    text: 'Esegui il programma e apri l\'uscita di debug (i byte scritti in GPIOR0). Il contatore a 8 bit dopo 255 torna a 0; la somma 200 + 100 in un uint8_t vale 44, ma la stessa somma in un int16_t vale 300. Guarda anche la vista «Assembly»: la somma a 8 bit è una sola istruzione add, quella a 16 bit sono due (add e adc).',
    program: `#include <avr/io.h>
#include <stdint.h>

int main(void) {
    uint8_t a = 200, b = 100;
    uint8_t s8 = a + b;           // il risultato è troncato a 8 bit
    int16_t s16 = a + b;          // a e b promossi a int: 300
    GPIOR0 = s8;                  // 44
    GPIOR0 = (uint8_t)(s16 / 256);  // byte alto di 300 = 1
    GPIOR0 = (uint8_t)(s16 % 256);  // byte basso di 300 = 44

    uint8_t n = 250;
    uint8_t k;
    for (k = 0; k < 10; k++) {
        GPIOR0 = n;               // 250, 251, ..., 255, 0, 1, 2, 3
        n++;
    }
    while (1) { }
}`,
  },
  theory: `## Quanto è grande un int?
Lo standard C fissa solo dimensioni **minime**: \`int\` almeno 16 bit, \`long\` almeno 32. Sull'AVR con avr-gcc (e con ese-cc, che ne copia le dimensioni) \`char\` è 8 bit **con segno**, \`int\` 16, \`long\` 32, i puntatori 16. Sullo stesso codice compilato per un Cortex-M, \`int\` è 32 bit. Un programma che dà per scontata la dimensione di \`int\` cambia comportamento cambiando microcontrollore.

Per questo il firmware usa i tipi a dimensione fissa di \`<stdint.h>\` (C99):

- \`uint8_t\` 0 … 255, \`int8_t\` −128 … 127
- \`uint16_t\` 0 … 65 535, \`int16_t\` −32 768 … 32 767
- \`uint32_t\` 0 … 4 294 967 295, \`int32_t\` −2 147 483 648 … 2 147 483 647

Sull'AVR, CPU a 8 bit, il tipo conta anche per il **costo**: una somma a 8 bit è un'istruzione \`add\` (1 ciclo), a 16 bit \`add\` + \`adc\`, a 32 bit quattro istruzioni, e una moltiplicazione a 32 bit è una subroutine. Si usa il tipo più piccolo che contiene **con certezza** tutti i valori possibili, compresi i risultati intermedi.

## Overflow: unsigned e signed sono diversi
Per i tipi **unsigned** lo standard definisce l'aritmetica **modulare**: il risultato è ridotto modulo 2^N. \`uint8_t n = 255; n++;\` dà 0, sempre, su ogni compilatore. È ciò che serve per contatori che girano (timer, indici di buffer circolari).

Per i tipi **signed** l'overflow di un'operazione aritmetica è **comportamento indefinito** (undefined behavior): il compilatore può assumere che non avvenga e ottimizzare di conseguenza. Sull'hardware la somma «gira» (complemento a due, flag V di SREG visto in m02), ma non ci si può contare. Diverso è il caso della **conversione** di un valore fuori intervallo in un tipo signed più piccolo (\`int8_t c = 128;\`): è definita dall'implementazione, e avr-gcc tronca in complemento a due (−128).

## Promozioni intere
Prima di quasi ogni operazione, gli operandi più piccoli di \`int\` (\`char\`, \`int8_t\`, \`uint8_t\`, \`int16_t\` dove int è 16 bit...) sono **promossi a int**. Quindi:

\`\`\`
uint8_t a = 200, b = 100;
uint8_t s = a + b;     // 300 calcolato in int, poi troncato: 44
int16_t t = a + b;     // 300
if (a + b > 255) ...   // vero: il confronto è fatto in int
\`\`\`

Dopo le promozioni si applicano le **conversioni aritmetiche usuali**: se un operando è unsigned e l'altro signed dello stesso rango, il signed viene convertito in unsigned. Con int a 16 bit:

\`\`\`
int16_t  m = -1;
uint16_t u = 1;
m < u                  // falso! -1 diventa 65535
\`\`\`

Su un Cortex-M, con int a 32 bit, \`uint16_t\` sarebbe promosso a int e il confronto darebbe vero: ancora un motivo per non mescolare signed e unsigned.

## Divisione intera
In C99 la divisione fra interi tronca verso zero: \`-7 / 2\` vale −3 e \`-7 % 2\` vale −1 (vale sempre \`(a/b)*b + a%b == a\`). Dividere per zero è comportamento indefinito; l'AVR non ha un'istruzione di divisione, quindi \`/\` e \`%\` chiamano una routine di libreria lunga decine o centinaia di cicli.

## Saturazione
Nel controllo (PWM, uscite di un regolatore) un overflow che fa passare un valore da 255 a 0 è pericoloso: un motore al massimo si ferma di colpo. L'**aritmetica a saturazione** si ferma al limite: si calcola in un tipo più grande, poi si confronta con i limiti.

> Nota sulla simulazione: l'emulatore esegue il codice macchina vero, quindi i troncamenti e i riporti sono esattamente quelli del chip. ese-cc però non sfrutta il comportamento indefinito per ottimizzare: un programma con overflow signed che «funziona» qui può comportarsi diversamente con avr-gcc -Os. Il banco segnala il problema solo quando i risultati sono sbagliati.`,
  schematic: `
  Registro r24 dopo  add r24, r25  (200 + 100)

     200 = 1100 1000
   + 100 = 0110 0100
   ─────────────────
     300 = 1 0010 1100
           │ └──┬────┘
           │    └─ r24 = 0010 1100 = 44   (uint8_t)
           └────── flag C di SREG = 1     (riporto perso)

  Con int16_t: r25:r24 = 0000 0001 0010 1100 = 300 (add + adc)`,
  datasheet: [
    { doc: 'ISO/IEC 9899:1999 (C99)', ref: 'paragrafi «Integer promotions», «Usual arithmetic conversions», «Multiplicative operators»', what: 'regole di promozione, conversione e divisione intera' },
    { doc: 'AVR Instruction Set Manual', ref: 'istruzioni ADD, ADC e flag C, V di SREG', what: 'come la CPU somma a 8 bit e propaga il riporto' },
    { doc: 'avr-libc reference manual', ref: 'modulo «<stdint.h>: Standard Integer Types»', what: 'definizione di uint8_t, int16_t, uint32_t sull\'AVR' },
  ],
  terms: { 'tipo a dimensione fissa': 'fixed-width integer type', 'traboccamento': 'overflow', 'promozione intera': 'integer promotion', 'conversioni aritmetiche usuali': 'usual arithmetic conversions', 'comportamento indefinito': 'undefined behavior', 'aritmetica a saturazione': 'saturating arithmetic', 'accumulatore': 'accumulator' },
  exercises: [
    {
      id: 'c01-predict', type: 'PREDICT', title: 'Che cosa contengono le variabili?',
      text: 'Leggi il programma e prevedi il valore finale di ogni variabile globale (in decimale, con il segno se serve). Poi eseguilo e controlla nella vista «Variabili».',
      program: `#include <avr/io.h>
#include <stdint.h>

uint8_t  s;
int16_t  t;
int8_t   c = 127;
uint16_t u = 65535;
uint8_t  confronto;
int16_t  q, r;
uint16_t prodotto;

int main(void) {
    uint8_t a = 200, b = 100;
    int16_t meno_uno = -1;
    uint16_t uno = 1;
    s = a + b;
    t = a + b;
    c = c + 1;
    u = u + 1;
    confronto = meno_uno < uno;
    q = -7 / 2;
    r = -7 % 2;
    prodotto = 300u * 300u;
    while (1) { }
}`,
      ms: 1,
      ask: [
        { label: 's = a + b (uint8_t)', value: (m, P) => P.variable(m, 's') },
        { label: 't = a + b (int16_t)', value: (m, P) => P.variable(m, 't') },
        { label: 'c dopo c = c + 1 (int8_t, partiva da 127)', value: (m, P) => P.variable(m, 'c') },
        { label: 'u dopo u = u + 1 (uint16_t, partiva da 65535)', value: (m, P) => P.variable(m, 'u') },
        { label: 'confronto = (-1 < 1u) con int a 16 bit', value: (m, P) => P.variable(m, 'confronto') },
        { label: 'q = -7 / 2', value: (m, P) => P.variable(m, 'q') },
        { label: 'r = -7 % 2', value: (m, P) => P.variable(m, 'r') },
        { label: 'prodotto = 300u * 300u (uint16_t)', value: (m, P) => P.variable(m, 'prodotto') },
      ],
      hints: [
        'Prima di ogni operazione chiediti: in quale tipo viene calcolata? Poi: in quale tipo viene memorizzata?',
        'a + b è calcolato in int (300) e poi convertito nel tipo della variabile; un unsigned si riduce modulo 2^N; nel confronto -1 e 1u hanno lo stesso rango, quindi -1 diventa unsigned.',
        '300 mod 256 = 44; 65536 mod 65536 = 0; -1 come uint16_t è 65535; 90000 mod 65536 = 24464; la divisione tronca verso zero.',
      ],
      explain: 's = 44 (troncamento), t = 300 (promozione), c = -128 (conversione definita dall\'implementazione: avr-gcc tronca in complemento a due), u = 0 (aritmetica modulare), confronto = 0 perché -1 viene convertito in 65535, q = -3 e r = -1 (troncamento verso zero), prodotto = 24464. Con int a 32 bit, su un Cortex-M, il confronto darebbe 1: lo stesso sorgente, due risultati.',
    },
    {
      id: 'c01-write', type: 'WRITE', title: 'Somma a saturazione',
      text: 'Scrivi due funzioni: somma_sat(a, b) somma due uint8_t e restituisce 255 se il risultato non ci sta; somma_sat_s(a, b) somma due int8_t e restituisce 127 o -128 se il risultato esce dall\'intervallo. Il banco di prova in fondo al file le chiama su centinaia di coppie diverse, con un seme diverso per ogni scenario, e scrive i risultati in GPIOR0: non modificarlo.',
      starter: `#include <avr/io.h>
#include <stdint.h>

uint8_t somma_sat(uint8_t a, uint8_t b) {
    return a + b;               // va in overflow: da correggere
}

int8_t somma_sat_s(int8_t a, int8_t b) {
    return a + b;               // va in overflow: da correggere
}
` + C01_HARNESS,
      solution: `#include <avr/io.h>
#include <stdint.h>

uint8_t somma_sat(uint8_t a, uint8_t b) {
    uint16_t s = (uint16_t)a + b;
    if (s > 255) return 255;
    return (uint8_t)s;
}

int8_t somma_sat_s(int8_t a, int8_t b) {
    int16_t s = (int16_t)a + b;
    if (s > 127) return 127;
    if (s < -128) return -128;
    return (int8_t)s;
}
` + C01_HARNESS,
      require: [[/void out8\(uint8_t v\) \{ GPIOR0 = v; \}/, 'Il banco di prova in fondo al file non va modificato.']],
      scenarios: [1, 77, 200].map(s => ({
        name: `Seme ${s}: 514 somme`, ms: 30, setup: seed(s),
        check: (m, ref) => [sameOut(m, ref, 'Ogni risultato coincide con quello atteso (saturazione corretta, nessun overflow)')],
      })),
      hints: [
        'Un uint8_t non può contenere 300: il controllo va fatto prima di tornare a 8 bit.',
        'Calcola la somma in un tipo più largo (uint16_t, int16_t), poi confrontala con i limiti del tipo stretto.',
        'uint16_t s = (uint16_t)a + b; if (s > 255) return 255; return (uint8_t)s; — e per i signed controlla sia > 127 sia < -128.',
      ],
      explain: 'Il tipo più largo trasforma un overflow invisibile in un confronto esplicito. Molti DSP e i Cortex-M con estensioni DSP hanno istruzioni di somma a saturazione (QADD); sull\'AVR si scrive così, e costa pochi cicli.',
    },
    {
      id: 'c01-final', type: 'DEBUG', title: 'La media che impazzisce', final: true,
      text: 'media(n) deve restituire la media (troncata verso zero, come la divisione del C) dei primi n valori di campioni[], con n fino a 300. Con pochi campioni piccoli sembra funzionare; con 256 campioni o più il programma si blocca, e con valori grandi o negativi la media è assurda. Nel codice ci sono tre errori di tipo: trovali e correggili. Il banco di prova in fondo al file non va modificato.',
      starter: `#include <avr/io.h>
#include <stdint.h>

int16_t campioni[300];

int16_t media(uint16_t n) {
    int16_t somma = 0;
    for (uint8_t i = 0; i < n; i++) somma += campioni[i];
    return somma / n;
}
` + C01_MEDIA_HARNESS,
      solution: `#include <avr/io.h>
#include <stdint.h>

int16_t campioni[300];

int16_t media(uint16_t n) {
    int32_t somma = 0;
    for (uint16_t i = 0; i < n; i++) somma += campioni[i];
    return (int16_t)(somma / (int32_t)n);
}
` + C01_MEDIA_HARNESS,
      require: [[/void out8\(uint8_t v\) \{ GPIOR0 = v; \}/, 'Il banco di prova in fondo al file non va modificato.']],
      scenarios: [3, 150].map(s => ({
        name: `Seme ${s}: medie di 1, 10, 255, 256, 300 campioni e due casi estremi`, ms: 40, setup: seed(s),
        check: (m, ref) => [sameOut(m, ref, 'Le sette medie coincidono con quelle attese')],
      })),
      hints: [
        'Quanto può valere la somma di 300 valori int16_t? E fin dove arriva un contatore uint8_t?',
        'Errore 1: l\'accumulatore deve contenere ±32768 × 300. Errore 2: i < n con i a 8 bit è sempre vero se n ≥ 256. Errore 3: somma / n con n uint16_t converte la somma in unsigned.',
        'int32_t somma; uint16_t i; return (int16_t)(somma / (int32_t)n);',
      ],
      explain: 'Tre errori, tre regole: l\'accumulatore va dimensionato sul caso peggiore (300 × 32768 ≈ 9,8 milioni, serve int32_t); il contatore deve poter superare il limite del ciclo; un operando unsigned dello stesso rango trascina l\'altro nell\'aritmetica unsigned. Il terzo errore, con int16_t somma e uint16_t n, sparisce su un Cortex-M dove entrambi diventano int a 32 bit: per questo i bug di tipo emergono spesso solo cambiando piattaforma.',
    },
  ],
  next: 'c02 manipola i singoli bit di questi interi con maschere e spostamenti, il modo in cui il firmware parla con i registri delle periferiche.',
});

// ───────────────────────────── c02 ─────────────────────────────
const C02_BITS_HARNESS = `
// ---- banco di prova: non modificare ----
void out8(uint8_t v) { GPIOR0 = v; }

int main(void) {
    uint16_t x;
    for (x = 0; x < 256; x++) {
        out8(conta_uni((uint8_t)x));
        out8(inverti_bit((uint8_t)x));
    }
    while (1) { }
}`;
const C02_DEBUG_HARNESS = `
// ---- banco di prova: non modificare ----
void out8(uint8_t v) { GPIOR0 = v; }
static uint16_t stato;
uint8_t casuale(void) { stato = stato * 25173u + 13849u; return (uint8_t)(stato >> 8); }

int main(void) {
    stato = GPIOR1;                 // seme scritto dal banco di prova
    uint8_t k, n;
    for (k = 0; k < 24; k++) {
        uint8_t r = casuale();
        for (n = 0; n < 8; n++) {
            out8(bit_set(r, n));
            out8(bit_clear(r, n));
            out8(bit_toggle(r, n));
            out8(bit_test(r, n));
        }
    }
    while (1) { }
}`;
const C02_FIELD_HARNESS = `
// ---- banco di prova: non modificare ----
void out8(uint8_t v) { GPIOR0 = v; }
static uint16_t stato;
uint8_t casuale(void) { stato = stato * 25173u + 13849u; return (uint8_t)(stato >> 8); }

int main(void) {
    stato = GPIOR1;                 // seme scritto dal banco di prova
    uint8_t k;
    for (k = 0; k < 200; k++) {
        uint8_t reg = casuale();
        uint8_t pos = casuale() % 8;
        uint8_t larg = 1 + casuale() % (8 - pos);
        uint8_t val = casuale();
        out8(scrivi_campo(reg, pos, larg, val));
        out8(leggi_campo(reg, pos, larg));
    }
    out8(scrivi_campo(0xFF, 0, 8, 0x00));
    out8(leggi_campo(0xA5, 0, 8));
    while (1) { }
}`;

ESE.layer({
  id: 'c02', domain: 3, title: 'Operazioni bit a bit e maschere', en: 'Bitwise operations and masks',
  requires: ['c01'],
  objectives: [
    'Mettere a 1, a 0, invertire e testare un singolo bit con le maschere (1 << n) e gli operatori |, &, ^, ~.',
    'Estrarre e scrivere un campo di più bit dentro un byte senza disturbare gli altri bit.',
    'Evitare le trappole di precedenza degli operatori e di promozione di ~ e <<.',
    'Implementare conteggio dei bit (popcount) e inversione dell\'ordine dei bit.',
  ],
  observe: {
    text: 'Esegui il programma e guarda l\'uscita di debug in binario: ogni riga è lo stesso byte dopo un\'operazione. Nota come ~ applicato a un uint8_t dà un int a 16 bit (0xFFC3), e serve il cast per riportarlo a 8 bit.',
    program: `#include <avr/io.h>
#include <stdint.h>

int main(void) {
    uint8_t r = 0x3C;                   // 0011 1100
    GPIOR0 = r | (1 << 0);              // 0011 1101  set del bit 0
    GPIOR0 = r & ~(1 << 2);             // 0011 1000  clear del bit 2
    GPIOR0 = r ^ (1 << 7);              // 1011 1100  toggle del bit 7
    GPIOR0 = (r >> 2) & 0x07;           // 0000 0111  campo di 3 bit dalla posizione 2
    GPIOR0 = (r & (1 << 5)) != 0;       // 1          test del bit 5
    int16_t n = ~r;                     // promozione: ~0x003C = 0xFFC3 = -61
    GPIOR0 = (uint8_t)n;                // 0xC3
    GPIOR0 = (uint8_t)(n >> 8);         // 0xFF
    while (1) { }
}`,
  },
  theory: `## Perché i bit
Un registro di periferica è un byte in cui ogni bit (o gruppo di bit) ha un significato diverso: in TCCR1B, per esempio, tre bit scelgono il prescaler e due fanno parte della modalità del timer. Il firmware deve cambiare un campo **senza toccare gli altri**. Gli strumenti sono quattro operatori bit a bit e gli spostamenti:

- \`a | b\` OR: 1 se almeno uno è 1 — serve a **mettere a 1**
- \`a & b\` AND: 1 se entrambi sono 1 — serve a **mettere a 0** e a **testare**
- \`a ^ b\` XOR: 1 se diversi — serve a **invertire**
- \`~a\` NOT: inverte tutti i bit
- \`a << n\`, \`a >> n\`: spostamenti a sinistra e a destra

## Le quattro operazioni fondamentali
La **maschera** di un bit è \`(1 << n)\`: un 1 in posizione n, zeri altrove.

\`\`\`
r |=  (1 << n);          // set
r &= ~(1 << n);          // clear
r ^=  (1 << n);          // toggle
if (r & (1 << n)) ...    // test: diverso da 0 se il bit è 1
\`\`\`

Per un **campo** di \`larg\` bit in posizione \`pos\`:

\`\`\`
uint8_t m = ((1u << larg) - 1) << pos;     // maschera del campo
r = (r & ~m) | ((val << pos) & m);         // scrittura
v = (r >> pos) & ((1u << larg) - 1);       // lettura
\`\`\`

L'AND con la maschera dopo lo spostamento di \`val\` impedisce che un valore troppo grande sporchi i bit vicini.

## Le trappole
- **Precedenza**: \`==\` e \`!=\` legano più di \`&\`, \`^\`, \`|\`. \`if (r & 1 << 3 == 0)\` significa \`r & ((1 << 3) == 0)\`, cioè \`r & 0\`: sempre falso. Le parentesi non sono mai di troppo.
- **Promozione**: \`~\` e \`<<\` lavorano su int. \`~(uint8_t)0x3C\` vale 0xFFC3, non 0xC3: confrontarlo con 0xC3 dà falso. Con int a 16 bit, \`1 << 15\` è già il bit di segno e \`1 << 16\` è comportamento indefinito: per i bit alti di un uint32_t si scrive \`1UL << n\`.
- **Spostamento a destra di un negativo**: per i signed è definito dall'implementazione (avr-gcc replica il bit di segno). Per manipolare bit si usano tipi unsigned.
- **Numero di bit contro maschera**: \`PB5\` vale 5, non \`0x20\`. \`r |= PB5\` mette a 1 i bit 0 e 2. È l'errore visto in p01.

## Assembly
Sui registri I/O fra 0x20 e 0x3F l'AVR ha istruzioni che toccano un solo bit (\`sbi\`, \`cbi\`, \`sbis\`, \`sbic\`); sui registri generici \`ori\`, \`andi\` e \`eor\` costano un ciclo. Uno spostamento di n posizioni sull'AVR costa invece n istruzioni \`lsl\`/\`lsr\` per byte, o un ciclo se n non è costante: \`(1 << n)\` con n variabile è più caro di quanto sembra, e una tabella di 8 maschere può essere più veloce.

## Algoritmi sui bit
- **popcount** (numero di bit a 1): il metodo di Kernighan \`x &= x - 1\` cancella il bit a 1 più basso a ogni giro, quindi il ciclo gira tante volte quanti sono i bit a 1.
- **inversione dei bit**: si prende il bit basso di x e lo si spinge in fondo al risultato, otto volte. Serve, per esempio, quando una periferica trasmette LSB-first e il protocollo vuole MSB-first.

> Nota: il banco esegue il codice macchina vero, quindi precedenze e promozioni producono esattamente l'effetto che avrebbero sul chip. Le dimensioni di int sono quelle di avr-gcc (16 bit).`,
  schematic: `
  Scrivere il campo CS1[2:0] = 0b011 dentro TCCR1B lasciando invariati gli altri bit

  bit         7   6   5   4   3   2   1   0
  r        =  0   1   0   1   1   1   0   0
  m        =  0   0   0   0   0   1   1   1     ((1<<3)-1) << 0
  r & ~m   =  0   1   0   1   1   0   0   0
  val<<pos =  0   0   0   0   0   0   1   1
  risultato=  0   1   0   1   1   0   1   1`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «Register Summary»', what: 'ogni registro come elenco di bit con il loro nome: è la ragione pratica delle maschere' },
    { doc: 'AVR Instruction Set Manual', ref: 'istruzioni SBI, CBI, ORI, ANDI, EOR, LSL, LSR', what: 'come la CPU esegue le operazioni sui bit e quanto costano' },
    { doc: 'ISO/IEC 9899:1999 (C99)', ref: 'paragrafi «Bitwise shift operators» e «Bitwise AND operator»', what: 'quando uno spostamento è indefinito; precedenza degli operatori' },
  ],
  terms: { 'maschera': 'bit mask', 'spostamento': 'shift', 'campo di bit': 'bit field', 'precedenza degli operatori': 'operator precedence', 'conteggio dei bit a 1': 'population count (popcount)', 'bit meno significativo': 'least significant bit (LSB)' },
  exercises: [
    {
      id: 'c02-predict', type: 'PREDICT', title: 'Maschere a mente',
      text: 'Prevedi il valore finale delle variabili. Scrivi i risultati in esadecimale (0x..) o in decimale.',
      program: `#include <avr/io.h>
#include <stdint.h>

uint8_t a, b, c, d, e, f;
int16_t n;

int main(void) {
    uint8_t r = 0xA6;                // 1010 0110
    a = r | (1 << 3);
    b = r & ~(1 << 5);
    c = r ^ 0x0F;
    d = (r >> 4) & 0x03;
    e = (uint8_t)(r << 3);
    f = r & 1 << 2 != 0;             // attenzione alla precedenza
    n = ~r;
    while (1) { }
}`,
      ms: 1,
      ask: [
        { label: 'a = r | (1 << 3)', value: (m, P) => P.variable(m, 'a') },
        { label: 'b = r & ~(1 << 5)', value: (m, P) => P.variable(m, 'b') },
        { label: 'c = r ^ 0x0F', value: (m, P) => P.variable(m, 'c') },
        { label: 'd = (r >> 4) & 0x03', value: (m, P) => P.variable(m, 'd') },
        { label: 'e = (uint8_t)(r << 3)', value: (m, P) => P.variable(m, 'e') },
        { label: 'f = r & 1 << 2 != 0', value: (m, P) => P.variable(m, 'f') },
        { label: 'n = ~r (int16_t, in decimale)', value: (m, P) => P.variable(m, 'n') },
      ],
      hints: [
        'Scrivi r in binario e applica un\'operazione per volta.',
        'Per f: lo spostamento lega più di !=, che lega più di &. Per n: ~ lavora su r promosso a int (16 bit).',
        'f = r & ((1 << 2) != 0) = r & 1 = 0; n = ~0x00A6 = 0xFF59 = -167.',
      ],
      explain: 'a = 0xAE, b = 0x86, c = 0xA9, d = 0x02, e = 0x30 (i bit usciti a sinistra si perdono nel cast), f = 0 perché il compilatore legge r & (4 != 0) = r & 1, n = -167 perché ~ agisce su un int a 16 bit. Gli ultimi due sono gli errori di bit più frequenti nel firmware reale.',
    },
    {
      id: 'c02-write', type: 'WRITE', title: 'Contare e rovesciare i bit',
      text: 'Scrivi conta_uni(x), che restituisce quanti bit di x valgono 1 (popcount), e inverti_bit(x), che restituisce x con l\'ordine dei bit rovesciato (il bit 0 diventa il bit 7 e così via: 0x01 → 0x80, 0x0F → 0xF0). Il banco di prova le controlla su tutti i 256 valori possibili.',
      starter: `#include <avr/io.h>
#include <stdint.h>

uint8_t conta_uni(uint8_t x) {
    return 0;
}

uint8_t inverti_bit(uint8_t x) {
    return x;
}
` + C02_BITS_HARNESS,
      solution: `#include <avr/io.h>
#include <stdint.h>

uint8_t conta_uni(uint8_t x) {
    uint8_t n = 0;
    while (x) {
        x &= (uint8_t)(x - 1);     // cancella il bit a 1 più basso
        n++;
    }
    return n;
}

uint8_t inverti_bit(uint8_t x) {
    uint8_t r = 0, i;
    for (i = 0; i < 8; i++) {
        r = (uint8_t)((r << 1) | (x & 1));
        x >>= 1;
    }
    return r;
}
` + C02_BITS_HARNESS,
      require: [[/void out8\(uint8_t v\) \{ GPIOR0 = v; \}/, 'Il banco di prova in fondo al file non va modificato.']],
      scenarios: [{
        name: 'Tutti i 256 valori', ms: 40,
        check: (m, ref) => [sameOut(m, ref, 'conta_uni e inverti_bit corretti per ogni x da 0 a 255')],
      }],
      hints: [
        'Per contare puoi guardare un bit per volta (x & 1) e spostare x a destra; per rovesciare costruisci il risultato un bit per volta.',
        'Inversione: a ogni giro sposta il risultato a sinistra di 1 e mettici dentro il bit basso di x, poi sposta x a destra.',
        'r = (r << 1) | (x & 1); x >>= 1; otto volte. Per il popcount, x &= x - 1 cancella il bit a 1 più basso.',
      ],
      explain: 'Il metodo di Kernighan gira tante volte quanti sono i bit a 1. In alternativa una tabella di 16 valori (un nibble) dimezza il lavoro: è lo scambio tempo/memoria che rivedrai in c05.',
    },
    {
      id: 'c02-debug', type: 'DEBUG', title: 'Quattro funzioni, tre errori',
      text: 'Le funzioni bit_set, bit_clear, bit_toggle e bit_test(r, n) dovrebbero mettere a 1, mettere a 0, invertire e testare (risultato 0 o 1) il bit n di r. Solo una è giusta. Il banco di prova le prova su byte casuali e su ogni bit.',
      starter: `#include <avr/io.h>
#include <stdint.h>

uint8_t bit_set(uint8_t r, uint8_t n)    { return r | (1 << n); }
uint8_t bit_clear(uint8_t r, uint8_t n)  { return r & (1 << n); }
uint8_t bit_toggle(uint8_t r, uint8_t n) { return r | (1 << n); }
uint8_t bit_test(uint8_t r, uint8_t n)   { return r & 1 << n != 0; }
` + C02_DEBUG_HARNESS,
      solution: `#include <avr/io.h>
#include <stdint.h>

uint8_t bit_set(uint8_t r, uint8_t n)    { return r | (1 << n); }
uint8_t bit_clear(uint8_t r, uint8_t n)  { return r & ~(1 << n); }
uint8_t bit_toggle(uint8_t r, uint8_t n) { return r ^ (1 << n); }
uint8_t bit_test(uint8_t r, uint8_t n)   { return (r & (1 << n)) != 0; }
` + C02_DEBUG_HARNESS,
      require: [[/void out8\(uint8_t v\) \{ GPIOR0 = v; \}/, 'Il banco di prova in fondo al file non va modificato.']],
      scenarios: [9, 201].map(s => ({
        name: `Seme ${s}: 24 byte × 8 bit`, ms: 40, setup: seed(s),
        check: (m, ref) => [sameOut(m, ref, 'set, clear, toggle e test corretti per ogni byte e ogni bit')],
      })),
      hints: [
        'Prova a mano con r = 0xFF e n = 0, poi con r = 0x00: che cosa restituisce ciascuna funzione?',
        'clear deve conservare tutti i bit tranne n: serve la maschera negata. toggle usa l\'operatore che inverte. In test, != lega più di &.',
        'r & ~(1 << n); r ^ (1 << n); (r & (1 << n)) != 0.',
      ],
      explain: 'Sono i tre errori classici: AND senza negazione (cancella tutto tranne il bit voluto), OR al posto di XOR (il toggle diventa un set), precedenza di != su &. Un test sistematico su tutti i bit li trova in un attimo, un test con un solo valore spesso no.',
    },
    {
      id: 'c02-final', type: 'WRITE', title: 'Leggere e scrivere un campo di bit', final: true,
      text: 'Scrivi scrivi_campo(reg, pos, larg, val), che restituisce reg con i larg bit a partire dalla posizione pos sostituiti dai larg bit bassi di val (gli altri bit di reg restano uguali, i bit di val oltre larg vengono ignorati), e leggi_campo(reg, pos, larg), che restituisce il valore di quel campo. pos va da 0 a 7, larg da 1 a 8 - pos. È ciò che fa ogni driver quando configura il prescaler o la modalità di un timer.',
      starter: `#include <avr/io.h>
#include <stdint.h>

uint8_t scrivi_campo(uint8_t reg, uint8_t pos, uint8_t larg, uint8_t val) {
    return reg | (val << pos);
}

uint8_t leggi_campo(uint8_t reg, uint8_t pos, uint8_t larg) {
    return reg >> pos;
}
` + C02_FIELD_HARNESS,
      solution: `#include <avr/io.h>
#include <stdint.h>

static uint8_t maschera(uint8_t larg) {
    return (uint8_t)((1u << larg) - 1u);
}

uint8_t scrivi_campo(uint8_t reg, uint8_t pos, uint8_t larg, uint8_t val) {
    uint8_t m = (uint8_t)(maschera(larg) << pos);
    return (uint8_t)((reg & ~m) | ((val << pos) & m));
}

uint8_t leggi_campo(uint8_t reg, uint8_t pos, uint8_t larg) {
    return (uint8_t)((reg >> pos) & maschera(larg));
}
` + C02_FIELD_HARNESS,
      require: [[/void out8\(uint8_t v\) \{ GPIOR0 = v; \}/, 'Il banco di prova in fondo al file non va modificato.']],
      scenarios: [5, 123, 250].map(s => ({
        name: `Seme ${s}: 200 campi casuali e due casi limite`, ms: 60, setup: seed(s),
        check: (m, ref) => [sameOut(m, ref, 'Ogni campo scritto e letto correttamente, senza disturbare gli altri bit')],
      })),
      hints: [
        'Ti serve una maschera con larg bit a 1, spostata in posizione pos.',
        'Scrittura: azzera il campo con & ~maschera, poi fai OR con val spostato e mascherato. Lettura: sposta a destra e maschera.',
        'm = ((1u << larg) - 1) << pos; return (reg & ~m) | ((val << pos) & m); — attenzione a larg = 8: 1u << 8 sta comodo in un unsigned a 16 bit.',
      ],
      explain: 'Questo schema maschera-azzera-OR è la base di ogni driver: TCCR1B = scrivi_campo(TCCR1B, CS10, 3, 0b011) imposta il prescaler a 64 senza toccare WGM12. Il C ha anche i campi di bit nelle struct (bit-field), ma il loro ordine in memoria dipende dal compilatore: per i registri hardware si preferiscono le maschere esplicite.',
    },
  ],
  next: 'p01 usa queste maschere sui registri GPIO; c03 mostra che cosa sono davvero quei nomi di registro: puntatori volatile a indirizzi fissi.',
});

// ───────────────────────────── c03 ─────────────────────────────
const NO_NAMES = [/\b(DDR|PORT|PIN)[BCD]\d?\b|_BV\s*\(/, 'In questo strato i registri si raggiungono solo con il loro indirizzo: niente DDRB, PORTB, PINB né _BV.'];

ESE.layer({
  id: 'c03', domain: 3, title: 'Puntatori hardware, volatile e const', en: 'Hardware pointers, volatile and const',
  requires: ['c02', 'm05'],
  objectives: [
    'Accedere a un registro di periferica con un puntatore a indirizzo fisso, come fa <avr/io.h>.',
    'Distinguere l\'indirizzo I/O (usato da in/out/sbi/cbi) dall\'indirizzo nello spazio dati (usato da ld/st e dai puntatori C).',
    'Spiegare che cosa garantisce volatile e quando serve: registri hardware, variabili condivise con un interrupt, cicli di attesa.',
    'Usare const per proteggere dati e puntatori, leggendo la dichiarazione da destra a sinistra.',
  ],
  observe: {
    text: 'Il LED su D13 lampeggia, ma nel programma non c\'è nessun nome di registro: solo indirizzi. Apri la vista «Assembly»: la scrittura in 0x25 è diventata un\'istruzione che tocca l\'indirizzo I/O 0x05, perché sull\'AVR i registri I/O hanno due indirizzi.',
    program: `#include <stdint.h>
#include <util/delay.h>

#define REG8(indirizzo) (*(volatile uint8_t *)(indirizzo))

int main(void) {
    REG8(0x24) = 0x20;              // direzione della porta B: PB5 in uscita
    while (1) {
        REG8(0x25) ^= 0x20;         // dato della porta B: inverte PB5
        _delay_ms(200);
    }
}`,
  },
  theory: `## Un registro è un indirizzo
In m05 hai visto che le periferiche dell'ATmega328P sono **mappate in memoria** (memory-mapped I/O): i loro registri occupano gli indirizzi 0x20–0xFF dello spazio dati, prima della SRAM che parte da 0x100. Per il C un indirizzo è un intero; per usarlo come variabile bisogna convertirlo in puntatore e dereferenziarlo:

\`\`\`
#define REG8(a) (*(volatile uint8_t *)(a))
REG8(0x25) = 0x20;     // scrive nel registro dati della porta B
\`\`\`

È esattamente ciò che fa \`<avr/io.h>\`: \`PORTB\` è una macro che si espande in \`(*(volatile uint8_t *)0x25)\`. Non c'è magia: un nome comodo per un indirizzo preso dal capitolo «Register Summary» del datasheet.

## Due indirizzi per lo stesso registro
I primi 64 registri I/O hanno anche un **indirizzo I/O** (0x00–0x3F) usato dalle istruzioni brevi \`in\`, \`out\`, \`sbi\`, \`cbi\`. L'indirizzo nello spazio dati è l'indirizzo I/O **più 0x20**, perché i primi 32 byte dello spazio dati sono i registri r0–r31. Il datasheet li scrive entrambi: «0x05 (0x25) PORTB». Un puntatore C usa sempre l'indirizzo nello spazio dati: \`*(uint8_t *)0x05\` non scrive in PORTB, scrive nel **registro r5** della CPU, con effetti imprevedibili sul programma.

## volatile
Il compilatore ottimizza assumendo che la memoria cambi solo quando il programma la scrive. Per un registro hardware è falso: \`PINx\` cambia quando cambia il pin, un flag di un timer quando il timer arriva al confronto, una variabile globale quando la modifica un interrupt. \`volatile\` dice al compilatore: **ogni lettura e ogni scrittura nel sorgente deve diventare un accesso vero alla memoria, nello stesso ordine**. Senza volatile, avr-gcc -Os può:

- leggere un registro una volta sola prima di un ciclo di attesa e girare per sempre su una copia in un registro della CPU;
- eliminare scritture «inutili», come due scritture consecutive nello stesso registro che invece per l'hardware sono due comandi;
- spostare un accesso prima o dopo un altro.

volatile **non** rende un accesso atomico e non sostituisce le sezioni critiche (r03): una variabile a 16 bit volatile si legge comunque con due istruzioni.

> Nota sulla simulazione: ese-cc, il compilatore didattico del banco, non fa queste ottimizzazioni e rilegge sempre la memoria, quindi un programma senza volatile qui funziona lo stesso. Per questo gli esercizi controllano che volatile ci sia, e il compilatore avvisa quando una variabile condivisa con un interrupt non lo è. Con avr-gcc -Os, sul chip vero, lo stesso programma può bloccarsi.

## const
\`const\` promette che il programma non scriverà attraverso quel nome; il compilatore rifiuta il codice che ci prova. Si legge da destra a sinistra:

\`\`\`
const uint8_t *p;              // puntatore a dato costante: *p = 1 è vietato, p++ no
uint8_t * const p;             // puntatore costante: p++ è vietato, *p = 1 no
volatile uint8_t * const porta = (volatile uint8_t *)0x25;
                               // puntatore costante a registro volatile
\`\`\`

L'ultima forma è il modo pulito di passare una porta a un driver: l'indirizzo non cambia, il contenuto sì. Un parametro \`const uint8_t *dati\` dice a chi chiama che la funzione non modificherà il buffer.

> Sull'AVR \`const\` da solo **non** sposta un dato in Flash: le costanti globali finiscono comunque in SRAM (sezione .data), perché Flash e SRAM sono spazi di indirizzi diversi (architettura Harvard, m01). Per lasciarle in Flash serve PROGMEM (c05).

## Aritmetica dei puntatori
\`p + 1\` avanza di \`sizeof(*p)\` byte: su un \`volatile uint8_t *\` di un byte. I tre registri di una porta (PINx, DDRx, PORTx) sono consecutivi, quindi da un solo puntatore alla base si raggiungono tutti: \`base[0]\` è PINx, \`base[1]\` DDRx, \`base[2]\` PORTx.`,
  schematic: `
  Spazio dati dell'ATmega328P (indirizzi dei puntatori C)

  0x0000 ┌─────────────────────┐
         │ r0 … r31            │  registri della CPU
  0x0020 ├─────────────────────┤  ← indirizzo I/O 0x00
         │ 64 registri I/O     │  in/out/sbi/cbi usano indirizzo − 0x20
         │  0x23 PINB          │
         │  0x24 DDRB          │
         │  0x25 PORTB         │
         │  0x26..0x28 porta C │
         │  0x29..0x2B porta D │
  0x0060 ├─────────────────────┤
         │ 160 registri I/O    │  solo lds/sts/ld/st
         │ estesi              │
  0x0100 ├─────────────────────┤
         │ SRAM 2 KB           │
  0x08FF └─────────────────────┘  RAMEND`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «AVR Memories», paragrafo «SRAM Data Memory»', what: 'organizzazione dello spazio dati: registri, I/O, I/O estesi, SRAM' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «Register Summary»', what: 'indirizzi dei registri nella forma «I/O (spazio dati)», per esempio 0x05 (0x25) PORTB' },
    { doc: 'avr-libc reference manual', ref: 'modulo «<avr/sfr_defs.h>: Special function registers»', what: 'come le macro dei registri diventano puntatori volatile' },
  ],
  terms: { 'puntatore': 'pointer', 'registro mappato in memoria': 'memory-mapped register', 'dereferenziare': 'dereference', 'spazio dati': 'data space', 'qualificatore di tipo': 'type qualifier', 'attesa attiva': 'busy wait', 'aritmetica dei puntatori': 'pointer arithmetic' },
  exercises: [
    {
      id: 'c03-predict', type: 'PREDICT', title: 'Indirizzi e puntatori',
      text: 'Il programma lavora sulla porta D solo con puntatori. Prevedi i valori. Ricorda: i pin in ingresso con il bit di PORTx a 1 hanno il pull-up attivo; quelli senza pull-up e senza nulla collegato, nell\'emulatore, leggono 0.',
      program: `#include <stdint.h>

uint16_t indirizzo;
uint8_t letto, taglia;

int main(void) {
    volatile uint8_t * const base = (volatile uint8_t *)0x29;   // primo registro della porta D
    volatile uint8_t *ddr = base + 1;
    volatile uint8_t *port = base + 2;
    *ddr = 0xF0;
    *port = 0xA5;
    *(base - 1) = 0x0F;
    indirizzo = (uint16_t)port;
    letto = base[0];
    taglia = sizeof(port);
    while (1) { }
}`,
      ms: 1,
      ask: [
        { label: 'indirizzo (valore del puntatore port)', value: (m, P) => P.variable(m, 'indirizzo') },
        { label: 'letto = base[0], cioè PIND', value: (m, P) => P.variable(m, 'letto') },
        { label: 'Valore finale di PORTC (scritto con *(base - 1))', value: m => m.reg('PORTC') },
        { label: 'taglia = sizeof(port) in byte', value: (m, P) => P.variable(m, 'taglia') },
      ],
      hints: [
        'Porta D: PIND 0x29, DDRD 0x2A, PORTD 0x2B. Un puntatore a uint8_t avanza di un byte.',
        'PIND: i pin D4–D7 sono uscite e mostrano i bit alti di PORTD; D0–D3 sono ingressi, e solo quelli con PORTD a 1 hanno il pull-up. 0x28 è PORTC.',
        'indirizzo = 0x2B = 43; letto = 0xA0 (uscite) | 0x05 (pull-up su D0 e D2) = 0xA5; PORTC = 0x0F; un puntatore AVR occupa 2 byte.',
      ],
      explain: 'Da un solo puntatore alla base si raggiungono i tre registri della porta. PIND vale 0xA5: le uscite riportano il proprio valore, D0 e D2 sono tirati a 1 dai pull-up, D1 e D3 sono flottanti (sul chip vero leggerebbero valori casuali: l\'emulatore lo segnala). *(base - 1) = 0x28 è PORTC: un errore di un byte nell\'aritmetica dei puntatori tocca un\'altra periferica, senza nessun errore del compilatore.',
    },
    {
      id: 'c03-write', type: 'WRITE', title: 'Lampeggio con i soli indirizzi',
      text: 'Senza usare i nomi dei registri (DDRB, PORTB, PINB) né _BV: rendi uscite PB4 e PB5 (solo loro) e falli lampeggiare a 5 Hz in opposizione di fase (100 ms PB5 acceso e PB4 spento, poi il contrario). Gli accessi ai registri devono essere volatile.',
      starter: `#include <stdint.h>
#include <util/delay.h>

// Definisci qui i tuoi accessi ai registri della porta B

int main(void) {
    while (1) {
    }
}`,
      solution: `#include <stdint.h>
#include <util/delay.h>

#define REG8(a) (*(volatile uint8_t *)(a))
#define R_DDRB  REG8(0x24)
#define R_PORTB REG8(0x25)

int main(void) {
    R_DDRB = (1 << 5) | (1 << 4);
    R_PORTB = (R_PORTB & ~(1 << 4)) | (1 << 5);
    while (1) {
        _delay_ms(100);
        R_PORTB ^= (1 << 5) | (1 << 4);
    }
}`,
      forbid: [NO_NAMES],
      require: [[/volatile/, 'Gli accessi ai registri hardware devono passare da un puntatore volatile.']],
      scenarios: [{
        name: 'Un secondo e mezzo', ms: 1500,
        check: (m, ref, P) => {
          const s5 = P.signal(m, 'B5', 20, 1500), s4 = P.signal(m, 'B4', 20, 1500);
          const times = [50, 150, 250, 350, 450, 950, 1050];
          const opp = times.every(t => P.levelAt(m, 'B5', t) !== P.levelAt(m, 'B4', t) && P.levelAt(m, 'B4', t) !== -1);
          return [
            [(m.reg('DDRB') & 0x3F) === 0x30, 'Solo PB4 e PB5 in uscita', hex2(m.reg('DDRB'))],
            [s5.freqHz !== null && Math.abs(s5.freqHz - 5) < 0.05, 'PB5 lampeggia a 5 Hz', s5.freqHz === null ? 'nessun lampeggio' : P.fmt(s5.freqHz, 3) + ' Hz'],
            [s4.freqHz !== null && Math.abs(s4.freqHz - 5) < 0.05, 'PB4 lampeggia a 5 Hz', s4.freqHz === null ? 'nessun lampeggio' : P.fmt(s4.freqHz, 3) + ' Hz'],
            [opp, 'PB4 e PB5 sono sempre in opposizione', opp ? 'sì' : 'no'],
          ];
        },
      }],
      hints: [
        'Ti servono due indirizzi del capitolo «Register Summary»: il registro di direzione e il registro dati della porta B, nello spazio dati.',
        'DDRB è 0x24, PORTB è 0x25. Un accesso è *(volatile uint8_t *)0x25; una macro lo rende leggibile.',
        '#define REG8(a) (*(volatile uint8_t *)(a)) — poi REG8(0x24) = 0x30; parti con PB5 a 1 e PB4 a 0 e inverti entrambi con ^= 0x30 ogni 100 ms.',
      ],
      explain: 'Hai riscritto a mano ciò che fa <avr/io.h>. Guarda l\'assembly: ese-cc, vedendo un indirizzo costante nell\'intervallo I/O, usa in/out con l\'indirizzo meno 0x20. È la prova che i nomi dei registri sono solo comodità.',
    },
    {
      id: 'c03-debug', type: 'DEBUG', title: 'L\'indirizzo sbagliato',
      text: 'Un collega ha copiato gli indirizzi della porta B dalla colonna sbagliata del datasheet e ha tolto volatile «perché tanto funziona». Il LED su D13 dovrebbe lampeggiare a 2 Hz (250 ms acceso, 250 ms spento) ma resta spento. Correggi senza usare i nomi dei registri.',
      starter: `#include <stdint.h>
#include <util/delay.h>

#define LED_DDR  (*(uint8_t *)0x04)
#define LED_PORT (*(uint8_t *)0x05)

int main(void) {
    LED_DDR = 0x20;
    while (1) {
        LED_PORT = 0x20;
        _delay_ms(250);
        LED_PORT = 0x00;
        _delay_ms(250);
    }
}`,
      solution: `#include <stdint.h>
#include <util/delay.h>

#define LED_DDR  (*(volatile uint8_t *)0x24)
#define LED_PORT (*(volatile uint8_t *)0x25)

int main(void) {
    LED_DDR = 0x20;
    while (1) {
        LED_PORT = 0x20;
        _delay_ms(250);
        LED_PORT = 0x00;
        _delay_ms(250);
    }
}`,
      forbid: [NO_NAMES],
      require: [[/volatile\s+uint8_t\s*\*\s*\)\s*0x24[\s\S]*volatile\s+uint8_t\s*\*\s*\)\s*0x25|volatile\s+uint8_t\s*\*\s*\)\s*0x25[\s\S]*volatile\s+uint8_t\s*\*\s*\)\s*0x24/, 'Entrambi i registri devono essere raggiunti con un puntatore volatile al loro indirizzo nello spazio dati.']],
      scenarios: [{
        name: 'Due secondi', ms: 2050,
        check: (m, ref, P) => {
          const s = P.signal(m, 'B5', 10, 2050);
          return [
            [m.reg('DDRB') === 0x20, 'PB5 in uscita (DDRB = 0x20)', hex2(m.reg('DDRB'))],
            [s.freqHz !== null && Math.abs(s.freqHz - 2) < 0.02, 'D13 lampeggia a 2 Hz', s.freqHz === null ? 'nessun lampeggio' : P.fmt(s.freqHz, 3) + ' Hz'],
          ];
        },
      }],
      hints: [
        'Apri la vista «Registri»: DDRB e PORTB cambiano? E i registri r4, r5 della CPU?',
        'Il datasheet scrive «0x05 (0x25) PORTB»: il primo è l\'indirizzo I/O, il secondo quello nello spazio dati. Un puntatore C usa il secondo.',
        '0x24 per la direzione e 0x25 per il dato, ed entrambi come (volatile uint8_t *).',
      ],
      explain: 'Con 0x04 e 0x05 il programma scriveva nei registri r4 e r5 della CPU, che il compilatore usa per i propri calcoli: un errore che non dà nessun messaggio e può corrompere qualunque cosa. Senza volatile, avr-gcc -Os sarebbe stato libero di fondere o eliminare le scritture consecutive in LED_PORT.',
    },
    {
      id: 'c03-final', type: 'WRITE', title: 'Un driver che riceve la porta come parametro', final: true,
      text: 'Scrivi scrivi_bit(porta, bit, val), che mette a val (0 o 1) il bit indicato del registro puntato da porta senza toccare gli altri bit; porta è un volatile uint8_t * che punta al registro dati (PORTx). Usala per una luce scorrevole su 8 LED: PB0, PB1, PB2, PB3, poi PD4, PD5, PD6, PD7, poi di nuovo PB0; un solo LED acceso alla volta, 50 ms per passo, partendo da PB0 acceso. Il registro di direzione si trova all\'indirizzo del registro dati meno 1. Niente nomi di registro.',
      starter: `#include <stdint.h>
#include <util/delay.h>

void scrivi_bit(volatile uint8_t *porta, uint8_t bit, uint8_t val) {
    // da completare
}

int main(void) {
    volatile uint8_t *pb = (volatile uint8_t *)0x25;
    volatile uint8_t *pd = (volatile uint8_t *)0x2B;
    // rendi uscite PB0..PB3 e PD4..PD7, poi la luce scorrevole
    while (1) {
    }
}`,
      solution: `#include <stdint.h>
#include <util/delay.h>

void scrivi_bit(volatile uint8_t *porta, uint8_t bit, uint8_t val) {
    if (val) *porta |= (uint8_t)(1 << bit);
    else     *porta &= (uint8_t)~(1 << bit);
}

int main(void) {
    volatile uint8_t *pb = (volatile uint8_t *)0x25;
    volatile uint8_t *pd = (volatile uint8_t *)0x2B;
    *(pb - 1) |= 0x0F;           // DDRB: PB0..PB3 uscite
    *(pd - 1) |= 0xF0;           // DDRD: PD4..PD7 uscite
    uint8_t passo = 0;
    while (1) {
        volatile uint8_t *p = passo < 4 ? pb : pd;
        uint8_t bit = passo;            // PB0..PB3 sono i bit 0..3, PD4..PD7 i bit 4..7
        scrivi_bit(p, bit, 1);
        _delay_ms(50);
        scrivi_bit(p, bit, 0);
        passo = (uint8_t)((passo + 1) % 8);
    }
}`,
      forbid: [NO_NAMES],
      require: [[/void\s+scrivi_bit\s*\(\s*volatile\s+uint8_t\s*\*/, 'scrivi_bit deve ricevere la porta come volatile uint8_t *.'], [/scrivi_bit\s*\([^)]*\)\s*;/, 'La luce scorrevole deve usare scrivi_bit.']],
      scenarios: [{
        name: 'Due giri e mezzo', ms: 1000,
        check: (m, ref, P) => {
          const pins = ['B0', 'B1', 'B2', 'B3', 'D4', 'D5', 'D6', 'D7'];
          const snap = (x, t) => pins.map(p => P.levelAt(x, p, t) === 1 ? 1 : 0).join('');
          const times = []; for (let k = 0; k < 19; k++) times.push(25 + 50 * k);
          const bad = times.findIndex(t => snap(m, t) !== snap(ref, t));
          return [
            [(m.reg('DDRB') & 0x0F) === 0x0F && (m.reg('DDRD') & 0xF0) === 0xF0, 'PB0–PB3 e PD4–PD7 in uscita', `DDRB ${hex2(m.reg('DDRB'))}, DDRD ${hex2(m.reg('DDRD'))}`],
            [bad < 0, 'Un solo LED acceso, nell\'ordine PB0…PB3, PD4…PD7, 50 ms per passo', bad < 0 ? 'sequenza corretta' : `a ${times[bad]} ms LED (PB0..PB3 PD4..PD7) = ${snap(m, times[bad])}, atteso ${snap(ref, times[bad])}`],
          ];
        },
      }],
      hints: [
        'scrivi_bit è il set/clear di c02 applicato a *porta invece che a una variabile.',
        'Il registro di direzione della porta puntata da p è *(p - 1). Nel ciclo scegli il puntatore (pb per i primi 4 passi, pd per gli altri) e il numero di bit.',
        'if (val) *porta |= 1 << bit; else *porta &= ~(1 << bit); — nel main: *(pb - 1) |= 0x0F; *(pd - 1) |= 0xF0; il bit è passo (0..3 su B, 4..7 su D).',
      ],
      explain: 'Passare la porta come puntatore rende il driver indipendente dal pin: lo stesso codice serve qualunque porta. È l\'idea che, con una struct al posto del puntatore singolo, diventa la descrizione di un pin nelle HAL industriali (f03).',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'led', 'resistori', 'breadboard'],
    safety: ['Ogni LED con il suo resistore da 330 Ω o più.', 'D0 e D1 sono collegati al convertitore USB: lasciali liberi.', 'Il caricamento del firmware sulla scheda parte solo dopo la tua conferma.'],
    steps: ['Collega otto LED con resistore su D8–D11 e D4–D7 verso GND.', 'Carica la soluzione della luce scorrevole e verifica l\'ordine di accensione.', 'Cambia l\'indirizzo di pd in 0x2A (DDRD) e osserva che cosa succede: perché i LED si accendono debolmente o restano spenti?'],
    measure: [{ key: 'periodo', label: 'Durata di un giro completo misurata con il cronometro su 10 giri, diviso 10', unit: 's' }],
    compare: m => [`Periodo atteso 8 × 50 ms = 0,40 s; misurato ${Number(m.periodo).toFixed(2)} s. Lo scarto viene dal tempo di reazione con il cronometro, non dal quarzo (precisione tipica di decine di ppm).`],
  },
  next: 'c04 mostra dove finiscono variabili e codice in memoria e che cosa esegue il chip prima di main; p02 usa i registri PINx in lettura, dove volatile è indispensabile.',
});

// ───────────────────────────── c04 ─────────────────────────────
const C04_STACK_HARNESS = `
// ---- banco di prova: non modificare ----
void out8(uint8_t v) { GPIOR0 = v; }

int main(void) {
    uint16_t i;
    for (i = 0; i < 1900; i++) storico[i] = (uint8_t)(i * 7u + 3u);
    uint16_t n = (uint16_t)GPIOR1 * 4u;      // lunghezza scelta dal banco di prova
    uint32_t s = somma(n);
    out8((uint8_t)s); out8((uint8_t)(s >> 8)); out8((uint8_t)(s >> 16));
    while (1) { }
}`;

ESE.layer({
  id: 'c04', domain: 3, title: 'Compilazione, linking, startup code, vettori di interrupt, file ELF/HEX/MAP', en: 'Compilation, linking, startup code, interrupt vectors, ELF/HEX/MAP files',
  requires: ['c03', 'm04'],
  objectives: [
    'Descrivere le fasi preprocessore → compilatore → assemblatore → linker e che cosa producono (.o, ELF, HEX, MAP).',
    'Prevedere in quale sezione (.text, .data, .bss) finisce una variabile e quanta Flash e SRAM occupa.',
    'Leggere la tabella dei vettori di interrupt e il codice di avvio che prepara stack, .data e .bss prima di main.',
    'Riconoscere una collisione fra stack e variabili globali e correggerla.',
  ],
  observe: {
    text: 'Compila il programma e apri la vista «Assembly»: in testa c\'è la tabella dei 26 vettori, poi __init (SP = RAMEND), __do_copy_data (copia i valori iniziali dalla Flash alla SRAM), __do_clear_bss (azzera il resto) e solo alla fine call main. Nel riquadro «Memoria» confronta la dimensione di .data, .bss e .text.',
    program: `#include <avr/io.h>
#include <stdint.h>

uint8_t  avvii = 1;           // .data: valore iniziale copiato dalla Flash
uint16_t conteggio;           // .bss: azzerato dal codice di avvio
const uint8_t tabella[4] = {2, 3, 5, 7};   // senza PROGMEM finisce anch'esso in SRAM

int main(void) {
    uint8_t i;
    for (i = 0; i < 4; i++) conteggio += tabella[i];
    GPIOR0 = avvii;
    GPIOR0 = (uint8_t)conteggio;
    while (1) { }
}`,
  },
  theory: `## Dal sorgente all'immagine in Flash
Una toolchain C per microcontrollori (avr-gcc, arm-none-eabi-gcc) lavora in quattro passi:

- **preprocessore**: espande \`#include\` e \`#define\`, valuta \`#if\`. \`PORTB\` diventa \`(*(volatile uint8_t *)(0x25))\`.
- **compilatore**: traduce ogni file .c in assembly, un file per volta, senza sapere nulla degli altri.
- **assemblatore**: produce un **file oggetto** (.o) con codice macchina, dati e una tabella di simboli ancora da risolvere (le chiamate a funzioni di altri file hanno indirizzo provvisorio).
- **linker**: unisce i .o e le librerie, assegna a ogni sezione il suo indirizzo secondo lo **script di link** (linker script), risolve i simboli e produce un **ELF**.

L'**ELF** contiene codice, dati, simboli e informazioni di debug: è il file che usa il debugger. Il programmatore della Flash vuole solo i byte: \`avr-objcopy\` ne ricava un **Intel HEX** (righe di testo con indirizzo, dati e checksum) o un binario. Il **MAP** file, chiesto al linker con \`-Wl,-Map\`, elenca dove è finito ogni simbolo e quanto occupa ogni sezione: è il primo strumento per capire «dove è finita la memoria».

## Le sezioni
- **.text** (Flash): il codice e la tabella dei vettori.
- **.data** (SRAM, con copia in Flash): variabili globali e statiche **con valore iniziale** diverso da zero. Occupano spazio due volte: in Flash l'immagine dei valori iniziali, in SRAM la variabile.
- **.bss** (SRAM): globali e statiche senza valore iniziale (o inizializzate a zero). In Flash non occupano nulla: il codice di avvio le azzera.
- **stack**: parte da RAMEND (0x08FF) e cresce verso il basso, incontro a .bss. Fra i due c'è lo spazio libero; nessuno controlla che non si tocchino.

Sull'AVR una \`const\` globale senza PROGMEM sta in .data, quindi in SRAM: l'architettura Harvard ha due spazi di indirizzi e un normale puntatore C indica la SRAM.

> Nota: ese-cc assegna gli indirizzi delle variabili nell'ordine in cui sono dichiarate, prima quelle di .data e poi quelle di .bss, a partire da 0x0100. avr-gcc può usare un ordine diverso: sul progetto reale la risposta è nel MAP file, non nell'ordine del sorgente.

## Il codice di avvio (startup code)
Dopo il reset la CPU esegue l'istruzione all'indirizzo 0x0000. Prima di \`main\` il codice di avvio (in avr-libc \`crt1\` e le routine \`__do_copy_data\`, \`__do_clear_bss\`):

- azzera r1 (per convenzione dell'ABI di avr-gcc vale sempre 0) e SREG;
- carica lo stack pointer con RAMEND;
- copia i valori iniziali di .data dalla Flash alla SRAM con \`lpm\`;
- azzera .bss;
- chiama \`main\`; se main ritorna, disabilita gli interrupt e resta in un ciclo infinito.

Su un Cortex-M il principio è lo stesso, ma il primo elemento della tabella dei vettori è il valore iniziale dello stack pointer e il secondo l'indirizzo del Reset_Handler.

## La tabella dei vettori
Il capitolo «Interrupts» del datasheet elenca **26 vettori** a partire dall'indirizzo 0x0000 della Flash. Ogni voce occupa due parole (4 byte) e contiene un'istruzione \`jmp\` alla routine: il vettore 1 (RESET) a 0x0000, il 2 (INT0) a 0x0002, … il 12 (TIMER1 COMPA) a 0x0016. Gli indirizzi del datasheet sono in **parole** di 16 bit, l'unità del program counter; in byte vanno moltiplicati per 2. Gli interrupt senza routine puntano a \`__bad_interrupt\`, che salta a 0: un interrupt abilitato senza ISR fa ripartire il programma da capo, senza reset hardware.

## Stack e collisioni
Ogni chiamata spinge sullo stack l'indirizzo di ritorno (2 byte sull'ATmega328P) e i registri da salvare; le variabili locali che non stanno nei registri finiscono lì (m04). Una ricorsione profonda o un grande array locale possono far scendere lo stack fino dentro .bss: le variabili globali vengono sovrascritte e il programma si comporta in modo inspiegabile. Il linker non può accorgersene, perché la profondità dello stack dipende dall'esecuzione.

> Nota sulla simulazione: l'emulatore conosce la fine di .bss e segnala il momento esatto in cui lo stack la oltrepassa. Il chip vero non ha questa protezione (alcuni Cortex-M hanno una MPU che può farlo): si stima lo stack con l'analisi statica (avr-gcc -fstack-usage) o riempiendo la SRAM di un motivo noto e controllando quanto ne resta intatto.`,
  schematic: `
  Flash (32 KB)                         SRAM (spazio dati)
  0x0000 ┌──────────────────┐           0x0100 ┌──────────────┐
         │ 26 vettori × 4 B │                  │ .data        │ ← copiata dalla Flash
  0x0068 ├──────────────────┤                  ├──────────────┤
         │ __init, copia    │                  │ .bss         │ ← azzerata
         │ .data, clear .bss│                  ├──────────────┤
         ├──────────────────┤                  │   libero     │
         │ main e funzioni  │                  │      ↑       │
         ├──────────────────┤                  │    stack     │
         │ valori iniziali  │──── copia ──────►│ (cresce giù) │
         │ di .data         │           0x08FF └──────────────┘ RAMEND
         └──────────────────┘`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «Interrupts», tabella «Reset and Interrupt Vectors in ATmega328P»', what: 'numero, indirizzo (in parole) e sorgente di ogni vettore' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «AVR Memories»', what: 'dimensione della Flash (32 KB) e della SRAM (2 KB), indirizzo di inizio della SRAM e RAMEND' },
    { doc: 'avr-libc reference manual', ref: 'pagina «Memory Sections» e «Using malloc()» (mappa della SRAM)', what: 'sezioni .text, .data, .bss, .noinit e posizione di stack e heap' },
  ],
  terms: { 'collegatore': 'linker', 'file oggetto': 'object file', 'script di link': 'linker script', 'codice di avvio': 'startup code', 'tabella dei vettori': 'interrupt vector table', 'sezione': 'section', 'collisione stack/dati': 'stack-heap/data collision' },
  exercises: [
    {
      id: 'c04-predict', type: 'PREDICT', title: 'Dove finiscono le variabili',
      text: 'Prevedi dimensioni delle sezioni e indirizzi delle variabili. Con ese-cc le variabili di .data vengono sistemate dall\'indirizzo 0x0100 nell\'ordine di dichiarazione, poi quelle di .bss, senza spazi fra l\'una e l\'altra. Poi compila e controlla nel riquadro «Memoria».',
      program: `#include <avr/io.h>
#include <stdint.h>

uint8_t  stato = 3;
uint16_t conteggio;
int16_t  soglie[5] = {10, 20, 30, 40, 50};
uint32_t totale;
const uint8_t versione = 2;
uint8_t  buffer[16];

int main(void) {
    uint8_t i;
    for (i = 0; i < 5; i++) totale += soglie[i];
    conteggio = stato + versione;
    buffer[0] = (uint8_t)totale;
    GPIOR0 = buffer[0];
    while (1) { }
}`,
      ms: 1,
      ask: [
        { label: 'Dimensione di .data in byte', value: m => m.program.size.data },
        { label: 'Dimensione di .bss in byte', value: m => m.program.size.bss },
        { label: 'Indirizzo di soglie (esadecimale)', value: m => m.program.debug.globals.find(g => g.name === 'soglie').addr },
        { label: 'Indirizzo di totale (esadecimale)', value: m => m.program.debug.globals.find(g => g.name === 'totale').addr },
      ],
      hints: [
        'Separa le variabili con valore iniziale da quelle senza. Una const senza PROGMEM è una variabile di .data come le altre.',
        '.data: stato (1) + soglie (5 × 2) + versione (1). .bss: conteggio (2) + totale (4) + buffer (16). Ricorda l\'ordine: prima tutte quelle di .data.',
        '.data = 12 byte da 0x100 a 0x10B: soglie parte da 0x101. .bss inizia a 0x10C: conteggio 0x10C–0x10D, totale da 0x10E.',
      ],
      explain: '.data = 12 byte, .bss = 22 byte. La SRAM usata dalle globali è 34 byte, ma la Flash contiene anche i 12 byte dei valori iniziali. Le variabili inizializzate costano due volte; per un grande array costante la soluzione è PROGMEM (c05).',
    },
    {
      id: 'c04-datasheet', type: 'DATASHEET', title: 'La mappa della memoria e dei vettori',
      text: 'Trova nel datasheet dell\'ATmega328P (capitoli «Interrupts» e «AVR Memories») i valori richiesti. Gli indirizzi dei vettori sono quelli della tabella, in parole.',
      ask: [
        { label: 'Numero di vettori nella tabella (RESET compreso)', value: () => 26 },
        { label: 'Indirizzo in parole del vettore TIMER1 COMPA (esadecimale)', value: () => 0x0016 },
        { label: 'Indirizzo in parole del vettore INT0 (esadecimale)', value: () => 0x0002 },
        { label: 'Primo indirizzo della SRAM interna (esadecimale)', value: () => 0x0100 },
        { label: 'RAMEND, ultimo indirizzo della SRAM (esadecimale)', value: () => 0x08FF },
      ],
      hints: [
        'La tabella «Reset and Interrupt Vectors in ATmega328P» elenca vettore, indirizzo, sorgente e definizione.',
        'Ogni vettore occupa 2 parole: il vettore numero k sta all\'indirizzo 2·(k − 1). TIMER1 COMPA è il vettore 12, INT0 il 2.',
        'La SRAM interna segue i 32 registri, i 64 registri I/O e i 160 I/O estesi: 32 + 64 + 160 = 256 = 0x100; 2048 byte dopo, l\'ultimo è 0x8FF.',
      ],
      explain: '26 vettori, TIMER1 COMPA a 0x0016 (byte 0x002C), INT0 a 0x0002, SRAM da 0x0100 a 0x08FF. Nella vista «Assembly» del banco la tabella generata da ese-cc ha esattamente queste posizioni: 26 istruzioni jmp di 4 byte, quindi il codice di avvio inizia al byte 0x0068 = 104.',
    },
    {
      id: 'c04-measure', type: 'MEASURE', title: 'Leggere la mappa del programma',
      text: 'Compila il programma e leggi nella vista «Assembly» e nel riquadro «Memoria» (l\'equivalente del MAP file) i valori richiesti. Gli indirizzi della Flash sono in byte.',
      program: `#include <avr/io.h>
#include <stdint.h>

uint8_t letture[8] = {1, 1, 2, 3, 5, 8, 13, 21};
uint16_t somma;

uint16_t somma_letture(void) {
    uint16_t s = 0;
    uint8_t i;
    for (i = 0; i < 8; i++) s += letture[i];
    return s;
}

int main(void) {
    somma = somma_letture();
    GPIOR0 = (uint8_t)somma;
    while (1) { }
}`,
      ms: 1,
      ask: [
        { label: 'Indirizzo in byte della prima istruzione di main', value: m => m.program.symbols.main },
        { label: 'Indirizzo in byte di somma_letture', value: m => m.program.symbols.somma_letture },
        { label: 'Flash totale occupata (byte): .text + valori iniziali di .data', value: m => m.program.size.flash },
        { label: 'SRAM occupata dalle globali (byte)', value: m => m.program.size.ram },
      ],
      hints: [
        'Nel listing ogni funzione inizia con un\'etichetta con il suo nome; il riquadro «Memoria» mostra simboli e dimensioni.',
        'La Flash contiene .text e una copia dei valori iniziali: flash = text + data. La SRAM delle globali è data + bss.',
        'Cerca le etichette «main:» e «somma_letture:» nella tabella dei simboli: l\'indirizzo è in byte, il doppio di quello in parole del program counter.',
      ],
      explain: 'Sono le stesse informazioni che avr-size e il MAP file danno per un progetto reale. Controllarle a ogni rilascio permette di accorgersi subito quando una modifica fa crescere la memoria in modo inatteso (q02).',
    },
    {
      id: 'c04-final', type: 'FAULT', title: 'Lo stack che invade i dati', final: true,
      text: 'Il programma tiene in SRAM uno storico di 1900 byte e ne calcola la somma degli ultimi n valori con una funzione ricorsiva. Con n piccolo funziona; con n grande lo stack scende dentro .bss e sovrascrive lo storico (l\'emulatore lo segnala come guasto bloccante). Riscrivi somma(n) in modo che lo stack resti entro 40 byte per qualunque n fino a 1020, con lo stesso risultato. Il banco di prova non va modificato.',
      starter: `#include <avr/io.h>
#include <stdint.h>

uint8_t storico[1900];

uint32_t somma(uint16_t n) {
    if (n == 0) return 0;
    return storico[n - 1] + somma(n - 1);
}
` + C04_STACK_HARNESS,
      solution: `#include <avr/io.h>
#include <stdint.h>

uint8_t storico[1900];

uint32_t somma(uint16_t n) {
    uint32_t s = 0;
    while (n > 0) {
        n--;
        s += storico[n];
    }
    return s;
}
` + C04_STACK_HARNESS,
      require: [[/void out8\(uint8_t v\) \{ GPIOR0 = v; \}/, 'Il banco di prova in fondo al file non va modificato.']],
      limits: { stack: 40 },
      scenarios: [[2, 'n = 8'], [60, 'n = 240'], [255, 'n = 1020']].map(([s, nm]) => ({
        name: `Storico di 1900 byte, ${nm}`, ms: 20, setup: seed(s),
        check: (m, ref, P) => [
          sameOut(m, ref, 'La somma coincide con quella attesa'),
          [P.stackUsed(m) <= 40, 'Lo stack resta entro 40 byte', P.stackUsed(m) + ' byte'],
        ],
      })),
      hints: [
        'Quanto stack consuma ogni livello di ricorsione? Quanta SRAM resta libera fra la fine di .bss e RAMEND?',
        'Le globali occupano 1900 byte su 2048: allo stack ne restano meno di 150, cioè una ventina di chiamate annidate. Una ricorsione profonda n non può funzionare.',
        'Trasforma la ricorsione in un ciclo con un accumulatore uint32_t: while (n > 0) { n--; s += storico[n]; }',
      ],
      explain: 'Ogni livello di ricorsione spinge sullo stack l\'indirizzo di ritorno e i registri salvati; con 1900 byte di globali bastano pochi livelli per sconfinare. Le norme per il software di sicurezza (MISRA C, x03) vietano la ricorsione proprio perché rende la profondità dello stack non calcolabile in anticipo. Il ciclo usa una quantità di stack fissa, verificabile con l\'analisi statica.',
    },
  ],
  next: 'c05 usa la mappa della memoria per decidere dove mettere i dati (struct, tabelle in Flash con PROGMEM); p04 riempie la tabella dei vettori con le proprie ISR.',
});

// ───────────────────────────── c05 ─────────────────────────────
const GAMMA = '0, 0, 0, 0, 1, 1, 1, 2, 3, 4, 4, 5, 7, 8, 9, 11, 13, 14, 16, 18, 20, 23, 25, 28, 31, 33, 36, 40, 43, 46, 50, 54,\n    57, 61, 66, 70, 74, 79, 84, 89, 94, 99, 105, 110, 116, 122, 128, 134, 140, 147, 153, 160, 167, 174, 182, 189, 197, 205, 213, 221, 229, 238, 246, 255';
const C05_GAMMA_HARNESS = `
// ---- banco di prova: non modificare ----
void out8(uint8_t v) { GPIOR0 = v; }

int main(void) {
    uint16_t i;
    for (i = 0; i < 256; i++) out8(correggi((uint8_t)i));
    while (1) { }
}`;
const C05_SER_HARNESS = `
// ---- banco di prova: non modificare ----
void out8(uint8_t v) { GPIOR0 = v; }
static uint16_t stato;
uint16_t casuale(void) { stato = stato * 25173u + 13849u; return stato; }

int main(void) {
    stato = GPIOR1;                 // seme scritto dal banco di prova
    struct misura m;
    uint8_t buf[9];
    uint8_t k, i;
    for (k = 0; k < 20; k++) {
        m.id = (uint8_t)casuale();
        m.valore = (int16_t)casuale();
        m.tempo = ((uint32_t)casuale() << 16) | casuale();
        m.stato = (uint8_t)casuale();
        serializza(&m, buf);
        for (i = 0; i < 9; i++) out8(buf[i]);
    }
    while (1) { }
}`;

ESE.layer({
  id: 'c05', domain: 3, title: 'struct, allineamento, PROGMEM, disassemblaggio e costo del codice', en: 'Structs, alignment, PROGMEM, disassembly and code cost',
  requires: ['c04'],
  objectives: [
    'Prevedere dimensione e disposizione in memoria di una struct sull\'AVR (nessun padding) e su un processore a 32 bit (con padding).',
    'Serializzare una struct in un formato di byte definito, indipendente dal compilatore e dall\'ordine dei byte.',
    'Lasciare in Flash le tabelle costanti con PROGMEM e leggerle con pgm_read_byte/pgm_read_word.',
    'Valutare il costo di una scelta leggendo il disassemblato e le dimensioni delle sezioni.',
  ],
  observe: {
    text: 'Esegui il programma: la struct misura occupa 8 byte (1 + 2 + 4 + 1), senza buchi. Guarda poi nella vista «Assembly» la lettura della tabella in Flash: pgm_read_byte diventa un\'istruzione lpm, mentre una variabile in SRAM si legge con ld o lds.',
    program: `#include <avr/io.h>
#include <avr/pgmspace.h>
#include <stdint.h>

struct misura {
    uint8_t  id;
    int16_t  valore;
    uint32_t tempo;
    uint8_t  stato;
};

const uint8_t quadrati[8] PROGMEM = {0, 1, 4, 9, 16, 25, 36, 49};

int main(void) {
    struct misura m;
    m.id = 1; m.valore = -5; m.tempo = 1000; m.stato = 0;
    GPIOR0 = sizeof(struct misura);                 // 8
    GPIOR0 = (uint8_t)((uint8_t *)&m.tempo - (uint8_t *)&m);   // posizione di tempo: 3
    GPIOR0 = pgm_read_byte(&quadrati[5]);           // 25, letto dalla Flash
    while (1) { }
}`,
  },
  theory: `## struct e disposizione in memoria
Una \`struct\` raggruppa campi di tipi diversi sotto un solo nome. Lo standard garantisce che i campi stiano in memoria **nell'ordine di dichiarazione** e che il primo sia all'inizio, ma lascia al compilatore la libertà di inserire **padding** (byte di riempimento) per rispettare l'**allineamento** dei tipi.

- Sull'**AVR** la CPU legge un byte alla volta e nessun tipo ha requisiti di allineamento: avr-gcc **non inserisce padding**. \`struct { uint8_t id; int16_t valore; uint32_t tempo; uint8_t stato; }\` occupa 8 byte, \`tempo\` è al byte 3.
- Su un **Cortex-M** (ARM EABI) un \`int16_t\` va allineato a 2 byte e un \`uint32_t\` a 4: la stessa struct ha \`valore\` al byte 2, \`tempo\` al byte 4, \`stato\` all'8, e \`sizeof\` vale 12 (arrotondato a multiplo di 4).

Ordinare i campi dal più grande al più piccolo riduce il padding sulle piattaforme che lo usano. Le estensioni come \`__attribute__((packed))\` lo eliminano, al prezzo di accessi più lenti o, su alcune CPU, di eccezioni per accesso non allineato.

## Ordine dei byte e serializzazione
L'AVR è **little-endian**: il byte meno significativo di un \`uint32_t\` sta all'indirizzo più basso (lo vedi con una \`union\` fra un \`uint32_t\` e un array di 4 byte). Spedire una struct copiandone i byte in memoria (\`memcpy\` su una seriale) è comodo ma non portabile: padding e ordine dei byte cambiano con la piattaforma e con il compilatore. I protocolli industriali definiscono il formato byte per byte (Modbus, per esempio, trasmette i registri a 16 bit con il byte alto per primo): si **serializza** campo per campo, con spostamenti e maschere, e il codice funziona uguale ovunque.

## PROGMEM: lasciare le costanti in Flash
L'ATmega328P ha 32 KB di Flash e solo 2 KB di SRAM. Una tabella \`const\` normale finisce in .data (c04): occupa SRAM e anche Flash per i valori iniziali. Con \`PROGMEM\` (da \`<avr/pgmspace.h>\`) la tabella resta solo in Flash; ma Flash e SRAM sono spazi di indirizzi diversi (Harvard), e un normale accesso \`tab[i]\` leggerebbe la SRAM all'indirizzo numerico della tabella, cioè un dato qualsiasi. Si legge con le macro che usano l'istruzione \`lpm\`:

\`\`\`
const uint8_t tab[64] PROGMEM = { ... };
uint8_t v  = pgm_read_byte(&tab[i]);
uint16_t w = pgm_read_word(&tab16[i]);
\`\`\`

\`lpm\` costa 3 cicli contro i 2 di \`ld\`: si paga un ciclo in più per risparmiare SRAM. Sui Cortex-M Flash e SRAM stanno nello stesso spazio di indirizzi e una \`const\` resta in Flash senza attributi speciali.

## Il costo del codice
Il disassemblato (vista «Assembly», oppure \`avr-objdump -d\` sull'ELF) è il modo per sapere quanto costa davvero una riga di C:

- una moltiplicazione 8×8 è \`mul\` (2 cicli); 32×32 è una subroutine di decine di cicli;
- divisione e modulo non hanno istruzione: \`x % 8\` su un unsigned diventa \`x & 7\` solo se il compilatore ottimizza;
- un accesso a una globale è \`lds\`/\`sts\` (4 byte di codice), uno a un campo di una struct via puntatore è \`ldd\` con spiazzamento (2 byte);
- passare una struct grande per valore la copia sullo stack: si passa un puntatore (\`const struct misura *\`).

Si misura (dimensioni delle sezioni, cicli nel banco), si cambia una cosa, si misura di nuovo.

> Nota sulla simulazione: ese-cc genera codice semplice e non ottimizzato, quindi più lungo e più lento di avr-gcc -Os; le **proporzioni** (Flash contro SRAM, lpm contro ld, 8 contro 32 bit) restano quelle reali, i numeri assoluti no. ese-cc non fornisce la macro offsetof: la posizione di un campo si calcola con la differenza fra due puntatori a byte.`,
  schematic: `
  struct misura { uint8_t id; int16_t valore; uint32_t tempo; uint8_t stato; };

  AVR (avr-gcc), sizeof = 8
  byte  0    1    2    3    4    5    6    7
       [id ][val][val][tmp][tmp][tmp][tmp][sta]

  Cortex-M (ARM EABI), sizeof = 12
  byte  0    1    2    3    4    5    6    7    8    9   10   11
       [id ][pad][val][val][tmp][tmp][tmp][tmp][sta][pad][pad][pad]`,
  datasheet: [
    { doc: 'avr-libc reference manual', ref: 'modulo «<avr/pgmspace.h>: Program Space Utilities» e pagina «Data in Program Space»', what: 'PROGMEM, pgm_read_byte, pgm_read_word e perché servono' },
    { doc: 'AVR Instruction Set Manual', ref: 'istruzioni LPM, LD, LDS, LDD', what: 'come si legge la Flash e la SRAM, con dimensione e cicli di ogni istruzione' },
    { doc: 'Procedure Call Standard for the Arm Architecture (AAPCS)', ref: 'paragrafo «Composite Types»', what: 'regole di allineamento e padding delle struct sui processori ARM' },
  ],
  terms: { 'struttura': 'struct', 'riempimento': 'padding', 'allineamento': 'alignment', 'ordine dei byte': 'endianness', 'serializzazione': 'serialization', 'memoria di programma': 'program memory', 'disassemblato': 'disassembly' },
  exercises: [
    {
      id: 'c05-predict', type: 'PREDICT', title: 'Quanto è grande una struct',
      text: 'Prevedi i valori calcolati dal programma sull\'AVR. Ricorda che avr-gcc non inserisce padding e che l\'AVR è little-endian.',
      program: `#include <avr/io.h>
#include <stdint.h>

struct campione {
    uint8_t  canale;
    uint32_t tempo;
    int16_t  valore;
    uint8_t  flag;
};
union parola {
    uint32_t u32;
    uint8_t  b[4];
};

struct campione registro[10];
uint8_t dim, pos_valore, primo_byte;
uint16_t dim_registro;

int main(void) {
    union parola p;
    dim = sizeof(struct campione);
    pos_valore = (uint8_t)((uint8_t *)&registro[0].valore - (uint8_t *)&registro[0]);
    dim_registro = sizeof(registro);
    p.u32 = 0x12345678UL;
    primo_byte = p.b[0];
    while (1) { }
}`,
      ms: 1,
      ask: [
        { label: 'sizeof(struct campione) sull\'AVR', value: (m, P) => P.variable(m, 'dim') },
        { label: 'Posizione (offset) del campo valore', value: (m, P) => P.variable(m, 'pos_valore') },
        { label: 'sizeof(registro), array di 10 struct', value: (m, P) => P.variable(m, 'dim_registro') },
        { label: 'p.b[0] dopo p.u32 = 0x12345678 (esadecimale)', value: (m, P) => P.variable(m, 'primo_byte') },
      ],
      hints: [
        'Senza padding la dimensione è la somma dei campi e ogni campo inizia dove finisce il precedente.',
        'canale 1 + tempo 4 + valore 2 + flag 1. Little-endian: all\'indirizzo più basso c\'è il byte meno significativo.',
        'sizeof = 8, valore al byte 5, registro = 80 byte, p.b[0] = 0x78.',
      ],
      explain: 'Sull\'AVR 8, 5, 80, 0x78. Su un Cortex-M la stessa struct avrebbe tempo al byte 4, valore all\'8, flag al 10 e sizeof 12: 120 byte per l\'array. Per questo un formato di scambio dati non si definisce mai come «i byte della struct».',
    },
    {
      id: 'c05-write', type: 'WRITE', title: 'Serializzare una misura',
      text: 'Scrivi serializza(m, buf), che scrive in buf[0..8] il pacchetto: buf[0] = id; buf[1], buf[2] = valore con il byte ALTO per primo (big-endian, come Modbus); buf[3..6] = tempo, anche lui byte alto per primo; buf[7] = stato; buf[8] = XOR di buf[0..7]. Il banco di prova serializza 20 misure casuali per scenario.',
      starter: `#include <avr/io.h>
#include <stdint.h>

struct misura {
    uint8_t  id;
    int16_t  valore;
    uint32_t tempo;
    uint8_t  stato;
};

void serializza(const struct misura *m, uint8_t *buf) {
    // copiare i byte della struct così come sono in memoria non basta:
    // l'AVR è little-endian e il pacchetto vuole il byte alto per primo
    const uint8_t *p = (const uint8_t *)m;
    uint8_t i;
    for (i = 0; i < 8; i++) buf[i] = p[i];
    buf[8] = 0;
}
` + C05_SER_HARNESS,
      solution: `#include <avr/io.h>
#include <stdint.h>

struct misura {
    uint8_t  id;
    int16_t  valore;
    uint32_t tempo;
    uint8_t  stato;
};

void serializza(const struct misura *m, uint8_t *buf) {
    uint16_t v = (uint16_t)m->valore;
    uint8_t i, x = 0;
    buf[0] = m->id;
    buf[1] = (uint8_t)(v >> 8);
    buf[2] = (uint8_t)v;
    buf[3] = (uint8_t)(m->tempo >> 24);
    buf[4] = (uint8_t)(m->tempo >> 16);
    buf[5] = (uint8_t)(m->tempo >> 8);
    buf[6] = (uint8_t)m->tempo;
    buf[7] = m->stato;
    for (i = 0; i < 8; i++) x ^= buf[i];
    buf[8] = x;
}
` + C05_SER_HARNESS,
      require: [[/void out8\(uint8_t v\) \{ GPIOR0 = v; \}/, 'Il banco di prova in fondo al file non va modificato.']],
      scenarios: [11, 222].map(s => ({
        name: `Seme ${s}: 20 pacchetti`, ms: 40, setup: seed(s),
        check: (m, ref) => [sameOut(m, ref, 'Ogni byte dei 20 pacchetti coincide con il formato richiesto')],
      })),
      hints: [
        'Non copiare la memoria: costruisci ogni byte dal valore del campo con spostamenti e cast.',
        'Il byte alto di un valore a 16 bit è (v >> 8), quello basso (uint8_t)v. Per il valore con segno conviene prima convertirlo in uint16_t.',
        'buf[3] = m->tempo >> 24; buf[4] = m->tempo >> 16; buf[5] = m->tempo >> 8; buf[6] = m->tempo; poi un ciclo x ^= buf[i] per il controllo.',
      ],
      explain: 'Costruendo i byte con gli spostamenti, il formato non dipende più da padding ed endianness: lo stesso codice gira uguale su AVR, Cortex-M o PC. Lo XOR finale è il controllo più semplice; in n01 lo sostituirai con un CRC, che rileva molti più errori.',
    },
    {
      id: 'c05-debug', type: 'DEBUG', title: 'La tabella in Flash che restituisce valori a caso',
      text: 'Per risparmiare SRAM la tabella di correzione gamma è stata spostata in Flash con PROGMEM, ma ora i LED si accendono in modo casuale: correggi(i) deve restituire il valore della tabella per i / 4. Il banco di prova controlla tutti i 256 ingressi.',
      starter: `#include <avr/io.h>
#include <avr/pgmspace.h>
#include <stdint.h>

const uint8_t gamma[64] PROGMEM = {
    ${GAMMA}
};

uint8_t correggi(uint8_t x) {
    return gamma[x / 4];
}
` + C05_GAMMA_HARNESS,
      solution: `#include <avr/io.h>
#include <avr/pgmspace.h>
#include <stdint.h>

const uint8_t gamma[64] PROGMEM = {
    ${GAMMA}
};

uint8_t correggi(uint8_t x) {
    return pgm_read_byte(&gamma[x / 4]);
}
` + C05_GAMMA_HARNESS,
      require: [[/void out8\(uint8_t v\) \{ GPIOR0 = v; \}/, 'Il banco di prova in fondo al file non va modificato.'], [/PROGMEM/, 'La tabella deve restare in Flash (PROGMEM).']],
      scenarios: [{
        name: 'Tutti i 256 ingressi', ms: 30,
        check: (m, ref) => [sameOut(m, ref, 'correggi(x) restituisce la voce giusta della tabella per ogni x')],
      }],
      hints: [
        'Dove si trova la tabella? E dove legge un normale accesso gamma[i]?',
        'Con PROGMEM l\'indirizzo della tabella è un indirizzo della Flash; gamma[i] legge la SRAM a quell\'indirizzo numerico.',
        'return pgm_read_byte(&gamma[x / 4]);',
      ],
      explain: 'L\'accesso diretto compila senza errori e legge la SRAM: registri I/O o variabili a caso. avr-gcc non avvisa, perché per il C gamma è un normale array; le versioni recenti offrono il qualificatore __flash che lo rende un errore di tipo. Su un Cortex-M il problema non esiste: Flash e SRAM sono nello stesso spazio di indirizzi.',
    },
    {
      id: 'c05-final', type: 'OPTIMIZE', title: 'Stare in 16 byte di SRAM', final: true,
      text: 'Il firmware di un dimmer per LED funziona, ma la tabella gamma da 64 byte in SRAM non lascia spazio al resto dell\'applicazione: le variabili globali devono occupare al massimo 16 byte di SRAM, con gli stessi risultati per tutti i 256 ingressi.',
      starter: `#include <avr/io.h>
#include <avr/pgmspace.h>
#include <stdint.h>

const uint8_t gamma[64] = {
    ${GAMMA}
};

uint8_t correggi(uint8_t x) {
    return gamma[x / 4];
}
` + C05_GAMMA_HARNESS,
      solution: `#include <avr/io.h>
#include <avr/pgmspace.h>
#include <stdint.h>

const uint8_t gamma[64] PROGMEM = {
    ${GAMMA}
};

uint8_t correggi(uint8_t x) {
    return pgm_read_byte(&gamma[x >> 2]);
}
` + C05_GAMMA_HARNESS,
      require: [[/void out8\(uint8_t v\) \{ GPIOR0 = v; \}/, 'Il banco di prova in fondo al file non va modificato.']],
      limits: { ram: 16 },
      scenarios: [{
        name: 'Tutti i 256 ingressi', ms: 30,
        check: (m, ref, P, compiled) => [
          sameOut(m, ref, 'correggi(x) dà gli stessi valori della versione originale'),
          [compiled.size.ram <= 16, 'Globali entro 16 byte di SRAM', compiled.size.ram + ' byte'],
        ],
      }],
      hints: [
        'Guarda il riquadro «Memoria»: quale sezione occupa la tabella, e quanta SRAM?',
        'Una const senza attributi sta in .data, cioè in SRAM. Serve PROGMEM, e quindi una lettura diversa.',
        'const uint8_t gamma[64] PROGMEM = {...}; e return pgm_read_byte(&gamma[x >> 2]);',
      ],
      explain: 'La SRAM delle globali scende da 64 a 0 byte; la Flash resta quasi uguale perché la tabella c\'era già (come immagine dei valori iniziali di .data). Ogni lettura costa un ciclo in più (lpm). Su progetti veri le stringhe di testo sono il caso più comune: il manuale di avr-libc dedica una pagina intera a PSTR e alle funzioni _P.',
    },
  ],
  next: 'p10 usa struct e puntatori per l\'interfaccia di un driver; n01 sostituisce lo XOR con un CRC nei pacchetti; q02 misura memoria e cicli in modo sistematico.',
});
})(typeof globalThis !== 'undefined' ? globalThis : this);
