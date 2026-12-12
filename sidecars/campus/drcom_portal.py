"""
Dr.COM EPortal 校园网协议客户端
================================

只用 Python 标准库，无第三方依赖。协议细节全部逆向自本机门户
(http://10.0.2.2) 实际下发的 a41.js / a43.js / a44.js：

  状态查询  GET  http://<portal>/drcom/chkstatus?callback=dr1&v=<rand>&lang=zh
  登录认证  GET  http://<portal>:801/eportal/portal/login
                 ?callback=dr1003&login_method=1
                 &user_account=<urlencode(",0," + 账号)>
                 &user_password=<urlencode(密码)>
                 &wlan_user_ip=<本机IP>&wlan_user_ipv6=&wlan_user_mac=000000000000
                 &wlan_ac_ip=&wlan_ac_name=&jsVersion=4.2
                 &terminal_type=1&lang=zh-cn&v=<rand>

重要约定
--------
1. 本模块 **故意不实现注销(logout)**。本机所在校园网一旦注销即完全断网，
   且门户本身也提示"注销后需重新认证"，因此不提供该能力，避免误触。
2. 所有请求都用 http.client 直连，并且可以绑定本机网卡源地址
   (source_ip)，从而绕开 Clash Verge 之类的 TUN 代理隧道 —— 门户在
   内网，走隧道会失败。
3. 全部接口都是只读查询或幂等登录；重复登录不会踢掉已有会话，
   门户对已在线终端返回 ret_code=2("IP已经在线")。
"""

from __future__ import annotations

import base64
import http.client
import json
import random
import re
import socket
import urllib.parse
from dataclasses import dataclass, field
from typing import Any

# 门户固定端口（来自 a41.js 的 epHTTPPort）
EPORTAL_PORT = 801
# 门户页面版本号（来自 a59.js 的 jsVersion='4.2'）
JS_VERSION = "4.2"
# 状态查询走的 drcom 内核接口
STATUS_PATH = "/drcom/chkstatus"

# 账号前缀：a43.js 里 account_prefix=1 且终端为 PC 时前缀为 ",0,"
ACCOUNT_PREFIX_PC = ",0,"

# 运营商后缀。
#
# 注意：门户页面 a41.js 的 carrier 配置写的是 {"name":"校园电信","suffix":"@dx"}，
# 但本机实际在线的会话 uid 是 "2613150096@telecom" —— 前端配置和账号实际绑定
# 的运营商标识不一致。以**在线会话的真实 uid 为准**，所以电信用 @telecom。
#
# 三个已知后缀（Dr.COM 常见写法）：
#   @telecom  电信
#   @cmcc     移动
#   @unicom   联通
CARRIERS: dict[str, str] = {
    "校园用户": "",
    "校园电信": "@telecom",
    "校园联通": "@unicom",
    "校园移动": "@cmcc",
    "校园其他": "",
}
DEFAULT_CARRIER = "校园用户"

# 已知运营商后缀集合，用于从在线会话反查运营商
KNOWN_SUFFIXES = tuple(v for v in CARRIERS.values() if v)


def carrier_from_account(account: str) -> str | None:
    """
    从在线会话的 uid（如 "2613150096@telecom"）反查运营商名称。

    用于「自动对齐」：如果查询到当前在线会话带了某个后缀，而配置里的
    运营商和它不一致，就说明配置错了，应该以真实会话为准。
    """
    if "@" not in account:
        return None
    suffix = "@" + account.split("@", 1)[1]
    for name, value in CARRIERS.items():
        if value and value.lower() == suffix.lower():
            return name
    return None

