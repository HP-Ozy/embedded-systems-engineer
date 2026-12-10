# Progetto finale — una macchina industriale completa

Progetti da solo un sistema embedded industriale, dai requisiti al collaudo. Il risultato è una nuova macchina nell'arena, con il suo impianto simulato e le sue verifiche, più (se hai l'hardware) un prototipo sul banco.

## Fasi e consegne

1. **Requisiti** — un elenco numerato (R1, R2, …), ognuno verificabile. Indica i requisiti di tempo (latenze, periodi), di sicurezza (stati sicuri, arresti) e di diagnostica.
2. **Architettura** — mappa degli I/O, schema elettrico a bassissima tensione, interfacce con i segnali industriali (mai diretti sui GPIO), diagramma degli stati, livelli del firmware (HAL, driver, applicazione).
3. **Analisi dei guasti** — una FMEA con gravità, occorrenza, rilevabilità e misura per ogni modo di guasto (strato x01).
4. **Impianto simulato** — un file `machines/<nome>.js` che estende `ESE.Plant`: legge le uscite dai pin, scrive gli ingressi, dichiara le proprie semplificazioni. Guarda `machines/conveyor.js`.
5. **Firmware** — in C bare-metal, compilabile con ese-cc e con avr-gcc.
6. **Verifica** — uno scenario per requisito, con ingressi diversi e guasti iniettati; la tua soluzione deve passarli tutti e un firmware banale no. Aggiungi la macchina a `index.html`: `node validation/run.js macchine` la collauda.
7. **Prototipo** (facoltativo) — montaggio con i componenti del tuo inventario, lista di controllo di sicurezza, misure reali confrontate con la simulazione.
8. **Tracciabilità e rilascio** — tabella requisiti ↔ codice ↔ scenari, numero di versione, file .hex con il suo checksum (strato q03).

## Criteri di superamento

- Ogni requisito ha almeno uno scenario che lo verifica, e tutti passano.
- Il firmware iniziale (lo scheletro con la sola mappa degli I/O) non passa nessuno scenario di funzionamento.
- In ogni stato di allarme le uscite sono in uno stato sicuro dichiarato.
- Il documento dichiara che il prototipo è didattico e non certificato.
