#!/usr/bin/env node
/**
 * scripts/build_phase100_report.mjs
 *
 * Renders output/phase100/PHASE100_REPORT.md from the finalized artifacts. Every
 * number comes from PHASE100_EBAY_ACTIVATION.json / PHASE100_BASELINE.json, so the
 * report can never say more than the checkpoints measured.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'output', 'phase100');
const readJson = rel => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));

const data = readJson('output/phase100/PHASE100_EBAY_ACTIVATION.json');
const baseline = readJson('output/phase100/PHASE100_BASELINE.json');
const reconciliation = readJson('output/phase100/PHASE100_PHASE99_RECONCILIATION.json');
const queueDoc = readJson('output/phase100/queue.json');
const verificationPath = path.join(OUT, 'PHASE100_PRODUCTION_VERIFICATION.json');
const verification = fs.existsSync(verificationPath) ? JSON.parse(fs.readFileSync(verificationPath, 'utf8')) : null;
// Filled in by the release step: the PR number and the production commit the
// deploy actually serves (never a local HEAD guess).
const PR_NUMBER = process.env.PHASE100_PR || '{{PR}}';
const PRODUCTION_COMMIT = process.env.PHASE100_COMMIT || '{{COMMIT}}';

const result = data.result;
const queue = data.queue;
const fmt = value => (value == null ? '—' : String(value));
const num = value => Number(value || 0).toLocaleString('nl-NL');

const coverageRows = [
  ['ACTIVE eBay-aanbiedingen', baseline.coverage.ebay_active_offers, data.coverage.after.ebay_active_offers],
  ['Unieke onderdelen met een eBay-link', baseline.coverage.ebay_parts, data.coverage.after.ebay_parts],
  ['eBay.de / eBay.nl', `${baseline.coverage.ebay_marketplaces.EBAY_DE || 0} / ${baseline.coverage.ebay_marketplaces.EBAY_NL || 0}`, `${data.coverage.after.ebay_marketplaces.EBAY_DE || 0} / ${data.coverage.after.ebay_marketplaces.EBAY_NL || 0}`],
  ['Amazon-onderdelen met directe link', baseline.coverage.amazon_parts, data.coverage.after.amazon_parts],
  ['**Unieke onderdelen met een directe kooplink (eBay of Amazon)**', baseline.coverage.combined_parts, data.coverage.after.combined_parts]
];

const resultRows = [
  ['Nieuwe ACTIVE eBay-aanbiedingen', result.new_active_offers],
  ['Nieuwe unieke onderdelen met hun **eerste directe eBay-kooplink**', result.new_parts_with_first_ebay_link],
  ['Nieuwe unieke onderdelen met hun **eerste directe kooplink over alle platformen**', result.new_parts_with_first_buy_link_anywhere],
  ['Waarvan zonder Amazon-link vóór deze batch', result.new_parts_without_amazon_link_before],
  ['Waarvan met alleen een Amazon-link vóór deze batch', result.new_parts_with_amazon_link_before],
  ['Nieuwe onderdelen op een GSC-prioriteitsmodel', result.new_parts_on_gsc_priority_models],
  ['Nieuwe onderdelen dat meerdere GSC-modellen bedient', result.new_parts_serving_multiple_gsc_models],
  ['Afgeronde onderdelen (exacte nummerpass)', result.parts_searched_exact_pass],
  ['Afgeronde onderdelen (aanvullende zoektermen)', result.parts_searched_alternative_pass],
  ['Afgeronde unieke onderdelen (noemer van de opbrengstcijfers)', result.unique_parts_finished],
  ['Onafgeronde onderdelen (openstaande zoekopdrachten)', result.parts_unfinished],
  ['Openstaande zoekopdrachten op die onderdelen', result.open_queries_total],
  ['Onderdelen met een volledig beantwoorde pass en nul listings (exacte pass)', result.parts_with_no_listing],
  ['Onderdelen met listings die de client allemaal uitfilterde (exacte pass)', result.parts_listings_filtered_out],
  ['Onderdelen dat na beide passes nog geen eBay-link heeft', result.parts_without_ebay_link_after_both_passes],
  ['Geplande zoekopdrachten (afgeronde onderdelen)', result.planned_queries],
  ['Succesvol afgeronde zoekopdrachten', result.done_queries],
  ['NEEDS_EVIDENCE-kandidaten', result.needs_evidence_candidates],
  ['REJECTED-kandidaten', result.rejected_candidates],
  ['Onderdelen met aangevuld bewijs via getItem', result.evidence_enriched_parts],
  ['Onderdelen met hergebruikt bewijs', result.evidence_reused_parts],
  ['Dubbel getelde geaccepteerde records', result.duplicate_accepted_records],
  ['Nieuwe onderdelen buiten deze queue', result.parts_outside_this_queue_with_new_offers],
  ['**Eerste kooplinks per 100 afgeronde onderdelen (beide platformen)**', result.first_buy_links_per_100_finished_parts],
  ['Eerste eBay-kooplinks per 100 afgeronde onderdelen', result.first_ebay_links_per_100_finished_parts],
  ['Geldige matches uit de alternatieve zoektermen (nieuwe onderdelen)', result.alternative_pass_new_parts],
  ['Nieuwe aanbiedingen uit de alternatieve zoektermen', result.alternative_pass_new_offers]
];

const acceptedByPart = new Map();
for (const offer of data.accepted_offers) {
  if (!acceptedByPart.has(offer.part_number)) acceptedByPart.set(offer.part_number, []);
  acceptedByPart.get(offer.part_number).push(offer);
}

const perPartRows = [...acceptedByPart.entries()]
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([part, offers]) => {
    const meta = (data.per_part || []).find(entry => entry.part_number === part && !entry.unfinished) || {};
    const models = (meta.gsc_priority_models || meta.models || []).slice(0, 3).join(', ');
    const first = offers[0];
    const itemId = String(first.item_id || '').replace(/^v1\|/, '').replace(/\|.*$/, '');
    return `| ${part} | ${models} | ${itemId} | ${first.marketplace || '—'} | ${first.shipping_status || '—'} | ${first.shipping_cost_nl == null ? '-' : first.shipping_cost_nl} | ${(meta.has_amazon_direct_link ? 'ja' : 'nee')} | ${offers.length} |`;
  });

const gscRows = data.gsc_model_coverage
  .filter(entry => entry.new_parts > 0)
  .sort((a, b) => b.new_parts - a.new_parts || b.clicks - a.clicks)
  .map(entry => `| ${entry.model} | ${entry.parts} | ${entry.parts_covered_before} | ${entry.parts_covered_after} | +${entry.new_parts} | ${entry.remaining_without_any_direct_link} |`);

const checkpointRows = data.batches.checkpoints
  .map(entry => `| \`${entry.batch_id}\` | ${entry.resolved} | ${entry.complete ? 'ja' : 'nee'} | ${entry.rate_limited ? 'ja' : 'nee'} | ${entry.open_query_parts} | ${entry.updated_at || '—'} |`)
  .join('\n');

const needsRows = Object.entries(data.needs_evidence_by_reason)
  .sort((a, b) => b[1] - a[1])
  .map(([reason, count]) => `| \`${reason}\` | ${count} |`)
  .join('\n');
const rejectedRows = Object.entries(data.rejected_by_reason)
  .sort((a, b) => b[1] - a[1])
  .map(([reason, count]) => `| \`${reason}\` | ${count} |`)
  .join('\n');

const PARTITION_LABELS = {
  ACCEPT: 'Eerste eBay-kooplink (ACCEPT)',
  LISTINGS_FILTERED_OUT: 'Listings gevonden, alle door de client uitgefilterd',
  REVIEW: 'Alleen NEEDS_EVIDENCE (titel-only of onbewezen nummer)',
  REJECT: 'Alleen REJECTED (tegenstrijdig nummer)',
  NO_LISTING_FOUND: 'Volledig beantwoord, nul listings'
};
const partitionRows = Object.entries(result.exact_pass_decisions || {})
  .sort((a, b) => b[1] - a[1])
  .map(([decision, count]) => `| ${PARTITION_LABELS[decision] || decision} | ${count} |`)
  .join('\n');

const reconciliationRows = Object.entries(reconciliation.counts.per_status)
  .sort((a, b) => b[1] - a[1])
  .map(([status, count]) => `| ${status} | ${count} |`)
  .join('\n');

const arithmeticOk = Object.values(reconciliation.arithmetic).every(Boolean);

const verificationSection = verification
  ? `Gedeployed commit \`${verification.summary.deployed_version?.commit || '—'}\`
(${verification.summary.deployed_version?.deployed_at || '—'}); steekproef via
\`scripts/verify_phase100_production.mjs\`: **${verification.summary.passed}/${verification.summary.total}**
pagina's tonen het verwachte eBay item-ID met \`campid=5339245312\`.

| Onderdeel | Soort | eBay-links | Campagne | Verwacht item aanwezig |
|---|---|---|---:|---|---|
${verification.rows.map(row => `| ${row.part_number} | ${row.kind} | ${row.ebay_links ?? '—'} | ${row.campid ? 'ja' : 'nee'} | ${row.has_expected_item ? 'ja' : 'nee'} |`).join('\n')}`
  : 'De productiecontrole is nog niet uitgevoerd.';

const unfinishedSection = result.parts_unfinished === 0
  ? `Onafgeronde onderdelen (0): elke geplande zoekopdracht op beide marktplaatsen is
succesvol afgerond. Er zijn dit keer geen onderdelen met een openstaande
zoekopdracht.`
  : `Onafgeronde onderdelen (${result.parts_unfinished}): een marktplaats gaf een fout of
time-out, dus de geplande zoekopdrachten zijn niet allemaal afgerond. Deze staan
als onafgerond in het checkpoint (met de openstaande zoekopdrachten per
marktplaats) en zijn niet als "geen listing" geteld.

| Onderdeel | Batch | Open zoekopdrachten |
|---|---|---:|
${result.unfinished_parts.map(entry => `| ${entry.part_number} | ${entry.batch} | ${entry.open_queries} |`).join('\n')}`;

const report = `# Fase 100 — meer STIHL-onderdelen met een eerste directe eBay-kooplink

Alleen de eBay-kant is gewijzigd. De Amazon-registry en de Amazon-route zijn niet
aangeraakt; Amazon-dekking is uitsluitend gebruikt om te prioriteren en om de
gecombineerde dekking te meten.

## 1. Dekking voor en na (identieke sleutels)

| Metric | Voor | Na |
|---|---:|---:|
${coverageRows.map(([label, before, after]) => `| ${label} | ${before} | ${after} |`).join('\n')}

De nulmeting leest de store zoals die op main staat (commit
\`${baseline.production.commit}\`), niet de werkmap: een lopende batch schrijft
al aanbiedingen weg en die mogen niet als "voor" worden geteld. De eindmeting
leest de live store plus de Amazon-registry opnieuw, met dezelfde sleutels
(\`parts_ebay\`, \`parts_amazon\`, \`parts_combined\`).

## 2. Resultaat van deze batch

| Metric | Resultaat |
|---|---:|
${resultRows.map(([label, value]) => `| ${label} | ${typeof value === 'number' ? num(value) : fmt(value)} |`).join('\n')}

Marktplaatsverdeling van de nieuwe aanbiedingen:
${Object.entries(data.accepted_marketplaces).map(([marketplace, count]) => `**${marketplace} ${count}**`).join(', ')}.
${data.shipping_evidence.offers_with_nl_shipping} van ${result.new_active_offers} aanbiedingen
hebben \`ships_to_nl: true\`; statusverdeling:
${Object.entries(data.shipping_evidence.statuses).map(([status, count]) => `\`${status}\` ${count}`).join(', ')}.

### Aansluiting van de batchomvang

De exacte pass dekt precies de queue; de uitkomsten per onderdeel tellen op tot
de batchomvang. De aanvullende pass telt daarom apart en overlapt geen enkel
onderdeel met de exacte pass.

| Uitkomst exacte pass | Onderdelen |
|---|---:|
${partitionRows}
| **Totaal** | **${result.batch_partition.exact_pass_decision_sum}** |

Assertie: ${result.batch_partition.exact_pass_decision_sum} =
${result.batch_partition.queue_parts} queueonderdelen +
${result.batch_partition.parts_unfinished} onafgerond
(**${result.batch_partition.sums_to_batch_size ? 'true' : 'false'}**).
Aanvullende pass: ${result.parts_searched_alternative_pass} onderdelen,
${Object.entries(result.alternative_pass_decisions).map(([decision, count]) => `${decision} ${count}`).join(', ')}.

## 3. Queue en prioritering

- Queue: ${queue.size} onderdelen in batches van 40
  (${queue.batch_ids.map(id => `\`${id}\``).join(', ')}), direct na \`queue_39\` van fase 99.
- Alle ${queue.size} queueonderdelen hadden
  **geen directe kooplink op eBay én Amazon**; alle
  ${queue.all_on_gsc_priority_models} staan op een GSC-prioriteitsmodel
  (${queue.distinct_gsc_models} modellen), waarvan
  ${queue.parts_serving_multiple_gsc_models} onderdelen meerdere modellen bedienen.
- Uitgesloten: ${baseline.researched_before_phase100.unique_parts} onderdelen die fase 96–99 al volledig onderzochten.
  De verworpen 429-run van fase 99 (\`output/phase99/invalid_quota\`) zit niet in
  die uitsluiting en ook niet in de meting.
- Resterend na deze queue: ${num(queueDoc.summary.remaining_after_queue.candidates)} kandidaten,
  waarvan ${num(queueDoc.summary.remaining_after_queue.without_any_direct_buy_link)} zonder enige kooplink.

## 4. Aansluiting van de fase 99-tellingen

De fase 99-checkpoints zijn per onderdeel gereconstrueerd voordat deze batch werd
gebouwd, zodat elk eerder resultaat één duidelijke betekenis heeft:

| Uitkomst in fase 99 | Onderdelen |
|---|---:|
${reconciliationRows}

Aansluiting: ${reconciliation.counts.queue_parts} queueonderdelen =
${reconciliation.counts.parts_with_active_ebay_offer} met en
${reconciliation.counts.parts_without_ebay_link} zonder eBay-link. Die laatste
splitsen in ${reconciliation.counts.without_link_no_exact_listing} onderdelen zonder enige listing
en ${reconciliation.counts.without_link_with_listings} onderdelen met listings zonder ACCEPT; de
alternatieve pass van fase 99 liep over ${reconciliation.counts.alternative_pass_executed} onderdelen en
leverde ${reconciliation.counts.alternative_pass_matches} extra matches. Alle asserties:
**${arithmeticOk ? 'true' : 'false'}**.

## 5. Extra dekking per GSC-prioriteitsmodel

| Model | Onderdelen | Gedekt vóór | Gedekt ná | Nieuw | Nog zonder link |
|---|---:|---:|---:|---:|---:|
${gscRows.join('\n')}

## 6. Onafgeronde zoekopdrachten versus "geen listing"

Elke geplande zoekopdracht wordt per onderdeel en per marktplaats als \`DONE\` of
\`OPEN\` in het checkpoint vastgelegd. Een onderdeel is pas afgerond als alle
geplande zoekopdrachten op beide marktplaatsen zijn afgerond; alleen dan kan
\`NO_LISTING_FOUND\` worden vastgelegd. Een 429, time-out of andere API-fout laat
precies de mislukte zoekopdracht open, bewaart de al gevonden kandidaten en
publiceert de bewezen aanbiedingen. Bij een hervatting worden alleen de \`OPEN\`
zoekopdrachten opnieuw gedaan.

${unfinishedSection}

Regressietest: \`tests/phase100_ebay_partial_failure.test.js\` (eBay.nl volledig
beantwoord en leeg, eBay.de HTTP 429 op de tweede query). Het onderdeel blijft
onafgerond, wordt niet als \`NO_LISTING_FOUND\` opgeslagen en na hervatten worden
alleen de twee openstaande eBay.de-zoekopdrachten opnieuw gedaan — eBay.nl geen
enkele keer.

## 7. Per nieuw onderdeel (eerste bewezen aanbieding)

| Onderdeel | Modellen (eerste) | eBay item-ID | Marktplaats | Verzending NL | Verzendkosten | Amazon-link vóór | Aanbiedingen |
|---|---|---|---|---|---:|---|---:|
${perPartRows.join('\n')}

De volledige lijst met alle ${result.new_active_offers} aanbiedingen staat in
\`output/phase100/PHASE100_EBAY_ACTIVATION.json\` onder \`accepted_offers\`.

## 8. Resterende blokkades

NEEDS_EVIDENCE (${result.needs_evidence_candidates} kandidaten op
${result.parts_with_needs_evidence} onderdelen):

| Eerste ontbrekende bewijsstuk | Kandidaten |
|---|---:|
${needsRows}

REJECTED (${result.rejected_candidates} kandidaten op
${result.parts_with_rejected_candidates} onderdelen):

| Reden | Kandidaten |
|---|---:|
${rejectedRows}

## 9. Batchbereik en checkpoint

| Batch | Verwerkt | Compleet | 429-stop | Open zoekopdrachten | Laatste checkpoint |
|---|---:|---|---|---:|---|
${checkpointRows}

De alternatieve zoektermen (model + onderdeeltype, elk met het exacte
onderdeelnummer erin) zijn in een tweede pass gedraaid over de
${result.parts_searched_alternative_pass} onderdelen die de exacte nummerpass zonder ACCEPT afrondden
maar wel listings opleverden. Die pass leverde
${result.alternative_pass_new_parts} extra onderdelen en
${result.alternative_pass_new_offers} extra aanbiedingen op.

## 10. Publicatie en verificatie

- PR: #${PR_NUMBER}
- Geverifieerde productiecommit: \`{{COMMIT}}\`
- Store geschreven via de bestaande \`EbayStoreBootstrap\` + \`saveEbayOfferStore\`;
  bestaande ACTIVE-aanbiedingen zijn niet verwijderd of gewijzigd.
- Campagne: archief en \`EBAY_EPN_CAMPAIGN_ID\` geven beide
  \`${(data.campaign.store_campaign_ids || []).join(', ')}\`; ${data.campaign.new_offers_with_campid_in_url} van
  ${result.new_active_offers} nieuwe aanbiedingen dragen die campagne in de affiliate-URL.
  Technische campagnevalidatie is daarmee aangetoond; een registratie in het
  EPN-dashboard is niet bevestigd (geen inloggegevens beschikbaar).

### Productiecontrole na de deploy

${verificationSection}

## 11. Artefacten

| Bestand | Inhoud |
|---|---|
| \`output/phase100/PHASE100_BASELINE.json\` | nulmeting met de deelverzamelingen per platform |
| \`output/phase100/PHASE100_PHASE99_RECONCILIATION.json\` | per onderdeel wat de fase 99-uitkomst betekent, met asserties |
| \`output/phase100/queue.json\` | de volgende ${queue.size} prioriteitsonderdelen |
| \`output/phase100/batches/queue_XX.json\` | batches van 40 onderdelen |
| \`output/phase100/batches/queue_XX_progress.json\` | hervatbaar checkpoint inclusief de zoekledger per onderdeel en marktplaats |
| \`output/phase100/batches/retry_XX.json\` | onderdelen voor de alternatieve zoekpass |
| \`output/phase100/PHASE100_EBAY_ACTIVATION.json\` | alle nieuwe aanbiedingen, blokkades en modeldekking |
`;

fs.writeFileSync(
  path.join(OUT, 'PHASE100_REPORT.md'),
  report.replace(/\{\{COMMIT\}\}/g, PRODUCTION_COMMIT),
  'utf8'
);
console.log(`wrote output/phase100/PHASE100_REPORT.md (${report.split('\n').length} lines)`);