def get_local_mac(source_ip: str | None = None) -> str:
    """
    读取本机 MAC（12 位十六进制，无分隔符）。

    门户的在线会话里 olmac 就是真实 MAC；网页登录时浏览器/客户端也会带上。
    程序之前固定提交 000000000000，和真实值不符 —— 某些 RADIUS 配置会因此
    拒绝或超时。

    source_ip 给定时只返回该 IP 所属网卡的 MAC。
    """
    # 方法一：getmac 输出带设备路径，可按 IP 匹配
    try:
        import subprocess

        # 先建立 IP -> 网卡名 的映射
        target_guid = None
        if source_ip:
            try:
                ps = subprocess.run(
                    [
                        "powershell", "-NoProfile", "-Command",
                        f"(Get-NetIPAddress -IPAddress '{source_ip}' "
                        "-ErrorAction SilentlyContinue).InterfaceAlias",
                    ],
                    capture_output=True, text=True, encoding="utf-8", errors="replace",
                    timeout=8,
                )
                alias = ps.stdout.strip()
                if alias:
                    ps2 = subprocess.run(
                        [
                            "powershell", "-NoProfile", "-Command",
                            f"(Get-NetAdapter -Name '{alias}' "
                            "-ErrorAction SilentlyContinue).MacAddress",
                        ],
                        capture_output=True, text=True, encoding="utf-8", errors="replace",
                        timeout=8,
                    )
                    mac = ps2.stdout.strip().replace("-", "").replace(":", "").upper()
                    if len(mac) == 12 and all(ch in "0123456789ABCDEF" for ch in mac):
                        return mac.lower()
            except (OSError, subprocess.SubprocessError):
                pass

        out = subprocess.run(
            ["getmac", "/fo", "csv", "/nh"],
            capture_output=True, text=True, encoding="gbk", errors="replace",
            timeout=8,
        )
        for line in out.stdout.splitlines():
            parts = line.split('","')
            if len(parts) >= 2 and parts[0].strip('"') != "N/A":
                mac = parts[0].strip('"').replace("-", "").upper()
                if len(mac) == 12 and all(ch in "0123456789ABCDEF" for ch in mac):
                    return mac.lower()
    except (OSError, ValueError):
        pass

    # 方法二：uuid.getnode()，取不到真实值时返回的是随机数
    try:
        import uuid

        node = uuid.getnode()
        if node and not (node >> 40) & 1:  # 第 41 位为 1 表示随机生成
            return f"{node:012x}"
    except (OSError, ValueError):
        pass

    return ""


def format_mac(mac: str) -> str:
    """把 MAC 转成门户期望的 12 位小写十六进制。"""
    cleaned = "".join(ch for ch in mac.lower() if ch in "0123456789abcdef")
    return cleaned if len(cleaned) == 12 else "000000000000"


# jsonp 包裹：dr1003({...});  ->  {...}
_JSONP_RE = re.compile(r"^\s*[A-Za-z_$][\w$]*\s*\((.*)\)\s*;?\s*$", re.S)


class PortalError(Exception):
    """门户交互失败的基类。"""


class PortalUnreachable(PortalError):
    """连不上门户（网络断、绑错网卡、门户地址不对）。"""


class PortalBadResponse(PortalError):
    """门户返回了无法解析的内容。"""


# --------------------------------------------------------------------------
# 数据结构
# --------------------------------------------------------------------------


@dataclass
class SessionInfo:
    """一次状态查询的结果。"""

    online: bool = False
    account: str = ""
    name: str = ""
    ip: str = ""
    mac: str = ""
    uptime: int = 0          # 已在线秒数
    flow: int = 0            # 已用流量（字节）
    fee: int = 0             # 费用（分）
    start_time: str = ""     # 上线时间
    portal_ip: str = ""
    raw: dict[str, Any] = field(default_factory=dict)


@dataclass
class LoginResult:
    """一次登录尝试的结果。"""

    ok: bool = False
    message: str = ""
    ret_code: int | None = None
    already_online: bool = False
    raw: dict[str, Any] = field(default_factory=dict)


# ret_code 语义（来自 a43.js 的 portal_login_err）
RET_CODE_MESSAGES: dict[int, str] = {
    0: "认证成功",
    1: "账号或密码不对",
    2: "终端IP已经在线",
    3: "系统繁忙，请稍后再试",
    4: "发生未知错误，请稍后再试",
    5: "REQ_CHALLENGE失败，请联系AC确认",
    6: "REQ_CHALLENGE超时，请联系AC确认",
    7: "Radius认证失败",
    8: "Radius认证超时",
    9: "Radius下线失败",
    10: "Radius下线超时",
    11: "发生其他错误，请稍后再试",
}


# --------------------------------------------------------------------------
# 工具函数
# --------------------------------------------------------------------------


def _rand() -> int:
    """门户要求的缓存破坏随机数：Math.floor(random()*10000+500)。"""
    return random.randint(500, 10499)


