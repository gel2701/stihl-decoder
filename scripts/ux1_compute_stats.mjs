/**
 * Computes UX-1 diagram coverage from the canonical catalog and fitments.
 * No new data is generated; only verified catalog positions are counted.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));

const stats = {
  generatedAt: new Date().toISOString(),
  totalModels: database.models.length,
  modelsWithParts: 0,
  modelsWithVerifiedPositions: 0,
  interactiveSectionDiagrams: 0,
  modelsWithInteractiveDiagrams: 0,
  verifiedPositionLinks: 0,
  uniquePartsInDrawableSections: 0,
  totalCatalogSections: 0,
  models: {}
};

const keySlugs = ['ms-192', 'ms-182', 'ms-211', 'ms-260', 'ms-261', 'fs-65', 'ts-360', 'ap-500-s'];

for (const model of database.models) {
  let sections = [];
  try {
    sections = PartCatalogResolver.getSectionsForModel(model, null, null, database) || [];
  } catch (e) {
    sections = [];
  }
  const partsCount = sections.reduce((acc, s) => acc + (s.parts || []).length, 0);
  if (partsCount > 0) stats.modelsWithParts += 1;
  stats.totalCatalogSections += sections.length;
  let drawableSections = 0;
  let positionLinks = 0;
  const uniqueParts = new Set();
  for (const section of sections) {
    const positioned = (section.parts || []).filter((p) => PartNormalizer.isMeaningfulDiagramPosition(p.diagram_position));
    if (positioned.length === 0) continue;
    drawableSections += 1;
    const seen = new Set();
    for (const part of positioned) {
      const pn = PartNormalizer.normalizePartNumber(part.part_number);
      const pos = PartNormalizer.normalizeDiagramPosition(String(part.diagram_position));
      const key = `${pn}:${pos}`;
      if (seen.has(key)) continue;
      seen.add(key);
      positionLinks += 1;
      uniqueParts.add(pn);
    }
  }
  if (drawableSections > 0) {
    stats.modelsWithVerifiedPositions += 1;
    stats.modelsWithInteractiveDiagrams += 1;
    stats.interactiveSectionDiagrams += drawableSections;
    stats.verifiedPositionLinks += positionLinks;
    stats.uniquePartsInDrawableSections += uniqueParts.size;
  }
  const slug = model.slug || String(model.id || '').replace(/_/g, '-');
  if (keySlugs.includes(slug)) {
    stats.models[slug] = {
      model: model.model_name,
      sections: sections.length,
      parts: partsCount,
      drawableSections,
      verifiedPositionLinks: positionLinks,
      uniquePartsWithPosition: uniqueParts.size
    };
  }
}

const outPath = path.join(rootDir, 'output', 'ux1', 'diagram_stats.json');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(stats, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(stats, null, 2));
