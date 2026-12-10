// Laboratorio fisico: inventario dell'hardware, esperimenti possibili, norme di sicurezza,
// caricamento del firmware su un Arduino Uno via Web Serial (protocollo STK500 del bootloader)
// e monitor seriale per raccogliere misure dalla scheda.
// Niente parte da solo: la porta seriale si apre solo con un gesto dello studente e il caricamento
// richiede la lista di controllo e una conferma esplicita.
'use strict';
(function (G) {
const ESE = G.ESE;
const { h, store, richText } = ESE.ui;

const RULES = `- Solo bassissima tensione: alimentazione USB a 5 V, pile, alimentatore da banco con limite di corrente. **Mai la tensione di rete.**
- Prima di collegare, scollega l'alimentazione; ricollegala solo dopo aver ricontrollato i collegamenti.
- Ogni LED con il suo resistore; nessun carico oltre 20 mA su un pin; mai motori, relè o bobine direttamente sui pin.
- Motori e attuatori con driver adeguato, alimentazione separata, masse in comune, diodo di ricircolo sui carichi induttivi.
- Segnali industriali (0–10 V, 4–20 mA, 24 V) mai direttamente sui GPIO: sempre attraverso un'interfaccia di adattamento e protezione, meglio se isolata.
- Il firmware didattico non svolge funzioni di sicurezza reali: un arresto di emergenza vero è un circuito certificato.
- Il caricamento del firmware sulla scheda avviene solo dopo la tua conferma.`;

// ---------- STK500v1 (bootloader dell'Arduino Uno, 115200 baud) ----------
// Comandi usati: STK_GET_SYNC 0x30, STK_LOAD_ADDRESS 0x55, STK_PROG_PAGE 0x64, STK_LEAVE_PROGMODE 0x51,
// terminatore CRC_EOP 0x20; risposta STK_INSYNC 0x14 ... STK_OK 0x10.
class Stk500 {
  constructor(port, log) { this.port = port; this.log = log; this.buf = []; }
  async open() {
    await this.port.open({ baudRate: 115200 });
    this.reader = this.port.readable.getReader(); this.writer = this.port.writable.getWriter();
    this.reading = (async () => { try { while (true) { const { value, done } = await this.reader.read(); if (done) break; this.buf.push(...value); } } catch (e) { /* porta chiusa */ } })();
  }
  async resetBoard() { await this.port.setSignals({ dataTerminalReady: false, requestToSend: false }); await sleep(250); await this.port.setSignals({ dataTerminalReady: true, requestToSend: true }); await sleep(50); }
  async cmd(bytes, replyLen = 0, timeout = 400) {
    this.buf.length = 0; await this.writer.write(new Uint8Array([...bytes, 0x20]));
    const t0 = performance.now();
    while (this.buf.length < replyLen + 2) { if (performance.now() - t0 > timeout) throw new Error('nessuna risposta dal bootloader'); await sleep(5); }
    if (this.buf[0] !== 0x14 || this.buf[replyLen + 1] !== 0x10) throw new Error('risposta inattesa: ' + this.buf.slice(0, replyLen + 2).map(b => b.toString(16)).join(' '));
    return this.buf.slice(1, 1 + replyLen);
  }
  async sync() { for (let i = 0; i < 8; i++) { try { await this.cmd([0x30], 0, 200); return; } catch (e) { await sleep(50); } } throw new Error('impossibile sincronizzarsi con il bootloader (scheda, porta e baud corretti?)'); }
  async program(bytes, progress) {
    const PAGE = 128; // byte per pagina di Flash dell'ATmega328P
    for (let a = 0; a < bytes.length; a += PAGE) {
      const w = a >> 1; await this.cmd([0x55, w & 0xFF, w >> 8]);
      const page = Array.from(bytes.slice(a, a + PAGE)); while (page.length < PAGE) page.push(0xFF);
      await this.cmd([0x64, PAGE >> 8, PAGE & 0xFF, 0x46, ...page], 0, 1000);
      progress && progress(Math.min(1, (a + PAGE) / bytes.length));
    }
    await this.cmd([0x51]);
  }
  async close() { try { await this.reader.cancel(); this.reader.releaseLock(); this.writer.releaseLock(); await this.port.close(); } catch (e) { /* già chiusa */ } }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

function labPage(main) {
  const inv = new Set(store.load().inventory || []);
  const save = () => { store.load().inventory = [...inv]; store.save(); draw(); };
  const box = h('div'); const out = h('div');
  const cats = [...new Set(ESE.INVENTORY.map(x => x.cat))];
  const draw = () => {
    const layers = ESE.curriculum.LAYERS.filter(l => l.lab);
    const ok = layers.filter(l => l.lab.needs.every(n => inv.has(n)));
    out.replaceChildren(h('h3', `Esperimenti possibili con il tuo hardware: ${ok.length} su ${layers.length}`),
      h('ul', layers.map(l => { const miss = l.lab.needs.filter(n => !inv.has(n)); return h('li', h('a', { href: '#/strato/' + l.id + '' }, `${l.id} · ${l.title}`), miss.length ? h('span.dim', ' — manca: ' + miss.map(n => (ESE.INVENTORY.find(x => x.id === n) || { it: n }).it).join(', ')) : h('span.ok', ' — pronto')); })));
  };
  box.append(h('div.inv-grid', cats.map(c => h('div.inv-item', h('h4', c), ESE.INVENTORY.filter(x => x.cat === c).map(x => h('label.check', { title: x.note },
    h('input', { type: 'checkbox', checked: inv.has(x.id), onchange: e => { e.target.checked ? inv.add(x.id) : inv.delete(x.id); save(); } }), ' ', x.it, h('div.dim.small', x.note)))))));
  draw();
  main.append(h('div.page', h('h2', 'Laboratorio fisico'),
    h('p', 'L\'arena funziona interamente in simulazione; il banco fisico è un\'estensione facoltativa. Segna i componenti che possiedi: gli strati ti mostreranno gli esperimenti che puoi fare e, per gli altri, che cosa manca.'),
    h('div.panel.safety', h('h4', 'Norme del banco'), richText(RULES)),
    h('h3', 'Il tuo inventario'), box, out,
    h('h3', 'Piattaforme'), h('table.grid', h('tr', h('th', 'Scheda'), h('th', 'Stato'), h('th', 'Caratteristiche')), ESE.BOARDS.map(b => h('tr', h('td', b.name), h('td', b.status), h('td', h('ul', b.facts.map(f => h('li', f))))))),
    uploader(), monitor()));
}

// ---------- caricamento del firmware ----------
function uploader() {
  const host = h('div.panel');
  if (!('serial' in navigator)) { host.append(h('h4', 'Caricamento sulla scheda'), h('p.dim', 'Il tuo browser non supporta Web Serial (disponibile in Chrome ed Edge per computer, su pagine servite da localhost o HTTPS). Puoi scaricare il file .hex e caricarlo con avrdude: '), h('pre.code', 'avrdude -p atmega328p -c arduino -P <porta> -b 115200 -U flash:w:firmware.hex:i')); }
  else host.append(h('h4', 'Caricamento sulla scheda (Arduino Uno, bootloader STK500)'));
  const sources = [['__banco', 'Banco di lavoro libero'], ...Object.keys(store.load().code).filter(k => k !== '__banco').map(k => [k, k])];
  const sel = h('select', sources.map(([k, t]) => h('option', { value: k }, t)));
  const checks = ['La scheda è collegata solo via USB, senza altre alimentazioni non previste.', 'Ho ricontrollato che nulla sia collegato ai pin in modo da superare 20 mA o 5 V.', 'Motori e attuatori sono scollegati o alimentati dal loro driver, con masse in comune.', 'So che il programma partirà subito dopo il caricamento.'].map(t => [t, h('input', { type: 'checkbox' })]);
  const log = h('pre.term'); const say = t => { log.textContent += t + '\n'; };
  const compileSel = () => { const src = store.get('code', sel.value, null); if (!src) throw new Error('nessun codice salvato per questa voce'); const r = ESE.cc.compile(src); if (!r.ok) throw new Error('il programma non compila: ' + r.errors[0].msg); return r; };
  host.append(h('div.row', 'Programma: ', sel,
    h('button.btn', { onclick: () => { try { const r = compileSel(); const a = h('a', { href: URL.createObjectURL(new Blob([r.hex], { type: 'text/plain' })), download: 'firmware.hex' }); a.click(); say(`File firmware.hex generato: ${r.size.flash} byte.`); } catch (e) { say('Errore: ' + e.message); } } }, 'Scarica .hex')),
    'serial' in navigator ? [h('div.safety', checks.map(([t, c]) => h('label.check', c, ' ', t))),
      h('button.btn.primary', { onclick: async () => {
        if (!checks.every(([, c]) => c.checked)) { alert('Completa la lista di controllo prima di caricare.'); return; }
        let r; try { r = compileSel(); } catch (e) { say('Errore: ' + e.message); return; }
        if (!confirm(`Caricare ${r.size.flash} byte sulla scheda? Il programma partirà subito dopo.`)) return;
        let port; try { port = await navigator.serial.requestPort(); } catch (e) { say('Nessuna porta scelta.'); return; }
        const stk = new Stk500(port, say);
        try { await stk.open(); say('Reset della scheda…'); await stk.resetBoard(); await stk.sync(); say('Bootloader sincronizzato. Scrittura della Flash…');
          await stk.program(r.bytes, p => { if (Math.round(p * 100) % 25 === 0) say(`${Math.round(p * 100)} %`); }); say('Caricamento completato: il programma è in esecuzione sulla scheda.'); }
        catch (e) { say('Errore: ' + e.message); }
        finally { await stk.close(); }
      } }, 'Carica sulla scheda')] : null,
    log,
    h('p.dim.small', 'Questa funzione implementa il sottoinsieme del protocollo STK500v1 usato dal bootloader dell\'Arduino Uno (lo stesso del programmatore «arduino» di avrdude). Non è stata collaudata su hardware reale nella CI del progetto: se fallisce, usa il file .hex con avrdude.'));
  return host;
}

// ---------- monitor seriale: misure dalla scheda reale ----------
function monitor() {
  const host = h('div.panel', h('h4', 'Monitor seriale (misure dall\'hardware reale)'));
  if (!('serial' in navigator)) { host.append(h('p.dim', 'Richiede Web Serial.')); return host; }
  const term = h('pre.term'); const baud = h('select', [9600, 19200, 38400, 57600, 115200].map(b => h('option', { value: b, selected: b === 9600 }, b)));
  let port = null, reader = null, lines = [];
  host.append(h('div.row', 'Baud ', baud,
    h('button.btn', { onclick: async () => {
      try { port = await navigator.serial.requestPort(); await port.open({ baudRate: +baud.value }); } catch (e) { term.textContent += 'Porta non aperta: ' + e.message + '\n'; return; }
      reader = port.readable.getReader(); const dec = new TextDecoder(); let acc = '';
      try { while (true) { const { value, done } = await reader.read(); if (done) break; acc += dec.decode(value); const parts = acc.split('\n'); acc = parts.pop(); for (const l of parts) { const t = performance.now(); lines.push({ t, l }); term.textContent += l + '\n'; term.scrollTop = term.scrollHeight; } } } catch (e) { /* chiusa */ }
    } }, 'Apri'),
    h('button.btn', { onclick: async () => { try { await reader.cancel(); reader.releaseLock(); await port.close(); } catch (e) { /* già chiusa */ } } }, 'Chiudi'),
    h('button.btn', { onclick: () => { const a = h('a', { href: URL.createObjectURL(new Blob([lines.map(x => `${(x.t / 1000).toFixed(3)}\t${x.l.trim()}`).join('\n')], { type: 'text/plain' })), download: 'misure-hardware.tsv' }); a.click(); } }, 'Salva le misure')),
    term, h('p.dim.small', 'Gli istanti accanto alle righe sono misurati dal browser alla ricezione, con la latenza di USB e del sistema operativo: sono misure su hardware reale, distinte dai tempi simulati dell\'emulatore.'));
  return host;
}

ESE.labPage = labPage;
ESE.Stk500 = Stk500;
})(typeof globalThis !== 'undefined' ? globalThis : this);