def _unwrap_jsonp(text: str) -> dict[str, Any]:
    """把 dr1003({...}); 拆成 dict。"""
    body = text.strip()
    match = _JSONP_RE.match(body)
    if match:
        body = match.group(1)
    try:
        data = json.loads(body)
    except json.JSONDecodeError as exc:
        raise PortalBadResponse(f"门户返回内容无法解析: {text[:200]!r}") from exc
    if not isinstance(data, dict):
        raise PortalBadResponse(f"门户返回的不是对象: {text[:200]!r}")
    return data


def _decode(raw: bytes, content_type: str = "") -> str:
    """门户混用 utf-8 和 gbk，按响应头再按内容猜。"""
    candidates: list[str] = []
    lowered = content_type.lower()
    for enc in ("utf-8", "gbk", "gb18030"):
        if enc in lowered:
            candidates.append(enc)
    candidates += ["utf-8", "gbk", "gb18030"]
    for enc in candidates:
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", errors="replace")


def _to_int(value: Any, default: int = 0) -> int:
    try:
        return int(str(value).strip())
    except (TypeError, ValueError):
        return default


# --------------------------------------------------------------------------
# 本机网卡探测
# --------------------------------------------------------------------------


def list_local_ipv4() -> list[str]:
    """列出本机所有 IPv4 地址（含 TUN 虚拟网卡）。"""
    ips: set[str] = set()
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if not ip.startswith("127."):
                ips.add(ip)
    except OSError:
        pass
    # 补一个"出口地址"探测，能拿到默认路由网卡地址
    try:
        probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            probe.connect(("223.5.5.5", 80))
            ip = probe.getsockname()[0]
            if not ip.startswith("127."):
                ips.add(ip)
        finally:
            probe.close()
    except OSError:
        pass
    return sorted(ips)


def _looks_virtual(ip: str) -> bool:
    """198.18.0.0/15 是 Clash/Sing-box 之类 TUN 的常用保留段。"""
    return ip.startswith("198.18.") or ip.startswith("198.19.")


def detect_campus_source_ip(portal_host: str, timeout: float = 4.0) -> str | None:
    """
    找出能真正连通门户的本机 IPv4。

    做法是逐个候选地址绑定源地址去请求门户，第一个拿到 HTTP 响应的即为
    校园网网卡。这样即使 IP 变了、网卡换了、TUN 抢了默认路由也能自愈。
    """
    candidates = [ip for ip in list_local_ipv4() if not _looks_virtual(ip)]
    candidates.sort(key=lambda ip: (not ip.startswith("10."), ip))
    for ip in candidates:
        try:
            conn = http.client.HTTPConnection(
                portal_host, 80, timeout=timeout, source_address=(ip, 0)
            )
            try:
                conn.request("GET", STATUS_PATH, headers={"User-Agent": _UA})
                resp = conn.getresponse()
                resp.read(64)
                return ip
            finally:
                conn.close()
        except (OSError, http.client.HTTPException):
            continue
    return None


_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)


# --------------------------------------------------------------------------
# 客户端
# --------------------------------------------------------------------------


