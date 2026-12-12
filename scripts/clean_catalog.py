# -*- coding: utf-8 -*-
import json
import re
from pathlib import Path

root = Path(__file__).resolve().parents[1]
raw = (root / "src" / "shared" / "ehall_services.json").read_text(encoding="utf-8", errors="replace")
raw = raw[raw.find("{") :]
data = json.loads(raw)
for item in data["services"]:
    parts = [p.strip() for p in item["name"].split("\n") if p.strip()]
    item["title"] = parts[0] if parts else ""
    item["department"] = parts[1] if len(parts) > 1 else ""
    item.pop("name", None)
data["count"] = len(data["services"])
(root / "src" / "shared" / "ehall_services.json").write_text(
    json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8"
)
print("cleaned", len(data["services"]), "services")
