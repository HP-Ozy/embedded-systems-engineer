// Progetto 4 — Nastro trasportatore con rilevamento, smistamento e diagnostica.
// SIMULAZIONE DIDATTICA: cinematica del nastro al primo ordine, prodotti rigidi, fotocellule e sensore
// di altezza ideali, spintore istantaneo. Nessuna funzione di sicurezza reale è affidata al firmware:
// nell'impianto modellato l'arresto di emergenza toglie potenza al motore anche se il firmware sbaglia,
// come farebbe un relè di sicurezza; il firmware lo deve comunque riconoscere e gestire.
'use strict';
(function (G) {
const ESE = G.ESE;
const { rng, stateHistory, stateAt } = ESE.machines;

// Geometria in millimetri
const L = { pe1: 40, pe2: 300, push: 300, pushWin: 15, end: 520, len: 30, vmax: 100, tau: 0.15 };

class Conveyor extends ESE.Plant {
  init(m) {
    const o = this.opts;
    this.v = 0; this.belt = 0; this.items = []; this.binA = []; this.binB = []; this.spawned = 0;
    this.schedule = (o.products || []).slice();           // [{ t, tall }]
    this.estopOk = true; this.stopOk = true; this.startPressed = false; this.jamAt = o.jamAt;
    this.pushTime = 0; this.motorPowered = false; this.runCmdTime = 0;
    m.drive('D11', 1); m.drive('D12', 1);                // STOP (NC) e catena di emergenza chiusi: livello 1
    m.drive('D2', 1); m.drive('D3', 1); m.drive('D4', 0); // fotocellule libere (uscita NPN: 0 = interrotta)
    for (const [at, f] of o.actions || []) m.atMs(at, () => f(this));
  }
  press(name, down) {
    const m = this.m;
    if (name === 'START') { this.startPressed = down; m.drive('D10', down ? 0 : null); }
    if (name === 'STOP') { this.stopOk = !down; m.drive('D11', down ? 0 : 1); }
    if (name === 'ESTOP') { this.estopOk = !down; m.drive('D12', down ? 0 : 1); this.note(down ? 'arresto di emergenza premuto' : 'arresto di emergenza sbloccato'); }
  }
  // Pulsante START con rimbalzi meccanici, come un contatto vero
  tapStart(atMs) { this.m.press('D10', atMs, { bounces: 3, holdMs: 120 }); }
  step(dt) {
    const m = this.m;
    const run = this.out('D8');
    this.motorPowered = run && this.estopOk;             // il relè di sicurezza taglia la potenza
    const target = this.motorPowered ? L.vmax : 0;
    this.v += (target - this.v) * (1 - Math.exp(-dt / L.tau));
    const dx = this.v * dt; this.belt += dx;
    // nuovi prodotti all'ingresso, se c'è spazio
    const now = this.t * 1000;
    while (this.schedule.length && this.schedule[0].t <= now && !this.items.some(p => p.x < L.len * 2)) {
      const p = this.schedule.shift(); this.items.push({ id: ++this.spawned, x: 0, tall: p.tall, jam: this.spawned === this.jamAt }); }
    // i prodotti non si attraversano: chi segue si accoda dietro a quello davanti (anche se è inceppato)
    const order = this.items.slice().sort((a, b) => b.x - a.x);
    order.forEach((p, i) => {
      if (p.jam && p.x >= 180) { if (!p.jammed) { p.jammed = true; this.note(`prodotto ${p.id} inceppato a 180 mm`); } return; }
      const ahead = order[i - 1];
      p.x = ahead ? Math.min(p.x + dx, Math.max(p.x, ahead.x - L.len - 2)) : p.x + dx;
    });
    // spintore: espelle il prodotto che si trova davanti
    const push = this.out('D7');
    if (push) this.pushTime += dt; else this.pushTime = 0;
    if (push) for (const p of this.items) if (Math.abs(p.x + L.len / 2 - L.push) <= L.pushWin && !p.out) { p.out = 'B'; this.binB.push(p); this.note(`prodotto ${p.id} (${p.tall ? 'alto' : 'basso'}) spinto nel contenitore B`); }
    for (const p of this.items) if (!p.out && p.x >= L.end) { p.out = 'A'; this.binA.push(p); this.note(`prodotto ${p.id} (${p.tall ? 'alto' : 'basso'}) arrivato nel contenitore A`); }
    this.items = this.items.filter(p => !p.out);
    // sensori
    const at = x => this.items.find(p => p.x <= x && p.x + L.len >= x);
    m.drive('D2', at(L.pe1) ? 0 : 1);
    const s2 = at(L.pe2);
    m.drive('D3', s2 ? 0 : 1);
    m.drive('D4', s2 && s2.tall ? 1 : 0);
  }
  clearJam() { for (const p of this.items) if (p.jam) { p.jam = false; p.jammed = false; p.out = 'X'; this.note(`prodotto ${p.id} rimosso dall'operatore`); } this.items = this.items.filter(p => !p.out); }
  // Prodotti smistati male
  errors() { return [...this.binA.filter(p => p.tall), ...this.binB.filter(p => !p.tall)]; }
  draw(s) {
    const W = 640, sx = x => 40 + x / L.end * 540, k = [];
    k.push(s('rect', { x: 30, y: 120, width: 560, height: 16, rx: 8, fill: '#2b3238', stroke: '#4a555f' }));
    for (let i = 0; i < 28; i++) { const x = 40 + ((i * 20 + this.belt * 540 / L.end) % 560); k.push(s('line', { x1: x, x2: x, y1: 122, y2: 134, stroke: '#3d4852' })); }
    k.push(s('circle', { cx: 38, cy: 128, r: 12, fill: this.motorPowered ? '#39d98a' : '#555', stroke: '#222' }), s('text', { x: 20, y: 160, class: 'lbl' }, 'M1 ' + (this.motorPowered ? 'in moto' : 'fermo')));
    for (const p of this.items) { const h = p.tall ? 46 : 24; k.push(s('rect', { x: sx(p.x), y: 120 - h, width: L.len / L.end * 540, height: h, fill: p.jammed ? '#ff6464' : p.tall ? '#4cc3ff' : '#f2b01e', stroke: '#111' })); }
    const beam = (x, on, lbl) => [s('line', { x1: sx(x), x2: sx(x), y1: 40, y2: 118, stroke: on ? '#ff6464' : '#39d98a', 'stroke-dasharray': '4 3' }), s('text', { x: sx(x) - 14, y: 34, class: 'lbl' }, lbl)];
    k.push(...beam(L.pe1, this.m.level('D2') === 0, 'FC1'), ...beam(L.pe2, this.m.level('D3') === 0, 'FC2+H'));
    const push = this.out('D7');
    k.push(s('rect', { x: sx(L.push) - 10, y: push ? 150 : 172, width: 20, height: 22, fill: push ? '#d68cff' : '#5a4a66' }), s('text', { x: sx(L.push) - 20, y: 212, class: 'lbl' }, 'spintore Y1'));
    k.push(s('rect', { x: sx(L.push) - 30, y: 60, width: 60, height: 0 }));
    k.push(s('text', { x: sx(L.push) + 30, y: 200 }, `B: ${this.binB.length}`), s('text', { x: 590, y: 160 }, `A: ${this.binA.length}`));
    const err = this.errors().length;
    k.push(s('text', { x: 40, y: 236, class: 'lbl' }, `velocità ${this.v.toFixed(0)} mm/s · prodotti entrati ${this.spawned} · smistati male ${err}`));
    return s('svg', { viewBox: `0 0 ${W} 250`, class: 'plant' }, k);
  }
}

// Sequenza di prodotti di uno scenario: istanti di arrivo e tipo, da un seme
function products(seed, n, every) { const r = rng(seed); const out = []; let t = 400; for (let i = 0; i < n; i++) { out.push({ t, tall: r() < 0.5 }); t += every + Math.floor(r() * every * 0.5); } return out; }

const PREAMBLE = `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

/* Mappa degli ingressi e delle uscite (Arduino Uno)
 *  D2  FC1   fotocellula ingresso       0 = prodotto davanti
 *  D3  FC2   fotocellula smistamento    0 = prodotto davanti
 *  D4  H     sensore di altezza         1 = prodotto alto davanti a FC2
 *  D10 START pulsante NA                0 = premuto (usa il pull-up interno)
 *  D11 STOP  pulsante NC                1 = a riposo, 0 = premuto o filo interrotto
 *  D12 ESTOP catena di emergenza        1 = chiusa, 0 = emergenza
 *  D8  M1    comando marcia motore      1 = marcia
 *  D7  Y1    spintore                   1 = fuori
 *  D13 H1    lampada verde (in marcia)
 *  A1  H2    lampada rossa (allarme)
 * Stati (scritti in GPIOR0 a ogni cambio): 0 FERMO, 1 MARCIA, 2 ALLARME
 */
#define ST_FERMO   0
#define ST_MARCIA  1
#define ST_ALLARME 2

volatile uint32_t ms_count;
ISR(TIMER0_COMPA_vect) { ms_count++; }
static uint32_t millis(void) { uint32_t t; uint8_t s = SREG; cli(); t = ms_count; SREG = s; return t; }
`;

const SOLUTION = PREAMBLE + `
#define FC1()      ((PIND & (1 << PD2)) == 0)
#define FC2()      ((PIND & (1 << PD3)) == 0)
#define ALTO()     ((PIND & (1 << PD4)) != 0)
#define START_RAW() ((PINB & (1 << PB2)) == 0)
#define STOP_OK()  ((PINB & (1 << PB3)) != 0)
#define ESTOP_OK() ((PINB & (1 << PB4)) != 0)

static uint8_t state;
static uint32_t fifo[8];
static uint8_t head, tail, count;

static void enter(uint8_t s) {
    state = s; GPIOR0 = s;
    if (s == ST_MARCIA) { PORTB |= (1 << PB0) | (1 << PB5); PORTC &= ~(1 << PC1); }
    else { PORTB &= ~((1 << PB0) | (1 << PB5)); }
    if (s == ST_ALLARME) { PORTC |= (1 << PC1); PORTD &= ~(1 << PD7); count = 0; head = tail = 0; }
    if (s == ST_FERMO) PORTC &= ~(1 << PC1);
}

int main(void) {
    DDRB = (1 << PB0) | (1 << PB5);
    DDRD = (1 << PD7);
    DDRC = (1 << PC1);
    PORTB = (1 << PB2);                       /* pull-up su START */
    TCCR0A = (1 << WGM01); OCR0A = 249;       /* CTC, 16 MHz / 64 / 250 = 1 kHz */
    TCCR0B = (1 << CS01) | (1 << CS00);
    TIMSK0 = (1 << OCIE0A);
    sei();
    enter(ST_FERMO);

    uint8_t raw_prev = 0, start_stable = 0, fc1_prev = 0, fc2_prev = 0, pushing = 0;
    uint32_t changed = 0, push_end = 0;
    while (1) {
        uint32_t t = millis();
        /* START con antirimbalzo: valido se stabile per 20 ms */
        uint8_t raw = START_RAW();
        uint8_t start_edge = 0;
        if (raw != raw_prev) { raw_prev = raw; changed = t; }
        if (t - changed >= 20 && raw != start_stable) { start_stable = raw; if (raw) start_edge = 1; }
        uint8_t fc1 = FC1(), fc2 = FC2();

        if (!ESTOP_OK() && state != ST_ALLARME) enter(ST_ALLARME);
        switch (state) {
        case ST_FERMO:
            if (start_edge && STOP_OK() && ESTOP_OK()) {
                uint8_t i; for (i = 0; i < 8; i++) fifo[i] = t;   /* il nastro riparte: i tempi ripartono */
                enter(ST_MARCIA);
            }
            break;
        case ST_MARCIA:
            if (!STOP_OK()) { enter(ST_FERMO); break; }
            if (fc1 && !fc1_prev && count < 8) { fifo[head] = t; head = (head + 1) & 7; count++; }
            if (fc2 && !fc2_prev) {
                if (count) { tail = (tail + 1) & 7; count--; }
                if (ALTO()) { PORTD |= (1 << PD7); pushing = 1; push_end = t + 200; }
            }
            if (count && t - fifo[tail] > 4000) enter(ST_ALLARME);
            break;
        case ST_ALLARME:
            if (start_edge && ESTOP_OK() && STOP_OK()) enter(ST_FERMO);
            break;
        }
        if (pushing && (int32_t)(t - push_end) >= 0) { PORTD &= ~(1 << PD7); pushing = 0; }
        fc1_prev = fc1; fc2_prev = fc2;
    }
}
`;

const STARTER = PREAMBLE + `
static uint8_t state;

int main(void) {
    DDRB = (1 << PB0) | (1 << PB5);
    DDRD = (1 << PD7);
    DDRC = (1 << PC1);
    PORTB = (1 << PB2);
    TCCR0A = (1 << WGM01); OCR0A = 249;
    TCCR0B = (1 << CS01) | (1 << CS00);
    TIMSK0 = (1 << OCIE0A);
    sei();
    state = ST_FERMO; GPIOR0 = state;

    while (1) {
        /* Prima versione del collega: parte con START e non si ferma più.
         * Mancano: STOP, emergenza, smistamento, inceppamento, antirimbalzo. */
        if ((PINB & (1 << PB2)) == 0) {
            state = ST_MARCIA; GPIOR0 = state;
            PORTB |= (1 << PB0) | (1 << PB5);
        }
    }
}
`;

const P = () => ESE.probe;
const runAfter = (m, ms) => { const e = ESE.machines.edgeAfter(m, 'D8', ms, 1); return e; };
const offAfter = (m, ms) => ESE.machines.edgeAfter(m, 'D8', ms, 0);
const fmtMs = v => v === null ? 'mai' : ESE.probe.fmt(v, 1) + ' ms';

ESE.machine({
  id: 'conveyor', project: 4, title: 'Nastro trasportatore con smistamento', en: 'Automated conveyor belt',
  requires: ['p04', 'f01', 's03'],
  text: `Un nastro porta prodotti alti e bassi. Alla fotocellula FC2 un sensore di altezza riconosce i prodotti alti, che lo spintore Y1 deve espellere nel contenitore B; quelli bassi proseguono fino al contenitore A.

## Requisiti
- **R1** Da FERMO, START (con antirimbalzo) avvia il nastro solo se STOP e catena di emergenza sono a riposo; la lampada verde segnala la marcia.
- **R2** I prodotti alti vanno in B, i bassi in A: nessun errore di smistamento.
- **R3** STOP (contatto NC) ferma il nastro entro 50 ms; un filo interrotto vale come STOP premuto e impedisce l'avvio.
- **R4** L'emergenza porta in ALLARME entro 10 ms: motore fermo, spintore rientrato, lampada rossa accesa. Si esce solo con START a emergenza sbloccata, e si torna in FERMO, non in marcia.
- **R5** Inceppamento: un prodotto visto da FC1 che non arriva a FC2 entro 4 s porta in ALLARME.
- **R6** Il codice dello stato (0 FERMO, 1 MARCIA, 2 ALLARME) va scritto in GPIOR0 a ogni cambio: il pannello lo usa per il diagramma degli stati.

> L'arresto di emergenza vero è un circuito elettromeccanico certificato (relè di sicurezza, categorie della ISO 13849) che toglie potenza indipendentemente dal software. Qui il modello lo rispecchia: il firmware riconosce l'emergenza e gestisce lo stato, ma non è lui a garantire la sicurezza.`,
  io: [['D2', 'in', 'FC1', 'fotocellula ingresso (0 = prodotto)'], ['D3', 'in', 'FC2', 'fotocellula smistamento (0 = prodotto)'], ['D4', 'in', 'H', 'sensore di altezza (1 = alto)'],
    ['D10', 'in', 'START', 'pulsante NA verso GND'], ['D11', 'in', 'STOP', 'pulsante NC (1 = a riposo)'], ['D12', 'in', 'ESTOP', 'catena di emergenza (1 = chiusa)'],
    ['D8', 'out', 'M1', 'marcia motore'], ['D7', 'out', 'Y1', 'spintore'], ['D13', 'out', 'H1', 'lampada verde'], ['A1', 'out', 'H2', 'lampada rossa']],
  states: [{ code: 0, name: 'FERMO' }, { code: 1, name: 'MARCIA' }, { code: 2, name: 'ALLARME' }],
  transitions: [[0, 1, 'START'], [1, 0, 'STOP'], [1, 2, 'emergenza / inceppamento'], [0, 2, 'emergenza'], [2, 0, 'START (reset)']],
  hmi: ['START', 'STOP', 'ESTOP'],
  faults: [
    { id: 'jam', label: 'Inceppa il prossimo prodotto', apply: p => { p.jamAt = p.spawned + 1; } },
    { id: 'clear', label: 'Rimuovi il prodotto inceppato', apply: p => p.clearJam() },
    { id: 'stopwire', label: 'Interrompi il filo dello STOP', apply: p => p.press('STOP', true) },
    { id: 'stopfix', label: 'Ripara il filo dello STOP', apply: p => p.press('STOP', false) },
  ],
  plant: opts => new Conveyor(opts),
  demo: { products: products(7, 40, 900) },
  starter: STARTER, solution: SOLUTION, compareRef: false,
  scenarios: [
    {
      name: 'Avvio, smistamento di 10 prodotti e arresto', ms: 12500,
      setup: m => { const p = new Conveyor({ products: products(11, 10, 750) }).attach(m); p.tapStart(100); m.atMs(12000, () => p.press('STOP', true)); },
      check: m => {
        const p = m.plant, on = runAfter(m, 100), off = offAfter(m, 12000);
        const done = p.binA.length + p.binB.length;
        return [
          [on !== null && on - 100 < 60, 'R1: il motore parte entro 60 ms da START (antirimbalzo compreso)', fmtMs(on === null ? null : on - 100)],
          [m.level('D13') === 0 && ESE.probe.levelAt(m, 'B5', 6000) === 1, 'R1: lampada verde accesa in marcia, spenta da fermo', ESE.probe.levelAt(m, 'B5', 6000) ? 'accesa in marcia' : 'spenta in marcia'],
          [done >= 8, 'Almeno 8 prodotti arrivati a destinazione', String(done)],
          [p.errors().length === 0, 'R2: nessun prodotto smistato male', p.errors().map(x => `${x.id} ${x.tall ? 'alto in A' : 'basso in B'}`).join(', ') || 'nessuno'],
          [off !== null && off - 12000 <= 50, 'R3: STOP ferma il motore entro 50 ms', fmtMs(off === null ? null : off - 12000)],
          [stateAt(m, 6000) === 1 && stateAt(m, 12400) === 0, 'R6: stati in GPIOR0 (1 in marcia, 0 dopo lo STOP)', stateHistory(m).map(x => x.v).join(' → ')],
        ];
      },
    },
    {
      name: 'Arresto di emergenza e riarmo', ms: 8000,
      setup: m => { const p = new Conveyor({ products: products(23, 6, 900) }).attach(m); p.tapStart(100); m.atMs(3000, () => p.press('ESTOP', true)); m.atMs(4000, () => p.press('ESTOP', false)); p.tapStart(4500); p.tapStart(6000); },
      check: m => {
        const off = offAfter(m, 3000), st = stateAt(m, 3010);
        const still = ESE.probe.edges(m, 'B0', 3000, 6000).filter(e => e.level === 1).length === 0;
        return [
          [off !== null && off - 3000 <= 10, 'R4: comando motore a 0 entro 10 ms dall\'emergenza', fmtMs(off === null ? null : off - 3000)],
          [st === 2, 'R4: stato ALLARME entro 10 ms', String(st)],
          [ESE.probe.levelAt(m, 'C1', 3500) === 1, 'R4: lampada rossa accesa in allarme', ESE.probe.levelAt(m, 'C1', 3500) ? 'accesa' : 'spenta'],
          [ESE.probe.levelAt(m, 'D7', 3500) === 0, 'R4: spintore rientrato in allarme', String(ESE.probe.levelAt(m, 'D7', 3500))],
          [still && stateAt(m, 5000) === 0, 'R4: il primo START dopo lo sblocco riporta in FERMO, senza riavviare', `stato a 5 s: ${stateAt(m, 5000)}, ripartenze prima di 6 s: ${still ? 'nessuna' : 'sì'}`],
          [ESE.probe.levelAt(m, 'B0', 7000) === 1, 'Il secondo START riavvia il nastro', String(ESE.probe.levelAt(m, 'B0', 7000))],
        ];
      },
    },
    {
      name: 'Inceppamento del terzo prodotto', ms: 9000,
      setup: m => { new Conveyor({ products: products(5, 6, 700), jamAt: 3 }).attach(m); m.plant.tapStart(100); },
      check: m => {
        const p = m.plant; const jam = p.events.find(e => /inceppato/.test(e.msg));
        const al = ESE.machines.stateHistory(m).find(x => x.v === 2);
        const dt = jam && al ? al.ms - jam.t * 1000 : null;
        return [
          [!!jam, 'Il prodotto si è inceppato (condizione della prova)', jam ? `a ${ESE.probe.fmt(jam.t, 2)} s` : 'no'],
          [al !== undefined && dt !== null && dt > 0 && dt < 4500, 'R5: ALLARME entro 4 s dall\'arrivo previsto a FC2', al ? `${ESE.probe.fmt(dt, 0)} ms dopo l'inceppamento` : 'mai'],
          [ESE.probe.levelAt(m, 'B0', 8900) === 0, 'R5: motore fermo dopo l\'allarme', String(ESE.probe.levelAt(m, 'B0', 8900))],
          [p.errors().length === 0, 'R2: nessun errore di smistamento', String(p.errors().length)],
        ];
      },
    },
    {
      name: 'Filo dello STOP interrotto', ms: 5000,
      setup: m => { const p = new Conveyor({ products: products(3, 3, 800) }).attach(m); p.tapStart(100); m.atMs(2000, () => p.press('STOP', true)); p.tapStart(3000); },
      check: m => {
        const off = offAfter(m, 2000);
        return [
          [off !== null && off - 2000 <= 50, 'R3: il filo interrotto ferma il nastro entro 50 ms', fmtMs(off === null ? null : off - 2000)],
          [ESE.probe.levelAt(m, 'B0', 4900) === 0, 'R3: con il filo interrotto START non riavvia', String(ESE.probe.levelAt(m, 'B0', 4900))],
        ];
      },
    },
  ],
});
})(typeof globalThis !== 'undefined' ? globalThis : this);
