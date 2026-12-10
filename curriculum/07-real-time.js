// Dominio 7 — Sistemi real-time (strati r01–r04).
// Latenze, jitter, periodi e corse critiche sono misurati sulla traccia reale dell'emulatore ATmega328P
// (fronti dei pin al ciclo di clock, registro degli interrupt con istante di richiesta, ingresso e uscita).
'use strict';
(function (G) {
const ESE = G.ESE;

const CYC_US = 16;   // cicli per microsecondo a 16 MHz

// Fronti esterni su un pin a istanti dati (ms): alterna 1 e 0 partendo da 1
const driveEdges = (m, pin, times) => { m.drive(pin, 0); times.forEach((t, i) => m.atMs(t, x => x.drive(pin, (i + 1) & 1))); };
// Istanti «irregolari» ma deterministici: passo base + scostamento che scorre su tutte le fasi del ciclo principale
const sweep = (n, startMs, stepUs, extraUs) => { const out = []; let t = startMs * 1000; for (let i = 0; i < n; i++) { out.push(t / 1000); t += stepUs + (i * 37 % extraUs); } return out; };
// Ritardi (µs) fra ogni fronte imposto su «inPin» e il primo fronte dello stesso livello su «outPin»
function responseUs(m, P, inPin, outPin, times) {
  return times.map((t, i) => { const lv = (i + 1) & 1, r = P.firstEdgeAfter(m, outPin, t, lv); return r === null ? Infinity : (r - t) * 1000; });
}
const maxOf = a => a.reduce((x, y) => Math.max(x, y), -Infinity);
const minOf = a => a.reduce((x, y) => Math.min(x, y), Infinity);

// ───────────────────────── r01 ─────────────────────────

const R01_TIMES = sweep(40, 0.2, 230, 97);

ESE.layer({
  id: 'r01', domain: 7, title: 'Polling e interrupt: latenza, jitter, determinismo', en: 'Polling vs interrupts: latency, jitter, determinism',
  requires: ['p04', 'p03'],
  objectives: [
    'Definire latenza, tempo di risposta, jitter e determinismo, e misurarli sulla traccia dei pin e degli interrupt.',
    'Confrontare il tempo di risposta di un ciclo a polling con quello di un interrupt, nel caso peggiore e non solo in media.',
    'Elencare i contributi alla latenza di un interrupt sull\'AVR: istruzione in corso, salto al vettore, prologo dell\'ISR, sezioni con interrupt disabilitati, altre ISR.',
    'Eliminare il jitter di un\'uscita periodica generandola in hardware con l\'output compare del timer.',
  ],
  observe: {
    text: 'Lo stesso segnale arriva su D2 e su D3. D2 è servito da un interrupt che copia il livello su D13; D3 è letto a polling dal ciclo principale, che fra una lettura e l\'altra lavora 50 µs, e copiato su D12. Nell\'analizzatore logico confronta i ritardi: D13 segue D2 dopo circa 3 µs, sempre; D12 segue D3 dopo un tempo che varia da quasi zero a oltre 50 µs.',
    program: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <util/delay.h>

ISR(INT0_vect) {
    if (PIND & (1 << PD2)) PORTB |= (1 << PB5); else PORTB &= ~(1 << PB5);
}

int main(void) {
    DDRB |= (1 << PB5) | (1 << PB4);
    EICRA = (1 << ISC00);                 // INT0 su qualunque cambiamento
    EIMSK = (1 << INT0);
    sei();
    while (1) {
        if (PIND & (1 << PD3)) PORTB |= (1 << PB4); else PORTB &= ~(1 << PB4);
        _delay_us(50);                    // «altro lavoro»
    }
}`,
  },
  theory: `## Che cosa vuol dire real-time
Un sistema è **real-time** (in tempo reale) quando la correttezza dipende anche da **quando** arriva il risultato, non solo da quale. Non significa «veloce»: significa **prevedibile**. Si distingue fra:

- **hard real-time**: una scadenza mancata è un guasto (l'arresto di un asse, l'apertura di una valvola di sicurezza);
- **soft real-time**: una scadenza mancata degrada il servizio (un fotogramma perso, un campione in ritardo).

## Le grandezze
- **latenza** (latency): dal momento in cui l'evento si verifica a quello in cui il firmware inizia a reagire (per un interrupt: da quando il flag si alza all'esecuzione della prima istruzione dell'ISR);
- **tempo di risposta** (response time): dall'evento all'effetto visibile, per esempio il fronte su un pin d'uscita;
- **jitter**: la variazione di un tempo che dovrebbe essere costante (latenza, periodo). Si misura come massimo meno minimo;
- **determinismo**: la proprietà di avere un caso peggiore noto e limitato.

Il dato che conta è il **caso peggiore** (worst case), non la media: una macchina che di solito risponde in 2 µs e una volta al giorno in 3 ms non rispetta una specifica di 1 ms.

## Polling
Nel polling il ciclo principale legge periodicamente l'ingresso. Il tempo di risposta peggiore è circa la **durata massima di un giro del ciclo**: se il ciclo fa altro lavoro per 50 µs, l'evento può aspettare fino a 50 µs, e il ritardo varia da giro a giro (jitter pari quasi all'intero periodo). Aggiungere lavoro al ciclo peggiora la risposta di **tutti** gli ingressi letti a polling. Il polling resta la scelta giusta quando l'evento è lento rispetto al ciclo, o quando si vuole un comportamento completamente prevedibile (il ciclo di scansione di un PLC, i01).

## Interrupt
Un interrupt interrompe il ciclo principale entro pochi cicli di clock. Sull'AVR (capitolo «AVR CPU Core», paragrafo «Interrupt Response Time»):

- l'istruzione in corso viene **completata** (fino a 4–5 cicli per le istruzioni più lunghe);
- la risposta dura almeno 4 cicli: salvataggio del PC sullo stack e salto al vettore, dove c'è un \`jmp\` all'ISR (3 cicli);
- l'**ISR** generata dal compilatore salva SREG e i registri che usa (il prologo) prima del tuo codice;
- se gli interrupt sono **disabilitati** (dentro un'altra ISR, in una sezione \`cli()\` … \`sei()\`), la richiesta aspetta: la latenza peggiore è la durata della più lunga di queste finestre;
- se sono pendenti più interrupt, vince il vettore con l'indirizzo più basso; gli altri aspettano.

Una regola segue da sola: **ISR brevi**. Il lavoro lungo si sposta nel ciclo principale, l'ISR registra solo l'evento.

## Jitter delle uscite periodiche
Un segnale periodico generato commutando un pin dentro un'ISR eredita il jitter della latenza: se l'ISR del timer arriva mentre ne sta girando un'altra lunga 20 µs, quel fronte arriva 20 µs dopo. L'**output compare** del timer invece commuta il pin **in hardware**, nel ciclo esatto del confronto: in modo CTC con \`COM1A0 = 1\` il pin OC1A si inverte a ogni confronto senza che la CPU intervenga. Jitter zero, qualunque cosa faccia il firmware.

## Misurare
Nell'emulatore ogni richiesta di interrupt è registrata con l'istante in cui il flag si alza, l'ingresso nell'ISR e l'uscita: la latenza si legge in cicli esatti. Su una scheda vera si usa un pin di test: si alza a inizio ISR e si abbassa alla fine, e l'oscilloscopio o l'analizzatore logico misurano ritardo e durata (q01).

> Il modello di interrupt dell'emulatore segue il datasheet (completamento dell'istruzione, 4 cicli di risposta, priorità per vettore). Semplificazione: il sincronizzatore d'ingresso dei pin (mezzo-uno ciclo e mezzo sul chip) non è modellato, quindi i ritardi misurati qui possono essere un ciclo più corti di quelli reali. Inoltre le periferiche vengono aggiornate alla fine di ogni istruzione: anche un fronte prodotto in hardware dal timer viene registrato con uno scarto di qualche ciclo (fino a circa 0,25 µs). La latenza registrata dall'emulatore va dal flag all'inizio della risposta, esclusi i 4 cicli fissi del salto al vettore.`,
  schematic: `
   segnale ──┬── D2 (INT0) ── ISR ──────────► D13   risposta: pochi µs, costante
             └── D3 ─────── polling nel ciclo ► D12  risposta: da 0 a un giro del ciclo

   evento   ─┐
   flag     ─┴─┐ latenza ┌─ prima istruzione dell'ISR
   ISR         └─────────┘████ corpo ████─ reti`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «AVR CPU Core», paragrafi «Reset and Interrupt Handling» e «Interrupt Response Time»', what: 'completamento dell\'istruzione, 4 cicli minimi di risposta, priorità secondo l\'indirizzo del vettore' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «16-bit Timer/Counter1 with PWM», paragrafo «Compare Match Output Unit» e tabella «Compare Output Mode, non-PWM»', what: 'COM1A1:0 = 01: OC1A si inverte in hardware a ogni confronto' },
  ],
  terms: { 'tempo reale': 'real-time', 'latenza': 'latency', 'tempo di risposta': 'response time', 'jitter': 'jitter', 'caso peggiore': 'worst case', 'interrogazione ciclica': 'polling', 'routine di servizio': 'interrupt service routine (ISR)', 'determinismo': 'determinism' },
  exercises: [
    {
      id: 'r01-measure', type: 'MEASURE', title: 'Latenza di un interrupt, cicli esatti',
      text: 'Esegui il programma: il ciclo principale fa aritmetica a 32 bit e ogni tanto disabilita gli interrupt per 3 µs. Sul pin D2 arrivano 40 fronti. Apri la vista degli interrupt e l\'analizzatore logico e misura: latenza minima e massima di INT0 in cicli (come la registra l\'emulatore: dal flag all\'inizio della risposta, cioè l\'attesa per l\'istruzione in corso o per gli interrupt disabilitati, esclusi i 4 cicli fissi del salto al vettore) e il ritardo massimo fra un fronte su D2 e la risposta su D13.',
      program: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <util/delay.h>
#include <stdint.h>

volatile uint32_t conta;

ISR(INT0_vect) {
    if (PIND & (1 << PD2)) PORTB |= (1 << PB5); else PORTB &= ~(1 << PB5);
}

int main(void) {
    DDRB |= (1 << PB5);
    EICRA = (1 << ISC00);
    EIMSK = (1 << INT0);
    sei();
    while (1) {
        conta = conta * 3 + 1;
        if ((conta & 7) == 0) { cli(); _delay_us(3); sei(); }
    }
}`,
      ms: 14,
      setup: m => driveEdges(m, 'D2', R01_TIMES),
      ask: [
        { label: 'Latenza minima di INT0 (cicli)', value: (m, P) => P.irqLatencyCycles(m, 'INT0').min, tol: 0 },
        { label: 'Latenza massima di INT0 (cicli)', value: (m, P) => P.irqLatencyCycles(m, 'INT0').max, tol: 2 },
        { label: 'Ritardo massimo D2 → D13 (µs)', value: (m, P) => maxOf(responseUs(m, P, 'D2', 'D13', R01_TIMES)), tol: 0.3 },
      ],
      hints: ['La vista degli interrupt elenca ogni ingresso in INT0 con l\'istante della richiesta e quello di ingresso: la differenza è la latenza.', 'Il minimo è dato dal caso in cui il flag si alza proprio alla fine di un\'istruzione (latenza 0: la risposta parte subito); il massimo dal caso in cui si alza appena dopo il cli().', 'Il massimo è di circa 3 µs = 48 cicli più qualche ciclo; al ritardo verso D13 aggiungi il prologo dell\'ISR e la lettura di PIND.'],
      explain: 'La latenza minima è di pochi cicli, ma quella che conta è la massima, dominata dalla sezione con gli interrupt disabilitati: è un costo che una riga di codice in un punto qualunque del programma impone a tutte le ISR.',
    },
    {
      id: 'r01-predict', type: 'PREDICT', title: 'Il caso peggiore del polling',
      text: 'Il ciclo principale copia D2 su D13 e poi lavora per 40 µs. Su D2 arrivano 40 fronti a istanti irregolari. Prevedi il ritardo massimo e minimo fra un fronte su D2 e la copia su D13, e quindi il jitter del tempo di risposta.',
      program: `#include <avr/io.h>
#include <util/delay.h>

int main(void) {
    DDRB |= (1 << PB5);
    while (1) {
        if (PIND & (1 << PD2)) PORTB |= (1 << PB5); else PORTB &= ~(1 << PB5);
        _delay_us(40);
    }
}`,
      ms: 14,
      setup: m => driveEdges(m, 'D2', R01_TIMES),
      ask: [
        { label: 'Ritardo massimo (µs)', value: (m, P) => maxOf(responseUs(m, P, 'D2', 'D13', R01_TIMES)), tol: 1.5 },
        { label: 'Ritardo minimo (µs)', value: (m, P) => minOf(responseUs(m, P, 'D2', 'D13', R01_TIMES)), tol: 1.5 },
        { label: 'Jitter del tempo di risposta: massimo − minimo (µs)', value: (m, P) => { const r = responseUs(m, P, 'D2', 'D13', R01_TIMES); return maxOf(r) - minOf(r); }, tol: 2 },
      ],
      hints: ['Il fronte può arrivare in un punto qualsiasi del giro del ciclo. Quanto dura un giro?', 'Caso migliore: il fronte arriva subito prima della lettura di PIND. Caso peggiore: subito dopo, e deve aspettare un giro intero.', 'Un giro dura circa 40 µs più poche istruzioni: il massimo è poco più di 40 µs, il minimo meno di 1 µs, il jitter quasi 40 µs.'],
      explain: 'Il jitter del polling è grande quanto il periodo del ciclo. Con un interrupt lo stesso programma risponderebbe in 1–2 µs con un jitter di pochi cicli.',
    },
    {
      id: 'r01-timing', type: 'TIMING', title: 'Rispondere entro 5 µs',
      text: 'D13 deve copiare il livello di D2 entro 5 µs da ogni fronte, ma il ciclo principale è occupato da un calcolo che dura 2 ms (simulato da _delay_ms(2), che deve restare). Riscrivi il programma in modo che la risposta non dipenda dal ciclo principale.',
      starter: `#include <avr/io.h>
#include <util/delay.h>

int main(void) {
    DDRB |= (1 << PB5);
    while (1) {
        if (PIND & (1 << PD2)) PORTB |= (1 << PB5); else PORTB &= ~(1 << PB5);
        _delay_ms(2);                     // calcolo lungo
    }
}`,
      solution: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <util/delay.h>

ISR(INT0_vect) {
    if (PIND & (1 << PD2)) PORTB |= (1 << PB5); else PORTB &= ~(1 << PB5);
}

int main(void) {
    DDRB |= (1 << PB5);
    EICRA = (1 << ISC00);                 // qualunque cambiamento
    EIMSK = (1 << INT0);
    sei();
    while (1) {
        _delay_ms(2);                     // calcolo lungo
    }
}`,
      require: [[/_delay_ms\s*\(\s*2\s*\)/, 'Il calcolo lungo del ciclo principale (_delay_ms(2)) deve restare.']],
      scenarios: [[0.3, 397, 211], [0.5, 1311, 503], [0.1, 89, 61]].map(([s, step, ex], k) => {
        const times = sweep(30, s, step, ex);
        return {
          name: `Fronti n. ${k + 1}`, ms: Math.ceil(times[times.length - 1]) + 3,
          setup: m => driveEdges(m, 'D2', times),
          check: (m, ref, P) => { const r = responseUs(m, P, 'D2', 'D13', times), w = maxOf(r); return [[w <= 5, 'Ogni fronte copiato su D13 entro 5 µs', w === Infinity ? 'un fronte non è mai stato copiato' : P.fmt(w, 2) + ' µs nel caso peggiore']]; },
        };
      }),
      hints: ['Con il polling il caso peggiore è un giro del ciclo: 2 ms. Nessun riordino del ciclo può scendere a 5 µs.', 'Serve un interrupt su D2 (INT0) che scatti su entrambi i fronti e copi il livello.', 'EICRA = (1 << ISC00); EIMSK = (1 << INT0); sei(); e ISR(INT0_vect) { if (PIND & (1 << PD2)) PORTB |= (1 << PB5); else PORTB &= ~(1 << PB5); }'],
      explain: 'Ora il tempo di risposta è fatto di latenza (4–5 cicli più l\'istruzione in corso), prologo dell\'ISR e due istruzioni: circa 3,5 µs, indipendente da quanto lavora il ciclo principale.',
    },
    {
      id: 'r01-final', type: 'OPTIMIZE', title: 'Un clock da 1 kHz senza jitter', final: true,
      text: 'Su D9 serve un\'onda quadra a 1 kHz (periodo 1 ms) con jitter del periodo non superiore a 0,3 µs. Il codice iniziale la genera commutando il pin nell\'ISR di Timer1, ma il programma ha anche un\'ISR su INT0 (D2) che dura circa 20 µs e che non si può accorciare né eliminare: quando le due si sovrappongono il fronte arriva in ritardo. Rendi l\'onda quadra indipendente dalle ISR. Gli eventi su D2 devono continuare a essere serviti tutti.',
      starter: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <util/delay.h>
#include <stdint.h>

volatile uint16_t eventi;

ISR(INT0_vect) {                          // da non toccare
    eventi++;
    _delay_us(20);
}

ISR(TIMER1_COMPA_vect) {
    PINB = (1 << PINB1);                  // commuta D9
}

int main(void) {
    DDRB |= (1 << PB1);
    EICRA = (1 << ISC01) | (1 << ISC00);  // fronte di salita
    EIMSK = (1 << INT0);
    OCR1A = 999;                          // 1000 · 0,5 µs = 500 µs
    TCCR1B = (1 << WGM12) | (1 << CS11);  // CTC, prescaler 8
    TIMSK1 = (1 << OCIE1A);
    sei();
    while (1) { }
}`,
      solution: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <util/delay.h>
#include <stdint.h>

volatile uint16_t eventi;

ISR(INT0_vect) {                          // da non toccare
    eventi++;
    _delay_us(20);
}

int main(void) {
    DDRB |= (1 << PB1);
    EICRA = (1 << ISC01) | (1 << ISC00);
    EIMSK = (1 << INT0);
    OCR1A = 999;
    TCCR1A = (1 << COM1A0);               // OC1A si inverte in hardware a ogni confronto
    TCCR1B = (1 << WGM12) | (1 << CS11);
    sei();
    while (1) { }
}`,
      require: [[/ISR\s*\(\s*INT0_vect\s*\)\s*\{[^}]*_delay_us\s*\(\s*20\s*\)/, 'L\'ISR di INT0 con il suo _delay_us(20) deve restare.']],
      scenarios: [[1, 433, 389], [2, 1201, 677]].map(([s, step, ex], k) => {
        const times = []; for (const t of sweep(60, s, step, ex)) times.push(t, t + 0.005);
        return {
          name: `Eventi su D2 n. ${k + 1}`, ms: 30,
          setup: m => driveEdges(m, 'D2', times.filter(t => t < 29.9)),
          check: (m, ref, P) => {
            const sg = P.signal(m, 'B1', 1, 30), nEv = Math.floor(times.filter(t => t < 29.9).length / 2), got = P.variable(m, 'eventi');
            return [
              [sg.freqHz !== null && Math.abs(sg.freqHz - 1000) < 1, 'Frequenza 1 kHz', sg.freqHz === null ? 'nessun segnale' : P.fmt(sg.freqHz, 2) + ' Hz'],
              [sg.jitterUs !== null && sg.jitterUs <= 0.3, 'Jitter del periodo ≤ 0,3 µs', sg.jitterUs === null ? '—' : P.fmt(sg.jitterUs, 3) + ' µs'],
              [got === nEv, 'Tutti gli eventi su D2 serviti', `${got} su ${nEv}`],
            ];
          },
        };
      }),
      hints: ['Finché il fronte è prodotto da un\'istruzione, dipende da quando la CPU riesce a eseguirla.', 'Il Timer1 può pilotare da solo il pin OC1A (D9) al confronto: guarda i bit COM1A1:COM1A0 in modo non-PWM.', 'TCCR1A = (1 << COM1A0) in CTC: il pin si inverte a ogni confronto. Togli l\'ISR del timer e il bit OCIE1A.'],
      explain: 'L\'uscita hardware del timer ha jitter nullo rispetto al clock: è il principio con cui si generano PWM, clock per periferiche e impulsi di comando dei motori. La CPU resta libera, e la durata delle ISR non conta più per quel segnale.',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'analizzatore-logico', 'pulsanti', 'breadboard'],
    safety: ['Solo segnali a 5 V generati dalla scheda o da un pulsante verso GND con pull-up.', 'L\'analizzatore logico va collegato con la massa in comune alla scheda.'],
    steps: ['Collega un generatore di impulsi (o un secondo Arduino che commuta un pin) a D2 e D3 insieme.', 'Carica il programma del banco (interrupt su D2 → D13, polling su D3 → D12).', 'Con l\'analizzatore logico misura il ritardo D2 → D13 e D3 → D12 su almeno 50 fronti e annota minimo e massimo.'],
    measure: [{ key: 'irqmax', label: 'Ritardo massimo D2 → D13', unit: 'µs' }, { key: 'pollmax', label: 'Ritardo massimo D3 → D12', unit: 'µs' }],
    compare: m => [`Il polling è ${(m.pollmax / Math.max(0.1, m.irqmax)).toFixed(0)} volte più lento nel caso peggiore. Sulla scheda vera l'interrupt di sistema del timer di Arduino non c'è (niente core Arduino), quindi i valori dovrebbero essere vicini a quelli dell'emulatore.`],
  },
  next: 'r02 organizza più compiti periodici con un tick da timer e misura periodi, jitter e tempi di esecuzione; r03 mostra il prezzo delle sezioni con interrupt disabilitati e perché a volte sono indispensabili.',
});

// ───────────────────────── r02 ─────────────────────────

// Periodo misurato fra fronti di commutazione consecutivi (qualunque livello), in ms
const toggleIntervals = (m, P, pin, from, to) => { const e = P.edges(m, pin, from, to).filter(x => x.level !== -1).map(x => x.cycle); return e.slice(1).map((c, i) => (c - e[i]) / 16000); };

ESE.layer({
  id: 'r02', domain: 7, title: 'Super loop, scheduler cooperativo, deadline, WCET', en: 'Super loop, cooperative scheduler, deadlines, WCET',
  requires: ['r01'],
  objectives: [
    'Riconoscere i limiti di un super loop: periodi che dipendono dalla durata di tutti i compiti.',
    'Costruire uno scheduler cooperativo con un tick da timer, senza perdere tick quando un compito dura più di un tick.',
    'Misurare il tempo di esecuzione nel caso peggiore (WCET) di una funzione dai cicli e da un pin di test.',
    'Spezzare un compito lungo in passi brevi (macchina a stati) perché i compiti con scadenza stretta rispettino la deadline.',
  ],
  observe: {
    text: 'Uno scheduler cooperativo: Timer0 genera un tick ogni 1 ms; il ciclo principale esegue il compito A ogni 10 ms (D8), B ogni 25 ms (D9), C ogni 100 ms (D10). Nell\'analizzatore logico i periodi sono esatti e non dipendono da quanto dura ciascun compito.',
    program: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

volatile uint8_t tick;                    // incrementato dall'ISR, letto in un colpo solo (8 bit)

ISR(TIMER0_COMPA_vect) { tick++; }

int main(void) {
    DDRB |= (1 << PB0) | (1 << PB1) | (1 << PB2);
    OCR0A = 249;                          // 16 MHz / 64 / 250 = 1 kHz
    TCCR0A = (1 << WGM01);
    TCCR0B = (1 << CS01) | (1 << CS00);
    TIMSK0 = (1 << OCIE0A);
    sei();
    uint8_t visto = 0, a = 0, b = 0, c = 0;
    while (1) {
        while (visto != tick) {           // recupera anche i tick arretrati
            visto++;
            if (++a >= 10)  { a = 0; PINB = (1 << PINB0); }
            if (++b >= 25)  { b = 0; PINB = (1 << PINB1); }
            if (++c >= 100) { c = 0; PINB = (1 << PINB2); }
        }
    }
}`,
  },
  theory: `## Il super loop
La struttura più semplice di un firmware è il **super loop**: un ciclo infinito che chiama un compito dopo l'altro.

\`\`\`
while (1) { leggi_ingressi(); controlla(); aggiorna_display(); comunica(); }
\`\`\`

È facile da capire e da verificare, ma ogni compito gira con un periodo pari alla **somma delle durate di tutti**: se \`comunica()\` a volte impiega 5 ms, tutti gli altri rallentano di 5 ms. Con dei \`_delay_ms\` per «dare il ritmo» il problema peggiora: il ritardo si somma al tempo di calcolo, e il periodo deriva.

## Lo scheduler cooperativo a tick
Si separa il **quando** dal **cosa**:

- un timer genera un interrupt periodico, il **tick** (tipicamente 1 ms). L'ISR fa solo \`tick++\`;
- il ciclo principale confronta il tick con l'ultimo visto e, per ogni tick nuovo, decide quali compiti sono **pronti** (un contatore per compito, o un confronto con l'istante dell'ultima esecuzione);
- i compiti girano fino alla fine e restituiscono il controllo: **cooperativo** (non preemptive). Nessun compito viene interrotto da un altro, solo dalle ISR.

Due dettagli fanno la differenza:

- **non perdere tick**: se un compito dura più di un tick, nel frattempo i tick si accumulano. Un flag booleano «è arrivato un tick» ne perde; un contatore no. Il ciclo \`while (visto != tick) { visto++; ... }\` li recupera tutti;
- il contatore condiviso con l'ISR deve essere letto in modo **atomico**: a 8 bit lo è sempre; a 16 bit no (r03).

## Deadline e WCET
Ogni compito periodico ha un **periodo** T, un **tempo di esecuzione** C e una **scadenza** (deadline) D, spesso uguale al periodo. Per verificare a priori che le scadenze siano rispettate serve il **WCET** (worst-case execution time), il tempo di esecuzione nel caso peggiore, non quello medio. Si ottiene:

- **misurando**: un pin di test alto all'inizio, basso alla fine, e l'analizzatore logico su molti casi, oppure i cicli del timer letti prima e dopo; è facile, ma il caso peggiore potrebbe non essersi presentato;
- **analizzando**: si contano i cicli del percorso più lungo del codice macchina (sull'AVR il datasheet dà i cicli di ogni istruzione); è sicuro solo se si conoscono i limiti di ogni ciclo.

Una condizione necessaria è che l'**utilizzazione** \`U = Σ Ci/Ti\` sia minore di 1. In uno scheduler cooperativo c'è un vincolo in più: un compito con scadenza stretta può essere ritardato dal **compito più lungo** di tutti, perché nessuno lo interrompe. Il ritardo massimo di un compito è il WCET del compito più lungo fra quelli che possono essere in esecuzione al suo rilascio.

## Spezzare i compiti lunghi
Se un compito lento (aggiornare un display, calcolare una media su molti campioni, scrivere la EEPROM) dura più della scadenza di un compito veloce, lo si spezza in **passi** brevi: una macchina a stati (f01) che a ogni chiamata fa un pezzo di lavoro e ricorda dove è arrivata. Il WCET del compito diventa quello di un passo.

## Quando non basta
Lo scheduler cooperativo è deterministico, leggero e senza corse critiche fra compiti (uno solo gira alla volta). Diventa scomodo quando i compiti hanno tempi molto diversi e scadenze strette: si spezzano molti compiti a mano. È il punto in cui si passa a un RTOS con **preemption** (r04).

> Gli esercizi simulano il «lavoro» con \`_delay_us\` e \`_delay_ms\`: durate esatte e note. Nel codice vero la durata dipende dai dati e dai percorsi; per questo il WCET si misura su molti casi, compresi quelli estremi, e si tiene un margine.`,
  schematic: `
   Timer0 CTC 1 kHz ──► ISR: tick++
                              │
   while (1) ◄────────────────┘ confronta tick e visto
     ├─ A ogni 10 ms  ──► D8
     ├─ B ogni 25 ms  ──► D9
     └─ C ogni 100 ms ──► D10

   periodo A   |<─ T ─>|<─ T ─>|<─ T ─>|
   esecuzione   █C       █C      ███████ C nel caso peggiore (WCET)
   deadline           ▲D      ▲D      ▲D`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «8-bit Timer/Counter0 with PWM», paragrafo «Clear Timer on Compare Match (CTC) Mode»', what: 'tick periodico: f = fclk / (N · (1 + OCR0A))' },
    { doc: 'Microchip AVR Instruction Set Manual', ref: 'tabella riassuntiva delle istruzioni, colonna «#Clocks»', what: 'cicli di ogni istruzione, base per contare il WCET di un percorso' },
  ],
  terms: { 'ciclo infinito principale': 'super loop', 'pianificatore cooperativo': 'cooperative scheduler', 'tick di sistema': 'system tick', 'scadenza': 'deadline', 'tempo di esecuzione nel caso peggiore': 'worst-case execution time (WCET)', 'utilizzazione': 'CPU utilization', 'compito': 'task', 'rilascio': 'release' },
  exercises: [
    {
      id: 'r02-predict', type: 'PREDICT', title: 'I periodi di un super loop',
      text: 'Il super loop commuta D8 (compito A), poi lavora 3 ms (compito B); una volta ogni quattro giri il compito C lavora altri 7 ms. Prevedi l\'intervallo minimo e massimo fra due commutazioni di D8 e il periodo medio di A su molti giri.',
      program: `#include <avr/io.h>
#include <util/delay.h>
#include <stdint.h>

int main(void) {
    DDRB |= (1 << PB0);
    uint8_t n = 0;
    while (1) {
        PINB = (1 << PINB0);              // A
        _delay_ms(3);                     // B
        if (++n >= 4) { n = 0; _delay_ms(7); }   // C, un giro su quattro
    }
}`,
      ms: 130,
      ask: [
        { label: 'Intervallo minimo fra due commutazioni di D8 (ms)', value: (m, P) => minOf(toggleIntervals(m, P, 'B0', 0.1, 130)), tol: 0.05 },
        { label: 'Intervallo massimo (ms)', value: (m, P) => maxOf(toggleIntervals(m, P, 'B0', 0.1, 130)), tol: 0.05 },
        { label: 'Intervallo medio su 4 giri (ms)', value: (m, P) => { const v = toggleIntervals(m, P, 'B0', 0.1, 130).slice(0, 24); return v.reduce((a, b) => a + b, 0) / v.length; }, tol: 0.05 },
      ],
      hints: ['Ogni giro dura quanto la somma di ciò che fa: in tre giri su quattro solo B.', 'Nel quarto giro si aggiungono i 7 ms di C.', 'Minimo circa 3 ms, massimo circa 10 ms, media (3 + 3 + 3 + 10) / 4 = 4,75 ms (più pochi microsecondi di istruzioni).'],
      explain: 'Il compito A non ha un periodo: ha una sequenza di intervalli che dipende da tutti gli altri compiti. Basta modificare C perché cambi anche A, anche se nessuno ha toccato il codice di A.',
    },
    {
      id: 'r02-measure', type: 'MEASURE', title: 'Il WCET di una funzione',
      text: 'La funzione filtro() ha una durata che dipende dal dato letto su A0–A5. Il programma alza D12 prima di chiamarla e lo abbassa dopo; il dato cambia nel tempo. Con l\'analizzatore logico misura la durata massima e minima (in µs) degli impulsi su D12.',
      program: `#include <avr/io.h>
#include <stdint.h>

volatile uint16_t uscita;

static uint16_t filtro(uint8_t x) {
    uint16_t acc = 0;
    for (uint8_t i = 0; i < x; i++) acc += (uint16_t)i * i;
    if (x & 1) acc ^= 0x5A5A;
    return acc;
}

int main(void) {
    DDRB |= (1 << PB4);
    while (1) {
        uint8_t x = PINC & 0x3F;
        PORTB |= (1 << PB4);
        uscita = filtro(x);
        PORTB &= ~(1 << PB4);
    }
}`,
      ms: 12,
      setup: m => { const vals = [5, 40, 63, 0, 22, 17, 63, 2, 33, 48, 11]; vals.forEach((v, i) => m.atMs(i, x => [0, 1, 2, 3, 4, 5].forEach(b => x.drive('C' + b, (v >> b) & 1)))); },
      ask: [
        { label: 'Durata massima dell\'impulso su D12 (µs)', value: (m, P) => maxOf(P.pulses(m, 'B4', 1, 0.05, 11.9).map(p => p.ms * 1000)), tol: 0.5 },
        { label: 'Durata minima (µs)', value: (m, P) => minOf(P.pulses(m, 'B4', 1, 0.05, 11.9).map(p => p.ms * 1000)), tol: 0.3 },
      ],
      hints: ['Ogni impulso alto su D12 è una chiamata a filtro(): misura la larghezza di tutti e prendi il massimo.', 'Il numero di giri del for è il dato x: il caso peggiore è x = 63, il migliore x = 0.', 'Usa il cursore dell\'analizzatore sugli impulsi nei millisecondi in cui x vale 63 e 0.'],
      explain: 'Il WCET misurato vale solo per i dati che si sono presentati: qui il caso peggiore (x = 63) è stato provato di proposito. Nel codice vero si cercano gli ingressi che massimizzano i cicli, oppure si limita il lavoro per costruzione (per esempio un numero massimo di iterazioni).',
    },
    {
      id: 'r02-debug', type: 'DEBUG', title: 'Lo scheduler che perde i tick',
      text: 'Lo scheduler dovrebbe commutare D8 ogni 10 ms, D9 ogni 25 ms e D10 ogni 100 ms. Il compito C però lavora 3 ms, e durante quel lavoro arrivano altri tick: con un semplice flag i tick arretrati si perdono e tutti i periodi si allungano. Correggilo senza togliere il lavoro di C: i periodi devono essere esatti (± 0,2 %).',
      starter: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <util/delay.h>
#include <stdint.h>

volatile uint8_t tick_arrivato;

ISR(TIMER0_COMPA_vect) { tick_arrivato = 1; }

int main(void) {
    DDRB |= (1 << PB0) | (1 << PB1) | (1 << PB2);
    OCR0A = 249;
    TCCR0A = (1 << WGM01);
    TCCR0B = (1 << CS01) | (1 << CS00);
    TIMSK0 = (1 << OCIE0A);
    sei();
    uint8_t a = 0, b = 0, c = 0;
    while (1) {
        if (tick_arrivato) {
            tick_arrivato = 0;
            if (++a >= 10)  { a = 0; PINB = (1 << PINB0); }
            if (++b >= 25)  { b = 0; PINB = (1 << PINB1); }
            if (++c >= 100) { c = 0; PINB = (1 << PINB2); _delay_ms(3); }   // C: 3 ms di lavoro
        }
    }
}`,
      solution: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <util/delay.h>
#include <stdint.h>

volatile uint8_t tick;

ISR(TIMER0_COMPA_vect) { tick++; }

int main(void) {
    DDRB |= (1 << PB0) | (1 << PB1) | (1 << PB2);
    OCR0A = 249;
    TCCR0A = (1 << WGM01);
    TCCR0B = (1 << CS01) | (1 << CS00);
    TIMSK0 = (1 << OCIE0A);
    sei();
    uint8_t visto = 0, a = 0, b = 0, c = 0;
    while (1) {
        while (visto != tick) {
            visto++;
            if (++a >= 10)  { a = 0; PINB = (1 << PINB0); }
            if (++b >= 25)  { b = 0; PINB = (1 << PINB1); }
            if (++c >= 100) { c = 0; PINB = (1 << PINB2); _delay_ms(3); }
        }
    }
}`,
      require: [[/_delay_ms\s*\(\s*3\s*\)/, 'Il lavoro del compito C (_delay_ms(3)) deve restare.']],
      scenarios: [{
        name: 'Mezzo secondo', ms: 520,
        check: (m, ref, P) => [['B0', 'D8', 10], ['B1', 'D9', 25], ['B2', 'D10', 100]].map(([pin, nome, T]) => {
          const e = P.edges(m, pin, 1, 520).filter(x => x.level !== -1);
          const per = e.length >= 2 ? (e[e.length - 1].cycle - e[0].cycle) / 16000 / (e.length - 1) : null;
          return [per !== null && Math.abs(per - T) <= T * 0.002, `${nome}: una commutazione ogni ${T} ms in media`, per === null ? 'nessuna commutazione' : P.fmt(per, 3) + ' ms'];
        }),
      }],
      hints: ['Conta i fronti di D8 in mezzo secondo: quanti dovrebbero essere? Quanti tick vanno persi ogni volta che C lavora 3 ms?', 'Un flag ricorda solo «almeno un tick»; un contatore ricorda «quanti». Il ciclo principale deve elaborare ogni tick, anche in ritardo.', 'Nell\'ISR tick++ (uint8_t). Nel ciclo: while (visto != tick) { visto++; ...compiti... }'],
      explain: 'Con il flag ogni esecuzione di C costava 2 tick persi: tutti i compiti rallentavano del 2 %, una deriva che su un orologio fa 30 minuti al giorno. Con il contatore i compiti in coda vengono eseguiti in ritardo (jitter) ma il periodo medio resta esatto.',
    },
    {
      id: 'r02-final', type: 'TIMING', title: 'Rispettare la deadline del compito veloce', final: true,
      text: 'Il compito A deve commutare D8 ogni 5 ms con un jitter massimo di 50 µs. Il compito B, ogni 50 ms, deve fare 16 unità di lavoro da 500 µs ciascuna (lavoro_b(), che non si può accorciare) e alla fine commutare D9; ogni lavoro deve finire prima del rilascio successivo. Così com\'è, B esegue tutte le 16 unità di fila (8 ms) e quando A diventa pronto deve aspettare. Ristruttura B come macchina a stati che fa al massimo un\'unità per tick.',
      starter: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <util/delay.h>
#include <stdint.h>

volatile uint8_t tick;
ISR(TIMER0_COMPA_vect) { tick++; }

static void lavoro_b(void) { _delay_us(500); }   // un'unità di lavoro: non modificare

int main(void) {
    DDRB |= (1 << PB0) | (1 << PB1);
    OCR0A = 249;
    TCCR0A = (1 << WGM01);
    TCCR0B = (1 << CS01) | (1 << CS00);
    TIMSK0 = (1 << OCIE0A);
    sei();
    uint8_t visto = 0, a = 0, b = 0;
    while (1) {
        while (visto != tick) {
            visto++;
            if (++a >= 5) { a = 0; PINB = (1 << PINB0); }           // A
            if (++b >= 50) {                                         // B
                b = 0;
                for (uint8_t i = 0; i < 16; i++) lavoro_b();
                PINB = (1 << PINB1);
            }
        }
    }
}`,
      solution: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <util/delay.h>
#include <stdint.h>

volatile uint8_t tick;
ISR(TIMER0_COMPA_vect) { tick++; }

static void lavoro_b(void) { _delay_us(500); }   // un'unità di lavoro: non modificare

int main(void) {
    DDRB |= (1 << PB0) | (1 << PB1);
    OCR0A = 249;
    TCCR0A = (1 << WGM01);
    TCCR0B = (1 << CS01) | (1 << CS00);
    TIMSK0 = (1 << OCIE0A);
    sei();
    uint8_t visto = 0, a = 0, b = 0, passi_b = 0;
    while (1) {
        while (visto != tick) {
            visto++;
            if (++a >= 5) { a = 0; PINB = (1 << PINB0); }           // A, sempre per primo
            if (++b >= 50) { b = 0; passi_b = 16; }                  // rilascio di B
            if (passi_b) {                                           // B: un'unità per tick
                lavoro_b();
                if (--passi_b == 0) PINB = (1 << PINB1);
            }
        }
    }
}`,
      require: [[/static\s+void\s+lavoro_b\s*\(\s*void\s*\)\s*\{\s*_delay_us\s*\(\s*500\s*\)\s*;\s*\}/, 'lavoro_b() deve restare com\'è: un\'unità da 500 µs.']],
      forbid: [[/_delay_(ms|us)\s*\(\s*(?!500\s*\))/, 'L\'unico ritardo ammesso è quello dentro lavoro_b().']],
      scenarios: [{
        name: 'Quattro cicli di B', ms: 230,
        check: (m, ref, P) => {
          const ia = toggleIntervals(m, P, 'B0', 2, 230), ib = toggleIntervals(m, P, 'B1', 2, 230);
          const ja = ia.length ? (maxOf(ia) - minOf(ia)) * 1000 : null;
          const nb = P.edges(m, 'B1', 2, 230).filter(x => x.level !== -1).length;
          return [
            [ia.length >= 30 && Math.abs(ia.reduce((x, y) => x + y, 0) / ia.length - 5) < 0.01, 'A: una commutazione ogni 5 ms', ia.length ? P.fmt(ia.reduce((x, y) => x + y, 0) / ia.length, 3) + ' ms' : '—'],
            [ja !== null && ja <= 50, 'A: jitter ≤ 50 µs', ja === null ? '—' : P.fmt(ja, 1) + ' µs'],
            [nb >= 4 && ib.every(x => Math.abs(x - 50) < 1), 'B: ogni lavoro completato, uno ogni 50 ms', `${nb} lavori, intervalli ${ib.map(x => P.fmt(x, 1)).join(' ')} ms`],
          ];
        },
      }],
      hints: ['Misura gli intervalli di D8: quanto vale il più lungo, e quando capita?', 'B non deve fare tutto il lavoro in una volta: ricorda quante unità restano (passi_b) e a ogni tick fanne una sola, dopo A.', 'Al rilascio di B: passi_b = 16. Poi a ogni tick: if (passi_b) { lavoro_b(); if (−−passi_b == 0) PINB = (1 << PINB1); }'],
      explain: 'Il WCET del compito B per singola chiamata è sceso da 8 ms a 0,5 ms, meno di un tick: A non viene più ritardato. B finisce in 16 ms invece di 8, ma la sua deadline è 50 ms. È la tecnica con cui uno scheduler cooperativo regge compiti di durata molto diversa, ed è anche il limite: ogni compito lungo va spezzato a mano.',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'analizzatore-logico', 'led', 'resistori', 'breadboard'],
    safety: ['LED con resistore da 330 Ω o più su D8, D9, D10.', 'Massa dell\'analizzatore logico in comune con la scheda.'],
    steps: ['Carica la soluzione di r02-final e collega l\'analizzatore logico a D8 e D9.', 'Misura il jitter del periodo di D8 su almeno 100 periodi.', 'Ricarica il codice iniziale (B tutto di fila) e ripeti la misura.'],
    measure: [{ key: 'jok', label: 'Jitter di D8 con B spezzato', unit: 'µs' }, { key: 'jko', label: 'Jitter di D8 con B tutto di fila', unit: 'µs' }],
    compare: m => [`Il jitter è passato da ${m.jko} µs a ${m.jok} µs. Nel caso peggiore teorico B tutto di fila ritarda A fino a 8 ms; misurarlo richiede che i rilasci di A e B coincidano, cosa che succede ogni 50 ms.`],
  },
  next: 'r03 affronta il prezzo della condivisione: variabili scritte da un\'ISR e lette dal ciclo principale. r04 introduce la preemption e i servizi di un RTOS.',
});

// ───────────────────────── r03 ─────────────────────────

// Registra i valori di una variabile globale a 16 bit alla fine di ogni ISR (stato coerente) e i campioni
// che il ciclo principale scrive in GPIOR0 come coppie (byte basso, byte alto).
function watchShared(m, nome) {
  m.valid = new Set([0]);
  m.cpu.on('reti', () => { const v = ESE.probe.variable(m, nome); if (v !== undefined) m.valid.add(v & 0xFFFF); });
}
const samplesOf = m => { const s = []; for (let i = 0; i + 1 < m.debugOut.length; i += 2) s.push(m.debugOut[i] | (m.debugOut[i + 1] << 8)); return s; };

ESE.layer({
  id: 'r03', domain: 7, title: 'Race condition, sezioni critiche, atomicità', en: 'Race conditions, critical sections, atomicity',
  requires: ['r02', 'c03'],
  objectives: [
    'Spiegare perché la lettura di una variabile a 16 bit sull\'AVR non è atomica e riprodurre una lettura spezzata (torn read).',
    'Riconoscere una lettura-modifica-scrittura condivisa con un\'ISR e l\'aggiornamento perso che ne deriva.',
    'Proteggere una sezione critica con cli()/sei() o, meglio, salvando e ripristinando SREG.',
    'Valutare il costo di una sezione critica sulla latenza degli interrupt e tenerla più corta possibile.',
  ],
  observe: {
    text: 'Un\'ISR su D2 copia TCNT1, che cambia a ogni ciclo, nella variabile a 16 bit stamp. Il ciclo principale la legge e ne scrive i due byte in GPIOR0. Esegui e apri «Debug»: ogni tanto compare un valore che l\'ISR non ha mai scritto, con il byte basso vecchio e quello alto nuovo. Guarda nella vista «Assembly» le due istruzioni lds che leggono stamp: l\'interrupt è arrivato fra le due.',
    program: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

volatile uint16_t stamp;

ISR(INT0_vect) { stamp = TCNT1; }

int main(void) {
    TCCR1B = (1 << CS10);                 // Timer1 libero a 16 MHz
    EICRA = (1 << ISC01) | (1 << ISC00);
    EIMSK = (1 << INT0);
    sei();
    while (1) {
        uint16_t s = stamp;               // due letture da 8 bit: NON atomica
        GPIOR0 = s;
        GPIOR0 = s >> 8;
    }
}`,
  },
  theory: `## Una CPU a 8 bit e i dati a 16
L'AVR legge e scrive la memoria **un byte alla volta**. \`uint16_t s = stamp;\` diventa due istruzioni:

\`\`\`
lds r24, stamp       ; byte basso
lds r25, stamp+1     ; byte alto
\`\`\`

Se un interrupt arriva **fra le due** e l'ISR modifica stamp, il ciclo principale combina il byte basso **vecchio** con il byte alto **nuovo**: un valore che non è mai esistito. È una **lettura spezzata** (torn read). Succede raramente, solo quando l'interrupt cade in una finestra di un paio di cicli, e per questo è uno dei guasti più difficili da trovare: il programma funziona nei test e sbaglia una volta ogni tanto sul campo.

\`volatile\` **non** risolve: obbliga il compilatore a rileggere la memoria ogni volta, ma non rende la lettura indivisibile.

## Lettura-modifica-scrittura
\`contatore -= 10;\` è: leggi, sottrai, riscrivi. Se fra la lettura e la scrittura arriva un'ISR che fa \`contatore++\`, la scrittura del ciclo principale **cancella** l'incremento: un **aggiornamento perso** (lost update). Vale anche per le variabili a 8 bit: lettura e scrittura sono atomiche una per una, la sequenza no. Fanno eccezione le istruzioni \`sbi\`/\`cbi\` sui registri di I/O bassi, che modificano un bit in una sola istruzione.

Una **race condition** (corsa critica) è ogni situazione in cui il risultato dipende dall'ordine in cui due flussi di esecuzione (qui ciclo principale e ISR) accedono a un dato condiviso.

## La sezione critica
La parte di codice che accede al dato condiviso deve essere eseguita **senza interruzioni**: è una **sezione critica**. Sull'AVR il modo più semplice è disabilitare gli interrupt:

\`\`\`
cli();
s = stamp;
sei();
\`\`\`

Un interrupt che arriva durante la sezione non va perso: il suo flag resta alzato e l'ISR parte subito dopo \`sei()\` (il datasheet garantisce che dopo \`sei\` viene eseguita ancora un'istruzione prima di qualunque interrupt).

## Salvare e ripristinare SREG
\`sei()\` riabilita gli interrupt **sempre**, anche se erano disabilitati prima: se la funzione viene chiamata da un'ISR o durante l'inizializzazione, quando gli interrupt devono restare spenti, li accende nel momento sbagliato. La forma corretta salva il flag I (che sta in SREG) e lo ripristina:

\`\`\`
uint8_t sreg = SREG;     // ricorda se gli interrupt erano abilitati
cli();
s = stamp;
SREG = sreg;             // li rimette com'erano
\`\`\`

La avr-libc offre lo stesso schema come macro, \`ATOMIC_BLOCK(ATOMIC_RESTORESTATE)\` in \`<util/atomic.h>\`; il compilatore didattico non ha quell'header, quindi qui lo scrivi a mano.

## Il prezzo
Ogni sezione critica allunga la **latenza peggiore** di tutti gli interrupt della sua durata (r01). Regole:

- dentro la sezione solo la copia del dato, niente calcoli, niente attese, niente chiamate lunghe;
- si copia in una variabile locale e si lavora sulla copia;
- **dentro un'ISR** sull'AVR gli interrupt sono già disabilitati (non c'è annidamento, a meno di riabilitarli a mano): lì l'accesso è già atomico.

Alternative senza disabilitare gli interrupt: leggere due volte finché due letture consecutive coincidono; usare variabili a 8 bit quando bastano; progettare buffer in cui un indice è scritto solo dall'ISR e l'altro solo dal ciclo principale (r04). Sui microcontrollori a 32 bit le letture allineate a 32 bit sono atomiche, ma le letture-modifica-scritture no: esistono istruzioni dedicate (per esempio LDREX/STREX sui Cortex-M3 e superiori).

> Le race condition qui sono **riproducibili** perché l'emulatore è deterministico e gli eventi esterni arrivano a cicli precisi, scelti per cadere in ogni fase del ciclo principale. Su una scheda vera lo stesso difetto si manifesta a caso, magari una volta ogni ora.`,
  schematic: `
   ciclo principale              ISR(INT0)
   lds r24, stamp   ◄─ basso vecchio
          │ ◄──── interrupt ────►  stamp = TCNT1 (basso e alto nuovi)
   lds r25, stamp+1 ◄─ alto nuovo
   → valore mai esistito

   cli ─┬─ lds, lds ─┬─ sei          il flag resta pendente:
        └ interrupt  ┘──────► ISR    l'ISR parte dopo sei`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «AVR CPU Core», paragrafi «Status Register» e «Reset and Interrupt Handling»', what: 'il bit I di SREG; dopo SEI l\'istruzione successiva viene eseguita prima di un interrupt pendente; esempio di salvataggio di SREG durante una sequenza a tempo' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «16-bit Timer/Counter1 with PWM», paragrafo «Accessing 16-bit Registers»', what: 'il registro TEMP condiviso: anche gli accessi a TCNT1, OCR1A, ICR1 vanno protetti se un\'ISR usa i registri a 16 bit' },
  ],
  terms: { 'corsa critica': 'race condition', 'sezione critica': 'critical section', 'atomicità': 'atomicity', 'lettura spezzata': 'torn read', 'aggiornamento perso': 'lost update', 'disabilitare gli interrupt': 'disable interrupts', 'registro di stato': 'status register (SREG)' },
  exercises: [
    {
      id: 'r03-fault', type: 'FAULT', title: 'Il timestamp che a volte è sbagliato',
      text: 'L\'ISR di INT0 salva in stamp l\'istante (TCNT1) di un evento su D2. Il ciclo principale legge stamp e ne manda i due byte in GPIOR0, prima il basso poi l\'alto: uno strumento li registra. Ogni tanto lo strumento riceve un valore che l\'ISR non ha mai scritto. Correggi la lettura: ogni campione deve essere un valore realmente scritto dall\'ISR, nessun evento va perso e il ciclo principale deve continuare a mandare campioni.',
      starter: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

volatile uint16_t stamp;

ISR(INT0_vect) { stamp = TCNT1; }

int main(void) {
    TCCR1B = (1 << CS10);
    EICRA = (1 << ISC01) | (1 << ISC00);
    EIMSK = (1 << INT0);
    sei();
    while (1) {
        uint16_t s = stamp;
        GPIOR0 = s;
        GPIOR0 = s >> 8;
    }
}`,
      solution: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

volatile uint16_t stamp;

ISR(INT0_vect) { stamp = TCNT1; }

int main(void) {
    TCCR1B = (1 << CS10);
    EICRA = (1 << ISC01) | (1 << ISC00);
    EIMSK = (1 << INT0);
    sei();
    while (1) {
        cli();
        uint16_t s = stamp;               // sezione critica: solo la copia
        sei();
        GPIOR0 = s;
        GPIOR0 = s >> 8;
    }
}`,
      scenarios: [[0.05, 97, 53], [0.1, 61, 29]].map(([s, step, ex], k) => {
        const times = []; for (const t of sweep(300, s, step, ex)) times.push(t, t + 0.002);
        return {
          name: `300 eventi su D2, serie ${k + 1}`, ms: Math.ceil(times[times.length - 1]) + 1,
          setup: m => { watchShared(m, 'stamp'); driveEdges(m, 'D2', times); },
          check: (m, ref, P) => {
            const s = samplesOf(m), bad = s.filter(v => !m.valid.has(v)), n = P.irqs(m, 'INT0').length;
            return [
              [s.length >= 300, 'Il ciclo principale manda campioni', s.length + ' campioni'],
              [bad.length === 0, 'Ogni campione è un valore scritto dall\'ISR', bad.length ? `${bad.length} valori mai scritti, es. 0x${bad[0].toString(16)}` : 'tutti validi'],
              [n === 300, 'Tutti i 300 eventi serviti', String(n)],
            ];
          },
        };
      }),
      hints: ['Nella vista «Assembly» guarda come viene letta stamp: quante istruzioni servono? Che cosa succede se l\'interrupt arriva fra la prima e la seconda?', 'La copia di stamp nella variabile locale deve avvenire con gli interrupt disabilitati. Un evento che arriva nel frattempo non va perso: il flag resta pendente.', 'cli(); uint16_t s = stamp; sei(); e poi le due scritture in GPIOR0 fuori dalla sezione critica.'],
      explain: 'Nella prima serie il codice iniziale produce qualche decina di valori sbagliati su centinaia: abbastanza rari da passare un collaudo veloce. La sezione critica dura tre istruzioni (lds, lds, sei): è il costo minimo possibile in latenza.',
    },
    {
      id: 'r03-debug', type: 'DEBUG', title: 'I pezzi che spariscono',
      text: 'Una fotocellula su D2 genera un fronte di salita per ogni pezzo che passa: l\'ISR incrementa pezzi. Il ciclo principale, ogni volta che ci sono almeno 10 pezzi, chiude un lotto: pezzi −= 10, lotti++. A fine turno lotti·10 + pezzi dovrebbe essere il numero di fronti, ma ne mancano. I pezzi arrivano in rapida successione, uno ogni 8 µs circa. Trova la race condition e correggila.',
      starter: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

volatile uint16_t pezzi;
volatile uint16_t lotti;

ISR(INT0_vect) { pezzi++; }

int main(void) {
    EICRA = (1 << ISC01) | (1 << ISC00);
    EIMSK = (1 << INT0);
    sei();
    while (1) {
        if (pezzi >= 10) {
            pezzi -= 10;
            lotti++;
        }
    }
}`,
      solution: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

volatile uint16_t pezzi;
volatile uint16_t lotti;

ISR(INT0_vect) { pezzi++; }

int main(void) {
    EICRA = (1 << ISC01) | (1 << ISC00);
    EIMSK = (1 << INT0);
    sei();
    while (1) {
        cli();
        if (pezzi >= 10) {                // confronto e sottrazione nella stessa sezione critica
            pezzi -= 10;
            lotti++;
        }
        sei();
    }
}`,
      scenarios: [[400, 0.2, 8.3], [520, 0.1, 8.0]].map(([n, s, per]) => {
        const times = []; let t = s * 1000; for (let i = 0; i < n; i++) { times.push(t / 1000, (t + 1.2) / 1000); t += per + (i * 7 % 13) * 0.07; }
        return {
          name: `${n} pezzi in rapida successione`, ms: Math.ceil(times[times.length - 1]) + 1,
          setup: m => driveEdges(m, 'D2', times),
          check: (m, ref, P) => {
            const p = P.variable(m, 'pezzi'), l = P.variable(m, 'lotti'), tot = l * 10 + p;
            return [
              [tot === n, `lotti·10 + pezzi = ${n}`, `${l}·10 + ${p} = ${tot}`],
              [p < 10, 'A fine turno restano meno di 10 pezzi non assegnati', String(p)],
            ];
          },
        };
      }),
      hints: ['Scrivi su carta le istruzioni di pezzi −= 10: lettura dei due byte, sottrazione, scrittura dei due byte. Che cosa succede a un pezzi++ eseguito dall\'ISR in mezzo?', 'La scrittura del ciclo principale riscrive il valore calcolato dalla lettura vecchia: l\'incremento dell\'ISR sparisce. Il confronto, la sottrazione e la scrittura devono essere indivisibili.', 'Metti if (pezzi >= 10) { pezzi −= 10; lotti++; } fra cli() e sei().'],
      explain: 'È un aggiornamento perso: entrambi i flussi fanno lettura-modifica-scrittura sulla stessa variabile. Proteggere solo la lettura non basta; serve che l\'intera sequenza sia atomica rispetto all\'ISR. Il conteggio di una macchina che «perde» un pezzo ogni tanto è un difetto che nessuno attribuisce subito al firmware.',
    },
    {
      id: 'r03-predict', type: 'PREDICT', title: 'Quanto costa una sezione critica',
      text: 'Il ciclo principale tiene gli interrupt disabilitati per 20 µs a ogni giro, poi li riabilita per 5 µs. Sul pin D2 arrivano 40 fronti di salita ben distanziati. Prevedi la latenza massima di INT0 e quanti dei 40 eventi vengono serviti.',
      program: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <util/delay.h>
#include <stdint.h>

volatile uint8_t eventi;

ISR(INT0_vect) { eventi++; }

int main(void) {
    EICRA = (1 << ISC01) | (1 << ISC00);
    EIMSK = (1 << INT0);
    sei();
    while (1) {
        cli();
        _delay_us(20);                    // sezione critica troppo lunga
        sei();
        _delay_us(5);
    }
}`,
      ms: 21,
      setup: m => driveEdges(m, 'D2', (() => { const t = sweep(40, 0.3, 251, 113); const o = []; for (const x of t) o.push(x, x + 0.1); return o; })()),
      ask: [
        { label: 'Latenza massima di INT0 (µs)', value: (m, P) => P.irqLatencyCycles(m, 'INT0').max / CYC_US, tol: 0.6 },
        { label: 'Eventi serviti (su 40)', value: (m, P) => P.irqs(m, 'INT0').length },
      ],
      hints: ['Un evento che arriva subito dopo cli() deve aspettare tutta la sezione critica.', 'Il flag di INT0 resta alzato finché l\'ISR non parte: l\'evento viene servito in ritardo, non perso (a meno che arrivino due fronti durante la stessa sezione).', 'Circa 20 µs più pochi cicli; i fronti sono distanziati più di 25 µs, quindi tutti i 40 eventi vengono serviti.'],
      explain: 'Gli eventi non si perdono, ma arrivano fino a 20 µs in ritardo: per un encoder a 100 000 fronti al secondo (a02) sarebbero due fronti nella stessa finestra, cioè un conteggio perso. Per questo una sezione critica deve contenere solo la copia dei dati.',
    },
    {
      id: 'r03-final', type: 'WRITE', title: 'Una lettura atomica che rispetta lo stato degli interrupt', final: true,
      text: 'Scrivi leggi_stamp(), che restituisce stamp (aggiornata dall\'ISR di INT0) senza letture spezzate, e che lascia gli interrupt nello stato in cui li ha trovati. Viene chiamata anche durante l\'inizializzazione, quando gli interrupt devono restare disabilitati fino al sei() finale: l\'ISR non deve mai partire prima che main scriva GPIOR1 = 1 (fine inizializzazione). Il ciclo principale poi manda i campioni in GPIOR0 come in r03-fault.',
      starter: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <util/delay.h>
#include <stdint.h>

volatile uint16_t stamp;
volatile uint16_t riferimento;

ISR(INT0_vect) { stamp = TCNT1 - riferimento; }

static uint16_t leggi_stamp(void) {
    cli();
    uint16_t s = stamp;
    sei();
    return s;
}

int main(void) {
    TCCR1B = (1 << CS10);
    EICRA = (1 << ISC01) | (1 << ISC00);
    EIMSK = (1 << INT0);
    uint16_t t0 = leggi_stamp();          // inizializzazione: interrupt ancora disabilitati
    _delay_us(500);                       // calibrazione
    riferimento = t0 + TCNT1;
    GPIOR1 = 1;                           // fine inizializzazione
    sei();
    while (1) {
        uint16_t s = leggi_stamp();
        GPIOR0 = s;
        GPIOR0 = s >> 8;
    }
}`,
      solution: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <util/delay.h>
#include <stdint.h>

volatile uint16_t stamp;
volatile uint16_t riferimento;

ISR(INT0_vect) { stamp = TCNT1 - riferimento; }

static uint16_t leggi_stamp(void) {
    uint8_t sreg = SREG;                  // ricorda lo stato del bit I
    cli();
    uint16_t s = stamp;
    SREG = sreg;                          // e lo ripristina
    return s;
}

int main(void) {
    TCCR1B = (1 << CS10);
    EICRA = (1 << ISC01) | (1 << ISC00);
    EIMSK = (1 << INT0);
    uint16_t t0 = leggi_stamp();
    _delay_us(500);
    riferimento = t0 + TCNT1;
    GPIOR1 = 1;
    sei();
    while (1) {
        uint16_t s = leggi_stamp();
        GPIOR0 = s;
        GPIOR0 = s >> 8;
    }
}`,
      require: [[/leggi_stamp\s*\(\s*\)\s*;[\s\S]*_delay_us\s*\(\s*500\s*\)[\s\S]*GPIOR1\s*=\s*1/, 'La sequenza di inizializzazione (leggi_stamp, calibrazione, GPIOR1 = 1, sei) deve restare.']],
      scenarios: [[0.01, 89, 47], [0.02, 113, 61]].map(([s, step, ex], k) => {
        const times = []; for (const t of sweep(250, s, step, ex)) times.push(t, t + 0.002);
        return {
          name: `Eventi anche durante l'inizializzazione, serie ${k + 1}`, ms: Math.ceil(times[times.length - 1]) + 1,
          setup: m => {
            watchShared(m, 'stamp');
            const a = ESE.ATMEGA328P.regs.find(r => r.name === 'GPIOR1').addr;
            m.initDone = null;
            m.cpu.writeHooks[a] = v => { m.cpu.data[a] = v; if (v === 1 && m.initDone === null) m.initDone = m.cpu.cycles; };
            driveEdges(m, 'D2', times);
          },
          check: (m, ref, P) => {
            const first = P.irqs(m, 'INT0')[0], s = samplesOf(m), bad = s.filter(v => !m.valid.has(v));
            const early = first && (m.initDone === null || first.enter < m.initDone);
            return [
              [!early, 'Nessuna ISR prima della fine dell\'inizializzazione', early ? `ISR al ciclo ${first.enter}, fine inizializzazione al ciclo ${m.initDone}` : 'corretto'],
              [s.length >= 200 && bad.length === 0, 'Ogni campione è un valore scritto dall\'ISR', bad.length ? `${bad.length} valori mai scritti` : s.length + ' campioni validi'],
            ];
          },
        };
      }),
      hints: ['Durante l\'inizializzazione gli interrupt sono disabilitati (dopo il reset il bit I di SREG vale 0). Che cosa fa il sei() dentro leggi_stamp() se viene chiamata in quel momento?', 'Il bit I sta in SREG: salvalo prima di disabilitare gli interrupt e rimettilo com\'era dopo la copia, invece di riabilitarli sempre.', 'uint8_t sreg = SREG; cli(); uint16_t s = stamp; SREG = sreg; return s;'],
      explain: 'Con cli()/sei() la funzione accendeva gli interrupt a metà inizializzazione, e un evento già pendente faceva partire l\'ISR con riferimento non ancora calcolato. Salvare e ripristinare SREG rende la funzione corretta in qualunque contesto: è quello che fa ATOMIC_BLOCK(ATOMIC_RESTORESTATE) della avr-libc.',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'pulsanti', 'led', 'resistori', 'breadboard'],
    safety: ['Pulsante verso GND con pull-up interno su D2; nessuna tensione esterna sui pin.'],
    steps: ['Carica il programma del banco modificato: invece di GPIOR0, accendi un LED su D13 quando due letture consecutive di stamp differiscono «troppo» (per esempio di più di 256 senza che sia arrivato un evento).', 'Premi il pulsante molte volte (i rimbalzi aiutano a generare eventi ravvicinati) e annota quante volte il LED si accende.', 'Aggiungi la sezione critica e ripeti.'],
    measure: [{ key: 'errori', label: 'Letture spezzate osservate in un minuto senza protezione', unit: '' }],
    compare: m => [`Hai osservato ${m.errori} letture spezzate. Anche se fossero zero, il difetto esiste: la finestra è di un paio di cicli su qualche decina per giro, e la probabilità dipende da quanto spesso arrivano gli eventi.`],
  },
  next: 'r04 generalizza: con un RTOS i compiti possono essere interrotti in qualunque punto anche da altri compiti, e le sezioni critiche diventano mutex e semafori.',
});

