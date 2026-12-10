# ese-cc, il compilatore C didattico

ese-cc compila nel browser, senza rete, un sottoinsieme del C99 per l'ATmega328P. È scritto da zero in JavaScript (`engine/compiler/`) e produce un'immagine della Flash che l'emulatore esegue, con la mappa righe C ↔ indirizzi per il passo-passo, i breakpoint e la vista «Assembly».

Non è avr-gcc e non ne imita le ottimizzazioni: genera codice semplice e leggibile. Gli stessi programmi sono compilati con `avr-gcc -mmcu=atmega328p -Os` nella CI, eseguiti nell'emulatore e confrontati (`validation/avr-gcc-diff.js`).

## Fasi

1. **Preprocessore** (`front.js`): `#include` dei soli header forniti, `#define` con macro a funzione, `#if/#ifdef/#elif/#else/#endif`, `defined`. `F_CPU` vale `16000000UL` se non definito.
2. **Analisi lessicale e sintattica con tipi** (`parse.js`): albero tipizzato, conversioni implicite secondo le regole del C (promozioni intere, conversioni aritmetiche usuali), costanti valutate alla compilazione.
3. **Generazione del codice** (`gen.js`): assembly AVR testuale con direttive `.line` per la mappa delle righe.
4. **Assemblatore** (`engine/avr/asm.js`): due passate, simboli, `lo8()`/`hi8()`/`pm()`, immagine binaria e file Intel HEX.

## Tipi (come avr-gcc)

| Tipo | Byte |
|---|---|
| `char`, `signed char`, `unsigned char`, `int8_t`, `uint8_t`, `bool` | 1 (`char` con segno) |
| `int`, `short`, `unsigned`, `int16_t`, `uint16_t`, puntatori | 2 |
| `long`, `int32_t`, `uint32_t` | 4 |

Sull'AVR non c'è padding nelle struct: i campi sono consecutivi.

## Supportato

struct, union, enum, typedef, array anche multidimensionali, puntatori e aritmetica dei puntatori, puntatori a funzione, `static` (anche locali), `const`, `volatile`, `extern`, `switch`, `do/while`, `for`, `break/continue`, operatore ternario, virgola, inizializzatori di array e struct, stringhe letterali, `sizeof`, `offsetof`, `ISR(vettore_vect)`, `PROGMEM` con `pgm_read_byte`/`pgm_read_word`, `asm("...")` con le istruzioni AVR (senza operandi C), `_delay_ms`/`_delay_us` con argomento costante (tempo esatto in cicli), `sei`/`cli`, `sleep_enable`/`sleep_cpu`/`sleep_disable` (solo modo idle), `wdt_enable`/`wdt_disable`/`wdt_reset`.

Header: `avr/io.h` (generato dalla tabella dei registri della avr-libc), `avr/interrupt.h`, `avr/pgmspace.h`, `avr/wdt.h`, `avr/sleep.h`, `util/delay.h`, `stdint.h`, `stdbool.h`, `stddef.h`.

## Non supportato

`float`/`double`, `long long`, `goto`, campi di bit, funzioni variadiche, array a lunghezza variabile, `malloc` (non c'è heap), libreria standard (`stdio.h`, `string.h`, …). Il compilatore lo dice con un messaggio in italiano e un suggerimento. Le API Arduino (`pinMode`, `digitalWrite`, `delay`, …) sono riconosciute e rifiutate con la spiegazione di quale registro usare: sono C++ della libreria Arduino, non C, e nascondono l'hardware.

## Diagnosi didattiche

Oltre agli errori, il compilatore avvisa di:
- variabile usata sia in una ISR sia nel resto del programma senza `volatile`;
- scorrimenti di una quantità pari o superiore alla larghezza del tipo;
- assegnamenti che troncano una costante;
- confronti fra valori con e senza segno che possono dare risultati inattesi.

## Memoria e avvio

- `.data` (variabili con valore iniziale) da 0x0100, poi `.bss` (azzerata), poi spazio libero; lo stack scende da RAMEND (0x08FF).
- Codice di avvio: tabella dei 26 vettori (`jmp`), `__init` (r1 = 0, SREG = 0, SP = RAMEND), `__do_copy_data`, `__do_clear_bss`, `call main`, poi `__stop_program` (ciclo infinito con interrupt disabilitati) se `main` ritorna. I vettori senza ISR puntano a `__bad_interrupt`, che salta all'indirizzo 0, come in avr-gcc.
- Moltiplicazione con l'istruzione `MUL`; divisione e modulo con le routine `__udivmodhi4`, `__divmodhi4`, `__udivmodsi4`, `__divmodsi4`; moltiplicazione a 32 bit con `__mulsi3`. La divisione per zero ferma il programma con una diagnosi (in avr-gcc il risultato è indefinito).

## Convenzione di chiamata (diversa da avr-gcc)

| Uso | Registri |
|---|---|
| Accumulatore (risultato, valore restituito) | r18–r21 |
| Secondo operando | r22–r25 |
| Indirizzi | Z (r31:r30) |
| Temporanei | X (r27:r26), r16, r17, r2–r5 |
| Puntatore al frame, conservato dalla funzione chiamata | Y (r29:r28) |
| Sempre zero | r1 |

Gli argomenti vanno sullo stack da destra a sinistra e li toglie chi chiama. Per questo il codice di ese-cc **non è linkabile** con oggetti compilati da avr-gcc, che passa gli argomenti nei registri da r25 in giù. Le ISR salvano r0, SREG, r1, r2–r5, r16–r27, r30, r31 (e Y se usano un frame).

Gli accessi `volatile` a 16 bit leggono prima il byte basso e scrivono prima il byte alto, come richiede il registro TEMP dei timer. Le operazioni su un bit dei registri fra 0x20 e 0x3F diventano `sbi`/`cbi`/`sbic`/`sbis`.
