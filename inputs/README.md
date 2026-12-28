# Inputs that finish the twin

Drop the files here and run the matching command from the project root. Nothing is applied until you run it.

| What | File to create here | Command |
|---|---|---|
| Official tolerances (RDSO/T-5920, IRS T-31) | copy `tolerances_template.csv` to `tolerances.csv`, fill `tol_upper_mm`, `tol_lower_mm` (signed, e.g. `-0.5`) and `source` (document, revision, item). Leave a row blank to keep it as it is. | `python -m backend.scripts.apply_tolerances inputs/tolerances.csv --dry-run`, then without `--dry-run` |
| Measurements of real MK-V clips | copy `clip_measurements_template.csv` to `clip_measurements.csv`, fill `measured_mm` (caliper / CMM / scan) and `instrument` | `python -m backend.scripts.compare_clip_measurements inputs/clip_measurements.csv` (add `--ar-report <report.csv>` to compare with the app's measurements of the same clip) |
| Tablet test | export the session report (CSV / PDF) from the report viewer and save it here, plus screenshots | the CSV goes to `--ar-report` above |
| Engineering sign-off | — (the approving engineer runs it) | `python -m backend.scripts.release_twin --engineer "Name" --role "Role" --date YYYY-MM-DD --note "Reviewed CAD_VALIDATION.md"` |

Also put the T-5920 / T-31 drawings themselves (PDF or photos) here, so the tolerance sources can be checked.
Rules applied by the scripts: the nominal values always come from RDSO/T-5919 (a different nominal in the CSV is
rejected); a tolerance must name its source document; release is refused unless every drawing check passes.
