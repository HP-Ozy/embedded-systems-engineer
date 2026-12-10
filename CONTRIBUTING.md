# Contribuire

Grazie dell'interesse. Il progetto vuole restare **senza dipendenze, senza build, senza rete e senza intelligenza artificiale** nell'ambiente dello studente: ogni contributo deve rispettare questi vincoli.

## Preparare l'ambiente

Serve solo Node.js (versione 18 o successiva) per i collaudi. Per aprire l'arena basta un server statico qualsiasi nella cartella del repository, per esempio `python -m http.server`, poi `http://localhost:8000`. Il file `index.html` si apre anche con un doppio clic; il caricamento sulla scheda via Web Serial richiede però localhost o HTTPS.

```
node validation/run.js            # tutti i collaudi
node validation/run.js curriculum # solo il curriculum
node validation/run.js curriculum:p01
node validation/avr-gcc-diff.js   # confronto con avr-gcc (richiede gcc-avr e avr-libc)
node tools/gen-regs.js            # rigenera la tabella dei registri dagli header della avr-libc
node tools/gen-traceability.js    # rigenera docs/TRACCIABILITA.md
```

## Che cosa si può contribuire

- **Strati del curriculum**: leggi [docs/SCRIVERE-UNO-STRATO.md](docs/SCRIVERE-UNO-STRATO.md). Ogni esercizio deve avere una soluzione che passa e un codice iniziale che fallisce: il collaudo lo controlla.
- **Macchine**: un impianto in `machines/` che estende `ESE.Plant`, con firmware di riferimento e scenari. Vedi [docs/PROGETTO-FINALE.md](docs/PROGETTO-FINALE.md).
- **Emulatore e compilatore**: ogni comportamento nuovo va accompagnato da un collaudo e, quando riguarda l'hardware, dal riferimento al capitolo del datasheet.
- **Correzioni dei contenuti**: errori tecnici, imprecisioni, testi poco chiari.

## Regole sui contenuti tecnici

- Non inventare registri, indirizzi, tempi o caratteristiche elettriche. Cita i documenti del produttore per titolo di capitolo.
- Dichiara sempre se una cosa è emulata fedelmente o simulata in modo semplificato.
- Non presentare un prototipo didattico come sistema certificato; gli esperimenti fisici solo a bassissima tensione.
- Non aggiungere al repository datasheet o documenti protetti da copyright: si collegano, non si copiano.

## Stile

JavaScript moderno senza librerie, un modulo per file che si registra nello spazio dei nomi `ESE` (funziona anche aprendo il file da disco). Testi per lo studente in italiano, con i termini tecnici anche in inglese. Commit piccoli e con un messaggio che spiega il perché.
