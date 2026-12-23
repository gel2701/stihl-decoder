/**
 * src/passport/PassportMaintenanceIntelligence.js
 *
 * Wave 9D/9E — Intelligent Onderhoudsplan & Onderdelenintegratie (NL + DE)
 *
 * Browser-safe & Node-compatible pure module.
 * Strict evidence discipline:
 *  - Official STIHL documented intervals (`repairIntelligence.maintenance_intervals`)
 *    stay strictly separated in `official_intervals` (`OFFICIAL_STIHL_DOCUMENTED`).
 *  - General drive/category guidance (`PETROL_2STROKE`, `PETROL_4MIX`, `BATTERY_ELECTRIC`,
 *    `CORDED_ELECTRIC`) lives exclusively in `general_guidance` (`GENERAL_GUIDANCE`).
 *  - Never invents official factory intervals or operating-hour thresholds when undocumented.
 *  - Links matching Service Kits & proven catalog parts/offers directly per task.
 */

function isGermanLocale(locale) {
  return String(locale || '').toLowerCase().startsWith('de');
}

const KNOWN_INTERVAL_TRANSLATIONS_DE = Object.freeze([
  ['Voor elke start / dagelijks', 'Vor jedem Start / täglich'],
  ['Bij elke tankbeurt', 'Bei jedem Tanken'],
  ['Elke 100 bedrijfsuren', 'Alle 100 Betriebsstunden'],
  ['Na de eerste 139 bedrijfsuren (4-MIX)', 'Nach den ersten 139 Betriebsstunden (4-MIX)'],
  ['Jaarlijks / bij dealeronderhoud', 'Jährlich / beim Fachhändler-Service'],
  ['Visuele controle (lekkages, kettingrem / bedieningshendel, snijgarnituur) en stationair toerental controleren', 'Sichtprüfung (Leckagen, Kettenbremse / Bedienelemente, Schneidgarnitur) und Leerlaufdrehzahl prüfen'],
  ['Luchtfilter controleren; bij vermogensverlies reinigen of vervangen', 'Luftfilter prüfen; bei Leistungsverlust reinigen oder ersetzen'],
  ['Bougie vervangen (elektrodenafstand controleren) en cilinderkoelribben reinigen', 'Zündkerze ersetzen (Elektrodenabstand prüfen) und Zylinderkühlrippen reinigen'],
  ['Aanzuigkop in brandstoftank (brandstoffilter) en opzuigslang laten controleren of vervangen', 'Kraftstoffsaugkopf im Tank (Kraftstofffilter) und Kraftstoffschlauch prüfen bzw. ersetzen'],
  ['Klepspeling controleren en indien nodig afstellen', 'Ventilspiel prüfen und bei Bedarf einstellen']
]);

function translateDocumentedText(text, isGerman) {
  const s = String(text || '').trim();
  if (!isGerman || !s) return s;
  for (const [nl, de] of KNOWN_INTERVAL_TRANSLATIONS_DE) {
    if (s === nl) return de;
  }
  return s
    .replace(/Voor elke start \/ dagelijks/gi, 'Vor jedem Start / täglich')
    .replace(/Bij elke tankbeurt/gi, 'Bei jedem Tanken')
    .replace(/Elke (\d+) bedrijfsuren/gi, 'Alle $1 Betriebsstunden')
    .replace(/Jaarlijks \/ bij dealeronderhoud/gi, 'Jährlich / beim Fachhändler-Service')
    .replace(/Luchtfilter/gi, 'Luftfilter')
    .replace(/Brandstoffilter/gi, 'Kraftstofffilter')
    .replace(/Bougie/gi, 'Zündkerze')
    .replace(/Klepspeling/gi, 'Ventilspiel');
}

function classifyTaskDomain(text = '') {
  const s = String(text || '').toLowerCase();
  if (/bougie|zündkerze|spark|elektrode|ontsteking/i.test(s)) return 'SPARK_PLUG';
  if (/luchtfilter|luftfilter|air/i.test(s)) return 'AIR_FILTER';
  if (/aanzuigkop|brandstoffilter|kraftstoff|opzuigslang|fuel/i.test(s)) return 'FUEL_FILTER';
  if (/ketting|zaagblad|schneidgarnitur|snijgarnituur|kette|schiene/i.test(s)) return 'CHAIN';
  if (/klepspeling|ventilspiel|carburateur|vergaser/i.test(s)) return 'CARBURETOR';
  return 'GENERAL_SERVICE';
}

