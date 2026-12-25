/** Owner-approved accessory catalog; never part of the spare-part/fitment table. */
import fs from 'node:fs';
import { PartNormalizer } from '../parts/PartNormalizer.js';

const doc = JSON.parse(fs.readFileSync(new URL('../../data/maintenance_accessories.json', import.meta.url), 'utf8'));
const products = doc.products;
const seen = new Set();
for (const product of products) {
  if (!/^\d{11}$/.test(product.partNumber) || seen.has(product.partNumber)
    || !product.name || !product.nl || !product.de || !product.category || !Array.isArray(product.searchAliases)
    || typeof product.canonicalPart !== 'boolean'
    || !['CENTRAL_REGISTRY', 'NEEDS_EVIDENCE'].includes(product.affiliateAdmission)) {
    throw new Error('Invalid maintenance accessory catalog record');
  }
  seen.add(product.partNumber);
}
export const MAINTENANCE_ACCESSORIES = Object.freeze(products.map(product => Object.freeze({ ...product, searchAliases: Object.freeze(product.searchAliases), ...(product.gtinEvidence ? { gtinEvidence: Object.freeze(product.gtinEvidence) } : {}) })));
export const ACCESSORIES_NL_PATH = '/onderhoud-accessoires/';
export const ACCESSORIES_DE_PATH = '/de/pflege-zubehoer/';

export function findMaintenanceAccessory(partNumber) {
  const normalized = PartNormalizer.normalizePartNumber(partNumber);
  return MAINTENANCE_ACCESSORIES.find(product => product.partNumber === normalized) || null;
}

export function searchMaintenanceAccessories(query = '') {
  const raw = String(query || '').trim().slice(0, 100);
  if (!raw) return MAINTENANCE_ACCESSORIES;
  const normalized = PartNormalizer.normalizePartNumber(raw);
  if (/^[\d\s.-]+$/.test(raw)) {
    return MAINTENANCE_ACCESSORIES.filter(product => product.partNumber === normalized);
  }
  const tokens = raw.toLowerCase().split(/\s+/).filter(Boolean);
  return MAINTENANCE_ACCESSORIES.filter(product => {
    const haystack = [product.name, ...product.searchAliases, product.partNumber].join(' ').toLowerCase();
    return tokens.every(token => haystack.includes(token));
  });
}
