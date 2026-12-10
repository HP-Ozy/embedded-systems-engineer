// Dominio 2 — Architettura del microcontrollore (strati m01–m05).
// Le risposte attese si calcolano eseguendo il codice nell'emulatore ATmega328P: programmi C compilati con ese-cc,
// assembly in linea (da m03 in poi) oppure frammenti assemblati ed eseguiti direttamente (runAsm).
// Le costanti del datasheet vengono dalla descrizione del dispositivo generata dalla avr-libc (engine/avr/regs-atmega328p.js).
'use strict';
(function (G) {
const ESE = G.ESE;

const DEV = ESE.ATMEGA328P;
const regAddr = n => DEV.regs.find(r => r.name === n).addr;
const sregBit = f => DEV.regs.find(r => r.name === 'SREG').bits[f];
// Assembla un frammento, lo carica all'indirizzo 0 (vettore di reset) e lo esegue fino all'istruzione break
function runAsm(src) {
  const a = ESE.Asm.assemble(src + '\n    break\n');
  const m = new ESE.Atmega328p(); m.loadImage(a.bytes); m.runMs(1); return m;
}
const flag = (m, f) => (m.cpu.sreg >> sregBit(f)) & 1;
// Marcatori di tempo: ogni scrittura in GPIOR2 (I/O 0x2B, dati 0x4B) registra il ciclo in m.marks.
// Il numero di cicli fra i due marcatori, escluso il primo OUT, è il costo del codice compreso fra loro.
const GPIOR1 = regAddr('GPIOR1'), GPIOR2 = regAddr('GPIOR2');
const withMarks = m => { m.marks = []; m.cpu.writeHooks[GPIOR2] = v => { m.marks.push(m.cpu.cycles); m.cpu.data[GPIOR2] = v; }; };
const between = m => (m.marks && m.marks.length >= 2) ? m.marks[1] - m.marks[0] - 1 : NaN;
const hex2 = v => '0x' + (v & 0xFF).toString(16).padStart(2, '0');
const seq = a => '[' + a.map(hex2).join(', ') + ']';
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
// Ingressi dello scenario: il banco di prova scrive i valori in GPIOR1 e GPIOR2 prima dell'avvio
const inputs = (a, b) => m => { m.cpu.data[GPIOR1] = a; if (b !== undefined) m.cpu.data[GPIOR2] = b; };

ESE.layer({
  id: 'm01', domain: 2, title: 'Harvard e Von Neumann, mappa di memoria', en: 'Harvard and Von Neumann, memory map',
  requires: ['e06'],
  objectives: [
    'Distinguere l\'architettura Harvard da quella Von Neumann e dire perché l\'AVR è una Harvard modificata.',
    'Ricordare le tre memorie dell\'ATmega328P (Flash 32 KB, SRAM 2 KB, EEPROM 1 KB) e a che cosa servono.',
    'Leggere la mappa dello spazio dati: registri, I/O, I/O esteso, SRAM, e dove finiscono variabili globali e stack.',
    'Stimare quanta SRAM resta per lo stack dopo aver dichiarato le variabili globali.',
  ],
  observe: {
    text: 'Esegui il programma e apri le viste «Memoria» e «Registri». La variabile «contatore» ha un valore iniziale: il codice di avvio lo ha copiato dalla Flash nella SRAM. «buffer» parte da zero. In GPIOR0 trovi i due byte dello stack pointer all\'ingresso di main.',
    program: `#include <avr/io.h>
#include <stdint.h>

uint8_t contatore = 7;      // .data: il valore iniziale sta in Flash, la variabile in SRAM
uint8_t buffer[16];         // .bss: azzerato dal codice di avvio

int main(void) {
    GPIOR0 = SPL;           // byte basso dello stack pointer
    GPIOR0 = SPH;           // byte alto
    buffer[0] = contatore;
    while (1) { }
}`,
  },
  theory: `## Due modi di collegare CPU e memoria
Nell'architettura **Von Neumann** istruzioni e dati stanno nella stessa memoria e viaggiano sullo stesso bus: la CPU legge un'istruzione, poi il dato, poi l'istruzione successiva. È semplice e flessibile (un programma può essere trattato come dato), ma il bus è un collo di bottiglia.

Nell'architettura **Harvard** le istruzioni hanno una memoria e un bus propri, separati da quelli dei dati. La CPU può leggere l'istruzione successiva **mentre** esegue quella corrente. L'ATmega328P è così: il capitolo «AVR CPU Core» del datasheet spiega che, mentre un'istruzione viene eseguita, la successiva viene già prelevata dalla memoria di programma (pipeline a un livello). Per questo la maggior parte delle istruzioni AVR dura un solo ciclo di clock.

L'AVR è una **Harvard modificata**: con l'istruzione LPM il programma può leggere dati costanti dalla Flash (tabelle, stringhe), che vedrai in c05.

## Le tre memorie dell'ATmega328P
- **Flash** (memoria di programma), 32 KB, organizzata in 16 K parole da 16 bit: contiene il codice e le costanti. Non volatile, riscrivibile almeno 10 000 volte; una parte può essere riservata al bootloader (f05).
- **SRAM**, 2 KB: variabili, stack. Volatile: si perde senza alimentazione.
- **EEPROM**, 1 KB: dati da conservare allo spegnimento (taratura, configurazione), riscrivibile almeno 100 000 volte, con un proprio spazio di indirizzi e accesso tramite registri dedicati (p09).

## La mappa dello spazio dati
La CPU vede un unico spazio dati di 2304 indirizzi (capitolo «AVR Memories», figura della mappa della SRAM):

\`\`\`
0x0000–0x001F   32 registri generali r0–r31
0x0020–0x005F   64 registri di I/O (raggiungibili anche con IN/OUT)
0x0060–0x00FF   160 registri di I/O esteso (solo LD/ST/LDS/STS)
0x0100–0x08FF   2048 byte di SRAM interna    (RAMEND = 0x08FF)
\`\`\`

Il fatto che registri e periferiche abbiano un indirizzo, come la RAM, si chiama **memory-mapped I/O** (m05).

## Dove finiscono le variabili
Un programma C compilato si divide in **sezioni**:

- \`.text\`: il codice, in Flash;
- \`.data\`: variabili globali con valore iniziale. Il valore sta in Flash e il codice di avvio lo copia in SRAM prima di main: occupa entrambe le memorie;
- \`.bss\`: variabili globali senza valore iniziale, azzerate all'avvio;
- **stack**: parte da RAMEND e cresce verso il basso a ogni chiamata di funzione e variabile locale (m04);
- **heap**: memoria allocata dinamicamente con malloc; sui microcontrollori piccoli si evita, perché la frammentazione è imprevedibile.

Lo spazio libero è quello fra la fine di \`.bss\` e la cima dello stack. Se lo stack scende fino alle variabili globali le sovrascrive senza alcun messaggio d'errore: è la **collisione stack/dati**, uno dei guasti più difficili da diagnosticare sul campo.

> L'emulatore riproduce fedelmente la mappa di memoria del 328P e segnala quando lo stack invade le variabili globali; il chip vero non lo segnala. La disposizione delle variabili in SRAM è quella del compilatore didattico ese-cc: avr-gcc segue le stesse regole generali (.data, poi .bss), ma l'ordine delle singole variabili può cambiare.`,
  schematic: `
   Bus programma                 Bus dati
  ┌──────────┐   istruzioni    ┌──────┐   dati    ┌─────────────────────────┐
  │  Flash   │ ──────────────► │ CPU  │ ◄───────► │ 0x0000 r0–r31           │
  │  32 KB   │                 │ AVR  │           │ 0x0020 I/O (64)         │
  │ 16K×16 b │                 └──────┘           │ 0x0060 I/O esteso (160) │
  └──────────┘                    ▲               │ 0x0100 SRAM 2 KB        │
                                  │ registri      │ 0x08FF RAMEND ▲ stack   │
                     ┌──────────┐ │ EEAR/EEDR     └─────────────────────────┘
                     │ EEPROM   │─┘
                     │ 1 KB     │
                     └──────────┘`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «AVR CPU Core», paragrafo «Architectural Overview»', what: 'architettura Harvard, pipeline a un livello' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «AVR Memories»: «In-System Reprogrammable Flash Program Memory», «SRAM Data Memory», «EEPROM Data Memory»', what: 'dimensioni, organizzazione e mappa dello spazio dati' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'pagina iniziale «Features»', what: 'durata: 10 000 cicli di scrittura per la Flash, 100 000 per la EEPROM' },
  ],
  terms: { 'memoria di programma': 'program memory', 'memoria dati': 'data memory', 'mappa di memoria': 'memory map', 'non volatile': 'non-volatile', 'pila': 'stack', 'codice di avvio': 'startup code', 'sezione': 'section', 'collisione stack/dati': 'stack/data collision' },
  exercises: [
    {
      id: 'm01-datasheet', type: 'DATASHEET', title: 'Quanto è grande ogni memoria',
      text: 'Nel capitolo «AVR Memories» del datasheet dell\'ATmega328P trova le dimensioni delle tre memorie e i limiti della SRAM nello spazio dati. Scrivi le dimensioni in byte e gli indirizzi in decimale o in esadecimale (0x…).',
      ask: [
        { label: 'Flash (byte)', value: () => DEV.FLASHEND + 1 },
        { label: 'SRAM (byte)', value: () => DEV.RAMEND - DEV.RAMSTART + 1 },
        { label: 'EEPROM (byte)', value: () => DEV.E2END + 1 },
        { label: 'Primo indirizzo della SRAM', value: () => DEV.RAMSTART },
        { label: 'Ultimo indirizzo della SRAM (RAMEND)', value: () => DEV.RAMEND },
      ],
      hints: ['Le dimensioni sono anche nella pagina «Features», all\'inizio del documento: attenzione, 1 KB = 1024 byte.', 'La SRAM inizia subito dopo i 32 registri, i 64 di I/O e i 160 di I/O esteso.', '32 768, 2048, 1024 byte; la SRAM va da 0x0100 a 0x08FF.'],
      explain: 'La SRAM parte da 0x0100 perché i primi 256 indirizzi dello spazio dati sono occupati da registri generali e registri delle periferiche. Le stesse costanti sono in avr/io.h: RAMSTART, RAMEND, FLASHEND, E2END.',
    },
    {
      id: 'm01-map', type: 'DATASHEET', title: 'Leggere la mappa dello spazio dati',
      text: 'Usa la mappa dello spazio dati e il «Register Summary» del datasheet. Indica gli indirizzi nello spazio dati (quelli usati da LDS/STS, in decimale o 0x…).',
      ask: [
        { label: 'Indirizzo del registro generale r31', value: () => 31 },
        { label: 'Indirizzo dati di SREG', value: () => regAddr('SREG') },
        { label: 'Indirizzo dati di PORTB', value: () => regAddr('PORTB') },
        { label: 'Indirizzo dati di UDR0 (registro dati della seriale)', value: () => regAddr('UDR0') },
      ],
      hints: ['I registri generali occupano i primi 32 indirizzi; il Register Summary riporta per i registri I/O due indirizzi: quello di I/O e, fra parentesi, quello dati.', 'Indirizzo dati = indirizzo I/O + 0x20 per i registri fra 0x00 e 0x3F di I/O; i registri estesi hanno solo l\'indirizzo dati.', 'r31 = 0x1F; SREG = 0x5F; PORTB = 0x25; UDR0 = 0xC6 (I/O esteso).'],
      explain: 'UDR0 sta nell\'I/O esteso (sopra 0x5F): lo si raggiunge solo con LDS/STS o con i puntatori, non con IN/OUT. Questo conta quando si scrive codice che deve essere veloce o atomico (m05, r03).',
    },
    {
      id: 'm01-predict', type: 'PREDICT', title: 'Lo stack all\'ingresso di main',
      text: 'Esegui mentalmente il programma: il codice di avvio inizializza lo stack pointer a RAMEND e poi chiama main con l\'istruzione CALL, che salva sullo stack l\'indirizzo di ritorno (2 byte sul 328P). Quanto vale lo stack pointer quando main lo legge? Dove si trova la variabile «contatore»?',
      program: `#include <avr/io.h>
#include <stdint.h>

uint8_t contatore = 7;

int main(void) {
    GPIOR0 = SPL;
    GPIOR0 = SPH;
    GPIOR0 = contatore;
    while (1) { }
}`,
      ms: 1,
      ask: [
        { label: 'Stack pointer letto in main (es. 0x08F0)', value: m => m.debugOut[0] + 256 * m.debugOut[1] },
        { label: 'Indirizzo in SRAM di «contatore»', value: m => m.program.debug.globals.find(g => g.name === 'contatore').addr },
      ],
      hints: ['Lo stack pointer punta alla prima cella libera; ogni byte salvato lo fa scendere di 1.', 'RAMEND = 0x08FF; la CALL salva 2 byte. «contatore» è l\'unica variabile con valore iniziale: è la prima di .data, all\'inizio della SRAM.', 'SP = 0x08FF − 2 = 0x08FD; «contatore» è a 0x0100.'],
      explain: 'SP = 0x08FD: i due byte 0x08FE–0x08FF contengono l\'indirizzo a cui main tornerebbe se finisse. Sul microcontrollore main non dovrebbe finire mai: dopo main il codice di avvio blocca il chip in un ciclo infinito con gli interrupt disabilitati.',
    },
    {
      id: 'm01-budget', type: 'PREDICT', title: 'Quanta SRAM resta', final: true,
      text: 'Un registratore di misure tiene 300 campioni a 16 bit, una coda di 64 byte e un totale a 32 bit. Calcola quanta SRAM occupano le variabili globali, il primo indirizzo libero dopo di esse e quanti byte restano fra la fine delle variabili e la cima dello stack all\'ingresso di main (estremi compresi). Poi esegui e controlla.',
      program: `#include <avr/io.h>
#include <stdint.h>

uint16_t campioni[300];
uint8_t coda[64];
uint32_t totale = 1;

int main(void) {
    GPIOR0 = SPL;
    GPIOR0 = SPH;
    campioni[0] = totale;
    coda[0] = 1;
    while (1) { }
}`,
      ms: 1,
      ask: [
        { label: 'Byte di SRAM occupati dalle variabili globali', value: m => m.program.size.ram },
        { label: 'Primo indirizzo libero dopo le variabili (es. 0x0200)', value: m => DEV.RAMSTART + m.program.size.ram },
        { label: 'Byte liberi per lo stack fino a SP in main, compreso', value: m => (m.debugOut[0] + 256 * m.debugOut[1]) - (DEV.RAMSTART + m.program.size.ram) + 1 },
      ],
      hints: ['uint16_t occupa 2 byte, uint32_t 4: somma le dimensioni di tutte le variabili.', '300·2 + 64 + 4 = 668 byte; le variabili partono da 0x0100.', 'Primo libero = 0x0100 + 668 = 0x039C; SP in main = 0x08FD; liberi = 0x08FD − 0x039C + 1 = 1378 byte.'],
      explain: 'Un terzo della SRAM se n\'è andato in un solo array. I 1378 byte restanti devono bastare per tutte le chiamate di funzione, le variabili locali e gli interrupt nel caso peggiore: lo misurerai in m04 e in q02. Nella vista «Memoria» lo stack occupato è evidenziato.',
    },
  ],
  next: 'La mappa di memoria serve subito in m02 (i registri r0–r31 sono i primi 32 indirizzi), in m04 (lo stack che scende da RAMEND) e in m05 (le periferiche come indirizzi). PROGMEM e LPM tornano in c05, la EEPROM in p09.',
});

