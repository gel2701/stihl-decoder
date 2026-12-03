/**
 * src/analytics/ActivationPriority.js
 * Phase 105 — activation-first prioritering
 *
 * Berekent waar een ontbrekende eerste koopmogelijkheid het meeste oplevert,
 * op basis van (a) het gemeten aantal onderdelen zonder koopoptie per model en
 * (b) de gemeten GSC-zoekvraag per model. Extra aanbiedingen voor al goed
 * gedekte onderdelen krijgen geen voorrang.
 *
 * Dit activeert niets en versoepelt niets: het is een werkvoorraad. Zonder
 * marketplace-toegang blijft de activatiestatus expliciet `NOT_EXECUTED`.
 */

export const PHASE105_START_ORDER = Object.freeze([
  'MS 201', 'BG 86', 'BR 600', 'MS 200', 'MS 261',
  'MS 170', 'MS 210', 'MS 440', 'BR 800', 'FS 90'
]);

function demandLookup(demand) {
  const map = new Map();
  const coverage = Array.isArray(demand?.priority_model_coverage) ? demand.priority_model_coverage : [];
  for (const entry of coverage) {
    if (!entry || !entry.model) continue;
    map.set(entry.model, {
      impressions: Number.isFinite(entry.impressions) ? entry.impressions : null,
      queries: Number.isFinite(entry.query_count) ? entry.query_count : null
    });
  }
  const top = Array.isArray(demand?.top_models_by_impressions) ? demand.top_models_by_impressions : [];
  for (const entry of top) {
    const model = entry?.model_family || entry?.model;
    if (!model || map.has(model)) continue;
    map.set(model, {
      impressions: Number.isFinite(entry.impressions) ? entry.impressions : null,
      queries: Number.isFinite(entry.queries) ? entry.queries : null
    });
  }
  return map;
}

/**
 * @param {object} input
 * @param {Array<object>} input.models  dekking per model (zoals Phase 104C meet)
 * @param {object} input.demand         GSC-zoekvraag per model (Phase 104B/C baseline)
 * @param {number} [input.queueLimit]
 */
export function rankActivationPriorities({ models = [], demand = null, queueLimit = 50 } = {}) {
  const demandMap = demandLookup(demand);
  const ranking = (Array.isArray(models) ? models : [])
    .filter((entry) => entry && entry.model && Number.isFinite(entry.parts_without_buy_option))
    .map((entry) => {
      const demandEntry = demandMap.get(entry.model) || null;
      const missing = entry.parts_without_buy_option;
      const measured = Boolean(demandEntry && Number.isFinite(demandEntry.impressions));
      return {
        model: entry.model,
        parts_total: Number.isFinite(entry.parts_total) ? entry.parts_total : null,
        parts_without_buy_option: missing,
        coverage_percent: Number.isFinite(entry.coverage_percent) ? entry.coverage_percent : null,
        demand_impressions: measured ? demandEntry.impressions : null,
        demand_queries: measured && Number.isFinite(demandEntry.queries) ? demandEntry.queries : null,
        demand_status: measured ? 'MEASURED' : 'NOT_MEASURED',
        opportunity_score: measured ? Math.round(missing * demandEntry.impressions) : null,
        in_requested_start_order: PHASE105_START_ORDER.includes(entry.model),
        work_queue_sample: Array.isArray(entry.work_queue_sample) ? entry.work_queue_sample : []
      };
    })
    .sort((a, b) => {
      if (a.opportunity_score === null && b.opportunity_score !== null) return 1;
      if (b.opportunity_score === null && a.opportunity_score !== null) return -1;
      if (a.opportunity_score !== b.opportunity_score) return b.opportunity_score - a.opportunity_score;
      if (a.parts_without_buy_option !== b.parts_without_buy_option) return b.parts_without_buy_option - a.parts_without_buy_option;
      return String(a.model).localeCompare(String(b.model));
    })
    .map((entry, index) => ({ rank: index + 1, ...entry, work_queue_sample: undefined }));

  const partQueue = [];
  const seen = new Set();
  for (const model of ranking) {
    const sample = (Array.isArray(models) ? models : []).find((entry) => entry && entry.model === model.model);
    for (const partNumber of Array.isArray(sample?.work_queue_sample) ? sample.work_queue_sample : []) {
      const key = String(partNumber || '').replace(/[^0-9]/g, '');
      if (!key || seen.has(key)) continue;
      seen.add(key);
      partQueue.push({
        part_number: key,
        model: model.model,
        model_rank: model.rank,
        status: 'MISSING_FIRST_BUY_OPTION'
      });
      if (partQueue.length >= queueLimit) break;
    }
    if (partQueue.length >= queueLimit) break;
  }

  return {
    phase: '105',
    generated_at: new Date().toISOString(),
    policy: {
      activation_first: 'Ontbrekende eerste koopmogelijkheden gaan voor extra aanbiedingen op al gedekte onderdelen.',
      gates_unchanged: true,
      gates: 'Two-Gate, per-marketplace caps, verzendbewijs voor DE, kill-switches en bewijsnormen blijven ongewijzigd.',
      measurement_only: true
    },
    requested_start_order: [...PHASE105_START_ORDER],
    measured_ranking: ranking,
    part_work_queue: partQueue,
    activation: {
      status: 'NOT_EXECUTED',
      reason: 'NO_MARKETPLACE_ACCESS',
      new_active_offers: 0,
      evidence_records_added: 0,
      note: 'Zonder geautoriseerde marketplace-toegang is er niets geactiveerd; deze werkvoorraad is geen activatie.'
    },
    notes: [
      'De rangorde gebruikt gemeten dekking en gemeten GSC-zoekvraag; een model zonder gemeten vraag scoort niet mee.',
      'Een hoge score is een werkhypothese voor prioritering, geen bewijs van omzet.'
    ]
  };
}
