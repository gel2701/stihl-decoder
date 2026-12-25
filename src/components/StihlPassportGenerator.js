/**
 * Stihl Serienummer Rapport Component & 1200x900px Canvas Exporter
 * Phase 33 Category Specification Whitelist & Honest Verification Reporting
 */

import { normalizeCategorySlug, CATEGORY_TYPES } from '../categoryWhitelist.js';
import { getClassificationContextLabel, resolveMachineClassification } from '../driveClassification.js';
import { resolveTechnicalFields, buildSeparatedEvidenceStatuses, RESOLUTION_TIERS } from '../TechnicalFieldResolver.js';
import { buildModelRecommendations, renderPassportRecommendationSlotsHtml } from '../modelRecommendations.js';
import { resolvePlantRecord } from '../plantResolver.js';
import { decodeStihlVariant } from '../VariantIntelligence.js';
import { SERVICE_KITS_REGISTRY } from '../data/serviceKitsRegistry.js';
import { isPublicDisplayEligibleFact, getPublicEvidenceFactsForModel, buildPublicEvidenceFields } from '../publicEvidence.js';
import { renderQrSvg, drawQrToCanvas } from '../utils/qrCode.js';
import { formatOfficialManualValueWithUnit } from '../officialManualLabels.js';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function compactText(value, fallback = 'Niet vastgesteld') {
  const text = String(value || '').trim();
  return text || fallback;
}

export function getEligibleFact(field, data = {}) {
  const facts = Array.isArray(data.publicEvidenceFacts) ? data.publicEvidenceFacts : [];
  const fact = facts.find((f) => {
    const fField = f?.field || f?.field_name || f?.canonical_field;
    return fField === field && isPublicDisplayEligibleFact(f);
  });
  if (fact) return fact;

  const fields = data.publicEvidenceFields || {};
  const fieldEntry = fields[field];
  if (fieldEntry && fieldEntry.display_eligible && isPublicDisplayEligibleFact(fieldEntry)) {
    return fieldEntry;
  }
  return null;
}

function isGermanLocale(localeValue) {
  return String(localeValue || '').toLowerCase().startsWith('de');
}

function getFactSourceTag(field, data = {}) {
  const isDe = isGermanLocale(data.locale);
  const fact = getEligibleFact(field, data);
  if (!fact) return ''; // Geen concrete eligible fact -> GEEN official badge/tag!

  const meta = fact.meta || fact;
  const rawDocId = meta.sourceDocumentId || meta.source_document_id || fact.source_document_id;
  const rawDisplayDocId = rawDocId && /_body$/i.test(String(rawDocId)) ? (isDe ? 'SCS Technischer Datensatz' : 'SCS Technische Dataset') : rawDocId;
  const docId = rawDisplayDocId ? String(rawDisplayDocId).replace(/^STIHL-/, '') : rawDisplayDocId;
  const edition = meta.sourceEdition || meta.source_edition || fact.source_edition;
  const printedPage = meta.printedPage || meta.printed_page || fact.printed_page;
  const pagePrefix = isDe ? 'S.' : 'p.';

  if (docId && edition) {
    const pageStr = printedPage ? `, ${pagePrefix} ${printedPage}` : '';
    return `(✓ STIHL ${docId} Ed. ${edition}${pageStr})`;
  }
  if (docId) {
    const pageStr = printedPage ? `, ${pagePrefix} ${printedPage}` : '';
    return `(✓ STIHL ${docId}${pageStr})`;
  }

  const status = fact.public_evidence_status || fact.evidence_status || meta.status;
  if (status === 'CANONICAL_VERIFIED' || status === 'OFFICIAL_DOCUMENTED') {
    return isDe ? '(✓ Offiziell bestätigt)' : '(✓ Officieel bevestigd)';
  }
  return '';
}

export { getFactSourceTag };

export function buildSafePassportSpecRows(data = {}) {
  const isDe = isGermanLocale(data.locale);
  const specs = data.technicalSpecs && typeof data.technicalSpecs === 'object' ? data.technicalSpecs : {};
  const rows = [];

  const addRow = (label, value, unit, field) => {
    if (value === null || value === undefined || value === '') return;
    const tag = getFactSourceTag(field, data);
    const tagSuffix = tag ? ` ${tag}` : '';
    const unitSuffix = unit ? ` ${unit}` : '';
    rows.push(`${label}: ${value}${unitSuffix}${tagSuffix}`.trim());
  };

  addRow(isDe ? 'Hubraum' : 'Motorinhoud', specs.displacement_cc, isDe ? 'cm³' : 'cc', 'displacement_cc');
  addRow(isDe ? 'Leistung' : 'Vermogen', specs.power_kw, 'kW', 'power_kw');
  addRow(isDe ? 'Leerlaufdrehzahl' : 'Stationair toerental', specs.idle_speed_rpm, isDe ? 'U/min' : '1/min', 'idle_speed_rpm');
  addRow(isDe ? 'Zündkerze' : 'Bougie', specs.spark_plug, null, 'spark_plug');
  addRow(isDe ? 'Elektrodenabstand' : 'Elektrodenafstand', specs.electrode_gap_mm, 'mm', 'electrode_gap_mm');
  const fuelVal = specs.fuel_tank_l ?? (specs.fuel_tank_ml ? `${specs.fuel_tank_ml} ml` : null);
  addRow(isDe ? 'Kraftstofftank' : 'Brandstoftank', fuelVal, specs.fuel_tank_l ? 'l' : null, specs.fuel_tank_l ? 'fuel_tank_l' : 'fuel_tank_ml');
  const oilVal = specs.oil_tank_l ?? (specs.oil_tank_ml ? `${specs.oil_tank_ml} ml` : null);
  addRow(isDe ? 'Kettenöltank' : 'Olietank', oilVal, specs.oil_tank_l ? 'l' : null, specs.oil_tank_l ? 'oil_tank_l' : 'oil_tank_ml');
  addRow(isDe ? 'Gewicht' : 'Gewicht', specs.weight_kg, 'kg', 'weight_kg');
  if (specs.chain_pitch && specs.chain_gauge_mm) {
    const chainTag = getFactSourceTag('chain_pitch', data);
    const chainSuffix = chainTag ? ` ${chainTag}` : '';
    rows.push(`${isDe ? 'Kettenteilung' : 'Kettingsteek'}: ${specs.chain_pitch} @ ${specs.chain_gauge_mm} mm${chainSuffix}`.trim());
  } else if (specs.chain_gauge_mm) {
    addRow(isDe ? 'Treibergliedstärke' : 'Aandrijfschakeldikte', specs.chain_gauge_mm, 'mm', 'chain_gauge_mm');
  }
  addRow(isDe ? 'Akkusystem' : 'Accusysteem', specs.battery_system ? `${specs.battery_system}${specs.voltage_v ? ` (${specs.voltage_v}V)` : ''}` : (specs.voltage_v ? `${specs.voltage_v}V` : null), null, 'battery_system');
  addRow(isDe ? 'Vergaser' : 'Carburateur', specs.carburetor_type, null, 'carburetor_type');
  addRow(isDe ? 'Luftspalt Zündung' : 'Luchtspleet ontsteking', specs.ignition_air_gap_mm, null, 'ignition_air_gap_mm');
  addRow(isDe ? 'Anwerfseil' : 'Startkoord', specs.starter_rope_spec, null, 'starter_rope_spec');
  addRow(isDe ? 'Drehmoment Polrad' : 'Aandraaimoment vliegwiel', specs.torque_flywheel_nm, 'Nm', 'torque_flywheel_nm');
  addRow(isDe ? 'Drehmoment Kupplung' : 'Aandraaimoment koppeling', specs.torque_clutch_nm, 'Nm', 'torque_clutch_nm');
  addRow(isDe ? 'Ölpumpen-Fördermenge' : 'Oliepompopbrengst', specs.oil_pump_feed_rate, null, 'oil_pump_feed_rate');
  const locale = isDe ? 'de' : 'nl';
  const addManualRow = (field, labelNl, labelDe) => {
    if (specs[field] === undefined || specs[field] === null || specs[field] === '') return;
    const formatted = formatOfficialManualValueWithUnit(field, specs[field], null, locale);
    if (formatted != null && formatted !== '') addRow(isDe ? labelDe : labelNl, formatted, null, field);
  };
  addManualRow('drive_source', 'Aandrijvingsbron (officiële handleiding)', 'Antriebsquelle (offizielle Anleitung)');
  addManualRow('drive_mechanism', 'Aandrijvingsmechanisme', 'Antriebsmechanismus');
  addManualRow('engine_type', 'Motortype', 'Motortyp');
  addManualRow('engine_configuration', 'Motorconfiguratie', 'Motorkonfiguration');
  addManualRow('fuel_min_octane_ron', 'Minimaal octaangetal', 'Mindestoktanzahl');
  addManualRow('fuel_max_ethanol_percent', 'Maximaal ethanolgehalte', 'Maximaler Ethanolanteil');
  addManualRow('guide_bar_lengths_cm', 'Zaagbladlengtes', 'Schienenlängen');
  addManualRow('blade_length_mm', 'Snijgarnituurlengte', 'Messerschnittlänge');
  addManualRow('air_velocity_m_s', 'Luchtsnelheid', 'Luftgeschwindigkeit');
  addManualRow('air_flow_m3_h', 'Luchtdoorzet', 'Luftdurchsatz');
  addRow(isDe ? 'Blaskraft' : 'Blaaskracht', specs.blowing_force_n, 'N', 'blowing_force_n');

  return rows;
}

