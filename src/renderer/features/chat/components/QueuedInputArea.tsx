import { useState } from "react";
import { createSendMessageInput } from "../send-message";
import { useChatStore, type QueuedMessage } from "../chat-store";

export function QueuedInputArea() {
  const queuedMessages = useChatStore((s) => s.queuedMessages);
  const dequeueMessage = useChatStore((s) => s.dequeueMessage);
  const updateQueuedMessage = useChatStore((s) => s.updateQueuedMessage);
  const appPhase = useChatStore((s) => s.appPhase);

  const [sendingId, setSendingId] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);

  async function handleSendNow(msg: QueuedMessage) {
    const text = msg.text.trim();
    if ((!text && !msg.images?.length) || sendingId) return;
    const st = useChatStore.getState();
    const handle = st.activeSessionHandle;
    if (!handle) return;
    const sendInput = createSendMessageInput({
      text,
      images: msg.images,
      appPhase: "streaming",
      streamingBehavior: "steer",
    });
    if (!sendInput) return;
    setSendingId(msg.id);
    setSendError(null);
    try {
      const result = await window.codeWave.sendMessage(handle, sendInput);
      if (!result.ok) {
        setSendError(result.reason);
        return;
      }
      // 若回合在请求期间结束，ChatPage 的 queue-flush 可能已取出并 append 过这条消息；
      // 仍在队列中才出队+append，避免重复气泡。
      const after = useChatStore.getState();
      if (after.queuedMessages.some((m) => m.id === msg.id)) {
        after.dequeueMessage(msg.id);
        after.appendUserMessage(text);
      }
    } finally {
      setSendingId(null);
    }
  }
  if (appPhase !== "streaming" || queuedMessages.length === 0) return null;

  return (
    <div className="queue-area" role="region" aria-label="排队消息">
      {queuedMessages.map((msg, index) => (
        <div key={msg.id} className="queue-item">
          <div className="queue-head">
            <span className="queue-status">
              <span className="queue-pulse" />
              排队中
            </span>
            <span className="queue-pos">#{index + 1}</span>
            <span className="queue-auto">
              {index === 0 ? "本轮完成后自动发送" : "自动发送"}
            </span>
            <button
              type="button"
              className="queue-send-now"
              disabled={sendingId !== null || (!msg.text.trim() && !msg.images?.length)}
              onClick={() => void handleSendNow(msg)}
            >
              {sendingId === msg.id ? "发送中…" : "立即发送"}
            </button>
            <button
              className="queue-cancel"
              aria-label="取消排队"
              onClick={() => dequeueMessage(msg.id)}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="3 6 5 6 21 6" />
                <path d="M19 6l-2 14a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2L5 6" />
                <path d="M10 11v6M14 11v6" />
                <path d="M9 6V4a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2" />
              </svg>
            </button>
          </div>
          <textarea
            className="queue-textarea"
            value={msg.text}
            onChange={(e) => updateQueuedMessage(msg.id, e.target.value)}
            placeholder="排队内容…"
            rows={2}
          />
        </div>
      ))}
      {sendError ? (
        <div className="queue-send-error" role="alert">
          {sendError}
        </div>
      ) : null}
    </div>
  );
}