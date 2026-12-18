# Code Wave 设计规范（Brand Spec）

> v3.1（2026-12-17）：实现对齐稿。首页会话、输入区、项目文件弹窗、设置、扩展市场和子代理实时预览按当前 renderer 能力校准；对话不显示头像，仅用左右位置和气泡色区分。
> v3.0（2026-12-17）：夜航电台 · 评审稿。首页、文件、设置、扩展市场和组件场景共用双主题。
> 评审修订：本地 SVG 字标，项目状态与会话历史分区，模型路由及并行数与当前渲染端对齐。
> 历史：v2.0 — Pixel Theme（2026-08-31）
> v2.1（2026-09-03）：主题色绿→淡蓝（light）/淡灰（dark），强边框中灰化
> v1 海洋主题（海蓝渐变、圆角胶囊）已废弃。
>
> 主题：像素 / 8-bit / CRT 终端屏
> 模式：浅色（Light）+ 深色（Dark）双主题
> 主色：海松青 / 薄荷青。夜间作为首次预览，之后尊重主题选择。

---

## 1. 设计气质

Code Wave 是一个通用编程 Agent 客户端。像素主题需要同时传达：

- **工具的专业性**（信息密度高、状态清晰，像一台好用的终端）
- **8-bit 复古风**（方角、硬边框、偏移硬阴影、步进动画、像素图标）
- **可读性优先**（中文正文不使用像素字体；像素字体只出现在拉丁文强调标签）

视觉关键词：**方角、硬边、网格对齐、磷光屏、台阶阴影**。灯塔、海面、方波只在辅助区域出现，文字层不铺纹理。

### 字体策略（重要约束）

像素字体（Silkscreen）**只用于纯 ASCII 的强调标签**：输入区模式胶囊（Build/Plan/Goal/Approval/Yolo）、品牌名、场景编号、"SETTINGS"/"MARKETPLACE" 等 eyebrow 标签、工具行号、kbd。中文正文保持系统字形与正常字距。像素感靠**几何语言**（方角、边框、阴影、步进动画）传达，不靠全局换字体。

---

## 2. 色彩系统

### 2.1 夜航与白昼

亮暗两套值统一维护在 `assets/pixel.css`，页面不再重复定义。海松青 / 薄荷青用于交互；紫色标用户与扩展，绿标成功，琥珀标等待，红标风险。`--rail` 是侧栏，`--surface` 是读写表面，`--surface-2` 是浮起的键面。所有状态需有第二种识别信号。

### 2.2 共用识别物

像素方波配点阵字标；灯塔插画作为环境窗、设置和市场侧栏锚点。一级操作用高亮键帽，按下移动 1px、压短投影。工具记录可以折叠，代码与普通正文不叠加扫描线。文件窗口采用有标题栏的实体面板和棋盘遮罩；市场用像素磁盘识别插件。

---

## 3. 字体系统

```css
--font-ui:     "Inter", "PingFang SC", "Microsoft YaHei", system-ui, -apple-system, sans-serif;
--font-mono:   "JetBrains Mono", ui-monospace, Menlo, Consolas, monospace;
--font-pixel:  "Silkscreen", var(--font-mono);   /* 仅 ASCII 强调标签 */
--font-display: var(--font-pixel);
```

Google Fonts 引入（4 个设计稿统一）：
```html
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;700&family=Silkscreen:wght@400;700&display=swap" rel="stylesheet" />
```

正文使用系统抗锯齿，聊天 15px / 1.75；点阵字标采用本地 SVG。

### 像素字体白名单（穷举，超出不用）

| 页面 | 选择器 | 内容 |
|---|---|---|
| index | `.brand-name`、`.pill`、`.tool-range` | "Code Wave"、Build/Plan/Goal/Approval/Yolo、行号 |
| components | `.scene-num`、`.mock-pill` | "01"–"08"、模式胶囊 |
| settings | `.panel-eyebrow` | "SETTINGS" |
| extensions | `.market-eyebrow` | "MARKETPLACE" |

白名单排版：`font-family: var(--font-pixel); font-size: 10px; letter-spacing: 0.08em; text-transform: uppercase;`（Silkscreen 无 CJK 字形时浏览器自动 fallback 到 `--font-mono`，栈本身安全；但中文标签选择器一律不动字体）。**中文内容（会话、侧边栏、导航、表单）一律用 `--font-ui`，绝不使用像素字体。**

### 字号层级

| 角色 | 大小 | 字重 | 用途 |
|------|------|------|------|
| Display | 28px | 700 | 页面大标题 |
| H1 | 20px | 600 | 页面标题 |
| H2 | 16px | 600 | 模块标题 |
| Body | 14px | 400 | 表单正文 |
| Body Small | 13px | 400 | 列表项、时间戳 |
| Caption | 12px | 500 | 标签、状态 |
| Pixel Label | 10px | 400/700 | 白名单像素标签（大写、0.08em 字距） |
| Code | 13px | 400 | 代码、路径（`--font-mono`） |

