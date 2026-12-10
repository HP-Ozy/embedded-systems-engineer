# Scrivere uno strato del curriculum

Uno **strato** (layer) è un'unità didattica: teoria, schema, riferimenti al datasheet, un banco interattivo, esercizi verificati in modo deterministico, un esperimento facoltativo sul banco fisico. Gli esempi completi da cui partire sono `curriculum/01-electronics.js` (esercizi sui circuiti) e `curriculum/04-drivers.js` (esercizi sul firmware).

Ogni dominio ha il suo file `curriculum/NN-nome.js`; gli strati si registrano con `ESE.layer({...})`. Il collaudo `node validation/run.js curriculum` controlla tutto in automatico.

## Il ciclo didattico

Ogni concetto attraversa lo stesso ciclo, e i campi dello strato lo seguono:

| Passo | Campo |
|---|---|
| 1. Osservare il fenomeno | `observe` (testo + circuito con cursori, oppure programma da eseguire nel banco di lavoro) |
| 2. Capire il principio | `theory`, `schematic`, `datasheet`, `terms` |
| 3. Prevedere | esercizi `PREDICT` |
| 4–6. Scrivere, eseguire, osservare registri/memoria/segnali | esercizi `WRITE`, `TIMING`, `OPTIMIZE` nel banco di lavoro |
| 7–8. Collegare l'hardware e misurare | `lab`, esercizi `MEASURE` |
| 9–10. Guasto, diagnosi, correzione | esercizi `FAULT`, `DEBUG`, `REPAIR` |

## Campi dello strato

```js
ESE.layer({
  id: 'p01',                 // lettera del dominio + due cifre
  domain: 4,                 // 1..12, vedi ESE.curriculum.DOMAINS
  title: 'GPIO in uscita', en: 'GPIO output',
  requires: ['e03', 'c02'],  // prerequisiti diretti
  objectives: ['...', '...'],
  observe: { text, circuit?: { parts, sliders, meters }, program?: 'codice C' },
  theory: `testo`,           // formato descritto sotto
  schematic: `disegno ASCII`,
  datasheet: [{ doc, ref, what }],
  terms: { 'termine italiano': 'English term' },
  exercises: [ ... ],
  lab: { needs: [id inventario], safety: [...], steps: [...], measure: [{ key, label, unit }], compare: m => [frasi] },
  next: `a cosa servirà negli strati successivi`,
});
```

**Lo stato è calcolato, non dichiarato.** Uno strato è *completo* se ha teoria (più di 400 caratteri), almeno 2 obiettivi, uno schema o un riferimento al datasheet, almeno 3 esercizi di almeno 2 tipi diversi, almeno 2 indizi per esercizio e una sfida finale (`final: true`). Se ha almeno un esercizio è *parziale*, altrimenti è *teoria*.

### Formato della teoria
- `## Titolo` per i paragrafi; righe vuote fra i blocchi.
- `- voce` per gli elenchi; `**grassetto**`; `` `codice` ``.
- blocchi di codice fra tre apici inversi.
- `> nota` per i riquadri di avvertenza. Usali per dire **dove la simulazione semplifica la realtà**.

### Riferimenti al datasheet
Cita capitoli e tabelle **per titolo** («capitolo "I/O-Ports", paragrafo "Toggling the Pin"), non per numero: i numeri cambiano fra le revisioni del documento. Non inventare registri, indirizzi, tempi o valori elettrici. Se un valore non è verificabile, non va usato in un esercizio.

## Tipi di esercizio e come si verificano

Tutti gli esercizi hanno `id` (che inizia con l'id dello strato e un trattino), `type`, `title`, `text`, `hints` (dal più vago al più preciso: l'ultimo quasi la soluzione), `explain` (mostrato dopo il superamento) e facoltativamente `final: true`.