ESE.layer({
  id: 'm02', domain: 2, title: 'CPU, ALU, registri, SREG e flag', en: 'CPU, ALU, registers, SREG and flags',
  requires: ['m01'],
  objectives: [
    'Descrivere il percorso dei dati nel core AVR: file dei registri, ALU, registro di stato.',
    'Prevedere il risultato e i flag C, Z, N, V, S, H di una somma o sottrazione a 8 bit.',
    'Distinguere un confronto con segno (flag S) da uno senza segno (flag C).',
    'Spiegare come una somma a 16 bit si fa con due istruzioni a 8 bit (ADD e ADC).',
  ],
  observe: {
    text: 'La CPU dell\'ATmega328P lavora a 8 bit. Esegui il programma: in GPIOR0 trovi la somma 200 + 100 troncata a 8 bit e poi il byte alto della stessa somma calcolata a 16 bit. Nella vista «Assembly» guarda le istruzioni ADD e ADC generate dal compilatore.',
    program: `#include <avr/io.h>
#include <stdint.h>

int main(void) {
    uint8_t a = 200;
    uint8_t b = 100;
    uint8_t s = a + b;      // il risultato non sta in 8 bit
    uint16_t w = a + b;     // in 16 bit sì
    GPIOR0 = s;
    GPIOR0 = w / 256;       // byte alto: il riporto
    while (1) { }
}`,
  },
  theory: `## Il core AVR
Il cuore della CPU è il **file dei registri** (register file): 32 registri da 8 bit, r0–r31, collegati direttamente alla **ALU** (Arithmetic Logic Unit). In un solo ciclo di clock due registri vengono letti, la ALU esegue l'operazione e il risultato viene riscritto in un registro (capitolo «AVR CPU Core», paragrafo «General Purpose Register File»). Per questo il codice AVR carica i dati nei registri, li elabora lì e li riscrive in memoria solo alla fine.

Alcune particolarità:

- **LDI** (carica una costante) funziona solo con r16–r31;
- le coppie r26:r27, r28:r29, r30:r31 formano i puntatori a 16 bit **X**, **Y** e **Z**, usati per indirizzare la memoria;
- c'è un **moltiplicatore hardware** 8×8 → 16 bit (MUL, 2 cicli, risultato in r1:r0), ma **non c'è un divisore**: le divisioni sono subroutine software lente (lo vedrai in c05 e q02).

## Il registro di stato SREG
Dopo ogni operazione aritmetica o logica la ALU aggiorna i **flag** del registro SREG (indirizzo I/O 0x3F):

\`\`\`
bit   7   6   5   4   3   2   1   0
      I   T   H   S   V   N   Z   C
\`\`\`

- **C** (carry): riporto dal bit 7 nella somma, prestito nella sottrazione. Per numeri **senza segno** significa «il risultato non sta in 8 bit» o «il primo era più piccolo».
- **Z** (zero): il risultato è 0.
- **N** (negative): il bit 7 del risultato.
- **V** (overflow in complemento a due): il risultato **con segno** è sbagliato perché è uscito da −128…+127. Succede sommando due positivi che danno un «negativo» o due negativi che danno un «positivo».
- **S** (sign) = N ⊕ V: il segno vero del risultato, anche in caso di overflow.
- **H** (half carry): riporto dal bit 3 al bit 4, utile per l'aritmetica BCD.
- **T**: bit di appoggio per le istruzioni BST/BLD. **I**: abilitazione globale degli interrupt (p04).

Esempio: 100 + 50 = 150 = 0x96. Senza segno è corretto (C = 0). Con segno 100 + 50 dovrebbe dare +150, che non esiste in 8 bit: il risultato 0x96 vale −106, quindi N = 1, V = 1, S = 0.

## Confronti e salti
CP e CPI fanno una sottrazione senza salvare il risultato, solo per aggiornare i flag. I salti condizionati leggono i flag:

- senza segno: **BRLO** / **BRSH** guardano C;
- con segno: **BRLT** / **BRGE** guardano S;
- uguaglianza: **BREQ** / **BRNE** guardano Z.

Lo stesso byte 0x80 è 128 senza segno e −128 con segno: confrontato con 1 è «maggiore» per BRSH e «minore» per BRLT. Il compilatore sceglie l'istruzione giusta in base al tipo C delle variabili: per questo mescolare \`int8_t\` e \`uint8_t\` nei confronti produce sorprese (c01).

## Aritmetica a 16 e 32 bit
La ALU è a 8 bit: una somma a 16 bit è ADD sui byte bassi e **ADC** (add with carry) sui byte alti, che aggiunge anche il riporto C. Allo stesso modo SUB/SBC e CP/CPC. Una variabile \`uint32_t\` costa quattro istruzioni per ogni somma: sui microcontrollori a 8 bit il tipo più piccolo sufficiente è anche il più veloce.

> I frammenti assembly di questo strato sono assemblati ed eseguiti direttamente nell'emulatore, che implementa i flag come descritto nell'AVR Instruction Set Manual per ogni istruzione. Dallo strato m03 potrai scriverli tu dentro un programma C con asm().`,
  schematic: `
       ┌──────────── file dei registri ───────────┐
       │ r0 r1 … r15 │ r16 … r25 │ r26:27 X │ r28:29 Y │ r30:31 Z │
       └──────┬───────────────┬──────────────────────┘
          Rd  │           Rr  │
              ▼               ▼
            ┌───────────────────┐
            │        ALU        │──► SREG: I T H S V N Z C
            └─────────┬─────────┘
                      │ risultato (stesso ciclo)
                      └──► Rd`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «AVR CPU Core»: «ALU – Arithmetic Logic Unit», «Status Register», «General Purpose Register File»', what: 'struttura del core, significato dei bit di SREG, puntatori X/Y/Z' },
    { doc: 'Microchip AVR Instruction Set Manual (DS40002198)', ref: 'descrizione delle istruzioni ADD, ADC, SUB, CP, BRLT, BRLO: riquadro «Status Register (SREG) and Boolean Formula»', what: 'come ogni istruzione aggiorna i flag' },
  ],
  terms: { 'unità aritmetico-logica': 'arithmetic logic unit (ALU)', 'registro di stato': 'status register (SREG)', 'riporto': 'carry', 'traboccamento': 'overflow', 'complemento a due': 'two\'s complement', 'salto condizionato': 'conditional branch', 'file dei registri': 'register file' },
  exercises: [
    {
      id: 'm02-add', type: 'PREDICT', title: 'Una somma che non ci sta',
      text: 'Prevedi il contenuto di r16 e i flag dopo questo frammento:\n\n    ldi r16, 200\n    ldi r17, 100\n    add r16, r17',
      ask: (() => { const run = () => runAsm('ldi r16, 200\nldi r17, 100\nadd r16, r17'); return [
        { label: 'r16 (decimale)', value: () => run().cpu.data[16] },
        { label: 'Flag C (0 o 1)', value: () => flag(run(), 'C') },
        { label: 'Flag Z (0 o 1)', value: () => flag(run(), 'Z') },
        { label: 'Flag N (0 o 1)', value: () => flag(run(), 'N') },
      ]; })(),
      hints: ['300 non sta in 8 bit: il registro tiene solo il resto modulo 256.', '300 − 256 = 44; il bit che «esce» dal bit 7 finisce nel carry.', 'r16 = 44 (0x2C), C = 1, Z = 0, N = 0 (il bit 7 di 0x2C è 0).'],
      explain: 'Il carry è il nono bit del risultato. Per questo una somma a 16 bit usa ADC sul byte alto: il programma di osservazione mostra proprio il byte alto 1 della somma 300.',
    },
    {
      id: 'm02-ovf', type: 'PREDICT', title: 'Overflow con segno',
      text: 'Ora gli stessi registri contengono numeri con segno. Prevedi r16 letto come int8_t e il valore di SREG (in esadecimale) dopo:\n\n    ldi r16, 100\n    ldi r17, 50\n    add r16, r17\n\nSREG parte da 0.',
      ask: (() => { const run = () => runAsm('ldi r16, 100\nldi r17, 50\nadd r16, r17'); return [
        { label: 'r16 letto con segno (int8_t)', value: () => { const v = run().cpu.data[16]; return v > 127 ? v - 256 : v; } },
        { label: 'SREG dopo la somma (es. 0x1A)', value: () => run().cpu.sreg },
      ]; })(),
      hints: ['150 senza segno sta in 8 bit, quindi C = 0. Ma con segno il massimo è +127.', '0x96 ha il bit 7 a 1 (N = 1); due positivi che danno un negativo: V = 1; S = N ⊕ V. Il riporto dal bit 3? 4 + 2 non lo produce.', 'r16 = 0x96 = −106; flag N (bit 2) e V (bit 3): SREG = 0x0C.'],
      explain: 'Lo stesso risultato è giusto senza segno (150) e sbagliato con segno (−106): la ALU non sa che tipo hanno i dati, calcola tutti i flag e lascia al programma (cioè al compilatore) la scelta di quale guardare.',
    },
    {
      id: 'm02-c', type: 'PREDICT', title: 'La stessa cosa in C',
      text: 'Prevedi i tre byte che il programma scrive in GPIOR0.',
      program: `#include <avr/io.h>
#include <stdint.h>

int main(void) {
    uint8_t a = 250;
    uint8_t b = 10;
    uint8_t s = a + b;
    uint16_t w = a + b;
    GPIOR0 = s;
    GPIOR0 = w / 256;
    GPIOR0 = w % 256;
    while (1) { }
}`,
      ms: 1,
      ask: [
        { label: 'Primo byte (s)', value: m => m.debugOut[0] },
        { label: 'Secondo byte (byte alto di w)', value: m => m.debugOut[1] },
        { label: 'Terzo byte (byte basso di w)', value: m => m.debugOut[2] },
      ],
      hints: ['In C a + b viene calcolato almeno come int (16 bit) e poi convertito nel tipo della variabile.', '260 in uint8_t diventa 260 − 256; in uint16_t resta 260 = 0x0104.', 's = 4; w = 0x0104: byte alto 1, byte basso 4.'],
      explain: 'Il troncamento a 8 bit è una scelta del tipo della variabile, non un errore della CPU. Le regole di promozione degli interi del C (c01) decidono quando il calcolo avviene a 16 bit.',
    },
    {
      id: 'm02-datasheet', type: 'DATASHEET', title: 'Dentro SREG e il file dei registri',
      text: 'Nel capitolo «AVR CPU Core» del datasheet trova la descrizione di SREG e del file dei registri.',
      ask: [
        { label: 'Posizione del bit Z in SREG (0–7)', value: () => sregBit('Z') },
        { label: 'Posizione del bit I in SREG (0–7)', value: () => sregBit('I') },
        { label: 'Registro che contiene il byte basso del puntatore Z (numero n di rn)', value: () => 30 },
        { label: 'Primo registro utilizzabile con LDI (numero n di rn)', value: () => 16 },
      ],
      hints: ['La figura di SREG elenca i bit da 7 a 0: I T H S V N Z C.', 'I puntatori X, Y, Z sono le ultime sei celle del file dei registri, in coppie byte basso / byte alto.', 'Z è il bit 1, I il bit 7; ZL = r30, ZH = r31; LDI accetta r16–r31.'],
      explain: 'La limitazione di LDI a r16–r31 dipende dalla codifica: nella parola da 16 bit restano solo 4 bit per il registro di destinazione. È il genere di dettaglio che spiega certe scelte del compilatore.',
    },
    {
      id: 'm02-cmp', type: 'PREDICT', title: 'Con segno o senza?', final: true,
      text: 'Il confronto CP r16, r17 calcola r16 − r17 solo per i flag. Prevedi i flag dopo:\n\n    ldi r16, 0x80\n    ldi r17, 0x01\n    cp r16, r17\n\nPoi rispondi: BRLO (minore senza segno) salterebbe? BRLT (minore con segno) salterebbe?',
      ask: (() => { const run = () => runAsm('ldi r16, 0x80\nldi r17, 0x01\ncp r16, r17\nldi r20, 0\nldi r21, 0\nbrsh no_lo\nldi r20, 1\nno_lo:\nbrge no_lt\nldi r21, 1\nno_lt:'); return [
        { label: 'Flag C', value: () => flag(run(), 'C') },
        { label: 'Flag N', value: () => flag(run(), 'N') },
        { label: 'Flag V', value: () => flag(run(), 'V') },
        { label: 'Flag S', value: () => flag(run(), 'S') },
        { label: 'BRLO salta? (1 = sì, 0 = no)', value: () => run().cpu.data[20] },
        { label: 'BRLT salta? (1 = sì, 0 = no)', value: () => run().cpu.data[21] },
      ]; })(),
      hints: ['0x80 − 0x01 = 0x7F. Senza segno: 128 − 1, nessun prestito. Con segno: −128 − 1, che non sta in 8 bit.', 'C = 0, N = bit 7 di 0x7F = 0; la sottrazione di un positivo da un negativo ha dato un positivo: V = 1; S = N ⊕ V.', 'C = 0, N = 0, V = 1, S = 1: BRLO non salta (128 non è minore di 1), BRLT salta (−128 è minore di 1).'],
      explain: 'Il flag S «corregge» N quando c\'è overflow: per questo i salti con segno guardano S e non N. Un compilatore che confonde i due tipi di salto produce un bug che compare solo con valori vicini a 0x80, cioè quasi mai nei test.',
    },
  ],
  next: 'In m03 scriverai tu le istruzioni in assembly e ne conterai i cicli; in c01 le regole di promozione del C spiegheranno quando il compilatore lavora a 8 o a 16 bit; in p04 vedrai perché SREG va salvato all\'ingresso di un interrupt.',
});

