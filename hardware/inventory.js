// Inventario configurabile dell'hardware e profili delle schede.
// Gli esperimenti fisici dichiarano i componenti di cui hanno bisogno (campo lab.needs degli strati):
// l'arena li confronta con ciò che lo studente dichiara di possedere.
// I limiti riportati sono indicazioni prudenti per il banco didattico: per ogni componente fa fede il
// datasheet del modello effettivamente acquistato.
'use strict';
(function (G) {
const ESE = G.ESE;

ESE.INVENTORY = [
  // schede e strumenti
  { id: 'arduino-uno', cat: 'Schede', it: 'Arduino Uno R3 (ATmega328P)', en: 'Arduino Uno R3', note: 'Logica a 5 V, 16 MHz. Pin di I/O: massimo assoluto 40 mA, lavorare entro 20 mA. Mai tensioni oltre 5 V o sotto 0 V sui pin.' },
  { id: 'usb-seriale', cat: 'Schede', it: 'Adattatore USB-seriale a 5 V', en: 'USB-to-serial adapter', note: 'Verificare che i livelli siano a 5 V (o 3,3 V se la scheda è a 3,3 V).' },
  { id: 'multimetro', cat: 'Strumenti', it: 'Multimetro digitale', en: 'Digital multimeter', note: 'Per la corrente si sposta il puntale nella boccola dedicata e si mette in serie: in parallelo è un cortocircuito.' },
  { id: 'analizzatore-logico', cat: 'Strumenti', it: 'Analizzatore logico USB (8 canali)', en: 'USB logic analyzer', note: 'Ingressi tipicamente tolleranti a 5 V: verificare sul modello. Massa in comune con il circuito.' },
  { id: 'oscilloscopio', cat: 'Strumenti', it: 'Oscilloscopio', en: 'Oscilloscope', note: 'La massa della sonda è collegata alla terra della rete: mai sul polo di un circuito non riferito a terra.' },
  { id: 'alimentatore', cat: 'Strumenti', it: 'Alimentatore da banco con limitazione di corrente', en: 'Bench power supply', note: 'Impostare sempre il limite di corrente prima di collegare.' },
  { id: 'pila-9v', cat: 'Strumenti', it: 'Pila da 9 V con clip', en: '9 V battery', note: 'Corrente limitata, adatta agli esperimenti di elettronica di base.' },
  // passivi
  { id: 'breadboard', cat: 'Montaggio', it: 'Breadboard e cavetti', en: 'Breadboard and jumper wires', note: 'Contatti adatti a correnti modeste (centinaia di mA al massimo).' },
  { id: 'resistori', cat: 'Passivi', it: 'Kit di resistori 1/4 W (serie E12)', en: 'Resistor kit', note: 'Potenza nominale 0,25 W: restare sotto il 50–70 %.' },
  { id: 'condensatori', cat: 'Passivi', it: 'Condensatori ceramici ed elettrolitici', en: 'Capacitors', note: 'Gli elettrolitici sono polarizzati e hanno una tensione massima stampata sul corpo.' },
  { id: 'potenziometro', cat: 'Passivi', it: 'Potenziometro 10 kΩ', en: 'Potentiometer', note: 'Come partitore fra 5 V e GND verso un ingresso analogico.' },
  // semiconduttori
  { id: 'led', cat: 'Semiconduttori', it: 'LED da 5 mm assortiti', en: 'LEDs', note: 'Sempre con resistore in serie; corrente continua tipica massima 20–30 mA (vedi datasheet).' },
  { id: 'diodi', cat: 'Semiconduttori', it: 'Diodi 1N4148 e 1N4007', en: 'Diodes', note: '1N4007 per protezione e ricircolo sulle bobine; 1N4148 per segnali.' },
  { id: 'transistor', cat: 'Semiconduttori', it: 'Transistor NPN (es. 2N2222, BC547)', en: 'NPN transistors', note: 'Resistore di base sempre presente.' },
  { id: 'mosfet', cat: 'Semiconduttori', it: 'MOSFET a canale N logic-level', en: 'Logic-level N-MOSFET', note: 'Deve essere pienamente acceso con 5 V sul gate (controllare RDS(on) a VGS = 4,5 V nel datasheet).' },
  { id: 'shift-register', cat: 'Semiconduttori', it: 'Registro a scorrimento 74HC595', en: 'Shift register', note: 'Logica CMOS a 5 V; corrente totale delle uscite limitata: vedi datasheet.' },
  // ingressi e sensori
  { id: 'pulsanti', cat: 'Ingressi', it: 'Pulsanti da breadboard', en: 'Push buttons', note: 'Collegati fra pin e GND con il pull-up interno.' },
  { id: 'fotocellula', cat: 'Sensori', it: 'Sensore a infrarossi a riflessione o a barriera', en: 'IR proximity sensor', note: 'Moduli con uscita digitale a 5 V.' },
  { id: 'sensore-temperatura', cat: 'Sensori', it: 'Sensore di temperatura analogico (es. LM35, TMP36)', en: 'Analog temperature sensor', note: 'Alimentazione e uscita entro 0–5 V.' },
  { id: 'encoder', cat: 'Sensori', it: 'Encoder rotativo incrementale (meccanico)', en: 'Rotary encoder', note: 'I contatti meccanici rimbalzano: serve l\'antirimbalzo.' },
  { id: 'accelerometro', cat: 'Sensori', it: 'Accelerometro I2C', en: 'I2C accelerometer', note: 'Verificare la tensione del modulo (3,3 V o 5 V) e i pull-up del bus.' },
  // attuatori
  { id: 'motore-dc', cat: 'Attuatori', it: 'Motore DC piccolo (3–6 V) con riduttore', en: 'Small DC gear motor', note: 'Mai su un pin: sempre con driver o transistor, diodo di ricircolo e alimentazione separata.' },
  { id: 'driver-motore', cat: 'Attuatori', it: 'Driver per motori a ponte H (es. TB6612FNG, DRV8833, L298N)', en: 'H-bridge motor driver', note: 'Masse in comune fra driver e Arduino; alimentazione dei motori separata da quella logica.' },
  { id: 'servo', cat: 'Attuatori', it: 'Servomotore da modellismo (es. SG90)', en: 'Hobby servo', note: 'Picchi di corrente di centinaia di mA: alimentarlo a parte, non dal pin 5 V della scheda.' },
  { id: 'stepper', cat: 'Attuatori', it: 'Motore passo-passo con driver (es. 28BYJ-48 + ULN2003)', en: 'Stepper motor with driver', note: 'Alimentazione separata; il driver va comandato dai pin, il motore mai.' },
  { id: 'display', cat: 'Uscite', it: 'Display (a 7 segmenti o LCD a caratteri)', en: 'Display', note: 'Controllare corrente dei segmenti e tensione della retroilluminazione.' },
  // comunicazione
  { id: 'rele-5v', cat: 'Attuatori', it: 'Relè con bobina a 5 V (o modulo relè)', en: '5 V relay', note: 'Bobina pilotata da transistor con diodo di ricircolo; contatti usati solo a bassissima tensione.' },
  { id: '74hc00', cat: 'Semiconduttori', it: 'Porte NAND 74HC00', en: 'Quad NAND gate', note: 'Logica CMOS a 5 V; ingressi inutilizzati collegati a GND o VCC.' },
  { id: 'regolatore-7805', cat: 'Alimentazione', it: 'Regolatore lineare 7805', en: 'Linear regulator', note: 'Condensatori d\'ingresso e d\'uscita come nel datasheet; dissipa (Vin − 5 V) · I.' },
  { id: 'optoisolatore', cat: 'Semiconduttori', it: 'Optoisolatore (es. PC817)', en: 'Optocoupler', note: 'Resistenza in serie al LED interno; lato uscita con pull-up verso i 5 V della scheda.' },
  { id: 'ntc-10k', cat: 'Sensori', it: 'Termistore NTC 10 kΩ', en: 'NTC thermistor', note: 'In partitore con un resistore da 10 kΩ; curva da calibrare.' },
  { id: 'microinterruttore', cat: 'Ingressi', it: 'Microinterruttore (finecorsa)', en: 'Limit switch', note: 'Usato come contatto NC verso GND con pull-up: un filo rotto si legge come «finecorsa raggiunto».' },
  { id: 'adattatore-usb-rs485', cat: 'Comunicazione', it: 'Adattatore USB–RS-485', en: 'USB to RS-485 adapter', note: 'Per collegare il PC come master Modbus al bus della scheda.' },
  { id: 'rs485', cat: 'Comunicazione', it: 'Modulo transceiver RS-485 (es. MAX485)', en: 'RS-485 transceiver module', note: 'Terminazione da 120 Ω agli estremi del bus.' },
  { id: 'can', cat: 'Comunicazione', it: 'Modulo CAN (controller SPI + transceiver)', en: 'CAN module', note: 'Verificare il quarzo del modulo e la terminazione del bus.' },
];

// Profili delle piattaforme. Solo l'ATmega328P è emulato: gli altri sono dichiarati per il futuro,
// con le differenze principali da tenere presenti, senza alcuna emulazione.
ESE.BOARDS = [
  { id: 'uno', name: 'Arduino Uno R3 — ATmega328P', status: 'emulato', facts: ['AVR a 8 bit, architettura Harvard, 16 MHz', '32 KB di Flash, 2 KB di SRAM, 1 KB di EEPROM', 'Logica a 5 V', 'Programmazione via bootloader seriale (protocollo STK500) o ISP; debug con debugWIRE'] },
  { id: 'stm32', name: 'STM32 (Arm Cortex-M)', status: 'profilo futuro', facts: ['Core Arm Cortex-M a 32 bit', 'Logica a 3,3 V: molti pin tolleranti a 5 V, non tutti (vedi datasheet del modello)', 'Clock delle periferiche da abilitare esplicitamente (registri RCC)', 'Debug via SWD'] },
  { id: 'esp32', name: 'ESP32 (Espressif)', status: 'profilo futuro', facts: ['Logica a 3,3 V, pin non tolleranti a 5 V', 'Wi-Fi e Bluetooth integrati', 'Framework ESP-IDF basato su FreeRTOS'] },
];
})(typeof globalThis !== 'undefined' ? globalThis : this);
