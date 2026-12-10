# Matrice di tracciabilità

File generato da `node tools/gen-traceability.js`: non modificarlo a mano.

## Requisiti del progetto

| Requisito | Implementazione | Collaudo |
|---|---|---|
| Emulazione del microcontrollore (ATmega328P, cicli del datasheet) | engine/avr/cpu.js, engine/avr/mcu.js, engine/avr/peripherals.js | validation/emulator.test.js; validation/avr-gcc-diff.js (codice di avr-gcc eseguito nell'emulatore) |
| Compilazione del C nel browser | engine/compiler/ | validation/compiler.test.js, validation/compiler-cases.js |
| Confronto con un compilatore C reale | validation/avr-gcc-diff.js | job «Confronto con avr-gcc» in .github/workflows/ci.yml |
| Registri, memoria, stack, segnali, interrupt, passo-passo, assembly | arena/workbench.js | dati presi dall'emulatore in esecuzione; verifica manuale nel browser |
| Simulazione di circuiti, multimetro | engine/circuits/circuit.js, arena/bench.js | validation/circuit.test.js; esercizi WIRE/REPAIR/MEASURE del dominio 1 |
| Iniezione di guasti | arena/workbench.js (vista Guasti), machines/*.js (faults), scenari degli esercizi FAULT | scenari con guasti in validation/curriculum.test.js e validation/machines.test.js |
| Validazione deterministica senza IA | engine/validation/runner.js, engine/validation/probe.js | validation/curriculum.test.js: ogni soluzione passa, ogni codice iniziale fallisce |
| Grafo delle competenze verificato | curriculum/core.js (checkGraph, CONCEPTS) | prova «curriculum: grafo» |
| Inventario hardware e profili delle schede | hardware/inventory.js, arena/lab.js | prova «curriculum: campi» (lab.needs) e verifica manuale |
| Caricamento del firmware sulla scheda fisica | arena/lab.js (STK500v1 via Web Serial) | NON collaudato su hardware reale: dichiarato nell'interfaccia |
| Misure reali distinte dalla simulazione | arena/lab.js, arena/app.js (sezione Laboratorio) | verifica manuale |
| Macchine industriali simulate | machines/core.js e una macchina per file | validation/machines.test.js |
| Progressi locali, nessun account | arena/ui.js (store, localStorage) | verifica manuale; esportazione e importazione nella pagina Progressi |
| Funzionamento offline, nessuna dipendenza | index.html carica solo file locali | nessuna richiesta di rete nel codice dell'arena (controllo nella CI) |

## Tipologie di sfida

| Tipo | Esercizi | Esempi |
|---|---|---|
| WRITE | 50 | m03-write, m04-write, m05-write, m05-button |
| PREDICT | 68 | e01-predict, e02-predict, e04-predict, e05-predict |
| DEBUG | 24 | m04-debug, c01-final, c02-debug, c03-debug |
| REPAIR | 7 | e01-repair, e03-repair, e04-repair, e05-repair |
| WIRE | 8 | e02-wire, e03-wire, e04-wire, e05-wire |
| MEASURE | 11 | e02-measure, e03-measure, e04-measure, e05-measure |
| OPTIMIZE | 3 | c05-final, r01-final, q02-optimize |
| DATASHEET | 24 | e01-datasheet, e06-datasheet, e07-datasheet, m01-datasheet |
| FAULT | 13 | c04-final, p04-final, p09-fault, s03-fault |
| TIMING | 6 | m03-timing, p03-final, a01-servo, r01-timing |
| INTEGRATE | 7 | p08-final, p10-final, s02-final, a03-final |
| BUILD | 3 | macchina conveyor, macchina filling, macchina printing |

## Strati del curriculum

Collaudo di ogni strato: `node validation/run.js curriculum:<id>`.

| Strato | Dominio | Titolo | Prerequisiti | Esercizi (tipo) | Stato |
|---|---|---|---|---|---|
| e01 | 1 | Tensione, corrente, resistenza, potenza | — | predict (PREDICT); repair (REPAIR, finale); datasheet (DATASHEET) | completo |
| e02 | 1 | Leggi di Kirchhoff e partitori | e01 | predict (PREDICT); wire (WIRE, finale); measure (MEASURE) | completo |
| e03 | 1 | Diodi e LED | e02 | wire (WIRE); repair (REPAIR, finale); measure (MEASURE) | completo |
| e04 | 1 | Condensatori e induttori: RC, RL, transitori | e02 | predict (PREDICT); measure (MEASURE); wire (WIRE); repair (REPAIR, finale) | completo |
| e05 | 1 | Transistor BJT e MOSFET come interruttori | e03, e04 | wire (WIRE); predict (PREDICT); measure (MEASURE); repair (REPAIR, finale) | completo |
| e06 | 1 | Porte logiche, flip-flop e livelli logici | e05 | predict (PREDICT); wire (WIRE); ff (PREDICT); datasheet (DATASHEET); repair (REPAIR, finale) | completo |
| e07 | 1 | Pull-up e pull-down, alimentazione, regolatori e protezioni | e06 | wire (WIRE); predict (PREDICT); polarity (REPAIR); datasheet (DATASHEET); repair (REPAIR, finale) | completo |
| m01 | 2 | Harvard e Von Neumann, mappa di memoria | e06 | datasheet (DATASHEET); map (DATASHEET); predict (PREDICT); budget (PREDICT, finale) | completo |
| m02 | 2 | CPU, ALU, registri, SREG e flag | m01 | add (PREDICT); ovf (PREDICT); c (PREDICT); datasheet (DATASHEET); cmp (PREDICT, finale) | completo |
| m03 | 2 | Clock, program counter, ciclo di esecuzione, assembly AVR | m02 | predict (PREDICT); pc (PREDICT); datasheet (DATASHEET); write (WRITE); timing (TIMING, finale) | completo |
| m04 | 2 | Stack pointer, chiamate di funzione, stack frame | m03 | predict (PREDICT); recursion (PREDICT); write (WRITE); debug (DEBUG, finale) | completo |
| m05 | 2 | Memory-mapped I/O e come si legge un datasheet | m04 | datasheet (DATASHEET); predict (PREDICT); write (WRITE); button (WRITE, finale) | completo |
| c01 | 3 | Tipi a dimensione fissa, interi, overflow, promozioni | m02 | predict (PREDICT); write (WRITE); final (DEBUG, finale) | completo |
| c02 | 3 | Operazioni bit a bit e maschere | c01 | predict (PREDICT); write (WRITE); debug (DEBUG); final (WRITE, finale) | completo |
| c03 | 3 | Puntatori hardware, volatile e const | c02, m05 | predict (PREDICT); write (WRITE); debug (DEBUG); final (WRITE, finale) | completo |
| c04 | 3 | Compilazione, linking, startup code, vettori di interrupt, file ELF/HEX/MAP | c03, m04 | predict (PREDICT); datasheet (DATASHEET); measure (MEASURE); final (FAULT, finale) | completo |
| c05 | 3 | struct, allineamento, PROGMEM, disassemblaggio e costo del codice | c04 | predict (PREDICT); write (WRITE); debug (DEBUG); final (OPTIMIZE, finale) | completo |
| p01 | 4 | GPIO in uscita | e03, c02 | write (WRITE); predict (PREDICT); debug (DEBUG); final (WRITE, finale) | completo |
| p02 | 4 | GPIO in ingresso, pull-up, pulsanti | p01, e07, c03 | predict (PREDICT); write (WRITE); debug (DEBUG); final (WRITE, finale) | completo |
| p03 | 4 | Timer/counter: modo normale e CTC, prescaler, base dei tempi | p02 | predict (PREDICT); write (WRITE); debug (DEBUG); final (TIMING, finale) | completo |
| p04 | 4 | Interrupt: vettori, ISR, INT0/PCINT, latenza | p03, c04 | datasheet (DATASHEET); measure (MEASURE); write (WRITE); debug (DEBUG); final (FAULT, finale) | completo |
| p05 | 4 | PWM con i timer | p04 | predict (PREDICT); write (WRITE); debug (DEBUG); final (WRITE, finale) | completo |
| p06 | 4 | Convertitore analogico-digitale (ADC) | p04, e02 | datasheet (DATASHEET); predict (PREDICT); write (WRITE); debug (DEBUG); final (WRITE, finale) | completo |
| p07 | 4 | Comunicazione seriale UART | p04 | predict (PREDICT); write (WRITE); debug (DEBUG); final (WRITE, finale) | completo |
| p08 | 4 | SPI e introduzione a I2C | p07 | predict (PREDICT); i2c (PREDICT); write (WRITE); debug (DEBUG); final (INTEGRATE, finale) | completo |
| p09 | 4 | Watchdog ed EEPROM | p04 | datasheet (DATASHEET); predict (PREDICT); debug (DEBUG); fault (FAULT, finale) | completo |
| p10 | 4 | Scrivere un driver: interfaccia, stato, errori | p07, c05 | predict (PREDICT); debug (DEBUG); final (INTEGRATE, finale) | completo |
| s01 | 5 | Sensori analogici, risoluzione, calibrazione | p06 | predict (PREDICT); wire (WIRE); write (WRITE); final (WRITE, finale) | completo |
| s02 | 5 | Campionamento, rumore, filtri digitali | s01, p03 | predict (PREDICT); write (WRITE); debug (DEBUG); final (INTEGRATE, finale) | completo |
| s03 | 5 | Sensori digitali, prossimità e ottici, antirimbalzo | p04, p02 | predict (PREDICT); write (WRITE); fault (FAULT); final (WRITE, finale) | completo |
| s04 | 5 | Segnali industriali 0–10 V e 4–20 mA, interfacce protette | s01, e07 | predict (PREDICT); wire (WIRE); write (WRITE); final (FAULT, finale) | completo |
| a01 | 6 | Motori DC, ponte H, driver di potenza, PWM di velocità | p05, e05 | predict (PREDICT); fault (FAULT); servo (TIMING); datasheet (DATASHEET); final (WRITE, finale) | completo |
| a02 | 6 | Encoder incrementali e misura di velocità e posizione | a01, s03 | predict (PREDICT); write (WRITE); fault (FAULT); final (WRITE, finale) | completo |
| a03 | 6 | Controllo ad anello chiuso e PID a interi | a02, s02 | predict (PREDICT); write (WRITE); fault (FAULT); final (INTEGRATE, finale) | completo |
| a04 | 6 | Motori passo-passo, traiettorie trapezoidali, finecorsa e homing, sincronizzazione assi | a03 | predict (PREDICT); write (WRITE); fault (FAULT); final (INTEGRATE, finale) | completo |
| r01 | 7 | Polling e interrupt: latenza, jitter, determinismo | p04, p03 | measure (MEASURE); predict (PREDICT); timing (TIMING); final (OPTIMIZE, finale) | completo |
| r02 | 7 | Super loop, scheduler cooperativo, deadline, WCET | r01 | predict (PREDICT); measure (MEASURE); debug (DEBUG); final (TIMING, finale) | completo |
| r03 | 7 | Race condition, sezioni critiche, atomicità | r02, c03 | fault (FAULT); debug (DEBUG); predict (PREDICT); final (WRITE, finale) | completo |
| r04 | 7 | RTOS: preemption, task, priorità, mutex, semafori, code, priority inversion, FreeRTOS | r03 | predict (PREDICT); datasheet (DATASHEET); write (WRITE); final (WRITE, finale) | completo |
| n01 | 8 | Framing, CRC, timeout e livelli OSI | p07, c02 | predict-crc (PREDICT); slip (PREDICT); debug (DEBUG); final (WRITE, finale) | completo |
| n02 | 8 | RS-232, RS-485 e Modbus RTU | n01 | predict (PREDICT); datasheet (DATASHEET); timing (TIMING); final (WRITE, finale) | completo |
| n03 | 8 | CAN bus e introduzione a CANopen | n01 | predict (PREDICT); frame (PREDICT); write (WRITE); final (WRITE, finale) | completo |
| n04 | 8 | TCP/IP, Modbus TCP, Ethernet industriale e OPC UA | n02 | predict (PREDICT); datasheet (DATASHEET); final (WRITE, finale) | completo |
| f01 | 9 | Macchine a stati finiti (FSM) e gerarchiche | p03 | predict (PREDICT); hsm (PREDICT); final (WRITE, finale) | completo |
| f02 | 9 | Ring buffer, eventi, architettura event-driven e memory pool | f01, p07 | predict (PREDICT); pool (PREDICT); final (WRITE, finale) | completo |
| f03 | 9 | HAL, BSP, driver layer, application layer e portabilità | f02, p10 | predict (PREDICT); datasheet (DATASHEET); final (WRITE, finale) | completo |
| f04 | 9 | Configurazione persistente, fault management e logging | f03, p09 | predict (PREDICT); datasheet (DATASHEET); final (FAULT, finale) | completo |
| f05 | 9 | Bootloader e aggiornamento del firmware | f04, c04 | datasheet (DATASHEET); predict (PREDICT); final (WRITE, finale) | completo |
| x01 | 10 | FMEA, stati sicuri, timeout e watchdog di sicurezza | f01, p09, p07 | fmea (PREDICT); timeout (WRITE, finale); watchdog (DEBUG); datasheet (DATASHEET) | completo |
| x02 | 10 | Fault injection, sensori ridondanti, brown-out, reset recovery | x01, s01 | vote (FAULT, finale); brownout (FAULT); predict (PREDICT); datasheet (DATASHEET) | completo |
| x03 | 10 | Integrità del firmware, secure boot, EMC, MISRA C e norme di sicurezza | x02, f05 | crc (WRITE, finale); misra (DEBUG); standards (PREDICT) | completo |
| i01 | 11 | PLC, ciclo di scansione, Ladder e Structured Text | f01, p02 | predict (PREDICT); write (WRITE, finale); debug (DEBUG) | completo |
| i02 | 11 | HMI, SCADA, telemetria e diagnostica | i01, n02, p06 | predict (PREDICT); telemetry (INTEGRATE, finale); measure (MEASURE) | completo |
| i03 | 11 | SIL, HIL, virtual commissioning e controllo distribuito | i02, a03 | predict (PREDICT); debug (DEBUG); plant (INTEGRATE, finale) | completo |
| q01 | 12 | Strumenti: oscilloscopio, analizzatore logico, debugger, JTAG/SWD/GDB | p05, r01 | pwm (MEASURE); scope (PREDICT); datasheet (DATASHEET); jitter (MEASURE, finale) | completo |
| q02 | 12 | Testing, analisi statica, ottimizzazione di memoria, CPU e consumi | q01, c05, p06 | unit (WRITE); optimize (OPTIMIZE, finale); power (PREDICT); datasheet (DATASHEET) | completo |
| q03 | 12 | Schemi, datasheet, code review, documentazione, tracciabilità e rilascio | q02 | trace (PREDICT); semver (PREDICT); datasheet (DATASHEET); review (DEBUG, finale) | completo |

Totale: 57 strati — 57 completo.

## Progetti e macchine

| Progetto | Macchina | Requisiti | Scenari di collaudo |
|---|---|---|---|
| 4 | Nastro trasportatore con smistamento (`machines/conveyor.js`) | R1, R2, R3, R4, R5, R6 | Avvio, smistamento di 10 prodotti e arresto; Arresto di emergenza e riarmo; Inceppamento del terzo prodotto; Filo dello STOP interrotto |
| 6 | Riempitrice automatica (`machines/filling.js`) | R1, R2, R3, R4, R5, R6 | Portata normale, 4 bottiglie; Portata ridotta del 40 %; Portata alta; Ugello otturato; Serbatoio quasi vuoto; Emergenza durante il riempimento |
| 7 | Macchina da stampa a nastro continuo (`machines/printing.js`) | R1, R2, R3, R4, R5, R6, R7, R8 | Ricetta 150 mm/s, 12 copie; Ricetta 220 mm/s, 10 copie, rotolo già grande; Ricetta non valida, poi valida; Rottura del nastro in produzione; Emergenza a regime |

Progetti senza una macchina simulata dedicata: le loro parti sono esercitate nelle sfide finali degli strati.

| Progetto | Dove |
|---|---|
| 1 Industrial Sensor Node | s01–s04, n01, f04 |
| 2 Motor Controller | a01–a03 |
| 3 Distributed Embedded Network | n01–n04, f02 (rete fra più microcontrollori emulati: ROADMAP) |
| 5 Mini CNC Controller | a04 (macchina simulata completa: ROADMAP) |
| finale Complete Industrial Machine | docs/PROGETTO-FINALE.md |