export function buildPassportViewModel(data = {}, databaseOrResult = null) {
  const isDe = isGermanLocale(data.locale);
  const db = databaseOrResult || data.database || null;
  const serialRaw = data.cleanedSerial || data.cleaned || data.inputSerial || data.officialSerialNumber || data.serialNumber || data.serial || (data.machine && data.machine.serial_number) || '';
  const serial = typeof serialRaw === 'string' ? serialRaw.trim() : (serialRaw ? String(serialRaw).trim() : '');
  const hasSerial = Boolean(serial && serial !== 'null' && serial !== 'undefined');

  const formattedSerial = hasSerial
    ? (data.formatted || (serial.length === 9 ? `${serial.substring(0,1)} ${serial.substring(1,4)} ${serial.substring(4,7)} ${serial.substring(7)}` : serial))
    : (isDe ? 'Noch nicht hinzugefügt' : 'Nog niet toegevoegd');

  const isOfficialAnchor = Boolean(
    data.officialAnchor ||
    data.identitySource === 'OFFICIAL_STIHL_LOOKUP' ||
    data.modelIdentitySource === 'OFFICIAL_STIHL_LOOKUP' ||
    data.identity?.identity_source === 'OFFICIAL_STIHL_LOOKUP' ||
    data.identity?.official_source === 'OFFICIAL_STIHL_LOOKUP' ||
    data.identity?.official_product_name
  );

  // Model resolution
  const exactModel = compactText(data.exactModel, '');
  const confirmedModel = compactText(data.confirmedModel, '');
  const resolvedModel = compactText(data.resolvedModel, '');
  const probableModelSeries = compactText(data.probableModelSeries, '');
  const supportedRange = data.supportedRange || data.supported_range || data.serialResolution?.supportedRange || data.identity?.serial_range_suggestion || null;
  const isSupportedRangeSuggestion = Boolean(
    (data.modelIdentityStatus || data.identityStatus || data.identity?.identity_status) === 'PROBABLE_MODEL_SERIES'
    && (data.suggestionOnly || supportedRange || data.modelIdentitySource === 'OFFICIAL_STIHL_SERIAL_RANGE_SUGGESTION' || data.identitySource === 'OFFICIAL_STIHL_SERIAL_RANGE_SUGGESTION')
  );
  const rawModel = compactText(data.model || data.modelName || data.model_name || data.identity?.model_name, '');

  let model = rawModel || 'STIHL Machine';
  let officialProductName = null;
  let canonicalModelName = null;

  if (isOfficialAnchor) {
    officialProductName = data.officialAnchor?.officialProductName || data.officialAnchor?.modelName || data.identity?.official_product_name || exactModel || model;
    model = officialProductName;
    const canonSlug = data.officialAnchor?.canonicalModelId || data.identity?.canonical_model_id || data.resolvedModel || data.canonicalModelId;
    if (canonSlug) {
      canonicalModelName = String(canonSlug).replace(/^stihl_/, '').replace(/-/g, ' ').toUpperCase();
    }
  } else if (exactModel) {
    model = exactModel;
  } else if (confirmedModel) {
    model = confirmedModel;
  } else if (resolvedModel) {
    model = resolvedModel;
  } else if (probableModelSeries) {
    model = probableModelSeries;
  }

  // Model slug & Series code
  const modelSlug = data.modelSlug || data.model_slug || data.identity?.model_slug || (model ? model.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') : '');
  const seriesCode = data.seriesCode || data.series_code || data.identity?.series_code || null;

  // Identity Status
  let identityStatus = data.modelIdentityStatus || data.identityStatus || data.identity?.identity_status;
  if (!identityStatus) {
    if (isOfficialAnchor) {
      identityStatus = 'EXACT_MODEL_IDENTIFIED';
    } else if (data.exactModel) {
      identityStatus = 'EXACT_MODEL_IDENTIFIED';
    } else if (data.confirmedModel || !hasSerial) {
      identityStatus = 'USER_CONFIRMED_MODEL';
    } else if (data.probableModelSeries) {
      identityStatus = 'PROBABLE_MODEL_SERIES';
    } else {
      identityStatus = 'MODEL_NOT_IDENTIFIED';
    }
  }

  // Determine passport mode
  let passportMode = 'MODEL_ONLY';
  if (isOfficialAnchor) {
    passportMode = 'OFFICIAL_SERIAL_VERIFIED';
  } else if (hasSerial) {
    passportMode = 'MODEL_WITH_SERIAL';
  }

  const categoryStr = compactText(data.category || data.identity?.category, 'Kettingzaag');
  const catSlug = normalizeCategorySlug(categoryStr, model);

  // Country & Factory
  let country = 'Nog niet gekoppeld (geen serienummer)';
  if (hasSerial) {
    const rawCountry = data.machine?.factory_country || data.factory_country || data.plantInfo?.country || data.factory?.country || null;
    const rawLocation = data.machine?.factory_location || data.factory_location || data.plantInfo?.location || data.factory?.location || data.factory?.facility || null;

    if (!rawCountry) {
      const factoryCode = data.factory?.code || data.plantInfo?.code || data.plantInfo?.plant_code || (serial.length >= 1 ? serial.charAt(0) : null);
      const plantRecord = db ? resolvePlantRecord(db, factoryCode) : null;
      const establishedPlants = {
        '1': { country: 'Duitsland', location: 'Waiblingen' },
        '2': { country: 'Verenigde Staten', location: 'Virginia Beach' },
        '3': { country: 'Brazilië', location: 'São Leopoldo' },
        '5': { country: 'Verenigde Staten', location: 'Virginia Beach' }
      };
      const resolvedPlant = (plantRecord && (plantRecord.country || plantRecord.country_name))
        ? plantRecord
        : (factoryCode && establishedPlants[factoryCode] ? establishedPlants[factoryCode] : null);
      if (resolvedPlant && (resolvedPlant.country || resolvedPlant.country_name)) {
        const c = resolvedPlant.country_name || resolvedPlant.country;
        const loc = resolvedPlant.plant_location || resolvedPlant.location || resolvedPlant.facility;
        const basePlantLabel = loc ? `${c} (${loc})` : c;
        country = data.factory?.individuallyVerified === true
          ? basePlantLabel
          : (isDe
            ? `${basePlantLabel} · abgeleitet aus Werkcode ${factoryCode} (nicht individuell bestätigt)`
            : `${basePlantLabel} · afgeleid van fabriekscode ${factoryCode} (niet individueel bevestigd)`);
      } else {
        country = isDe ? 'Nicht festgestellt' : 'Niet vastgesteld';
      }
    } else if (rawCountry) {
      country = rawLocation ? `${rawCountry} (${rawLocation})` : rawCountry;
    } else {
      country = isDe ? 'Nicht festgestellt' : 'Niet vastgesteld';
    }
  }

  // Years: five separate facts. One year is never copied into another.
  // - verified_build_year: official confirmation
  // - owner_declared_year: owner-declared build year (never upgraded to official)
  // - estimated_build_year: derived or estimated
  // - purchase_year: owner-declared purchase year
  // - production_period_*: documented model production period
  const yearMachine = (data.machine && typeof data.machine === 'object') ? data.machine : {};
  const maxYear = new Date().getFullYear();
  const parseYear = (value) => {
    if (value === null || value === undefined || String(value).trim() === '') return null;
    const text = String(value).trim();
    if (!/^\d{4}$/.test(text)) return null;
    const parsed = Number(text);
    return parsed >= 1900 && parsed <= maxYear ? parsed : null;
  };

  const ownerBuildYear = parseYear(
    data.build_year ?? data.buildYear ?? data.owner_declared_year ?? data.ownerDeclaredYear ??
    yearMachine.owner_declared_year ?? yearMachine.build_year
  );
  const verifiedBuildYear = parseYear(
    data.verified_build_year ?? data.verifiedBuildYear ?? yearMachine.verified_build_year
  );
  const explicitEstimatedBuildYear = parseYear(
    data.estimated_build_year ?? data.estimatedBuildYear ?? yearMachine.estimated_build_year
  );
  const purchaseYear = parseYear(
    data.userProvidedYear ?? data.purchaseYear ?? data.purchase_year ?? yearMachine.purchase_year
  );
  const productionStart = parseYear(
    data.production_period_start ?? data.productionPeriodStart ?? yearMachine.production_period_start
  );
  const productionEnd = parseYear(
    data.production_period_end ?? data.productionPeriodEnd ?? yearMachine.production_period_end
  );

  // A serial estimate is only a fallback when no structured build year exists.
  let serialDerivedBuildYear = null;
  if (hasSerial && !ownerBuildYear && !verifiedBuildYear) {
    serialDerivedBuildYear = parseYear(data.production?.year)
      || parseYear(data.manufacturingYearEstimate?.yearStart)
      || parseYear(data.estimatedYears)
      || null;
  }
  const estimatedBuildYear = explicitEstimatedBuildYear || serialDerivedBuildYear;
  const buildYear = verifiedBuildYear || ownerBuildYear || estimatedBuildYear;
  const buildYearSource = verifiedBuildYear
    ? 'OFFICIAL_VERIFIED'
    : (ownerBuildYear ? 'OWNER_DECLARED' : (estimatedBuildYear ? 'DERIVED_ESTIMATE' : null));

  const yearLabels = PASSPORT_YEAR_LABELS[isDe ? 'de' : 'nl'];
  const buildYearSourceLabel = buildYearSource === 'OFFICIAL_VERIFIED'
    ? yearLabels.official
    : (buildYearSource === 'OWNER_DECLARED'
        ? yearLabels.ownerDeclared
        : (buildYearSource === 'DERIVED_ESTIMATE' ? yearLabels.estimated : yearLabels.notProvided));
  const buildYearText = buildYear
    ? String(buildYear)
    : (hasSerial ? yearLabels.notDetermined : yearLabels.notProvided);
  const purchaseYearText = purchaseYear ? String(purchaseYear) : yearLabels.notProvided;
  const productionPeriodText = (productionStart || productionEnd)
    ? `${productionStart || '?'} - ${productionEnd || '?'}`
    : null;
  const ownerBuildYearDiffers = Boolean(ownerBuildYear && verifiedBuildYear && ownerBuildYear !== verifiedBuildYear);

  const yearWarnings = [];
  if (ownerBuildYearDiffers) {
    yearWarnings.push(isDe
      ? `Das vom Eigentümer angegebene Baujahr (${ownerBuildYear}) weicht vom offiziell verifizierten Baujahr (${verifiedBuildYear}) ab. Beide bleiben gespeichert.`
      : `Het door de eigenaar opgegeven bouwjaar (${ownerBuildYear}) wijkt af van het officieel geverifieerde bouwjaar (${verifiedBuildYear}). Beide blijven bewaard.`);
  }
  if (ownerBuildYear && purchaseYear && ownerBuildYear > purchaseYear) {
    yearWarnings.push(isDe
      ? `Das angegebene Baujahr (${ownerBuildYear}) liegt nach dem Kaufjahr (${purchaseYear}). Bitte Angaben prüfen.`
      : `Het opgegeven bouwjaar (${ownerBuildYear}) ligt na het aankoopjaar (${purchaseYear}). Controleer de gegevens.`);
  }
  if (buildYear && productionStart && buildYear < productionStart) {
    yearWarnings.push(isDe
      ? `Das Baujahr (${buildYear}) liegt vor dem dokumentierten Produktionszeitraum (ab ${productionStart}).`
      : `Het bouwjaar (${buildYear}) ligt vóór de gedocumenteerde productieperiode (vanaf ${productionStart}).`);
  }
  if (buildYear && productionEnd && buildYear > productionEnd) {
    yearWarnings.push(isDe
      ? `Das Baujahr (${buildYear}) liegt nach dem dokumentierten Produktionszeitraum (bis ${productionEnd}).`
      : `Het bouwjaar (${buildYear}) ligt na de gedocumenteerde productieperiode (tot ${productionEnd}).`);
  }

  const yearLines = [];
  if (buildYear) {
    yearLines.push(`${yearLabels.buildYear}: ${buildYear} — ${yearLabels.source}: ${buildYearSourceLabel}`);
  }
  if (ownerBuildYearDiffers) {
    yearLines.push(isDe
      ? `Vom Eigentümer angegebenes Baujahr: ${ownerBuildYear} (getrennt gespeichert)`
      : `Door eigenaar opgegeven bouwjaar: ${ownerBuildYear} (apart bewaard)`);
  }
  if (productionPeriodText) {
    yearLines.push(`${yearLabels.productionPeriod}: ${productionPeriodText}`);
  }
  if (purchaseYear) {
    yearLines.push(`${yearLabels.purchaseYear}: ${purchaseYear} (${yearLabels.purchaseSource})`);
  }
  let years = yearLines.length ? yearLines.join('\n') : yearLabels.notProvided;
  if (!yearLines.length && typeof data.years === 'string' && data.years.trim()) {
    years = data.years;
  }

  // Identity Titles & Labels
  let identityTitle = isDe ? 'Modellidentität' : 'Modelidentiteit';
  let identityLabel = isDe ? 'Modell vom Benutzer gewählt' : 'Model geselecteerd door gebruiker';
  let identityExplanation = isDe
    ? 'Technische Spezifikationen stammen aus dem bestätigten oder ausgewählten Modell.'
    : 'Technische specificaties zijn gekoppeld op basis van het geverifieerde of door gebruiker gekozen model.';

  if (passportMode === 'OFFICIAL_SERIAL_VERIFIED') {
    identityTitle = isDe ? 'Exaktes Modell identifiziert' : 'Exact model geïdentificeerd';
    identityLabel = isDe ? 'Offiziell von STIHL bestätigt (MY STIHL)' : 'Officieel bevestigd door STIHL (MY STIHL)';
    identityExplanation = isDe
      ? 'Seriennummer und Modellausführung wurden über einen MY-STIHL-Nachweis verifiziert.'
      : 'Serienummer en modeluitvoering zijn officieel geverifieerd via MY STIHL productlookup.';
  } else if (identityStatus === 'EXACT_MODEL_IDENTIFIED') {
    identityTitle = isDe ? 'Exaktes Modell identifiziert' : 'Exact model geïdentificeerd';
    identityLabel = isDe ? 'Exaktes Modell identifiziert' : (data.confidenceLabel || 'Exact model geïdentificeerd');
    identityExplanation = isDe
      ? 'Technische Spezifikationen stammen aus dokumentierten Unterlagen.'
      : 'Technische specificaties zijn afkomstig uit officiële documentatie en veilig gekoppeld.';
  } else if (identityStatus === 'USER_CONFIRMED_MODEL' || passportMode === 'MODEL_ONLY') {
    identityTitle = isDe ? 'Modellbestätigung' : 'Modelbevestiging';
    identityLabel = isDe ? 'Modell vom Benutzer gewählt' : 'Model geselecteerd door gebruiker';
    identityExplanation = isDe
      ? 'Technische Daten sind über das vom Benutzer gewählte Modell verknüpft.'
      : 'Technische specificaties zijn gekoppeld op basis van het door de gebruiker geselecteerde model.';
  } else if (data.probableModelSeries) {
    if (isSupportedRangeSuggestion) {
      identityTitle = isDe ? 'Unterstützte Seriennummernreihe' : 'Onderbouwde serienummerreeks';
      identityLabel = isDe ? 'Modellvorschlag · keine individuelle STIHL-Verifizierung' : 'Modelsuggestie · geen individuele STIHL-verificatie';
      identityExplanation = isDe
        ? 'Vorgeschlagenes Modell auf Basis offizieller STIHL-Kontrollpunkte. Kein exaktes Baujahr und keine bestätigte Ausführung; technische Daten werden erst nach Bestätigung verknüpft.'
        : 'Voorgesteld model op basis van officiële STIHL-controlepunten. Geen exact bouwjaar en geen bevestigde uitvoering; technische gegevens worden pas na bevestiging gekoppeld.';
    } else {
      identityTitle = isDe ? 'Wahrscheinliche Modellreihe' : 'Waarschijnlijke modelreeks';
      identityLabel = isDe ? 'Hinweis aus historischer Reihe' : (data.confidenceLabel || 'Breakpoint-gebaseerde indicatie');
      identityExplanation = isDe
        ? 'Technische Spezifikationen werden erst verknüpft, sobald das exakte Modell bestätigt ist.'
        : 'Technische specificaties zijn niet aan dit serienummer gekoppeld zolang het exacte model niet voldoende is bevestigd.';
    }
  } else {
    identityTitle = isDe ? 'Seriennummern-Prüfung' : 'Serienummer validatie';
    identityLabel = isDe ? 'Hinweis aus Format- und Werkcode' : (data.confidenceLabel || 'Breakpoint-gebaseerde indicatie');
    identityExplanation = isDe
      ? 'Technische Spezifikationen werden erst verknüpft, sobald das exakte Modell bestätigt ist.'
      : 'Technische specificaties zijn niet aan dit serienummer gekoppeld zolang het exacte model niet voldoende is bevestigd.';
  }

  // Variant & Serial Status (strict evidence distinction)
  const enteredVariant = data.enteredVariant || data.variant || data.identity?.variant || null;
  const variantUnconfirmed = Boolean(
    data.variantUnconfirmed ||
    data.variant_unconfirmed ||
    data.identity?.variant_unconfirmed ||
    identityStatus === 'VARIANT_UNCONFIRMED'
  );
  const serialStatus = isOfficialAnchor
    ? 'SERIAL_OFFICIALLY_VERIFIED'
    : 'SERIAL_UNVERIFIED';
  const conditionGrade = data.condition || data.machine?.condition || null;

  const baseDriveClassification = (data.driveClassification && data.driveClassification.drive_type && data.driveClassification.drive_type !== 'UNKNOWN')
    ? data.driveClassification
    : resolveMachineClassification({
        identityStatus,
        exactModel: db?.models?.find((m) => m.slug === modelSlug || m.model_name?.toUpperCase() === String(canonicalModelName || model).toUpperCase()) || null,
        resolvedModel: model,
        probableModelSeries: data.probableModelSeries || null,
        modelKey: enteredVariant || model,
        category: categoryStr
      });

  const canResolveModelSpecs =
    identityStatus !== 'MODEL_NOT_IDENTIFIED' &&
    identityStatus !== 'PROBABLE_MODEL_SERIES' &&
    data.modelResolution !== 'EXACT_IDENTITY_ONLY';

  const centralResolved = canResolveModelSpecs
    ? resolveTechnicalFields({
        variant: enteredVariant || model,
        model,
        baseModel: canonicalModelName || model,
        model_slug: modelSlug,
        resolvedModel: canonicalModelName || model,
        serialNumber: hasSerial ? serial : null,
        cleanedSerial: hasSerial ? serial : null,
        identityStatus,
        modelIdentityStatus: identityStatus,
        category: categoryStr,
        driveClassification: baseDriveClassification,
        seriesCode: data.seriesCode || data.series_code || data.identity?.series_code || null,
        publicEvidenceFacts: data.publicEvidenceFacts,
        publicEvidenceFields: data.publicEvidenceFields
      }, db, { includeSeriesSpecs: true, useVerifiedRegistry: !db || Boolean(db?.public_evidence || db?.verified_specifications) })
    : null;

  const effectiveTechnicalSpecs = (centralResolved?.resolutionTier === RESOLUTION_TIERS.EXACT_VARIANT_VERIFIED)
    ? { ...(data.technicalSpecs || {}), ...(centralResolved?.technicalSpecs || {}) }
    : { ...(centralResolved?.technicalSpecs || {}), ...(data.technicalSpecs || {}) };
  const resolvedSeriesCode = seriesCode || centralResolved?.seriesCode || null;
  const driveClassification = (baseDriveClassification && baseDriveClassification.drive_type !== 'UNKNOWN')
    ? baseDriveClassification
    : (centralResolved?.driveClassification || baseDriveClassification);
  const driveContextLabel = getClassificationContextLabel(driveClassification);

  const facts = (data.publicEvidenceFacts && data.publicEvidenceFacts.length > 0)
    ? data.publicEvidenceFacts
    : (centralResolved?.publicFacts && centralResolved.publicFacts.length > 0
      ? centralResolved.publicFacts
      : (db && modelSlug ? getPublicEvidenceFactsForModel(modelSlug, db) : []));
  const evidenceFields = (data.publicEvidenceFields && Object.keys(data.publicEvidenceFields).length > 0)
    ? data.publicEvidenceFields
    : (centralResolved?.publicEvidenceFields && Object.keys(centralResolved.publicEvidenceFields).length > 0
      ? centralResolved.publicEvidenceFields
      : (db && modelSlug ? buildPublicEvidenceFields(modelSlug, db) : {}));

  const enrichedData = {
    ...data,
    technicalSpecs: effectiveTechnicalSpecs,
    publicEvidenceFacts: facts,
    publicEvidenceFields: evidenceFields
  };

  const technicalSpecRows = buildSafePassportSpecRows(enrichedData);
  const hasTechnicalSpecs = technicalSpecRows.length > 0;

  const evidenceCapture = data.officialAnchor?.evidenceCapture || data.evidenceCapture || data.evidence_capture || data.identity?.evidence_capture || null;
  const verificationDate = data.officialAnchor?.verifiedAt || data.verificationDate || data.verification_date || data.identity?.verified_at || null;
  const officialAnchorSource = data.officialAnchor?.source || data.officialAnchorSource || data.source || null;
  const isImportedMyStihl = Boolean(
    isOfficialAnchor && (
      evidenceCapture === 'USER_SUPPLIED_MY_STIHL_SCREENSHOT' ||
      evidenceCapture === 'USER_SUPPLIED_MY_STIHL_SCREEN_TEXT' ||
      officialAnchorSource === 'MY_STIHL'
    )
  );

  const hasRevisionAmbiguity = Boolean(centralResolved?.revisionAmbiguity || data.revisionAmbiguity);
  const specSourceKind = centralResolved?.resolutionTier === RESOLUTION_TIERS.SECONDARY_ARCHIVE_SUPPORTED
    ? 'SECONDARY_ARCHIVE'
    : centralResolved?.resolutionTier === RESOLUTION_TIERS.OFFICIAL_THIRD_PARTY_HOSTED
      ? 'THIRD_PARTY_OFFICIAL'
      : 'OFFICIAL_DIRECT';

  // Keep identityExplanation honest and consistent with actual resolved specs & serial separation
  if (isSupportedRangeSuggestion && !hasTechnicalSpecs) {
    identityExplanation = isDe
      ? 'Vorgeschlagenes Modell auf Basis offizieller STIHL-Kontrollpunkte. Kein exaktes Baujahr und keine bestätigte Ausführung; technische Daten werden erst nach Bestätigung verknüpft.'
      : 'Voorgesteld model op basis van officiële STIHL-controlepunten. Geen exact bouwjaar en geen bevestigde uitvoering; technische gegevens worden pas na bevestiging gekoppeld.';
  } else if (hasRevisionAmbiguity && !hasTechnicalSpecs) {
    identityExplanation = isDe
      ? 'Mehrere Motorrevisionen dokumentiert; bitte Ausführung oder Seriennummer prüfen.'
      : (centralResolved?.revisionAmbiguity?.explanation || 'Meerdere officiële motorrevisies gedocumenteerd; kies uitvoering of serienummer.');
  } else if (!hasTechnicalSpecs) {
    if (identityStatus === 'PROBABLE_MODEL_SERIES' || identityStatus === 'MODEL_NOT_IDENTIFIED') {
      identityExplanation = isDe
        ? 'Technische Spezifikationen werden erst verknüpft, sobald das exakte Maschinenmodell bestätigt ist.'
        : 'Technische specificaties worden pas gekoppeld zodra het exacte machinemodel is bevestigd.';
    } else {
      identityExplanation = isDe
        ? 'Noch keine vollständigen Werksdaten hinterlegt; bestätigte Modell- und Antriebsdaten werden angezeigt.'
        : 'Nog geen volledige technische fabrieksspecificaties vastgesteld; wel vastgestelde model- en aandrijvingsgegevens worden weergegeven.';
    }
  } else if (isImportedMyStihl) {
    identityExplanation = isDe
      ? `Seriennummer und Ausführung stammen aus einem archivierten MY-STIHL-Nachweis${verificationDate ? ` (geprüft am ${verificationDate})` : ''}.`
      : (specSourceKind === 'SECONDARY_ARCHIVE'
        ? `Serienummer en modeluitvoering zijn gekoppeld via geïmporteerd MY STIHL-bewijs${verificationDate ? ` (gecontroleerd op ${verificationDate})` : ''}; aanvullende modelgegevens komen uit een onafhankelijk historisch archief (geen officiële STIHL-bron).`
        : specSourceKind === 'THIRD_PARTY_OFFICIAL'
          ? `Serienummer en modeluitvoering zijn gekoppeld via geïmporteerd MY STIHL-bewijs${verificationDate ? ` (gecontroleerd op ${verificationDate})` : ''}; modelgegevens komen uit een officiële STIHL-handleiding (extern documentarchief).`
          : `Serienummer en modeluitvoering zijn gekoppeld via geïmporteerd MY STIHL-bewijs${verificationDate ? ` (gecontroleerd op ${verificationDate})` : ''}; technische gegevens komen uit officiële modeldocumentatie.`);
  } else if (passportMode === 'OFFICIAL_SERIAL_VERIFIED') {
    identityExplanation = isDe
      ? 'Serienummer und Modellausführung sind offiziell bestätigt.'
      : (specSourceKind === 'SECONDARY_ARCHIVE'
        ? 'Serienummer en modeluitvoering zijn direct officieel bevestigd; getoonde basisspecificaties komen uit een onafhankelijk historisch archief (geen officiële STIHL-bron).'
        : 'Serienummer en modeluitvoering zijn direct officieel bevestigd; model- en technische specificaties komen uit officiële documentatie.');
  } else if (identityStatus === 'EXACT_MODEL_IDENTIFIED' || identityStatus === 'MODEL_CONFIRMED') {
    identityExplanation = isDe
      ? 'Technische Daten sind unabhängig von einer eventuellen Seriennummernprüfung über die Modelldokumentation verknüpft.'
      : (specSourceKind === 'SECONDARY_ARCHIVE'
        ? 'Technische specificaties komen uit een onafhankelijk historisch archief of secundaire bron (geen officiële STIHL-documentatie).'
        : specSourceKind === 'THIRD_PARTY_OFFICIAL'
          ? 'Technische specificaties komen uit een officiële STIHL-handleiding (gehost via extern documentarchief, onafhankelijk van serienummerverificatie).'
          : 'Technische specificaties komen uit modeldocumentatie (onafhankelijk van eventuele individuele serienummerverificatie).');
  } else {
    identityExplanation = isDe
      ? 'Technische Daten sind anhand des ausgewählten Modells verknüpft.'
      : 'Technische specificaties zijn gekoppeld op basis van het geselecteerde model.';
  }

  let theftCheck = null;
  const stopHelingCleanSerial = hasSerial ? serial.replace(/[^A-Z0-9]/gi, '') : '';
  if (isDe) {
    theftCheck = {
      available: false,
      url: null,
      cleanSerial: '',
      status: 'DE_NO_PUBLIC_REGISTER',
      userSelfReported: false,
      checkedAt: null,
      statusLabel: 'In Deutschland existiert kein allgemeines öffentliches Online-Register wie das niederländische StopHeling.'
    };
  } else if (hasSerial) {
    theftCheck = data.theftCheck || {
      available: true,
      url: 'https://www.stopheling.nl/',
      cleanSerial: stopHelingCleanSerial,
      userSelfReported: false,
      checkedAt: new Date().toLocaleDateString('nl-NL'),
      statusLabel: 'Niet gecontroleerd via StopHeling'
    };
  } else {
    theftCheck = {
      available: false,
      url: 'https://www.stopheling.nl/',
      cleanSerial: '',
      status: 'INACTIVE',
      userSelfReported: false,
      checkedAt: null,
      statusLabel: 'Niet gecontroleerd (geen serienummer)'
    };
  }

  const evidenceStatuses = buildSeparatedEvidenceStatuses({
    cleanedSerial: hasSerial ? serial : null,
    serialNumber: hasSerial ? serial : null,
    modelIdentityStatus: identityStatus,
    identityStatus,
    identitySource: data.identitySource || data.modelIdentitySource || data.identity?.identity_source,
    officialAnchorSource,
    evidenceCapture,
    verificationDate,
    serial_status: serialStatus,
    estimatedYears: data.estimatedYears,
    ownerDeclaredYear: ownerBuildYear,
    factory: {
      country: data.machine?.factory_country || data.factory_country || data.plantInfo?.country || data.factory?.country || (hasSerial ? country : null),
      location: data.machine?.factory_location || data.factory_location || data.plantInfo?.location || data.factory?.location || null,
      code: data.factory?.code || (hasSerial ? serial.charAt(0) : null),
      individuallyVerified: Boolean(data.factory?.individuallyVerified === true),
      sourceStatus: data.factory?.individuallyVerified === true
        ? 'ESTABLISHED'
        : (country && country !== 'Niet vastgesteld' && !country.startsWith('Nog niet') ? 'DERIVED_FROM_FACTORY_DIGIT' : 'UNVERIFIED')
    },
    technicalSpecs: effectiveTechnicalSpecs,
    revisionAmbiguity: centralResolved?.revisionAmbiguity || data.revisionAmbiguity || null,
    stopHelingCheckedByUser: Boolean(theftCheck?.userSelfReported || data.stopHelingCheckedByUser)
  }, centralResolved);

  // Explicit three-way evidence distinction for the machine passport.
  // An official manual proves only model/technical data; it never verifies the
  // serial number, production year or ownership.
  const manualFieldCount = Object.values(evidenceFields || {}).filter((f) => (f?.evidence_tier || '') === 'OFFICIAL_STIHL_MANUAL').length;
  const serialVerified = Boolean(evidenceStatuses.serialVerification?.verified);
  const identifiedModelCode = evidenceStatuses.modelIdentification?.code || '';
  const modelRecognizedInDocs = ['EXACT_MODEL_IDENTIFIED', 'MODEL_CONFIRMED'].includes(identifiedModelCode);
  const modelEvidenceText = modelRecognizedInDocs
    ? (isDe ? 'Modell aus offizieller Modell-/Dokumentationszuordnung erkannt' : 'Model uit officiële model-/documentatiekoppeling herkend')
    : identifiedModelCode === 'USER_CONFIRMED_MODEL'
      ? (isDe ? 'Modell vom Benutzer gewählt (nicht extern verifiziert)' : 'Model door gebruiker gekozen (niet extern geverifieerd)')
      : identifiedModelCode === 'PROBABLE_MODEL_SERIES'
        ? (isDe ? 'Wahrscheinliche Modellreihe (abgeleitet, nicht bestätigt)' : 'Waarschijnlijke modelreeks (afgeleid, niet bevestigd)')
        : (isDe ? 'Modell nicht festgestellt' : 'Model niet vastgesteld');
  const technicalEvidenceText = hasTechnicalSpecs
    ? (specSourceKind === 'SECONDARY_ARCHIVE'
      ? (isDe ? 'Technische Daten aus unabhängigem historischem Archiv (keine offizielle STIHL-Quelle)' : 'Technische gegevens uit onafhankelijk historisch archief (geen officiële STIHL-bron)')
      : specSourceKind === 'THIRD_PARTY_OFFICIAL'
        ? (isDe ? 'Technische Daten aus offizieller STIHL-Anleitung (externes Dokumentarchiv)' : 'Technische gegevens uit officiële STIHL-handleiding (extern documentarchief)')
        : (isDe ? 'Technische Daten aus offizieller Modell-, Katalog- oder Anleitungsdokumentation' : 'Technische gegevens uit officiële model-, catalogus- of handleidingdocumentatie'))
    : (isDe ? 'Keine technischen Daten dokumentiert' : 'Geen technische gegevens gedocumenteerd');
  const officialVerifiedItems = [];
  const otherReliableItems = [];
  const notEstablishedItems = [];
  const officialBuildYearVerified = Boolean(buildYear && buildYearSource === 'OFFICIAL_VERIFIED');
  if (serialVerified) officialVerifiedItems.push(isDe ? 'Seriennummer und Modellausführung direkt von STIHL bestätigt' : 'Serienummer en modeluitvoering direct door STIHL bevestigd');
  else if (modelRecognizedInDocs) otherReliableItems.push(modelEvidenceText);
  else notEstablishedItems.push(modelEvidenceText);
  if (evidenceStatuses.factoryLocation?.code === 'ESTABLISHED') officialVerifiedItems.push(isDe ? 'Fabrikstandort individuell bestätigt' : 'Fabriekslocatie individueel bevestigd');
  if (officialBuildYearVerified) officialVerifiedItems.push(isDe ? `Baujahr ${buildYear} offiziell bestätigt` : `Bouwjaar ${buildYear} officieel geverifieerd`);
  otherReliableItems.push(technicalEvidenceText);
  if (manualFieldCount > 0) otherReliableItems.push(isDe ? `${manualFieldCount} Felder mit Seitenangabe aus offizieller STIHL-Anleitung` : `${manualFieldCount} velden met paginabron uit officiële STIHL-handleiding`);
  if (!serialVerified) notEstablishedItems.push(isDe ? 'Seriennummer: kein offizieller Modellnachweis' : 'Serienummer: geen officiële modelkoppeling');
  if (!officialBuildYearVerified) {
    notEstablishedItems.push(isDe ? 'Baujahr: nicht durch Anleitung oder Seriennummer bestätigt' : 'Productiejaar: niet door handleiding of serienummer bevestigd');
    if (buildYear) notEstablishedItems.push(isDe ? `Baujahresquelle: ${buildYearSourceLabel}` : `Bouwjaarbron: ${buildYearSourceLabel}`);
  }
  notEstablishedItems.push(isDe ? 'Eigentum: nicht durch Dokumentation bestätigt' : 'Eigendom: niet door documentatie bevestigd');
  const evidenceClassSummary = {
    official_verified: {
      labelNl: 'Officieel geverifieerd',
      labelDe: 'Offiziell bestätigt',
      items: officialVerifiedItems,
      emptyLabel: isDe ? 'Keine direkte offizielle Seriennummern- oder Standortbestätigung' : 'Geen directe officiële serienummer- of locatiebevestiging'
    },
    other_reliable_evidence: {
      labelNl: 'Ander betrouwbaar bewijs',
      labelDe: 'Andere zuverlässige Quelle',
      items: otherReliableItems,
      emptyLabel: isDe ? 'Keine Dokumentation verknüpft' : 'Geen documentatie gekoppeld'
    },
    not_established: {
      labelNl: 'Niet vastgesteld',
      labelDe: 'Nicht festgestellt',
      items: notEstablishedItems,
      emptyLabel: ''
    },
    manualVerificationNote: isDe
      ? 'Hinweis: Eine offizielle STIHL-Anleitung belegt nur Modell- und technische Angaben. Sie bestätigt nie Seriennummer, Baujahr oder Eigentum.'
      : 'Let op: een officiële STIHL-handleiding bevestigt alleen model- en technische gegevens. Zij verifieert nooit serienummer, productiejaar of eigendom.'
  };

  // Canonical Model / Share QR URL: points to public shareable passport URL if created, else canonical model page.
  // CRITICAL PRIVACY GATE: NEVER include raw serial numbers or PII in QR URLs!
  const safeCatSlug = catSlug || 'kettingzagen';
  const safeModelSlug = modelSlug || '';
  const canonicalPublicModelUrl = (safeCatSlug && safeModelSlug)
    ? `https://www.stihldecoder.nl${isDe ? '/de' : ''}/${safeCatSlug}/${safeModelSlug}/`
    : `https://www.stihldecoder.nl${isDe ? '/de/' : '/'}`;
  const rawShareUrl = data.shareUrl || data.share?.share_url || null;
  const publicUrl = rawShareUrl
    ? (String(rawShareUrl).startsWith('http') ? String(rawShareUrl) : `https://www.stihldecoder.nl${rawShareUrl}`)
    : canonicalPublicModelUrl;
  const qrTargetUrl = publicUrl;
  const qrUrl = `https://www.stihldecoder.nl/#qr=${encodeURIComponent(publicUrl)}`;
  const qrSvg = renderQrSvg(qrTargetUrl, 112);

  // Safe recommendations
  const recommendations = data.recommendations || buildModelRecommendations(
    { model_slug: modelSlug, model_name: model, category: categoryStr, series_code: resolvedSeriesCode },
    effectiveTechnicalSpecs,
    { compatibilityEvidence: (data.publicEvidenceFacts && data.publicEvidenceFacts.length > 0) ? data.publicEvidenceFacts : (data.compatibilityEvidence || facts) }
  );

  return {
    locale: isDe ? 'de' : 'nl',
    serial: hasSerial ? serial : null,
    hasSerial,
    serialStatus,
    formattedSerial,
    passportMode,
    model,
    variant: enteredVariant,
    variantUnconfirmed,
    condition: conditionGrade,
    modelSlug,
    seriesCode: resolvedSeriesCode,
    canonicalModelName,
    officialProductName,
    exactModel: exactModel || (isOfficialAnchor ? officialProductName : null),
    probableModelSeries: probableModelSeries || null,
    supportedRange: supportedRange || null,
    suggestionOnly: isSupportedRangeSuggestion,
    individualOfficialVerification: Boolean(isOfficialAnchor),
    identityStatus,
    identityTitle,
    identityLabel,
    identityExplanation,
    category: categoryStr,
    categorySlug: catSlug,
    isChainsaw: catSlug === CATEGORY_TYPES.CHAINSAW || catSlug === CATEGORY_TYPES.ACCU_CHAINSAW,
    country,
    years,
    buildYear,
    buildYearText,
    buildYearSource,
    buildYearSourceLabel,
    ownerBuildYear,
    verifiedBuildYear,
    estimatedBuildYear,
    purchaseYear,
    purchaseYearText,
    productionPeriodStart: productionStart,
    productionPeriodEnd: productionEnd,
    productionPeriodText,
    ownerBuildYearDiffers,
    yearWarnings,
    driveClassification,
    driveContextLabel,
    technicalSpecs: effectiveTechnicalSpecs,
    technicalSpecRows,
    hasTechnicalSpecs,
    revisionAmbiguity: centralResolved?.revisionAmbiguity || data.revisionAmbiguity || null,
    revisionSummary: centralResolved?.revisionSummary || data.revisionSummary || null,
    repairIntelligence: centralResolved?.repairIntelligence || null,
    variantIntelligence: decodeStihlVariant(enteredVariant || model, { category: categoryStr, model_name: model, slug: modelSlug, drive_type: baseDriveClassification?.drive_type }, { locale: isDe ? 'de-DE' : 'nl-NL' }),
    theftCheck,
    stopHelingAction: isDe ? null : {
      url: 'https://www.stopheling.nl/',
      cleanSerial: stopHelingCleanSerial,
      checkedBefore: Boolean(theftCheck?.userSelfReported),
      buttonLabel: theftCheck?.userSelfReported ? 'Opnieuw controleren' : 'Controleer nu via StopHeling',
      disclaimer: 'Een negatieve zoekuitslag is geen garantie dat de machine niet gestolen is.'
    },
    evidenceStatuses,
    evidenceClassSummary,
    publicUrl,
    canonicalPublicModelUrl,
    qrTargetUrl,
    qrUrl,
    qrSvg,
    recommendations,
    publicEvidenceFacts: facts,
    publicEvidenceFields: evidenceFields
  };
}

// Year labels for the Dutch and German passport versions. The labels only
// describe the source of a year; they never upgrade it to official evidence.
export const PASSPORT_YEAR_LABELS = Object.freeze({
  nl: {
    buildYear: 'Bouwjaar',
    purchaseYear: 'Aankoopjaar',
    source: 'Bron',
    ownerDeclared: 'Door eigenaar opgegeven',
    official: 'Officieel geverifieerd',
    estimated: 'Afgeleid of geschat',
    productionPeriod: 'Gedocumenteerde productieperiode',
    purchaseSource: 'Door gebruiker opgegeven',
    notProvided: 'Niet opgegeven',
    notDetermined: 'Niet vastgesteld'
  },
  de: {
    buildYear: 'Baujahr',
    purchaseYear: 'Kaufjahr',
    source: 'Quelle',
    ownerDeclared: 'Vom Eigentümer angegeben',
    official: 'Offiziell verifiziert',
    estimated: 'Abgeleitet oder geschätzt',
    productionPeriod: 'Dokumentierter Produktionszeitraum',
    purchaseSource: 'Vom Benutzer angegeben',
    notProvided: 'Nicht angegeben',
    notDetermined: 'Nicht festgestellt'
  }
});

// Phase 79: Shared-image evidence states. A shared passport must never claim a
// stronger evidence level than the stored data justifies.
export const PASSPORT_EVIDENCE_STATES = {
  MODEL_ONLY: 'MODEL_ONLY',
  MODEL_CONFIRMED: 'MODEL_CONFIRMED',
  VARIANT_UNCONFIRMED: 'VARIANT_UNCONFIRMED',
  USER_CONFIRMED_MODEL: 'USER_CONFIRMED_MODEL',
  SERIAL_UNVERIFIED: 'SERIAL_UNVERIFIED',
  SERIAL_OFFICIAL: 'SERIAL_OFFICIAL'
};

export const PASSPORT_EVIDENCE_LABELS = {
  MODEL_ONLY: 'Alleen model bekend',
  MODEL_CONFIRMED: 'Model bevestigd (zonder geverifieerd serienummer)',
  VARIANT_UNCONFIRMED: 'Basismodel bevestigd · uitvoering niet afzonderlijk bevestigd',
  USER_CONFIRMED_MODEL: 'Model door gebruiker opgegeven',
  SERIAL_UNVERIFIED: 'Serienummer aanwezig, niet officieel bevestigd',
  SERIAL_OFFICIAL: 'Serienummer officieel geverifieerd'
};

export const PASSPORT_EVIDENCE_BADGES = {
  MODEL_ONLY: 'ALLEEN MODEL BEKEND',
  MODEL_CONFIRMED: 'MODEL BEVESTIGD',
  VARIANT_UNCONFIRMED: 'UITVOERING ONBEVESTIGD',
  USER_CONFIRMED_MODEL: 'MODEL DOOR GEBRUIKER',
  SERIAL_UNVERIFIED: 'SERIENUMMER NIET BEVESTIGD',
  SERIAL_OFFICIAL: 'OFFICIEEL GEVERIFIEERD'
};

export const MASKED_SERIAL_TEXT = '•••••••••  (afgeschermd)';
export const PASSPORT_EXPORT_BRAND = 'Gemaakt met STIHLDecoder.nl';
export const PASSPORT_EXPORT_DISCLAIMER = 'Geen eigendomsbewijs. Gebaseerd op door jou opgegeven gegevens en openbare modelinformatie.';

export const PASSPORT_EVIDENCE_LABELS_DE = {
  MODEL_ONLY: 'Nur Modell bekannt',
  MODEL_CONFIRMED: 'Modell bestätigt (ohne geprüfte Seriennummer)',
  VARIANT_UNCONFIRMED: 'Basismodell bestätigt · Ausführung nicht gesondert bestätigt',
  USER_CONFIRMED_MODEL: 'Modell vom Benutzer angegeben',
  SERIAL_UNVERIFIED: 'Seriennummer vorhanden, nicht offiziell bestätigt',
  SERIAL_OFFICIAL: 'Seriennummer offiziell verifiziert'
};

export const PASSPORT_EVIDENCE_BADGES_DE = {
  MODEL_ONLY: 'NUR MODELL BEKANNT',
  MODEL_CONFIRMED: 'MODELL BESTÄTIGT',
  VARIANT_UNCONFIRMED: 'AUSFÜHRUNG UNBESTÄTIGT',
  USER_CONFIRMED_MODEL: 'MODELL DURCH BENUTZER',
  SERIAL_UNVERIFIED: 'SERIENNUMMER NICHT BESTÄTIGT',
  SERIAL_OFFICIAL: 'OFFIZIELL VERIFIZIERT'
};

export const MASKED_SERIAL_TEXT_DE = '•••••••••  (ausgeblendet)';
export const PASSPORT_EXPORT_BRAND_DE = 'Erstellt mit STIHLDecoder.nl/de/';
export const PASSPORT_EXPORT_DISCLAIMER_DE = 'Kein Eigentumsnachweis. Basierend auf Ihren Angaben und öffentlichen Modellinformationen.';

export function resolvePassportEvidenceState(passport = {}) {
  if (passport.passportMode === 'OFFICIAL_SERIAL_VERIFIED' || passport.serialStatus === 'SERIAL_OFFICIALLY_VERIFIED') {
    return PASSPORT_EVIDENCE_STATES.SERIAL_OFFICIAL;
  }
  if (passport.variantUnconfirmed || passport.identityStatus === 'VARIANT_UNCONFIRMED') {
    return PASSPORT_EVIDENCE_STATES.VARIANT_UNCONFIRMED;
  }
  if (passport.hasSerial) {
    return PASSPORT_EVIDENCE_STATES.SERIAL_UNVERIFIED;
  }
  if (passport.identityStatus === 'EXACT_MODEL_IDENTIFIED' || passport.identityStatus === 'MODEL_CONFIRMED') {
    return PASSPORT_EVIDENCE_STATES.MODEL_ONLY;
  }
  return PASSPORT_EVIDENCE_STATES.USER_CONFIRMED_MODEL;
}

/**
 * Pure export model for the shareable PNG. Kept free of DOM access so the
 * privacy and evidence rules can be verified in Node.
 * Default: the serial number is masked on the shared image.
 */
export function buildPassportExportModel(data = {}, options = {}) {
  const isDe = isGermanLocale(options?.locale || data?.locale);
  const passport = buildPassportViewModel(isDe && !data?.locale ? { ...data, locale: 'de' } : data, options.database || null);
  const yearLabels = PASSPORT_YEAR_LABELS[isDe ? 'de' : 'nl'];
  const showSerial = options.showSerial === true && passport.hasSerial;
  const serialMasked = passport.hasSerial && !showSerial;
  const evidenceState = resolvePassportEvidenceState(passport);
  const safeModelSlug = String(passport.modelSlug || 'model')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'model';
  const dateStamp = new Date().toISOString().slice(0, 10);

  return {
    locale: isDe ? 'de' : 'nl',
    passport,
    simplePassport: options.simplePassport === true,
    model: passport.model,
    modelTitle: passport.model.startsWith('STIHL') ? passport.model : `STIHL ${passport.model}`,
    identityLine: `${passport.identityTitle}: ${passport.identityLabel}`,
    evidenceState,
    evidenceLabel: (isDe ? PASSPORT_EVIDENCE_LABELS_DE : PASSPORT_EVIDENCE_LABELS)[evidenceState],
    evidenceBadge: (isDe ? PASSPORT_EVIDENCE_BADGES_DE : PASSPORT_EVIDENCE_BADGES)[evidenceState],
    hasSerial: passport.hasSerial,
    showSerial,
    serialMasked,
    serialText: !passport.hasSerial
      ? (isDe ? 'Noch nicht hinzugefügt' : 'Nog niet toegevoegd')
      : (showSerial ? passport.formattedSerial : (isDe ? MASKED_SERIAL_TEXT_DE : MASKED_SERIAL_TEXT)),
    serialCaption: serialMasked
      ? (isDe ? 'Seriennummer auf diesem Bild bewusst ausgeblendet' : 'Serienummer bewust verborgen op deze afbeelding')
      : '',
    originText: serialMasked
      ? (isDe ? 'Auf diesem Bild ausgeblendet' : 'Afgeschermd op deze afbeelding')
      : passport.country,
    yearsText: passport.years,
    buildYearText: passport.buildYearText,
    buildYearSourceText: passport.buildYear
      ? `${yearLabels.source}: ${passport.buildYearSourceLabel}`
      : '',
    purchaseYearText: passport.purchaseYearText,
    ownerBuildYear: passport.ownerBuildYear,
    verifiedBuildYear: passport.verifiedBuildYear,
    ownerBuildYearDiffers: passport.ownerBuildYearDiffers,
    productionPeriodText: passport.productionPeriodText,
    yearWarnings: passport.yearWarnings || [],
    driveLabel: passport.driveClassification?.display_label || (isDe ? 'Nicht festgestellt' : 'Niet vastgesteld'),
    seriesCode: passport.seriesCode || null,
    specLines: (passport.technicalSpecRows || []).slice(0, 4),
    hasTechnicalSpecs: passport.hasTechnicalSpecs,
    technicalFallback: passport.identityExplanation,
    stopHelingUrl: isDe ? null : 'https://www.stopheling.nl/',
    evidenceStatuses: passport.evidenceStatuses,
    publicUrl: passport.publicUrl,
    qrUrl: passport.qrUrl,
    brandLine: isDe ? PASSPORT_EXPORT_BRAND_DE : PASSPORT_EXPORT_BRAND,
    disclaimer: isDe ? PASSPORT_EXPORT_DISCLAIMER_DE : PASSPORT_EXPORT_DISCLAIMER,
    filename: `STIHL_${isDe ? 'Maschinenpass' : 'Machinepaspoort'}_${safeModelSlug}_${dateStamp}.png`,
    pdfFilename: `STIHL_${isDe ? 'Maschinenpass' : 'Machinepaspoort'}_${safeModelSlug}_${dateStamp}.pdf`
  };
}

export function renderStihlPassportHtml(data, databaseOrResult = null, options = {}) {
  const isDe = isGermanLocale(options?.locale || data?.locale);
  const effectiveData = isDe && !data?.locale ? { ...data, locale: 'de' } : data;
  const passport = buildPassportViewModel(effectiveData, databaseOrResult);
  const {
    serial,
    hasSerial,
    formattedSerial,
    passportMode,
    model,
    canonicalModelName,
    seriesCode,
    identityTitle,
    identityLabel,
    identityExplanation,
    country,
    buildYearText,
    buildYearSourceLabel,
    ownerBuildYearDiffers,
    ownerBuildYear,
    verifiedBuildYear,
    purchaseYearText,
    productionPeriodText,
    yearWarnings,
    driveClassification,
    driveContextLabel,
    technicalSpecRows,
    hasTechnicalSpecs,
    theftCheck,
    recommendations
  } = passport;

  const isSelfReported = theftCheck.userSelfReported || theftCheck.status === 'USER_REPORTED_CLEAN';
  const statusTone = isSelfReported
    ? 'bg-neutral-900 border-neutral-700 text-neutral-300'
    : 'bg-neutral-900 border-neutral-800 text-neutral-400';

  let badgeText = isDe ? 'Übersicht' : 'Indicatief overzicht';
  if (passportMode === 'OFFICIAL_SERIAL_VERIFIED') {
    badgeText = isDe ? '✓ Offiziell STIHL' : '✓ Officieel STIHL';
  } else if (passportMode === 'MODEL_ONLY') {
    badgeText = isDe ? 'Modellpass' : 'Modelpaspoort';
  } else if (isSelfReported) {
    badgeText = isDe ? 'Selbst gemeldet' : 'Zelf gerapporteerd';
  }

  const recommendationsHtml = renderPassportRecommendationSlotsHtml(recommendations);
  const supportedRangeNoteHtml = passport.supportedRange && passport.suggestionOnly
    ? `<div class="bg-amber-500/10 border border-amber-500/30 rounded-xl p-3 text-2xs text-amber-200 leading-relaxed space-y-1" data-passport-supported-range="true">
        <div class="font-bold">${isDe ? 'Unterstützte Seriennummernreihe (Modellvorschlag)' : 'Onderbouwde serienummerreeks (modelsuggestie)'}</div>
        <div>${isDe ? 'Bereich' : 'Bereik'}: ${escapeHtml(passport.supportedRange.serialStart || '')} – ${escapeHtml(passport.supportedRange.serialEnd || '')} · ${escapeHtml(String(passport.supportedRange.positiveControlPoints ?? 0))} ${isDe ? 'Kontrollpunkte' : 'controlepunten'} · ${escapeHtml(passport.supportedRange.evidenceDate || '')}</div>
        <div>${isDe ? 'Keine individuelle STIHL-Verifizierung. Kein exaktes Baujahr aus der Reihe abgeleitet.' : 'Geen individuele STIHL-verificatie. Geen exact bouwjaar afgeleid uit de reeks.'}</div>
      </div>`
    : '';

  const theftSectionHtml = isDe
    ? `<div class="p-3 rounded-xl border border-neutral-800 bg-neutral-900/60 space-y-1.5" data-de-theft-note="true">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="text-2xs font-bold uppercase tracking-wider text-neutral-300">Diebstahl- &amp; Herkunftshinweis (Deutschland)</span>
          ${hasSerial ? `<button type="button" data-passport-copy-serial="${serial}" class="px-2.5 py-1 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border border-neutral-700 text-2xs font-bold cursor-pointer">Seriennummer kopieren</button>` : ''}
        </div>
        <p class="text-3xs text-neutral-400 leading-relaxed">In Deutschland existiert kein allgemeines öffentliches Online-Register für gestohlene Motorgeräte wie das niederländische StopHeling. Prüfen Sie beim Gebrauchtkauf Kaufbeleg, Typenschild und wenden Sie sich im Verdachtsfall an Ihre örtliche Polizeidienststelle.</p>
      </div>`
    : (hasSerial ? `
        <div class="p-3 rounded-xl border ${statusTone} space-y-2">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2.5">
              <span class="text-lg">${isSelfReported ? '📋' : '🛡️'}</span>
              <div>
                <span class="text-2xs font-bold uppercase tracking-wider block">Stop Heling Status</span>
                <span class="text-xs font-semibold text-neutral-200">${theftCheck.statusLabel}</span>
              </div>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <button type="button" data-passport-copy-serial="${serial}" class="px-2.5 py-1.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border border-neutral-700 text-2xs font-bold cursor-pointer">
                Kopieer serienummer
              </button>
              <a href="https://www.stopheling.nl/" target="_blank" rel="noopener noreferrer" data-passport-stopheling-link="true" onclick="this.textContent='Opnieuw controleren ↗'; this.dataset.checked='true';" class="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-2xs font-bold transition no-underline">
                ${passport.stopHelingAction?.buttonLabel || 'Controleer nu via StopHeling'} ↗
              </a>
            </div>
          </div>
          <div class="flex flex-wrap items-center justify-between gap-2 text-3xs text-neutral-400">
            <span>${passport.stopHelingAction?.disclaimer || 'Een negatieve zoekuitslag is geen garantie dat de machine niet gestolen is.'}</span>
            <a href="https://www.stopheling.nl/" target="_blank" rel="noopener noreferrer" class="font-mono text-blue-300 underline">https://www.stopheling.nl/</a>
          </div>
        </div>
      ` : `
        <div class="p-3 rounded-xl border border-neutral-800 bg-neutral-900/60 flex flex-wrap items-center justify-between gap-2">
          <div class="text-3xs text-neutral-400">
            <span class="font-bold text-neutral-300 block">Diefstalcontrole via extern register (optioneel bij serienummer)</span>
            <span>Een negatieve zoekuitslag is geen garantie dat de machine niet gestolen is.</span>
          </div>
          <a href="https://www.stopheling.nl/" target="_blank" rel="noopener noreferrer" data-passport-stopheling-link="true" onclick="this.textContent='Opnieuw controleren ↗'; this.dataset.checked='true';" class="px-3 py-1.5 rounded-lg bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 border border-blue-500/40 text-2xs font-bold transition no-underline">
            ${passport.stopHelingAction?.buttonLabel || 'Controleer nu via StopHeling'} ↗
          </a>
        </div>
      `);

  return `
    <div id="stihl-passport-card" class="bg-neutral-950 border border-neutral-800 rounded-2xl p-7 text-white font-sans max-w-xl mx-auto my-6 shadow-2xl relative overflow-hidden space-y-4">
      <div class="absolute top-0 right-0 w-48 h-48 bg-orange-600/10 rounded-full blur-3xl pointer-events-none"></div>

      <!-- Header -->
      <div class="flex justify-between items-start border-b border-neutral-800/80 pb-4">
        <div>
          <span class="text-2xs font-mono uppercase tracking-widest text-orange-500 font-bold block">${isDe ? (passportMode === 'MODEL_ONLY' ? 'STIHL Modellpass' : 'STIHL Maschinenpass') : (passportMode === 'MODEL_ONLY' ? 'STIHL Modelpaspoort' : 'STIHL Machinepaspoort')}</span>
          <h2 class="text-2xl font-black tracking-tight text-white mt-0.5">${model.startsWith('STIHL') ? model : `STIHL ${model}`}</h2>
          ${passport.variant && !String(model).toUpperCase().includes(String(passport.variant).toUpperCase()) ? `
            <span class="text-2xs ${passport.variantUnconfirmed ? 'text-amber-300' : 'text-emerald-400'} font-mono block">
              ${isDe ? 'Ausführung' : 'Uitvoering'}: ${passport.variant}${passport.variantUnconfirmed ? (isDe ? ' (nicht gesondert bestätigt)' : ' (niet afzonderlijk bevestigd)') : ''}
            </span>
          ` : ''}
          ${canonicalModelName && canonicalModelName !== model.toUpperCase() ? `
            <span class="text-2xs text-orange-400 font-mono block">${isDe ? 'Kanonische Basis' : 'Canonieke basis'}: STIHL ${canonicalModelName}</span>
          ` : ''}
        </div>
        <span class="bg-orange-500/20 text-orange-400 border border-orange-500/30 px-3 py-1 rounded-full text-2xs font-black tracking-wider">
          ${badgeText}
        </span>
      </div>

      ${theftSectionHtml}
      ${supportedRangeNoteHtml}

      <!-- Grid with Category Specifications -->
      <div class="grid grid-cols-2 gap-3 text-xs">
        <div class="bg-neutral-900/90 p-3 rounded-xl border border-neutral-800">
          <span class="text-2xs text-neutral-400 block font-medium">${isDe ? 'Modell' : 'Model'}</span>
          <span class="text-sm font-bold text-white">${model}</span>
        </div>
        <div class="bg-neutral-900/90 p-3 rounded-xl border border-neutral-800" data-serial="${serial || ''}">
          <div class="flex justify-between items-center mb-0.5">
            <span class="text-2xs text-neutral-400 block font-medium">${isDe ? 'Seriennummer' : 'Serienummer'}</span>
            ${!hasSerial ? `
              <a href="${isDe ? '/de/maschinenpass/' : '/stihl-paspoort/'}" class="text-3xs text-orange-400 hover:text-orange-300 font-bold underline">${isDe ? 'Seriennummer hinzufügen' : 'Serienummer toevoegen'}</a>
            ` : ''}
          </div>
          <span class="font-mono text-base font-bold ${hasSerial ? 'text-white' : 'text-neutral-300'} tracking-wider">${formattedSerial}</span>
        </div>
        <div class="bg-neutral-900/90 p-3 rounded-xl border border-neutral-800">
          <span class="text-2xs text-neutral-400 block font-medium">${isDe ? 'Herkunft / Werk' : 'Herkomst / Fabriek'}</span>
          <span class="text-sm font-bold text-white">${country}</span>
          ${hasSerial && passport.evidenceStatuses?.factoryLocation ? `<span class="text-3xs text-neutral-400 block mt-0.5">${passport.evidenceStatuses.factoryLocation.verified ? (isDe ? 'Offiziell bestätigt' : 'Officieel bevestigd') : (isDe ? 'Abgeleitete Werkcode-Angabe (nicht individuell bestätigt)' : 'Afgeleide regelindicatie (niet individueel officieel bevestigd)')}</span>` : ''}
        </div>
        <div class="bg-neutral-900/90 p-3 rounded-xl border border-neutral-800">
          <span class="text-2xs text-neutral-400 block font-medium">${isDe ? 'Baujahr' : 'Bouwjaar'}</span>
          <span class="text-sm font-bold text-orange-400 block">${buildYearText}</span>
          <span class="text-2xs text-neutral-300 block mt-0.5">${isDe ? 'Quelle' : 'Bron'}: ${buildYearSourceLabel}</span>
          ${ownerBuildYearDiffers ? `
            <span class="text-2xs text-amber-300 block mt-1">${isDe ? `Offiziell verifiziert: ${verifiedBuildYear}. Vom Eigentümer: ${ownerBuildYear} (getrennt gespeichert).` : `Officieel geverifieerd: ${verifiedBuildYear}. Door eigenaar opgegeven: ${ownerBuildYear} (blijft apart bewaard).`}</span>
          ` : ''}
          ${productionPeriodText ? `
            <span class="text-2xs text-neutral-400 block mt-1">${isDe ? 'Produktionszeitraum' : 'Gedocumenteerde productieperiode'}: ${productionPeriodText}</span>
          ` : ''}
        </div>
        <div class="bg-neutral-900/90 p-3 rounded-xl border border-neutral-800">
          <span class="text-2xs text-neutral-400 block font-medium">${isDe ? 'Kaufjahr' : 'Aankoopjaar'}</span>
          <span class="text-sm font-bold text-white block">${purchaseYearText}</span>
          <span class="text-2xs text-neutral-500 block mt-0.5">${isDe ? 'Vom Benutzer angegeben' : 'Door gebruiker opgegeven'}</span>
        </div>
        ${yearWarnings.length ? `
          <div class="bg-amber-950/40 border border-amber-700/50 p-3 rounded-xl col-span-2 space-y-1">
            ${yearWarnings.map((warning) => `<span class="text-2xs text-amber-300 font-semibold block">⚠️ ${warning}</span>`).join('')}
          </div>
        ` : ''}
        <div class="bg-neutral-900/90 p-3 rounded-xl border border-neutral-800 col-span-2">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <span class="text-2xs text-neutral-400 block font-medium">${identityTitle}</span>
              <span class="text-sm font-bold text-white">${identityLabel}</span>
            </div>
            <div>
              <span class="text-2xs text-neutral-400 block font-medium">${isDe ? 'Seriennummernnachweis' : 'Serienummerbewijs'}</span>
              <span class="text-xs font-semibold text-neutral-200">${isDe ? (passport.evidenceStatuses?.serialVerification?.verified ? 'Seriennummer offiziell verifiziert' : 'Kein offizieller Seriennummernnachweis') : (passport.evidenceStatuses?.serialVerification?.label || 'Geen officiële serienummerverificatie')}</span>
            </div>
          </div>
        </div>
        ${seriesCode ? `
          <div class="bg-neutral-900/90 p-3 rounded-xl border border-neutral-800">
            <span class="text-2xs text-neutral-400 block font-medium">${isDe ? 'Baureihe (Seriecode)' : 'Modelreeks (Seriecode)'}</span>
            <span class="font-mono text-sm font-bold text-white">Serie ${seriesCode}</span>
          </div>
        ` : ''}
        <div class="bg-neutral-900/90 p-3 rounded-xl border border-neutral-800 ${seriesCode ? '' : 'col-span-2'}">
          <span class="text-2xs text-neutral-400 block font-medium">${isDe ? 'Antriebsart' : 'Aandrijvingstype'}</span>
          <span class="text-sm font-bold text-white">${driveClassification?.display_label || (isDe ? 'Nicht festgestellt' : 'Niet vastgesteld')}</span>
          ${driveContextLabel ? `<span class="text-2xs text-neutral-400 block mt-1">${driveContextLabel}</span>` : ''}
        </div>
        <div class="bg-neutral-900/90 p-3 rounded-xl border border-neutral-800 col-span-2">
          <div>
            <span class="text-2xs text-neutral-400 block font-medium">${hasTechnicalSpecs ? (isDe ? 'Technische Daten' : 'Technische specificaties') : (isDe ? 'Status technische Daten' : 'Technische specificatiesstatus')}</span>
            ${hasTechnicalSpecs
              ? `<div class="space-y-1 mt-1">${technicalSpecRows.map((row) => `<span class="text-sm font-bold text-orange-300 font-mono block">${row}</span>`).join('')}</div>`
              : `<span class="text-sm font-semibold text-neutral-300">${identityExplanation}</span>`}
            ${passport.evidenceClassSummary ? `
              <div class="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-2" data-passport-evidence-classes="true">
                ${[['official_verified', 'border-emerald-700/40 bg-emerald-950/20 text-emerald-200'], ['other_reliable_evidence', 'border-sky-700/40 bg-sky-950/20 text-sky-200'], ['not_established', 'border-neutral-700 bg-neutral-900 text-neutral-300']].map(([key, cls]) => {
                  const bucket = passport.evidenceClassSummary[key];
                  const title = isDe ? bucket.labelDe : bucket.labelNl;
                  const items = (bucket.items && bucket.items.length) ? bucket.items : (bucket.emptyLabel ? [bucket.emptyLabel] : []);
                  return `<div class="rounded-lg border ${cls} p-2.5" data-passport-evidence-class="${key}"><span class="text-2xs font-bold block mb-1">${title}</span>${items.map((item) => `<span class="block text-2xs text-neutral-300">• ${item}</span>`).join('')}</div>`;
                }).join('')}
              </div>
              <p class="text-3xs text-neutral-400 mt-1.5" data-passport-manual-scope-note="true">${passport.evidenceClassSummary.manualVerificationNote}</p>
            ` : ''}
            ${passport.revisionAmbiguity ? `
              <div class="mt-2 p-2.5 rounded-lg bg-amber-950/30 border border-amber-500/30 text-2xs text-amber-200 space-y-1">
                <span class="font-bold block">${isDe ? 'Mehrere offizielle Motorrevisionen dokumentiert:' : 'Meerdere officiële motorrevisies gedocumenteerd:'}</span>
                <span>${passport.revisionAmbiguity.explanation}</span>
                ${passport.revisionAmbiguity.options.map((o) => `<span class="block font-mono text-amber-300">• ${o.label} (${o.sourceDocumentId})</span>`).join('')}
              </div>
            ` : (passport.revisionSummary ? `<span class="text-3xs text-neutral-400 block mt-1.5">${passport.revisionSummary}</span>` : '')}
            ${passport.variantIntelligence?.features?.length ? `
              <div class="mt-2 p-2.5 rounded-lg bg-neutral-900 border border-neutral-800 text-2xs text-neutral-300 space-y-1" data-passport-variant-intel="wave4">
                <span class="font-bold text-white block">${isDe ? 'Ausführungs-Kennung' : 'Uitvoering-aanduiding'} (${passport.variantIntelligence.variant_name}):</span>
                ${passport.variantIntelligence.features.map((f) => `<span class="block">• <strong class="text-orange-300">${f.code}:</strong> ${f.label}</span>`).join('')}
                ${passport.variantIntelligence.inheritance_note ? `<span class="block text-3xs text-amber-300/90 mt-1">${passport.variantIntelligence.inheritance_note}</span>` : ''}
              </div>
            ` : ''}
            ${(() => {
              const ri = passport.repairIntelligence || {};
              const regKits = (passport.modelSlug && SERVICE_KITS_REGISTRY?.by_model_slug?.[passport.modelSlug]) || [];
              const mergedKits = [...(ri.service_kits || [])];
              for (const rk of regKits) {
                if (!mergedKits.some(k => k.part_number === rk.part_number && k.kit_number === rk.kit_number)) {
                  mergedKits.push(rk);
                }
              }
              const hasRi = Boolean(
                ri.valve_clearance_mm ||
                (ri.tightening_torques && ri.tightening_torques.length) ||
                mergedKits.length ||
                passport.technicalSpecs?.carburetor_type ||
                passport.technicalSpecs?.ignition_air_gap_mm
              );
              if (!hasRi) return '';
              const parts = [];
              if (passport.technicalSpecs?.carburetor_type) parts.push(`${isDe ? 'Vergaser' : 'Carburateur'}: ${passport.technicalSpecs.carburetor_type}`);
              if (passport.technicalSpecs?.ignition_air_gap_mm) parts.push(`${isDe ? 'Luftspalt Zündung' : 'Luchtspleet'}: ${passport.technicalSpecs.ignition_air_gap_mm}`);
              if (ri.valve_clearance_mm) parts.push(`${isDe ? 'Ventilspiel' : 'Klepspeling'}: ${ri.valve_clearance_mm}`);
              if (ri.tightening_torques?.length) parts.push(`${isDe ? 'Anziehdrehmomente' : 'Aanhaalmomenten'} (${ri.tightening_torques.length}, ${isDe ? 'z. B.' : 'bijv.'} ${ri.tightening_torques[0].fastener}: ${ri.tightening_torques[0].torque_nm} Nm)`);
              if (mergedKits.length) parts.push(`${isDe ? 'Wartungsset (OEM)' : 'Complete Onderhoudsset (OEM)'}: ${mergedKits.map(k => k.kit_number ? `Service Kit ${k.kit_number}${k.part_number ? ` (${k.part_number})` : ''}` : k.part_number).filter(Boolean).slice(0, 2).join(', ')}`);
              return `
                <div class="mt-2 p-2.5 rounded-lg bg-neutral-900 border border-neutral-800 text-2xs text-neutral-300 space-y-1" data-passport-repair-intel="wave5">
                  <div class="flex items-center justify-between gap-2">
                    <span class="font-bold text-white">🔧 ${isDe ? 'Einstell- &amp; Werkstattübersicht' : 'Afstel- &amp; Werkplaatsoverzicht'}</span>
                    ${passport.canonicalPublicModelUrl ? `<a href="${passport.canonicalPublicModelUrl}${isDe ? '#reparatur-daten' : '#reparatie-gegevens'}" class="text-orange-400 hover:underline font-semibold">${isDe ? 'Alle Werkstattdaten' : 'Volledige werkplaatsdata'} →</a>` : ''}
                  </div>
                  ${parts.map((line) => `<span class="block text-neutral-300">• ${line}</span>`).join('')}
                </div>
              `;
            })()}
          </div>
        </div>
      </div>

      <!-- Recommendation Slots Foundation (Phase 47) -->
      ${recommendationsHtml}

      <!-- Footer with Unobscured Domain and QR Code -->
      <div class="flex justify-between items-center border-t border-neutral-800/80 pt-3 text-3xs text-neutral-400 gap-4">
        <div class="space-y-0.5">
          <p class="font-semibold text-neutral-300">${isDe ? 'Unabhängiger STIHL Maschinenpass auf Basis geprüfter Daten' : 'Onafhankelijk STIHL machinepaspoort op basis van geverifieerde gegevens'}</p>
          <span class="font-mono font-black text-orange-500 text-sm block">${isDe ? 'www.stihldecoder.nl/de/' : 'www.stihldecoder.nl'}</span>
          <p class="text-neutral-500 text-3xs">${isDe ? 'QR-Code für Modellseite oder Prüfbericht scannen' : 'Scan QR-code voor de modelpagina of het live controlerapport'}</p>
        </div>
        <div class="flex-shrink-0 flex items-center gap-2">
          <div class="rounded-lg border border-neutral-700 bg-white p-1 shadow-md">${passport.qrSvg}</div>
        </div>
      </div>
    </div>
  `;
}

function fitCanvasText(ctx, text, maxWidth, baseFont, minSize = 11) {
  const source = String(text || '');
  const sizeMatch = baseFont.match(/(\d+)px/);
  const baseSize = sizeMatch ? Number(sizeMatch[1]) : 16;
  const fontFor = (px) => baseFont.replace(/\d+px/, `${px}px`);
  let size = baseSize;
  ctx.font = fontFor(size);
  while (size > minSize && ctx.measureText(source).width > maxWidth) {
    size -= 1;
    ctx.font = fontFor(size);
  }
  let value = source;
  if (ctx.measureText(value).width > maxWidth) {
    while (value.length > 4 && ctx.measureText(`${value}…`).width > maxWidth) {
      value = value.slice(0, -1);
    }
    value = `${value}…`;
  }
  return value;
}

export function downloadStihlPassportImage(data, options = {}) {
  if (typeof document === 'undefined') return;

  const exportModel = buildPassportExportModel(data, options);
  const { passport } = exportModel;
  const theftCheck = passport.theftCheck || {
    userSelfReported: false,
    checkedAt: new Date().toLocaleDateString('nl-NL', { day: '2-digit', month: '2-digit', year: 'numeric' }),
    statusLabel: exportModel.hasSerial ? 'Niet gecontroleerd via StopHeling' : 'Niet gecontroleerd (geen serienummer)'
  };

  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = 900;
  const ctx = canvas.getContext('2d');

  if (!ctx) return;

  function renderCanvasAndDownload() {
    // Background
    ctx.fillStyle = '#0a0a0a';
    ctx.fillRect(0, 0, 1200, 900);

    // Top Accent Bar
    ctx.fillStyle = '#ea580c';
    ctx.fillRect(0, 0, 1200, 12);

    // Header
    ctx.fillStyle = '#f97316';
    ctx.font = 'bold 22px monospace';
    ctx.fillText(exportModel.locale === 'de' ? 'STIHL MASCHINENPASS' : 'STIHL MACHINEPASPOORT', 60, 70);

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 44px sans-serif';
    ctx.fillText(fitCanvasText(ctx, exportModel.modelTitle, 700, '900 44px sans-serif', 26), 60, 126);

    ctx.fillStyle = '#a3a3a3';
    ctx.font = '16px sans-serif';
    ctx.fillText(fitCanvasText(ctx, exportModel.identityLine, 700, '16px sans-serif', 12), 60, 154);

    // Evidence-status badge (right aligned, never stronger than the stored data)
    ctx.font = 'bold 15px sans-serif';
    const badgeText = exportModel.evidenceBadge;
    const badgeWidth = Math.min(Math.max(ctx.measureText(badgeText).width + 40, 240), 350);
    const badgeX = 1140 - badgeWidth;
    ctx.fillStyle = '#ea580c33';
    ctx.fillRect(badgeX, 46, badgeWidth, 44);
    ctx.fillStyle = '#fb923c';
    ctx.fillText(badgeText, badgeX + 20, 74);

    // Compact Marktplaats-ready passport: identity verification is independent
    // of the separate, optional StopHeling check.
    if (exportModel.simplePassport || exportModel.locale === 'de') {
      ctx.fillStyle = '#171717';
      ctx.fillRect(60, 176, 1080, 76);
      ctx.fillStyle = '#a3a3a3';
      ctx.font = 'bold 15px sans-serif';
      ctx.fillText(exportModel.locale === 'de' ? 'MODELLIDENTIFIKATION' : 'MODELIDENTIFICATIE', 90, 206);
      ctx.fillStyle = '#ffffff';
      ctx.font = '600 19px sans-serif';
      ctx.fillText(fitCanvasText(ctx, exportModel.evidenceLabel, 980, '600 19px sans-serif', 15), 90, 236);
      // A voluntary check must be distinguished from an independently verified result.
      if (exportModel.locale !== 'de' && theftCheck.userSelfReported === true) {
        ctx.fillStyle = '#fbbf24';
        ctx.font = '15px sans-serif';
        ctx.fillText('StopHeling: door gebruiker zelf gecontroleerd (niet geverifieerd)', 90, 248);
      }
    } else {
    // Stop Heling Banner Box
    ctx.fillStyle = '#171717';
    ctx.fillRect(60, 176, 1080, 76);
    ctx.fillStyle = '#a3a3a3';
    ctx.font = 'bold 15px sans-serif';
    ctx.fillText('STOP HELING DIEFSTALCONTROLE STATUS', 90, 206);
    ctx.fillStyle = '#ffffff';
    ctx.font = '600 20px sans-serif';
    ctx.fillText(
      fitCanvasText(
        ctx,
        exportModel.hasSerial ? theftCheck.statusLabel : 'Niet van toepassing (geen serienummer geregistreerd)',
        720,
        '600 20px sans-serif',
        13
      ),
      90,
      236
    );
    ctx.fillStyle = '#737373';
    ctx.font = '15px monospace';
    ctx.fillText(exportModel.hasSerial ? `Datum: ${theftCheck.checkedAt || '—'}` : 'Status: Geen serienummer', 880, 212);

    }
    
    // Card grid: serial number (masked by default) & origin
    ctx.fillStyle = '#171717';
    ctx.fillRect(60, 268, 525, 132);
    ctx.fillStyle = '#a3a3a3';
    ctx.font = '16px sans-serif';
    ctx.fillText('Serienummer', 90, 300);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 34px monospace';
    ctx.fillText(fitCanvasText(ctx, exportModel.serialText, 455, 'bold 34px monospace', 20), 90, 352);
    if (exportModel.serialCaption) {
      ctx.fillStyle = '#f59e0b';
      ctx.font = '13px sans-serif';
      ctx.fillText(fitCanvasText(ctx, exportModel.serialCaption, 455, '13px sans-serif', 10), 90, 380);
    }

    ctx.fillStyle = '#171717';
    ctx.fillRect(615, 268, 525, 132);
    ctx.fillStyle = '#a3a3a3';
    ctx.font = '16px sans-serif';
    ctx.fillText(exportModel.locale === 'de' ? 'Herkunft / Werk' : 'Herkomst / Fabriek', 645, 300);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText(fitCanvasText(ctx, exportModel.originText, 455, 'bold 26px sans-serif', 16), 645, 352);

    // Card grid: build year & purchase year. They stay separate on the image.
    ctx.fillStyle = '#171717';
    ctx.fillRect(60, 416, 525, 132);
    ctx.fillStyle = '#a3a3a3';
    ctx.font = '16px sans-serif';
    ctx.fillText(exportModel.locale === 'de' ? 'Baujahr' : 'Bouwjaar', 90, 448);
    ctx.fillStyle = '#fb923c';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText(fitCanvasText(ctx, exportModel.buildYearText, 455, 'bold 26px sans-serif', 15), 90, 500);
    ctx.fillStyle = '#d4d4d4';
    ctx.font = '14px sans-serif';
    ctx.fillText(fitCanvasText(ctx, exportModel.buildYearSourceText, 455, '14px sans-serif', 10), 90, 524);
    if (exportModel.ownerBuildYearDiffers) {
      ctx.fillStyle = '#fbbf24';
      ctx.font = '12px sans-serif';
      ctx.fillText(`${exportModel.locale === 'de' ? 'Offiziell' : 'Officieel'}: ${exportModel.verifiedBuildYear}`, 90, 542);
    }

    ctx.fillStyle = '#171717';
    ctx.fillRect(615, 416, 525, 132);
    ctx.fillStyle = '#a3a3a3';
    ctx.font = '16px sans-serif';
    ctx.fillText(exportModel.locale === 'de' ? 'Kaufjahr' : 'Aankoopjaar', 645, 448);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText(fitCanvasText(ctx, exportModel.purchaseYearText, 455, 'bold 26px sans-serif', 15), 645, 500);
    ctx.fillStyle = '#a3a3a3';
    ctx.font = '13px sans-serif';
    ctx.fillText(exportModel.locale === 'de' ? 'Vom Benutzer angegeben' : 'Door gebruiker opgegeven', 645, 524);

    // Technical specifications (fitted so every line stays inside the card)
    const technicalTop = (exportModel.yearWarnings && exportModel.yearWarnings.length) ? 574 : 564;
    const technicalHeight = 730 - technicalTop - 4;
    ctx.fillStyle = '#171717';
    ctx.fillRect(60, technicalTop, 1080, technicalHeight);
    ctx.fillStyle = '#a3a3a3';
    ctx.font = '16px sans-serif';
    ctx.fillText(
      exportModel.hasTechnicalSpecs
        ? (exportModel.locale === 'de' ? 'Technische Daten' : 'Technische specificaties')
        : (exportModel.locale === 'de' ? 'Status technische Daten' : 'Technische specificatiesstatus'),
      90,
      technicalTop + 32
    );
    ctx.fillStyle = '#fb923c';
    ctx.font = 'bold 14px sans-serif';
    ctx.fillText(fitCanvasText(ctx, `${exportModel.driveLabel}${exportModel.seriesCode ? ` • Serie ${exportModel.seriesCode}` : ''} • ${exportModel.evidenceLabel}`, 500, 'bold 14px sans-serif', 10), 600, technicalTop + 32);
    if (exportModel.yearWarnings && exportModel.yearWarnings.length) {
      ctx.fillStyle = '#fbbf24';
      ctx.font = 'bold 12px sans-serif';
      ctx.fillText(fitCanvasText(ctx, exportModel.yearWarnings[0], 1000, 'bold 12px sans-serif', 9), 90, 556);
    }
    ctx.fillStyle = '#fb923c';
    if (exportModel.hasTechnicalSpecs) {
      ctx.font = 'bold 20px monospace';
      exportModel.specLines.forEach((row, index) => {
        ctx.fillText(fitCanvasText(ctx, row, 1000, 'bold 20px monospace', 12), 90, technicalTop + 66 + (index * 26));
      });
    } else {
      ctx.font = '600 19px sans-serif';
      ctx.fillText(fitCanvasText(ctx, exportModel.technicalFallback, 1000, '600 19px sans-serif', 13), 90, technicalTop + 82);
    }

    // Footer Divider
    ctx.strokeStyle = '#262626';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(60, 730);
    ctx.lineTo(1140, 730);
    ctx.stroke();

    // Footer: brand mention, honest disclaimer, StopHeling reference and public domain
    ctx.fillStyle = '#f97316';
    ctx.font = 'bold 26px monospace';
    ctx.fillText(exportModel.brandLine, 60, 768);

    ctx.fillStyle = '#737373';
    ctx.font = '15px sans-serif';
    ctx.fillText(fitCanvasText(ctx, exportModel.disclaimer, 880, '15px sans-serif', 11), 60, 798);

    ctx.fillStyle = '#a3a3a3';
    ctx.font = '16px sans-serif';
    ctx.fillText(exportModel.locale === 'de' ? 'www.stihldecoder.nl/de/ — unabhängiger STIHL Maschinenpass' : 'www.stihldecoder.nl — onafhankelijk STIHL machinepaspoort', 60, 830);

    if (exportModel.stopHelingUrl) {
      ctx.fillStyle = '#93c5fd';
      ctx.font = 'bold 15px monospace';
      ctx.fillText(`StopHeling diefstalcontrole: ${exportModel.stopHelingUrl}`, 60, 860);
    }

    // Draw inline ISO QR Code directly onto canvas (zero external network/CORS dependency, never embeds PII/serial)
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(1000, 742, 140, 140);
    drawQrToCanvas(ctx, exportModel.publicUrl, 1006, 748, 128);

    const link = document.createElement('a');
    link.download = exportModel.filename;
    link.href = canvas.toDataURL('image/png');
    link.click();
  }

  renderCanvasAndDownload();
}

/**
 * Minimal, dependency-free PDF writer for the machine passport.
 * The PDF shows the same separated year facts as the HTML passport and the
 * PNG export. It never upgrades a user-provided year to an official one.
 */
function toPdfLiteral(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, '?')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

export function buildPassportPdfContent(data = {}, options = {}) {
  const exportModel = buildPassportExportModel(data, options);
  const isDe = exportModel.locale === 'de';
  const passport = exportModel.passport;
  const lines = [];
  const add = (text, { size = 11, font = 'F1', gapBefore = 0, gapAfter = 16 } = {}) => {
    lines.push({ text: String(text ?? ''), size, font, gapBefore, gapAfter });
  };

  add(isDe ? 'STIHL MASCHINENPASS' : 'STIHL MACHINEPASPOORT', { size: 18, font: 'F2', gapAfter: 8 });
  add(exportModel.modelTitle, { size: 24, font: 'F2', gapAfter: 8 });
  add(exportModel.identityLine, { size: 10, gapAfter: 20 });
  add(`${isDe ? 'Seriennummer' : 'Serienummer'}: ${exportModel.serialText}`, { gapAfter: 6 });
  if (exportModel.serialCaption) add(exportModel.serialCaption, { size: 9, gapAfter: 6 });
  add(`${isDe ? 'Baujahr' : 'Bouwjaar'}: ${exportModel.buildYearText}`, { font: 'F2', gapAfter: 4 });
  add(`${isDe ? 'Quelle' : 'Bron'}: ${passport.buildYearSourceLabel}`, { size: 10, gapAfter: 6 });
  if (exportModel.ownerBuildYearDiffers) {
    add(`${isDe ? 'Offiziell verifiziertes Baujahr' : 'Officieel geverifieerd bouwjaar'}: ${exportModel.verifiedBuildYear}`, { size: 10, gapAfter: 4 });
    add(`${isDe ? 'Vom Eigentumer angegebenes Baujahr' : 'Door eigenaar opgegeven bouwjaar'}: ${exportModel.ownerBuildYear}`, { size: 10, gapAfter: 6 });
  }
  if (exportModel.productionPeriodText) {
    add(`${isDe ? 'Dokumentierter Produktionszeitraum' : 'Gedocumenteerde productieperiode'}: ${exportModel.productionPeriodText}`, { size: 10, gapAfter: 6 });
  }
  add(`${isDe ? 'Kaufjahr' : 'Aankoopjaar'}: ${exportModel.purchaseYearText}`, { gapAfter: 4 });
  add(`${isDe ? 'Quelle: Vom Benutzer angegeben' : 'Bron: Door gebruiker opgegeven'}`, { size: 10, gapAfter: 16 });
  add(`${isDe ? 'Nachweisstatus' : 'Bewijsstatus'}: ${exportModel.evidenceLabel}`, { size: 10, gapAfter: 6 });
  add(`${isDe ? 'Antrieb' : 'Aandrijving'}: ${exportModel.driveLabel}`, { size: 10, gapAfter: 16 });

  for (const warning of exportModel.yearWarnings) {
    add(`${isDe ? 'Hinweis' : 'Let op'}: ${warning}`, { size: 9, gapAfter: 10 });
  }

  if (exportModel.hasTechnicalSpecs) {
    add(isDe ? 'Technische Daten' : 'Technische specificaties', { size: 12, font: 'F2', gapBefore: 6, gapAfter: 8 });
    for (const row of (passport.technicalSpecRows || []).slice(0, 8)) {
      add(row, { size: 10, gapAfter: 5 });
    }
  } else {
    add(isDe ? 'Status technische Daten' : 'Technische specificatiesstatus', { size: 12, font: 'F2', gapBefore: 6, gapAfter: 8 });
    add(exportModel.technicalFallback, { size: 10, gapAfter: 5 });
  }

  add('', { gapAfter: 10 });
  add(exportModel.brandLine, { size: 11, font: 'F2', gapAfter: 4 });
  add(exportModel.disclaimer, { size: 8, gapAfter: 4 });
  add(isDe ? 'www.stihldecoder.nl/de/ - unabhangiger STIHL Maschinenpass' : 'www.stihldecoder.nl - onafhankelijk STIHL machinepaspoort', { size: 9, gapAfter: 0 });

  let y = 800;
  const contentParts = [];
  for (const line of lines) {
    y -= line.gapBefore;
    if (y < 40) break;
    const literal = toPdfLiteral(line.text);
    contentParts.push(`BT /${line.font} ${line.size} Tf 0.1 0.1 0.1 rg 50 ${y} Td (${literal}) Tj ET`);
    y -= line.size + line.gapAfter;
  }
  const content = `${contentParts.join('\n')}\n`;

  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    `<< /Length ${content.length} >>\nstream\n${content}endstream`
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return pdf;
}

export function downloadStihlPassportPdf(data, options = {}) {
  if (typeof document === 'undefined') return;
  const exportModel = buildPassportExportModel(data, options);
  const pdfContent = buildPassportPdfContent(data, options);
  const blob = new Blob([pdfContent], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.download = exportModel.pdfFilename;
  link.href = url;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // Revoke after the browser has started the download.
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
