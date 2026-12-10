// Formato Intel HEX: quello che avr-gcc + avr-objcopy producono e che avrdude scrive nella Flash.
// Ogni riga: ":" LL AAAA TT dati... CC  (LL = numero di byte, TT = tipo, CC = checksum complemento a due)
'use strict';
(function (G) {
const ESE = G.ESE = G.ESE || {};

function parse(text) {
  const bytes = []; let base = 0, lineNo = 0, end = false, maxAddr = 0;
  for (const raw of text.split(/\r?\n/)) {
    lineNo++;
    const line = raw.trim();
    if (!line) continue;
    if (line[0] !== ':') throw new Error(`Riga ${lineNo}: una riga Intel HEX comincia con ':'`);
    const b = [];
    for (let i = 1; i < line.length; i += 2) b.push(parseInt(line.substr(i, 2), 16));
    if (b.some(Number.isNaN)) throw new Error(`Riga ${lineNo}: caratteri non esadecimali`);
    const sum = b.reduce((a, x) => a + x, 0) & 0xFF;
    if (sum !== 0) throw new Error(`Riga ${lineNo}: checksum sbagliato (la somma dei byte deve fare 0 modulo 256)`);
    const len = b[0], addr = (b[1] << 8) | b[2], type = b[3];
    if (b.length !== len + 5) throw new Error(`Riga ${lineNo}: lunghezza dichiarata ${len}, trovati ${b.length - 5} byte`);
    if (type === 0) { for (let i = 0; i < len; i++) { bytes[base + addr + i] = b[4 + i]; maxAddr = Math.max(maxAddr, base + addr + i + 1); } }
    else if (type === 1) { end = true; break; }
    else if (type === 2) base = ((b[4] << 8) | b[5]) << 4;
    else if (type === 4) base = ((b[4] << 8) | b[5]) << 16;
    // tipi 3 e 5 (indirizzo di partenza) non servono per l'AVR
  }
  if (!end) throw new Error('Manca il record di fine file (:00000001FF)');
  const out = new Uint8Array(maxAddr).fill(0xFF);
  for (let i = 0; i < maxAddr; i++) if (bytes[i] !== undefined) out[i] = bytes[i];
  return { bytes: out, size: maxAddr };
}

function emit(bytes) {
  const lines = []; const h = (v, n = 2) => v.toString(16).toUpperCase().padStart(n, '0');
  for (let a = 0; a < bytes.length; a += 16) {
    const chunk = Array.from(bytes.slice(a, a + 16));
    if (chunk.every(x => x === 0xFF) && a + 16 < bytes.length) continue;
    const rec = [chunk.length, (a >> 8) & 0xFF, a & 0xFF, 0, ...chunk];
    const cs = (-rec.reduce((s, x) => s + x, 0)) & 0xFF;
    lines.push(':' + rec.map(x => h(x)).join('') + h(cs));
  }
  lines.push(':00000001FF');
  return lines.join('\n') + '\n';
}

ESE.Hex = { parse, emit };
})(typeof globalThis !== 'undefined' ? globalThis : this);
