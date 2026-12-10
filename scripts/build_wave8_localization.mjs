#!/usr/bin/env node
/**
 * scripts/build_wave8_localization.mjs
 *
 * Wave 8 — Dutch localization completion of the 172 remaining part names.
 *
 * Every entry below is an explicit, reviewable Dutch display name for one
 * canonical part number. Rules:
 *   - the raw `part_name` stays untouched (provenance);
 *   - OEM numbers, model names, thread sizes, dimensions, codes and brand
 *     product names (ADVANCE, AutoCut, PolyCut, Helicoil, ...) stay unchanged;
 *   - only a technical noun that is certain gets translated; nothing is guessed;
 *   - the overrides go through the existing `parts_name_overrides.json`
 *     mechanism, which `PartNameNormalizer` already applies first.
 *
 * After this script, run `node scripts/build_phase96_localization.mjs` to
 * refresh `part_name_normalized`, the SEO cohorts and the backlog report.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function writeJsonAtomic(relPath, data) {
  const full = path.join(ROOT, relPath);
  const tmp = `${full}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2).replace(/\r\n/g, '\n') + '\n', 'utf8');
  fs.renameSync(tmp, full);
}

// part_number -> [Dutch display name, short reason]
const WAVE8_NL = {
  '00001902905': ['Startkoord 3,5 x 945 mm voor GS 461 (repeteerstarter)', 'starter rope + length + model'],
  '00004422100': ['Krimpkous', 'heat shrink tube'],
  '00006300500': ['APO 030.0 zuigpomp', 'product code + suction pump'],
  '00007107102': ['Carbon verlengbuis 1 m voor HT-KM en HL-KM', 'carbon shaft extension'],
  '00007109000': ['ADVANCE PLUS universele draaggordel, fluorescerend oranje (one size)', 'harness type + colour + size'],
  '00007109001': ['ADVANCE X-TREEM bosbouwdraaggordel (one size)', 'forestry harness'],
  '00007109102': ['ADVANCE X-FLEX heupgordel, maat S', 'waist belt + size'],
  '00007109103': ['ADVANCE X-FLEX heupgordel, maat M', 'waist belt + size'],
  '00007109104': ['ADVANCE X-FLEX heupgordel, maat L', 'waist belt + size'],
  '00007504300': ['2-in-1 kettingslijper (5,0 mm / .404")', 'sharpening tool + file size'],
  '00007904400': ['RTS rugsteundraaggordel voor lange heggenscharen, snoeiers en Kombi-motoren', 'back support harness + machines'],
  '00008812500': ['Rubberen handgreep ontschorsijzer Black Forest', 'barking iron grip'],
  '00008814137': ['Vervangende bovenste stang SP 117 C', 'pole tube (upper)'],
  '00008814139': ['Vervangende onderste stang SP 112 A', 'pole tube (lower)'],
  '00008814140': ['Vervangende handgreepbekleding SP 122', 'handle wrap'],
  '00008814500': ['Vijlhandvat 4-5,5 mm', 'file handle + range'],
  '00008841511': ['Kettingzaag-bretels (knoopsluiting)', 'trouser braces + closure type'],
  '00008934005': ['Vijlkaliber 1/4" P', 'file gauge + pitch'],
  '00008934006': ['Dieptebegrenzer-kaliber 1/4" P', 'depth limiter gauge + pitch'],
  '00008934007': ['Dieptebegrenzer-kaliber 3/8" P', 'depth limiter gauge + pitch'],
  '00008934008': ['Dieptemeter .325"', 'depth gauge + pitch'],
  '00008934009': ['Dieptemeter 3/8"', 'depth gauge + pitch'],
  '00008934010': ['Dieptemeter .404"', 'depth gauge + pitch'],
  '00009510503': ['Zeskantschroef M5x55', 'hex head screw + thread'],
  '00009511112': ['Schroef D', 'screw + code'],
  '00009677285': ['Waarschuwingspictogram ventilatorrooster', 'warning pictogram + fan grille'],
  '00009888600': ['Motorcarter met huls', 'crankcase + sleeve'],
  '00885810052': ['Lange-mouw baselayer, oranje, maat M', 'base layer + colour + size'],
  '07811201109': ['Universele vettube 80 g voor heggenscharen', 'grease tube + weight'],
  '07811201110': ['Universele vettube 225 g voor heggenscharen', 'grease tube + weight'],
  '07811201117': ['Versterkt tandwielvet 80 g voor bosmaaiers', 'gear grease + weight'],
  '07813198052': ['HP Super tweetaktolie 100 ml (groen) One Shot 50:1, doos van 10', 'two-stroke oil pack'],
  '07813198401': ['HP tweetaktmotorolie, losse fles 100 ml', 'two-stroke engine oil'],
  '07815161353': ['SynthPlus kettingolie 5 liter, doos van 4', 'chain oil case'],
  '07815162000': ['Oliepakket 1 liter kettingolie en STIHL tweetaktolie 100 ml', 'oil pack contents'],
  '07815166001': ['ForestPlus kettingolie 1 liter', 'chain oil'],
  '07838302000': ['Afdichtingskit HT voor 017, 018, MS 210 en diverse machines', 'sealant kit'],
  '08125401103': ['Schroevendraaierinzetstuk', 'screwdriver insert'],
  '08125422002': ['Veiligheidsdopsleutelinzetstuk', 'socket wrench insert'],
  '08350907007': ['Doorslijpschijf D-SB80, 300 mm / 12"', 'cutting wheel + size'],
  '11060802802': ['Ventilatorkap met repeteerstarter', 'fan cover with starter'],
  '11068934000': ['Vijlkaliber .404"', 'file gauge + pitch'],
  '11084001200': ['Vliegwiel 08S, TS 350', 'flywheel + models'],
  '11088934800': ['Houten montagecilinder (gereedschap)', 'wooden mounting cylinder'],
  '11108934000': ['Vijlkaliber 1/4", 3/8" P, .325" en 3/8"', 'multi-pitch file gauge'],
  '11244001308': ['Ontstekingsmodule EY-V', 'ignition module + code'],
  '11244001309': ['Ontstekingsmodule EY-V', 'ignition module + code'],
  '11246403201': ['Verstelbare oliepomp 1,75 m voor 088, MS 780 en MS 880', 'adjustable oil pump + models'],
  '11388901200': ['Testflens MS 441 (speciaal gereedschap)', 'test flange + model'],
  '11477910600': ['Handgreepbehuizing kettingzaag', 'handle moulding'],
  '36890000062': ['RM3-zaagketting 025', 'chain type + code'],
  '40010071003': ['Ombouwset grasmaaimes GSB 250-32', 'upgrade kit + product'],
  '40010074400': ['Gereedschapsset FS voor FSA 80, FSA 120, FSA 135 en FSA 200', 'tool parts kit + models'],
  '40027102169': ['AutoCut C 26-2 maaikop met bumpvoedingspoel voor bosmaaier', 'mowing head + spool feed'],
  '40027138305': ['Huls voor SuperCut modellen 2-1 en 40-2', 'sleeve + models'],
  '40027406900': ['Spoel met dop', 'spool with cap'],
  '40030071001': ['Beschermplaat voor PolyCut 28-2 en 48-2 maaikop', 'protection plate + mowing heads'],
  '40067133201': ['Bovenste behuizing FSA 65, FSA 85', 'upper housing + models'],
  '41110071001': ['PolyCut 6-3 / 20-3 / 41-3 maaikop-vervangmesjes (12 stuks)', 'replacement blades + heads'],
  '41266427600': ['Kraagmoer voor mes M10x1 linksdraad voor FS, FR en FSA bosmaaiers', 'collar blade nut + thread'],
  '41407917207': ['Grijze kunststof huls/inzetstuk voor FS 55, FS 75 en FS 85 bosmaaiers', 'plastic sleeve/insert + models'],
  '41442000016': ['Motorunit KM 56 met ErgoStart', 'engine unit + model'],
  '41477109002': ['ADVANCE universele draaggordel, standaardmaat', 'harness + size'],
  '41477109003': ['ADVANCE bosbouwdraaggordel, standaardmaat', 'forestry harness + size'],
  '41477109004': ['ADVANCE universele draaggordel, XXL-uitvoering', 'harness + size'],
  '41477109009': ['ADVANCE bosbouwdraaggordel, XXL-uitvoering', 'forestry harness + size'],
  '41477109014': ['ADVANCE PLUS universele draaggordel (one size)', 'harness + size'],
  '41477109015': ['ADVANCE PLUS bosbouwdraaggordel (one size)', 'forestry harness + size'],
  '41826400152': ['Hoekoverbrenging HT met vierkante aandrijfbuis', 'gear head + drive tube'],
  '42030071002': ['Draaggordelgesp', 'harness buckle'],
  '42233503601': ['Slangset met kniekoppeling', 'hose set + elbow connector'],
  '42267106055': ['Heggenschaarmes HS 85, 24" (600 mm)', 'hedge trimmer blade + model'],
  '42267106056': ['Heggenschaarmes HS 72, HS 74, HS 76 en HS 85 (550 mm)', 'blade + models + length'],
  '42267106059': ['Heggenschaarmes HS 72, HS 74, HS 75, HS 76 en HS 80 (420 mm)', 'blade + models + length'],
  '42267909103': ['Mesbescherming HS 72, HS 74, HS 75, HS 76 en HS 80, 17" (420 mm)', 'blade guard + models'],
  '42267909205': ['Mesbescherming HS 85, 24" (600 mm)', 'blade guard + model'],
  '42286414600': ['Mesgeleiding HS 45 (450 mm / 18")', 'blade guide + model'],
  '42287909200': ['Mesbescherming HS 45 en HS 45 2-MIX, 18" (450 mm)', 'blade guard + models'],
  '42297086301': ['Verjongde blaasmond / onderste blaasbuis voor BG 45, BG 46, BG 55, BG 65 en BG 85 bladblazers', 'tapered nozzle + blower tube'],
  '42307106053': ['Mes (set van 2) HL-KM 135°', 'blade set + attachment'],
  '42380112810': ['TS 420 doorslijpmachine (14" zaagblad)', 'cut-off saw + blade size'],
  '42380202901': ['Carterhelft (aandrijfzijde) TS 410 en TS 420', 'crankcase half + models'],
  '42436400511': ['Tandwielhuis (0°, 600 mm)', 'gear housing + angle + length'],
  '42436400513': ['Tandwielhuis (145°, 500 mm)', 'gear housing + angle + length'],
  '42436400517': ['Tandwielhuis (145°, 600 mm)', 'gear housing + angle + length'],
  '42555007403': ['Drukventiel geel 1,0 bar voor SG 31, SG 51 en SG 71 spuiten', 'pressure valve + colour + pressure'],
  '42555007404': ['Drukventiel rood 1,5 bar voor SG 31, SG 51 en SG 71 spuiten', 'pressure valve + colour + pressure'],
  '42555007405': ['Drukventiel blauw 2,0 bar voor SG 31, SG 51 en SG 71 spuiten', 'pressure valve + colour + pressure'],
  '42555021700': ['Vlakstraalsproeier 80-04, 2,0 bar voor SG 31, SG 51, SG 71, SGA 30 en SGA 85 spuiten', 'fan jet nozzle + pressure'],
  '42557006303': ['Messing holkegelsproeier 2,5 mm, 2,0 bar voor SG 31, SG 51, SG 71, SGA 30 en SGA 85 spuiten', 'hollow cone brass nozzle + size'],
  '43086415200': ['Tandwielhuis, bovenste deel', 'gear housing upper part'],
  '43116823104': ['Mes BT 309, 4 3/4" (120 mm)', 'blade + model + size'],
  '45106602500': ['Hulphandgreep', 'helper handle'],
  '45114005605': ['Oplaadkabel LK 45 GB voor HSA 45, BGA 45 en FSA 45', 'charging cable + models'],
  '45114057400': ['Activeringssleutel voor HSA 45 heggenscharen en BGA 45', 'activation key + models'],
  '45158203500': ['Grasmes HSA 25', 'grass blade + model'],
  '46041400602': ['Uitlaatdemper Z', 'muffler + code'],
  '46067018301': ['Gebogen vlakstraalbuis voor BGA 85 en BG-KM', 'curved flat nozzle + models'],
  '47350071001': ['Reparatieset regelkleppenblok', 'repair kit + valve block'],
  '47424402004': ['Aansluitkabel J', 'connecting cable + code'],
  '47436700800': ['Hogedrukslang DN', 'high pressure hose + code'],
  '47705200200': ['Verwarmingsspiraal', 'heater coil'],
  '47765001700': ['Behuizingsset schakelaarhuis', 'housing kit + switch housing'],
  '47865031600': ['RVS verlengbuis, 2 stuks van 500 mm', 'stainless steel extension tube'],
  '48504900200': ['Accugordel (alleen riem)', 'battery belt only'],
  '48537109000': ['Draaggordel met draagriem', 'harness with carrying strap'],
  '48577161000': ['Haak voor accu-takensnoeier HTA 65 en HTA 85', 'hook + pole pruner models'],
  '48696408200': ['Drukplaat', 'thrust plate'],
  '48714402000': ['Aansluitkabel AR L', 'connecting cable + model'],
  '49005001644': ['Vuilfrees 045 (compleet)', 'rotary nozzle 045 assembly'],
  '49005001811': ['Zandstraalset, sproeiergrootte 05 voor RE 271, RE 521, RE 581 en RE 661 hogedrukreinigers', 'sandblasting kit + nozzle size'],
  '49005021029': ['Vlakstraalsproeier 30° 2504, sproeiergrootte, voor RE 232 tot RE 272 Plus hogedrukreinigers', 'fan jet nozzle + size'],
  '49005021030': ['Vlakstraalsproeiers 30° 25045, sproeiergrootte, voor RE 282 Plus hogedrukreiniger', 'fan jet nozzles + size'],
  '49005021031': ['Vlakstraalsproeiers 30° 2505, sproeiergrootte, voor RE 271 hogedrukreiniger', 'fan jet nozzles + size'],
  '49005021033': ['Vlakstraalsproeiers 30° 2506, sproeiergrootte, voor RE 362 en RE 362 Plus hogedrukreinigers', 'fan jet nozzles + size'],
  '49015000540': ['Aanzuigslang voor SE 60, SE 60 C en SE 60 E', 'suction hose + models'],
  '49015031610': ['Aluminium verlengbuis, 2 stuks van 500 mm', 'aluminium extension tube'],
  '49105008600': ['Vlakke textielslang met houder', 'flat textile hose + holder'],
  '49255000840': ['Hogedrukslang verlengstuk voor RE 271, 10 m', 'high pressure hose extension'],
  '49255003811': ['Kop', 'head'],
  '49305000901': ['Spuitlans RE-serie 120/130/140 en 150 hogedrukreinigers', 'spray lance + series'],
  '49500071012': ['Vetset', 'grease kit'],
  '49505100304': ['Regelzuiger RE 130 Plus en RE 140 Plus hogedrukreinigers', 'control piston + models'],
  '52032000008': ['USG kettingslijpset', 'sharpening kit + code'],
  '52037570901': ['Diamantslijpschijf voor 3/8" RDR', 'diamond wheel + pitch'],
  '52037570906': ['Diamantslijpschijf voor 3/8" PD3, .325 en 3/8" RD3', 'diamond wheel + pitches'],
  '56057504300': ['Kettingslijpvijl en -geleider 27/32" (3,2 mm)', 'file and guide + size'],
  '56057504303': ['2-in-1 kettingslijper (4,0 mm / 3/8" LP)', 'sharpening tool + file size'],
  '56057504327': ['Kettingslijpvijl en -geleider 5/32" (4,0 mm)', 'file and guide + size'],
  '56057504328': ['Kettingslijpvijl en -geleider 3/16" (4,8 mm)', 'file and guide + size'],
  '56057504329': ['Kettingslijpvijl en -geleider 13/64" (5,2 mm)', 'file and guide + size'],
  '59108400501': ['USB 2.0-kabel 1,8 m', 'USB cable + length'],
  '59108504503': ['Ontstekingstester ZAT 4', 'ignition tester + code'],
  '59108902800': ['Montageveertang voor BT 45 en FR 85 (speciaal gereedschap)', 'spring hook tool + models'],
  '59108909800': ['Meetlat voor zaagketting (werkbank)', 'bench measuring strip'],
  '59108936600': ['Afstelkaliber carburateur (speciaal gereedschap)', 'carb adjustment gauge'],
  '60077011610': ['Inzetstuk GHE 105.0 hakselaar', 'insert + shredder model'],
  '60084300508': ['Complete schakelaar GE 150.1 hakselaar', 'complete switch + model'],
  '60138930900': ['Inbussleutel SW 5', 'hex socket wrench + size'],
  '61057009455': ['Bovenste handgreepdeel', 'handle upper part'],
  '61659505100': ['Vleugelschroef M', 'wing screw + code'],
  '62260111803': ['Briggs & Stratton motor voor VH 400 en VH 440', 'engine + models'],
  '62267100200': ['Hakmesmodule (links)', 'hoe assembly left'],
  '62267100205': ['Hakmesmodule (rechts)', 'hoe assembly right'],
  '62354001100': ['Accu TA 400, 14,4 V', 'battery + model + voltage'],
  '62357104305': ['AutoCut-spoel met maaidraad voor FSE 41', 'spool and line + model'],
  '62359971700': ['Kopveer FSE 31', 'head spring + model'],
  '62918930900': ['Inbussleutel', 'hex socket wrench'],
  '63094400320': ['Accukabel (accucontacten)', 'battery cable contacts'],
  '63404001100': ['Accu VRLA', 'battery + type'],
  '63750071025': ['Brandstoftankset ET', 'tank kit + code'],
  '64217102100': ['AutoCut maaikop FSE 31', 'mowing head + model'],
  '64217137000': ['Kopdeksel FSE 31', 'head cover + model'],
  '64600071031': ['Hendel met drukpen', 'lever with thrust pin'],
  '69090071095': ['AKS 010 connectoren (zak van 10)', 'connectors + pack size'],
  '69090071096': ['AKS 011 connectoren (zak van 10)', 'connectors + pack size'],
  '69097002501': ['Poelie AAL 050.0 RM4RT', 'pulley + codes'],
  '90083191175': ['Zeskantschroef M5x106', 'hex head screw + thread'],
  '90183211800': ['Mesbout M8x20 voor RMA 235, RME 235, MA 235 en ME 235', 'blade bolt + models'],
  '90700101050': ['Schroef TT-M5x28', 'screw + code'],
  '90754784712': ['Zelftappende schroef IS-D6x28 voor FS 55, FS 56, FS 70, FS 400 en FS 450', 'self tapping screw + models'],
  '91040039984': ['Zeskantschroef P 8x30', 'hexagon head screw + size'],
  '92102601410': ['Zeskantmoer M 12', 'hexagon nut + thread'],
  '93029290900': ['Afsluitdop OVL 50x25', 'plug + code'],
  '95330039076': ['Kraagglijlager JSM-1517-12', 'collar plain bearing + code'],
  '95330039223': ['Kraagbus BB 12/12 EP', 'collar bushing + code'],
  '96390031206': ['Keerring DIN 3760-AS 12x22x4,5', 'oil seal + standard + size'],
  '96459487402': ['O-ring TPE-U95 voor RE 110, 120, 130, 140 en 150 PLUS hogedrukreinigers', 'o-ring + material + models'],
  '97950030460': ['Helicoil-draadinzetstuk M6x12', 'thread insert + size'],
  '97990030410': ['Helicoil-draadinzetstuk M6x15,4', 'thread insert + size'],
  '97990030500': ['Helicoil-draadinzetstuk', 'thread insert'],
  '97990030505': ['Helicoil-draadinzetstuk M8x16,5', 'thread insert + size']
};

const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'parts_catalog.json'), 'utf8'));
const catalogPartNumbers = new Set(catalog.parts.map(p => p.part_number));

const overridesPath = path.join(ROOT, 'data', 'parts_name_overrides.json');
const overridesDoc = JSON.parse(fs.readFileSync(overridesPath, 'utf8'));
const byPn = new Map((overridesDoc.overrides || []).map(o => [o.part_number, o]));

let added = 0;
let updated = 0;
const skippedUnknownParts = [];
for (const [partNumber, [dutchName, reason]] of Object.entries(WAVE8_NL)) {
  if (!catalogPartNumbers.has(partNumber)) {
    skippedUnknownParts.push(partNumber);
    continue;
  }
  const existing = byPn.get(partNumber);
  if (!existing) {
    byPn.set(partNumber, {
      part_number: partNumber,
      display_name_nl: dutchName,
      reason: `Wave 8: ${reason}`,
      source: 'WAVE8_EXPLICIT_OVERRIDE'
    });
    added++;
  } else if (existing.display_name_nl !== dutchName) {
    existing.display_name_nl = dutchName;
    existing.reason = `Wave 8: ${reason}`;
    existing.source = 'WAVE8_EXPLICIT_OVERRIDE';
    updated++;
  }
}

overridesDoc.overrides = [...byPn.values()].sort((a, b) => a.part_number.localeCompare(b.part_number));
writeJsonAtomic('data/parts_name_overrides.json', overridesDoc);

console.log(JSON.stringify({
  wave8_overrides_defined: Object.keys(WAVE8_NL).length,
  added,
  updated,
  total_overrides: overridesDoc.overrides.length,
  skipped_unknown_parts: skippedUnknownParts
}, null, 2));
