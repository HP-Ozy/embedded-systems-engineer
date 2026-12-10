// Dominio 1 — Fisica ed elettronica (strati e01–e07).
// Tutte le risposte attese sono calcolate dal simulatore di circuiti (engine/circuits/circuit.js), non scritte a mano.
'use strict';
(function (G) {
const ESE = G.ESE;
const { E12 } = ESE.curriculum;
const solve = parts => new ESE.Circuit(parts).dc();

ESE.layer({
  id: 'e01', domain: 1, title: 'Tensione, corrente, resistenza, potenza', en: 'Voltage, current, resistance, power',
  requires: [],
  objectives: [
    'Distinguere tensione (differenza di potenziale tra due nodi) e corrente (flusso di carica in un ramo).',
    'Usare la legge di Ohm V = R·I in tutte e tre le forme.',
    'Calcolare la potenza dissipata P = V·I = R·I² e scegliere la potenza nominale di un resistore.',
    'Leggere i massimi assoluti di un componente e capire perché non vanno mai raggiunti.',
  ],
  observe: {
    text: 'Una pila alimenta un resistore. Muovi il cursore della resistenza e osserva come cambiano corrente e potenza: la tensione ai capi resta quella della pila, la corrente no.',
    circuit: {
      parts: [{ id: 'V1', type: 'V', a: 'p', b: '0', value: 9 }, { id: 'R1', type: 'R', a: 'p', b: '0', value: 470, watt: 0.25 }],
      sliders: [{ part: 'R1', key: 'value', label: 'R1', unit: 'Ω', min: 100, max: 4700, step: 10 }, { part: 'V1', key: 'value', label: 'V1', unit: 'V', min: 1, max: 12, step: 0.5 }],
      meters: [{ kind: 'V', node: 'p', label: 'Tensione su R1' }, { kind: 'I', part: 'R1', label: 'Corrente in R1' }, { kind: 'P', part: 'R1', label: 'Potenza in R1' }],
    },
  },
  theory: `## Tre grandezze, due punti di vista
La **tensione** (voltage, V) è una differenza di potenziale fra **due nodi**: non ha senso dire «la tensione di un filo», ha senso dire «la tensione fra questo nodo e la massa». Si misura in volt mettendo il voltmetro **in parallelo**.

La **corrente** (current, I) è la carica che attraversa una sezione di un ramo ogni secondo: 1 A = 1 C/s. Si misura in ampere aprendo il circuito e mettendo l'amperometro **in serie**. Per convenzione scorre dal + al − all'esterno del generatore; gli elettroni, che hanno carica negativa, si muovono in verso opposto, a pochi decimi di millimetro al secondo: ciò che viaggia veloce è il campo elettrico, non il singolo elettrone.

La **resistenza** (R, ohm Ω) dice quanta tensione serve per far passare una certa corrente.

## Legge di Ohm
Per un resistore ideale:

\`\`\`
V = R · I        I = V / R        R = V / I
\`\`\`

Con 9 V su 470 Ω: I = 9 / 470 = 19,1 mA.

## Potenza
Un resistore trasforma energia elettrica in calore:

\`\`\`
P = V · I = R · I² = V² / R
\`\`\`

Ogni resistore ha una **potenza nominale** (power rating): 1/4 W per i comuni resistori da breadboard. In pratica si sta sotto il 50–70 % del valore nominale (derating), perché il componente scalda e la sua resistenza deriva.

## Massimi assoluti
I datasheet riportano gli **Absolute Maximum Ratings**: valori oltre i quali il componente può guastarsi. Non sono condizioni di lavoro. Per l'ATmega328P, ad esempio, la corrente continua per pin di I/O ha un massimo assoluto di 40 mA, ma le caratteristiche garantite sono date a 20 mA: un progetto serio resta nella seconda zona.

> In questo strato i componenti sono ideali: il simulatore risolve il circuito con l'analisi nodale modificata (MNA). Nel banco fisico i valori misurati differiranno per la tolleranza dei resistori (tipicamente 5 % o 1 %) e la resistenza interna della pila.`,
  schematic: `
   +9 V ──┬──────┐
          │      │
         ===    [R1] 470 Ω
         V1      │
          │      │
   GND ───┴──────┘`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet (DS40002061)', ref: '«Electrical Characteristics» → «Absolute Maximum Ratings»', what: 'corrente massima per pin di I/O (40 mA) e per i pin VCC/GND (200 mA)' },
    { doc: 'Datasheet di un resistore a strato di carbone (es. serie CFR)', ref: 'tabella «Power rating» e curva di derating', what: 'potenza nominale e riduzione con la temperatura' },
  ],
  terms: { 'tensione': 'voltage', 'corrente': 'current', 'resistenza': 'resistance', 'potenza': 'power', 'massa': 'ground', 'potenza nominale': 'power rating', 'massimi assoluti': 'absolute maximum ratings' },
  exercises: [
    {
      id: 'e01-predict', type: 'PREDICT', title: 'Quanto scorre, quanto scalda',
      text: 'Una pila da 9 V alimenta un resistore da 470 Ω (schema sopra). Prevedi corrente e potenza prima di aprire il simulatore.',
      ask: [
        { label: 'Corrente in R1 (mA)', value: () => solve([{ id: 'V1', type: 'V', a: 'p', b: '0', value: 9 }, { id: 'R1', type: 'R', a: 'p', b: '0', value: 470 }]).i('R1') * 1000, tol: 0.2 },
        { label: 'Potenza dissipata da R1 (mW)', value: () => solve([{ id: 'V1', type: 'V', a: 'p', b: '0', value: 9 }, { id: 'R1', type: 'R', a: 'p', b: '0', value: 470 }]).p('R1') * 1000, tol: 2 },
      ],
      hints: ['La corrente si ricava dalla legge di Ohm nella forma I = V / R.', 'La potenza è il prodotto di tensione e corrente; attenzione alle unità: A × V = W.', 'I = 9 / 470 A; moltiplica per 1000 per avere mA, poi P = 9 × I.'],
      explain: 'I ≈ 19,1 mA e P ≈ 172 mW: un resistore da 1/4 W lavora al 69 %, al limite del derating.',
    },
    {
      id: 'e01-repair', type: 'REPAIR', title: 'Il resistore che fuma', final: true,
      text: 'Un carico resistivo alimentato a 12 V deve assorbire fra 20 e 30 mA. Il collega ha montato un resistore da 220 Ω e 1/4 W, che dopo pochi minuti è annerito. Scegli valore (serie E12) e potenza nominale in modo che la corrente sia nel campo richiesto e il resistore lavori sotto il 70 % della potenza nominale.',
      choices: [
        { key: 'r', label: 'Resistenza', unit: 'Ω', options: E12.filter(v => v >= 100 && v <= 2200) },
        { key: 'w', label: 'Potenza nominale', unit: 'W', options: [0.125, 0.25, 0.5, 1] },
      ],
      starterChoices: { r: 220, w: 0.25 },
      solutionChoices: { r: 470, w: 0.5 },
      build: c => [{ id: 'V1', type: 'V', a: 'p', b: '0', value: 12 }, { id: 'R1', type: 'R', a: 'p', b: '0', value: +c.r, watt: +c.w }],
      goal: (s, c) => {
        const i = s.i('R1') * 1000, p = s.p('R1');
        return [
          [i >= 20 && i <= 30, 'Corrente fra 20 e 30 mA', i.toFixed(1) + ' mA'],
          [p <= 0.7 * c.w, 'Potenza sotto il 70 % della nominale (' + (0.7 * c.w).toFixed(3) + ' W)', p.toFixed(3) + ' W'],
        ];
      },
      hints: ['Prima trova quali valori E12 danno una corrente nel campo: R = V / I con I = 20 mA e 30 mA.', 'Poi calcola la potenza con quel valore: con 12 V e circa 25 mA si va oltre i 0,25 W.', '390 Ω o 470 Ω vanno bene per la corrente; per la potenza serve almeno 0,5 W.'],
      explain: 'Con 470 Ω: 25,5 mA e 0,31 W. Il resistore da 1/4 W sarebbe oltre la potenza nominale: serve quello da 1/2 W.',
    },
    {
      id: 'e01-datasheet', type: 'DATASHEET', title: 'Quanto può dare un pin',
      text: 'Apri il datasheet dell\'ATmega328P alla tabella «Absolute Maximum Ratings» nel capitolo «Electrical Characteristics». Riporta i due valori richiesti.',
      ask: [
        { label: 'Corrente continua massima per pin di I/O (mA)', value: () => 40 },
        { label: 'Corrente continua massima sui pin VCC e GND (mA)', value: () => 200 },
      ],
      hints: ['La tabella si trova all\'inizio del capitolo delle caratteristiche elettriche.', 'Cerca le righe «DC Current per I/O Pin» e «DC Current VCC and GND Pins».'],
      explain: 'Il secondo valore conta quanto il primo: dieci LED da 20 mA accesi insieme portano già il chip al limite totale.',
    },
  ],
  lab: {
    needs: ['multimetro', 'resistori', 'breadboard', 'pila-9v'],
    safety: ['Pila da 9 V o alimentazione a 5 V: nessuna tensione di rete.', 'Il multimetro va in serie per la corrente: mai collegarlo come amperometro direttamente ai capi della pila.'],
    steps: ['Misura la tensione della pila a vuoto.', 'Collega il resistore da 470 Ω e misura la tensione ai suoi capi.', 'Apri il circuito e inserisci il multimetro in serie (portata mA) per misurare la corrente.'],
    measure: [{ key: 'v', label: 'Tensione su R1', unit: 'V' }, { key: 'i', label: 'Corrente', unit: 'mA' }],
    compare: m => { const r = m.v / (m.i / 1000); return [`Resistenza ricavata dalle misure: ${r.toFixed(0)} Ω (nominale 470 Ω, differenza ${((r / 470 - 1) * 100).toFixed(1)} %).`]; },
  },
  next: 'La legge di Ohm torna in ogni strato: resistenza di un LED (e03), corrente di un pin (p01), pull-up (e07), dimensionamento di un driver di motore (a01).',
});

ESE.layer({
  id: 'e02', domain: 1, title: 'Leggi di Kirchhoff e partitori', en: 'Kirchhoff\'s laws and dividers',
  requires: ['e01'],
  objectives: [
    'Applicare la legge delle correnti (KCL) a un nodo e quella delle tensioni (KVL) a una maglia.',
    'Calcolare un partitore di tensione e capire cosa succede quando lo si carica.',
    'Usare un partitore per adattare un segnale da 0–10 V all\'ingresso 0–5 V di un ADC.',
  ],
  observe: {
    text: 'Un partitore riduce 10 V a 5 V. Aggiungi un carico (R3) e osserva come l\'uscita scende: il partitore funziona solo se chi lo legge assorbe poca corrente.',
    circuit: {
      parts: [{ id: 'V1', type: 'V', a: 'in', b: '0', value: 10 }, { id: 'R1', type: 'R', a: 'in', b: 'out', value: 10000 }, { id: 'R2', type: 'R', a: 'out', b: '0', value: 10000 }, { id: 'R3', type: 'R', a: 'out', b: '0', value: 100000 }],
      sliders: [{ part: 'R3', key: 'value', label: 'Carico R3', unit: 'Ω', min: 1000, max: 1000000, step: 1000, log: true }],
      meters: [{ kind: 'V', node: 'out', label: 'Uscita del partitore' }, { kind: 'I', part: 'R1', label: 'Corrente in R1' }, { kind: 'I', part: 'R3', label: 'Corrente nel carico' }],
    },
  },
  theory: `## Legge delle correnti (KCL)
La carica non si accumula in un nodo: la somma delle correnti che entrano è uguale alla somma di quelle che escono.

## Legge delle tensioni (KVL)
Percorrendo una maglia chiusa e tornando al punto di partenza, la somma algebrica delle tensioni è zero: il potenziale di un nodo è uno solo.

## Partitore di tensione
Due resistori in serie fra Vin e massa:

\`\`\`
Vout = Vin · R2 / (R1 + R2)
\`\`\`

La formula vale **solo se dal nodo di uscita non esce corrente**. Un carico RL in parallelo a R2 forma il parallelo R2‖RL = R2·RL/(R2+RL), e Vout scende. Regola pratica: il carico deve essere almeno 10 volte più grande di R2. L'ingresso dell'ADC dell'ATmega328P è ottimizzato per sorgenti con impedenza di uscita di 10 kΩ o meno (capitolo ADC, «Analog Input Circuitry»).

## Segnali industriali 0–10 V
Molti trasduttori industriali danno 0–10 V. **Non si collegano mai direttamente a un GPIO a 5 V**: serve almeno un partitore, meglio con una protezione (resistore serie e diodi di clamp o uno zener), e nei sistemi reali un'interfaccia isolata. In questo strato si simula solo il partitore.

> I resistori reali hanno una tolleranza: con l'1 % il rapporto del partitore può sbagliare fino al 2 % circa, che su un ADC a 10 bit sono una ventina di conteggi.`,
  schematic: `
  Vin ──[R1]──┬── Vout ──► ADC
              │
             [R2]
              │
  GND ────────┴──────────`,
  datasheet: [{ doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «Analog-to-Digital Converter», paragrafo «Analog Input Circuitry»', what: 'impedenza di sorgente raccomandata (10 kΩ o meno)' }],
  terms: { 'nodo': 'node', 'maglia': 'mesh / loop', 'partitore di tensione': 'voltage divider', 'carico': 'load', 'tolleranza': 'tolerance' },
  exercises: [
    {
      id: 'e02-predict', type: 'PREDICT', title: 'Correnti in un nodo',
      text: '12 V alimentano R1 = 100 Ω, che arriva a un nodo N; da N partono R2 = 200 Ω e R3 = 300 Ω verso massa. Prevedi la tensione di N e la corrente in R3.',
      ask: (() => { const P = [{ id: 'V1', type: 'V', a: 'a', b: '0', value: 12 }, { id: 'R1', type: 'R', a: 'a', b: 'n', value: 100 }, { id: 'R2', type: 'R', a: 'n', b: '0', value: 200 }, { id: 'R3', type: 'R', a: 'n', b: '0', value: 300 }];
        return [{ label: 'Tensione del nodo N (V)', value: () => solve(P).v('n'), tol: 0.05 }, { label: 'Corrente in R3 (mA)', value: () => solve(P).i('R3') * 1000, tol: 0.3 }]; })(),
      hints: ['R2 e R3 sono in parallelo: sostituiscili con una sola resistenza.', 'R2‖R3 = 200·300/500 = 120 Ω; ora hai un partitore fra R1 e 120 Ω.', 'V(N) = 12 · 120/220; la corrente in R3 è V(N)/300.'],
      explain: 'V(N) ≈ 6,55 V, I(R3) ≈ 21,8 mA. La somma delle correnti in R2 e R3 è uguale a quella in R1: è la KCL.',
    },
    {
      id: 'e02-wire', type: 'WIRE', title: 'Da 0–10 V a 0–5 V', final: true,
      text: 'Un sensore industriale dà 0–10 V. L\'ADC vuole al massimo 5 V e un\'impedenza di sorgente non oltre 10 kΩ. Scegli R1 e R2 (serie E12) in modo che a 10 V l\'uscita stia fra 4,5 e 5,0 V e che l\'impedenza vista dall\'ADC (R1‖R2) non superi 10 kΩ. L\'ADC è modellato come un carico da 100 MΩ.',
      choices: [
        { key: 'r1', label: 'R1 (verso il sensore)', unit: 'Ω', options: E12.filter(v => v >= 1000 && v <= 100000) },
        { key: 'r2', label: 'R2 (verso massa)', unit: 'Ω', options: E12.filter(v => v >= 1000 && v <= 100000) },
      ],
      starterChoices: { r1: 10000, r2: 22000 },
      solutionChoices: { r1: 10000, r2: 8200 },
      build: c => [{ id: 'V1', type: 'V', a: 'in', b: '0', value: 10 }, { id: 'R1', type: 'R', a: 'in', b: 'out', value: +c.r1 }, { id: 'R2', type: 'R', a: 'out', b: '0', value: +c.r2 }, { id: 'ADC', type: 'R', a: 'out', b: '0', value: 1e8 }],
      goal: (s, c) => {
        const v = s.v('out'), z = c.r1 * c.r2 / (+c.r1 + +c.r2);
        return [[v >= 4.5 && v <= 5.0, 'Uscita fra 4,5 e 5,0 V con 10 V in ingresso', v.toFixed(3) + ' V'], [z <= 10000, 'Impedenza R1‖R2 non oltre 10 kΩ', (z / 1000).toFixed(2) + ' kΩ']];
      },
      hints: ['Il rapporto R2/(R1+R2) deve stare fra 0,45 e 0,50.', 'Con R2 un po\' più piccola di R1 il rapporto scende sotto 0,5; poi controlla che il parallelo non superi 10 kΩ.', 'Esempio: R1 = 10 kΩ, R2 = 8,2 kΩ dà 4,51 V e 4,5 kΩ.'],
      explain: 'Un rapporto leggermente sotto 0,5 lascia margine per la tolleranza dei resistori e per una sovratensione del sensore.',
    },
    {
      id: 'e02-measure', type: 'MEASURE', title: 'Il partitore caricato',
      text: 'Nel banco qui sopra il partitore 10 kΩ / 10 kΩ è caricato da R3 = 10 kΩ. Quanto vale l\'uscita? Calcola con il parallelo, poi verifica spostando il cursore.',
      ask: [{ label: 'Uscita con carico da 10 kΩ (V)', value: () => solve([{ id: 'V1', type: 'V', a: 'in', b: '0', value: 10 }, { id: 'R1', type: 'R', a: 'in', b: 'out', value: 10000 }, { id: 'R2', type: 'R', a: 'out', b: '0', value: 10000 }, { id: 'R3', type: 'R', a: 'out', b: '0', value: 10000 }]).v('out'), tol: 0.02 }],
      hints: ['R2 e R3 in parallelo valgono 5 kΩ.', 'Vout = 10 · 5 / (10 + 5).'],
      explain: '3,33 V invece di 5 V: il carico pesa quanto il partitore e falsa completamente la misura.',
    },
  ],
  next: 'Il partitore ritorna nella lettura dei potenziometri con l\'ADC (p06), nei sensori analogici (s01) e nell\'adattamento dei segnali 0–10 V e 4–20 mA (s04).',
});

ESE.layer({
  id: 'e03', domain: 1, title: 'Diodi e LED', en: 'Diodes and LEDs',
  requires: ['e02'],
  objectives: [
    'Spiegare la caratteristica esponenziale di un diodo e la tensione di soglia.',
    'Dimensionare la resistenza di un LED: R = (Vs − Vf) / I.',
    'Usare un diodo come protezione contro l\'inversione di polarità.',
  ],
  observe: {
    text: 'Un LED rosso con il suo resistore. Riduci la resistenza: la tensione sul LED cresce pochissimo, la corrente moltissimo. Sotto i 100 Ω il simulatore avvisa che il LED supera la corrente massima.',
    circuit: {
      parts: [{ id: 'V1', type: 'V', a: 'vcc', b: '0', value: 5 }, { id: 'R1', type: 'R', a: 'vcc', b: 'a', value: 330 }, { id: 'D1', type: 'D', a: 'a', b: '0', model: 'led-rosso' }],
      sliders: [{ part: 'R1', key: 'value', label: 'R1', unit: 'Ω', min: 22, max: 2200, step: 1, log: true }, { part: 'D1', key: 'model', label: 'LED', options: ['led-rosso', 'led-verde', 'led-blu'] }],
      meters: [{ kind: 'V', node: 'a', label: 'Tensione sul LED (Vf)' }, { kind: 'I', part: 'D1', label: 'Corrente nel LED' }, { kind: 'P', part: 'R1', label: 'Potenza in R1' }],
    },
  },
  theory: `## La giunzione PN
Un diodo conduce quando l'anodo è più positivo del catodo di una certa soglia. La corrente cresce in modo **esponenziale** con la tensione (equazione di Shockley):

\`\`\`
I = Is · (e^(V / (n·Vt)) − 1)        Vt ≈ 25,9 mV a 27 °C
\`\`\`

Per questo un diodo non si «alimenta a tensione»: pochi decimi di volt in più fanno decuplicare la corrente. Si alimenta **limitando la corrente**, quasi sempre con un resistore.

## Il resistore del LED
La tensione sul LED (Vf, forward voltage) dipende dal colore: circa 1,8–2,1 V per il rosso, 2,9–3,3 V per il blu. Dalla KVL:

\`\`\`
R = (Vs − Vf) / I
\`\`\`

Con 5 V, LED rosso (Vf ≈ 2 V) e 10 mA: R = 300 Ω, si sceglie 330 Ω (E12).

## Diodo di protezione
Un diodo in serie all'alimentazione blocca la corrente se la batteria viene montata al contrario, al prezzo di 0,6–1 V persi. Un diodo in antiparallelo a una bobina (diodo di ricircolo, flyback) protegge il transistor che la comanda: lo vedrai in e05 e a01.

> Il modello del simulatore è quello di Shockley con una resistenza serie: è realistico per correnti di qualche mA, ma i parametri dei LED sono rappresentativi, non quelli di un componente commerciale specifico. Per un progetto vero fanno fede i grafici I–V del datasheet del LED scelto.`,
  schematic: `
  +5 V ──[R1 330 Ω]──┬──
                     │  anodo
                    ─▼─ D1 (LED)
                     │  catodo
  GND ───────────────┴──`,
  datasheet: [{ doc: 'Datasheet di un LED da 5 mm (es. famiglia Kingbright L-53)', ref: 'tabelle «Electrical / Optical Characteristics» e «Absolute Maximum Ratings»', what: 'Vf tipica alla corrente di prova, corrente continua massima' }],
  terms: { 'diodo': 'diode', 'anodo': 'anode', 'catodo': 'cathode', 'tensione diretta': 'forward voltage', 'diodo di ricircolo': 'flyback diode', 'polarizzazione inversa': 'reverse bias' },
  exercises: [
    {
      id: 'e03-wire', type: 'WIRE', title: 'Accendi il LED nel verso giusto',
      text: 'Collega un LED rosso fra il nodo A (dopo il resistore da 330 Ω) e la massa. Scegli quale terminale va ad A.',
      choices: [{ key: 'anodo', label: 'Terminale collegato al nodo A', options: ['anodo', 'catodo'] }],
      starterChoices: { anodo: 'catodo' },
      solutionChoices: { anodo: 'anodo' },
      build: c => [{ id: 'V1', type: 'V', a: 'vcc', b: '0', value: 5 }, { id: 'R1', type: 'R', a: 'vcc', b: 'a', value: 330 },
        c.anodo === 'anodo' ? { id: 'D1', type: 'D', a: 'a', b: '0', model: 'led-rosso' } : { id: 'D1', type: 'D', a: '0', b: 'a', model: 'led-rosso' }],
      goal: s => [[s.i('D1') > 0.005, 'Nel LED scorrono almeno 5 mA (il LED si accende)', (s.i('D1') * 1000).toFixed(2) + ' mA']],
      hints: ['La corrente convenzionale entra dall\'anodo ed esce dal catodo.', 'Il catodo è il terminale corto, dal lato piatto del contenitore: va verso massa.'],
      explain: 'In polarizzazione inversa il LED non conduce (solo la corrente di saturazione, miliardesimi di ampere) e sul nodo A ci sono 5 V.',
    },
    {
      id: 'e03-repair', type: 'REPAIR', title: 'Tre LED, una sola alimentazione', final: true,
      text: 'Un pannello di segnalazione alimentato a 5 V ha un LED rosso, uno verde e uno blu, ciascuno con il proprio resistore. Ognuno deve lavorare fra 7 e 12 mA. Scegli i tre resistori dalla serie E12.',
      choices: ['rosso', 'verde', 'blu'].map(k => ({ key: k, label: 'Resistore del LED ' + k, unit: 'Ω', options: E12.filter(v => v >= 47 && v <= 1000) })),
      starterChoices: { rosso: 330, verde: 330, blu: 330 },
      solutionChoices: { rosso: 330, verde: 270, blu: 180 },
      build: c => ['rosso', 'verde', 'blu'].flatMap(k => [{ id: 'R_' + k, type: 'R', a: 'vcc', b: k, value: +c[k] }, { id: 'D_' + k, type: 'D', a: k, b: '0', model: 'led-' + k }]).concat([{ id: 'V1', type: 'V', a: 'vcc', b: '0', value: 5 }]),
      goal: s => ['rosso', 'verde', 'blu'].map(k => { const i = s.i('D_' + k) * 1000; return [i >= 7 && i <= 12, `LED ${k} fra 7 e 12 mA`, i.toFixed(2) + ' mA']; }),
      hints: ['Ogni colore ha una Vf diversa: misurala nel banco qui sopra cambiando modello di LED.', 'Con il blu (Vf circa 3 V) restano solo 2 V sul resistore: serve un valore più piccolo.', 'Calcola R = (5 − Vf) / 0,009 per ciascun colore e prendi il valore E12 più vicino.'],
      explain: 'Con lo stesso resistore il LED blu riceve meno della metà della corrente del rosso: per avere luminosità simili i resistori vanno calcolati colore per colore.',
    },
    {
      id: 'e03-measure', type: 'MEASURE', title: 'Quanto vale Vf',
      text: 'Nel banco imposta R1 = 330 Ω e il LED verde. Leggi la tensione sul LED e la corrente. Riporta Vf.',
      ask: [{ label: 'Vf del LED verde con 330 Ω (V)', value: () => solve([{ id: 'V1', type: 'V', a: 'vcc', b: '0', value: 5 }, { id: 'R1', type: 'R', a: 'vcc', b: 'a', value: 330 }, { id: 'D1', type: 'D', a: 'a', b: '0', model: 'led-verde' }]).v('a'), tol: 0.03 }],
      hints: ['Il multimetro «Tensione sul LED» misura il nodo A rispetto a massa.', 'Scegli «led-verde» nel selettore del LED e porta R1 a 330 Ω: la lettura è Vf.'],
      explain: 'Il valore è quello del modello del simulatore; sul banco fisico misurerai il tuo LED e confronterai.',
    },
  ],
  lab: {
    needs: ['led', 'resistori', 'breadboard', 'multimetro'],
    safety: ['Mai un LED senza resistore su 5 V.', 'Alimentazione dalla porta USB dell\'Arduino (5 V) o da una pila: nessuna tensione di rete.'],
    steps: ['Monta 5 V → 330 Ω → LED rosso → GND.', 'Misura la tensione sul LED e quella sul resistore.', 'Ricava la corrente come V(R) / 330.'],
    measure: [{ key: 'vf', label: 'Tensione sul LED', unit: 'V' }, { key: 'vr', label: 'Tensione sul resistore', unit: 'V' }],
    compare: m => [`Corrente misurata: ${(m.vr / 330 * 1000).toFixed(2)} mA. Somma delle tensioni: ${(m.vf + m.vr).toFixed(2)} V (KVL: deve valere quanto l'alimentazione).`],
  },
  next: 'Il calcolo del resistore serve subito in p01, quando il LED sarà comandato da un pin del microcontrollore.',
});

// ── Strumenti per e04–e07: transitori, reti di porte logiche, livelli logici del 328P ──
// Transitorio con passo dt: serie dei valori dei nodi (o 'I:id' per le correnti)
const tran = (parts, tEnd, dt, probes, opts) => new ESE.Circuit(parts).transient(tEnd, dt, probes, opts);
// Primo istante in cui la grandezza supera «level» (Infinity se non succede)
const crossTime = (tr, probe, level) => { const s = tr.series[probe]; for (let i = 0; i < s.length; i++) if (s[i] >= level) return tr.t[i]; return Infinity; };
const valAt = (tr, probe, t, dt) => tr.series[probe][Math.min(tr.t.length - 1, Math.round(t / dt))];
// Livelli d'ingresso del 328P a VCC = 5 V (datasheet, «DC Characteristics»: VIL max 0,3·VCC, VIH min 0,6·VCC)
const VIL = 0.3 * 5, VIH = 0.6 * 5;
const capOpts = [100e-9, 220e-9, 470e-9, 1e-6, 2.2e-6, 4.7e-6, 10e-6];
const fmtC = c => c >= 1e-6 ? (c * 1e6) + ' µF' : Math.round(c * 1e9) + ' nF';
// Rete di NMOS in serie/parallelo fra due nodi: { q: 'A' } transistor col gate sull'ingresso A, { s: [...] } serie, { p: [...] } parallelo
function nmosNet(el, a, b, out, tag = 'n') {
  if (el.q) { out.push({ id: 'Q' + el.q + '_' + tag, type: 'NMOS', a, b, g: el.q }); return out; }
  if (el.p) { el.p.forEach((x, i) => nmosNet(x, a, b, out, tag + 'p' + i)); return out; }
  let from = a;
  el.s.forEach((x, i) => { const to = i === el.s.length - 1 ? b : tag + 's' + i; nmosNet(x, from, to, out, tag + 's' + i); from = to; });
  return out;
}
// Porta logica NMOS con resistore di pull-up e carico (ingresso dello stadio successivo modellato come 100 kΩ verso massa)
const gateCircuit = (net, rpull, inputs) => [{ id: 'VCC', type: 'V', a: 'vcc', b: '0', value: 5 }, { id: 'RPU', type: 'R', a: 'vcc', b: 'out', value: rpull },
  { id: 'RLOAD', type: 'R', a: 'out', b: '0', value: 100000 }, ...nmosNet(net, 'out', '0', []),
  ...Object.entries(inputs).map(([k, v]) => ({ id: 'V' + k, type: 'V', a: k, b: '0', value: v ? 5 : 0 }))];
// Verifica una porta su tutte le combinazioni: livelli validi per il 328P e corrente nel pull-up
function checkGate(net, rpull, names, f) {
  const res = []; let okLvl = true, okFun = true, imax = 0, worst = '';
  for (let i = 0; i < (1 << names.length); i++) {
    const inp = {}; names.forEach((n, k) => { inp[n] = (i >> k) & 1; });
    const s = new ESE.Circuit(gateCircuit(net, rpull, inp)).dc();
    const v = s.v('out'), want = f(inp);
    imax = Math.max(imax, Math.abs(s.i('RPU')));
    const got = v >= VIH ? 1 : v <= VIL ? 0 : -1;
    if (got === -1) { okLvl = false; worst = worst || `${names.map(n => n + '=' + inp[n]).join(' ')} → ${v.toFixed(2)} V (zona indefinita)`; }
    else if (got !== want) { okFun = false; worst = worst || `${names.map(n => n + '=' + inp[n]).join(' ')} → ${got}, atteso ${want}`; }
  }
  res.push([okFun && okLvl, 'Funzione logica corretta su tutte le ' + (1 << names.length) + ' combinazioni, con livelli validi (≤ 1,5 V o ≥ 3,0 V)', worst || 'tutte corrette']);
  res.push([imax <= 0.001, 'Corrente nel pull-up non oltre 1 mA', (imax * 1000).toFixed(2) + ' mA']);
  return res;
}

const flybackNet = c => {
  const parts = [{ id: 'V12', type: 'V', a: 'vcc', b: '0', value: 12 }, { id: 'RC', type: 'R', a: 'vcc', b: 'x', value: 120 }, { id: 'L1', type: 'L', a: 'x', b: 'd', value: 0.05 },
    { id: 'VG', type: 'V', a: 'g', b: '0', value: 5 }, { id: 'Q1', type: 'NMOS', a: 'd', b: '0', g: 'g' }];
  const D = { 'anodo sul drain, catodo a +12 V': ['d', 'vcc'], 'anodo a +12 V, catodo sul drain': ['vcc', 'd'], 'anodo a massa, catodo sul drain': ['0', 'd'] }[c.d];
  if (D) parts.push({ id: 'D1', type: 'D', a: D[0], b: D[1], model: '1n4007' });
  return parts;
};
const buttonNet = c => [{ id: 'VCC', type: 'V', a: 'vcc', b: '0', value: 5 }, { id: 'R1', type: 'R', a: c.res === 'verso VCC' ? 'vcc' : '0', b: 'in', value: +c.r },
  { id: 'SW1', type: 'SW', a: 'in', b: c.btn === 'verso VCC' ? 'vcc' : '0', closed: true }, { id: 'ILK', type: 'I', a: 'in', b: '0', value: 1e-6 }];
function polarityNet(c, pol, fuseOpen) {
  const v = { id: 'VB', type: 'V', a: 'bat', b: '0', value: 9 * pol }, load = { id: 'RL', type: 'R', a: 'vl', b: '0', value: 180 };
  if (c.p === 'diodo 1N4007 in serie') return [v, load, { id: 'D1', type: 'D', a: 'bat', b: 'vl', model: '1n4007' }];
  if (c.p === 'diodo 1N4007 in parallelo alla scheda') return [v, load, { id: 'W', type: 'R', a: 'bat', b: 'vl', value: 0.01 }, { id: 'D1', type: 'D', a: '0', b: 'vl', model: '1n4007' }];
  if (c.p === 'fusibile da 0,5 A e diodo 1N4007 in parallelo') return [v, load, { id: 'F1', type: 'R', a: 'bat', b: 'vl', value: fuseOpen ? 1e9 : 0.1 }, { id: 'D1', type: 'D', a: '0', b: 'vl', model: '1n4007' }];
  return [v, load, { id: 'W', type: 'R', a: 'bat', b: 'vl', value: 0.01 }];
}

ESE.layer({
  id: 'e04', domain: 1, title: 'Condensatori e induttori: RC, RL, transitori', en: 'Capacitors and inductors: RC, RL, transients',
  requires: ['e02'],
  objectives: [
    'Spiegare che cosa immagazzinano un condensatore (carica, campo elettrico) e un induttore (corrente, campo magnetico).',
    'Calcolare la costante di tempo τ = R·C e τ = L/R e prevedere la curva esponenziale di carica e scarica.',
    'Ricavare il tempo per raggiungere una soglia: t = τ · ln(Vfin / (Vfin − Vsoglia)).',
    'Progettare un ritardo RC e un filtro passa-basso del primo ordine per un ingresso ADC.',
  ],
  observe: {
    text: 'Un resistore carica un condensatore. Il banco mostra il punto di lavoro in continua: a regime il condensatore è un circuito aperto e su di lui c\'è tutta la tensione della sorgente, qualunque siano R e C. Ciò che R e C decidono è quanto tempo serve per arrivarci: lo calcolerai negli esercizi con il simulatore dei transitori.',
    circuit: {
      parts: [{ id: 'V1', type: 'V', a: 'in', b: '0', value: 5 }, { id: 'R1', type: 'R', a: 'in', b: 'c', value: 10000 }, { id: 'C1', type: 'C', a: 'c', b: '0', value: 100e-6 }, { id: 'R2', type: 'R', a: 'c', b: '0', value: 1000000 }],
      sliders: [{ part: 'R1', key: 'value', label: 'R1', unit: 'Ω', min: 1000, max: 100000, step: 1000, log: true }, { part: 'R2', key: 'value', label: 'Perdita R2', unit: 'Ω', min: 10000, max: 10000000, step: 10000, log: true }],
      meters: [{ kind: 'V', node: 'c', label: 'Tensione sul condensatore a regime' }, { kind: 'I', part: 'R1', label: 'Corrente a regime in R1' }],
    },
  },
  theory: `## Il condensatore
Un **condensatore** (capacitor) è fatto di due armature separate da un isolante (dielettrico). Applicando una tensione, su un'armatura si accumula carica positiva e sull'altra negativa:

\`\`\`
Q = C · V          i = C · dV/dt          E = ½ · C · V²
\`\`\`

La capacità C si misura in farad (F); nei circuiti digitali si usano nF e µF. La seconda formula è la chiave: **la tensione su un condensatore non può cambiare di colpo**, perché servirebbe una corrente infinita. In continua, a regime, dV/dt = 0 e quindi i = 0: il condensatore si comporta da **circuito aperto**.

## Carica e scarica RC
Un resistore R in serie a un condensatore scarico, collegati di colpo a Vs:

\`\`\`
V(t) = Vs · (1 − e^(−t/τ))        τ = R · C
\`\`\`

Dopo **1 τ** il condensatore è al 63,2 %, dopo 3 τ al 95 %, dopo 5 τ al 99,3 %: in pratica «carico». La corrente parte da Vs/R e si spegne con la stessa costante di tempo. In scarica attraverso R: V(t) = V0 · e^(−t/τ).

Il tempo per arrivare a una soglia Vth si ottiene invertendo l'esponenziale:

\`\`\`
t = τ · ln( Vs / (Vs − Vth) )
\`\`\`

Esempio: 10 kΩ e 1 µF (τ = 10 ms) caricati da 5 V raggiungono 3 V dopo 10 ms · ln(5/2) ≈ 9,2 ms.

## L'induttore
Un **induttore** (inductor) è un avvolgimento: la corrente crea un campo magnetico che immagazzina energia.

\`\`\`
v = L · di/dt          E = ½ · L · I²          τ = L / R
\`\`\`

È il duale del condensatore: **la corrente in un induttore non può cambiare di colpo**. Collegato a una sorgente attraverso R, la corrente sale come I(t) = (Vs/R)·(1 − e^(−t/τ)); in continua l'induttore è un **cortocircuito** (solo la resistenza del filo). Se si prova a interrompere bruscamente la corrente, di/dt diventa enorme e la tensione ai capi esplode: è il motivo del diodo di ricircolo (flyback) che vedrai in e05. Bobine di relè, elettrovalvole e motori sono induttori.

## Dove li incontrerai
- **Disaccoppiamento** (decoupling): un condensatore ceramico da 100 nF vicino a ogni pin VCC fornisce le correnti impulsive delle commutazioni. Il datasheet del 328P, nelle raccomandazioni per l'alimentazione analogica, chiede anche un filtro su AVCC.
- **Filtri RC passa-basso** sugli ingressi analogici: frequenza di taglio fc = 1 / (2π·R·C).
- **Ritardi e antirimbalzo** (debounce) hardware su pulsanti e reset.
- **Carichi induttivi** pilotati da transistor (e05, a01).

> Il simulatore integra condensatori e induttori con il metodo di Eulero all'indietro a passo fisso: le curve sono ottime approssimazioni dell'esponenziale, con un errore che cala al calare del passo. I componenti sono ideali: un condensatore elettrolitico vero ha tolleranze del ±20 %, una corrente di perdita e una resistenza serie (ESR); un induttore vero ha la resistenza del filo e una capacità parassita.`,
  schematic: `
   +5 V ──[R 10 kΩ]──┬── Vc ──► soglia (es. ingresso digitale, VIH)
                     │
                    ═╪═ C 1 µF
                     │
   GND ──────────────┴──

   +12 V ──[R 100 Ω]──┬──
                      ⌇ L 100 mH       τ = L/R = 1 ms
   GND ───────────────┴──`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «Analog-to-Digital Converter», paragrafo «Analog Noise Canceling Techniques»', what: 'filtro LC su AVCC e condensatori di disaccoppiamento vicino ai pin di alimentazione' },
    { doc: 'Datasheet di un condensatore elettrolitico (es. serie Panasonic FR)', ref: 'tabelle «Specifications» (tolerance, leakage current, ESR)', what: 'tolleranza di capacità, corrente di perdita, resistenza serie' },
  ],
  terms: { 'condensatore': 'capacitor', 'induttore': 'inductor', 'costante di tempo': 'time constant', 'transitorio': 'transient', 'regime': 'steady state', 'disaccoppiamento': 'decoupling', 'filtro passa-basso': 'low-pass filter', 'frequenza di taglio': 'cutoff frequency' },
  exercises: [
    {
      id: 'e04-predict', type: 'PREDICT', title: 'Quanto ci mette a caricarsi',
      text: 'Un condensatore da 100 µF, inizialmente scarico, viene caricato da 5 V attraverso 10 kΩ. Prevedi la tensione dopo 1 s e il tempo necessario per arrivare a 4,5 V.',
      ask: (() => {
        const P = [{ id: 'V1', type: 'V', a: 'in', b: '0', value: 5 }, { id: 'R1', type: 'R', a: 'in', b: 'c', value: 10000 }, { id: 'C1', type: 'C', a: 'c', b: '0', value: 100e-6 }];
        const run = () => tran(P, 3, 0.001, ['c']);
        return [
          { label: 'Tensione su C dopo 1 s (V)', value: () => valAt(run(), 'c', 1, 0.001), tol: 0.05 },
          { label: 'Tempo per arrivare a 4,5 V (s)', value: () => crossTime(run(), 'c', 4.5), tol: 0.05 },
        ];
      })(),
      hints: ['Calcola prima τ = R·C: è il tempo che serve per arrivare al 63 % della tensione finale.', '1 s è proprio un τ; per la soglia usa t = τ · ln(Vs / (Vs − Vth)).', 'V(1 s) = 5 · (1 − e^−1) ≈ 3,16 V; t(4,5 V) = 1 s · ln(5 / 0,5) = ln(10) ≈ 2,30 s.'],
      explain: 'τ = 10 kΩ · 100 µF = 1 s. Dopo un τ si è al 63,2 % (3,16 V); 4,5 V è il 90 % e serve ln(10) ≈ 2,3 τ. Il simulatore integra con passo 1 ms: la differenza dalla formula è di qualche millesimo.',
    },
    {
      id: 'e04-measure', type: 'MEASURE', title: 'La corrente che non salta',
      text: 'Un induttore da 100 mH è collegato di colpo a 12 V attraverso 100 Ω. Ricava dal simulatore dei transitori la tensione sull\'induttore subito dopo la chiusura, la corrente dopo 1 ms e la corrente a regime.',
      ask: (() => {
        const P = [{ id: 'V1', type: 'V', a: 'in', b: '0', value: 12 }, { id: 'R1', type: 'R', a: 'in', b: 'x', value: 100 }, { id: 'L1', type: 'L', a: 'x', b: '0', value: 0.1 }];
        const dt = 1e-5, run = () => tran(P, 0.002, dt, ['x', 'I:L1']);
        return [
          { label: 'Tensione sull\'induttore subito dopo la chiusura (V)', value: () => run().series.x[0], tol: 0.2 },
          { label: 'Corrente dopo 1 ms (mA)', value: () => valAt(run(), 'I:L1', 0.001, dt) * 1000, tol: 1 },
          { label: 'Corrente a regime (mA)', value: () => Math.abs(new ESE.Circuit(P).dc().i('L1')) * 1000, tol: 0.5 },
        ];
      })(),
      hints: ['All\'istante della chiusura la corrente nell\'induttore è ancora zero: quanto vale la caduta su R?', 'τ = L/R = 1 ms; a regime l\'induttore è un corto e la corrente è limitata solo da R.', 'Subito dopo: quasi 12 V sull\'induttore; dopo 1 ms: 120 mA · (1 − e^−1) ≈ 76 mA; a regime 12 V / 100 Ω = 120 mA.'],
      explain: 'L\'induttore «si oppone» alle variazioni di corrente: all\'inizio prende tutta la tensione, a regime nessuna. È il comportamento duale del condensatore.',
    },
    {
      id: 'e04-wire', type: 'WIRE', title: 'Un filtro per l\'ADC',
      text: 'Il segnale di un sensore lento (al massimo qualche hertz) arriva all\'ADC con un disturbo a 50 Hz e oltre. Costruisci un filtro RC passa-basso: scegli dove va il condensatore, R e C, in modo che la componente continua passi (almeno 4,9 V su 5 V, ADC modellato come 100 MΩ) e la frequenza di taglio fc = 1/(2πRC) stia fra 10 e 20 Hz.',
      choices: [
        { key: 'pos', label: 'Posizione del condensatore', options: ['dopo R, verso massa', 'in serie al segnale'] },
        { key: 'r', label: 'R', unit: 'Ω', options: E12.filter(v => v >= 1000 && v <= 100000) },
        { key: 'c', label: 'C', unit: 'F', options: capOpts },
      ],
      starterChoices: { pos: 'in serie al segnale', r: 10000, c: 1e-6 },
      solutionChoices: { pos: 'dopo R, verso massa', r: 10000, c: 1e-6 },
      build: c => [{ id: 'V1', type: 'V', a: 'in', b: '0', value: 5 }, { id: 'ADC', type: 'R', a: 'out', b: '0', value: 1e8 },
        ...(c.pos === 'dopo R, verso massa'
          ? [{ id: 'R1', type: 'R', a: 'in', b: 'out', value: +c.r }, { id: 'C1', type: 'C', a: 'out', b: '0', value: +c.c }]
          : [{ id: 'R1', type: 'R', a: 'in', b: 'm', value: +c.r }, { id: 'C1', type: 'C', a: 'm', b: 'out', value: +c.c }])],
      goal: (s, c) => {
        const fc = 1 / (2 * Math.PI * c.r * c.c), v = s.v('out');
        return [[v >= 4.9, 'La continua passa: almeno 4,9 V all\'ADC con 5 V in ingresso', v.toFixed(3) + ' V'],
          [fc >= 10 && fc <= 20, 'Frequenza di taglio fra 10 e 20 Hz (C = ' + fmtC(+c.c) + ')', fc.toFixed(1) + ' Hz']];
      },
      hints: ['In continua un condensatore è un circuito aperto: se è in serie al segnale, che cosa arriva all\'ADC?', 'Il passa-basso è R in serie e C verso massa; poi scegli R·C in modo che 1/(2πRC) sia fra 10 e 20 Hz.', 'R·C fra 8 e 16 ms: per esempio 10 kΩ e 1 µF danno 15,9 Hz.'],
      explain: 'Con il condensatore in serie si ottiene un passa-alto, che blocca proprio la continua che vuoi misurare. Con 10 kΩ e 1 µF il segnale lento passa e il disturbo a 50 Hz è attenuato di circa 3 volte; per attenuare di più servono filtri di ordine superiore o il filtraggio digitale (s02).',
    },
    {
      id: 'e04-repair', type: 'REPAIR', title: 'Un ritardo di accensione', final: true,
      text: 'Un circuito di abilitazione deve attivarsi (nodo C oltre la soglia VIH = 3,0 V del 328P a 5 V) fra 8 e 15 ms dopo l\'accensione, e la corrente di carica iniziale non deve superare 1 mA. Il collega ha messo 1 kΩ e 1 µF e l\'uscita scatta quasi subito. Scegli R (E12) e C: il collaudo esegue il transitorio nel simulatore.',
      choices: [
        { key: 'r', label: 'R', unit: 'Ω', options: E12.filter(v => v >= 1000 && v <= 100000) },
        { key: 'c', label: 'C', unit: 'F', options: capOpts },
      ],
      starterChoices: { r: 1000, c: 1e-6 },
      solutionChoices: { r: 10000, c: 1e-6 },
      build: c => [{ id: 'V1', type: 'V', a: 'in', b: '0', value: 5 }, { id: 'R1', type: 'R', a: 'in', b: 'c', value: +c.r }, { id: 'C1', type: 'C', a: 'c', b: '0', value: +c.c }],
      goal: (s, c) => {
        const dt = 2e-5, tr = tran([{ id: 'V1', type: 'V', a: 'in', b: '0', value: 5 }, { id: 'R1', type: 'R', a: 'in', b: 'c', value: +c.r }, { id: 'C1', type: 'C', a: 'c', b: '0', value: +c.c }], 0.05, dt, ['c', 'I:R1']);
        const t = crossTime(tr, 'c', VIH) * 1000, i0 = tr.series['I:R1'][0] * 1000;
        return [[t >= 8 && t <= 15, 'Soglia di 3,0 V raggiunta fra 8 e 15 ms', Number.isFinite(t) ? t.toFixed(2) + ' ms' : 'non raggiunta in 50 ms'],
          [i0 <= 1, 'Corrente iniziale non oltre 1 mA', i0.toFixed(2) + ' mA']];
      },
      hints: ['La corrente iniziale è 5 V / R: questo fissa il valore minimo di R.', 'Il tempo di soglia è τ · ln(5 / (5 − 3)) ≈ 0,92 τ: serve τ fra circa 9 e 16 ms.', 'Con R ≥ 5,6 kΩ, prova 10 kΩ e 1 µF: τ = 10 ms, soglia a circa 9,2 ms.'],
      explain: 'Il tempo dipende da τ = R·C e dal rapporto fra soglia e tensione finale. Attenzione: la soglia vera di un ingresso digitale non è un numero preciso (il datasheet garantisce solo VIL max e VIH min) e un condensatore elettrolitico ha ±20 %: un ritardo RC va bene per qualche millisecondo «circa», per tempi precisi serve un timer (p03).',
    },
  ],
  lab: {
    needs: ['multimetro', 'resistori', 'condensatori', 'breadboard', 'arduino-uno'],
    safety: ['Alimentazione a 5 V dalla scheda: nessuna tensione di rete.', 'I condensatori elettrolitici hanno una polarità: il terminale «−» (striscia sul contenitore) va verso massa. Montato al contrario può gonfiarsi o scoppiare.', 'Prima di toccare il circuito scarica il condensatore con un resistore da 1 kΩ, non con un filo.'],
    steps: ['Monta 5 V → 10 kΩ → nodo C → condensatore da 470 µF → GND (τ teorico 4,7 s).', 'Tieni il multimetro sul nodo C, collega i 5 V e fai partire un cronometro.', 'Annota il tempo in cui la lettura passa 3,16 V (63 %).'],
    measure: [{ key: 't63', label: 'Tempo per arrivare a 3,16 V', unit: 's' }],
    compare: m => [`τ misurato ${m.t63.toFixed(2)} s contro 4,70 s teorici (${((m.t63 / 4.7 - 1) * 100).toFixed(0)} %): gli elettrolitici hanno tipicamente ±20 % di tolleranza, e la resistenza interna del multimetro (circa 10 MΩ) scarica leggermente il nodo.`],
  },
  next: 'La costante di tempo ritorna nel diodo di ricircolo dei carichi induttivi (e05), nel tempo di salita delle linee con pull-up (e07), nell\'antirimbalzo (s03) e nei filtri dei sensori (s02).',
});

ESE.layer({
  id: 'e05', domain: 1, title: 'Transistor BJT e MOSFET come interruttori', en: 'BJT and MOSFET transistors as switches',
  requires: ['e03', 'e04'],
  objectives: [
    'Spiegare perché un pin del microcontrollore non può alimentare direttamente relè, motori o elettrovalvole.',
    'Dimensionare il resistore di base di un BJT NPN in saturazione con un margine sul guadagno (β forzato).',
    'Scegliere un MOSFET a canale N «logic level» lato basso e calcolarne la dissipazione P = I²·RDS(on).',
    'Proteggere il transistor da un carico induttivo con il diodo di ricircolo (flyback).',
  ],
  observe: {
    text: 'Un pin a 5 V comanda, attraverso il resistore di gate, un MOSFET che accende un carico da 12 V. Muovi la tensione di gate: sotto la soglia il carico è spento, sopra è acceso pieno. Nota che il pin non fornisce corrente in continua: il gate è isolato.',
    circuit: {
      parts: [{ id: 'V12', type: 'V', a: 'vcc', b: '0', value: 12 }, { id: 'RL', type: 'R', a: 'vcc', b: 'd', value: 120 }, { id: 'Q1', type: 'NMOS', a: 'd', b: '0', g: 'g', vth: 2.0 },
        { id: 'VPIN', type: 'V', a: 'pin', b: '0', value: 5 }, { id: 'RG', type: 'R', a: 'pin', b: 'g', value: 220, gpio: true }, { id: 'RPD', type: 'R', a: 'g', b: '0', value: 100000 }],
      sliders: [{ part: 'VPIN', key: 'value', label: 'Tensione del pin', unit: 'V', min: 0, max: 5, step: 0.1 }, { part: 'RL', key: 'value', label: 'Carico RL', unit: 'Ω', min: 12, max: 1200, step: 1, log: true }],
      meters: [{ kind: 'V', node: 'd', label: 'Tensione di drain' }, { kind: 'I', part: 'RL', label: 'Corrente nel carico' }, { kind: 'I', part: 'RG', label: 'Corrente dal pin' }, { kind: 'P', part: 'Q1', label: 'Potenza nel MOSFET' }],
    },
  },
  theory: `## Perché serve un transistor
Un pin dell'ATmega328P regge al massimo 40 mA (massimo assoluto) e garantisce i livelli logici fino a 20 mA, a 5 V. La bobina di un relè da 12 V assorbe tipicamente qualche decina di mA **a 12 V**, un motorino centinaia di mA: il pin non ha né la tensione né la corrente. Il transistor è un interruttore comandato: il pin fornisce il comando, l'alimentazione del carico fornisce la potenza. La configurazione più semplice è **lato basso** (low-side): il carico va fra +V e il transistor, il transistor fra il carico e massa.

## BJT NPN
Un transistor bipolare NPN fa scorrere una corrente di collettore Ic proporzionale alla corrente di base Ib finché il circuito lo permette:

\`\`\`
Ic = β · Ib   (regione attiva)        VBE ≈ 0,6–0,7 V
\`\`\`

Come interruttore lo si vuole in **saturazione**: la corrente di base è più che sufficiente, Ic è limitata dal carico e VCE scende a VCE(sat), un paio di decimi di volt. Si progetta così:

- corrente nel carico: Ic = (V − VCE(sat)) / Rcarico;
- base minima: Ib = Ic / β_min (β minimo del datasheet, non quello tipico);
- si sovrapilota di un fattore 2–10 (β forzato più basso) e si ricava Rb = (Vpin − VBE) / Ib.

Il BJT costa poco ma dissipa VCE(sat)·Ic e la base consuma corrente dal pin.

## MOSFET a canale N
Il MOSFET è comandato in **tensione**: il gate è isolato e in continua non assorbe corrente. Sopra la tensione di soglia VGS(th) inizia a condurre; il datasheet garantisce la resistenza **RDS(on)** solo a una VGS precisa (per esempio 4,5 V o 10 V). Con un microcontrollore a 5 V serve un MOSFET **logic level**, con RDS(on) specificata a VGS = 4,5 V o meno: un MOSFET specificato solo a 10 V, con 5 V sul gate, può restare semiacceso e scaldare. La dissipazione è:

\`\`\`
P = I² · RDS(on)
\`\`\`

Accorgimenti tipici: un resistore serie sul gate (100–220 Ω) limita il picco di corrente che carica la capacità di gate; un resistore da 10–100 kΩ fra gate e source tiene il MOSFET spento durante il reset, quando i pin sono ingressi ad alta impedenza e il gate resterebbe flottante.

## Il diodo di ricircolo
Bobine di relè, elettrovalvole e motori sono induttori: quando il transistor si apre, la corrente non può annullarsi di colpo (v = L·di/dt) e la tensione sul drain sale finché qualcosa conduce, di solito il transistor stesso in breakdown. La soluzione è un **diodo di ricircolo** (flyback diode) in antiparallelo al carico: anodo sul drain, catodo su +V. All'apertura la corrente gira nel diodo e si spegne con costante di tempo L/R; il drain resta a circa V + 0,7 V. Prezzo: il relè si rilascia più lentamente. Per i motori in entrambi i versi servono un ponte H e un driver dedicato (a01).

> Nel simulatore il MOSFET è un interruttore ideale: sopra la soglia (2 V di default) è una resistenza RDS(on), sotto è aperto. Non ci sono la regione lineare, la capacità di gate né il breakdown a valanga: senza diodo il simulatore mostra una sovratensione di centinaia di volt, che nel componente reale verrebbe limitata dal breakdown del MOSFET, danneggiandolo nel tempo. Il BJT non è modellato nel simulatore: per lui si usano le formule.`,
  schematic: `
            +12 V
              │
         ┌────┤
     D1  ▲   [L] bobina 120 Ω
  (catodo│    │
   a +V) └────┤ drain
              │
  PIN ─[220 Ω]─┤ gate   Q1 NMOS logic level
              │
        [100 kΩ]   │ source
              │    │
  GND ────────┴────┘`,
  datasheet: [
    { doc: 'Datasheet di un MOSFET N logic level (es. IRLZ44N)', ref: 'tabella «Electrical Characteristics»: RDS(on) alle diverse VGS, VGS(th)', what: 'a quale tensione di gate è garantita la resistenza di conduzione' },
    { doc: 'Datasheet di un BJT NPN di segnale (es. BC337 o 2N2222A)', ref: 'tabella «Electrical Characteristics»: hFE, VCE(sat), VBE(sat)', what: 'guadagno minimo e tensione di saturazione alla corrente di lavoro' },
    { doc: 'Microchip ATmega328P datasheet', ref: '«Electrical Characteristics» → «Absolute Maximum Ratings»', what: '40 mA massimi per pin di I/O' },
  ],
  terms: { 'transistor bipolare': 'bipolar junction transistor (BJT)', 'saturazione': 'saturation', 'guadagno di corrente': 'current gain (hFE, β)', 'tensione di soglia': 'threshold voltage', 'resistenza di conduzione': 'on-resistance (RDS(on))', 'lato basso': 'low-side', 'diodo di ricircolo': 'flyback diode', 'carico induttivo': 'inductive load' },
  exercises: [
    {
      id: 'e05-wire', type: 'WIRE', title: 'Un relè da 12 V',
      text: 'Una bobina da 12 V e 120 Ω (100 mA nominali) deve essere comandata da un pin del 328P a 5 V. Scegli il collegamento: la bobina deve ricevere almeno 90 mA e il pin non deve superare il massimo assoluto di 40 mA.',
      choices: [{ key: 'conn', label: 'Collegamento', options: ['bobina direttamente sul pin', 'MOSFET logic level lato basso, bobina a 12 V'] }],
      starterChoices: { conn: 'bobina direttamente sul pin' },
      solutionChoices: { conn: 'MOSFET logic level lato basso, bobina a 12 V' },
      build: c => c.conn === 'bobina direttamente sul pin'
        ? [{ id: 'VPIN', type: 'V', a: 'pin', b: '0', value: 5 }, { id: 'RL', type: 'R', a: 'pin', b: '0', value: 120, gpio: true }]
        : [{ id: 'V12', type: 'V', a: 'vcc', b: '0', value: 12 }, { id: 'RL', type: 'R', a: 'vcc', b: 'd', value: 120 }, { id: 'Q1', type: 'NMOS', a: 'd', b: '0', g: 'g' },
          { id: 'VPIN', type: 'V', a: 'pin', b: '0', value: 5 }, { id: 'RG', type: 'R', a: 'pin', b: 'g', value: 220, gpio: true }, { id: 'RPD', type: 'R', a: 'g', b: '0', value: 100000 }],
      goal: s => {
        const i = Math.abs(s.i('RL')) * 1000, pin = s.warnings.filter(w => /pin del 328P/.test(w));
        return [[i >= 90, 'Almeno 90 mA nella bobina', i.toFixed(1) + ' mA'], [pin.length === 0, 'Nessun pin oltre i 40 mA', pin[0] || 'ok']];
      },
      hints: ['Con la bobina sul pin, quanta tensione riceve? Quanta corrente chiede al pin?', 'Serve un componente che usi il pin solo come comando e prenda la potenza dai 12 V.', 'MOSFET logic level: bobina fra +12 V e drain, source a massa, gate dal pin attraverso 220 Ω, 100 kΩ fra gate e massa.'],
      explain: 'Sul pin la bobina riceverebbe 5 V invece di 12 V (42 mA: troppo poco per il relè e già oltre i 40 mA del pin). Con il MOSFET il pin carica solo il gate e la bobina riceve i suoi 100 mA dai 12 V.',
    },
    {
      id: 'e05-predict', type: 'PREDICT', title: 'Il resistore di base',
      text: 'Un BJT NPN (β minimo 100 dal datasheet, VBE = 0,7 V, VCE(sat) = 0,2 V) comanda lato basso un carico da 240 Ω alimentato a 12 V. Il pin dà 5 V. Si vuole un fattore di sovrapilotaggio 5 rispetto alla base minima. Calcola corrente di collettore, corrente di base minima e il resistore di base.',
      ask: (() => {
        const ic = (12 - 0.2) / 240, ibmin = ic / 100, rb = (5 - 0.7) / (5 * ibmin);
        return [
          { label: 'Corrente di collettore in saturazione (mA)', value: () => ic * 1000, tol: 0.2 },
          { label: 'Corrente di base minima (mA)', value: () => ibmin * 1000, tol: 0.01 },
          { label: 'Resistore di base con sovrapilotaggio 5 (Ω)', value: () => rb, tol: 15 },
        ];
      })(),
      hints: ['In saturazione la corrente la decide il carico: sulla resistenza ci sono 12 V meno VCE(sat).', 'La base minima è Ic / β_min; sovrapilotare di 5 significa usare 5 volte quella corrente.', 'Ic = 11,8 / 240 ≈ 49,2 mA; Ib min ≈ 0,49 mA; Rb = 4,3 V / 2,46 mA ≈ 1,75 kΩ (si sceglie 1,5 kΩ della serie E12).'],
      explain: 'Con β forzato 20 (100/5) il transistor resta saturo anche se il guadagno vero è più basso del minimo per temperatura o dispersione di produzione. Il pin fornisce circa 2,5 mA: accettabile, ma è corrente che un MOSFET non chiederebbe.',
    },
    {
      id: 'e05-measure', type: 'MEASURE', title: 'Quanto scalda il MOSFET',
      text: 'Un MOSFET con RDS(on) = 0,05 Ω (garantita a VGS = 4,5 V) comanda lato basso un carico resistivo da 6 Ω a 12 V. Ricava dal simulatore la tensione drain-source e la potenza dissipata dal MOSFET.',
      ask: (() => {
        const P = [{ id: 'V12', type: 'V', a: 'vcc', b: '0', value: 12 }, { id: 'RL', type: 'R', a: 'vcc', b: 'd', value: 6 }, { id: 'Q1', type: 'NMOS', a: 'd', b: '0', g: 'g', ron: 0.05 }, { id: 'VG', type: 'V', a: 'g', b: '0', value: 5 }];
        return [
          { label: 'Tensione drain-source VDS (mV)', value: () => solve(P).v('d') * 1000, tol: 1 },
          { label: 'Potenza dissipata dal MOSFET (mW)', value: () => solve(P).p('Q1') * 1000, tol: 2 },
        ];
      })(),
      hints: ['La corrente è quasi tutta decisa dal carico: 12 V su 6 Ω più la piccola RDS(on).', 'VDS = I · RDS(on); P = I² · RDS(on).', 'I = 12 / 6,05 ≈ 1,98 A; VDS ≈ 99 mV; P ≈ 197 mW.'],
      explain: 'Circa 0,2 W: un contenitore TO-220 li regge senza dissipatore. Con 5 V su un MOSFET specificato solo a VGS = 10 V la RDS(on) reale potrebbe essere molte volte più alta, e la potenza crescerebbe in proporzione.',
    },
    {
      id: 'e05-repair', type: 'REPAIR', title: 'Il MOSFET che muore', final: true,
      text: 'Un\'elettrovalvola da 12 V (120 Ω, 50 mH) è comandata da un MOSFET lato basso. Dopo qualche giorno di funzionamento il MOSFET è in corto. Scegli dove montare il diodo 1N4007: con il MOSFET acceso la bobina deve ricevere almeno 90 mA senza componenti oltre i limiti, e allo spegnimento il drain non deve superare 14 V. Il collaudo simula 2 ms acceso e 2 ms spento.',
      choices: [{ key: 'd', label: 'Diodo 1N4007', options: ['nessun diodo', 'anodo sul drain, catodo a +12 V', 'anodo a +12 V, catodo sul drain', 'anodo a massa, catodo sul drain'] }],
      starterChoices: { d: 'nessun diodo' },
      solutionChoices: { d: 'anodo sul drain, catodo a +12 V' },
      build: c => flybackNet(c),
      goal: (s, c) => {
        const tr = tran(flybackNet(c), 0.004, 5e-6, ['d', 'I:L1'], { at: (t, cc) => { cc.parts.find(p => p.id === 'VG').value = t < 0.002 ? 5 : 0; } });
        const ion = Math.abs(valAt(tr, 'I:L1', 0.00195, 5e-6)) * 1000, vpk = Math.max(...tr.series.d.slice(Math.round(0.002 / 5e-6)));
        return [[ion >= 90, 'Con il MOSFET acceso almeno 90 mA nella bobina', ion.toFixed(1) + ' mA'],
          [s.warnings.length === 0, 'Nessun componente oltre i limiti con il MOSFET acceso', s.warnings[0] || 'ok'],
          [vpk <= 14, 'Picco sul drain allo spegnimento non oltre 14 V', vpk.toFixed(1) + ' V']];
      },
      hints: ['Allo spegnimento la corrente nella bobina vuole continuare a scorrere nello stesso verso: le serve un percorso.', 'Il diodo deve essere in parallelo alla bobina e polarizzato in inverso quando il MOSFET conduce (drain a circa 0 V).', 'Anodo sul drain, catodo su +12 V: quando il drain sale oltre 12,7 V il diodo conduce e la corrente ricircola nella bobina.'],
      explain: 'Senza diodo la sovratensione all\'apertura supera di molto la VDS massima del MOSFET, che va in breakdown a ogni spegnimento fino a guastarsi. Con il diodo montato al contrario (anodo a +12 V) il diodo cortocircuita l\'alimentazione attraverso il MOSFET acceso; fra drain e massa non serve a niente, perché il drain sale, non scende.',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'mosfet', 'diodi', 'rele-5v', 'resistori', 'breadboard', 'multimetro'],
    safety: ['Solo bassa tensione: il relè non deve commutare carichi di rete in questo esperimento.', 'Il diodo di ricircolo va montato prima di alimentare la bobina.', 'Massa comune fra Arduino e alimentazione della bobina.'],
    steps: ['Monta: 5 V → bobina del relè → drain; source a GND; diodo 1N4007 con catodo a 5 V e anodo sul drain.', 'Gate al pin D8 attraverso 220 Ω, e 100 kΩ fra gate e GND.', 'Con un filo porta D8 a 5 V (o usa il programma dello strato p01): misura la tensione fra drain e source e la corrente nella bobina.'],
    measure: [{ key: 'vds', label: 'VDS con relè eccitato', unit: 'V' }, { key: 'i', label: 'Corrente nella bobina', unit: 'mA' }],
    compare: m => [`RDS(on) ricavata: ${(m.vds / (m.i / 1000)).toFixed(3)} Ω. Confrontala con il valore del datasheet a VGS = 4,5 V o 5 V: se è molto più alta, il MOSFET non è davvero logic level.`],
  },
  next: 'Il MOSFET come interruttore torna nei ponti H dei motori (a01) e nelle uscite digitali protette; il diodo di ricircolo in ogni carico induttivo. Le porte logiche di e06 sono fatte di transistor usati proprio così.',
});

ESE.layer({
  id: 'e06', domain: 1, title: 'Porte logiche, flip-flop e livelli logici', en: 'Logic gates, flip-flops and logic levels',
  requires: ['e05'],
  objectives: [
    'Costruire porte NOT, NAND e NOR con transistor usati come interruttori e verificarne la tabella di verità.',
    'Leggere i livelli logici di un ingresso (VIL, VIH) e capire la zona indefinita e il margine di rumore.',
    'Spiegare la differenza fra logica combinatoria e sequenziale: latch SR, flip-flop D, registri a scorrimento, contatori.',
    'Riconoscere i rischi di metastabilità quando un segnale asincrono entra in un circuito sincrono.',
  ],
  observe: {
    text: 'Una porta NAND fatta con due MOSFET in serie e un resistore di pull-up. Porta a 5 V entrambi gli ingressi: solo allora l\'uscita scende. Con un solo ingresso alto il percorso verso massa è interrotto e il pull-up tiene l\'uscita alta.',
    circuit: {
      parts: gateCircuit({ s: [{ q: 'A' }, { q: 'B' }] }, 10000, { A: 1, B: 0 }),
      sliders: [{ part: 'VA', key: 'value', label: 'Ingresso A', unit: 'V', min: 0, max: 5, step: 5 }, { part: 'VB', key: 'value', label: 'Ingresso B', unit: 'V', min: 0, max: 5, step: 5 }, { part: 'RPU', key: 'value', label: 'Pull-up', unit: 'Ω', min: 1000, max: 220000, step: 1000, log: true }],
      meters: [{ kind: 'V', node: 'out', label: 'Uscita Y' }, { kind: 'I', part: 'RPU', label: 'Corrente nel pull-up' }],
    },
  },
  theory: `## Dal transistor alla logica
Un MOSFET acceso da una tensione di gate alta è un interruttore chiuso. Con un resistore di **pull-up** fra VCC e l'uscita:

- **NOT**: un MOSFET verso massa. Ingresso alto → MOSFET chiuso → uscita bassa.
- **NAND**: due MOSFET **in serie**. L'uscita scende solo se A **e** B sono alti.
- **NOR**: due MOSFET **in parallelo**. Basta un ingresso alto per portare giù l'uscita.

Combinando serie e parallelo si ottiene qualunque funzione «negata»: per esempio Y = NOT(A·B + C) è (A serie B) in parallelo a C. La porta NAND da sola basta a costruire tutte le altre (è **universale**), come la NOR. Valgono le leggi di **De Morgan**: NOT(A·B) = NOT A + NOT B e NOT(A + B) = NOT A · NOT B.

Questa è la logica NMOS a carico resistivo: semplice ma consuma corrente quando l'uscita è bassa. La logica **CMOS** delle famiglie 74HC e dei microcontrollori sostituisce il resistore con una rete complementare di MOSFET a canale P: in condizioni statiche non scorre corrente, si consuma solo commutando.

## Livelli logici
Un ingresso digitale interpreta una tensione come 0 o 1 secondo soglie garantite. Per l'ATmega328P (capitolo «Electrical Characteristics», tabella delle caratteristiche in continua) con VCC fra 2,4 e 5,5 V:

\`\`\`
VIL max = 0,3 · VCC   → 1,5 V a 5 V    (sotto: sicuramente 0)
VIH min = 0,6 · VCC   → 3,0 V a 5 V    (sopra: sicuramente 1)
\`\`\`

Fra le due soglie c'è la **zona indefinita**: il chip può leggere 0 o 1, e un segnale che ci resta a lungo fa anche consumare corrente allo stadio d'ingresso. Il **margine di rumore** è la distanza fra il livello garantito in uscita da chi trasmette e la soglia di chi riceve. Esempio pratico: un dispositivo a 3,3 V dà al massimo 3,3 V come «1», che supera VIH = 3,0 V di un 5 V di soli 0,3 V: funziona, ma con poco margine; spesso serve un traslatore di livello (level shifter).

## Logica sequenziale
Una porta combinatoria dipende solo dagli ingressi attuali. Un circuito **sequenziale** ha memoria:

- **latch SR**: due NOR (o NAND) con l'uscita di ciascuna riportata all'ingresso dell'altra; S mette a 1, R mette a 0, con entrambi a riposo mantiene lo stato.
- **flip-flop D** (edge-triggered): sul **fronte di salita** del clock copia D in Q e lo mantiene fino al fronte successivo. Il dato deve restare stabile un tempo di **setup** prima del fronte e di **hold** dopo.
- **registro a scorrimento** (shift register, es. 74HC595): una catena di flip-flop D; a ogni fronte ogni bit passa al successivo.
- **contatore**: flip-flop che si invertono (toggle); quattro stadi contano da 0 a 15 e ricominciano.

Se un segnale asincrono (un pulsante, un sensore) cambia proprio durante la finestra di setup/hold, il flip-flop può restare per un tempo imprevedibile a metà strada: è la **metastabilità**. Si riduce il rischio facendo passare il segnale per due flip-flop in cascata (sincronizzatore). Dentro il microcontrollore lo fa già il circuito di sincronizzazione degli ingressi: il datasheet, nel capitolo «I/O-Ports» («Reading the Pin»), spiega che il valore letto in PINx arriva con un ritardo dovuto proprio a questo sincronizzatore.

> Il simulatore modella i MOSFET come interruttori con soglia a 2 V e la porta successiva come un carico da 100 kΩ: le tensioni sono plausibili ma i tempi di commutazione non sono simulati. I flip-flop di questo strato sono calcolati con un modello logico a eventi, non con il simulatore elettrico.`,
  schematic: `
   NAND NMOS                NOR NMOS
   VCC ─[Rpu]─┬── Y         VCC ─[Rpu]─┬───────┬── Y
              │                        │       │
       A ──┤ Q1                 A ──┤ Q1  B ──┤ Q2
              │                        │       │
       B ──┤ Q2               GND ─────┴───────┘
              │
   GND ───────┘

   Flip-flop D:  D ──┤D   Q├── Q      Q prende il valore di D
               CLK ──┤>    │          sul fronte di salita di CLK`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: '«Electrical Characteristics» → tabella «DC Characteristics», righe VIL e VIH', what: 'soglie d\'ingresso 0,3·VCC e 0,6·VCC' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «I/O-Ports», paragrafo «Reading the Pin»', what: 'sincronizzatore sugli ingressi e ritardo di lettura' },
    { doc: 'Datasheet del registro a scorrimento 74HC595 (Texas Instruments o Nexperia)', ref: 'tabella delle funzioni e diagramma temporale', what: 'shift register con latch d\'uscita: SER, SRCLK, RCLK' },
  ],
  terms: { 'porta logica': 'logic gate', 'tabella di verità': 'truth table', 'livello logico': 'logic level', 'margine di rumore': 'noise margin', 'zona indefinita': 'undefined region', 'flip-flop': 'flip-flop', 'fronte di salita': 'rising edge', 'registro a scorrimento': 'shift register', 'contatore': 'counter', 'metastabilità': 'metastability', 'traslatore di livello': 'level shifter' },
  exercises: [
    {
      id: 'e06-predict', type: 'PREDICT', title: 'La tabella di verità di una rete',
      text: 'Una porta NMOS ha i transistor A e B in parallelo fra loro, e il gruppo in serie al transistor C verso massa; pull-up da 10 kΩ. Prevedi la tabella di verità. Codificala come numero: il bit i vale l\'uscita quando C·4 + B·2 + A = i (per esempio, se l\'uscita è 1 solo per A = B = C = 0, il codice è 1).',
      ask: [
        { label: 'Codice della tabella di verità (0–255)', value: () => { let code = 0; for (let i = 0; i < 8; i++) { const s = new ESE.Circuit(gateCircuit({ s: [{ p: [{ q: 'A' }, { q: 'B' }] }, { q: 'C' }] }, 10000, { A: i & 1, B: (i >> 1) & 1, C: (i >> 2) & 1 })).dc(); if (s.v('out') >= VIH) code |= 1 << i; } return code; } },
        { label: 'Tensione d\'uscita con A = 1, B = 0, C = 1 (V)', value: () => new ESE.Circuit(gateCircuit({ s: [{ p: [{ q: 'A' }, { q: 'B' }] }, { q: 'C' }] }, 10000, { A: 1, B: 0, C: 1 })).dc().v('out'), tol: 0.05 },
      ],
      hints: ['L\'uscita è bassa quando esiste un percorso chiuso verso massa: serve C acceso e almeno uno fra A e B.', 'Y = NOT((A + B) · C). È 0 per i = 5, 6, 7, cioè C = 1 con A o B a 1.', 'Bit a 1 per i = 0, 1, 2, 3, 4: codice 0b00011111 = 31. Con il percorso chiuso l\'uscita è praticamente a 0 V.'],
      explain: 'Il codice vale 31. Il trucco di codificare la tabella in un numero è lo stesso usato dalle LUT (look-up table) delle FPGA: una funzione di 3 ingressi è un byte.',
    },
    {
      id: 'e06-wire', type: 'WIRE', title: 'Costruisci una NAND',
      text: 'Con due MOSFET e un resistore di pull-up costruisci una porta NAND. L\'uscita pilota un ingresso modellato come 100 kΩ verso massa e deve dare livelli validi per il 328P (≤ 1,5 V o ≥ 3,0 V) su tutte le combinazioni; quando l\'uscita è bassa, il pull-up non deve assorbire più di 1 mA.',
      choices: [
        { key: 'topo', label: 'Collegamento dei due MOSFET', options: ['in parallelo', 'in serie'] },
        { key: 'r', label: 'Pull-up', unit: 'Ω', options: E12.filter(v => v >= 1000 && v <= 220000) },
      ],
      starterChoices: { topo: 'in parallelo', r: 1000 },
      solutionChoices: { topo: 'in serie', r: 10000 },
      build: c => gateCircuit(c.topo === 'in serie' ? { s: [{ q: 'A' }, { q: 'B' }] } : { p: [{ q: 'A' }, { q: 'B' }] }, +c.r, { A: 1, B: 1 }),
      goal: (s, c) => checkGate(c.topo === 'in serie' ? { s: [{ q: 'A' }, { q: 'B' }] } : { p: [{ q: 'A' }, { q: 'B' }] }, +c.r, ['A', 'B'], x => (x.A && x.B) ? 0 : 1),
      hints: ['NAND: l\'uscita scende solo se entrambi gli ingressi sono alti. Che collegamento richiede che entrambi gli interruttori siano chiusi?', 'Il pull-up forma un partitore con il carico da 100 kΩ quando l\'uscita è alta, e assorbe 5 V / R quando è bassa.', 'Serie; R ≥ 5,6 kΩ per la corrente e non oltre 56 kΩ per restare sopra 3 V: 10 kΩ va bene.'],
      explain: 'In parallelo si ottiene una NOR. Un pull-up troppo piccolo spreca corrente quando l\'uscita è bassa, uno troppo grande fa scendere il livello alto sotto VIH appena l\'uscita è caricata: è lo stesso compromesso del pull-up di un pulsante (e07).',
    },
    {
      id: 'e06-ff', type: 'PREDICT', title: 'Flip-flop in catena',
      text: 'Un registro a scorrimento a 8 bit (come il 74HC595) è vuoto (tutti 0). A ogni fronte di salita del clock Q0 prende D, Q1 prende il vecchio Q0, e così via fino a Q7. Sugli 8 fronti D vale, in ordine: 1, 0, 1, 1, 0, 0, 1, 0. Poi, a parte, un contatore asincrono a 4 flip-flop T parte da 0 e riceve 23 impulsi di clock.',
      ask: (() => {
        const shift = () => { let q = new Array(8).fill(0); for (const d of [1, 0, 1, 1, 0, 0, 1, 0]) q = [d, ...q.slice(0, 7)]; return q.reduce((v, b, i) => v + b * 2 ** i, 0); };
        const ripple = n => { const q = [0, 0, 0, 0]; for (let k = 0; k < n; k++) { let i = 0; for (;;) { q[i] ^= 1; if (q[i] === 1 || i === 3) break; i++; } } return q.reduce((v, b, i) => v + b * 2 ** i, 0); };
        return [
          { label: 'Valore del registro dopo 8 fronti, Q7…Q0 come byte (es. 0xA5)', value: shift },
          { label: 'Valore del contatore dopo 23 impulsi (0–15)', value: () => ripple(23) },
        ];
      })(),
      hints: ['Nel registro il primo bit entrato è quello che ha fatto più strada: dopo 8 fronti si trova in Q7.', 'Q7…Q0 riporta la sequenza nell\'ordine in cui è entrata: 1 0 1 1 0 0 1 0. Un contatore a 4 bit ricomincia da 0 dopo 15.', 'Registro: 0b10110010 = 0xB2. Contatore: 23 − 16 = 7.'],
      explain: 'Il registro vale 0xB2: è così che con tre fili (dato, clock, latch) si pilotano 8 uscite. Il contatore vale 23 mod 16 = 7: è il principio dei timer del microcontrollore (p03), che contano gli impulsi di clock con flip-flop.',
    },
    {
      id: 'e06-datasheet', type: 'DATASHEET', title: 'Le soglie del 328P',
      text: 'Nel datasheet dell\'ATmega328P, capitolo «Electrical Characteristics», trova la tabella delle caratteristiche in continua (DC Characteristics). Riporta le soglie d\'ingresso dei pin di I/O (escluso il RESET) con VCC = 5 V.',
      ask: [
        { label: 'VIL massima a VCC = 5 V (V)', value: () => 0.3 * 5, tol: 0.01 },
        { label: 'VIH minima a VCC = 5 V (V)', value: () => 0.6 * 5, tol: 0.01 },
      ],
      hints: ['Le soglie sono date come frazione di VCC, non in volt.', 'Righe «Input Low Voltage, except XTAL1 and RESET pin» e «Input High Voltage, except XTAL1 and RESET pins»: 0,3·VCC e 0,6·VCC.'],
      explain: '1,5 V e 3,0 V. Fra le due soglie il valore letto non è garantito: un segnale analogico lento o un partitore sbagliato possono restarci a lungo.',
    },
    {
      id: 'e06-repair', type: 'REPAIR', title: 'Una porta su misura', final: true,
      text: 'Un allarme di macchina deve dare Y = 0 (allarme attivo basso) quando la protezione è aperta (C = 1) oppure quando entrambi i sensori di sovracorrente A e B sono attivi: Y = NOT(A·B + C). Disponi i tre MOSFET e scegli il pull-up: livelli validi su tutte le 8 combinazioni con il carico da 100 kΩ e al massimo 1 mA nel pull-up.',
      choices: [
        { key: 'ab', label: 'MOSFET A e B fra loro', options: ['in parallelo', 'in serie'] },
        { key: 'c', label: 'MOSFET C rispetto al gruppo A-B', options: ['in serie al gruppo', 'in parallelo al gruppo'] },
        { key: 'r', label: 'Pull-up', unit: 'Ω', options: E12.filter(v => v >= 1000 && v <= 220000) },
      ],
      starterChoices: { ab: 'in parallelo', c: 'in serie al gruppo', r: 1000 },
      solutionChoices: { ab: 'in serie', c: 'in parallelo al gruppo', r: 10000 },
      build: c => gateCircuit({ [c.c === 'in serie al gruppo' ? 's' : 'p']: [{ [c.ab === 'in serie' ? 's' : 'p']: [{ q: 'A' }, { q: 'B' }] }, { q: 'C' }] }, +c.r, { A: 0, B: 0, C: 0 }),
      goal: (s, c) => checkGate({ [c.c === 'in serie al gruppo' ? 's' : 'p']: [{ [c.ab === 'in serie' ? 's' : 'p']: [{ q: 'A' }, { q: 'B' }] }, { q: 'C' }] }, +c.r, ['A', 'B', 'C'], x => ((x.A && x.B) || x.C) ? 0 : 1),
      hints: ['Nella logica NMOS: AND = transistor in serie, OR = rami in parallelo, e l\'uscita è sempre negata.', 'A·B è un ramo con A e B in serie; «+ C» aggiunge un secondo ramo in parallelo.', 'A e B in serie, C in parallelo al gruppo, pull-up 10 kΩ.'],
      explain: 'La rete realizza una AOI (AND-OR-Invert), la porta più compatta in tecnologia MOS. Nota la scelta di un allarme attivo basso: se un filo si interrompe o la porta perde l\'alimentazione, il livello scende e l\'allarme scatta. È un primo esempio di progetto «fail-safe» (x01).',
    },
  ],
  lab: {
    needs: ['74hc00', 'breadboard', 'led', 'resistori', 'multimetro', 'arduino-uno'],
    safety: ['Alimentazione a 5 V dalla scheda.', 'Gli ingressi CMOS inutilizzati non vanno lasciati flottanti: collegali a GND o a VCC.', 'Un condensatore da 100 nF fra VCC e GND vicino all\'integrato.'],
    steps: ['Monta un 74HC00 (quattro NAND): pin 14 a 5 V, pin 7 a GND.', 'Collega gli ingressi 1A e 1B a 5 V o a GND con due fili; l\'uscita 1Y a un LED con 330 Ω.', 'Percorri le quattro combinazioni e misura la tensione d\'uscita con il multimetro.'],
    measure: [{ key: 'vh', label: 'Uscita a 1 (con LED)', unit: 'V' }, { key: 'vl', label: 'Uscita a 0', unit: 'V' }],
    compare: m => [`Margine rispetto alle soglie di un ingresso a 5 V: alto ${(m.vh - 3).toFixed(2)} V sopra VIH, basso ${(1.5 - m.vl).toFixed(2)} V sotto VIL.`, 'Confronta con i valori VOH e VOL garantiti dal datasheet del 74HC00 alla corrente del LED.'],
  },
  next: 'I flip-flop sono i bit dei registri del microcontrollore (m01–m02); i contatori diventano i timer (p03); il registro a scorrimento è il cuore di SPI (p08). I livelli logici tornano negli ingressi con pull-up (e07, p02).',
});

ESE.layer({
  id: 'e07', domain: 1, title: 'Pull-up e pull-down, alimentazione, regolatori e protezioni', en: 'Pull-up/pull-down, power supply, regulators and protection',
  requires: ['e06'],
  objectives: [
    'Dimensionare un resistore di pull-up o pull-down tenendo conto della corrente di perdita e del consumo.',
    'Calcolare la potenza dissipata da un regolatore lineare e la tensione minima d\'ingresso (dropout).',
    'Stendere un bilancio energetico (power budget) e stimare l\'autonomia a batteria.',
    'Proteggere un circuito contro l\'inversione di polarità e le sovratensioni: diodo serie, fusibile, TVS.',
  ],
  observe: {
    text: 'Un pulsante verso massa con un pull-up verso 5 V. Il pin del microcontrollore assorbe una piccola corrente di perdita. Aumenta il pull-up: la tensione a pulsante aperto scende pochissimo finché il resistore è ragionevole, poi crolla. Chiudi il pulsante e guarda la corrente nel pull-up.',
    circuit: {
      parts: [{ id: 'VCC', type: 'V', a: 'vcc', b: '0', value: 5 }, { id: 'RPU', type: 'R', a: 'vcc', b: 'in', value: 10000 }, { id: 'SW1', type: 'SW', a: 'in', b: '0', closed: false }, { id: 'ILK', type: 'I', a: 'in', b: '0', value: 1e-6 }],
      sliders: [{ part: 'RPU', key: 'value', label: 'Pull-up', unit: 'Ω', min: 1000, max: 10000000, step: 1000, log: true }, { part: 'SW1', key: 'closed', label: 'Pulsante premuto', options: [false, true] }, { part: 'ILK', key: 'value', label: 'Corrente di perdita', unit: 'A', min: 0, max: 0.0001, step: 0.000001 }],
      meters: [{ kind: 'V', node: 'in', label: 'Tensione sul pin' }, { kind: 'I', part: 'RPU', label: 'Corrente nel pull-up' }],
    },
  },
  theory: `## Pull-up e pull-down
Un ingresso digitale collegato solo a un pulsante aperto è **flottante**: non è né 0 né 1 e capta disturbi. Un resistore lo porta a un livello definito quando il pulsante è aperto:

- **pull-up**: resistore verso VCC, pulsante verso massa. Aperto = 1, premuto = 0 (logica attiva bassa, la più comune).
- **pull-down**: resistore verso massa, pulsante verso VCC. Aperto = 0, premuto = 1.

Il valore è un compromesso:

- **troppo basso**: a pulsante premuto scorre VCC/R (5 V su 1 kΩ = 5 mA sprecati; a batteria pesa);
- **troppo alto**: la corrente di perdita degli ingressi (il datasheet del 328P garantisce al massimo 1 µA per pin) e dei dispositivi collegati fa cadere tensione sul resistore; inoltre la linea diventa sensibile ai disturbi e lenta, perché il resistore carica la capacità della linea con τ = R·C.

Valori tipici: 4,7–10 kΩ per pulsanti e linee corte. L'ATmega328P ha **pull-up interni** da 20–50 kΩ (tabella «DC Characteristics», riga «I/O Pin Pull-up Resistor»), attivabili da firmware (p02): comodi, ma deboli per cavi lunghi o ambienti rumorosi.

## Linee open-drain e tempo di salita
Su un bus open-drain (I²C, linee di interrupt condivise) i dispositivi possono solo tirare la linea a 0; il pull-up la riporta a 1. Il tempo di salita dipende da R e dalla capacità del bus: fra il 30 % e il 70 % di VCC passano 0,847·R·C. La specifica I²C in modalità standard (100 kHz) chiede un tempo di salita non oltre 1000 ns e una corrente di assorbimento di 3 mA con 0,4 V in uscita: R ha quindi un minimo (corrente) e un massimo (velocità).

## Alimentazione e regolatori
Un **regolatore lineare** (serie 78xx, LDO) mantiene l'uscita costante dissipando la differenza come calore:

\`\`\`
P = (Vin − Vout) · I          Tj = Ta + P · θJA
\`\`\`

Da 12 V a 5 V con 200 mA: 1,4 W, troppi per un contenitore piccolo senza dissipatore. Ogni regolatore ha una tensione di **dropout**: per regolare serve Vin ≥ Vout + Vdropout (circa 2 V per un 7805 classico, qualche centinaio di mV per un LDO). Per salti grandi di tensione o correnti elevate si usa un **regolatore a commutazione** (switching, buck), con rendimenti tipici dell'80–95 %, al prezzo di rumore di commutazione da filtrare.

Il **bilancio energetico** (power budget) somma i consumi di ogni blocco: microcontrollore, LED, sensori, attuatori. Da qui si sceglie il regolatore e si stima l'autonomia: ore ≈ capacità (mAh) / corrente media (mA), da ridurre per tener conto di rendimento e invecchiamento della batteria.

## Protezioni
- **Inversione di polarità**: un diodo in serie è la soluzione più semplice (perde 0,6–1 V); un MOSFET a canale P montato come «diodo ideale» perde molto meno. In alternativa un diodo in parallelo all'ingresso con un **fusibile** a monte: con la polarità sbagliata il diodo conduce, il fusibile si interrompe e protegge il resto.
- **Sovratensioni e transitori**: un diodo **TVS** (Transient Voltage Suppressor) in parallelo all'alimentazione assorbe gli impulsi brevi (scariche elettrostatiche, commutazioni di carichi induttivi) limitandoli alla sua tensione di clamp.
- **Sovracorrente**: fusibili e fusibili ripristinabili (PTC) interrompono un guasto prima che bruci le piste.

> Il simulatore non modella fusibili né TVS: negli esercizi il fusibile è una resistenza piccola e lo si considera interrotto quando la corrente supera la sua taglia. I valori di corrente di perdita dei dispositivi esterni sono dati dell'esercizio, non di un componente reale. Le linee industriali (24 V, 4–20 mA) richiedono protezioni specifiche e spesso isolamento: le vedrai in s04, e non vanno mai collegate direttamente a un GPIO.`,
  schematic: `
   +5 V ─────┬──────────            +9 V ──►|── +Vcarico      (diodo serie
             │                       batt  D1 1N4007           contro l'inversione)
           [Rpu 10 kΩ]
             ├────────► PIN (ingresso, perdita ≤ 1 µA)
             │
            ─┴─ pulsante
   GND ──────┴──────────`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: '«Electrical Characteristics» → «DC Characteristics», righe «I/O Pin Pull-up Resistor» e «Input Leakage Current I/O Pin»', what: 'pull-up interni 20–50 kΩ, perdita d\'ingresso massima 1 µA' },
    { doc: 'Datasheet di un regolatore lineare 7805 (es. Texas Instruments LM340 / LM7805)', ref: 'tabella «Electrical Characteristics»: dropout voltage, thermal resistance', what: 'tensione di dropout e resistenza termica del contenitore' },
    { doc: 'NXP UM10204 «I2C-bus specification and user manual»', ref: 'tabella delle caratteristiche dei dispositivi I/O; paragrafo sul dimensionamento del pull-up', what: 'tempo di salita massimo, corrente di assorbimento a 0,4 V, formula 0,8473·R·C' },
  ],
  terms: { 'resistore di pull-up': 'pull-up resistor', 'resistore di pull-down': 'pull-down resistor', 'ingresso flottante': 'floating input', 'corrente di perdita': 'leakage current', 'regolatore lineare': 'linear regulator', 'tensione di caduta minima': 'dropout voltage', 'bilancio energetico': 'power budget', 'inversione di polarità': 'reverse polarity', 'fusibile': 'fuse', 'soppressore di transitori': 'TVS diode' },
  exercises: [
    {
      id: 'e07-wire', type: 'WIRE', title: 'Un pulsante che si legge',
      text: 'Collega un pulsante a un ingresso del 328P (perdita 1 µA) con un resistore. I due stati (aperto e premuto) devono dare due livelli logici validi e diversi (≤ 1,5 V e ≥ 3,0 V), e a pulsante premuto non devono scorrere più di 1 mA.',
      choices: [
        { key: 'res', label: 'Resistore', options: ['verso VCC', 'verso massa'] },
        { key: 'btn', label: 'Pulsante', options: ['verso VCC', 'verso massa'] },
        { key: 'r', label: 'Valore del resistore', unit: 'Ω', options: E12.filter(v => v >= 1000) },
      ],
      starterChoices: { res: 'verso VCC', btn: 'verso VCC', r: 10000 },
      solutionChoices: { res: 'verso VCC', btn: 'verso massa', r: 10000 },
      build: c => buttonNet(c),
      goal: (s, c) => {
        const open = new ESE.Circuit(buttonNet(c).map(p => p.id === 'SW1' ? { ...p, closed: false } : p)).dc();
        const lv = v => v >= VIH ? 1 : v <= VIL ? 0 : -1, a = lv(open.v('in')), b = lv(s.v('in')), i = Math.abs(s.i('SW1')) * 1000;
        return [[a !== -1 && b !== -1 && a !== b, 'Aperto e premuto danno livelli validi e diversi', `aperto ${open.v('in').toFixed(2)} V, premuto ${s.v('in').toFixed(2)} V`],
          [i <= 1, 'A pulsante premuto non oltre 1 mA', i.toFixed(2) + ' mA']];
      },
      hints: ['Resistore e pulsante devono andare verso alimentazioni opposte, altrimenti premere non cambia nulla.', 'Pull-up verso VCC e pulsante verso massa (o viceversa); poi il valore: a pulsante premuto la corrente è 5 V / R.', 'Pull-up da 10 kΩ verso VCC, pulsante verso massa: 0,5 mA premuto, 4,99 V aperto.'],
      explain: 'Anche la soluzione con pull-down da 10 kΩ e pulsante verso VCC funziona. Con resistore e pulsante dallo stesso lato il pin resta sempre allo stesso livello: premere non cambia niente.',
    },
    {
      id: 'e07-predict', type: 'PREDICT', title: 'Il regolatore che scotta',
      text: 'Una scheda assorbe 180 mA a 5 V da un regolatore lineare tipo 7805 alimentato a 12 V. Il regolatore ha un dropout di 2 V e, senza dissipatore, una resistenza termica giunzione-ambiente di 50 °C/W (dati dell\'esercizio). La temperatura ambiente nel quadro è 40 °C. Calcola potenza dissipata, temperatura di giunzione e tensione minima d\'ingresso. Poi stima l\'autonomia se la stessa scheda fosse alimentata da una batteria da 2000 mAh (ignora il rendimento).',
      ask: (() => {
        const vin = 12, vout = 5, i = 0.18, p = (vin - vout) * i;
        return [
          { label: 'Potenza dissipata dal regolatore (W)', value: () => p, tol: 0.01 },
          { label: 'Temperatura di giunzione (°C)', value: () => 40 + p * 50, tol: 1 },
          { label: 'Tensione minima d\'ingresso per regolare (V)', value: () => vout + 2, tol: 0.05 },
          { label: 'Autonomia con 2000 mAh (ore)', value: () => 2000 / (i * 1000), tol: 0.1 },
        ];
      })(),
      hints: ['Tutta la corrente della scheda attraversa il regolatore, che fa cadere su di sé la differenza fra ingresso e uscita.', 'P = (12 − 5) · 0,18; Tj = Ta + P · θJA; Vin min = Vout + dropout.', 'P = 1,26 W; Tj = 40 + 63 = 103 °C; Vin min = 7 V; autonomia = 2000 / 180 ≈ 11,1 h.'],
      explain: '103 °C di giunzione sono vicini ai limiti tipici di 125 °C: in un quadro chiuso d\'estate non c\'è margine. Le soluzioni sono un dissipatore, un\'alimentazione più bassa (9 V dimezza quasi la potenza) o un regolatore a commutazione.',
    },
    {
      id: 'e07-polarity', type: 'REPAIR', title: 'La batteria al contrario',
      text: 'Una scheda (modellata come 180 Ω, 50 mA) è alimentata da una batteria da 9 V e deve ricevere almeno 7,5 V. Un operatore ha montato la batteria al contrario e la scheda è guasta. Scegli una protezione: con la polarità giusta la scheda deve ricevere almeno 7,5 V; con quella invertita la tensione inversa sulla scheda non deve superare 1 V e nessun componente deve superare i limiti, a meno che un fusibile da 0,5 A non si sia interrotto.',
      choices: [{ key: 'p', label: 'Protezione', options: ['nessuna', 'diodo 1N4007 in serie', 'diodo 1N4007 in parallelo alla scheda', 'fusibile da 0,5 A e diodo 1N4007 in parallelo'] }],
      starterChoices: { p: 'nessuna' },
      solutionChoices: { p: 'diodo 1N4007 in serie' },
      build: c => polarityNet(c, 1, false),
      goal: (s, c) => {
        const net = (pol, fo) => polarityNet(c, pol, fo);
        let rev = new ESE.Circuit(net(-1, false)).dc(), blown = false;
        if (c.p.startsWith('fusibile') && Math.abs(rev.i('F1')) > 0.5) { blown = true; rev = new ESE.Circuit(net(-1, true)).dc(); }
        const vn = s.v('vl'), vr = rev.v('vl');
        return [[vn >= 7.5, 'Polarità giusta: almeno 7,5 V sulla scheda', vn.toFixed(2) + ' V'],
          [vr >= -1 && rev.warnings.length === 0, 'Polarità invertita: tensione inversa non oltre 1 V e nessun componente oltre i limiti', vr.toFixed(2) + ' V' + (blown ? ' (fusibile interrotto)' : '') + (rev.warnings[0] ? ' — ' + rev.warnings[0] : '')]];
      },
      hints: ['Con la batteria invertita la corrente deve essere bloccata, oppure deviata in un percorso che interrompa l\'alimentazione.', 'Un diodo in serie conduce solo nel verso giusto; un diodo in parallelo alla scheda conduce con la polarità invertita, ma la corrente va limitata o interrotta da qualcosa.', 'Il diodo in serie perde circa 0,8 V e lascia 8,2 V alla scheda; anche fusibile più diodo in parallelo funziona, a patto di cambiare il fusibile dopo l\'errore.'],
      explain: 'Il diodo in serie è la protezione più semplice e si ripristina da sola, ma consuma 0,8 V · 50 mA = 40 mW per sempre. Il diodo in parallelo senza fusibile cortocircuita la batteria e brucia; con il fusibile diventa una protezione «a sacrificio» senza perdite in funzionamento normale. Con correnti elevate si usa un MOSFET a canale P come diodo ideale.',
    },
    {
      id: 'e07-datasheet', type: 'DATASHEET', title: 'Pull-up interni e perdite',
      text: 'Nel datasheet dell\'ATmega328P, tabella «DC Characteristics» del capitolo «Electrical Characteristics», trova i limiti del resistore di pull-up dei pin di I/O e la corrente di perdita massima di un ingresso.',
      ask: [
        { label: 'Pull-up interno dei pin di I/O, valore minimo (kΩ)', value: () => 20 },
        { label: 'Pull-up interno dei pin di I/O, valore massimo (kΩ)', value: () => 50 },
        { label: 'Corrente di perdita massima di un pin di I/O (µA)', value: () => 1 },
      ],
      hints: ['Cerca la riga che inizia con «RPU».', 'Righe «I/O Pin Pull-up Resistor» (20–50 kΩ) e «Input Leakage Current I/O Pin» (1 µA).'],
      explain: 'Un pull-up interno può valere fino a 50 kΩ: con 1 µA di perdita cadono solo 50 mV, ma su un cavo di qualche metro i disturbi accoppiati hanno vita facile. Per i pulsanti remoti si aggiunge un pull-up esterno più forte e un filtro RC.',
    },
    {
      id: 'e07-repair', type: 'REPAIR', title: 'Il pull-up di un bus condiviso', final: true,
      text: 'Una linea open-drain collega 4 dispositivi; ognuno, a riposo, ha una corrente di perdita di 10 µA verso massa (dato dell\'esercizio) e la linea ha 200 pF di capacità. Requisiti: livello alto ≥ 3,5 V a riposo; quando un dispositivo tira giù la linea, corrente ≤ 3 mA; tempo di salita fra il 30 % e il 70 % di VCC non oltre 1 µs, misurato con il simulatore dei transitori. Il collega ha messo 10 kΩ e la comunicazione sbaglia i bit ad alta velocità.',
      choices: [{ key: 'r', label: 'Pull-up', unit: 'Ω', options: E12.filter(v => v >= 470 && v <= 47000) }],
      starterChoices: { r: 10000 },
      solutionChoices: { r: 4700 },
      build: c => [{ id: 'VCC', type: 'V', a: 'vcc', b: '0', value: 5 }, { id: 'RPU', type: 'R', a: 'vcc', b: 'bus', value: +c.r },
        ...[1, 2, 3, 4].map(k => ({ id: 'ILK' + k, type: 'I', a: 'bus', b: '0', value: 10e-6 }))],
      goal: (s, c) => {
        const high = s.v('bus');
        const low = new ESE.Circuit([{ id: 'VCC', type: 'V', a: 'vcc', b: '0', value: 5 }, { id: 'RPU', type: 'R', a: 'vcc', b: 'bus', value: +c.r }, { id: 'SW', type: 'SW', a: 'bus', b: '0', closed: true }]).dc();
        const isink = Math.abs(low.i('SW')) * 1000;
        const dt = 5e-9, tr = tran([{ id: 'VCC', type: 'V', a: 'vcc', b: '0', value: 5 }, { id: 'RPU', type: 'R', a: 'vcc', b: 'bus', value: +c.r }, { id: 'CB', type: 'C', a: 'bus', b: '0', value: 200e-12 },
          ...[1, 2, 3, 4].map(k => ({ id: 'ILK' + k, type: 'I', a: 'bus', b: '0', value: 10e-6 }))], 1e-5, dt, ['bus']);
        const trise = (crossTime(tr, 'bus', 0.7 * 5) - crossTime(tr, 'bus', 0.3 * 5)) * 1e9;
        return [[high >= 3.5, 'Livello alto a riposo ≥ 3,5 V', high.toFixed(2) + ' V'],
          [isink <= 3, 'Corrente con la linea tirata a 0 non oltre 3 mA', isink.toFixed(2) + ' mA'],
          [trise <= 1000, 'Tempo di salita 30 %–70 % non oltre 1000 ns', Number.isFinite(trise) ? trise.toFixed(0) + ' ns' : 'non raggiunge il 70 %']];
      },
      hints: ['Ci sono tre vincoli: due danno un limite massimo a R, uno un limite minimo.', 'Corrente: R ≥ 5 V / 3 mA ≈ 1,7 kΩ. Salita: 0,847 · R · 200 pF ≤ 1 µs, cioè R ≤ circa 5,9 kΩ. Livello alto: 5 V − R · 40 µA ≥ 3,5 V.', 'Qualunque valore E12 fra 1,8 kΩ e 5,6 kΩ: per esempio 4,7 kΩ (salita ≈ 0,85 µs, 1,06 mA).'],
      explain: 'Con 10 kΩ la salita dura circa 2 µs: a velocità elevate il ricevitore campiona il bit mentre la linea è ancora nella zona indefinita. Abbassare troppo R, invece, chiede ai dispositivi più corrente di quanta ne possano assorbire mantenendo un livello basso valido. È esattamente il calcolo del pull-up di un bus I²C (p08).',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'pulsanti', 'resistori', 'breadboard', 'multimetro', 'regolatore-7805', 'pila-9v'],
    safety: ['Solo pile o l\'alimentazione USB: nessuna tensione di rete.', 'Il 7805 può scaldare: non toccarlo durante la prova con carico.', 'Rispetta la piedinatura del regolatore (ingresso, massa, uscita) indicata nel datasheet del modello che hai.'],
    steps: ['Monta 5 V → 10 kΩ → nodo IN → pulsante → GND. Misura IN a pulsante aperto e premuto.', 'Alimenta un 7805 con la pila da 9 V, con un carico da 100 Ω in uscita (50 mA). Misura ingresso e uscita.', 'Calcola la potenza dissipata dal regolatore.'],
    measure: [{ key: 'vin', label: 'Ingresso del 7805', unit: 'V' }, { key: 'vout', label: 'Uscita del 7805', unit: 'V' }],
    compare: m => [`Potenza nel regolatore con 100 Ω: ${(((m.vin - m.vout) * m.vout / 100) * 1000).toFixed(0)} mW. Differenza ingresso-uscita ${(m.vin - m.vout).toFixed(2)} V: se è vicina al dropout (circa 2 V), la regolazione è al limite e una pila un po' scarica la farà cadere.`],
  },
  next: 'I pull-up interni vengono abilitati da firmware in p02; il dimensionamento dei pull-up torna in I²C (p08) e negli ingressi industriali protetti (s04); alimentazione e brown-out tornano in x02.',
});
})(typeof globalThis !== 'undefined' ? globalThis : this);