ESE.layer({
  id: 'm03', domain: 2, title: 'Clock, program counter, ciclo di esecuzione, assembly AVR', en: 'Clock, program counter, execution cycle, AVR assembly',
  requires: ['m02'],
  objectives: [
    'Calcolare la durata di un ciclo di clock e di una sequenza di istruzioni a 16 MHz.',
    'Spiegare come il program counter avanza, salta e si ricarica nelle diramazioni.',
    'Contare i cicli di un ciclo in assembly usando le tabelle dell\'AVR Instruction Set Manual.',
    'Scrivere brevi sequenze in assembly dentro un programma C con asm() rispettando la convenzione su r1.',
  ],
  observe: {
    text: 'Esegui il programma passo passo nella vista «Assembly»: guarda il program counter (PC) e il contatore dei cicli. DEC impiega un ciclo, BRNE due quando salta e uno quando non salta. Alla fine r16 è 0 e viene scritto in GPIOR0.',
    program: `#include <avr/io.h>

int main(void) {
    asm("ldi r16, 5\\n\\t"
        "giro: dec r16\\n\\t"
        "brne giro\\n\\t"
        "out 0x1e, r16");   // 0x1E è l'indirizzo I/O di GPIOR0
    while (1) { }
}`,
  },
  theory: `## Il clock
Ogni operazione della CPU avanza al ritmo del **clock**. L'Arduino Uno usa un oscillatore esterno a 16 MHz: un ciclo dura 1 / 16 MHz = **62,5 ns**. Il chip può usare anche un oscillatore RC interno a 8 MHz (meno preciso) e un divisore programmabile; dalla fabbrica esce con l'oscillatore interno e il fusibile CKDIV8 attivo, cioè a 1 MHz (capitolo «System Clock and Clock Options»). La frequenza massima dipende dalla tensione: 20 MHz sono garantiti solo da 4,5 V in su.

## Il program counter
Il **program counter** (PC) contiene l'indirizzo della prossima istruzione. Sul 328P conta **parole** da 16 bit, non byte, ed è largo 14 bit: 2^14 = 16 384 parole = 32 KB. Dopo il reset vale 0, dove c'è il vettore di reset (un salto al codice di avvio).

- istruzione normale: PC avanza di 1 (o di 2 per le istruzioni di due parole, come LDS, STS, JMP, CALL);
- **RJMP** k: salto relativo, PC ← PC + k + 1, raggio ±2 K parole, 2 cicli;
- **JMP**: salto assoluto su tutta la Flash, 2 parole, 3 cicli;
- **BRxx**: salto condizionato relativo (±64 parole): 1 ciclo se non salta, 2 se salta;
- **SBRC/SBRS/SBIC/SBIS/CPSE**: saltano l'istruzione successiva se una condizione è vera.

## Ciclo di esecuzione
Grazie all'architettura Harvard, mentre un'istruzione viene eseguita la successiva viene già letta dalla Flash (**fetch**). Le istruzioni di registro durano un ciclo; quelle che accedono alla memoria dati o cambiano il flusso ne richiedono di più. Alcuni costi dal manuale delle istruzioni, per dispositivi con PC a 16 bit come il 328P:

\`\`\`
LDI MOV ADD SUB AND OR EOR INC DEC IN OUT   1 ciclo
LDS STS LD ST PUSH POP ADIW SBIW MUL RJMP  2 cicli
SBI CBI                                    2 cicli
JMP RCALL                                  3 cicli
CALL RET RETI                              4 cicli
LPM                                        3 cicli
BRxx                                       1 (non salta) / 2 (salta)
\`\`\`

## Contare un ciclo
Il classico ritardo:

\`\`\`
    ldi r16, N        ; 1
loop:
    dec r16           ; 1 × N
    brne loop         ; 2 × (N−1) + 1
\`\`\`

dura 1 + N + 2(N − 1) + 1 = **3N** cicli. Con N = 255 sono 765 cicli, cioè 47,8 µs a 16 MHz. Le funzioni \`_delay_us\` e \`_delay_ms\` della avr-libc fanno esattamente questo, con il numero di iterazioni calcolato dal compilatore a partire da F_CPU: per questo vogliono un argomento costante.

## Assembly in un programma C
Con \`asm("...")\` si inseriscono istruzioni assembly nel C. Le istruzioni sono separate da \`\\n\\t\`, i registri I/O si indicano con il loro **indirizzo I/O** (per esempio GPIOR0 = 0x1E per OUT). Il compilatore didattico non supporta gli operandi C di avr-gcc: si lavora solo sui registri. Due regole della convenzione di avr-gcc, che vale anche qui:

- **r1 deve valere sempre 0** (il compilatore lo usa come costante zero): MUL scrive il risultato in r1:r0, quindi dopo una MUL bisogna rimettere r1 a 0 con \`clr r1\`;
- r0 è un registro temporaneo che si può sporcare liberamente.

> L'emulatore esegue il codice macchina ciclo per ciclo con i conteggi del manuale delle istruzioni (verificati contro simavr). Il codice di avvio generato da ese-cc è più corto di quello di avr-gcc: per questo gli esercizi misurano i cicli fra due marcatori (scritture in GPIOR2) e non dal reset.`,
  schematic: `
   Clock 16 MHz ─┐   ┌─┐ ┌─┐ ┌─┐ ┌─┐ ┌─┐ ┌─┐       1 ciclo = 62,5 ns
                 └───┘ └─┘ └─┘ └─┘ └─┘ └─┘ └─
   Fetch         │ istr n+1│ istr n+2│ istr n+3│
   Execute       │ istr n  │ istr n+1│ istr n+2│     pipeline a un livello

   Flash (parole)   PC ──► 0x0000 jmp __init      (vettore di reset)
                           0x0002 jmp ...         (vettori d'interrupt)
                           ...    main: ldi r16,5`,
  datasheet: [
    { doc: 'Microchip AVR Instruction Set Manual (DS40002198)', ref: 'tabella riassuntiva delle istruzioni, colonna «#Clocks» (varianti AVRe+ e PC a 16 bit)', what: 'numero di cicli di ogni istruzione' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «AVR CPU Core», paragrafo «Instruction Execution Timing»', what: 'pipeline, fetch ed esecuzione in parallelo' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «System Clock and Clock Options»', what: 'sorgenti di clock, CKDIV8, impostazione di fabbrica' },
  ],
  terms: { 'ciclo di clock': 'clock cycle', 'contatore di programma': 'program counter (PC)', 'prelievo': 'fetch', 'esecuzione': 'execute', 'salto relativo': 'relative jump', 'salto condizionato': 'conditional branch', 'assembly in linea': 'inline assembly', 'parola': 'word' },
  exercises: [
    {
      id: 'm03-predict', type: 'PREDICT', title: 'Quanti cicli dura il ciclo',
      text: 'Il programma scrive in GPIOR2 prima e dopo un ciclo di ritardo (i due marcatori). Conta i cicli di clock delle istruzioni comprese fra i due marcatori e calcola il tempo a 16 MHz.',
      program: `#include <avr/io.h>

int main(void) {
    asm("out 0x2b, r1\\n\\t"          // marcatore di inizio (GPIOR2)
        "ldi r16, 10\\n\\t"
        "ciclo_m03: dec r16\\n\\t"
        "brne ciclo_m03\\n\\t"
        "out 0x2b, r1");              // marcatore di fine
    while (1) { }
}`,
      ms: 1, setup: withMarks,
      ask: [
        { label: 'Cicli fra i due marcatori (LDI, DEC, BRNE)', value: m => between(m) },
        { label: 'Durata a 16 MHz (µs)', value: m => between(m) / 16, tol: 0.01 },
      ],
      hints: ['LDI 1 ciclo; DEC 1 ciclo per ogni giro; BRNE 2 cicli quando salta, 1 quando non salta.', 'Il ciclo fa 10 giri: BRNE salta 9 volte e la decima no.', '1 + 10·1 + 9·2 + 1 = 30 cicli = 30 × 62,5 ns = 1,875 µs.'],
      explain: 'La formula 3N vale per qualunque N da 1 a 255. Contare i cicli a mano è il modo più sicuro per conoscere il tempo di esecuzione nel caso peggiore (WCET) di un pezzo di codice critico (r02).',
    },
    {
      id: 'm03-pc', type: 'PREDICT', title: 'Dove va il program counter',
      text: 'Il frammento è caricato all\'indirizzo 0 della Flash (dove la CPU parte dopo il reset):\n\n    ldi r16, 1\n    sts 0x0100, r16\n    rjmp fine\n    nop\n    nop\n    fine: break\n\nIndica l\'indirizzo in parole dell\'etichetta «fine» e quanti cicli passano dal reset all\'inizio di BREAK.',
      ask: (() => { const run = () => runAsm('ldi r16, 1\nsts 0x0100, r16\nrjmp fine\nnop\nnop\nfine:'); return [
        { label: 'Indirizzo di «fine» (parole)', value: () => run().cpu.pc - 1 },
        { label: 'Cicli dal reset all\'inizio di BREAK', value: () => run().cpu.cycles - 1 },
      ]; })(),
      hints: ['Conta le parole: quasi tutte le istruzioni ne occupano una, LDS/STS/JMP/CALL due.', 'ldi (parola 0), sts (parole 1–2), rjmp (3), nop (4), nop (5): «fine» è la parola 6. I due NOP vengono saltati.', 'Indirizzo 6; cicli: LDI 1 + STS 2 + RJMP 2 = 5.'],
      explain: 'L\'indirizzo in byte di «fine» sarebbe 12: i disassemblatori e i file .lst usano spesso i byte, il PC le parole. Confonderli è un errore classico quando si leggono le mappe di memoria (c04).',
    },
    {
      id: 'm03-datasheet', type: 'DATASHEET', title: 'Il costo delle istruzioni',
      text: 'Nella tabella riassuntiva dell\'AVR Instruction Set Manual trova il numero di cicli delle istruzioni seguenti, per un dispositivo con program counter a 16 bit come l\'ATmega328P.',
      ask: [
        { label: 'CALL (cicli)', value: () => 4 },
        { label: 'RET (cicli)', value: () => 4 },
        { label: 'LDS (cicli)', value: () => 2 },
        { label: 'MUL (cicli)', value: () => 2 },
        { label: 'Larghezza del program counter del 328P (bit)', value: () => Math.log2((DEV.FLASHEND + 1) / 2) },
      ],
      hints: ['Per CALL, RET e RCALL il manuale dà valori diversi a seconda della larghezza del PC (16 o 22 bit).', 'Il PC indirizza parole da 16 bit: 32 KB sono 16 384 parole.', 'CALL 4, RET 4, LDS 2, MUL 2; PC a 14 bit (2^14 = 16 384).'],
      explain: 'Una chiamata a funzione costa almeno 8 cicli fra CALL e RET, più il salvataggio dei registri: per funzioni minuscole chiamate spesso conviene che il compilatore le espanda in linea (inline, c05).',
    },
    {
      id: 'm03-write', type: 'WRITE', title: 'Moltiplica in assembly',
      text: 'Il banco di prova mette due numeri senza segno a e b in GPIOR1 (I/O 0x2A) e GPIOR2 (I/O 0x2B). Scrivi in assembly il prodotto a·b a 16 bit e scrivi in GPIOR0 (I/O 0x1E) prima il byte basso e poi il byte alto. Alla fine r1 deve tornare a 0, come vuole la convenzione del compilatore.',
      starter: `#include <avr/io.h>

int main(void) {
    asm("in r16, 0x2a\\n\\t"      // a da GPIOR1
        "in r17, 0x2b\\n\\t"      // b da GPIOR2
        // moltiplica e scrivi in GPIOR0 il byte basso, poi quello alto
        "nop");
    while (1) { }
}`,
      solution: `#include <avr/io.h>

int main(void) {
    asm("in r16, 0x2a\\n\\t"      // a da GPIOR1
        "in r17, 0x2b\\n\\t"      // b da GPIOR2
        "mul r16, r17\\n\\t"      // r1:r0 = a * b
        "out 0x1e, r0\\n\\t"      // byte basso in GPIOR0
        "out 0x1e, r1\\n\\t"      // byte alto in GPIOR0
        "clr r1");                // r1 torna a 0
    while (1) { }
}`,
      scenarios: [[200, 150], [255, 255], [7, 0], [12, 10]].map(([a, b]) => ({
        name: `a = ${a}, b = ${b}`, ms: 1, setup: inputs(a, b),
        check: m => { const want = [(a * b) & 0xFF, (a * b) >> 8]; return [
          [same(m.debugOut, want), `GPIOR0 riceve ${seq(want)} (${a * b})`, seq(m.debugOut)],
          [m.cpu.data[1] === 0, 'r1 vale 0 alla fine', hex2(m.cpu.data[1])]]; },
      })),
      hints: ['Il moltiplicatore hardware mette il risultato a 16 bit in una coppia di registri fissa.', 'MUL Rd, Rr → r1 (byte alto) : r0 (byte basso). Poi due OUT verso 0x1e.', 'mul r16, r17 / out 0x1e, r0 / out 0x1e, r1 / clr r1.'],
      explain: 'MUL dura 2 cicli: tutto il prodotto costa 6 cicli. Senza moltiplicatore hardware (come su un ATtiny) servirebbe una subroutine di decine di cicli. Il clr r1 finale non è un dettaglio: se r1 non è 0, ogni confronto con zero generato dal compilatore dopo l\'asm diventa sbagliato.',
    },
    {
      id: 'm03-timing', type: 'TIMING', title: 'Un ritardo esatto al ciclo', final: true,
      text: 'Il banco di prova mette un numero n in GPIOR1 (I/O 0x2A). Fra i due marcatori in GPIOR2 scrivi un ritardo che duri esattamente 4·n cicli, compresa l\'istruzione IN che legge n. Con n = 0 il ritardo deve valere 4·256 = 1024 cicli (come se n fosse 256). Il collaudo misura i cicli nell\'emulatore con n = 1, 10, 100, 255 e 0.',
      starter: `#include <avr/io.h>

int main(void) {
    asm("out 0x2b, r1\\n\\t"      // marcatore di inizio (GPIOR2)
        "in r16, 0x2a\\n\\t"      // n da GPIOR1 (1 ciclo, fa parte del ritardo)
        // il tuo ciclo di ritardo qui
        "out 0x2b, r1");          // marcatore di fine
    while (1) { }
}`,
      solution: `#include <avr/io.h>

int main(void) {
    asm("out 0x2b, r1\\n\\t"      // marcatore di inizio (GPIOR2)
        "in r16, 0x2a\\n\\t"      // n da GPIOR1
        "ritardo: nop\\n\\t"      // 1
        "dec r16\\n\\t"           // 1
        "brne ritardo\\n\\t"      // 2 se salta, 1 all'ultimo giro
        "out 0x2b, r1");          // marcatore di fine
    while (1) { }
}`,
      scenarios: [1, 10, 100, 255, 0].map(n => ({
        name: `n = ${n}`, ms: 1, setup: m => { inputs(n)(m); withMarks(m); },
        check: m => [[m.marks.length === 2, 'I due marcatori in GPIOR2 ci sono ancora', m.marks.length + ' scritture'],
          [between(m) === 4 * (n || 256), `Ritardo di ${4 * (n || 256)} cicli`, between(m) + ' cicli']],
      })),
      hints: ['Un giro di DEC + BRNE costa 3 cicli: ti serve un giro da 4. L\'ultimo giro costa un ciclo in meno, perché BRNE non salta: chi lo compensa?', 'Aggiungi un NOP nel giro: 4 cicli per giro, 3 all\'ultimo. Il ciclo che manca all\'ultimo giro è proprio quello della IN.', 'ritardo: nop / dec r16 / brne ritardo. Con n = 0, DEC porta r16 a 255 e il ciclo fa 256 giri.'],
      explain: 'Totale: 1 (IN) + 4·(n − 1) + 3 = 4n. Il caso n = 0 non è un errore ma un comportamento voluto: DEC su 0 dà 255 senza fermarsi, quindi il ciclo fa 256 giri. Ritardi esatti al ciclo servono per protocolli generati via software (bit-banging) come i LED WS2812, dove le tolleranze sono di poche centinaia di nanosecondi; quasi sempre però un timer hardware è la scelta giusta (p03).',
    },
  ],
  next: 'In m04 userai CALL, RET, PUSH e POP e guarderai lo stack; in r01 e r02 il conteggio dei cicli diventerà latenza e WCET; in p03 un timer conterà i cicli al posto della CPU.',
});

