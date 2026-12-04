# Phase 107C — Remaining Public Coverage & Evidence Recovery

Uitgevoerd op `871119b30839d73c8303cc8059bf7376f50f5fc6` (actuele `main` na PR #218 en PR #219).
Branch: `freebuff/phase107c-coverage`.

## 1. Actuele baseline

| KPI | Waarde |
| :--- | ---: |
| ACTIVE-onderdelen | 3.542 |
| Publiek bereikbaar, canonieke paginaweergave | 3.034 |
| Publiek bereikbaar incl. gelinkte tabs | 3.303 |
| Niet bereikbaar | 239 |
| Waarvan via gelinkte configuratietab | 3.215 |
| Waarvan via gelinkte uitvoeringentab (107B) | 88 |

De 41 extra ACTIVE-aanbiedingen uit PR #218 zijn meegeteld: 3.501 → 3.542. De fase-107B-cijfers zijn niet als eigen groei opgevoerd.

### Classificatie van de 239

| Oorzaak | Aantal |
| :--- | ---: |
| `NO_PUBLIC_MODEL_RECORD` (Groep A: maaikoppen, accessoires, RM/HTA) | 130 |
| `NO_FITMENT_ROWS` (Groep B: accessoires zonder fitmentrijen) | 108 |
| `FILTERED_OUT_BY_VARIANT` (Groep C: MS 201 T) | 1 |

## 2. Wat is hersteld

### Groep A + B — 238 onderdelen via de bestaande onderdeelnummerindex

De onderdeelnummerpagina (`/onderdeelnummer/<11 cijfers>/`) bestond al (HTTP 200, `noindex, follow`, met de gecontroleerde aanbieding), maar was alleen via de exacte URL te vinden: de hub `/onderdeelnummer/` en de seriepagina's listen uitsluitend de 843 SEO-onderdeelen en de modelreeksen. Daardoor waren 238 geverifieerde ACTIVE-onderdelen zonder publiek modelrecord of zonder fitmentrijen feitelijk onbereikbaar.

- Nieuw: `src/parts/VerifiedPartNumberIndex.js`, een alleen-lezen index die uitsluitend gebruikmaakt van bestaande, gecontroleerde data:
  - het onderdeel staat in de canonieke catalogus (`data/parts_catalog.json`);
  - het onderdeel heeft een ACTIVE geverifieerde Amazon-aanbieding (`VerifiedOfferRegistry`, dezelfde Two-Gate- en marketplace-poorten) en/of een ACTIVE eBay-aanbieding (`data/affiliate/ebay_offers.json`).
  - Niets wordt uit een slug afgeleid en geen compatibiliteit wordt verzonnen.
- `server.js`: de hub toont nu alle series met geverifieerde onderdelen (232 kaarten, voorheen 61) en de seriepagina linkt ieder geverifieerd onderdeel naar zijn eigen onderdeelnummerpagina (met naam en marketplace-label). De seriepagina vermeldt expliciet dat de index bereikbaarheid geeft en géén modelcompatibiliteit claimt.
- `renderPartDetailPageTemplate`: een onderdeel zonder bewezen modelkoppeling toont een feitelijke melding ("nog geen bewezen modelkoppeling geregistreerd; wel canoniek onderdeelnummer met gecontroleerde aanbieding") en een link naar zijn serie. De pagina blijft `noindex, follow`: publiek bereikbaar, niet indexeerbaar.
- Geen enkele fitment-, variant- of compatibiliteitsregel is versoepeld; er zijn geen records toegevoegd.

### Groep C — MS 201 T (onderdeel `11451404400`)

Het onderdeel heeft een bewezen fitment (`ms_201`, variant `t`, configuratie `TOPHANDLE`, `EXACT_CONFIGURATION`, bron sparepartsworld P782579 "MS 201 T Tophandle"). De enige publieke modelpagina in deze familie is `/kettingzagen/ms-201-t/` — dat is de **MS 201 TC-M**-uitvoering. De uitvoeringentabs kwamen alleen uit `EXACT_VARIANT`-rijen, waardoor MS 201 T (dat alleen configuratierijen heeft) geen tab kreeg.

- `PartCatalogResolver.getVerifiedVariantsForModel()` accepteert nu ook een uitvoering waarvan de bron uitsluitend per exacte configuratie registreert, mits die configuratie werkelijk geregistreerd is. De variantnaam komt uit de bestaande variantregistry (`MS 201 T`), niet uit een slug.
- De MS 201 T-tab rendert strikt de T-fitments (190 onderdelen, inclusief `11451404400`) en de TC-M-weergave strikt de TC-M-fitments; de pagina toont de bestaande waarschuwing met de uitvoeringsnaam.
- Canonical blijft de modelpagina; robots blijft `index, follow`; geen "Gegarandeerd passend op".

## 3. Meting na de wijziging

`node scripts/phase107c_public_coverage.mjs` → `reports/phase107c_public_coverage.json`:

| KPI | Voor | Na | Verschil |
| :--- | ---: | ---: | ---: |
| ACTIVE-onderdelen | 3.542 | 3.542 | 0 |
| Publiek bereikbaar incl. gelinkte tabs | 3.303 | **3.542** | **+239** |
| Niet bereikbaar | 239 | **0** | −239 |

Verdeling van de +239, zonder dubbeltelling:

- **+1** via de MS 201 T-uitvoeringentab (`11451404400`).
- **+238** via de onderdeelnummerindex (130 Groep A + 108 Groep B).

De 3.215 onderdelen die al via configuratietabs bereikbaar waren, zijn ongewijzigd. Er zijn geen bestaande kooproutes verloren.

## 4. eBay-productie en bewijsherstel

### Productie-uitkomst queue_50 (gerapporteerd door de eigenaar)

- 12/40 onderdelen verwerkt.
- 73 ruwe zoekresultaten.
- 56 `PART_NUMBER_MISMATCH`.
- 15 `CONFLICTING_TITLE_PART_NUMBER`.
- 1 `BUNDLE_OR_KIT`.
- 1 `NEEDS_EVIDENCE`.
- 0 nieuwe ACTIVE.
- Geen geregistreerde API-fout of quotumblokkade.

### Onderzoek clientfilters (aantoonbare false positives)

Lokale reproductie met `classifyOffer` op hetzelfde doelonderdeel:

| Titel | Uitkomst vóór | Uitkomst ná |
| :--- | :--- | :--- |
| `… 1140 020 2950 …` | NEEDS_EVIDENCE | NEEDS_EVIDENCE |
| `… 1140-020-2950 …` | NEEDS_EVIDENCE | NEEDS_EVIDENCE |
| `… 1140/020/2950 …` | **REJECTED / PART_NUMBER_MISMATCH** | NEEDS_EVIDENCE |
| `… 1140.020.2950 …` | **REJECTED / PART_NUMBER_MISMATCH** | NEEDS_EVIDENCE |
| `… 11400202950 …` | NEEDS_EVIDENCE | NEEDS_EVIDENCE |
| `… 1140/020/2951 …` (ander nummer) | REJECTED | REJECTED (`CONFLICTING_TITLE_PART_NUMBER`) |

Oorzaak: de extractie en de titelmatch kenden alleen spatie en koppelteken tussen de 4-3-4-groepen. Een schuine streep of punt leidde tot een valse `PART_NUMBER_MISMATCH`, terwijl de titel het exacte nummer noemt.

Herstel: `OfferEvidenceMatcher.extractPartNumbers` en de scheidingsregex in `EbayHighVolumeEngine` accepteren nu ook `/` en `.` tussen de groepen. Alleen de groeperingstekens zijn verbreed; er moet nog steeds een exacte 11-cijferige match zijn. De evidence-poorten zijn niet versoepeld: een titelmatch blijft `TITLE_ONLY_NEEDS_EVIDENCE` en wordt nooit ACTIVE; een afwijkend nummer blijft REJECTED.

### Kandidaat `11400202950`

- OEM `1140 020 2950`, eBay-item `v1|880135399769|0`, marketplace `EBAY_NL`, titel "STIHL CRANKCASE FITS MS362 C-M ONLY# 1140 020 2950/ LOCATION SHOP ".
- Status: `NEEDS_EVIDENCE`, eerste blokkade `PRODUCT_IDENTITY_EVIDENCE_MISSING`, gaps `LISTING_MPN` en `MODEL_COMPATIBILITY_CORROBORATION`.
- Bewijs hergebruikt uit fase 101/102 (`output/phase101/PHASE101_EBAY_ACTIVATION.json`, `output/phase102/PHASE102_QUEUE.json`); de kandidaat is niet opnieuw gezocht.
- De aangeleverde bronnen (lsengineers OEM 1140 020 2950; diyspareparts MS 362 C-M diagrammen) bevestigen het OEM-nummer en de onderdeelidentiteit, maar niet het listing-MPN-veld van deze eBay-vermelding, en de listing noemt alleen "MS362 C-M". Daarmee is `LISTING_MPN` nog niet bewezen en blijft de kandidaat `NEEDS_EVIDENCE` — geen activatie, geen aangenomen modelcompatibiliteit.

### Geheugenveiligheid van de productiebatch (Render OOM)

Bevestigd: Render Starter 512 MiB, normaal ~348 MiB, gemeten piek ~461 MiB, OOM-kill om 21:39:54 UTC, daarna 28 onderdelen resterend en de laatste checkpoint op 12/40. Oorzaak in `scripts/phase100_ebay_activation.mjs`: na ieder onderdeel werd `writeResult()` aangeroepen, dat de volledige offerstore opnieuw inleest en de resolver over alle tot dan toe gevonden onderdelen opbouwt — een groeiend geheugenpiek per onderdeel.

Herstel zonder de bewijsregels te wijzigen:

- Resultaatbestand wordt nu elke 5 verwerkte onderdelen geschreven (`--result-every-parts`) en altijd bij iedere stop; de checkpoint (`*_progress.json`) blijft na ieder onderdeel persistent.
- Harde geheugenbudgetbewaking (`--memory-budget-mb`, standaard 400): de batch stopt gecontroleerd vóór de containerlimiet, schrijft resultaat en checkpoint en eindigt met exitcode 4.
- Batch-lock (`batches/<batch-id>.lock`): een tweede gelijktijdige run wordt geweigerd; een lock van een gestopt proces wordt overgenomen.
- Geen reset van queue_50, geen dubbele verwerking en geen extra API-aanvragen bij hervatten.

Aanbevolen Render Shell-commando voor de resterende 28 onderdelen:

```bash
cd /opt/render/project/src && EBAY_ENABLED=true node --max-old-space-size=384 scripts/phase100_ebay_activation.mjs \
  --input output/phase107/batches/queue_50.json \
  --batch-id queue_50 \
  --out-dir /var/data/phase107 \
  --live \
  --memory-budget-mb 400 \
  --result-every-parts 5
```

Het checkpoint blijft `/var/data/phase107/batches/queue_50_progress.json`; de uitvoer blijft `/var/data/phase107/batches/queue_50_result.json`. De run is lokaal niet uitgevoerd: de preflight breekt zonder `EBAY_EPN_CAMPAIGN_ID` af. Verdere batches voor MS 201, BG 86, BR 600, MS 200, MS 261 en MS 210 worden na deze run voorbereid; de quotumstatus blijft leidend.

## 5. Amazon activation-first

De Bulk Engine 2 uit PR #218 is hergebruikt; er zijn geen parallelle registers of versoepelde poorten toegevoegd. Amazon NL/DE-activatie is **niet uitgevoerd**: de vier `AMAZON_CREATORS_*`-credentials ontbreken in deze omgeving. Er zijn geen ASINs geactiveerd en geen bestaande ACTIVE-aanbiedingen gewijzigd. Zodra de credentials in de deploymentomgeving staan, kan dezelfde engine het aanvullende bewijs en alternatieve ASINs onderzoeken.

## 6. Validatie

- `tests/phase107c_public_coverage.test.js`: **8/8** (meetsamenvatting zonder dubbeltelling, Groep A/B-index, geverifieerde index, hub/seriepagina's, onderdeelnummerpagina, MS 201 T-scheiding, scheidingstekens, invarianten).
- Stage A `scripts/check_affiliate_consistency.mjs`: exit 0.
- Stage B `tests/affiliate_quality_gate.test.js`: 7/7.
- Canonieke catalogus 18.480 onderdelen en 843 SEO-onderdeelen ongewijzigd; sitemapgeneratie ongewijzigd (alleen canonieke model- en seriepaden, geen losse onderdeelnummers).
- Geen `Gegarandeerd passend op`, geen prijs- of voorraadclaims op de nieuwe routes.

## 7. Resterende beperkingen

- De KPI is een bereikbaarheidsmeting: de 238 nieuwe routes zijn publiek bereikbaar maar `noindex, follow`. Dat is bewust: bereikbaarheid en indexeerbaarheid blijven gescheiden en er ontstaan geen doorway-pagina's.
- De MS 201 T-tab staat op de bestaande MS 201 TC-M-pagina; de canonical blijft die modelpagina. De uitvoeringen zijn technisch gescheiden in de weergave, maar delen dezelfde model-URL-familie.
- De eBay-batch en de Amazon-activatie zijn op productie nog niet uitgevoerd; de uitkomst daarvan moet opnieuw gemeten worden en kan de totalen wijzigen.
- De live productiecontrole van deze branch volgt na merge en Render-deployment.
