#!/usr/bin/env bash
# Copyright 2026 The GamePanel Cloud Authors.
# Verifies that all CJK UI strings across built-in game YAML manifests have matching English entries
# in BOTH co-located pkg/models/core/app/locales/en/<app>.yaml AND web/app/lib/i18n/en*.ts.

set -o errexit
set -o nounset
set -o pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
cd "${ROOT_DIR}"

python3 - << 'PY'
import glob, json, os, re, sys, yaml

keys = set()
for path in sorted(glob.glob("web/app/lib/i18n/en*.ts")):
    with open(path, encoding="utf-8") as fh:
        text = fh.read()
    for m in re.finditer(r'^\s*"((?:[^"\\]|\\.)*)"\s*:', text, re.M):
        try:
            keys.add(json.loads('"' + m.group(1) + '"'))
        except Exception:
            keys.add(m.group(1))

cjk = re.compile(r"[\u4e00-\u9fff]")
missing_web = []
missing_yaml = []
total = 0

for yp in sorted(glob.glob("pkg/models/core/app/manifests/*.yaml")):
    with open(yp, encoding="utf-8") as fh:
        doc = yaml.safe_load(fh)
    app = doc["metadata"]["name"]
    loc_path = f"pkg/models/core/app/locales/en/{app}.yaml"
    ov = {}
    if os.path.isfile(loc_path):
        with open(loc_path, encoding="utf-8") as lfh:
            ov = yaml.safe_load(lfh) or {}
    else:
        missing_yaml.append((app, "file", f"missing {loc_path}"))

    def check(loc, val, ov_val):
        global total
        if isinstance(val, str) and cjk.search(val):
            total += 1
            if val not in keys:
                missing_web.append((app, loc, val))
            if not isinstance(ov_val, str) or not ov_val.strip() or cjk.search(ov_val):
                missing_yaml.append((app, loc, val))

    for k in ("displayName", "tagline", "summary"):
        check(k, doc.get(k), ov.get(k))
    ab = doc.get("addonBinding") or {}
    check("addonBinding.label", ab.get("label"), ov.get("addonLabel"))
    add_ov = ov.get("additionalAddonLabels") or {}
    for sub in ab.get("additional") or []:
        repo = sub.get("repository", "")
        check(f"addonBinding.additional.{repo}.label", sub.get("label"), add_ov.get(repo))
    fields_ov = ov.get("fields") or {}
    for f in doc.get("configSchema") or []:
        fname = f.get("name", "")
        fov = fields_ov.get(fname) or {}
        for k in ("label", "group", "help"):
            check(f"configSchema.{fname}.{k}", f.get(k), fov.get(k))
        opts_ov = fov.get("options") or {}
        for opt in f.get("options") or []:
            check(f"configSchema.{fname}.option.{opt.get('value')}", opt.get("label"), opts_ov.get(str(opt.get("value", ""))))
    presets_ov = ov.get("presets") or {}
    for pr in doc.get("configPresets") or []:
        pid = pr.get("id", "")
        pov = presets_ov.get(pid) or {}
        for k in ("name", "description"):
            check(f"preset.{pid}.{k}", pr.get(k), pov.get(k))
    actions_ov = ov.get("consoleActions") or {}
    for act in doc.get("consoleActions") or []:
        aid = act.get("id", "")
        aov = actions_ov.get(aid) or {}
        for k in ("title", "group"):
            check(f"action.{aid}.{k}", act.get(k), aov.get(k))
        params_ov = aov.get("params") or {}
        for p in act.get("params") or []:
            pname = p.get("name", "")
            ppov = params_ov.get(pname) or {}
            check(f"action.{aid}.param.{pname}", p.get("label"), ppov.get("label"))
    metrics_ov = ov.get("metrics") or {}
    for met in doc.get("metrics") or []:
        mid = met.get("id", "")
        mov = metrics_ov.get(mid) or {}
        for k in ("label", "unit"):
            check(f"metric.{mid}.{k}", met.get(k), mov.get(k))

if missing_yaml or missing_web:
    if missing_yaml:
        print(f"[verify-i18n] {len(missing_yaml)} built-in manifest strings missing in pkg/models/core/app/locales/en/*.yaml:", file=sys.stderr)
        for app, loc, val in missing_yaml[:30]:
            print(f"  {app} ({loc}): {val}", file=sys.stderr)
    if missing_web:
        print(f"[verify-i18n] {len(missing_web)} built-in manifest strings missing in web/app/lib/i18n/en*.ts:", file=sys.stderr)
        for app, loc, val in missing_web[:30]:
            print(f"  {app} ({loc}): {val}", file=sys.stderr)
    sys.exit(1)

print(f"[verify-i18n] OK ({total}/{total} built-in game manifest UI strings verified in both locales/en/*.yaml and web/app/lib/i18n/en*.ts).")
PY
