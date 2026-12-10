# Architettura

Tutto gira nel browser, da file statici: niente server, niente build, niente librerie, niente rete. Ogni file JavaScript si registra nello spazio dei nomi globale `ESE`, così l'arena funziona anche aprendo `index.html` da disco. Gli stessi file sono caricati in Node.js da `tools/load.js` per i collaudi: l'interfaccia e i test eseguono **lo stesso codice**.

```
index.html ── ordine di caricamento degli script (letto anche da tools/load.js)
│
├── engine/                     nucleo, senza interfaccia
│   ├── avr/regs-atmega328p.js  tabella dei registri generata dagli header della avr-libc (tools/gen-regs.js)
│   ├── avr/cpu.js              CPU AVR: decodifica, istruzioni, cicli, interrupt, diagnosi
│   ├── avr/peripherals.js      GPIO, Timer0/1/2, EXTINT/PCINT, ADC, USART, SPI, watchdog, EEPROM
│   ├── avr/mcu.js              ATmega328P: mappa della memoria, scheduler degli eventi, pin, VCC/brown-out
│   ├── avr/asm.js, hex.js      assemblatore AVR, Intel HEX
│   ├── compiler/               ese-cc: preprocessore, parser tipizzato, generatore di codice
│   ├── circuits/circuit.js     simulatore MNA (continua e transitorio)
│   └── validation/             runner deterministico (scenari) e sonde (segnali, latenze, stack, UART)
│
├── curriculum/                 core.js (domini, tappe, grafo, stato degli strati) + un file per dominio
├── machines/                   core.js (ESE.Plant, co-simulazione a 1 ms) + una macchina per file
├── hardware/inventory.js       componenti del banco con i loro limiti, profili delle schede
│
├── arena/                      interfaccia (DOM e SVG scritti a mano)
│   ├── ui.js                   costruttori DOM/SVG, testo formattato, progressi in localStorage
│   ├── workbench.js            editor e strumenti: registri, memoria, analizzatore logico, oscilloscopio,
│   │                           interrupt, seriale, assembly, guasti
│   ├── bench.js                banco dei circuiti, multimetro
│   ├── machines.js             arena delle macchine: HMI, diagramma degli stati, impianto, guasti
│   ├── lab.js                  laboratorio fisico: inventario, liste di controllo, caricamento STK500, misure
│   └── app.js                  instradamento, mappa, percorso, pagina di uno strato, grafo, glossario
│
├── validation/                 collaudi in Node (node validation/run.js) e confronto con avr-gcc
└── firmware/avr/examples/      firmware di riferimento compilati sia con avr-gcc sia con ese-cc
```

## Flusso di un esercizio

1. Lo studente scrive C nell'editor.
2. `ESE.cc.compile` produce l'immagine della Flash, la mappa delle righe e i simboli.
3. `ESE.verify.runExercise` crea, per ogni scenario, un nuovo `Atmega328p`, applica gli ingressi e i guasti dello scenario (`setup`, `during`), esegue per il tempo simulato previsto, poi chiama `check`.
4. `check` legge lo stato **reale** dell'emulatore attraverso `ESE.probe` (fronti sui pin, frequenze, durate, latenze degli interrupt, byte trasmessi, uso dello stack, registri) e lo confronta con i requisiti o con l'esecuzione della soluzione di riferimento negli stessi scenari.
5. L'interfaccia mostra le singole verifiche e apre gli strumenti sull'esecuzione dello scenario che non è passato.

Nessun valore mostrato dagli strumenti è precalcolato: viene dall'emulatore che sta eseguendo il programma.

## Tempo

L'emulatore conta i cicli di clock (16 MHz). Le periferiche e i modelli fisici sono eventi nello scheduler, ordinati per ciclo. I modelli delle macchine (`ESE.Plant`) avanzano a passi di 1 ms di tempo simulato: leggono le uscite dai pin (anche il duty del PWM dalla traccia dei fronti) e scrivono gli ingressi. Nell'interfaccia il tempo simulato segue quello reale finché il computer ce la fa; il ritardo viene mostrato.

## Determinismo

Nessuna sorgente di casualità non controllata: i rumori e le variazioni degli scenari usano un generatore pseudo-casuale con seme fissato (`ESE.machines.rng`). Lo stesso programma, nello stesso scenario, produce sempre la stessa traccia, e `validation/machines.test.js` lo controlla.

## Estendere ad altre architetture

`hardware/inventory.js` descrive le schede con un profilo (`ESE.BOARDS`). La CPU e le periferiche AVR sono separate dal resto: un profilo STM32 o ESP32 richiede un nuovo `engine/<arch>/` con la stessa interfaccia di `Atmega328p` (`runMs`, `pin`, `drive`, `level`, `gpio.trace`, `debugOut`) e un back-end del compilatore. Fino ad allora quei profili sono dichiarati «futuri» e non vengono offerti come emulati.
