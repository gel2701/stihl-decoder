/**
 * Interactive chainsaw start-diagnosis helper (NL + DE).
 *
 * Reuses the proven fitment catalog and the existing affiliate engine. It never
 * invents compatible parts: part rows come only from
 * PartCatalogResolver.getSectionsForModel() and direct offers come only from
 * getPartAffiliateOffers() after the existing market gates.
 */

import { PartCatalogResolver } from '../parts/PartCatalogResolver.js';
import { getPartAffiliateOffers } from '../search/IntelligentPartsSearchEngine.js';
import { partitionOffersForMarket, sortOffersForMarket, validateMarketAffiliateUrl } from '../affiliate/MarketContext.js';
import { getSafeModelPartsPath } from '../publicationRules.js';
import { getDeModelPartsPath, getDePublishedModels } from '../i18n/dePublication.js';
import { resolveRepairDriveProfile } from '../driveClassification.js';
import {
  INSTRUCTION_VIDEO_START_CAUSES_KEY,
  INSTRUCTION_VIDEO_COLD_WARM_START_KEY,
  isPetrolChainsawForStartVideo,
  normalizeInstructionVideoLocale,
  renderInstructionVideoTriggerHtml
} from './InstructionVideo.js';
import { renderMultiMarketplaceButtonsHtml } from './MarketplaceButtons.js';

export const START_DIAGNOSIS_SESSION_KEY = 'stihl_start_diagnosis_v1';
export const START_DIAGNOSIS_SESSION_WINDOW_MS = 30 * 60 * 1000;

export const START_DIAGNOSIS_SYMPTOMS = Object.freeze([
  {
    id: 'cold-no-start',
    priorities: ['fuel-mix', 'ignition', 'air-filter', 'fuel-system', 'exhaust', 'compression'],
    nl: {
      label: 'Kettingzaag start niet wanneer deze koud is',
      short: 'Start niet koud',
      resultIntro: 'Bij een koude motor beginnen de meeste veilige controles bij brandstof, startprocedure en ontsteking. Open hieronder de controles in deze volgorde.'
    },
    de: {
      label: 'Motorsäge startet nicht, wenn sie kalt ist',
      short: 'Startet nicht kalt',
      resultIntro: 'Bei kaltem Motor beginnen die meisten sicheren Prüfungen bei Kraftstoff, Startvorgang und Zündung. Öffne die Prüfungen unten in dieser Reihenfolge.'
    }
  },
  {
    id: 'warm-no-start',
    priorities: ['fuel-mix', 'fuel-system', 'ignition', 'air-filter', 'exhaust', 'compression'],
    nl: {
      label: 'Kettingzaag start niet wanneer deze warm is',
      short: 'Start niet warm',
      resultIntro: 'Een warme motor die niet start is vaak verzopen of heeft een warmteprobleem in de brandstoftoevoer of ontsteking. Controleer eerst de warme startprocedure en brandstof.'
    },
    de: {
      label: 'Motorsäge startet nicht, wenn sie warm ist',
      short: 'Startet nicht warm',
      resultIntro: 'Ein warmer Motor, der nicht startet, ist häufig abgesoffen oder hat ein wärmebedingtes Problem in der Kraftstoffzufuhr oder Zündung. Prüfe zuerst den Warmstartvorgang und den Kraftstoff.'
    }
  },
  {
    id: 'not-at-all',
    priorities: ['fuel-mix', 'ignition', 'fuel-system', 'air-filter', 'compression', 'exhaust'],
    nl: {
      label: 'Kettingzaag start helemaal niet',
      short: 'Start helemaal niet',
      resultIntro: 'Als de motor geen enkele ontsteking geeft, controleer je eerst of brandstof en ontsteking überhaupt aanwezig zijn. Voer alleen de veilige controles hieronder uit.'
    },
    de: {
      label: 'Motorsäge startet überhaupt nicht',
      short: 'Startet gar nicht',
      resultIntro: 'Wenn der Motor keine einzige Zündung zeigt, prüfe zuerst, ob Kraftstoff und Zündung überhaupt vorhanden sind. Führe nur die sicheren Prüfungen unten durch.'
    }
  },
  {
    id: 'starts-then-dies',
    priorities: ['fuel-mix', 'air-filter', 'fuel-system', 'ignition', 'exhaust', 'compression'],
    nl: {
      label: 'Kettingzaag start maar slaat direct af',
      short: 'Slaat direct af',
      resultIntro: 'Als de motor wel aanslaat maar direct afslaat, spelen choke, luchtfilter en brandstoftoevoer vaak een rol. Controleer ook of de stationairloop niet te laag staat.'
    },
    de: {
      label: 'Motorsäge startet, geht aber sofort aus',
      short: 'Geht sofort aus',
      resultIntro: 'Wenn der Motor zwar anspringt, aber sofort ausgeht, spielen Choke, Luftfilter und Kraftstoffzufuhr oft eine Rolle. Prüfe auch, ob die Leerlaufdrehzahl zu niedrig ist.'
    }
  }
]);

