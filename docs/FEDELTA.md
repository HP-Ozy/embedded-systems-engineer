# Fedeltà dell'emulazione e delle simulazioni

L'arena distingue tre livelli. Ogni vista dell'interfaccia dichiara a quale appartiene ciò che mostra.

| Livello | Che cosa | Dove |
|---|---|---|
| **Emulazione fedele** | Il firmware compilato gira istruzione per istruzione su un modello dell'ATmega328P con i tempi in cicli del datasheet | `engine/avr/` |
| **Simulazione didattica** | Modelli fisici semplificati: circuiti, motori, nastri, liquidi | `engine/circuits/`, `machines/`, plant negli strati |
| **Misura reale** | Valori inseriti dallo studente o ricevuti dalla scheda via seriale | `arena/lab.js` |

I tempi mostrati dall'emulatore sono **tempi simulati** (cicli di clock a 16 MHz). Le misure del laboratorio fisico sono indicate come tali e non vengono mai mescolate ai risultati simulati.

## CPU AVR (`engine/avr/cpu.js`)

- Set di istruzioni AVRe+ dell'ATmega328P, decodificato dalla parola di Flash, con i cicli per istruzione del manuale del set di istruzioni AVR. I valori sono confrontati con simavr per CALL, RCALL, RET, RETI, LD/ST, PUSH/POP, JMP e RJMP.
- Interrupt: priorità per numero di vettore, risposta di 4 cicli, una istruzione eseguita sempre dopo SEI e RETI, annidamento se la ISR riabilita gli interrupt.
- La latenza mostrata nella vista «Interrupt» va dal ciclo in cui si alza il flag all'inizio della risposta: comprende il completamento dell'istruzione in corso, non i 4 cicli fissi di risposta. Se il software azzera un flag prima che l'interrupt venga servito, l'istante registrato viene scartato.
- `SBI`/`CBI` sui registri PINx e sui registri dei flag agiscono sul solo bit indicato, come previsto dal datasheet.
- Il program counter a 14 bit si riavvolge; un salto fuori dal programma produce una diagnosi.
- **Non emulati**: SPM (scrittura della Flash da firmware), fuse, lock bit, debugWIRE.

## Periferiche (`engine/avr/peripherals.js`)

| Periferica | Emulato | Semplificazioni |
|---|---|---|
| GPIO | DDR/PORT/PIN, scrittura di PINx che inverte, pull-up, PUD, override delle periferiche, diagnosi di ingressi flottanti e di cortocircuiti | nessun sincronizzatore d'ingresso (sul chip da ½ a 1½ cicli di ritardo); un ingresso flottante legge 0 con un avviso |
| Timer0/1/2 | modi normale, CTC, PWM veloce, PWM a fase corretta; prescaler comune; doppio buffer di OCR; registro TEMP a 16 bit; input capture su ICP1; OCR = TOP dà uscita fissa; azzerare COMnx restituisce subito il pin a PORTx | Timer2 asincrono (quarzo a 32 kHz) non emulato; le uscite si aggiornano a fine istruzione (fino a 1–2 cicli di ritardo apparente sui fronti hardware) |
| INT0/INT1, PCINT | livello, fronti, flag, maschere | — |
| ADC | 13 cicli ADC (25 la prima conversione), ADLAR, blocco ADCL/ADCH, free-running, riferimento AVcc | ingresso ideale (nessun condensatore di campionamento, nessun rumore se non quello dello scenario); i riferimenti interni sono modellati come valori nominali |
| USART | forma d'onda TX sul pin, RX campionato al centro del bit, errore di baud, FIFO a 2 livelli, parità e bit di stop | — |
| SPI master | trasferimento sui pin, flag SPIF (cancellato leggendo SPSR e poi accedendo a SPDR), DORD | modalità slave non emulata; i fronti sono sempre quelli del modo 0 (CPOL e CPHA non cambiano la forma d'onda) |
| Watchdog | sequenza temporizzata, oscillatore da 128 kHz, reset e interrupt, WDRF che forza WDE | tolleranza dell'oscillatore non modellata |
| EEPROM | sequenza EEMPE/EEPE, scrittura di 3,4 ms, persistenza tra reset | nessuna usura |
| Brown-out | soglia di 2,7 V (BODLEVEL assunto), reset tenuto finché la tensione non risale, BORF | isteresi non modellata |
| TWI (I2C), comparatore analogico, modi di sleep a basso consumo | **non emulati** | gli strati che ne parlano lo dichiarano |

## Compilatore

Vedi [COMPILATORE.md](COMPILATORE.md). I programmi del curriculum e dei collaudi sono compilati anche con avr-gcc nella CI: lo script `validation/avr-gcc-diff.js` esegue i due binari nell'emulatore e confronta i risultati.

## Simulatore di circuiti (`engine/circuits/circuit.js`)

Analisi nodale modificata (MNA) in continua e transitorio con Eulero all'indietro. Resistori, generatori ideali, interruttori, diodi e LED con il modello di Shockley più una resistenza serie, MOSFET come interruttore a soglia con RDS(on), condensatori e induttori. I parametri dei LED sono rappresentativi, non quelli di un componente commerciale specifico. Non sono modellati: tolleranze, temperatura, capacità parassite, BJT.

## Impianti delle macchine (`machines/`)

Modelli del primo ordine, a passo fisso di 1 ms di tempo simulato, deterministici (i semi pseudo-casuali sono fissati per scenario). Ogni file dichiara in testa le proprie semplificazioni. Gli arresti di emergenza sono modellati come circuiti che tolgono potenza indipendentemente dal firmware: **il firmware didattico non svolge funzioni di sicurezza**.

## Velocità

Senza altri processi in esecuzione l'emulatore esegue circa 100 milioni di cicli al secondo su un portatile recente: più di 5 volte il tempo reale. Con i modelli delle macchine collegati, e su macchine lente o cariche, può scendere sotto il tempo reale. L'interfaccia lo segnala.