class DrcomPortal:
    """一个 Dr.COM EPortal 门户的客户端。"""

    def __init__(
        self,
        portal_host: str,
        source_ip: str | None = None,
        port: int = EPORTAL_PORT,
        timeout: float = 8.0,
        mac: str = "",
    ) -> None:
        self.portal_host = portal_host
        self.source_ip = source_ip
        self.port = port
        self.timeout = timeout
        # 显式指定 MAC（12 位十六进制）；为空则登录时自动探测本机网卡
        self._mac = mac

    # -- 底层 -------------------------------------------------------------

    def _request(self, path: str, port: int | None = None) -> str:
        """直连门户发一个 GET，返回解码后的文本。不经过任何代理。"""
        target_port = self.port if port is None else port
        source = (self.source_ip, 0) if self.source_ip else None
        try:
            conn = http.client.HTTPConnection(
                self.portal_host,
                target_port,
                timeout=self.timeout,
                source_address=source,
            )
            try:
                conn.request(
                    "GET",
                    path,
                    headers={
                        "User-Agent": _UA,
                        "Accept": "*/*",
                        "Referer": f"http://{self.portal_host}/",
                        "Connection": "close",
                    },
                )
                resp = conn.getresponse()
                raw = resp.read()
                content_type = resp.getheader("Content-Type", "") or ""
                return _decode(raw, content_type)
            finally:
                conn.close()
        except (OSError, http.client.HTTPException) as exc:
            raise PortalUnreachable(
                f"连不上门户 {self.portal_host}:{target_port} —— {exc}"
            ) from exc

    # -- 状态 -------------------------------------------------------------

    def query_status(self) -> SessionInfo:
        """查询本机当前是否在线。只读操作，不会影响已有会话。"""
        query = urllib.parse.urlencode(
            {"callback": "dr1", "v": _rand(), "lang": "zh"}
        )
        text = self._request(f"{STATUS_PATH}?{query}", port=80)
        data = _unwrap_jsonp(text)
        online = _to_int(data.get("result"), 0) == 1
        info = SessionInfo(
            online=online,
            account=str(data.get("uid") or data.get("AC") or ""),
            name=str(data.get("NID") or ""),
            ip=str(data.get("v4ip") or data.get("lip") or ""),
            mac=str(data.get("ss1") or ""),
            uptime=_to_int(data.get("time")),
            flow=_to_int(data.get("flow")),
            fee=_to_int(data.get("fee")),
            start_time=str(data.get("stime") or ""),
            portal_ip=str(data.get("ss6") or ""),
            raw=data,
        )
        return info

    def is_online(self) -> bool:
        """轻量在线判断，异常时当作离线。"""
        try:
            return self.query_status().online
        except PortalError:
            return False

    # -- 登录 -------------------------------------------------------------

    def login(
        self,
        account: str,
        password: str,
        local_ip: str | None = None,
        with_prefix: bool = True,
        carrier: str = DEFAULT_CARRIER,
        suffix_override: str | None = None,
    ) -> LoginResult:
        """
        发起 Portal 协议认证。

        account 只传纯账号（如学号）。最终提交的账号是
        ``前缀 + 账号 + 后缀``，例如 ``,0,20260001@telecom``：
          * 前缀 ",0," 来自 account_prefix=1 的 PC 端规则；
          * 后缀来自 carrier 配置。

        如果 account 里已经手写了 @后缀，则不再追加，避免出现 @telecom@telecom。
        suffix_override 用于穷举测试不同运营商后缀。
        """
        account = account.strip()
        if not account:
            return LoginResult(ok=False, message="账号为空，无法登录")

        if "@" in account:
            suffix = ""
        elif suffix_override is not None:
            suffix = suffix_override
        else:
            suffix = CARRIERS.get(carrier, "")
        body = f"{account}{suffix}"
        user_account = f"{ACCOUNT_PREFIX_PC}{body}" if with_prefix else body

        params = {
            "callback": "dr1003",
            "login_method": "1",
            "user_account": user_account,
            "user_password": password,
            "wlan_user_ip": local_ip or self.source_ip or "",
            "wlan_user_ipv6": "",
            "wlan_user_mac": "000000000000",
            "wlan_ac_ip": "",
            "wlan_ac_name": "",
            "jsVersion": JS_VERSION,
            "terminal_type": "1",
            "lang": "zh-cn",
            "v": str(_rand()),
        }
        # MAC：门户在线会话里的 olmac 是真实 MAC，网页登录也会带。
        # 之前固定 000000000000，和真实值不符，可能导致 RADIUS 侧超时。
        mac = format_mac(self._mac or get_local_mac(self.source_ip))
        if mac != "000000000000":
            params["wlan_user_mac"] = mac
        # urlencode 会把 ",0," 编成 %2C0%2C，与门户 JS 的 encodeURIComponent 一致
        query = urllib.parse.urlencode(params)
        text = self._request(f"/eportal/portal/login?{query}")
        data = _unwrap_jsonp(text)

        result = _to_int(data.get("result"), 0)
        ret_code_raw = data.get("ret_code")
        ret_code = _to_int(ret_code_raw) if ret_code_raw is not None else None
        msg = str(data.get("msg") or "")

        already_online = ret_code == 2 or "已经在线" in msg
        ok = result == 1 or already_online

        if not ok and ret_code is not None:
            msg = RET_CODE_MESSAGES.get(ret_code, msg or f"未知错误(ret_code={ret_code})")
        elif ok and not msg:
            msg = "认证成功"

        return LoginResult(
            ok=ok,
            message=msg,
            ret_code=ret_code,
            already_online=already_online,
            raw=data,
        )

    def ensure_online(
        self,
        account: str,
        password: str,
        local_ip: str | None = None,
        carrier: str = DEFAULT_CARRIER,
    ) -> tuple[SessionInfo, LoginResult | None]:
        """
        先查状态，已在线就直接返回；否则登录。
        这是自动重连用的幂等入口，不会重复认证。
        """
        info = self.query_status()
        if info.online:
            return info, None
        result = self.login(account, password, local_ip=local_ip, carrier=carrier)
        try:
            info = self.query_status()
        except PortalError:
            pass
        return info, result

    def login_with_fallback(
        self,
        account: str,
        password: str,
        local_ip: str | None = None,
        carrier: str = DEFAULT_CARRIER,
        allow_suffix_fallback: bool = False,
    ) -> tuple[LoginResult, str | None]:
        """
        尝试登录。默认**只用配置的运营商后缀**，不做自动回退。

        为什么默认关闭回退：实测踩过坑。用户要的是电信出口（@telecom），
        但 @telecom 偶发「Radius认证超时」，回退到无后缀却立刻能连上 ——
        结果是「登录成功」但走的是校园网出口，不是电信出口。能连上不等于
        连对了，静默换运营商是错误的行为。

        allow_suffix_fallback=True 时才逐个试后缀，且只用于用户明确要求
        「我不知道是哪个运营商，帮我试」的场景。

        另一个坑：终端已在线时，门户对任何登录请求（哪怕假账号）都返回
        ret_code=2「已经在线」。所以判断成功只认 result=1。
        """
        configured = CARRIERS.get(carrier, "")

        if not allow_suffix_fallback:
            result = self.login(
                account, password,
                local_ip=local_ip, carrier=carrier, suffix_override=configured,
            )
            return result, (configured if result.ok else None)

        candidates: list[str] = [configured]
        for suffix in ("", *KNOWN_SUFFIXES):
            if suffix not in candidates:
                candidates.append(suffix)

        last: LoginResult | None = None
        for suffix in candidates:
            result = self.login(
                account, password,
                local_ip=local_ip, carrier=carrier, suffix_override=suffix,
            )
            if result.ok:
                return result, suffix
            last = result
            if result.ret_code not in (1, None):
                break

        return (last or LoginResult(ok=False, message="登录失败"), None)


