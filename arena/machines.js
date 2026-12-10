// Arena delle macchine: impianto animato, pannello operatore (HMI), diagramma degli stati,
// allarmi ed eventi, iniezione di guasti, verifica dei requisiti. Il firmware gira nell'emulatore
// e l'impianto è il modello in machines/*.js, co-simulato passo per passo.
'use strict';
(function (G) {
const ESE = G.ESE;
const { h, s, richText, store, num } = ESE.ui;
const MC = ESE.machines;

const PROJECTS = [
  { n: 1, title: 'Industrial Sensor Node', it: 'Nodo sensore industriale', where: 'Strati s01–s04, n01, f04: acquisizione, calibrazione, filtri, trasmissione con CRC, configurazione persistente.' },
  { n: 2, title: 'Motor Controller', it: 'Controllore di motore', where: 'Strati a01–a03: ponte H, encoder, PID di velocità e posizione su un modello di motore.' },
  { n: 3, title: 'Distributed Embedded Network', it: 'Rete di microcontrollori', where: 'Strati n01–n03, f02: framing, Modbus RTU su RS-485, arbitraggio CAN (simulato).' },
  { n: 4, title: 'Automated Conveyor Belt', it: 'Nastro trasportatore', machine: 'conveyor' },
  { n: 5, title: 'Mini CNC Controller', it: 'Controllore CNC', where: 'Strato a04: stepper, profili trapezoidali, finecorsa, homing, interpolazione a due assi.', machine: 'cnc' },
  { n: 6, title: 'Automated Filling Machine', it: 'Riempitrice automatica', machine: 'filling' },
  { n: 7, title: 'Industrial Printing Machine', it: 'Macchina da stampa industriale', machine: 'printing' },
];

function machinesPage(main, id) {
  if (id) { const mc = MC.byId(id); if (mc) return machinePage(main, mc); }
  main.append(h('div.page', h('h2', 'Arena delle macchine'),
    h('p', 'Qui i componenti studiati negli strati diventano macchine: ingressi, uscite, sensori, attuatori, stati operativi, vincoli di tempo, diagnostica, interblocchi, arresto e ripristino. Il firmware è tuo; l\'impianto è un modello fisico semplificato che reagisce alle tue uscite.'),
    h('div.note', 'Sono prototipi didattici in simulazione. Nessuna di queste macchine, né il firmware che scriverai, è un sistema industriale certificato: le funzioni di sicurezza reali richiedono componenti e processi conformi alle norme (ISO 13849, IEC 62061).'),
    PROJECTS.map(p => {
      const mc = p.machine && MC.byId(p.machine);
      const done = mc && store.isDone('machine-' + mc.id);
      return h('div.card', h('h3', `Progetto ${p.n} — ${p.it}`, h('span.en', ' · ' + p.title)),
        mc ? [h('p', mc.text.split('\n')[0]), h('p', h('a.btn.primary', { href: '#/macchine/' + mc.id }, 'Apri la macchina'), done ? h('span.ok', ' ✓ requisiti verificati') : null)]
          : h('p', p.where || h('span.dim', 'Macchina in preparazione: vedi ROADMAP.md.')));
    }),
    h('div.card', h('h3', 'Progetto finale — una macchina industriale completa'), h('p', 'Progetti tu una macchina: requisiti numerati, mappa degli I/O, diagramma degli stati, analisi dei guasti (FMEA), firmware, scenari di verifica, prototipo sul banco fisico. La traccia è in docs/PROGETTO-FINALE.md; il modello di impianto si scrive estendendo ESE.Plant come fanno le macchine di questa pagina.'))));
}

function fsmView(mc, m) {
  const st = mc.states, n = st.length, W = 520, H = 170, cx = i => 80 + i * (W - 160) / Math.max(1, n - 1), cy = () => 70;
  const cur = m ? MC.stateAt(m, m.ms) : null;
  const kids = [s('defs', null, s('marker', { id: 'arr', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto' }, s('path', { d: 'M0,0 L10,5 L0,10 z', fill: '#6b7782' })))];
  mc.transitions.forEach(([a, b, lbl], k) => {
    const ia = st.findIndex(x => x.code === a), ib = st.findIndex(x => x.code === b);
    const x1 = cx(ia), x2 = cx(ib), up = ia < ib ? -1 : 1, bend = 30 + 18 * (Math.abs(ia - ib) - 1) + (k % 2) * 8;
    const mx = (x1 + x2) / 2, my = cy() + up * bend * 1.6;
    kids.push(s('path', { d: `M${x1},${cy() + up * 22} Q${mx},${my} ${x2},${cy() + up * 22}`, class: 'tr' }), s('text', { x: mx, y: cy() + up * (bend * 0.8 + 26) + (up > 0 ? 8 : 0), style: 'font-size:9px;fill:#8b96a1' }, lbl));
  });
  st.forEach((x, i) => kids.push(s('g', null, s('rect', { x: cx(i) - 52, y: cy() - 20, width: 104, height: 40, rx: 20, class: 'st' + (cur === x.code ? ' on' : '') }), s('text', { x: cx(i), y: cy() + 4 }, x.name))));
  return s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'fsm', style: 'width:100%;background:#0b0d10;border:1px solid #2d353d' }, kids);
}

function machinePage(main, mc) {
  const key = 'machine-' + mc.id;
  let wb;
  const view = {
    key: 'macchina', label: 'Macchina', render: m => {
      const p = m.plant;
      if (!p) return h('div.empty', 'Impianto non collegato.');
      const lamp = (pin, cls, t) => h('div', h('span.lamp' + (m.level(pin) === 1 ? '.' + cls : '')), t);
      const hist = MC.stateHistory(m).slice(-8);
      const btn = name => name === 'ESTOP'
        ? h('button.estop', { onclick: () => { p.press('ESTOP', p.estopOk); wb.refresh(true); } }, p.estopOk ? 'EMERGENZA' : 'SBLOCCA')
        : h('button.btn', { onpointerdown: () => { p.press(name, true); window.addEventListener('pointerup', () => p.press(name, false), { once: true }); } }, name);  // la vista si ridisegna: il rilascio si ascolta sulla finestra
      return h('div',
        p.draw(s),
        h('div.hmi',
          h('div', h('h4', 'Diagramma degli stati (letto da GPIOR0)'), fsmView(mc, m),
            h('p.small.mono', hist.length ? hist.map(x => `${num(x.ms / 1000, 2)} s → ${(mc.states.find(z => z.code === x.v) || { name: x.v }).name}`).join(' · ') : 'Il firmware non ha ancora scritto uno stato in GPIOR0.')),
          h('div.panel', h('h4', 'Pannello operatore'), h('div.row', mc.hmi.map(btn)),
            lamp('D13', 'g', ' H1 marcia'), lamp('A1', 'r', ' H2 allarme'),
            h('h4', 'Guasti'), h('div.row', mc.faults.map(f => h('button.btn.small', { onclick: () => { f.apply(p); p.note('guasto: ' + f.label); wb.refresh(true); } }, f.label))),
            h('h4', 'Eventi dell\'impianto'), h('div.small.mono', { style: { maxHeight: '140px', overflow: 'auto' } }, p.events.slice(-12).reverse().map(e => h('div', `${num(e.t, 2)} s  ${e.msg}`))))));
    },
  };
  const setup = m => { mc.plant(mc.demo || {}).attach(m); };
  wb = new ESE.Workbench({ source: store.get('code', key, mc.starter), onChange: v => store.set('code', key, v), setup, extraViews: [view], view: 'macchina' });
  const result = h('div.result');
  const verify = h('button.btn.primary', { onclick: () => {
    result.replaceChildren(h('p.dim', 'Verifica in corso: il firmware viene eseguito contro l\'impianto in tutti gli scenari…'));
    setTimeout(() => {
      const r = ESE.verify.runExercise(mc, wb.source);
      if (!r.compile.ok) { wb.compile(); result.replaceChildren(h('div.bad', 'Il programma non compila.')); return; }
      result.replaceChildren(r.ok ? h('div.ok.big', '✓ Tutti i requisiti verificati in tutti gli scenari.') : h('div.bad', 'Alcuni requisiti non sono soddisfatti.'),
        ...r.scenarios.map(sc => h('div.scenario' + (sc.ok ? '.ok' : '.ko'), h('h4', (sc.ok ? '✓ ' : '✗ ') + sc.name),
          h('ul.checks', sc.items.map(i => h('li.' + (i.ok ? 'ok' : 'ko'), (i.ok ? '✓ ' : '✗ ') + i.msg, h('span.got', ' — ' + i.got)))),
          h('button.btn.small', { onclick: () => { wb.showRun(sc.mcu, r.compile, sc.name); wb.view = 'macchina'; wb.refresh(true); wb.el.scrollIntoView({ behavior: 'smooth' }); } }, 'Osserva questa esecuzione'))));
      if (r.ok) store.set('done', key, { at: Date.now() });
    }, 20);
  } }, 'Verifica i requisiti');
  main.append(h('div.page.wide', h('div.crumbs', h('a', { href: '#/macchine' }, 'Macchine'), ' / ', mc.title),
    h('h1', mc.title, h('span.en', ' · ' + mc.en)),
    h('p.meta', 'Strati consigliati prima: ', (mc.requires || []).map(r => h('a.req', { href: '#/strato/' + r }, r))),
    richText(mc.text),
    h('h3', 'Ingressi e uscite'), h('table.grid', h('tr', ['Pin', 'Direzione', 'Sigla', 'Funzione'].map(t => h('th', t))), mc.io.map(([pin, d, n, f]) => h('tr', h('td.mono', pin), h('td', d === 'in' ? 'ingresso' : 'uscita'), h('td.mono', n), h('td', f)))),
    h('h3', 'Banco: firmware e impianto'), h('p.dim', 'Compila ed esegui: l\'impianto riceve prodotti di continuo; usa il pannello operatore e i guasti. Nella vista «Analizzatore logico» trovi tutti i segnali scambiati fra firmware e impianto.'),
    wb.el, h('div.row', verify, h('button.btn.small', { onclick: () => { if (confirm('Ripristinare il firmware iniziale?')) { wb.editor.value = mc.starter; store.set('code', key, mc.starter); wb.r = null; } } }, 'Firmware iniziale')), result));
  wb.compile();
  return wb;
}

ESE.machinesPage = machinesPage;
ESE.PROJECTS = PROJECTS;
})(typeof globalThis !== 'undefined' ? globalThis : this);
