"""pack_fix132.py - fix153 deliverable zip (结果真值采样搜索PIMC原型与判决)."""
import os
import zipfile

ROOT = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(os.path.dirname(ROOT), "掼蛋AI陪练_v1.6.28_fix153.zip")
PREFIX = "掼蛋AI陪练_v1.6.28_fix153/"
EXCLUDE_DIRS = {
    "_rep1", "_dbg", "_tmpcrop", "_tmpcrop107", "_tmpcrop111", "_tmpcrop112", "_tmpcrop113", "_tmpcrop114", "_tmpcrop116",
    "_backup_fix52", "_backup_fix70", "掼蛋AI陪练_v0.5_fix55", "shots", "shots61", "shots62", ".tmpshots",
    ".git", ".workbuddy", "__pycache__", "node_modules", "www", "build",
    ".gradle", "Pods", "public", ".idea", "DerivedData",
}
EXCLUDE_PREFIX = ("_rep1", "_dbg", "_tmp", "tmp-", "diag-", "_diag", "pack_fix", "_cov", "ai-pre",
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
    "index.html", "coach/brain.js", "coach/tactics.js", "coach/arrange.js", "coach/explain.js",
    "coach/lookahead.js", "coach/value.js", "coach/pimc.js", "coach/forecast.js", "coach/tips.js", "guandan-ai.js", "guandan-teach.js", "guandan-archive.js",
    "js/ads.js", "js/native-shell.js", "js/legacy-compat.js", "js/hand-layout.js", "capacitor.config.json",
    "MOBILE.md", "build_apk_direct.py", "package.json", "android/app/build.gradle",
    "android/app/src/main/AndroidManifest.xml", "android/app/src/main/assets/capacitor.config.json", "ios/App/App.xcodeproj/project.pbxproj",
    "test/gate.mjs", "test/probe-v116.mjs", "test/probe-v117.mjs", "test/probe-v118.mjs", "test/probe-v119.mjs", "test/probe-v120.mjs", "test/probe-v121.mjs", "test/probe-v122.mjs", "test/probe-v123.mjs", "test/probe-v124.mjs", "test/probe-v125.mjs", "test/probe-v126.mjs", "test/probe-v127.mjs", "test/probe-v128.mjs", "test/probe-v129.mjs", "test/probe-v130.mjs", "test/probe-v131.mjs", "test/probe-v132.mjs", "test/probe-v133.mjs", "test/probe-v134.mjs", "test/probe-v135.mjs", "test/probe-v136.mjs", "test/probe-v137.mjs", "test/probe-v138.mjs", "test/probe-v139.mjs", "test/probe-v140.mjs", "test/probe-v141.mjs", "test/probe-v142.mjs", "test/probe-v143.mjs", "test/probe-v147.mjs", "test/probe-v148.mjs", "test/probe-v149.mjs", "test/probe-v150.mjs", "test/probe-v151.mjs", "test/probe-value.mjs", "test/probe-v152.mjs", "test/probe-v153.mjs", "test/value-fit.mjs", "test/baselines/value-fit.json", "test/arena.mjs", "test/feed-breakdown.mjs", "test/audit-teach.mjs", "test/probe-round.mjs", "ai-value-cand.js", "ai-search-cand.js", "ai-pure-value-cand.js", "ai-pimc-cand.js",
    "test/test-mobile.mjs", "test/cases/casebook.json", "掼蛋AI陪练技术实现报告.md",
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
    ver = z.read(PREFIX + "package.json").decode("utf8")
    assert '"version": "1.6.28' in ver, "version mismatch"
print("self-check OK")
