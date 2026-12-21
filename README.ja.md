[English](README.md) | [简体中文](README.zh-CN.md) | **日本語** | [한국어](README.ko.md)

# ![Code Wave](build/icon-source/32px.png) Code Wave

**ひとつのデスクトップで、複数のモデルと並行開発。**

[![Code Wave の製品紹介動画を見る](assets/code-wave-promo-poster.png)](assets/code-wave-promo.mp4)

*44 秒の英語版製品紹介 · ポスターをクリックすると MP4 を再生します。*

Code Wave は macOS 用の AI コーディングアシスタントです。モデルごとに計画と実装を分担し、会話の横で Git の差分を確認できます。お使いのアカウントや OpenAI 互換のサービスを接続できます。

macOS 13+ · Apple Silicon · 0.1.0-beta.1 · [MIT](LICENSE)

## Code Wave の特長

- 役割ごとにプロバイダーを選択し、セッション単位で Build と Plan を変更できます。
- 機能開発と並行して、独立した作業コピーで不具合を修正できます。
- 計画、ファイル、差分、Web プレビューをひとつの画面で確認できます。

## クイックスタート

Node.js 24 と npm でソースから起動します。以下では指定の arm64 版 Bun（1.3.14 以上）を使用します。DMG には Bun が同梱されます。

~~~sh
git clone https://github.com/scar1900/code-wave.git
cd code-wave
npm ci
export PATH="$PWD/node_modules/@oven/bun-darwin-aarch64/bin:$PATH"
npm run dev
~~~

1. **Settings → Models** でプロバイダーを追加し、API キーの入力または OpenAI Codex へのログイン後、既定のモデルを選んで保存します。
2. ローカルの Git プロジェクトを開き、**Plan** で「テーマの保存場所を調べ、ダークモード切り替えの実装案と変更するファイルやテストを教えて」と依頼します。
3. 修正を依頼するか、計画を承認します。実装後に差分を確認し、テストを実行します。

## 対応プロバイダー

| 接続方法 | プロバイダー |
| --- | --- |
| API Key | Anthropic, OpenAI, OpenRouter, Google, DeepSeek, xAI, OpenCode Go |
| API Key | Alibaba Coding Plan, Kimi Code, MiniMax (China), Xiaomi Token Plan (China), Zhipu Coding Plan |
| OAuth | OpenAI Codex |
| カスタム接続先 | OpenAI-compatible |

## モデルの割り当て

モデル一覧と設定は全プロジェクトで共通です。**Role routing** でコミットには高速モデル、計画には推論モデルなどを割り当てます。利用できるモデルと料金は契約により異なります。

| 役割 | 用途の例 |
| --- | --- |
| Default | 実装と画像入力 |
| Smol | 小さな変更とコミット |
| Slow | 複雑な分析 |
| Plan | 計画と設計 |
| Task | 並行サブタスク |
| Reviewer | コードレビュー |
| browser-use | ブラウザー操作 |

## 並行作業

同じプロジェクトで新しいセッションを開き、編集には独立した作業コピー、調査には読み取り専用を選びます。差分を確認してから **Merge changes** を選択します。サブエージェントは既定で最大 3 件（1～16 件）まで同時に実行され、残りは順番を待ちます。

## その他の機能

ファイル、フォルダー、画像の貼り付け、セッション再開、プロジェクトのアーカイブ、決定事項の記憶に対応します。マーケットプレイスでスキルを管理し、既存のスキルも再利用できます。MCP は `~/.codewave/mcp.json` で設定します。自動圧縮は 60%、70%、80% から選べます。キャッシュ最適化の効果はプロバイダーによって異なります。

## プライバシーと権限

API キーは macOS キーチェーンに保存し、OAuth 認証情報は SDK が別途管理します。入力、コード、添付ファイル、ツールの結果はプロバイダーや外部ツールに送信される場合があります。一部の操作では承認が求められ、YOLO では省略されます。独立した作業コピーはサンドボックスではありません。

## 開発

~~~sh
npm run typecheck
npm run lint
npm test
npm run build
npm run dist
~~~

## 貢献とライセンス

[oh-my-pi](https://github.com/can1357/oh-my-pi) がエージェントの実行、ツール、圧縮を担い、Code Wave がデスクトップ UI、モデル管理、作業領域の調整、承認画面を提供します。

[貢献ガイド](CONTRIBUTING.md) · [アーキテクチャ](ARCHITECTURE.md) · [セキュリティ](SECURITY.md) · [リリースノート](CHANGELOG.md) · [第三者の権利表記](THIRD_PARTY_NOTICES.md)
