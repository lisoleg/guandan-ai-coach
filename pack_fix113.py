"""pack_fix113.py - fix113 deliverable zip (九图反馈 + 防复发机制 + 三处触发面收窄)."""
import os
import zipfile

ROOT = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(os.path.dirname(ROOT), "掼蛋AI陪练_v1.5_fix113.zip")
PREFIX = "掼蛋AI陪练_v1.5_fix113/"
EXCLUDE_DIRS = {
    "_rep1", "_dbg", "_tmpcrop", "_tmpcrop107", "_tmpcrop111", "_tmpcrop112", "_tmpcrop113", "_backup_fix52", "_backup_fix70",
    "掼蛋AI陪练_v0.5_fix55", "shots", "shots61", "shots62", ".tmpshots",
    ".git", ".workbuddy", "__pycache__", "node_modules", "www", "build",
    ".gradle", "Pods", "public", ".idea", "DerivedData",
}
EXCLUDE_PREFIX = ("_rep1", "_dbg", "_tmp", "tmp-", "diag-", "_diag", "pack_fix", "ai-pre",
                  "tactics-pre", "tune-", "ab-", "keystore.properties")
EXCLUDE_EXT = (".pyc", ".log", ".jks", ".keystore", ".zip")

count = 0
with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED) as z:
    for dp, dirs, files in os.walk(ROOT):
        dirs[:] = [d for d in dirs if d not in EXCLUDE_DIRS]
        for fn in files:
            if fn.startswith(EXCLUDE_PREFIX) or fn.endswith(EXCLUDE_EXT):
                continue
            full = os.path.join(dp, fn)
            rel = os.path.relpath(full, ROOT).replace("\\", "/")
            z.write(full, PREFIX + rel)
            count += 1

print(f"packed {count} files -> {OUT}")

KEYS = [
    "index.html", "coach/brain.js", "coach/tactics.js", "coach/arrange.js", "coach/tips.js",
    "guandan-ai.js", "js/ads.js", "js/native-shell.js", "capacitor.config.json", "MOBILE.md",
    "package.json", "android/app/build.gradle", "ios/App/App.xcodeproj/project.pbxproj",
    "test/gate.mjs", "test/probe-v113.mjs", "test/cases/casebook.json", "掼蛋AI陪练技术实现报告.md",
]
with zipfile.ZipFile(OUT) as z:
    names = z.namelist()
    bad = [n for n in names if "node_modules" in n or "/build/" in n or "keystore.properties" in n
           or "_tmp" in n or "/tmp-" in n]
    assert not bad, f"bad files packed: {bad[:5]}"
    for key in KEYS:
        arc = PREFIX + key
        assert arc in names, f"missing: {key}"
        with open(os.path.join(ROOT, key), "rb") as f:
            assert f.read() == z.read(arc), f"content mismatch: {key}"
print("self-check OK")
