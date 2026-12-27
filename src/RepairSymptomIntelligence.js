/**
 * src/RepairSymptomIntelligence.js
 *
 * Wave 9A — Grounded Symptom-to-Parts Repair Intelligence (NL + DE parity)
 *
 * Verbindt veelvoorkomende storingssignalen en onderhoudswerkzaamheden
 * aantoonbaar met:
 *  - expliciet als "mogelijke oorzaken" gelabelde aanknopingspunten (nooit een definitieve diagnose);
 *  - veilige, relevante werkplaatscontroles;
 *  - werkelijk gedocumenteerde technische specificaties voor dit model;
 *  - uitsluitend bewezen onderdeelnummers en Service Kits voor dit model;
 *  - bestaande directe koopmogelijkheden (gescheiden voor NL en DE).
 *
 * Veiligheids- en bewijsregels:
 * - Nooit carburateur-, bougie-, trekstarter- of luchtfilteradvies op accu- of elektromodellen.
 * - Nooit kettingsmeringsadvies op bladblazers, heggenscharen of bosmaaiers.
 * - Alleen symptomen opnemen waarvoor daadwerkelijk model-specifieke specificaties,
 *   bewezen onderdelen of officiële Service Kits beschikbaar zijn.
 */

import { getSafeCategorySlug } from './publicationRules.js';
import { VERIFIED_TECH_SPECS_REGISTRY } from './data/verifiedTechSpecsRegistry.js';
import { resolveRepairDriveProfile } from './driveClassification.js';

function isGermanLocale(locale) {
  return String(locale || '').toLowerCase().startsWith('de');
}

function readSpec(specs, slug, key) {
  if (specs && specs[key] != null && specs[key] !== '') return specs[key];
  const regVal = VERIFIED_TECH_SPECS_REGISTRY[slug]?.fields?.[key];
  return regVal != null && regVal !== '' ? regVal : null;
}

function hasText(v) {
  return v != null && String(v).trim().length > 0;
}

function pickLinksByGroups(links = [], groups = [], limit = 4) {
  const set = new Set(groups);
  const seenPn = new Set();
  const matched = [];
  for (const l of links) {
    if (!l || !set.has(l.group)) continue;
    if (seenPn.has(l.part_number)) continue;
    seenPn.add(l.part_number);
    matched.push(l);
    if (matched.length >= limit) break;
  }
  return matched;
}

/**
 * Builds strictly grounded repair-symptom diagnostics cards for one model.
 *
 * @param {Object} params
 * @param {Object} params.model Canonical model record
 * @param {Object} [params.technicalSpecs] Resolved technical specs for this model
 * @param {Object} [params.repairIntelligence] Resolved workshop repair intelligence
 * @param {Object} [params.repairToParts] Output from buildRepairToPartsLinks()
 * @param {string} [params.locale] 'nl-NL' | 'de-DE'
 * @returns {{ model_slug: string, drive_profile: string, is_chainsaw_like: boolean, disclaimer: string, symptoms: Array<Object> }}
 */
