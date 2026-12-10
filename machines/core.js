// Arena delle macchine: modelli fisici («impianti», plant) co-simulati con il firmware nell'emulatore.
// Il modello avanza a passi fissi di tempo simulato (1 ms), legge le uscite del microcontrollore dai pin
// e scrive gli ingressi (sensori, pulsanti) con m.drive / m.analog. Tutto è deterministico: stessa
// configurazione, stesso risultato, a ogni esecuzione.
//
// Una macchina si registra con ESE.machine({ id, title, en, project, text, io, states, transitions,
//   plant: opts => new Impianto(opts), starter, solution, scenarios, faults, requires }).
// Gli scenari hanno la stessa forma di quelli degli esercizi (engine/validation/runner.js):
// setup(m) crea l'impianto e lo collega, check(m, ref, P) controlla il comportamento.
'use strict';
(function (G) {
const ESE = G.ESE;

class Plant {
  constructor(opts = {}) { this.opts = opts; this.t = 0; this.events = []; this.alarms = []; }
  // Collega l'impianto al microcontrollore: un passo ogni dtMs di tempo simulato
  attach(m, dtMs = 1) {
    this.m = m; m.plant = this; this.dt = dtMs / 1000;
    const dc = Math.round(m.fcpu * dtMs / 1000); let next = m.cpu.cycles + dc;
    this.init(m);
    const tick = () => { this.step(this.dt); this.t += this.dt; next += dc; m.at(next, tick); };
    m.at(next, tick);
    return this;
  }
  init() {}
  step() {}
  note(msg) { this.events.push({ t: this.t, msg }); }
  out(pin) { return this.m.level(pin) === 1; }
}

// Pseudo-casuale deterministico (LCG di Park–Miller): ogni scenario ha il suo seme
function rng(seed) { let s = seed % 2147483647; if (s <= 0) s += 2147483646; return () => (s = s * 16807 % 2147483647) / 2147483647; }

// Storia degli stati della FSM del firmware: per convenzione il firmware scrive il codice dello stato in GPIOR0
function stateHistory(m) { const out = []; for (const e of m.debugLog) if (!out.length || out[out.length - 1].v !== e.v) out.push({ v: e.v, ms: e.cycle * 1000 / m.fcpu }); return out; }
function stateAt(m, ms) { let v = null; for (const e of m.debugLog) { if (e.cycle * 1000 / m.fcpu > ms) break; v = e.v; } return v; }
// Istante del primo cambio di livello di un pin dopo «fromMs» verso «level» (oppure null)
function edgeAfter(m, pin, fromMs, level) { return ESE.probe.firstEdgeAfter(m, m.pin(pin), fromMs, level); }

const MACHINES = [];
function machine(def) { MACHINES.push(def); return def; }

ESE.Plant = Plant;
ESE.machine = machine;
ESE.machines = { MACHINES, rng, stateHistory, stateAt, edgeAfter, byId: id => MACHINES.find(x => x.id === id) };
})(typeof globalThis !== 'undefined' ? globalThis : this);
