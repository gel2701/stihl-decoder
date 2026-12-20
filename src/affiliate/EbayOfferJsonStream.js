/**
 * Low-allocation JSON slice scanner for the eBay offer store.
 *
 * Streams every top-level object inside the `"offers": [...]` array as a raw
 * UTF-8 JSON slice. It never materialises the whole document, so callers can
 * decide per record whether to parse, index or skip it.
 */

import fs from 'node:fs';
import { StringDecoder } from 'node:string_decoder';

/**
 * @param {string} filePath
 * @param {(rawSlice: string) => void} onSlice
 */
export function streamEbayOfferSlices(filePath, onSlice) {
  if (!filePath || typeof onSlice !== 'function' || !fs.existsSync(filePath)) return;
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.allocUnsafe(65536);
  const decoder = new StringDecoder('utf8');
  let carry = '';
  let inOffers = false;
  let depth = 0;
  let inStr = false;
  let escaped = false;
  let objStart = -1;

  const emit = (rawSlice) => {
    if (rawSlice) onSlice(rawSlice);
  };

  try {
    let bytesRead;
    while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      const prevLen = carry.length;
      const chunk = carry + decoder.write(buf.subarray(0, bytesRead));
      let scanFrom = 0;
      if (!inOffers) {
        const idx = chunk.indexOf('"offers"');
        if (idx === -1) {
          carry = chunk.slice(-16);
          continue;
        }
        const br = chunk.indexOf('[', idx);
        if (br === -1) {
          carry = chunk.slice(idx);
          continue;
        }
        inOffers = true;
        scanFrom = br + 1;
      } else if (objStart !== -1) {
        scanFrom = prevLen;
      }

      for (let i = scanFrom; i < chunk.length; i++) {
        const ch = chunk[i];
        if (inStr) {
          if (escaped) { escaped = false; continue; }
          if (ch === '\\') { escaped = true; continue; }
          if (ch === '"') inStr = false;
          continue;
        }
        if (ch === '"') { inStr = true; continue; }
        if (ch === '{') {
          if (depth === 0) objStart = i;
          depth++;
        } else if (ch === '}') {
          depth--;
          if (depth === 0 && objStart !== -1) {
            emit(chunk.slice(objStart, i + 1));
            objStart = -1;
          }
        } else if (ch === ']' && depth === 0) {
          return;
        }
      }

      carry = objStart !== -1 ? chunk.slice(objStart) : '';
      if (objStart !== -1) objStart = 0;
    }

    const tail = carry + decoder.end();
    if (inOffers && objStart !== -1) {
      const endIdx = tail.lastIndexOf('}');
      if (endIdx > objStart) emit(tail.slice(objStart, endIdx + 1));
    }
  } finally {
    fs.closeSync(fd);
  }
}