### Firmware: WRITE, DEBUG, FAULT, TIMING, OPTIMIZE, INTEGRATE, BUILD
```js
{ starter: 'codice iniziale', solution: 'soluzione di riferimento',
  require: [[/regex/, 'messaggio se manca']], forbid: [[/regex/, 'messaggio se c\'è']],
  scenarios: [{ name, ms, setup: m => {...}, everyMs?, during?: (m, t) => {...},
                check: (m, ref, P, compiled) => [[ok, 'cosa si controlla', valoreOttenuto], ...],
                allowDiag?: ['cortocircuito'] }],
  limits?: { flash, ram, stack } }
```
- Il programma dello studente e la soluzione girano **negli stessi scenari**; `ref` è l'emulatore della soluzione, utile per confrontare sequenze.
- Usa **più scenari** con ingressi diversi, casi limite e guasti iniettati, così un risultato scritto a mano non passa.
- Il collaudo pretende che la soluzione passi e che lo starter **non** passi.
- `m` è un `ESE.Atmega328p`; `P` è `ESE.probe`. Strumenti utili:
  - `m.reg('PORTB')`, `m.level('D13')`, `m.drive('D2', 0)`, `m.analog[0] = 2.5` (volt sull'ingresso ADC0, anche funzione del tempo `t => ...` in secondi), `m.press('D2', atMs, { bounces, holdMs })`, `m.uartSend('testo', 9600)`, `m.atMs(ms, m => ...)`, `m.setVcc(v)`, `m.uartText()`, `m.debugOut` (byte scritti in GPIOR0), `m.irqLog`, `m.resets`.
  - `P.signal(m, 'B1', fromMs, toMs)` → `{ freqHz, periodMs, dutyPct, highMs, jitterUs }`; `P.levelAt`, `P.edges`, `P.pulses`, `P.firstEdgeAfter`, `P.uartLines`, `P.irqLatencyCycles`, `P.isrDurationCycles`, `P.stackUsed`, `P.variable(m, 'nome')`, `P.fmt(v, decimali)`.
  - I nomi dei pin sono `'B5'` oppure i nomi Arduino `'D13'`, `'A0'`.

### Domande: PREDICT, MEASURE, DATASHEET
```js
{ program?: 'codice C', ms?, setup?, ask: [{ label, value: (m, P) => numero, tol?, rel?, kind?: 'text' }] }
```
- Con `program` il valore atteso si calcola **eseguendo** il programma nell'emulatore.
- Senza `program` `value()` si calcola con il simulatore di circuiti o con una formula; per DATASHEET restituisce il valore del documento.

### Circuiti: WIRE, REPAIR (anche MEASURE sul banco)
```js
{ choices: [{ key, label, unit?, options: [...] }], starterChoices, solutionChoices,
  build: scelte => netlist, goal: (soluzione, scelte) => [[ok, 'criterio', ottenuto]] }
```
La netlist è quella di `ESE.Circuit` (`R`, `V`, `I`, `SW`, `D` con `model`, `NMOS`, `C`, `L`).

## Il compilatore didattico ese-cc

Le soluzioni devono compilare sia con **ese-cc** (nel browser) sia con **avr-gcc** (nella CI). ese-cc compila un sottoinsieme del C99 con le dimensioni di avr-gcc (`char` 8 bit con segno, `int` 16, `long` 32, puntatori 16). Non supporta: `float`/`double`, `long long`, `goto`, campi di bit, funzioni variadiche, VLA. Supporta struct/union/enum/typedef, puntatori a funzione, `ISR()`, `PROGMEM` con `pgm_read_byte/word`, `static`, `switch`, `asm("...")`, `_delay_ms/_delay_us` con argomento costante, `wdt_enable`, `sei/cli`. Header disponibili: `avr/io.h`, `avr/interrupt.h`, `avr/pgmspace.h`, `avr/wdt.h`, `avr/sleep.h`, `util/delay.h`, `stdint.h`, `stdbool.h`, `stddef.h` (con `NULL`, `size_t`, `offsetof`). Dettagli in [COMPILATORE.md](COMPILATORE.md). Le API Arduino non esistono: il compilatore lo spiega allo studente.

## Coerenza dei prerequisiti

`ESE.curriculum.CONCEPTS` associa costrutti del codice allo strato che li insegna (per esempio `ISR(` → p04, `volatile` → c03). Se una soluzione, un programma o il programma di `observe` usa un concetto, lo strato deve essere quello che lo insegna o averlo fra i prerequisiti, anche indiretti. Il collaudo lo controlla.