ESE.layer({
  id: 'm04', domain: 2, title: 'Stack pointer, chiamate di funzione, stack frame', en: 'Stack pointer, function calls, stack frames',
  requires: ['m03'],
  objectives: [
    'Spiegare come lo stack pointer si muove con PUSH, POP, CALL e RET sul 328P.',
    'Leggere lo stack in memoria: indirizzo di ritorno, registri salvati, argomenti e variabili locali.',
    'Scrivere una subroutine in assembly che rispetta la convenzione di chiamata (registri da preservare, stack bilanciato).',
    'Stimare l\'occupazione di stack di una funzione ricorsiva e riconoscere uno stack sbilanciato.',
  ],
  observe: {
    text: 'Esegui passo passo: alla chiamata di somma3 guarda lo stack pointer scendere e, nella vista «Memoria», l\'indirizzo di ritorno comparire in cima allo stack. Al ritorno lo stack pointer torna dov\'era.',
    program: `#include <avr/io.h>
#include <stdint.h>

uint8_t somma3(uint8_t a, uint8_t b, uint8_t c) {
    uint8_t s = a + b;
    return s + c;
}

int main(void) {
    GPIOR0 = somma3(1, 2, 3);
    while (1) { }
}`,
  },
  theory: `## Lo stack
Lo **stack** (pila) è una zona di SRAM gestita come una pila di piatti: l'ultimo dato messo è il primo a uscire (LIFO, last in first out). Sul 328P lo **stack pointer** SP (registri SPH:SPL, indirizzi I/O 0x3E:0x3D) parte da RAMEND = 0x08FF e lo stack **cresce verso il basso**. Il capitolo «AVR CPU Core», paragrafo «Stack Pointer», precisa le regole:

- **PUSH** Rr: scrive il byte all'indirizzo SP, poi SP ← SP − 1 (SP punta sempre alla prima cella libera);
- **POP** Rd: prima SP ← SP + 1, poi legge;
- **CALL** e **RCALL**: salvano l'indirizzo di ritorno (PC dell'istruzione successiva), 2 byte sul 328P, e SP scende di 2;
- **RET**: riprende i 2 byte dallo stack e li mette nel PC;
- un **interrupt** salva il PC come una CALL (p04); SREG non viene salvato automaticamente.

## Lo stack frame
Ogni chiamata di funzione C occupa sullo stack un **frame**: indirizzo di ritorno, registri da preservare, eventuali argomenti e variabili locali che non stanno nei registri. Il registro **Y** (r28:r29) fa spesso da **frame pointer**: punta al frame e gli argomenti si leggono con LDD Rd, Y+k.

\`\`\`
indirizzi alti   ┌─────────────────────┐
                 │ ritorno di main     │
                 │ argomento           │  ← messo dal chiamante
                 │ ritorno (2 byte)    │  ← CALL
                 │ r28, r29 salvati    │  ← prologo della funzione
   SP ─────────► │ (libero)            │
indirizzi bassi  └─────────────────────┘
\`\`\`

## La convenzione di chiamata
Chi chiama e chi è chiamato devono mettersi d'accordo su dove passano argomenti e risultato e su quali registri la funzione può sporcare. La convenzione di **avr-gcc** (documentata nelle FAQ della avr-libc e nel wiki di GCC «avr-gcc ABI»):

- argomenti nei registri a partire da r25:r24, poi r23:r22 e così via verso il basso; quelli in più sullo stack;
- risultato in r24 (8 bit), r25:r24 (16 bit), r25…r22 (32 bit);
- **registri sporcabili** (call-clobbered): r18–r27, r30, r31, oltre a r0;
- **registri da preservare** (call-saved): r2–r17, r28, r29. Una funzione che li usa li salva con PUSH all'inizio e li ripristina con POP alla fine, **in ordine inverso**;
- r1 deve valere 0 all'ingresso e all'uscita.

Il compilatore didattico ese-cc usa una convenzione più semplice: passa gli argomenti sullo stack e salva sempre Y. È più lenta ma rende il frame visibile nella vista «Memoria».

## Quando lo stack si rompe
- **Stack sbilanciato**: una PUSH senza la sua POP (o il contrario) fa sì che RET prenda come indirizzo di ritorno un dato qualsiasi. Il programma salta in un punto a caso: si blocca, riparte dal reset o fa cose strane. Ogni percorso di una subroutine, anche le uscite anticipate, deve rimettere SP dov'era.
- **Stack overflow**: la ricorsione profonda, grandi array locali o interrupt annidati fanno scendere lo stack fino alle variabili globali (collisione stack/dati, m01). Sui microcontrollori la ricorsione si evita, o se ne limita la profondità in modo dimostrabile. Lo stack massimo si misura riempiendo la SRAM libera con un valore noto all'avvio e controllando fino a dove è stato sovrascritto (stack painting, q02).

> L'emulatore registra il punto più basso raggiunto dallo stack pointer e segnala la collisione con le variabili globali. Il numero di byte per chiamata misurato negli esercizi è quello di ese-cc: avr-gcc, passando gli argomenti nei registri, ne usa di solito meno.`,
  schematic: `
            SRAM
   0x08FF ┌──────────┐ ◄── SP all'avvio (RAMEND)
          │ ret main │
   0x08FD ├──────────┤ ◄── SP in main
          │ 0x11     │ push
          │ 0x22     │ push
          │ ret (2B) │ rcall
   0x08F9 ├──────────┤ ◄── SP nella subroutine
          │  libero  │
          │    ▼     │   lo stack cresce verso il basso
          │  .bss    │
   0x0100 └──────────┘`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «AVR CPU Core», paragrafo «Stack Pointer» (tabella «Stack Pointer instructions»)', what: 'come PUSH, POP, CALL, RET e gli interrupt modificano SP; valore iniziale RAMEND' },
    { doc: 'Microchip AVR Instruction Set Manual (DS40002198)', ref: 'istruzioni PUSH, POP, RCALL, CALL, RET', what: 'operazione esatta e cicli' },
    { doc: 'avr-libc user manual', ref: 'FAQ «What registers are used by the C compiler?»', what: 'convenzione di chiamata di avr-gcc: registri sporcabili, da preservare, argomenti e risultato' },
  ],
  terms: { 'pila': 'stack', 'puntatore allo stack': 'stack pointer', 'indirizzo di ritorno': 'return address', 'convenzione di chiamata': 'calling convention', 'registri da preservare': 'call-saved registers', 'registri sporcabili': 'call-clobbered registers', 'cornice dello stack': 'stack frame', 'traboccamento dello stack': 'stack overflow' },
  exercises: [
    {
      id: 'm04-predict', type: 'PREDICT', title: 'Segui lo stack pointer',
      text: 'Lo stack pointer all\'ingresso di main vale 0x08FD. Prevedi i valori che il programma scrive in GPIOR0: SP letto dentro la subroutine (byte basso e alto), il primo valore ripreso con POP e SP alla fine.',
      program: `#include <avr/io.h>

int main(void) {
    asm("ldi r16, 0x11\\n\\t"
        "push r16\\n\\t"
        "ldi r16, 0x22\\n\\t"
        "push r16\\n\\t"
        "rcall sub_m04\\n\\t"
        "pop r17\\n\\t"
        "out 0x1e, r17\\n\\t"     // primo valore ripreso
        "pop r17\\n\\t"
        "in r18, 0x3d\\n\\t"      // SPL alla fine
        "out 0x1e, r18\\n\\t"
        "rjmp fine_m04\\n\\t"
        "sub_m04: in r18, 0x3d\\n\\t"
        "in r19, 0x3e\\n\\t"
        "out 0x1e, r18\\n\\t"     // SPL nella subroutine
        "out 0x1e, r19\\n\\t"     // SPH nella subroutine
        "ret\\n\\t"
        "fine_m04:");
    while (1) { }
}`,
      ms: 1,
      ask: [
        { label: 'SP dentro la subroutine (es. 0x08F0)', value: m => m.debugOut[0] + 256 * m.debugOut[1] },
        { label: 'Primo valore ripreso con POP (es. 0x11)', value: m => m.debugOut[2] },
        { label: 'Byte basso di SP alla fine (es. 0xF0)', value: m => m.debugOut[3] },
      ],
      hints: ['Ogni PUSH fa scendere SP di 1, RCALL di 2 (indirizzo di ritorno).', 'Due PUSH e una RCALL: 0x08FD − 4. Lo stack è LIFO: esce per primo l\'ultimo entrato.', 'SP nella subroutine = 0x08F9; primo POP = 0x22; alla fine SP = 0x08FD, byte basso 0xFD.'],
      explain: 'Fra le due PUSH e le due POP c\'è una chiamata completa: RCALL e RET si annullano, e alla fine lo stack è tornato bilanciato. Nella vista «Memoria» vedi 0x11 a 0x08FD, 0x22 a 0x08FC e l\'indirizzo di ritorno a 0x08FA–0x08FB.',
    },
    {
      id: 'm04-recursion', type: 'PREDICT', title: 'Quanto stack mangia la ricorsione',
      text: 'La funzione somma(n) calcola 0 + 1 + … + n chiamando sé stessa. Nel compilatore del corso ogni chiamata mette sullo stack l\'argomento (1 byte), l\'indirizzo di ritorno (2 byte) e il frame pointer Y salvato (2 byte). Prevedi il risultato, i byte di stack per livello di chiamata e lo stack massimo usato, contando anche i 2 byte della chiamata a main.',
      program: `#include <avr/io.h>
#include <stdint.h>

uint8_t somma(uint8_t n) {
    if (n == 0) return 0;
    return n + somma(n - 1);
}

int main(void) {
    GPIOR0 = somma(10);
    while (1) { }
}`,
      ms: 1,
      ask: [
        { label: 'Valore scritto in GPIOR0', value: m => m.debugOut[0] },
        { label: 'Byte di stack per livello di chiamata', value: (m, P) => (P.stackUsed(m) - 2) / 11 },
        { label: 'Stack massimo usato (byte)', value: (m, P) => P.stackUsed(m) },
      ],
      hints: ['somma(10) chiama somma(9), …, fino a somma(0): quante chiamate sono attive insieme nel punto più profondo?', 'Ci sono 11 livelli (da 10 a 0), ciascuno da 1 + 2 + 2 byte.', '55; 5 byte per livello; 11 × 5 + 2 = 57 byte.'],
      explain: 'Lo stack cresce linearmente con n: somma(200) chiederebbe più di 1 KB. Una versione con un ciclo usa una quantità di stack costante e calcola lo stesso valore. Per questo le regole di codifica per sistemi critici (MISRA C, x03) vietano la ricorsione.',
    },
    {
      id: 'm04-write', type: 'WRITE', title: 'Una subroutine educata',
      text: 'Completa la subroutine «triplo»: riceve un valore in r24 e lo restituisce triplicato (modulo 256) in r24. Il chiamante tiene un dato importante in r25 (0x5A) e si aspetta di ritrovarlo intatto: se ti serve un registro di appoggio, salvalo e ripristinalo. Il banco di prova mette i due valori in GPIOR1 e GPIOR2 e controlla i tre byte scritti in GPIOR0 e che lo stack torni bilanciato.',
      starter: `#include <avr/io.h>

int main(void) {
    asm("ldi r25, 0x5a\\n\\t"     // dato del chiamante: deve sopravvivere
        "in r24, 0x2a\\n\\t"      // primo valore da GPIOR1
        "rcall triplo\\n\\t"
        "out 0x1e, r24\\n\\t"
        "in r24, 0x2b\\n\\t"      // secondo valore da GPIOR2
        "rcall triplo\\n\\t"
        "out 0x1e, r24\\n\\t"
        "out 0x1e, r25\\n\\t"     // deve essere ancora 0x5a
        "rjmp fine_m04w\\n\\t"
        "triplo:\\n\\t"
        // r24 = 3 * r24, preservando r25
        "ret\\n\\t"
        "fine_m04w:");
    while (1) { }
}`,
      solution: `#include <avr/io.h>

int main(void) {
    asm("ldi r25, 0x5a\\n\\t"     // dato del chiamante: deve sopravvivere
        "in r24, 0x2a\\n\\t"      // primo valore da GPIOR1
        "rcall triplo\\n\\t"
        "out 0x1e, r24\\n\\t"
        "in r24, 0x2b\\n\\t"      // secondo valore da GPIOR2
        "rcall triplo\\n\\t"
        "out 0x1e, r24\\n\\t"
        "out 0x1e, r25\\n\\t"     // deve essere ancora 0x5a
        "rjmp fine_m04w\\n\\t"
        "triplo:\\n\\t"
        "push r25\\n\\t"          // salva il registro d'appoggio
        "mov r25, r24\\n\\t"
        "add r24, r25\\n\\t"      // 2x
        "add r24, r25\\n\\t"      // 3x
        "pop r25\\n\\t"           // ripristina
        "ret\\n\\t"
        "fine_m04w:");
    while (1) { }
}`,
      scenarios: [[5, 100], [200, 1], [85, 86]].map(([a, b]) => ({
        name: `valori ${a} e ${b}`, ms: 1, setup: inputs(a, b),
        check: (m, ref) => { const want = [(3 * a) & 0xFF, (3 * b) & 0xFF, 0x5A]; return [
          [same(m.debugOut, want), `GPIOR0 riceve ${seq(want)}`, seq(m.debugOut)],
          [m.cpu.sp === ref.cpu.sp, 'Stack bilanciato alla fine', '0x' + m.cpu.sp.toString(16)]]; },
      })),
      hints: ['3·x = x + x + x: ti serve una copia di x in un altro registro mentre sommi.', 'Se usi r25 come copia, salvalo con PUSH all\'inizio della subroutine e ripristinalo con POP prima di RET.', 'push r25 / mov r25, r24 / add r24, r25 / add r24, r25 / pop r25 / ret.'],
      explain: 'Anche usare r0 (registro temporaneo, sporcabile per convenzione) come copia è corretto, e risparmia PUSH e POP (4 cicli). Il salvataggio dei registri è il «contratto» fra chiamante e chiamato: se la subroutine lo viola, il bug compare nel chiamante, spesso molto lontano.',
    },
    {
      id: 'm04-debug', type: 'DEBUG', title: 'Il ritorno nel vuoto', final: true,
      text: 'La subroutine «media» calcola (a + b) / 2 senza perdere il riporto e deve lasciare intatti r16 e r17 del chiamante. Invece il programma scrive valori sbagliati e poi salta chissà dove. Il banco di prova mette a e b in GPIOR1 e GPIOR2; in GPIOR0 devono arrivare la media, a e b. Trova e correggi l\'errore nello stack.',
      starter: `#include <avr/io.h>

int main(void) {
    asm("in r16, 0x2a\\n\\t"      // a
        "in r17, 0x2b\\n\\t"      // b
        "rcall media\\n\\t"
        "out 0x1e, r24\\n\\t"     // media
        "out 0x1e, r16\\n\\t"     // a, intatto
        "out 0x1e, r17\\n\\t"     // b, intatto
        "rjmp fine_m04d\\n\\t"
        "media: push r16\\n\\t"
        "push r17\\n\\t"
        "add r16, r17\\n\\t"      // somma a 9 bit: il nono bit va in C
        "ror r16\\n\\t"           // C entra nel bit 7: (a + b) / 2
        "mov r24, r16\\n\\t"
        "pop r16\\n\\t"
        "ret\\n\\t"
        "fine_m04d:");
    while (1) { }
}`,
      solution: `#include <avr/io.h>

int main(void) {
    asm("in r16, 0x2a\\n\\t"      // a
        "in r17, 0x2b\\n\\t"      // b
        "rcall media\\n\\t"
        "out 0x1e, r24\\n\\t"     // media
        "out 0x1e, r16\\n\\t"     // a, intatto
        "out 0x1e, r17\\n\\t"     // b, intatto
        "rjmp fine_m04d\\n\\t"
        "media: push r16\\n\\t"
        "push r17\\n\\t"
        "add r16, r17\\n\\t"      // somma a 9 bit: il nono bit va in C
        "ror r16\\n\\t"           // C entra nel bit 7: (a + b) / 2
        "mov r24, r16\\n\\t"
        "pop r17\\n\\t"           // in ordine inverso alle PUSH
        "pop r16\\n\\t"
        "ret\\n\\t"
        "fine_m04d:");
    while (1) { }
}`,
      // a resta sotto 64: con lo starter RET salta a (a << 8), che deve cadere dentro la Flash emulata
      scenarios: [[10, 20], [40, 250], [63, 63], [0, 1]].map(([a, b]) => ({
        name: `a = ${a}, b = ${b}`, ms: 2, setup: inputs(a, b),
        check: m => { const want = [(a + b) >> 1, a, b]; return [
          [same(m.debugOut, want), `GPIOR0 riceve ${seq(want)}`, seq(m.debugOut.slice(0, 8)) + (m.debugOut.length > 8 ? '…' : '')],
          [!m.cpu.halted && m.resets.length === 0 && m.cpu.pc * 2 < m.program.bytes.length, 'Il programma resta nel suo ciclo finale', m.cpu.halted ? 'fermato: ' + m.cpu.haltReason : 'PC = 0x' + (m.cpu.pc * 2).toString(16)]]; },
      })),
      hints: ['Conta le PUSH e le POP della subroutine: RET prende dallo stack quello che trova in cima.', 'Ci sono due PUSH e una sola POP: RET usa come indirizzo di ritorno il valore di r16 salvato. E l\'unica POP riprende il valore sbagliato.', 'Prima di RET: pop r17 e poi pop r16, in ordine inverso alle PUSH.'],
      explain: 'Con una POP in meno RET trasforma un dato (il valore di a) in un indirizzo: il programma salta in un punto qualsiasi della Flash. Sul chip vero il sintomo cambia con i dati, il che rende questi bug intermittenti. Nota anche il trucco ADD + ROR: il riporto della somma a 9 bit rientra nel bit 7, così (40 + 250) / 2 = 145 è esatto anche se 290 non sta in un byte.',
    },
  ],
  next: 'Lo stack torna negli interrupt (p04: il PC salvato e SREG da salvare a mano), nel codice di avvio e nella mappa di memoria (c04), nei task di un RTOS, ognuno con il proprio stack (r04), e nella misura dello stack nel caso peggiore (q02).',
});

