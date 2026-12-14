"""打包 fix98 交付包：当前项目源码 + 全部测试 + 对局存档模块(guandan-archive.js)/probe-archive + 牌例账本 + gate + 技术实现报告。
排除临时诊断脚本、备份、旧版本子目录、截图、历史打包脚本与临时目录。"""
import os, zipfile

ROOT = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(os.path.dirname(ROOT), "掼蛋AI陪练_v0.7_fix98.zip")
EXCLUDE_DIRS = {"掼蛋AI陪练_v0.5_fix55", "_backup_fix52", "_backup_fix70", "shots", "shots61", "shots62", "__pycache__", ".git", ".tmpshots", ".workbuddy"}
EXCLUDE_PREFIX = ("_backup", "diag-", "_diag-", "_dbg", "_find-long", "_verify_", "f63-", "f64-", "f65-", "f66-", "f67-", "crop-img", "fix63-all-text")

count = 0
with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
    for dp, dns, fns in os.walk(ROOT):
        dns[:] = [d for d in dns if d not in EXCLUDE_DIRS]
        for fn in fns:
            if fn.startswith(EXCLUDE_PREFIX) or fn.endswith((".pyc", ".png", ".jpg", ".log")):
                continue
            if fn.startswith("pack_fix"):
                continue
            full = os.path.join(dp, fn)
            rel = os.path.relpath(full, ROOT)
            z.write(full, os.path.join("掼蛋AI陪练_v0.7_fix98", rel))
            count += 1
print(f"packed {count} files -> {OUT}")

# fix98：每局自动存档 + 回放页"当时建议 vs 最新引擎同局面重算"对比 + 两家残局回调抽成共享工厂