function addDaysToIsoDate(isoDate, days) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(isoDate || '').trim())) return null;
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toISOString().slice(0, 10);
}

function resolveSuggestedIntervalDays(usageIntensity) {
  const u = String(usageIntensity || '').toUpperCase();
  if (u === 'PRO') return 90;
  if (u === 'HOBBY') return 365;
  return 180; // REGULAR default planning cadence
}

function matchPartsForDomain(domain, repairLinks = [], serviceKits = []) {
  const matchedParts = [];
  const seen = new Set();

  for (const link of (Array.isArray(repairLinks) ? repairLinks : [])) {
    if (!link?.part_number || seen.has(link.part_number)) continue;
    const grp = String(link.group || link.spec_label || link.part_name || '').toLowerCase();
    const hit =
      (domain === 'SPARK_PLUG' && /bougie|zündkerze|spark/i.test(grp)) ||
      (domain === 'AIR_FILTER' && /lucht|luft|air/i.test(grp)) ||
      (domain === 'FUEL_FILTER' && /brandstof|kraftstoff|fuel|aanzuig/i.test(grp)) ||
      (domain === 'CHAIN' && /ketting|kette|blad|schiene|tandwiel|ritzel/i.test(grp)) ||
      (domain === 'CARBURETOR' && /carburat|vergaser|membra/i.test(grp)) ||
      (domain === 'GENERAL_SERVICE' && /service|onderhoud|wartung|bougie|lucht/i.test(grp));
    if (!hit) continue;
    seen.add(link.part_number);
    matchedParts.push({
      part_number: link.part_number,
      part_number_display: link.part_number_display || link.part_number,
      part_name: link.part_name || link.spec_label || link.part_number,
      available_offers: Array.isArray(link.available_offers) ? link.available_offers : [],
      corroborated_by_fitment: Boolean(link.corroborated_by_fitment)
    });
    if (matchedParts.length >= 3) break;
  }

  // Fallback to service kit loose parts if domain matched nothing directly
  if (matchedParts.length === 0 && Array.isArray(serviceKits) && serviceKits.length > 0) {
    const kit = serviceKits[0];
    if (kit?.part_number) {
      matchedParts.push({
        part_number: kit.part_number,
        part_number_display: kit.part_number_display || kit.part_number,
        part_name: kit.title || `Service Kit ${kit.kit_number || ''}`.trim(),
        available_offers: Array.isArray(kit.offers) ? kit.offers : (Array.isArray(kit.available_offers) ? kit.available_offers : []),
        is_service_kit: true
      });
    }
  }

  return matchedParts;
}

/**
 * Builds a complete, evidence-separated Personal Maintenance Plan for a machine.
 */
