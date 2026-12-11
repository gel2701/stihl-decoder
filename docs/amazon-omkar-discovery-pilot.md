# Omkar Amazon discovery experiment — NOT production
Source reviewed: https://github.com/omkarcloud/amazon-scraper (MIT; no vendored code).
This script reads `/search` JSON and produces a **read-only lead dossier**.
No production store/registry updates, affiliate link writes, product activation,
runtime scraping, bypass of bot blocks, or Two-Gate changes.

## Offline check
`node scripts/amazon_omkar_discovery_pilot.mjs --part 11181900600 --marketplace amazon.de --input /path/to/omkar-search-response.json`
`node --test tests/amazon_omkar_discovery_pilot.test.js`

## Authorized local trial (opt-in only)
Only with explicit rights to acquire and reuse the data: run the upstream
Omkar API **separately** on loopback port 8000, then:
`AMAZON_SCRAPER_AUTHORIZED=1 node scripts/amazon_omkar_discovery_pilot.mjs --part 11181900600 --marketplace amazon.de --live --authorized`

Amazon's Associate program license excludes data-mining/scraping authorization;
an open-source MIT software license does not grant data acquisition rights.
See https://partnernet.amazon.nl/help/operating/policies/.
Use official Amazon Creators API / PA API or an authorized feed if applicable.
Output is only a provisional lead; independent exact ASIN identity, MPN,
product type, mismatch checks, Two-Gate, and marketplace delivery remain mandatory.
Never feed the output directly to an activation/registry-writing script.

## Success criteria
Across a bounded NL + DE trial: number of real, distinct ASIN leads; exact OEM
part-number titles; newly independently corroborated candidates; new ACTIVE
links **only** after separate existing guarded activation. Zero from this script.
