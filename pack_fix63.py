"""打包 fix63 交付包：当前项目源码 + 全部测试 + probe-v63。
排除临时诊断脚本、备份、旧版本子目录、截图。"""
import os, zipfile

ROOT = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(os.path.dirname(ROOT), "掼蛋AI陪练_v0.7_fix63.zip")
EXCLUDE_DIRS = {"掼蛋AI陪练_v0.5_fix55", "_backup_fix52", "shots", "__pycache__", ".git"}
EXCLUDE_PREFIX = ("diag-", "f63-", "crop-img", "fix63-all-text")

count = 0
with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
    for dp, dns, fns in os.walk(ROOT):
        dns[:] = [d for d in dns if d not in EXCLUDE_DIRS]
        for fn in fns:
            if fn.startswith(EXCLUDE_PREFIX) or fn.endswith((".pyc", ".png", ".jpg")):
                continue
            if fn == "pack_fix63.py":
                continue
            full = os.path.join(dp, fn)
            rel = os.path.relpath(full, ROOT)
            z.write(full, os.path.join("掼蛋AI陪练_v0.7_fix63", rel))
            count += 1
print(f"packed {count} files -> {OUT}")
