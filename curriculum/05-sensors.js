// Dominio 5 — Sensoristica industriale (strati s01–s04).
// I sensori sono MODELLI: funzioni che danno la tensione sull'ingresso ADC (m.analog[ch]) in funzione del tempo,
// con errori di offset/guadagno, rumore pseudo-casuale deterministico e guasti iniettati. Il firmware gira nell'emulatore.
'use strict';
(function (G) {
const ESE = G.ESE;

// Codice ADC ideale (capitolo «Analog-to-Digital Converter», «ADC Conversion Result»)
const adcCode = (v, vref = 5) => Math.max(0, Math.min(1023, Math.floor(v * 1024 / vref)));
// Pseudo-rumore deterministico: hash intero dell'istante (passo 10 µs) con un seme per scenario, uniforme in [-amp, +amp].
// Stesso seme e stesso istante → stesso valore: la verifica è ripetibile, ma il valore non è prevedibile dal firmware.
function noise(seed, amp) {
  return t => {
    let x = (Math.floor(t * 1e5) ^ Math.imul(seed, 0x9E3779B1)) >>> 0;
    x = Math.imul(x ^ (x >>> 16), 0x45D9F3B) >>> 0;
    x = Math.imul(x ^ (x >>> 16), 0x45D9F3B) >>> 0;
    x = (x ^ (x >>> 16)) >>> 0;
    return (x / 4294967296 * 2 - 1) * amp;
  };
}
// Fotografie di una variabile globale a istanti dati (la verifica legge la RAM durante l'esecuzione)
function snapshots(m, name, times) {
  m.snap = m.snap || {};
  for (const t of times) m.atMs(t, x => { x.snap[t] = ESE.probe.variable(x, name); });
}
// Termistore NTC, modello a parametro B: R(T) = R25 · exp(B · (1/T − 1/298,15 K))
const ntcR = (tC, r25 = 10000, B = 3950) => r25 * Math.exp(B * (1 / (tC + 273.15) - 1 / 298.15));
const divider = (rTop, rNtc) => new ESE.Circuit([
  { id: 'V1', type: 'V', a: 'vcc', b: '0', value: 5 }, { id: 'R1', type: 'R', a: 'vcc', b: 'out', value: rTop }, { id: 'RT', type: 'R', a: 'out', b: '0', value: rNtc },
]).dc();
// Impulsi su un pin: fronti di salita ogni «per» ms da t0 a t1, larghezza w ms
function pulseTrain(m, pin, t0, t1, per, w) { m.drive(pin, 0); for (let t = t0; t < t1; t += per) { m.atMs(t, x => x.drive(pin, 1)); m.atMs(t + w, x => x.drive(pin, 0)); } }
const bits4 = m => (m.reg('PORTB') & 0x0F).toString(2).padStart(4, '0');

const adcRead0 = `static uint16_t adc_read(void) {
    ADCSRA |= (1 << ADSC);
    while (ADCSRA & (1 << ADSC)) { }
    return ADC;
}`;

/* ═══════════════════════════════ s01 — Sensori analogici e calibrazione ═══════════════════════════════ */
ESE.layer({
  id: 's01', domain: 5, title: 'Sensori analogici, risoluzione, calibrazione', en: 'Analog sensors, resolution, calibration',
  requires: ['p06'],
  objectives: [
    'Modellare un sensore come funzione grandezza fisica → tensione: lineare (10 mV/°C), NTC con partitore, raziometrico 0,5–4,5 V.',
    'Calcolare risoluzione e campo di misura scegliendo il riferimento dell\'ADC (AVcc o 1,1 V interno).',
    'Convertire i codici ADC in unità ingegneristiche con aritmetica intera a virgola fissa, senza float.',
    'Eseguire una calibrazione a due punti e usare lo «zero vivo» per riconoscere un filo interrotto.',
  ],
  observe: {
    text: 'Un sensore di temperatura lineare (10 mV/°C, come l\'LM35) è collegato ad A0 e la temperatura sale da 20 a 30 °C in 100 ms. Il programma converte la lettura in decimi di grado nella variabile temp_dC: guardala nella vista «Variabili» e nota che cresce a gradini di circa 4,9 decimi, la risoluzione con riferimento a 5 V.',
    program: `#include <avr/io.h>
#include <stdint.h>

volatile int16_t temp_dC;          // temperatura in decimi di grado

int main(void) {
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
    ADMUX = (1 << REFS0);          // AVcc = 5 V: 1 LSB = 4,88 mV = 0,488 °C
    while (1) {
        ADCSRA |= (1 << ADSC);
        while (ADCSRA & (1 << ADSC)) { }
        temp_dC = (int16_t)(((uint32_t)ADC * 5000 + 512) / 1024);   // mV = decimi di °C
    }
}`,
  },
  theory: `## Il sensore come funzione
Un sensore trasforma una grandezza fisica in una grandezza elettrica. Per il firmware conta la sua **funzione di trasferimento** (transfer function) V = f(grandezza), con i suoi errori. Tre famiglie comuni:

- **Lineari con uscita in tensione**: un sensore di temperatura integrato come l'LM35 dà 10 mV/°C con 0 V a 0 °C. Altri modelli hanno un offset (il TMP36: 500 mV a 0 °C, 750 mV a 25 °C). Facili da convertire, ma il segnale è piccolo: 1 °C = 10 mV, cioè circa 2 LSB con riferimento a 5 V.
- **Resistivi**: un termistore **NTC** (negative temperature coefficient) cambia resistenza in modo fortemente non lineare. Il modello a parametro B è R(T) = R25 · e^(B·(1/T − 1/T25)), con T in kelvin; per un NTC da 10 kΩ con B = 3950 K: 10 kΩ a 25 °C, circa 33,6 kΩ a 0 °C, 3,6 kΩ a 50 °C. Si legge con un **partitore**: un resistore fisso verso 5 V e l'NTC verso GND.
- **Raziometrici**: molti trasduttori di pressione industriali danno da 0,5 V (pressione minima) a 4,5 V (fondo scala) **in proporzione all'alimentazione**. Se l'ADC usa la stessa alimentazione come riferimento (AVcc), le variazioni di VCC si cancellano. Lo 0,5 V iniziale è uno **zero vivo** (live zero): 0 V non è una misura valida ma un guasto (filo interrotto, sensore non alimentato).

## Risoluzione e campo
La risoluzione in unità fisiche è LSB / sensibilità. Con l'LM35:

\`\`\`
Vref = 5 V:    LSB = 4,88 mV  → 0,49 °C    campo fino a 500 °C (oltre il campo del sensore)
Vref = 1,1 V:  LSB = 1,07 mV  → 0,11 °C    campo fino a 110 °C
\`\`\`

Scegliere il riferimento significa scambiare campo con risoluzione. Attenzione: il riferimento interno da 1,1 V è garantito solo fra **1,0 e 1,2 V** (tabella «ADC Characteristics» del datasheet). È un errore di guadagno fino al ±9 %: senza calibrazione, la risoluzione fine è illusoria.

## Errori e calibrazione
Accuratezza (quanto la misura è vicina al vero) e risoluzione (il passo più piccolo) sono cose diverse. Gli errori principali di una catena sensore + ADC sono:
- **offset**: la retta è spostata;
- **guadagno**: la pendenza è sbagliata;
- **non linearità**: non è una retta (l'NTC lo è molto);
- **quantizzazione**: ±½ LSB, inevitabile.

Offset e guadagno si correggono con una **calibrazione a due punti**: si applicano due valori noti (per esempio 0 e 10 bar), si leggono i codici c0 e c1, e da quel momento

\`\`\`
p = p0 + (codice − c0) · (p1 − p0) / (c1 − c0)
\`\`\`

## Virgola fissa invece del float
L'ATmega328P non ha unità a virgola mobile: un \`float\` costa centinaia di cicli per operazione e un paio di KB di Flash. Si lavora in **unità piccole intere** (decimi di grado, centesimi di bar, millivolt) e si calcolano prima le moltiplicazioni e poi le divisioni, a 32 bit:

\`\`\`
temp_dC = (codice · 1100 + 512) / 1024;        // 1,1 V di riferimento, +512 arrotonda
p_cbar  = (int32_t)(codice − c0) · 1000 / (c1 − c0);
\`\`\`

L'ordine conta: \`(codice / 1024) · 1100\` darebbe sempre 0 o 1100.

## Diagnostica
Una misura deve sapere quando non è una misura. Con lo zero vivo, sotto 0,25 V il sensore è scollegato; vicino a 5 V c'è un corto verso l'alimentazione. Il firmware lo segnala con un valore sentinella e un'uscita di guasto, invece di presentare un numero plausibile ma falso.

> Nota: in questo strato i sensori sono **modelli** scritti nella verifica (funzioni del tempo su m.analog), con gli errori di offset e guadagno scelti per ogni scenario; l'ADC dell'emulatore è ideale. Un sensore vero ha anche rumore, deriva termica, tempo di risposta e auto-riscaldamento (s02).`,
  schematic: `
   LM35 (10 mV/°C)            NTC 10 kΩ con partitore           trasduttore 0,5–4,5 V
   +5 V ─┬─ Vs                 +5 V ──[R fisso]──┬── A1          +5 V ── alimentazione
         │  Vout ─── A0                         [NTC]            Vout ────────── A2
   GND ──┴─ GND                GND ─────────────┘                GND ─── GND
                               V = 5 · R_NTC / (R + R_NTC)        V = VCC · (0,1 + 0,8 · p/p_fs)`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «Analog-to-Digital Converter», paragrafo «Voltage Reference» e tabella «ADC Characteristics»', what: 'riferimento interno 1,1 V (minimo 1,0, massimo 1,2 V), errori di offset e guadagno dell\'ADC' },
    { doc: 'Texas Instruments LM35 datasheet', ref: 'sezione «Features» e caratteristiche elettriche', what: 'fattore di scala lineare 10 mV/°C' },
    { doc: 'Datasheet di un termistore NTC 10 kΩ (es. serie Vishay NTCLE100E3)', ref: 'tabella R/T e valore B25/85', what: 'resistenza a 25 °C, parametro B, costante di dissipazione' },
  ],
  terms: { 'funzione di trasferimento': 'transfer function', 'risoluzione': 'resolution', 'accuratezza': 'accuracy', 'errore di guadagno': 'gain error', 'zero vivo': 'live zero', 'raziometrico': 'ratiometric', 'virgola fissa': 'fixed point', 'calibrazione a due punti': 'two-point calibration', 'termistore': 'thermistor (NTC)' },
  exercises: [
    {
      id: 's01-predict', type: 'PREDICT', title: 'Lo stesso sensore con due riferimenti',
      text: 'Un sensore da 10 mV/°C misura 25 °C. Il programma legge A0 prima con riferimento AVcc (5 V) e poi con il riferimento interno da 1,1 V. Prevedi i due codici e la risoluzione con 1,1 V, poi esegui.',
      program: `#include <avr/io.h>
#include <stdint.h>

volatile uint16_t a, b;

static uint16_t leggi(void) {
    ADCSRA |= (1 << ADSC);
    while (ADCSRA & (1 << ADSC)) { }
    return ADC;
}

int main(void) {
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
    ADMUX = (1 << REFS0);                    // AVcc
    a = leggi();
    ADMUX = (1 << REFS1) | (1 << REFS0);     // riferimento interno 1,1 V
    leggi();                                 // la prima lettura dopo il cambio si scarta
    b = leggi();
    while (1) { }
}`,
      ms: 2,
      setup: m => { m.analog[0] = 0.25; },
      ask: [
        { label: 'Codice a (riferimento 5 V)', value: (m, P) => P.variable(m, 'a') },
        { label: 'Codice b (riferimento 1,1 V)', value: (m, P) => P.variable(m, 'b') },
        { label: 'Risoluzione con 1,1 V (°C per LSB)', value: () => 1.1 / 1024 / 0.010, tol: 0.005 },
      ],
      hints: ['La tensione è 25 · 10 mV = 0,25 V; il codice è la parte intera di V · 1024 / Vref.', 'Con 1,1 V: 0,25 · 1024 / 1,1. La risoluzione è LSB / sensibilità = (1,1 V / 1024) / (10 mV/°C).', 'a = int(51,2), b = int(232,7), risoluzione = 1,074 mV / 10 mV.'],
      explain: 'a = 51, b = 232, 0,107 °C per LSB. La lettura scartata dopo il cambio di riferimento è una buona pratica: sul chip vero il riferimento ha bisogno di un tempo di assestamento (qui l\'ADC è ideale e non ne avrebbe bisogno).',
    },
    {
      id: 's01-wire', type: 'WIRE', title: 'Il partitore giusto per un NTC',
      text: 'Un NTC da 10 kΩ (B = 3950 K) va verso GND, un resistore fisso verso 5 V; il nodo centrale va all\'ADC. Interessa la zona **55–65 °C** (controllo di un bagno termostatico). Scegli il resistore fisso perché: la tensione cambi di **almeno 0,43 V** fra 55 e 65 °C (cioè almeno 88 LSB su 10 °C) e l\'NTC dissipi **al massimo 3 mW** a 65 °C (l\'auto-riscaldamento falserebbe la misura). Il circuito è calcolato con il simulatore, l\'NTC con il modello a parametro B.',
      choices: [{ key: 'r', label: 'Resistore fisso', unit: 'Ω', options: ESE.curriculum.E12.filter(v => v >= 1000 && v <= 100000) }],
      starterChoices: { r: 100000 },
      solutionChoices: { r: 2700 },
      build: c => [{ id: 'V1', type: 'V', a: 'vcc', b: '0', value: 5 }, { id: 'R1', type: 'R', a: 'vcc', b: 'out', value: +c.r }, { id: 'RT', type: 'R', a: 'out', b: '0', value: ntcR(60) }],
      goal: (s, c) => {
        const v55 = divider(+c.r, ntcR(55)).v('out'), s65 = divider(+c.r, ntcR(65)), v65 = s65.v('out'), p65 = s65.p('RT');
        return [
          [v55 - v65 >= 0.43, 'Variazione fra 55 e 65 °C di almeno 0,43 V', (v55 - v65).toFixed(3) + ' V (a 60 °C: ' + s.v('out').toFixed(2) + ' V)'],
          [p65 <= 0.003, 'Potenza nell\'NTC a 65 °C al massimo 3 mW', (p65 * 1000).toFixed(2) + ' mW'],
        ];
      },
      hints: ['La sensibilità di un partitore è massima quando il resistore fisso vale circa quanto l\'NTC al centro della zona d\'interesse.', 'A 60 °C l\'NTC vale circa 10 kΩ · e^(3950·(1/333,15 − 1/298,15)) ≈ 2,5 kΩ. Ma un resistore troppo piccolo fa scorrere troppa corrente.', 'Prova i valori E12 fra 2,2 kΩ e 3,3 kΩ: controlla la potenza P = I² · R_NTC a 65 °C.'],
      explain: 'Con 2,7 kΩ: 0,44 V fra 55 e 65 °C e circa 2,3 mW. Il resistore da 10 kΩ, scelto spesso «perché l\'NTC è da 10 kΩ», sarebbe ottimo a 25 °C ma darebbe solo 0,28 V nella zona utile. 100 kΩ rende la misura quasi cieca. La non linearità dell\'NTC si corregge poi con una tabella in Flash (PROGMEM, c05) o con l\'equazione di Steinhart-Hart calcolata fuori linea.',
    },
    {
      id: 's01-write', type: 'WRITE', title: 'Temperatura in decimi di grado',
      text: 'Un sensore da 10 mV/°C (0 V a 0 °C) è su A0. Usa il **riferimento interno da 1,1 V** e scrivi nella variabile globale `volatile int16_t temp_dC` la temperatura in decimi di grado (1 mV = 0,1 °C): temp_dC = codice · 1100 / 1024, arrotondato. Se il codice è 1023 il sensore è **fuori scala**: temp_dC = 32767. Accendi l\'allarme su D13 quando temp_dC ≥ 600 (60,0 °C), anche fuori scala. Niente float.',
      starter: `#include <avr/io.h>
#include <stdint.h>

volatile int16_t temp_dC;

int main(void) {
    DDRB |= (1 << DDB5);
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
    ADMUX = (1 << REFS0);
    while (1) {
        ADCSRA |= (1 << ADSC);
        while (ADCSRA & (1 << ADSC)) { }
        temp_dC = ADC / 1024 * 5000;
    }
}`,
      solution: `#include <avr/io.h>
#include <stdint.h>

#define FUORI_SCALA 32767

volatile int16_t temp_dC;

${adcRead0}

int main(void) {
    DDRB |= (1 << DDB5);
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
    ADMUX = (1 << REFS1) | (1 << REFS0);                 // riferimento interno 1,1 V
    while (1) {
        uint16_t c = adc_read();
        int16_t t;
        if (c >= 1023) t = FUORI_SCALA;                  // saturo: la temperatura vera può essere qualunque
        else t = (int16_t)(((uint32_t)c * 1100 + 512) / 1024);
        temp_dC = t;
        if (t >= 600) PORTB |= (1 << PB5);
        else PORTB &= ~(1 << PB5);
    }
}`,
      forbid: [[/\bfloat\b|\bdouble\b/, 'Niente float: lavora in decimi di grado con interi a 32 bit.']],
      scenarios: [[25.0, 0.250], [0, 0], [59.5, 0.595], [61.0, 0.610], [104.2, 1.042], [150, 1.5]].map(([tC, v]) => {
        const code = adcCode(v, 1.1), want = code >= 1023 ? 32767 : Math.round(code * 1100 / 1024), alarm = want >= 600 ? 1 : 0;
        return {
          name: `${String(tC).replace('.', ',')} °C (${String(v).replace('.', ',')} V)`, ms: 3, setup: m => { m.analog[0] = v; },
          check: (m, ref, P) => [
            [(m.reg('ADMUX') >> 6) === 3, 'Riferimento interno 1,1 V (REFS1:0 = 11)', 'REFS = ' + (m.reg('ADMUX') >> 6)],
            [Math.abs(P.variable(m, 'temp_dC') - want) <= (want === 32767 ? 0 : 1), want === 32767 ? 'Fuori scala: temp_dC = 32767' : `temp_dC = ${want} (± 1)`, P.variable(m, 'temp_dC')],
            [m.level('D13') === alarm, `Allarme ${alarm ? 'acceso' : 'spento'}`, m.level('D13')],
          ],
        };
      }),
      hints: ['Con 1,1 V di riferimento un LSB vale 1100/1024 mV; e 1 mV corrisponde a 0,1 °C con questo sensore.', 'Moltiplica prima e dividi dopo, a 32 bit: (uint32_t)codice · 1100 / 1024; aggiungi 512 prima di dividere per arrotondare.', 'ADMUX = (1<<REFS1)|(1<<REFS0); if (c >= 1023) t = 32767; else t = ((uint32_t)c * 1100 + 512) / 1024; allarme se t >= 600.'],
      explain: 'A 150 °C il sensore darebbe 1,5 V, oltre il riferimento: l\'ADC satura a 1023 e l\'unica risposta onesta è «fuori scala». Presentare 109,9 °C sarebbe un numero plausibile e falso. Il riferimento da 1,1 V però varia da chip a chip fra 1,0 e 1,2 V: in produzione ogni scheda va calibrata (sfida finale).',
    },
    {
      id: 's01-final', type: 'WRITE', title: 'Trasduttore di pressione con calibrazione a due punti', final: true,
      text: 'Un trasduttore raziometrico 0–10 bar (nominale 0,5–4,5 V) è su A0, riferimento AVcc. Scrivi in `volatile int16_t p_cbar` la pressione in centesimi di bar. Taratura iniziale: c0 = 102 (0,5 V), c1 = 921 (4,5 V). **Calibrazione**: il tecnico applica 0 bar e preme D2 (zero), applica 10,00 bar e preme D3 (span); i pulsanti chiudono verso GND (pull-up interni) e un tasto conta una volta per pressione. Accetta il nuovo punto solo se c1 − c0 resta **almeno 400**; altrimenti tieni la taratura precedente e accendi D12 (errore di taratura) fino alla prossima calibrazione riuscita. **Diagnostica**: codice < 51 (sotto 0,25 V, filo interrotto) o > 1003 (corto verso l\'alimentazione) → p_cbar = −9999 e D13 acceso; altrimenti D13 spento. p_cbar = (codice − c0) · 1000 / (c1 − c0), a 32 bit.',
      starter: `#include <avr/io.h>
#include <util/delay.h>
#include <stdint.h>

volatile int16_t p_cbar;

int main(void) {
    DDRB |= (1 << DDB4) | (1 << DDB5);
    PORTD |= (1 << PD2) | (1 << PD3);
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
    ADMUX = (1 << REFS0);
    while (1) {
        ADCSRA |= (1 << ADSC);
        while (ADCSRA & (1 << ADSC)) { }
        p_cbar = (int16_t)(((int32_t)ADC - 102) * 1000 / 819);   // sempre la taratura nominale
        _delay_ms(5);
    }
}`,
      solution: `#include <avr/io.h>
#include <util/delay.h>
#include <stdint.h>

#define P_GUASTO (-9999)
#define ADC_MIN 51            // 0,25 V: sotto lo zero vivo → filo interrotto
#define ADC_MAX 1003          // circa 4,9 V: corto verso l'alimentazione
#define SPAN_MIN 400

volatile int16_t p_cbar;
static uint16_t c0 = 102, c1 = 921;      // taratura nominale: 0,5 V e 4,5 V

${adcRead0}

int main(void) {
    DDRB |= (1 << DDB4) | (1 << DDB5);   // D12 errore di taratura, D13 guasto del sensore
    PORTD |= (1 << PD2) | (1 << PD3);
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
    ADMUX = (1 << REFS0);                // raziometrico: stesso riferimento del sensore
    uint8_t prev = PIND;
    while (1) {
        uint16_t a = adc_read();
        uint8_t now = PIND, pressed = prev & ~now;
        prev = now;
        if (a < ADC_MIN || a > ADC_MAX) {
            p_cbar = P_GUASTO;
            PORTB |= (1 << PB5);
        } else {
            PORTB &= ~(1 << PB5);
            if (pressed & (1 << PD2)) {                        // punto di zero
                if (c1 > a && c1 - a >= SPAN_MIN) { c0 = a; PORTB &= ~(1 << PB4); }
                else PORTB |= (1 << PB4);
            }
            if (pressed & (1 << PD3)) {                        // punto di fondo scala
                if (a > c0 && a - c0 >= SPAN_MIN) { c1 = a; PORTB &= ~(1 << PB4); }
                else PORTB |= (1 << PB4);
            }
            p_cbar = (int16_t)(((int32_t)a - c0) * 1000 / ((int32_t)c1 - c0));
        }
        _delay_ms(5);                    // campionamento lento: filtra anche i rimbalzi dei tasti
    }
}`,
      forbid: [[/\bfloat\b|\bdouble\b/, 'Niente float: centesimi di bar e interi a 32 bit.']],
      scenarios: (() => {
        const sensor = (gain, off) => p => (0.5 + 0.4 * p) * gain + off;
        const piecewise = (f, steps) => t => { let p = steps[0][1]; for (const [t0, v] of steps) if (t * 1000 >= t0) p = v; return p === null ? 0 : f(p); };
        const pv = (m, P, t) => m.snap[t];
        return [
          {
            name: 'Sensore nominale, senza calibrazione', ms: 80,
            setup: m => { m.analog[0] = piecewise(sensor(1, 0), [[0, 2.0], [40, 9.0]]); snapshots(m, 'p_cbar', [35, 75]); },
            check: (m, ref, P) => [[Math.abs(pv(m, P, 35) - 200) <= 3, 'A 2,00 bar: p_cbar = 200 (± 3)', pv(m, P, 35)], [Math.abs(pv(m, P, 75) - 900) <= 3, 'A 9,00 bar: p_cbar = 900 (± 3)', pv(m, P, 75)], [m.level('D13') === 0 && m.level('D12') === 0, 'Nessun guasto, nessun errore di taratura', `D13 ${m.level('D13')}, D12 ${m.level('D12')}`]],
          },
          {
            name: 'Sensore con guadagno +5 % e offset +0,1 V, calibrato', ms: 160,
            setup: m => { m.analog[0] = piecewise(sensor(1.05, 0.1), [[0, 0], [40, 10], [80, 3.7], [120, 7.25]]); m.press('D2', 15, { bounces: 3, holdMs: 10 }); m.press('D3', 55, { bounces: 3, holdMs: 10 }); snapshots(m, 'p_cbar', [115, 155]); },
            check: (m, ref, P) => [[Math.abs(pv(m, P, 115) - 370) <= 3, 'A 3,70 bar: p_cbar = 370 (± 3) dopo la calibrazione', pv(m, P, 115)], [Math.abs(pv(m, P, 155) - 725) <= 3, 'A 7,25 bar: p_cbar = 725 (± 3)', pv(m, P, 155)], [m.level('D12') === 0, 'Calibrazione accettata: D12 spento', m.level('D12')]],
          },
          {
            name: 'Span premuto a 0 bar, poi filo interrotto e ripristinato', ms: 180,
            setup: m => { m.analog[0] = piecewise(sensor(1, 0), [[0, 0], [60, 5.0], [100, null], [140, 5.0]]); m.press('D2', 15, { bounces: 3, holdMs: 10 }); m.press('D3', 40, { bounces: 3, holdMs: 10 }); snapshots(m, 'p_cbar', [95, 130, 175]); },
            check: (m, ref, P) => [
              [P.levelAt(m, 'D12', 95) === 1, 'Span rifiutato (c1 − c0 < 400): D12 acceso', P.levelAt(m, 'D12', 95)],
              [Math.abs(pv(m, P, 95) - 500) <= 3, 'A 5,00 bar con la taratura precedente: p_cbar = 500 (± 3)', pv(m, P, 95)],
              [pv(m, P, 130) === -9999 && P.levelAt(m, 'D13', 130) === 1, 'Filo interrotto: p_cbar = −9999 e D13 acceso', `${pv(m, P, 130)}, D13 ${P.levelAt(m, 'D13', 130)}`],
              [Math.abs(pv(m, P, 175) - 500) <= 3 && m.level('D13') === 0, 'Dopo il ripristino: misura di nuovo valida, D13 spento', `${pv(m, P, 175)}, D13 ${m.level('D13')}`],
            ],
          },
        ];
      })(),
      hints: ['Separa tre cose: diagnostica (codice fuori dalla banda valida), calibrazione (fronti dei tasti, con verifica dello span) e conversione (retta per due punti).', 'Leggi i tasti ogni 5 ms e rileva i fronti con prev & ~now, come in p05. Un punto si accetta solo se lo span che ne risulta è almeno 400: altrimenti D12.', 'p_cbar = ((int32_t)a − c0) · 1000 / ((int32_t)c1 − c0); se a < 51 o a > 1003: p_cbar = −9999 e D13 acceso, senza toccare la taratura.'],
      explain: 'Senza calibrazione il sensore del secondo scenario segnerebbe circa 4,20 bar invece di 3,70: un errore del 5 % del fondo scala, invisibile senza un riferimento. La verifica dello span impedisce a un tasto premuto per errore di rovinare la taratura, e lo zero vivo rende riconoscibile il filo interrotto. In una macchina vera c0 e c1 si salvano in EEPROM con un CRC (p09, f04).',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'sensore-temperatura', 'ntc-10k', 'resistori', 'breadboard', 'multimetro'],
    safety: ['Sensori alimentati dai 5 V della scheda; nessuna tensione esterna sugli ingressi analogici.', 'Per scaldare il sensore usa le dita o aria tiepida, mai fiamme o saldatori.'],
    steps: ['Collega l\'LM35 (Vs a 5 V, GND, Vout su A0) e carica la soluzione di s01-write.', 'Misura Vout con il multimetro e confronta con temp_dC letto dal debugger o inviato in seriale.', 'Monta il partitore con l\'NTC e il resistore scelto in s01-wire, misura la tensione a temperatura ambiente.'],
    measure: [{ key: 'vout', label: 'Tensione dell\'LM35', unit: 'V' }, { key: 'tdc', label: 'temp_dC letto dal firmware', unit: '0,1 °C' }],
    compare: m => [`Dal multimetro: ${(m.vout * 1000).toFixed(0)} mV = ${(m.vout * 100).toFixed(1)} °C; dal firmware ${(m.tdc / 10).toFixed(1)} °C. Una differenza costante di qualche percento viene dal riferimento interno da 1,1 V (fra 1,0 e 1,2 V): misuralo una volta e correggi il guadagno.`],
  },
  next: 's02 aggiunge rumore, campionamento a cadenza fissa e filtri; s04 porta lo zero vivo ai segnali industriali 4–20 mA; x02 usa sensori ridondanti per riconoscere un sensore che mente.',
});

