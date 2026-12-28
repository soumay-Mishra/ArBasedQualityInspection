"""
Intake of the external inputs that finish the twin (plan.md Phase 13): official tolerances, physical clip
measurements and the engineering sign-off. Used by backend/scripts/{apply_tolerances,compare_clip_measurements,
release_twin}.py and by t5919_features.build_features (tolerance overrides survive a CAD rebuild).

Nothing here invents data: every value comes from a file the user supplies, and each change is recorded with
its source.
"""
from __future__ import annotations

import csv
import hashlib
import json
import statistics
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Dict, List

OVERRIDES_PATH = Path(__file__).resolve().parent / "t5919_tolerances.json"


class IntakeError(ValueError):
    pass


def _num(row: Dict[str, str], key: str, line: int) -> float:
    try:
        return float(str(row[key]).strip().replace(",", "."))
    except (KeyError, ValueError) as exc:
        raise IntakeError(f"line {line}: '{key}' must be a number (got {row.get(key)!r})") from exc


# ------------------------------------------------------------------ tolerances

def read_tolerances_csv(path: Path, features: Dict[str, Any]) -> Dict[str, Dict[str, Any]]:
    """CSV columns: feature_id, tol_upper_mm, tol_lower_mm, source[, nominal_mm][, note].
    tol_lower_mm is signed (e.g. -0.5). The nominal, if given, must equal the drawing nominal (T-5919 governs)."""
    known = {f["id"]: f for f in features["features"]}
    out: Dict[str, Dict[str, Any]] = {}
    with open(path, newline="", encoding="utf-8-sig") as fh:
        for i, row in enumerate(csv.DictReader(fh), start=2):
            if not any((v or "").strip() for v in row.values()):
                continue
            fid = (row.get("feature_id") or "").strip()
            if fid.startswith("#"):
                continue
            if fid not in known:
                raise IntakeError(f"line {i}: unknown feature_id {fid!r} (known: {', '.join(known)})")
            if not (row.get("tol_upper_mm") or "").strip() and not (row.get("tol_lower_mm") or "").strip():
                continue                       # left blank in the template: feature stays as it is
            up, lo = _num(row, "tol_upper_mm", i), _num(row, "tol_lower_mm", i)
            if up < lo:
                raise IntakeError(f"line {i}: tol_upper_mm {up} is below tol_lower_mm {lo}")
            if not (lo <= 0 <= up):
                raise IntakeError(f"line {i}: the tolerance zone [{lo}, {up}] must contain the nominal (0)")
            src = (row.get("source") or "").strip()
            if not src or src.upper() == "PROVISIONAL":
                raise IntakeError(f"line {i}: 'source' must name the document (e.g. 'RDSO/T-5920 rev 2, item 4')")
            nom = (row.get("nominal_mm") or "").strip()
            if nom and abs(float(nom.replace(",", ".")) - known[fid]["nominal_mm"]) > 1e-6:
                raise IntakeError(f"line {i}: nominal {nom} differs from the T-5919 nominal {known[fid]['nominal_mm']} for {fid}")
            if fid in out:
                raise IntakeError(f"line {i}: {fid} listed twice")
            out[fid] = {"tol_upper_mm": up, "tol_lower_mm": lo, "tol_source": src,
                        "note": (row.get("note") or "").strip()}
    if not out:
        raise IntakeError("no tolerance rows found")
    return out


def load_overrides(path: Path = OVERRIDES_PATH) -> Dict[str, Dict[str, Any]]:
    if not path.exists():
        return {}
    return json.loads(path.read_text(encoding="utf-8")).get("features", {})


def apply_overrides(features: Dict[str, Any], overrides: Dict[str, Dict[str, Any]]) -> List[str]:
    """Apply tolerance overrides to a features document in place; returns the feature ids changed."""
    changed = []
    for f in features["features"]:
        o = overrides.get(f["id"])
        if not o:
            continue
        f["tol_upper_mm"], f["tol_lower_mm"], f["tol_source"] = o["tol_upper_mm"], o["tol_lower_mm"], o["tol_source"]
        changed.append(f["id"])
    if changed:
        left = [f["id"] for f in features["features"] if f["tol_source"] == "PROVISIONAL"]
        features["tolerance_policy"] = ("T-5919 tolerances where printed; official values applied from "
                                        f"{OVERRIDES_PATH.name}" + (f"; still PROVISIONAL: {', '.join(left)}" if left else "; none provisional"))
    return changed


def save_overrides(overrides: Dict[str, Dict[str, Any]], source_file: Path, path: Path = OVERRIDES_PATH) -> None:
    existing = load_overrides(path)
    existing.update(overrides)
    path.write_text(json.dumps({
        "applied_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "source_file": source_file.name,
        "source_sha256": hashlib.sha256(source_file.read_bytes()).hexdigest(),
        "features": existing,
    }, indent=2), encoding="utf-8")


# ------------------------------------------------------------------ physical clip measurements

def read_measurements_csv(path: Path, features: Dict[str, Any]) -> List[Dict[str, Any]]:
    """CSV columns: clip_id, feature_id, measured_mm[, instrument][, operator][, date][, note]."""
    known = {f["id"] for f in features["features"]}
    rows = []
    with open(path, newline="", encoding="utf-8-sig") as fh:
        for i, row in enumerate(csv.DictReader(fh), start=2):
            if not any((v or "").strip() for v in row.values()):
                continue
            fid = (row.get("feature_id") or "").strip()
            clip = (row.get("clip_id") or "").strip()
            if clip.startswith("#") or not (row.get("measured_mm") or "").strip():
                continue                       # comment or not yet measured
            if fid not in known:
                raise IntakeError(f"line {i}: unknown feature_id {fid!r}")
            if not clip:
                raise IntakeError(f"line {i}: clip_id is empty")
            rows.append({"clip_id": clip, "feature_id": fid, "measured_mm": _num(row, "measured_mm", i),
                         "instrument": (row.get("instrument") or "").strip(), "operator": (row.get("operator") or "").strip()})
    if not rows:
        raise IntakeError("no measured rows found (fill the measured_mm column)")
    return rows


