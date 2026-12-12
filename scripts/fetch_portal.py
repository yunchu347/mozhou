# -*- coding: utf-8 -*-
import glob
import html
import json
import os
import re
import shutil
import sqlite3
import ssl
import tempfile
import urllib.request

HOST = "i.ahmu.edu.cn"
URL = "http://i.ahmu.edu.cn/web/guest/1"


def cookies() -> str:
    profiles = []
    for p in glob.glob(os.path.join(os.environ["APPDATA"], "Mozilla", "Firefox", "Profiles", "*")):
        cp = os.path.join(p, "cookies.sqlite")
        if os.path.exists(cp):
            profiles.append((os.path.getmtime(cp), p))
    profiles.sort(reverse=True)
    for _, p in profiles:
        tmp = os.path.join(tempfile.gettempdir(), f"mozhou_portal_{os.getpid()}.sqlite")
        shutil.copy2(os.path.join(p, "cookies.sqlite"), tmp)
        try:
            con = sqlite3.connect(tmp)
            rows = con.execute(
                "SELECT host,name,value FROM moz_cookies WHERE host LIKE '%ahmu.edu.cn%'"
            ).fetchall()
            con.close()
        finally:
            try:
                os.remove(tmp)
            except OSError:
                pass
        picked = [(n, v) for h, n, v in rows if h.endswith("ahmu.edu.cn")]
        if picked:
            return "; ".join(f"{n}={v}" for n, v in picked)
    return ""


def get(url: str, ck: str) -> tuple[int, str, str]:
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140 Safari/537.36",
            "Accept": "text/html,application/xhtml+xml",
            "Cookie": ck,
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=30, context=ctx) as r:
            return r.status, r.geturl(), r.read().decode("utf-8", "replace")
    except Exception as e:  # noqa: BLE001
        return 0, url, str(e)


def main() -> None:
    ck = cookies()
    status, final, text = get(URL, ck)
    print("status", status, "final", final, "len", len(text))
    anchors = re.findall(r'<a\b([^>]*)>(.*?)</a>', text, re.S | re.I)
    out = []
    for attrs, inner in anchors:
        href_m = re.search(r'href=["\']([^"\']+)', attrs, re.I)
        title_m = re.search(r'title=["\']([^"\']+)', attrs, re.I)
        if not href_m:
            continue
        label = html.unescape(title_m.group(1) if title_m else re.sub(r"<[^>]+>", "", inner)).strip()
        href = html.unescape(href_m.group(1)).strip()
        if not label or not href or href.startswith("javascript:"):
            continue
        if any(k in label for k in ("办事大厅", "智慧财务", "教务系统", "党员", "智慧学工", "研究生", "大仪", "教学管理", "图书馆", "智慧后勤", "实验室", "一卡通", "教学质量", "虚拟仿真", "公寓", "外事", "收录引用", "智慧党建", "空间预约", "第二课堂", "模拟广场")):
            out.append({"title": label, "url": href})
    # dedupe
    seen, services = set(), []
    for item in out:
        key = item["title"] + item["url"]
        if key not in seen:
            seen.add(key)
            services.append(item)
    print(json.dumps({"count": len(services), "entries": services}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
