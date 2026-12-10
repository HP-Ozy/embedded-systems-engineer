<p align="center"><img src="assets/cover.svg" alt="Embedded Systems Engineer — From Silicon to Industrial Machines" width="100%"></p>

# Embedded Systems Engineer — From Silicon to Industrial Machines

Un laboratorio di ingegneria embedded nel browser, gratuito, senza account e senza intelligenza artificiale. Si parte dalla legge di Ohm e si arriva al firmware di una macchina industriale. In mezzo ci sono transistor, registri, interrupt, driver, sensori, motori, real-time, protocolli, sicurezza funzionale e integrazione con PLC e SCADA.

**Arena:** https://hp-ozy.github.io/embedded-systems-engineer/

> Principio guida: non insegnare a usare una macchina, ma a capire, progettare e costruire ciò che la fa funzionare.

## Che cosa c'è dentro

- **Un ATmega328P emulato ciclo per ciclo.** Il C che scrivi viene compilato ed eseguito istruzione per istruzione con i tempi del datasheet. Puoi osservare registri bit per bit, SRAM, stack, segnali sui pin con analizzatore logico e oscilloscopio, interrupt con le loro latenze, byte sulla seriale e disassemblato. Hai passo-passo, breakpoint e iniezione di guasti.
- **Un compilatore C che gira nel browser** (ese-cc), scritto da zero e confrontato con avr-gcc nella CI. Distingue il C standard, il C embedded, le estensioni della avr-libc e le API Arduino, che sono C++ e vengono rifiutate con la spiegazione di quale registro usare.
- **57 strati in 12 domini.** Ogni strato segue il ciclo osserva → capisci → prevedi → scrivi → esegui → misura → guasta → ripara.
- **Verifica deterministica.** Non basta l'output finale: il programma gira in più scenari, con ingressi diversi, casi limite e guasti. Si controllano frequenze, durate, latenze, sequenze di stati, pacchetti, CRC, uso della memoria e reazione ai guasti. Il codice iniziale di ogni esercizio non passa, e il collaudo lo controlla.
- **Un simulatore di circuiti** (analisi nodale in continua e transitorio) con multimetro, per gli esercizi di elettronica.
- **Macchine industriali simulate**: nastro trasportatore con smistamento, riempitrice e macchina da stampa a nastro continuo. Ognuna ha impianto fisico, HMI, diagramma degli stati, requisiti numerati e guasti da iniettare.
- **Laboratorio fisico** per chi ha un Arduino Uno: inventario dei componenti posseduti, esperimenti adattati, liste di controllo di sicurezza, caricamento del firmware via Web Serial e registro delle misure reali, tenute separate dai risultati simulati.

## Il percorso

Elettrone → Circuito → Transistor → Microcontrollore → Firmware → Sensore → Attuatore → Sottosistema → Macchinario → Fabbrica

| Dominio | Strati |
|---|---|
| 1 Fisica ed elettronica | e01–e07: Ohm, Kirchhoff, LED, RC/RL, diodi, BJT e MOSFET, porte logiche e flip-flop, pull-up, alimentazione e protezioni |
| 2 Architettura del microcontrollore | m01–m05: Harvard e Von Neumann, mappa di memoria, ALU e SREG, clock e ciclo delle istruzioni, stack, I/O mappato in memoria e datasheet |
| 3 C bare-metal | c01–c05: tipi a dimensione fissa, operazioni sui bit, puntatori hardware e `volatile`, compilazione e startup, struct e PROGMEM |
| 4 Periferiche e driver | p01–p10: GPIO in uscita e in ingresso, timer, interrupt, PWM, ADC, UART, SPI (e introduzione a I2C), watchdog ed EEPROM, scrivere un driver |
| 5 Sensoristica industriale | s01–s04: sensori analogici e calibrazione, campionamento e filtri, sensori digitali e antirimbalzo, 4–20 mA e 0–10 V tramite interfacce protette |
| 6 Movimento e controllo | a01–a04: motori DC e ponte H, encoder, PID a interi, stepper, traiettorie trapezoidali, finecorsa e homing |
| 7 Sistemi real-time | r01–r04: polling e interrupt, latenza e jitter, scheduler cooperativo e WCET, race condition, RTOS e FreeRTOS |
| 8 Comunicazione industriale | n01–n04: framing e CRC, Modbus RTU su RS-485, CAN, Modbus TCP e reti industriali |
| 9 Architettura del firmware | f01–f05: macchine a stati, ring buffer ed eventi, HAL e portabilità, configurazione persistente e log dei guasti, bootloader |
| 10 Affidabilità e sicurezza | x01–x03: FMEA, watchdog e stati sicuri, ridondanza, brown-out, integrità del firmware, norme |
| 11 Integrazione di sistema | i01–i03: PLC, Ladder e Structured Text, HMI e SCADA, SIL/HIL e virtual commissioning |
| 12 Mestiere | q01–q03: strumenti di misura e debug, test e ottimizzazione, documentazione e rilascio |

L'elenco completo, con prerequisiti, tipi di esercizio e collaudi, è in [docs/TRACCIABILITA.md](docs/TRACCIABILITA.md).

## Usarlo

Apri l'arena dal link sopra, oppure scarica il repository e apri `index.html` nel browser: funziona anche senza rete. I progressi restano nel browser e si possono esportare dalla pagina «Progressi».

Per il caricamento del firmware su una scheda fisica serve un browser con Web Serial (Chrome o Edge) e una pagina servita da localhost o HTTPS:

```
python -m http.server 8000
```

## Collaudo

```
node validation/run.js          # emulatore, compilatore, circuiti, curriculum, macchine
node validation/avr-gcc-diff.js # stessi programmi compilati con avr-gcc (richiede gcc-avr e avr-libc)
```

La CI esegue entrambi a ogni push e pubblica l'arena su GitHub Pages.

## Onestà tecnica

- Che cosa è emulato fedelmente e che cosa è simulato in modo semplificato: [docs/FEDELTA.md](docs/FEDELTA.md).
- Che cosa accetta il compilatore: [docs/COMPILATORE.md](docs/COMPILATORE.md).
- Che cosa manca ancora: [ROADMAP.md](ROADMAP.md).
- **I prototipi del corso sono didattici e non certificati.** Nessun firmware di questo progetto deve svolgere funzioni di sicurezza reali. Gli esperimenti fisici usano solo bassissima tensione, mai la rete elettrica.

## Documentazione

- [ARCHITECTURE.md](ARCHITECTURE.md): come è fatto il codice.
- [docs/SCRIVERE-UNO-STRATO.md](docs/SCRIVERE-UNO-STRATO.md): come si scrive uno strato.
- [docs/PROGETTO-FINALE.md](docs/PROGETTO-FINALE.md): il progetto finale.
- [docs/FONDAMENTA.md](docs/FONDAMENTA.md): il progetto da cui viene la filosofia didattica.
- [CONTRIBUTING.md](CONTRIBUTING.md): come contribuire.

## Licenza

MIT, vedi [LICENSE](LICENSE). I componenti di terzi (due header della avr-libc, BSD) sono elencati in [NOTICE.md](NOTICE.md). I datasheet citati non sono ridistribuiti.