---

## 4. 像素几何（核心视觉规则）

### 4.1 圆角清零

全部 `border-radius` 清零：`--radius-sm/md/lg: 0; --radius-pill: 0;`。状态指示点（就绪点、单选圈、脉动点、加载点）改为**正方形**（尺寸不变）。滚动条滑块无圆角、宽 10px。

### 4.2 边框分级

- **1px `--border`**：分隔线、列表行、次要描边。
- **2px `--border-strong`**：一级浮层容器（Alert、文件模态、ActionSheet、Modal、上下文弹窗、Popover、Toast）。
- **2px `currentColor`**：按钮与选中胶囊。
- **2px `--border`**：输入类控件（输入框、下拉、textarea、composer）。

### 4.3 硬边偏移阴影（禁用一切模糊阴影）

```css
:root {
  --shadow-raised: 3px 3px 0 0 var(--border);                              /* 卡片/面板 */
  --shadow-overlay: 4px 4px 0 0 var(--border-strong), 6px 6px 0 0 rgba(27,26,23,.25);  /* 模态/浮层 */
}
[data-theme="dark"] {
  --shadow-raised: 3px 3px 0 0 #000;
  --shadow-overlay: 4px 4px 0 0 #000, 6px 6px 0 0 rgba(0,0,0,.5);
}
```

所有 focus 发光环（`0 0 0 3px …`）→ `outline: 2px solid var(--accent); outline-offset: 2px;`。

### 4.4 斜面（bevel）—— 8-bit 立体感

按钮与小控件使用 inset 硬阴影斜面：

```css
/* raised（按钮、选中胶囊）：右下暗、左上亮 */
box-shadow: inset -2px -2px 0 0 rgba(27,26,23,.12), inset 2px 2px 0 0 rgba(255,255,255,.45);
/* 深色：rgba(0,0,0,.45) / rgba(255,255,255,.06) */

/* sunken（输入框 focus）：左上暗 */
box-shadow: inset 2px 2px 0 0 rgba(27,26,23,.08);
/* 深色：rgba(0,0,0,.25) */
```

容器的外阴影与按钮的 inset bevel 不冲突（一个是外部投影，一个是内部斜面）。bevel 只上按钮/小件，不上大容器。

### 4.5 抖动纹理（dither）遮罩

禁用一切 `backdrop-filter`。模态遮罩改为 4px 棋盘格抖动：

```css
.alert-backdrop, .file-modal-backdrop, .modal-backdrop {
  background:
    repeating-conic-gradient(rgba(27,26,23,.55) 0% 25%, rgba(27,26,23,.35) 0% 50%)
    0 0 / 4px 4px;
}
/* 深色：rgba(0,0,0,.6) / rgba(0,0,0,.4) */
```

### 4.6 图标

全局规则（不改 190+ 个内联 SVG 标记）：
```css
svg { shape-rendering: crispEdges; }
svg [stroke-linecap] { stroke-linecap: butt; }
svg [stroke-linejoin] { stroke-linejoin: miter; }
```

8 个高频/曲线重的图标使用手绘像素 path（fill 型、viewBox 24×24、3px 网格）：check / x / plus / chevron-right / chevron-down / send / bolt / plug。见实现路径表（`.plans/local/code-wave-pixel-redesign-plan.md` 第 7 节）。JS 模板字符串里的 SVG 同步替换。

---

## 5. 动效（全部步进化）

```css
--duration-fast: 150ms;
--duration-base: 220ms;
--duration-slow: 350ms;
/* 无 --ease-out：所有缓动使用 steps() */
```

- 颜色过渡：`steps(2, end)`；位移/入场：`steps(3~4, end)`，位移距离取整 8px。
- 按压反馈：`:active { transform: translate(1px, 1px); }`（禁 scale）+ 容器阴影减一档。
- Spinner：`rotate(360deg)` 保留，但 `animation-timing-function: steps(8)`、duration 1.2s（8 帧像素旋转）。若弧线 dash 跳变观感差，fallback 为 4 帧方块闪烁（opacity 步进）。
- 脉冲点：改 `steps(1, end)` 闪烁（opacity 1↔0.4），禁 scale。
- 侧边栏展开/面板切换：280ms `steps(4, end)`。

---

## 6. 组件规范

### 6.1 按钮

