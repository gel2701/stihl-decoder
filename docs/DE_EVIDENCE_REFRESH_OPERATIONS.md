# Duitse bewijsverversing — bediening en bewaking

Vastgesteld op 7 december 2026 (Phase DE-4E). Beschrijft hoe de dagelijkse
verversing van het Duitse leveringsbewijs operationeel draait. De technische
opzet staat in `.github/workflows/de-evidence-refresh.yml`,
`scripts/de4c_refresh_de_evidence.mjs` en `src/affiliate/DeEvidenceRefresh.js`.

## Waarom dit bestaat

De Duitse kooplinks verschijnen alleen zolang hun `deliveryCountry:DE`-bewijs
vers is (30 dagen). Alle 2.031 bevestigingen op 908 onderdelen zijn op één dag
geschreven (5 december 2026) en verlopen dus ook op één dag (4 januari 2027).
Zonder dagelijkse verversing verdwijnen ze die dag allemaal tegelijk.

## Benodigde repository-secrets

Settings → Secrets and variables → Actions:

| Secret | Bron |
| --- | --- |
| `EBAY_CLIENT_ID` | eBay Developer-app (productie-keyset) |
| `EBAY_CLIENT_SECRET` | idem |
| `EBAY_EPN_CAMPAIGN_ID` | EPN-campagne `5339245312` |

Zonder deze drie meldt de run `BLOCKED_NO_CREDENTIALS`: bestaand bewijs blijft
staan en verlopen bewijs wordt nooit als actueel gepresenteerd.

## Wat een run doet

1. **Draagt openstaand bewijs over.** Staat `automation/de-evidence-refresh`
   nog open (PR niet gemerged), dan wordt het nieuwste Duitse bewijs per
   listing uit die branch in de werkboom gezet (`scripts/de4e_carry_over_evidence.mjs`).
   Alleen de Duitse velden van bestaande records kunnen wijzigen; er wordt nooit
   een record toegevoegd of verwijderd. Zo overschrijft dag 2 de bevestigingen
   van dag 1 niet.
2. **Ververs't alleen wat due is.** Venster 28 dagen (levensduur 30), dus twee
   dagen marge. De achterstand wordt over de resterende dagen gespreid
   (`--per-day=auto`): 31–33 onderdelen per dag in plaats van de hele piek.
3. **Zoekt maximaal zes varianten per onderdeel**, in deze volgorde: de query
   die de listing eerder bewees, het geformatteerde onderdeelnummer, de GTIN
   (alleen bij geldige check digit), `STIHL <nummer>`, de dashed vorm, de Duitse
   titelwoorden en als laatste het compacte nummer. De identiteitsvarianten
   (onderdeelnummer, GTIN, titel) blijven altijd binnen de limiet; alleen het
   compacte duplicaat valt af.
4. **Schrijft alleen echt bewijs.** Een nieuwe bevestiging vereist HTTP 200 op
   de DE-filter *en* dat de listing in het antwoord terugkwam. Niet teruggeziene
   listings houden hun oude (eventueel verlopen) tijdstempel.
5. **Audit en PR.** `node scripts/de4c_evidence_audit.mjs` moet groen zijn; de
   run commit alleen `data/affiliate/ebay_offers.json` en
   `data/affiliate/de4c_refresh_report.json` en opent of actualiseert de PR naar
   `main`.

## Inhaalslag versus stabiele toestand

Het standaardvenster is 28 dagen (twee dagen marge onder de levensduur van 30).
Zolang al het bewijs op één dag is geschreven, valt het volledige bestand net
buiten dat venster: op 7 december 2026 verliep het bewijs over 28,2 dagen en
meldde de run `NO_WORK`. Voor zo'n inhaalslag start je de workflow met
`window_days=30`; de capaciteitsplanner plant dan 33 van de 908 onderdelen
(908 / 28 resterende dagen), waarna de dagelijkse cron het ritme overneemt.

## Quotum

Het werkelijke Browse-quotum is leidend: de run leest het quotum vóór de eerste
call en houdt 50 calls reserve. Bij HTTP 429 stopt de run en blijven de
resterende onderdelen voor de volgende dag staan (herstartbaar en idempotent).
Het vaste `budget`-input is alleen een bovengrens.

## Mergen van de verversings-PR

- **Standaard:** menselijke merge volgens `docs/RELEASE_MERGE_PROTOCOL.md`, na
  vier groene checks.
- **Minimale tussenkomst:** zet de repository-variabele
  `DE_REFRESH_AUTO_MERGE=true` (Settings → Secrets and variables → Actions →
  Variables). De job zet dan `gh pr merge --auto --squash` aan: GitHub merget
  pas als alle verplichte checks op de actuele head groen zijn. Zet de variabele
  weer op `false` (of verwijder hem) om terug te vallen op handmatige merge.
  Auto-merge moet in de repository-instellingen zijn toegestaan
  (Settings → General → Allow auto-merge).

## Wat je na een run controleert

`data/affiliate/de4c_refresh_report.json` (en de job-summary):

- `status`, `credentials.present`, `budget.used`/`budget.limit`;
- `plan.parts_checked`, `plan.parts_remaining`;
- `results.items_refreshed`, `results.items_not_returned`, `results.api_calls`;
- `evidence_after.usable`, `evidence_after.next_expiry`;
- `capacity.parts_per_day_required` vs `capacity.parts_per_day_sustainable`.

Na de merge: Render-deploy afwachten en `node scripts/de4_production_verification.mjs`
plus `node scripts/de3_launch_readiness.mjs` draaien.

## Amazon.de-bewijs (sinds DE-11)

Dezelfde regels gelden voor het Duitse Amazon-bewijs, met een eigen, begrensde
procedure omdat Amazon geen quotum-API heeft:

- **Meten:** `scripts/de10_evidence_runner.cjs` leest de productpagina met de
  Duitse afleverlocatie `10115 Berlin`. CAPTCHA of een onbereikbare pagina is
  geen bewijs en stopt de run; de volgende run hervat waar hij was.
- **Toepassen:** `scripts/amazon_de_refresh.mjs` (droogloop) of met `--apply`.
  Alleen de Duitse velden van een bestaand ACTIVE-record kunnen wijzigen.
- **Prioriteit:** bewijs dat binnen `--window-days` verloopt gaat voor; vers
  bewijs wordt nooit opnieuw opgevraagd.
- **Fail closed:** verlopen bewijs zonder nieuwe meting blijft verlopen. De
  Duitse knop verdwijnt dan, in plaats van een claim te tonen die niet meer
  klopt.
- **Controle:** `node scripts/amazon_de_refresh.mjs --now=2027-01-20T00:00:00Z`
  laat zien hoeveel bewijs op die datum zou verlopen en dat er niets wordt
  herschreven zonder nieuwe meting.
- **Capaciteit:** het bewijs is 30 dagen geldig. De 874 bewijzen van 11 december
  2026 en de 795 van 10 december 2026 verlopen rond 9 en 10 januari 2027; plan
  de verversing vóór die datum in.

## Indexatie

`DE_INDEX_APPROVED` blijft **false**. Duitse pagina's blijven `noindex, follow`,
de sitemap bevat geen `/de/`-URL's en er is geen hreflang. Indexatie gaat pas
open na een groene launch-readiness, een volledig juridisch profiel en expliciet
akkoord van de eigenaar.
