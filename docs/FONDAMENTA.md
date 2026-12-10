# Da Fondamenta a Embedded Systems Engineer

[Fondamenta](https://github.com/HP-Ozy/fondamenta) è il progetto da cui questo prende la filosofia. Al momento dell'analisi il repository non contiene un file di licenza: per questo **nessuna riga di codice né alcuna risorsa è stata copiata**. Tutti i componenti di questo progetto sono scritti da zero; di Fondamenta si riprendono le idee pedagogiche, descritte qui.

## Che cosa si conserva

| Idea di Fondamenta | Come diventa qui |
|---|---|
| Tappe in sequenza, ognuna con i suoi prerequisiti | Strati (`curriculum/`) con un grafo delle dipendenze verificato in automatico: nessun ciclo, nessun prerequisito inesistente, nessun costrutto di codice usato prima dello strato che lo insegna |
| L'output atteso si ottiene eseguendo la soluzione, non scrivendolo a mano | Ogni verifica esegue la soluzione di riferimento negli stessi scenari del programma dello studente, oppure calcola la risposta con il simulatore |
| Più input di prova per non far passare risultati scritti a mano | Più scenari per esercizio: ingressi diversi, casi limite, guasti iniettati |
| Indizi progressivi; la soluzione solo dopo vari tentativi | Indizi dal vago al quasi risolutivo; la soluzione si può vedere dopo 3 tentativi e resta annotata nei progressi |
| Funziona senza rete, senza dipendenze, senza account | HTML, CSS e JavaScript senza librerie e senza passaggi di build; progressi nel localStorage |
| Un collaudo che controlla il percorso e confronta con gcc | `validation/curriculum.test.js` (ogni soluzione passa, ogni codice iniziale fallisce) e `validation/avr-gcc-diff.js` (confronto con avr-gcc) |
| Visualizzare la memoria per capire il programma | Registri bit per bit, SRAM con .data/.bss/stack, variabili, disassemblato, segnali sui pin |

## Che cosa cambia

- **Il programma non gira su un PC ma su un microcontrollore emulato**: l'unità di misura è il ciclo di clock, l'uscita sono i pin.
- **La verifica non guarda solo l'output** ma registri, frequenze, durate degli impulsi, latenze degli interrupt, uso dello stack, sequenze di stati, reazione ai guasti.
- **Si scende sotto il software** (circuiti, transistor) e **si sale sopra il singolo programma** (macchine con impianti fisici simulati, protocolli, sicurezza).
- **Il banco fisico** è un'estensione facoltativa: inventario, liste di controllo e misure reali, tenute distinte dalla simulazione.