/* ═══════════════════════════════ s02 — Campionamento, rumore, filtri ═══════════════════════════════ */
const timerIsr1k = `    // Timer1 in CTC: 16 MHz / (64 · 250) = 1 kHz
    OCR1A = 249;
    TCCR1B = (1 << WGM12) | (1 << CS11) | (1 << CS10);
    TIMSK1 = (1 << OCIE1A);`;
ESE.layer({
  id: 's02', domain: 5, title: 'Campionamento, rumore, filtri digitali', en: 'Sampling, noise, digital filters',
  requires: ['s01', 'p03'],
  objectives: [
    'Campionare a cadenza fissa con un timer e spiegare il teorema del campionamento e l\'aliasing.',
    'Ridurre il rumore con la media mobile e con un filtro IIR del primo ordine, in aritmetica intera.',
    'Evitare la «zona morta» del filtro IIR intero conservando bit frazionari nell\'accumulatore.',
    'Combinare filtro e isteresi per comandare un attuatore senza oscillazioni dovute al rumore.',
  ],
  observe: {
    text: 'Su A0 c\'è un livello di 2,5 V con rumore di ±0,3 V. Il programma campiona a 1 kHz e calcola sia l\'ultimo campione (grezzo) sia un filtro IIR (filtrato). Esegui e confronta le due variabili nella vista «Variabili»: il valore grezzo salta di decine di LSB, quello filtrato di pochi.',
    program: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

volatile uint16_t grezzo, filtrato;
static uint16_t acc;                         // filtrato · 8

ISR(TIMER1_COMPA_vect) {
    uint16_t x = ADC;                        // risultato della conversione avviata al giro precedente
    ADCSRA |= (1 << ADSC);                   // avvia la prossima
    grezzo = x;
    acc = acc + x - (acc >> 3);              // IIR: y += (x - y) / 8, con 3 bit frazionari
    filtrato = acc >> 3;
}

int main(void) {
    ADMUX = (1 << REFS0);
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
    OCR1A = 249;
    TCCR1B = (1 << WGM12) | (1 << CS11) | (1 << CS10);
    TIMSK1 = (1 << OCIE1A);
    sei();
    while (1) { }
}`,
  },
  theory: `## Campionare a cadenza fissa
Un filtro digitale presuppone campioni **equidistanti**: il tempo è parte del calcolo. Leggere l'ADC «quando capita» nel ciclo principale dà intervalli variabili (jitter) e filtri con costanti di tempo imprevedibili. Si campiona invece in un interrupt di timer (CTC, p03), oppure si avvia l'ADC direttamente dal timer con l'**auto-trigger** (ADATE e ADTS in ADCSRB): in quel caso non c'è neanche il jitter della latenza d'interrupt.

## Teorema del campionamento e aliasing
Campionando a f_s si possono rappresentare solo componenti sotto **f_s / 2** (frequenza di Nyquist). Una componente più alta non sparisce: si **ripiega** (aliasing) e appare a |f − k · f_s|. Un ronzio a 900 Hz campionato a 1 kHz diventa un'oscillazione lenta a 100 Hz, indistinguibile da un segnale vero. Nessun filtro digitale può toglierla dopo: serve un **filtro anti-aliasing analogico** prima dell'ADC (anche solo un RC) che attenui ciò che sta sopra f_s / 2.

## Rumore
Ogni misura ha rumore: termico, di quantizzazione, disturbi accoppiati dai cavi e dalla commutazione di motori e relè. Se il rumore è casuale e indipendente da campione a campione, la media di N campioni ne riduce la deviazione standard di **√N**: 16 campioni → un quarto del rumore. Il prezzo è il ritardo.

## Media mobile
La media degli ultimi N campioni. Implementazione efficiente con un buffer circolare e una **somma corrente**: si aggiunge il campione nuovo e si toglie il più vecchio, senza risommare tutto.

\`\`\`
somma = somma − buf[i] + x;   buf[i] = x;   i = (i + 1) & (N − 1);   media = somma >> log2(N);
\`\`\`

Con N = 16 e campioni a 10 bit la somma massima è 16 368: sta in un \`uint16_t\`. Risposta a un gradino: una rampa lunga N campioni.

## Filtro IIR del primo ordine
Il filtro esponenziale (exponential moving average) \`y = y + (x − y) / 2^k\` usa un solo valore di memoria. La costante di tempo è circa 2^k campioni (con k = 3 il 63 % del gradino si raggiunge in circa 8 campioni). È l'equivalente digitale di un filtro RC.

**La trappola degli interi**: se y è un intero nelle stesse unità di x, quando |x − y| < 2^k la correzione \`(x − y) >> k\` vale 0 e il filtro **si ferma prima del valore vero** (zona morta): con k = 4 può restare fino a 15 LSB sotto. La soluzione è tenere un **accumulatore scalato** di 2^k, che conserva i bit frazionari:

\`\`\`
acc = acc + x − (acc >> k);     y = acc >> k;      // acc ≈ y · 2^k
\`\`\`

## Impulsi e isteresi
La media «spalma» un disturbo impulsivo invece di toglierlo: un picco a fondo scala in un IIR con k = 3 sposta l'uscita di 1/8 del salto. Per i disturbi impulsivi si usa anche il **filtro mediano** (mediana di 3 o 5 campioni). Quando l'uscita filtrata comanda un attuatore on/off serve comunque l'**isteresi**: due soglie distanti più del rumore residuo.

> Nota: il rumore degli scenari è **pseudo-casuale deterministico** (una funzione hash dell'istante con un seme diverso per scenario): ogni esecuzione vede lo stesso rumore, così la verifica è ripetibile. Il rumore reale non è uniforme né perfettamente indipendente fra campioni vicini.`,
  schematic: `
   sensore ──[R 10 kΩ]──┬── A0        filtro anti-aliasing RC: fc = 1 / (2π·R·C)
                       [C 100 nF]     10 kΩ e 100 nF → fc ≈ 160 Hz, sotto f_s/2 = 500 Hz
                        │
                       GND
   Timer1 CTC 1 kHz ──► ISR: x = ADC; avvia; filtro ──► y
   x ─►(+)─► acc ──► >>k ──► y
        ▲ −(acc>>k)  │`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «Analog-to-Digital Converter», paragrafo «Starting a Conversion» e registro ADCSRB (ADTS2:0)', what: 'avvio delle conversioni da timer (auto-trigger) per un campionamento senza jitter' },
    { doc: 'Microchip AVR121 «Enhancing ADC resolution by oversampling» (application note)', ref: 'teoria del sovracampionamento e del rumore', what: 'media di più campioni, ruolo del rumore, guadagno di risoluzione' },
  ],
  terms: { 'campionamento': 'sampling', 'frequenza di campionamento': 'sampling rate', 'ripiegamento in frequenza': 'aliasing', 'filtro anti-aliasing': 'anti-aliasing filter', 'media mobile': 'moving average', 'filtro a risposta impulsiva infinita': 'infinite impulse response (IIR) filter', 'zona morta': 'dead band', 'filtro mediano': 'median filter', 'rumore': 'noise' },
  exercises: [
    {
      id: 's02-predict', type: 'PREDICT', title: 'Un filtro IIR che non arriva',
      text: 'Il programma applica a un gradino da 0 a 800 il filtro y = y + (x − y) / 8 con y intero, senza bit frazionari. Prevedi quanti passi servono per superare 506 (il 63,2 % di 800) e dove si ferma y dopo molti passi. In più, una domanda di teoria sull\'aliasing.',
      program: `#include <stdint.h>

volatile uint16_t passi, y_fin;

int main(void) {
    uint16_t y = 0, x = 800;
    while (y < 506) {
        y = y + (x - y) / 8;
        passi++;
    }
    for (uint8_t i = 0; i < 200; i++) y = y + (x - y) / 8;
    y_fin = y;
    while (1) { }
}`,
      ms: 2,
      ask: [
        { label: 'passi', value: (m, P) => P.variable(m, 'passi') },
        { label: 'y_fin', value: (m, P) => P.variable(m, 'y_fin') },
        { label: 'Un segnale a 900 Hz campionato a 1000 Hz appare alla frequenza (Hz)', value: () => Math.abs(900 - 1000) },
      ],
      hints: ['Ogni passo recupera 1/8 della distanza che manca: 800 − y si moltiplica circa per 7/8.', 'La costante di tempo è circa 8 passi; ma la divisione intera tronca: quando 800 − y < 8, (x − y) / 8 vale 0.', 'y_fin è il primo valore per cui 800 − y < 8. Per l\'aliasing: |900 − 1 · 1000|.'],
      explain: 'Bastano 8 passi per superare il 63 %, ma y si ferma a 793: 7 LSB sotto il valore vero, per sempre. È la zona morta del filtro intero; l\'accumulatore scalato la elimina. Il 900 Hz diventa 100 Hz: dopo il campionamento non c\'è più modo di distinguerlo.',
    },
    {
      id: 's02-write', type: 'WRITE', title: 'Media mobile su 16 campioni a 1 kHz',
      text: 'Campiona A0 a **1 kHz** in un interrupt del Timer1 (CTC) e calcola la **media mobile degli ultimi 16 campioni** in `volatile uint16_t media` (codici ADC). Conta i campioni in `volatile uint16_t campioni`. Riferimento AVcc, clock ADC 125 kHz. Suggerimento: nell\'interrupt leggi il risultato della conversione avviata al giro precedente e avvia la successiva, così l\'ISR non aspetta l\'ADC.',
      starter: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

volatile uint16_t media, campioni;

ISR(TIMER1_COMPA_vect) {
    media = ADC;                    // nessun filtro: un campione solo
    ADCSRA |= (1 << ADSC);
    campioni++;
}

int main(void) {
    ADMUX = (1 << REFS0);
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
${timerIsr1k}
    sei();
    while (1) { }
}`,
      solution: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

#define N 16u                       // potenza di 2: la divisione diventa uno shift

volatile uint16_t media, campioni;
static uint16_t buf[N];
static uint16_t somma;              // al massimo 16 · 1023 = 16 368
static uint8_t idx;

ISR(TIMER1_COMPA_vect) {
    uint16_t x = ADC;               // conversione avviata al giro precedente: è già finita
    ADCSRA |= (1 << ADSC);
    somma = somma - buf[idx] + x;   // somma corrente: togli il più vecchio, aggiungi il nuovo
    buf[idx] = x;
    idx = (idx + 1) & (N - 1);
    media = somma >> 4;
    campioni++;
}

int main(void) {
    ADMUX = (1 << REFS0);
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
${timerIsr1k}
    sei();
    while (1) { }
}`,
      scenarios: [
        {
          name: '2,5 V con rumore ±0,3 V', ms: 200,
          setup: m => { const n = noise(11, 0.3); m.analog[0] = t => 2.5 + n(t); const ts = []; for (let t = 30; t <= 190; t += 1) ts.push(t); snapshots(m, 'media', ts); },
          check: (m, ref, P) => {
            const v = Object.values(m.snap), dev = Math.max(...v.map(x => Math.abs(x - 512))), avg = v.reduce((a, b) => a + b, 0) / v.length, n = P.variable(m, 'campioni');
            return [
              [Math.abs(n - 200) <= 2, 'Campionamento a 1 kHz: circa 200 campioni in 200 ms', n],
              [dev <= 30, 'Rumore ridotto: scostamento massimo da 512 entro 30 LSB (il segnale grezzo arriva a ±61)', dev],
              [Math.abs(avg - 512) <= 6, 'Valore medio vicino a 512', P.fmt(avg, 1)],
            ];
          },
        },
        {
          name: 'Gradino da 1 V a 4 V a 100 ms', ms: 130,
          setup: m => { m.analog[0] = t => t < 0.1 ? 1 : 4; snapshots(m, 'media', [98, 108, 125]); },
          check: (m) => [
            [Math.abs(m.snap[98] - 204) <= 2, 'Prima del gradino: 204', m.snap[98]],
            [m.snap[108] > 300 && m.snap[108] < 720, 'A metà della finestra (8 ms dopo): valore intermedio, non già 819', m.snap[108]],
            [Math.abs(m.snap[125] - 819) <= 2, 'Dopo 16 campioni: 819', m.snap[125]],
          ],
        },
      ],
      hints: ['Serve un buffer di 16 campioni con un indice che gira e una somma che si aggiorna a ogni campione.', 'A ogni interrupt: somma = somma − buf[idx] + x; buf[idx] = x; idx = (idx + 1) & 15; media = somma >> 4.', 'La somma di 16 codici a 10 bit sta in un uint16_t; ADC si legge prima di riavviare la conversione con ADSC.'],
      explain: 'Con 16 campioni il rumore uniforme di ±61 LSB scende a una deviazione standard di circa 9 LSB (√16 = 4 volte meno). Il prezzo è il ritardo: la risposta al gradino è una rampa di 16 ms. Leggere il risultato «del giro prima» rende l\'ISR brevissima: il campionamento resta a 1 kHz esatti, con un ritardo fisso di un campione.',
    },
    {
      id: 's02-debug', type: 'DEBUG', title: 'Il filtro che si ferma 15 LSB prima',
      text: 'Il filtro IIR in `filtrato` (k = 4, campioni a 1 kHz) segue bene le discese, ma nelle salite si ferma sotto il valore vero, anche dopo molto tempo. Correggilo conservando i bit frazionari: dopo un gradino, entro 250 ms filtrato deve arrivare entro 1 LSB dal codice d\'ingresso, sia salendo sia scendendo.',
      starter: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

volatile uint16_t filtrato;
static int16_t y;

ISR(TIMER1_COMPA_vect) {
    int16_t x = ADC;
    ADCSRA |= (1 << ADSC);
    y = y + ((x - y) >> 4);
    filtrato = y;
}

int main(void) {
    ADMUX = (1 << REFS0);
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
${timerIsr1k}
    sei();
    while (1) { }
}`,
      solution: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

volatile uint16_t filtrato;
static uint16_t acc;                // filtrato · 16: i 4 bit bassi sono la parte frazionaria

ISR(TIMER1_COMPA_vect) {
    uint16_t x = ADC;
    ADCSRA |= (1 << ADSC);
    acc = acc + x - (acc >> 4);     // al massimo 16 · 1023 = 16 368
    filtrato = acc >> 4;
}

int main(void) {
    ADMUX = (1 << REFS0);
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
${timerIsr1k}
    sei();
    while (1) { }
}`,
      scenarios: [[0, 3.0], [4.0, 1.0], [1.0, 2.5]].map(([v0, v1]) => ({
        name: `Gradino da ${String(v0).replace('.', ',')} V a ${String(v1).replace('.', ',')} V a 150 ms`, ms: 410,
        setup: m => { m.analog[0] = t => t < 0.15 ? v0 : v1; },
        check: (m, ref, P) => { const want = adcCode(v1), got = P.variable(m, 'filtrato'); return [[Math.abs(got - want) <= 1, `filtrato = ${want} (± 1)`, got]]; },
      })),
      hints: ['Quanto vale (x − y) >> 4 quando x − y è fra 1 e 15? E quando è fra −15 e −1 (shift aritmetico di un numero negativo)?', 'In salita la correzione diventa 0 prima di arrivare; in discesa resta −1 fino in fondo. Serve un accumulatore che tenga 4 bit in più.', 'acc = acc + x − (acc >> 4); filtrato = acc >> 4; con acc uint16_t (16 · 1023 sta in 16 bit).'],
      explain: 'Il difetto è asimmetrico, quindi subdolo: nelle prove «a scendere» il filtro sembra perfetto. Lo shift a destra di un numero negativo è inoltre definito dall\'implementazione nel C standard (avr-gcc lo fa aritmetico): un motivo in più per tenere l\'accumulatore senza segno.',
    },
    {
      id: 's02-final', type: 'INTEGRATE', title: 'Controllo di livello con rumore e disturbi', final: true,
      text: 'Un sensore di livello su A0 (0–5 V) è disturbato da rumore e da impulsi. Campiona **ogni 2 ms** (500 Hz) in un interrupt di timer, conta i campioni in `volatile uint16_t campioni`, filtra con un IIR con k = 3 e accumulatore scalato, metti il risultato in `volatile uint16_t livello`. La pompa su D8 (PB0) si **accende sopra 614** (3,0 V) e si **spegne sotto 410** (2,0 V); in mezzo resta com\'è. Il rumore non deve mai farla commutare più volte.',
      starter: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

volatile uint16_t campioni, livello;

ISR(TIMER1_COMPA_vect) {
    livello = ADC;
    ADCSRA |= (1 << ADSC);
    campioni++;
}

int main(void) {
    DDRB |= (1 << DDB0);
    ADMUX = (1 << REFS0);
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
${timerIsr1k}
    sei();
    while (1) {
        if (livello > 512) PORTB |= (1 << PB0);      // una soglia sola, nessun filtro
        else PORTB &= ~(1 << PB0);
    }
}`,
      solution: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

#define ON_SOGLIA 614
#define OFF_SOGLIA 410

volatile uint16_t campioni, livello;
static uint16_t acc;                 // livello · 8

ISR(TIMER1_COMPA_vect) {
    uint16_t x = ADC;
    ADCSRA |= (1 << ADSC);
    acc = acc + x - (acc >> 3);
    livello = acc >> 3;
    campioni++;
}

int main(void) {
    DDRB |= (1 << DDB0);
    ADMUX = (1 << REFS0);
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
    OCR1A = 499;                                         // 16 MHz / (64 · 500) = 500 Hz
    TCCR1B = (1 << WGM12) | (1 << CS11) | (1 << CS10);
    TIMSK1 = (1 << OCIE1A);
    sei();
    while (1) {
        uint16_t l = livello;        // una sola lettura: 16 bit, ma scritti solo dall'ISR (vedi r03)
        if (l > ON_SOGLIA) PORTB |= (1 << PB0);
        else if (l < OFF_SOGLIA) PORTB &= ~(1 << PB0);
    }
}`,
      scenarios: [
        {
          name: 'Rampa lenta 1 → 4 → 1 V con rumore ±0,3 V', ms: 800,
          setup: m => { const n = noise(7, 0.3); m.analog[0] = t => (t < 0.4 ? 1 + 7.5 * t : 4 - 7.5 * (t - 0.4)) + n(t); },
          check: (m, ref, P) => {
            const e = P.edges(m, 'B0', 1, 800), er = P.edges(ref, 'B0', 1, 800);
            const on = e.filter(x => x.level === 1), off = e.filter(x => x.level === 0), ms = x => x.cycle * 1000 / m.fcpu;
            const onR = er.find(x => x.level === 1), offR = er.find(x => x.level === 0), n = P.variable(m, 'campioni');
            return [
              [Math.abs(n - 400) <= 2, 'Campionamento a 500 Hz: circa 400 campioni in 800 ms', n],
              [on.length === 1 && off.length === 1, 'La pompa si accende una volta e si spegne una volta (nessuna oscillazione)', `${on.length} accensioni, ${off.length} spegnimenti`],
              [on.length === 1 && Math.abs(ms(on[0]) - ms(onR)) <= 10, 'Accensione vicina all\'attraversamento di 3,0 V (± 10 ms dal riferimento)', on.length ? P.fmt(ms(on[0]), 1) + ' ms (riferimento ' + P.fmt(ms(onR), 1) + ')' : '—'],
              [off.length === 1 && Math.abs(ms(off[0]) - ms(offR)) <= 10, 'Spegnimento vicino all\'attraversamento di 2,0 V (± 10 ms)', off.length ? P.fmt(ms(off[0]), 1) + ' ms (riferimento ' + P.fmt(ms(offR), 1) + ')' : '—'],
            ];
          },
        },
        {
          name: 'Livello basso con impulsi a 5 V ogni 50 ms', ms: 400,
          setup: m => { m.analog[0] = t => ((t * 1000) % 50) < 1.5 ? 5 : 1.5; },
          check: (m, ref, P) => [[P.edges(m, 'B0', 1, 400).length === 0 && m.level('D8') === 0, 'La pompa resta spenta: un impulso isolato non basta a superare la soglia', P.edges(m, 'B0', 1, 400).length + ' commutazioni']],
        },
      ],
      hints: ['Tre pezzi: timer a 500 Hz (con prescaler 64, OCR1A + 1 = 16 MHz / (64 · 500)), filtro IIR con accumulatore scalato, isteresi a due soglie.', 'acc = acc + x − (acc >> 3); livello = acc >> 3. Nel ciclo principale: sopra 614 accendi, sotto 410 spegni, altrimenti non toccare.', 'OCR1A = 499 con CS11|CS10 e WGM12; senza isteresi o senza filtro il rumore di ±61 LSB fa commutare la pompa decine di volte vicino alla soglia.'],
      explain: 'Filtro e isteresi lavorano insieme: il filtro riduce il rumore a pochi LSB e attenua gli impulsi (un picco a fondo scala sposta l\'uscita di 1/8 del salto), l\'isteresi assorbe ciò che resta. Una pompa che commuta decine di volte al secondo si brucia, e un contattore si consuma: la stabilità del comando è un requisito, non un dettaglio estetico.',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'potenziometro', 'resistori', 'condensatori', 'breadboard'],
    safety: ['Tensioni solo dai 5 V della scheda.'],
    steps: ['Collega un potenziometro su A0 con un filtro RC (10 kΩ e 100 nF) e carica la soluzione di s02-write.', 'Tocca con un dito il filo di A0 senza il condensatore: il rumore aumenta (accoppiamento a 50 Hz dalla rete attraverso il corpo).', 'Confronta il rumore di media e del campione singolo inviandoli in seriale.'],
    measure: [{ key: 'pp1', label: 'Escursione picco-picco del campione singolo', unit: 'LSB' }, { key: 'pp16', label: 'Escursione picco-picco della media su 16', unit: 'LSB' }],
    compare: m => [`Rapporto ${m.pp16 ? (m.pp1 / m.pp16).toFixed(1) : '—'}: con rumore casuale ci si aspetta circa 4 (√16). Un rapporto molto più basso indica un disturbo periodico (50 Hz) che la media su 16 ms non cancella: una media su 20 ms esatti, un periodo di rete, lo annullerebbe.`],
  },
  next: 'a03 usa misure filtrate nel controllo PID; r01 e r02 studiano jitter e cadenza dei task di campionamento; x02 confronta sensori ridondanti.',
});

