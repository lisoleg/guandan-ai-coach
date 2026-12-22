"""pack_fix108.py —— fix108 交付包打包（源码 + 测试 + 账本 + 报告），排除临时诊断脚本。"""
import os
import zipfile

ROOT = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(os.path.dirname(ROOT), "掼蛋AI陪练_v1.0_fix108.zip")
PREFIX = "掼蛋AI陪练_v1.0_fix108/"
EXCLUDE_DIRS = {"_rep1", "_dbg", "_tmpcrop", "_tmpcrop107", "_backup_fix52", "_backup_fix70",
                "掼蛋AI陪练_v0.5_fix55", "shots", "shots61", "shots62", ".tmpshots",
                ".git", ".workbuddy", "__pycache__", "node_modules"}
EXCLUDE_PREFIX = ("_rep1", "_dbg", "_tmp", "diag-", "_diag", "pack_fix")
EXCLUDE_EXT = (".pyc", ".log")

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

# 自校验：关键文件逐字节一致，且不含临时诊断脚本
with zipfile.ZipFile(OUT) as z:
    names = z.namelist()
    bad = [n for n in names if any(x in n for x in ("_tmp105", "_tmp106", "_tmp107", "_tmpcrop", "diag-fix108", "diag-fix104"))]
    assert not bad, f"临时脚本混入: {bad[:5]}"
    for key in (
        "guandan-game.js", "guandan-partner.js", "coach/brain.js", "coach/explain.js",
        "coach/arrange.js", "coach/lookahead.js", "coach/tactics.js", "index.html", "guandan-archive.js",
        "test/probe-v107.mjs", "test/probe-v108.mjs", "test/test-certificate.mjs",
        "test/cases/casebook.json", "test/gate.mjs", "掼蛋AI陪练技术实现报告.md",
    ):
        arc = PREFIX + key
        assert arc in names, f"缺文件: {key}"
        assert open(os.path.join(ROOT, key), "rb").read() == z.read(arc), f"内容不一致: {key}"
print("self-check OK")
