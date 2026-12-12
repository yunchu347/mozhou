# -*- coding: utf-8 -*-
"""Read the live ehall service catalog from the user's Firefox session.

Read-only helper used while bootstrapping the Mozhou catalog. It never prints
cookie values and never writes credentials.
"""
from __future__ import annotations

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

REALM = "ahmu.edu.cn"
EHALL = "https://ehall.ahmu.edu.cn"
PORTAL = "https://i.ahmu.edu.cn"


def cookie_header_for(hosts: tuple[str, ...]) -> str:
    profiles = []
    for profile in glob.glob(os.path.join(os.environ["APPDATA"], "Mozilla", "Firefox", "Profiles", "*")):
        cookies = os.path.join(profile, "cookies.sqlite")
        if os.path.exists(cookies):
            profiles.append((os.path.getmtime(cookies), profile))
    profiles.sort(reverse=True)
    for _, profile in profiles:
        tmp = os.path.join(tempfile.gettempdir(), f"mozhou_ck_{os.getpid()}.sqlite")
        shutil.copy2(os.path.join(profile, "cookies.sqlite"), tmp)
        try:
            con = sqlite3.connect(tmp)
            rows = con.execute(
                "SELECT host, name, value FROM moz_cookies WHERE host LIKE ?",
                (f"%{REALM}",),
            ).fetchall()
            con.close()
        finally:
            try:
                os.remove(tmp)
            except OSError:
                pass
        selected = [(name, value) for host, name, value in rows if any(host.endswith(h) for h in hosts)]
        if selected:
            return "; ".join(f"{name}={value}" for name, value in selected)
    return ""


def get(url: str, cookie: str) -> tuple[int, str]:
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140 Safari/537.36",
            "Accept": "text/html,application/xhtml+xml",
            "Cookie": cookie,
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=30, context=ctx) as resp:
            raw = resp.read()
            return resp.status, raw.decode("utf-8", "replace")
    except Exception as exc:  # noqa: BLE001 - bootstrap helper
        return 0, str(exc)


def main() -> None:
    cookie = cookie_header_for(("ehall.ahmu.edu.cn", "i.ahmu.edu.cn", "sso.ahmu.edu.cn"))
    if not cookie:
        raise SystemExit("no Firefox cookies for ahmu hosts")
    status, text = get(f"{EHALL}/ahmu_portal/service.do", cookie)
    print("status", status, "len", len(text), "title", re.search(r"<title>(.*?)</title>", text, re.S).group(1) if "<title>" in text else "")
    if status != 200:
        print(text[:300])
        return
    # ehall pages in this deployment are GBK-ish; try both and choose the one
    # that contains the school name.
    best = text
    if "安徽医科大学" not in best:
        raw_text = best
        try:
            best = raw_text.encode("latin1", "ignore").decode("gb18030", "replace")
        except Exception:
            pass
    # Extract service anchors. They look like:
    # <a href="/ahmu_portal/guide.do?id=..." ... title="服务名">
    matches = re.findall(
        r'<a[^>]+href="([^"]*guide\.do\?id=[^"]+)"[^>]*(?:title="([^"]*)")?[^>]*>(.*?)</a>',
        best,
        re.S | re.I,
    )
    services = []
    seen = set()
    for href, title, inner in matches:
        name = html.unescape(title or re.sub(r"<[^>]+>", "", inner)).strip()
        if not name or name in seen:
            continue
        seen.add(name)
        sid = re.search(r"id=([^&\"']+)", href)
        services.append({"id": sid.group(1) if sid else "", "name": name, "url": href if href.startswith("http") else EHALL + href})
    print(json.dumps({"count": len(services), "services": services}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
