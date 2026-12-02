# GEO-SEO toolkit — lokale installatie

Bron: <https://github.com/zubair-trabzada/geo-seo-claude> @ `989cae0` (2026-10-05)
Geïnstalleerd: 2026-12-02 in deze workspace, onder `.agents/skills/` in plaats van de
upstream-locatie `~/.claude/` (die hoort bij Claude Code en wordt hier niet geladen).

## Layout

| Onderdeel | Pad (vanuit repo-root) |
|-----------|------------------------|
| Orkestrator-skill | `.agents/skills/geo/SKILL.md` |
| 15 sub-skills | `.agents/skills/geo-*/SKILL.md` |
| 5 subagent-definities | `.agents/skills/geo/agents/geo-*.md` |
| Python-scripts | `.agents/skills/geo/scripts/` |
| Schema-templates (JSON-LD) | `.agents/skills/geo/schema/` |
| PDF-rapport-templates | `.agents/skills/geo/templates/` |
| Python-omgeving | `.agents/skills/geo/.venv/` (buiten Git via `.gitignore`) |

Alle padverwijzingen in de `.md`-bestanden zijn herschreven van `~/.claude/skills/geo/…`
naar `.agents/skills/geo/…`, en `python3 …` naar de venv-interpreter.

## Gebruiken

De upstream-documentatie gebruikt slash-commando's (`/geo audit <url>`). Hier werkt het via
de skill-bestanden: de orkestrator `.agents/skills/geo/SKILL.md` routeert naar de juiste
sub-skill, en de subagents draaien als parallelle taken met de definities uit
`.agents/skills/geo/agents/`.

Scripts altijd vanuit de repo-root en met de venv-interpreter (ze printen JSON op stdout):

```bash
PY=.agents/skills/geo/.venv/bin/python3

$PY .agents/skills/geo/scripts/fetch_page.py https://example.com
$PY .agents/skills/geo/scripts/citability_scorer.py https://example.com/blog/post
$PY .agents/skills/geo/scripts/llmstxt_generator.py https://example.com
$PY .agents/skills/geo/scripts/brand_scanner.py "STIHL"
$PY .agents/skills/geo/scripts/crm_dashboard.py          # rich-CLI over ~/.geo-prospects
$PY .agents/skills/geo/scripts/webapp/app.py             # CRM web-UI op :5050
```

Beschikbare analyses: audit, page, citability, crawlers, llmstxt, brands, platforms,
schema, technical, content, report, report-pdf, quick, prospect, proposal, compare, update.

## Opnieuw opbouwen na een workspace-restore

De venv (240 MB) wordt niet meegearchiveerd. Vanuit de repo-root:

```bash
python3 -m venv .agents/skills/geo/.venv
.agents/skills/geo/.venv/bin/python3 -m pip install -q -r .agents/skills/geo/requirements.txt
```

## Updaten

De upstream-installer (`install.sh`) niet gebruiken: die schrijft naar `~/.claude/`.
In plaats daarvan opnieuw clonen en kopiëren, daarna dezelfde pad-patch toepassen:

```bash
git clone --depth 1 https://github.com/zubair-trabzada/geo-seo-claude.git /tmp/geo-seo-claude
SRC=/tmp/geo-seo-claude G=.agents/skills/geo
cp -r "$SRC"/geo/* "$G"/ && cp -r "$SRC"/scripts/* "$G"/scripts/ \
  && cp -r "$SRC"/schema/* "$G"/schema/ && cp -r "$SRC"/templates/* "$G"/templates/ \
  && cp "$SRC"/agents/*.md "$G"/agents/ && cp "$SRC"/requirements.txt "$G"/
for d in "$SRC"/skills/*/; do n=$(basename "$d"); mkdir -p ".agents/skills/$n"; cp -r "$d"* ".agents/skills/$n/"; done
```

Daarna de paden opnieuw herschrijven (`~/.claude/skills/geo/` → `.agents/skills/geo/`,
`~/.claude/skills/geo-` → `.agents/skills/geo-`, `python3 -m ` / `python3 -c ` → venv-python)
en `.agents/skills/geo-update/SKILL.md` weer voorzien van de lokale installatie-notitie.

## Bekende beperkingen

- `scripts/generate_pdf_report.py` ontbreekt in de upstream-repo op commit `989cae0`;
  `reportlab` en `pandoc` zijn ook niet meegeleverd. `/geo report-pdf` is daardoor niet
  volledig bruikbaar — de markdown-rapportage (`geo-report`) wel.
- De scripts en skills gebruiken Playwright nergens in de code (de README noemt het voor
  screenshots). `playwright install chromium` is uitgevoerd, maar de browser start niet in
  deze container: geen root, dus `playwright install-deps` kan de systeembibliotheken niet
  installeren. Voor de analyses is dat niet nodig.
- CRM-/prospectdata staat buiten de repo in `$HOME/.geo-prospects/`
  (`/workspace/homes/<user>/.geo-prospects/`), niet in deze map.