/* ═══════════════════════════════ s03 — Sensori digitali e antirimbalzo ═══════════════════════════════ */
ESE.layer({
  id: 's03', domain: 5, title: 'Sensori digitali, prossimità e ottici, antirimbalzo', en: 'Digital, proximity and optical sensors, debouncing',
  requires: ['p04', 'p02'],
  objectives: [
    'Interfacciare sensori digitali: contatti, sensori di prossimità induttivi PNP/NPN, fotocellule, con i livelli giusti.',
    'Eliminare rimbalzi e disturbi con un filtro a contatore (integratore) campionato a cadenza fissa.',
    'Diagnosticare un sensore a due uscite antivalenti e portare l\'uscita in stato sicuro.',
    'Misurare periodo e velocità con l\'input capture del Timer1, gestendo overflow e fermo.',
  ],
  observe: {
    text: 'Un pulsante su D2 rimbalza quattro volte quando viene premuto e quattro quando viene rilasciato. Il programma conta i fronti di discesa con INT0: esegui e guarda nell\'analizzatore logico la raffica di fronti, e nella vista «Variabili» quante volte è scattato l\'interrupt per una sola pressione.',
    program: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

volatile uint8_t fronti;

ISR(INT0_vect) { fronti++; }

int main(void) {
    PORTD |= (1 << PD2);                  // pull-up
    EICRA = (1 << ISC01);                 // fronte di discesa
    EIMSK = (1 << INT0);
    sei();
    while (1) { }
}`,
  },
  theory: `## Sensori digitali
Un sensore digitale dà due stati: contatto chiuso o aperto, oggetto presente o assente. Tipi comuni in macchina:

- **Contatti meccanici**: pulsanti, finecorsa, microinterruttori, reed (contatto in ampolla comandato da un magnete). Economici, ma **rimbalzano**: alla chiusura la lamina vibra e il contatto si apre e chiude più volte per qualche millisecondo (dipende dal componente: dal datasheet o dalla misura).
- **Sensori di prossimità induttivi**: rilevano metalli senza contatto, a pochi millimetri. **Capacitivi**: rilevano anche plastica, liquidi, granulati.
- **Fotocellule** (sensori fotoelettrici): a sbarramento (emettitore e ricevitore separati), a riflessione con catarifrangente, a tasteggio diretto (la luce torna dall'oggetto). Si scelgono «light on» o «dark on».
- **Sensori di Hall**: campo magnetico, per encoder e rilevamento di posizione.

## Uscite PNP, NPN e livelli
I sensori industriali sono alimentati tipicamente a **24 V** con uscita a transistor: **PNP** (sourcing: l'uscita va a +24 V quando attiva, il carico è verso 0 V) o **NPN** (sinking: l'uscita va a 0 V quando attiva, il carico è verso +24 V). Un'uscita a 24 V **non va mai collegata direttamente** a un pin da 5 V: si usa un partitore con protezione, o meglio un **optoisolatore**, che separa anche le masse e protegge dai disturbi. Sul lato del microcontrollore il segnale è a 0/5 V, con pull-up o pull-down che definiscono lo stato quando l'uscita del sensore è aperta.

## Antirimbalzo
Un rimbalzo o un disturbo di pochi microsecondi, letto da un interrupt sul fronte, diventa una raffica di eventi. Soluzioni:

- **hardware**: filtro RC e ingresso a trigger di Schmitt (gli ingressi dell'ATmega328P hanno già un'isteresi, che però non basta contro rimbalzi di millisecondi);
- **campionamento lento**: leggere ogni T ms con T più lungo dei rimbalzi (p05);
- **contatore/integratore**: campionare ogni 1 ms e cambiare lo stato filtrato solo dopo **N campioni consecutivi** diversi dallo stato attuale. Filtra i rimbalzi **e** i disturbi isolati (EMI) più brevi di N ms, con un ritardo noto di N ms.

\`\`\`
grezzo ≠ stato → contatore++ ; se contatore ≥ N → stato = grezzo, evento
grezzo = stato → contatore = 0
\`\`\`

## Segnali antivalenti
Molti sensori di sicurezza hanno **due uscite complementari** (una normalmente aperta e una normalmente chiusa). Normalmente sono sempre opposte; se per più di un tempo di tolleranza sono uguali, un filo è interrotto o in corto: il sistema va in **stato sicuro** e il guasto resta memorizzato finché un operatore non lo riconosce. Il tempo di tolleranza serve perché i due contatti non commutano mai nello stesso istante.

## Misurare tempi e velocità
Un sensore induttivo davanti a una ruota dentata dà un impulso per dente. Contare impulsi in una finestra fissa dà poca risoluzione alle basse velocità; meglio **misurare il periodo**. L'**input capture** del Timer1 copia TCNT1 in **ICR1** nell'istante esatto del fronte sul pin **ICP1 (PB0, D8)**, scelto con ICES1, e alza l'interrupt TIMER1_CAPT: la misura non dipende dalla latenza dell'interrupt. Con prescaler 64 un tick vale 4 µs e il contatore a 16 bit trabocca ogni 262 ms: per periodi più lunghi si contano gli overflow, e se ne passano troppi senza fronti l'albero è **fermo**.

\`\`\`
giri/min = 60 / (denti · periodo)    con periodo = tick · 4 µs   →   rpm = 3 750 000 / tick  (4 denti)
\`\`\`

> Nota: nell'emulatore i sensori sono segnali logici ideali già portati a 0/5 V (l'interfaccia a 24 V non è simulata); i rimbalzi sono una sequenza deterministica. L'input capture è emulato; il filtro antirumore ICNC1 e il sincronizzatore d'ingresso non lo sono.`,
  schematic: `
   sensore PNP 24 V                    lato microcontrollore (5 V)
   +24 V ── marrone                    +5 V ──[R]──┐
   uscita ── nero ──[R]──►|── LED ─┐    optoisolatore │── PD2 / ICP1
   0 V ──── blu ──────────────────┘    (fototransistor)┴── GND
   pulsante: PD2 ──┤ ├── GND  (pull-up interno)   rimbalzi: ‾‾|_|‾|_|‾|____`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «16-bit Timer/Counter1 with PWM», paragrafo «Input Capture Unit»', what: 'ICR1, ICES1, ICNC1, interrupt TIMER1_CAPT' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «External Interrupts», registro EICRA', what: 'interrupt INT0/INT1 su fronte o livello' },
    { doc: 'IEC 60947-5-2 (sensori di prossimità)', ref: 'introduzione', what: 'norma di riferimento per i sensori di prossimità industriali (citata solo come riferimento)' },
  ],
  terms: { 'rimbalzo': 'contact bounce', 'antirimbalzo': 'debouncing', 'sensore di prossimità': 'proximity sensor', 'fotocellula': 'photoelectric sensor', 'uscita a transistor PNP/NPN': 'sourcing / sinking output', 'optoisolatore': 'optocoupler', 'segnali antivalenti': 'antivalent (complementary) signals', 'cattura dell\'ingresso': 'input capture', 'disturbo elettromagnetico': 'electromagnetic interference (EMI)' },
  exercises: [
    {
      id: 's03-predict', type: 'PREDICT', title: 'Quanti interrupt per una pressione',
      text: 'Il pulsante su D2 viene premuto una volta (quattro rimbalzi alla pressione, quattro al rilascio) e INT0 conta i fronti di discesa. Prevedi il conteggio, poi esegui e controlla nell\'analizzatore logico. La seconda domanda è di teoria.',
      program: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

volatile uint8_t fronti;

ISR(INT0_vect) { fronti++; }

int main(void) {
    PORTD |= (1 << PD2);
    EICRA = (1 << ISC01);
    EIMSK = (1 << INT0);
    sei();
    while (1) { }
}`,
      ms: 40,
      setup: m => { m.press('D2', 5, { bounces: 4, holdMs: 20 }); },
      ask: [
        { label: 'Valore di fronti dopo una pressione', value: (m, P) => P.variable(m, 'fronti') },
        { label: 'Leggendo un ingresso ogni 5 ms, frequenza massima di un\'onda quadra che si conta ancora correttamente (Hz)', value: () => 1 / (2 * 0.005) },
      ],
      hints: ['Ogni rimbalzo alla pressione è un passaggio 0 → 1 → 0: quanti fronti di discesa ci sono in tutto, contando anche quello finale?', 'Anche al rilascio la linea torna a 0 per un attimo a ogni rimbalzo. Pressione: 4 + 1 discese; rilascio: 4.', 'Per la teoria: ogni semiperiodo deve durare almeno un intervallo di campionamento.'],
      explain: 'Nove interrupt per una pressione. Un contatore di pezzi collegato così conterebbe nove pezzi. Con il campionamento ogni 5 ms il limite è 100 Hz: ogni livello deve essere visto almeno una volta.',
    },
    {
      id: 's03-write', type: 'WRITE', title: 'Antirimbalzo a contatore',
      text: 'Conta le pressioni del pulsante su D2 (verso GND, pull-up interno) in `volatile uint8_t pressioni` e mostra i 4 bit bassi su D8–D11 (PB0–PB3). Ogni pressione conta **una volta**, al momento della pressione (entro 20 ms), anche con rimbalzi e anche se lunga. Disturbi più brevi di 1 ms non devono contare. Usa un campionamento ogni 1 ms e un contatore di conferma.',
      starter: `#include <avr/io.h>
#include <util/delay.h>
#include <stdint.h>

volatile uint8_t pressioni;

int main(void) {
    DDRB |= 0x0F;
    PORTD |= (1 << PD2);
    uint8_t prev = 1;
    while (1) {
        uint8_t now = (PIND >> PD2) & 1;
        if (prev && !now) pressioni++;       // ogni fronte, anche i rimbalzi
        prev = now;
        PORTB = (PORTB & 0xF0) | (pressioni & 0x0F);
    }
}`,
      solution: `#include <avr/io.h>
#include <util/delay.h>
#include <stdint.h>

#define CONFERMA 5                   // campioni consecutivi (5 ms) per accettare un cambio

volatile uint8_t pressioni;

int main(void) {
    DDRB |= 0x0F;
    PORTD |= (1 << PD2);
    uint8_t stato = 1, cnt = 0;      // stato filtrato: 1 = rilasciato
    while (1) {
        _delay_ms(1);
        uint8_t grezzo = (PIND >> PD2) & 1;
        if (grezzo != stato) {
            if (++cnt >= CONFERMA) {
                stato = grezzo;
                cnt = 0;
                if (stato == 0) pressioni++;    // evento sulla pressione, non sul rilascio
            }
        } else cnt = 0;
        PORTB = (PORTB & 0xF0) | (pressioni & 0x0F);
    }
}`,
      scenarios: [
        {
          name: 'Tre pressioni con sei rimbalzi', ms: 220,
          setup: m => { for (const t of [10, 80, 150]) m.press('D2', t, { bounces: 6, holdMs: 40 }); },
          check: (m, ref, P) => [[P.variable(m, 'pressioni') === 3, 'pressioni = 3', P.variable(m, 'pressioni')], [bits4(m) === '0011', 'LED = 0011', bits4(m)]],
        },
        {
          name: 'Cinque disturbi da 0,3 ms e una pressione vera', ms: 200,
          setup: m => { m.drive('D2', 1); for (const t of [20, 40, 60, 80, 100]) { m.atMs(t, x => x.drive('D2', 0)); m.atMs(t + 0.3, x => x.drive('D2', 1)); } m.press('D2', 130, { bounces: 3, holdMs: 30 }); },
          check: (m, ref, P) => [[P.variable(m, 'pressioni') === 1, 'Solo la pressione vera conta: pressioni = 1', P.variable(m, 'pressioni')]],
        },
        {
          name: 'Sei pressioni rapide (una ogni 35 ms)', ms: 240,
          setup: m => { for (let k = 0; k < 6; k++) m.press('D2', 10 + 35 * k, { bounces: 3, holdMs: 15 }); },
          check: (m, ref, P) => [[P.variable(m, 'pressioni') === 6, 'pressioni = 6', P.variable(m, 'pressioni')]],
        },
        {
          name: 'Una pressione lunga 300 ms', ms: 360,
          setup: m => { m.press('D2', 20, { bounces: 5, holdMs: 300 }); },
          check: (m, ref, P) => { const t = P.firstEdgeAfter(m, 'B0', 1, 1); return [[P.variable(m, 'pressioni') === 1, 'Conta una volta sola', P.variable(m, 'pressioni')], [t !== null && t - 20 <= 20, 'Riconosciuta entro 20 ms dalla pressione', t === null ? 'mai' : P.fmt(t - 20, 1) + ' ms']]; },
        },
      ],
      hints: ['Tieni uno stato «filtrato» e cambialo solo quando la lettura grezza è diversa per N campioni di fila.', 'Ogni 1 ms: se grezzo ≠ stato incrementa un contatore, altrimenti azzeralo; quando il contatore arriva a 5 lo stato cambia. L\'evento è il passaggio dello stato filtrato da 1 a 0.', 'if (grezzo != stato) { if (++cnt >= 5) { stato = grezzo; cnt = 0; if (!stato) pressioni++; } } else cnt = 0;'],
      explain: 'Il filtro a contatore ha due parametri chiari: il periodo di campionamento e il numero di conferme. Qui un evento richiede 5 ms di livello stabile: rimbalzi e disturbi brevi non arrivano mai a 5, mentre l\'operatore non percepisce il ritardo. Lo stesso schema filtra i finecorsa e i sensori di una macchina (in un PLC è il «filtro d\'ingresso» configurabile).',
    },
    {
      id: 's03-fault', type: 'FAULT', title: 'Sensore con uscite antivalenti',
      text: 'Un sensore di presenza ha due uscite: NA su D4 (1 = oggetto presente) e NC su D5 (0 = oggetto presente). L\'uscita «oggetto presente» su D8 (PB0) segue D4 finché le due uscite sono opposte. Se D4 e D5 sono **uguali per più di 20 ms**, è un guasto (filo interrotto o in corto): D8 spento (stato sicuro) e allarme su D13 (PB5), **memorizzato** fino al reset anche se il guasto sparisce. Discrepanze più brevi (i due contatti non commutano nello stesso istante) vanno tollerate: durante una discrepanza breve D8 mantiene il valore precedente.',
      starter: `#include <avr/io.h>
#include <util/delay.h>
#include <stdint.h>

int main(void) {
    DDRB |= (1 << DDB0) | (1 << DDB5);
    while (1) {
        if (PIND & (1 << PD4)) PORTB |= (1 << PB0);
        else PORTB &= ~(1 << PB0);
        _delay_ms(1);
    }
}`,
      solution: `#include <avr/io.h>
#include <util/delay.h>
#include <stdint.h>

#define TOLLERANZA_MS 20

int main(void) {
    DDRB |= (1 << DDB0) | (1 << DDB5);
    uint8_t discrepanza = 0, guasto = 0;
    while (1) {
        _delay_ms(1);
        uint8_t na = (PIND >> PD4) & 1, nc = (PIND >> PD5) & 1;
        if (na != nc) {
            discrepanza = 0;
            if (!guasto) { if (na) PORTB |= (1 << PB0); else PORTB &= ~(1 << PB0); }
        } else if (discrepanza < 255) {
            discrepanza++;
        }
        if (discrepanza > TOLLERANZA_MS) guasto = 1;
        if (guasto) {
            PORTB &= ~(1 << PB0);        // stato sicuro
            PORTB |= (1 << PB5);         // allarme memorizzato
        }
    }
}`,
      scenarios: [
        {
          name: 'Due oggetti, il secondo con 5 ms di sfasamento fra i contatti', ms: 160,
          setup: m => { m.drive('D4', 0); m.drive('D5', 1); m.atMs(20, x => { x.drive('D4', 1); x.drive('D5', 0); }); m.atMs(60, x => { x.drive('D4', 0); x.drive('D5', 1); }); m.atMs(100, x => x.drive('D4', 1)); m.atMs(105, x => x.drive('D5', 0)); m.atMs(140, x => x.drive('D5', 1)); m.atMs(145, x => x.drive('D4', 0)); },
          check: (m, ref, P) => { const at = [15, 40, 80, 120, 155], got = at.map(t => P.levelAt(m, 'D8', t)).join(''); return [[got === '01010', 'D8 segue l\'oggetto: 0, 1, 0, 1, 0', got.split('').join(' ')], [m.level('D13') === 0, 'Nessun allarme', m.level('D13')]]; },
        },
        {
          name: 'Filo NC interrotto a 50 ms, poi ripristinato', ms: 160,
          setup: m => { m.drive('D4', 0); m.drive('D5', 1); m.atMs(30, x => { x.drive('D4', 1); x.drive('D5', 0); }); m.atMs(50, x => { x.drive('D4', 0); }); m.atMs(120, x => x.drive('D5', 1)); },
          check: (m, ref, P) => [
            [P.levelAt(m, 'D13', 68) === 0, 'Nessun allarme prima dei 20 ms di tolleranza', P.levelAt(m, 'D13', 68)],
            [P.levelAt(m, 'D13', 80) === 1 && P.levelAt(m, 'D8', 80) === 0, 'Allarme entro 30 ms, D8 spento', `allarme ${P.levelAt(m, 'D13', 80)}, D8 ${P.levelAt(m, 'D8', 80)}`],
            [m.level('D13') === 1, 'Allarme memorizzato dopo il ripristino', m.level('D13')],
          ],
        },
        {
          name: 'Uscita NA in corto verso il positivo a 40 ms', ms: 100,
          setup: m => { m.drive('D4', 0); m.drive('D5', 1); m.atMs(40, x => x.drive('D4', 1)); },
          check: (m, ref, P) => [[m.level('D13') === 1, 'Allarme', m.level('D13')], [m.level('D8') === 0, 'D8 spento anche se D4 dice «presente»', m.level('D8')]],
        },
      ],
      hints: ['Ogni millisecondo confronta le due uscite: se sono opposte tutto bene (e D8 = D4), se sono uguali conta da quanto.', 'Oltre 20 ms di uguaglianza imposta un flag di guasto che non si azzera più; con il flag attivo D8 resta spento e D13 acceso.', 'if (na != nc) { discrepanza = 0; se non guasto D8 = na; } else discrepanza++; if (discrepanza > 20) guasto = 1;'],
      explain: 'La ridondanza diversa (un contatto NA e uno NC) rende visibili i guasti più comuni: un filo interrotto o un corto portano le due uscite allo stesso valore. Il guasto memorizzato obbliga a una verifica umana prima di ripartire. È un\'idea che torna nei circuiti di sicurezza (x01) e nelle norme sulla sicurezza delle macchine.',
    },
    {
      id: 's03-final', type: 'WRITE', title: 'Giri al minuto con l\'input capture', final: true,
      text: 'Un sensore induttivo davanti a una ruota con **4 denti** dà un impulso per dente su D8 (ICP1). Con il Timer1 in modo normale, prescaler 64 (4 µs per tick) e input capture sul fronte di salita, misura il periodo fra due denti e scrivi in `volatile uint16_t rpm` i giri al minuto: rpm = 3 750 000 / tick. Il campo va da 60 a 6000 giri/min. Se non arrivano impulsi per più di circa 0,5 s, rpm = 0 (albero fermo). Attento al contatore a 16 bit che trabocca ogni 262 ms e alla lettura di variabili a più byte condivise con l\'ISR.',
      starter: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

volatile uint16_t rpm;

ISR(TIMER1_CAPT_vect) {
    // TODO: periodo fra due fronti
}

ISR(TIMER1_OVF_vect) {
    // TODO: conta gli overflow
}

int main(void) {
    TCCR1B = (1 << ICES1) | (1 << CS11) | (1 << CS10);   // fronte di salita, prescaler 64
    TIMSK1 = (1 << ICIE1) | (1 << TOIE1);
    sei();
    while (1) {
        // TODO: calcola rpm
    }
}`,
      solution: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

volatile uint16_t rpm;
static volatile uint32_t periodo;            // tick da 4 µs fra due denti; 0 = non valido
static volatile uint8_t ovf;                 // overflow dall'ultimo fronte
static uint16_t ultimo;
static uint8_t primo = 1;

ISR(TIMER1_CAPT_vect) {
    uint16_t icr = ICR1;
    uint32_t t = ((uint32_t)ovf << 16) + icr - ultimo;   // overflow in mezzo compresi
    if (!primo && ovf < 2) periodo = t;
    primo = 0;
    ultimo = icr;
    ovf = 0;
}

ISR(TIMER1_OVF_vect) {
    if (ovf < 255) ovf++;
    if (ovf >= 2) { periodo = 0; primo = 1; }  // più di 262 ms senza denti: fermo
}

int main(void) {
    TCCR1B = (1 << ICES1) | (1 << CS11) | (1 << CS10);   // fronte di salita, prescaler 64
    TIMSK1 = (1 << ICIE1) | (1 << TOIE1);
    sei();
    while (1) {
        cli();                                // copia atomica di una variabile a 32 bit
        uint32_t p = periodo;
        sei();
        rpm = p ? (uint16_t)(3750000UL / p) : 0;
    }
}`,
      scenarios: [
        { name: '1500 giri/min (un dente ogni 10 ms)', rpm: 1500, until: 200, ms: 200, at: 195 },
        { name: '4500 giri/min', rpm: 4500, until: 100, ms: 100, at: 95 },
        { name: '75 giri/min (un dente ogni 200 ms)', rpm: 75, until: 700, ms: 700, at: 690 },
        { name: '1500 giri/min, poi fermo a 100 ms', rpm: 1500, until: 100, ms: 700, at: 95, stop: 690 },
      ].map(s => ({
        name: s.name, ms: s.ms,
        setup: m => { const per = 60000 / (s.rpm * 4); pulseTrain(m, 'B0', 10, s.until, per, Math.min(1, per / 3)); snapshots(m, 'rpm', [s.at, s.stop || s.at]); },
        check: m => {
          const out = [[Math.abs(m.snap[s.at] - s.rpm) <= s.rpm * 0.01, `rpm = ${s.rpm} (± 1 %)`, m.snap[s.at]]];
          if (s.stop) out.push([m.snap[s.stop] === 0, 'Albero fermo: rpm = 0 meno di 0,6 s dopo l\'ultimo dente', m.snap[s.stop]]);
          return out;
        },
      })),
      forbid: [[/\bfloat\b|\bdouble\b/, 'Niente float: divisione intera a 32 bit.']],
      hints: ['Nell\'ISR di cattura il periodo è ICR1 attuale meno ICR1 precedente; la sottrazione senza segno a 16 bit funziona anche se TCNT1 è ripartito da 0, ma solo se in mezzo c\'è stato al più un overflow.', 'Conta gli overflow nell\'ISR TIMER1_OVF e azzerali a ogni fronte: periodo = (ovf << 16) + icr − ultimo, a 32 bit. Con 2 o più overflow senza fronti l\'albero è fermo: periodo = 0.', 'Nel ciclo principale copia periodo con cli()/sei() (32 bit non si leggono in un\'istruzione) e calcola rpm = 3750000UL / periodo, oppure 0.'],
      explain: 'La misura del periodo dà una risoluzione relativa costante (4 µs su 10 ms sono lo 0,04 %), mentre il conteggio in una finestra fissa di 100 ms darebbe gradini di 150 giri/min. L\'input capture prende l\'istante dal hardware, quindi la latenza dell\'interrupt non conta. La copia atomica anticipa r03: una lettura di 4 byte interrotta a metà dall\'ISR darebbe un valore mescolato.',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'pulsanti', 'led', 'resistori', 'breadboard', 'optoisolatore'],
    safety: ['Sensori industriali a 24 V solo attraverso un optoisolatore o un modulo d\'ingresso: mai direttamente sui pin.', 'Alimentatore a 24 V da banco con limitazione di corrente, nessuna tensione di rete sulla breadboard.'],
    steps: ['Collega un pulsante fra D2 e GND e carica il programma di osservazione: conta i fronti per pressione.', 'Carica la soluzione di s03-write e verifica che ogni pressione conti una volta.', 'Se hai un sensore induttivo PNP, collegalo attraverso l\'optoisolatore e osserva il segnale su D8 con l\'analizzatore logico.'],
    measure: [{ key: 'fronti', label: 'Fronti contati per una pressione con il programma di osservazione', unit: '' }],
    compare: m => [`Il modello del corso produce 9 fronti per pressione; il tuo pulsante ne ha dati ${m.fronti}. Il numero varia da pulsante a pulsante e da pressione a pressione: è per questo che il filtro si progetta sul tempo di rimbalzo massimo, non su un conteggio.`],
  },
  next: 'a02 usa gli stessi principi per gli encoder incrementali; a04 legge i finecorsa per l\'homing; i01 ritrova il filtro d\'ingresso nel ciclo di scansione dei PLC; x01 progetta la reazione ai guasti dei sensori di sicurezza.',
});

/* ═══════════════════════════════ s04 — Segnali industriali 0–10 V e 4–20 mA ═══════════════════════════════ */
const loopV = (mA, shunt = 200) => mA / 1000 * shunt;
ESE.layer({
  id: 's04', domain: 5, title: 'Segnali industriali 0–10 V e 4–20 mA, interfacce protette', en: 'Industrial 0–10 V and 4–20 mA signals, protected interfaces',
  requires: ['s01', 'e07'],
  objectives: [
    'Adattare un segnale 0–10 V all\'ADC con un partitore, rispettando l\'impedenza di sorgente e i massimi assoluti.',
    'Leggere un loop 4–20 mA con un resistore di shunt e scegliere lo shunt in modo che anche il sovraccarico sia misurabile.',
    'Applicare la convenzione NAMUR NE 43 per distinguere misura, saturazione e guasto (filo interrotto, corto).',
    'Portare un\'uscita in stato sicuro su guasto del segnale, con ripristino ritardato contro i contatti intermittenti.',
  ],
  observe: {
    text: 'Un trasmettitore 4–20 mA è letto con uno shunt da 200 Ω su A0: la corrente sale da 4 a 20 mA in 100 ms, poi il filo si interrompe. Guarda la variabile uA (microampere stimati) nella vista «Variabili»: durante la misura va da circa 4000 a 20 000, con il filo interrotto scende a 0.',
    program: `#include <avr/io.h>
#include <stdint.h>

volatile uint16_t uA;

int main(void) {
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
    ADMUX = (1 << REFS0);
    while (1) {
        ADCSRA |= (1 << ADSC);
        while (ADCSRA & (1 << ADSC)) { }
        uA = (uint16_t)((uint32_t)ADC * 3125 / 128);    // 5 V / 1024 / 200 Ω = 24,41 µA per LSB
    }
}`,
  },
  theory: `## Perché i segnali industriali sono diversi
In una macchina i sensori stanno a metri o decine di metri dal controllore, vicino a motori e inverter. Un segnale 0–5 V su un cavo lungo raccoglie disturbi e cadute di tensione. Per questo l'industria usa segnali più robusti: **0–10 V** e soprattutto la corrente **4–20 mA**.

## 0–10 V
Si porta all'ADC con un **partitore**: con 20 kΩ in alto e 10 kΩ in basso, 10 V diventano 3,33 V, con margine per sovratensioni fino a 15 V prima di arrivare a 5 V. L'impedenza vista dall'ADC è il parallelo, 6,7 kΩ: sotto i 10 kΩ raccomandati dal datasheet. Limiti del 0–10 V: 0 V è un valore valido, quindi **un filo interrotto è indistinguibile da «zero»**; e la caduta sul cavo di massa entra direttamente nella misura.

## 4–20 mA
Il trasmettitore regola la **corrente** nel loop, e la corrente è la stessa in ogni punto di un circuito serie: la resistenza dei cavi non conta finché l'alimentazione del loop (tipicamente 24 V) basta a vincerla. Lo **zero vivo** a 4 mA serve due scopi: alimentare i trasmettitori a 2 fili (che vivono dei 4 mA) e rendere riconoscibile il guasto, perché 0 mA non è una misura. Si legge con un **resistore di shunt**: lo standard storico è **250 Ω → 1–5 V**.

\`\`\`
V = I · R_shunt         250 Ω: 4 mA → 1,0 V   20 mA → 5,0 V   21 mA → 5,25 V (oltre il fondo scala!)
                        200 Ω: 4 mA → 0,8 V   20 mA → 4,0 V   21 mA → 4,2 V   24 mA → 4,8 V
\`\`\`

Con un ADC a 5 V di fondo scala, 250 Ω usa tutta la dinamica ma rende **invisibile** tutto ciò che sta sopra 20 mA: non si può distinguere un 20,5 mA (saturazione) da un 24 mA (guasto). Se la diagnostica conta, si sceglie uno shunt più piccolo (200 Ω) o un partitore dopo lo shunt, accettando un po' di risoluzione in meno. Lo shunt va scelto di precisione (0,1 %) e a bassa deriva: il suo errore è errore di misura.

## NAMUR NE 43
La raccomandazione NAMUR NE 43 è una **convenzione** molto diffusa per dare un significato ai valori fuori da 4–20 mA:

- **3,8–20,5 mA**: campo di misura (sotto 4 e sopra 20 il trasmettitore satura, ma la misura è ancora valida);
- **≤ 3,6 mA**: guasto (il trasmettitore segnala un difetto, oppure il filo è interrotto: 0 mA);
- **≥ 21 mA**: guasto (segnalato dal trasmettitore, oppure corto nel cablaggio);
- fra 3,6 e 3,8 e fra 20,5 e 21 mA: zone di tolleranza.

Non tutti i trasmettitori la seguono: si verifica sul loro manuale, e il firmware rende le soglie configurabili.

## Proteggere l'ingresso
Mai un segnale a 24 V direttamente su un pin. Un ingresso analogico industriale tipico ha: un resistore in serie che limita la corrente, diodi di clamp o un TVS verso le alimentazioni, un condensatore che filtra i disturbi veloci, e talvolta un fusibile ripristinabile (PTC) per lo shunt, che altrimenti brucerebbe se qualcuno collegasse direttamente i 24 V (24 V su 200 Ω sono 120 mA e quasi 3 W). Nei sistemi seri si aggiunge l'**isolamento galvanico** fra campo e logica. I diodi di protezione interni del microcontrollore non vanno usati come protezione principale.

## Stato sicuro e ripristino
Quando un segnale è guasto, il controllo che ne dipende va portato in **stato sicuro**: per esempio una pompa di riempimento si ferma, perché un filo interrotto letto come «serbatoio vuoto» la farebbe andare finché il serbatoio trabocca. Il ripristino non deve essere immediato: un contatto intermittente produrrebbe cicli di accensione e spegnimento. Si aspetta che il segnale resti valido per un tempo continuativo.

> Nota: il loop di corrente, lo shunt e le protezioni sono calcolati con il simulatore di circuiti (modelli ideali); negli esercizi firmware il trasmettitore è un modello che impone la tensione dello shunt su A0. Un ingresso industriale vero richiede componenti e verifiche secondo le norme applicabili: questo strato è didattico, non un progetto certificato.`,
  schematic: `
   loop 4–20 mA (2 fili)                                 ingresso protetto
   +24 V ──── trasmettitore ────┬─────[R 10 kΩ]────┬──── A0
                                │                  ├──|◄── 5 V   (clamp)
                           [R shunt 200 Ω]       [C 100 nF]
                                │                  │
   0 V ─────────────────────────┴──────────────────┴──── GND
   0–10 V:  ingresso ──[20 kΩ]──┬── A1
                              [10 kΩ]
                                │ GND`,
  datasheet: [
    { doc: 'NAMUR NE 43', ref: 'raccomandazione sui livelli del segnale 4–20 mA per l\'informazione di guasto dei trasmettitori', what: 'campo 3,8–20,5 mA, guasto ≤ 3,6 mA e ≥ 21 mA' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «Analog-to-Digital Converter», paragrafo «Analog Input Circuitry»; «Electrical Characteristics», «Absolute Maximum Ratings»', what: 'impedenza di sorgente consigliata; tensione massima su un pin (VCC + 0,5 V)' },
    { doc: 'Manuale di un trasmettitore di pressione o livello 4–20 mA', ref: 'sezione sull\'uscita e sulla segnalazione di guasto', what: 'conformità o meno a NE 43, carico massimo del loop' },
  ],
  terms: { 'anello di corrente': 'current loop', 'resistore di misura': 'shunt resistor', 'trasmettitore a due fili': 'two-wire transmitter', 'zero vivo': 'live zero', 'sovraccarico, fuori campo': 'overrange', 'filo interrotto': 'wire break', 'isolamento galvanico': 'galvanic isolation', 'diodo di soppressione': 'TVS diode', 'stato sicuro': 'safe state' },
  exercises: [
    {
      id: 's04-predict', type: 'PREDICT', title: 'Partitore per 0–10 V',
      text: 'Un ingresso 0–10 V arriva all\'ADC attraverso un partitore da 20 kΩ (in alto) e 10 kΩ (verso GND). Calcola le grandezze richieste; le risposte sono calcolate con il simulatore di circuiti.',
      ask: [
        { label: 'Tensione sull\'ADC con 10 V in ingresso (V)', value: () => new ESE.Circuit([{ id: 'V1', type: 'V', a: 'in', b: '0', value: 10 }, { id: 'R1', type: 'R', a: 'in', b: 'adc', value: 20000 }, { id: 'R2', type: 'R', a: 'adc', b: '0', value: 10000 }]).dc().v('adc'), tol: 0.01 },
        { label: 'Codice ADC con 10 V in ingresso (riferimento 5 V)', value: () => adcCode(new ESE.Circuit([{ id: 'V1', type: 'V', a: 'in', b: '0', value: 10 }, { id: 'R1', type: 'R', a: 'in', b: 'adc', value: 20000 }, { id: 'R2', type: 'R', a: 'adc', b: '0', value: 10000 }]).dc().v('adc')), tol: 1 },
        { label: 'Resistenza vista dall\'ADC, ingresso a massa (kΩ)', value: () => { const s = new ESE.Circuit([{ id: 'V1', type: 'V', a: 'in', b: '0', value: 0 }, { id: 'R1', type: 'R', a: 'in', b: 'adc', value: 20000 }, { id: 'R2', type: 'R', a: 'adc', b: '0', value: 10000 }, { id: 'IT', type: 'I', a: '0', b: 'adc', value: 0.001 }]).dc(); return s.v('adc') / 0.001 / 1000; }, tol: 0.05 },
        { label: 'Tensione sull\'ADC se per errore arrivano 24 V, senza protezioni (V)', value: () => new ESE.Circuit([{ id: 'V1', type: 'V', a: 'in', b: '0', value: 24 }, { id: 'R1', type: 'R', a: 'in', b: 'adc', value: 20000 }, { id: 'R2', type: 'R', a: 'adc', b: '0', value: 10000 }]).dc().v('adc'), tol: 0.05 },
      ],
      hints: ['Partitore: Vout = Vin · R2 / (R1 + R2).', 'La resistenza vista dall\'ADC è quella di R1 e R2 in parallelo, perché l\'ingresso (un generatore ideale) è come un corto per le variazioni.', '10 · 10 / 30; codice = int(3,333 · 1024 / 5); 20 · 10 / 30 kΩ; 24 · 10 / 30.'],
      explain: '3,33 V, codice 682, 6,67 kΩ, e 8 V con 24 V in ingresso: oltre il massimo assoluto di VCC + 0,5 V. Il partitore da solo non protegge da un cablaggio sbagliato: servono clamp o TVS e un resistore che limiti la corrente nel clamp.',
    },
    {
      id: 's04-wire', type: 'WIRE', title: 'Lo shunt che vede anche i guasti',
      text: 'Scegli lo shunt per leggere un loop 4–20 mA con l\'ADC a 5 V di fondo scala, in modo che: la corrente di guasto di 21 mA (NE 43) dia **al massimo 4,5 V**, così anche correnti maggiori restano distinguibili dalla saturazione dell\'ADC; e la variazione fra 4 e 20 mA sia **almeno 3,0 V** (oltre 600 codici). Il loop è simulato con un generatore di corrente e lo shunt.',
      choices: [{ key: 'r', label: 'Shunt', unit: 'Ω', options: [100, 150, 180, 200, 220, 249, 250, 270, 330] }],
      starterChoices: { r: 250 },
      solutionChoices: { r: 200 },
      build: c => [{ id: 'I1', type: 'I', a: '0', b: 'in', value: 0.021 }, { id: 'RS', type: 'R', a: 'in', b: '0', value: +c.r }],
      goal: (s, c) => {
        const at = mA => new ESE.Circuit([{ id: 'I1', type: 'I', a: '0', b: 'in', value: mA / 1000 }, { id: 'RS', type: 'R', a: 'in', b: '0', value: +c.r }]).dc().v('in');
        const span = at(20) - at(4);
        return [
          [s.v('in') <= 4.5, '21 mA danno al massimo 4,5 V', s.v('in').toFixed(2) + ' V'],
          [span >= 3.0, 'Variazione fra 4 e 20 mA di almeno 3,0 V', span.toFixed(2) + ' V'],
        ];
      },
      hints: ['Ogni condizione dà un limite sullo shunt: una dall\'alto, una dal basso.', 'V(21 mA) ≤ 4,5 V vuol dire R ≤ 4,5 / 0,021 = 214 Ω. Variazione ≥ 3,0 V su 16 mA vuol dire R ≥ 3,0 / 0,016 = 187,5 Ω.', 'Fra 187,5 e 214 Ω c\'è un solo valore della lista.'],
      explain: '200 Ω: 0,8–4,0 V, e 21 mA = 4,2 V. Lo shunt classico da 250 Ω porterebbe 21 mA a 5,25 V, oltre il fondo scala: l\'ADC segnerebbe 1023 sia a 20,1 sia a 30 mA, e la diagnostica di NE 43 verso l\'alto diventerebbe impossibile.',
    },
    {
      id: 's04-write', type: 'WRITE', title: 'Da 4–20 mA a percentuale con NE 43',
      text: 'Shunt da 200 Ω su A0, riferimento AVcc. Calcola la corrente in µA: I = codice · 3125 / 128 (5 V / 1024 / 200 Ω = 24,41 µA per LSB). Poi `volatile uint8_t stato`: 0 = misura (3800 ≤ I ≤ 20 500 µA), 1 = sotto campo (3600 < I < 3800), 2 = sopra campo (20 500 < I < 21 000), 3 = guasto basso (I ≤ 3600), 4 = guasto alto (I ≥ 21 000). E `volatile int16_t perc`: percentuale in centesimi, (I − 4000) · 10 000 / 16 000 limitata fra 0 e 10 000 negli stati 0–2, e −1 negli stati di guasto. D13 acceso negli stati 3 e 4.',
      starter: `#include <avr/io.h>
#include <stdint.h>

volatile uint8_t stato;
volatile int16_t perc;

int main(void) {
    DDRB |= (1 << DDB5);
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
    ADMUX = (1 << REFS0);
    while (1) {
        ADCSRA |= (1 << ADSC);
        while (ADCSRA & (1 << ADSC)) { }
        // pensato per 250 Ω (1–5 V): 4 mA = 205, 20 mA = 1023
        perc = (int16_t)(((int32_t)ADC - 205) * 10000 / 818);
        stato = 0;
    }
}`,
      solution: `#include <avr/io.h>
#include <stdint.h>

enum { MISURA = 0, SOTTO = 1, SOPRA = 2, GUASTO_BASSO = 3, GUASTO_ALTO = 4 };

volatile uint8_t stato;
volatile int16_t perc;

${adcRead0}

int main(void) {
    DDRB |= (1 << DDB5);
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
    ADMUX = (1 << REFS0);
    while (1) {
        uint16_t uA = (uint16_t)((uint32_t)adc_read() * 3125 / 128);
        uint8_t s;
        if (uA <= 3600) s = GUASTO_BASSO;              // NE 43: filo interrotto o guasto segnalato
        else if (uA >= 21000) s = GUASTO_ALTO;         // NE 43: corto o guasto segnalato
        else if (uA < 3800) s = SOTTO;
        else if (uA > 20500) s = SOPRA;
        else s = MISURA;
        int16_t p;
        if (s >= GUASTO_BASSO) p = -1;
        else {
            int32_t q = ((int32_t)uA - 4000) * 10000 / 16000;
            if (q < 0) q = 0;
            if (q > 10000) q = 10000;
            p = (int16_t)q;
        }
        perc = p;
        stato = s;
        if (s >= GUASTO_BASSO) PORTB |= (1 << PB5);
        else PORTB &= ~(1 << PB5);
    }
}`,
      scenarios: [[4.0, 0, 0], [12.0, 0, 5000], [20.0, 0, 10000], [3.7, 1, 0], [20.7, 2, 10000], [0, 3, -1], [3.0, 3, -1], [22.0, 4, -1], [25.0, 4, -1]].map(([mA, st, pc]) => ({
        name: `${String(mA).replace('.', ',')} mA`, ms: 3, setup: m => { m.analog[0] = loopV(mA); },
        check: (m, ref, P) => {
          const s = P.variable(m, 'stato'), p = P.variable(m, 'perc');
          return [
            [s === st, `stato = ${st}`, s],
            [pc < 0 ? p === -1 : Math.abs(p - pc) <= 20, pc < 0 ? 'perc = −1 (guasto)' : `perc = ${pc} (± 20)`, p],
            [m.level('D13') === (st >= 3 ? 1 : 0), `D13 ${st >= 3 ? 'acceso' : 'spento'}`, m.level('D13')],
          ];
        },
      })),
      forbid: [[/\bfloat\b|\bdouble\b/, 'Niente float: microampere e centesimi di percento sono interi.']],
      hints: ['Prima la corrente, poi lo stato, poi la percentuale: tre passi separati sono più facili da verificare.', 'I = (uint32_t)codice · 3125 / 128 sta in 16 bit (al massimo 24 976 µA). Controlla prima i guasti (≤ 3600, ≥ 21 000), poi le zone di saturazione.', 'perc = ((int32_t)I − 4000) · 10000 / 16000, poi limita fra 0 e 10 000; negli stati 3 e 4 perc = −1 e D13 acceso.'],
      explain: 'Con lo shunt da 200 Ω un LSB vale 24,4 µA, cioè lo 0,15 % del campo: più che sufficiente per molti processi. Distinguere «saturo ma valido» da «guasto» permette al controllo di continuare a lavorare con un valore limitato nel primo caso e di andare in stato sicuro nel secondo.',
    },
    {
      id: 's04-final', type: 'FAULT', title: 'Pompa di riempimento con stato sicuro', final: true,
      text: 'Un trasmettitore di livello 4–20 mA (0–2000 mm) è letto con lo shunt da 200 Ω su A0. Livello in `volatile int16_t livello_mm` = (I − 4000) · 2000 / 16 000 (I in µA, come in s04-write). La pompa di riempimento su D8 (PB0) si accende sotto 500 mm e si spegne sopra 1500 mm; all\'avvio è spenta. **Guasto** (NE 43: I ≤ 3600 µA o I ≥ 21 000 µA): pompa spenta entro 20 ms, allarme su D13, livello_mm = −1. Quando il segnale torna valido, allarme e blocco della pompa restano attivi finché il segnale non è rimasto valido per **1 s di seguito**; poi si torna al funzionamento normale. Campiona ogni 10 ms.',
      starter: `#include <avr/io.h>
#include <util/delay.h>
#include <stdint.h>

volatile int16_t livello_mm;

${adcRead0}

int main(void) {
    DDRB |= (1 << DDB0) | (1 << DDB5);
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
    ADMUX = (1 << REFS0);
    while (1) {
        int32_t uA = (uint32_t)adc_read() * 3125 / 128;
        int16_t l = (int16_t)((uA - 4000) * 2000 / 16000);
        livello_mm = l;
        if (l < 500) PORTB |= (1 << PB0);           // nessuna diagnostica: con il filo
        else if (l > 1500) PORTB &= ~(1 << PB0);    // interrotto il livello sembra -500 mm
        _delay_ms(10);
    }
}`,
      solution: `#include <avr/io.h>
#include <util/delay.h>
#include <stdint.h>

#define RIPRISTINO_CICLI 100           // 100 · 10 ms = 1 s di segnale valido continuativo

volatile int16_t livello_mm;

${adcRead0}

int main(void) {
    DDRB |= (1 << DDB0) | (1 << DDB5);
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0);
    ADMUX = (1 << REFS0);
    uint8_t blocco = 0, validi = 0;
    while (1) {
        uint16_t uA = (uint16_t)((uint32_t)adc_read() * 3125 / 128);
        if (uA <= 3600 || uA >= 21000) {            // NE 43: guasto del segnale
            blocco = 1;
            validi = 0;
            livello_mm = -1;
        } else {
            int16_t l = (int16_t)(((int32_t)uA - 4000) * 2000 / 16000);
            livello_mm = l;
            if (blocco && ++validi >= RIPRISTINO_CICLI) blocco = 0;
            if (!blocco) {
                if (l < 500) PORTB |= (1 << PB0);
                else if (l > 1500) PORTB &= ~(1 << PB0);
            }
        }
        if (blocco) {
            PORTB &= ~(1 << PB0);                   // stato sicuro: niente riempimento alla cieca
            PORTB |= (1 << PB5);
        } else PORTB &= ~(1 << PB5);
        _delay_ms(10);
    }
}`,
      scenarios: (() => {
        const mm2V = mm => loopV(4 + 16 * mm / 2000);
        const segs = list => t => { const ms = t * 1000; let v = null; for (const [t0, f] of list) if (ms >= t0) v = f; return typeof v === 'function' ? v(ms) : v; };
        return [
          {
            name: 'Ciclo normale: 400 → 1600 → 400 mm', ms: 1200,
            setup: m => { m.analog[0] = t => { const ms = t * 1000, mm = ms < 600 ? 400 + 2 * ms : 1600 - 2 * (ms - 600); return mm2V(mm); }; snapshots(m, 'livello_mm', [300]); },
            check: (m, ref, P) => {
              const e = P.edges(m, 'B0', 1, 1200), er = P.edges(ref, 'B0', 1, 1200), ms = x => x.cycle * 1000 / m.fcpu;
              const ok = e.length === er.length && e.every((x, i) => x.level === er[i].level && Math.abs(ms(x) - ms(er[i])) <= 15);
              return [
                [Math.abs(m.snap[300] - 1000) <= 25, 'A 300 ms livello_mm vicino a 1000 (± 25: un campione ogni 10 ms su una rampa di 2 mm/ms)', m.snap[300]],
                [ok, 'Pompa: accesa all\'inizio, spenta sopra 1500 mm, riaccesa sotto 500 mm', e.map(x => (x.level ? '↑' : '↓') + P.fmt(ms(x), 0)).join(' ') + ' ms'],
                [m.level('D13') === 0, 'Nessun allarme', m.level('D13')],
              ];
            },
          },
          {
            name: 'Filo interrotto da 200 a 500 ms', ms: 1650,
            setup: m => { m.analog[0] = segs([[0, mm2V(450)], [200, 0], [500, mm2V(450)]]); snapshots(m, 'livello_mm', [400]); },
            check: (m, ref, P) => [
              [P.levelAt(m, 'D8', 150) === 1, 'Prima del guasto la pompa è accesa (450 mm)', P.levelAt(m, 'D8', 150)],
              [P.levelAt(m, 'D8', 220) === 0 && P.levelAt(m, 'D13', 220) === 1, 'Entro 20 ms: pompa spenta e allarme', `pompa ${P.levelAt(m, 'D8', 220)}, allarme ${P.levelAt(m, 'D13', 220)}`],
              [m.snap[400] === -1, 'Durante il guasto livello_mm = −1', m.snap[400]],
              [P.levelAt(m, 'D8', 1400) === 0 && P.levelAt(m, 'D13', 1400) === 1, 'Dopo 0,9 s di segnale valido: ancora bloccata', `pompa ${P.levelAt(m, 'D8', 1400)}, allarme ${P.levelAt(m, 'D13', 1400)}`],
              [P.levelAt(m, 'D8', 1600) === 1 && P.levelAt(m, 'D13', 1600) === 0, 'Dopo 1,1 s: funzionamento normale', `pompa ${P.levelAt(m, 'D8', 1600)}, allarme ${P.levelAt(m, 'D13', 1600)}`],
            ],
          },
          {
            name: 'Contatto intermittente: interruzioni di 50 ms ogni 400 ms', ms: 2150,
            setup: m => { m.analog[0] = segs([[0, mm2V(450)], [100, 0], [150, mm2V(450)], [500, 0], [550, mm2V(450)], [900, 0], [950, mm2V(450)]]); },
            check: (m, ref, P) => {
              const mid = [300, 700, 1100, 1800].map(t => `${P.levelAt(m, 'D13', t)}${P.levelAt(m, 'D8', t)}`);
              return [
                [mid.every(x => x === '10'), 'Fra un\'interruzione e l\'altra l\'allarme resta e la pompa non riparte', mid.join(' ')],
                [m.level('D13') === 0 && m.level('D8') === 1, 'Dopo 1 s continuativo di segnale valido: ripristino', `allarme ${m.level('D13')}, pompa ${m.level('D8')}`],
              ];
            },
          },
          {
            name: 'Cortocircuito nel loop: 24 mA da 100 ms', ms: 200,
            setup: m => { m.analog[0] = segs([[0, mm2V(300)], [100, loopV(24)]]); },
            check: (m, ref, P) => [[P.levelAt(m, 'D8', 90) === 1, 'Prima: pompa accesa (300 mm)', P.levelAt(m, 'D8', 90)], [m.level('D8') === 0 && m.level('D13') === 1, 'Guasto alto: pompa spenta e allarme', `pompa ${m.level('D8')}, allarme ${m.level('D13')}`]],
          },
        ];
      })(),
      forbid: [[/\bfloat\b|\bdouble\b/, 'Niente float.']],
      hints: ['Guarda il codice iniziale nello scenario del filo interrotto: quanto vale livello_mm con 0 mA? Che cosa fa la pompa?', 'Il guasto deve vincere su tutto: imposta un flag di blocco che spegne la pompa e accende l\'allarme. Per il ripristino conta i campioni validi consecutivi e azzera il conteggio a ogni guasto.', 'if (I ≤ 3600 || I ≥ 21000) { blocco = 1; validi = 0; livello_mm = −1; } else { …; if (blocco && ++validi >= 100) blocco = 0; if (!blocco) isteresi; } poi if (blocco) { pompa off; allarme on; }'],
      explain: 'Senza diagnostica il filo interrotto si legge come −500 mm, «serbatoio vuoto»: la pompa riempirebbe finché il serbatoio trabocca. È il motivo per cui esiste lo zero vivo. Il ripristino ritardato evita che un contatto intermittente faccia ripartire la pompa a ogni istante di continuità. Questa logica è un esempio didattico: in un impianto reale la funzione di sicurezza (troppo pieno) va affidata a un sensore indipendente e progettata secondo le norme (x01, x03).',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'resistori', 'breadboard', 'multimetro', 'potenziometro'],
    safety: ['Simula il loop con un generatore di corrente a bassa tensione o con un potenziometro dai 5 V della scheda: nessun loop a 24 V sui pin senza un ingresso protetto o isolato.', 'Se usi un alimentatore da banco a 24 V, impostane il limite di corrente a 25 mA e collega lo shunt prima di accenderlo.'],
    steps: ['Collega uno shunt da 200 Ω (o due da 100 Ω in serie) fra A0 e GND.', 'Fai scorrere nello shunt una corrente nota: 5 V attraverso un resistore da 1 kΩ in serie a un potenziometro da 1 kΩ danno da circa 2,5 a 4,2 mA; con resistori più piccoli si arriva a 20 mA.', 'Misura la corrente con il multimetro in serie e confronta con i µA calcolati dal firmware.'],
    measure: [{ key: 'imeas', label: 'Corrente misurata con il multimetro', unit: 'mA' }, { key: 'ifw', label: 'Corrente calcolata dal firmware', unit: 'µA' }],
    compare: m => [`Differenza: ${(m.ifw / 1000 - m.imeas).toFixed(3)} mA (${((m.ifw / 1000 / m.imeas - 1) * 100).toFixed(1)} %). Contribuiscono la tolleranza dello shunt, l\'errore dell\'ADC e la tensione reale di AVcc: per questo i sistemi industriali calibrano ogni canale.`],
  },
  next: 'n02 porta le stesse misure su RS-485 e Modbus RTU; i01 e i02 le mostrano nel PLC e nello SCADA; x01 e x02 progettano la reazione ai guasti dei sensori e la ridondanza.',
});
})(typeof globalThis !== 'undefined' ? globalThis : this);
