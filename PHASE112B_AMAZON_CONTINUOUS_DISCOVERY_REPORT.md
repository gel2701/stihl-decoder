# Fase 112B — Amazon Search Links & Continuous Product Discovery

## Oplevering 1 — zoeklinks

| Meetpunt | Resultaat |
|---|---:|
| Canonieke onderdelen | 18.480 |
| Geldige Amazon.nl-zoeklinks | 18.480 met geconfigureerde NL-tag en ingeschakelde affiliatefunctie; anders 0 (fail closed) |
| Geldige Amazon.de-zoeklinks | 18.480 met geconfigureerde DE-tag en ingeschakelde affiliatefunctie; anders 0 (fail closed) |
| Affiliate-tracking gecontroleerd | `k` en `tag` via tests op alle 18.480 nummers; Amazon PartnerNet-programmaregels noemen `tag` in Special Links. Geen toegang tot officieel SiteStripe-referentievoorbeeld of bevestiging van daadwerkelijke toerekening |
| Bestaande directe kooplinks behouden | 3.446 ACTIVE Amazon-records in repo-snapshot; geen registry gewijzigd |
| Wachtrij gereed | Nee, afzonderlijke oplevering vereist |
| Persistente checkpoints getest | Nee |
| Automatische uitvoering getest | Nee |
| Beschikbare geautoriseerde productbronnen | 0 lokaal aangetoond |
| Nieuwe ASIN's / technische matches / ACTIVE / onderdelen met kooplink | 0 / 0 / 0 / 0 |
| Resterende bewijsblokkades | Zie bestaande Fase-111C-rapport; geen nieuwe kandidaten verwerkt |
| CI-status | Te bepalen na PR |
| PR-nummer | Te bepalen na PR |

`buildCanonicalPartSearchUrl` bouwt canonieke zoek-URL met alleen `k` en geconfigureerde marktspecifieke `tag`, zonder opslag van 36.960 URLs. Onderdeelpagina toont afzonderlijke zoekknoppen naast bestaande directe aanbiedingen, markeert deze expliciet als ongeverifieerde zoekresultaten en toont affiliatevermelding. De knoppen verschijnen uitsluitend als Amazon-affiliatefunctie ingeschakeld is en passende tag bestaat; `AFFILIATE_ENABLED=false` schakelt ze uit. Onbekende nummers krijgen geen links. Bestaande `noindex`-beleid en canonical pagina-URL blijven intact.

## Oplevering 2 — status en voorwaarden

Render heeft één webservice met persistente `/var/data`-disk, maar geen geautoriseerde background-worker of cron voor Amazon. Geen betaalde infrastructuur toegevoegd. Bestaande Creators API preflight geeft `MISSING_ENV` voor NL en DE. Omkar-verzamelrechten en toegestane productfeed zijn niet aangetoond. Een SiteStripe-ASIN op zichzelf voldoet niet aan Two-Gate. Automatische productieactivatie en continu live discovery staan daarom niet aan; geen claim van geplande uitvoering of nieuwe producten. Separate vervolg-PR kan bestaande batchinput/afgesloten checkpoint op persistente opslag zetten zodra bronrechten, quota, budget en uitrol toestemming bevestigd zijn.

Tests: `node tests/phase54a_parts_amazon_affiliate.test.js`, `node tests/phase54a_h_amazon_link_integrity.test.js`, `npm run test:gate`, `node --check` en `git diff --check`. Release volgens `docs/RELEASE_MERGE_PROTOCOL.md`.