- **主按钮（Primary）**：背景 `--accent`、文字 `--accent-on`、2px `--accent-active` 边框、raised bevel、无圆角。Hover 背景 `--accent-hover`。Active `translate(1px,1px)`。
- **次级按钮（Secondary）**：背景 `--surface`、文字 `--fg`、2px `--border-strong` 边框、raised bevel。Hover 背景 `--surface-2`。
- **幽灵按钮（Ghost）**：透明、文字 `--muted`、hover 出 2px 边框 + `--surface-2` 底。
- **Danger**：背景 `--danger`、文字白、2px 深红边框。

### 6.2 模式胶囊（Build/Plan/Goal/Approval/Yolo）

`font-family: var(--font-pixel)`、10px、大写、0.08em 字距、2px `--border-strong` 边框、方形。选中：`--accent` 底 + `--accent-on` 字 + `--accent-active` 边框 + raised bevel。

### 6.3 消息气泡

- 用户气泡：`--accent` 底、`--accent-on` 字、2px `--accent-active` 边框、`--shadow-raised`、无圆角。
- Agent 通栏消息：无边框无底色（阅读区保持安静），复制按钮浮右上（2px 边框 + 硬阴影）。

### 6.4 输入框 / Composer

背景 `--surface`、2px `--border` 边框、无圆角。Focus：sunken bevel + `outline: 2px solid var(--accent)`。模型下拉箭头为像素三角 data-URI。

### 6.5 卡片

背景 `--surface`、2px `--border` 边框（浮层卡用 `--border-strong`）、`--shadow-raised`、无圆角。Hover 边框加深。

### 6.6 开关（Switch）

轨道 2px `--border` 边框 + `--surface-2` 底；滑块 16×16 方块 `--muted`。Checked：轨道 `--accent-soft` 底 + `--accent` 边框，滑块 `--accent`。位移 `steps(2, end)` 120ms。

### 6.7 进度条

方形分段：`repeating-linear-gradient(90deg, var(--accent) 0 6px, transparent 6px 8px)`，8px 高，无圆角。禁用 SVG 圆环进度。

### 6.8 侧边栏

宽度 260px 不变。分组标题小字（非像素字体）。当前会话：左侧 4px `--accent` 方条 + `--accent-soft` 底（方条原为 3px 圆角条，改方角）。

### 6.9 状态指示

全部方形。就绪=绿方块、运行中=步进 spinner（8 帧旋转方块）、错误=红方块、警告=琥珀方块。

### 6.10 kbd 快捷键标签

1px `--border` 边框、无圆角、`--font-pixel` 9px。

### 6.11 全局 a11y 补齐

`:focus-visible` 统一 `outline: 2px solid var(--accent); outline-offset: 2px;`；`button:disabled { opacity:.45; box-shadow:none; cursor:not-allowed; }`。

### 6.12 自定义选择控件（`.pixel-select`）

原生 `<select>` 的下拉弹层是 OS 渲染，与像素主题冲突（圆角、毛玻璃、原生配色），**禁用**。所有选择器统一用自定义像素下拉 `.pixel-select`：

- 结构：`.pixel-select` 容器（定位锚点）> `.pixel-select-trigger`（内含 `.pixel-select-value` + `.pixel-select-caret`）+ 相邻兄弟 `.pixel-select-menu` > `.pixel-select-item`。
- 开合：完全由 trigger 的 `aria-expanded` 驱动（`aria-expanded="true"` + 相邻兄弟选择器显示菜单），JS 只 toggle 该属性，不维护 open class。
- 菜单：向下弹出，`.pixel-select-trigger[aria-expanded="true"] + .pixel-select-menu` 显示；容器级（如 `.composer-meta`）可覆盖 `bottom/top` 改为向上开。
- 选中态：`.is-active` 与 `aria-selected="true"` 同步维护。
- 视觉基准：`.fetch-popover` 风格——2px `--border-strong` 边框、`--shadow-overlay`、硬偏移阴影、`--accent-soft` 选中底、hover `--surface-2`、steps() 动效。共享契约定义在 `assets/pixel.css`。
- 箭头：内联 SVG `stroke="currentColor"`，浅色 `--muted` 自动随主题变，无需两套 data-URI。

---

## 7. 间距与布局

4px 网格不变：`4, 8, 12, 16, 20, 24, 32, 48, 64, 96`。像素单元 `--px: 3px` 仅用于阴影偏移与 bevel 厚度。应用布局结构（侧边栏 260px + 顶栏 64px + 时间线 + composer + 右侧环境面板 + inspector）**不变**——本次改造只换皮肤，不动结构。

---

## 8. 页面与源码对齐（2026-12-17）

本规范的页面原型是 `index.html`、`settings.html`、`extensions.html` 与 `components.html`。原型表达的是当前应用真实页面和状态，不是未来功能提案；新设计不得补造源码中尚不存在的独立路由或操作。

