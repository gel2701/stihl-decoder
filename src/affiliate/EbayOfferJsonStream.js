/**
 * Low-allocation JSON slice scanner for the eBay offer store.
 *
 * Streams every top-level object inside the `"offers": [...]` array as a raw
 * UTF-8 JSON slice. It never materialises the whole document, so callers can
 * decide per record whether to parse, index or skip it.
 *
 * Phase 133: the scanner works directly on UTF-8 bytes in 256 KiB buffers.
 * JSON structural characters are ASCII, so byte-level scanning is safe for
 * multi-byte UTF-8 content and avoids per-character string decoding. The
 * 46 MB production store scans several times faster with the same streaming
 * memory profile and identical slices.
 */

import fs from 'node:fs';

const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const LBRACE = 0x7b;
const RBRACE = 0x7d;
const LBRACKET = 0x5b;
const RBRACKET = 0x5d;
const OFFERS_KEY = Buffer.from('"offers"');
const BUFFER_SIZE = 262144;

/**
 * @param {string} filePath
 * @param {(rawSlice: string) => void} onSlice
 */
export function streamEbayOfferSlices(filePath, onSlice) {
  if (!filePath || typeof onSlice !== 'function' || !fs.existsSync(filePath)) return;
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.allocUnsafe(BUFFER_SIZE);
  let headerCarry = null;
  let inOffers = false;
  let depth = 0;
  let inStr = false;
  let escaped = false;
  let objStart = -1;
  let objParts = null;

  try {
    let bytesRead;
    while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      let working = buf.subarray(0, bytesRead);
      let scanFrom = 0;
      if (!inOffers) {
        if (headerCarry && headerCarry.length > 0) {
          working = Buffer.concat([headerCarry, working]);
          headerCarry = null;
        }
        const idx = working.indexOf(OFFERS_KEY);
        if (idx === -1) {
          const keep = Math.min(working.length, 16);
          headerCarry = Buffer.from(working.subarray(working.length - keep));
          continue;
        }
        const br = working.indexOf(LBRACKET, idx + OFFERS_KEY.length);
        if (br === -1) {
          headerCarry = Buffer.from(working.subarray(idx));
          continue;
        }
        inOffers = true;
        scanFrom = br + 1;
      } else if (objParts && inStr && escaped) {
        // The first byte of this chunk is escaped by a backslash at the end
        // of the previous chunk.
        escaped = false;
        scanFrom = 1;
      }

      for (let i = scanFrom; i < working.length; i += 1) {
        const b = working[i];
        if (inStr) {
          if (b === BACKSLASH) {
            if (i + 1 >= working.length) {
              escaped = true;
            } else {
              i += 1;
            }
            continue;
          }
          if (b === QUOTE) inStr = false;
          continue;
        }
        if (b === QUOTE) {
          inStr = true;
          continue;
        }
        if (b === LBRACE) {
          if (depth === 0) {
            objStart = i;
            objParts = [];
          }
          depth += 1;
          continue;
        }
        if (b === RBRACE) {
          depth -= 1;
          if (depth === 0 && objStart !== -1) {
            let raw;
            if (objParts.length === 0) {
              raw = working.toString('utf8', objStart, i + 1);
            } else {
              objParts.push(working.subarray(0, i + 1));
              raw = Buffer.concat(objParts).toString('utf8');
            }
            objParts = null;
            objStart = -1;
            if (raw) onSlice(raw);
          }
          continue;
        }
        if (b === RBRACKET && depth === 0) return;
      }

      if (objParts) {
        if (objParts.length === 0) {
          objParts.push(Buffer.from(working.subarray(objStart)));
        } else {
          objParts.push(Buffer.from(working));
        }
      }
    }
  } finally {
    fs.closeSync(fd);
  }
}
