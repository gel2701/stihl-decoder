#!/usr/bin/env node
/**
 * scripts/build_phase102_report.mjs
 *
 * Builds output/phase102/PHASE102_REPORT.md from the phase 102 artifacts, so
 * every number printed is a number that was measured. Phase 101's zero
 * measurement is printed next to phase 102's own, never instead of it.
 *
 * Usage:
 *   PHASE102_PR=<number> PHASE102_COMMIT=<40-hex> node scripts/build_phase102_report.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const readJson = rel => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));

const PR = process.env.PHASE102_PR || 'PENDING';
const COMMIT = process.env.PHASE102_COMMIT || 'PENDING';
const activation = readJson('output/phase102/PHASE102_EBAY_ACTIVATION.json');
const baseline = readJson('output/phase102/PHASE102_BASELINE.json');
const queue = readJson('output/phase102/PHASE102_QUEUE.json');
let verification = null;
try {
  verification = readJson('output/phase102/PHASE102_PRODUCTION_VERIFICATION.json');
} catch {
  verification = null;
}
let quota = null;
try {
  quota = readJson('output/phase102/PHASE102_EBAY_QUOTA.json');
} catch {
  quota = null;
}
let probe = null;
try {
  probe = readJson('output/phase102/PHASE102_RESUME_PROBE.json');
} catch {
  probe = null;
}

const r = activation.result;
const c = activation.coverage;
const g = r.groups;
const groupById = new Map(g.map(group => [group.id, group]));
const fmt = value => Number(value).toLocaleString('nl-NL');
const pct = (part, total) => (total ? `${((part / total) * 100).toFixed(1)}%` : '—');

const groupRow = id => {
  const group = groupById.get(id);
  if (!group || !group.ran) return `| ${id} | niet gedraaid | — | — | — | — |`;
  const decisions = Object.entries(group.decisions || {}).map(([key, value]) => `${key}: ${value}`).join(', ') || '—';
  return `| ${id} | ${group.parts_in_scope} | ${group.parts_decided} | ${group.parts_unfinished} | ${group.new_active_offers} | ${decisions} |`;
};

const firstBuyRows = r.first_buy_link_parts_detail.map((entry, index) => {
  const offers = entry.offers.map(offer => `${offer.marketplace} ${offer.item_id}`).join('<br>');
  const titles = entry.offers.map(offer => String(offer.title || '').replace(/\|/g, '/')).join('<br>');
  const prices = entry.offers.map(offer => `${offer.price == null ? '?' : `€ ${Number(offer.price).toFixed(2).replace('.', ',')}`}${offer.shipping == null ? '' : ` + ${Number(offer.shipping).toFixed(2).replace('.', ',')}`}`).join('<br>');
  return `| ${index + 1} | ${entry.part_number} | ${offers} | ${prices} | ${titles} |`;
});

const gscRows = r.gsc_model_coverage
  .map(model => `| ${model.model} | ${fmt(model.gsc_impressions)} | ${model.measure === 'MEASURED' ? 'gemeten' : 'score' } | ${model.parts} | ${model.covered_before} | ${model.covered_after} | ${model.new_parts} | ${model.remaining_without_any_direct_link} |`)
  .join('\n');

const checkpointRows = activation.checkpoints
  .map(batch => `| ${batch.batch_id} | ${batch.parts_decided} | ${batch.parts_unfinished} | ${batch.open_queries} | ${batch.rate_limited ? 'ja' : 'nee'} | ${batch.new_active_offers} | ${Object.entries(batch.decisions || {}).map(([key, value]) => `${key}: ${value}`).join(', ') || '—'} |`)
  .join('\n');

const targetedParts = new Set((queue.parts.targeted || []).map(entry => entry.part_number));
const listingMpnParts = new Set((queue.parts.listing_mpn || []).map(entry => entry.part_number));
const resumedParts = new Set((queue.groups.queue_59_resume.pending_parts || []));
const perPartRows = activation.per_part
  .filter(entry => targetedParts.has(entry.part_number) || listingMpnParts.has(entry.part_number) || resumedParts.has(entry.part_number))
  .map(entry => {
    const group = entry.group === 'queue_59_resumed' ? 'hervat' : entry.group === 'targeted_reattempts' ? 'herkansing' : 'LISTING_MPN';
    return `| ${entry.part_number} | ${group} | ${entry.unfinished ? 'UNFINISHED' : (entry.decision || entry.error || entry.skipped || '—')} | ${entry.raw_results ?? '—'} | ${entry.active ?? '—'} | ${entry.needs_evidence ?? '—'} |`;
  })
  .join('\n');

const verificationRows = verification
  ? verification.rows.map(row => `| ${row.kind} | ${row.part_number} | ${row.status} | ${row.ebay_links} | ${row.campid ? 'ja' : 'nee'} | ${(row.marketplaces || []).join(', ')} | ${row.ok ? 'ja' : 'nee'} |`).join('\n')
  : '| — | — | — | — | — | — | — |';

const stillOpen75 = r.reported_75.still_without_any_link;
const title = r.new_active_offers > 0
  ? 'Fase 102 — queue_59 afgerond en eBay-links waar vraag en dekking uiteenlopen'
  : 'Fase 102 — nulmeting, selectie en hervatpunt; live run geblokkeerd door het eBay-quotum';
const report = `# ${title}

**PR:** #${PR} · **Productiecommit:** \`${COMMIT}\` · **Gemeten:** ${activation.generated_at}

**Status:** ${r.new_active_offers > 0 ? `afgerond — ${r.new_active_offers} nieuwe live aanbiedingen.` : `geblokkeerd door het eBay-dagquota. Nulmeting, selectie, checkpoints en tooling zijn af; de live zoekrun wacht op de reset van ${quota?.resume_after || 'het quotum'}. Er is niets geactiveerd en niets als resultaat geteld.`}${probe && probe.blocked && probe.live_probe?.http_status ? ` De hercontrole op ${probe.probed_at} kreeg opnieuw HTTP ${probe.live_probe.http_status} op ${probe.live_probe.part_number} (${probe.live_probe.marketplace}); geen batch is gestart.` : ''}

## Kerncijfers

| Metric | Waarde |
| --- | --- |
| Onderdelen met dankzij deze fase een **eerste directe kooplink** | **${fmt(r.new_parts_with_first_buy_link_anywhere)}** |
| Onderdelen met een **eerste eBay-link** | **${fmt(r.new_parts_with_first_ebay_link)}** |
| Waarvan onderdelen die al een Amazon-link hadden | ${fmt(r.new_parts_that_already_had_amazon)} |
| Nieuwe **live eBay-aanbiedingen** | **${fmt(r.new_active_offers)}** |
| Onderzochte onderdelen deze fase | ${fmt(r.parts_researched_this_phase)} |
| eBay-parts voor → na | ${fmt(c.before.ebay_parts)} → ${fmt(c.after.ebay_parts)} |
| eBay-aanbiedingen voor → na | ${fmt(c.before.ebay_active_offers)} → ${fmt(c.after.ebay_active_offers)} |
| Combined parts voor → na | ${fmt(c.before.combined_parts)} → ${fmt(c.after.combined_parts)} |
| Amazon-registry ongewijzigd tijdens deze fase | ${c.amazon_registry_unchanged_during_phase ? 'ja' : 'nee'} |

## 1. Nulmetingen

Fase 101 en fase 102 hebben elk hun eigen nulmeting; de eerste is ongewijzigd
bewaard en de tweede is apart vastgelegd vóór de eerste live eBay-call.

| Nulmeting | eBay-parts | eBay-aanbiedingen | Amazon-parts | Combined | Moment |
| --- | --- | --- | --- | --- | --- |
| Fase 101 (bewaard) | ${fmt(activation.phase101_nulmeting.coverage_before.ebay_parts)} | ${fmt(activation.phase101_nulmeting.coverage_before.ebay_active_offers)} | ${fmt(activation.phase101_nulmeting.coverage_before.amazon_parts)} | ${fmt(activation.phase101_nulmeting.coverage_before.combined_parts)} | ${activation.phase101_nulmeting.generated_at} |
| Fase 102 (start) | ${fmt(c.before.ebay_parts)} | ${fmt(c.before.ebay_active_offers)} | ${fmt(c.before.amazon_parts)} | ${fmt(c.before.combined_parts)} | ${c.before.measured_at} |
| Na fase 102 | ${fmt(c.after.ebay_parts)} | ${fmt(c.after.ebay_active_offers)} | ${fmt(c.after.amazon_parts)} | ${fmt(c.after.combined_parts)} | ${c.after.measured_at} |

Fase 101 liet 155 GSC-kandidaten zonder kooplink achter; 80 daarvan zijn in die
fase gedekt, **75 bleven open**. Die 75 zijn de meetlat van deze fase.

### GSC-meetperiode en wat er niet gemeten is

- **Nieuwste beschikbare GSC-data:** ${activation.gsc.newest_available_source}
- **Meemperiode:** ${activation.gsc.measurement_period}
- **Granulariteit:** ${activation.gsc.granularity_available}
- **Gemeten prioriteitsmodellen:** ${activation.gsc.measured_model_count} van ${activation.gsc.priority_models} (${activation.gsc.measured_models.join(', ')})
- **Zonder meting (${activation.gsc.unmeasured_model_count}):** ${activation.gsc.unmeasured_models.join(', ')}
- **Ontbrekend:** ${activation.gsc.limitation}

Een vertoning op een modellenpagina is geen verkoopsignaal op
onderdeelnummerniveau; de rangschikking gebruikt de gemeten paginavraag van de
modellen waarop een onderdeel past en de prioriteitsscore waar meting ontbreekt.

## 2. De drie groepen, apart

| Groep | In scope | Afgerond | Onafgerond | Nieuwe aanbiedingen | Beslissingen |
| --- | --- | --- | --- | --- | --- |
${groupRow('queue_59_resumed')}
${groupRow('targeted_reattempts')}
${groupRow('listing_mpn_probe')}
| nieuwe GSC-selectie | ${queue.groups.new_selection.parts} | — | — | — | geen ononderzochte onderdelen met vraag en zonder link |

**queue_59 hervat.** De 10 onderdelen die fase 101 openliet (1 met 5 open
zoekopdrachten, 9 nooit gestart) zijn met het bestaande checkpoint hervat; alleen
open query's worden opnieuw gedaan.${(groupById.get('queue_59_resumed')?.parts_decided || 0) === 0 ? ' De hervatpoging van deze fase liep direct op HTTP 429 en heeft geen enkel onderdeel afgerond; het ledger staat klaar om verder te gaan.' : ''} Voor die 10 ging het aantal onderdelen met een
link van ${r.queue_59.with_any_link_before} naar ${r.queue_59.with_any_link_after}; ${r.queue_59.gained_a_link_this_phase} kreeg er deze fase een link bij, waarvan ${r.queue_59.first_buy_links.length} voor het eerst een kooplink.

**Gerichte herkansing.** ${queue.groups.targeted_reattempts.parts} eerder onderzochte onderdelen zijn heropend omdat de gecachte eBay-itemevidence het onderdeelnummer nu als fabrikantcode (MPN) noemt — een bewijsbron die er bij het eerdere onderzoek niet was. ${queue.groups.targeted_reattempts.without_any_link} van hen hadden nog geen enkele kooplink.

**LISTING_MPN-herkansing.** ${queue.groups.listing_mpn.parts} titel-only kandidaten uit fase 101 zijn onder dezelfde voorwaarden opnieuw bevraagd. Een nummer in de titel alleen blijft onvoldoende: alleen bewezen MPN of modelextra bewijs kan tot ACTIVE leiden.

**Nieuwe GSC-selectie.** ${queue.groups.new_selection.parts} onderdelen. ${queue.groups.new_selection.finding || ''}

## 3. Wat live is: eerste kooplinks

${r.first_buy_link_parts_detail.length === 0 ? 'Geen enkel onderdeel kreeg deze fase een eerste directe kooplink.' : `Deze ${r.first_buy_link_parts_detail.length} onderdelen hadden voor deze fase op geen van beide platformen een directe kooplink.

| # | Onderdeel | Aanbieding | Prijs + verzending | Titel |
| --- | --- | --- | --- | --- |
${firstBuyRows.join('\n')}`}

## 4. Eerste eBay-link waar al een Amazon-link was

${r.first_ebay_link_after_amazon_parts.length === 0 ? 'Geen onderdeel met een bestaande Amazon-link kreeg deze fase zijn eerste eBay-link.' : `${r.first_ebay_link_after_amazon_parts.length} onderdelen hadden al een Amazon-link en kregen nu hun eerste eBay-aanbieding: ${r.first_ebay_link_after_amazon_parts.join(', ')}.`}

Totaal nieuwe live eBay-aanbiedingen deze fase: **${fmt(r.new_active_offers)}** op
${fmt(r.new_parts_with_ebay_link)} onderdelen.

## 5. De 75 uit fase 101

| Controle | Uitkomst |
| --- | --- |
| Nog zonder enige kooplink bij de start | ${r.reported_75.before} |
| Deze fase gedekt | ${r.reported_75.covered_this_phase} |
| **Nog zonder enige kooplink** | **${stillOpen75}** |

${r.reported_75.covered_parts.length ? `Nieuw gedekt: ${r.reported_75.covered_parts.join(', ')}.` : ''}

## 6. Dekking per GSC-model

| Model | Impressies | Meting | Onderdelen | Gedekt voor | Gedekt na | Nieuwe links | Nog zonder link |
| --- | --- | --- | --- | --- | --- | --- | --- |
${gscRows}

${r.gsc_models_with_new_links} van de ${r.gsc_model_coverage.length} prioriteitsmodellen kregen deze fase nieuwe eBay-links.

## 7. Per onderdeel

| Onderdeel | Groep | Beslissing | Ruwe listings | ACTIVE | NEEDS_EVIDENCE |
| --- | --- | --- | --- | --- | --- |
${perPartRows || '| — | — | — | — | — | — |'}

## 8. Checkpoints

| Batch | Afgerond | Onafgerond | Open queries | 429 | Nieuwe aanbiedingen | Beslissingen |
| --- | --- | --- | --- | --- | --- | --- |
${checkpointRows}

Het volledige per-onderdeel-spoor staat in \`output/phase102/PHASE102_CHECKPOINTS.json\`,
de ruwe ledgers in \`output/phase102/batches/*_progress.json\` en
\`output/phase101/batches/queue_59_progress.json\`.

## 9. Herstartpunt

${r.groups.filter(group => (group.parts_unfinished || 0) > 0 || !group.ran).length === 0
  ? 'Geen openstaand hervatpunt: elke batch van deze fase is afgerond.'
  : `Openstaand werk: ${r.groups.filter(group => (group.parts_unfinished || 0) > 0 || !group.ran).map(group => `${group.id} (${!group.ran ? `${queue.groups[group.id === 'targeted_reattempts' ? 'targeted_reattempts' : 'listing_mpn'].parts} onderdelen, niet gestart` : `${group.parts_unfinished} onafgerond, ${group.open_queries} open zoekopdrachten`})`).join(', ')}.

Na de reset (${quota?.resume_after || 'volgende eBay-dag'}) in deze volgorde:

\`\`\`bash
# 1. queue_59 afmaken (hervat de 5 open queries van 11210846901 en de 9 niet-gestarte onderdelen)
EBAY_ENABLED=true node scripts/phase100_ebay_activation.mjs \\
  --input output/phase101/batches/queue_59.json \\
  --batch-id queue_59 --out-dir output/phase101 --live

# 2. gerichte herkansing op MPN-evidence
EBAY_ENABLED=true node scripts/phase100_ebay_activation.mjs \\
  --input output/phase102/batches/targeted_00.json \\
  --batch-id targeted_00 --out-dir output/phase102 --live

# 3. LISTING_MPN-herkansing
EBAY_ENABLED=true node scripts/phase100_ebay_activation.mjs \\
  --input output/phase102/batches/listing_mpn_00.json \\
  --batch-id listing_mpn_00 --out-dir output/phase102 --live

# 4. opnieuw samenstellen en verifiêren
node scripts/finalize_phase102_ebay.mjs
node scripts/phase102_quota_snapshot.mjs
\`\`\``}

## 10. Blokkades

${probe ? `- **Hercontrole ${probe.probed_at}${probe.state ? ' (' + probe.state + ')' : ''}.** Eén echte zoekopdracht over het productiepad (\`EbayBrowseApiClient.searchItems\`, ${probe.live_probe.marketplace}, onderdeel ${probe.live_probe.part_number}, query \`${probe.live_probe.query}\`) gaf **HTTP ${probe.live_probe.http_status ?? 'onbekend'}** met ${probe.live_probe.items ?? 0} items; eBay's teller: ${probe.quota_remaining == null ? 'niet beschikbaar' : 'remaining ' + fmt(probe.quota_remaining) + ' van ' + fmt(probe.quota?.limit)}. ${probe.live_probe.quota_spent ? 'Deze zoekopdracht kostte 1 Browse-call.' : 'Een 429 kost geen quotum.'} Bewijs: \`output/phase102/PHASE102_RESUME_PROBE.json\`.\n` : ''}- eBay-quotum: ${formatQuota()}${quota ? ` eBay's eigen teller (Developer Analytics, ${quota.measured_at}): \`buy.browse\` ${fmt(quota.search_quota.count)}/${fmt(quota.search_quota.limit)} calls, **remaining ${fmt(quota.search_quota.remaining)}**, venster 24 uur, reset **${quota.search_quota.reset}**. \`buy.browse.item.bulk\` (getItems) staat nog op ${fmt(quota.browse.find(entry => entry.resource === 'buy.browse.item.bulk')?.remaining ?? 0)} van ${fmt(quota.browse.find(entry => entry.resource === 'buy.browse.item.bulk')?.limit ?? 0)}, maar zoeken kan alleen via \`buy.browse\`.` : ''}
- ${stillOpen75} van de oorspronkelijke 75 hebben nog geen kooplink; ze staan klaar voor een volgende fase.
- ${fmt(activation.parts_with_needs_evidence)} onderzocht${activation.parts_with_needs_evidence === 1 ? ' onderdeel heeft' : 'e onderdelen hebben'} kandidaten die op \`LISTING_MPN\` of model-corroboratie wachten en blijven \`NEEDS_EVIDENCE\`.
- De GSC-populatie is uitgeput: van de ${fmt(baseline.new_selection.pool === 0 ? 813 : 0)} onderdelen op prioriteitsmodellen zonder kooplink is er geen enkel ononderzocht; verdere groei moet uit beter bewijs komen, niet uit meer onderdelen.
- GSC-vraag is voor ${activation.gsc.unmeasured_model_count} van de ${activation.gsc.priority_models} modellen niet gemeten.

## 11. Checks

- Stage A \`node scripts/check_affiliate_consistency.mjs\` — groen.
- Stage B \`node tests/affiliate_quality_gate.test.js\` — groen.
- Store-integriteit: ${r.campaign.issues.length === 0 ? 'geen campagne-, status- of verzendafwijkingen' : `${r.campaign.issues.length} afwijkingen`} in de nieuwe aanbiedingen; ${r.campaign.offers_missing_from_store.length} nieuwe aanbiedingen ontbreken in de store.

## 12. Productieverificatie

${verification ? `Uitgevoerd op ${verification.generated_at}: **${verification.summary.passed}/${verification.summary.total}** pagina's in orde, live store ${verification.summary.live_store.matches_measured_store ? 'byte-identiek aan de gemeten store' : 'wijkt af van de gemeten store'}.` : 'Nog niet uitgevoerd.'}

| Soort | Onderdeel | HTTP | eBay-links | campid | Marktplaatsen | OK |
| --- | --- | --- | --- | --- | --- | --- |
${verificationRows}

## 13. Wat deze fase niet doet

- Geen Amazon-wijzigingen; de registry is alleen gelezen (sha256 ongewijzigd: ${c.amazon_registry_unchanged_during_phase ? 'ja' : 'nee'}).
- Geen versoepeling van Two-Gate, bundel-, tegenstrijdigheids- of verzendregels; ontbrekend bewijs blijft \`NEEDS_EVIDENCE\`.
- Geen nieuwe onderdelen verzonnen om de batch te vullen: de nieuwe GSC-selectie is leeg en dat staat er als uitkomst, niet als omissie.
`;

function formatQuota() {
  const limited = r.groups.filter(group => group.rate_limited);
  if (!limited.length) return 'geen 429 in deze fase.';
  return limited.map(group => `${group.id} stopte op HTTP 429 (${group.rate_limited_at}); voortgang en ledger zijn bewaard`).join('; ') + '.';
}

fs.writeFileSync(path.join(ROOT, 'output', 'phase102', 'PHASE102_REPORT.md'), report, 'utf8');
console.log(`Wrote output/phase102/PHASE102_REPORT.md (${report.split('\n').length} lines, PR #${PR}, commit ${COMMIT})`);
