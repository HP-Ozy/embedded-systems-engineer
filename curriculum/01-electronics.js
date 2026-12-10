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
})(typeof globalThis !== 'undefined' ? globalThis : this);
