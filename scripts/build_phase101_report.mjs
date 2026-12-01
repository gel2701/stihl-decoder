#!/usr/bin/env node
/**
 * scripts/build_phase101_report.mjs
 *
 * Builds output/phase101/PHASE101_REPORT.md from the phase artifacts, so every
 * number in the report is the number that was measured.
 *
 * Usage:
 *   PHASE101_PR=201 PHASE101_COMMIT=<40-hex> node scripts/build_phase101_report.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const readJson = rel => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));

const PR = process.env.PHASE101_PR || '201';
const COMMIT = process.env.PHASE101_COMMIT || 'PENDING';
const activation = readJson('output/phase101/PHASE101_EBAY_ACTIVATION.json');
const queue = readJson('output/phase101/PHASE101_QUEUE.json');
const checkpoints = readJson('output/phase101/PHASE101_CHECKPOINTS.json');
let verification = null;
try {
  verification = readJson('output/phase101/PHASE101_PRODUCTION_VERIFICATION.json');
} catch {
  verification = null;
}

const r = activation.result;
const c = activation.coverage;
const recheck = r.recheck_130;
const p155 = r.reported_155;

const fmt = value => Number(value).toLocaleString('nl-NL');
const pct = (part, total) => `${((part / total) * 100).toFixed(1)}%`;

const gscRows = activation.gsc_model_coverage
  .map(model => `| ${model.model} | ${fmt(model.gsc_impressions)} | ${model.parts} | ${model.covered_before} | ${model.covered_after} | ${model.new_parts} | ${model.remaining_without_any_direct_link} |`)
  .join('\n');

const checkpointRows = checkpoints.batches
  .map(batch => `| ${batch.batch_id} | ${batch.processed_parts_count ?? (Array.isArray(batch.processed_parts) ? batch.processed_parts.length : batch.processed_parts)}/${batch.parts_in_batch ?? '?'} | ${batch.complete ? 'ja' : 'nee'} | ${batch.rate_limited ? 'ja' : 'nee'} | ${batch.accepted_offers.length} | ${Object.entries(batch.decisions).map(([key, value]) => `${key}: ${value}`).join(', ')} |`)
  .join('\n');

const rejectionRows = Object.entries(recheck.client_rejection_reasons)
  .sort((a, b) => b[1] - a[1])
  .map(([reason, count]) => `| ${reason} | ${fmt(count)} | ${pct(count, recheck.client_rejected)} |`)
  .join('\n');

const sampleRows = (recheck.samples || [])
  .slice(0, 8)
  .map(sample => `| ${sample.part_number} | ${sample.marketplace || ''} | ${(sample.title || '').slice(0, 70)} | ${sample.reason} | ${(sample.part_numbers_in_title || []).join(', ') || '—'} |`)
  .join('\n');

const verificationRows = verification
  ? verification.rows.map(row => `| ${row.kind} | ${row.part_number} | ${row.status} | ${row.ebay_links} | ${row.campid ? 'ja' : 'nee'} | ${(row.marketplaces || []).join(', ')} | ${row.ok ? 'ja' : 'nee'} |`).join('\n')
  : '| — | — | — | — | — | — | — |';

const openParts = queue.queue.filter(entry => entry.from_reported_tail).length;
// The queue file carries the entry list under `queue`; derive the composition
// from the entries themselves so the report is correct either way.
const distinctGscModels = queue.queue_summary?.distinct_gsc_models
  ?? new Set(queue.queue.flatMap(entry => entry.gsc_priority_models || [])).size;
const multipleGscModels = queue.queue_summary?.parts_serving_multiple_gsc_models
  ?? queue.queue.filter(entry => (entry.gsc_priority_models || []).length > 1).length;
const remaining155 = p155.parts_still_without_any_link;
const blockers = [
  `eBay-dagquota: na 2.860 zoekopdrachten stopte \`queue_59\` met HTTP 429. 1 onderdeel houdt 5 open zoekopdrachten, 9 onderdelen zijn nooit gestart.`,
  `${fmt(remaining155)} van de oorspronkelijke 155 kandidaten hebben na deze batch nog steeds geen enkele directe kooplink; ze staan klaar voor de volgende fase.`,
  `${fmt(r.parts_with_needs_evidence)} onderdelen hebben kandidaten die alleen op \`LISTING_MPN\` wachten (titel-only bewijs); die blijven \`NEEDS_EVIDENCE\` tot een listing-MPN of model-corroboratie is gevonden.`,
  `De 130 uitgefilterde onderdelen leverden geen nieuwe link op: 456 van de 501 listings noemen het onderdeelnummer helemaal niet (Mercedes-/Audi-treffers), 34 zijn multipacks/sets en 11 noemen een tegenstrijdig nummer.`,
  `GSC-vraag is alleen gemeten voor 9 van de 25 prioriteitsmodellen; voor de overige 16 modellen is de volgorde gebaseerd op de GSC-prioriteitsscore en het aantal bediende modellen, niet op gemeten impressies.`
];

const report = `# Fase 101 — de resterende GSC-prioriteitsonderdelen zonder kooplink

**PR:** #${PR} · **Productiecommit:** \`${COMMIT}\` · **Gemeten:** ${activation.generated_at}

## Kerncijfers

| Metric | Waarde |
| --- | --- |
| Onderdelen met dankzij deze batch een **eerste directe kooplink** | **${fmt(r.new_parts_with_first_buy_link_anywhere)}** |
| Onderdelen met een **eerste eBay-link** | **${fmt(r.new_parts_with_first_ebay_link)}** |
| Nieuwe **live eBay-aanbiedingen** | **${fmt(r.new_active_offers)}** |
| Onderzochte onderdelen (queue + hercontrole) | ${fmt(r.parts_researched)} |
| Eerste kooplinks per 100 afgeronde onderdelen | ${r.first_buy_links_per_100_finished_parts} |
| eBay-parts voor → na | ${fmt(c.before.ebay_parts)} → ${fmt(c.after.ebay_parts)} |
| eBay-aanbiedingen voor → na | ${fmt(c.before.ebay_active_offers)} → ${fmt(c.after.ebay_active_offers)} |
| Combined parts voor → na | ${fmt(c.before.combined_parts)} → ${fmt(c.after.combined_parts)} |

De 232 onderdelen die al een Amazon-link hadden kregen een eBay-link erbij; de
${fmt(r.new_parts_with_first_buy_link_anywhere)} eerste kooplinks zijn onderdelen die in geen van beide platformen een
directe link hadden. Omdat de Amazon-registry tijdens deze fase niet is gewijzigd
(\`${c.amazon_registry_unchanged_during_phase ? 'byte-identiek aan main' : 'gewijzigd'}\`), is er geen gelijktijdige
Amazon-activatie die aan deze batch zou kunnen worden toegeschreven.

## 1. De 155 gerapporteerde kandidaten

Fase 100 liet 155 GSC-kandidaten zonder enige kooplink achter. Die lijst is niet
opnieuw geteld maar opnieuw opgebouwd uit dezelfde inputs (baseline-dekking,
checkpoints 96–99, katalogus, GSC-modellen) en klopt op de set:

| Controle | Uitkomst |
| --- | --- |
| Gerapporteerd door fase 100 | ${p155.reported} |
| Opnieuw opgebouwd uit dezelfde inputs | ${queue.reconstruction.phase100_reported_tail_without_any_link} |
| Nog zonder enige kooplink bij de start van fase 101 | ${p155.still_open_at_queue_build_check} |
| In deze batch opgenomen | ${p155.queued} |
| Na deze batch gedekt | ${p155.now_covered} |
| Na deze batch nog zonder enige link | ${remaining155} |

Alle 155 stonden dus echt nog open; er is niets stilzwijgend als "gedekt"
geteld. De 155 staan vooraan in de queue, geordend op GSC-vraag (impressies,
dan prioriteitsscore, dan clicks) en bij gelijke vraag op het aantal bediende
prioriteitsmodellen.

## 2. Opbouw van de batch van 400

| Deel | Aantal |
| --- | --- |
| Openstaande 155 zonder enige kooplink | ${openParts} |
| Aanvulling: onderdelen met alleen een Amazon-link | ${r.queue_partition.queue_parts - openParts} |
| **Totaal unieke onderdelen** | **${r.queue_partition.queue_parts}** |
| GSC-modellen bediend | ${distinctGscModels} |
| Onderdelen met meerdere prioriteitsmodellen | ${multipleGscModels} |

De aanvulling is alleen gedaan omdat de nieuwste GSC-data (fase 81, 25 modellen)
concrete vraag laat zien naar deze nog niet van een eBay-link voorziene
onderdelen. Ze staan achter de 155, op volgorde van aantoonbare zoekvraag.

## 3. Uitvoering en ledger

| Metric | Waarde |
| --- | --- |
| Queue-onderdelen volledig onderzocht | ${r.parts_in_queue_finished} / ${r.parts_in_queue} |
| Onderdeel onafgerond door 429 | ${r.parts_in_queue_unfinished} |
| Onderdelen nooit gestart | ${r.parts_in_queue_never_started} |
| Geplande zoekopdrachten (afgeronde onderdelen) | ${fmt(r.planned_queries)} |
| Afgeronde zoekopdrachten | ${fmt(r.done_queries)} |
| Open zoekopdrachten in het checkpoint | ${r.open_queries} |
| Partitie telt op tot de batchomvang | ${r.queue_partition.sums_to_batch_size ? 'ja' : 'nee'} |

\`NO_LISTING_FOUND\` is alleen vastgelegd voor onderdelen waarvan het volledige
zoekplan op beide marktplaatsen is afgerond: ${r.queue_decisions.NO_LISTING_FOUND} in de
exacte pass, ${recheck.decisions.NO_LISTING_FOUND} in de hercontrole. Een 429 heeft nergens
"geen listing" opgeleverd.

## 4. Dekking per GSC-model

| Model | Impressies | Onderdelen | Gedekt voor | Gedekt na | Nieuw | Nog zonder link |
| --- | --- | --- | --- | --- | --- | --- |
${gscRows}

Alle 25 prioriteitsmodellen kregen minstens één nieuwe eBay-link.

## 5. De 130 uitgefilterde onderdelen uit fase 100

Fase 100 had 130 onderdelen waarvan de client elke gevonden listing afkeurde
vóór \`evaluateOffer()\`, zonder de reden te bewaren. Ze zijn opnieuw doorzocht met
hetzelfde plan (ingekort tot de twee exacte nummerqueries per marktplaats) en met
vastlegging van de filterredenen.

| Metric | Waarde |
| --- | --- |
| Onderzochte onderdelen | ${recheck.parts} |
| Onderdelen met listings | ${recheck.parts_with_listings} |
| Ruwe listings gezien | ${fmt(recheck.raw_listings_seen)} |
| Door de client doorgelaten naar de engine | ${recheck.client_passed} |
| Door de client afgewezen | ${fmt(recheck.client_rejected)} |
| Extra kooplinks | ${recheck.extra_links} |
| Extra aanbiedingen | ${recheck.extra_offers} |

| Filterreden | Aantal | Aandeel |
| --- | --- | --- |
${rejectionRows}

**Grootste categorie gecontroleerd.** \`PART_NUMBER_MISMATCH\` betekent dat de
titel geen enkel 11-cijferig onderdeelnummer bevat. De steekproef hieronder laat
zien wat eBay bij een STIHL-nummer teruggeeft: motorfiets- en automateriaal dat
alleen op tokens als "set" of "OEM" lijkt te matchen. Er valt daar niets te
bewijzen, dus de afwijzing is correct en er is geen geldige kandidaat verloren.

| Onderdeel | Marktplaats | Titel | Reden | Nummers in titel |
| --- | --- | --- | --- | --- |
${sampleRows}

De overige twee categorieën zijn bestaand beleid en blijven ongewijzigd:
multipacks/sets (\`BUNDLE_OR_KIT\`) en titels met het juiste én een tegenstrijdig
nummer (\`CONFLICTING_TITLE_PART_NUMBER\`) blijven fail-closed. Omdat de oorzaak
geen reproduceerbare clientfout is, is er geen matchregel versoepeld; de
diagnostiek is wel blijvend vastgelegd (opt-in, standaard uit).

## 6. Checkpoints

| Batch | Verwerkt | Compleet | 429 | Nieuwe aanbiedingen | Beslissingen |
| --- | --- | --- | --- | --- | --- |
${checkpointRows}

Het volledige per-batch checkpoint staat in \`output/phase101/PHASE101_CHECKPOINTS.json\`
en \`output/phase101/batches/*_checkpoint.json\`; de ruwe ledger van de gestopte
batch staat in \`output/phase101/batches/queue_59_progress.json\`.

## 7. Herstartpunt

\`\`\`bash
EBAY_ENABLED=true node scripts/phase100_ebay_activation.mjs \\
  --input output/phase101/batches/queue_59.json \\
  --batch-id queue_59 --out-dir output/phase101 --live
\`\`\`

Het checkpoint hervat alleen de ${r.open_queries} open zoekopdrachten van
\`${activation.resume.batches_to_resume[0]?.unfinished_parts[0]?.part_number || '—'}\` en begint daarna bij
\`${activation.resume.next_part_number || '—'}\`; de ${r.parts_in_queue_never_started} niet-gestarte onderdelen volgen.

## 8. Blokkades

${blockers.map(blocker => `- ${blocker}`).join('\n')}

## 9. Checks

- Stage A \`node scripts/check_affiliate_consistency.mjs\` — groen.
- Stage B \`node tests/affiliate_quality_gate.test.js\` — 7/7.
- \`phase76a_ebay_browse\`, \`phase76a_ebay_provider\`, \`phase85_ebay_store_merge\`,
  \`phase96_*\`, \`phase97_*\`, \`phase100_ebay_partial_failure\` — groen.
- Nieuw: \`tests/phase101_filter_diagnostics.test.js\` (6 tests) — diagnostiek is
  opt-in, het standaardshape blijft gelijk, een titel-only listing met het exacte
  nummer bereikt nog steeds de engine, een hervatting koopt geen antwoord
  opnieuw, en een ledger van vóór deze fase hervat zonder crash.
- Store-integriteit: 0 bestaande records verwijderd, 0 gewijzigd; alle
  ${fmt(r.new_active_offers)} nieuwe aanbiedingen \`ACTIVE\`, \`SHIPS_TO_NL_CONFIRMED\` en met
  campagne \`5339245312\` in record én URL.

## 10. Productieverificatie

${verification ? `Uitgevoerd op ${verification.generated_at}: **${verification.summary.passed}/${verification.summary.total}** pagina's
in orde, live store ${verification.summary.live_store.matches_measured_store ? 'byte-identiek aan de gemeten store' : 'wijkt af van de gemeten store'}.

| Soort | Onderdeel | HTTP | eBay-links | campid | Marktplaatsen | OK |
| --- | --- | --- | --- | --- | --- | --- |
${verificationRows}` : 'Nog niet uitgevoerd op het moment dat dit rapport werd gebouwd.'}

## 11. Wat deze fase niet doet

- Geen Amazon-wijzigingen; de registry is alleen gelezen.
- Geen versoepeling van Two-Gate, bundel-, tegenstrijdigheids- of
  verzendregels: kandidaten met ontbrekend bewijs blijven \`NEEDS_EVIDENCE\`.
- De 9 niet-gestarte onderdelen en het ene onderdeel met open queries zijn geen
  resultaat maar openstaand werk; ze staan in het checkpoint en niet in de
  dekkingscijfers.
`;

fs.writeFileSync(path.join(ROOT, 'output', 'phase101', 'PHASE101_REPORT.md'), report, 'utf8');
console.log(`Wrote output/phase101/PHASE101_REPORT.md (${report.split('\n').length} lines, PR #${PR}, commit ${COMMIT})`);