export function buildRepairSymptomDiagnostics({
  model,
  technicalSpecs = {},
  repairIntelligence = {},
  repairToParts = {},
  locale = 'nl-NL'
} = {}) {
  const isGerman = isGermanLocale(locale);
  if (!model || !model.model_name) {
    return { model_slug: '', drive_profile: 'UNKNOWN', is_chainsaw_like: false, disclaimer: '', symptoms: [] };
  }

  const slug = model.slug || String(model.id || '').replace(/_/g, '-');
  const categorySlug = getSafeCategorySlug(model);
  const combinedSpecBag = { ...(VERIFIED_TECH_SPECS_REGISTRY[slug]?.fields || {}), ...(technicalSpecs || {}) };
  const driveInfo = resolveRepairDriveProfile(model, combinedSpecBag);
  const isPetrol = driveInfo.isPetrol;
  const isMtronic = driveInfo.isMTronic;
  const isFourMix = driveInfo.isFourMix;
  const isBattery = driveInfo.isBattery;
  const isIntegratedBattery = driveInfo.isIntegratedBattery;
  const isCordedElectric = driveInfo.isCordedElectric;
  const isManual = driveInfo.isManual;
  const isChainsawLike = (
    categorySlug === 'kettingzagen' ||
    categorySlug === 'accu-kettingzagen' ||
    /kettingzaag|kettensäge|hoogsnoeier|hoch-?entaster/i.test(String(model.category || ''))
  ) && !/heggenschaar|heckenschere|bladblazer|laubbläser|bosmaaier|freischneider|veegmachine|kehrmaschine/i.test(String(model.category || ''));

  const links = Array.isArray(repairToParts?.links) ? repairToParts.links : [];
  const serviceKits = Array.isArray(repairToParts?.service_kit_intelligence) ? repairToParts.service_kit_intelligence : [];

  const sparkPlug = readSpec(technicalSpecs, slug, 'spark_plug');
  const electrodeGap = readSpec(technicalSpecs, slug, 'electrode_gap_mm');
  const ignitionGap = readSpec(technicalSpecs, slug, 'ignition_air_gap_mm');
  const idleRpm = readSpec(technicalSpecs, slug, 'idle_speed_rpm');
  const maxRpm = readSpec(technicalSpecs, slug, 'max_speed_rpm');
  const carbType = readSpec(technicalSpecs, slug, 'carburetor_type');
  const carbH = isMtronic ? null : readSpec(technicalSpecs, slug, 'carb_h_setting');
  const carbL = isMtronic ? null : readSpec(technicalSpecs, slug, 'carb_l_setting');
  const carbLa = isMtronic ? null : readSpec(technicalSpecs, slug, 'carb_la_setting');
  const starterRope = readSpec(technicalSpecs, slug, 'starter_rope_spec');
  const oilMix = readSpec(technicalSpecs, slug, 'oil_mix_ratio');
  const oilFeed = readSpec(technicalSpecs, slug, 'oil_pump_feed_rate');
  const chainPitch = readSpec(technicalSpecs, slug, 'chain_pitch');
  const chainGauge = readSpec(technicalSpecs, slug, 'chain_gauge_mm');
  const batterySystem = readSpec(technicalSpecs, slug, 'battery_system');
  const voltageV = readSpec(technicalSpecs, slug, 'voltage_v');
  const powerKw = readSpec(technicalSpecs, slug, 'power_kw');
  const testPressures = repairIntelligence?.test_pressures || null;

  const plugLinks = pickLinksByGroups(links, ['ONDERHOUD_BOUGIE'], 2);
  const filterLinks = pickLinksByGroups(links, ['FILTERS_ONDERHOUD'], 3);
  const carbLinks = pickLinksByGroups(links, ['CARBURATEUR_REVISIE'], 3);
  const ignitionLinks = pickLinksByGroups(links, ['ONTSTEKING'], 2);
  const starterLinks = pickLinksByGroups(links, ['STARTER_KOORD'], 3);
  const oilClutchLinks = pickLinksByGroups(links, ['KETTINGREM_AANDRIJVING'], 3);
  const sealBearingLinks = pickLinksByGroups(links, ['KRUKASLAGERS_KEERRINGEN'], 2);
  const cuttingLinks = pickLinksByGroups(links, ['ZAAGGARNITUUR'], 3);
  const cylLinks = pickLinksByGroups(links, ['CILINDER_ZUIGER'], 2);

  const symptoms = [];

  const pushSymptom = (item) => {
    const hasSpecs = item.specs.length > 0;
    const hasParts = item.parts.length > 0;
    const hasKits = item.service_kits.length > 0;
    if (!hasSpecs && !hasParts && !hasKits) return;
    symptoms.push(item);
  };

  if (isPetrol) {
    // 1. Machine start niet / Gerät startet nicht
    const startSpecs = [];
    if (hasText(sparkPlug)) startSpecs.push({ label: isGerman ? 'Zündkerze' : 'Bougie', value: electrodeGap ? `${sparkPlug} (${electrodeGap} mm)` : String(sparkPlug) });
    if (hasText(ignitionGap)) startSpecs.push({ label: isGerman ? 'Luftspalt Zündmodul' : 'Ontsteking luchtspleet', value: String(ignitionGap) });
    if (hasText(oilMix)) startSpecs.push({ label: isGerman ? 'Mischungsverhältnis' : 'Mengverhouding', value: String(oilMix) });
    pushSymptom({
      id: 'no-start',
      title: isGerman ? 'Gerät startet nicht' : 'Machine start niet',
      possible_causes: isGerman
        ? [
            'Verschmutzte oder defekte Zündkerze bzw. falscher Elektrodenabstand.',
            'Verstopfter Kraftstofffilter (Saugkopf) oder gealtertes Kraftstoffgemisch.',
            isMtronic
              ? 'Gestörte elektronische M-Tronic Kraftstoffsteuerung, Magnetventil oder Kabelbaum.'
              : 'Verhärtete Vergasermembranen oder gestörte Kraftstoffzufuhr.',
            'Defektes Anwerfseil oder fehlerhafter Luftspalt am Zündmodul.'
          ]
        : [
            'Vervuilde of defecte bougie, of onjuiste elektrodenafstand.',
            'Verstopt brandstoffilter (aanzuigkop) of verouderd brandstofmengsel.',
            isMtronic
              ? 'Storing in het elektronische M-Tronic magneetventiel, bekabeling of vuile brandstofzeef.'
              : 'Uitgedroogde carburateurmembranen of verstoorde brandstoftoevoer.',
            'Beschadigde trekstarter of afwijkende luchtspleet bij de ontsteking.'
          ],
      checks: isGerman
        ? [
            'Zündkerze ausbauen, Zustand prüfen und Elektrodenabstand nachmessen.',
            'Kraftstofffilter (Saugkopf) im Tank auf Verschmutzung prüfen.',
            'Luftfilter reinigen und Zündfunken sowie Luftspalt am Zündmodul prüfen.'
          ]
        : [
            'Bougie demonteren, controleren op vervuiling en elektrodenafstand nameten.',
            'Brandstoffilter (aanzuigkop) in de tank controleren op verstopping.',
            'Luchtfilter controleren en ontstekingsvonk / luchtspleet controleren.'
          ],
      specs: startSpecs,
      parts: [...plugLinks, ...filterLinks.slice(0, 1), ...ignitionLinks.slice(0, 1), ...carbLinks.slice(0, 1)].slice(0, 4),
      service_kits: serviceKits.slice(0, 1)
    });

    // 2. Machine slaat stationair af / Motor geht im Leerlauf aus
    const idleSpecs = [];
    if (hasText(idleRpm)) idleSpecs.push({ label: isGerman ? 'Leerlaufdrehzahl' : 'Stationair toerental', value: isGerman ? `${idleRpm} U/min` : `${idleRpm} t/min` });
    if (!isMtronic && hasText(carbL)) idleSpecs.push({ label: isGerman ? 'L-Schraube (Basis)' : 'L-stelschroef (basis)', value: String(carbL) });
    if (!isMtronic && hasText(carbLa)) idleSpecs.push({ label: isGerman ? 'LA-Schraube' : 'LA-stelschroef', value: String(carbLa) });
    if (isMtronic) idleSpecs.push({ label: 'M-Tronic', value: isGerman ? 'Elektronische Regelung (keine manuellen H/L-Schrauben)' : 'Elektronisch geregeld (geen handmatige H/L-schroeven)' });
    if (testPressures?.crankcase_vacuum || testPressures?.crankcase_overpressure) {
      idleSpecs.push({
        label: isGerman ? 'Kurbelgehäuse-Dichtheitsprüfung' : 'Carter druk-/vacuümtest',
        value: [testPressures.crankcase_overpressure, testPressures.crankcase_vacuum].filter(Boolean).join(' / ')
      });
    }
    pushSymptom({
      id: 'stalls-idle',
      title: isGerman ? 'Motor geht im Leerlauf aus' : 'Machine slaat stationair af',
      possible_causes: isGerman
        ? [
            isMtronic
              ? 'Verstopfter Luft- oder Kraftstofffilter bzw. Kalibrierungs-/Magnetventilstörung im M-Tronic System.'
              : 'Verstellte Leerlaufanschlagschraube (LA) oder L-Schraube am Vergaser.',
            'Falschluft durch gealterte Wellendichtringe oder defekte Ansaugstutzen.',
            ...(isFourMix ? ['Bei 4-MIX Motoren: verstelltes Ventilspiel prüfen lassen.'] : ['Verschmutzte Siebe oder gealterte Membranen im Kraftstoffsystem.'])
          ]
        : [
            isMtronic
              ? 'Vervuild lucht-/brandstoffilter of elektronische kalibratie-/magneetventielstoring bij M-Tronic.'
              : 'Ontregelde stationairschroef (LA) of L-mengselschroef van de carburateur.',
            'Valse lucht door versleten keerringen of gescheurde aanzuigrubbers.',
            ...(isFourMix ? ['Bij STIHL 4-MIX motoren: afwijkende klepspeling controleren.'] : ['Vervuild filterzeefje of stug geworden membraan in het brandstofsysteem.'])
          ],
      checks: isGerman
        ? [
            'Luftfilter und Kraftstofffilter kontrollieren und ggf. ersetzen.',
            isMtronic
              ? 'M-Tronic Steuergerät und Kabelverbindungen prüfen; keine manuelle Vergasereinstellung erzwingen.'
              : 'Leerlaufdrehzahl sowie Vergaser-Grundeinstellung (L/LA) gemäß Herstellerangabe prüfen.',
            'Bei anhaltenden Schwankungen Dichtheitsprüfung am Kurbelgehäuse und Wellendichtringen durchführen.'
          ]
        : [
            'Luchtfilter en brandstoffilter controleren op vervuiling.',
            isMtronic
              ? 'M-Tronic wordt elektronisch geregeld — forceer geen handmatige stelschroeven maar laat eventueel uitlezen/kalibreren.'
              : 'Stationair toerental en carburateurbasisafstelling (L/LA) controleren.',
            'Bij blijvende onregelmatigheid carter en keerringen op lekkage testen.'
          ],
      specs: idleSpecs,
      parts: [...carbLinks.slice(0, 2), ...filterLinks.slice(0, 1), ...sealBearingLinks.slice(0, 1)].slice(0, 4),
      service_kits: []
    });

    // 3. Verlies van vermogen / Leistungsverlust
    const powerSpecs = [];
    if (hasText(maxRpm)) powerSpecs.push({ label: isGerman ? 'Höchstdrehzahl' : 'Maximaal toerental', value: isGerman ? `${maxRpm} U/min` : `${maxRpm} t/min` });
    if (!isMtronic && hasText(carbH)) powerSpecs.push({ label: isGerman ? 'H-Schraube (Basis)' : 'H-stelschroef (basis)', value: String(carbH) });
    pushSymptom({
      id: 'power-loss',
      title: isGerman ? 'Leistungsverlust unter Last' : 'Verlies van vermogen',
      possible_causes: isGerman
        ? [
            'Stark zugesetzter Luftfilter oder verstopfter Kraftstofffilter (zu wenig Durchfluss).',
            'Verschlissene Kolbenringe, Riefen am Kolben/Zylinder oder rutschende Kupplung.',
            isMtronic
              ? 'Elektronische M-Tronic Leistungsbegrenzung oder fehlerhafte Sensordaten.'
              : (isFourMix ? 'Verstelltes Ventilspiel beim 4-MIX Motor oder falsche Vergaserabstimmung.' : 'Falsch eingestellte H-Schraube oder zu geringer Kraftstoffdruck im Vergaser.')
          ]
        : [
            'Sterk vervuild luchtfilter of verstopt brandstoffilter (onvoldoende toevoer).',
            'Versleten zuigerveren, cilinderslijtage of slippende centrifugaalkoppeling.',
            isMtronic
              ? 'Elektronische M-Tronic regeling grijpt in door filtervervuiling of sensor-/magneetventielstoring.'
              : (isFourMix ? 'Afwijkende klepspeling bij de 4-MIX motor of verstoorde brandstoftoevoer.' : 'Afwijkende H-afstelling of onvoldoende brandstofopbrengst in de carburateur.')
          ],
      checks: isGerman
        ? [
            'Luftfilter reinigen/ersetzen und Kraftstofffilter (Saugkopf) im Tank kontrollieren.',
            'Kupplung auf Verschleiß und korrekte Höchstdrehzahl unter Beachtung der Vorgaben prüfen.',
            ...(isFourMix ? ['Ventilspiel am 4-MIX Motor gemäß Wartungstabelle prüfen lassen.'] : ['Kompression sowie Zylinder und Kolbenringe bei Leistungsabfall inspizieren.'])
          ]
        : [
            'Luchtfilter reinigen/vervangen en brandstofaanzuigkop in de tank controleren.',
            'Koppeling en maximaal toerental volgens fabrieksopgave controleren.',
            ...(isFourMix ? ['Klepspeling van het 4-MIX systeem laten controleren volgens fabrieksinterval.'] : ['Bij blijvend krachtverlies cilinder en zuigerveren laten inspecteren.'])
          ],
      specs: powerSpecs,
      parts: [...filterLinks.slice(0, 2), ...cylLinks.slice(0, 1), ...oilClutchLinks.slice(0, 1)].slice(0, 4),
      service_kits: serviceKits.slice(0, 1)
    });

    // 4. Carburateurproblemen / Vergaserprobleme (no manual H/L tuning screws on M-Tronic!)
    const carbSpecs = [];
    if (hasText(carbType)) carbSpecs.push({ label: isGerman ? 'Vergaser' : 'Carburateurtype', value: String(carbType) });
    if (!isMtronic && hasText(carbH)) carbSpecs.push({ label: 'H', value: String(carbH) });
    if (!isMtronic && hasText(carbL)) carbSpecs.push({ label: 'L', value: String(carbL) });
    if (!isMtronic && hasText(carbLa)) carbSpecs.push({ label: 'LA', value: String(carbLa) });
    if (isMtronic) carbSpecs.push({ label: isGerman ? 'Gemischregelung' : 'Mengselregeling', value: isGerman ? 'M-Tronic (elektronisch)' : 'M-Tronic (elektronisch)' });
    if (testPressures?.carburetor_pressure) carbSpecs.push({ label: isGerman ? 'Abdrückdruck' : 'Afpersdruk', value: String(testPressures.carburetor_pressure) });
    if (carbSpecs.length > 0 || carbLinks.length > 0) {
      pushSymptom({
        id: 'carburetor',
        title: isGerman
          ? (isMtronic ? 'Kraftstoffzufuhr & M-Tronic System' : 'Vergaserprobleme & unruhiger Lauf')
          : (isMtronic ? 'Brandstoftoevoer & M-Tronic regeling' : 'Carburateurproblemen & onregelmatig lopen'),
        possible_causes: isGerman
          ? [
              'Verharzte Membranen oder Dichtungssätze durch längere Standzeit mit Kraftstoff.',
              isMtronic
                ? 'Verschmutztes Sieb oder träges Magnetventil im M-Tronic Vergaser.'
                : 'Undichtes Nadelventil oder verschmutzte Siebfilter im Vergaser.'
            ]
          : [
              'Verharde membranen of pakkingen door verouderde brandstof of stilstand.',
              isMtronic
                ? 'Vervuilde brandstofzeef of haperend elektronisch magneetventiel in de M-Tronic carburateur.'
                : 'Lekkende vlotter-/regalnaald of vervuild zeefje in de carburateur.'
            ],
        checks: isGerman
          ? [
              'Vergasertyp am Gerät ablesen, bevor ein Reparatursatz oder eine Membran bestellt wird.',
              isMtronic
                ? 'Keine manuellen H/L-Schrauben verstellen; Sieb, Dichtheit und M-Tronic Magnetventil vom Fachhandel prüfen lassen.'
                : 'Grundeinstellung (H/L/LA) und Dichtheitsprüfung am Vergaser kontrollieren.'
            ]
          : [
              'Exact carburateurtype op het carburateurhuis aflezen voordat u een revisieset bestelt.',
              isMtronic
                ? 'M-Tronic heeft geen handmatige H/L-stelschroeven; controleer zeefje, afpersdruk en magneetventiel.'
                : 'Basisafstelling (H/L/LA) en eventuele afpersdruk van de carburateur controleren.'
            ],
        specs: carbSpecs,
        parts: carbLinks,
        service_kits: []
      });
    }

    // 5. Beschadigde trekstarter / Anwerfvorrichtung
    const starterSpecs = [];
    if (hasText(starterRope)) starterSpecs.push({ label: isGerman ? 'Anwerfseil' : 'Startkoord', value: String(starterRope) });
    if (starterSpecs.length > 0 || starterLinks.length > 0) {
      pushSymptom({
        id: 'starter',
        title: isGerman ? 'Anwerfvorrichtung / Starterseil defekt' : 'Beschadigde trekstarter / startkoord',
        possible_causes: isGerman
          ? [
              'Ausgefranstes oder gerissenes Anwerfseil durch hohe Zugbelastung.',
              'Ermüdete Rückzugfeder, abgenutzte Sperrklinken oder defekte Seilrolle.'
            ]
          : [
              'Gerafeld of gebroken startkoord door slijtage.',
              'Gebroken terugloopveer, versleten startpallen of beschadigde koordpoelie.'
            ],
        checks: isGerman
          ? [
              'Seildurchmesser und Länge anhand der Modellangaben prüfen.',
              'Sperrklinken und Rückzugfeder im Startergehäuse auf Leichtgängigkeit prüfen.'
            ]
          : [
              'Diameter en lengte van het startkoord controleren aan de hand van de modelgegevens.',
              'Startpallen en terugloopveer in het starterhuis controleren op speling of breuk.'
            ],
        specs: starterSpecs,
        parts: starterLinks,
        service_kits: []
      });
    }

    // 6. Ontstekingsproblemen / Zündungsprobleme
    const ignSpecs = [];
    if (hasText(sparkPlug)) ignSpecs.push({ label: isGerman ? 'Zündkerze' : 'Bougie', value: electrodeGap ? `${sparkPlug} (${electrodeGap} mm)` : String(sparkPlug) });
    if (hasText(ignitionGap)) ignSpecs.push({ label: isGerman ? 'Luftspalt' : 'Luchtspleet', value: String(ignitionGap) });
    if (ignSpecs.length > 0 || ignitionLinks.length > 0 || plugLinks.length > 0) {
      pushSymptom({
        id: 'ignition',
        title: isGerman ? 'Zündungsprobleme (kein oder schwacher Funke)' : 'Ontstekingsproblemen (geen of zwakke vonk)',
        possible_causes: isGerman
          ? [
              'Defekte Zündkerze oder verölter bzw. verrußter Isolator.',
              'Falscher Luftspalt zwischen Polrad und Zündmodul oder defektes Zündmodul.'
            ]
          : [
              'Defecte bougie of vervuilde elektrode.',
              'Afwijkende luchtspleet tussen vliegwiel en ontstekingsmodule, of defecte spoel.'
            ],
        checks: isGerman
          ? [
              'Elektrodenabstand der Zündkerze prüfen und Zündkerze bei Verschleiß ersetzen.',
              'Luftspalt zwischen Zündmodul und Polrad mit Fühlerlehre kontrollieren.'
            ]
          : [
              'Elektrodenafstand van de bougie controleren en bougie bij slijtage vervangen.',
              'Luchtspleet tussen vliegwiel en ontstekingsmodule nameten.'
            ],
        specs: ignSpecs,
        parts: [...plugLinks, ...ignitionLinks].slice(0, 4),
        service_kits: []
      });
    }

    // 7. Luchtfilteronderhoud / Luftfilterwartung
    if (filterLinks.length > 0 || serviceKits.length > 0) {
      pushSymptom({
        id: 'air-filter',
        title: isGerman ? 'Luftfilterwartung & Kraftstofffilter' : 'Luchtfilteronderhoud & brandstoffilter',
        possible_causes: isGerman
          ? [
              'Zugesetzter Luftfilter führt zu fettem Lauf, Startproblemen und erhöhtem Verbrauch.',
              'Ein verschmutzter Kraftstofffilter im Tank begrenzt die Kraftstoffversorgung.'
            ]
          : [
              'Een verstopt luchtfilter veroorzaakt vermogensverlies, rijk mengsel en startproblemen.',
              'Een vervuild brandstoffilter beperkt de brandstoftoevoer bij vollast.'
            ],
        checks: isGerman
          ? [
              'Luftfilter je nach Ausführung vorsichtig reinigen oder bei Beschädigung/Sättigung ersetzen.',
              'Ausführung des Filters (z. B. Vlies-, HD2- oder Beflockungsfilter) am Gerät prüfen.'
            ]
          : [
              'Controleer de uitvoering van het filter (vlies, HD2 of gevlokt) voordat u bestelt.',
              'Vervang het luchtfilter en brandstoffilter conform het onderhoudsschema.'
            ],
        specs: [],
        parts: filterLinks,
        service_kits: serviceKits.slice(0, 1)
      });
    }
  }

  // 8. Problemen met kettingsmering / Kettenschmierung gestört (alleen kettingzagen/hoogsnoeiers)
  if (isChainsawLike) {
    const oilSpecs = [];
    if (hasText(oilFeed)) oilSpecs.push({ label: isGerman ? 'Ölpumpen-Fördermenge' : 'Oliepompopbrengst', value: String(oilFeed) });
    if (hasText(chainPitch)) oilSpecs.push({ label: isGerman ? 'Teilung' : 'Kettingsteek', value: chainGauge ? `${chainPitch} / ${chainGauge} mm` : String(chainPitch) });
    const oilParts = oilClutchLinks.filter(l => /oil|olie|öl|worm|schneck/i.test(l.part_name));
    if (oilSpecs.length > 0 || oilParts.length > 0 || cuttingLinks.length > 0) {
      pushSymptom({
        id: 'chain-lubrication',
        title: isGerman ? 'Probleme mit der Kettenschmierung' : 'Problemen met kettingsmering',
        possible_causes: isGerman
          ? [
              'Verstopfte Ölbohrung an der Führungsschiene oder verschmutzter Ölsaugkopf.',
              'Abgenutzte Schnecke (Ölpumpenantrieb) oder defekte Ölpumpe.'
            ]
          : [
              'Verstopt oliekanaal in het zaagblad of vervuilde olie-aanzuigkop.',
              'Versleten wormwiel (oliepompaandrijving) of defecte kettingoliepomp.'
            ],
        checks: isGerman
          ? [
              'Führungsschiene abnehmen und Ölbohrung sowie Schienennut gründlich reinigen.',
              'Antriebsschnecke der Ölpumpe hinter der Kupplungstrommel auf Verschleiß prüfen.'
            ]
          : [
              'Zaagblad demonteren en het oliekanaal en de bladgroef vrijmaken van zaagsel.',
              'Wormwiel achter de koppelingstrommel en oliepomp controleren op slijtage.'
            ],
        specs: oilSpecs,
        parts: (oilParts.length > 0 ? oilParts : [...oilClutchLinks.slice(0, 2), ...cuttingLinks.slice(0, 2)]).slice(0, 4),
        service_kits: []
      });
    }
  }

  // 8b. Accu (uitneembaar vs geïntegreerd), 230V Elektrisch & Handgereedschap
  if (isBattery) {
    const batSpecs = [];
    if (hasText(batterySystem)) batSpecs.push({ label: isGerman ? 'Akkusystem' : 'Accusysteem', value: String(batterySystem) });
    if (hasText(voltageV)) batSpecs.push({ label: isGerman ? 'Nennspannung' : 'Nominale spanning', value: `${voltageV} V` });
    if (batSpecs.length > 0 || cuttingLinks.length > 0 || serviceKits.length > 0) {
      pushSymptom({
        id: 'no-start',
        title: isGerman ? 'Akku-Gerät läuft nicht an' : 'Accumachine start niet',
        possible_causes: isGerman
          ? (isIntegratedBattery
            ? [
                'Integrierter Akku entladen oder Ladegerät / Ladebuchse ohne Kontakt.',
                'Aktivierungsschlüssel oder Zweihand-Sicherheitsschalter nicht vollständig betätigt.',
                'Thermischer Überlastschutz aktiv oder Schwergängigkeit am Schneidwerkzeug.'
              ]
            : [
                'Wechselakku entladen, nicht bis zur zweiten Rastposition eingeschoben oder thermisch abgeschaltet.',
                'Verschmutzte oder oxidierte Kontakte im Akkufach bzw. am Akku.',
                'Blockierte Schneidgarnitur oder defekter Sicherheitsschalter.'
              ])
          : (isIntegratedBattery
            ? [
                'Geïntegreerde accu is leeg of laadkabel/laadindicator maakt geen goed contact.',
                'Activeringssleutel of tweehands-veiligheidsschakelaar niet volledig ingedrukt.',
                'Thermische beveiliging actief of zware weerstand bij het snijgarnituur.'
              ]
            : [
                'Uitneembare accu is leeg, niet tot de tweede klik vergrendeld of thermisch beveiligd.',
                'Vervuilde of geoxideerde contactpunten in het accuvak.',
                'Geblokkeerd snijgarnituur of defecte veiligheidsschakelaar.'
              ]),
        checks: isGerman
          ? (isIntegratedBattery
            ? [
                'Ladezustand über die LED-Anzeige prüfen und das Gerät mit dem passenden STIHL Ladekabel vollständig aufladen.',
                'Aktivierungsschlüssel korrekt einstecken und beide Schaltelemente prüfen.',
                'Schneidwerkzeug spannungsfrei auf Blockaden oder Harzablagerungen kontrollieren.'
              ]
            : [
                'Ladezustand des Wechselakkus prüfen und Akku spürbar bis zur Verriegelung einsetzen.',
                'Kontakte im Akkufach und am Akku trocken und sauber halten.',
                'Schneidwerkzeug auf Leichtgängigkeit und korrekte Schutzschalter-Funktion prüfen.'
              ])
          : (isIntegratedBattery
            ? [
                'Controleer de laadstatus via de geïntegreerde LED en laad de vaste accu volledig op met de bijbehorende lader.',
                'Controleer of de activeringssleutel en veiligheidsschakelaar volledig zijn ingeschakeld.',
                'Inspecteer het snijgarnituur uitgeschakeld op blokkades of harsaanslag.'
              ]
            : [
                'Controleer de laadstatus van de uitneembare accu en klik deze tot de tweede vergrendeling vast.',
                'Houd accuvak en contactpunten schoon en droog.',
                'Controleer het snijgarnituur op blokkades en soepele loop.'
              ]),
        specs: batSpecs,
        parts: [...cuttingLinks.slice(0, 3), ...oilClutchLinks.slice(0, 1)].slice(0, 4),
        service_kits: serviceKits.slice(0, 1)
      });
    }
  } else if (isCordedElectric) {
    const elecSpecs = [];
    if (hasText(voltageV)) elecSpecs.push({ label: isGerman ? 'Nennspannung' : 'Netspanning', value: `${voltageV} V` });
    if (hasText(powerKw)) elecSpecs.push({ label: isGerman ? 'Leistung' : 'Vermogen', value: `${powerKw} kW` });
    if (elecSpecs.length > 0 || cuttingLinks.length > 0 || serviceKits.length > 0) {
      pushSymptom({
        id: 'no-start',
        title: isGerman ? 'Elektrogerät (230V) läuft nicht an' : 'Elektrische machine (230V) start niet',
        possible_causes: isGerman
          ? [
              'Keine Netzspannung an Steckdose oder defektes Verlängerungskabel.',
              'Ausgelöster Überlastschutz oder blockiertes Gebläserad bzw. Schneidwerkzeug.',
              'Verschlissene Kohlebürsten, defekter Hauptschalter oder beschädigte Anschlussleitung.'
            ]
          : [
              'Geen 230V netspanning op het stopcontact of defect verlengsnoer.',
              'Thermische overbelastingsbeveiliging geactiveerd of geblokkeerde waaier / zaag-/snijunit.',
              'Versleten koolborstels, defecte schakelaar of kabelbreuk bij trekontlasting.'
            ],
        checks: isGerman
          ? [
              'Steckdose, Sicherung und Verlängerungskabel mit einem anderen Verbraucher prüfen.',
              'Anschlussleitung und Stecker auf äußere Beschädigungen untersuchen (Netzstecker vorher ziehen!).',
              'Lüftungsschlitze reinigen und Motor nach Abkühlen erneut prüfen.'
            ]
          : [
              'Controleer stopcontact, aardlekschakelaar en verlengsnoer eerst op juiste 230V-voeding.',
              'Trek eerst de stekker uit het stopcontact en controleer aansluitsnoer en trekontlasting op breuken.',
              'Reinig koelsleuven en laat de motor bij thermische uitschakeling volledig afkoelen.'
            ],
        specs: elecSpecs,
        parts: [...cuttingLinks.slice(0, 3), ...oilClutchLinks.slice(0, 1)].slice(0, 4),
        service_kits: serviceKits.slice(0, 1)
      });
    }
  } else if (isManual) {
    const manSpecs = [];
    if (hasText(chainPitch) && hasText(chainGauge)) manSpecs.push({ label: isGerman ? 'Sägekette' : 'Zaaggarnituur', value: `${chainPitch} / ${chainGauge} mm` });
    if (manSpecs.length > 0 || cuttingLinks.length > 0 || serviceKits.length > 0) {
      pushSymptom({
        id: 'routine-maintenance',
        title: isGerman ? 'Mechanik & Verschleißteile prüfen' : 'Mechanische werking & slijtdelen controleren',
        possible_causes: isGerman
          ? ['Schwergängige Mechanik oder abgenutzte Bürsten bzw. Schneidkomponenten.']
          : ['Zwaar lopende mechaniek of versleten borstels, riemen of snijonderdelen.'],
        checks: isGerman
          ? ['Bewegliche Teile reinigen und Verschleißteile auf Spiel sowie Abnutzung prüfen.']
          : ['Reinig bewegende delen en controleer borstels, overbrenging of snijdelen op slijtage.'],
        specs: manSpecs,
        parts: cuttingLinks.slice(0, 4),
        service_kits: serviceKits.slice(0, 1)
      });
    }
  }

  // 9. Regulier onderhoud / Regelmäßige Wartung (strikte aandrijf- en machinecategoriefocus)
  const maintSpecs = [];
  if (isBattery && hasText(batterySystem)) maintSpecs.push({ label: isGerman ? 'Akkusystem' : 'Accusysteem', value: String(batterySystem) });
  if ((isBattery || isCordedElectric) && hasText(voltageV)) maintSpecs.push({ label: isGerman ? 'Nennspannung' : 'Nominale spanning', value: `${voltageV} V` });
  if (isCordedElectric && hasText(powerKw)) maintSpecs.push({ label: isGerman ? 'Leistung' : 'Vermogen', value: `${powerKw} kW` });
  if (hasText(chainPitch) && hasText(chainGauge)) maintSpecs.push({ label: isGerman ? 'Sägekette' : 'Zaaggarnituur', value: `${chainPitch} / ${chainGauge} mm` });

  const maintParts = isPetrol
    ? [...plugLinks.slice(0, 1), ...filterLinks.slice(0, 2), ...cuttingLinks.slice(0, 1)].slice(0, 4)
    : [...cuttingLinks.slice(0, 3), ...(isChainsawLike ? oilClutchLinks.slice(0, 1) : [])].slice(0, 4);

  if ((isPetrol || isBattery || isCordedElectric) && (serviceKits.length > 0 || maintParts.length > 0 || maintSpecs.length > 0)) {
    const maintChecksDe = isPetrol
      ? [
          isMtronic
            ? 'Luftfilter, Kraftstofffilter und Zündkerze je nach Einsatzstunden prüfen und wechseln (M-Tronic regelt Gemisch elektronisch).'
            : 'Luftfilter, Kraftstofffilter und Zündkerze je nach Einsatzstunden prüfen und wechseln.',
          'Bei passenden STIHL Service Kits Ausführung und Seriennummer vor der Bestellung abgleichen.'
        ]
      : isBattery
        ? [
            isChainsawLike
              ? 'Sägekette, Kettenbremse und Kühlöffnungen regelmäßig reinigen und prüfen.'
              : 'Schneidwerkzeug / Gebläsekanal und Kühlöffnungen regelmäßig reinigen und prüfen.',
            isIntegratedBattery
              ? 'Gerät mit integriertem Akku trocken lagern und Ladezustand regelmäßig prüfen.'
              : 'Bei Geräten mit Wechselakku Kontakte und Akkufach sauber und trocken halten.'
          ]
        : [
            isChainsawLike
              ? 'Sägekette, Kettenbremse und Kühlöffnungen regelmäßig mit gezogenem Netzstecker prüfen.'
              : 'Lufteinlässe, Gebläse-/Schneidbereich und Anschlussleitung mit gezogenem Netzstecker prüfen.',
            'Bei sichtbaren Schäden am Netzkabel Gerät nicht weiterbetreiben.'
          ];

    const maintChecksNl = isPetrol
      ? [
          isMtronic
            ? 'Controleer en vervang luchtfilter, brandstoffilter en bougie volgens het onderhoudsschema (M-Tronic regelt mengsel elektronisch).'
            : 'Controleer en vervang luchtfilter, brandstoffilter en bougie volgens het onderhoudsschema.',
          'Controleer bij officiële STIHL Service Kits altijd de exacte uitvoering en revisie.'
        ]
      : isBattery
        ? [
            isChainsawLike
              ? 'Reinig zaaggarnituur, kettingrem en koelsleuven periodiek.'
              : 'Reinig snijgarnituur / uitblaaskanaal en koelsleuven periodiek.',
            isIntegratedBattery
              ? 'Bewaar de machine met geïntegreerde accu droog en laad periodiek bij.'
              : 'Controleer accuvak en contactpunten van de uitneembare accu op vuil en vocht.'
          ]
        : [
            isChainsawLike
              ? 'Controleer zaaggarnituur, kettingrem en koelsleuven altijd met de stekker uit het stopcontact.'
              : 'Controleer koelsleuven, waaier/snijdelen en het 230V-aansluitsnoer met uitgetrokken stekker.',
            'Gebruik een beschadigd netsnoer nooit verder.'
          ];

    pushSymptom({
      id: 'routine-maintenance',
      title: isGerman ? 'Regelmäßige Wartung & Service Kit' : 'Regulier onderhoud & onderhoudsset',
      possible_causes: isGerman
        ? [
            'Planmäßiger Austausch von Verschleiß- und Filterteilen erhält Leistung und Lebensdauer.'
          ]
        : [
            'Tijdige vervanging van slijtage- en filteronderdelen voorkomt storingen en vermogensverlies.'
          ],
      checks: isGerman ? maintChecksDe : maintChecksNl,
      specs: maintSpecs,
      parts: maintParts,
      service_kits: serviceKits.slice(0, 2)
    });
  }

  return {
    model_slug: slug,
    drive_profile: driveInfo.profile,
    is_chainsaw_like: isChainsawLike,
    disclaimer: isGerman
      ? 'Hinweis: Genannte Ursachen sind dokumentierte Prüfpunkte und ersetzen keine individuelle Werkstattdiagnose vor Ort. Sicherheits- und Bedienungshinweise des Herstellers beachten.'
      : 'Let op: genoemde punten zijn mogelijke oorzaken ter controle en geen definitieve diagnose voor uw specifieke machine. Raadpleeg bij twijfel altijd de handleiding en veiligheidsvoorschriften.',
    symptoms
  };
}

function escapeRepairHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Shared origin / kit classification pill so NL & DE model/part cards clearly
 * separate Original STIHL, fitting alternatives, and complete Service Kits.
 */
export function getPartOriginBadge(partOrOffer, locale = 'nl-NL') {
  const isGerman = isGermanLocale(locale);
  const offers = Array.isArray(partOrOffer?.available_offers) ? partOrOffer.available_offers : [];
  const directOffers = offers.filter(o => o && o.is_direct);
  const isKit = Boolean(partOrOffer?.is_complete_service_kit) ||
    /\b(?:service\s*kit|onderhouds?set|wartungsset)\b/i.test(String(partOrOffer?.part_name || partOrOffer?.title || ''));

  if (isKit) {
    return {
      code: 'SERVICE_KIT',
      label: isGerman ? 'Wartungsset' : 'Onderhoudsset',
      cssClass: 'bg-amber-500/15 text-amber-300 border-amber-500/35'
    };
  }

  const brandTypes = directOffers.map(o => String(o.brand_type || '').toUpperCase());
  const matchTypes = directOffers.map(o => String(o.match_type || '').toUpperCase());
  const hasGenuine = directOffers.some(o => Boolean(o.is_genuine_oem)) ||
    brandTypes.includes('OEM_STIHL') ||
    matchTypes.includes('EXACT_OEM_ASIN');
  if (hasGenuine) {
    return {
      code: 'OEM_STIHL',
      label: isGerman ? 'Original STIHL' : 'Origineel STIHL',
      cssClass: 'bg-orange-500/15 text-orange-300 border-orange-500/35'
    };
  }
  if (brandTypes.includes('AFTERMARKET_COMPATIBLE') || matchTypes.includes('VERIFIED_REPLACEMENT')) {
    return {
      code: 'AFTERMARKET_COMPATIBLE',
      label: 'Aftermarket',
      cssClass: 'bg-sky-500/15 text-sky-300 border-sky-500/35'
    };
  }
  if (directOffers.length > 0) {
    return {
      code: 'VERIFIED_FITMENT_OFFER',
      label: 'Aftermarket',
      cssClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
    };
  }
  return {
    code: 'CATALOG_FITMENT',
    label: isGerman ? 'Belegtes Modell-Fitment' : 'Bewezen modelfitment',
    cssClass: 'bg-gray-800 text-gray-300 border-gray-700'
  };
}