export const START_DIAGNOSIS_CHECKS = Object.freeze([
  {
    id: 'fuel-mix',
    number: 1,
    partGroups: ['fuel_filter', 'fuel_hose'],
    nl: {
      title: 'Brandstof en mengsmering',
      summary: 'Verse brandstof, de juiste mengverhouding en een goed sluitende tank zijn de basis.',
      steps: [
        'Gebruik alleen verse brandstof volgens de handleiding van jouw model. Voor veel 2-takt kettingzagen is dat loodvrije benzine met de voorgeschreven 2-takt motorolie (vaak 1:50) of kant-en-klare alkylaatbrandstof.',
        'Controleer het brandstofniveau en of de tankdop en ontluchting volgens de handleiding correct zijn geplaatst. Een gesloten of vervuilde ontluchting kan de brandstoftoevoer blokkeren.',
        'Ruik je een sterke brandstofgeur of is de bougie nat, ga dan uit van een verzopen motor en volg de ontzopingsprocedure uit de handleiding.',
        'Gebruik nooit startspray, ether of een andere startvloeistof en tap geen brandstof af in de buurt van open vuur.'
      ],
      warning: 'Rook niet en werk alleen buiten of in een goed geventileerde ruimte, uit de buurt van ontstekingsbronnen.',
      modelNote: 'Bij M-Tronic (C-M) en STIHL Injection (MS 500i) geldt hetzelfde brandstof- en mengvoorschrift uit de handleiding. Start niet met een afwijkende procedure.',
      dealer: 'Blijft de zaag verzopen of ruik je brandstoflekkage, stop dan en laat de dealer de brandstoftoevoer controleren.'
    },
    de: {
      title: 'Kraftstoff und Zweitaktmischung',
      summary: 'Frischer Kraftstoff, das richtige Mischungsverhältnis und ein dicht schließender Tank sind die Grundlage.',
      steps: [
        'Verwende nur frischen Kraftstoff gemäß der Anleitung deines Modells. Bei vielen Zweitakt-Motorsägen ist das bleifreies Benzin mit dem vorgeschriebenen Zweitaktöl (oft 1:50) oder fertiges Alkylatbenzin.',
        'Prüfe den Kraftstoffstand und ob Tankdeckel und Belüftung gemäß der Anleitung richtig sitzen. Eine geschlossene oder verschmutzte Belüftung kann die Kraftstoffzufuhr blockieren.',
        'Riechst du stark nach Kraftstoff oder ist die Zündkerze nass, gehe von einem abgesoffenen Motor aus und folge dem Verfahren für einen abgesoffenen Motor aus der Anleitung.',
        'Verwende niemals Startspray, Ether oder andere Starthilfeflüssigkeiten und lasse keinen Kraftstoff in der Nähe von offenen Flammen ab.'
      ],
      warning: 'Nicht rauchen und nur im Freien oder in einem gut belüfteten Bereich, fern von Zündquellen, arbeiten.',
      modelNote: 'Bei M-Tronic (C-M) und STIHL Injection (MS 500i) gilt dieselbe Kraftstoff- und Mischvorschrift aus der Anleitung. Starte nicht mit einem abweichenden Verfahren.',
      dealer: 'Bleibt die Säge abgesoffen oder riechst du ein Kraftstoffleck, stoppe und lass die Kraftstoffzufuhr vom Fachhändler prüfen.'
    }
  },
  {
    id: 'air-filter',
    number: 2,
    partGroups: ['air_filter'],
    nl: {
      title: 'Luchtfilter',
      summary: 'Een verstopt of beschadigd luchtfilter verstoort het mengsel en maakt starten moeilijker.',
      steps: [
        'Laat de motor afkoelen en controleer het luchtfilter visueel op zaagsel, stof, hars en beschadigingen.',
        'Reinig of vervang het filter volgens de handleiding van jouw model. Klop een papieren filter niet uit en blaas het niet uit met perslucht als de handleiding dat verbiedt.',
        'Start de motor nooit zonder luchtfilter en laat een filter dat door brandstof of olie nat is geworden door de dealer beoordelen.',
        'Monteer het filter en deksel correct; een niet goed sluitend deksel laat vuil binnen en kan het mengsel verstoren.'
      ],
      warning: 'Start de motor nooit zonder luchtfilter: vuil kan de motor beschadigen en brandgevaar opleveren.',
      modelNote: 'Bij M-Tronic beïnvloeden filter en brandstofsysteem ook de regelkalibratie. Gebruik uitsluitend het voorgeschreven filter voor jouw model.',
      dealer: 'Bij zware vervuiling, olie in het filter of aanhoudende problemen na vervanging: raadpleeg de dealer.'
    },
    de: {
      title: 'Luftfilter',
      summary: 'Ein verstopfter oder beschädigter Luftfilter stört das Gemisch und erschwert den Start.',
      steps: [
        'Lass den Motor abkühlen und prüfe den Luftfilter visuell auf Sägespäne, Staub, Harz und Beschädigungen.',
        'Reinige oder ersetze den Filter gemäß der Anleitung deines Modells. Klopfe einen Papierfilter nicht aus und blase ihn nicht mit Druckluft aus, wenn die Anleitung das verbietet.',
        'Starte den Motor niemals ohne Luftfilter und lass einen mit Kraftstoff oder Öl durchnässten Filter vom Fachhändler beurteilen.',
        'Montiere Filter und Deckel korrekt; ein nicht richtig schließender Deckel lässt Schmutz eindringen und kann das Gemisch stören.'
      ],
      warning: 'Starte den Motor niemals ohne Luftfilter: Schmutz kann den Motor beschädigen und Brandgefahr verursachen.',
      modelNote: 'Bei M-Tronic beeinflussen Filter und Kraftstoffsystem auch die Regelkalibrierung. Verwende ausschließlich den vorgeschriebenen Filter für dein Modell.',
      dealer: 'Bei starker Verschmutzung, Öl im Filter oder anhaltenden Problemen nach dem Wechsel: Fachhändler aufsuchen.'
    }
  },
  {
    id: 'ignition',
    number: 3,
    partGroups: ['spark_plug', 'ignition_module'],
    nl: {
      title: 'Bougie en ontsteking',
      summary: 'Een natte, verbrande of beschadigde bougie en een storing in de ontsteking kunnen elke ontsteking laten uitblijven.',
      steps: [
        'Laat de motor afkoelen, schakel de motor uit met de stopknop en trek de bougiedop er alleen bij een uitgeschakelde motor af.',
        'Draai de bougie eruit met de juiste bougiesleutel en beoordeel de elektroden: nat, roetig, verbrand of beschadigd.',
        'Vervang de bougie door exact het type en de elektrodenafstand uit de handleiding van jouw model. Een “universele” bougie bestaat niet.',
        'Controleer de bougiedop zichtbaar op beschadiging. Vervang of herstel geen bekabeling als je niet zeker weet welk onderdeel voor jouw model is voorgeschreven.'
      ],
      warning: 'Voer nooit een vonktest uit met een losse bougie tegen het motorhuis. Dit is brandgevaarlijk en kan de elektronische ontsteking beschadigen.',
      modelNote: 'M-Tronic en STIHL Injection gebruiken elektronische ontsteking. Grijp niet in de bekabeling of regeleenheid; bij een C-M uitvoering kunnen ontsteking en regeleenheid alleen met het juiste diagnosesysteem worden gecontroleerd.',
      dealer: 'Geen vonk met een nieuwe, correcte bougie of een natte of beschadigde elektrode: laat bougiedop, kabelboom en ontstekingsmodule door de dealer controleren.'
    },
    de: {
      title: 'Zündkerze und Zündung',
      summary: 'Eine nasse, verbrannte oder beschädigte Zündkerze und eine Störung in der Zündung können jeden Zündfunken verhindern.',
      steps: [
        'Lass den Motor abkühlen, schalte ihn mit dem Stoppschalter aus und ziehe den Zündkerzenstecker nur bei ausgeschaltetem Motor ab.',
        'Drehe die Zündkerze mit dem passenden Zündkerzenschlüssel heraus und beurteile die Elektroden: nass, verrußt, verbrannt oder beschädigt.',
        'Ersetze die Zündkerze durch genau den Typ und den Elektrodenabstand aus der Anleitung deines Modells. Eine „Universalkerze“ gibt es nicht.',
        'Prüfe den Zündkerzenstecker visuell auf Beschädigungen. Repariere keine Verkabelung, wenn du nicht sicher weißt, welches Teil für dein Modell vorgeschrieben ist.'
      ],
      warning: 'Führe niemals einen Zündfunken-Test mit einer losen Zündkerze am Motorgehäuse durch. Das ist brandgefährlich und kann die elektronische Zündung beschädigen.',
      modelNote: 'M-Tronic und STIHL Injection verwenden eine elektronische Zündung. Greife nicht in die Verkabelung oder das Steuergerät ein; bei einer C-M-Ausführung lassen sich Zündung und Steuergerät nur mit dem passenden Diagnosesystem prüfen.',
      dealer: 'Kein Funke mit einer neuen, korrekten Zündkerze oder eine nasse bzw. beschädigte Elektrode: Zündkerzenstecker, Kabelbaum und Zündmodul vom Fachhändler prüfen lassen.'
    }
  },
  {
    id: 'exhaust',
    number: 4,
    partGroups: ['exhaust'],
    nl: {
      title: 'Uitlaat en vonkenscherm, indien aanwezig',
      summary: 'Een verstopte uitlaat of vonkenscherm kan uitlaatgassen belemmeren, vooral bij een warme motor en vermogensverlies.',
      steps: [
        'Laat de motor eerst volledig afkoelen.',
        'Controleer visueel de uitlaatopening op vuil, bladeren, insectennesten of zware koolaanslag.',
        'Verwijder of verander het uitlaatdeksel of het vonkenscherm niet zelf en gebruik geen scherp gereedschap in de uitlaat.',
        'Laat een vermoede verstopping of beschadigde uitlaat door de vakhandelaar reinigen of vervangen.'
      ],
      warning: 'Uitlaat en vonkenscherm kunnen heet worden. Demonteer of wijzig het vonkenscherm nooit: dat kan brandgevaar opleveren en de wettelijke conformiteit aantasten.',
      modelNote: 'Niet elk model heeft een vonkenscherm; raadpleeg de handleiding. Het verwijderen van een aanwezig vonkenscherm is niet toegestaan.',
      dealer: 'Verstopte of beschadigde uitlaat: laat de uitlaat door de dealer reinigen of vervangen.'
    },
    de: {
      title: 'Auspuff und Funkenfänger, falls vorhanden',
      summary: 'Ein verstopfter Auspuff oder Funkenfänger kann Abgase behindern, besonders bei warmem Motor und Leistungsverlust.',
      steps: [
        'Lass den Motor zuerst vollständig abkühlen.',
        'Prüfe die Auspufföffnung visuell auf Schmutz, Blätter, Insektennester oder starke Rußablagerungen.',
        'Entferne oder verändere Auspuffdeckel und Funkenfänger nicht selbst und verwende kein scharfes Werkzeug im Auspuff.',
        'Lass eine vermutete Verstopfung oder einen beschädigten Auspuff vom Fachhändler reinigen oder ersetzen.'
      ],
      warning: 'Auspuff und Funkenfänger können heiß werden. Demontiere oder verändere den Funkenfänger niemals: Das kann Brandgefahr verursachen und die gesetzliche Konformität beeinträchtigen.',
      modelNote: 'Nicht jedes Modell hat einen Funkenfänger; siehe Anleitung. Das Entfernen eines vorhandenen Funkenfängers ist nicht zulässig.',
      dealer: 'Verstopfter oder beschädigter Auspuff: Auspuff vom Fachhändler reinigen oder ersetzen lassen.'
    }
  },
  {
    id: 'compression',
    number: 5,
    partGroups: ['cylinder_piston'],
    nl: {
      title: 'Compressie, zuiger en cilinder',
      summary: 'Als het startkoord te licht doortrekt of de motor geen compressie meer opbouwt, is interne motorservice nodig.',
      steps: [
        'Stop de motor en schakel de ontsteking uit.',
        'Trek het startkoord langzaam uit: je hoort en voelt de normale compressieweerstand. Een decompressieklep (indien aanwezig) kan de eerste trek lichter maken.',
        'Vergelijk de weerstand nooit met een andere machine en steek geen schroevendraaier of plug in het bougiegat.',
        'Stop bij een metaalachtig schurend geluid, een vastlopende starter of helemaal geen weerstand en laat de machine staan.'
      ],
      warning: 'Doe geen eigen compressiemeting via het bougiegat en open de motor niet zelf; meetapparatuur en demonteren horen bij de vakhandelaar.',
      modelNote: 'Een vastgelopen of bekraste zuiger of cilinder door een te arm mengsel of oververhitting vraagt dealerreparatie. Verdere startpogingen kunnen de schade vergroten.',
      dealer: 'Geen compressie, metaalgeluid of een machine die direct na start vastloopt: direct naar de dealer.'
    },
    de: {
      title: 'Kompression, Kolben und Zylinder',
      summary: 'Zieht sich das Startseil zu leicht durch oder baut der Motor keine Kompression mehr auf, ist ein interner Motorservice nötig.',
      steps: [
        'Stoppe den Motor und schalte die Zündung aus.',
        'Ziehe das Startseil langsam heraus: Du hörst und spürst den normalen Kompressionswiderstand. Ein Dekompressionsventil (falls vorhanden) kann den ersten Zug erleichtern.',
        'Vergleiche den Widerstand niemals mit einer anderen Maschine und stecke keinen Schraubendreher oder Stopfen in die Zündkerzenbohrung.',
        'Stoppe bei einem metallisch schleifenden Geräusch, einem blockierenden Starter oder gar keinem Widerstand und lass die Maschine stehen.'
      ],
      warning: 'Führe keine eigene Kompressionsmessung über die Zündkerzenbohrung durch und öffne den Motor nicht selbst; Messgeräte und Demontage gehören zum Fachhändler.',
      modelNote: 'Ein festgelaufener oder verkratzter Kolben bzw. Zylinder durch zu mageres Gemisch oder Überhitzung erfordert eine Händlerreparatur. Weitere Startversuche können den Schaden vergrößern.',
      dealer: 'Keine Kompression, Metallgeräusche oder eine Maschine, die direkt nach dem Start festläuft: sofort zum Fachhändler.'
    }
  },
  {
    id: 'fuel-system',
    number: 6,
    partGroups: ['carburetor', 'fuel_filter', 'fuel_hose'],
    nl: {
      title: 'Brandstoffilter, brandstofslangen en carburateur',
      summary: 'Een verstopte filter, poreuze slangen of een carburateurprobleem verstoren de brandstoftoevoer. M-Tronic en injectie vragen een andere diagnose.',
      steps: [
        'Controleer met koude motor en zonder roken de zichtbare brandstofslangen op barsten, harde plekken of lekkage.',
        'Controleer of het brandstoffilter of de aanzuigkop volgens de handleiding vuil is. Vervang filters en slangen alleen door het exacte onderdeelnummer voor jouw model.',
        'Draai nooit blind aan de H/L-stelschroeven van een carburateur; een te arm mengsel kan oververhitting en motorschade geven.',
        'M-Tronic (C-M) heeft geen handmatige H/L-stelschroeven. MS 500i heeft brandstofinjectie en een handmatige brandstofpomp; volg de startprocedure uit de handleiding.'
      ],
      warning: 'Brandstof is licht ontvlambaar. Werk nabij de brandstof alleen met koude motor en zonder ontstekingsbronnen. Gebruik geen universele carburateur- of membraanset; alleen het voorgeschreven onderdeel is aantoonbaar compatibel.',
      modelNote: 'M-Tronic: elektronische brandstofregeling, dealer-diagnose bij storing. STIHL Injection (MS 500i): geen carburateur; druk de handmatige brandstofpomp meerdere keren in zoals in de handleiding en gebruik de decompressieklep indien voorgeschreven. Blijf niet herhaald starten bij een lege of niet-aanzuigende pomp.',
      dealer: 'Aanhoudende brandstoftoevoerproblemen, lekkage, carburateurrevisie, M-Tronic- of injectiestoring: dealer.'
    },
    de: {
      title: 'Kraftstofffilter, Kraftstoffschläuche und Vergaser',
      summary: 'Ein verstopfter Filter, poröse Schläuche oder ein Vergaserproblem stören die Kraftstoffzufuhr. M-Tronic und Einspritzung erfordern eine andere Diagnose.',
      steps: [
        'Prüfe bei kaltem Motor und ohne Rauchen die sichtbaren Kraftstoffschläuche auf Risse, harte Stellen oder Leckagen.',
        'Prüfe gemäß der Anleitung, ob Kraftstofffilter oder Saugkopf verschmutzt sind. Ersetze Filter und Schläuche nur durch die exakte Teilenummer für dein Modell.',
        'Drehe niemals blind an den H/L-Einstellschrauben eines Vergasers; ein zu mageres Gemisch kann Überhitzung und Motorschaden verursachen.',
        'M-Tronic (C-M) hat keine manuellen H/L-Einstellschrauben. MS 500i hat Kraftstoffeinspritzung und eine manuelle Kraftstoffpumpe; folge dem Startvorgang aus der Anleitung.'
      ],
      warning: 'Kraftstoff ist leicht entflammbar. Arbeite in der Nähe von Kraftstoff nur mit kaltem Motor und ohne Zündquellen. Verwende kein Universal-Vergaserset oder keine universelle Membranset; nur das vorgeschriebene Teil ist nachweislich kompatibel.',
      modelNote: 'M-Tronic: elektronische Kraftstoffregelung, Händlerdiagnose bei Störung. STIHL Injection (MS 500i): kein Vergaser; drücke die manuelle Kraftstoffpumpe mehrmals wie in der Anleitung und nutze das Dekompressionsventil, falls vorgeschrieben. Starte nicht wiederholt bei leerer oder nicht ansaugender Pumpe.',
      dealer: 'Anhaltende Kraftstoffzufuhrprobleme, Leckage, Vergaserrevision, M-Tronic- oder Einspritzstörung: Fachhändler.'
    }
  }
]);

