[English](README.md) | [简体中文](README.zh-CN.md) | [日本語](README.ja.md) | **한국어**

# ![Code Wave](build/icon-source/32px.png) Code Wave

**하나의 데스크톱에서 여러 모델로 병렬 개발하기**

[![Code Wave 제품 소개 영상 보기](assets/code-wave-promo-poster.png)](assets/code-wave-promo.mp4)

*44초 영어 제품 소개 영상 · 포스터를 클릭하면 MP4가 재생됩니다.*

Code Wave는 macOS용 AI 코딩 도우미입니다. 한 모델로 계획하고 다른 모델로 구현한 뒤 대화 옆에서 Git 변경 사항을 검토하세요. 기존 계정이나 OpenAI 호환 서비스를 연결할 수 있습니다.

macOS 13+ · Apple Silicon · 0.1.0-beta.1 · [MIT](LICENSE)

## Code Wave의 특징

- 역할별로 공급자를 선택하고 한 세션에서만 Build와 Plan 모델을 바꿀 수 있습니다.
- 기능을 개발하는 동안 별도 작업 공간에서 버그를 수정하세요.
- 계획, 파일, 변경 사항, 웹 미리보기를 한 창에서 확인하세요.

## 빠른 시작

Node.js 24와 npm으로 소스에서 실행하세요. 아래 명령은 프로젝트에 고정된 arm64 Bun(1.3.14 이상)을 사용합니다. DMG에는 Bun이 포함됩니다.

~~~sh
git clone https://github.com/scar1900/code-wave.git
cd code-wave
npm ci
export PATH="$PWD/node_modules/@oven/bun-darwin-aarch64/bin:$PATH"
npm run dev
~~~

1. **Settings → Models**에서 공급자를 추가한 후 API 키를 입력하거나 OpenAI Codex에 로그인하세요. 기본 모델을 선택하고 저장하세요.
2. 로컬 Git 프로젝트를 열고 **Plan**에서 “테마 설정 위치를 찾아 다크 모드 전환 기능의 구현 계획과 수정할 파일, 테스트를 알려 줘”라고 요청하세요.
3. 수정을 요청하거나 계획을 승인하세요. 구현 후 변경 사항을 확인하고 테스트하세요.

## 지원 공급자

| 연결 방식 | 공급자 |
| --- | --- |
| API Key | Anthropic, OpenAI, OpenRouter, Google, DeepSeek, xAI, OpenCode Go |
| API Key | Alibaba Coding Plan, Kimi Code, MiniMax (China), Xiaomi Token Plan (China), Zhipu Coding Plan |
| OAuth | OpenAI Codex |
| 사용자 지정 주소 | OpenAI-compatible |

## 모델 라우팅

모델 목록과 역할 설정은 모든 프로젝트에서 공유합니다. **Role routing**에서 커밋은 빠른 모델에, 계획은 추론 모델에 맡겨 보세요. 모델과 비용은 요금제에 따라 다릅니다.

| 역할 | 용도 예시 |
| --- | --- |
| Default | 코딩 및 이미지 입력 |
| Smol | 간단한 수정과 커밋 |
| Slow | 복잡한 분석 |
| Plan | 계획 및 설계 |
| Task | 병렬 하위 작업 |
| Reviewer | 코드 리뷰 |
| browser-use | 브라우저 작업 |

## 병렬 작업 공간

같은 프로젝트에서 새 세션을 열어 수정에는 격리된 복사본을, 조사에는 읽기 전용을 선택하세요. 변경 사항을 검토한 후 **Merge changes**를 선택합니다. 하위 에이전트 동시 실행 한도는 기본 3개(1~16개)이며 초과 작업은 대기합니다.

## 추가 기능

파일, 폴더, 이미지를 붙여 넣고 세션 재개, 프로젝트 보관, 결정 사항 기록 기능을 이용하세요. 마켓플레이스에서 스킬을 관리하고 기존 스킬도 재사용합니다. MCP 설정은 `~/.codewave/mcp.json`에 있습니다. 자동 압축 기준은 60%, 70%, 80%이며 캐시 최적화 효과는 공급자에 따라 다릅니다.

## 개인정보 및 권한

API 키는 macOS 키체인에 저장하고 OAuth 인증 정보는 SDK가 따로 관리합니다. 프롬프트, 코드, 첨부 파일, 도구 결과가 공급자나 외부 도구에 전송될 수 있습니다. 일부 작업은 승인을 요청하며 YOLO는 승인을 건너뜁니다. 작업 공간 격리는 보안 샌드박스가 아닙니다.

## 개발

~~~sh
npm run typecheck
npm run lint
npm test
npm run build
npm run dist
~~~

## 기여 및 라이선스

[oh-my-pi](https://github.com/can1357/oh-my-pi)는 에이전트 실행, 도구, 압축을 담당합니다. Code Wave는 데스크톱 UI, 모델 관리, 작업 공간 조정과 승인 화면을 제공합니다.

[기여 가이드](CONTRIBUTING.md) · [아키텍처](ARCHITECTURE.md) · [보안](SECURITY.md) · [릴리스 노트](CHANGELOG.md) · [타사 고지](THIRD_PARTY_NOTICES.md)