// ───────────────────────── r04 ─────────────────────────

// Simulatore didattico di uno scheduler preemptive a priorità fisse, passo 1 ms.
// Ogni compito: { nome, prio, rilascio, passi: ['c' calcolo | 'L' prende il mutex | 'U' lo rilascia] }.
// Con inherit = true il possessore del mutex eredita la priorità del compito più alto che lo aspetta.
// Restituisce l'istante (ms) in cui ogni compito finisce.
function rtosSim(tasks, inherit) {
  const T = tasks.map(t => ({ ...t, pc: 0, fine: null, eff: t.prio }));
  let owner = null;
  for (let t = 0; t < 1000 && T.some(x => x.fine === null); t++) {
    // passi istantanei (prendere/rilasciare il mutex) prima di scegliere chi gira
    let changed = true;
    while (changed) {
      changed = false;
      for (const x of T) {
        if (x.fine !== null || x.rilascio > t) continue;
        const op = x.passi[x.pc];
        if (op === 'U' && owner === x) { owner = null; x.pc++; changed = true; }
        if (op === undefined) { x.fine = t; changed = true; }
      }
    }
    for (const x of T) x.eff = x.prio;
    if (owner && inherit) for (const x of T) if (x.fine === null && x.rilascio <= t && x.passi[x.pc] === 'L' && x !== owner) owner.eff = Math.max(owner.eff, x.prio);
    const ready = T.filter(x => x.fine === null && x.rilascio <= t && !(x.passi[x.pc] === 'L' && owner && owner !== x)).sort((a, b) => b.eff - a.eff);
    const run = ready[0];
    if (!run) continue;
    if (run.passi[run.pc] === 'L') { owner = run; run.pc++; }
    if (run.passi[run.pc] === 'c') run.pc++;
    if (run.passi[run.pc] === 'U') { owner = null; run.pc++; }
    if (run.passi[run.pc] === undefined) run.fine = t + 1;
  }
  return Object.fromEntries(T.map(x => [x.nome, x.fine]));
}
const INVERSIONE = [
  { nome: 'L', prio: 1, rilascio: 0, passi: ['c', 'L', 'c', 'c', 'c', 'c', 'U', 'c'] },
  { nome: 'H', prio: 3, rilascio: 2, passi: ['L', 'c', 'U', 'c'] },
  { nome: 'M', prio: 2, rilascio: 3, passi: Array(10).fill('c') },
];