const CHECKS_BY_ID = Object.freeze(Object.fromEntries(START_DIAGNOSIS_CHECKS.map((check) => [check.id, check])));
const SYMPTOMS_BY_ID = Object.freeze(Object.fromEntries(START_DIAGNOSIS_SYMPTOMS.map((symptom) => [symptom.id, symptom])));

const PART_GROUPS = Object.freeze({
  spark_plug: {
    category: 'ontsteking',
    limit: 2,
    nl: { label: 'Bougies', link: 'Zoek bougies', searchTerm: 'bougie' },
    de: { label: 'Zündkerzen', link: 'Zündkerzen suchen', searchTerm: 'Zündkerze' }
  },
  ignition_module: {
    category: 'ontsteking',
    limit: 1,
    nl: { label: 'Ontstekingsmodules', link: 'Zoek ontstekingsmodules', searchTerm: 'ontstekingsmodule' },
    de: { label: 'Zündmodule', link: 'Zündmodule suchen', searchTerm: 'Zündmodul' }
  },
  air_filter: {
    category: 'filters',
    limit: 2,
    nl: { label: 'Luchtfilters', link: 'Zoek luchtfilters', searchTerm: 'luchtfilter' },
    de: { label: 'Luftfilter', link: 'Luftfilter suchen', searchTerm: 'Luftfilter' }
  },
  fuel_filter: {
    category: 'filters',
    limit: 2,
    nl: { label: 'Brandstoffilters', link: 'Zoek brandstoffilters', searchTerm: 'brandstoffilter' },
    de: { label: 'Kraftstofffilter', link: 'Kraftstofffilter suchen', searchTerm: 'Kraftstofffilter' }
  },
  fuel_hose: {
    category: null,
    limit: 2,
    nl: { label: 'Brandstofslangen', link: 'Zoek brandstofslangen', searchTerm: 'brandstofslang' },
    de: { label: 'Kraftstoffschläuche', link: 'Kraftstoffschläuche suchen', searchTerm: 'Kraftstoffschlauch' }
  },
  carburetor: {
    category: 'carburateur',
    limit: 2,
    nl: { label: 'Carburateurs en revisiesets', link: 'Zoek carburateurs en revisiesets', searchTerm: 'carburateur' },
    de: { label: 'Vergaser und Reparatursets', link: 'Vergaser und Reparatursets suchen', searchTerm: 'Vergaser' }
  },
  cylinder_piston: {
    category: null,
    limit: 2,
    nl: { label: 'Cilinders en zuigers', link: 'Zoek cilinders en zuigers', searchTerm: 'cilinder' },
    de: { label: 'Zylinder und Kolben', link: 'Zylinder und Kolben suchen', searchTerm: 'Zylinder' }
  },
  exhaust: {
    category: null,
    limit: 2,
    nl: { label: 'Uitlaatonderdelen', link: 'Zoek uitlaatonderdelen', searchTerm: 'uitlaat' },
    de: { label: 'Auspuffteile', link: 'Auspuffteile suchen', searchTerm: 'Auspuff' }
  }
});

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character]);
}