def read_ar_report_csvs(paths: List[Path]) -> Dict[str, List[float]]:
    """Feature measurements from the app's exported session reports (report.csv): feature_id -> actual_mm list."""
    out: Dict[str, List[float]] = {}
    for p in paths:
        with open(p, newline="", encoding="utf-8-sig") as fh:
            for row in csv.DictReader(fh):
                fid = (row.get("Part reference") or row.get("part_reference") or row.get("Part ref") or "").strip()
                val = (row.get("Actual (mm)") or row.get("actual_mm") or "").strip()
                if fid and val:
                    try:
                        out.setdefault(fid, []).append(float(val))
                    except ValueError:
                        pass
    return out


def compare(rows: List[Dict[str, Any]], features: Dict[str, Any], validation: Dict[str, Any],
            ar: Dict[str, List[float]] | None = None) -> Dict[str, Any]:
    """Per feature: drawing nominal/tolerance, physical mean/std over clips, conformance of each clip, and
    (if exported AR reports are given) the AR-vs-physical bias."""
    feats = {f["id"]: f for f in features["features"]}
    by: Dict[str, List[Dict[str, Any]]] = {}
    for r in rows:
        by.setdefault(r["feature_id"], []).append(r)
    result = []
    for fid, rs in sorted(by.items()):
        f = feats[fid]
        vals = [r["measured_mm"] for r in rs]
        lo, hi = f["nominal_mm"] + f["tol_lower_mm"], f["nominal_mm"] + f["tol_upper_mm"]
        mean = statistics.fmean(vals)
        entry = {
            "feature_id": fid, "name": f["name"], "nominal_mm": f["nominal_mm"],
            "tol": [f["tol_lower_mm"], f["tol_upper_mm"]], "tol_source": f["tol_source"],
            "n": len(vals), "mean_mm": round(mean, 3), "std_mm": round(statistics.stdev(vals), 3) if len(vals) > 1 else None,
            "mean_dev_mm": round(mean - f["nominal_mm"], 3),
            "per_clip": [{"clip_id": r["clip_id"], "measured_mm": r["measured_mm"],
                          "in_tolerance": lo <= r["measured_mm"] <= hi} for r in rs],
        }
        if ar and ar.get(fid):
            a = statistics.fmean(ar[fid])
            entry["ar_mean_mm"] = round(a, 3)
            entry["ar_minus_physical_mm"] = round(a - mean, 3)
        result.append(entry)
    return {"generated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "twin_drawing_checks_all_pass": bool(validation.get("all_pass")),
            "clips": sorted({r["clip_id"] for r in rows}), "features": result}


def comparison_markdown(rep: Dict[str, Any]) -> str:
    lines = ["# Physical validation: real MK-V clips vs drawing RDSO/T-5919 and the twin", "",
             f"Generated {rep['generated']} · clips: {', '.join(rep['clips'])} · twin drawing checks all pass: "
             f"{rep['twin_drawing_checks_all_pass']}", "",
             "| Feature | Nominal (tol, source) | n | Mean | Std | Mean dev | Clips in tolerance | AR mean | AR − physical |",
             "|---|---|---|---|---|---|---|---|---|"]
    for e in rep["features"]:
        ok = sum(p["in_tolerance"] for p in e["per_clip"])
        lines.append(f"| {e['feature_id']} {e['name']} | {e['nominal_mm']} ({e['tol'][1]:+}/{e['tol'][0]:+}, {e['tol_source']}) | "
                     f"{e['n']} | {e['mean_mm']} | {e['std_mm'] if e['std_mm'] is not None else '–'} | {e['mean_dev_mm']:+} | "
                     f"{ok}/{e['n']} | {e.get('ar_mean_mm', '–')} | {e.get('ar_minus_physical_mm', '–')} |")
    lines += ["", "A clip outside tolerance is a finding on that clip, not on the twin. A systematic deviation of every clip",
              "in the same direction on an undimensioned curve means the twin's traced shape should be adjusted to the",
              "measured clips (see CAD_VALIDATION.md §3)."]
    return "\n".join(lines) + "\n"


# ------------------------------------------------------------------ engineering sign-off

def release(manifest_path: Path, validation: Dict[str, Any], engineer: str, role: str, when: str, note: str) -> Dict[str, Any]:
    if not engineer.strip() or not role.strip():
        raise IntakeError("engineer name and role are required")
    if not validation.get("all_pass"):
        raise IntakeError("the twin's drawing checks do not all pass: rebuild and fix before release")
    date.fromisoformat(when)                   # raises on a malformed date
    m = json.loads(manifest_path.read_text(encoding="utf-8"))
    m["status"] = "RELEASED"
    m.setdefault("signoff", []).append({"engineer": engineer.strip(), "role": role.strip(), "date": when,
                                        "note": note.strip(), "recorded_at": datetime.now(timezone.utc).isoformat(timespec="seconds")})
    manifest_path.write_text(json.dumps(m, indent=2), encoding="utf-8")
    return m
