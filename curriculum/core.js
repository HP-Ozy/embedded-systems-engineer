// Struttura del curriculum: domini, tappe della mappa, strati, grafo delle competenze.
//
// Come è fatto uno strato (vedi curriculum/layers/*.js e docs/SCRIVERE-UNO-STRATO.md):
//   ESE.layer({
//     id, domain, title, en,            identificatore, dominio (1..12), titolo italiano e inglese
//     requires: [id...],                strati che vanno completati prima (il grafo viene controllato)
//     objectives: [...],                cosa si saprà fare alla fine
//     theory: `testo`,                  teoria essenziale (formato descritto in arena/text.js)
//     schematic: {...},                 schema elettrico (arena/schematic.js)
//     datasheet: [{ doc, ref, what }],  dove si trova l'informazione nella documentazione del produttore
//     terms: { 'termine': 'term' },     glossario italiano → inglese
//     exercises: [...],                 prove (vedi sotto)
//     lab: {...},                       esperimento sul banco fisico (facoltativo)
//     next: `testo`,                    a cosa servirà negli strati successivi
//   })
// Ogni esercizio ha: id, type (WRITE PREDICT DEBUG REPAIR WIRE MEASURE OPTIMIZE DATASHEET FAULT TIMING INTEGRATE BUILD),
//   title, text, hints [dal più vago al più preciso], explain (dopo il superamento), final (sfida finale dello strato)
//   e, secondo il tipo: starter + solution + scenarios (firmware), program + ask (PREDICT/MEASURE), ask (DATASHEET),
//   circuit + choices + goal (WIRE/REPAIR sui circuiti).
'use strict';
(function (G) {
const ESE = G.ESE = G.ESE || {};

const STAGES = [
  { id: 'elettrone', it: 'Elettrone', en: 'Electron' }, { id: 'circuito', it: 'Circuito', en: 'Circuit' },
  { id: 'transistor', it: 'Transistor', en: 'Transistor' }, { id: 'mcu', it: 'Microcontrollore', en: 'Microcontroller' },
  { id: 'firmware', it: 'Firmware', en: 'Firmware' }, { id: 'sensore', it: 'Sensore', en: 'Sensor' },
  { id: 'attuatore', it: 'Attuatore', en: 'Actuator' }, { id: 'sottosistema', it: 'Sottosistema', en: 'Subsystem' },
  { id: 'macchinario', it: 'Macchinario', en: 'Machine' }, { id: 'fabbrica', it: 'Fabbrica', en: 'Factory' },
];
const DOMAINS = [
  null,
  { n: 1, id: 'electronics', it: 'Fisica ed elettronica', en: 'Physics and Electronics', stage: 'circuito' },
  { n: 2, id: 'microcontrollers', it: 'Architettura del microcontrollore', en: 'Microcontroller Architecture', stage: 'mcu' },
  { n: 3, id: 'bare-metal-c', it: 'C bare-metal', en: 'Bare-Metal C', stage: 'firmware' },
  { n: 4, id: 'drivers', it: 'Periferiche e driver', en: 'Hardware Peripherals', stage: 'firmware' },
  { n: 5, id: 'sensors', it: 'Sensoristica industriale', en: 'Industrial Sensor Engineering', stage: 'sensore' },
  { n: 6, id: 'motion-control', it: 'Movimento e controllo', en: 'Motion and Machine Control', stage: 'attuatore' },
  { n: 7, id: 'real-time', it: 'Sistemi real-time', en: 'Real-Time Engineering', stage: 'sottosistema' },
  { n: 8, id: 'industrial-networks', it: 'Comunicazione industriale', en: 'Industrial Communication', stage: 'sottosistema' },
  { n: 9, id: 'firmware-architecture', it: 'Architettura del firmware', en: 'Industrial Firmware Architecture', stage: 'sottosistema' },
  { n: 10, id: 'safety', it: 'Affidabilità, sicurezza, security', en: 'Reliability, Safety and Security', stage: 'macchinario' },
  { n: 11, id: 'system-integration', it: 'Integrazione di sistema', en: 'Industrial System Integration', stage: 'macchinario' },
  { n: 12, id: 'professional', it: 'Mestiere dell\'ingegnere embedded', en: 'Professional Embedded Engineering', stage: 'fabbrica' },
];
const TYPES = {
  WRITE: { it: 'Scrivi', sym: '{ }', what: 'firmware da zero' }, PREDICT: { it: 'Prevedi', sym: '?', what: 'registri, segnali, uscite' },
  DEBUG: { it: 'Diagnostica', sym: '!', what: 'trova l\'errore nel software' }, REPAIR: { it: 'Ripara', sym: '⚒', what: 'circuito o configurazione' },
  WIRE: { it: 'Collega', sym: '⌁', what: 'i componenti virtuali' }, MEASURE: { it: 'Misura', sym: '⊿', what: 'interpreta gli strumenti' },
  OPTIMIZE: { it: 'Ottimizza', sym: '↓', what: 'memoria, latenza, consumo' }, DATASHEET: { it: 'Datasheet', sym: '§', what: 'ricava dalla documentazione' },
  FAULT: { it: 'Guasto', sym: '⚠', what: 'gestisci un guasto simulato' }, TIMING: { it: 'Tempi', sym: '⏱', what: 'rispetta i vincoli temporali' },
  INTEGRATE: { it: 'Integra', sym: '⇄', what: 'collega sottosistemi' }, BUILD: { it: 'Costruisci', sym: '■', what: 'un dispositivo completo' },
};

const LAYERS = [], PROJECTS = [];
function layer(def) { LAYERS.push(def); return def; }
function project(def) { PROJECTS.push(def); return def; }
const byId = id => LAYERS.find(l => l.id === id) || PROJECTS.find(p => p.id === id);

// Stato di uno strato calcolato dal suo contenuto (non dichiarato a mano):
//   completo   teoria, obiettivi, schema o riferimenti al datasheet, almeno 3 prove di almeno 2 tipi,
//              indizi su ogni prova, una sfida finale
//   parziale   ha almeno una prova eseguibile
//   teoria     solo la parte teorica
function status(l) {
  const ex = l.exercises || [];
  const types = new Set(ex.map(e => e.type));
  const full = l.theory && l.theory.length > 400 && (l.objectives || []).length >= 2 && (l.schematic || (l.datasheet || []).length)
    && ex.length >= 3 && types.size >= 2 && ex.every(e => (e.hints || []).length >= 2) && ex.some(e => e.final);
  return full ? 'completo' : ex.length ? 'parziale' : 'teoria';
}

// Concetti di codice e strato che li insegna: una soluzione o un programma di esempio che li usa
// deve appartenere a quello strato o averlo fra i prerequisiti (anche indiretti).
// È il controllo automatico di «non introdurre un concetto senza averne insegnato i prerequisiti».
const CONCEPTS = [
  { re: /<<|>>|\|=|&=|\^=|~/, layer: 'c02', what: 'operazioni bit a bit' },
  { re: /\bDDR[BCD]\b|\bPORT[BCD]\b/, layer: 'p01', what: 'registri GPIO' },
  { re: /\bvolatile\b/, layer: 'c03', what: 'volatile' },
  { re: /\bTCCR[012][AB]\b|\bTIMSK[012]\b|\bTCNT[012]\b/, layer: 'p03', what: 'timer' },
  { re: /\bISR\s*\(|\bsei\s*\(\s*\)/, layer: 'p04', what: 'interrupt' },
  { re: /\bADMUX\b|\bADCSRA\b/, layer: 'p06', what: 'ADC' },
  { re: /\bUDR0\b|\bUBRR0[HL]?\b|\bUCSR0[ABC]\b/, layer: 'p07', what: 'USART' },
  { re: /\bSPDR\b|\bSPCR\b/, layer: 'p08', what: 'SPI' },
  { re: /\bEECR\b|\bEEAR[HL]?\b|\bwdt_enable\b|\bWDTCSR\b/, layer: 'p09', what: 'EEPROM e watchdog' },
  { re: /\bPROGMEM\b|\bpgm_read_/, layer: 'c05', what: 'dati in Flash' },
  { re: /\bstruct\b|\bunion\b/, layer: 'c05', what: 'struct e union' },
  { re: /\basm\s*\(/, layer: 'm03', what: 'assembly in linea' },
];
const codeOf = l => [l.observe && l.observe.program, ...(l.exercises || []).flatMap(e => [e.solution, e.program])].filter(Boolean);
const strip = s => s.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/#include.*$/gm, '');

// Controlli sul grafo: ogni prerequisito esiste, nessun ciclo, ogni concetto usato è stato insegnato prima.
function checkGraph() {
  const errors = [];
  const all = [...LAYERS, ...PROJECTS];
  const ids = new Set();
  for (const l of all) { if (ids.has(l.id)) errors.push(`id duplicato «${l.id}»`); ids.add(l.id); }
  for (const l of all) for (const r of l.requires || []) if (!ids.has(r)) errors.push(`«${l.id}» richiede «${r}», che non esiste`);
  const state = {};
  const visit = (id, path) => {
    if (state[id] === 2) return; if (state[id] === 1) { errors.push('ciclo nelle dipendenze: ' + [...path, id].join(' → ')); return; }
    state[id] = 1; const l = byId(id); for (const r of (l && l.requires) || []) visit(r, [...path, id]); state[id] = 2;
  };
  for (const l of all) visit(l.id, []);
  if (errors.length) return errors;
  for (const l of LAYERS) if (!DOMAINS[l.domain]) errors.push(`«${l.id}»: dominio ${l.domain} inesistente`);
  for (const l of all) {
    const pre = closure(l.id); const src = codeOf(l).map(strip).join('\n');
    for (const c of CONCEPTS) if (c.re.test(src) && c.layer !== l.id && !pre.has(c.layer) && ids.has(c.layer))
      errors.push(`«${l.id}» usa ${c.what}, insegnato in «${c.layer}», che non è fra i suoi prerequisiti`);
  }
  return errors;
}
// Percorso consigliato: ordinamento topologico, a parità di prerequisiti vince il dominio più basso
function path() {
  const done = new Set(), out = [], rest = [...LAYERS];
  while (rest.length) {
    const i = rest.findIndex(l => (l.requires || []).every(r => done.has(r)));
    if (i < 0) break;
    let best = i;
    rest.forEach((l, j) => { if ((l.requires || []).every(r => done.has(r)) && l.domain < rest[best].domain) best = j; });
    const [l] = rest.splice(best, 1); done.add(l.id); out.push(l);
  }
  return out;
}
// Tutti i prerequisiti, anche indiretti
function closure(id) {
  const out = new Set(), go = x => { for (const r of (byId(x) || {}).requires || []) if (!out.has(r)) { out.add(r); go(r); } };
  go(id); return out;
}

// Serie E12 dei valori commerciali dei resistori, da 10 Ω a 1 MΩ
const E12 = [];
for (let d = 10; d <= 100000; d *= 10) for (const m of [1, 1.2, 1.5, 1.8, 2.2, 2.7, 3.3, 3.9, 4.7, 5.6, 6.8, 8.2]) E12.push(Math.round(m * d));
E12.push(1000000);

// Tappa della mappa di uno strato: quella del suo dominio, salvo i primi strati di elettronica,
// che coprono le tappe «Elettrone» e «Transistor».
const LAYER_STAGE = { e01: 'elettrone', e05: 'transistor', e06: 'transistor' };
const stageOf = l => LAYER_STAGE[l.id] || DOMAINS[l.domain].stage;

ESE.curriculum = { stageOf, E12, STAGES, DOMAINS, TYPES, LAYERS, PROJECTS, byId, status, checkGraph, closure, path, CONCEPTS };
ESE.layer = layer;
ESE.project = project;
})(typeof globalThis !== 'undefined' ? globalThis : this);