ESE.layer({
  id: 'm05', domain: 2, title: 'Memory-mapped I/O e come si legge un datasheet', en: 'Memory-mapped I/O and how to read a datasheet',
  requires: ['m04'],
  objectives: [
    'Spiegare il memory-mapped I/O: una periferica si comanda leggendo e scrivendo indirizzi.',
    'Usare i due indirizzi di un registro (I/O e dati) e scegliere fra IN/OUT, SBI/CBI, LDS/STS.',
    'Orientarsi nel datasheet dell\'ATmega328P: capitoli, Register Description, Register Summary, caratteristiche elettriche.',
    'Comandare un pin solo con gli indirizzi presi dal datasheet, senza i nomi dell\'header.',
  ],
  observe: {
    text: 'Questo programma accende il LED su D13 senza usare nessun nome di registro: solo indirizzi letti nel datasheet. Eseguilo e guarda nella vista «Registri» DDRB e PORTB cambiare, e il pin D13 salire.',
    program: `#include <avr/io.h>

int main(void) {
    asm("sbi 0x04, 5\\n\\t"   // I/O 0x04 = DDRB: PB5 in uscita
        "sbi 0x05, 5");       // I/O 0x05 = PORTB: PB5 a 1
    while (1) { }
}`,
  },
  theory: `## Le periferiche sono indirizzi
Nell'ATmega328P timer, porte, ADC, seriale non hanno istruzioni dedicate: ciascuna periferica espone dei **registri** che stanno nello spazio dati, accanto alla SRAM. Scrivere un byte all'indirizzo di PORTB cambia i pin; leggere l'indirizzo di PINB restituisce il loro livello. È il **memory-mapped I/O**, lo schema usato anche dagli ARM Cortex-M e dalla maggior parte dei microcontrollori.

Un registro di periferica **non è memoria**:

- leggere può avere effetti (leggere UDR0 toglie il byte dalla coda di ricezione della seriale);
- scrivere può non «restare» (scrivere 1 in PINx inverte il pin; scrivere 1 in un flag d'interrupt lo azzera);
- il valore può cambiare da solo (un contatore che avanza, un pin che un pulsante tira giù).

Per questo in C gli accessi ai registri devono passare per puntatori **volatile** (c03): il compilatore non può eliminarli né riordinarli.

## Due indirizzi per lo stesso registro
I primi 64 registri di I/O hanno due indirizzi (capitolo «AVR Memories», «I/O Memory»):

\`\`\`
indirizzo dati = indirizzo I/O + 0x20
PORTB:  I/O 0x05  →  dati 0x25
SREG:   I/O 0x3F  →  dati 0x5F
\`\`\`

e istruzioni diverse a seconda della zona:

- I/O 0x00–0x1F: **SBI**, **CBI** (un bit, 2 cicli), **SBIS**, **SBIC** (salta se il bit è 1/0), oltre a IN/OUT;
- I/O 0x00–0x3F: **IN**, **OUT** (1 ciclo);
- tutto lo spazio dati, compreso l'I/O esteso 0x60–0xFF (per esempio ADCSRA a 0x7A, UDR0 a 0xC6): solo **LDS/STS** (2 cicli) o LD/ST con puntatore.

SBI e CBI sono anche **atomiche**: un interrupt non può inserirsi a metà. Per un registro dell'I/O esteso, cambiare un bit richiede lettura, modifica e scrittura, tre istruzioni interrompibili (r03).

Nell'header \`<avr/io.h>\` della avr-libc, \`PORTB\` è definito come \`_SFR_IO8(0x05)\`: una macro che diventa un accesso volatile all'indirizzo dati 0x25. avr-gcc, vedendo un indirizzo costante nella zona bassa, genera da solo SBI/CBI/IN/OUT.

## Come è fatto il datasheet
Il datasheet dell'ATmega328P (Microchip DS40002061) ha diverse centinaia di pagine, ma un ordine preciso:

- **Features** e **Pin Configurations**: il riassunto e la piedinatura;
- **AVR CPU Core**, **AVR Memories**, **System Clock**, **Power Management**, **System Control and Reset**, **Interrupts**: il nucleo;
- un capitolo per periferica (**I/O-Ports**, i timer, **USART**, **SPI**, **TWI**, **Analog-to-Digital Converter**…): ognuno con una descrizione di funzionamento, i diagrammi temporali e alla fine la **Register Description**;
- **Electrical Characteristics**: massimi assoluti, caratteristiche in continua, tempi; seguono i grafici tipici;
- **Register Summary**, **Instruction Set Summary**, informazioni d'ordine, contenitori, **errata** e storia delle revisioni.

Nella **Register Description** ogni registro ha nome, indirizzo (I/O e dati), e per ogni bit: nome, accesso (R, W, R/W) e **valore iniziale** dopo il reset. Regole di lettura importanti:

- i bit **riservati** (reserved) vanno scritti a 0 e letti senza fare affidamento sul valore;
- la frase «written to logic one» va letta alla lettera: alcuni flag si azzerano scrivendoci 1;
- le note a piè di tabella contano quanto la tabella;
- per i valori elettrici contano le **condizioni** (temperatura, VCC, corrente) indicate nella riga: un valore «tipico» non è garantito, uno «min/max» sì.

> L'emulatore conosce i registri del 328P dalla descrizione del dispositivo generata dalla avr-libc, la stessa usata da avr-gcc: indirizzi e nomi dei bit sono quelli veri. Il comportamento delle periferiche è modellato come descritto in docs/FEDELTA.md: dove è semplificato, lo dice.`,
  schematic: `
   Spazio dati          Istruzioni utilizzabili
   0x0000 ┌──────────┐
          │ r0–r31   │  (operandi delle istruzioni)
   0x0020 ├──────────┤  ◄── I/O 0x00: SBI CBI SBIS SBIC IN OUT LDS STS
          │ PINB DDRB│      (PINB 0x23, DDRB 0x24, PORTB 0x25)
          │ PORTB …  │
   0x0040 ├──────────┤  ◄── I/O 0x20: IN OUT LDS STS
          │ … SREG   │      (SREG 0x5F)
   0x0060 ├──────────┤  ◄── I/O esteso: solo LDS STS LD ST
          │ ADCSRA … │      (ADCSRA 0x7A, UDR0 0xC6)
   0x0100 ├──────────┤
          │  SRAM    │
   0x08FF └──────────┘`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «AVR Memories», paragrafo «I/O Memory»', what: 'zone di I/O, istruzioni utilizzabili, differenza di 0x20 fra indirizzo I/O e indirizzo dati' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «Register Summary»', what: 'tutti i registri con indirizzo I/O, indirizzo dati e nomi dei bit' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «I/O-Ports», «Register Description» (PORTB, DDRB, PINB, PORTD, DDRD, PIND)', what: 'formato di una descrizione di registro: bit, accesso, valore iniziale' },
  ],
  terms: { 'I/O mappato in memoria': 'memory-mapped I/O', 'registro di periferica': 'peripheral register', 'spazio di I/O': 'I/O space', 'bit riservato': 'reserved bit', 'valore iniziale': 'initial value', 'riepilogo dei registri': 'register summary', 'foglio errata': 'errata sheet', 'atomico': 'atomic' },
  exercises: [
    {
      id: 'm05-datasheet', type: 'DATASHEET', title: 'Due indirizzi per ogni registro',
      text: 'Usa il «Register Summary» del datasheet (o la vista «Registri» del banco). Per IN/OUT/SBI/CBI serve l\'indirizzo I/O, per LDS/STS l\'indirizzo dati.',
      ask: [
        { label: 'Indirizzo I/O di PORTB (per OUT/SBI)', value: () => regAddr('PORTB') - 0x20 },
        { label: 'Indirizzo I/O di PIND (per IN/SBIC)', value: () => regAddr('PIND') - 0x20 },
        { label: 'Indirizzo dati di ADCSRA (per LDS/STS)', value: () => regAddr('ADCSRA') },
        { label: 'Indirizzo I/O di SREG', value: () => regAddr('SREG') - 0x20 },
      ],
      hints: ['Nel Register Summary l\'indirizzo fra parentesi è quello nello spazio dati.', 'Indirizzo I/O = indirizzo dati − 0x20, ma solo fino all\'indirizzo dati 0x5F; ADCSRA è più in alto.', 'PORTB 0x05, PIND 0x09, ADCSRA 0x7A (nessun indirizzo I/O), SREG 0x3F.'],
      explain: 'ADCSRA non ha indirizzo I/O: un SBI su di lui non è codificabile e il compilatore usa LDS, ORI, STS. Per PORTB e PIND, invece, avr-gcc genera istruzioni a un solo bit.',
    },
    {
      id: 'm05-predict', type: 'PREDICT', title: 'Indirizzi diversi, stesso registro',
      text: 'Il programma usa sia indirizzi I/O sia indirizzi dati per la porta B. Prevedi i registri e i pin alla fine.',
      program: `#include <avr/io.h>

int main(void) {
    asm("ldi r16, 0x0f\\n\\t"
        "out 0x04, r16\\n\\t"     // DDRB (I/O 0x04)
        "ldi r16, 0x05\\n\\t"
        "sts 0x25, r16\\n\\t"     // PORTB con l'indirizzo dati
        "sbi 0x05, 3\\n\\t"       // PORTB, bit 3
        "cbi 0x05, 0\\n\\t"       // PORTB, bit 0
        "ldi r16, 0x02\\n\\t"
        "out 0x03, r16");         // PINB: scrivere 1 inverte il bit di PORTB
    while (1) { }
}`,
      ms: 1,
      ask: [
        { label: 'DDRB alla fine (es. 0x3C)', value: m => m.reg('DDRB') },
        { label: 'PORTB alla fine (es. 0x3C)', value: m => m.reg('PORTB') },
        { label: 'Livello di D9 / PB1 (0 o 1)', value: (m, P) => P.levelAt(m, 'B1', 1) },
        { label: 'Livello di D8 / PB0 (0 o 1)', value: (m, P) => P.levelAt(m, 'B0', 1) },
      ],
      hints: ['STS all\'indirizzo dati 0x25 scrive lo stesso registro di OUT all\'indirizzo I/O 0x05.', 'PORTB: 0x05 → bit 3 a 1 → bit 0 a 0 → bit 1 invertito dalla scrittura in PINB.', 'DDRB = 0x0F; PORTB = 0x05 → 0x0D → 0x0C → 0x0E; PB1 = 1, PB0 = 0.'],
      explain: 'Scrivere 1 in un bit di PINx inverte il bit di PORTx (capitolo «I/O-Ports», «Toggling the Pin»): è l\'esempio più chiaro di registro che non si comporta come memoria. Attenzione a non usare SBI su PINx: per evitare sorprese si scrive l\'intero byte con OUT.',
    },
    {
      id: 'm05-write', type: 'WRITE', title: 'Quattro uscite senza nomi',
      text: 'Il banco di prova mette un byte in GPIOR1 (I/O 0x2A). Con istruzioni assembly e soli indirizzi presi dal datasheet, configura PB0–PB3 (D8–D11) come uscite, lascia ingressi gli altri pin della porta B, e copia su PB0–PB3 i 4 bit bassi del byte (PB4–PB7 di PORTB a 0).',
      starter: `#include <avr/io.h>

int main(void) {
    asm("in r16, 0x2a\\n\\t"      // il byte da GPIOR1
        // configura DDRB e scrivi PORTB con gli indirizzi del datasheet
        "nop");
    while (1) { }
}`,
      solution: `#include <avr/io.h>

int main(void) {
    asm("in r16, 0x2a\\n\\t"      // il byte da GPIOR1
        "andi r16, 0x0f\\n\\t"    // solo i 4 bit bassi
        "ldi r17, 0x0f\\n\\t"
        "out 0x04, r17\\n\\t"     // DDRB: PB0-PB3 uscite
        "out 0x05, r16");         // PORTB
    while (1) { }
}`,
      forbid: [[/\bDDR[BCD]\b|\bPORT[BCD]\b|\bPIN[BCD]\b/, 'In questo esercizio usa gli indirizzi del datasheet, non i nomi dell\'header: i nomi li userai da p01.']],
      scenarios: [0x5A, 0xF3, 0x00, 0x0F].map(v => ({
        name: `GPIOR1 = ${hex2(v)}`, ms: 1, setup: inputs(v),
        check: (m, ref, P) => {
          const lv = [0, 1, 2, 3].reduce((x, b) => x | (P.levelAt(m, 'B' + b, 1) << b), 0);
          return [[m.reg('DDRB') === 0x0F, 'DDRB = 0x0F', hex2(m.reg('DDRB'))], [m.reg('PORTB') === (v & 0x0F), `PORTB = ${hex2(v & 0x0F)}`, hex2(m.reg('PORTB'))],
            [lv === (v & 0x0F), `Livelli di PB3…PB0 = ${(v & 0x0F).toString(2).padStart(4, '0')}`, lv.toString(2).padStart(4, '0')]];
        },
      })),
      hints: ['Ti servono gli indirizzi I/O di DDRB e PORTB e un modo per azzerare i 4 bit alti del byte.', 'DDRB è all\'indirizzo I/O 0x04, PORTB a 0x05; ANDI con 0x0F tiene solo i 4 bit bassi (ANDI vuole un registro da r16 in su).', 'andi r16, 0x0f / ldi r17, 0x0f / out 0x04, r17 / out 0x05, r16.'],
      explain: 'È esattamente quello che fa il compilatore per «DDRB = 0x0F; PORTB = x & 0x0F;». Da p01 userai i nomi dell\'header, che rendono il codice leggibile e portabile fra i modelli della famiglia; ma sapere che dietro ogni nome c\'è un indirizzo serve quando si legge un disassemblato o si scrive un driver per un chip nuovo.',
    },
    {
      id: 'm05-button', type: 'WRITE', title: 'Un pulsante letto dal datasheet', final: true,
      text: 'Un pulsante collega D2 (PD2) a massa. Scrivi in assembly, con soli indirizzi del datasheet, un ciclo infinito che: abilita il pull-up interno di PD2 (PD2 resta un ingresso, PORTD bit 2 a 1), configura PB5 (D13) come uscita, e accende D13 quando il pulsante è premuto (PD2 basso), lo spegne quando è rilasciato. Il collaudo prova il pin scollegato, il pulsante tenuto premuto e una pressione a metà esecuzione.',
      starter: `#include <avr/io.h>

int main(void) {
    asm("sbi 0x04, 5\\n\\t"       // DDRB: PB5 in uscita
        "sbi 0x05, 5\\n\\t"       // PORTB: LED acceso
        // abilita il pull-up di PD2 e scrivi il ciclo di lettura
        "nop");
    while (1) { }
}`,
      solution: `#include <avr/io.h>

int main(void) {
    asm("sbi 0x04, 5\\n\\t"           // DDRB: PB5 in uscita
        "sbi 0x0b, 2\\n\\t"           // PORTD: pull-up su PD2
        "leggi: sbic 0x09, 2\\n\\t"   // PIND bit 2: salta se è 0 (premuto)
        "rjmp spento\\n\\t"
        "sbi 0x05, 5\\n\\t"           // premuto: LED acceso
        "rjmp leggi\\n\\t"
        "spento: cbi 0x05, 5\\n\\t"   // rilasciato: LED spento
        "rjmp leggi");
    while (1) { }
}`,
      forbid: [[/\bDDR[BCD]\b|\bPORT[BCD]\b|\bPIN[BCD]\b/, 'In questo esercizio usa gli indirizzi del datasheet, non i nomi dell\'header.']],
      scenarios: [
        { name: 'Pin scollegato: il pull-up lo tiene alto', ms: 5,
          check: (m, ref, P) => [[P.levelAt(m, 'D13', 4) === 0, 'D13 spento con il pulsante rilasciato', P.levelAt(m, 'D13', 4)],
            [(m.reg('PORTD') & 0x04) && !(m.reg('DDRD') & 0x04), 'PD2 ingresso con pull-up (DDRD bit 2 = 0, PORTD bit 2 = 1)', `DDRD ${hex2(m.reg('DDRD'))}, PORTD ${hex2(m.reg('PORTD'))}`],
            [!m.cpu.diagnostics.some(d => d.kind === 'flottante' && d.pin === 'D2'), 'PD2 non è flottante', m.cpu.diagnostics.some(d => d.kind === 'flottante' && d.pin === 'D2') ? 'flottante' : 'ok'],
            [m.reg('DDRB') === 0x20, 'Solo PB5 in uscita sulla porta B', hex2(m.reg('DDRB'))]] },
        { name: 'Pulsante tenuto premuto', ms: 5, setup: m => m.drive('D2', 0),
          check: (m, ref, P) => [[P.levelAt(m, 'D13', 4) === 1, 'D13 acceso con il pulsante premuto', P.levelAt(m, 'D13', 4)]] },
        { name: 'Pressione da 5 a 10 ms', ms: 15, setup: m => m.press('D2', 5, { holdMs: 5 }),
          check: (m, ref, P) => {
            const a = P.levelAt(m, 'D13', 3), b = P.levelAt(m, 'D13', 8), c = P.levelAt(m, 'D13', 13);
            const e = P.firstEdgeAfter(m, 'D13', 5, 1), lag = e === null ? Infinity : Math.round((e - 5) * m.fcpu / 1000);
            return [[a === 0 && b === 1 && c === 0, 'D13: spento, acceso durante la pressione, di nuovo spento', `${a} ${b} ${c}`],
              [lag <= 16, 'D13 segue il pulsante entro 1 µs', Number.isFinite(lag) ? lag + ' cicli' : 'nessun fronte']];
          } },
      ],
      hints: ['Ti servono gli indirizzi I/O di DDRB, PORTB, PORTD e PIND: sono tutti sotto 0x20, quindi puoi usare SBI, CBI e SBIC.', 'PORTD è 0x0B, PIND 0x09. SBIC salta l\'istruzione successiva se il bit è 0: usalo per scegliere fra «accendi» e «spegni», poi torna a leggere con RJMP.', 'sbi 0x0b, 2 / leggi: sbic 0x09, 2 / rjmp spento / sbi 0x05, 5 / rjmp leggi / spento: cbi 0x05, 5 / rjmp leggi.'],
      explain: 'Un giro del ciclo dura 6 o 7 cicli, quindi il LED segue il pulsante in circa mezzo microsecondo. Il pull-up interno evita l\'ingresso flottante; il rimbalzo del pulsante vero, qui assente, lo tratterai in p02 e s03. Questo è il polling nella sua forma più pura: la CPU non fa altro che guardare il pin (r01).',
    },
  ],
  next: 'Da p01 in poi userai i nomi dei registri dell\'header (DDRB, PORTB) in C, e in c03 vedrai come diventano puntatori volatile a questi stessi indirizzi. Il metodo di lettura del datasheet torna in ogni periferica e in q03.',
});
})(typeof globalThis !== 'undefined' ? globalThis : this);