function normalizeVariant(value) {
  return String(value || '')
    .replace(/[^a-zA-Z0-9 ._+()\/-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
}

function normalizeModelQuery(value) {
  return String(value || '').trim().toLowerCase().slice(0, 80);
}

function resolveSelectedModel(database, modelQuery, isDe = false) {
  const query = normalizeModelQuery(modelQuery);
  if (!query) return { model: null, modelNotFound: false };
  const allModels = Array.isArray(database?.models) ? database.models : [];
  const allowedModels = isDe ? getDePublishedModels(database) : allModels;
  const match = allowedModels.find((model) => {
    if (!isPetrolChainsawForStartVideo(model)) return false;
    const slug = String(model.slug || '').trim().toLowerCase();
    const id = String(model.id || '').trim().toLowerCase();
    return slug === query || id === query;
  });
  if (match) return { model: match, modelNotFound: false };
  const foundOther = allModels.find((model) => {
    const slug = String(model.slug || '').trim().toLowerCase();
    const id = String(model.id || '').trim().toLowerCase();
    return slug === query || id === query;
  });
  return { model: null, modelNotFound: Boolean(foundOther) };
}

function normalizeVariantKey(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function resolveEngineTech(model, variant) {
  if (!model) return 'PETROL_2STROKE';
  const profile = resolveRepairDriveProfile(model, {});
  const baseTech = String(profile?.classification?.engine_technology || '');
  const modelName = `${model.model_name || model.name || ''}`.toLowerCase();
  const combined = `${modelName} ${String(variant || '').toLowerCase()}`;
  if (/INJECTION/i.test(baseTech) || /\b500i\b|stihl\s*injection/i.test(modelName)) return 'INJECTION';
  if (/TRONIC/i.test(baseTech) || /(^|\s)c[- ]?m(\s|-|$)/i.test(combined) || /m-tronic/i.test(combined)) return 'M_TRONIC';
  return 'PETROL_2STROKE';
}

function inferEngineTechSimple(modelName, variant = '') {
  const combined = `${String(modelName || '').toLowerCase()} ${String(variant || '').toLowerCase()}`;
  if (/\b500i\b|stihl\s*injection/.test(combined)) return 'INJECTION';
  if (/(^|\s)c[- ]?m(\s|-|$)/.test(combined) || /m-tronic/.test(combined)) return 'M_TRONIC';
  return 'PETROL_2STROKE';
}

function engineLabel(tech, isDe) {
  if (tech === 'INJECTION') return isDe ? 'STIHL Injection (Kraftstoffeinspritzung)' : 'STIHL Injection (brandstofinjectie)';
  if (tech === 'M_TRONIC') return isDe ? 'M-Tronic (C-M)' : 'M-Tronic (C-M)';
  return isDe ? 'Klassischer Zweitaktmotor mit Vergaser' : 'Klassieke tweetakt met carburateur';
}

function engineNote(tech, isDe) {
  if (tech === 'INJECTION') {
    return isDe
      ? 'Dieses Modell hat keinen Vergaser und keinen Choke. Befolge die Startprozedur und die Anzahl der Pumpstöße der manuellen Kraftstoffpumpe gemäß der Anleitung. Bei einer Störung der Einspritzung ist der Fachhändler zuständig.'
      : 'Dit model heeft geen carburateur en geen choke. Volg de startprocedure en het aantal keren indrukken van de handmatige brandstofpomp uit de handleiding. Bij een injectiestoring is de dealer aan zet.';
  }
  if (tech === 'M_TRONIC') {
    return isDe
      ? 'Diese Ausführung hat keine manuellen H/L-Einstellschrauben. Elektronische Störungen werden ausschließlich mit dem vorgeschriebenen STIHL-Diagnosesystem beim Fachhändler geprüft.'
      : 'Deze uitvoering heeft geen handmatige H/L-stelschroeven. Elektronische storingen worden alleen met het voorgeschreven STIHL-diagnosesysteem bij de dealer gecontroleerd.';
  }
  return isDe
    ? 'Choke, Primer und Leerlaufeinstellung unterscheiden sich je nach Modell und Generation. Ausführungen mit C-M (M-Tronic) haben keine manuellen H/L-Einstellschrauben; prüfe dein Typenschild.'
    : 'Choke, primer en stationair afstelling verschillen per model en generatie. Uitvoeringen met C-M (M-Tronic) hebben geen handmatige H/L-stelschroeven; controleer je typeplaatje.';
}

function classifyPartGroup(name, lowerName) {
  // Maintenance/service kits combine several parts and are deliberately not
  // presented as a single maintenance part; they remain available via search.
  if (/onderhoudsset|service\s*kit|wartungsset|set van \d+/.test(lowerName)) return null;

  if (/(^|\s)bougie(\s|$)|bougie\s+(?:ngk|bosch|stihl)|zündkerze|spark plug/.test(lowerName) && !/bougiekap|bougiestekker|stecker|connector|kabel|sleutel|tool/.test(lowerName)) {
    return 'spark_plug';
  }
  if (/(luchtfilter|luftfilter|air filter|vliesluchtfilter)/.test(lowerName) && !/deksel|deckel|cover|huis|gehäuse|voet|base|bracket|halter/.test(lowerName)) {
    return 'air_filter';
  }
  if (/(brandstoffilter|brandstofzuigkop|benzinfilter|kraftstofffilter|fuel filter|fuel strainer|tankfilter|zuigkop|saugkopf|ansaugkopf)/.test(lowerName) && !/olie|öl|\boil\b/.test(lowerName)) {
    return 'fuel_filter';
  }
  if (/(brandstofslang|benzinschlauch|kraftstoffschlauch|fuel hose|brandstofleiding|benzineleiding|impulsslang|impulsschlauch)/.test(lowerName) && !/olie|öl|\boil\b/.test(lowerName)) {
    return 'fuel_hose';
  }
  if (/(carburateur|vergaser|carburetor|membraanset|revisieset|reparatursatz|membran)/.test(lowerName) && !/deksel|deckel|cover|bracket|bevestiging|afstelkaliber|speciaal gereedschap|slang|filter/.test(lowerName)) {
    return 'carburetor';
  }
  if (/(ontstekingsmodule|ontstekingsspoel|ontstekingseenheid|zündspule|zündmodul|zündungselektronik|ignition module|ignition coil|steuergerät|m-tronic)/.test(lowerName)) {
    return 'ignition_module';
  }
  if (/(cilinder|zylinder|cylinder|zuiger|kolben|piston)/.test(lowerName) && !/pakking|dichtung|gasket|\bpen\b|pin|veer|feder|ring|bout|schroef|moer|stud|bushing|seal|keerring|klem|clip|dichtring/.test(lowerName)) {
    return 'cylinder_piston';
  }
  if (/(uitlaat|auspuff|exhaust|muffler|schalldämpfer|funkenfänger|vonkenscherm|spark arrester)/.test(lowerName) && !/pakking|dichtung|gasket|behuizing|gehäuse|housing|deksel|cover|schroef|bout|moer/.test(lowerName)) {
    return 'exhaust';
  }
  return null;
}

function collectPartsByGroup(sections) {
  const groups = Object.fromEntries(Object.keys(PART_GROUPS).map((id) => [id, []]));
  const seen = new Set();
  for (const section of sections || []) {
    for (const part of section?.parts || []) {
      const pn = String(part?.part_number || '').replace(/\s+/g, '');
      if (!/^\d{11}$/.test(pn) || seen.has(pn)) continue;
      const name = String(part?.part_name || '').trim();
      if (!name) continue;
      const groupId = classifyPartGroup(name, name.toLowerCase());
      if (!groupId) continue;
      seen.add(pn);
      groups[groupId].push({ partNumber: pn, partName: name, sectionName: section?.section_name || '' });
    }
  }
  return groups;
}

function buildModelOptions(database, isDe = false) {
  const models = isDe ? getDePublishedModels(database) : (Array.isArray(database?.models) ? database.models : []);
  const seen = new Set();
  return models
    .filter((model) => {
      if (!isPetrolChainsawForStartVideo(model)) return false;
      const slug = String(model.slug || '').trim();
      if (!slug || seen.has(slug)) return false;
      seen.add(slug);
      return true;
    })
    .map((model) => {
      const variantNames = new Set(Array.isArray(model.variants) ? model.variants.filter((v) => typeof v === 'string' && v.trim()).map((v) => v.trim()) : []);
      for (const entry of PartCatalogResolver.getVerifiedVariantsForModel(model, database) || []) {
        const name = String(entry?.variant_name || entry?.variant_key || '').trim();
        if (name) variantNames.add(name);
      }
      return {
        slug: String(model.slug || '').trim(),
        name: String(model.model_name || model.name || model.slug).trim(),
        variants: Array.from(variantNames),
        partsPath: isDe ? getDeModelPartsPath(model) : getSafeModelPartsPath(model)
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'nl'));
}

function buildDiagnosisHref(basePath, { modelParam, variantParam, modelSlug, variant }) {
  const hashIndex = basePath.indexOf('#');
  const pathPart = hashIndex >= 0 ? basePath.slice(0, hashIndex) : basePath;
  const hashPart = hashIndex >= 0 ? basePath.slice(hashIndex) : '';
  if (!modelSlug) return basePath;
  const params = new URLSearchParams();
  params.set(modelParam, modelSlug);
  if (variant) params.set(variantParam, variant);
  return `${pathPart}?${params.toString()}${hashPart}`;
}

function formatPartNumber(pn) {
  return String(pn).replace(/(\d{4})(\d{3})(\d{4})/, '$1 $2 $3');
}

function getDirectOffers(partNumber, partName, market, cache) {
  if (cache.has(partNumber)) return cache.get(partNumber);
  const multi = getPartAffiliateOffers(partNumber, partName, { market });
  const candidates = Array.isArray(multi?.direct_offers) ? multi.direct_offers : [];
  const valid = candidates.filter((offer) => offer && offer.url && validateMarketAffiliateUrl(offer.url, market).valid);
  const direct = sortOffersForMarket(partitionOffersForMarket(valid, market).direct_offers, market);
  cache.set(partNumber, direct);
  return direct;
}

function renderClientData(locale) {
  const isDe = locale === 'de-DE';
  const lang = isDe ? 'de' : 'nl';
  const symptoms = {};
  for (const symptom of START_DIAGNOSIS_SYMPTOMS) {
    symptoms[symptom.id] = {
      label: symptom[lang].short,
      intro: symptom[lang].resultIntro,
      priorities: symptom.priorities
        .filter((id) => CHECKS_BY_ID[id])
        .map((id) => ({
          id,
          title: CHECKS_BY_ID[id][lang].title,
          summary: CHECKS_BY_ID[id][lang].summary
        }))
    };
  }
  return {
    locale,
    symptoms,
    messages: isDe
      ? {
          prioritiesTitle: 'Empfohlene Prüfreihenfolge',
          openCause: 'Prüfung öffnen',
          startedLabel: 'Diagnosehilfe gestartet'
        }
      : {
          prioritiesTitle: 'Aanbevolen controlevolgorde',
          openCause: 'Controle openen',
          startedLabel: 'Diagnosehulp gestart'
        }
  };
}

function renderVariantDatalistOptions(model, verifiedVariants) {
  const names = new Set();
  for (const variant of model?.variants || []) {
    if (typeof variant === 'string' && variant.trim()) names.add(variant.trim());
  }
  for (const variant of verifiedVariants || []) {
    if (variant?.variant_name) names.add(String(variant.variant_name).trim());
  }
  return Array.from(names).sort((a, b) => a.localeCompare(b)).map((name) => `<option value="${escapeHtml(name)}"></option>`).join('');
}

/**
 * Render the diagnosis helper section for the NL or DE guide page.
 */
export function renderChainsawStartDiagnosisHtml({
  locale = 'nl-NL',
  database = {},
  pagePath = '/gidsen/stihl-kettingzaag-start-niet/',
  modelSlug = '',
  variant = '',
  symptom = ''
} = {}) {
  const normalizedLocale = normalizeInstructionVideoLocale(locale);
  const isDe = normalizedLocale === 'de-DE';
  const lang = isDe ? 'de' : 'nl';
  const modelParam = isDe ? 'modell' : 'model';
  const variantParam = isDe ? 'variante' : 'variant';
  const baseFollowUpHref = `${pagePath}#diagnose`;
  const modelQuery = normalizeModelQuery(modelSlug);
  const { model: selectedModel, modelNotFound } = resolveSelectedModel(database, modelQuery, isDe);
  const rawVariant = normalizeVariant(variant);
  const selectedSymptomId = SYMPTOMS_BY_ID[symptom] ? symptom : '';
  const selectedSymptom = selectedSymptomId ? SYMPTOMS_BY_ID[selectedSymptomId] : null;

  let matchedVariant = null;
  if (selectedModel && rawVariant) {
    const verifiedVariants = PartCatalogResolver.getVerifiedVariantsForModel(selectedModel, database) || [];
    const needle = normalizeVariantKey(rawVariant);
    matchedVariant = verifiedVariants.find((entry) => {
      return normalizeVariantKey(entry?.variant_key) === needle || normalizeVariantKey(entry?.variant_name) === needle;
    }) || null;
  }
  const selectedVariant = rawVariant;

  let sections = [];
  if (selectedModel) {
    if (matchedVariant?.variant_key) {
      sections = PartCatalogResolver.getSectionsForModel(selectedModel, matchedVariant.variant_key, null, database) || [];
    }
    if (!sections.length) {
      sections = PartCatalogResolver.getSectionsForModel(selectedModel, null, null, database) || [];
    }
  }
  const partsByGroup = selectedModel ? collectPartsByGroup(sections) : {};
  const engineTech = resolveEngineTech(selectedModel, matchedVariant?.variant_name || selectedVariant);
  const market = isDe ? 'DE' : 'NL';
  const offerCache = new Map();

  const modelOptions = buildModelOptions(database, isDe);
  const variantsMap = Object.fromEntries(modelOptions.map((model) => [model.slug, model.variants]));

  const modelOptionHtml = modelOptions.map((model) => {
    const slug = model.slug;
    const partsPath = model.partsPath;
    return `<option value="${escapeHtml(slug)}" data-model-name="${escapeHtml(model.name)}" data-parts-path="${escapeHtml(partsPath)}" data-engine-tech="${escapeHtml(inferEngineTechSimple(model.name))}"${selectedModel && String(selectedModel.slug) === slug ? ' selected' : ''}>STIHL ${escapeHtml(model.name)}</option>`;
  }).join('');

  const variantsDatalistHtml = selectedModel
    ? renderVariantDatalistOptions(selectedModel, PartCatalogResolver.getVerifiedVariantsForModel(selectedModel, database) || [])
    : '';

  const videoBaseHref = baseFollowUpHref;
  const initialFollowUpHref = buildDiagnosisHref(baseFollowUpHref, {
    modelParam,
    variantParam,
    modelSlug: selectedModel?.slug || '',
    variant: selectedVariant
  });

  const renderVideoTrigger = (videoKey, placement) => {
    const triggerHtml = renderInstructionVideoTriggerHtml({
      video: videoKey,
      locale: normalizedLocale,
      placement,
      variant: 'card',
      modelSlug: selectedModel?.slug || null,
      followUpHref: initialFollowUpHref
    });
    return triggerHtml.replace(
      'data-instruction-video-open="true"',
      `data-instruction-video-open="true" data-diagnosis-base-followup="${escapeHtml(videoBaseHref)}"`
    );
  };

  const partSearchLinksHtml = (check) => {
    const links = check.partGroups.map((groupId) => {
      const group = PART_GROUPS[groupId];
      if (!group) return '';
      const term = group[lang].searchTerm;
      let href;
      let label;
      if (isDe) {
        if (selectedModel) {
          const partsPath = getDeModelPartsPath(selectedModel);
          const variantValue = matchedVariant?.variant_key || selectedVariant;
          const variantQuery = variantValue ? `?variant=${encodeURIComponent(variantValue)}` : '';
          href = `${partsPath}${variantQuery}#de-parts-sections`;
          label = `${group.de.link} für STIHL ${selectedModel.model_name || selectedModel.name}`;
        } else {
          href = '/de/modelle/';
          label = `Modell wählen und ${group.de.link.toLowerCase()}`;
        }
      } else {
        const params = new URLSearchParams();
        const modelName = selectedModel ? String(selectedModel.model_name || selectedModel.name || '') : '';
        params.set('q', selectedModel ? `${modelName} ${term}`.trim() : term);
        if (group.category) params.set('category', group.category);
        params.set('machine_type', 'kettingzagen');
        if (selectedModel) {
          params.set('model', selectedModel.slug);
          if (selectedVariant) params.set('variant', selectedVariant);
        }
        href = `/onderdelen/?${params.toString()}`;
        label = selectedModel
          ? `${group.nl.link} voor STIHL ${modelName}`
          : `${group.nl.link} in de onderdelenzoeker`;
      }
      return `<a href="${escapeHtml(href)}" data-diagnosis-part-search="true" data-diagnosis-part-group="${escapeHtml(groupId)}" data-diagnosis-cause="${escapeHtml(check.id)}" data-diagnosis-search-term="${escapeHtml(term)}" data-diagnosis-category="${escapeHtml(group.category || '')}" class="inline-flex items-center gap-1 text-xs text-orange-400 hover:underline">→ ${escapeHtml(label)}</a>`;
    }).filter(Boolean);
    return links.join('');
  };

  const partRowsForCheck = (check) => {
    if (!selectedModel) return '';
    const rows = [];
    const used = new Set();
    for (const groupId of check.partGroups) {
      const group = PART_GROUPS[groupId];
      const entries = (partsByGroup[groupId] || []).slice(0, group?.limit || 2);
      for (const entry of entries) {
        if (used.has(entry.partNumber) || rows.length >= 5) continue;
        used.add(entry.partNumber);
        const direct = getDirectOffers(entry.partNumber, entry.partName, market, offerCache);
        const partHref = isDe ? `/de/ersatzteil/${entry.partNumber}/` : `/onderdeelnummer/${entry.partNumber}/`;
        const offersHtml = direct.length > 0
          ? renderMultiMarketplaceButtonsHtml(
            { direct_offers: direct, search_offers: [] },
            {
              locale: normalizedLocale,
              partNumber: entry.partNumber,
              compact: true,
              sectionContext: 'start_diagnosis',
              modelContext: selectedModel.model_name || selectedModel.name || selectedModel.slug,
              modelSlug: selectedModel.slug,
              pageType: 'repair',
              diagnosisContext: {
                after_diagnosis: true,
                diagnosis_symptom: selectedSymptomId || null,
                diagnosis_cause: check.id,
                diagnosis_part_group: groupId,
                variant: matchedVariant?.variant_name || selectedVariant || null,
                engine_technology: engineTech
              }
            }
          )
          : '';
        rows.push(`<div class="rounded-lg border border-gray-800 bg-gray-950/70 p-2.5 space-y-1.5" data-diagnosis-part="${escapeHtml(entry.partNumber)}" data-diagnosis-part-group="${escapeHtml(groupId)}">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <a href="${escapeHtml(partHref)}" class="font-mono text-xs font-semibold text-orange-400 hover:underline">${escapeHtml(formatPartNumber(entry.partNumber))}</a>
            <span class="text-3xs font-mono uppercase tracking-wide px-1.5 py-0.5 rounded border border-green-500/30 bg-green-500/10 text-green-300">${isDe ? 'Nachweislich passend' : 'Bewezen fitment'}</span>
          </div>
          <p class="text-xs text-gray-200 leading-snug">${escapeHtml(entry.partName)}</p>
          ${offersHtml || `<p class="text-2xs text-gray-400">${isDe ? 'Kein direktes Angebot für dieses Teil hinterlegt. Prüfe die Teileseite oder die Suche.' : 'Geen directe aanbieding voor dit onderdeel vastgelegd. Bekijk de onderdeelpagina of de zoeklinks.'}</p>`}
        </div>`);
      }
    }
    if (rows.length === 0) {
      return `<p class="text-xs text-gray-400">${isDe
        ? 'Für diese Prüfung ist kein einzelnes Teil im nachweislich passenden Katalog hinterlegt. Nutze die Suchlinks unten.'
        : 'Voor deze controle is geen los onderdeel in de bewezen catalogus vastgelegd. Gebruik de zoeklinks hieronder.'}</p>`;
    }
    return rows.join('');
  };

  const checksHtml = START_DIAGNOSIS_CHECKS.map((check) => {
    const copy = check[lang];
    const rowsHtml = partRowsForCheck(check);
    const searchLinks = partSearchLinksHtml(check);
    // UX-1: show verified compatible parts and search routes BEFORE the technical
    // checklist, so parts are found without clicking through technical info first.
    const partsBlockHtml = `<div class="rounded-lg border border-orange-500/25 bg-gray-900/70 p-3 space-y-2" data-diagnosis-parts="true">
          <p class="text-2xs font-mono uppercase tracking-widest text-orange-300">${isDe ? 'Passende Teile für dein Modell' : 'Compatibele onderdelen voor jouw machine'}</p>
          ${selectedModel
            ? rowsHtml
            : `<p class="text-xs text-gray-400">${isDe
              ? 'Wähle oben dein Modell, um nachweislich passende Teile für dieses Modell zu sehen.'
              : 'Kies hierboven je model om aantoonbaar compatibele onderdelen voor jouw machine te zien.'}</p>`}
          <div class="flex flex-wrap gap-x-4 gap-y-2 pt-1">${searchLinks}</div>
        </div>`;
    return `<details id="controle-${escapeHtml(check.id)}" data-diagnosis-check="${escapeHtml(check.id)}" class="start-diagnosis-check bg-gray-950/70 border border-gray-800 rounded-xl p-4 sm:p-5 open:border-orange-500/50">
      <summary class="cursor-pointer list-none flex items-start justify-between gap-3">
        <span class="flex items-start gap-3">
          <span class="shrink-0 w-6 h-6 rounded-md bg-orange-600/20 text-orange-400 flex items-center justify-center text-xs font-mono font-bold">${check.number}</span>
          <span>
            <span class="block font-bold text-white text-sm sm:text-base">${escapeHtml(copy.title)}</span>
            <span class="block text-xs text-gray-400 mt-1">${escapeHtml(copy.summary)}</span>
          </span>
        </span>
        <span class="shrink-0 text-2xs font-mono uppercase tracking-wide text-gray-400 pt-1">${isDe ? 'Öffnen' : 'Openen'} +</span>
      </summary>
      <div class="mt-4 space-y-3 text-xs text-gray-300">
        ${partsBlockHtml}
        <p class="text-2xs font-mono uppercase tracking-widest text-gray-400">${isDe ? 'Technische Prüfung' : 'Technische controle'}</p>
        <ul class="space-y-1.5 list-disc list-inside">
          ${copy.steps.map((step) => `<li>${escapeHtml(step)}</li>`).join('')}
        </ul>
        <div class="rounded-lg border border-red-500/30 bg-red-950/20 p-3 text-red-200">
          <strong class="block text-red-300 mb-0.5">${isDe ? 'Sicherheit' : 'Veiligheid'}</strong>
          <p>${escapeHtml(copy.warning)}</p>
        </div>
        <div class="rounded-lg border border-amber-500/25 bg-amber-950/15 p-3 text-amber-100">
          <strong class="block text-amber-300 mb-0.5">${isDe ? 'Modellhinweis' : 'Modelverschil'}</strong>
          <p>${escapeHtml(copy.modelNote)}</p>
        </div>
        <div class="rounded-lg border border-gray-800 bg-gray-900/60 p-3 text-gray-300">
          <strong class="block text-gray-100 mb-0.5">${isDe ? 'Grenze der Selbsthilfe' : 'Wanneer dealer'}</strong>
          <p>${escapeHtml(copy.dealer)}</p>
        </div>
      </div>
    </details>`;
  }).join('');

  const selectedModelPanel = selectedModel
    ? `<div class="rounded-xl border border-orange-500/30 bg-orange-950/15 p-4 text-xs text-gray-200 space-y-1.5" data-diagnosis-selected-model="${escapeHtml(selectedModel.slug)}">
        <p><strong class="text-white">${isDe ? 'Ausgewähltes Modell' : 'Geselecteerd model'}:</strong> STIHL ${escapeHtml(selectedModel.model_name || selectedModel.name)}${selectedVariant ? ` — ${escapeHtml(selectedVariant)}` : ''}</p>
        <p><strong class="text-orange-300">${escapeHtml(engineLabel(engineTech, isDe))}:</strong> ${escapeHtml(engineNote(engineTech, isDe))}</p>
        ${selectedVariant
          ? `<p class="text-gray-400">${matchedVariant
            ? (isDe
              ? `Die Teile sind auf die bestätigte Ausführung ${escapeHtml(matchedVariant.variant_name || selectedVariant)} eingegrenzt.`
              : `De onderdelen zijn gefilterd op de bevestigde uitvoering ${escapeHtml(matchedVariant.variant_name || selectedVariant)}.`)
            : (isDe
              ? 'Diese Ausführung wurde nicht als separate Katalogvariante gefunden; die Teile unten sind für das Modell bestätigt. Prüfe dein Typenschild.'
              : 'Deze uitvoering is niet als aparte catalogusvariant gevonden; de onderdelen hieronder zijn bevestigd voor het model. Controleer je typeplaatje.')}</p>`
          : ''}
      </div>`
    : '';

  const modelNotice = modelNotFound
    ? `<div class="rounded-xl border border-amber-500/30 bg-amber-950/20 p-3 text-xs text-amber-100" role="status">${isDe
      ? 'Dieses Modell wurde nicht gefunden oder es ist kein Benzin-Modell. Diese Diagnose gilt nur für Benzin-Motorsägen. Wähle unten ein Benzin-Modell.'
      : 'Dit model is niet gevonden of gebruikt geen benzine. Deze diagnose geldt alleen voor benzinekettingzagen. Kies hieronder een benzinekettingzaag.'}</div>`
    : '';

  const quickPartsHref = selectedModel
    ? `${isDe ? getDeModelPartsPath(selectedModel) : getSafeModelPartsPath(selectedModel)}${(matchedVariant?.variant_key || selectedVariant) ? `?variant=${encodeURIComponent(matchedVariant?.variant_key || selectedVariant)}` : ''}#diagram-viewer`
    : (isDe ? '/de/ersatzteile/?q=Z%C3%BCndkerze&machine_type=kettingzagen' : '/onderdelen/?q=bougie&category=ontsteking&machine_type=kettingzagen');
  const clientDataJson = JSON.stringify(renderClientData(normalizedLocale)).replace(/</g, '\\u003c');
  const variantsMapJson = JSON.stringify(variantsMap).replace(/</g, '\\u003c');
  const initialSymptomAttr = escapeHtml(selectedSymptomId);

  return `<section id="diagnose" class="start-diagnosis scroll-mt-24 space-y-5 bg-gray-900/70 border border-orange-500/30 rounded-2xl p-5 sm:p-8" data-start-diagnosis="true" data-diagnosis-locale="${escapeHtml(normalizedLocale)}" data-initial-symptom="${initialSymptomAttr}" data-model-param="${escapeHtml(modelParam)}" data-variant-param="${escapeHtml(variantParam)}" aria-labelledby="diagnose-title">
    <div class="space-y-2">
      <p class="text-2xs font-mono uppercase tracking-widest text-orange-400 font-bold">${isDe ? 'Interaktive Diagnosehilfe' : 'Interactieve diagnosehulp'}</p>
      <h2 id="diagnose-title" class="text-xl sm:text-2xl font-extrabold text-white">${isDe ? 'Motorsäge springt nicht an? Ursachen eingrenzen' : 'Kettingzaag start niet? Oorzaken gericht controleren'}</h2>
      <p class="text-xs sm:text-sm text-gray-300 leading-relaxed">${isDe
        ? 'Wähle dein Symptom und öffne die sechs sicheren Prüfungen. Nur wenn du dein Modell auswählst, zeigen wir nachweislich passende Teile und direkte Angebote aus dem bestehenden Katalog. Die Videos enthalten niederländische Bildschirmtexte.'
        : 'Kies je symptoom en open de zes veilige controles. Alleen als je je model selecteert, tonen we aantoonbaar compatibele onderdelen en directe aanbiedingen uit de bestaande catalogus.'}</p>
      <div class="flex flex-wrap gap-2 pt-1">
        <a href="#diagnose-symptomen" data-diagnosis-start="true" class="inline-flex items-center gap-2 bg-orange-600 hover:bg-orange-500 text-white font-bold px-4 py-2.5 rounded-xl text-xs min-h-[44px]">${isDe ? 'Diagnosehilfe starten' : 'Start de diagnosehulp'} →</a>
        <a href="${escapeHtml(quickPartsHref)}" data-diagnosis-quick-parts="true" class="inline-flex items-center gap-2 bg-gray-950 hover:border-orange-500/60 border border-gray-700 text-gray-100 font-bold px-4 py-2.5 rounded-xl text-xs min-h-[44px]">${isDe ? 'Ersatzteile & Positionendiagramm ansehen' : 'Bekijk onderdelen & positiediagram'} →</a>
      </div>
    </div>

    <div id="diagnose-symptomen" class="space-y-3 scroll-mt-24" data-diagnosis-symptoms="true">
      <h3 class="text-sm font-bold text-white">${isDe ? '1. Was passt zu deiner Motorsäge?' : '1. Wat past bij jouw kettingzaag?'}</h3>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
        ${START_DIAGNOSIS_SYMPTOMS.map((sym) => {
          const selected = sym.id === selectedSymptomId;
          return `<button type="button" data-diagnosis-symptom="${escapeHtml(sym.id)}" aria-pressed="${selected ? 'true' : 'false'}" class="start-diagnosis-symptom text-left rounded-xl border border-gray-700 bg-gray-950/70 hover:border-orange-500/60 p-3 text-xs font-semibold text-gray-200 min-h-[52px]">
            <span class="block">${escapeHtml(sym[lang].label)}</span>
          </button>`;
        }).join('')}
      </div>
      <div class="rounded-xl border border-gray-800 bg-gray-950/60 p-4 space-y-3" data-diagnosis-result="${selectedSymptom ? 'open' : 'closed'}"${selectedSymptom ? '' : ' hidden'}>
        <div class="space-y-1">
          <p class="text-2xs font-mono uppercase tracking-widest text-orange-400" data-diagnosis-result-label="true">${selectedSymptom ? escapeHtml(selectedSymptom[lang].short) : ''}</p>
          <p class="text-xs text-gray-300" data-diagnosis-result-intro="true">${selectedSymptom ? escapeHtml(selectedSymptom[lang].resultIntro) : ''}</p>
        </div>
        <div class="space-y-2">
          <p class="text-2xs font-mono uppercase tracking-widest text-gray-400">${isDe ? 'Empfohlene Prüfreihenfolge' : 'Aanbevolen controlevolgorde'}</p>
          <div class="flex flex-wrap gap-2" data-diagnosis-priority-list="true"></div>
        </div>
      </div>
      <noscript>
        <p class="text-xs text-amber-200">${isDe ? 'JavaScript ist aus. Wähle dein Modell im Formular unten und öffne die Prüfungen 1 bis 6 von Hand.' : 'JavaScript staat uit. Kies je model in het formulier hieronder en open de controles 1 tot en met 6 handmatig.'}</p>
      </noscript>
    </div>

    <div class="rounded-xl border border-gray-800 bg-gray-950/60 p-4 space-y-3" data-diagnosis-model-panel="true">
      <div class="space-y-1">
        <h3 class="text-sm font-bold text-white">${isDe ? '2. Modell und Ausführung wählen' : '2. Machine en uitvoering kiezen'}</h3>
        <p class="text-xs text-gray-400">${isDe
          ? 'Die Auswahl wird bei den Suchlinks, der Diagnose und den Videos mitgeführt. Es werden nur Teile aus dem nachweislich passenden Katalog gezeigt.'
          : 'Je selectie wordt meegenomen in de zoeklinks, de diagnose en de video’s. Er worden alleen onderdelen uit de bewezen fitment-catalogus getoond.'}</p>
      </div>
      <form method="get" action="${escapeHtml(baseFollowUpHref)}" class="grid grid-cols-1 sm:grid-cols-2 gap-3" data-diagnosis-model-form="true">
        <input type="hidden" name="symptom" value="${initialSymptomAttr}" data-diagnosis-symptom-input="true">
        <div class="space-y-1">
          <label for="diagnosis-model" class="block text-xs font-semibold text-gray-200">${isDe ? 'Benzin-Motorsäge' : 'Benzinekettingzaag'}</label>
          <select id="diagnosis-model" name="${escapeHtml(modelParam)}" data-diagnosis-model-select="true" class="w-full bg-gray-950 border border-gray-700 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-orange-500 min-h-[44px]">
            <option value="">${isDe ? '— Modell wählen —' : '— Kies je model —'}</option>
            ${modelOptionHtml}
          </select>
        </div>
        <div class="space-y-1">
          <label for="diagnosis-variant" class="block text-xs font-semibold text-gray-200">${isDe ? 'Ausführung (optional)' : 'Uitvoering (optioneel)'}</label>
          <input id="diagnosis-variant" name="${escapeHtml(variantParam)}" list="diagnosis-variant-options" value="${escapeHtml(selectedVariant)}" maxlength="40" autocomplete="off" placeholder="${isDe ? 'z. B. MS 261 C-M' : 'bijv. MS 261 C-M'}" data-diagnosis-variant-input="true" class="w-full bg-gray-950 border border-gray-700 rounded-xl px-3 py-2.5 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-orange-500 min-h-[44px]">
          <datalist id="diagnosis-variant-options">${variantsDatalistHtml}</datalist>
        </div>
        <div class="sm:col-span-2 flex flex-wrap items-center gap-3">
          <button type="submit" class="inline-flex items-center justify-center gap-2 bg-gray-800 hover:bg-gray-700 border border-orange-500/40 text-orange-300 font-bold px-4 py-2.5 rounded-xl text-xs min-h-[44px]">${isDe ? 'Passende Teile anzeigen' : 'Toon compatibele onderdelen'}</button>
          <p class="text-2xs text-gray-400">${isDe ? 'Nur Benzin-Motorsägen. Keine Akku- oder Elektrosägen.' : 'Alleen benzinekettingzagen. Geen accu- of elektrische kettingzagen.'}</p>
        </div>
      </form>
      ${modelNotice}
      ${selectedModelPanel}
    </div>

    <div id="diagnose-controles" class="space-y-3 scroll-mt-24">
      <div class="space-y-1">
        <h3 class="text-sm font-bold text-white">${isDe ? '3. Sechs sichere Prüfungen' : '3. Zes veilige controles'}</h3>
        <p class="text-xs text-gray-400">${isDe
          ? 'Öffne nur die Prüfungen, die zu deinem Symptom passen. Bei Unsicherheit oder Schäden: Fachhändler.'
          : 'Open alleen de controles die bij je symptoom passen. Bij twijfel of schade: dealer.'}</p>
      </div>
      <div class="space-y-3">${checksHtml}</div>
    </div>

    <div class="space-y-3" data-diagnosis-videos="true">
      <div class="space-y-1">
        <h3 class="text-sm font-bold text-white">${isDe ? 'Videos zur Startdiagnose' : 'Video’s bij de startdiagnose'}</h3>
        <p class="text-xs text-gray-400">${isDe
          ? 'Zwei kurze Videos von STIHLDecoder: Kalt- und Warmstart sowie die sechs häufigsten Ursachen. Die Videos enthalten niederländische Bildschirmtexte.'
          : 'Twee korte video’s van STIHLDecoder: koud en warm starten plus de zes meest voorkomende oorzaken.'}</p>
      </div>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
        ${renderVideoTrigger(INSTRUCTION_VIDEO_COLD_WARM_START_KEY, 'start_diagnosis_cold_warm')}
        ${renderVideoTrigger(INSTRUCTION_VIDEO_START_CAUSES_KEY, 'start_diagnosis_causes')}
      </div>
    </div>

    <p class="text-2xs text-gray-400 leading-relaxed">${isDe
      ? 'STIHLDecoder ist ein unabhängiges Informationsangebot und nicht mit ANDREAS STIHL AG & Co. KG verbunden. Diese Diagnosehilfe ersetzt keine Sicherheits- oder Reparaturprüfung durch einen Fachhändler.'
      : 'STIHLDecoder is een onafhankelijk informatief hulpmiddel en niet gelieerd aan ANDREAS STIHL AG & Co. KG. Deze diagnosehulp vervangt geen veiligheids- of reparatiecontrole door een vakhandelaar.'}</p>

    <script type="application/json" data-diagnosis-client-data="true">${clientDataJson}</script>
    <script>
      (function () {
        var root = document.querySelector('[data-start-diagnosis="true"]');
        if (!root) return;
        var dataEl = root.querySelector('script[data-diagnosis-client-data="true"]');
        var data = {};
        try { data = JSON.parse(dataEl ? dataEl.textContent : '{}'); } catch (e) { data = {}; }
        var variantsMap = ${variantsMapJson};
        var isDe = root.getAttribute('data-diagnosis-locale') === 'de-DE';
        var modelParam = root.getAttribute('data-model-param') || 'model';
        var variantParam = root.getAttribute('data-variant-param') || 'variant';
        var SESSION_KEY = '${START_DIAGNOSIS_SESSION_KEY}';
        var WINDOW_MS = ${START_DIAGNOSIS_SESSION_WINDOW_MS};
        var modelSelect = root.querySelector('[data-diagnosis-model-select="true"]');
        var variantInput = root.querySelector('[data-diagnosis-variant-input="true"]');
        var form = root.querySelector('[data-diagnosis-model-form="true"]');
        var symptomInput = root.querySelector('[data-diagnosis-symptom-input="true"]');
        var variantList = root.querySelector('#diagnosis-variant-options');
        var resultPanel = root.querySelector('[data-diagnosis-result]');
        var resultLabel = root.querySelector('[data-diagnosis-result-label]');
        var resultIntro = root.querySelector('[data-diagnosis-result-intro]');
        var priorityList = root.querySelector('[data-diagnosis-priority-list]');
        var state = { symptom: root.getAttribute('data-initial-symptom') || '', cause: '', started: false, startedAt: 0 };
        var lastMachineKey = '';
        var causeLogGuard = {};

        function cleanText(value, max) {
          return String(value || '').replace(/[^a-zA-Z0-9 ._+()\\/\\-]/g, '').replace(/\\s+/g, ' ').trim().slice(0, max || 40);
        }
        function selectedOption() {
          if (!modelSelect || !modelSelect.value) return null;
          return modelSelect.options[modelSelect.selectedIndex] || null;
        }
        function modelSlug() {
          var opt = selectedOption();
          return opt ? String(opt.value || '').slice(0, 80) : '';
        }
        function modelName() {
          var opt = selectedOption();
          return opt ? String(opt.getAttribute('data-model-name') || '') : '';
        }
        function variantValue() {
          return variantInput ? cleanText(variantInput.value, 40) : '';
        }
        function engineTech() {
          var opt = selectedOption();
          var tech = opt ? String(opt.getAttribute('data-engine-tech') || 'PETROL_2STROKE') : 'PETROL_2STROKE';
          if (tech !== 'INJECTION' && /(^|\\s)c[- ]?m(\\s|-|$)|m-tronic/i.test(variantValue())) tech = 'M_TRONIC';
          return tech;
        }
        function readSession() {
          try {
            var raw = window.sessionStorage.getItem(SESSION_KEY);
            if (!raw) return null;
            var parsed = JSON.parse(raw);
            if (!parsed || !parsed.started_at) return null;
            if (Date.now() - Number(parsed.started_at) > WINDOW_MS) return null;
            return parsed;
          } catch (e) { return null; }
        }
        var priorSession = readSession();
        if (priorSession && priorSession.started_at) {
          state.startedAt = Number(priorSession.started_at) || 0;
        }
        function saveSession(extra) {
          extra = extra || {};
          try {
            if (!state.startedAt) state.startedAt = Date.now();
            window.sessionStorage.setItem(SESSION_KEY, JSON.stringify({
              started_at: state.startedAt,
              model_slug: modelSlug() || null,
              variant: variantValue() || null,
              diagnosis_symptom: state.symptom || null,
              diagnosis_cause: extra.cause || state.cause || null,
              diagnosis_part_group: extra.part_group || null,
              engine_technology: modelSlug() ? engineTech() : null
            }));
          } catch (e) {}
        }
        function send(eventName, extra) {
          if (typeof window.trackStihlEvent !== 'function') return;
          extra = extra || {};
          var payload = {
            source_page: window.location.pathname,
            page_path: window.location.pathname,
            section_context: 'start_diagnosis',
            engine_technology: engineTech()
          };
          if (extra.after_diagnosis) payload.after_diagnosis = true;
          if (state.symptom) payload.diagnosis_symptom = state.symptom;
          if (extra.cause) payload.diagnosis_cause = extra.cause;
          if (extra.part_group) payload.diagnosis_part_group = extra.part_group;
          if (modelSlug()) payload.model_slug = modelSlug();
          if (variantValue()) payload.variant = variantValue();
          window.trackStihlEvent(eventName, payload);
        }
        function ensureStarted() {
          if (state.started) return;
          state.started = true;
          state.startedAt = Date.now();
          send('start_diagnosis_started', {});
          saveSession();
        }
        function updateDatalist() {
          if (!variantList) return;
          variantList.innerHTML = '';
          var variants = variantsMap[modelSlug()] || [];
          for (var i = 0; i < variants.length; i++) {
            var option = document.createElement('option');
            option.value = variants[i];
            variantList.appendChild(option);
          }
        }
        function buildFollowUpHref(base) {
          var slug = modelSlug();
          if (!slug) return base;
          var hashIndex = base.indexOf('#');
          var pathPart = hashIndex >= 0 ? base.slice(0, hashIndex) : base;
          var hashPart = hashIndex >= 0 ? base.slice(hashIndex) : '';
          var params = new URLSearchParams();
          params.set(modelParam, slug);
          if (variantValue()) params.set(variantParam, variantValue());
          return pathPart + '?' + params.toString() + hashPart;
        }
        function syncLinks() {
          var slug = modelSlug();
          var name = modelName();
          var variant = variantValue();
          var opt = selectedOption();
          var links = root.querySelectorAll('[data-diagnosis-part-search="true"]');
          for (var i = 0; i < links.length; i++) {
            var link = links[i];
            if (isDe) {
              if (slug && opt) {
                var partsPath = opt.getAttribute('data-parts-path') || '/de/modelle/';
                var deVariant = variantValue();
                if (deVariant) partsPath += (partsPath.indexOf('?') === -1 ? '?' : '&') + 'variant=' + encodeURIComponent(deVariant);
                link.setAttribute('href', partsPath + (partsPath.indexOf('#') === -1 ? '#de-parts-sections' : ''));
              } else {
                link.setAttribute('href', '/de/modelle/');
              }
              continue;
            }
            var term = link.getAttribute('data-diagnosis-search-term') || '';
            var params = new URLSearchParams();
            params.set('q', slug ? (name + ' ' + term).trim() : term);
            var category = link.getAttribute('data-diagnosis-category');
            if (category) params.set('category', category);
            params.set('machine_type', 'kettingzagen');
            if (slug) {
              params.set('model', slug);
              if (variant) params.set('variant', variant);
            }
            link.setAttribute('href', '/onderdelen/?' + params.toString());
          }
          var triggers = root.querySelectorAll('[data-instruction-video-open]');
          for (var t = 0; t < triggers.length; t++) {
            var trigger = triggers[t];
            if (slug) trigger.setAttribute('data-video-model', slug);
            else trigger.removeAttribute('data-video-model');
            var base = trigger.getAttribute('data-diagnosis-base-followup');
            if (base) trigger.setAttribute('data-video-followup-href', buildFollowUpHref(base));
          }
        }
        function logMachineSelection() {
          if (!modelSlug()) return;
          var key = modelSlug() + '|' + variantValue();
          if (key === lastMachineKey) return;
          lastMachineKey = key;
          ensureStarted();
          send('start_diagnosis_machine_selected', {});
          saveSession();
        }
        function markPriorities(symptomId) {
          var symptom = data.symptoms && data.symptoms[symptomId];
          var priorities = symptom && Array.isArray(symptom.priorities) ? symptom.priorities : [];
          var ids = priorities.map(function (item) { return item.id; });
          var checks = root.querySelectorAll('[data-diagnosis-check]');
          for (var i = 0; i < checks.length; i++) {
            var check = checks[i];
            var id = check.getAttribute('data-diagnosis-check');
            if (ids.indexOf(id) >= 0) {
              check.setAttribute('data-diagnosis-priority', 'true');
              check.removeAttribute('data-diagnosis-dimmed');
            } else {
              check.removeAttribute('data-diagnosis-priority');
              check.setAttribute('data-diagnosis-dimmed', 'true');
            }
          }
          if (priorityList) {
            priorityList.innerHTML = '';
            for (var p = 0; p < priorities.length; p++) {
              var item = priorities[p];
              var btn = document.createElement('button');
              btn.type = 'button';
              btn.setAttribute('data-diagnosis-open-cause', item.id);
              btn.className = 'start-diagnosis-chip text-left rounded-lg border border-orange-500/40 bg-orange-950/20 hover:bg-orange-950/40 px-2.5 py-2 text-2xs text-orange-200 min-h-[40px]';
              var number = document.createElement('span');
              number.className = 'font-mono font-bold mr-1.5';
              number.textContent = (ids.indexOf(item.id) + 1) + '.';
              var title = document.createElement('span');
              title.className = 'font-semibold';
              title.textContent = item.title;
              btn.appendChild(number);
              btn.appendChild(title);
              priorityList.appendChild(btn);
            }
          }
        }
        function selectSymptom(symptomId, emit) {
          if (!symptomId || !data.symptoms || !data.symptoms[symptomId]) return;
          var changed = state.symptom !== symptomId;
          state.symptom = symptomId;
          if (symptomInput) symptomInput.value = symptomId;
          var buttons = root.querySelectorAll('[data-diagnosis-symptom]');
          for (var i = 0; i < buttons.length; i++) {
            buttons[i].setAttribute('aria-pressed', buttons[i].getAttribute('data-diagnosis-symptom') === symptomId ? 'true' : 'false');
          }
          if (resultPanel) {
            resultPanel.hidden = false;
            resultPanel.setAttribute('data-diagnosis-result', 'open');
          }
          if (resultLabel) resultLabel.textContent = data.symptoms[symptomId].label || '';
          if (resultIntro) resultIntro.textContent = data.symptoms[symptomId].intro || '';
          markPriorities(symptomId);
          if (emit) {
            ensureStarted();
            if (changed) send('start_diagnosis_symptom_selected', {});
            saveSession();
          }
        }
        function logCause(causeId) {
          if (!causeId) return;
          var key = (state.symptom || '') + '|' + causeId;
          if (causeLogGuard[key] && Date.now() - causeLogGuard[key] < 500) return;
          causeLogGuard[key] = Date.now();
          ensureStarted();
          state.cause = causeId;
          send('start_diagnosis_cause_selected', { cause: causeId, after_diagnosis: true });
          saveSession({ cause: causeId });
        }
        function openCheck(causeId) {
          var details = document.getElementById('controle-' + causeId);
          if (!details) return;
          details.open = true;
          logCause(causeId);
          if (typeof details.scrollIntoView === 'function') {
            details.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
          var summary = details.querySelector('summary');
          if (summary) summary.focus({ preventScroll: true });
        }

        root.addEventListener('click', function (event) {
          var target = event.target instanceof Element ? event.target : null;
          if (!target) return;
          var startLink = target.closest('[data-diagnosis-start]');
          if (startLink) {
            ensureStarted();
            return;
          }
          var symptomBtn = target.closest('[data-diagnosis-symptom]');
          if (symptomBtn) {
            event.preventDefault();
            selectSymptom(symptomBtn.getAttribute('data-diagnosis-symptom'), true);
            return;
          }
          var openBtn = target.closest('[data-diagnosis-open-cause]');
          if (openBtn) {
            event.preventDefault();
            openCheck(openBtn.getAttribute('data-diagnosis-open-cause'));
            return;
          }
          var searchLink = target.closest('[data-diagnosis-part-search="true"]');
          if (searchLink) {
            var group = searchLink.getAttribute('data-diagnosis-part-group') || '';
            var cause = searchLink.getAttribute('data-diagnosis-cause') || '';
            if (!state.started) ensureStarted();
            send('start_diagnosis_part_search', {
              cause: cause || state.cause,
              part_group: group,
              after_diagnosis: true
            });
            saveSession({ cause: cause || state.cause, part_group: group });
          }
        });

        root.addEventListener('toggle', function (event) {
          var details = event.target;
          if (!(details instanceof HTMLDetailsElement) || !details.hasAttribute('data-diagnosis-check')) return;
          if (details.open) logCause(details.getAttribute('data-diagnosis-check'));
        }, true);

        if (modelSelect) {
          modelSelect.addEventListener('change', function () {
            updateDatalist();
            syncLinks();
            saveSession();
            logMachineSelection();
          });
        }
        if (variantInput) {
          variantInput.addEventListener('change', function () {
            syncLinks();
            saveSession();
            logMachineSelection();
          });
          variantInput.addEventListener('input', function () {
            syncLinks();
          });
        }
        if (form) {
          form.addEventListener('submit', function () {
            syncLinks();
            logMachineSelection();
            saveSession();
          });
        }

        updateDatalist();
        syncLinks();
        if (state.symptom && data.symptoms && data.symptoms[state.symptom]) {
          selectSymptom(state.symptom, false);
        }
      })();
    </script>
  </section>`;
}

/**
 * Client-side polling for tests and QA: validates a diagnosis event payload
 * against the same safe field set used by the helper.
 */
export function sanitizeStartDiagnosisContext(value, nowMs = Date.now()) {
  if (!value || typeof value !== 'object') return null;
  const startedAt = Number(value.started_at);
  if (!Number.isFinite(startedAt) || nowMs - startedAt < 0 || nowMs - startedAt > START_DIAGNOSIS_SESSION_WINDOW_MS) return null;
  const clean = (input, max = 80) => {
    const text = String(input || '').trim();
    if (!text) return null;
    return /^[a-z0-9:_ .+()\/-]+$/i.test(text) ? text.slice(0, max) : null;
  };
  return {
    started_at: startedAt,
    model_slug: clean(value.model_slug, 80),
    variant: clean(value.variant, 40),
    diagnosis_symptom: SYMPTOMS_BY_ID[value.diagnosis_symptom] ? value.diagnosis_symptom : null,
    diagnosis_cause: CHECKS_BY_ID[value.diagnosis_cause] ? value.diagnosis_cause : null,
    diagnosis_part_group: PART_GROUPS[value.diagnosis_part_group] ? value.diagnosis_part_group : null,
    engine_technology: ['PETROL_2STROKE', 'M_TRONIC', 'INJECTION'].includes(value.engine_technology) ? value.engine_technology : null
  };
}
