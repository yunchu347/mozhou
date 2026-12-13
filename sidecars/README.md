# sidecars 说明

墨舟有两个 Python 侧车，最终以 **PyInstaller 单文件 exe** 的形式随安装包分发：

| 侧车 | 源码 | 产物 | 用途 |
|---|---|---|---|
| captcha | `captcha/captcha_server.py` | `captcha/captcha_server.exe`（约 166 MB） | 本地验证码识别，stdin/stdout 逐行 JSON |
| campus | `campus/campus_login.py`、`campus/drcom_portal.py` | `campus/campus_login.exe`（约 8 MB） | 校园网 Dr.COM 登录与状态查询 |

## 为什么 exe 不在 git 里

- `captcha_server.exe` 166 MB、`campus_login.exe` 7.8 MB，会永久撑大仓库历史
- 它们是**构建产物**，不是源码；源码（`.py`）和构建描述（`.spec`）都已入库
- `.venv/`（含 torch/onnxruntime 等，数百 MB）同理不入库，依赖已固定在各自 `requirements.txt`

## 两种取得 exe 的方式

### A. 从 Release 下载（最快，不需 Python 环境）

```powershell
pwsh -File scripts/fetch-sidecars.ps1
```

从 `v1.7.0` 的 Release 附件下载两个 exe 到对应目录。之后 `pnpm run build` / `pnpm run release` 就能打出带验证码识别的完整安装包。

### B. 本地重建（需 Python 3.11 x64）

```powershell
cd sidecars/captcha
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
.venv\Scripts\pyinstaller captcha_server.spec --noconfirm
# 产物：dist/captcha_server.exe，复制回 sidecars/captcha/

cd ../campus
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
.venv\Scripts\pyinstaller campus_login.spec --noconfirm
# 产物：dist/campus_login.exe，复制回 sidecars/campus/
```

## 没有 exe 会怎样

能正常构建、安装、启动，只是：

- 验证码识别不可用 → 登录页回退到人工输入验证码
- 校园网自动重登不可用 → 只能手动在门户里登录

其余功能（门户、办事大厅、LMS、课表、消息、课表）不受影响。
