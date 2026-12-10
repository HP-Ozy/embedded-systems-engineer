// Dominio 6 — Movimento e controllo (strati a01–a04).
// Il firmware dello studente gira nell'emulatore ATmega328P; il «mondo meccanico» (motore DC, encoder,
// motore passo-passo, finecorsa) è un MODELLO SEMPLIFICATO scritto qui in JavaScript, co-simulato con
// il firmware: legge i pin d'uscita dalla traccia dell'emulatore e pilota i pin d'ingresso con m.drive.
'use strict';
(function (G) {
const ESE = G.ESE;

// ───────────────────────── Modelli fisici (simulazione semplificata) ─────────────────────────

// Motore DC a magneti permanenti + ponte H tipo L298 (EN, IN1, IN2) + encoder incrementale in quadratura.
// Modello del primo ordine: dω/dt = (duty·kv·verso − ω)/τ, con ω in conteggi encoder (x4) al secondo.
//   - duty = frazione di tempo in cui EN è alto, integrata dai fronti reali del pin (non campionata);
//   - IN1 ≠ IN2 con EN attivo: il motore è alimentato; IN1 = IN2 con EN alto: frenata (avvolgimento in corto,
//     costante di tempo tauBrake); EN basso: ruota libera (tauCoast, solo attriti);
//   - load(t): coppia di carico espressa come «conteggi/s persi a regime»; blocked(t): rotore bloccato;
//   - speed(t): albero trascinato dall'esterno a velocità imposta (conteggi/s), per provare solo l'encoder;
//   - l'encoder genera i fronti A/B nell'istante in cui l'albero passa ogni conteggio (A in anticipo su B
//     quando il conteggio cresce). Restituisce lo stato, con la storia campionata ogni histMs.
function dcMotor(m, o = {}) {
  const c = Object.assign({ en: 'B1', in1: 'D7', in2: 'B0', encA: 'D2', encB: 'D3', kv: 20000, tau: 0.04, tauCoast: 0.4,
    tauBrake: 0.008, dtMs: 0.5, load: null, blocked: null, speed: null, enc: true, histMs: 1, w0: 0 }, o);
  const st = { w: c.w0, pos: 0, count: 0, duty: 0, hist: [], c };
  const fc = m.fcpu, dtC = Math.round(c.dtMs * fc / 1000), en = m.pin(c.en);
  let enHi = m.level(c.en) === 1, since = m.cpu.cycles, acc = 0, tPrev = m.cpu.cycles, nextHist = m.cpu.cycles;
  m.gpio.onChange(ev => { if (ev.pin !== en) return; if (enHi) acc += ev.cycle - since; since = ev.cycle; enHi = ev.level === 1; });
  const quad = n => { const s = ((n % 4) + 4) % 4; return [s === 1 || s === 2 ? 1 : 0, s >= 2 ? 1 : 0]; };
  if (c.enc) { m.drive(c.encA, 0); m.drive(c.encB, 0); }
  const step = mm => {
    const now = mm.cpu.cycles, span = Math.max(1, now - tPrev);
    const duty = Math.min(1, (acc + (enHi ? now - since : 0)) / span); acc = 0; since = now; tPrev = now;
    const a = mm.level(c.in1) === 1, b = mm.level(c.in2) === 1, t = now / fc, dt = span / fc;
    let dw;
    if (duty > 0 && a !== b) dw = ((a ? 1 : -1) * c.kv * duty - st.w) / c.tau;
    else if (duty > 0) dw = -st.w * duty / c.tauBrake - st.w * (1 - duty) / c.tauCoast;
    else dw = -st.w / c.tauCoast;
    const L = c.load ? c.load(t) : 0;
    let w2 = st.w + dw * dt;
    if (L) { const d = Math.sign(w2) * Math.min(Math.abs(w2), L * dt / c.tau); w2 -= d; }
    if (c.blocked && c.blocked(t)) w2 = 0;
    if (c.speed) w2 = c.speed(t);
    st.w = w2;
    const p0 = st.pos, p1 = p0 + st.w * (dtC / fc); st.pos = p1;
    const n0 = Math.floor(p0), n1 = Math.floor(p1);
    if (n1 !== n0 && c.enc) {
      const dir = n1 > n0 ? 1 : -1;
      for (let k = n0; k !== n1; k += dir) {
        const edge = dir > 0 ? k + 1 : k, f = (edge - p0) / (p1 - p0), q = quad(k + dir);
        mm.at(now + Math.max(1, Math.round(f * dtC)), x => { x.drive(c.encA, q[0]); x.drive(c.encB, q[1]); });
      }
    }
    st.count = n1; st.duty = duty;
    if (now >= nextHist) { st.hist.push({ ms: now * 1000 / fc, w: st.w, count: n1, duty, dir: a === b ? 0 : (a ? 1 : -1) }); nextHist += Math.round(c.histMs * fc / 1000); }
    mm.at(now + dtC, step);
  };
  m.at(m.cpu.cycles + dtC, step);
  return st;
}
// Velocità del modello (conteggi/s) all'istante ms, dalla storia
const speedAt = (st, ms) => { let w = 0; for (const h of st.hist) { if (h.ms > ms) break; w = h.w; } return w; };

// Stato del ponte H tipo L298 in una finestra di 0,3 ms che finisce a «ms»: 'IN1 IN2 EN', EN = H, L o duty in %
function bridgeState(m, P, ms) {
  const in1 = P.levelAt(m, 'D7', ms), in2 = P.levelAt(m, 'B0', ms);
  const e = P.edges(m, 'B1', ms - 0.3, ms);
  let en;
  if (e.length < 2) en = P.levelAt(m, 'B1', ms) === 1 ? 'H' : 'L';
  else { const s = P.signal(m, 'B1', ms - 0.3, ms); en = s.dutyPct === null ? '?' : Math.round(s.dutyPct) + '%'; }
  return `IN1=${in1} IN2=${in2} EN=${en}`;
}

// Motore passo-passo con driver STEP/DIR: conta i fronti di salita di STEP con il verso letto su DIR.
// Facoltativo: un finecorsa (attivo basso) chiuso quando la posizione è ≤ swAt; si riapre sopra swAt + hyst;
// a ogni commutazione rimbalza «bounces» volte (intervalli di bounceUs). Se la posizione scende sotto crashAt
// la slitta urta il fondo meccanico (crash = true).
function stepper(m, o = {}) {
  const c = Object.assign({ step: 'D2', dir: 'D5', pos0: 0, sw: null, swAt: 0, hyst: 3, bounces: 4, bounceUs: 120, crashAt: -40 }, o);
  const st = { pos: c.pos0, steps: [], crash: false, c };
  const sp = m.pin(c.step);
  let swClosed = null;
  const setSw = (closed, now) => {
    if (closed === swClosed) return;
    swClosed = closed;
    const lv = closed ? 0 : 1, cyc = Math.round(c.bounceUs * m.fcpu / 1e6);
    if (now === null) { m.drive(c.sw, lv); return; }
    for (let i = 0; i < c.bounces; i++) { m.at(now + 2 * i * cyc + 1, x => x.drive(c.sw, lv)); m.at(now + (2 * i + 1) * cyc + 1, x => x.drive(c.sw, lv ^ 1)); }
    m.at(now + 2 * c.bounces * cyc + 1, x => x.drive(c.sw, lv));
  };
  const swEval = now => { if (!c.sw) return; if (st.pos <= c.swAt) setSw(true, now); else if (st.pos >= c.swAt + c.hyst) setSw(false, now); };
  swEval(null);
  m.gpio.onChange(ev => {
    if (ev.pin !== sp || ev.level !== 1) return;
    const d = m.level(c.dir) === 1 ? 1 : -1;
    st.pos += d; st.steps.push({ cycle: ev.cycle, pos: st.pos, d });
    if (st.pos < c.crashAt) st.crash = true;
    swEval(ev.cycle);
  });
  return st;
}

// Profilo trapezoidale di riferimento (formule usate anche negli esercizi PREDICT)
const trapezio = (n, v0, vmax, acc) => {
  const ramp = Math.floor((vmax * vmax - v0 * v0) / (2 * acc));
  return { ramp, triangolare: 2 * ramp >= n };
};

// ───────────────────────── a01 ─────────────────────────

ESE.layer({
  id: 'a01', domain: 6, title: 'Motori DC, ponte H, driver di potenza, PWM di velocità', en: 'DC motors, H-bridge, power drivers, PWM speed control',
  requires: ['p05', 'e05'],
  objectives: [
    'Spiegare il modello elettromeccanico del motore DC: forza controelettromotrice, coppia proporzionale alla corrente, velocità proporzionale alla tensione media.',
    'Pilotare un ponte H (IN1, IN2, EN) distinguendo marcia avanti, indietro, frenata (brake) e ruota libera (coast).',
    'Regolare la velocità con un PWM a 20 kHz su Timer1 e calcolare frequenza, duty e tensione media.',
    'Evitare la conduzione incrociata (shoot-through) con un tempo morto (dead time) quando si pilotano i quattro interruttori.',
    'Generare il segnale di comando di un servo RC: 50 Hz, impulsi da 1 a 2 ms, con Timer1 in fast PWM.',
  ],
  observe: {
    text: 'Il programma pilota un motore attraverso un ponte H: 300 ms avanti al 40 %, poi frenata, poi 300 ms indietro all\'80 %, poi ruota libera. Nell\'analizzatore logico guarda EN (D9): durante la marcia è un PWM a 20 kHz; in frenata è fisso a 1 con IN1 = IN2; in ruota libera è fisso a 0.',
    program: `#include <avr/io.h>
#include <util/delay.h>

// EN = D9 (OC1A), IN1 = D7 (PD7), IN2 = D8 (PB0)
static void pwm_on(void)  { TCCR1A |= (1 << COM1A1); }
static void pwm_off(void) { TCCR1A &= ~(1 << COM1A1); }

int main(void) {
    DDRB |= (1 << PB1) | (1 << PB0);
    DDRD |= (1 << PD7);
    ICR1 = 99;                                    // 16 MHz / 8 / 100 = 20 kHz
    TCCR1A = (1 << WGM11);                        // modo 14: fast PWM, TOP = ICR1
    TCCR1B = (1 << WGM13) | (1 << WGM12) | (1 << CS11);
    while (1) {
        PORTD |= (1 << PD7); PORTB &= ~(1 << PB0);   // avanti
        OCR1A = 39; pwm_on();                        // duty (39 + 1) / 100 = 40 %
        _delay_ms(300);
        pwm_off(); PORTB |= (1 << PB1);              // EN fisso a 1 ...
        PORTD &= ~(1 << PD7);                        // ... e IN1 = IN2 = 0: frenata
        _delay_ms(100);
        PORTB |= (1 << PB0);                         // indietro
        OCR1A = 79; pwm_on();
        _delay_ms(300);
        pwm_off(); PORTB &= ~((1 << PB1) | (1 << PB0));  // EN = 0: ruota libera
        _delay_ms(300);
    }
}`,
  },
  theory: `## Il motore DC in tre equazioni
Un motore DC a magneti permanenti (brushed DC motor) è un avvolgimento che ruota in un campo magnetico, con un commutatore a spazzole che inverte la corrente al momento giusto. Il suo comportamento si riassume così:

- **coppia** proporzionale alla corrente: \`T = Kt · I\`;
- **forza controelettromotrice** (back-EMF) proporzionale alla velocità: \`E = Ke · ω\`;
- **maglia elettrica**: \`V = R · I + L · dI/dt + E\`.

A regime (dI/dt = 0) e senza carico la corrente è piccola e quasi tutta la tensione è compensata dalla back-EMF: la velocità è circa proporzionale alla tensione. A rotore bloccato (ω = 0) non c'è back-EMF e la corrente vale \`V / R\`: è la **corrente di stallo** (stall current), spesso 5–10 volte quella nominale. Un driver va dimensionato per lo stallo, non per il funzionamento a vuoto.

## Il ponte H
Per far girare il motore nei due versi servono quattro interruttori disposti ad H:

- **avanti**: alto-sinistra e basso-destra chiusi, la corrente attraversa il motore da sinistra a destra;
- **indietro**: alto-destra e basso-sinistra chiusi;
- **frenata** (brake, «fast motor stop»): i due interruttori bassi (o i due alti) chiusi: il motore è in corto, la back-EMF fa scorrere una corrente che lo frena rapidamente;
- **ruota libera** (coast, «free running stop»): tutti aperti, il motore rallenta solo per attrito.

Chiudere insieme l'alto e il basso dello **stesso lato** mette l'alimentazione in corto attraverso due transistor: è la **conduzione incrociata** (shoot-through) e distrugge il ponte in microsecondi. Poiché un transistor impiega un tempo finito a spegnersi, fra lo spegnimento di uno e l'accensione dell'altro si lascia un **tempo morto** (dead time). I driver integrati lo inseriscono da soli; se piloti i quattro transistor dal microcontrollore, tocca al firmware.

## Driver integrati: IN1, IN2, EN
Un driver come l'L298 contiene due ponti H con la logica di protezione. Ogni ponte ha due ingressi di direzione e un ingresso di abilitazione. Dalla tabella di funzionamento del datasheet:

\`\`\`
EN  IN1 IN2   motore
 H   H   L    avanti
 H   L   H    indietro
 H   =   =    frenata rapida (IN1 = IN2)
 L   x   x    ruota libera
\`\`\`

L'L298 usa transistor bipolari con cadute di tensione significative; i driver più recenti (con MOSFET) hanno resistenze di conduzione molto più basse e scaldano meno. Le induttanze del motore rilasciano energia a ogni commutazione: servono i **diodi di ricircolo** (e05), esterni nell'L298, integrati in molti driver a MOSFET.

## Velocità con il PWM
Commutando EN con un PWM, il motore vede in media \`Vmedia = duty · Vs\`. L'induttanza dell'avvolgimento filtra la corrente: se il periodo PWM è molto più corto della costante di tempo elettrica L/R, la corrente ha un piccolo ripple e la coppia è quasi costante. Si sceglie di solito **20 kHz o più**, sopra la banda udibile: a 1–2 kHz il motore «fischia».

Con Timer1 in **fast PWM modo 14** (TOP = ICR1), prescaler 8 e \`ICR1 = 99\`:

\`\`\`
f = 16 MHz / (8 · (1 + 99)) = 20 kHz      duty = (OCR1A + 1) / 100
\`\`\`

Così \`OCR1A\` è quasi direttamente il duty in percento. Due trappole del datasheet: con \`OCR1A = 0\` in fast PWM non invertente esce comunque un impulso di un ciclo del timer a ogni periodo (per avere 0 vero si scollega l'uscita azzerando COM1A1 e si mette il pin a 0); con \`OCR1A = TOP\` l'uscita resta fissa a 1. I registri OCR1x in PWM sono **doppiamente bufferizzati**: il nuovo valore vale dal periodo successivo, senza impulsi spezzati.

## Il servo RC
Un servo da modellismo contiene motore, riduttore, potenziometro e un piccolo controllore di posizione. Si comanda con un impulso ripetuto ogni 20 ms (50 Hz): per convenzione 1 ms corrisponde a un estremo, 1,5 ms al centro, 2 ms all'altro estremo (l'escursione esatta dipende dal modello: leggi il suo foglio tecnico). Con Timer1, prescaler 8 (0,5 µs per conteggio), \`ICR1 = 39999\` dà 20 ms e \`OCR1A = 2·t_µs − 1\` la larghezza.

> Negli esercizi il motore è un **modello semplificato** del primo ordine, scritto in JavaScript e co-simulato con il firmware emulato: velocità a regime proporzionale al duty, costante di tempo meccanica di 40 ms, frenata e ruota libera con costanti di tempo diverse. Non modella corrente, coppia, ripple, saturazione magnetica, cadute del driver. Il firmware invece gira davvero, ciclo per ciclo, e i fronti dei pin sono quelli reali dell'emulatore.`,
  schematic: `
            +Vs (6–12 V, alimentazione separata)
              │
      ┌───────┴───────┐
     HA               HB        HA/HB: interruttori alti
      ├──── (M) ──────┤         LA/LB: interruttori bassi
     LA               LB        diodi di ricircolo su ogni interruttore
      └───────┬───────┘
             GND (comune con la scheda)

  Arduino           driver tipo L298 (un ponte)
   D9  (OC1A) ───── EN      PWM 20 kHz
   D7  (PD7)  ───── IN1
   D8  (PB0)  ───── IN2
   D2, D3     ───── encoder A, B (strato a02)`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «16-bit Timer/Counter1 with PWM», paragrafo «Fast PWM Mode» e tabella «Waveform Generation Mode Bit Description»', what: 'modo 14 con TOP = ICR1, formula della frequenza, casi OCR1A = BOTTOM e OCR1A = TOP, doppio buffer di OCR1x' },
    { doc: 'STMicroelectronics L298 datasheet', ref: 'prima pagina e figura con la tabella di controllo del motore («Bidirectional DC motor control»)', what: 'tensione e corrente massime, tabella EN/IN1/IN2: fast motor stop e free running motor stop' },
  ],
  terms: { 'ponte H': 'H-bridge', 'forza controelettromotrice': 'back-EMF', 'corrente di stallo': 'stall current', 'frenata': 'brake', 'ruota libera': 'coast', 'conduzione incrociata': 'shoot-through', 'tempo morto': 'dead time', 'diodo di ricircolo': 'flyback diode', 'duty cycle': 'duty cycle', 'servomotore': 'servo motor' },
  exercises: [
    {
      id: 'a01-predict', type: 'PREDICT', title: 'Frequenza, duty, tensione media',
      text: 'Il programma configura Timer1 per pilotare EN. Prevedi frequenza e duty del segnale su D9 e la tensione media che vede il motore con un\'alimentazione Vs = 12 V (trascura le cadute del driver).',
      program: `#include <avr/io.h>

int main(void) {
    DDRB |= (1 << PB1);
    ICR1 = 199;
    OCR1A = 49;
    TCCR1A = (1 << COM1A1) | (1 << WGM11);
    TCCR1B = (1 << WGM13) | (1 << WGM12) | (1 << CS11);
    while (1) { }
}`,
      ms: 4,
      ask: [
        { label: 'Frequenza su D9 (Hz)', value: (m, P) => P.signal(m, 'B1', 0.5, 4).freqHz, tol: 50 },
        { label: 'Duty cycle (%)', value: (m, P) => P.signal(m, 'B1', 0.5, 4).dutyPct, tol: 0.5 },
        { label: 'Tensione media sul motore con Vs = 12 V (V)', value: (m, P) => P.signal(m, 'B1', 0.5, 4).dutyPct * 12 / 100, tol: 0.1 },
      ],
      hints: ['Modo 14: TOP è ICR1, il prescaler è 8 (CS11).', 'f = 16 MHz / (8 · (1 + 199)); in fast PWM non invertente il pin resta alto per OCR1A + 1 conteggi su 200.', 'f = 10 kHz, duty = 50/200 = 25 %, Vmedia = 0,25 · 12 V = 3 V.'],
      explain: 'Raddoppiando ICR1 rispetto al banco (99 → 199) la frequenza si dimezza a 10 kHz e la risoluzione raddoppia: è sempre un compromesso fra frequenza e numero di livelli di duty, fissato dal clock del timer.',
    },
    {
      id: 'a01-fault', type: 'FAULT', title: 'Il ponte che va in corto quando cambia verso',
      text: 'Qui il ponte H è fatto di quattro MOSFET pilotati direttamente: HA = D4, LA = D5, HB = D6, LB = D7 (1 = interruttore chiuso). L\'ingresso D2 sceglie il verso: 0 → HA e LB chiusi, 1 → HB e LA chiusi. Il programma funziona «quasi»: a ogni cambio di verso, per pochi cicli, HB/LA si chiudono prima che HA/LB si siano aperti. Correggilo: prima apri tutto, poi aspetta un tempo morto di almeno 2 µs, poi chiudi la nuova coppia. Mai alto e basso dello stesso lato chiusi insieme, nemmeno per un ciclo. Il nuovo verso deve essere applicato entro 1 ms dal cambio dell\'ingresso.',
      starter: `#include <avr/io.h>
#include <stdint.h>

#define HA (1 << PD4)
#define LA (1 << PD5)
#define HB (1 << PD6)
#define LB (1 << PD7)

int main(void) {
    DDRD |= HA | LA | HB | LB;
    PORTD |= (1 << PD2);                  // pull-up sul selettore
    uint8_t prima = 2;
    while (1) {
        uint8_t verso = (PIND >> PD2) & 1;
        if (verso != prima) {
            if (verso) { PORTD |= HB | LA; PORTD &= ~(HA | LB); }
            else       { PORTD |= HA | LB; PORTD &= ~(HB | LA); }
            prima = verso;
        }
    }
}`,
      solution: `#include <avr/io.h>
#include <util/delay.h>
#include <stdint.h>

#define HA (1 << PD4)
#define LA (1 << PD5)
#define HB (1 << PD6)
#define LB (1 << PD7)

int main(void) {
    DDRD |= HA | LA | HB | LB;
    PORTD |= (1 << PD2);
    uint8_t prima = 2;
    while (1) {
        uint8_t verso = (PIND >> PD2) & 1;
        if (verso != prima) {
            PORTD &= ~(HA | LA | HB | LB);    // tutto aperto
            _delay_us(3);                      // tempo morto
            if (verso) PORTD |= HB | LA;
            else       PORTD |= HA | LB;
            prima = verso;
        }
    }
}`,
      scenarios: [[2, 7, 9.5, 15], [3, 4, 12, 13], [1.5, 6, 6.2, 11, 18]].map((cambi, k) => ({
        name: `Cambi di verso n. ${k + 1}`, ms: 20,
        setup: m => { m.drive('D2', 0); cambi.forEach((t, i) => m.atMs(t, x => x.drive('D2', (i + 1) & 1))); },
        check: (m, ref, P) => {
          const pins = ['D4', 'D5', 'D6', 'D7'], lv = { D4: 0, D5: 0, D6: 0, D7: 0 }, fall = { D4: -1e9, D5: -1e9, D6: -1e9, D7: -1e9 };
          const partner = { D4: 'D5', D5: 'D4', D6: 'D7', D7: 'D6' };
          let corto = null, morto = Infinity;
          const ev = m.gpio.trace.filter(e => pins.includes(e.pin));
          for (const e of ev) {
            const was = lv[e.pin]; lv[e.pin] = e.level === 1 ? 1 : 0;
            if (was && !lv[e.pin]) fall[e.pin] = e.cycle;
            if (!was && lv[e.pin]) morto = Math.min(morto, e.cycle - fall[partner[e.pin]]);
            if (corto === null && ((lv.D4 && lv.D5) || (lv.D6 && lv.D7))) corto = e.cycle;
          }
          const want = t => { let v = 0; cambi.forEach((c, i) => { if (t >= c) v = (i + 1) & 1; }); return v; };
          const stati = [...cambi.map((t, i) => Math.min(t + 1, i + 1 < cambi.length ? cambi[i + 1] - 0.05 : 20)), 19.9].map(t => {
            const s = pins.map(p => P.levelAt(m, p, t)).join(''), w = want(t) ? '0110' : '1001';
            return { t, ok: s === w, s, w };
          });
          const bad = stati.find(x => !x.ok);
          return [
            [corto === null, 'Mai alto e basso dello stesso lato chiusi insieme', corto === null ? 'nessuna conduzione incrociata' : `conduzione incrociata a ${P.fmt(corto / 16000, 4)} ms`],
            [morto >= 32, 'Tempo morto di almeno 2 µs (32 cicli) prima di chiudere un interruttore', morto === Infinity ? '—' : morto + ' cicli'],
            [!bad, 'Il verso richiesto è applicato entro 1 ms', bad ? `a ${bad.t} ms HA LA HB LB = ${bad.s}, atteso ${bad.w}` : 'sempre'],
          ];
        },
      })),
      hints: ['Guarda nell\'analizzatore logico D4 e D5 (o D6 e D7) al momento del cambio: si sovrappongono?', 'Ogni istruzione PORTD |= ... cambia i pin subito: l\'ordine delle due righe decide chi si chiude per primo. Apri tutto in una sola scrittura.', 'PORTD &= ~(HA | LA | HB | LB); _delay_us(3); poi PORTD |= della nuova coppia.'],
      explain: 'La sovrapposizione del codice iniziale dura due o tre istruzioni, cioè meno di 200 ns: abbastanza per bruciare un ponte vero. Nei driver integrati il tempo morto è garantito dall\'hardware; nei microcontrollori per motori (e negli STM32 con timer «advanced») è un registro del timer che lo inserisce fra le uscite complementari.',
    },
    {
      id: 'a01-servo', type: 'TIMING', title: 'Il segnale di un servo',
      text: 'Genera su D9 (OC1A) il comando di un servo: periodo 20 ms, impulso alto largo 1000 + sel·1000/7 µs (divisione intera), dove sel = PINC & 7 è letto continuamente da un selettore a 3 bit su A0–A2. Usa Timer1 in fast PWM modo 14, prescaler 8: nessun ritardo software per generare l\'impulso. Un cambio di sel deve valere dal periodo successivo.',
      starter: `#include <avr/io.h>
#include <stdint.h>

int main(void) {
    DDRB |= (1 << PB1);
    ICR1 = 19999;
    TCCR1A = (1 << COM1A1) | (1 << WGM11);
    TCCR1B = (1 << WGM13) | (1 << WGM12) | (1 << CS11);
    while (1) {
        uint8_t sel = PINC & 7;
        OCR1A = 1000 + sel * 142;
    }
}`,
      solution: `#include <avr/io.h>
#include <stdint.h>

int main(void) {
    DDRB |= (1 << PB1);
    ICR1 = 39999;                                  // 40000 · 0,5 µs = 20 ms
    TCCR1A = (1 << COM1A1) | (1 << WGM11);
    TCCR1B = (1 << WGM13) | (1 << WGM12) | (1 << CS11);
    while (1) {
        uint8_t sel = PINC & 7;
        uint16_t us = 1000 + (uint16_t)sel * 1000 / 7;
        OCR1A = 2 * us - 1;                        // conteggi da 0,5 µs
    }
}`,
      scenarios: [[0, 7, 3], [5, 1, 6], [2, 4, 7]].map((sels, k) => ({
        name: `Selettore ${sels.join(' → ')}`, ms: 3 * 60 + 5,
        setup: m => { const put = (x, v) => [0, 1, 2].forEach(b => x.drive('C' + b, (v >> b) & 1)); put(m, sels[0]); sels.forEach((v, i) => i && m.atMs(60 * i, x => put(x, v))); },
        check: (m, ref, P) => {
          const out = [];
          sels.forEach((v, i) => {
            const want = 1000 + Math.floor(v * 1000 / 7), from = 60 * i + 25, to = 60 * i + 60;
            const pl = P.pulses(m, 'B1', 1, from, to).map(p => p.ms * 1000);
            const worst = pl.length ? pl.reduce((a, b) => Math.abs(b - want) > Math.abs(a - want) ? b : a) : null;
            out.push([pl.length >= 1 && Math.abs(worst - want) <= 1, `sel = ${v}: impulso di ${want} µs ± 1`, worst === null ? 'nessun impulso' : P.fmt(worst, 1) + ' µs']);
          });
          const s = P.signal(m, 'B1', 5, 3 * 60 + 5);
          out.push([s.periodMs !== null && Math.abs(s.periodMs - 20) < 0.01, 'Periodo 20 ms', s.periodMs === null ? '—' : P.fmt(s.periodMs, 3) + ' ms']);
          return out;
        },
      })),
      hints: ['Con prescaler 8 un conteggio dura 0,5 µs: quanti conteggi fanno 20 ms? E 1 ms?', 'ICR1 = 40000 − 1. La larghezza in conteggi è 2·t_µs, e in fast PWM l\'uscita resta alta per OCR1A + 1 conteggi.', 'us = 1000 + sel * 1000 / 7 (attenzione: sel * 1000 sta in 16 bit); OCR1A = 2 * us − 1.'],
      explain: 'Il doppio buffer di OCR1A garantisce che un impulso non venga mai troncato a metà quando il firmware aggiorna la posizione: il nuovo valore entra in vigore al BOTTOM successivo. Un servo che riceve un impulso spezzato fa uno scatto.',
    },
    {
      id: 'a01-datasheet', type: 'DATASHEET', title: 'I limiti dell\'L298',
      text: 'Apri il datasheet dell\'L298 (STMicroelectronics) alla prima pagina. Riporta la tensione di alimentazione massima di funzionamento e la corrente continua totale dichiarata.',
      ask: [
        { label: 'Tensione di alimentazione di funzionamento fino a (V)', value: () => 46 },
        { label: 'Corrente continua totale fino a (A)', value: () => 4 },
      ],
      hints: ['I valori sono nell\'elenco delle caratteristiche in cima alla prima pagina.', 'Cerca «operating supply voltage up to» e «total DC current up to».'],
      explain: 'La corrente totale si divide fra i due ponti. Anche a corrente moderata un driver bipolare dissipa molto: senza dissipatore il limite pratico è più basso, e va verificato con la potenza dissipata, non solo con la corrente.',
    },
    {
      id: 'a01-final', type: 'WRITE', title: 'Driver di marcia con frenata e ruota libera', final: true,
      text: `Scrivi il firmware di comando di un motore con un driver tipo L298: EN = D9 (OC1A, PWM 20 kHz con Timer1 modo 14, prescaler 8, ICR1 = 99), IN1 = D7, IN2 = D8. Ingressi (tutti con pull-up interno, 0 = interruttore chiuso): D2 = MARCIA, D3 = INDIETRO, D4 = FRENO. Selettore di velocità a 3 bit su A0–A2: sel = PINC & 7.
- MARCIA chiuso: avanti (IN1 = 1, IN2 = 0) o, se INDIETRO è chiuso, indietro (IN1 = 0, IN2 = 1); duty = 30 + 10·sel %, cioè OCR1A = 29 + 10·sel.
- MARCIA aperto e FRENO chiuso: frenata, EN fisso a 1 e IN1 = IN2 = 0.
- MARCIA aperto e FRENO aperto: ruota libera, EN fisso a 0 (nessun impulso: scollega OC1A).
Gli ingressi vanno letti di continuo.`,
      starter: `#include <avr/io.h>
#include <stdint.h>

int main(void) {
    DDRB |= (1 << PB1) | (1 << PB0);
    DDRD |= (1 << PD7);
    PORTD |= (1 << PD2) | (1 << PD3) | (1 << PD4);
    ICR1 = 99;
    TCCR1A = (1 << COM1A1) | (1 << WGM11);
    TCCR1B = (1 << WGM13) | (1 << WGM12) | (1 << CS11);
    while (1) {
        uint8_t sel = PINC & 7;
        if (!(PIND & (1 << PD2))) {
            PORTD |= (1 << PD7); PORTB &= ~(1 << PB0);
            OCR1A = 29 + 10 * sel;
        } else {
            OCR1A = 0;                // «fermo»? Guarda EN nell'analizzatore logico
        }
    }
}`,
      solution: `#include <avr/io.h>
#include <stdint.h>

static void dir(uint8_t in1, uint8_t in2) {
    if (in1) PORTD |= (1 << PD7); else PORTD &= ~(1 << PD7);
    if (in2) PORTB |= (1 << PB0); else PORTB &= ~(1 << PB0);
}

int main(void) {
    DDRB |= (1 << PB1) | (1 << PB0);
    DDRD |= (1 << PD7);
    PORTD |= (1 << PD2) | (1 << PD3) | (1 << PD4);
    ICR1 = 99;
    TCCR1A = (1 << WGM11);
    TCCR1B = (1 << WGM13) | (1 << WGM12) | (1 << CS11);
    while (1) {
        uint8_t in = PIND, sel = PINC & 7;
        if (!(in & (1 << PD2))) {
            if (in & (1 << PD3)) dir(1, 0); else dir(0, 1);
            OCR1A = 29 + 10 * sel;
            TCCR1A |= (1 << COM1A1);
        } else if (!(in & (1 << PD4))) {
            TCCR1A &= ~(1 << COM1A1);
            PORTB |= (1 << PB1);          // EN fisso a 1
            dir(0, 0);                    // frenata
        } else {
            TCCR1A &= ~(1 << COM1A1);
            PORTB &= ~(1 << PB1);         // EN fisso a 0: ruota libera
        }
    }
}`,
      scenarios: [
        { name: 'Avanti, cambio di velocità, frenata', ev: [[0, 'C', 2], [5, 'D2', 0], [60, 'C', 7], [120, 'D4', 0], [121, 'D2', 1]], ms: 170 },
        { name: 'Indietro, poi ruota libera', ev: [[0, 'C', 3], [0, 'D3', 0], [5, 'D2', 0], [90, 'D2', 1]], ms: 160 },
        { name: 'Avanti, indietro, frenata, ripartenza', ev: [[0, 'C', 5], [5, 'D2', 0], [50, 'D3', 0], [100, 'D4', 0], [100, 'D2', 1], [130, 'C', 0], [130, 'D2', 0]], ms: 180 },
      ].map(sc => ({
        name: sc.name, ms: sc.ms,
        setup: m => {
          m.plant = dcMotor(m, { enc: false });
          for (const [t, p, v] of sc.ev) {
            const f = x => { if (p === 'C') [0, 1, 2].forEach(b => x.drive('C' + b, (v >> b) & 1)); else x.drive(p, v); };
            if (t === 0) f(m); else m.atMs(t, f);
          }
          for (const p of ['D2', 'D3', 'D4']) if (!sc.ev.some(e => e[0] === 0 && e[1] === p)) m.drive(p, 1);
        },
        check: (m, ref, P) => {
          const times = []; for (let t = 3; t < sc.ms; t += 7) times.push(t);
          const bad = times.map(t => ({ t, got: bridgeState(m, P, t), want: bridgeState(ref, P, t) })).find(x => x.got !== x.want);
          const w = m.plant.w, wr = ref.plant.w;
          return [
            [!bad, 'Stato del ponte (IN1, IN2, EN) corretto durante tutta la prova', bad ? `a ${bad.t} ms ${bad.got}, atteso ${bad.want}` : 'corretto'],
            [Math.abs(w - wr) <= Math.max(150, Math.abs(wr) * 0.03), 'Velocità finale del motore come quella di riferimento', `${Math.round(w)} conteggi/s (riferimento ${Math.round(wr)})`],
          ];
        },
      })),
      hints: ['Scrivi una piccola funzione per IN1/IN2 e tratta i tre casi con if / else if / else, rileggendo gli ingressi a ogni giro.', 'Per la frenata e la ruota libera EN non deve essere un PWM: azzera COM1A1 in TCCR1A e decidi tu il livello di PB1 con PORTB. In marcia rimetti COM1A1.', 'Frenata: COM1A1 = 0, PORTB |= (1 << PB1), IN1 = IN2 = 0. Ruota libera: COM1A1 = 0, PORTB &= ~(1 << PB1). Marcia: OCR1A = 29 + 10·sel e COM1A1 = 1.'],
      explain: 'Con OCR1A = 0 il codice iniziale lascia un impulso di 0,5 µs ogni 50 µs: il motore non è in ruota libera vera ma riceve l\'1 % di duty, e con IN1 ≠ IN2 continua a essere spinto. Scollegare l\'uscita del timer e fissare il pin è il modo corretto di avere uno 0 assoluto.',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'driver-motore', 'motore-dc', 'alimentatore', 'breadboard'],
    safety: ['Il motore si alimenta SEMPRE dal driver e da un\'alimentazione separata (pila o alimentatore a bassa tensione, 6–12 V), mai da un pin dell\'Arduino né dai suoi 5 V.', 'Masse in comune fra Arduino, driver e alimentazione del motore.', 'Diodi di ricircolo presenti (integrati nel modulo driver o esterni).', 'Albero libero e niente dita vicino a parti in rotazione; fissa il motore al banco.'],
    steps: ['Collega EN, IN1, IN2 del modulo driver a D9, D7, D8 e il motore alle uscite del ponte.', 'Carica la soluzione della sfida finale e prova marcia, indietro, frenata e ruota libera con dei cavetti verso GND sugli ingressi.', 'Con il motore in marcia al 50 %, misura con il multimetro (in DC) la tensione media ai capi del motore.', 'Confronta il tempo di arresto con frenata e con ruota libera (cronometro o video al rallentatore).'],
    measure: [{ key: 'vs', label: 'Tensione di alimentazione del driver', unit: 'V' }, { key: 'vm', label: 'Tensione media sul motore al 50 %', unit: 'V' }],
    compare: m => [`Atteso circa ${(m.vs * 0.5).toFixed(2)} V senza cadute; misurato ${m.vm} V. La differenza (${(m.vs * 0.5 - m.vm).toFixed(2)} V) è dovuta soprattutto alle cadute di tensione dei transistor del driver.`],
  },
  next: 'a02 aggiunge l\'encoder per misurare posizione e velocità; a03 chiude l\'anello con un PID che sceglie il duty da solo; a04 passa ai motori passo-passo.',
});

// ───────────────────────── a02 ─────────────────────────

// Decodificatore x4 di riferimento (INT0 su A = D2, INT1 su B = D3), riusato in a02 e a03
const QDEC_C = `volatile int16_t pos;                   // posizione in conteggi (x4)
volatile uint8_t prev;
static const int8_t QDEC[16] = { 0, 1, -1, 0, -1, 0, 0, 1, 1, 0, 0, -1, 0, -1, 1, 0 };

static void decode(void) {
    uint8_t s = (PIND >> PD2) & 3;          // bit 0 = A (PD2), bit 1 = B (PD3)
    pos += QDEC[(prev << 2) | s];
    prev = s;
}
ISR(INT0_vect) { decode(); }
ISR(INT1_vect) { decode(); }

static void encoder_init(void) {
    EICRA = (1 << ISC00) | (1 << ISC10);    // INT0 e INT1 su qualunque cambiamento
    EIMSK = (1 << INT0) | (1 << INT1);
    prev = (PIND >> PD2) & 3;
}`;
// Decodifica x4 in JavaScript (per calcolare le risposte attese)
const qdecJs = seq => {
  const T = [0, 1, -1, 0, -1, 0, 0, 1, 1, 0, 0, -1, 0, -1, 1, 0];
  let prev = null, n = 0, err = 0;
  for (const ab of seq) { const s = (+ab[0]) | (+ab[1] << 1); if (prev !== null) { if (prev !== s && T[prev * 4 + s] === 0) err++; n += T[prev * 4 + s]; } prev = s; }
  return { n, err };
};
const QSEQ = ['00', '10', '11', '01', '00', '01', '11', '10', '11', '01', '00', '11'];

// Controllo comune: la posizione del firmware coincide con quella del modello a fine prova e nei punti intermedi
const posChecks = (m, P, nome = 'pos') => {
  const got = P.variable(m, nome), want = m.plant.count;
  const mid = (m.samples || []).find(s => Math.abs(s.fw - s.plant) > 1);
  return [
    [got !== undefined, `La variabile globale «${nome}» esiste`, got === undefined ? 'non trovata' : 'presente'],
    [got === want, 'Posizione finale uguale a quella dell\'albero', `${got} (albero: ${want})`],
    [!mid, 'Posizione corretta anche durante il movimento (± 1 conteggio)', mid ? `a ${mid.ms} ms ${mid.fw}, albero ${mid.plant}` : 'sempre'],
  ];
};
const sampleAt = (m, times, nome = 'pos') => { m.samples = []; for (const t of times) m.atMs(t, x => x.samples.push({ ms: t, fw: ESE.probe.variable(x, nome), plant: x.plant.count })); };

ESE.layer({
  id: 'a02', domain: 6, title: 'Encoder incrementali e misura di velocità e posizione', en: 'Incremental encoders, speed and position measurement',
  requires: ['a01', 's03'],
  objectives: [
    'Spiegare il funzionamento di un encoder incrementale in quadratura: canali A e B sfasati di 90°, indice Z, risoluzione x1, x2, x4.',
    'Scrivere un decodificatore x4 a tabella con gli interrupt INT0/INT1 (o PCINT) che conta anche il verso.',
    'Misurare la velocità contando gli impulsi in una finestra di tempo fissa e convertirla in giri al minuto.',
    'Calcolare la frequenza massima dei fronti e capire perché un decodificatore a polling perde conteggi ad alta velocità.',
  ],
  observe: {
    text: 'L\'albero dell\'encoder viene fatto girare avanti e poi indietro. Nell\'analizzatore logico confronta D2 (A) e D3 (B): quando l\'albero avanza A anticipa B di un quarto di periodo, quando torna indietro è B ad anticipare A. Nella vista «Variabili» pos sale e poi scende: ogni fronte, di A o di B, vale un conteggio.',
    program: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

${QDEC_C}

int main(void) {
    encoder_init();
    sei();
    while (1) { }
}`,
  },
  theory: `## Che cos'è un encoder incrementale
Un encoder incrementale (incremental encoder) trasforma la rotazione in impulsi. Un disco con N finestre (le **linee** o impulsi per giro, PPR) passa davanti a due rilevatori, ottici o magnetici, sfasati di un quarto di finestra: i canali **A** e **B** sono due onde quadre in **quadratura**, sfasate di 90° elettrici. Molti encoder hanno anche un canale **Z** (indice), un impulso per giro, usato per l'azzeramento.

L'encoder non sa dov'è: dice solo di quanto si è mosso. La posizione assoluta si ottiene contando a partire da un punto noto (homing, a04). Un encoder **assoluto** invece fornisce la posizione con un codice (spesso Gray o una seriale come SSI o BiSS), anche dopo un'accensione.

## Verso e risoluzione
Le quattro combinazioni di (A, B) si susseguono in un ordine che dipende dal verso:

\`\`\`
avanti:   AB = 00 → 10 → 11 → 01 → 00 ...   (A anticipa B)
indietro: AB = 00 → 01 → 11 → 10 → 00 ...   (B anticipa A)
\`\`\`

- **x1**: si conta un fronte di A per periodo (N conteggi per giro);
- **x2**: entrambi i fronti di A (2N);
- **x4**: tutti i fronti di A e di B (4N). Con un encoder da 500 linee si hanno 2000 conteggi per giro, 0,18° ciascuno.

Fra due stati consecutivi cambia **un solo bit**. Se cambiano entrambi, si è perso almeno un fronte: è una **transizione illegale**, e il verso non si può più dedurre.

## Decodifica a tabella
Il modo più robusto è una tabella indicizzata da (stato precedente, stato attuale), 4 bit in tutto: +1, −1 oppure 0 (nessun movimento o transizione illegale). La routine è identica per i fronti di A e di B:

\`\`\`
s = (PIND >> PD2) & 3;       // bit0 = A, bit1 = B
pos += QDEC[(prev << 2) | s];
prev = s;
\`\`\`

Sull'ATmega328P A e B vanno su **INT0 e INT1** (D2 e D3) configurati con ISC = 01, «qualunque cambiamento logico» (capitolo «External Interrupts»). In alternativa si usano i **pin change interrupt** (PCINT): un solo vettore per porta, e la routine rilegge i pin per capire cosa è cambiato. Molti microcontrollori per motori hanno un decodificatore in hardware: i timer degli STM32, ad esempio, hanno un «encoder interface mode» che conta in x4 senza alcun interrupt.

## Quanti fronti al secondo
La frequenza dei fronti in x4 è \`4 · N · giri/s\`. Un encoder da 500 linee a 3000 giri/min dà 100 000 fronti al secondo: uno ogni 10 µs, cioè 160 cicli di CPU a 16 MHz. Ogni ISR costa l'ingresso (almeno 4 cicli più il salto), il salvataggio dei registri, il corpo, l'uscita: il bilancio del tempo di CPU va fatto **prima** di scegliere l'encoder. Un decodificatore a **polling** nel ciclo principale vede solo i livelli presenti quando li legge: se fra due letture cambiano A e B, il conteggio è perso.

## Misurare la velocità
- **Metodo della finestra** (M): si conta quanti conteggi arrivano in un intervallo fisso Tw. \`v = Δpos / Tw\`. Semplice e preciso ad alta velocità; a bassa velocità la risoluzione è ±1 conteggio per finestra.
- **Metodo del periodo** (T): si misura il tempo fra due fronti con un timer (input capture). Preciso a bassa velocità, rumoroso ad alta.

Con la finestra: in giri al minuto \`rpm = Δpos · 60 / (4N · Tw)\`. Con N = 100 linee e Tw = 10 ms, \`rpm = Δpos · 15\`. La differenza \`pos − pos_prec\` fra interi a 16 bit con segno resta corretta anche quando pos «gira» oltre 32767, purché fra due letture si muova meno di 32768 conteggi.

## Segnali industriali
Gli encoder industriali escono spesso in **differenziale RS-422** (line driver, A/A̅, B/B̅) per resistere ai disturbi su cavi lunghi, oppure in **HTL** a 10–30 V. Né l'uno né l'altro va mai collegato direttamente a un pin del microcontrollore: servono un ricevitore differenziale o un adattatore di livello con protezione (s04).

> Negli esercizi l'albero è **trascinato da un modello**: i fronti di A e B sono generati in JavaScript negli istanti esatti in cui l'albero attraversa ogni conteggio, senza rumore né rimbalzi. Un encoder vero ha anche errori di fase fra A e B e, se meccanico, rimbalzi; quelli ottici e magnetici non rimbalzano ma soffrono i disturbi sul cavo.`,
  schematic: `
   encoder (5 V, uscite push-pull o open collector + pull-up)
     A ───────────────── D2 (PD2, INT0)
     B ───────────────── D3 (PD3, INT1)
     Z ───────────────── D4 (facoltativo, indice)
     +5V, GND ────────── 5V, GND

        ┌──┐  ┌──┐  ┌──┐
   A  ──┘  └──┘  └──┘  └──     avanti: A anticipa B di 90°
          ┌──┐  ┌──┐  ┌──┐
   B  ────┘  └──┘  └──┘  └──
      stato: 00 10 11 01 00 ...`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «External Interrupts», registri EICRA ed EIMSK, tabella «Interrupt 0 Sense Control»', what: 'ISCx1:ISCx0 = 01: interrupt su qualunque cambiamento logico di INT0/INT1' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «External Interrupts», registri PCICR e PCMSK0..2', what: 'pin change interrupt: un vettore per porta, va riletto il pin per sapere cosa è cambiato' },
  ],
  terms: { 'encoder incrementale': 'incremental encoder', 'quadratura': 'quadrature', 'impulsi per giro': 'pulses per revolution (PPR)', 'indice': 'index (Z)', 'transizione illegale': 'illegal transition', 'finestra di misura': 'gate time', 'giri al minuto': 'revolutions per minute (rpm)', 'ricevitore differenziale': 'line receiver' },
  exercises: [
    {
      id: 'a02-predict', type: 'PREDICT', title: 'Contare in quadratura',
      text: `Un decodificatore x4 parte da 0 e vede questa sequenza di stati AB: ${QSEQ.join(' → ')}. Ogni passo «avanti» (00→10→11→01→00) vale +1, ogni passo indietro −1, una transizione in cui cambiano entrambi i bit vale 0 ed è un errore. Poi rispondi a due domande sulla velocità con un encoder da 500 linee decodificato in x4.`,
      ask: [
        { label: 'Conteggio finale', value: () => qdecJs(QSEQ).n },
        { label: 'Numero di transizioni illegali', value: () => qdecJs(QSEQ).err },
        { label: 'Velocità se arrivano 150 conteggi in 5 ms (giri/min)', value: () => 150 / (4 * 500) / 0.005 * 60, tol: 1 },
        { label: 'Intervallo fra due fronti a 3000 giri/min (µs)', value: () => 1e6 / (3000 / 60 * 4 * 500), tol: 0.2 },
      ],
      hints: ['Scrivi accanto a ogni transizione +1, −1 o «errore». Le prime quattro sono un giro elettrico completo in avanti.', '00 → 01 è un passo indietro; 01 → 00 → 11: l\'ultimo passo cambia due bit. Per la velocità: 500 linee x4 = 2000 conteggi per giro.', 'rpm = 150 / 2000 / 0,005 s · 60 = 900. A 3000 giri/min: 50 giri/s · 2000 = 100 000 fronti/s, cioè 10 µs fra un fronte e l\'altro.'],
      explain: 'Dieci microsecondi sono 160 cicli: un\'ISR scritta in C con il salvataggio dei registri ne consuma facilmente 60–80. A velocità ancora più alte serve un decodificatore hardware o un encoder con meno linee.',
    },
    {
      id: 'a02-write', type: 'WRITE', title: 'Decodificatore x4 con INT0 e INT1',
      text: 'L\'encoder ha A su D2 (INT0) e B su D3 (INT1). Il codice iniziale conta solo i fronti di salita di A (x1). Trasformalo in un decodificatore x4 che conta tutti i fronti di A e di B, con il segno giusto, nella variabile globale int16_t pos (non rinominarla). L\'albero gira avanti, indietro e avanti-indietro velocemente.',
      starter: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

volatile int16_t pos;

ISR(INT0_vect) {                      // fronte di salita di A
    if (PIND & (1 << PD3)) pos--;     // B alto: indietro
    else pos++;                       // B basso: avanti
}

int main(void) {
    EICRA = (1 << ISC01) | (1 << ISC00);
    EIMSK = (1 << INT0);
    sei();
    while (1) { }
}`,
      solution: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

${QDEC_C}

int main(void) {
    encoder_init();
    sei();
    while (1) { }
}`,
      scenarios: [
        { name: 'Avanti a 6000 conteggi/s', ms: 100, speed: t => t < 0.08 ? 6000 : 0 },
        { name: 'Indietro con rampa fino a 9000 conteggi/s', ms: 100, speed: t => t < 0.09 ? -9000 * Math.min(1, t / 0.04) : 0 },
        { name: 'Oscillazione rapida avanti-indietro', ms: 100, speed: t => t < 0.09 ? 7000 * Math.sin(2 * Math.PI * t / 0.03) + 800 : 0 },
      ].map(sc => ({
        name: sc.name, ms: sc.ms,
        setup: m => { m.plant = dcMotor(m, { speed: sc.speed, dtMs: 0.1 }); sampleAt(m, [20.05, 45.05, 70.05]); },
        check: (m, ref, P) => posChecks(m, P),
      })),
      hints: ['Ogni fronte di A e ogni fronte di B è un conteggio: ti servono entrambi gli interrupt, su qualunque cambiamento (ISCx1:ISCx0 = 01).', 'Ricorda lo stato precedente (A, B) e confrontalo con quello attuale: una tabella di 16 elementi indicizzata da (prev << 2) | s dà +1, −1 o 0.', 'Tabella con s = A | (B << 1): { 0, 1, −1, 0, −1, 0, 0, 1, 1, 0, 0, −1, 0, −1, 1, 0 }; la stessa funzione decode() va chiamata da ISR(INT0_vect) e ISR(INT1_vect); inizializza prev leggendo i pin.'],
      explain: 'La decodifica a tabella è simmetrica: non importa quale canale abbia generato l\'interrupt, conta solo il passaggio da uno stato all\'altro. È anche autocorrettiva per i «tremolii» su un fronte (l\'albero fermo esattamente su una transizione): +1 e −1 si compensano.',
    },
    {
      id: 'a02-fault', type: 'FAULT', title: 'Conteggi persi ad alta velocità',
      text: 'Questo decodificatore è a polling: legge A e B nel ciclo principale, che però ha anche altro lavoro da fare (simulato da _delay_us(300), che deve restare). A bassa velocità funziona; a 8000 conteggi/s perde conteggi. Rendilo affidabile senza togliere il lavoro del ciclo principale: la posizione deve restare in pos.',
      starter: `#include <avr/io.h>
#include <util/delay.h>
#include <stdint.h>

volatile int16_t pos;
static const int8_t QDEC[16] = { 0, 1, -1, 0, -1, 0, 0, 1, 1, 0, 0, -1, 0, -1, 1, 0 };

int main(void) {
    uint8_t prev = (PIND >> PD2) & 3;
    while (1) {
        uint8_t s = (PIND >> PD2) & 3;
        pos += QDEC[(prev << 2) | s];
        prev = s;
        _delay_us(300);                   // altro lavoro del ciclo principale
    }
}`,
      solution: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <util/delay.h>
#include <stdint.h>

${QDEC_C}

int main(void) {
    encoder_init();
    sei();
    while (1) {
        _delay_us(300);                   // altro lavoro del ciclo principale
    }
}`,
      require: [[/_delay_us\s*\(\s*300\s*\)/, 'Il lavoro del ciclo principale (_delay_us(300)) deve restare.']],
      scenarios: [
        { name: 'Lento: 1500 conteggi/s', ms: 120, speed: t => t < 0.1 ? 1500 : 0 },
        { name: 'Veloce: 8000 conteggi/s', ms: 120, speed: t => t < 0.1 ? 8000 : 0 },
        { name: 'Veloce all\'indietro: −12000 conteggi/s', ms: 120, speed: t => t < 0.1 ? -12000 : 0 },
      ].map(sc => ({
        name: sc.name, ms: sc.ms,
        setup: m => { m.plant = dcMotor(m, { speed: sc.speed, dtMs: 0.1 }); sampleAt(m, [50.02]); },
        check: (m, ref, P) => posChecks(m, P),
      })),
      hints: ['A 8000 conteggi/s fra due fronti passano 125 µs: quanti ne possono capitare durante un _delay_us(300)?', 'Il polling vede solo lo stato al momento della lettura. Un interrupt su ogni cambiamento di A e di B invece reagisce entro pochi microsecondi, qualunque cosa stia facendo il ciclo principale.', 'Sposta la decodifica in una funzione chiamata da ISR(INT0_vect) e ISR(INT1_vect), con EICRA = (1 << ISC00) | (1 << ISC10), EIMSK = (1 << INT0) | (1 << INT1) e sei().'],
      explain: 'Con il polling il tempo massimo fra due letture deve essere minore del tempo minimo fra due fronti: è un vincolo su tutto il programma, che si rompe appena qualcuno aggiunge lavoro al ciclo. Con gli interrupt il vincolo diventa locale: la durata delle ISR e delle sezioni con interrupt disabilitati (r01, r03).',
    },
    {
      id: 'a02-final', type: 'WRITE', title: 'Velocità in conteggi per finestra e giri al minuto', final: true,
      text: 'Al decodificatore x4 (già scritto) aggiungi la misura di velocità con il metodo della finestra. Timer2 in CTC genera un interrupt ogni 1 ms; ogni 10 ms calcola vel = conteggi negli ultimi 10 ms (int16_t, con segno) e rpm = giri al minuto per un encoder da 100 linee (x4 = 400 conteggi/giro). Le variabili globali si chiamano pos, vel e rpm. L\'albero gira a 4000, poi −11000, poi 15000 conteggi/s.',
      starter: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

${QDEC_C}

volatile int16_t vel;
volatile int16_t rpm;
volatile int16_t ultimo;

ISR(TIMER2_COMPA_vect) {              // ogni 1 ms
    vel = pos - ultimo;
    ultimo = pos;
}

int main(void) {
    encoder_init();
    OCR2A = 249;                       // 16 MHz / 64 / 250 = 1 kHz
    TCCR2A = (1 << WGM21);
    TCCR2B = (1 << CS22);              // prescaler 64
    TIMSK2 = (1 << OCIE2A);
    sei();
    while (1) { }
}`,
      solution: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

${QDEC_C}

volatile int16_t vel;
volatile int16_t rpm;
volatile int16_t ultimo;
volatile uint8_t ms;

ISR(TIMER2_COMPA_vect) {              // ogni 1 ms
    if (++ms >= 10) {
        ms = 0;
        int16_t p = pos;              // dentro un'ISR gli altri interrupt sono sospesi: lettura sicura
        vel = p - ultimo;
        ultimo = p;
        rpm = vel * 15;               // vel · 60 / (400 · 0,01 s)
    }
}

int main(void) {
    encoder_init();
    OCR2A = 249;
    TCCR2A = (1 << WGM21);
    TCCR2B = (1 << CS22);
    TIMSK2 = (1 << OCIE2A);
    sei();
    while (1) { }
}`,
      scenarios: [
        { name: 'Tre velocità in sequenza', segs: [[0, 60, 4000], [60, 120, -11000], [120, 180, 15000]] },
        { name: 'Altre tre velocità', segs: [[0, 60, -2500], [60, 120, 9000], [120, 180, -6000]] },
      ].map(sc => ({
        name: sc.name, ms: 185,
        setup: m => {
          m.plant = dcMotor(m, { speed: t => { const s = sc.segs.find(g => t * 1000 >= g[0] && t * 1000 < g[1]); return s ? s[2] : 0; }, dtMs: 0.1 });
          m.vs = []; for (const [a, , v] of sc.segs) for (const d of [45, 51, 57]) m.atMs(a + d, x => x.vs.push({ ms: a + d, v, vel: ESE.probe.variable(x, 'vel'), rpm: ESE.probe.variable(x, 'rpm') }));
          sampleAt(m, [59.5, 119.5]);
        },
        check: (m, ref, P) => {
          const bv = m.vs.find(s => s.vel === undefined || Math.abs(s.vel - s.v / 100) > 1);
          const br = m.vs.find(s => s.rpm === undefined || Math.abs(s.rpm - s.vel * 15) > 0 || Math.abs(s.rpm - s.v / 100 * 15) > 15);
          return [...posChecks(m, P),
            [!bv, 'vel = conteggi in 10 ms (± 1)', bv ? `a ${bv.ms} ms vel = ${bv.vel}, atteso ${bv.v / 100}` : 'corretta in tutti i campioni'],
            [!br, 'rpm coerente con vel (400 conteggi/giro, finestra 10 ms)', br ? `a ${br.ms} ms rpm = ${br.rpm}, atteso ${br.v / 100 * 15}` : 'corretto in tutti i campioni']];
        },
      })),
      hints: ['L\'interrupt arriva ogni millisecondo, ma la finestra è di 10 ms: ti serve un contatore di millisecondi.', 'Ogni 10 interrupt: vel = pos − ultimo; ultimo = pos. Poi la conversione: 1 conteggio in 10 ms = 100 conteggi/s = 100 · 60 / 400 giri/min.', 'if (++ms >= 10) { ms = 0; int16_t p = pos; vel = p − ultimo; ultimo = p; rpm = vel * 15; }'],
      explain: 'La risoluzione della misura è 1 conteggio per finestra, cioè 15 giri/min: allungando la finestra migliora la risoluzione ma peggiora il ritardo, che pesa nel controllo ad anello chiuso (a03). Dentro l\'ISR del timer leggere pos a 16 bit è sicuro perché sull\'AVR un\'ISR non viene interrotta; nel ciclo principale no (r03).',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'encoder', 'breadboard'],
    safety: ['Encoder a 5 V con uscite compatibili TTL; un encoder industriale a 24 V (HTL) o differenziale richiede un ricevitore o un adattatore di livello, mai collegato diretto ai pin.', 'Encoder meccanici da pannello: aggiungi pull-up (anche interni) e ricorda che rimbalzano (s03).'],
    steps: ['Collega A a D2, B a D3, comune a GND; attiva i pull-up interni se le uscite sono open collector o a contatto.', 'Carica la soluzione di a02-write con un\'uscita su un LED o con il debugger per vedere pos.', 'Fai un giro completo lento della manopola e annota il conteggio.', 'Ruota velocemente e torna esattamente al punto di partenza: il conteggio torna a zero?'],
    measure: [{ key: 'giro', label: 'Conteggi in un giro', unit: 'conteggi' }, { key: 'ppr', label: 'Impulsi per giro dichiarati', unit: 'PPR' }],
    compare: m => [`In x4 ti aspetti ${m.ppr * 4} conteggi per giro; hai misurato ${m.giro}. Con un encoder meccanico, conteggi in più indicano rimbalzi, in meno fronti persi.`],
  },
  next: 'a03 usa vel come misura per un regolatore PI/PID a interi che chiude l\'anello di velocità; r03 spiega perché leggere pos dal ciclo principale richiede una sezione critica.',
});

// ───────────────────────── a03 ─────────────────────────

// Scheletro comune del banco di velocità: encoder, PWM su EN (D9), verso avanti fisso, setpoint dal selettore A0–A2
const PID_HEAD = `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

${QDEC_C}

volatile int16_t sp;                    // setpoint: conteggi in 10 ms
volatile int16_t vel;                   // misura: conteggi negli ultimi 10 ms
volatile int16_t ultimo;
volatile uint8_t ms;`;
const PID_MAIN = `int main(void) {
    encoder_init();
    DDRB |= (1 << PB1) | (1 << PB0);
    DDRD |= (1 << PD7);
    PORTD |= (1 << PD7);                // IN1 = 1, IN2 = 0: avanti
    ICR1 = 99;                          // PWM 20 kHz, OCR1A = duty in %
    TCCR1A = (1 << COM1A1) | (1 << WGM11);
    TCCR1B = (1 << WGM13) | (1 << WGM12) | (1 << CS11);
    OCR2A = 249;                        // Timer2: interrupt ogni 1 ms
    TCCR2A = (1 << WGM21);
    TCCR2B = (1 << CS22);
    TIMSK2 = (1 << OCIE2A);
    sei();
    while (1) {
        sp = 20 + 20 * (PINC & 7);      // selettore a 3 bit: 20 ... 160
    }
}`;
const pidIsr = body => `ISR(TIMER2_COMPA_vect) {
    if (++ms < 10) return;
    ms = 0;
    int16_t p = pos;
    vel = p - ultimo;
    ultimo = p;
${body}
}`;
const PI_OK = `    int16_t e = sp - vel;
    int16_t u = (10 * e + 3 * integ) / 16;
    // anti-windup per integrazione condizionata: con l'uscita satura si integra
    // solo l'errore che aiuta a uscire dalla saturazione
    if (u > 99) { u = 99; if (e < 0) integ += e; }
    else if (u < 0) { u = 0; if (e > 0) integ += e; }
    else integ += e;
    OCR1A = u;`;
const putSel = (x, v) => [0, 1, 2].forEach(b => x.drive('C' + b, (v >> b) & 1));
const selOf = sp => (sp - 20) / 20;
// Prestazioni di un anello: per ogni tratto [t0, t1, sp] sovraelongazione (% del gradino), tempo di assestamento, errore a regime
function loopMetrics(st, segs) {
  const y = ms => { let w = 0; for (const h of st.hist) { if (h.ms > ms) break; w = h.w; } return w / 100; };
  let prevSp = 0;
  return segs.map(([t0, t1, sp, tipo]) => {
    const band = Math.max(3, 0.05 * sp), from = tipo === 'carico' ? sp : prevSp, step = Math.abs(sp - from) || sp;
    let os = 0, settle = 0, sum = 0, n = 0;
    for (let t = t0 + 1; t <= t1; t++) {
      const v = y(t);
      if (tipo !== 'carico') os = Math.max(os, sp >= from ? v - sp : sp - v);
      if (Math.abs(v - sp) > band) settle = t - t0;
      if (t > t1 - 50) { sum += v; n++; }
    }
    prevSp = sp;
    return { t0, sp, tipo, osPct: 100 * os / step, settle, sse: sum / n - sp };
  });
}
const metricChecks = (st, segs, lim) => {
  const out = [];
  for (const r of loopMetrics(st, segs)) {
    const nome = r.tipo === 'carico' ? `carico a ${r.t0} ms` : `setpoint ${r.sp} a ${r.t0} ms`;
    const lt = r.tipo === 'carico' ? lim.recover : lim.settle;
    if (r.tipo !== 'carico') out.push([r.osPct <= lim.os, `${nome}: sovraelongazione ≤ ${lim.os} %`, P0(r.osPct, 1) + ' %']);
    out.push([r.settle <= lt, `${nome}: entro la banda ±5 % in ${lt} ms`, r.settle + ' ms']);
    out.push([Math.abs(r.sse) <= lim.sse, `${nome}: errore a regime ≤ ${String(lim.sse).replace(".", ",")} conteggi/10 ms`, P0(r.sse, 2)]);
  }
  return out;
};
const P0 = (v, d) => ESE.probe.fmt(v, d);
// Scenario di anello chiuso: tratti di setpoint, carico facoltativo, rotore bloccato facoltativo
const loopScenario = (name, segs, opts = {}) => ({
  name, segs, ms: segs[segs.length - 1][1],
  setup: m => {
    m.plant = dcMotor(m, { load: opts.load || null, blocked: opts.blocked || null });
    putSel(m, selOf(segs[0][2]));
    for (const [t0, , sp, tipo] of segs) if (t0 > 0 && tipo !== 'carico') m.atMs(t0, x => putSel(x, selOf(sp)));
  },
});

ESE.layer({
  id: 'a03', domain: 6, title: 'Controllo ad anello chiuso e PID a interi', en: 'Closed-loop control and integer PID',
  requires: ['a02', 's02'],
  objectives: [
    'Descrivere un anello di controllo: setpoint, misura, errore, regolatore, attuatore, impianto, disturbo.',
    'Calcolare l\'errore a regime di un regolatore proporzionale e spiegare perché l\'azione integrale lo annulla.',
    'Implementare un PI/PID discreto in virgola fissa con interi a 16/32 bit, saturazione dell\'uscita e anti-windup.',
    'Valutare un anello con sovraelongazione, tempo di assestamento, errore a regime e reiezione di un disturbo di carico.',
  ],
  observe: {
    text: 'Un regolatore PI tiene il motore a 100 conteggi ogni 10 ms. A 300 ms arriva un carico che frena l\'albero: la velocità cala, l\'errore cresce, l\'integrale aumenta il duty finché la velocità torna al setpoint. Guarda OCR1A nella vista «Registri»: dopo il carico resta più alto di prima.',
    program: `${PID_HEAD}
volatile int16_t integ;

${pidIsr(PI_OK)}

${PID_MAIN}`,
  },
  theory: `## L'anello chiuso
In **anello aperto** (open loop) si sceglie il duty e si spera: se cambiano il carico, la tensione o l'attrito, la velocità cambia. In **anello chiuso** (closed loop) si misura la grandezza controllata e si corregge in continuazione:

\`\`\`
 setpoint ──►(+)── errore ──► REGOLATORE ── u ──► DRIVER + MOTORE ──┬──► velocità
              ▲ −                                    ▲ disturbo      │
              └─────────────── misura (encoder) ◄────────────────────┘
\`\`\`

L'errore è \`e = setpoint − misura\`; il regolatore calcola l'uscita \`u\` (qui il duty); l'impianto (plant) è tutto ciò che sta fra u e la misura.

## Il regolatore proporzionale e l'errore a regime
Con \`u = Kp · e\` e un impianto con guadagno statico K (a regime: velocità = K · u − carico):

\`\`\`
e_regime = (setpoint + carico) / (1 + K · Kp)
\`\`\`

L'errore si riduce aumentando Kp ma **non si annulla mai**: senza errore non ci sarebbe uscita. E un Kp troppo alto, con i ritardi dell'anello (finestra di misura, costante di tempo del motore), porta a oscillazioni.

## PI e PID
- **Integrale** (I): somma gli errori nel tempo. Finché c'è errore l'integrale cresce, quindi a regime l'errore deve essere zero. Elimina l'errore a regime anche con un carico costante.
- **Derivativo** (D): reagisce alla velocità di variazione dell'errore, smorza le oscillazioni. Amplifica il rumore della misura: con un encoder (misura quantizzata a ±1 conteggio) va filtrato, e si calcola sulla misura e non sull'errore per evitare il «colpo» al cambio di setpoint (derivative kick).

Forma discreta, eseguita ogni periodo di campionamento Ts:

\`\`\`
e    = sp − y
I    = I + e                         (somma; Ki ingloba Ts)
D    = y_prec − y                    (derivata sulla misura)
u    = (Kp·e + Ki·I + Kd·D) / 2^n
\`\`\`

Il periodo Ts deve essere costante (un interrupt di timer, mai il ciclo principale) e molto più breve delle dinamiche da controllare: qui Ts = 10 ms, costante di tempo del motore 40 ms.

## Virgola fissa
Il 328P non ha unità a virgola mobile. I guadagni frazionari si scrivono come interi divisi per una potenza di due: \`Kp = 10/16 = 0,625\`. Si moltiplica prima e si divide dopo, controllando le dimensioni: con e fino a ±200 e Kp fino a 30 il prodotto sta in int16_t; se i guadagni crescono si passa a un intermedio int32_t. Per i numeri negativi la divisione \`/ 16\` del C tronca verso zero, mentre lo shift \`>> 4\` di un valore con segno dipende dall'implementazione: meglio la divisione, o lavorare su valori sempre positivi.

## Saturazione e anti-windup
L'uscita fisica è limitata: il duty va da 0 a 99 %. Se l'errore resta grande a lungo (rotore bloccato, setpoint irraggiungibile) l'integrale continua a crescere anche se l'uscita è già al massimo: è il **windup**. Quando l'ostacolo sparisce, l'integrale enorme tiene l'uscita al massimo ben oltre il necessario e la velocità schizza oltre il setpoint. Rimedi:

- **clamping**: limitare I in modo che \`Ki·I/2^n\` non superi il campo dell'uscita (semplice, ma a volte insufficiente);
- **integrazione condizionata**: non integrare quando l'uscita è satura nel verso dell'errore;
- **back-calculation**: ridurre I in proporzione alla parte di uscita tagliata dalla saturazione.

## Come si valuta un anello
- **sovraelongazione** (overshoot): di quanto la risposta a un gradino supera il setpoint, in % del gradino;
- **tempo di assestamento** (settling time): da quando la risposta resta entro una banda (qui ±5 %);
- **errore a regime** (steady-state error);
- **reiezione dei disturbi**: quanto e per quanto si allontana quando arriva un carico.

Una taratura di partenza classica è quella di Ziegler–Nichols in anello chiuso: si trova il guadagno critico Ku a cui l'anello oscilla con periodo Tu e si pone, per un PID, Kp = 0,6·Ku, Ti = Tu/2, Td = Tu/8. In pratica è un punto di partenza aggressivo, da rifinire.

> L'impianto degli esercizi è il **modello semplificato** di a01 (primo ordine, τ = 40 ms, a regime 2 conteggi/10 ms per ogni punto di duty), con un carico modellato come una perdita di velocità costante e il rotore bloccato come velocità forzata a zero. Un motore vero ha attrito statico, zona morta del driver, gioco nel riduttore, inerzia variabile: un regolatore che funziona qui va comunque ritarato sulla macchina.`,
  schematic: `
   A0–A2: selettore setpoint (sp = 20 + 20·sel conteggi/10 ms)
   D2, D3 ◄── encoder A, B
   D9 (OC1A) ──► EN  ┐
   D7        ──► IN1 ├ driver ponte H ──► motore DC ── encoder
   D8        ──► IN2 ┘
   Timer2 CTC 1 kHz → ogni 10 ms: misura, errore, PI, OCR1A`,
  datasheet: [
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «8-bit Timer/Counter2 with PWM and Asynchronous Operation», paragrafo «Clear Timer on Compare Match (CTC) Mode»', what: 'base dei tempi costante per il campionamento del regolatore' },
    { doc: 'Microchip AVR221: Discrete PID Controller on tinyAVR and megaAVR devices (application note)', ref: 'paragrafi sull\'implementazione discreta e sull\'integral windup', what: 'PID a interi con fattori di scala e limitazione dell\'integrale' },
  ],
  terms: { 'anello chiuso': 'closed loop', 'impianto': 'plant', 'errore a regime': 'steady-state error', 'sovraelongazione': 'overshoot', 'tempo di assestamento': 'settling time', 'saturazione': 'saturation', 'carica integrale': 'integral windup', 'virgola fissa': 'fixed point', 'disturbo di carico': 'load disturbance', 'periodo di campionamento': 'sampling period' },
  exercises: [
    {
      id: 'a03-predict', type: 'PREDICT', title: 'L\'errore che il proporzionale non toglie',
      text: 'Il motore del banco ha, a regime, un guadagno K = 2 conteggi/10 ms per ogni punto percentuale di duty. Un regolatore solo proporzionale calcola u = Kp·e con Kp = KP/16. Prevedi l\'errore a regime con setpoint 100 conteggi/10 ms nei tre casi.',
      ask: [
        { label: 'KP = 8 (Kp = 0,5), senza carico: errore a regime', value: () => 100 / (1 + 2 * 8 / 16), tol: 1 },
        { label: 'KP = 24 (Kp = 1,5), senza carico: errore a regime', value: () => 100 / (1 + 2 * 24 / 16), tol: 1 },
        { label: 'KP = 24, con un carico che a regime toglie 30 conteggi/10 ms: errore', value: () => (100 + 30) / (1 + 2 * 24 / 16), tol: 1 },
      ],
      hints: ['A regime: y = K·u − carico, u = Kp·e, e = sp − y. Sostituisci e risolvi per e.', 'e = (sp + carico) / (1 + K·Kp).', 'Kp = 0,5: e = 100/2 = 50. Kp = 1,5: e = 100/4 = 25. Con il carico: 130/4 = 32,5.'],
      explain: 'Triplicando Kp l\'errore si è solo dimezzato, e un carico lo fa crescere di nuovo. Per annullarlo serve un termine che continui a crescere finché c\'è errore: l\'integrale.',
    },
    {
      id: 'a03-write', type: 'WRITE', title: 'Il regolatore proporzionale',
      text: 'Nello scheletro, ogni 10 ms l\'ISR misura vel. Completa il regolatore proporzionale: e = sp − vel, u = 24·e/16, saturato fra 0 e 99, scritto in OCR1A. Il setpoint cambia salendo e scendendo: verifica cosa succede a u quando l\'errore diventa negativo.',
      starter: `${PID_HEAD}

${pidIsr(`    // regolatore proporzionale: da scrivere
    OCR1A = 50;`)}

${PID_MAIN}`,
      solution: `${PID_HEAD}

${pidIsr(`    int16_t e = sp - vel;
    int16_t u = 24 * e / 16;
    if (u > 99) u = 99;
    if (u < 0) u = 0;
    OCR1A = u;`)}

${PID_MAIN}`,
      scenarios: [
        [[0, 250, 140], [250, 450, 40]],
        [[0, 250, 60], [250, 450, 160]],
      ].map(segs => ({
        ...loopScenario(`Setpoint ${segs.map(s => s[2]).join(' → ')}`, segs),
        check: (m, ref) => loopMetrics(m.plant, segs).map((r, i) => {
          const w = loopMetrics(ref.plant, segs)[i];
          return [Math.abs(r.sse - w.sse) <= 2, `setpoint ${r.sp}: errore a regime come previsto dalla teoria (${P0(w.sse, 1)})`, P0(r.sse, 1)];
        }),
      })),
      hints: ['L\'errore è setpoint meno misura; il guadagno 24/16 si applica moltiplicando prima e dividendo poi.', 'Se l\'errore è negativo anche u lo è: scritto in OCR1A diventerebbe un numero enorme (OCR1A è senza segno) e il PWM andrebbe al massimo. Satura u fra 0 e 99.', 'int16_t e = sp − vel; int16_t u = 24 * e / 16; if (u > 99) u = 99; if (u < 0) u = 0; OCR1A = u;'],
      explain: 'L\'errore misurato coincide con la formula e = sp / (1 + K·Kp): con Kp = 1,5 resta un quarto del setpoint. La saturazione non è un dettaglio: senza, il primo gradino in discesa manda il motore al massimo.',
    },
    {
      id: 'a03-fault', type: 'FAULT', title: 'Il rotore bloccato e la carica integrale',
      text: 'Il regolatore PI funziona bene finché un inceppamento blocca il rotore per 300 ms. Quando l\'albero si libera, la velocità schizza ben oltre il setpoint e ci mette molto a tornare. Aggiungi un anti-windup per integrazione condizionata (conditional integration) mantenendo KP = 10 e KI = 3 (su 16). Dopo lo sblocco la sovraelongazione deve restare entro il 15 % e la velocità deve rientrare nella banda ±5 % entro 150 ms.',
      starter: `${PID_HEAD}
volatile int16_t integ;

${pidIsr(`    int16_t e = sp - vel;
    integ += e;
    int16_t u = (10 * e + 3 * integ) / 16;
    if (u > 99) u = 99;
    if (u < 0) u = 0;
    OCR1A = u;`)}

${PID_MAIN}`,
      solution: `${PID_HEAD}
volatile int16_t integ;

${pidIsr(PI_OK)}

${PID_MAIN}`,
      scenarios: [
        { segs: [[0, 60, 100], [60, 360, 100, 'blocco'], [360, 560, 100]], blocked: t => t >= 0.06 && t < 0.36 },
        { segs: [[0, 80, 140], [80, 380, 140, 'blocco'], [380, 580, 140]], blocked: t => t >= 0.08 && t < 0.38 },
      ].map(sc => ({
        ...loopScenario(`Setpoint ${sc.segs[0][2]}, rotore bloccato per 300 ms`, sc.segs, { blocked: sc.blocked }),
        check: m => {
          const [, , dopo] = sc.segs, r = loopMetrics(m.plant, [[dopo[0], dopo[1], dopo[2], 'sblocco']])[0];
          let os = 0; for (const h of m.plant.hist) if (h.ms > dopo[0]) os = Math.max(os, h.w / 100 - dopo[2]);
          return [
            [100 * os / dopo[2] <= 15, 'Dopo lo sblocco: sovraelongazione ≤ 15 %', P0(100 * os / dopo[2], 1) + ' %'],
            [r.settle <= 150, 'Dopo lo sblocco: nella banda ±5 % entro 150 ms', r.settle + ' ms'],
            [Math.abs(r.sse) <= 1.5, 'Errore a regime finale ≤ 1,5', P0(r.sse, 2)],
          ];
        },
      })),
      hints: ['Durante il blocco l\'errore resta grande per 30 periodi: quanto vale integ quando l\'albero si libera? Guardalo nella vista «Variabili».', 'Calcola prima u con l\'integrale attuale. Se u è già saturo (sopra 99) e l\'errore è positivo, sommare e all\'integrale non serve a nulla: peggiora solo il windup.', 'int16_t u = (10 * e + 3 * integ) / 16; if (u > 99) { u = 99; if (e < 0) integ += e; } else if (u < 0) { u = 0; if (e > 0) integ += e; } else integ += e;'],
      explain: 'Senza limite, in 300 ms di blocco l\'integrale accumula circa 3000: per «smaltirlo» servono decine di periodi con errore negativo, cioè con il motore oltre il setpoint. Il semplice clamping a tutta scala (integ ≤ 528, cioè 3·528/16 = 99 %) qui non basta: nel modello la sovraelongazione resta intorno al 38 % con setpoint 100, perché l\'integrale si ferma comunque al massimo. L\'integrazione condizionata ferma l\'integrale appena l\'uscita satura.',
    },
    {
      id: 'a03-final', type: 'INTEGRATE', title: 'Anello di velocità completo con carico', final: true,
      text: 'Scrivi il regolatore PI a interi (con saturazione e anti-windup) che porta la velocità al setpoint del selettore. Requisiti per ogni gradino di setpoint: sovraelongazione ≤ 15 %, ingresso nella banda ±5 % (minimo ±3 conteggi) entro 150 ms, errore medio a regime ≤ 1,5 conteggi/10 ms. Quando arriva un carico (fino a 40 conteggi/10 ms persi a regime) la velocità deve rientrare nella banda entro 200 ms. Scegli tu i guadagni; la struttura dello scheletro (Timer2, finestra di 10 ms, OCR1A = duty) resta.',
      starter: `${PID_HEAD}

${pidIsr(`    int16_t e = sp - vel;
    int16_t u = 24 * e / 16;            // solo proporzionale: l'errore a regime resta
    if (u > 99) u = 99;
    if (u < 0) u = 0;
    OCR1A = u;`)}

${PID_MAIN}`,
      solution: `${PID_HEAD}
volatile int16_t integ;

${pidIsr(PI_OK)}

${PID_MAIN}`,
      forbid: [[/\bfloat\b|\bdouble\b/, 'Niente virgola mobile: usa interi e fattori di scala.']],
      scenarios: [
        loopScenario('Gradini 100 → 60 → 140', [[0, 200, 100], [200, 400, 60], [400, 600, 140]]),
        loopScenario('Setpoint 160 con carico a 250 ms', [[0, 250, 160], [250, 500, 160, 'carico']], { load: t => t >= 0.25 ? 4000 : 0 }),
        loopScenario('Setpoint 40 con carico, poi 120', [[0, 200, 40], [200, 400, 40, 'carico'], [400, 600, 120]], { load: t => t >= 0.2 ? 3000 : 0 }),
      ].map(sc => ({ ...sc, check: m => metricChecks(m.plant, sc.segs, { os: 15, settle: 150, recover: 200, sse: 1.5 }) })),
      hints: ['Parti dal proporzionale e aggiungi un termine integrale: una variabile globale integ a cui sommi l\'errore a ogni periodo.', 'u = (KP·e + KI·integ) / 16. Con KP = 10 e KI = 3 l\'anello è veloce e poco oscillante; satura u fra 0 e 99 e non integrare quando l\'uscita è già satura nel verso dell\'errore.', 'int16_t u = (10 * e + 3 * integ) / 16; if (u > 99) { u = 99; if (e < 0) integ += e; } else if (u < 0) { u = 0; if (e > 0) integ += e; } else integ += e; OCR1A = u;'],
      explain: 'È un vero anello di velocità industriale in miniatura: misura a finestra, PI a interi, saturazione, anti-windup. Negli azionamenti reali lo stesso schema è annidato: anello di corrente (decine di kHz), di velocità (kHz), di posizione (centinaia di Hz), ognuno molto più lento di quello interno.',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'driver-motore', 'motore-dc', 'alimentatore', 'breadboard'],
    safety: ['Motore alimentato dal driver con alimentazione separata a bassa tensione; masse in comune.', 'Fissa il motore: un anello instabile può farlo vibrare o scattare al massimo.', 'Per simulare il carico frena l\'albero con un dito protetto da un panno solo con motori piccoli (pochi watt) e a bassa velocità; mai con riduttori di coppia elevata.'],
    steps: ['Collega il motore con encoder come negli strati a01 e a02.', 'Carica la soluzione della sfida finale con setpoint 100.', 'Prova prima solo il proporzionale (KI = 0): annota la velocità a regime (con un LED o con la seriale se l\'hai già).', 'Poi con il PI: frena leggermente l\'albero e osserva il duty che sale per compensare.'],
    measure: [{ key: 'yp', label: 'Velocità a regime con solo P (conteggi/10 ms)', unit: 'conteggi' }],
    compare: m => [`Errore a regime con solo P: ${100 - m.yp} conteggi su 100. Da qui puoi stimare il guadagno reale del tuo motore: K ≈ y / (Kp · e) = ${(m.yp / (1.5 * Math.max(1, 100 - m.yp))).toFixed(2)} conteggi/10 ms per punto di duty (nel modello vale 2).`],
  },
  next: 'a04 passa al controllo di posizione in anello aperto con i motori passo-passo; r02 e r04 mostrano come far convivere l\'anello di controllo con altri compiti senza perdere la periodicità.',
});

// ───────────────────────── a04 ─────────────────────────

// Parametri del profilo trapezoidale degli esercizi (passi/s, passi/s²)
const TV0 = 400, TVMAX = 2000, TACC = 20000;
const isqrtJs = x => { let r = Math.floor(Math.sqrt(x)); while (r * r > x) r--; while ((r + 1) * (r + 1) <= x) r++; return r; };
// Intervalli attesi (µs) dopo ogni passo k di un movimento di n passi
const trapIntervals = n => { const out = []; for (let k = 0; k < n - 1; k++) out.push(Math.floor(1e6 / Math.min(TVMAX, isqrtJs(TV0 * TV0 + 2 * TACC * Math.min(k, n - 1 - k))))); return out; };
const ISQRT_C = `static uint16_t isqrt32(uint32_t x) {        // radice quadrata intera, bit per bit
    uint32_t r = 0, b = 1UL << 30;
    while (b > x) b >>= 2;
    while (b) {
        if (x >= r + b) { x -= r + b; r = (r >> 1) + b; }
        else r >>= 1;
        b >>= 2;
    }
    return (uint16_t)r;
}`;
const risingEdges = (m, P, pin) => P.edges(m, pin).filter(e => e.level === 1).map(e => e.cycle);

ESE.layer({
  id: 'a04', domain: 6, title: 'Motori passo-passo, traiettorie trapezoidali, finecorsa e homing, sincronizzazione assi', en: 'Steppers, trapezoidal profiles, limit switches and homing, axis synchronization',
  requires: ['a03'],
  objectives: [
    'Pilotare un motore passo-passo con un driver STEP/DIR e calcolare passi per giro, risoluzione e velocità.',
    'Generare un profilo di velocità trapezoidale con intervalli fra i passi calcolati con interi (v² = v0² + 2·a·s).',
    'Scrivere una sequenza di homing robusta su un finecorsa che rimbalza: ricerca, arresto, ritorno lento, azzeramento.',
    'Sincronizzare due assi su una retta con un algoritmo di Bresenham, in modo che partano e arrivino insieme.',
  ],
  observe: {
    text: 'Il programma fa 300 passi con un profilo trapezoidale: nell\'analizzatore logico i fronti di STEP (D2) si infittiscono durante l\'accelerazione, restano equidistanti a velocità costante e si diradano in frenata. DIR (D5) resta alto: verso positivo.',
    program: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <util/delay.h>
#include <stdint.h>

${ISQRT_C}

volatile uint16_t k, n = 300;

ISR(TIMER1_COMPA_vect) {
    if (k >= n) { TIMSK1 = 0; return; }
    PORTD |= (1 << PD2);                          // fronte di salita: un passo
    uint16_t d = k < n - 1 - k ? k : n - 1 - k;   // passi dall'estremo più vicino
    uint16_t v = isqrt32(${TV0}UL * ${TV0} + 2UL * ${TACC} * d);
    if (v > ${TVMAX}) v = ${TVMAX};
    OCR1A = (uint16_t)(2000000UL / v) - 1;        // conteggi da 0,5 µs
    k++;
    PORTD &= ~(1 << PD2);
}

int main(void) {
    DDRD |= (1 << PD2) | (1 << PD5);
    PORTD |= (1 << PD5);                          // DIR = 1
    OCR1A = 999;
    TCCR1B = (1 << WGM12) | (1 << CS11);          // CTC, prescaler 8
    TIMSK1 = (1 << OCIE1A);
    sei();
    while (1) { }
}`,
  },
  theory: `## Il motore passo-passo
Un motore passo-passo (stepper) ruota di un angolo fisso a ogni impulso di comando. Il tipo più diffuso (ibrido) ha **200 passi per giro**, cioè 1,8° per passo. Ha due fasi (bipolare) o quattro mezze fasi con presa centrale (unipolare). Eccitando le fasi in sequenza il rotore segue il campo:

\`\`\`
passo intero, due fasi accese:   A+B+ → A−B+ → A−B− → A+B− → ...
\`\`\`

Il **micropasso** (microstepping) alimenta le fasi con correnti sinusoidali a gradini: 1/2, 1/4 ... 1/16 di passo. Più fluido e silenzioso; la precisione reale di ogni micropasso però è inferiore a quella nominale, perché dipende dal carico.

## Il driver STEP/DIR
I driver integrati per stepper (le famiglie A4988, DRV8825, TMC2208 e simili sui moduli diffusi) regolano da soli la corrente nelle fasi con un **chopper** e offrono un'interfaccia semplice: un fronte di salita su **STEP** = un (micro)passo, il livello di **DIR** = il verso. Il firmware deve rispettare la larghezza minima dell'impulso e il tempo di preparazione di DIR prima del fronte, indicati nel datasheet del driver (dell'ordine del microsecondo).

## Anello aperto e passi persi
Lo stepper si usa di solito in **anello aperto**: il firmware conta i passi e presume che il motore li abbia fatti tutti. Funziona finché la coppia richiesta resta sotto quella disponibile. La coppia di uno stepper **cala al crescere della velocità** (l'induttanza delle fasi limita la corrente a frequenze alte). Se si chiede un salto di velocità troppo brusco, o un carico troppo grande, il rotore non riesce a seguire il campo: **perde passi** (o si blocca vibrando) e il firmware non lo sa. Per questo si accelera e si decelera con una rampa, e si rifà l'homing quando c'è un dubbio.

## Il profilo trapezoidale
Accelerazione costante a fino alla velocità di crociera, crociera, decelerazione simmetrica. Dalla cinematica a accelerazione costante:

\`\`\`
v² = v0² + 2·a·s          (s = passi percorsi dall'inizio della rampa)
passi di rampa = (vmax² − v0²) / (2·a)
durata della rampa = (vmax − v0) / a
intervallo dopo il passo k = 1 / v_k
\`\`\`

Se il movimento è corto e la rampa di salita più quella di discesa superano i passi totali, la crociera non c'è: il profilo diventa **triangolare** e la velocità massima resta sotto vmax. Una formulazione comoda: la velocità dopo il passo k dipende dai passi che mancano all'estremo più vicino, \`d = min(k, n−1−k)\`, e vale \`min(vmax, √(v0² + 2·a·d))\`.

Con interi: \`v0² + 2·a·d\` sta in 32 bit, la radice si calcola con un algoritmo intero bit per bit, l'intervallo in conteggi del timer è \`F_timer / v\`. Il calcolo va fatto **prima** che scada l'intervallo corrente (qui, nell'ISR del passo, per l'intervallo successivo). La nota applicativa Microchip AVR446 propone un'approssimazione ancora più economica, con una sola divisione per passo.

## Finecorsa e homing
Dopo l'accensione il firmware non sa dove si trova l'asse. L'**homing** porta l'asse su un riferimento: un **finecorsa** (limit switch) di zero.

1. ricerca veloce verso il finecorsa;
2. arresto appena il contatto è chiuso **in modo stabile** (antirimbalzo);
3. ritorno lento nel verso opposto finché il contatto si riapre in modo stabile;
4. quel punto è lo zero: la posizione di rilascio, a bassa velocità, è più ripetibile di quella d'impatto.

Un contatto meccanico **rimbalza** (s03) per qualche millisecondo a ogni commutazione, e ha un'**isteresi**: si chiude in un punto e si riapre qualche passo più in là. Un homing che reagisce al primo cambiamento letto si azzera in un punto che dipende dal caso.

Per la sicurezza i finecorsa si cablano spesso **normalmente chiusi** (NC): un filo rotto equivale a «finecorsa raggiunto» e ferma l'asse, invece di nascondere il guasto. I finecorsa di extra-corsa che proteggono la meccanica vanno anche nella catena di sicurezza hardware, non solo nel firmware (dominio 10).

## Sincronizzare due assi
Per andare in linea retta da (0, 0) a (dx, dy) gli assi devono partire e arrivare insieme. L'asse con più passi (asse principale) fa un passo a ogni tick; l'altro fa un passo solo quando l'errore accumulato lo richiede. È l'algoritmo di **Bresenham**, nato per tracciare rette sugli schermi, usato anche dai firmware CNC open source come GRBL:

\`\`\`
err = dM / 2
ogni tick:  passo sull'asse principale
            err += dm
            se err >= dM: err -= dM, passo sull'asse secondario
\`\`\`

Solo somme e confronti fra interi; l'asse secondario non si scosta mai di più di mezzo passo dalla retta ideale.

> Negli esercizi il motore è un **modello ideale**: ogni fronte di salita su STEP è un passo eseguito, senza perdite di passo, inerzia o risonanze; il finecorsa è un modello con isteresi di 3 passi e rimbalzi di durata fissa. Su una macchina vera la stessa rampa può essere troppo aggressiva per il carico: si verifica sperimentalmente con margine.`,
  schematic: `
   Arduino            driver STEP/DIR (es. modulo A4988/DRV8825)
    D2 (PD2) ──────── STEP X        motore bipolare X ── 4 fili (A+, A−, B+, B−)
    D5 (PD5) ──────── DIR X
    D3 (PD3) ──────── STEP Y        motore bipolare Y
    D6 (PD6) ──────── DIR Y
    GND ───────────── GND logica     VMOT: alimentazione separata 8–24 V
                                     con condensatore elettrolitico vicino al modulo
    D8 (PB0) ──┬───── finecorsa X di zero ──── GND
               └ pull-up interno (contatto chiuso = 0)`,
  datasheet: [
    { doc: 'Microchip AVR446: Linear speed control of stepper motor (application note)', ref: 'paragrafi sul calcolo del profilo di velocità e sull\'approssimazione dell\'intervallo fra i passi', what: 'rampa ad accelerazione costante calcolata in tempo reale su AVR' },
    { doc: 'Microchip ATmega328P datasheet', ref: 'capitolo «16-bit Timer/Counter1 with PWM», paragrafo «Clear Timer on Compare Match (CTC) Mode»', what: 'intervalli variabili fra i passi riscrivendo OCR1A a ogni interrupt' },
  ],
  terms: { 'motore passo-passo': 'stepper motor', 'micropasso': 'microstepping', 'passi persi': 'missed steps', 'profilo trapezoidale': 'trapezoidal velocity profile', 'rampa di accelerazione': 'acceleration ramp', 'finecorsa': 'limit switch', 'azzeramento': 'homing', 'rimbalzo': 'contact bounce', 'isteresi': 'hysteresis', 'interpolazione lineare': 'linear interpolation' },
  exercises: [
    {
      id: 'a04-predict', type: 'PREDICT', title: 'I numeri di una rampa',
      text: `Un asse accelera da v0 = ${TV0} passi/s a vmax = ${TVMAX} passi/s con a = ${TACC} passi/s². La velocità dopo il passo k è min(vmax, √(v0² + 2·a·d)) con d = min(k, n−1−k), dove n sono i passi totali. Calcola le grandezze richieste.`,
      ask: [
        { label: 'Passi della rampa di accelerazione (parte intera di (vmax² − v0²)/(2a))', value: () => trapezio(0, TV0, TVMAX, TACC).ramp },
        { label: 'Durata della rampa (ms)', value: () => (TVMAX - TV0) / TACC * 1000, tol: 0.5 },
        { label: 'Velocità massima raggiunta in un movimento di 150 passi (passi/s, parte intera)', value: () => Math.min(TVMAX, isqrtJs(TV0 * TV0 + 2 * TACC * Math.floor((150 - 1) / 2))), tol: 1 },
        { label: 'Intervallo fra i passi in crociera (µs)', value: () => 1e6 / TVMAX },
      ],
      hints: ['La rampa finisce quando √(v0² + 2·a·s) raggiunge vmax: risolvi per s. La durata è Δv / a.', 'Con n = 150 il passo «più lontano dagli estremi» ha d = 74: la rampa da 96 passi non si completa, il profilo è triangolare.', '(4 000 000 − 160 000) / 40 000 = 96; 1600 / 20 000 s = 80 ms; √(160 000 + 40 000 · 74) = √3 120 000 ≈ 1766; 1 / 2000 s = 500 µs.'],
      explain: 'Un movimento di 150 passi non raggiunge mai la velocità di crociera: è più corto delle due rampe messe insieme (192 passi). È il caso normale per i piccoli spostamenti, e il generatore di profilo deve gestirlo da solo.',
    },
    {
      id: 'a04-write', type: 'WRITE', title: 'Rampa trapezoidale a interi',
      text: `All'accensione leggi sel = PINC & 7 (selettore su A0–A2) e fai n = 100·(sel + 1) passi in verso positivo (DIR = D5 alto) su STEP = D2. Dopo il passo k (k = 0 … n−2) l'intervallo fino al passo successivo è 1 000 000 / v_k µs (divisione intera), con v_k = min(${TVMAX}, isqrt(${TV0}² + 2·${TACC}·min(k, n−1−k))) e isqrt la radice quadrata intera per difetto. Usa Timer1 in CTC (prescaler 8): l'intervallo misurato fra due fronti di salita deve coincidere con quello calcolato entro ±2 µs.`,
      starter: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

volatile uint16_t k, n;

ISR(TIMER1_COMPA_vect) {
    if (k >= n) { TIMSK1 = 0; return; }
    PORTD |= (1 << PD2);
    OCR1A = 999;                    // velocità costante: 2000 conteggi = 1 ms, nessuna rampa
    k++;
    PORTD &= ~(1 << PD2);
}

int main(void) {
    DDRD |= (1 << PD2) | (1 << PD5);
    PORTD |= (1 << PD5);
    n = 100 * ((PINC & 7) + 1);
    OCR1A = 999;
    TCCR1B = (1 << WGM12) | (1 << CS11);
    TIMSK1 = (1 << OCIE1A);
    sei();
    while (1) { }
}`,
      solution: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

${ISQRT_C}

volatile uint16_t k, n;

ISR(TIMER1_COMPA_vect) {
    if (k >= n) { TIMSK1 = 0; return; }
    PORTD |= (1 << PD2);
    uint16_t d = k < n - 1 - k ? k : n - 1 - k;
    uint16_t v = isqrt32(${TV0}UL * ${TV0} + 2UL * ${TACC} * d);
    if (v > ${TVMAX}) v = ${TVMAX};
    uint16_t us = (uint16_t)(1000000UL / v);
    OCR1A = 2 * us - 1;             // conteggi da 0,5 µs
    k++;
    PORTD &= ~(1 << PD2);
}

int main(void) {
    DDRD |= (1 << PD2) | (1 << PD5);
    PORTD |= (1 << PD5);
    n = 100 * ((PINC & 7) + 1);
    OCR1A = 999;
    TCCR1B = (1 << WGM12) | (1 << CS11);
    TIMSK1 = (1 << OCIE1A);
    sei();
    while (1) { }
}`,
      scenarios: [0, 2, 1].map(sel => ({
        name: `sel = ${sel}: ${100 * (sel + 1)} passi`, ms: [110, 230, 175][[0, 2, 1].indexOf(sel)],
        setup: m => { [0, 1, 2].forEach(b => m.drive('C' + b, (sel >> b) & 1)); m.plant = stepper(m); },
        check: (m, ref, P) => {
          const n = 100 * (sel + 1), want = trapIntervals(n), r = risingEdges(m, P, 'D2');
          const got = r.slice(1).map((c, i) => (c - r[i]) / 16);
          const bad = want.findIndex((w, i) => got[i] === undefined || Math.abs(got[i] - w) > 2);
          return [
            [m.plant.pos === n, `Esattamente ${n} passi in verso positivo`, `posizione finale ${m.plant.pos}`],
            [bad < 0, 'Ogni intervallo come da profilo trapezoidale (± 2 µs)', bad < 0 ? 'tutti corretti' : `dopo il passo ${bad}: ${got[bad] === undefined ? 'mancante' : P.fmt(got[bad], 1) + ' µs'}, atteso ${want[bad]} µs`],
          ];
        },
      })),
      hints: ['Nell\'ISR del passo k calcola l\'intervallo che porta al passo k+1 e scrivilo in OCR1A: in CTC vale subito, perché il contatore è appena ripartito da 0.', 'd = min(k, n−1−k); v = isqrt(v0² + 2·a·d) con aritmetica a 32 bit (costanti con UL), limitato a vmax; intervallo = 1 000 000 / v µs = 2 000 000 / v conteggi.', 'Una isqrt intera: r = 0, b = 1UL << 30; while (b > x) b >>= 2; while (b) { if (x >= r + b) { x −= r + b; r = (r >> 1) + b; } else r >>= 1; b >>= 2; }. Poi OCR1A = 2·(1000000UL / v) − 1.'],
      explain: 'Il calcolo con la radice costa qualche centinaio di cicli, ben dentro i 500 µs dell\'intervallo più corto. A velocità più alte si usano tabelle precalcolate o l\'approssimazione ricorsiva di AVR446, che richiede una sola divisione per passo.',
    },
    {
      id: 'a04-fault', type: 'FAULT', title: 'Homing su un finecorsa che rimbalza',
      text: 'All\'accensione l\'asse X (STEP = D2, DIR = D5, DIR = 1 verso positivo) deve fare l\'homing sul finecorsa di zero su D8 (contatto verso GND, pull-up interno: 0 = chiuso). Sequenza: ricerca in verso negativo a un passo ogni 1 ms finché il finecorsa è chiuso in modo stabile; poi ritorno in verso positivo, un passo alla volta, finché il contatto è aperto in modo stabile: quella posizione è lo zero. Poi vai a +100 passi (un passo ogni 1 ms) e scrivi 1 in GPIOR0. Il finecorsa rimbalza per alcuni millisecondi a ogni commutazione e si riapre qualche passo dopo il punto in cui si chiude. Il codice iniziale reagisce alla prima lettura: lo zero cambia con i rimbalzi. Rendilo ripetibile.',
      starter: `#include <avr/io.h>
#include <util/delay.h>
#include <stdint.h>

static void passo(uint8_t avanti) {
    if (avanti) PORTD |= (1 << PD5); else PORTD &= ~(1 << PD5);
    _delay_us(2);
    PORTD |= (1 << PD2);
    _delay_us(2);
    PORTD &= ~(1 << PD2);
}
static uint8_t chiuso(void) { return !(PINB & (1 << PB0)); }

int main(void) {
    DDRD |= (1 << PD2) | (1 << PD5);
    PORTB |= (1 << PB0);                       // pull-up sul finecorsa
    while (!chiuso()) { passo(0); _delay_ms(1); }
    while (chiuso()) { passo(1); _delay_ms(2); }
    for (uint8_t i = 0; i < 100; i++) { passo(1); _delay_ms(1); }
    GPIOR0 = 1;
    while (1) { }
}`,
      solution: `#include <avr/io.h>
#include <util/delay.h>
#include <stdint.h>

static void passo(uint8_t avanti) {
    if (avanti) PORTD |= (1 << PD5); else PORTD &= ~(1 << PD5);
    _delay_us(2);
    PORTD |= (1 << PD2);
    _delay_us(2);
    PORTD &= ~(1 << PD2);
}
static uint8_t chiuso(void) { return !(PINB & (1 << PB0)); }
// 1 se il finecorsa legge «voluto» per 20 letture consecutive a 250 µs (5 ms)
static uint8_t stabile(uint8_t voluto) {
    for (uint8_t i = 0; i < 20; i++) {
        if (chiuso() != voluto) return 0;
        _delay_us(250);
    }
    return 1;
}

int main(void) {
    DDRD |= (1 << PD2) | (1 << PD5);
    PORTB |= (1 << PB0);
    while (!stabile(1)) { passo(0); _delay_ms(1); }      // ricerca
    do { passo(1); _delay_ms(6); } while (!stabile(0));  // ritorno lento: attendi la fine dei rimbalzi
    for (uint8_t i = 0; i < 100; i++) { passo(1); _delay_ms(1); }
    GPIOR0 = 1;
    while (1) { }
}`,
      scenarios: [[60, 300], [80, 400], [45, 350]].map(([p0, bus]) => ({
        name: `Partenza a ${p0} passi dal finecorsa, rimbalzi da ${bus} µs`, ms: p0 + 160,
        setup: m => { m.plant = stepper(m, { pos0: p0, sw: 'D8', swAt: 0, hyst: 3, bounces: 6, bounceUs: bus }); },
        check: (m, ref, P) => {
          const st = m.plant, want = st.c.swAt + st.c.hyst + 100;
          return [
            [!st.crash, 'L\'asse non urta il fondo meccanico', st.crash ? 'urto!' : 'nessun urto'],
            [m.debugOut.includes(1), 'Sequenza completata (GPIOR0 = 1)', m.debugOut.includes(1) ? 'sì' : 'no'],
            [st.pos === want, 'Posizione finale: rilascio del finecorsa + 100 passi, uguale in ogni prova', `${st.pos} (atteso ${want})`],
          ];
        },
      })),
      hints: ['Guarda D8 nell\'analizzatore logico subito dopo la chiusura e la riapertura: quante commutazioni vedi in pochi millisecondi?', 'Una lettura sola non basta: il contatto va considerato chiuso (o aperto) solo se resta tale per qualche millisecondo di letture consecutive. E nel ritorno lento, dopo ogni passo, aspetta che i rimbalzi siano finiti prima di decidere.', 'Scrivi stabile(voluto): 20 letture a 250 µs, ritorna 0 alla prima diversa. Ricerca: while (!stabile(1)) { passo(0); _delay_ms(1); }. Ritorno: do { passo(1); _delay_ms(6); } while (!stabile(0));'],
      explain: 'Lo zero «giusto» è il primo passo in cui il contatto è davvero riaperto: con antirimbalzo e ritorno lento è sempre lo stesso, qualunque sia la posizione di partenza e la durata dei rimbalzi. Il codice iniziale invece si azzera su un rimbalzo e sbaglia di uno o due passi, in modo diverso a ogni prova: l\'errore peggiore, perché non si vede subito.',
    },
    {
      id: 'a04-final', type: 'INTEGRATE', title: 'Due assi in linea retta (Bresenham)', final: true,
      text: 'Due assi STEP/DIR: X con STEP = D2, DIR = D5; Y con STEP = D3, DIR = D6 (DIR = 1 verso positivo). All\'accensione leggi sx = PINC & 0x0F (A0–A3) e sy = (PINB >> 2) & 0x0F (D10–D13) e calcola dx = (sx − 8)·25, dy = (sy − 8)·25. Muovi gli assi in linea retta: l\'asse con più passi fa un passo ogni 500 µs esatti (Timer1), l\'altro passi distribuiti con Bresenham, nello stesso tick. A ogni passo i dell\'asse principale, l\'asse secondario deve aver fatto i·|d_min|/|d_max| passi, con errore massimo di 1. Alla fine scrivi 1 in GPIOR0.',
      starter: `#include <avr/io.h>
#include <util/delay.h>
#include <stdint.h>

static void passo(uint8_t step_bit) {
    PORTD |= step_bit; _delay_us(2); PORTD &= ~step_bit;
}

int main(void) {
    DDRD |= (1 << PD2) | (1 << PD3) | (1 << PD5) | (1 << PD6);
    int16_t dx = ((int16_t)(PINC & 0x0F) - 8) * 25;
    int16_t dy = ((int16_t)((PINB >> 2) & 0x0F) - 8) * 25;
    if (dx < 0) { dx = -dx; } else PORTD |= (1 << PD5);
    if (dy < 0) { dy = -dy; } else PORTD |= (1 << PD6);
    for (int16_t i = 0; i < dx; i++) { passo(1 << PD2); _delay_us(500); }   // prima tutto X ...
    for (int16_t i = 0; i < dy; i++) { passo(1 << PD3); _delay_us(500); }   // ... poi tutto Y
    GPIOR0 = 1;
    while (1) { }
}`,
      solution: `#include <avr/io.h>
#include <avr/interrupt.h>
#include <util/delay.h>
#include <stdint.h>

volatile int16_t dM, dm, err, i;
volatile uint8_t bitM, bitm;

ISR(TIMER1_COMPA_vect) {
    if (i >= dM) { TIMSK1 = 0; GPIOR0 = 1; return; }
    uint8_t s = bitM;
    err += dm;
    if (err >= dM) { err -= dM; s |= bitm; }
    PORTD |= s;
    i++;
    _delay_us(2);
    PORTD &= ~s;
}

int main(void) {
    DDRD |= (1 << PD2) | (1 << PD3) | (1 << PD5) | (1 << PD6);
    int16_t dx = ((int16_t)(PINC & 0x0F) - 8) * 25;
    int16_t dy = ((int16_t)((PINB >> 2) & 0x0F) - 8) * 25;
    if (dx < 0) dx = -dx; else PORTD |= (1 << PD5);
    if (dy < 0) dy = -dy; else PORTD |= (1 << PD6);
    if (dx >= dy) { dM = dx; dm = dy; bitM = 1 << PD2; bitm = 1 << PD3; }
    else          { dM = dy; dm = dx; bitM = 1 << PD3; bitm = 1 << PD2; }
    err = dM / 2;
    OCR1A = 999;                                  // 1000 · 0,5 µs = 500 µs
    TCCR1B = (1 << WGM12) | (1 << CS11);
    TIMSK1 = (1 << OCIE1A);
    sei();
    while (1) { }
}`,
      scenarios: [[15, 5], [6, 14], [0, 9], [12, 12]].map(([sx, sy]) => {
        const dx = (sx - 8) * 25, dy = (sy - 8) * 25, nM = Math.max(Math.abs(dx), Math.abs(dy));
        return {
          name: `dx = ${dx}, dy = ${dy}`, ms: nM * 0.5 + 15,
          setup: m => {
            [0, 1, 2, 3].forEach(b => { m.drive('C' + b, (sx >> b) & 1); m.drive('B' + (b + 2), (sy >> b) & 1); });
            m.px = stepper(m, { step: 'D2', dir: 'D5' }); m.py = stepper(m, { step: 'D3', dir: 'D6' });
          },
          check: (m, ref, P) => {
            const xMaj = Math.abs(dx) >= Math.abs(dy), maj = xMaj ? m.px : m.py, min = xMaj ? m.py : m.px;
            const dMin = Math.min(Math.abs(dx), Math.abs(dy));
            const per = maj.steps.slice(1).map((s, k) => (s.cycle - maj.steps[k].cycle) / 16);
            const badPer = per.find(p => Math.abs(p - 500) > 3);
            let dev = 0, at = -1;
            maj.steps.forEach((s, k) => {
              const nmin = min.steps.filter(q => q.cycle < s.cycle + 4000).length;
              const d = Math.abs(nmin - (k + 1) * dMin / nM);
              if (d > dev) { dev = d; at = k + 1; }
            });
            return [
              [m.px.pos === dx && m.py.pos === dy, 'Posizione finale (dx, dy)', `(${m.px.pos}, ${m.py.pos})`],
              [badPer === undefined && maj.steps.length === nM, 'Asse principale: un passo ogni 500 µs ± 3', badPer === undefined ? `${maj.steps.length} passi` : P.fmt(badPer, 1) + ' µs'],
              [dev <= 1, 'Asse secondario sempre entro 1 passo dalla retta ideale', at < 0 ? 'scarto 0' : `scarto massimo ${P.fmt(dev, 2)} al passo ${at}`],
              [m.debugOut.includes(1), 'Fine movimento segnalata (GPIOR0 = 1)', m.debugOut.includes(1) ? 'sì' : 'no'],
            ];
          },
        };
      }),
      hints: ['Prima scegli l\'asse principale (quello con |d| maggiore) e fissa i versi su DIR; poi un timer a 500 µs genera i tick.', 'Bresenham: err parte da dM/2; a ogni tick passo sull\'asse principale, err += dm; se err >= dM allora err −= dM e passo anche sul secondario, nello stesso impulso.', 'ISR(TIMER1_COMPA_vect): if (i >= dM) { TIMSK1 = 0; GPIOR0 = 1; return; } s = bitM; err += dm; if (err >= dM) { err −= dM; s |= bitm; } PORTD |= s; i++; _delay_us(2); PORTD &= ~s; — con OCR1A = 999, CTC, prescaler 8.'],
      explain: 'È il cuore di un interpolatore lineare CNC: solo somme e confronti, nessuna divisione nel tick. Un controllo vero aggiunge la rampa trapezoidale sulla frequenza del tick (lungo la traiettoria, non per singolo asse) e una coda di segmenti, così da non fermarsi a ogni spigolo.',
    },
  ],
  lab: {
    needs: ['arduino-uno', 'driver-motore', 'stepper', 'alimentatore', 'microinterruttore', 'breadboard'],
    safety: ['Regola il limite di corrente del driver (trimmer) secondo il suo datasheet prima di collegare il motore.', 'Mai scollegare il motore con il driver alimentato: la sovratensione dell\'induttanza può distruggere il driver.', 'Alimentazione del motore separata (8–24 V a seconda del driver), condensatore elettrolitico vicino al modulo, masse in comune.', 'Il finecorsa è un microinterruttore verso GND con pull-up: nessuna tensione esterna sul pin.'],
    steps: ['Collega STEP a D2, DIR a D5, il finecorsa fra D8 e GND.', 'Carica la soluzione di a04-write e osserva il motore accelerare e frenare; aumenta TACC finché il motore perde passi o si blocca.', 'Carica la soluzione dell\'homing, metti un segno sull\'albero e ripeti l\'homing cinque volte partendo da punti diversi.', 'Misura lo scarto massimo della posizione finale fra le prove.'],
    measure: [{ key: 'scarto', label: 'Scarto massimo della posizione finale fra le prove', unit: 'gradi' }],
    compare: m => [`Un passo intero vale 1,8°: lo scarto misurato corrisponde a ${(m.scarto / 1.8).toFixed(1)} passi. Con un homing ripetibile deve restare sotto un passo; di più indica rimbalzi non filtrati o passi persi durante la ricerca.`],
  },
  next: 'r01–r04 affrontano i tempi: quanto presto un interrupt viene servito, come convivono più compiti periodici, perché le variabili condivise con le ISR richiedono sezioni critiche. i03 riprende assi e anelli nella simulazione di una macchina.',
});

})(typeof globalThis !== 'undefined' ? globalThis : this);