export function buildPersonalMaintenancePlan({
  modelSlug = '',
  modelName = '',
  category = '',
  driveClassification = null,
  technicalSpecs = {},
  repairIntelligence = {},
  dossier = null,
  serviceKits = [],
  repairLinks = [],
  locale = 'nl-NL',
  todayStr = null
} = {}) {
  const isGerman = isGermanLocale(locale);
  const driveType = String(driveClassification?.drive_type || 'UNKNOWN').toUpperCase();
  const isBattery = driveType === 'BATTERY_ELECTRIC';
  const isElectric = driveType === 'CORDED_ELECTRIC';
  const is4Mix = driveType === 'PETROL_4MIX';
  const isChainsaw = /kettingzaag|motorsäge|chainsaw/i.test(String(category || ''));

  const usageIntensity = String(dossier?.machine?.usage_intensity || dossier?.usage_intensity || 'REGULAR').toUpperCase();
  const operatingHours = dossier?.machine?.operating_hours ?? dossier?.operating_hours ?? null;
  const effectiveLastService = dossier?.effective_last_service_date || dossier?.maintenance?.last_service_date || null;

  const rawOfficial = Array.isArray(repairIntelligence?.maintenance_intervals)
    ? repairIntelligence.maintenance_intervals
    : [];

  const official_intervals = rawOfficial.map((item, idx) => {
    const nlTask = String(item?.task || '').trim();
    const nlInterval = String(item?.interval || '').trim();
    const domain = classifyTaskDomain(nlTask);
    return {
      id: `official_${idx + 1}`,
      evidence_type: 'OFFICIAL_STIHL_DOCUMENTED',
      evidence_label: isGerman ? 'Dokumentierte STIHL-Wartungsvorgabe' : 'Officiële STIHL-onderhoudsvoorschrift',
      interval: translateDocumentedText(nlInterval, isGerman),
      task: translateDocumentedText(nlTask, isGerman),
      task_type: domain,
      recommended_parts: matchPartsForDomain(domain, repairLinks, serviceKits)
    };
  });

  const general_guidance = [];
  if (isBattery) {
    general_guidance.push(
      {
        id: 'gen_bat_contacts',
        evidence_type: 'GENERAL_GUIDANCE',
        evidence_label: isGerman ? 'Allgemeiner Pflegehinweis (Akku)' : 'Algemeen onderhoudsadvies (accu)',
        interval: isGerman ? 'Nach jedem Einsatz' : 'Na elk gebruik',
        task: isGerman
          ? 'Akku entnehmen, Lüftungsschlitze und Akkukontakte trocken reinigen und Akku trocken zwischen ca. 40–60 % Ladung lagern.'
          : 'Accu uitnemen, koelsleuven en contacten droog reinigen en accu koel/droog bewaren (ca. 40–60% geladen).',
        task_type: 'GENERAL_SERVICE',
        recommended_parts: []
      },
      {
        id: 'gen_bat_blade',
        evidence_type: 'GENERAL_GUIDANCE',
        evidence_label: isGerman ? 'Allgemeiner Pflegehinweis (Schneidwerkzeug)' : 'Algemeen onderhoudsadvies (snijgarnituur)',
        interval: isGerman ? 'Regelmäßig / vor Saisonbeginn' : 'Regelmatig / vóór seizoensgebruik',
        task: isGerman
          ? 'Schneidwerkzeug auf Schärfe, Verschleiß und festen Schraubensitz prüfen.'
          : 'Snijgarnituur controleren op scherpte, beschadiging en speling.',
        task_type: 'CUTTING_ATTACHMENT',
        recommended_parts: matchPartsForDomain('CHAIN', repairLinks, serviceKits)
      }
    );
  } else if (isElectric) {
    general_guidance.push(
      {
        id: 'gen_elec_cable',
        evidence_type: 'GENERAL_GUIDANCE',
        evidence_label: isGerman ? 'Allgemeiner Pflegehinweis (Elektro)' : 'Algemeen onderhoudsadvies (elektrisch)',
        interval: isGerman ? 'Vor jedem Einsatz' : 'Voor elk gebruik',
        task: isGerman
          ? 'Anschlusskabel, Stecker und Zugentlastung auf Beschädigungen prüfen sowie Lüftungsschlitze staubfrei halten.'
          : 'Aansluitsnoer, stekker en trekontlasting inspecteren op beschadigingen en ventilatiesleuven stofvrij houden.',
        task_type: 'GENERAL_SERVICE',
        recommended_parts: []
      },
      {
        id: 'gen_elec_intake',
        evidence_type: 'GENERAL_GUIDANCE',
        evidence_label: isGerman ? 'Allgemeiner Pflegehinweis (Gehäuse & Fangkorb)' : 'Algemeen onderhoudsadvies (behuizing & opvangzak)',
        interval: isGerman ? 'Nach dem Einsatz' : 'Na gebruik',
        task: isGerman
          ? 'Lüfterrad / Saugrohr und Fangsack reinigen und auf Unwucht oder Risse prüfen.'
          : 'Ventilator/waaier en opvangzak reinigen en controleren op slijtage of onbalans.',
        task_type: 'CUTTING_ATTACHMENT',
        recommended_parts: matchPartsForDomain('GENERAL_SERVICE', repairLinks, serviceKits)
      }
    );
  } else {
    general_guidance.push({
      id: 'gen_petrol_fuel',
      evidence_type: 'GENERAL_GUIDANCE',
      evidence_label: isGerman ? 'Allgemeiner Pflegehinweis (Benzin)' : 'Algemeen onderhoudsadvies (benzine)',
      interval: isGerman ? 'Vor längerer Standzeit / Saisonwechsel' : 'Vóór winterstalling / stilstand > 30 dagen',
      task: isGerman
        ? 'Kraftstofftank leeren oder mit frischem STIHL MotoMix / stabilisiertem 1:50-Gemisch spülen, um Verharzen im Vergaser zu vermeiden.'
        : 'Brandstoftank legen of verse STIHL MotoMix / gestabiliseerd 1:50-mengsel gebruiken om membraanvergomming te voorkomen.',
      task_type: 'FUEL_SYSTEM',
      recommended_parts: matchPartsForDomain('FUEL_FILTER', repairLinks, serviceKits)
    });
    if (isChainsaw) {
      general_guidance.push({
        id: 'gen_chainsaw_bar',
        evidence_type: 'GENERAL_GUIDANCE',
        evidence_label: isGerman ? 'Allgemeiner Pflegehinweis (Motorsäge)' : 'Algemeen onderhoudsadvies (kettingzaag)',
        interval: isGerman ? 'Bei jedem Kettenwechsel' : 'Bij iedere kettingwissel / slijpbeurt',
        task: isGerman
          ? 'Führungsschiene wenden, Schienennut und Ölbohrung reinigen sowie Kettenrad auf Einlaufspuren prüfen.'
          : 'Zaagblad omdraaien, bladgroef en oliekanaal reinigen en kettingtandwiel controleren op inloopslijtage.',
        task_type: 'CHAIN',
        recommended_parts: matchPartsForDomain('CHAIN', repairLinks, serviceKits)
      });
    }
    if (is4Mix) {
      general_guidance.push({
        id: 'gen_4mix_valve',
        evidence_type: 'GENERAL_GUIDANCE',
        evidence_label: isGerman ? 'Allgemeiner 4-MIX Pflegehinweis' : 'Algemeen 4-MIX onderhoudsadvies',
        interval: isGerman ? 'Bei Startproblemen nach längerem Lauf' : 'Bij start- of vermogensverlies na intensief gebruik',
        task: isGerman
          ? 'Kühlrippen sauber halten und Ventilspiel-Prüfung beim Wartungstermin einplanen (1:50 Gemisch erforderlich).'
          : 'Koelribben vrijhouden en klepspelingcontrole meenemen bij groot onderhoud (mengsmering 1:50 verplicht).',
        task_type: 'CARBURETOR',
        recommended_parts: matchPartsForDomain('CARBURETOR', repairLinks, serviceKits)
      });
    }
  }

  // User-planning check calculation (pure planning aid, NEVER presented as official STIHL interval)
  const activeReminders = Array.isArray(dossier?.maintenance?.reminders)
    ? dossier.maintenance.reminders.filter((r) => !r.completed && r.due_date).sort((a, b) => a.due_date.localeCompare(b.due_date))
    : [];

  const nextScheduledReminder = activeReminders[0] || null;
  const intervalDays = resolveSuggestedIntervalDays(usageIntensity);
  const suggestedCheckDate = effectiveLastService
    ? addDaysToIsoDate(effectiveLastService, intervalDays)
    : (todayStr ? addDaysToIsoDate(todayStr, Math.min(intervalDays, 180)) : null);

  let serviceUrgencyStatus = 'NO_PLAN';
  if (nextScheduledReminder && todayStr) {
    if (nextScheduledReminder.due_date < todayStr) serviceUrgencyStatus = 'OVERDUE';
    else {
      const soonCutoff = addDaysToIsoDate(todayStr, 30);
      serviceUrgencyStatus = soonCutoff && nextScheduledReminder.due_date <= soonCutoff ? 'SOON' : 'ON_TRACK';
    }
  } else if (effectiveLastService && suggestedCheckDate && todayStr) {
    serviceUrgencyStatus = suggestedCheckDate < todayStr ? 'DUE_FOR_PLANNING' : 'ON_TRACK';
  }

  const disclaimer = isGerman
    ? 'Offizielle STIHL-Vorgaben basieren ausschließlich auf hinterlegten Werkstatthandbüchern/Anleitungen. Allgemeine Hinweise und die persönliche Terminberechnung nach Nutzungsintensität dienen nur Ihrer eigenen Wartungsplanung.'
    : 'Officiële STIHL-voorschriften zijn uitsluitend gebaseerd op gedocumenteerde handleidingen. Algemene adviezen en de planningsuggestie op basis van gebruiksintensiteit zijn uitsluitend een persoonlijk hulpmiddel.';

  return {
    model_slug: modelSlug,
    model_name: modelName,
    drive_type: driveType,
    usage_intensity: usageIntensity,
    operating_hours: operatingHours,
    effective_last_service_date: effectiveLastService,
    official_intervals,
    has_official_intervals: official_intervals.length > 0,
    no_official_intervals_notice: official_intervals.length === 0
      ? (isGerman
          ? 'Für dieses Modell liegen keine modellspezifischen Werksintervalle in der Datenbank vor; maßgeblich ist die Bedienungsanleitung.'
          : 'Voor dit model zijn geen specifieke officiële uren- of tijdsintervallen opgenomen; raadpleeg de meegeleverde handleiding.')
      : null,
    general_guidance,
    service_kits: Array.isArray(serviceKits) ? serviceKits : [],
    next_scheduled_reminder: nextScheduledReminder,
    suggested_planning_check: {
      basis: effectiveLastService ? 'LAST_SERVICE_AND_INTENSITY' : 'USER_INTENSITY_ESTIMATE',
      is_official_interval: false,
      suggested_date: suggestedCheckDate,
      interval_days: intervalDays,
      label: isGerman
        ? `Persönliche Wartungskontrolle (${usageIntensity === 'PRO' ? 'Profi-Nutzung' : (usageIntensity === 'HOBBY' ? 'Gelegentliche Nutzung' : 'Regelmäßige Nutzung')})`
        : `Persoonlijke onderhoudscontrole (${usageIntensity === 'PRO' ? 'Intensief / Pro' : (usageIntensity === 'HOBBY' ? 'Hobby / Incidenteel' : 'Regelmatig gebruik')})`
    },
    service_urgency_status: serviceUrgencyStatus,
    disclaimer
  };
}

