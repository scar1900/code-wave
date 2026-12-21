[English](README.md) | **简体中文** | [日本語](README.ja.md) | [한국어](README.ko.md)

# ![Code Wave](build/icon-source/32px.png) Code Wave

**一个桌面，多种模型，并行编程。**

[![观看 Code Wave 产品宣传视频](assets/code-wave-promo-poster.png)](assets/code-wave-promo.mp4)

*44 秒英文产品介绍 · 点击封面播放 MP4。*

Code Wave 是一款 macOS AI 编程助手。让一个模型做规划，另一个模型写代码，在会话旁边直接审查 Git 差异。你可以使用已有的模型账号、编程套餐和兼容 OpenAI 的服务。

macOS 13+ · Apple Silicon · 0.1.0-beta.1 · [MIT](LICENSE)

## 为什么选择 Code Wave

- 按角色组合不同供应商的模型，也可以只为当前会话调整 Build 和 Plan。
- 主会话开发功能时，在隔离工作区并行修复 Bug。
- 在同一个窗口检查计划、文件、代码改动和网页预览。

## 快速上手

使用 Node.js 24 和 npm 从源码启动。以下命令选用项目锁定的 arm64 Bun（要求 ≥ 1.3.14）。DMG 安装包内置 Bun。

~~~sh
git clone https://github.com/scar1900/code-wave.git
cd code-wave
npm ci
export PATH="$PWD/node_modules/@oven/bun-darwin-aarch64/bin:$PATH"
npm run dev
~~~

1. 打开「设置 → 模型」，添加供应商，填写 API Key 或登录 OpenAI Codex。设好默认模型并保存。
2. 打开本地 Git 项目，切到 **Plan**：「找到主题设置的存储位置，给出添加深色模式开关的方案，列出要修改的文件和测试。」
3. 提出修改意见或批准计划。实现后，查看差异并运行建议的测试。

## 支持的供应商

| 接入方式 | 供应商 |
| --- | --- |
| API Key | Anthropic, OpenAI, OpenRouter, Google, DeepSeek, xAI, OpenCode Go |
| API Key | Alibaba Coding Plan, Kimi Code, MiniMax (China), Xiaomi Token Plan (China), Zhipu Coding Plan |
| OAuth | OpenAI Codex |
| 自定义地址 | OpenAI-compatible |

## 模型路由

模型目录和角色分配由所有项目共用。在「模型路由」中选择已添加的模型，例如让快速模型处理提交、推理模型负责规划。可用模型和费用取决于你的套餐。

| 角色 | 任务示例 |
| --- | --- |
| Default | 编程和视觉输入 |
| Smol | 小改动和提交 |
| Slow | 复杂分析 |
| Plan | 规划与设计 |
| Task | 并行子任务 |
| Reviewer | 代码审查 |
| browser-use | 浏览器操作 |

## 并行工作区

同一项目已有会话在运行时，新会话可选隔离工作区，在独立副本里修改代码；只想分析时可选只读。检查差异后再选择「合并改动」。会话内子代理默认最多同时运行 3 个，可设为 1–16，超出的任务会排队。

## 更多功能

支持粘贴文件、目录和图片，恢复会话、归档项目、启用项目决策记忆。可在扩展市场管理技能、复用已有技能，通过 `~/.codewave/mcp.json` 配置 MCP 服务。自动压缩阈值可选 60%、70% 或 80%。缓存增强为可选项，命中效果取决于供应商。

## 隐私与权限

供应商 API Key 存入 macOS 钥匙串，OAuth 凭据由 SDK 另行管理。提示词、代码、附件和工具结果可能发送给所选供应商或外部工具。审批模式只对部分操作请求确认，YOLO 会跳过审批。工作区隔离不等于安全沙箱。

## 开发

~~~sh
npm run typecheck
npm run lint
npm test
npm run build
npm run dist
~~~

## 参与贡献与许可证

[oh-my-pi](https://github.com/can1357/oh-my-pi) 提供代理循环、工具和上下文压缩。Code Wave 负责桌面交互、模型目录、工作区协调与审批界面。

[贡献指南](CONTRIBUTING.md) · [架构](ARCHITECTURE.md) · [安全报告](SECURITY.md) · [版本说明](CHANGELOG.md) · [第三方声明](THIRD_PARTY_NOTICES.md)