// Codice comune della coda ISR → compito (r04-write)
const CODA_MAIN = `int main(void) {
    EICRA = (1 << ISC01) | (1 << ISC00);  // fronte di salita su D2
    EIMSK = (1 << INT0);
    sei();
    while (1) {
        uint8_t dato;
        if (ricevi(&dato)) {
            _delay_ms(2);                 // elaborazione lenta
            GPIOR0 = dato;
        }
    }
}`;

ESE.layer({
  id: 'r04', domain: 7, title: 'RTOS: preemption, task, priorità, mutex, semafori, code, priority inversion, FreeRTOS', en: 'RTOS: preemption, tasks, priorities, mutexes, semaphores, queues, priority inversion, FreeRTOS',
  requires: ['r03'],
  objectives: [
    'Spiegare che cosa aggiunge un RTOS a uno scheduler cooperativo: preemption, stati dei task, stack separati, cambio di contesto.',
    'Usare correttamente code, semafori e mutex, sapendo quali funzioni si possono chiamare da un\'ISR.',
    'Riconoscere l\'inversione di priorità e calcolare come l\'ereditarietà della priorità la limita.',
    'Implementare su un AVR da 2 KB una coda ISR → task senza sezioni critiche e uno scheduler a priorità.',
  ],
  observe: {
    text: 'Una coda circolare da 8 byte collega l\'ISR di INT0 (produttore) al ciclo principale (consumatore). Arrivano 6 eventi ravvicinati: il consumatore, lento, li elabora uno ogni 2 ms, nell\'ordine giusto, e li scrive in GPIOR0. L\'indice di testa è scritto solo dall\'ISR, quello di coda solo dal ciclo principale: nessuna sezione critica.',
    program: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <util/delay.h>
#include <stdint.h>

#define N 8
volatile uint8_t buf[N];
volatile uint8_t testa, coda;             // testa: solo l'ISR; coda: solo il ciclo principale
volatile uint8_t persi;

ISR(INT0_vect) {
    uint8_t t = (testa + 1) & (N - 1);
    if (t == coda) { persi++; return; }   // piena: scarta il nuovo
    buf[testa] = PINC & 0x0F;
    testa = t;
}

static uint8_t ricevi(uint8_t *d) {
    if (coda == testa) return 0;
    *d = buf[coda];
    coda = (coda + 1) & (N - 1);
    return 1;
}

int main(void) {
    EICRA = (1 << ISC01) | (1 << ISC00);
    EIMSK = (1 << INT0);
    sei();
    while (1) {
        uint8_t dato;
        if (ricevi(&dato)) { _delay_ms(2); GPIOR0 = dato; }
    }
}`,
  },
  theory: `## Che cosa fa un RTOS
Un sistema operativo real-time (RTOS) gestisce più **task**, ognuno scritto come se avesse la CPU tutta per sé: un ciclo infinito che aspetta qualcosa (un tempo, un messaggio, un evento) e reagisce. Rispetto allo scheduler cooperativo di r02 aggiunge:

- **preemption**: quando un task a priorità più alta diventa pronto (per un tick, o perché un'ISR gli ha mandato un messaggio), il kernel **interrompe** il task in esecuzione e passa a quello. Non serve più spezzare a mano i compiti lunghi;
- **stati**: in FreeRTOS un task è *Running*, *Ready*, *Blocked* (aspetta un tempo o un oggetto, con timeout) o *Suspended*. Un task bloccato non consuma CPU; quando nessuno è pronto gira il task *idle*;
- **cambio di contesto** (context switch): per sospendere un task il kernel salva tutti i suoi registri e lo stack pointer, e carica quelli dell'altro. Ogni task ha **il proprio stack**.

Su un ATmega328P con 2 KB di SRAM ogni stack costa da decine a centinaia di byte, e un cambio di contesto salva 32 registri più SREG e PC: un RTOS completo si può usare (esistono port di FreeRTOS per AVR), ma occupa una parte importante della memoria. Sui Cortex-M a 32 bit con decine o centinaia di KB è la norma.

> Il compilatore didattico di questo corso genera da solo il prologo di ogni ISR e non supporta ISR «naked» (senza prologo): non si può quindi scrivere qui un cambio di contesto preemptive affidabile. Gli esercizi restano cooperativi e i concetti di preemption si studiano con un simulatore e con l'API di FreeRTOS.

## FreeRTOS in breve
FreeRTOS è un kernel open source molto diffuso (licenza MIT). Le funzioni principali, con i nomi veri:

\`\`\`
xTaskCreate(funzione, "nome", profondità_stack, parametro, priorità, &handle);
vTaskStartScheduler();                       // da qui in poi decide il kernel
vTaskDelay(ticks);                           // blocca il task per almeno ticks tick
vTaskDelayUntil(&ultimo_risveglio, periodo); // periodo costante, senza deriva
pdMS_TO_TICKS(ms)                            // converte millisecondi in tick
\`\`\`

Priorità: numeri più alti = più importanti; il task idle ha \`tskIDLE_PRIORITY\`, cioè 0. Fra task di pari priorità, con \`configUSE_TIME_SLICING\` attivo, il kernel alterna a ogni tick.

## Code, semafori, mutex
- **Coda** (queue): \`xQueueCreate(lunghezza, dimensione_elemento)\`, \`xQueueSend(coda, &dato, attesa)\`, \`xQueueReceive(coda, &dato, attesa)\`. I dati vengono **copiati** nella coda. Un task che riceve da una coda vuota si blocca fino all'arrivo di un dato o allo scadere del timeout. È il modo raccomandato di passare dati fra task e da ISR a task.
- **Semaforo binario**: \`xSemaphoreCreateBinary()\`, \`xSemaphoreGive\`, \`xSemaphoreTake\`. Serve a **segnalare** un evento: l'ISR «dà», il task «prende» e si sveglia.
- **Semaforo contatore**: conta eventi o risorse disponibili.
- **Mutex**: \`xSemaphoreCreateMutex()\`. Serve a **proteggere** una risorsa condivisa (una periferica, una struttura dati): chi la usa prende il mutex e lo restituisce. A differenza del semaforo binario, il mutex di FreeRTOS implementa l'**ereditarietà della priorità**.

Da un'ISR non si possono chiamare le funzioni che bloccano: si usano le varianti \`...FromISR\`, per esempio \`xQueueSendFromISR(coda, &dato, &risvegliato)\`, che segnalano se un task a priorità più alta è stato sbloccato; alla fine dell'ISR \`portYIELD_FROM_ISR(risvegliato)\` chiede il cambio di contesto immediato. I mutex non si usano da un'ISR.

## L'inversione di priorità
Tre task: H (alta), M (media), L (bassa). L prende un mutex; arriva H, che ha bisogno dello stesso mutex e si blocca: è normale, aspetterà che L finisca la sezione. Ma se ora arriva M, che non usa il mutex, M ha priorità più alta di L e lo interrompe: **H aspetta M**, un task meno importante che non c'entra nulla, per un tempo non limitato. È l'**inversione di priorità** (priority inversion). Un caso celebre è quello della sonda Mars Pathfinder nel 1997, con reset ripetuti risolti attivando l'ereditarietà di priorità nel kernel.

Con l'**ereditarietà della priorità** (priority inheritance), mentre H aspetta il mutex L eredita la priorità di H: M non può interromperlo, L finisce la sezione critica e restituisce il mutex, H parte subito. Il ritardo di H è limitato alla durata della sezione critica di L.

## Senza RTOS: le stesse idee, a mano
Anche su un 328P senza kernel si usano gli stessi schemi:

- una **coda circolare** fra ISR e ciclo principale, con un indice scritto solo dal produttore e uno solo dal consumatore: con indici a 8 bit non serve alcuna sezione critica (letture e scritture di un byte sono atomiche);
- uno **scheduler a priorità**: a ogni giro si esegue il task pronto con priorità più alta, poi si ricomincia da capo, così un task urgente diventato pronto nel frattempo passa davanti agli altri;
- un **flag scritto dall'ISR** come semaforo binario.

> Il simulatore dell'inversione di priorità usato nell'esercizio PREDICT è un modello didattico a passi di 1 ms (cambio di contesto istantaneo, un solo mutex). I numeri di FreeRTOS citati (priorità 0 del task idle, formula di pdMS_TO_TICKS, spazio di una coda) sono quelli della documentazione ufficiale; dimensione dei tick e degli stack dipendono dal port e dalla configurazione.`,
  schematic: `
   preemption a priorità fisse con un mutex
   H          ......░░░░(bloccato)░░░░░░░░░░░░░░██M██──      senza ereditarietà:
   M                ███████████████████████               H aspetta M
   L   ██[M ████          ███]                            [ ] = sezione con il mutex

   H          ......░░░░░██H██───                         con ereditarietà:
   M                       ██████████                     L sale alla priorità di H
   L   ██[M ███████]██

   coda ISR → task:   ISR ──► [ buf[8] testa►  ◄coda ] ──► ciclo principale`,
  datasheet: [
    { doc: 'FreeRTOS Reference Manual (API Functions and Configuration Options)', ref: 'sezioni «Task Creation» (xTaskCreate), «Task Control» (vTaskDelay, vTaskDelayUntil), «Queues» (xQueueCreate, xQueueSendFromISR)', what: 'firme delle funzioni, stati dei task, regole sulle funzioni chiamabili da ISR' },
    { doc: 'Mastering the FreeRTOS Real Time Kernel (guida ufficiale)', ref: 'capitoli «Resource Management» (mutex e priority inheritance) e «Interrupt Management» (funzioni FromISR, portYIELD_FROM_ISR)', what: 'differenza fra semafori binari e mutex, inversione di priorità' },
  ],
  terms: { 'sistema operativo in tempo reale': 'real-time operating system (RTOS)', 'prelazione': 'preemption', 'cambio di contesto': 'context switch', 'coda': 'queue', 'semaforo': 'semaphore', 'mutua esclusione': 'mutex', 'inversione di priorità': 'priority inversion', 'ereditarietà della priorità': 'priority inheritance', 'buffer circolare': 'ring buffer' },
  exercises: [
    {
      id: 'r04-predict', type: 'PREDICT', title: 'Inversione di priorità, con e senza ereditarietà',
      text: 'Scheduler preemptive a priorità fisse, tempi in ms. L (priorità 1) parte a t = 0: 1 ms di calcolo, poi prende il mutex, 4 ms con il mutex, lo rilascia, 1 ms di calcolo. H (priorità 3) arriva a t = 2: prende il mutex, 1 ms di calcolo, lo rilascia, 1 ms di calcolo. M (priorità 2) arriva a t = 3 e calcola 10 ms senza mutex. Il cambio di contesto è istantaneo. In quale istante finisce H senza ereditarietà della priorità, e con?',
      ask: [
        { label: 'Fine di H senza ereditarietà (ms)', value: () => rtosSim(INVERSIONE, false).H },
        { label: 'Fine di H con ereditarietà (ms)', value: () => rtosSim(INVERSIONE, true).H },
        { label: 'Fine di M con ereditarietà (ms)', value: () => rtosSim(INVERSIONE, true).M },
      ],
      hints: ['Disegna una riga del tempo per task, ms per ms. A t = 2 H trova il mutex occupato da L e si blocca.', 'Senza ereditarietà, a t = 3 M (priorità 2) interrompe L (priorità 1) e gira per 10 ms; solo dopo L può finire la sezione e rilasciare il mutex. Con l\'ereditarietà L gira con priorità 3 finché ha il mutex.', 'Senza: L riprende a 13, rilascia a 15, H finisce a 17. Con: L rilascia a 5, H finisce a 7, poi M gira fino a 17.'],
      explain: 'Senza ereditarietà H, il task più importante, finisce dopo M: il suo ritardo dipende dalla durata di M, che con il mutex non ha niente a che fare, e potrebbe essere qualunque. Con l\'ereditarietà il ritardo di H è al massimo la sezione critica di L.',
    },
    {
      id: 'r04-datasheet', type: 'DATASHEET', title: 'Tre numeri dalla documentazione di FreeRTOS',
      text: 'Usa il manuale di riferimento di FreeRTOS (definizione di tskIDLE_PRIORITY, macro pdMS_TO_TICKS, xQueueCreate) per rispondere.',
      ask: [
        { label: 'Valore di tskIDLE_PRIORITY', value: () => 0 },
        { label: 'pdMS_TO_TICKS(100) con configTICK_RATE_HZ = 250', value: () => Math.floor(100 * 250 / 1000) },
        { label: 'Byte di spazio dati per gli elementi di xQueueCreate(10, sizeof(int32_t))', value: () => 10 * 4 },
      ],
      hints: ['Il task idle ha la priorità più bassa possibile.', 'pdMS_TO_TICKS moltiplica i millisecondi per configTICK_RATE_HZ e divide per 1000 (divisione intera). Una coda copia gli elementi: lo spazio è lunghezza per dimensione dell\'elemento.', '0; 100 · 250 / 1000 = 25 tick; 10 · 4 = 40 byte (più la struttura di controllo della coda, che qui non conta).'],
      explain: 'Con un tick a 250 Hz ogni tick dura 4 ms: un vTaskDelay(pdMS_TO_TICKS(10)) attende 2 tick, cioè 8 ms e non 10. La risoluzione dei tempi di un RTOS è quella del suo tick.',
    },
    {
      id: 'r04-write', type: 'WRITE', title: 'Una coda fra ISR e task',
      text: 'Ogni fronte di salita su D2 porta un dato a 4 bit su A0–A3 (PINC & 0x0F), da leggere nell\'ISR. Il ciclo principale elabora un dato ogni 2 ms e lo scrive in GPIOR0. Il codice iniziale usa una sola «casella»: quando arrivano eventi ravvicinati, i dati si sovrascrivono. Implementa una coda circolare da 8 posizioni (al massimo 7 dati in attesa): ISR(INT0_vect) inserisce, ricevi() estrae nell\'ordine di arrivo. A coda piena scarta il dato nuovo e incrementa la variabile globale persi. Nessun dato va duplicato.',
      starter: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <util/delay.h>
#include <stdint.h>

volatile uint8_t casella;
volatile uint8_t pieno;
volatile uint8_t persi;

ISR(INT0_vect) {
    casella = PINC & 0x0F;
    pieno = 1;
}

static uint8_t ricevi(uint8_t *d) {
    if (!pieno) return 0;
    *d = casella;
    pieno = 0;
    return 1;
}

${CODA_MAIN}`,
      solution: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <util/delay.h>
#include <stdint.h>

#define N 8
volatile uint8_t buf[N];
volatile uint8_t testa, coda;
volatile uint8_t persi;

ISR(INT0_vect) {
    uint8_t t = (testa + 1) & (N - 1);
    if (t == coda) { persi++; return; }
    buf[testa] = PINC & 0x0F;
    testa = t;
}

static uint8_t ricevi(uint8_t *d) {
    if (coda == testa) return 0;
    *d = buf[coda];
    coda = (coda + 1) & (N - 1);
    return 1;
}

${CODA_MAIN}`,
      scenarios: [
        { name: 'Eventi distanziati', ev: [[1, 3], [4, 9], [7, 12], [11, 5]] },
        { name: 'Raffica di 6', ev: [[1, 1], [1.2, 2], [1.4, 3], [1.6, 4], [1.8, 5], [2.0, 6], [20, 15]] },
        { name: 'Raffica di 12: la coda si riempie', ev: Array.from({ length: 12 }, (_, i) => [1 + i * 0.05, (i * 7 + 3) & 15]).concat([[40, 8]]) },
      ].map(sc => ({
        name: sc.name, ms: sc.ev[sc.ev.length - 1][0] + 4,
        setup: m => { m.drive('D2', 0); for (const [t, v] of sc.ev) { m.atMs(t, x => [0, 1, 2, 3].forEach(b => x.drive('C' + b, (v >> b) & 1))); m.atMs(t + 0.01, x => x.drive('D2', 1)); m.atMs(t + 0.02, x => x.drive('D2', 0)); } },
        check: (m, ref, P) => {
          const got = m.debugOut.join(' '), want = ref.debugOut.join(' '), pg = P.variable(m, 'persi'), pw = P.variable(ref, 'persi');
          return [
            [got === want, 'Dati elaborati nell\'ordine di arrivo, senza perdite né duplicati (a coda non piena)', `${got || '(nessuno)'} — atteso ${want}`],
            [pg === pw, 'Dati scartati a coda piena contati in persi', `${pg} (atteso ${pw})`],
          ];
        },
      })),
      hints: ['Ti serve un array di 8 byte e due indici: dove scrive l\'ISR (testa) e dove legge il ciclo principale (coda). Coda vuota: testa == coda.', 'L\'ISR calcola la posizione successiva t = (testa + 1) & 7: se t == coda la coda è piena (si lascia sempre una casella vuota per distinguere pieno da vuoto). Altrimenti scrive buf[testa] e poi aggiorna testa.', 'ISR: t = (testa + 1) & 7; if (t == coda) { persi++; return; } buf[testa] = PINC & 0x0F; testa = t;  ricevi: if (coda == testa) return 0; *d = buf[coda]; coda = (coda + 1) & 7; return 1;'],
      explain: 'Ogni indice ha un solo scrittore, e indici e dati sono byte: la coda non ha bisogno di disabilitare gli interrupt. L\'ordine conta: l\'ISR scrive prima il dato e poi aggiorna testa, così il consumatore non vede mai una casella «annunciata» ma non ancora scritta. È lo stesso servizio che xQueueSendFromISR e xQueueReceive offrono in FreeRTOS, con in più il blocco del task in attesa.',
    },
    {
      id: 'r04-final', type: 'WRITE', title: 'Uno scheduler a priorità con un semaforo da ISR', final: true,
      text: `Scrivi uno scheduler cooperativo a priorità. Timer0 genera un tick ogni 1 ms (ISR: tick++, uint8_t). Quattro task, ognuno scrive la propria lettera in GPIOR0 quando gira:
- E, priorità massima: pronto quando l'ISR di INT0 (fronte di salita su D2) «dà» il semaforo binario sem; prendendolo, E lo azzera;
- A, ogni 4 tick; M, ogni 6 tick; B (priorità minima), ogni 12 tick. Contando i tick da 1, un task periodico diventa pronto ai tick multipli del suo periodo.
Lo scheduler, a ogni giro: elabora i tick arrivati (rendendo pronti i task periodici), poi esegue UN solo task, il pronto con priorità più alta (E > A > M > B), e ricomincia. Così, quando più task sono pronti nello stesso tick, girano in ordine di priorità.`,
      starter: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

volatile uint8_t tick;
volatile uint8_t sem;

ISR(TIMER0_COMPA_vect) { tick++; }
ISR(INT0_vect) { sem = 1; }

int main(void) {
    OCR0A = 249;
    TCCR0A = (1 << WGM01);
    TCCR0B = (1 << CS01) | (1 << CS00);
    TIMSK0 = (1 << OCIE0A);
    EICRA = (1 << ISC01) | (1 << ISC00);
    EIMSK = (1 << INT0);
    sei();
    uint8_t visto = 0;
    uint16_t n = 0;
    while (1) {
        while (visto != tick) {           // tutti in fila, nell'ordine in cui sono scritti
            visto++; n++;
            if (n % 12 == 0) GPIOR0 = 'B';
            if (n % 6 == 0)  GPIOR0 = 'M';
            if (n % 4 == 0)  GPIOR0 = 'A';
        }
        if (sem) { sem = 0; GPIOR0 = 'E'; }
    }
}`,
      solution: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

volatile uint8_t tick;
volatile uint8_t sem;

ISR(TIMER0_COMPA_vect) { tick++; }
ISR(INT0_vect) { sem = 1; }

int main(void) {
    OCR0A = 249;
    TCCR0A = (1 << WGM01);
    TCCR0B = (1 << CS01) | (1 << CS00);
    TIMSK0 = (1 << OCIE0A);
    EICRA = (1 << ISC01) | (1 << ISC00);
    EIMSK = (1 << INT0);
    sei();
    uint8_t visto = 0, pronti_a = 0, pronti_m = 0, pronti_b = 0;
    uint16_t n = 0;
    while (1) {
        while (visto != tick) {           // rilascio dei task periodici
            visto++; n++;
            if (n % 4 == 0)  pronti_a = 1;
            if (n % 6 == 0)  pronti_m = 1;
            if (n % 12 == 0) pronti_b = 1;
        }
        if (sem)           { sem = 0;      GPIOR0 = 'E'; }   // un solo task per giro,
        else if (pronti_a) { pronti_a = 0; GPIOR0 = 'A'; }   // il più importante
        else if (pronti_m) { pronti_m = 0; GPIOR0 = 'M'; }
        else if (pronti_b) { pronti_b = 0; GPIOR0 = 'B'; }
    }
}`,
      scenarios: [
        { name: 'Solo task periodici', ev: [] },
        { name: 'Eventi su D2 anche nei tick affollati', ev: [5.5, 11.9995, 24.0002, 30.3, 35.9998] },
      ].map(sc => ({
        name: sc.name, ms: 49.5,
        setup: m => { m.drive('D2', 0); for (const t of sc.ev) { m.atMs(t, x => x.drive('D2', 1)); m.atMs(t + 0.05, x => x.drive('D2', 0)); } },
        check: (m, ref) => {
          const s = x => x.debugOut.map(c => String.fromCharCode(c)).join('');
          const got = s(m), want = s(ref), i = [...want].findIndex((c, k) => got[k] !== c);
          return [[got === want, 'Sequenza dei task in ordine di priorità', got === want ? got : `diversa dal carattere ${i}: «${got.slice(Math.max(0, i - 4), i + 6)}», atteso «${want.slice(Math.max(0, i - 4), i + 6)}»`]];
        },
      })),
      hints: ['Separa il rilascio (un flag «pronto» per task, alzato quando arriva il tick giusto) dall\'esecuzione.', 'Dopo aver elaborato i tick, esegui solo il primo pronto in ordine E, A, M, B (una catena di if / else if), azzera il suo flag, e torna all\'inizio del ciclo: se nel frattempo è arrivato E, al giro dopo passa davanti a M e B.', 'while (visto != tick) { visto++; n++; if (n % 4 == 0) pronti_a = 1; if (n % 6 == 0) pronti_m = 1; if (n % 12 == 0) pronti_b = 1; } poi if (sem) {...} else if (pronti_a) {...} else if (pronti_m) {...} else if (pronti_b) {...}'],
      explain: 'È uno scheduler a priorità fisse non preemptive: un task alto non interrompe uno basso già in esecuzione, ma lo precede appena questo restituisce il controllo. Con task brevi il comportamento è quasi quello di un RTOS; con task lunghi serve la preemption, cioè salvare e ripristinare il contesto, che è proprio ciò che fa il kernel di un RTOS.',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'pulsanti', 'led', 'resistori', 'breadboard'],
    safety: ['Pulsante verso GND con pull-up interno; LED con resistore da 330 Ω o più.'],
    steps: ['Carica la soluzione di r04-write con un pulsante su D2 e quattro interruttori (o cavetti verso GND con pull-up) su A0–A3.', 'Sostituisci GPIOR0 con quattro LED su D8–D11 che mostrano il dato elaborato.', 'Premi il pulsante molte volte di seguito il più velocemente possibile: grazie ai rimbalzi arrivano raffiche di eventi.', 'Conta quanti dati vengono mostrati e confrontali con il valore di persi (con il debugger o un LED che si accende se persi > 0).'],
    measure: [{ key: 'pressioni', label: 'Pressioni rapide', unit: '' }, { key: 'mostrati', label: 'Dati mostrati', unit: '' }],
    compare: m => [`Dati mostrati ${m.mostrati} su ${m.pressioni} pressioni: la differenza include i rimbalzi (eventi in più) e gli scarti a coda piena (eventi in meno). Un antirimbalzo (s03) prima della coda rende il conteggio confrontabile.`],
  },
  next: 'f02 costruisce un\'architettura a eventi con ring buffer e code; x01 usa watchdog e timeout per rilevare un task bloccato; q01 mostra come si misurano latenze e WCET con oscilloscopio e analizzatore logico.',
});

})(typeof globalThis !== 'undefined' ? globalThis : this);
