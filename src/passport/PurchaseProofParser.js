/**
 * src/passport/PurchaseProofParser.js
 *
 * Wave 9D/9E — Veilige, beperkte Aankoopbewijspilot (NL + DE)
 *
 * Pure browser-safe & Node-compatible parser voor geüploade tekst/CSV-facturen
 * of geplakte aankoopbewijstekst.
 *
 * Strikte waarborgen:
 *  - Verbergt of maskeert irrelevante persoonsgegevens (e-mail, IBAN, telefoon,
 *    adres/postcode en klantnaamregels).
 *  - Levert uitsluitend voorlopige extractie ter handmatige bevestiging door de gebruiker.
 *  - Een aankoopbewijs is GEEN officiële STIHL-serienummerverificatie (`official_serial_verified: false`).
 *  - Vraagt afzonderlijke toestemming voordat geanonimiseerde waarnemingen voor
 *    centrale databaseverrijking worden ingestuurd.
 */

const VALID_FACTORY_DIGITS = new Set(['1', '2', '3', '4', '5', '8', '9']);

const MONTH_MAP = Object.freeze({
  jan: 1, januari: 1, januar: 1, january: 1,
  feb: 2, februari: 2, februar: 2, february: 2,
  mrt: 3, maart: 3, maerz: 3, marz: 3, märz: 3, march: 3, mar: 3,
  apr: 4, april: 4,
  mei: 5, mai: 5, may: 5,
  jun: 6, juni: 6, june: 6,
  jul: 7, juli: 7, july: 7,
  aug: 8, augustus: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  okt: 10, oktober: 10, oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12, dez: 12, dezember: 12
});

export function maskSerialPreview(rawSerial) {
  const s = String(rawSerial || '').trim().replace(/[^a-zA-Z0-9]/g, '');
  if (!s) return null;
  if (s.length <= 3) return '•••';
  return `${'•'.repeat(Math.max(4, s.length - 3))}${s.slice(-3)}`;
}

/**
 * Redacts personal data (emails, IBANs, phone numbers, street/postcode lines, customer name lines)
 * before storing or displaying purchase proof summaries.
 */
export function maskSensitiveReceiptText(rawText = '') {
  let text = String(rawText || '').replace(/\r\n?/g, '\n');
  // 1. E-mail addresses
  text = text.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[E-MAIL GEMASKEERD]');
  // 2. IBAN numbers
  text = text.replace(/\b[A-Z]{2}\d{2}[A-Z0-9\s]{10,30}\b/g, '[IBAN GEMASKEERD]');
  // 3. Dutch/German postcodes & house number lines
  text = text.replace(/\b\d{4}\s?[A-Z]{2}\b/g, '[POSTCODE GEMASKEERD]');
  text = text.replace(/(?:adres|straat|straatnaam|straße|strasse|plz|wohnort|woonplaats|factuuradres|bezorgadres|lieferadresse|rechnungsadresse)\s*:?[^\n]*/gi, '[ADRES GEMASKEERD]');
  // 4. Customer name labels
  text = text.replace(/(?:klantnaam|klant|naam|t\.n\.v\.|tnv|kunde|kundenname|empfänger|name)\s*:?[^\n]*/gi, '[NAAM GEMASKEERD]');
  // 5. Phone numbers (NL/DE formats, avoid touching 9-digit STIHL serials cleanly by requiring separator, + or 06/0x prefix)
  text = text.replace(/(?:\+\d{1,3}[\s-]?\(?\d{1,4}\)?|\b0[1-9]\d{1,3})[\s./-]?\d{2,4}[\s./-]?\d{2,4}(?:[\s./-]?\d{2,4})?\b/g, '[TEL GEMASKEERD]');

  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n')
    .slice(0, 1200);
}

