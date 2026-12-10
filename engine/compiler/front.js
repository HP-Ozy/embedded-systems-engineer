// Compilatore didattico «ese-cc», parte 1: header di sistema, lexer e preprocessore.
// Gli header <avr/io.h> & co. sono generati dalla tabella dei registri (a sua volta generata da avr-libc):
// le definizioni coincidono con quelle che usa avr-gcc.
'use strict';
(function (G) {
const ESE = G.ESE = G.ESE || {};

class CcError extends Error {
  constructor(msg, line, hint) { super(msg); this.line = line; this.hint = hint; }
}

/* ───────── Header di sistema ───────── */
function headers() {
  const dev = ESE.ATMEGA328P, hx = n => '0x' + n.toString(16).toUpperCase();
  const io = ['// <avr/io.h> per ATmega328P, generato dalla tabella di avr-libc',
    '#include <stdint.h>',
    '#define _BV(bit) (1 << (bit))',
    `#define RAMSTART ${hx(dev.RAMSTART)}`, `#define RAMEND ${hx(dev.RAMEND)}`, `#define FLASHEND ${hx(dev.FLASHEND)}`, `#define E2END ${hx(dev.E2END)}`,
    '#define bit_is_set(sfr, bit) ((sfr) & _BV(bit))', '#define bit_is_clear(sfr, bit) (!((sfr) & _BV(bit)))',
    '#define loop_until_bit_is_set(sfr, bit) do { } while (bit_is_clear(sfr, bit))',
    '#define loop_until_bit_is_clear(sfr, bit) do { } while (bit_is_set(sfr, bit))'];
  for (const r of dev.regs) {
    io.push(`#define ${r.name} (*(volatile uint${r.size * 8}_t *)${hx(r.addr)})`);
    for (const [b, n] of Object.entries(r.bits)) io.push(`#define ${r.name === 'SREG' ? 'SREG_' + b : b} ${n}`);
  }
  // Nomi dei pin di avr/portpins.h (PB5 = 5 ecc.)
  for (const [L, n] of [['B', 8], ['C', 7], ['D', 8]]) for (let i = 0; i < n; i++) io.push(`#define P${L}${i} ${i}`);
  for (const v of dev.vectors) io.push(`#define ${v.name}_vect __vector_${v.num}`, `#define ${v.name}_vect_num ${v.num}`);
  io.push('#define BADISR_vect __vector_default');
  return {
    'stdint.h': ['typedef signed char int8_t;', 'typedef unsigned char uint8_t;', 'typedef int int16_t;', 'typedef unsigned int uint16_t;',
      'typedef long int32_t;', 'typedef unsigned long uint32_t;', '#define INT8_MAX 127', '#define INT8_MIN (-128)', '#define UINT8_MAX 255',
      '#define INT16_MAX 32767', '#define INT16_MIN (-32767-1)', '#define UINT16_MAX 65535U', '#define INT32_MAX 2147483647L',
      '#define INT32_MIN (-2147483647L-1)', '#define UINT32_MAX 4294967295UL'].join('\n'),
    'stdbool.h': '#define bool _Bool\n#define true 1\n#define false 0',
    'stddef.h': '#define NULL ((void *)0)\ntypedef unsigned int size_t;\n#define offsetof(T, m) __builtin_offsetof(T, m)',
    'avr/io.h': io.join('\n'),
    'avr/interrupt.h': '#define sei() __builtin_sei()\n#define cli() __builtin_cli()\n#define reti() __builtin_reti()',
    'util/delay.h': '// _delay_ms e _delay_us vogliono una costante nota alla compilazione, come in avr-libc',
    'avr/sleep.h': '#define SLEEP_MODE_IDLE 0\n#define sleep_cpu() __builtin_sleep()\n#define sleep_enable() (SMCR |= _BV(SE))\n#define sleep_disable() (SMCR &= ~_BV(SE))',
    'avr/wdt.h': ['#define wdt_reset() __builtin_wdr()', '#define WDTO_15MS 0', '#define WDTO_30MS 1', '#define WDTO_60MS 2', '#define WDTO_120MS 3',
      '#define WDTO_250MS 4', '#define WDTO_500MS 5', '#define WDTO_1S 6', '#define WDTO_2S 7', '#define WDTO_4S 8', '#define WDTO_8S 9'].join('\n'),
    'avr/pgmspace.h': '#define PROGMEM __attribute__((__progmem__))\n#define pgm_read_byte(a) __builtin_lpm8(a)\n#define pgm_read_word(a) __builtin_lpm16(a)',
  };
}

const FORBIDDEN_INCLUDES = {
  'Arduino.h': 'Arduino.h è l\'API Arduino, scritta in C++: nasconde i registri dietro pinMode e digitalWrite. Qui si programma in C bare-metal: usa <avr/io.h>.',
  'stdio.h': 'Sul microcontrollore non c\'è uno schermo: printf andrebbe collegato a una periferica. In questo corso la seriale la scrivi tu, registro per registro.',
  'stdlib.h': 'malloc e la memoria dinamica non sono disponibili: nel firmware industriale la memoria si decide alla compilazione, così il consumo è noto e non si frammenta.',
  'math.h': 'Il 328P non ha unità a virgola mobile: ogni operazione float costa centinaia di cicli e circa 1-2 KB di Flash. Qui si usa l\'aritmetica intera e la virgola fissa.',
  'string.h': 'Le funzioni sulle stringhe le scrivi tu: è uno degli esercizi.',
};
const ARDUINO_API = {
  pinMode: 'pinMode(13, OUTPUT) equivale a DDRB |= _BV(PB5).', digitalWrite: 'digitalWrite(13, HIGH) equivale a PORTB |= _BV(PB5).',
  digitalRead: 'digitalRead(2) equivale a (PIND & _BV(PD2)) != 0.', analogRead: 'analogRead lo costruisci tu con ADMUX, ADCSRA, ADCL e ADCH.',
  analogWrite: 'analogWrite è un timer in modo PWM: TCCRnA, TCCRnB e OCRnx.', delay: 'delay(ms) qui si scrive _delay_ms(ms), con #include <util/delay.h>.',
  millis: 'millis() è un timer che genera un interrupt ogni millisecondo e un contatore: lo costruisci nello strato sui timer.',
  Serial: 'Serial è una classe C++ dell\'API Arduino. La USART si programma con UBRR0, UCSR0B e UDR0.', setup: null, loop: null,
  printf: 'printf non esiste sul microcontrollore senza una periferica collegata. Scrivi una tua funzione che manda i caratteri alla USART.',
  malloc: 'Nel firmware di questo corso non c\'è memoria dinamica: alloca staticamente.',
};

/* ───────── Lexer ───────── */
const PUNCT = ['<<=', '>>=', '...', '->', '++', '--', '<<', '>>', '<=', '>=', '==', '!=', '&&', '||', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '##',
  '+', '-', '*', '/', '%', '&', '|', '^', '~', '!', '<', '>', '=', '?', ':', ';', ',', '.', '(', ')', '[', ']', '{', '}', '#'];

function lex(src, file = '') {
  const toks = []; let i = 0, line = 1, bol = true, sp = false;
  const err = (m, h) => { throw new CcError(m, line, h); };
  while (i < src.length) {
    const c = src[i];
    if (c === '\n') { toks.push({ t: 'nl', line }); line++; i++; bol = true; continue; }
    if (c === ' ' || c === '\t' || c === '\r') { i++; sp = true; continue; }
    if (c === '\\' && src[i + 1] === '\n') { i += 2; line++; continue; }
    if (src.startsWith('//', i)) { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (src.startsWith('/*', i)) {
      const e = src.indexOf('*/', i + 2); if (e < 0) err('Commento /* mai chiuso con */');
      for (let k = i; k < e; k++) if (src[k] === '\n') line++;
      i = e + 2; continue;
    }
    const start = i; const spBefore = sp; sp = false;
    if (/[A-Za-z_]/.test(c)) { while (i < src.length && /\w/.test(src[i])) i++; toks.push({ t: 'id', v: src.slice(start, i), line, bol, sp: spBefore }); bol = false; continue; }
    if (/\d/.test(c) || (c === '.' && /\d/.test(src[i + 1]))) {
      while (i < src.length && /[\w.]/.test(src[i])) i++;
      const txt = src.slice(start, i);
      const m = /^(0[xX][0-9a-fA-F]+|0[bB][01]+|0[0-7]*|[1-9]\d*)([uUlL]*)$/.exec(txt);
      if (!m) {
        if (/[.eE]/.test(txt) && !/^0[xX]/.test(txt)) err(`Numero con la virgola «${txt}»`, 'Il compilatore di questo corso non usa la virgola mobile: il 328P non ha hardware per i float. Usa interi e la virgola fissa (ad esempio i millivolt al posto dei volt).');
        err(`Numero scritto male: «${txt}»`);
      }
      const body = m[1], suf = m[2].toLowerCase();
      const val = /^0[bB]/.test(body) ? parseInt(body.slice(2), 2) : /^0[xX]/.test(body) ? parseInt(body, 16) : body.length > 1 && body[0] === '0' ? parseInt(body, 8) : parseInt(body, 10);
      toks.push({ t: 'num', v: val, uns: suf.includes('u'), long: suf.includes('l'), dec: /^[1-9]|^0$/.test(body), line, bol, text: txt }); bol = false; continue;
    }
    if (c === '"' || c === "'") {
      i++; let s = '';
      while (i < src.length && src[i] !== c) {
        if (src[i] === '\n') err(c === '"' ? 'Stringa non chiusa: manca il secondo "' : "Carattere non chiuso: manca il secondo '");
        if (src[i] === '\\') {
          i++; const e = src[i];
          const map = { n: 10, r: 13, t: 9, 0: 0, '\\': 92, "'": 39, '"': 34, a: 7, b: 8, f: 12, v: 11 };
          if (e === 'x') { const h = /^[0-9a-fA-F]{1,2}/.exec(src.slice(i + 1))[0]; s += String.fromCharCode(parseInt(h, 16)); i += 1 + h.length; continue; }
          if (!(e in map)) err(`Sequenza di escape sconosciuta «\\${e}»`);
          s += String.fromCharCode(map[e]); i++; continue;
        }
        s += src[i++];
      }
      i++;
      if (c === "'") { if (s.length !== 1) err(`Un carattere tra apici contiene una sola lettera: «'${s}'»`); toks.push({ t: 'num', v: s.charCodeAt(0), chr: true, line, bol }); }
      else toks.push({ t: 'str', v: s, line, bol });
      bol = false; continue;
    }
    const p = PUNCT.find(p => src.startsWith(p, i));
    if (!p) err(`Carattere inatteso «${c}»`);
    i += p.length; toks.push({ t: 'op', v: p, line, bol, sp: spBefore }); bol = false;
  }
  toks.push({ t: 'nl', line }, { t: 'eof', line });
  void file;
  return toks;
}

/* ───────── Preprocessore ───────── */
function preprocess(src, opts = {}) {
  const H = headers();
  const macros = new Map();
  const define = (name, body, params) => macros.set(name, { body, params });
  for (const [k, v] of Object.entries(opts.defines || {})) define(k, lex(String(v)).filter(t => t.t !== 'nl' && t.t !== 'eof'));
  if (!macros.has('F_CPU')) define('F_CPU', lex('16000000UL').filter(t => t.t !== 'nl' && t.t !== 'eof'));
  define('__AVR_ATmega328P__', lex('1').slice(0, 1));
  define('__ESE_CC__', lex('1').slice(0, 1));
  const out = []; const included = new Set(); const warnings = [];

  function expand(tokens, hide = new Set()) {
    const res = [];
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (t.t !== 'id' || !macros.has(t.v) || hide.has(t.v)) { res.push(t); continue; }
      const m = macros.get(t.v);
      if (m.params) {
        if (!(tokens[i + 1] && tokens[i + 1].v === '(')) { res.push(t); continue; }
        const args = []; let depth = 0, cur = [], j = i + 2;
        for (; j < tokens.length; j++) {
          const x = tokens[j];
          if (x.v === '(' && x.t === 'op') depth++;
          if (x.v === ')' && x.t === 'op') { if (depth === 0) break; depth--; }
          if (x.v === ',' && x.t === 'op' && depth === 0) { args.push(cur); cur = []; continue; }
          cur.push(x);
        }
        if (j >= tokens.length) throw new CcError(`La macro ${t.v}( non ha la parentesi chiusa`, t.line);
        args.push(cur);
        if (m.params.length === 0 && args.length === 1 && args[0].length === 0) args.length = 0;
        if (args.length !== m.params.length) throw new CcError(`La macro ${t.v} vuole ${m.params.length} argomenti, ne ha ricevuti ${args.length}`, t.line);
        const exArgs = args.map(a => expand(a, hide));
        const body = [];
        for (let k = 0; k < m.body.length; k++) {
          const b = m.body[k];
          const pi = b.t === 'id' ? m.params.indexOf(b.v) : -1;
          if (b.t === 'op' && b.v === '#' && m.body[k + 1] && m.params.includes(m.body[k + 1].v)) {
            body.push({ t: 'str', v: args[m.params.indexOf(m.body[k + 1].v)].map(x => x.text || x.v).join(' '), line: t.line }); k++; continue;
          }
          if (pi >= 0) body.push(...exArgs[pi].map(x => ({ ...x, line: t.line }))); else body.push({ ...b, line: t.line });
        }
        const h2 = new Set(hide); h2.add(t.v);
        res.push(...expand(body, h2));
        i = j;
      } else {
        const h2 = new Set(hide); h2.add(t.v);
        res.push(...expand(m.body.map(b => ({ ...b, line: t.line })), h2));
      }
    }
    return res;
  }

  function evalIf(tokens, line) {
    // sostituisce defined(X) e defined X, poi espande e valuta con il parser delle costanti
    const t2 = [];
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (t.t === 'id' && t.v === 'defined') {
        let name;
        if (tokens[i + 1].v === '(') { name = tokens[i + 2].v; i += 3; } else { name = tokens[i + 1].v; i++; }
        t2.push({ t: 'num', v: macros.has(name) ? 1 : 0, line }); continue;
      }
      t2.push(t);
    }
    const ex = expand(t2).map(t => t.t === 'id' ? { t: 'num', v: 0, line } : t);
    return ESE.CcParse.constExprTokens(ex, line);
  }

  function run(text, fname, depth) {
    if (depth > 8) throw new CcError('Troppi #include annidati');
    const toks = lex(text, fname);
    const stack = [];   // per #if: { active, taken }
    const active = () => stack.every(s => s.active);
    let lineToks = [];
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i];
      if (t.t !== 'nl' && t.t !== 'eof') { lineToks.push(t); continue; }
      const L = lineToks; lineToks = [];
      if (!L.length) continue;
      if (L[0].t === 'op' && L[0].v === '#') {
        const d = L[1] ? L[1].v : '', rest = L.slice(2), line = L[0].line;
        const inFile = fname === '' ? line : 0;
        if (d === 'ifdef' || d === 'ifndef') { const has = macros.has(rest[0].v); stack.push({ active: d === 'ifdef' ? has : !has, taken: d === 'ifdef' ? has : !has }); continue; }
        if (d === 'if') { const v = active() ? evalIf(rest, line) : 0; stack.push({ active: !!v, taken: !!v }); continue; }
        if (d === 'elif') { const s = stack[stack.length - 1]; if (s.taken) s.active = false; else { s.active = !!evalIf(rest, line); s.taken = s.active; } continue; }
        if (d === 'else') { const s = stack[stack.length - 1]; if (!s) throw new CcError('#else senza #if', inFile); s.active = !s.taken; s.taken = true; continue; }
        if (d === 'endif') { if (!stack.length) throw new CcError('#endif senza #if', inFile); stack.pop(); continue; }
        if (!active()) continue;
        if (d === 'include') {
          let name;
          if (rest[0] && rest[0].t === 'str') name = rest[0].v;
          else name = rest.slice(1, -1).map(x => x.v).join('');
          if (FORBIDDEN_INCLUDES[name]) throw new CcError(`#include <${name}> non è disponibile`, inFile, FORBIDDEN_INCLUDES[name]);
          if (!(name in H)) throw new CcError(`Header sconosciuto <${name}>`, inFile, 'Sono disponibili: ' + Object.keys(H).map(h => '<' + h + '>').join(' '));
          if (included.has(name)) continue;
          included.add(name);
          run(H[name], name, depth + 1);
          continue;
        }
        if (d === 'define') {
          const name = rest[0].v;
          if (rest[1] && rest[1].v === '(' && !rest[1].sp) {
            const params = []; let k = 2;
            while (rest[k] && rest[k].v !== ')') { if (rest[k].t === 'id') params.push(rest[k].v); k++; }
            define(name, rest.slice(k + 1), params);
          } else define(name, rest.slice(1));
          continue;
        }
        if (d === 'undef') { macros.delete(rest[0].v); continue; }
        if (d === 'error') throw new CcError('#error ' + rest.map(x => x.v).join(' '), inFile);
        if (d === 'warning') { warnings.push({ line: inFile, msg: rest.map(x => x.v).join(' ') }); continue; }
        if (d === 'pragma') continue;
        throw new CcError(`Direttiva sconosciuta #${d}`, inFile);
      }
      if (!active()) continue;
      for (const x of expand(L)) out.push(fname === '' ? x : { ...x, line: 0 });
    }
    if (stack.length) throw new CcError('Manca un #endif');
  }
  run(src, '', 0);
  out.push({ t: 'eof', line: out.length ? out[out.length - 1].line : 1 });
  return { tokens: out, warnings, macros };
}

ESE.CcFront = { lex, preprocess, headers, CcError, ARDUINO_API, FORBIDDEN_INCLUDES };
})(typeof globalThis !== 'undefined' ? globalThis : this);