function escapeIcsValue(str) {
  return String(str || '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

/**
 * Exports one or more planned maintenance checks as RFC 5545 .ics calendar file
 * without requiring account registration and without personal serial numbers.
 */
export function generatePassportMaintenancePlanIcs({
  modelName = 'STIHL',
  dueDate,
  taskTitle = '',
  locale = 'nl-NL',
  uidOverride = null,
  dtstampOverride = null
} = {}) {
  const cleanDue = String(dueDate || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDue)) {
    throw new Error('Ongeldige datum voor agenda-export (.ics)');
  }
  const isGerman = isGermanLocale(locale);
  const dateCompact = cleanDue.replace(/-/g, '');
  const dtstamp = dtstampOverride || (new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z');
  const uid = uidOverride || `stihl_plan_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}@stihldecoder.nl`;
  const safeTaskTitle = String(taskTitle || '')
    .replace(/https?:\/\/[^\s]+/gi, '')
    .replace(/\b(?:www\.)?(?:amazon|ebay|amzn)\.[a-z0-9.-]+[^\s]*/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  const summary = escapeIcsValue(
    isGerman ? `Wartung STIHL ${modelName}` : `Onderhoud STIHL ${modelName}`
  );
  const description = escapeIcsValue(
    safeTaskTitle
      ? (isGerman ? `Geplante Aufgabe: ${safeTaskTitle} (STIHLDecoder Maschinenpass)` : `Geplande taak: ${safeTaskTitle} (STIHLDecoder Machinepaspoort)`)
      : (isGerman ? 'Geplante Wartungskontrolle (STIHLDecoder Maschinenpass)' : 'Geplande onderhoudscontrole (STIHLDecoder Machinepaspoort)')
  );

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:-//STIHLDecoder//${isGerman ? 'Maschinenpass' : 'Machinepaspoort'}//${isGerman ? 'DE' : 'NL'}`,
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${dtstamp}`,
    `DTSTART;VALUE=DATE:${dateCompact}`,
    `SUMMARY:${summary}`,
    `DESCRIPTION:${description}`,
    'STATUS:CONFIRMED',
    'END:VEVENT',
    'END:VCALENDAR',
    ''
  ].join('\r\n');
}