function toIsoDateIfValid(year, month, day, maxYear = new Date().getFullYear()) {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
  if (y < 1970 || y > maxYear) return null;
  if (m < 1 || m > 12) return null;
  const isLeap = (y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0));
  const maxD = [31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
  if (d < 1 || d > maxD) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function extractPurchaseDate(text = '', maxYear = new Date().getFullYear()) {
  // Prioritize lines explicitly mentioning date / datum / aankoop / kauf / factuur
  const lines = String(text || '').split(/\r?\n/);
  const orderedLines = [
    ...lines.filter((l) => /datum|date|aankoop|kauf|factuur|rechnung|bon|besteld|bestellt/i.test(l)),
    ...lines
  ];

  for (const line of orderedLines) {
    // ISO YYYY-MM-DD
    const iso = line.match(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
    if (iso) {
      const dt = toIsoDateIfValid(iso[1], iso[2], iso[3], maxYear);
      if (dt) return dt;
    }
    // EU DD-MM-YYYY / DD.MM.YYYY / DD/MM/YYYY
    const eu = line.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/);
    if (eu) {
      const dt = toIsoDateIfValid(eu[3], eu[2], eu[1], maxYear);
      if (dt) return dt;
    }
    // Written month name: "14 mei 2024" or "14. Mai 2024"
    const named = line.match(/\b(\d{1,2})\.?\s+([a-zäöü]+)\s+(\d{4})\b/i);
    if (named) {
      const mNum = MONTH_MAP[named[2].toLowerCase()];
      if (mNum) {
        const dt = toIsoDateIfValid(named[3], mNum, named[1], maxYear);
        if (dt) return dt;
      }
    }
  }
  return null;
}

function extractModelCandidate(text = '', filename = '', modelOptions = []) {
  const combined = `${text}\n${filename}`.toLowerCase();
  const normalizedHaystack = combined.replace(/[^a-z0-9]+/g, ' ');

  const sortedModels = (Array.isArray(modelOptions) ? modelOptions : [])
    .filter((m) => m && (m.slug || m.model_slug) && (m.name || m.model_name))
    .slice()
    .sort((a, b) => String(b.name || b.model_name).length - String(a.name || a.model_name).length);

  // Check if text explicitly specifies a variant suffix like "MS 261 C-M" or "MS 260 C-B"
  const variantMatch = `${text} ${filename}`.match(/\bSTIHL\s+((?:MS|FS|BR|BG|HS|HSA|HT|KM|TS|TSA|GS|MSE|RE|SE|SHE|BGA|MSA|FSA)\s*\d{2,4}(?:\s*[A-Z]{1,2}(?:-[A-Z]{1,2})?)?)/i)
    || `${text} ${filename}`.match(/\b((?:MS|FS|BR|BG|HS|HSA|HT|KM|TS|TSA|GS|MSE|RE|SE|SHE|BGA|MSA|FSA)\s*\d{2,4}(?:\s*[A-Z]{1,2}(?:-[A-Z]{1,2})?)?)/i);

  for (const m of sortedModels) {
    const rawName = String(m.name || m.model_name).trim();
    const normName = rawName.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (!normName || normName.length < 2) continue;
    const pattern = new RegExp(`(?:^|\\s)${normName.replace(/\s+/g, '\\s*')}(?:\\s|$)`);
    if (pattern.test(normalizedHaystack)) {
      let detectedVariant = null;
      if (variantMatch && variantMatch[1]) {
        const cleanVariant = variantMatch[1].replace(/\s+/g, ' ').trim().toUpperCase();
        if (cleanVariant.length > rawName.length && cleanVariant.startsWith(rawName.toUpperCase())) {
          detectedVariant = cleanVariant;
        }
      }
      return {
        model_slug: String(m.slug || m.model_slug).toLowerCase(),
        model_name: rawName,
        variant: detectedVariant
      };
    }
  }

  return {
    model_slug: null,
    model_name: variantMatch ? variantMatch[1].replace(/\s+/g, ' ').trim().toUpperCase() : null,
    variant: null
  };
}

function extractSerialCandidate(text = '') {
  const labeledRx = /(?:serienummer|seriennummer|serien-?nr\.?|serial\s*(?:no\.?|number)?|s\/n|sn|machinenummer|geräte-?nr\.?)\s*[:#-]?\s*([1-589][\s.-]?\d{3}[\s.-]?\d{3}[\s.-]?\d{2,3}|\d{9,10})/i;
  const mLabeled = String(text || '').match(labeledRx);
  if (mLabeled && mLabeled[1]) {
    const clean = mLabeled[1].replace(/[^0-9]/g, '');
    if ((clean.length === 9 || clean.length === 10) && VALID_FACTORY_DIGITS.has(clean[0])) {
      return {
        serial_number: clean,
        serial_masked: maskSerialPreview(clean),
        confidence: 'LABELED'
      };
    }
  }

  // Fallback: isolated 9-digit STIHL serial pattern (not preceded/followed by digits, not a known part number prefix 0000/11xx? Still allow if not 11-digit part number!)
  const matches = String(text || '').match(/\b([1-589]\d{8})\b/g) || [];
  for (const cand of matches) {
    if (!/^(123456789|987654321|(\d)\2{8})$/.test(cand)) {
      return {
        serial_number: cand,
        serial_masked: maskSerialPreview(cand),
        confidence: 'PATTERN'
      };
    }
  }

  return {
    serial_number: null,
    serial_masked: null,
    confidence: 'NONE'
  };
}

function extractMachineSpecsCandidate(text = '') {
  const src = String(text || '');
  const specs = {};

  const barMatch = src.match(/(?:zaagblad|bladlengte|schwert(?:länge)?|bar\s*length|snijlengte|schnittlänge)\s*[:=-]?\s*(\d{2,3})\s*cm\b/i)
    || src.match(/\b(30|35|37|40|45|50|55|60|63|75|90)\s*cm\b/i);
  if (barMatch && barMatch[1]) {
    specs.bar_length_cm = `${barMatch[1]} cm`;
  }

  const pitchMatch = src.match(/\b(\.325|3\/8"?\s*P|3\/8|1\/4"?\s*P|\.404)\b/i);
  if (pitchMatch && pitchMatch[1]) {
    specs.chain_pitch = pitchMatch[1].replace(/\s+/g, ' ').trim();
  }

  const batMatch = src.match(/\b(AK|AP|AS|AI)[-\s]?(?:systeem|system|serie|series|akku|accu)?\b/i);
  if (batMatch && batMatch[1]) {
    specs.battery_system = batMatch[1].toUpperCase();
  }

  if (/\b(?:C-M|M-TRONIC)\b/i.test(src)) {
    specs.engine_technology = 'M_TRONIC';
  }

  const ccMatch = src.match(/\b(\d{2,3}(?:[.,]\d)?)\s*(?:cc|cm³|cm3|ccm)\b/i);
  if (ccMatch && ccMatch[1]) {
    specs.displacement_cc = `${ccMatch[1].replace(',', '.')} cc`;
  }

  return specs;
}

/**
 * Parses uploaded or pasted receipt/invoice text into unverified candidate machine fields
 * for explicit manual user confirmation.
 */
export function parsePurchaseProofText({
  rawText = '',
  filename = '',
  modelOptions = [],
  locale = 'nl-NL'
} = {}) {
  const isGerman = String(locale || '').toLowerCase().startsWith('de');
  const maskedText = maskSensitiveReceiptText(rawText);
  const modelMatch = extractModelCandidate(rawText, filename, modelOptions);
  const serialMatch = extractSerialCandidate(rawText);
  const purchaseDate = extractPurchaseDate(rawText);
  const purchaseYear = purchaseDate ? Number(purchaseDate.slice(0, 4)) : null;
  const extractedSpecs = extractMachineSpecsCandidate(rawText);

  const maskedLines = maskedText.split('\n').filter(Boolean).slice(0, 3).join(' · ').slice(0, 220);

  return {
    pilot_mode: 'MANUAL_CONFIRMATION_REQUIRED',
    // Een aankoopbewijs is géén officiële STIHL-serienummerverificatie.
    official_serial_verified: false,
    serial_status: 'SERIAL_UNVERIFIED',
    extracted_model_slug: modelMatch.model_slug,
    extracted_model_name: modelMatch.model_name,
    extracted_variant: modelMatch.variant,
    extracted_serial_number: serialMatch.serial_number,
    extracted_serial_masked: serialMatch.serial_masked,
    serial_confidence: serialMatch.confidence,
    extracted_purchase_date: purchaseDate,
    extracted_purchase_year: purchaseYear,
    extracted_specs: extractedSpecs,
    masked_summary: maskedLines || (filename ? `Bestand: ${String(filename).slice(0, 60)}` : null),
    redacted_preview: maskedText,
    notice: isGerman
      ? 'Hinweis: Ein Kaufbeleg ist keine offizielle STIHL-Seriennummernprüfung. Bitte prüfen und bestätigen Sie die erkannten Daten manuell, bevor sie in Ihren persönlichen Maschinenpass übernommen werden.'
      : 'Let op: een aankoopbewijs is geen officiële STIHL-serienummerverificatie. Controleer en bevestig de herkende gegevens handmatig voordat u ze opslaat in uw persoonlijke machinepaspoort.'
  };
}

async function runLocalBrowserOcr(imageSource, onProgress = null) {
  const tesseractMod = await import('/vendor/tesseract/tesseract.esm.min.js');
  const createWorker = tesseractMod.createWorker || tesseractMod.default?.createWorker;
  if (typeof createWorker !== 'function') {
    throw new Error('Local OCR worker module unavailable.');
  }
  const worker = await createWorker('eng', 1, {
    workerPath: '/vendor/tesseract/worker.min.js',
    corePath: '/vendor/tesseract/core',
    langPath: '/vendor/tesseract/lang',
    gzip: true,
    workerBlobURL: false,
    logger: (msg) => {
      if (typeof onProgress === 'function' && msg && typeof msg.progress === 'number') {
        onProgress({ stage: msg.status || 'ocr', progress: msg.progress });
      }
    }
  });
  try {
    const res = await worker.recognize(imageSource);
    return String(res?.data?.text || '');
  } finally {
    await worker.terminate();
  }
}

/**
 * Lazy browser-side document text extractor for text invoices, PDFs (pdfjs-dist),
 * and photos/scans (tesseract.js offline eng data). Never uploads original files centrally.
 */
export async function extractDocumentTextInBrowser(file, { locale = 'nl-NL', onProgress = null } = {}) {
  const isGerman = String(locale || '').toLowerCase().startsWith('de');
  if (!file) return { text: '', method: 'NONE', pageCount: 0 };

  const name = String(file.name || '').toLowerCase();
  const type = String(file.type || '').toLowerCase();

  // 1. Plain text / structured invoice text
  if (/\.(txt|csv|json|md|log|eml)$/i.test(name) || type.startsWith('text/')) {
    const text = await file.text();
    return { text: String(text || '').slice(0, 12000), method: 'TEXT_READER', pageCount: 1 };
  }

  // 2. PDF text extraction (lazy-load pdfjs-dist) with scanned-PDF OCR fallback
  if (type === 'application/pdf' || name.endsWith('.pdf')) {
    if (typeof onProgress === 'function') {
      onProgress({
        stage: isGerman ? 'PDF wird lokal gelesen…' : 'PDF lokaal uitlezen…',
        progress: 0.2
      });
    }
    const pdfjsLib = await import('/vendor/pdfjs/pdf.min.mjs');
    if (pdfjsLib?.GlobalWorkerOptions) {
      pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
    }
    const buffer = await file.arrayBuffer();
    const doc = await pdfjsLib.getDocument({ data: new Uint8Array(buffer) }).promise;
    const maxPages = Math.min(doc.numPages || 1, 5);
    const chunks = [];
    for (let p = 1; p <= maxPages; p += 1) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      const pageLine = (tc.items || []).map((it) => it?.str || '').join(' ');
      if (pageLine.trim()) chunks.push(pageLine.trim());
    }
    let text = chunks.join('\n').trim();
    if (text.length >= 15) {
      return { text: text.slice(0, 12000), method: 'PDF_TEXT', pageCount: doc.numPages || 1 };
    }

    // Scanned image-only PDF fallback: render page 1 onto canvas and OCR locally
    if (typeof document !== 'undefined') {
      if (typeof onProgress === 'function') {
        onProgress({
          stage: isGerman ? 'Gescanntes PDF: lokale Texterkennung (OCR)…' : 'Gescande PDF: lokale tekstherkenning (OCR)…',
          progress: 0.4
        });
      }
      const page = await doc.getPage(1);
      const viewport = page.getViewport({ scale: 2.0 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext('2d');
      await page.render({ canvasContext: ctx, viewport }).promise;
      text = await runLocalBrowserOcr(canvas, onProgress);
      return { text: text.slice(0, 12000), method: 'PDF_OCR', pageCount: doc.numPages || 1 };
    }

    return { text: '', method: 'PDF_EMPTY', pageCount: doc.numPages || 0 };
  }

  // 3. Photo / scanned receipt image OCR (lazy-load tesseract.js)
  if (type.startsWith('image/') || /\.(png|jpe?g|webp|bmp|tiff?)$/i.test(name)) {
    if (typeof onProgress === 'function') {
      onProgress({
        stage: isGerman ? 'Foto wird lokal per OCR analysiert…' : 'Foto lokaal analyseren met OCR…',
        progress: 0.25
      });
    }
    const objectUrl = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
      ? URL.createObjectURL(file)
      : file;
    try {
      const text = await runLocalBrowserOcr(objectUrl, onProgress);
      return { text: String(text || '').slice(0, 12000), method: 'IMAGE_OCR', pageCount: 1 };
    } finally {
      if (typeof objectUrl === 'string' && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(objectUrl);
      }
    }
  }

  throw new Error(isGerman ? 'Dateityp wird lokal nicht unterstützt.' : 'Bestandstype wordt niet ondersteund.');
}
