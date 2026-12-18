// 在 agent 工具层强制执行主/子代理通信协议。
import type { ExtensionFactory } from "@oh-my-pi/pi-coding-agent";
import { getPromptOverrides } from "./prompt-overrides.js";

const agentCommsProtocol: ExtensionFactory = api => {
	const inFlightSubagents = new Set<string>();

	api.events.on("task:subagent:lifecycle", (payload: unknown) => {
		if (!payload || typeof payload !== "object" || !("id" in payload) || !("status" in payload)) return;

		const { id, status } = payload;
		if (typeof id !== "string" || typeof status !== "string") return;

		if (status === "started") {
			inFlightSubagents.add(id);
		} else if (["completed", "failed", "aborted"].includes(status)) {
			inFlightSubagents.delete(id);
		}
	});

	api.on("tool_call", event => {
		if (event.toolName !== "irc") return;
		const input = event.input as Record<string, unknown>;
		if (input.op !== "send") return;
		const msg = String(input.message ?? "");
		if (msg.length > 2000) {
			return {
				block: true,
				reason:
					"irc 只用于简短协调（≤2000 字符），长消息已被协议拦截。报告/发现/长内容必须通过终态 yield 的 result.data 回传（结果会自动交付主代理，无需也不应贴进 irc）；共享文件用 local:// URI。",
			};
		}
	});

	api.on("tool_call", event => {
		if (event.toolName !== "irc") return;
		const input = event.input as Record<string, unknown>;
		if (input.op !== "send") return;
		const msg = String(input.message ?? "");
		if (/^(\{|\[)|(^|\n)#{1,3} |(^|\n)(Critical|Important|Minor|Findings?|发现|报告|审查结果)[:：]/m.test(msg)) {
			return {
				block: true,
				reason: "irc 只用于简短协调。检测到报告格式——请用终态 yield 的 result.data 回传。结果会自动交付主代理。",
			};
		}
	});

	api.on("tool_call", event => {
		if (event.toolName !== "irc") return;
		const input = event.input as Record<string, unknown>;
		if (input.op !== "send") return;
		const msg = String(input.message ?? "");
		if (msg.length <= 200) return;
		if (/报告|findings|审查结果|结果发我|发给我|回传|结构化输出|schema 校验失败/i.test(msg) && inFlightSubagents.size > 0) {
			return {
				block: true,
				reason: `子代理结果会在其 yield 时自动交付，无需索要。当前有 ${inFlightSubagents.size} 个子代理在途。等待用 job poll；irc 只用于协调性问题（文件冲突、决策分叉）。`,
			};
		}
	});

	api.on("tool_call", event => {
		if (event.toolName !== "task") return;
		const contract = getPromptOverrides().subagentChangedFiles?.contract;
		if (!contract || contract.trim().length === 0) return;
		const input = event.input as Record<string, unknown>;

		const containsMarker = (value: unknown): boolean =>
			typeof value === "string" &&
			(value.includes("<code-wave-changed-files>") ||
				value.includes("</code-wave-changed-files>"));

		if (containsMarker(input.context) || containsMarker(input.task)) return;

		if (Array.isArray(input.tasks)) {
			const alreadyMarked = input.tasks.some(task =>
				containsMarker((task as Record<string, unknown> | null)?.task),
			);
			if (alreadyMarked) return;

			const context = typeof input.context === "string" ? input.context : "";
			return {
				input: {
					...input,
					context: `${context}\n\n${contract}`,
				},
			};
		}

		if (typeof input.task === "string") {
			return {
				input: {
					...input,
					task: `${input.task}\n\n${contract}`,
				},
			};
		}

		return undefined;
	});

	api.on("tool_result", event => {
		if (event.toolName !== "irc") return;
		const input = event.input as Record<string, unknown>;
		if (input.op !== "wait") return;
		const fullText = event.content
			.map(content => (content.type === "text" ? content.text : ""))
			.join("");
		if (/no message|timed? ?out|超时/i.test(fullText)) {
			return {
				content: [
					...event.content,
					{ type: "text", text: "\n(协议提示：等子代理结果请用 job poll，irc wait 只用于协调回复。)" },
				],
			};
		}
	});

	api.on("tool_result", event => {
		if (event.toolName !== "irc") return;
		const input = event.input as Record<string, unknown>;
		if (input.op !== "send") return;
		const fullText = event.content
			.map(content => (content.type === "text" ? content.text : ""))
			.join("");
		if (/failed/i.test(fullText)) {
			return {
				content: [
					...event.content,
					{
						type: "text",
						text: "\n(failed 含义：对端已终止/无 session/注入失败；不等于需要重发报告。子代理 yield 结果会自动交付，无需手动回传。)",
					},
				],
			};
		}
	});

	api.events.on("task:subagent:lifecycle", (payload: unknown) => {
		if (!payload || typeof payload !== "object" || !("id" in payload) || !("status" in payload)) return;

		const { id, status } = payload;
		if (typeof id !== "string" || typeof status !== "string") return;
		if (["completed", "failed", "aborted"].includes(status)) {
			try {
				api.sendMessage(
					{
						customType: "agent-comms-protocol",
						content: `子代理 ${id} 已 ${status}，结果已自动交付。`,
						display: false,
						attribution: "agent",
					},
					{ triggerTurn: true, deliverAs: "steer" },
				);
			} catch {
				// sendMessage 在非 idle 状态下安全忽略；静默吞错。
			}
		}
	});
};

export default agentCommsProtocol;