# --------------------------------------------------------------------------
# 便捷函数
# --------------------------------------------------------------------------


def probe_portal(portal_host: str, timeout: float = 4.0) -> str | None:
    """探测门户是否可达，返回可用于绑定的本机 IP（不可达返回 None）。"""
    try:
        client = DrcomPortal(portal_host, source_ip=None, timeout=timeout)
        client.query_status()
        return None  # 能直接通，不需要绑定
    except PortalError:
        return detect_campus_source_ip(portal_host, timeout=timeout)


def format_flow(num_bytes: int) -> str:
    """字节数转人类可读。"""
    value = float(num_bytes)
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if value < 1024 or unit == "TB":
            return f"{value:.2f} {unit}" if unit != "B" else f"{int(value)} B"
        value /= 1024
    return f"{value:.2f} TB"


def format_duration(seconds: int) -> str:
    """秒数转 Xd Xh Xm Xs。"""
    if seconds <= 0:
        return "-"
    days, rem = divmod(int(seconds), 86400)
    hours, rem = divmod(rem, 3600)
    minutes, secs = divmod(rem, 60)
    parts = []
    if days:
        parts.append(f"{days}天")
    if hours or days:
        parts.append(f"{hours}小时")
    if minutes or hours or days:
        parts.append(f"{minutes}分")
    parts.append(f"{secs}秒")
    return "".join(parts)


if __name__ == "__main__":
    # 冒烟自测：只做只读状态查询
    import sys

    host = sys.argv[1] if len(sys.argv) > 1 else "10.0.2.2"
    src = detect_campus_source_ip(host)
    print(f"门户 {host}，绑定源地址 {src}")
    client = DrcomPortal(host, source_ip=src)
    session = client.query_status()
    print(json.dumps(session.raw, ensure_ascii=False, indent=2))
    print(
        f"在线={session.online} 账号={session.account} 姓名={session.name} "
        f"IP={session.ip} 时长={format_duration(session.uptime)} "
        f"流量={format_flow(session.flow)}"
    )
