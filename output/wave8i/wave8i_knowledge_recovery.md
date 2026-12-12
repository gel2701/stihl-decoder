# Wave 8I — Shared Knowledge Bank & Production-First Admission

Generated: 2026-12-12T19:37:53.223Z

## 1. Knowledge bank

- Status: **ACCESS_UNAVAILABLE**
- Environment variable: `STIHL_KNOWLEDGE_BANK_PATH`
- Required location: `C:\Users\GelliusSnippe\.agents\stihl-knowledge-bank`
- Reason: `WINDOWS_PATH_NOT_MOUNTED`
- Note: This runtime has no access to the Windows filesystem. The archives are not missing; they are outside this environment.

The archives are **not reported as missing**. This runtime cannot reach the workstation location.

1. On the workstation: node scripts/stihl_knowledge_bank.mjs build --source "C:\Users\GelliusSnippe\.agents"
1. Then expose the bank to agents and set STIHL_KNOWLEDGE_BANK_PATH=C:\Users\GelliusSnippe\.agents\stihl-knowledge-bank

## 2. Production

- Snapshot: available
- Generated at: 2026-12-12T19:37:52.869Z
- Unique buyable parts: 7190
- eBay ACTIVE offers: 12100
- Amazon ACTIVE offers: 3446

## 3. Repository versus production

- Repository ACTIVE offers: 9438
- Repository ACTIVE parts: 3306
- Matched on production: 9415
- Not yet on production: 23 (23 parts)
- Admissible first links among those: 23 direct, 23 eBay, 0 Amazon
- Inadmissible (no production data): 0

## 4. Open NEEDS_EVIDENCE queue

- Candidates: 1029
- Unique parts: 784
- Parts without any production buy link: 381

| Blocking reason | Candidates |
| --- | --- |
| PRODUCT_IDENTITY_EVIDENCE | 1022 |
| SHIPPING_TO_NL | 460 |
| PRODUCT_IDENTITY_EVIDENCE_MISSING | 7 |

