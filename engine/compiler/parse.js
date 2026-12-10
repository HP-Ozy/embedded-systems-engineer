// Compilatore didattico «ese-cc», parte 2: parser e controllo dei tipi.
// Produce un albero già tipizzato, con tutte le conversioni implicite del C rese esplicite.
// Le dimensioni sono quelle di avr-gcc: char 8 bit (con segno), int 16, long 32, puntatori 16.
'use strict';
(function (G) {
const ESE = G.ESE = G.ESE || {};
const { CcError, ARDUINO_API } = ESE.CcFront;

/* ───────── Tipi ───────── */
const I = (name, size, uns, extra = {}) => ({ k: 'int', name, size, uns, ...extra });
const T = {
  void: { k: 'void', size: 0, name: 'void' },
  char: I('char', 1, false), schar: I('signed char', 1, false), uchar: I('unsigned char', 1, true),
  short: I('short', 2, false), ushort: I('unsigned short', 2, true),
  int: I('int', 2, false), uint: I('unsigned int', 2, true),
  long: I('long', 4, false), ulong: I('unsigned long', 4, true),
  bool: I('_Bool', 1, true, { bool: true }),
};
const ptr = to => ({ k: 'ptr', to, size: 2 });
const arr = (of, n) => ({ k: 'arr', of, n, size: n === null ? 0 : n * of.size });
const qual = (t, q) => (q.c || q.v) ? Object.assign(Object.create(Object.getPrototypeOf(t)), t, { const: t.const || !!q.c, volatile: t.volatile || !!q.v }) : t;
const unqual = t => { const u = { ...t }; delete u.const; delete u.volatile; return u; };
const isInt = t => t.k === 'int';
const isPtr = t => t.k === 'ptr';
const isScalar = t => t.k === 'int' || t.k === 'ptr';
function tname(t) {
  const q = (t.const ? 'const ' : '') + (t.volatile ? 'volatile ' : '');
  if (t.k === 'ptr') return tname(t.to) + ' *' + (t.const ? ' const' : '');
  if (t.k === 'arr') return `${tname(t.of)}[${t.n === null ? '' : t.n}]`;
  if (t.k === 'struct') return q + 'struct ' + t.tag;
  if (t.k === 'fn') return 'funzione';
  return q + (t.alias || t.name);
}
function same(a, b) {
  if (a.k !== b.k) return false;
  if (a.k === 'int') return a.size === b.size && a.uns === b.uns && !!a.bool === !!b.bool;
  if (a.k === 'ptr') return same(a.to, b.to) || a.to.k === 'void' || b.to.k === 'void';
  if (a.k === 'struct') return a.id === b.id;
  if (a.k === 'arr') return same(a.of, b.of);
  return true;
}
function promote(t) { return t.k === 'int' && t.size < 2 ? T.int : t.k === 'int' ? unqual(t) : t; }
function common(a, b) {
  a = promote(a); b = promote(b);
  if (a.size === b.size) return a.uns || b.uns ? (a.size === 4 ? T.ulong : T.uint) : (a.size === 4 ? T.long : T.int);
  return a.size > b.size ? (a.size === 4 ? (a.uns ? T.ulong : T.long) : a) : (b.size === 4 ? (b.uns ? T.ulong : T.long) : b);
}
// Valore ridotto alla larghezza del tipo, come farebbe il registro vero.
function wrap(v, t) {
  if (t.k === 'ptr') return v & 0xFFFF;
  if (t.bool) return v ? 1 : 0;
  const bits = t.size * 8;
  if (bits === 32) return t.uns ? v >>> 0 : v | 0;
  const m = v & ((1 << bits) - 1);
  return !t.uns && (m & (1 << (bits - 1))) ? m - (1 << bits) : m;
}

const TYPE_KW = new Set(['void', 'char', 'short', 'int', 'long', 'signed', 'unsigned', '_Bool', 'struct', 'union', 'enum', 'const', 'volatile',
  'static', 'extern', 'typedef', 'inline', 'register', 'auto', 'float', 'double', '__attribute__']);

class Parser {
  constructor(tokens, opts = {}) {
    this.toks = tokens; this.p = 0; this.opts = opts;
    this.scopes = [new Map()]; this.tags = [new Map()];
    this.globals = []; this.functions = []; this.strings = []; this.warnings = [];
    this.fn = null; this.loopDepth = 0; this.switchStack = [];
    this.usage = new Map();   // nome globale → { isr: Set, main: Set, writeIsr, writeMain }
    this.structId = 0; this.staticN = 0;
  }
  /* — token — */
  peek(o = 0) { return this.toks[this.p + o]; }
  next() { return this.toks[this.p++]; }
  is(v, o = 0) { const t = this.peek(o); return t && (t.t === 'op' || t.t === 'id') && t.v === v; }
  accept(v) { if (this.is(v)) { this.p++; return true; } return false; }
  line() { const t = this.peek(); return t ? t.line : 0; }
  err(m, h, line) { throw new CcError(m, line === undefined ? this.line() || (this.toks[this.p - 1] || {}).line : line, h); }
  expect(v, what) {
    if (this.accept(v)) return;
    const t = this.peek();
    if (v === ';') { const prev = this.toks[this.p - 1]; this.err(`Manca il punto e virgola dopo «${prev ? prev.v : ''}»`, 'In C ogni istruzione finisce con ;', prev ? prev.line : undefined); }
    this.err(`Mi aspettavo «${v}»${what ? ' ' + what : ''} e invece c'è «${t.t === 'eof' ? 'la fine del file' : t.v}»`);
  }
  ident() { const t = this.next(); if (t.t !== 'id') this.err(`Mi aspettavo un nome e invece c'è «${t.v}»`, null, t.line); return t.v; }

  /* — simboli — */
  lookup(n) { for (let i = this.scopes.length - 1; i >= 0; i--) if (this.scopes[i].has(n)) return this.scopes[i].get(n); return null; }
  declare(n, sym) {
    const s = this.scopes[this.scopes.length - 1];
    if (s.has(n)) {
      const old = s.get(n);
      if (old.kind === 'fn' && sym.kind === 'fn') { if (sym.defined && old.defined) this.err(`La funzione «${n}» è definita due volte`); Object.assign(old, sym.defined ? sym : {}); return old; }
      if (old.kind === 'global' && sym.kind === 'global' && (old.extern || sym.extern)) { Object.assign(old, sym.extern ? {} : sym); return old; }
      this.err(`«${n}» è già dichiarato in questo blocco`);
    }
    s.set(n, sym); return sym;
  }
  lookupTag(n) { for (let i = this.tags.length - 1; i >= 0; i--) if (this.tags[i].has(n)) return this.tags[i].get(n); return null; }
  push() { this.scopes.push(new Map()); this.tags.push(new Map()); }
  pop() { this.scopes.pop(); this.tags.pop(); }

  /* ───────── dichiarazioni ───────── */
  isTypeStart(o = 0) {
    const t = this.peek(o);
    if (!t || t.t !== 'id') return false;
    if (TYPE_KW.has(t.v)) return true;
    const s = this.lookup(t.v);
    return !!(s && s.kind === 'typedef');
  }
  attributes(into) {
    while (this.is('__attribute__')) {
      this.next(); this.expect('('); this.expect('(');
      let depth = 2;
      while (depth > 0) { const t = this.next(); if (t.v === '(') depth++; else if (t.v === ')') depth--; else if (t.t === 'id' && /progmem/.test(t.v)) into.progmem = true; else if (t.t === 'eof') this.err('__attribute__ non chiuso'); }
    }
  }
  specifiers() {
    const s = { storage: null, q: {}, attrs: {} }; let base = null, sign = null, size = null, cnt = 0, line = this.line();
    for (;;) {
      const t = this.peek();
      if (t.t !== 'id') break;
      const v = t.v;
      if (v === 'const') { this.next(); s.q.c = true; continue; }
      if (v === 'volatile') { this.next(); s.q.v = true; continue; }
      if (v === 'static' || v === 'extern' || v === 'typedef' || v === 'register' || v === 'auto') { this.next(); s.storage = v === 'register' || v === 'auto' ? s.storage : v; continue; }
      if (v === 'inline') { this.next(); continue; }
      if (v === '__attribute__') { this.attributes(s.attrs); continue; }
      if (v === 'float' || v === 'double') this.err(`Il tipo «${v}» non è disponibile`, 'Il 328P non ha unità a virgola mobile. Usa interi in unità piccole (millivolt, decimi di grado) o la virgola fissa: è quello che si fa nel firmware industriale con microcontrollori come questo.');
      if (v === 'signed' || v === 'unsigned') { this.next(); sign = v; cnt++; continue; }
      if (v === 'short') { this.next(); size = 'short'; cnt++; continue; }
      if (v === 'long') { this.next(); if (size === 'long') this.err('«long long» (64 bit) non è disponibile in questo compilatore'); size = 'long'; cnt++; continue; }
      if (v === 'char' || v === 'int' || v === 'void' || v === '_Bool') { this.next(); base = v; cnt++; continue; }
      if (v === 'struct' || v === 'union') { this.next(); base = this.structSpec(v === 'union'); cnt++; continue; }
      if (v === 'enum') { this.next(); base = this.enumSpec(); cnt++; continue; }
      if (!base && !sign && !size) { const sym = this.lookup(v); if (sym && sym.kind === 'typedef') { this.next(); base = sym.type; cnt++; continue; } }
      break;
    }
    if (!cnt) return null;
    let t;
    if (base && typeof base === 'object') t = base;
    else if (base === 'void') t = T.void;
    else if (base === '_Bool') t = T.bool;
    else if (base === 'char') t = sign === 'unsigned' ? T.uchar : sign === 'signed' ? T.schar : T.char;
    else if (size === 'short') t = sign === 'unsigned' ? T.ushort : T.short;
    else if (size === 'long') t = sign === 'unsigned' ? T.ulong : T.long;
    else t = sign === 'unsigned' ? T.uint : T.int;
    void line;
    s.type = qual(t, s.q);
    return s;
  }
  structSpec(isUnion) {
    let tag = null;
    if (this.peek().t === 'id' && !this.is('{')) tag = this.ident();
    let st = tag ? this.lookupTag(tag) : null;
    if (!this.is('{')) {
      if (!st) { st = { k: 'struct', tag, id: ++this.structId, size: 0, fields: [], complete: false, union: isUnion }; this.tags[this.tags.length - 1].set(tag, st); }
      return st;
    }
    if (!st || st.complete) { st = { k: 'struct', tag: tag || `(anonima ${this.structId + 1})`, id: ++this.structId, size: 0, fields: [], complete: false, union: isUnion }; if (tag) this.tags[this.tags.length - 1].set(tag, st); }
    this.expect('{');
    let off = 0, max = 0;
    while (!this.accept('}')) {
      const sp = this.specifiers(); if (!sp) this.err('Mi aspettavo il tipo di un campo della struct');
      do {
        const d = this.declarator(sp.type);
        if (this.accept(':')) this.err('I campi di bit (bit-field) non sono disponibili: usa maschere e operatori bit a bit, che sono il modo portabile di toccare i bit.');
        if (d.type.k === 'struct' && !d.type.complete) this.err(`La struct ${d.type.tag} è usata prima di essere completata`);
        st.fields.push({ name: d.name, type: d.type, off: isUnion ? 0 : off });
        off += d.type.size; max = Math.max(max, d.type.size);
      } while (this.accept(','));
      this.expect(';');
    }
    // Sull'AVR non c'è allineamento: i campi stanno uno dopo l'altro senza buchi (avr-gcc fa lo stesso).
    st.size = isUnion ? max : off; st.complete = true;
    return st;
  }
  enumSpec() {
    if (this.peek().t === 'id' && !this.is('{')) this.ident();
    if (this.accept('{')) {
      let v = 0;
      while (!this.accept('}')) {
        const n = this.ident();
        if (this.accept('=')) v = this.constExpr();
        this.declare(n, { kind: 'const', value: v, type: T.int });
        v++;
        if (!this.accept(',')) { this.expect('}'); break; }
      }
    }
    return T.int;
  }
  // Restituisce { name, type, params } applicando puntatori, array e parametri nell'ordine giusto
  declarator(base, abstract = false) {
    const d = this.declInner(abstract);
    return { name: d.name, type: d.wrap(base), params: d.params, line: d.line };
  }
  declInner(abstract) {
    const ptrs = [];
    while (this.accept('*')) { const q = {}; while (this.is('const') || this.is('volatile')) q[this.next().v === 'const' ? 'c' : 'v'] = true; ptrs.push(q); }
    let name = null, inner = null, line = this.line();
    if (this.is('(') && (this.is('*', 1) || (this.peek(1).t === 'id' && !this.isTypeStart(1) && !abstract))) { this.next(); inner = this.declInner(abstract); this.expect(')'); }
    else if (this.peek().t === 'id' && !this.isTypeStart()) name = this.ident();
    else if (!abstract) this.err(`Mi aspettavo il nome di una variabile o di una funzione e invece c'è «${this.peek().v}»`);
    const suf = []; let params = null;
    for (;;) {
      if (this.accept('[')) {
        let n = null;
        if (!this.is(']')) n = this.constExpr('La dimensione di un array deve essere nota alla compilazione: nel firmware la memoria si decide prima.');
        if (n !== null && n <= 0) this.err('Un array deve avere almeno una cella');
        this.expect(']'); suf.push({ arr: n });
      } else if (this.accept('(')) {
        const ps = [];
        if (this.is('void') && this.is(')', 1)) { this.next(); }
        else if (!this.is(')')) {
          do {
            if (this.accept('...')) this.err('Le funzioni con argomenti variabili (...) non sono disponibili');
            const sp = this.specifiers(); if (!sp) this.err(`Mi aspettavo il tipo di un parametro e invece c'è «${this.peek().v}»`);
            const pd = this.declarator(sp.type, true);
            let t = pd.type;
            if (t.k === 'arr') t = ptr(t.of);            // un array passato a una funzione diventa un puntatore
            if (t.k === 'fn') t = ptr(t);
            ps.push({ name: pd.name, type: t });
          } while (this.accept(','));
        }
        this.expect(')');
        suf.push({ fn: ps }); if (!params) params = ps;
      } else break;
    }
    if (inner) { name = inner.name; line = inner.line; if (inner.params) params = inner.params; }
    const wrapT = t => {
      for (const q of ptrs) t = qual(ptr(t), q);
      for (let i = suf.length - 1; i >= 0; i--) {
        if ('arr' in suf[i]) { if (t.k === 'fn') this.err('Non si può fare un array di funzioni: usa un array di puntatori a funzione'); t = arr(t, suf[i].arr); }
        else t = { k: 'fn', ret: t, params: suf[i].fn, size: 2 };
      }
      return inner ? inner.wrap(t) : t;
    };
    return { name, wrap: wrapT, params: inner ? inner.params || params : params, line };
  }

  /* ───────── livello esterno ───────── */
  program() {
    while (this.peek().t !== 'eof') this.external();
    // variabili condivise tra ISR e resto del programma senza volatile
    for (const [name, u] of this.usage) {
      const g = this.globals.find(x => x.name === name);
      let et = g && g.type; while (et && et.k === 'arr') et = et.of;   // per un array conta il qualificatore degli elementi
      if (!g || g.type.volatile || g.type.const || et.volatile || et.const) continue;
      if (u.isr.size && u.main.size && (u.writeIsr || u.writeMain))
        this.warnings.push({ line: g.line, msg: `«${name}» è usata sia nell'interrupt (${[...u.isr].join(', ')}) sia in ${[...u.main].join(', ')}, ma non è volatile.`,
          hint: 'Questo compilatore didattico rilegge sempre la memoria, quindi qui funziona; avr-gcc con -Os può tenere il valore in un registro e non vedere mai le modifiche fatte dall\'interrupt. Dichiarala volatile.' });
    }
    return { globals: this.globals, functions: this.functions, strings: this.strings, warnings: this.warnings };
  }
  external() {
    if (this.is('ISR')) return this.isrDef();
    if (this.accept(';')) return;
    const line = this.line();
    const sp = this.specifiers();
    if (!sp) {
      const t = this.peek();
      if (t.t === 'id' && this.is('(', 1)) this.err(`Manca il tipo restituito dalla funzione «${t.v}»`, 'In C si scrive ad esempio «void ' + t.v + '(void)» oppure «int ' + t.v + '(void)».');
      this.err(`Fuori dalle funzioni mi aspettavo una dichiarazione e invece c'è «${t.v}»`, t.t === 'id' && !this.lookup(t.v) ? 'Le istruzioni vanno scritte dentro una funzione, ad esempio dentro main.' : undefined);
    }
    if (this.accept(';')) return;   // solo struct/enum
    for (;;) {
      const d = this.declarator(sp.type);
      this.attributes(sp.attrs);
      if (sp.storage === 'typedef') { this.declare(d.name, { kind: 'typedef', type: d.type.k === 'int' ? { ...d.type, alias: d.name } : d.type }); }
      else if (d.type.k === 'fn') {
        if (d.name === 'main' && d.type.ret.k !== 'int' && d.type.ret.k !== 'void') this.err('main restituisce int');
        const sym = this.declare(d.name, { kind: 'fn', name: d.name, type: d.type, line: d.line, defined: false, static: sp.storage === 'static' });
        if (this.is('{')) { this.fnDef(sym, d, line); return; }
      } else this.globalVar(d, sp, line);
      if (this.accept(',')) continue;
      this.expect(';');
      return;
    }
  }
  globalVar(d, sp, line) {
    let t = d.type;
    if (t.k === 'void') this.err(`La variabile «${d.name}» non può essere void`);
    const g = { kind: 'global', name: d.name, label: d.name, type: t, line, extern: sp.storage === 'extern', progmem: !!sp.attrs.progmem, init: null };
    if (this.accept('=')) {
      g.init = this.initializer(t);
      if (t.k === 'arr' && t.n === null) { t = g.type = arr(t.of, g.init.count); }
    }
    if (t.k === 'arr' && t.n === null && !g.extern) this.err(`L'array «${d.name}» non ha dimensione`);
    if (t.k === 'struct' && !t.complete) this.err(`La struct ${t.tag} non è completa`);
    const deepConst = x => x.const || (x.k === 'arr' && deepConst(x.of));
    if (g.progmem && !deepConst(t)) this.err(`«${d.name}» è PROGMEM ma non const`, 'Ciò che sta nella Flash non si può modificare durante l\'esecuzione: dichiaralo const.');
    const sym = this.declare(d.name, g);
    if (sym === g) this.globals.push(g);
  }
  // Inizializzatore costante: restituisce { bytes: [...], count } già nel formato della memoria
  initializer(t) {
    const bytes = new Array(t.size || 0).fill(0); let count = 0;
    const putInt = (off, v, size) => { for (let i = 0; i < size; i++) bytes[off + i] = (v >>> (8 * i)) & 0xFF; };
    const one = (type, off) => {
      if (type.k === 'arr') {
        if (this.peek().t === 'str' && isInt(type.of) && type.of.size === 1) {
          const s = this.next().v; while (this.peek().t === 'str') this.err('Concatenazione di stringhe non supportata');
          for (let i = 0; i <= s.length; i++) bytes[off + i] = i < s.length ? s.charCodeAt(i) : 0;
          return s.length + 1;
        }
        this.expect('{', 'per i valori dell\'array'); let i = 0;
        while (!this.is('}')) {
          if (type.n !== null && i >= type.n) this.err(`Troppi valori: l'array ha ${type.n} celle`);
          one(type.of, off + i * type.of.size); i++;
          if (!this.accept(',')) break;
        }
        this.expect('}'); return i;
      }
      if (type.k === 'struct') {
        this.expect('{'); let i = 0;
        while (!this.is('}')) { const f = type.fields[i++]; if (!f) this.err('Troppi valori per la struct'); one(f.type, off + f.off); if (!this.accept(',')) break; }
        this.expect('}'); return 1;
      }
      if (type.k === 'ptr' && this.peek().t === 'str') { const s = this.next().v; const lab = this.addString(s); relocs.push({ off, label: lab }); return 1; }
      if (type.k === 'ptr' && this.is('&')) { this.next(); const n = this.ident(); const s = this.lookup(n); if (!s || s.kind !== 'global') this.err('Qui serve l\'indirizzo di una variabile globale'); relocs.push({ off, label: s.label }); return 1; }
      if (type.k === 'ptr' && this.peek().t === 'id' && this.lookup(this.peek().v) && this.lookup(this.peek().v).kind === 'fn') { const n = this.ident(); relocs.push({ off, label: n, pm: true }); return 1; }
      const e = this.assignExpr();
      const v = this.constVal(e);
      if (v === null) this.err('Una variabile globale si inizializza con un valore noto alla compilazione', 'Il valore viene copiato dalla Flash alla SRAM dal codice di avvio, prima di main.');
      putInt(off, wrap(v, type), type.size); return 1;
    };
    const relocs = [];
    if (t.k === 'arr' && t.n === null) {
      // dimensione dedotta: prima si conta
      const save = this.p; const tmp = { ...t, n: 100000 };
      const n = one(tmp, 0); this.p = save; bytes.length = 0;
      t = arr(t.of, n); bytes.length = t.size; bytes.fill(0);
      count = one(t, 0);
    } else count = one(t, 0);
    return { bytes, count, relocs };
  }
  addString(s) { const lab = `.Lstr${this.strings.length}`; this.strings.push({ label: lab, value: s }); return lab; }

  fnDef(sym, d, line) {
    if (sym.defined) this.err(`La funzione «${d.name}» è definita due volte`);
    sym.defined = true; sym.type = d.type;
    const f = { name: d.name, label: d.name, type: d.type, params: [], locals: [], frame: 0, body: null, line, isr: null, calls: new Set(), static: sym.static };
    this.fn = f; this.push();
    let poff = 0;
    for (const p of d.params || []) {
      if (!p.name) this.err(`Un parametro della funzione «${d.name}» non ha nome`);
      const ps = { kind: 'param', name: p.name, type: p.type, poff };
      poff += p.type.size;
      this.declare(p.name, ps); f.params.push(ps);
    }
    f.body = this.block(false);
    this.pop(); this.fn = null;
    this.functions.push(f);
  }
  isrDef() {
    const line = this.line(); this.next(); this.expect('(');
    const v = this.ident(); this.expect(')');
    this.attributes({});
    const m = /^__vector_(\d+|default)$/.exec(v);
    if (!m) this.err(`«${v}» non è il nome di un vettore d'interrupt`, 'I nomi dei vettori finiscono in _vect, ad esempio TIMER1_COMPA_vect, e sono definiti in <avr/io.h>.');
    const num = m[1] === 'default' ? 'default' : +m[1];
    if (this.functions.some(f => f.isr === num)) this.err(`C'è già un'ISR per questo vettore`);
    const f = { name: v, label: v, type: { k: 'fn', ret: T.void, params: [] }, params: [], locals: [], frame: 0, line, isr: num, calls: new Set() };
    const vname = (ESE.ATMEGA328P.vectors.find(x => x.num === num) || { name: 'BADISR' }).name;
    f.displayName = `ISR(${vname}_vect)`;
    this.fn = f; this.push();
    f.body = this.block(false);
    this.pop(); this.fn = null;
    this.functions.push(f);
  }

  /* ───────── istruzioni ───────── */
  block(newScope = true) {
    const line = this.line();
    this.expect('{');
    if (newScope) this.push();
    const items = [];
    while (!this.is('}')) {
      if (this.peek().t === 'eof') this.err('Manca una parentesi graffa } di chiusura', 'Ogni { aperta deve avere la sua }.', line);
      items.push(...this.blockItem());
    }
    this.next();
    if (newScope) this.pop();
    return { k: 'block', items, line };
  }
  blockItem() {
    if (this.isTypeStart() && !(this.peek(1) && this.peek(1).v === ':')) return this.localDecl();
    return [this.statement()];
  }
  localDecl() {
    const line = this.line();
    const sp = this.specifiers(); const out = [];
    if (this.accept(';')) return out;
    do {
      const d = this.declarator(sp.type);
      if (sp.storage === 'typedef') { this.declare(d.name, { kind: 'typedef', type: d.type }); continue; }
      if (d.type.k === 'fn') { this.declare(d.name, { kind: 'fn', name: d.name, type: d.type, defined: false }); continue; }
      if (d.type.k === 'void') this.err(`La variabile «${d.name}» non può essere void`);
      if (sp.storage === 'static' || sp.storage === 'extern') {
        // statica locale: vive nella SRAM come una globale, ma il nome resta visibile solo qui
        const g = { kind: 'global', name: d.name, label: `${this.fn.name}.${d.name}.${++this.staticN}`, type: d.type, line, init: null, progmem: !!sp.attrs.progmem };
        if (this.accept('=')) { g.init = this.initializer(d.type); if (d.type.k === 'arr' && d.type.n === null) g.type = arr(d.type.of, g.init.count); }
        this.declare(d.name, g); this.globals.push(g); continue;
      }
      let t = d.type, init = null;
      if (this.accept('=')) {
        if (t.k === 'arr' || t.k === 'struct') {
          const ini = this.initializer(t);
          if (t.k === 'arr' && t.n === null) t = arr(t.of, ini.count);
          init = { bytes: ini.bytes };
        } else init = { expr: this.assignExpr() };
      }
      if (t.k === 'arr' && t.n === null) this.err(`L'array «${d.name}» non ha dimensione`);
      if (t.k === 'struct' && !t.complete) this.err(`La struct ${t.tag} non è completa`);
      const sym = { kind: 'local', name: d.name, type: t, off: this.fn.frame + 1, line };
      this.fn.frame += t.size;
      this.fn.locals.push(sym);
      this.declare(d.name, sym);
      if (init && init.expr) {
        out.push({ k: 'expr', e: this.assign({ k: 'var', sym, type: t, lv: true, line }, init.expr, '=', line, true), line });
      } else if (init) out.push({ k: 'initbytes', sym, bytes: init.bytes, line });
    } while (this.accept(','));
    this.expect(';');
    return out;
  }
  statement() {
    const t = this.peek(), line = t.line;
    if (t.t === 'id') {
      switch (t.v) {
        case 'if': { this.next(); this.expect('('); const c = this.cond(this.expr()); this.expect(')', 'dopo la condizione dell\'if');
          const a = this.statement(); const b = this.accept('else') ? this.statement() : null; return { k: 'if', c, a, b, line }; }
        case 'while': { this.next(); this.expect('('); const c = this.cond(this.expr()); this.expect(')');
          this.loopDepth++; const body = this.statement(); this.loopDepth--; return { k: 'while', c, body, line }; }
        case 'do': { this.next(); this.loopDepth++; const body = this.statement(); this.loopDepth--;
          if (!this.accept('while')) this.err('Dopo il corpo di un do serve while (condizione);');
          this.expect('('); const c = this.cond(this.expr()); this.expect(')'); this.expect(';'); return { k: 'dowhile', c, body, line }; }
        case 'for': {
          this.next(); this.expect('('); this.push();
          let init = null;
          if (this.isTypeStart()) init = { k: 'block', items: this.localDecl(), line };
          else { if (!this.is(';')) init = { k: 'expr', e: this.expr(), line }; this.expect(';'); }
          const c = this.is(';') ? null : this.cond(this.expr()); this.expect(';');
          const step = this.is(')') ? null : this.expr(); this.expect(')');
          this.loopDepth++; const body = this.statement(); this.loopDepth--;
          this.pop();
          return { k: 'for', init, c, step, body, line };
        }
        case 'switch': {
          this.next(); this.expect('('); let e = this.rvalue(this.expr()); this.expect(')');
          if (!isInt(e.type)) this.err('switch vuole un valore intero');
          e = this.conv(e, promote(e.type));
          const sw = { k: 'switch', e, cases: [], def: null, line };
          this.switchStack.push(sw); this.loopDepth++;
          sw.body = this.statement();
          this.loopDepth--; this.switchStack.pop();
          return sw;
        }
        case 'case': {
          this.next(); const sw = this.switchStack[this.switchStack.length - 1];
          if (!sw) this.err('case fuori da uno switch');
          const v = wrap(this.constExpr('Il valore di un case deve essere una costante.'), sw.e.type); this.expect(':');
          if (sw.cases.some(c => c.v === v)) this.err(`Il caso ${v} compare due volte`);
          const c = { v, id: sw.cases.length }; sw.cases.push(c);
          return { k: 'case', c, line };
        }
        case 'default': { this.next(); this.expect(':'); const sw = this.switchStack[this.switchStack.length - 1]; if (!sw) this.err('default fuori da uno switch'); if (sw.def) this.err('Due default nello stesso switch'); sw.def = true; return { k: 'default', line }; }
        case 'break': { this.next(); if (!this.loopDepth) this.err('break fuori da un ciclo o da uno switch'); this.expect(';'); return { k: 'break', line }; }
        case 'continue': { this.next(); this.expect(';'); return { k: 'continue', line }; }
        case 'return': {
          this.next(); const rt = this.fn.type.ret;
          if (this.accept(';')) { if (rt.k !== 'void' && this.fn.name !== 'main') this.err(`La funzione «${this.fn.name}» deve restituire un valore di tipo ${tname(rt)}`); return { k: 'return', e: null, line }; }
          let e = this.rvalue(this.expr());
          if (rt.k === 'void') this.err(`La funzione «${this.fn.name}» è void: non restituisce valori`);
          e = this.convAssign(e, rt, 'il valore restituito'); this.expect(';');
          return { k: 'return', e, line };
        }
        case 'goto': this.err('goto non è disponibile in questo corso', 'Nel firmware strutturato si usano cicli, funzioni e macchine a stati: sono più facili da verificare.');
        case 'asm': case '__asm__': case '__asm': {
          this.next(); while (this.is('volatile') || this.is('__volatile__')) this.next();
          this.expect('('); const s = this.next(); if (s.t !== 'str') this.err('asm vuole una stringa con le istruzioni');
          let text = s.v; while (this.peek().t === 'str') text += this.next().v;
          if (this.accept(':')) this.err('asm con operandi non è supportato: scrivi solo istruzioni senza operandi C');
          this.expect(')'); this.expect(';');
          return { k: 'asm', text, line };
        }
      }
    }
    if (this.is('{')) return this.block();
    if (this.accept(';')) return { k: 'empty', line };
    const e = this.expr();
    this.expect(';');
    return { k: 'expr', e, line };
  }
  cond(e) {
    e = this.rvalue(e);
    if (!isScalar(e.type)) this.err('Una condizione deve essere un numero o un puntatore');
    if (e.k === 'assign' && !e.parens) this.warnings.push({ line: e.line, msg: 'Assegnamento usato come condizione: forse volevi scrivere == ?', hint: 'In C «=» assegna e «==» confronta.' });
    return e;
  }

  /* ───────── espressioni ───────── */
  expr() {
    let e = this.assignExpr();
    while (this.is(',')) { const line = this.line(); this.next(); const r = this.assignExpr(); e = { k: 'comma', l: e, r: this.rvalue(r), type: this.rvalue(r).type, line }; }
    return e;
  }
  assignExpr() {
    const l = this.condExpr();
    const t = this.peek();
    if (t.t === 'op' && ['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>='].includes(t.v)) {
      this.next();
      const r = this.assignExpr();
      return this.assign(l, r, t.v, t.line);
    }
    return l;
  }
  assign(l, r, op, line, init) {
    if (!l.lv) this.err('A sinistra di un assegnamento serve una variabile (o comunque qualcosa che ha un indirizzo)', null, line);
    if (l.type.k === 'arr') this.err('Un array non si assegna in blocco: copia le celle una per una', null, line);
    if (l.type.const && !init) this.err(`Non si può modificare «${this.describe(l)}»: è const`, null, line);
    this.noteWrite(l);
    r = this.rvalue(r);
    if (op === '=') {
      if (l.type.k === 'struct') { if (!same(l.type, r.type)) this.err('Struct di tipo diverso', null, line); return { k: 'assign', l, r, type: l.type, line }; }
      return { k: 'assign', l, r: this.convAssign(r, l.type, 'l\'assegnamento', line), type: l.type, line };
    }
    const bop = op.slice(0, -1);
    if (isPtr(l.type) && (bop === '+' || bop === '-')) {
      if (!isInt(r.type)) this.err('A un puntatore si somma un intero', null, line);
      return { k: 'opassign', op: bop, l, r: this.conv(r, T.int), pt: T.uint, scale: this.elemSize(l.type, line), type: l.type, line };
    }
    if (!isInt(l.type) || !isInt(r.type)) this.err(`L'operatore ${op} vuole numeri interi`, null, line);
    const pt = (bop === '<<' || bop === '>>') ? promote(l.type) : common(l.type, r.type);
    const rr = (bop === '<<' || bop === '>>') ? this.conv(r, T.int) : this.conv(r, pt);
    this.checkShift(bop, rr, pt, line);
    return { k: 'opassign', op: bop, l, r: rr, pt, type: l.type, line };
  }
  condExpr() {
    const c = this.binary(0);
    if (this.is('?')) {
      const line = this.line(); this.next();
      const a = this.rvalue(this.expr()); this.expect(':'); const b = this.rvalue(this.condExpr());
      let t;
      if (isInt(a.type) && isInt(b.type)) t = common(a.type, b.type);
      else if (isPtr(a.type)) t = a.type; else if (isPtr(b.type)) t = b.type;
      else if (a.type.k === 'void' && b.type.k === 'void') t = T.void;
      else this.err('I due rami di ?: devono avere tipi compatibili', null, line);
      return { k: 'cond', c: this.cond(c), a: t.k === 'void' ? a : this.conv(a, t), b: t.k === 'void' ? b : this.conv(b, t), type: t, line };
    }
    return c;
  }
  binary(minPrec) {
    const PREC = { '||': 1, '&&': 2, '|': 3, '^': 4, '&': 5, '==': 6, '!=': 6, '<': 7, '>': 7, '<=': 7, '>=': 7, '<<': 8, '>>': 8, '+': 9, '-': 9, '*': 10, '/': 10, '%': 10 };
    let l = this.unary();
    for (;;) {
      const t = this.peek();
      const pr = t.t === 'op' ? PREC[t.v] : undefined;
      if (!pr || pr <= minPrec) return l;
      this.next();
      const r = this.binary(pr);
      l = this.mkBin(t.v, l, r, t.line);
    }
  }
  mkBin(op, l, r, line) {
    l = this.rvalue(l); r = this.rvalue(r);
    if (op === '&&' || op === '||') return { k: op === '&&' ? 'and' : 'or', l: this.cond(l), r: this.cond(r), type: T.int, line };
    const lt = l.type, rt = r.type;
    if (op === '+' || op === '-') {
      if (isPtr(lt) && isInt(rt)) return { k: 'padd', p: l, i: this.conv(r, T.int), scale: this.elemSize(lt, line), sub: op === '-', type: unqual(lt), line };
      if (op === '+' && isInt(lt) && isPtr(rt)) return { k: 'padd', p: r, i: this.conv(l, T.int), scale: this.elemSize(rt, line), sub: false, type: unqual(rt), line };
      if (op === '-' && isPtr(lt) && isPtr(rt)) return { k: 'pdiff', l, r, scale: this.elemSize(lt, line), type: T.int, line };
    }
    if (['==', '!=', '<', '>', '<=', '>='].includes(op)) {
      if (isPtr(lt) || isPtr(rt)) {
        const nul = e => this.constVal(e) === 0;
        if (!(isPtr(lt) && isPtr(rt)) && !(isPtr(lt) && nul(r)) && !(isPtr(rt) && nul(l))) this.err('Si confronta un puntatore con un intero', null, line);
        return { k: 'cmp', op, l: this.conv(l, T.uint), r: this.conv(r, T.uint), ctype: T.uint, type: T.int, line };
      }
      if (!isInt(lt) || !isInt(rt)) this.err(`Il confronto ${op} vuole numeri`, null, line);
      const ct = common(lt, rt);
      if (ct.uns && (!lt.uns || !rt.uns)) {
        const neg = e => { const v = this.constVal(e); return v !== null && v < 0; };
        const nonNegConst = e => { const v = this.constVal(e); return v !== null && v >= 0; };
        if (neg(l) || neg(r) || (promote(lt).uns !== promote(rt).uns && promote(lt).size === promote(rt).size && !nonNegConst(l) && !nonNegConst(r)))
          this.warnings.push({ line, msg: `Confronto tra un valore con segno e uno senza segno: il C li confronta entrambi come ${tname(ct)}.`, hint: 'Un numero negativo convertito in unsigned diventa grandissimo: -1 > 0U è vero!' });
      }
      return { k: 'cmp', op, l: this.conv(l, ct), r: this.conv(r, ct), ctype: ct, type: T.int, line };
    }
    if (!isInt(lt) || !isInt(rt)) this.err(`L'operatore ${op} vuole numeri interi (qui c'è ${tname(isInt(lt) ? rt : lt)})`, null, line);
    if (op === '<<' || op === '>>') {
      const t = promote(lt); const rr = this.conv(r, T.int);
      this.checkShift(op, rr, t, line);
      return this.fold({ k: 'bin', op, l: this.conv(l, t), r: rr, type: t, line });
    }
    const ct = common(lt, rt);
    if ((op === '/' || op === '%') && this.constVal(r) === 0) this.err('Divisione per zero', null, line);
    return this.fold({ k: 'bin', op, l: this.conv(l, ct), r: this.conv(r, ct), type: ct, line });
  }
  checkShift(op, r, t, line) {
    if (op !== '<<' && op !== '>>') return;
    const v = this.constVal(r);
    if (v !== null && (v < 0 || v >= t.size * 8))
      this.warnings.push({ line, msg: `Spostamento di ${v} bit su un ${tname(t)}, che ne ha solo ${t.size * 8}: in C il risultato non è definito.`, hint: t.size === 2 ? 'Sull\'AVR int è di 16 bit. Per lavorare a 32 bit scrivi ad esempio 1UL << ' + v + '.' : undefined });
  }
  unary() {
    const t = this.peek(), line = t.line;
    if (t.t === 'op') {
      switch (t.v) {
        case '++': case '--': { this.next(); const e = this.unary(); return this.incdec(e, t.v === '++' ? 1 : -1, true, line); }
        case '&': {
          this.next(); const e = this.unary();
          if (e.k === 'fnref') return { k: 'fnaddr', name: e.name, type: ptr(e.type), line };
          if (!e.lv) this.err('& vuole una variabile: solo ciò che sta in memoria ha un indirizzo', null, line);
          if (e.k === 'var' && e.sym.kind === 'global' && e.sym.progmem) return { k: 'addr', e, type: ptr(e.type), line, progmem: true };
          return { k: 'addr', e, type: ptr(e.type), line };
        }
        case '*': {
          this.next(); const e = this.rvalue(this.unary());
          if (!isPtr(e.type)) this.err(`* vuole un puntatore, qui c'è un ${tname(e.type)}`, null, line);
          if (e.type.to.k === 'void') this.err('Non si può leggere attraverso un void *: convertilo prima in un puntatore a un tipo preciso', null, line);
          if (e.type.to.k === 'fn') return e;
          return { k: 'deref', e, type: e.type.to, lv: true, line };
        }
        case '+': { this.next(); const e = this.rvalue(this.unary()); return this.conv(e, promote(e.type)); }
        case '-': { this.next(); const e = this.rvalue(this.unary()); if (!isInt(e.type)) this.err('- vuole un numero', null, line); const pt = promote(e.type); return this.fold({ k: 'neg', e: this.conv(e, pt), type: pt, line }); }
        case '~': { this.next(); const e = this.rvalue(this.unary()); if (!isInt(e.type)) this.err('~ vuole un intero', null, line); const pt = promote(e.type); return this.fold({ k: 'com', e: this.conv(e, pt), type: pt, line }); }
        case '!': { this.next(); const e = this.cond(this.unary()); return this.fold({ k: 'not', e, type: T.int, line }); }
        case '(': if (this.isTypeStart(1)) {
          this.next(); const tt = this.typeName(); this.expect(')');
          if (this.is('{')) this.err('I letterali composti (tipo){...} non sono supportati');
          const e = this.rvalue(this.unary());
          return this.cast(e, tt, line);
        }
      }
    }
    if (t.t === 'id' && t.v === 'sizeof') {
      this.next();
      let size;
      if (this.is('(') && this.isTypeStart(1)) { this.next(); size = this.typeName().size; this.expect(')'); }
      else { const e = this.unary(); size = e.type.size; }
      return { k: 'num', v: size, type: T.uint, line };
    }
    // offsetof(tipo, campo) di <stddef.h>: costante calcolata dalla disposizione della struct
    if (t.t === 'id' && t.v === '__builtin_offsetof') {
      this.next(); this.expect('(');
      const st = this.typeName();
      if (st.k !== 'struct') this.err('offsetof richiede una struct o una union', null, line);
      this.expect(',');
      const name = this.next().v, f = st.fields.find(x => x.name === name);
      if (!f) this.err(`La struct ${st.tag} non ha un campo «${name}»`, null, line);
      this.expect(')');
      return { k: 'num', v: f.off, type: T.uint, line };
    }
    return this.postfix(this.primary());
  }
  typeName() { const sp = this.specifiers(); if (!sp) this.err('Mi aspettavo un tipo'); return this.declarator(sp.type, true).type; }
  cast(e, t, line) {
    if (t.k === 'void') return { k: 'cast', e, type: T.void, line };
    if (!isScalar(t) || !isScalar(e.type)) this.err(`Conversione impossibile da ${tname(e.type)} a ${tname(t)}`, null, line);
    return this.fold({ k: 'cast', e, type: t, line, explicit: true });
  }
  incdec(e, d, pre, line) {
    if (!e.lv) this.err(`${d > 0 ? '++' : '--'} vuole una variabile`, null, line);
    if (e.type.const) this.err(`Non si può modificare «${this.describe(e)}»: è const`, null, line);
    if (!isScalar(e.type)) this.err(`${d > 0 ? '++' : '--'} vuole un numero o un puntatore`, null, line);
    this.noteWrite(e);
    return { k: 'incdec', l: e, delta: d * (isPtr(e.type) ? this.elemSize(e.type, line) : 1), pre, type: e.type, line };
  }
  postfix(e) {
    for (;;) {
      const t = this.peek(), line = t.line;
      if (this.accept('[')) {
        const idx = this.rvalue(this.expr()); this.expect(']');
        const b = this.rvalue(e);
        if (isPtr(b.type) && isInt(idx.type)) e = this.indexOf(b, idx, line, e);
        else if (isInt(b.type) && isPtr(idx.type)) e = this.indexOf(idx, b, line, e);
        else this.err('[] vuole un array (o un puntatore) e un indice intero', null, line);
        continue;
      }
      if (this.accept('(')) { e = this.call(e, line); continue; }
      if (this.is('.') || this.is('->')) {
        const arrow = this.next().v === '->';
        const name = this.ident();
        let base = e;
        if (arrow) { base = this.rvalue(e); if (!isPtr(base.type) || base.type.to.k !== 'struct') this.err('-> vuole un puntatore a una struct', null, line); }
        else if (e.type.k !== 'struct') this.err('. vuole una struct', null, line);
        const st = arrow ? base.type.to : e.type;
        const f = st.fields.find(x => x.name === name);
        if (!f) this.err(`La struct ${st.tag} non ha un campo «${name}»`, `I campi sono: ${st.fields.map(x => x.name).join(', ')}`, line);
        const addr = arrow ? base : { k: 'addr', e, type: ptr(st), line };
        const ft = (st.const || (arrow ? base.type.to.const : e.type.const)) ? qual(f.type, { c: true }) : f.type;
        const fv = (arrow ? base.type.to.volatile : e.type.volatile) ? qual(ft, { v: true }) : ft;
        e = { k: 'deref', e: { k: 'offset', e: addr, off: f.off, type: ptr(fv), line }, type: fv, lv: true, line, field: name, root: e.root || e };
        continue;
      }
      if (t.t === 'op' && (t.v === '++' || t.v === '--')) { this.next(); e = this.incdec(e, t.v === '++' ? 1 : -1, false, line); continue; }
      return e;
    }
  }
  indexOf(p, idx, line, orig) {
    const v = this.constVal(idx);
    if (orig && orig.type.k === 'arr' && v !== null && orig.type.n !== null && (v < 0 || v >= orig.type.n))
      this.err(`Indice ${v} fuori dall'array «${this.describe(orig)}», che ha le celle da 0 a ${orig.type.n - 1}`, 'In C nessuno controlla gli indici durante l\'esecuzione: si scrive nella memoria della variabile accanto.', line);
    const t = p.type.to;
    return { k: 'deref', e: { k: 'padd', p, i: this.conv(idx, T.int), scale: this.elemSize(p.type, line), sub: false, type: p.type, line }, type: t, lv: true, line, root: orig && (orig.root || orig), progmem: p.progmem };
  }
  elemSize(pt, line) { const s = pt.to.k === 'void' ? 1 : pt.to.size; if (!s && pt.to.k !== 'void') this.err('Aritmetica su un puntatore a un tipo incompleto', null, line); return s; }
  call(e, line) {
    const args = [];
    if (!this.is(')')) do args.push(this.rvalue(this.assignExpr())); while (this.accept(','));
    this.expect(')');
    if (e.k === 'builtin') return this.builtin(e.name, args, line);
    let ft, target;
    if (e.k === 'fnref') { ft = e.type; target = e.name; this.fn && this.fn.calls.add(e.name); }
    else { const f = this.rvalue(e); if (!isPtr(f.type) || f.type.to.k !== 'fn') this.err('Qui si chiama qualcosa che non è una funzione', null, line); ft = f.type.to; target = f; }
    if (args.length !== ft.params.length) this.err(`${typeof target === 'string' ? `«${target}»` : 'La funzione'} vuole ${ft.params.length} argomenti, ne ha ricevuti ${args.length}`, null, line);
    const cargs = args.map((a, i) => {
      if (ft.params[i].type.k === 'struct') this.err('Le struct si passano per puntatore, non per valore (costerebbe copiare tutti i byte sullo stack)', null, line);
      return this.convAssign(a, ft.params[i].type, `l'argomento ${i + 1}`, line);
    });
    if (ft.ret.k === 'struct') this.err('Una funzione non può restituire una struct qui: passa un puntatore da riempire', null, line);
    return { k: 'call', target, args: cargs, ftype: ft, type: ft.ret, line };
  }
  builtin(name, args, line) {
    const need = n => { if (args.length !== n) this.err(`${name} vuole ${n} argomenti`, null, line); };
    const B = (k, extra = {}) => ({ k: 'builtin', name: k, args, type: T.void, line, ...extra });
    switch (name) {
      case '__builtin_sei': case '__builtin_cli': case '__builtin_wdr': case '__builtin_sleep': case '__builtin_reti': need(0); return B(name);
      case '_delay_ms': case '_delay_us': {
        need(1); const v = this.constVal(args[0]);
        if (v === null) this.err(`${name} vuole una costante nota alla compilazione`, 'Anche in avr-libc è così: il numero di cicli d\'attesa viene calcolato dal compilatore. Per attese variabili usa un ciclo che chiama _delay_ms(1) o, meglio, un timer.', line);
        if (v < 0) this.err(`${name} con un tempo negativo`, null, line);
        const fcpu = this.opts.fcpu || 16000000;
        return B(name, { cycles: Math.round(v * fcpu / (name === '_delay_ms' ? 1000 : 1000000)) });
      }
      case '__builtin_lpm8': case '__builtin_lpm16': {
        need(1); if (!isPtr(args[0].type) && !isInt(args[0].type)) this.err(`${name} vuole un indirizzo nella Flash`, null, line);
        return { k: 'builtin', name, args: [this.conv(args[0], T.uint)], type: name === '__builtin_lpm8' ? T.uchar : T.uint, line };
      }
      case 'wdt_enable': { need(1); const v = this.constVal(args[0]); if (v === null || v < 0 || v > 9) this.err('wdt_enable vuole una delle costanti WDTO_...', null, line); return B(name, { value: v }); }
      case 'wdt_disable': need(0); return B(name);
    }
    this.err(`Funzione interna sconosciuta ${name}`, null, line);
  }
  primary() {
    const t = this.next(), line = t.line;
    if (t.t === 'num') {
      let type;
      const v = t.v;
      if (t.chr) type = T.int;
      else if (t.uns && t.long) type = T.ulong;
      else if (t.long) type = v <= 0x7FFFFFFF ? T.long : T.ulong;
      else if (t.uns) type = v <= 0xFFFF ? T.uint : T.ulong;
      else if (v <= 0x7FFF) type = T.int;
      else if (!t.dec && v <= 0xFFFF) type = T.uint;
      else if (v <= 0x7FFFFFFF) type = T.long;
      else if (v <= 0xFFFFFFFF) type = T.ulong;
      else this.err(`Il numero ${t.text} è troppo grande anche per 32 bit`, null, line);
      return { k: 'num', v: wrap(v, type), type, line };
    }
    if (t.t === 'str') {
      let s = t.v; while (this.peek().t === 'str') s += this.next().v;
      const lab = this.addString(s);
      return { k: 'str', label: lab, type: arr(T.char, s.length + 1), lv: true, line, value: s };
    }
    if (t.t === 'op' && t.v === '(') {
      const e = this.expr(); this.expect(')', 'per chiudere la parentesi');
      return { ...e, parens: true };
    }
    if (t.t === 'id') {
      const builtins = ['__builtin_sei', '__builtin_cli', '__builtin_wdr', '__builtin_sleep', '__builtin_reti', '__builtin_lpm8', '__builtin_lpm16'];
      if (builtins.includes(t.v)) return { k: 'builtin', name: t.v };
      if ((t.v === '_delay_ms' || t.v === '_delay_us') && !this.lookup(t.v)) {
        if (!this.opts.included || !this.opts.included.has('util/delay.h')) this.err(`${t.v} è definita in <util/delay.h>: manca #include <util/delay.h>`, null, line);
        return { k: 'builtin', name: t.v };
      }
      if ((t.v === 'wdt_enable' || t.v === 'wdt_disable') && this.opts.included && this.opts.included.has('avr/wdt.h')) return { k: 'builtin', name: t.v };
      const s = this.lookup(t.v);
      if (!s) {
        if (t.v in ARDUINO_API && ARDUINO_API[t.v]) this.err(`«${t.v}» fa parte dell'API Arduino, che qui non c'è`, ARDUINO_API[t.v], line);
        if (t.v === 'NULL') this.err('NULL è definito in <stddef.h>', null, line);
        const near = this.similar(t.v);
        this.err(`«${t.v}» non è stato dichiarato`, near ? `Forse intendevi «${near}»?` : (this.is('(') ? 'In C una funzione va dichiarata (o definita) prima di essere usata.' : 'Ogni variabile va dichiarata prima di essere usata, ad esempio: uint8_t ' + t.v + ' = 0;'), line);
      }
      if (s.kind === 'const') return { k: 'num', v: s.value, type: T.int, line };
      if (s.kind === 'fn') return { k: 'fnref', name: s.name, type: s.type, line };
      if (s.kind === 'typedef') this.err(`«${t.v}» è un tipo, non una variabile`, null, line);
      this.noteRead(s);
      return { k: 'var', sym: s, type: s.type, lv: true, line };
    }
    this.err(`Mi aspettavo un valore e invece c'è «${t.t === 'eof' ? 'la fine del file' : t.v}»`, null, line);
  }
  similar(n) {
    const names = []; for (const s of this.scopes) for (const k of s.keys()) names.push(k);
    let best = null, bd = 3;
    const dist = (a, b) => { const d = Array.from({ length: a.length + 1 }, (_, i) => [i]); for (let j = 1; j <= b.length; j++) d[0][j] = j;
      for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[a.length][b.length]; };
    for (const k of names) { const dd = dist(n.toLowerCase(), k.toLowerCase()); if (dd < bd && !k.startsWith('__')) { bd = dd; best = k; } }
    return best;
  }
  describe(e) { if (e.k === 'var') return e.sym.name; if (e.root && e.root.k === 'var') return e.root.sym.name + (e.field ? '.' + e.field : '[...]'); return 'questa espressione'; }

  /* — uso delle variabili globali, per l'avviso su volatile — */
  noteUse(s, write) {
    if (!this.fn || !s || s.kind !== 'global') return;
    let u = this.usage.get(s.name); if (!u) this.usage.set(s.name, u = { isr: new Set(), main: new Set(), writeIsr: false, writeMain: false });
    const where = this.fn.isr !== null ? this.fn.displayName : this.fn.name;
    if (this.fn.isr !== null) { u.isr.add(where); if (write) u.writeIsr = true; } else { u.main.add(where); if (write) u.writeMain = true; }
  }
  noteRead(s) { this.noteUse(s, false); }
  noteWrite(e) { const r = e.k === 'var' ? e : e.root; if (r && r.k === 'var') this.noteUse(r.sym, true); }

  /* — conversioni — */
  rvalue(e) {
    if (e.type && e.type.k === 'arr') return { k: 'addr', e, type: ptr(e.type.of), line: e.line, progmem: e.k === 'var' && e.sym.progmem, root: e };
    if (e.k === 'fnref') return { k: 'fnaddr', name: e.name, type: ptr(e.type), line: e.line };
    if (e.k === 'builtin' && !e.type) this.err(`${e.name} è una funzione: va chiamata con le parentesi`, null, e.line);
    return e;
  }
  conv(e, t) {
    if (t.k === 'void') return e;
    if (same(unqual(e.type), unqual(t)) && e.type.k === t.k && (e.type.k !== 'int' || e.type.size === t.size)) return e.type === t ? e : { ...e, type: unqual(t) };
    return this.fold({ k: 'cast', e, type: unqual(t), line: e.line });
  }
  convAssign(e, t, what, line) {
    if (t.k === 'int' && e.type.k === 'int') {
      const v = this.constVal(e);
      if (v !== null && !t.bool && wrap(v, t) !== v && !(t.uns && v < 0 && v >= -(2 ** (t.size * 8 - 1))))
        this.warnings.push({ line: line || e.line, msg: `Il valore ${v} non sta in un ${tname(t)}: diventa ${wrap(v, t)}.`, hint: `Un ${tname(t)} va da ${t.uns ? 0 : -(2 ** (t.size * 8 - 1))} a ${t.uns ? 2 ** (t.size * 8) - 1 : 2 ** (t.size * 8 - 1) - 1}.` });
      return this.conv(e, t);
    }
    if (t.k === 'ptr') {
      if (e.type.k === 'ptr') {
        if (!same(e.type, t)) this.warnings.push({ line: line || e.line, msg: `In ${what} si converte un ${tname(e.type)} in ${tname(t)}.` });
        if (e.type.to.const && !t.to.const) this.warnings.push({ line: line || e.line, msg: `In ${what} si perde il const del puntatore.` });
        return { ...e, type: t };
      }
      if (this.constVal(e) === 0) return { k: 'num', v: 0, type: t, line: e.line };
      if (e.type.k === 'int') this.err(`In ${what} serve un puntatore e c'è un numero: se è un indirizzo, convertilo esplicitamente, ad esempio (volatile uint8_t *)0x25`, null, line || e.line);
    }
    if (t.k === 'int' && e.type.k === 'ptr') this.err(`In ${what} serve un numero e c'è un puntatore`, null, line || e.line);
    if (t.k !== e.type.k) this.err(`Tipi incompatibili in ${what}: ${tname(e.type)} e ${tname(t)}`, null, line || e.line);
    return e;
  }

  /* — costanti — */
  fold(e) { const v = this.constVal(e); return v !== null && e.k !== 'num' ? { k: 'num', v, type: e.type, line: e.line } : e; }
  constVal(e) {
    switch (e.k) {
      case 'num': return e.v;
      case 'cast': { if (e.type.k === 'void') return null; const v = this.constVal(e.e); return v === null ? null : wrap(v, e.type); }
      case 'neg': { const v = this.constVal(e.e); return v === null ? null : wrap(-v, e.type); }
      case 'com': { const v = this.constVal(e.e); return v === null ? null : wrap(~v, e.type); }
      case 'not': { const v = this.constVal(e.e); return v === null ? null : (v ? 0 : 1); }
      case 'cmp': { const a = this.constVal(e.l), b = this.constVal(e.r); if (a === null || b === null) return null;
        return ({ '==': a === b, '!=': a !== b, '<': a < b, '>': a > b, '<=': a <= b, '>=': a >= b })[e.op] ? 1 : 0; }
      case 'and': case 'or': { const a = this.constVal(e.l), b = this.constVal(e.r); if (a === null || b === null) return null; return (e.k === 'and' ? a && b : a || b) ? 1 : 0; }
      case 'cond': { const c = this.constVal(e.c), a = this.constVal(e.a), b = this.constVal(e.b); return c === null || a === null || b === null ? null : c ? a : b; }
      case 'bin': {
        const a = this.constVal(e.l), b = this.constVal(e.r); if (a === null || b === null) return null;
        const t = e.type; let r;
        switch (e.op) {
          case '+': r = a + b; break; case '-': r = a - b; break;
          case '*': r = t.size === 4 ? Math.imul(a, b) : a * b; break;
          case '/': if (b === 0) return null; r = Math.trunc(a / b); break;
          case '%': if (b === 0) return null; r = a % b; break;
          case '&': r = a & b; break; case '|': r = a | b; break; case '^': r = a ^ b; break;
          case '<<': r = b >= t.size * 8 || b < 0 ? 0 : t.size === 4 ? a << b : a * (2 ** b); break;
          case '>>': r = b >= t.size * 8 || b < 0 ? (t.uns || a >= 0 ? 0 : -1) : t.uns ? (t.size === 4 ? (a >>> b) : a >> b) : a >> b; break;
        }
        return wrap(r, t);
      }
    }
    return null;
  }
  constExpr(hint) {
    const e = this.condExpr();
    const v = this.constVal(this.rvalue(e));
    if (v === null) this.err('Qui serve un valore noto alla compilazione', hint);
    return v;
  }
}

function constExprTokens(tokens, line) {
  const p = new Parser([...tokens, { t: 'eof', line }]);
  return p.constExpr();
}

function parse(tokens, opts) { return new Parser(tokens, opts).program(); }

ESE.CcParse = { parse, constExprTokens, T, tname, wrap, promote, same };
})(typeof globalThis !== 'undefined' ? globalThis : this);
