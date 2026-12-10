// Arena: navigazione, mappa Elettrone → Fabbrica, pagine degli strati, esercizi, grafo, glossario, progressi.
'use strict';
(function (G) {
const ESE = G.ESE;
const { h, s, richText, inline, store, num, si } = ESE.ui;
const C = ESE.curriculum;
const main = () => document.getElementById('main');
let current = null;   // banco di lavoro attivo (per fermarlo quando si cambia pagina)

const STATUS_LABEL = { completo: 'completo', parziale: 'parziale', teoria: 'solo teoria' };
const domainOf = l => C.DOMAINS[l.domain];
const layerLink = l => h('a', { href: '#/strato/' + l.id }, `${l.id} · ${l.title}`);

// ---------- intestazione e router ----------
const ROUTES = [
  [/^#?\/?$/, home], [/^#\/percorso$/, percorso], [/^#\/strato\/(\w+)$/, layerPage], [/^#\/banco$/, freeBench], [/^#\/circuiti$/, freeCircuits],
  [/^#\/macchine(?:\/(\w+))?$/, (id) => { if (ESE.machinesPage) current = ESE.machinesPage(main(), id) || null; else missing('Arena delle macchine'); }],
  [/^#\/laboratorio$/, () => ESE.labPage ? ESE.labPage(main()) : missing('Laboratorio fisico')],
  [/^#\/grafo$/, graphPage], [/^#\/glossario$/, glossary], [/^#\/progressi$/, progress],
];
function route() {
  if (current && current.pause) current.pause();
  current = null;
  const hash = location.hash || '#/';
  for (const [re, f] of ROUTES) { const m = hash.match(re); if (m) { main().replaceChildren(); window.scrollTo(0, 0); f(...m.slice(1)); markNav(hash); return; } }
  main().replaceChildren(h('div.page', h('h2', 'Pagina inesistente'), h('a', { href: '#/' }, 'Torna alla mappa')));
}
function markNav(hash) { for (const a of document.querySelectorAll('nav a')) a.classList.toggle('on', hash.startsWith(a.getAttribute('href')) && (a.getAttribute('href') !== '#/' || hash === '#/')); }
function missing(t) { main().append(h('div.page', h('h2', t), h('p', 'Questa sezione non è caricata.'))); }

// ---------- mappa ----------
function home() {
  const W = 1000, H = 150, n = C.STAGES.length, step = W / n;
  const stageLayers = st => C.LAYERS.filter(l => C.stageOf(l) === st.id);
  const nodes = C.STAGES.map((st, i) => {
    const ls = stageLayers(st), done = ls.filter(l => store.layerProgress(l).complete).length;
    const frac = ls.length ? done / ls.length : 0, cx = step * i + step / 2;
    return s('g', { class: 'stage' + (ls.length ? '' : ' empty'), onclick: () => { const d = document.getElementById('st-' + st.id); if (d) d.scrollIntoView({ behavior: 'smooth' }); } },
      i < n - 1 ? s('line', { x1: cx + 34, x2: cx + step - 34, y1: 60, y2: 60, class: 'link' }) : null,
      s('circle', { cx, cy: 60, r: 30, class: 'ring' }),
      s('circle', { cx, cy: 60, r: 30, class: 'prog', 'stroke-dasharray': `${(frac * 188.5).toFixed(1)} 188.5`, transform: `rotate(-90 ${cx} 60)` }),
      s('text', { x: cx, y: 65, class: 'num' }, String(i + 1)),
      s('text', { x: cx, y: 112, class: 'name' }, st.it), s('text', { x: cx, y: 128, class: 'en' }, st.en),
      s('text', { x: cx, y: 145, class: 'cnt' }, ls.length ? `${done}/${ls.length} strati` : (st.id === 'macchinario' || st.id === 'fabbrica' ? 'progetti' : '—')));
  });
  const all = C.LAYERS.length, done = C.LAYERS.filter(l => store.layerProgress(l).complete).length;
  const next = C.path().find(l => !store.layerProgress(l).complete);
  main().append(h('div.page',
    h('section.hero', h('h1', 'Embedded Systems Engineer'), h('p.sub', 'From Silicon to Industrial Machines — dal movimento degli elettroni al comportamento di una macchina industriale.'),
      h('p', 'Un laboratorio di ingegneria nel browser: scrivi firmware in C bare-metal, lo compili, lo esegui su un ATmega328P emulato ciclo per ciclo, osservi registri, memoria e segnali, colleghi l\'hardware vero quando ce l\'hai. Funziona senza rete, senza account, senza intelligenza artificiale: ogni verifica è deterministica e ripetibile.'),
      next ? h('p', h('a.btn.primary', { href: '#/strato/' + next.id }, `Continua: ${next.id} · ${next.title}`), h('span.dim', `  ${done} di ${all} strati superati`)) : h('p.ok', 'Hai superato tutti gli strati. Le macchine ti aspettano.')),
    s('svg', { viewBox: `0 0 ${W} ${H + 10}`, class: 'map' }, nodes),
    C.STAGES.map(st => {
      const doms = C.DOMAINS.filter(d => d && C.LAYERS.some(l => l.domain === d.n && C.stageOf(l) === st.id) || (d && d.stage === st.id && !C.LAYERS.some(l => l.domain === d.n)));
      const machines = st.id === 'macchinario' || st.id === 'fabbrica';
      if (!doms.length && !machines) return null;
      return h('section.stage-sec', { id: 'st-' + st.id }, h('h2', st.it, h('span.en', ' · ' + st.en)),
        doms.map(d => domainCard(d, st.id)),
        machines ? h('div.card', h('h3', st.id === 'fabbrica' ? 'Progetto finale' : 'Arena delle macchine'), h('p', st.id === 'fabbrica' ? 'Una macchina industriale completa progettata da te: requisiti, firmware, simulazione, prototipo, collaudo.' : 'Nastro trasportatore, riempitrice, CNC, macchina da stampa: i componenti studiati, integrati in macchine con stati, interblocchi e diagnostica.'), h('a.btn', { href: '#/macchine' }, 'Apri')) : null);
    }),
  ));
}
function domainCard(d, stage) {
  const ls = C.LAYERS.filter(l => l.domain === d.n && (!stage || C.stageOf(l) === stage));
  return h('div.card', h('h3', `${d.n}. ${d.it}`, h('span.en', ' · ' + d.en)),
    ls.length ? h('ul.layers', ls.map(l => { const p = store.layerProgress(l); return h('li' + (p.complete ? '.done' : ''), h('span.badge.' + C.status(l), STATUS_LABEL[C.status(l)]), ' ', layerLink(l), h('span.dim', ` ${p.n}/${p.of}`)); })) : h('p.dim', 'Strati in preparazione.'));
}

function percorso() {
  const p = C.path();
  main().append(h('div.page', h('h2', 'Percorso consigliato'),
    h('p', 'L\'ordine rispetta il grafo delle competenze: ogni strato compare dopo tutti i suoi prerequisiti. Puoi aprire qualunque strato, ma se mancano prerequisiti la pagina te lo dice.'),
    h('ol.path', p.map(l => { const pr = store.layerProgress(l); return h('li' + (pr.complete ? '.done' : store.layerUnlocked(l) ? '' : '.locked'), layerLink(l), h('span.dim', ` · ${domainOf(l).it} · ${pr.n}/${pr.of} prove`), ' ', h('span.badge.' + C.status(l), STATUS_LABEL[C.status(l)])); }))));
}

// ---------- pagina di uno strato ----------
function layerPage(id) {
  const l = C.byId(id);
  if (!l || !C.LAYERS.includes(l)) { main().append(h('div.page', h('h2', 'Strato inesistente: ' + id))); return; }
  const miss = (l.requires || []).map(C.byId).filter(x => x && !store.layerProgress(x).complete);
  const p = C.path(), i = p.indexOf(l);
  const toc = [['osserva', '1 · Osserva'], ['teoria', '2 · Capisci'], ['esercizi', '3–6 · Prevedi, scrivi, esegui'], ['laboratorio', '7–8 · Banco fisico'], ['dopo', 'Collegamenti']];
  const page = h('div.page.layer',
    h('div.crumbs', h('a', { href: '#/' }, 'Mappa'), ' / ', domainOf(l).it, ' / ', l.id),
    h('h1', l.title, h('span.en', ' · ' + l.en)),
    h('div.meta', h('span.badge.' + C.status(l), STATUS_LABEL[C.status(l)]), ' ',
      (l.requires || []).length ? ['Prerequisiti: ', ...(l.requires).map(r => { const x = C.byId(r); return x ? h('a.req' + (store.layerProgress(x).complete ? '.ok' : ''), { href: '#/strato/' + r }, r) : h('span.req', r); })] : 'Nessun prerequisito'),
    miss.length ? h('div.note', `Non hai ancora completato ${miss.map(x => x.id).join(', ')}. Puoi proseguire, ma questo strato dà per scontato ciò che insegnano.`) : null,
    h('nav.toc', toc.map(([a, t]) => h('a', { href: 'javascript:void 0', onclick: () => document.getElementById('s-' + a)?.scrollIntoView({ behavior: 'smooth' }) }, t))),
    h('section', h('h2', 'Obiettivi'), h('ul', l.objectives.map(o => h('li', o)))),
    h('section#s-osserva', h('h2', '1 · Osserva il fenomeno'), observe(l)),
    h('section#s-teoria', h('h2', '2 · Il principio'), richText(l.theory),
      l.schematic ? h('div.schem', h('h4', 'Schema'), h('pre.schematic', l.schematic.replace(/^\n/, ''))) : null,
      (l.datasheet || []).length ? h('div.ds', h('h4', 'Dove trovarlo nella documentazione'), h('ul', l.datasheet.map(d => h('li', h('b', d.doc), ' — ', d.ref, h('div.dim', d.what))))) : null,
      l.terms ? h('div.terms', h('h4', 'Terminologia'), h('dl', Object.entries(l.terms).map(([it, en]) => [h('dt', it), h('dd', en)]))) : null),
    h('section#s-esercizi', h('h2', 'Prove'), h('p.dim', 'Prima prevedi, poi scrivi, poi esegui e osserva. Ogni verifica esegue il tuo programma in più scenari: ingressi diversi, casi limite, guasti.'),
      (l.exercises || []).map(ex => exercise(l, ex))),
    h('section#s-laboratorio', h('h2', '7–8 · Sul banco fisico'), l.lab ? labSection(l) : h('p.dim', 'Questo strato non prevede un esperimento fisico.')),
    h('section#s-dopo', h('h2', 'Dove porta'), richText(l.next || ''), h('div.pager', i > 0 ? h('a.btn', { href: '#/strato/' + p[i - 1].id }, '← ' + p[i - 1].id) : null, i < p.length - 1 ? h('a.btn', { href: '#/strato/' + p[i + 1].id }, p[i + 1].id + ' →') : null)));
  main().append(page);
}

function observe(l) {
  const o = l.observe; if (!o) return h('p.dim', 'Nessun banco di osservazione.');
  const box = h('div', h('p', o.text));
  if (o.circuit) box.append(new ESE.CircuitBench(o.circuit).el);
  if (o.program) { const wb = new ESE.Workbench({ source: o.program, setup: o.setup, view: o.view || 'registri' }); current = wb; box.append(wb.el); wb.compile(); }
  return box;
}

// ---------- esercizi ----------
const TYPE_HELP = t => C.TYPES[t] ? `${C.TYPES[t].it}: ${C.TYPES[t].what}` : t;
function exercise(l, ex) {
  const done = store.isDone(ex.id);
  const body = h('div.ex-body');
  const head = h('div.ex-head', h('span.type', { title: TYPE_HELP(ex.type) }, C.TYPES[ex.type] ? C.TYPES[ex.type].sym + ' ' + ex.type : ex.type), h('h3', ex.title), ex.final ? h('span.badge.final', 'sfida finale') : null, h('span.state' + (done ? '.ok' : ''), done ? '✓ superata' : ''));
  const card = h('div.exercise' + (done ? '.done' : '') + (ex.final ? '.final' : ''), { id: 'ex-' + ex.id }, head, richText(ex.text), body);
  const result = h('div.result');
  const hints = hintsBox(ex);
  const after = ok => {
    const a = store.get('attempts', ex.id, 0) + 1; store.set('attempts', ex.id, a);
    if (ok) { store.set('done', ex.id, { at: Date.now(), attempts: a }); card.classList.add('done'); head.querySelector('.state').textContent = '✓ superata'; head.querySelector('.state').classList.add('ok'); result.append(h('div.explain', h('b', 'Perché funziona. '), ex.explain || '')); }
    hints.refresh();
  };
  if (ex.build) circuitEx(ex, body, result, after);
  else if (ex.solution) firmwareEx(ex, body, result, after);
  else if (ex.ask) questionEx(ex, body, result, after);
  body.append(result, hints.el);
  return card;
}
function hintsBox(ex) {
  const el = h('div.hints');
  const refresh = () => {
    const n = store.get('hints', ex.id, 0), att = store.get('attempts', ex.id, 0), shown = store.get('shown', ex.id, false);
    const list = (ex.hints || []).slice(0, n).map((t, i) => h('div.hint', h('b', `Indizio ${i + 1}. `), inline(t) && h('span', { html: inline(t) })));
    const more = n < (ex.hints || []).length ? h('button.btn.small', { onclick: () => { store.set('hints', ex.id, n + 1); refresh(); } }, `Indizio ${n + 1} di ${ex.hints.length}`) : null;
    const canSol = (ex.solution || ex.solutionChoices || ex.ask) && att >= 3 && !store.isDone(ex.id);
    const sol = shown ? solutionView(ex) : canSol ? h('button.btn.small.warn', { onclick: () => { if (confirm('Vuoi davvero vedere la soluzione? Rimarrà annotato nei tuoi progressi.')) { store.set('shown', ex.id, true); refresh(); } } }, 'Mostra la soluzione') : (att > 0 && att < 3 && !store.isDone(ex.id) ? h('span.dim.small', ` La soluzione diventa consultabile dopo 3 tentativi (${att}/3).`) : null);
    el.replaceChildren(...list, h('div.row', more, sol));
  };
  refresh();
  return { el, refresh };
}
function solutionView(ex) {
  if (ex.solution) return h('div.solution', h('h4', 'Soluzione di riferimento'), h('pre.code', ex.solution));
  if (ex.solutionChoices) return h('div.solution', h('h4', 'Una scelta corretta'), h('p.mono', Object.entries(ex.solutionChoices).map(([k, v]) => `${k} = ${v}`).join(' · ')));
  const exp = ESE.verify.expectedAnswers(ex);
  return h('div.solution', h('h4', 'Valori attesi'), h('ul', ex.ask.map((a, i) => h('li', `${a.label}: `, h('b.mono', fmtAns(exp.values[i], a))))));
}
const fmtAns = (v, a) => a.kind === 'text' ? v : (Number.isInteger(v) ? String(v) + (/esadecimale|hex/i.test(a.label) ? ` (0x${v.toString(16).toUpperCase()})` : '') : num(v, 4));

function itemsView(items) {
  return h('ul.checks', items.map(i => h('li.' + (i.ok ? 'ok' : 'ko'), i.ok ? '✓ ' : '✗ ', i.msg, i.got !== undefined && i.got !== null ? h('span.got', ` — ottenuto: ${i.got}`) : null)));
}

function firmwareEx(ex, body, result, after) {
  const wb = new ESE.Workbench({ source: store.get('code', ex.id, ex.starter || ''), onChange: v => store.set('code', ex.id, v), setup: ex.scenarios && ex.scenarios[0] && ex.scenarios[0].setup, view: ex.view || 'scheda' });
  const verify = h('button.btn.primary', { onclick: () => {
    if (current && current !== wb) current.pause();
    result.replaceChildren(h('p.dim', 'Verifica in corso: compilazione ed esecuzione negli scenari…'));
    setTimeout(() => {
      let r; try { r = ESE.verify.runExercise(ex, wb.source); } catch (e) { result.replaceChildren(h('div.bad', 'Errore della verifica: ' + e.message)); return; }
      if (!r.compile.ok) { wb.compile(); result.replaceChildren(h('div.bad', 'Il programma non compila: correggi gli errori indicati sotto l\'editor.')); after(false); return; }
      const parts = [];
      for (const n of r.notes) parts.push(h('div.bad', '✗ ' + n.msg));
      for (const sc of r.scenarios) {
        parts.push(h('div.scenario' + (sc.ok ? '.ok' : '.ko'), h('h4', (sc.ok ? '✓ ' : '✗ ') + 'Scenario: ' + sc.name), itemsView(sc.items),
          h('button.btn.small', { onclick: () => { wb.showRun(sc.mcu, r.compile, sc.name); wb.el.scrollIntoView({ behavior: 'smooth' }); } }, 'Osserva questa esecuzione negli strumenti')));
      }
      if (r.ok) parts.unshift(h('div.ok.big', '✓ Tutte le verifiche superate.'));
      result.replaceChildren(...parts);
      const failed = r.scenarios.find(s => !s.ok);
      if (failed) wb.showRun(failed.mcu, r.compile, failed.name);
      after(r.ok);
    }, 20);
  } }, 'Verifica');
  const reset = h('button.btn.small', { onclick: () => { if (confirm('Ripristinare il codice iniziale? Le tue modifiche andranno perse.')) { wb.editor.value = ex.starter || ''; store.set('code', ex.id, wb.editor.value); wb.r = null; } } }, 'Codice iniziale');
  body.append(wb.el, h('div.row', verify, reset, ex.limits ? h('span.dim.small', ' Limiti: ' + Object.entries(ex.limits).map(([k, v]) => `${k} ≤ ${v} B`).join(', ')) : null));
  if (!current) current = wb;
}

function questionEx(ex, body, result, after) {
  const saved = store.get('answers', ex.id, []);
  const inputs = ex.ask.map((a, i) => h('input.ans' + (a.kind === 'text' ? '' : '.mono'), { value: saved[i] || '', placeholder: a.kind === 'text' ? 'risposta' : 'numero (anche 0x.. o 0b..)' }));
  if (ex.program) body.append(h('pre.code', ex.program));
  const runBox = h('div');
  if (ex.program) body.append(h('div.row', h('button.btn.small', { onclick: () => {
    if (!store.get('attempts', ex.id, 0)) { runBox.replaceChildren(h('p.note', 'Prima scrivi la tua previsione e premi Verifica: poi potrai eseguire il programma e osservare.')); return; }
    const wb = new ESE.Workbench({ source: ex.program, setup: ex.setup, view: 'registri' }); runBox.replaceChildren(wb.el); wb.compile(); wb.m.runMs(ex.ms || 1); wb.refresh(true);
    if (current && current.pause) current.pause(); current = wb;
  } }, 'Esegui il programma e osserva'), runBox));
  body.append(h('div.asks', ex.ask.map((a, i) => h('label.ask', h('span', a.label), inputs[i]))),
    h('button.btn.primary', { onclick: () => {
      const ans = inputs.map(x => x.value); store.set('answers', ex.id, ans);
      let r; try { r = ESE.verify.checkAnswers(ex, ans); } catch (e) { result.replaceChildren(h('div.bad', 'Errore della verifica: ' + e.message)); return; }
      result.replaceChildren(r.ok ? h('div.ok.big', '✓ Corretto.') : h('div.bad', 'Non ancora: ricontrolla le risposte segnate.'),
        h('ul.checks', r.items.map(i => h('li.' + (i.ok ? 'ok' : 'ko'), (i.ok ? '✓ ' : '✗ ') + i.msg, r.ok ? h('span.got', ' = ' + fmtAns(i.want, ex.ask[r.items.indexOf(i)])) : null))));
      after(r.ok);
    } }, 'Verifica'));
}

function circuitEx(ex, body, result, after) {
  const choices = { ...(store.get('answers', ex.id, null) || ex.starterChoices) };
  body.append(ESE.circuitExercise(ex, choices, c => store.set('answers', ex.id, { ...c })),
    h('button.btn.primary', { onclick: () => { const r = ESE.verify.checkCircuit(ex, choices); result.replaceChildren(r.ok ? h('div.ok.big', '✓ Il circuito soddisfa tutti i requisiti.') : h('div.bad', 'Il circuito non soddisfa ancora tutti i requisiti.'), itemsView(r.items)); after(r.ok); } }, 'Verifica'));
}

// ---------- laboratorio fisico di uno strato ----------
function labSection(l) {
  const lab = l.lab, inv = store.load().inventory;
  const have = inv ? lab.needs.filter(n => inv.includes(n)) : [];
  const missing = inv ? lab.needs.filter(n => !inv.includes(n)) : lab.needs;
  const names = ESE.INVENTORY ? Object.fromEntries(ESE.INVENTORY.map(x => [x.id, x.it])) : {};
  const checks = lab.safety.map(t => h('input', { type: 'checkbox' }));
  const steps = h('div.lab-steps', { hidden: true });
  const meas = (lab.measure || []).map(mm => h('input.mono', { placeholder: mm.unit, value: (store.get('lab', l.id, {}) || {})[mm.key] ?? '' }));
  const out = h('div');
  steps.append(h('ol', lab.steps.map(t => h('li', t))),
    lab.measure ? h('div.asks', lab.measure.map((mm, i) => h('label.ask', h('span', `${mm.label} (${mm.unit})`), meas[i]))) : null,
    lab.measure ? h('button.btn', { onclick: () => {
      const m = {}; lab.measure.forEach((mm, i) => { m[mm.key] = ESE.verify.parseNumber(meas[i].value); });
      if (Object.values(m).some(v => !Number.isFinite(v))) { out.replaceChildren(h('div.bad', 'Inserisci tutte le misure come numeri.')); return; }
      store.set('lab', l.id, m);
      out.replaceChildren(h('div.panel', h('h4', 'Misure su hardware fisico (inserite da te)'), (lab.compare ? lab.compare(m) : []).map(t => h('p', t)), h('p.dim.small', 'I valori del simulatore sono calcolati da modelli ideali; le misure reali includono tolleranze, resistenze dei contatti, errori dello strumento. Le due cose restano distinte.')));
    } }, 'Confronta con la simulazione') : null, out);
  return h('div',
    h('p', 'Componenti: ', lab.needs.map(n => h('span.chip' + (inv && inv.includes(n) ? '.have' : ''), names[n] || n))),
    !inv ? h('p.note', 'Non hai ancora compilato l\'inventario dell\'hardware: ', h('a', { href: '#/laboratorio' }, 'fallo qui'), '. L\'esperimento è facoltativo.') : missing.length ? h('p.note', `Ti mancano: ${missing.map(n => names[n] || n).join(', ')}. Puoi continuare con la simulazione.`) : h('p.ok', `Hai tutto il necessario (${have.length} componenti).`),
    h('div.panel.safety', h('h4', 'Prima di collegare: lista di controllo'), lab.safety.map((t, i) => h('label.check', checks[i], ' ', t)),
      h('button.btn', { onclick: () => { if (checks.every(c => c.checked)) steps.hidden = false; else alert('Spunta tutte le voci della lista di controllo.'); } }, 'Ho verificato: mostra la procedura')),
    steps);
}

// ---------- banchi liberi ----------
function freeBench() {
  const examples = C.LAYERS.filter(l => l.observe && l.observe.program).map(l => ({ id: l.id, title: l.title, src: l.observe.program }));
  const saved = store.get('code', '__banco', examples[0] ? examples[0].src : '#include <avr/io.h>\n\nint main(void) {\n    while (1) { }\n}\n');
  const wb = new ESE.Workbench({ source: saved, onChange: v => store.set('code', '__banco', v) }); current = wb;
  main().append(h('div.page.wide', h('h2', 'Banco di lavoro libero'),
    h('p', 'Scrivi qualsiasi programma C per l\'ATmega328P (Arduino Uno R3, 16 MHz) e osservalo negli strumenti. Esempi: ',
      h('select', { onchange: e => { const x = examples.find(z => z.id === e.target.value); if (x && confirm('Sostituire il codice nell\'editor con l\'esempio?')) { wb.editor.value = x.src; store.set('code', '__banco', x.src); wb.r = null; wb.compile(); } } }, h('option', 'scegli…'), examples.map(x => h('option', { value: x.id }, `${x.id} · ${x.title}`)))),
    wb.el,
    h('details', h('summary', 'Che cosa è emulato e che cosa no'), richText(FIDELITY))));
  wb.compile();
}
const FIDELITY = `- **Emulazione fedele**: CPU AVR (set di istruzioni AVRe+, cicli per istruzione), interrupt con priorità e latenza, GPIO, Timer0/1/2, interrupt esterni e PCINT, ADC, USART, SPI master, watchdog, EEPROM, brown-out. I tempi sono in cicli di clock simulati a 16 MHz.
- **Semplificazioni dichiarate**: nessun sincronizzatore d'ingresso sui pin, nessuna corrente o tensione analogica sui pin digitali, ADC con ingresso ideale, oscillatore perfetto.
- **Non emulato**: TWI (I2C), comparatore analogico, modalità di sleep con risparmio energetico misurabile, fuse e programmazione della Flash da firmware (SPM).
- Il compilatore **ese-cc** compila un sottoinsieme del C99; gli stessi programmi sono confrontati con avr-gcc nella CI del progetto.`;

function freeCircuits() {
  const presets = C.LAYERS.filter(l => l.observe && l.observe.circuit).map(l => ({ id: l.id, title: l.title, c: l.observe.circuit }));
  const host = h('div');
  const show = p => host.replaceChildren(h('h3', `${p.id} · ${p.title}`), new ESE.CircuitBench(p.c).el);
  main().append(h('div.page', h('h2', 'Banco dei circuiti'), h('p', 'Circuiti degli strati, risolti dal simulatore a ogni modifica. Usa il multimetro come faresti sul banco: in parallelo per le tensioni, in serie per le correnti.'),
    h('div.row', presets.map(p => h('button.btn.small', { onclick: () => show(p) }, p.id + ' · ' + p.title))), host));
  if (presets[0]) show(presets[0]);
}

// ---------- grafo delle competenze ----------
function graphPage() {
  const errors = C.checkGraph();
  const cols = {}; for (const l of C.LAYERS) (cols[l.domain] = cols[l.domain] || []).push(l);
  const CW = 96, RH = 34, W = 12 * CW + 20, H = Math.max(...Object.values(cols).map(c => c.length)) * RH + 60;
  const pos = {}; for (const [d, ls] of Object.entries(cols)) ls.forEach((l, i) => { pos[l.id] = { x: 14 + (d - 1) * CW, y: 40 + i * RH }; });
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'graph' },
    C.DOMAINS.filter(Boolean).map(d => s('text', { x: 14 + (d.n - 1) * CW, y: 18, class: 'dh' }, `${d.n}. ${d.it.split(' ')[0]}`)),
    C.LAYERS.flatMap(l => (l.requires || []).filter(r => pos[r]).map(r => { const a = pos[r], b = pos[l.id]; return s('path', { d: `M${a.x + 70},${a.y + 11} C${a.x + 90},${a.y + 11} ${b.x - 20},${b.y + 11} ${b.x},${b.y + 11}`, class: 'edge', 'data-to': l.id, 'data-from': r }); })),
    C.LAYERS.map(l => { const p = pos[l.id], pr = store.layerProgress(l); return s('a', { href: '#/strato/' + l.id }, s('g', { class: 'gn' + (pr.complete ? ' done' : '') }, s('rect', { x: p.x, y: p.y, width: 70, height: 22, rx: 3 }), s('text', { x: p.x + 5, y: p.y + 15 }, l.id), s('title', null, `${l.id} · ${l.title}\nrichiede: ${(l.requires || []).join(', ') || '—'}`))); }));
  main().append(h('div.page.wide', h('h2', 'Grafo delle competenze'),
    h('p', `${C.LAYERS.length} strati in 12 domini. Una freccia va da un prerequisito allo strato che lo usa. Il grafo viene controllato automaticamente: nessun ciclo, nessun prerequisito inesistente, nessun concetto di codice usato prima dello strato che lo insegna.`),
    errors.length ? h('div.bad', h('b', 'Incoerenze trovate:'), h('ul', errors.map(e => h('li', e)))) : h('p.ok', '✓ Il grafo è coerente.'),
    h('div.scroll', svg),
    h('h3', 'Concetti controllati'), h('table.grid', h('tr', h('th', 'Concetto'), h('th', 'Insegnato in')), C.CONCEPTS.map(c => h('tr', h('td', c.what), h('td', h('a', { href: '#/strato/' + c.layer }, c.layer)))))));
}

function glossary() {
  const all = {}; for (const l of C.LAYERS) for (const [it, en] of Object.entries(l.terms || {})) (all[it] = all[it] || { en, layers: [] }).layers.push(l.id);
  const q = h('input', { placeholder: 'cerca in italiano o in inglese', oninput: () => draw() });
  const list = h('dl.gloss');
  const draw = () => { const t = q.value.toLowerCase(); list.replaceChildren(...Object.keys(all).sort((a, b) => a.localeCompare(b, 'it')).filter(k => !t || k.toLowerCase().includes(t) || all[k].en.toLowerCase().includes(t)).flatMap(k => [h('dt', k), h('dd', all[k].en, ' ', all[k].layers.map(id => h('a.chip', { href: '#/strato/' + id }, id)))])); };
  draw();
  main().append(h('div.page', h('h2', 'Glossario italiano → inglese'), q, list));
}

function progress() {
  const d = store.load();
  const done = Object.keys(d.done).length, all = C.LAYERS.reduce((a, l) => a + (l.exercises || []).length, 0);
  const file = h('input', { type: 'file', accept: '.json', onchange: e => { const f = e.target.files[0]; if (!f) return; f.text().then(t => { try { store.import(t); alert('Progressi importati.'); route(); } catch (err) { alert('File non valido: ' + err.message); } }); } });
  main().append(h('div.page', h('h2', 'Progressi'),
    h('p', `Prove superate: ${done} di ${all}. Soluzioni consultate: ${Object.values(d.shown).filter(Boolean).length}.`),
    h('p', 'I progressi sono salvati solo in questo browser (localStorage). Nessun dato lascia il tuo computer.'),
    h('div.row', h('button.btn', { onclick: () => { const a = h('a', { href: URL.createObjectURL(new Blob([store.export()], { type: 'application/json' })), download: 'ese-progressi.json' }); a.click(); } }, 'Esporta in un file'), h('label.btn', 'Importa da file', file), h('button.btn.warn', { onclick: () => { if (confirm('Cancellare tutti i progressi salvati in questo browser?')) { store.reset(); route(); } } }, 'Azzera')),
    h('h3', 'Per dominio'), h('table.grid', h('tr', h('th', 'Dominio'), h('th', 'Strati'), h('th', 'Superati'), h('th', 'Prove superate')),
      C.DOMAINS.filter(Boolean).map(dm => { const ls = C.LAYERS.filter(l => l.domain === dm.n); const ex = ls.flatMap(l => l.exercises || []); return h('tr', h('td', `${dm.n}. ${dm.it}`), h('td', ls.length), h('td', ls.filter(l => store.layerProgress(l).complete).length), h('td', `${ex.filter(e => store.isDone(e.id)).length}/${ex.length}`)); }))));
}

ESE.app = { route, layerPage };
window.addEventListener('hashchange', route);
window.addEventListener('DOMContentLoaded', route);
})(typeof globalThis !== 'undefined' ? globalThis : this);
