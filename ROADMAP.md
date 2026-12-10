# Roadmap

## v0.1.0 — prima versione pubblica

- Emulatore ATmega328P con GPIO, timer, interrupt esterni e di cambio pin, ADC, USART, SPI master, watchdog, EEPROM, brown-out.
- Compilatore C didattico nel browser, confrontato con avr-gcc nella CI.
- 57 strati in 12 domini, tutti con esercizi verificati in automatico; grafo delle competenze controllato.
- Simulatore di circuiti con multimetro.
- Tre macchine simulate: nastro trasportatore (progetto 4), riempitrice (6), macchina da stampa (7).
- Laboratorio fisico: inventario, liste di controllo, caricamento via Web Serial (non ancora collaudato su una scheda reale), registro delle misure.

## Prossimi passi

| Priorità | Lavoro | Stato |
|---|---|---|
| alta | Collaudo del caricamento STK500v1 su un Arduino Uno reale; procedura documentata di confronto tra misure reali e simulazione | da fare |
| alta | Macchina simulata per il progetto 5 (Mini CNC: due assi, homing, finecorsa, pianificazione dei profili) | da fare; i contenuti sono nello strato a04 |
| alta | Rete di più microcontrollori emulati collegati da un bus (progetto 3) | da fare; oggi il bus è modellato in JavaScript negli strati n01–n04 |
| media | TWI (I2C) nell'emulatore, con un dispositivo slave simulato | da fare |
| media | Comparatore analogico, modi di sleep a basso consumo con stima dei consumi | da fare |
| media | `float`, `goto`, campi di bit nel compilatore | da fare |
| media | Visualizzatore dei task di un RTOS cooperativo scritto dallo studente | da fare |
| media | Lettura dei file ELF e MAP prodotti da avr-gcc nell'arena | da fare |
| bassa | Profilo STM32 (Cortex-M0+/M4): CPU Thumb, GPIO, timer | progettato, non iniziato |
| bassa | Profilo ESP32 | progettato, non iniziato |
| bassa | Traduzione in inglese dell'interfaccia | da fare |

## Limitazioni note

- Le macchine sono simulazioni didattiche semplificate, non gemelli digitali.
- I tempi mostrati sono simulati. Il codice di ese-cc è più lento e più grande di quello di avr-gcc -Os, quindi i tempi di esecuzione differiscono; le prove con vincoli stretti lo tengono in conto.
- Il laboratorio fisico non è collaudato con hardware reale in questa versione.
- I contenuti su norme (IEC 61508, ISO 13849, IEC 62061, IEC 62443) e protocolli complessi (EtherCAT, PROFINET, OPC UA) sono introduzioni, non sostituiscono i testi normativi.
