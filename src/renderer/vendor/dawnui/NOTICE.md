# DawnUI — 第三方组件库声明

本目录（`src/renderer/vendor/dawnui/`）收录的是 **DawnUI** 的原始文件，未做任何修改。

- 来源：https://dawnuix.vercel.app/components （上游仓库 https://github.com/csuyincs-creator/dawnui ）
- 抓取时间：2026-12-13（Asia/Shanghai）
- 文件：`core.js`、`set-04.js`、`set-05.js`、`set-06.js`、`set-08.js`、`set-07/kit.js` 与 36 个 set-07 组件文件；`base.css`、`set-04.css`、`set-05.css`、`set-06.css`、`set-08.css`、`set-07/kit.css`；`site-catalog.js`
- 组件总数：180（5 个集合各 36 个）

## 许可

DawnUI 采用 **PolyForm Noncommercial License 1.0.0**，全文见同目录 `LICENSE.md`。

> Required Notice: Copyright 2026 清晨方白晓 (Fang Baixiao in the morning)
>
> DawnUI is licensed under the PolyForm Noncommercial License 1.0.0, below. Any commercial use needs the
> author's permission first: contact 清晨方白晓 for a commercial license.

墨舟以非商业方式使用本库。若将来用于商业场景，须先取得作者授权。

## 墨舟侧的处理

原始文件保持原样。墨舟通过两个生成脚本把它们接入应用：

- `scripts/build-dawnui.mjs`：按加载顺序把 JS 拼进单个 IIFE（`src/renderer/dawnui/dawnui.bundle.js`），
  并在 set-07 运行时注入 CSS 前接上隔离函数。
- `scripts/dawnui-css.mjs`：把 CSS 的全部选择器限制在 `.dz-root` 之下，并给所有关键帧加 `dz-` 前缀，
  避免与墨舟自己的 `.chip`、`shimmer` 等规则冲突。

两个脚本的产物（`src/renderer/dawnui/dawnui.bundle.js`、`dawnui.generated.css`）可随时重新生成。
