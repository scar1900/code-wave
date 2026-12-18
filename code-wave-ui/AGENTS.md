# AGENTS.md — code-wave-ui（Code Wave 设计稿目录）

本目录是 **Code Wave 桌面客户端的 UI 设计稿**，全部是可直接在浏览器打开的静态 HTML 原型，**不是源代码**。真实代码在仓库根目录（`../src/`，Electron + React），根 `../AGENTS.md` 描述的是代码架构。本文件只约束设计稿本身的工作方式。

## 这是什么

| 文件 | 内容 |
|---|---|
| `index.html` | 主界面（聊天时间线、Composer、侧边栏、环境面板、各类模态），含演示用内联数据与 JS |
| `settings.html` | 设置页（通用 / 第三方 Skill 来源 / MCP 服务器 / 模型 / Harness 定制） |
| `extensions.html` | 扩展市场页 |
| `components.html` | 组件场景集（审批 ActionSheet、目标设定、附件 chip、上下文弹窗、排队输入等 7 个场景） |
| `brand-spec.md` | **设计规范唯一事实源**（v2.x Pixel Theme）。改视觉先读它、改它 |
| `assets/pixel.css` | 共享契约层：CSS 变量（亮/暗双主题 token）+ `.pixel-select` 组件样式，被 4 个 HTML 统一引入 |
| `assets/icons/` | 应用图标 SVG（`icon-light.svg` / `icon-dark.svg`） |
| `*.png` / `critique.json` | 图标生成稿与评审记录 |
| `docs/superpowers/` | 图标的设计与实现计划文档 |
| `.plans/`、`.playwright-mcp/`、`.file-versions/`、`.superpowers/`、`.od-skills/`、`.DS_Store` | 工具/会话产物，**不要读取或修改** |

## 工作方式

- **没有构建、没有测试、没有包管理。** 验证方式只有一个：在浏览器打开对应 HTML 文件看效果。需要截图或视觉确认时用 Playwright / chrome-devtools 类工具，或直接 `open <file>.html`。
- 每个 HTML 是自包含页面：内联 `<style>`（页面级样式）+ 内联 `<script>`（演示交互）+ 外链 `assets/pixel.css`（共享 token 与组件契约）+ Google Fonts（Inter / JetBrains Mono / Silkscreen）。
- 页面内嵌的是**演示数据**（假会话、假文件树、假设置项），用来表达状态与排版，不需要"接上真数据"。
- 主题切换通过 `<html data-theme="dark">` 驱动（参考 `settings.html` 的切换脚本）。**新增视觉元素必须同时适配亮/暗两套 token。**

## 硬性设计约束（违反即返工）

以 `brand-spec.md` 第 9 节"反 AI-slop 检查项"为准，核心是：

1. **零圆角**：任何 `border-radius`（含 `50%` 圆点）都禁止；状态点、指示点一律方形。
2. **硬边偏移阴影**：阴影只允许 `Npx Npx 0 0` 形式（用 `--shadow-raised` / `--shadow-overlay`），禁止模糊阴影。
3. 禁止 `backdrop-filter` / `blur()`、`color-mix()`、渐变背景（dither 棋盘格遮罩除外）。
4. **缓动一律 `steps()`**，禁止 `cubic-bezier` / `ease`；按压反馈用 `translate(1px,1px)`，禁 `scale`。
5. **像素字体（Silkscreen）严格白名单**：只允许出现在 brand-spec 列出的选择器（`.brand-name`、`.pill`、`.tool-range`、`.scene-num`、`.mock-pill`、`.panel-eyebrow`、`.market-eyebrow`、kbd）。**中文内容一律 `--font-ui`，绝不设像素字体。**
6. **颜色只走 token**：浅底色（badge/hover/选中）用 `--*-soft` / `--surface-2`，不写裸色值（diff 行染色是 spec 明示的例外）。
7. **选择控件只用 `.pixel-select`**（契约定义在 `assets/pixel.css`，开合由 trigger 的 `aria-expanded` 驱动），禁止原生 `<select>`。
8. emoji 不得充当功能图标；图标用内联 SVG（`shape-rendering: crispEdges`）。

## 修改流程约定

- **改 token / 组件契约**（颜色、阴影、`.pixel-select`）→ 改 `assets/pixel.css`，4 个页面自动生效；如属规范级变更，同步更新 `brand-spec.md` 并在其头部版本注记追加一行。
- **改单页结构/交互** → 只动对应 HTML 的内联 `<style>` / `<script>`，不要把页面级样式上提到 `pixel.css`。
- 新增页面 → 复用现有 4 页的 `<head>` 模板（字体链接 + `assets/pixel.css`），不要引入新的共享样式文件。
- **保持布局结构不变**：侧边栏 260px、顶栏 64px、4px 间距网格。设计稿只换皮肤，不重排结构（spec 第 7 节）。

## 与其他目录的边界

- 不要把本目录当作代码参考去修改 `../src/` 的实现；反过来，代码侧的组件实现问题也不在本目录解决。
- 设计稿演进顺序：**先改 `brand-spec.md` 达成一致 → 改 `assets/pixel.css` / 页面 HTML → 浏览器验证亮暗两主题**。
