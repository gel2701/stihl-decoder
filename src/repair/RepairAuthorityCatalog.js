/**
 * src/repair/RepairAuthorityCatalog.js
 *
 * Wave 9C — Strict Explicit Allowlist of 15 High-Intent Indexable Repair Pages
 * per Language (NL `/reparatie/<slug>/` + DE `/de/reparatur/<slug>/`).
 *
 * Selection basis:
 * - GSC priority models & documented category repair demand (`MS 261`, `MS 260`,
 *   `MS 230`, `MS 170`, `MS 180`, `044`, `029`, `024`, `MS 341`, `FS 55`,
 *   `BR 600`, `HS 45`, `TS 410`).
 * - Every entry is verified to have documented technical specs, proven OEM
 *   parts/Service Kits in the catalog, and active NL + DE direct offers.
 * - Strictly bounded at 15 entries per language: NO mass indexation of
 *   arbitrary query filter combinations.
 */

export const REPAIR_AUTHORITY_ALLOWLIST = Object.freeze([
  {
    id: 'ms-261-no-start',
    modelSlug: 'ms-261',
    symptomId: 'no-start',
    finderFilterId: 'wont-start',
    nlPath: '/reparatie/ms-261-start-niet/',
    dePath: '/de/reparatur/ms-261-startet-nicht/',
    nlTitle: 'STIHL MS 261 start niet: Oorzaken, Bougie & Onderdelen | STIHLDecoder',
    nlH1: 'STIHL MS 261 start niet — oorzaken, controles & passende onderdelen',
    nlDescription: 'STIHL MS 261 start niet? Doorloop de veilige diagnosevolgorde met gedocumenteerde bougie- (NGK BPMR 7 A), luchtspleet-, brandstof- en Service Kit-gegevens.',
    deTitle: 'STIHL MS 261 springt nicht an: Ursachen, Zündkerze & Teile | STIHLDecoder',
    deH1: 'STIHL MS 261 springt nicht an — Ursachen, Prüfwerte & Ersatzteile',
    deDescription: 'STIHL MS 261 startet nicht? Strukturierte Prüfreihenfolge mit dokumentierter Zündkerze (NGK BPMR 7 A), Kraftstofffilter, Luftfilter und Service Kit.',
    diagnosisOrderNl: [
      'Controleer stopschakelaar, kettingrem en verse 1:50 tweetaktbrandstof of MotoMix.',
      'Controleer luchtfilter en brandstofaanzuigkop in de tank op vervuiling.',
      'Demonteer bougie (NGK BPMR 7 A) en controleer elektrodenafstand (0,5 mm) en ontsteking.'
    ],
    diagnosisOrderDe: [
      'Kombischalter, Kettenbremse und frisches 1:50 Gemisch bzw. MotoMix prüfen.',
      'Luftfilter und Kraftstoffsaugkopf im Tank auf Verschmutzung kontrollieren.',
      'Zündkerze (NGK BPMR 7 A) prüfen, Elektrodenabstand (0,5 mm) und Zündfunke kontrollieren.'
    ]
  },
  {
    id: 'ms-261-chain-lubrication',
    modelSlug: 'ms-261',
    symptomId: 'chain-lubrication',
    finderFilterId: 'chain-oil',
    nlPath: '/reparatie/ms-261-geen-kettingolie/',
    dePath: '/de/reparatur/ms-261-kettenschmierung/',
    nlTitle: 'STIHL MS 261 krijgt geen kettingolie: Oliepomp & Blad | STIHLDecoder',
    nlH1: 'STIHL MS 261 geen kettingolie — controles, oliepomp & onderdelen',
    nlDescription: 'Geen of te weinig kettingolie bij de STIHL MS 261? Controleer zaagbladkanaal, wormwiel en kettingoliepomp (.325 / 1,3 mm) met bewezen onderdelen.',
    deTitle: 'STIHL MS 261 Kettenschmierung funktioniert nicht: Ölpumpe & Schiene | STIHLDecoder',
    deH1: 'STIHL MS 261 keine Kettenschmierung — Ursachen, Schiene & Ölpumpe',
    deDescription: 'STIHL MS 261 schmiert die Kette nicht? Ölbohrung an der Schiene, Schnecke und Ölpumpenantrieb systematisch prüfen inkl. belegter Ersatzteile.',
    diagnosisOrderNl: [
      'Zaagblad en ketting veilig demonteren; oliekanaal en bladgroef vrijmaken.',
      'Kettingoliereservoir en aanzuigzeefje controleren op dikke of vervuilde olie.',
      'Wormwiel en oliepompaandrijving achter de koppelingstrommel controleren op slijtage.'
    ],
    diagnosisOrderDe: [
      'Führungsschiene und Sägekette sicher abnehmen; Ölbohrung und Schienennut reinigen.',
      'Kettenöltank und Ölsaugkopf auf Verunreinigungen oder verharztes Öl prüfen.',
      'Schnecke (Ölpumpenantrieb) und Ölpumpe hinter der Kupplungstrommel prüfen.'
    ]
  },
  {
    id: 'ms-260-stalls-idle',
    modelSlug: 'ms-260',
    symptomId: 'stalls-idle',
    finderFilterId: 'stalls-idle',
    nlPath: '/reparatie/ms-260-slaat-stationair-af/',
    dePath: '/de/reparatur/ms-260-geht-im-leerlauf-aus/',
    nlTitle: 'STIHL MS 260 slaat stationair af: Afstelling & Onderdelen | STIHLDecoder',
    nlH1: 'STIHL MS 260 slaat af — stationair, carburateur & keerringen',
    nlDescription: 'STIHL MS 260 slaat stationair af of loopt onregelmatig? Controleer stationair toerental (2.800 t/min), L/LA-basisafstelling, filters en valse lucht.',
    deTitle: 'STIHL MS 260 geht im Leerlauf aus: Vergaser & Falschluft | STIHLDecoder',
    deH1: 'STIHL MS 260 geht im Leerlauf aus — Leerlauf, Vergaser & Prüfung',
    deDescription: 'STIHL MS 260 stirbt im Leerlauf ab? Leerlaufdrehzahl (2.800 U/min), L/LA-Grundeinstellung, Filter und Kurbelgehäusedichtheit prüfen.',
    diagnosisOrderNl: [
      'Controleer en reinig eerst luchtfilter en brandstoffilter voordat u schroeven verdraait.',
      'Controleer stationair toerental en bekende carburateurbasisafstelling (L/LA).',
      'Blijft het toerental schommelen: test aanzuigrubber, impulsleiding en keerringen.'
    ],
    diagnosisOrderDe: [
      'Zuerst Luft- und Kraftstofffilter prüfen und reinigen, bevor Stellschrauben verändert werden.',
      'Leerlaufdrehzahl (2.800 U/min) und Vergaser-Grundeinstellung (L/LA) kontrollieren.',
      'Bei anhaltenden Schwankungen Ansaugstutzen, Impulsleitung und Wellendichtringe prüfen.'
    ]
  },
  {
    id: 'ms-260-no-start',
    modelSlug: 'ms-260',
    symptomId: 'no-start',
    finderFilterId: 'wont-start',
    nlPath: '/reparatie/ms-260-start-niet/',
    dePath: '/de/reparatur/ms-260-springt-nicht-an/',
    nlTitle: 'STIHL MS 260 start niet: Ontsteking, Bougie & Brandstof | STIHLDecoder',
    nlH1: 'STIHL MS 260 start niet — mogelijke oorzaken, controles & onderdelen',
    nlDescription: 'STIHL MS 260 start niet? Gebruik de gedocumenteerde startcontroles met bougie, ontstekingsluchtspleet, carburateurgegevens en bewezen onderdelen.',
    deTitle: 'STIHL MS 260 springt nicht an: Zündung, Kerze & Vergaser | STIHLDecoder',
    deH1: 'STIHL MS 260 springt nicht an — Prüfreihenfolge & Ersatzteile',
    deDescription: 'STIHL MS 260 startet nicht? Prüfen Sie Zündkerze, Zündmodul-Luftspalt, Saugkopf und Vergasermembranen anhand belegter MS-260-Sollwerte.',
    diagnosisOrderNl: [
      'Controleer choke-stand, compressieweerstand en verse tweetaktbrandstof.',
      'Bougie inspecteren (nat/verzopen versus droog zonder toevoer) en ontsteking testen.',
      'Controleer brandstofslang, aanzuigkop en carburateurmembranen bij droge bougie.'
    ],
    diagnosisOrderDe: [
      'Choke-Stellung, Kompression und frischen 1:50 Kraftstoff prüfen.',
      'Zündkerzenbild (nass vs. trocken) und Zündfunke bzw. Luftspalt kontrollieren.',
      'Bei trockener Kerze Kraftstoffschlauch, Saugkopf und Vergasermembranen prüfen.'
    ]
  },
  {
    id: 'ms-230-no-start',
    modelSlug: 'ms-230',
    symptomId: 'no-start',
    finderFilterId: 'wont-start',
    nlPath: '/reparatie/ms-230-start-niet/',
    dePath: '/de/reparatur/ms-230-springt-nicht-an/',
    nlTitle: 'STIHL MS 230 start niet: Oorzaken, Service Kit & Onderdelen | STIHLDecoder',
    nlH1: 'STIHL MS 230 start niet — diagnosevolgorde & passende onderdelen',
    nlDescription: 'STIHL MS 230 startproblemen verhelpen met gedocumenteerde fabrieks- en afstelwaarden, Service Kit, bougie en brandstofcontroles.',
    deTitle: 'STIHL MS 230 springt nicht an: Ursachen, Service Kit & Teile | STIHLDecoder',
    deH1: 'STIHL MS 230 springt nicht an — Diagnosepfad & Ersatzteile',
    deDescription: 'STIHL MS 230 startet schlecht oder gar nicht? Zündkerze, Kraftstofffilter, Luftfilter und Service Kit mit belegten MS-230-Daten prüfen.',
    diagnosisOrderNl: [
      'Controleer ontstekingsschakelaar en ververs eventueel verouderd mengsel in de tank.',
      'Demonteer luchtfilter en controleer de bougie op vonk en vervuiling.',
      'Controleer tankontluchting, brandstofaanzuigkop en carburateur bij uitblijvende toevoer.'
    ],
    diagnosisOrderDe: [
      'Schalterstellung prüfen und bei längerer Standzeit frisches Kraftstoffgemisch verwenden.',
      'Luftfilter prüfen sowie Zündkerze auf Zustand, Abstand und Zündfunke kontrollieren.',
      'Tankbelüftung, Kraftstoffsaugkopf und Vergaser prüfen, wenn kein Kraftstoff ankommt.'
    ]
  },
  {
    id: 'ms-170-no-start',
    modelSlug: 'ms-170',
    symptomId: 'no-start',
    finderFilterId: 'wont-start',
    nlPath: '/reparatie/ms-170-start-niet/',
    dePath: '/de/reparatur/ms-170-springt-nicht-an/',
    nlTitle: 'STIHL MS 170 start niet: Bougie, Carburateur & Service Kit | STIHLDecoder',
    nlH1: 'STIHL MS 170 start niet — controles, Service Kit & onderdelen',
    nlDescription: 'STIHL MS 170 start niet of blijft niet lopen? Check bougie, luchtfilter, aanzuigkop en het officiële MS 170 Service Kit met directe koopopties.',
    deTitle: 'STIHL MS 170 springt nicht an: Kerze, Vergaser & Service Kit | STIHLDecoder',
    deH1: 'STIHL MS 170 springt nicht an — Prüfschritte & Ersatzteile',
    deDescription: 'STIHL MS 170 startet nicht? Prüfen Sie Zündkerze, Luftfilter, Kraftstofffilter und das passende STIHL Service Kit inkl. Lieferstatus DE.',
    diagnosisOrderNl: [
      'Controleer of de zaag verzopen is door de bougie droog te maken en met open choke te ventileren.',
      'Controleer bougievonk, luchtspleet en conditie van lucht- en brandstoffilter.',
      'Controleer carburateur en impuls-/brandstofleidingen op verstopping of uitdroging.'
    ],
    diagnosisOrderDe: [
      'Bei abgesoffenem Motor Zündkerze trocknen und Brennraum kurz ohne Kerze durchlüften.',
      'Zündfunke, Elektrodenabstand sowie Luft- und Kraftstofffilter kontrollieren.',
      'Kraftstoffleitungen und Vergaser auf Verunreinigungen oder verhärtete Membranen prüfen.'
    ]
  },
  {
    id: 'ms-180-power-loss',
    modelSlug: 'ms-180',
    symptomId: 'power-loss',
    finderFilterId: 'loss-of-power',
    nlPath: '/reparatie/ms-180-verlies-van-vermogen/',
    dePath: '/de/reparatur/ms-180-leistungsverlust/',
    nlTitle: 'STIHL MS 180 verlies van vermogen: Filter, Koppeling & Onderdelen | STIHLDecoder',
    nlH1: 'STIHL MS 180 verliest vermogen — mogelijke oorzaken & onderdelen',
    nlDescription: 'STIHL MS 180 heeft te weinig kracht bij het zagen? Controleer luchtfilter, brandstofopbrengst, koppeling en slijtage met gedocumenteerde onderdelen.',
    deTitle: 'STIHL MS 180 Leistungsverlust unter Last: Filter, Kupplung & Teile | STIHLDecoder',
    deH1: 'STIHL MS 180 Leistungsverlust — Ursachen, Sollwerte & Ersatzteile',
    deDescription: 'STIHL MS 180 zieht im Schnitt nicht mehr durch? Luftfilter, Kraftstoffversorgung, Fliehkraftkupplung und Service Kit systematisch prüfen.',
    diagnosisOrderNl: [
      'Controleer eerst de kettingscherpte en luchtfilter voordat u motoronderdelen verdenkt.',
      'Controleer brandstoffilter (aanzuigkop) en tankontluchting op voldoende doorstroming.',
      'Inspecteer koppelingstrommel, uitlaatvonkenvanger (indien aanwezig) en zuigerveren.'
    ],
    diagnosisOrderDe: [
      'Zuerst Kettenschärfe und Luftfilter prüfen, bevor Motorteile zerlegt werden.',
      'Kraftstofffilter im Tank und Tankbelüftung auf ausreichenden Durchfluss kontrollieren.',
      'Kupplung, Auspuffdurchlass und Kolbenringe über die Wartungsöffnung prüfen.'
    ]
  },
  {
    id: '044-no-start',
    modelSlug: '044',
    symptomId: 'no-start',
    finderFilterId: 'wont-start',
    nlPath: '/reparatie/044-start-niet/',
    dePath: '/de/reparatur/044-springt-nicht-an/',
    nlTitle: 'STIHL 044 start niet: Bougie WSR 6 F, Walbro HD-10 & Onderdelen | STIHLDecoder',
    nlH1: 'STIHL 044 start niet — werkplaatswaarden, controles & onderdelen',
    nlDescription: 'STIHL 044 (70,7 cc) start niet? Doorloop de controles met gedocumenteerde bougie (WSR 6 F), Walbro HD-10 carburateurbasis en luchtspleet.',
    deTitle: 'STIHL 044 springt nicht an: Zündkerze WSR 6 F, Walbro & Teile | STIHLDecoder',
    deH1: 'STIHL 044 springt nicht an — Sollwerte, Prüfung & Ersatzteile',
    deDescription: 'STIHL 044 (70,7 cm³) startet nicht? Belegte Prüfschritte mit Zündkerze WSR 6 F (0,5 mm), Luftspalt 0,15–0,3 mm, Walbro HD-10 und Ersatzteilen.',
    diagnosisOrderNl: [
      'Controleer decompressieventiel (indien gemonteerd), trekstarter (Ø 3,5 mm) en brandstof.',
      'Controleer bougie (WSR 6 F / BPMR 7 A, 0,5 mm) en ontstekingsluchtspleet (0,15–0,3 mm).',
      'Controleer brandstofleiding en Walbro HD-10 carburateur op membraanslijtage.'
    ],
    diagnosisOrderDe: [
      'Dekompressionsventil, Anwerfseil (Ø 3,5 mm) und frisches Gemisch prüfen.',
      'Zündkerze (WSR 6 F / BPMR 7 A, 0,5 mm) und Zündmodul-Luftspalt (0,15–0,3 mm) prüfen.',
      'Kraftstoffzufuhr und Walbro HD-10 Vergaser auf verhärtete Membranen kontrollieren.'
    ]
  },
  {
    id: '029-carburetor',
    modelSlug: '029',
    symptomId: 'carburetor',
    finderFilterId: 'carburetor',
    nlPath: '/reparatie/029-carburateur-afstellen/',
    dePath: '/de/reparatur/029-vergaser-einstellen/',
    nlTitle: 'STIHL 029 carburateur afstellen & reviseren: Basiswaarden & Delen | STIHLDecoder',
    nlH1: 'STIHL 029 carburateur afstellen — basisinstelling, controles & delen',
    nlDescription: 'STIHL 029 loopt onregelmatig of moet worden afgesteld? Bekijk gedocumenteerde H/L/LA-basiswaarden, afpersdruk en bijbehorende revisieonderdelen.',
    deTitle: 'STIHL 029 Vergaser einstellen & prüfen: Grundwerte & Ersatzteile | STIHLDecoder',
    deH1: 'STIHL 029 Vergaser einstellen — Grundstellung, Druckprüfung & Teile',
    deDescription: 'STIHL 029 läuft unrund? Dokumentierte H-/L-/LA-Grundeinstellung, Drehzahlen (2.800 / 12.500 U/min) und belegte Vergaser-Ersatzteile.',
    diagnosisOrderNl: [
      'Reinig eerst luchtfilter en controleer brandstoffilter voordat u stelschroeven verdraait.',
      'Lees het exacte carburateurtype af en controleer H-, L- en LA-basisinstelling.',
      'Blijft de motor onregelmatig lopen: laat afpersdruk en aanzuigrubber controleren.'
    ],
    diagnosisOrderDe: [
      'Vor jeder Vergasereinstellung Luft- und Kraftstofffilter reinigen bzw. prüfen.',
      'Exakten Vergasertyp ablesen und H-, L- sowie LA-Grundeinstellung gemäß Doku prüfen.',
      'Bei anhaltenden Laufproblemen Vergaser abdrücken und Ansaugtrakt auf Falschluft testen.'
    ]
  },
  {
    id: '024-stalls-idle',
    modelSlug: '024',
    symptomId: 'stalls-idle',
    finderFilterId: 'stalls-idle',
    nlPath: '/reparatie/024-slaat-stationair-af/',
    dePath: '/de/reparatur/024-geht-im-leerlauf-aus/',
    nlTitle: 'STIHL 024 slaat stationair af: Keerringen, Carburateur & Delen | STIHLDecoder',
    nlH1: 'STIHL 024 slaat stationair af — oorzaken, controles & onderdelen',
    nlDescription: 'STIHL 024 (42 cc) blijft niet stationair lopen? Controleer L/LA-afstelling, brandstoffilter, carterdichtheid en bewezen vervangingsonderdelen.',
    deTitle: 'STIHL 024 geht im Leerlauf aus: Vergaser, Dichtringe & Teile | STIHLDecoder',
    deH1: 'STIHL 024 geht im Leerlauf aus — Prüfschritte & Ersatzteile',
    deDescription: 'STIHL 024 (42 cm³) hält kein Standgas? Prüfen Sie Leerlaufdrehzahl, Vergaser-Grundeinstellung und mögliche Falschluft inkl. Ersatzteilen.',
    diagnosisOrderNl: [
      'Controleer stationair toerental en verstoppingen in lucht- of brandstoffilter.',
      'Controleer basisafstelling van L- en LA-schroef volgens documentatie.',
      'Bij wegzakkend toerental na warmdraaien: controleer keerringen en rubbers op valse lucht.'
    ],
    diagnosisOrderDe: [
      'Leerlaufdrehzahl sowie Luft- und Kraftstofffilter auf Verschmutzung kontrollieren.',
      'Grundeinstellung von L- und LA-Schraube anhand der Modellangaben prüfen.',
      'Fällt der Leerlauf warm ab: Wellendichtringe und Ansaugstutzen auf Falschluft testen.'
    ]
  },
  {
    id: 'ms-341-power-loss',
    modelSlug: 'ms-341',
    symptomId: 'power-loss',
    finderFilterId: 'loss-of-power',
    nlPath: '/reparatie/ms-341-verlies-van-vermogen/',
    dePath: '/de/reparatur/ms-341-leistungsverlust/',
    nlTitle: 'STIHL MS 341 verlies van vermogen: Toerental, Filters & Delen | STIHLDecoder',
    nlH1: 'STIHL MS 341 verliest vermogen — controles, specs & onderdelen',
    nlDescription: 'STIHL MS 341 (59 cc) mist trekkracht onder belasting? Controleer luchtfilter, brandstoftoevoer, koppeling en cilinder/zuigeronderdelen.',
    deTitle: 'STIHL MS 341 Leistungsverlust: Drehzahl, Filter & Ersatzteile | STIHLDecoder',
    deH1: 'STIHL MS 341 Leistungsverlust unter Last — Ursachen & Ersatzteile',
    deDescription: 'STIHL MS 341 (59 cm³) bringt nicht die volle Leistung? Luftfilter, Saugkopf, Fliehkraftkupplung und Drehzahlwerte prüfen.',
    diagnosisOrderNl: [
      'Inspecteer luchtfilter en vervang bij zichtbare verzadiging met fijn zaagsel.',
      'Controleer brandstofslang en aanzuigkop zodat bij vollast geen mengseltekort ontstaat.',
      'Controleer koppeling en cilinder/zuigerconditie indien het maximale toerental inzakt.'
    ],
    diagnosisOrderDe: [
      'Luftfilter prüfen und bei Sättigung durch feinen Holzstaub ersetzen.',
      'Kraftstoffleitung und Saugkopf prüfen, damit unter Volllast kein Magerlauf entsteht.',
      'Kupplung sowie Kolben und Zylinder kontrollieren, wenn die Drehzahl unter Last abfällt.'
    ]
  },
  {
    id: 'fs-55-no-start',
    modelSlug: 'fs-55',
    symptomId: 'no-start',
    finderFilterId: 'wont-start',
    nlPath: '/reparatie/fs-55-start-niet/',
    dePath: '/de/reparatur/fs-55-springt-nicht-an/',
    nlTitle: 'STIHL FS 55 start niet: Bougie, Brandstof & Service Kit | STIHLDecoder',
    nlH1: 'STIHL FS 55 bosmaaier start niet — controles, Service Kit & delen',
    nlDescription: 'STIHL FS 55 bosmaaier start niet? Controleer bougie, luchtspleet, primer/brandstofslangen en het officiële FS 55 Service Kit.',
    deTitle: 'STIHL FS 55 springt nicht an: Zündkerze, Primer & Service Kit | STIHLDecoder',
    deH1: 'STIHL FS 55 Freischneider springt nicht an — Prüfschritte & Teile',
    deDescription: 'STIHL FS 55 startet nicht? Zündkerze, Elektrodenabstand, Kraftstoffprimer und das dokumentierte Service Kit Schritt für Schritt prüfen.',
    diagnosisOrderNl: [
      'Controleer brandstofbalg (primer) op scheurtjes en controleer verse 1:50 brandstof.',
      'Controleer luchtfilter en demonteer de bougie om elektrodenafstand en vonk te testen.',
      'Controleer aanzuigkop en carburateurmembranen als geen brandstof wordt opgepompt.'
    ],
    diagnosisOrderDe: [
      'Kraftstoffpumpe (Primer) auf Risse prüfen und frisches 1:50 Gemisch kontrollieren.',
      'Luftfilter und Zündkerze auf Sauberkeit, Elektrodenabstand und Zündfunken prüfen.',
      'Saugkopf und Vergaser kontrollieren, wenn sich der Primer nicht mit Kraftstoff füllt.'
    ]
  },
  {
    id: 'br-600-power-loss',
    modelSlug: 'br-600',
    symptomId: 'power-loss',
    finderFilterId: 'loss-of-power',
    nlPath: '/reparatie/br-600-verliest-vermogen/',
    dePath: '/de/reparatur/br-600-leistungsverlust/',
    nlTitle: 'STIHL BR 600 verliest vermogen: 4-MIX Klepspeling & Filter | STIHLDecoder',
    nlH1: 'STIHL BR 600 verliest vermogen — 4-MIX controles, specs & delen',
    nlDescription: 'STIHL BR 600 bladblazer verliest blaaskracht? Controleer luchtfilter, klepspeling (4-MIX), brandstofaanzuigkop en het officiële Service Kit.',
    deTitle: 'STIHL BR 600 Leistungsverlust: 4-MIX Ventilspiel, Filter & Teile | STIHLDecoder',
    deH1: 'STIHL BR 600 Leistungsverlust — 4-MIX Prüfung & Ersatzteile',
    deDescription: 'STIHL BR 600 Blasgerät hat zu wenig Leistung? Luftfilter, 4-MIX-Ventilspiel, Zündkerze und Service Kit mit belegten Ersatzteilen prüfen.',
    diagnosisOrderNl: [
      'Controleer het papieren luchtfilter en aanzuigrooster op verstopping of vocht.',
      'Controleer de 4-MIX klepspeling volgens werkplaatsvoorschrift bij moeilijk starten en krachtverlies.',
      'Inspecteer brandstofaanzuigkop en bougie met behulp van het officiële BR 600 Service Kit.'
    ],
    diagnosisOrderDe: [
      'Papier-Luftfilter und Ansauggitter auf Verschmutzung oder Feuchtigkeit prüfen.',
      '4-MIX Ventilspiel gemäß Herstellervorgabe kontrollieren, besonders bei Leistungsmangel.',
      'Kraftstoffsaugkopf und Zündkerze prüfen bzw. Service Kit verbauen.'
    ]
  },
  {
    id: 'hs-45-no-start',
    modelSlug: 'hs-45',
    symptomId: 'no-start',
    finderFilterId: 'wont-start',
    nlPath: '/reparatie/hs-45-start-niet/',
    dePath: '/de/reparatur/hs-45-springt-nicht-an/',
    nlTitle: 'STIHL HS 45 start niet: Ontsteking, Carburateur & Service Kit | STIHLDecoder',
    nlH1: 'STIHL HS 45 heggenschaar start niet — controles & onderdelen',
    nlDescription: 'STIHL HS 45 heggenschaar start niet? Controleer bougie, stopknop, brandstofslang en het officiële HS 45 Service Kit met actuele koopmogelijkheden.',
    deTitle: 'STIHL HS 45 springt nicht an: Zündung, Vergaser & Service Kit | STIHLDecoder',
    deH1: 'STIHL HS 45 Heckenschere springt nicht an — Prüfhilfe & Teile',
    deDescription: 'STIHL HS 45 startet nicht? Zündkerze, Luftfilter, Kraftstoffleitungen und das passende STIHL Service Kit systematisch prüfen.',
    diagnosisOrderNl: [
      'Controleer de stopschakelaar en ververs verouderde benzine na de winterstalling.',
      'Controleer luchtfilter en test de bougie op een zuivere, sterke ontstekingsvonk.',
      'Controleer brandstofslangen en carburateur op uitdroging of lekkage.'
    ],
    diagnosisOrderDe: [
      'Stoppschalter prüfen und nach Standzeiten altes Kraftstoffgemisch austauschen.',
      'Luftfilter prüfen sowie Zündkerze auf Zustand und kräftigen Zündfunken testen.',
      'Kraftstoffleitungen, Saugkopf und Vergaser auf Verhärtung oder Risse kontrollieren.'
    ]
  },
  {
    id: 'ts-410-no-start',
    modelSlug: 'ts-410',
    symptomId: 'no-start',
    finderFilterId: 'wont-start',
    nlPath: '/reparatie/ts-410-start-niet/',
    dePath: '/de/reparatur/ts-410-springt-nicht-an/',
    nlTitle: 'STIHL TS 410 start niet: Luchtfilter, Bougie & Service Kit | STIHLDecoder',
    nlH1: 'STIHL TS 410 doorslijper start niet — controles & onderdelen',
    nlDescription: 'STIHL TS 410 start niet op de bouwplaats? Controleer voorfilter/luchtfilter, bougie en brandstofsysteem met bewezen TS 410 onderdelen.',
    deTitle: 'STIHL TS 410 springt nicht an: Luftfilter, Kerze & Service Kit | STIHLDecoder',
    deH1: 'STIHL TS 410 Trennschleifer springt nicht an — Prüfung & Teile',
    deDescription: 'STIHL TS 410 startet nicht? Prüfen Sie Haupt-/Vorfilter auf Baustaub, Zündkerze und Kraftstoffsystem inkl. Service Kit mit Lieferstatus DE.',
    diagnosisOrderNl: [
      'Controleer onmiddellijk hoofdfilter en voorfilter: steen-/betonstof blokkeert de luchttoevoer snel.',
      'Controleer bougie op vonk en reinig eventueel de elektrodenafstand.',
      'Controleer brandstofaanzuigkop, decompressieventiel en carburateur op stofinfiltratie.'
    ],
    diagnosisOrderDe: [
      'Haupt- und Vorfilter sofort prüfen: mineralischer Staub setzt den Ansaugtrakt schnell zu.',
      'Zündkerze prüfen, reinigen und Elektrodenabstand sowie Zündfunken kontrollieren.',
      'Kraftstoffsaugkopf, Dekompressionsventil und Vergaser kontrollieren.'
    ]
  }
]);

export function getAllRepairAuthorityEntries() {
  return REPAIR_AUTHORITY_ALLOWLIST;
}

export function findRepairAuthorityEntryByNlPath(pathname) {
  const norm = String(pathname || '').trim().toLowerCase().replace(/\/+$/, '') + '/';
  return REPAIR_AUTHORITY_ALLOWLIST.find((e) => e.nlPath.toLowerCase() === norm) || null;
}

export function findRepairAuthorityEntryByDePath(pathname) {
  const norm = String(pathname || '').trim().toLowerCase().replace(/\/+$/, '') + '/';
  return REPAIR_AUTHORITY_ALLOWLIST.find((e) => e.dePath.toLowerCase() === norm) || null;
}

export function getRepairAuthorityEntriesForModel(modelSlug) {
  const norm = String(modelSlug || '').trim().toLowerCase();
  return REPAIR_AUTHORITY_ALLOWLIST.filter((e) => e.modelSlug === norm);
}
