/**
 * src/affiliate/EbayEvidenceRegistry.js
 *
 * Phase 80 — Shared, persistable evidence registry for eBay items.
 *
 * A getItem response is expensive (rate-limited API call) and its product
 * identity / shipping facts do not change minute to minute. This registry
 * stores the normalized detail per item so the same listing is never verified
 * twice inside the freshness window, and so a batch can resume without
 * re-buying the same evidence.
 *
 * The registry stores EVIDENCE only. It never stores a decision: decisions are
 * recomputed from evidence by OfferEvidenceMatcher so a stale approval can
 * never survive a rule change.
 */

import fs from 'fs';
import path from 'path';

export const EBAY_EVIDENCE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export class EbayEvidenceRegistry {
  /**
   * @param {Object} [options]
   * @param {string} [options.path] JSON file path; null keeps it in memory only
   * @param {number} [options.maxAgeMs]
   */
  constructor(options = {}) {
    this.path = options.path || null;
    this.maxAgeMs = options.maxAgeMs ?? EBAY_EVIDENCE_MAX_AGE_MS;
    this.items = new Map();
    this.stats = { hits: 0, misses: 0, recorded: 0 };
    if (this.path) this.load();
  }

  /**
   * @param {string} itemId
   * @param {Object} [options]
   * @param {number} [options.now]
   * @param {number} [options.maxAgeMs]
   * @returns {Object|null} fresh evidence copy flagged with reused: true
   */
  get(itemId, options = {}) {
    if (typeof itemId !== 'string' || !itemId) return null;
    const record = this.items.get(itemId);
    if (!record) {
      this.stats.misses++;
      return null;
    }
    const now = options.now ?? Date.now();
    const maxAgeMs = options.maxAgeMs ?? this.maxAgeMs;
    const fetchedAt = Date.parse(record.fetched_at || '');
    if (!Number.isFinite(fetchedAt) || (now - fetchedAt) > maxAgeMs) {
      this.stats.misses++;
      return null;
    }
    this.stats.hits++;
    return { ...record, reused: true, age_ms: now - fetchedAt };
  }

  /**
   * @param {string} itemId
   * @param {Object} record normalized item detail evidence
   * @returns {Object|null} the stored record
   */
  record(itemId, record) {
    if (typeof itemId !== 'string' || !itemId || !record || typeof record !== 'object') return null;
    const stored = {
      ...record,
      item_id: itemId,
      fetched_at: record.fetched_at || new Date().toISOString(),
      reused: false
    };
    this.items.set(itemId, stored);
    this.stats.recorded++;
    return stored;
  }

  /**
   * @param {string} [filePath]
   */
  load(filePath = this.path) {
    if (!filePath) return;
    try {
      if (!fs.existsSync(filePath)) return;
      const doc = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      const items = doc && typeof doc.items === 'object' && doc.items ? doc.items : {};
      for (const [itemId, record] of Object.entries(items)) {
        if (record && typeof record === 'object') this.items.set(itemId, record);
      }
    } catch {
      // A corrupt evidence cache must never break activation: start empty.
      this.items.clear();
    }
  }

  /**
   * @param {string} [filePath]
   */
  save(filePath = this.path) {
    if (!filePath) return;
    let tmp = null;
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const header = {
        schema_version: '1.0.0',
        updated_at: new Date().toISOString(),
        max_age_ms: this.maxAgeMs,
        item_count: this.items.size,
        stats: this.stats
      };
      // Phase 109C: stream the registry instead of stringifying the whole map.
      // On the ~23 MB production registry the old Object.fromEntries +
      // JSON.stringify pair tripled the peak RSS of every checkpoint write on a
      // 512 MiB container, which is exactly where the OOM kills happened.
      tmp = `${filePath}.${process.pid}.tmp`;
      const fd = fs.openSync(tmp, 'w');
      try {
        const headerJson = JSON.stringify(header, null, 2);
        let buffer = [headerJson.slice(0, -2), ',\n  "items": {\n'];
        let buffered = buffer.join('').length;
        const flush = () => {
          if (buffer.length > 0) {
            fs.writeSync(fd, buffer.join(''), null, 'utf8');
            buffer = [];
            buffered = 0;
          }
        };
        let first = true;
        for (const [itemId, record] of this.items.entries()) {
          const chunk = `${first ? '' : ',\n'}    ${JSON.stringify(itemId)}: ${JSON.stringify(record, null, 2).replace(/\n/g, '\n    ')}`;
          buffer.push(chunk);
          buffered += chunk.length;
          first = false;
          if (buffered >= 65536) flush();
        }
        buffer.push('\n  }\n}\n');
        flush();
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(tmp, filePath);
      tmp = null;
    } catch {
      // Persistence is best-effort; in-memory caching still applies. Never leave
      // a half-written cache behind: the store keeps the previous valid file.
      try { if (tmp && fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch { /* best effort */ }
    }
  }

  /**
   * @returns {{ size: number, hits: number, misses: number, recorded: number }}
   */
  summary() {
    return { size: this.items.size, ...this.stats };
  }
}
