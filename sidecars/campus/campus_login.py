# -*- coding: utf-8 -*-
"""校园网登录 CLI（供墨舟主进程 / ToolHub-v2 后端调用）
新协议（推荐）: 启动后从 stdin 读取单行 JSON，密码不经过 argv:
  {"mode": "login", "username": "...", "password": "...", "carrier": "telecom"}
  {"mode": "status"}
兼容旧 CLI:
  python campus_login.py status
  python campus_login.py login <account> <password> <carrier>
carrier: telecom=电信, unicom=联通, mobile=移动
输出: 单行 JSON {ok, message, online, account, ip, known_online}
"""
import sys, json, io, os

# 控制台 utf-8
try:
    sys.stdout.reconfigure(encoding='utf-8')
except Exception:
    pass

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

try:
    import drcom_portal as dp
except Exception as e:
    print(json.dumps({'ok': False, 'message': '导入drcom_portal失败: %s' % e}, ensure_ascii=False))
    sys.exit(0)

CARRIER_MAP = {'telecom': '校园电信', 'unicom': '校园联通', 'mobile': '校园移动'}


def read_stdin_payload():
    """读取 stdin 的单行 JSON；无输入、TTY 或解析失败时返回 None，回退到 argv。"""
    try:
        if sys.stdin.isatty():
            return None
        stream = getattr(sys.stdin, 'buffer', None)
        if stream is not None:
            text = stream.read().decode('utf-8', 'replace').strip()
        else:
            text = (sys.stdin.read() or '').strip()
    except Exception:
        return None
    if not text:
        return None
    try:
        payload = json.loads(text)
    except Exception:
        return None
    return payload if isinstance(payload, dict) else None


def do_query_status():
    try:
        src = dp.detect_campus_source_ip('10.0.2.2')
        client = dp.DrcomPortal('10.0.2.2', source_ip=src)
        s = client.query_status()
        return {'ok': True, 'online': bool(s.online), 'account': s.account or '',
                'name': s.name or '', 'ip': s.ip or '', 'message': '在线' if s.online else '未登录'}
    except Exception as e:
        return {'ok': False, 'online': False, 'message': '查询状态失败: %s' % e}


def do_login(account, password, carrier_key):
    carrier = CARRIER_MAP.get(carrier_key, '校园电信')
    try:
        src = dp.detect_campus_source_ip('10.0.2.2')
        client = dp.DrcomPortal('10.0.2.2', source_ip=src)
        res = client.login(account, password, carrier=carrier)
        ok = bool(getattr(res, 'ok', False))
        msg = getattr(res, 'message', '') or ('登录成功' if ok else '登录失败')
        # 登录成功后再查一次在线状态确认
        online = False
        try:
            s = client.query_status()
            online = bool(s.online)
        except Exception:
            pass
        return {'ok': ok, 'online': online, 'message': msg, 'account': account}
    except Exception as e:
        return {'ok': False, 'online': False, 'message': '登录异常: %s' % e}


if __name__ == '__main__':
    payload = read_stdin_payload()
    if payload is not None:
        mode = str(payload.get('mode') or ('login' if payload.get('username') else 'status'))
        if mode == 'status':
            print(json.dumps(do_query_status(), ensure_ascii=False))
            sys.exit(0)
        account = str(payload.get('username') or payload.get('account') or '')
        password = str(payload.get('password') or '')
        carrier = str(payload.get('carrier') or 'telecom')
        print(json.dumps(do_login(account, password, carrier), ensure_ascii=False))
        sys.exit(0)
    if len(sys.argv) < 2:
        print(json.dumps({'ok': False, 'message': '参数不足'}, ensure_ascii=False)); sys.exit(0)
    mode = sys.argv[1]
    if mode == 'status':
        print(json.dumps(do_query_status(), ensure_ascii=False))
    else:
        # login <account> <password> <carrier>
        account = sys.argv[2] if len(sys.argv) > 2 else ''
        password = sys.argv[3] if len(sys.argv) > 3 else ''
        carrier = sys.argv[4] if len(sys.argv) > 4 else 'telecom'
        print(json.dumps(do_login(account, password, carrier), ensure_ascii=False))
