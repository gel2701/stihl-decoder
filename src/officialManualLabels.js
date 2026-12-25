/**
 * Display labels for official STIHL manual enrichment fields (Fase HANDLEIDINGEN-1).
 * Technical values remain verbatim; this module only maps categorical codes to
 * readable Dutch/German labels and joins explicit lists.
 */

const DRIVE_SOURCE = {
  nl: { PETROL: 'Benzine', BATTERY: 'Accu', MAINS_ELECTRIC: 'Elektrisch (netstroom)', ELECTRIC: 'Elektrisch' },
  de: { PETROL: 'Benzin', BATTERY: 'Akku', MAINS_ELECTRIC: 'Elektrisch (Netz)', ELECTRIC: 'Elektrisch' }
};

const DRIVE_MECHANISM = {
  nl: {
    CLUTCH: 'Koppeling (centrifugaal)',
    DRIVE_SHAFT: 'Aandrijfas',
    ANGLE_GEARBOX: 'Haakse overbrenging',
    BELT_DRIVE: 'Aandrijfriem',
    TRANSMISSION: 'Transmissie / overbrenging',
    DIRECT_DRIVE: 'Directe aandrijving'
  },
  de: {
    CLUTCH: 'Fliehkraftkupplung',
    DRIVE_SHAFT: 'Antriebswelle',
    ANGLE_GEARBOX: 'Winkelgetriebe',
    BELT_DRIVE: 'Antriebsriemen',
    TRANSMISSION: 'Getriebe / Übersetzung',
    DIRECT_DRIVE: 'Direktantrieb'
  }
};

const ENGINE_TYPE = {
  nl: {
    TWO_STROKE: 'Tweetaktmotor',
    FOUR_STROKE_4_MIX: '4-MIX viertaktmotor',
    BRUSHLESS_ELECTRIC: 'Borstelloze elektromotor',
    ELECTRIC: 'Elektromotor'
  },
  de: {
    TWO_STROKE: 'Zweitaktmotor',
    FOUR_STROKE_4_MIX: '4-MIX Viertaktmotor',
    BRUSHLESS_ELECTRIC: 'Bürstenloser Elektromotor',
    ELECTRIC: 'Elektromotor'
  }
};

const ENGINE_CONFIGURATION = {
  nl: { SINGLE_CYLINDER: 'Eéncilinder' },
  de: { SINGLE_CYLINDER: 'Einzylinder' }
};

export const OFFICIAL_MANUAL_FIELD_LABELS = {
  nl: {
    drive_source: 'Aandrijvingsbron (officiële handleiding)',
    drive_mechanism: 'Aandrijvingsmechanisme',
    engine_type: 'Motortype',
    engine_configuration: 'Motorconfiguratie',
    fuel_min_octane_ron: 'Minimaal octaangetal',
    fuel_max_ethanol_percent: 'Maximaal ethanolgehalte',
    guide_bar_lengths_cm: 'Zaagbladlengtes',
    blade_length_mm: 'Snijgarnituurlengte',
    air_velocity_m_s: 'Luchtsnelheid',
    air_flow_m3_h: 'Luchtdoorzet'
  },
  de: {
    drive_source: 'Antriebsquelle (offizielle Anleitung)',
    drive_mechanism: 'Antriebsmechanismus',
    engine_type: 'Motortyp',
    engine_configuration: 'Motorkonfiguration',
    fuel_min_octane_ron: 'Mindestoktanzahl',
    fuel_max_ethanol_percent: 'Maximaler Ethanolanteil',
    guide_bar_lengths_cm: 'Schienenlängen',
    blade_length_mm: 'Messerschnittlänge',
    air_velocity_m_s: 'Luftgeschwindigkeit',
    air_flow_m3_h: 'Luftdurchsatz'
  }
};

export function formatOfficialManualFieldValue(field, value, locale = 'nl') {
  const lang = locale === 'de' ? 'de' : 'nl';
  if (value === undefined || value === null || value === '') return null;
  if (field === 'drive_source') return DRIVE_SOURCE[lang][value] || String(value);
  if (field === 'drive_mechanism') return DRIVE_MECHANISM[lang][value] || String(value);
  if (field === 'engine_type') return ENGINE_TYPE[lang][value] || String(value);
  if (field === 'engine_configuration') return ENGINE_CONFIGURATION[lang][value] || String(value);
  if (field === 'guide_bar_lengths_cm') {
    const values = Array.isArray(value) ? value.join(' / ') : String(value);
    return `${values} cm`;
  }
  if (field === 'blade_length_mm') {
    const values = Array.isArray(value) ? value.join(' / ') : String(value);
    return `${values} mm`;
  }
  if (field === 'fuel_min_octane_ron') return `${String(value).replace('.', ',')} RON`;
  if (field === 'fuel_max_ethanol_percent') return `${String(value).replace('.', ',')} %`;
  if (field === 'air_velocity_m_s') return `${String(value).replace('.', ',')} m/s`;
  if (field === 'air_flow_m3_h') return `${String(value).replace('.', ',')} m³/h`;
  return null;
}

export function formatOfficialManualValueWithUnit(field, value, unit, locale = 'nl') {
  const formatted = formatOfficialManualFieldValue(field, value, locale);
  if (formatted != null) return formatted;
  if (Array.isArray(value)) {
    return `${value.join(' / ')}${unit ? ` ${unit}` : ''}`;
  }
  const display = typeof value === 'string' ? value.replace('.', ',') : value;
  return `${display}${unit ? ` ${unit}` : ''}`;
}
