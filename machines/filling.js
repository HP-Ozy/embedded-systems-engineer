// Progetto 6 — Riempitrice automatica: nastro a passo, sensore di presenza, valvola di riempimento,
// sensore di livello analogico, serbatoio con minimo, troppo pieno, sequenza, allarmi e interblocchi.
// SIMULAZIONE DIDATTICA: nastro senza inerzia, portata costante per scenario, livello misurato senza
// ritardo con un piccolo rumore deterministico, liquido senza onde né schiuma.
'use strict';
(function (G) {
const ESE = G.ESE;
const { rng, stateHistory, stateAt } = ESE.machines;

const F = { station: 300, win: 4, nozzle: 6, gap: 150, v: 80, exit: 520 };

class Filler extends ESE.Plant {
  init(m) {
    const o = this.opts;
    this.flow = o.flow || 0.25;                  // frazione della bottiglia riempita al secondo
    this.tank = o.tank === undefined ? 1 : o.tank; this.perBottle = o.perBottle || 0.04;
    this.bottles = []; this.done = []; this.spill = 0; this.nextId = 0; this.belt = 0;
    this.noise = rng(o.seed || 1); this.estopOk = true; this.clog = false;
    for (let i = 0; i < (o.n || 6); i++) this.bottles.push({ id: ++this.nextId, x: 120 - i * F.gap, level: 0 });
    m.drive('D11', 1); m.drive('D12', 1); m.drive('D4', 0);
    m.analog[0] = () => this.levelVolts();
    for (const [at, f] of o.actions || []) m.atMs(at, () => f(this));
  }
  press(name, down) {
    if (name === 'START') this.m.drive('D10', down ? 0 : null);
    if (name === 'STOP') this.m.drive('D11', down ? 0 : 1);
    if (name === 'ESTOP') { this.estopOk = !down; this.m.drive('D12', down ? 0 : 1); this.note(down ? 'arresto di emergenza premuto' : 'arresto di emergenza sbloccato'); }
  }
  tapStart(atMs) { this.m.press('D10', atMs, { bounces: 3, holdMs: 120 }); }
  underNozzle() { return this.bottles.find(b => Math.abs(b.x - F.station) <= F.nozzle); }
  levelVolts() { const b = this.bottles.find(x => Math.abs(x.x - F.station) <= 15); const lv = b ? b.level : 0; return 0.5 + 4.0 * Math.min(1.1, lv) + (this.noise() - 0.5) * 0.02; }
  step(dt) {
    const m = this.m, run = this.out('D8') && this.estopOk, valve = this.out('D7') && this.estopOk;
    if (run) { const dx = F.v * dt; this.belt += dx; for (const b of this.bottles) b.x += dx; }
    if (valve) {
      const b = this.underNozzle();
      const flow = this.clog || this.tank <= 0 ? 0 : this.flow * dt;
      if (flow > 0) {
        this.tank = Math.max(0, this.tank - flow * this.perBottle);
        if (b && !run) { b.level += flow; if (b.level > 1) { this.spill += b.level - 1; b.level = 1; if (!b.over) { b.over = true; this.note(`bottiglia ${b.id} traboccata`); } } }
        else { this.spill += flow; if (!this.spilled) { this.spilled = true; this.note('liquido versato fuori dalla bottiglia'); } }
      }
    }
    for (const b of this.bottles) if (b.x >= F.exit && !b.out) { b.out = true; this.done.push(b); this.note(`bottiglia ${b.id} uscita al ${Math.round(b.level * 100)} %`); }
    this.bottles = this.bottles.filter(b => !b.out);
    m.drive('D2', this.bottles.some(b => Math.abs(b.x - F.station) <= F.win) ? 0 : 1);
    m.drive('D3', this.tank > 0.1 ? 1 : 0);          // minimo serbatoio: 1 = livello sufficiente
    m.drive('D4', this.spill > 0.02 ? 1 : 0);        // sensore di liquido sul fondo della macchina
  }
  draw(s) {
    const W = 640, k = [], sx = x => 40 + x / F.exit * 540;
    k.push(s('rect', { x: 30, y: 170, width: 560, height: 12, rx: 6, fill: '#2b3238' }));
    k.push(s('rect', { x: sx(F.station) - 40, y: 10, width: 80, height: 60, fill: '#1c2a33', stroke: '#4cc3ff' }), s('rect', { x: sx(F.station) - 40, y: 10 + 60 * (1 - this.tank), width: 80, height: 60 * this.tank, fill: '#2a7fb0' }), s('text', { x: sx(F.station) + 46, y: 30, class: 'lbl' }, `serbatoio ${Math.round(this.tank * 100)} %`));
    const valve = this.out('D7');
    k.push(s('rect', { x: sx(F.station) - 4, y: 70, width: 8, height: 30, fill: valve ? '#4cc3ff' : '#444' }), s('text', { x: sx(F.station) + 10, y: 92, class: 'lbl' }, valve ? 'valvola aperta' : 'valvola chiusa'));
    if (valve && this.tank > 0 && !this.clog) k.push(s('line', { x1: sx(F.station), x2: sx(F.station), y1: 100, y2: 165, stroke: '#4cc3ff', 'stroke-width': 3 }));
    for (const b of this.bottles) { const x = sx(b.x) - 12; k.push(s('rect', { x, y: 110, width: 24, height: 60, fill: 'none', stroke: '#cfd8df' }), s('rect', { x: x + 1, y: 110 + 60 * (1 - b.level), width: 22, height: 60 * b.level, fill: b.over ? '#ff6464' : '#2a7fb0' })); }
    k.push(s('line', { x1: sx(F.station), x2: sx(F.station), y1: 186, y2: 196, stroke: this.m.level('D2') === 0 ? '#ff6464' : '#39d98a', 'stroke-width': 3 }), s('text', { x: sx(F.station) - 20, y: 210, class: 'lbl' }, 'B1 presenza'));
    const last = this.done.slice(-4).map(b => Math.round(b.level * 100) + ' %').join(', ');
    k.push(s('text', { x: 40, y: 236, class: 'lbl' }, `livello misurato ${this.levelVolts().toFixed(2)} V · uscite ${this.done.length}${last ? ' (' + last + ')' : ''} · versato ${Math.round(this.spill * 100)} %`));
    return s('svg', { viewBox: `0 0 ${W} 250`, class: 'plant' }, k);
  }
}

const PREAMBLE = `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

/* Mappa degli ingressi e delle uscite (Arduino Uno)
 *  D2  B1    presenza bottiglia sotto l'ugello   0 = bottiglia in posizione
 *  D3  LSL   minimo del serbatoio                1 = livello sufficiente
 *  D4  LSH   liquido sul fondo (perdita)         1 = liquido rilevato
 *  A0  LT    livello nella bottiglia             0,5 V = vuota ... 4,5 V = piena (ratiometrico)
 *  D10 START (NA, 0 = premuto)   D11 STOP (NC)   D12 ESTOP (1 = catena chiusa)
 *  D8  M1    nastro              D7  Y1   valvola di riempimento
 *  D13 H1    verde               A1  H2   rossa
 * Stati in GPIOR0: 0 FERMO, 1 AVANZAMENTO, 2 RIEMPIMENTO, 3 SGOCCIOLAMENTO, 4 USCITA, 5 ALLARME
 */
#define ST_FERMO 0
#define ST_AVANZA 1
#define ST_RIEMPI 2
#define ST_SGOCCIOLA 3
#define ST_USCITA 4
#define ST_ALLARME 5

volatile uint32_t ms_count;
ISR(TIMER0_COMPA_vect) { ms_count++; }
static uint32_t millis(void) { uint32_t t; uint8_t s = SREG; cli(); t = ms_count; SREG = s; return t; }

static uint16_t adc_read(void) {
    ADCSRA |= (1 << ADSC);
    while (ADCSRA & (1 << ADSC)) { }
    return ADC;
}
`;

const SOLUTION = PREAMBLE + `
/* 90 %: 0,5 V + 4 V * 0,9 = 4,1 V  ->  4,1 / 5 * 1024 = 839 */
#define LIVELLO_OBIETTIVO 839
#define TEMPO_MAX_RIEMPIMENTO 6000
#define PRESENTE()  ((PIND & (1 << PD2)) == 0)
#define SERBATOIO_OK() ((PIND & (1 << PD3)) != 0)
#define PERDITA()   ((PIND & (1 << PD4)) != 0)
#define START_RAW() ((PINB & (1 << PB2)) == 0)
#define STOP_OK()   ((PINB & (1 << PB3)) != 0)
#define ESTOP_OK()  ((PINB & (1 << PB4)) != 0)

static uint8_t state;
static uint32_t t_state;

static void nastro(uint8_t on) { if (on) PORTB |= (1 << PB0); else PORTB &= ~(1 << PB0); }
static void valvola(uint8_t on) { if (on) PORTD |= (1 << PD7); else PORTD &= ~(1 << PD7); }
static void enter(uint8_t s, uint32_t t) {
    state = s; t_state = t; GPIOR0 = s;
    nastro(s == ST_AVANZA || s == ST_USCITA);
    valvola(s == ST_RIEMPI);
    if (s == ST_FERMO || s == ST_ALLARME) PORTB &= ~(1 << PB5); else PORTB |= (1 << PB5);
    if (s == ST_ALLARME) PORTC |= (1 << PC1); else PORTC &= ~(1 << PC1);
}

int main(void) {
    DDRB = (1 << PB0) | (1 << PB5); DDRD = (1 << PD7); DDRC = (1 << PC1);
    PORTB = (1 << PB2);
    ADMUX = (1 << REFS0);                                         /* AVcc, canale 0 */
    ADCSRA = (1 << ADEN) | (1 << ADPS2) | (1 << ADPS1) | (1 << ADPS0); /* 125 kHz */
    TCCR0A = (1 << WGM01); OCR0A = 249; TCCR0B = (1 << CS01) | (1 << CS00); TIMSK0 = (1 << OCIE0A);
    sei();
    enter(ST_FERMO, 0);
    uint8_t raw_prev = 0, stable = 0; uint32_t changed = 0;
    while (1) {
        uint32_t t = millis();
        uint8_t raw = START_RAW(), start = 0;
        if (raw != raw_prev) { raw_prev = raw; changed = t; }
        if (t - changed >= 20 && raw != stable) { stable = raw; start = raw; }

        if (state != ST_ALLARME && (!ESTOP_OK() || PERDITA())) { enter(ST_ALLARME, t); continue; }
        if (state != ST_FERMO && state != ST_ALLARME && !STOP_OK()) { enter(ST_FERMO, t); continue; }
        switch (state) {
        case ST_FERMO:
            if (start && STOP_OK() && ESTOP_OK() && SERBATOIO_OK()) enter(PRESENTE() ? ST_RIEMPI : ST_AVANZA, t);
            break;
        case ST_AVANZA:
            if (PRESENTE()) enter(ST_RIEMPI, t);
            break;
        case ST_RIEMPI:
            if (!SERBATOIO_OK() || t - t_state > TEMPO_MAX_RIEMPIMENTO) { enter(ST_ALLARME, t); break; }
            if (adc_read() >= LIVELLO_OBIETTIVO) enter(ST_SGOCCIOLA, t);
            break;
        case ST_SGOCCIOLA:
            if (t - t_state >= 300) enter(ST_USCITA, t);
            break;
        case ST_USCITA:
            if (!PRESENTE() && t - t_state > 50) enter(ST_AVANZA, t);
            break;
        case ST_ALLARME:
            if (start && ESTOP_OK() && !PERDITA()) enter(ST_FERMO, t);
            break;
        }
    }
}
`;

const STARTER = PREAMBLE + `
int main(void) {
    DDRB = (1 << PB0) | (1 << PB5); DDRD = (1 << PD7); DDRC = (1 << PC1);
    PORTB = (1 << PB2);
    TCCR0A = (1 << WGM01); OCR0A = 249; TCCR0B = (1 << CS01) | (1 << CS00); TIMSK0 = (1 << OCIE0A);
    sei();
    GPIOR0 = ST_FERMO;
    while ((PINB & (1 << PB2)) != 0) { }   /* aspetta START */
    while (1) {
        /* Versione a tempo del collega: riempie per 3,6 s, qualunque sia la portata. */
        PORTB |= (1 << PB0);
        while ((PIND & (1 << PD2)) != 0) { }
        PORTB &= ~(1 << PB0);
        PORTD |= (1 << PD7);
        uint32_t t0 = millis(); while (millis() - t0 < 3600) { }
        PORTD &= ~(1 << PD7);
        PORTB |= (1 << PB0);
        while ((PIND & (1 << PD2)) == 0) { }
    }
}
`;

const fmtMs = v => v === null ? 'mai' : ESE.probe.fmt(v, 1) + ' ms';
const filled = p => [...p.done, ...p.bottles.filter(b => b.x > F.station + 20)];
const okLevels = (p, n) => { const f = filled(p); const bad = f.filter(b => b.level < 0.86 || b.level > 0.95); return [f.length >= n && bad.length === 0, `Almeno ${n} bottiglie riempite, tutte fra 86 % e 95 %`, f.map(b => Math.round(b.level * 100) + ' %').join(', ') || 'nessuna']; };

ESE.machine({
  id: 'filling', project: 6, title: 'Riempitrice automatica', en: 'Automated filling machine',
  requires: ['p06', 'f01', 's02'],
  text: `Un nastro porta bottiglie vuote sotto l'ugello. Il firmware ferma il nastro quando la bottiglia è in posizione, apre la valvola, misura il livello con un sensore analogico e chiude al 90 %, attende lo sgocciolamento e fa avanzare la bottiglia piena.

## Requisiti
- **R1** START (con antirimbalzo) avvia il ciclo solo se STOP, emergenza e minimo del serbatoio sono a posto.
- **R2** Ogni bottiglia esce piena fra l'86 % e il 95 %, **qualunque sia la portata** della valvola (varia da uno scenario all'altro: un riempimento a tempo non funziona).
- **R3** La valvola si apre solo con il nastro fermo e la bottiglia in posizione: nessuna goccia fuori dalla bottiglia.
- **R4** Se il livello non arriva all'obiettivo entro 6 s (ugello otturato) o il serbatoio scende sotto il minimo, valvola chiusa e ALLARME.
- **R5** Emergenza o liquido sul fondo (LSH): valvola chiusa e nastro fermo entro 10 ms, stato ALLARME, riarmo con START.
- **R6** Lo stato corrente va scritto in GPIOR0 a ogni cambio (codici nell'intestazione del firmware).`,
  io: [['D2', 'in', 'B1', 'presenza bottiglia (0 = in posizione)'], ['D3', 'in', 'LSL', 'minimo serbatoio (1 = ok)'], ['D4', 'in', 'LSH', 'liquido sul fondo (1 = perdita)'], ['A0', 'in', 'LT', 'livello 0,5–4,5 V'],
    ['D10', 'in', 'START', 'NA verso GND'], ['D11', 'in', 'STOP', 'NC'], ['D12', 'in', 'ESTOP', 'catena di emergenza'], ['D8', 'out', 'M1', 'nastro'], ['D7', 'out', 'Y1', 'valvola'], ['D13', 'out', 'H1', 'verde'], ['A1', 'out', 'H2', 'rossa']],
  states: [{ code: 0, name: 'FERMO' }, { code: 1, name: 'AVANZA' }, { code: 2, name: 'RIEMPI' }, { code: 3, name: 'SGOCCIOLA' }, { code: 4, name: 'USCITA' }, { code: 5, name: 'ALLARME' }],
  transitions: [[0, 1, 'START'], [1, 2, 'B1'], [2, 3, 'livello'], [3, 4, '300 ms'], [4, 1, 'B1 libero'], [2, 5, 'timeout'], [5, 0, 'riarmo']],
  hmi: ['START', 'STOP', 'ESTOP'],
  faults: [
    { id: 'clog', label: 'Ottura l\'ugello', apply: p => { p.clog = true; } },
    { id: 'unclog', label: 'Pulisci l\'ugello', apply: p => { p.clog = false; } },
    { id: 'tank', label: 'Svuota il serbatoio', apply: p => { p.tank = 0.08; } },
    { id: 'refill', label: 'Riempi il serbatoio', apply: p => { p.tank = 1; } },
  ],
  plant: opts => new Filler(opts),
  demo: { n: 30, flow: 0.3 },
  starter: STARTER, solution: SOLUTION, compareRef: false,
  scenarios: [
    {
      name: 'Portata normale, 4 bottiglie', ms: 24000,
      setup: m => { const p = new Filler({ flow: 0.3, n: 6, seed: 3 }).attach(m); p.tapStart(100); },
      check: m => { const p = m.plant; return [okLevels(p, 4), [p.spill === 0, 'R3: nessun liquido versato', Math.round(p.spill * 1000) / 10 + ' %'], [stateHistory(m).some(x => x.v === 2) && stateHistory(m).some(x => x.v === 3), 'R6: stati RIEMPI e SGOCCIOLA registrati', stateHistory(m).map(x => x.v).slice(0, 12).join(' → ')]]; },
    },
    {
      name: 'Portata ridotta del 40 %', ms: 26000,
      setup: m => { const p = new Filler({ flow: 0.18, n: 6, seed: 9 }).attach(m); p.tapStart(100); },
      check: m => { const p = m.plant; return [okLevels(p, 3), [p.spill === 0, 'R3: nessun liquido versato', Math.round(p.spill * 1000) / 10 + ' %']]; },
    },
    {
      name: 'Portata alta', ms: 17500,
      setup: m => { const p = new Filler({ flow: 0.5, n: 6, seed: 5 }).attach(m); p.tapStart(100); },
      check: m => { const p = m.plant; return [okLevels(p, 4), [p.spill === 0, 'R3: nessun liquido versato', Math.round(p.spill * 1000) / 10 + ' %']]; },
    },
    {
      name: 'Ugello otturato', ms: 12000,
      setup: m => { const p = new Filler({ flow: 0.3, n: 4, seed: 2, actions: [[4500, x => { x.clog = true; x.note('ugello otturato'); }]] }).attach(m); p.tapStart(100); },
      check: m => {
        const al = stateHistory(m).find(x => x.v === 5);
        return [[!!al, 'R4: ALLARME per riempimento troppo lungo', al ? `a ${ESE.probe.fmt(al.ms / 1000, 2)} s` : 'mai'], [ESE.probe.levelAt(m, 'D7', 11900) === 0, 'R4: valvola chiusa in allarme', String(ESE.probe.levelAt(m, 'D7', 11900))], [ESE.probe.levelAt(m, 'C1', 11900) === 1, 'Lampada rossa accesa', String(ESE.probe.levelAt(m, 'C1', 11900))]];
      },
    },
    {
      name: 'Serbatoio quasi vuoto', ms: 12000,
      setup: m => { const p = new Filler({ flow: 0.3, n: 6, seed: 4, tank: 0.16 }).attach(m); p.tapStart(100); },
      check: m => {
        const p = m.plant, al = stateHistory(m).find(x => x.v === 5);
        return [[!!al, 'R4: ALLARME al minimo del serbatoio', al ? `a ${ESE.probe.fmt(al.ms / 1000, 2)} s` : 'mai'], [ESE.probe.levelAt(m, 'D7', 11900) === 0, 'Valvola chiusa', String(ESE.probe.levelAt(m, 'D7', 11900))], [p.spill === 0, 'Nessun liquido versato', String(p.spill)]];
      },
    },
    {
      name: 'Emergenza durante il riempimento', ms: 9000,
      setup: m => { const p = new Filler({ flow: 0.2, n: 4, seed: 6 }).attach(m); p.tapStart(100); m.atMs(3500, () => p.press('ESTOP', true)); m.atMs(5000, () => p.press('ESTOP', false)); },
      check: m => {
        const v = ESE.machines.edgeAfter(m, 'D7', 3500, 0), wasOpen = ESE.probe.levelAt(m, 'D7', 3499) === 1;
        return [[wasOpen, 'La valvola era aperta al momento dell\'emergenza (condizione della prova)', String(wasOpen)],
          [v !== null && v - 3500 <= 10, 'R5: valvola chiusa entro 10 ms', fmtMs(v === null ? null : v - 3500)],
          [stateAt(m, 3520) === 5 && stateAt(m, 8900) === 5, 'R5: ALLARME, nessuna ripartenza senza riarmo', `${stateAt(m, 3520)} / ${stateAt(m, 8900)}`]];
      },
    },
  ],
});
})(typeof globalThis !== 'undefined' ? globalThis : this);