/**
 * Shared SSR renderer for Symptom-to-Parts Repair Intelligence cards (NL + DE).
 */
export function renderRepairSymptomSectionHtml({
  diagnostics,
  locale = 'nl-NL',
  modelName = '',
  renderMarketplaceButtons = null
} = {}) {
  const symptoms = Array.isArray(diagnostics?.symptoms) ? diagnostics.symptoms : [];
  if (symptoms.length === 0) return '';

  const isGerman = isGermanLocale(locale);
  const heading = isGerman
    ? `Reparatur- & Diagnosehilfe für STIHL ${escapeRepairHtml(modelName)}`
    : `Storingen, mogelijke oorzaken & onderdelen voor STIHL ${escapeRepairHtml(modelName)}`;
  const subheading = isGerman
    ? 'Belegte Werkstattwerte und geprüfte Ersatzteile direkt nach Symptom sortiert — getrennt zwischen möglichen Ursachen und gesicherten Herstellerdaten.'
    : 'Gedocumenteerde werkplaatswaarden en bewezen onderdelen per klacht — met duidelijk onderscheid tussen mogelijke oorzaken en bevestigde gegevens.';
  const causesTitle = isGerman ? 'Mögliche Ursachen (kein Einzelbefund)' : 'Mogelijke oorzaken (geen definitieve diagnose)';
  const checksTitle = isGerman ? 'Relevante Kontrollen' : 'Relevante controles';
  const specsTitle = isGerman ? 'Dokumentierte Sollwerte' : 'Gedocumenteerde specificaties';
  const partsTitle = isGerman ? 'Relevante Ersatzteile & Wartungssets' : 'Relevante onderdelen & onderhoudssets';

  const cardsHtml = symptoms.slice(0, 8).map((sym) => {
    const causesHtml = (sym.possible_causes || []).slice(0, 3).map((c) => `<li>${escapeRepairHtml(c)}</li>`).join('');
    const checksHtml = (sym.checks || []).slice(0, 3).map((c) => `<li>${escapeRepairHtml(c)}</li>`).join('');
    const specsHtml = (sym.specs || []).length > 0
      ? `<div class="mt-3 pt-2 border-t border-gray-800/80">
          <div class="text-3xs font-bold uppercase tracking-wider text-gray-400 mb-1.5">${escapeRepairHtml(specsTitle)}</div>
          <div class="flex flex-wrap gap-1.5">
            ${sym.specs.slice(0, 4).map((sp) => `
              <span class="inline-flex items-center gap-1 text-2xs bg-gray-900 border border-gray-800 rounded px-2 py-0.5 text-gray-200">
                <span class="font-semibold text-gray-400">${escapeRepairHtml(sp.label)}:</span>
                <span class="font-mono font-bold text-orange-300">${escapeRepairHtml(sp.value)}</span>
              </span>
            `).join('')}
          </div>
        </div>`
      : '';

    const partItems = [
      ...(sym.service_kits || []).slice(0, 1).map((k) => ({ ...k, part_name: k.title || `Service Kit ${k.kit_number || ''}`, is_complete_service_kit: true })),
      ...(sym.parts || []).slice(0, 3)
    ].filter((item) => item && (item.part_number || item.part_name));

    const partsHtml = partItems.length > 0
      ? `<div class="mt-3 pt-2 border-t border-gray-800/80">
          <div class="text-3xs font-bold uppercase tracking-wider text-gray-400 mb-2">${escapeRepairHtml(partsTitle)}</div>
          <div class="space-y-2">
            ${partItems.map((item) => {
              const badge = getPartOriginBadge(item, locale);
              const offers = Array.isArray(item.available_offers) ? item.available_offers : [];
              const directOffers = offers.filter((o) => o && o.is_direct);
              // Wave 10T — do not claim confirmed delivery when the only basis is
              // the local-marketplace rule (amazon.nl in NL, amazon.de in DE).
              const localDefaultOnly = directOffers.some((o) => o && (o.local_marketplace_default === true || o.delivery_basis === 'LOCAL_MARKETPLACE_DEFAULT'));
              const shippingBadge = localDefaultOnly
                ? (isGerman ? 'Direkter Kauf möglich' : 'Directe kooplink beschikbaar')
                : (isGerman ? 'Lieferstatus DE geprüft' : 'Verzending NL bevestigd');
              const buttonsHtml = typeof renderMarketplaceButtons === 'function' && item.part_number && directOffers.length > 0
                ? `<div class="mt-1.5">${renderMarketplaceButtons(offers, {
                    partNumber: item.part_number,
                    modelContext: modelName,
                    sectionContext: `repair_symptom_${sym.id}`,
                    compact: true,
                    locale,
                    maxOffers: 2
                  })}</div>`
                : '';
              const titleHtml = item.part_href
                ? `<a href="${escapeRepairHtml(item.part_href)}" class="font-semibold text-white hover:text-orange-400 underline decoration-gray-700">${escapeRepairHtml(item.part_name)}</a>`
                : `<span class="font-semibold text-white">${escapeRepairHtml(item.part_name)}</span>`;
              return `
                <div class="bg-gray-950/85 border border-gray-800 rounded-lg p-2.5 text-xs">
                  <div class="flex flex-wrap items-center justify-between gap-1.5">
                    <div>
                      ${titleHtml}
                      ${item.part_number_display ? `<span class="ml-1.5 font-mono text-2xs text-orange-300">${escapeRepairHtml(item.part_number_display)}</span>` : ''}
                    </div>
                    <div class="flex flex-wrap items-center gap-1">
                      <span class="inline-flex items-center px-1.5 py-0.5 rounded border text-3xs font-bold ${badge.cssClass}">${escapeRepairHtml(badge.label)}</span>
                      ${directOffers.length > 0 ? `<span class="inline-flex items-center px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-3xs font-semibold">${escapeRepairHtml(shippingBadge)}</span>` : ''}
                    </div>
                  </div>
                  ${buttonsHtml}
                </div>
              `;
            }).join('')}
          </div>
        </div>`
      : '';

    return `
      <article id="symptom-${escapeRepairHtml(sym.id)}" class="bg-gray-900/70 border border-gray-800 rounded-xl p-4 flex flex-col justify-between space-y-3">
        <div class="space-y-2">
          <h4 class="text-sm font-bold text-white">${escapeRepairHtml(sym.title)}</h4>
          <div>
            <div class="text-3xs font-bold uppercase tracking-wider text-amber-300/90 mb-1">${escapeRepairHtml(causesTitle)}</div>
            <ul class="list-disc pl-4 space-y-1 text-xs text-gray-300">${causesHtml}</ul>
          </div>
          <div>
            <div class="text-3xs font-bold uppercase tracking-wider text-emerald-300/90 mb-1">${escapeRepairHtml(checksTitle)}</div>
            <ul class="list-disc pl-4 space-y-1 text-xs text-gray-300">${checksHtml}</ul>
          </div>
          ${specsHtml}
        </div>
        ${partsHtml}
      </article>
    `;
  }).join('');

  return `
    <details open id="repair-symptom-intelligence" class="bg-gray-900/60 border border-gray-800 rounded-xl p-4 space-y-3 text-xs" data-repair-symptoms="wave9a">
      <summary class="cursor-pointer font-bold text-white flex flex-wrap items-center justify-between gap-2 select-none">
        <span>🩺 ${heading}</span>
        <span class="text-2xs font-mono text-orange-400">${symptoms.length} ${isGerman ? 'Diagnosepfade' : 'storingsprofielen'}</span>
      </summary>
      <div class="space-y-3 pt-2 border-t border-gray-800/80">
        <p class="text-xs text-gray-300 leading-relaxed">${subheading}</p>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          ${cardsHtml}
        </div>
        <p class="text-2xs text-gray-400 leading-relaxed border-t border-gray-800/80 pt-2">${escapeRepairHtml(diagnostics.disclaimer)}</p>
      </div>
    </details>
  `;
}

