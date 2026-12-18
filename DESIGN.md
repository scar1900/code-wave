# Design

## Source of truth
Draft · 2026-12-17 · 夜航电台。产品结构依据 README.zh-CN.md、src/renderer/features/{chat/ChatPage,navigation/ProjectFilesModal,environment/EnvironmentPanel,inspector/RightInspector,settings/SettingsPage,marketplace/MarketplacePage}.tsx 和 i18n/locales/zh-CN。视觉规范由 code-wave-ui/brand-spec.md 维护，四个 HTML 是评审样例。

## Brand
安静的深海工作台。波形标、灯塔和方格信号是识别物；工作区的真实状态比装饰重要。

## Product goals
用户能直接看到正在操作的项目、会话和改动，分辨只读规划与执行，从文件预览返回原任务。无需学习游戏术语，不新增 IDE 或终端。

## Personas and jobs
面向长期阅读中英混排、在多个会话间切换的 macOS 开发者：检查工具、批准操作、查看 diff、配置模型与安装插件。

## Information architecture
项目和会话 → 对话与输入 → 环境或检查器；项目文件浮层。设置的通用、Skill 来源、MCP、模型和 Harness，以及扩展市场均可返回会话。components.html 仅是状态样本。

## Design principles
正文保持安静，触点像实体按键。插画只出现在外围和空状态。危险、审批和等待均使用文字加形状。

## Visual language
见 brand-spec.md v3。夜间靛蓝、日间雾蓝；4px 节奏，硬边、阶梯轮廓和无模糊投影。短标签可用像素字，正文 15px 系统字体，路径等宽。

## Components
保留 ProjectRail、Composer、ProjectFilesModal、RightInspector、SettingsScaffold 与 MarketplaceGrid 的职责。共享色值、键帽、下拉在 assets/pixel.css；页面局部风格内联。按钮有悬停、按压、焦点、禁用；选择项保留勾选或边标。

## Accessibility
以 WCAG AA 正文对比度为目标，Tab 可见焦点，Esc 关闭浮层。图标按钮有名称，装饰隐藏，保留字体抗锯齿；减少动态时取消入场和闪烁。

## Responsive behavior
桌面优先，1440 和 1280 检查三栏，窄窗先让出环境栏，保证输入和长路径可读。列表和内容独立滚动，操作不只靠悬停发现。

## Interaction states
加载用方格和状态字；空搜索允许修改查询；离线或失败说明原因并保留输入；安装成功更新操作，处理中防重复；审批不能隐式同意。

## Content voice
用动作加对象，如「注入当前会话」。标出真实路径、状态与限制。无装饰性假日志。

## Implementation constraints
静态 HTML 使用演示数据，图形本地加载。生产端沿用 React 和 CSS，原生文件选择器由系统绘制。评审截图覆盖两种主题、文件搜索和预览、设置、市场与组件场景。第 05 组演示排队时立即发送，第 08 组从不同状态进入主窗口的子代理会话。

## Open questions
- [ ] 产品评审：夜间主题仅为设计稿默认，正式客户端是否继续默认跟随系统？
