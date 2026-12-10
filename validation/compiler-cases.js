// Casi di prova del compilatore: ogni programma scrive i risultati su GPIOR0 con out8/out16/out32.
// I valori attesi seguono le regole del C con le dimensioni di avr-gcc (int a 16 bit).
// In CI gli stessi programmi vengono compilati anche con avr-gcc e i risultati devono coincidere
// (validation/avr-gcc-diff.js): così si controllano a vicenda il compilatore didattico,
// l'emulatore e queste attese scritte a mano.
'use strict';
const PRELUDE = `#include <avr/io.h>
#include <stdint.h>
void out8(uint8_t v) { GPIOR0 = v; }
void out16(uint16_t v) { out8(v & 0xFF); out8(v >> 8); }
void out32(uint32_t v) { out16(v & 0xFFFF); out16(v >> 16); }
`;
const u16 = v => v & 0xFFFF, u32 = v => v >>> 0;
const CASES = [
  { name: 'aritmetica int16', body: `
    int16_t a = 1000, b = -37;
    out16(a + b); out16(a * b); out16(a / b); out16(a % b); out16(b / 5); out16(b % 5);`,
    expect: [[2, 963], [2, u16(-37000)], [2, u16(-27)], [2, 1], [2, u16(-7)], [2, u16(-2)]] },
  { name: 'uint8 e promozione a int', body: `
    uint8_t x = 200, y = 100;
    uint8_t s = x + y; out8(s);
    out16(x + y);
    out8(x + y > 255);
    uint8_t z = 0; z--; out8(z);`,
    expect: [[1, 44], [2, 300], [1, 1], [1, 255]] },
  { name: 'char con segno', body: `
    char c = -56; int16_t ci = c; out16(ci);
    uint8_t uc = 200; int16_t ui = uc; out16(ui);`,
    expect: [[2, u16(-56)], [2, 200]] },
  { name: 'spostamenti', body: `
    uint16_t u = 0x8001; out16(u >> 1);
    int16_t sv = -16; out16(sv >> 2);
    out16(1 << 15);
    uint32_t big = 1UL << 20; out32(big);
    uint8_t n = 3; out16(u << n);
    int16_t sn = -1000; uint8_t k = 3; out16(sn >> k);`,
    expect: [[2, 0x4000], [2, u16(-4)], [2, 0x8000], [4, 0x100000], [2, 8], [2, u16(-125)]] },
  { name: 'confronti con e senza segno', body: `
    int16_t m = -1; uint16_t um = 1;
    out8(m < 0); out8(m < (int16_t)um); out8((uint16_t)m > um);
    int32_t big = -70000L; out8(big < -65536L); out8(big >= 0);`,
    expect: [[1, 1], [1, 1], [1, 1], [1, 1], [1, 0]] },
  { name: 'aritmetica a 32 bit', body: `
    uint32_t p = 123456789UL, q = 1000;
    out32(p * 3); out32(p / q); out32(p % q);
    int32_t r = -123456789L; out32(r / 1000); out32(r % 1000);
    out32(p + q); out32(q - p);`,
    expect: [[4, 370370367], [4, 123456], [4, 789], [4, u32(-123456)], [4, u32(-789)], [4, 123457789], [4, u32(1000 - 123456789)]] },
  { name: 'moltiplicazione 32x32', body: `
    uint32_t a = 0x12345678UL, b = 0x9ABCDEF1UL; out32(a * b);
    int32_t c = -46341L; out32(c * c);`,
    expect: [[4, Number((0x12345678n * 0x9ABCDEF1n) & 0xFFFFFFFFn)], [4, u32(Math.imul(-46341, -46341))]] },
  { name: 'cicli e array', body: `
    uint8_t arr[10]; uint16_t sum = 0;
    for (uint8_t i = 0; i < 10; i++) arr[i] = i * i;
    for (uint8_t i = 0; i < 10; i++) sum += arr[i];
    out16(sum);`,
    expect: [[2, 285]] },
  { name: 'while, do, break, continue', body: `
    uint8_t k = 0, cnt = 0;
    while (1) { k++; if (k % 2) continue; cnt++; if (k >= 10) break; }
    out8(k); out8(cnt);
    uint8_t d = 0; do { d += 3; } while (d < 10); out8(d);`,
    expect: [[1, 10], [1, 5], [1, 12]] },
  { name: 'funzioni e ricorsione', globals: `
    uint16_t fib(uint8_t n) { return n < 2 ? n : fib(n - 1) + fib(n - 2); }
    int16_t sub3(int16_t a, int16_t b, int16_t c) { return a - b - c; }`, body: `
    out16(fib(15)); out16(sub3(100, 30, 5));`,
    expect: [[2, 610], [2, 65]] },
  { name: 'puntatori', globals: `
    void swap(int16_t *a, int16_t *b) { int16_t t = *a; *a = *b; *b = t; }`, body: `
    int16_t a1 = 5, b1 = 7; swap(&a1, &b1); out16(a1); out16(b1);
    uint8_t buf[4] = {1, 2, 3, 4}; uint8_t *pp = buf; pp += 2; out8(*pp); out8(pp[1]); out16(pp - buf);
    uint16_t w[3] = {100, 200, 300}; uint16_t *pw = &w[2]; out16(*pw); out16(pw - w); pw--; out16(*pw);`,
    expect: [[2, 7], [2, 5], [1, 3], [1, 4], [2, 2], [2, 300], [2, 2], [2, 200]] },
  { name: 'struct', globals: `
    struct pt { int16_t x; uint8_t y; int32_t z; };`, body: `
    struct pt s1; s1.x = -5; s1.y = 9; s1.z = 100000;
    struct pt *ps = &s1; ps->y += 1;
    out16(s1.x); out8(s1.y); out32(ps->z); out16(sizeof(struct pt));
    struct pt s2; s2 = s1; s2.x = 3; out16(s2.x + s1.x); out8(s2.y);`,
    expect: [[2, u16(-5)], [1, 10], [4, 100000], [2, 7], [2, u16(-2)], [1, 10]] },
  { name: 'globali inizializzate e stringhe', globals: `
    uint16_t g1 = 1234; uint8_t gt[3] = {7, 8, 9}; const char msg[] = "Ciao"; uint8_t zero_g;`, body: `
    out16(g1); out8(gt[2]); out8(msg[1]); out16(sizeof(msg)); out8(zero_g);
    const char *s = "xyz"; out8(s[2]);`,
    expect: [[2, 1234], [1, 9], [1, 105], [2, 5], [1, 0], [1, 122]] },
  { name: 'switch', globals: `
    uint8_t classify(uint8_t v) { switch (v) { case 0: return 10; case 1: case 2: return 20; default: return 30; } }
    uint8_t fall(uint8_t v) { uint8_t r = 0; switch (v) { case 1: r += 1; case 2: r += 2; break; case 3: r = 9; } return r; }`, body: `
    out8(classify(0)); out8(classify(2)); out8(classify(7)); out8(fall(1)); out8(fall(2)); out8(fall(3)); out8(fall(4));`,
    expect: [[1, 10], [1, 20], [1, 30], [1, 3], [1, 2], [1, 9], [1, 0]] },
  { name: 'puntatori a funzione', globals: `
    uint8_t inc(uint8_t v) { return v + 1; }
    uint8_t dbl(uint8_t v) { return v * 2; }
    uint8_t (*ops[2])(uint8_t) = {inc, dbl};`, body: `
    out8(ops[0](5)); out8(ops[1](5));
    uint8_t (*f)(uint8_t) = dbl; out8(f(21));`,
    expect: [[1, 6], [1, 10], [1, 42]] },
  { name: 'PROGMEM e LPM', globals: `
    #include <avr/pgmspace.h>
    const uint8_t table[] PROGMEM = {11, 22, 33};
    const uint16_t wt[] PROGMEM = {1000, 2000};`, body: `
    out8(pgm_read_byte(&table[1])); out16(pgm_read_word(&wt[1]));`,
    expect: [[1, 22], [2, 2000]] },
  { name: 'variabili static locali', globals: `
    uint8_t counter(void) { static uint8_t c = 5; return c++; }`, body: `
    counter(); counter(); out8(counter());`,
    expect: [[1, 7]] },
  { name: 'valutazione cortocircuitata', globals: `
    uint8_t calls = 0;
    uint8_t f1(void) { calls++; return 0; }`, body: `
    if (f1() && f1()) { out8(99); } out8(calls);
    if (f1() || 1) { out8(calls); }`,
    expect: [[1, 1], [1, 2]] },
  { name: 'operatore ternario e logici', body: `
    int16_t v = 5; out16(v > 3 ? 100 : 200); out8(!v); out8(!!v); out8(v == 5 && v != 4);`,
    expect: [[2, 100], [1, 0], [1, 1], [1, 1]] },
  { name: 'assegnamenti composti e ++ sugli array', body: `
    uint16_t aa[3] = {10, 20, 30}; uint8_t idx = 0;
    aa[idx++] += 5; out16(aa[0]); out8(idx);
    uint16_t *qq = aa; *qq++ = 99; out16(aa[0]); out16(*qq);
    aa[2] <<= 2; out16(aa[2]); aa[1] /= 3; out16(aa[1]);
    uint8_t t = 10; uint8_t r = t++; out8(r); out8(t); r = --t; out8(r);`,
    expect: [[2, 15], [1, 1], [2, 99], [2, 20], [2, 120], [2, 6], [1, 10], [1, 11], [1, 10]] },
  { name: 'conversioni', body: `
    uint32_t L = 0x12345678UL; out8((uint8_t)L); out16((uint16_t)(L >> 8));
    int8_t sn = -3; uint16_t us = sn; out16(us);
    int32_t wide = sn; out32(wide);
    int16_t m1 = -300, m2 = 7; out16(m1 * m2);`,
    expect: [[1, 0x78], [2, 0x3456], [2, 65533], [4, 0xFFFFFFFD], [2, u16(-2100)]] },
  { name: 'operatori bit a bit', body: `
    uint8_t bb = 0xA5; out8(bb & 0x0F); out8(bb | 0x40); out8(bb ^ 0xFF); out8(~bb);
    uint16_t w = 0x00F0; w |= 0x0100; w &= ~0x0010; out16(w);`,
    expect: [[1, 0x05], [1, 0xE5], [1, 0x5A], [1, 0x5A], [2, 0x01E0]] },
  { name: 'registri I/O e TEMP a 16 bit', body: `
    PORTB = 0x55; out8(PORTB); DDRD |= _BV(3); out8(DDRD); DDRD &= ~_BV(3); out8(DDRD);
    OCR1A = 0x1234; out16(OCR1A); ICR1 = 40000; out16(ICR1);`,
    expect: [[1, 0x55], [1, 0x08], [1, 0x00], [2, 0x1234], [2, 40000]] },
  { name: 'enum e typedef', globals: `
    typedef enum { IDLE, RUN = 5, STOP } state_t;
    typedef struct { state_t s; uint8_t n; } ctx_t;`, body: `
    state_t st = STOP; out16(st);
    ctx_t c; c.s = RUN; c.n = 2; out16(c.s + c.n);`,
    expect: [[2, 6], [2, 7]] },
  { name: 'molte variabili locali (frame oltre Y+63)', globals: `
    uint16_t big(uint8_t k) { uint8_t pad[80]; for (uint8_t i = 0; i < 80; i++) pad[i] = i; uint16_t s = 0; s += pad[k]; s += pad[79]; return s; }`, body: `
    out16(big(10));`,
    expect: [[2, 89]] },
];

function source(c) { return PRELUDE + (c.globals || '') + '\nint main(void) {' + c.body + '\n    while (1) { }\n}\n'; }
function expectedBytes(c) { const out = []; for (const [w, v] of c.expect) for (let i = 0; i < w; i++) out.push(Number((BigInt.asUintN(32, BigInt(v)) >> BigInt(8 * i)) & 0xFFn)); return out; }

module.exports = { CASES, PRELUDE, source, expectedBytes };
