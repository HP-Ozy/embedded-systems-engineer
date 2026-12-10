// Progetto 7 — Macchina da stampa industriale (modello didattico a nastro continuo):
// svolgitore → cilindro di stampa (motore M1 con encoder) → ballerino → avvolgitore (motore M2).
// Il firmware controlla la velocità del nastro, la tensione tramite la posizione del ballerino,
// conta le copie con il sensore dei segni di registro, accetta le ricette via seriale, invia la
// telemetria al pannello, gestisce la rottura del nastro e l'emergenza.
// SIMULAZIONE DIDATTICA: motori del primo ordine, nastro inestensibile, ballerino come accumulo di nastro,
// raggio dell'avvolgitore che cresce con il materiale avvolto. Nessun modello di inchiostro o di registro di colore.
'use strict';
(function (G) {
const ESE = G.ESE;
const { stateHistory, stateAt } = ESE.machines;

const K = { vmax1: 320, tau1: 0.25, w2: 9.0, tau2: 0.2, repeat: 300, mark: 6, dancerMax: 100 };

class Press extends ESE.Plant {
  init(m) {
    const o = this.opts;
    this.v1 = 0; this.v2 = 0; this.web = 0; this.dancer = 50; this.r2 = o.radius || 30; this.broken = false; this.estopOk = true;
    this.pulseAcc = 0; this.marks = 0; this.maxAcc = 0; this.prevV1 = 0; this.vlog = []; this.dlog = [];
    this.encLevel = 0; this.markLeft = 0; this.toMark = K.repeat;
    m.drive('D11', 1); m.drive('D12', 1); m.drive('D2', 0); m.drive('D3', 1);
    m.analog[0] = () => 0.5 + 4.0 * Math.max(0, Math.min(K.dancerMax, this.dancer)) / K.dancerMax;
    for (const [at, f] of o.actions || []) m.atMs(at, () => f(this));
  }
  press(name, down) {
    if (name === 'START') this.m.drive('D7', down ? 0 : null);
    if (name === 'STOP') this.m.drive('D11', down ? 0 : 1);
    if (name === 'ESTOP') { this.estopOk = !down; this.m.drive('D12', down ? 0 : 1); this.note(down ? 'arresto di emergenza premuto' : 'arresto di emergenza sbloccato'); }
  }
  tapStart(atMs) { this.m.press('D7', atMs, { bounces: 2, holdMs: 100 }); }
  // Duty del PWM letto dalla traccia del pin nell'ultimo passo (il motore è un filtro passa-basso).
  // Lettura incrementale: ogni passo esamina solo i fronti nuovi.
  duty(pin, dt) {
    const m = this.m, p = m.pin(pin), to = m.cpu.cycles, from = to - dt * m.fcpu, tr = m.gpio.trace;
    const c = (this.cur = this.cur || {})[pin] = this.cur[pin] || { i: 0, lv: 0, last: -1 };
    if (c.i > tr.length || (c.i > 0 && tr[c.i - 1].cycle !== c.last)) {           // la traccia è stata accorciata
      let lo = 0, hi = tr.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (tr[mid].cycle <= c.last) lo = mid + 1; else hi = mid; } c.i = lo;
    }
    let t = from, high = 0, lv = c.lv;
    for (; c.i < tr.length; c.i++) {
      const e = tr[c.i]; c.last = e.cycle;
      if (e.pin !== p) continue;
      const at = Math.max(e.cycle, from);
      if (lv) high += at - t; t = at; lv = e.level === 1 ? 1 : 0;
    }
    if (lv) high += to - t;
    c.lv = lv;
    return Math.max(0, Math.min(1, high / (to - from)));
  }
  step(dt) {
    const m = this.m, pow = this.estopOk;
    const d1 = pow ? this.duty('D9', dt) : 0, d2 = pow ? this.duty('D10', dt) : 0;
    this.v1 += (K.vmax1 * d1 - this.v1) * (1 - Math.exp(-dt / K.tau1));
    // l'avvolgitore gira a velocità angolare proporzionale al duty: la velocità del nastro cresce con il raggio
    this.v2 += (K.w2 * d2 * this.r2 - this.v2) * (1 - Math.exp(-dt / K.tau2));
    const acc = Math.abs(this.v1 - this.prevV1) / dt; this.prevV1 = this.v1;
    if (this.t > 0.05) this.maxAcc = Math.max(this.maxAcc, acc);
    if (!this.broken) {
      this.dancer += (this.v1 - this.v2) * dt;          // nastro che entra meno nastro avvolto
      if (this.dancer < 0) { this.broken = true; this.note('nastro rotto: tensione eccessiva'); }
      if (this.dancer > K.dancerMax + 20) { this.broken = true; this.note('nastro uscito dal ballerino: tensione nulla'); }
      this.r2 += this.v2 * dt * 0.0015;                  // il rotolo cresce
    } else this.dancer = Math.max(0, this.dancer - 2000 * dt);  // senza nastro il ballerino cade per gravità
    // encoder del cilindro: 1 impulso ogni mm (fronte su D2)
    const dx = this.v1 * dt; this.web += dx; this.pulseAcc += dx * 2;
    while (this.pulseAcc >= 1) { this.pulseAcc -= 1; this.encLevel ^= 1; }
    m.drive('D2', this.encLevel);
    // segni di registro: uno ogni «repeat» mm, finché il nastro è integro
    if (!this.broken && this.v1 > 1) {
      this.toMark -= dx;
      if (this.toMark <= 0) { this.toMark += K.repeat; this.markLeft = K.mark; this.marks++; }
      if (this.markLeft > 0) this.markLeft -= dx;
    }
    m.drive('D3', this.markLeft > 0 ? 0 : 1);
    if (Math.round(this.t * 1000) % 20 === 0) { this.vlog.push([this.t, this.v1]); this.dlog.push([this.t, this.dancer]); }
  }
  // velocità media e posizione del ballerino in una finestra (s)
  avg(log, a, b) { const x = log.filter(([t]) => t >= a && t <= b).map(([, v]) => v); return x.length ? x.reduce((p, q) => p + q, 0) / x.length : null; }
  range(log, a, b) { const x = log.filter(([t]) => t >= a && t <= b).map(([, v]) => v); return x.length ? [Math.min(...x), Math.max(...x)] : [null, null]; }
  draw(s) {
    const k = [], d = Math.max(0, Math.min(K.dancerMax, this.dancer));
    k.push(s('circle', { cx: 60, cy: 120, r: 40, fill: '#2b3238', stroke: '#6b7782' }), s('text', { x: 30, y: 180, class: 'lbl' }, 'svolgitore'));
    k.push(s('circle', { cx: 230, cy: 70, r: 32, fill: '#1c2a33', stroke: this.v1 > 1 ? '#39d98a' : '#6b7782', 'stroke-width': 3 }), s('text', { x: 200, y: 20, class: 'lbl' }, `M1 cilindro ${this.v1.toFixed(0)} mm/s`));
    k.push(s('circle', { cx: 230, cy: 140, r: 20, fill: '#2b3238' }));
    const dy = 90 + d * 1.2;
    k.push(s('circle', { cx: 380, cy: dy, r: 12, fill: '#f2b01e' }), s('text', { x: 400, y: dy + 4, class: 'lbl' }, `ballerino ${d.toFixed(0)} mm`));
    k.push(s('circle', { cx: 540, cy: 120, r: Math.min(70, this.r2), fill: '#2b3238', stroke: this.v2 > 1 ? '#39d98a' : '#6b7782', 'stroke-width': 2 }), s('text', { x: 500, y: 210, class: 'lbl' }, `M2 avvolgitore r = ${this.r2.toFixed(0)} mm`));
    if (!this.broken) k.push(s('path', { d: `M100,120 L200,92 M260,92 L340,${dy - 12} L368,${dy} L392,${dy} L420,${dy - 12} L${540 - Math.min(70, this.r2)},${120 - Math.min(70, this.r2) + 4}`, fill: 'none', stroke: '#cfd8df', 'stroke-width': 2 }));
    else k.push(s('text', { x: 280, y: 60, fill: '#ff6464' }, 'NASTRO ROTTO'));
    k.push(s('rect', { x: 290, y: 160, width: 10, height: 10, fill: this.m.level('D3') === 0 ? '#ff6464' : '#39d98a' }), s('text', { x: 270, y: 186, class: 'lbl' }, `segni ${this.marks}`));
    k.push(s('text', { x: 20, y: 236, class: 'lbl' }, `nastro ${(this.web / 1000).toFixed(2)} m · accelerazione massima ${this.maxAcc.toFixed(0)} mm/s²`));
    return s('svg', { viewBox: '0 0 640 250', class: 'plant' }, k);
  }
}

const PREAMBLE = `#include <avr/io.h>
#include <avr/interrupt.h>
#include <stdint.h>

/* Mappa degli ingressi e delle uscite (Arduino Uno)
 *  D2  E1    encoder del cilindro, 1 fronte ogni 0,5 mm di nastro (INT0)
 *  D3  B1    sensore dei segni di registro, 0 = segno (uno ogni copia)
 *  A0  DT    posizione del ballerino: 0,5 V = 0 mm (nastro teso) ... 4,5 V = 100 mm; centro 50 mm
 *  D7  START (NA, 0 = premuto)   D11 STOP (NC)   D12 ESTOP (1 = catena chiusa)
 *  D9  M1    PWM del cilindro (OC1A)       D10 M2  PWM dell'avvolgitore (OC1B)
 *  D13 H1    verde                         A1  H2  rossa
 *  Seriale 9600 8N1: ricetta "R,<velocità mm/s>,<copie>\\n"; telemetria "V=<mm/s>;D=<mm>;C=<copie>;S=<stato>\\n" ogni 500 ms
 * Stati in GPIOR0: 0 FERMO, 1 AVVIO, 2 PRODUZIONE, 3 ARRESTO, 4 ALLARME
 */
#define ST_FERMO 0
#define ST_AVVIO 1
#define ST_PRODUZIONE 2
#define ST_ARRESTO 3
#define ST_ALLARME 4

volatile uint32_t ms_count;
volatile uint16_t enc_count;
ISR(TIMER0_COMPA_vect) { ms_count++; }
ISR(INT0_vect) { enc_count++; }
static uint32_t millis(void) { uint32_t t; uint8_t s = SREG; cli(); t = ms_count; SREG = s; return t; }
static uint16_t take_pulses(void) { uint16_t n; uint8_t s = SREG; cli(); n = enc_count; enc_count = 0; SREG = s; return n; }

static uint16_t adc_read(void) { ADCSRA |= (1 << ADSC); while (ADCSRA & (1 << ADSC)) { } return ADC; }
static void uart_put(char c) { while (!(UCSR0A & (1 << UDRE0))) { } UDR0 = c; }
static void uart_num(uint16_t v) { char b[6]; uint8_t i = 0; do { b[i++] = '0' + v % 10; v /= 10; } while (v); while (i) uart_put(b[--i]); }
static void uart_str(const char *s) { while (*s) uart_put(*s++); }

static void hw_init(void) {
    DDRB = (1 << PB1) | (1 << PB2) | (1 << PB5); DDRC = (1 << PC1);
    PORTD = (1 << PD7);                                       /* pull-up su START */
    TCCR1A = (1 << COM1A1) | (1 << COM1B1) | (1 << WGM10);    /* PWM veloce a 8 bit su OC1A e OC1B */
    TCCR1B = (1 << WGM12) | (1 << CS11) | (1 << CS10);       /* 16 MHz / 64 / 256 = 976 Hz */
    OCR1A = 0; OCR1B = 0;
    TCCR0A = (1 << WGM01); OCR0A = 249; TCCR0B = (1 << CS01) | (1 << CS00); TIMSK0 = (1 << OCIE0A);
    EICRA = (1 << ISC00); EIMSK = (1 << INT0);                /* INT0 su ogni fronte */
    ADMUX = (1 << REFS0); ADCSRA = (1 << ADEN) | 7;
    UBRR0 = 103; UCSR0B = (1 << RXEN0) | (1 << TXEN0); UCSR0C = (1 << UCSZ01) | (1 << UCSZ00);
    sei();
}
`;

const SOLUTION = PREAMBLE + `
#define START_RAW() ((PIND & (1 << PD7)) == 0)
#define STOP_OK()   ((PINB & (1 << PB3)) != 0)
#define ESTOP_OK()  ((PINB & (1 << PB4)) != 0)
#define SEGNO()     ((PIND & (1 << PD3)) == 0)

static uint8_t state;
static uint16_t set_speed = 100, copies = 10, done;
static int16_t target, speed;        /* mm/s */
static int16_t i1, i2;               /* integrali dei due regolatori */
static char line[16]; static uint8_t len;

static void enter(uint8_t s) {
    state = s; GPIOR0 = s;
    if (s == ST_FERMO || s == ST_ALLARME) {
        /* In PWM veloce OCR1x = 0 lascia comunque un impulso di un ciclo del timer a ogni periodo:
         * per fermare davvero i motori si scollega l'uscita dal timer e si porta il pin a 0. */
        TCCR1A &= ~((1 << COM1A1) | (1 << COM1B1)); PORTB &= ~((1 << PB1) | (1 << PB2));
        OCR1A = 0; OCR1B = 0; i1 = 0; i2 = 0; target = 0; PORTB &= ~(1 << PB5);
    } else { TCCR1A |= (1 << COM1A1) | (1 << COM1B1); PORTB |= (1 << PB5); }
    if (s == ST_ALLARME) PORTC |= (1 << PC1); else PORTC &= ~(1 << PC1);
}
static uint16_t parse(const char *p, uint8_t *ok) { uint16_t v = 0; *ok = 0; while (*p >= '0' && *p <= '9') { v = v * 10 + (*p++ - '0'); *ok = 1; } return v; }
static void rx(void) {
    while (UCSR0A & (1 << RXC0)) {
        char c = UDR0;
        if (c == '\\n') {
            line[len] = 0;
            if (line[0] == 'R' && line[1] == ',' && state == ST_FERMO) {
                uint8_t ok1, ok2, i = 2; uint16_t v = parse(line + 2, &ok1);
                while (line[i] && line[i] != ',') i++;
                uint16_t n = line[i] ? parse(line + i + 1, &ok2) : 0;
                if (ok1 && line[i] && ok2 && v >= 20 && v <= 250 && n > 0) { set_speed = v; copies = n; uart_str("OK\\n"); } else uart_str("ERR\\n");
            }
            len = 0;
        } else if (len < sizeof(line) - 1) line[len++] = c;
    }
}
static uint8_t clamp8(int16_t v) { return v < 0 ? 0 : v > 255 ? 255 : (uint8_t)v; }

int main(void) {
    hw_init();
    enter(ST_FERMO);
    uint8_t raw_prev = 0, stable = 0, mark_prev = 0; uint32_t changed = 0, t_ctl = 0, t_tel = 0;
    while (1) {
        uint32_t t = millis();
        rx();
        uint8_t raw = START_RAW(), start = 0;
        if (raw != raw_prev) { raw_prev = raw; changed = t; }
        if (t - changed >= 20 && raw != stable) { stable = raw; start = raw; }
        uint16_t a = adc_read();
        int16_t dancer = (int16_t)(((int32_t)a * 5000 / 1024 - 500) / 40);   /* mm: (V - 0,5) / 4 V * 100 */
        if (state != ST_ALLARME && (!ESTOP_OK() || ((state == ST_PRODUZIONE || state == ST_AVVIO || state == ST_ARRESTO) && (dancer < 8 || dancer > 92)))) enter(ST_ALLARME);
        uint8_t mark = SEGNO();
        if (mark && !mark_prev && (state == ST_PRODUZIONE || state == ST_AVVIO)) done++;
        mark_prev = mark;
        switch (state) {
        case ST_FERMO: if (start && STOP_OK() && ESTOP_OK()) { done = 0; enter(ST_AVVIO); } break;
        case ST_AVVIO: if (target >= (int16_t)set_speed) enter(ST_PRODUZIONE); /* fallthrough logico: stessi controlli */
        case ST_PRODUZIONE: if (!STOP_OK() || done >= copies) enter(ST_ARRESTO); break;
        case ST_ARRESTO: if (target == 0 && speed < 5) enter(ST_FERMO); break;
        case ST_ALLARME: if (start && ESTOP_OK()) enter(ST_FERMO); break;
        }
        if (t - t_ctl >= 20) {                                    /* regolazione ogni 20 ms */
            t_ctl = t;
            speed = (int16_t)take_pulses() * 25;                  /* fronti in 20 ms -> mm/s (0,5 mm per fronte) */
            if (state == ST_AVVIO || state == ST_PRODUZIONE) { target += 4; if (target > (int16_t)set_speed) target = set_speed; }  /* rampa 200 mm/s^2 */
            else if (state == ST_ARRESTO) { target -= 4; if (target < 0) target = 0; }
            if (state == ST_AVVIO || state == ST_PRODUZIONE || state == ST_ARRESTO) {
                int16_t e1 = target - speed; i1 += e1; if (i1 > 2000) i1 = 2000; if (i1 < -2000) i1 = -2000;
                OCR1A = clamp8((int16_t)(((int32_t)target * 255) / 320) + e1 / 4 + i1 / 32);
                /* tensione: il ballerino deve stare al centro; se si alza (nastro lento) l'avvolgitore accelera */
                int16_t e2 = dancer - 50; i2 += e2; if (i2 > 3000) i2 = 3000; if (i2 < -3000) i2 = -3000;
                OCR1B = clamp8((int16_t)(((int32_t)target * 255) / 270) + e2 * 3 + i2 / 16);
            }
        }
        if (t - t_tel >= 500) {
            t_tel = t;
            uart_str("V="); uart_num(speed < 0 ? 0 : speed); uart_str(";D="); uart_num(dancer < 0 ? 0 : dancer);
            uart_str(";C="); uart_num(done); uart_str(";S="); uart_num(state); uart_put('\\n');
        }
    }
}
`;

const STARTER = PREAMBLE + `
int main(void) {
    hw_init();
    GPIOR0 = ST_FERMO;
    while ((PIND & (1 << PD7)) != 0) { }
    GPIOR0 = ST_PRODUZIONE;
    /* Prima prova del collega: stessi duty fissi per i due motori, nessuna regolazione.
     * Mancano: rampa, regolazione di velocità e tensione, ricette, conteggio copie, allarmi, telemetria. */
    OCR1A = 120; OCR1B = 120;
    while (1) { }
}
`;

const tel = m => ESE.probe.uartLines(m).filter(l => /^V=/.test(l)).map(l => Object.fromEntries(l.split(';').map(x => x.split('=')).map(([k, v]) => [k, +v])));
const recipeAt = (m, txt, ms) => m.atMs(ms, x => x.uartSend(txt, 9600));

function prodChecks(m, speedWant, copies, tFrom, tTo) {
  const p = m.plant, v = p.avg(p.vlog, tFrom, tTo), [dmin, dmax] = p.range(p.dlog, tFrom, tTo);
  const T = tel(m), last = T[T.length - 1];
  return [
    [v !== null && Math.abs(v - speedWant) <= speedWant * 0.05, `Velocità del nastro a regime ${speedWant} mm/s ± 5 %`, v === null ? '—' : v.toFixed(1) + ' mm/s'],
    [p.maxAcc <= 320, 'Rampa: accelerazione del nastro non oltre 300 mm/s² (+ tolleranza)', p.maxAcc.toFixed(0) + ' mm/s²'],
    [dmin !== null && dmin >= 35 && dmax <= 65, 'Tensione: ballerino fra 35 e 65 mm a regime', dmin === null ? '—' : `${dmin.toFixed(1)}–${dmax.toFixed(1)} mm`],
    [!p.broken, 'Nastro integro', p.broken ? 'rotto' : 'integro'],
    [Math.abs(p.marks - copies) <= 1 && stateHistory(m).some(x => x.v === 3), `Arresto automatico dopo ${copies} copie (segni contati dall'impianto ±1)`, `${p.marks} segni`],
    [T.length >= 4 && last && last.C >= copies - 1, 'Telemetria ogni 500 ms con contatore copie', T.length ? `${T.length} righe, ultima C=${last.C}` : 'nessuna'],
  ];
}

ESE.machine({
  id: 'printing', project: 7, title: 'Macchina da stampa a nastro continuo', en: 'Industrial printing machine',
  requires: ['a03', 'p07', 'f01', 'p05'],
  text: `Un nastro di carta passa dal cilindro di stampa (motore M1, con encoder) a un ballerino (dancer) e poi all'avvolgitore (motore M2). Il ballerino è un rullo mobile: la sua posizione dice quanto nastro è accumulato, cioè se la tensione è giusta. Mentre il rotolo dell'avvolgitore cresce, a parità di giri avvolge più nastro: senza una regolazione la tensione deriva e il nastro si rompe o si allenta.

## Requisiti
- **R1 Ricetta** — Da FERMO, la riga seriale \`R,<velocità>,<copie>\` imposta velocità (20–250 mm/s) e numero di copie; risposta \`OK\` o \`ERR\`.
- **R2 Rampa** — START porta il nastro alla velocità della ricetta con accelerazione non oltre 300 mm/s².
- **R3 Velocità** — A regime la velocità misurata resta entro ±5 % del valore della ricetta (anello chiuso sull'encoder).
- **R4 Tensione** — Il ballerino resta fra 35 e 65 mm (centro 50) in tutta la produzione, anche con il rotolo che cresce.
- **R5 Copie** — Le copie si contano dai segni di registro; raggiunto il numero, rampa di arresto e ritorno in FERMO.
- **R6 Rottura del nastro** — Ballerino fuori da 8–92 mm: entro 50 ms motori a zero e ALLARME.
- **R7 Emergenza** — Motori a zero entro 10 ms (nessun impulso sulle uscite PWM), ALLARME, riarmo con START.
- **R8 Telemetria** — Ogni 500 ms \`V=..;D=..;C=..;S=..\` per il pannello SCADA.`,
  io: [['D2', 'in', 'E1', 'encoder del cilindro (INT0)'], ['D3', 'in', 'B1', 'segni di registro (0 = segno)'], ['A0', 'in', 'DT', 'ballerino 0,5–4,5 V'], ['D7', 'in', 'START', 'NA'], ['D11', 'in', 'STOP', 'NC'], ['D12', 'in', 'ESTOP', 'catena di emergenza'],
    ['D9', 'out', 'M1', 'PWM cilindro (OC1A)'], ['D10', 'out', 'M2', 'PWM avvolgitore (OC1B)'], ['D13', 'out', 'H1', 'verde'], ['A1', 'out', 'H2', 'rossa'], ['D1', 'out', 'TX', 'telemetria'], ['D0', 'in', 'RX', 'ricette']],
  states: [{ code: 0, name: 'FERMO' }, { code: 1, name: 'AVVIO' }, { code: 2, name: 'PRODUZIONE' }, { code: 3, name: 'ARRESTO' }, { code: 4, name: 'ALLARME' }],
  transitions: [[0, 1, 'START'], [1, 2, 'a velocità'], [2, 3, 'copie / STOP'], [3, 0, 'fermo'], [2, 4, 'nastro / emergenza'], [4, 0, 'riarmo']],
  hmi: ['START', 'STOP', 'ESTOP'],
  faults: [
    { id: 'break', label: 'Rompi il nastro', apply: p => { p.broken = true; p.note('nastro rotto (guasto iniettato)'); } },
    { id: 'roll', label: 'Rotolo avvolgitore grande', apply: p => { p.r2 = 60; } },
  ],
  plant: opts => new Press(opts),
  demo: { radius: 30, actions: [[50, p => p.m.uartSend('R,150,200\n', 9600)]] },
  starter: STARTER, solution: SOLUTION, compareRef: false,
  scenarios: [
    {
      name: 'Ricetta 150 mm/s, 12 copie', ms: 30000,
      setup: m => { new Press({ radius: 30 }).attach(m); recipeAt(m, 'R,150,12\n', 50); m.plant.tapStart(300); },
      check: m => [[/OK/.test(ESE.probe.uart(m)), 'R1: ricetta accettata', ESE.probe.uart(m).slice(0, 3)], ...prodChecks(m, 150, 12, 4, 20), [stateAt(m, 29900) === 0, 'R5: di nuovo FERMO alla fine', String(stateAt(m, 29900))]],
    },
    {
      name: 'Ricetta 220 mm/s, 10 copie, rotolo già grande', ms: 22000,
      setup: m => { new Press({ radius: 45 }).attach(m); recipeAt(m, 'R,220,10\n', 50); m.plant.tapStart(300); },
      check: m => prodChecks(m, 220, 10, 4, 12),
    },
    {
      name: 'Ricetta non valida, poi valida', ms: 14000,
      setup: m => { new Press({ radius: 30 }).attach(m); recipeAt(m, 'R,999,5\n', 50); recipeAt(m, 'R,100,abc\n', 150); recipeAt(m, 'R,100,4\n', 250); m.plant.tapStart(400); },
      check: m => { const u = ESE.probe.uartLines(m).filter(l => /^(OK|ERR)$/.test(l)); return [[u.join(',') === 'ERR,ERR,OK', 'R1: ERR per velocità fuori campo e copie non numeriche, poi OK', u.join(',') || 'nessuna risposta'], ...prodChecks(m, 100, 4, 3, 9).filter((_, i) => i === 0 || i === 4)]; },
    },
    {
      name: 'Rottura del nastro in produzione', ms: 10000,
      setup: m => { new Press({ radius: 30, actions: [[6000, p => { p.broken = true; p.note('nastro rotto'); }]] }).attach(m); recipeAt(m, 'R,150,100\n', 50); m.plant.tapStart(300); },
      check: m => {
        const al = stateHistory(m).find(x => x.v === 4), dt = al ? al.ms - 6000 : null;
        const off = ESE.probe.edges(m, 'B1', 6200, 10000).length + ESE.probe.edges(m, 'B2', 6200, 10000).length;
        return [[dt !== null && dt >= 0 && dt <= 50, 'R6: ALLARME entro 50 ms dalla rottura', dt === null ? 'mai' : ESE.probe.fmt(dt, 1) + ' ms'],
          [ESE.probe.levelAt(m, 'B1', 9900) === 0 && ESE.probe.levelAt(m, 'B2', 9900) === 0 && !off, 'R6: uscite PWM dei due motori ferme a 0 (nessun impulso)', `M1 ${ESE.probe.levelAt(m, 'B1', 9900)}, M2 ${ESE.probe.levelAt(m, 'B2', 9900)}`]];
      },
    },
    {
      name: 'Emergenza a regime', ms: 9000,
      setup: m => { const p = new Press({ radius: 30 }).attach(m); recipeAt(m, 'R,150,100\n', 50); p.tapStart(300); m.atMs(5000, () => p.press('ESTOP', true)); },
      check: m => {
        const st = stateAt(m, 5010);
        const quiet = ESE.probe.edges(m, 'B1', 5010, 9000).length === 0 && ESE.probe.edges(m, 'B2', 5010, 9000).length === 0;
        return [[st === 4, 'R7: ALLARME entro 10 ms', String(st)], [quiet && ESE.probe.levelAt(m, 'B1', 5010) === 0, 'R7: nessun impulso PWM dopo 10 ms', quiet ? 'nessuno' : 'PWM ancora attivo']];
      },
    },
  ],
});
})(typeof globalThis !== 'undefined' ? globalThis : this);