| 原型区域 | 当前 renderer 对应 | 设计稿必须准确表达 |
|---|---|---|
| 首页 / 会话 | `features/chat/ChatPage.tsx`、`features/navigation/ProjectRail.tsx`、`features/environment/EnvironmentPanel.tsx` | 项目与会话导航、聊天时间线、环境状态/计划/子代理/注入会话；会话消息不显示头像。 |
| Composer / 排队 | `features/chat/components/Composer.tsx`、`QueuedInputArea.tsx`、`SessionControlsBar.tsx` | Build/Plan 等会话控制、模型与思考强度选择、附件/图片/上下文入口、发送/停止；排队项可编辑、取消，也可“立即发送”。 |
| 文件弹窗 | `features/navigation/ProjectFilesModal.tsx` | 项目文件树、搜索与结果计数、加载/空/错误状态、文件右键操作；它不是独立 IDE 文件管理器。 |
| 右侧检查器 | `features/inspector/RightInspector.tsx`、`FilePreview.tsx`、`GitDiffView.tsx`、`WebPreview.tsx` | 由检查器承载文件/差异/网页预览和查找；避免在文件选择弹窗中虚构编辑器能力。 |
| 设置 | `features/settings/SettingsPage.tsx`、`settings-sections.ts` | 通用、Skill 来源、MCP、模型、Harness 五类设置；侧栏类别和表单项以当前实现为准。 |
| 扩展市场 | `features/marketplace/MarketplacePage.tsx`、`MarketplaceGrid.tsx`、`MarketplaceSidebar.tsx` | 市场源管理、搜索、全部/已安装/未安装过滤、刷新、插件安装/卸载/启停/授权及加载、错误、空状态。 |
| 子代理实时预览 | `features/chat/components/SubagentModal.tsx`、`SubagentCard.tsx` | 运行/完成/错误状态，进度与上下文信息、实时 transcript/工具记录；仅完成或错误后显示追加指令输入。 |

### 8.1 首页与对话

- **头像一律不出现在聊天消息中**：不显示“你”、Code Wave 或模型头像。用户消息右对齐，使用紫色/紫软底气泡；助手消息左对齐，使用中性 surface 气泡；角色可由消息位置、气泡色及紧邻气泡的文字时间/操作信息辨识。不要把助手消息改成无容器的通栏正文。
- Composer 是页面主操作台：有清楚的多行输入区；模式、模型、思考强度等为分组控制；上下文、图片、附件入口和主发送/停止按钮保持明确层级。键盘提示和说明使用可读 UI/等宽字，不把整行变成像素字。
- Runtime 正在执行时，排队消息呈现在输入区上方；每项展示顺序、自动发送语义、可编辑文本、取消与“立即发送”。发送中、不可发送和失败反馈有明确状态。
- 子代理卡片可打开实时预览；预览应是独立的终端式内容面板而非普通聊天泡泡，工具记录可折叠，保留进度、上下文及追加指令状态。

### 8.2 设置、文件与扩展

- **设置**：使用与应用一致的侧栏、顶栏和内容容器；五个真实类别之间可切换。表单字段采用高可读标签/说明/控件分层，配置成功、加载和错误状态不得只靠颜色表达。
- **项目文件弹窗**：保持标题栏 + 当前项目路径 + 搜索/计数 + 可滚动树 + 底部快捷键提示的窗口结构。文件行可展开目录、选择文件并打开上下文菜单；搜索无结果、目录加载中、读取错误均有可读反馈。预览和查找由真实操作入口连接到右侧检查器。
- **扩展市场**：页面导航与其他页面保持同一像素系统；市场来源管理在侧栏，主区提供搜索、过滤、数量、刷新和插件卡片。卡片要体现来源、描述、安装/启用/授权状态及可用操作；加载、操作错误、无匹配结果都纳入原型。

### 8.3 原型与源码同步规则

每次更新原型先检查对应 React 页面/组件的真实能力和现有状态；交互演示可用假数据，但操作名、状态、层级须与源码一致。设计稿不能反向成为功能已实现的证据。源码实现发生变化时，应同步更新本表与相应 HTML；尚未支持的设想标成“未来方向”，不得混入当前页面演示。

---

## 9. 反 AI-slop 检查项（v3）

- ❌ 任何 `border-radius`（含 `50%` 圆形点）
- ❌ 模糊阴影（一切阴影必须是 `Npx Npx 0 0` 硬偏移）
- ❌ `backdrop-filter` / `blur()`
- ❌ `color-mix()` 连续色混合
- ❌ 渐变背景（像素字体白名单外的 dither 棋盘格除外）
- ❌ 平滑缓动（`cubic-bezier`/`ease`；一律 `steps()`）
- ❌ emoji 作为功能图标
- ❌ 中文正文使用像素字体
- ✅ 硬边 2px 框 + 偏移阴影 + bevel
- ✅ 方形状态点
- ✅ 用真实文案和功能名
