# Wave 10B — Amazon-bewijsaudit

Gemeten: 2026-12-14T15:01:14.822Z

| Meetpunt | Waarde |
| --- | ---: |
| Archiefkandidaten gemeten | 9023 |
| Unieke onderdelen | 2158 |
| READY_FOR_ACTIVATION (strikt) | 0 |
| NEEDS_EVIDENCE (strikt) | 8237 |
| REJECTED (strikt) | 786 |
| ALREADY_ACTIVE | 0 |
| SOURCE_UNAVAILABLE | 0 |
| READY onder de gesimuleerde oude importregel | 264 |
| Kandidaten die op een verwijderde bewijsregel leunden | 378 |
| Zonder werkelijk waargenomen MPN | 9016 |
| Onafhankelijk bewijs alleen op onderdeelniveau | 4960 |
| Zonder NL-bestemmingsbewijs | 3683 |

## Belangrijkste blokkaderedenen (strikt)

- `BRAND_NOT_VERIFIABLE`: 5649
- `MISSING_BRAND`: 1235
- `EXACT_PART_NUMBER_NOT_IN_TITLE`: 732
- `AMBIGUOUS_MULTIPLE_PART_NUMBERS`: 580
- `AMBIGUOUS_KIT_OR_ASSEMBLY`: 349
- `NL_DESTINATION_NOT_EVIDENCED`: 304
- `INDEPENDENT_ASIN_RELATION_UNSUPPORTED`: 74
- `PRODUCT_TYPE_MISMATCH_COMPLETE_MACHINE`: 54
- `INDEPENDENT_ASIN_CORROBORATION_MISSING`: 39
- `DESTINATION_NOT_EVIDENCED`: 7

## Vrijgegeven overlay-batch van 15 (hercontrole)

| Meetpunt | Waarde |
| --- | ---: |
| Kandidaten in het vrijgavedocument | 15 |
| Nog steeds READY_FOR_ACTIVATION / ACTIVE | 0 |
| NEEDS_EVIDENCE onder de strikte regel | 15 |
| Zonder vastgelegd NL-bestemmingsbewijs | 0 |

Geen enkele bestaande ACTIVE-aanbieding is verwijderd of gedegradeerd. Deze audit
legt vast welke aanbiedingen op bewijs rusten dat de strikte regel niet haalt.
