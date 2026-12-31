#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""fix115/116：零网络依赖的 Android SDK 直连构建。

不启动 Gradle、不访问任何仓库镜像，仅使用本机：
  - Android Studio 自带 JBR（运行 apksigner.bat）
  - Android SDK build-tools（aapt / zipalign / apksigner）
  - 已由 Gradle 正式构建产出的基线 APK（保留全部已合并的 AAR Manifest、
    resources.arsc、classes*.dex、JNI 与资源，避免资源 ID 漂移）
  - mobile/www 最新前端资源

对基线 APK 的二进制 AndroidManifest.xml 做定点改写（versionCode /
versionName / screenOrientation），替换 assets/public，再 zipalign 对齐、
apksigner v1+v2 签名并校验。适用于前端/Manifest 增量发版；若 Java 源码
或原生依赖有变化，仍需走 Gradle 正式构建刷新基线 APK。
"""
import argparse
import json
import os
import shutil
import struct
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SDK = Path(os.environ.get("ANDROID_HOME", "C:/Users/1/AppData/Local/Android/Sdk"))
BUILD_TOOLS = SDK / "build-tools" / "36.0.0"
JBR = Path(os.environ.get("JBR_HOME", "D:/Program Files/Android/Android Studio/jbr"))
BASE_APK = ROOT / "android/app/build/outputs/apk/debug/app-debug.apk"
WEB_DIR = ROOT / "mobile/www"
CAP_CONFIG = ROOT / "capacitor.config.json"
KEYSTORE = Path.home() / ".android/debug.keystore"

# android.content.pm.ActivityInfo.SCREEN_ORIENTATION_*
ORIENTATION = {
    "unspecified": 0, "landscape": 1, "portrait": 2, "user": 3,
    "behind": 4, "sensor": 5, "sensorLandscape": 6, "sensorPortrait": 7,
    "reverseLandscape": 8, "reversePortrait": 9, "fullSensor": 10,
    "nosensor": 11, "userLandscape": 12, "userPortrait": 13,
    "fullUser": 14, "locked": 15,
}

RES_STRING_POOL = 0x0001
RES_XML_RESOURCE_MAP = 0x0180
RES_XML_START_ELEMENT = 0x0102
ATTR_VERSION_CODE = 0x0101021B
ATTR_VERSION_NAME = 0x0101021C
ATTR_SCREEN_ORIENTATION = 0x0101001E
TYPE_INT_DEC = 0x10
TYPE_STRING = 0x03


def read_string_pool(data, off, size):
    """解析 AXML StringPool，返回 (strings, header_size, offsets, strings_start)。"""
    assert struct.unpack_from("<HHI", data, off)[0] == RES_STRING_POOL
    str_count, style_count, flags, strings_start, styles_start = struct.unpack_from("<IIIII", data, off + 8)
    utf8 = bool(flags & 0x100)
    offsets = list(struct.unpack_from("<%dI" % str_count, data, off + 28))
    strings = []
    for rel in offsets:
        p = off + strings_start + rel
        if utf8:
            # UTF-8: u16len(utf16), u16len(utf8), bytes, 0x00
            n = data[p + 1]
            # 处理多字节长度编码（本 Manifest 字符串均 < 128）
            if n & 0x80:
                n = ((n & 0x7F) << 8) | data[p + 2]
                body = p + 3
            else:
                body = p + 2
            strings.append(data[body:body + n].decode("utf-8", errors="replace"))
        else:
            n = struct.unpack_from("<H", data, p)[0]
            if n & 0x8000:
                n = ((n & 0x7FFF) << 16) | struct.unpack_from("<H", data, p + 2)[0]
                body = p + 4
            else:
                body = p + 2
            strings.append(data[body:body + n * 2].decode("utf-16-le", errors="replace"))
    return strings, off + strings_start, offsets, utf8


def rebuild_string_pool(raw, strings, utf8, old_pool_size, replace_idx, new_val):
    """重建 AXML StringPool 以支持变长 versionName（如 1.5.0 -> 1.6.10）。

    AXML 后续 chunk 只按 chunk size 顺序推进、不含绝对偏移，只引用 string index；
    因此重建首块 StringPool 并更新文件头 total size 即可，其余 chunk 原样拼接。
    """
    str_count, style_count, flags, strings_start, styles_start = struct.unpack_from("<IIIII", raw, 16)
    assert style_count == 0 and styles_start == 0, "带 style 的 AXML 不支持池重建"
    strings = list(strings)
    strings[replace_idx] = new_val
    offsets, blob = [], bytearray()
    for s in strings:
        offsets.append(len(blob))
        if utf8:
            b = s.encode("utf-8")
            assert len(s) < 128 and len(b) < 128, "字符串过长，需扩展长度编码"
            blob += bytes([len(s), len(b)]) + b + b"\x00"
        else:
            b = s.encode("utf-16-le")
            assert len(s) < 0x8000
            blob += struct.pack("<H", len(s)) + b + b"\x00\x00"
        while len(blob) % 4:
            blob += b"\x00"
    header_size = 28 + 4 * str_count
    pool_size = header_size + len(blob)
    pool = bytearray(struct.pack("<HHI", RES_STRING_POOL, 28, pool_size))
    pool += struct.pack("<IIIII", str_count, style_count, flags, header_size, 0)
    pool += struct.pack("<%dI" % str_count, *offsets)
    pool += blob
    out = bytearray(raw[:8]) + pool + bytearray(raw[8 + old_pool_size:])
    struct.pack_into("<I", out, 4, len(out))
    return bytes(out), pool_size


def patch_axml(raw, version_code, version_name, orientation):
    """定点改写二进制 AndroidManifest.xml，保留全部 AAR 合并结果。"""
    assert struct.unpack_from("<I", raw, 0)[0] == 0x00080003, "非 AXML 文件"
    total = struct.unpack_from("<I", raw, 4)[0]
    assert total == len(raw), "AXML 长度异常"

    pool_size = struct.unpack_from("<I", raw, 12)[0]
    strings, strings_start, offsets, utf8 = read_string_pool(raw, 8, pool_size)
    # 先按 resource map 精确定位 versionName 的字符串下标；若新名字更长则重建 StringPool
    name_idx, old_name = None, None
    off = 8 + pool_size
    while off < len(raw):
        typ, hdr_size, size = struct.unpack_from("<HHI", raw, off)
        if size < 8:
            break
        if typ == RES_XML_RESOURCE_MAP:
            cnt = (size - hdr_size) // 4
            res_map = list(struct.unpack_from("<%dI" % cnt, raw, off + hdr_size))
            break
        off += size
    off = 8 + pool_size
    while off < len(raw):
        typ, hdr_size, size = struct.unpack_from("<HHI", raw, off)
        if size < 8:
            break
        if typ == RES_XML_START_ELEMENT:
            line, comment, ns, name = struct.unpack_from("<IIII", raw, off + 8)
            el = strings[name] if name < len(strings) else ""
            if el == "manifest":
                attr_start, attr_size, attr_count = struct.unpack_from("<HHH", raw, off + 24)
                ap = off + hdr_size + attr_start
                for i in range(attr_count):
                    a_ns, a_name, a_raw = struct.unpack_from("<III", raw, ap)
                    val_off = ap + 12
                    val_size, res0, data_type, data = struct.unpack_from("<HBBI", raw, val_off)
                    if data_type == TYPE_STRING and a_name < len(res_map) and res_map[a_name] == ATTR_VERSION_NAME:
                        name_idx, old_name = data, strings[data]
                        break
                    ap += attr_size
        off += size
    if name_idx is not None and old_name != version_name and len(old_name) != len(version_name):
        raw, pool_size = rebuild_string_pool(raw, strings, utf8, pool_size, name_idx, version_name)
        strings, strings_start, offsets, utf8 = read_string_pool(raw, 8, pool_size)
        pre_rebuilt_name = old_name
    else:
        pre_rebuilt_name = None

    res_map = []
    off = 8 + pool_size
    changed = []
    out = bytearray(raw)
    strings_patched = set()

    while off < len(raw):
        typ, hdr_size, size = struct.unpack_from("<HHI", raw, off)
        if size < 8:
            break
        if typ == RES_XML_RESOURCE_MAP:
            cnt = (size - hdr_size) // 4
            res_map = list(struct.unpack_from("<%dI" % cnt, raw, off + hdr_size))
        elif typ == RES_XML_START_ELEMENT:
            line, comment, ns, name = struct.unpack_from("<IIII", raw, off + 8)
            attr_start, attr_size, attr_count = struct.unpack_from("<HHH", raw, off + 24)
            el = strings[name] if name < len(strings) else ""
            ap = off + hdr_size + attr_start
            for i in range(attr_count):
                a_ns, a_name, a_raw = struct.unpack_from("<III", raw, ap)
                val_off = ap + 12
                val_size, res0, data_type, data = struct.unpack_from("<HBBI", raw, val_off)
                attr_id = res_map[a_name] if a_name < len(res_map) else 0
                if attr_id == ATTR_VERSION_CODE and el == "manifest":
                    assert data_type == TYPE_INT_DEC
                    struct.pack_into("<I", out, val_off + 4, version_code)
                    changed.append(("versionCode", data, version_code))
                elif attr_id == ATTR_VERSION_NAME and el == "manifest":
                    assert data_type == TYPE_STRING
                    cur = strings[data]
                    assert cur == version_name or len(cur) == len(version_name), (cur, version_name)
                    old = pre_rebuilt_name or cur
                    if cur != version_name:
                        p = strings_start + offsets[data]
                        if utf8:
                            n = raw[p + 1]
                            body = p + (3 if n & 0x80 else 2)
                            out[body:body + len(version_name.encode("utf-8"))] = version_name.encode("utf-8")
                        else:
                            body = p + 2
                            out[body:body + len(version_name) * 2] = version_name.encode("utf-16-le")
                        strings_patched.add(data)
                    changed.append(("versionName", old, version_name))
                elif attr_id == ATTR_SCREEN_ORIENTATION:
                    assert data_type == TYPE_INT_DEC
                    struct.pack_into("<I", out, val_off + 4, orientation)
                    changed.append(("screenOrientation", data, orientation))
                ap += attr_size
        off += size

    need = {"versionCode", "versionName", "screenOrientation"}
    assert need.issubset({c[0] for c in changed}), "Manifest 缺少待改属性: %s" % (need - {c[0] for c in changed})
    return bytes(out), changed


def run(cmd, env=None, cwd=None):
    e = os.environ.copy()
    if env:
        e.update(env)
    p = subprocess.run(cmd, env=e, cwd=cwd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if p.returncode != 0:
        raise RuntimeError("命令失败 %s\n%s\n%s" % (" ".join(map(str, cmd)), p.stdout, p.stderr))
    return p.stdout.strip()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default=str(BASE_APK))
    ap.add_argument("--web", default=str(WEB_DIR))
    ap.add_argument("--out", default="D:/guandan_v03/掼蛋AI陪练_v%s_Android.apk" % json.loads((ROOT / "package.json").read_text(encoding="utf8"))["version"])
    ap.add_argument("--orientation", default="sensorLandscape", choices=list(ORIENTATION))
    args = ap.parse_args()

    pkg = json.loads((ROOT / "package.json").read_text(encoding="utf8"))
    gradle = (ROOT / "android/app/build.gradle").read_text(encoding="utf8")
    vc = int([l for l in gradle.splitlines() if "versionCode" in l][0].split()[-1])
    vn = [l for l in gradle.splitlines() if "versionName" in l][0].split('"')[1]
    assert vn == pkg["version"], "package.json 与 build.gradle 版本不一致"
    assert (ROOT / "android/app/src/main/AndroidManifest.xml").read_text(encoding="utf8").count(
        'android:screenOrientation="%s"' % args.orientation) == 1, "源码 Manifest 方向与参数不一致"

    base = Path(args.base)
    web = Path(args.web)
    out = Path(args.out)
    tools = BUILD_TOOLS
    assert base.is_file(), "缺基线 APK: %s" % base
    assert CAP_CONFIG.is_file(), "缺 Capacitor 配置: %s" % CAP_CONFIG
    assert (web / "index.html").is_file(), "缺前端资源: %s" % web
    assert (tools / "aapt.exe").is_file() and (tools / "zipalign.exe").is_file()
    assert (tools / "apksigner.bat").is_file() and JBR.is_dir()

    work = Path("D:/guandan_v03/.direct-build")
    work.mkdir(parents=True, exist_ok=True)
    raw_apk = work / "unsigned.apk"
    aligned = work / "aligned.apk"
    with zipfile.ZipFile(base) as zin:
        manifest = zin.read("AndroidManifest.xml")
        patched, changed = patch_axml(manifest, vc, vn, ORIENTATION[args.orientation])
        with zipfile.ZipFile(raw_apk, "w") as zout:
            for item in zin.infolist():
                n = item.filename
                if n == "AndroidManifest.xml" or n.startswith("assets/public/") or n == "assets/capacitor.config.json":
                    continue
                # 排除基线 APK 的旧 v1 签名块，避免与新签名冲突
                if n == "META-INF/MANIFEST.MF" or (n.startswith("META-INF/") and n.upper().endswith((".SF", ".RSA", ".DSA", ".EC"))):
                    continue
                data = zin.read(n)
                zi = zipfile.ZipInfo(n, date_time=item.date_time)
                zi.compress_type = item.compress_type
                zi.external_attr = item.external_attr
                zout.writestr(zi, data)
            zout.writestr("AndroidManifest.xml", patched)
            # fix122：Capacitor 配置随包同步（SystemBars 关闭内边距/隐藏系统栏，消除四周黑框）
            zi = zipfile.ZipInfo("assets/capacitor.config.json")
            zi.compress_type = zipfile.ZIP_DEFLATED
            zout.writestr(zi, CAP_CONFIG.read_bytes())
            for f in sorted(web.rglob("*")):
                if f.is_file():
                    rel = "assets/public/" + f.relative_to(web).as_posix()
                    zi = zipfile.ZipInfo(rel)
                    zi.compress_type = zipfile.ZIP_DEFLATED
                    zout.writestr(zi, f.read_bytes())

    run([str(tools / "zipalign.exe"), "-p", "-f", "4", str(raw_apk), str(aligned)])
    env = {"JAVA_HOME": str(JBR), "PATH": str(JBR / "bin") + os.pathsep + os.environ.get("PATH", "")}
    run([str(tools / "apksigner.bat"), "sign", "--ks", str(KEYSTORE),
         "--ks-pass", "pass:android", "--key-pass", "pass:android",
         "--v1-signing-enabled", "true", "--v2-signing-enabled", "true",
         "--out", str(out), str(aligned)], env=env)
    verify = run([str(tools / "apksigner.bat"), "verify", "--min-sdk-version", "22", "--verbose", str(out)], env=env)
    assert "Verified using v1 scheme (JAR signing): true" in verify, verify
    assert "Verified using v2 scheme (APK Signature Scheme v2): true" in verify, verify
    # aapt 对中文路径不稳定，复制到 ASCII 临时路径校验
    ascii_apk = work / "verify.apk"
    shutil.copyfile(out, ascii_apk)
    badging = run([str(tools / "aapt.exe"), "dump", "badging", str(ascii_apk)])
    assert "versionCode='%d'" % vc in badging and "versionName='%s'" % vn in badging, badging
    xmltree = run([str(tools / "aapt.exe"), "dump", "xmltree", str(ascii_apk), "AndroidManifest.xml"])
    assert "android:screenOrientation(0x0101001e)=(type 0x10)0x%x" % ORIENTATION[args.orientation] in xmltree
    print("SDK 直连构建成功（零网络 / 零 Gradle）")
    print("  Manifest 改写:", ", ".join("%s %s→%s" % c for c in changed))
    print("  输出:", out, "%.2f MB" % (out.stat().st_size / 1048576))
    print("  校验:", [l for l in badging.splitlines() if l.startswith("package:") or l.startswith("sdkVersion")][0])
    print("  签名:", "v1 + v2 通过")


if __name__ == "__main__":
    main()
