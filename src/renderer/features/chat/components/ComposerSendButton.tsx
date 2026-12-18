type ComposerSendButtonProps = {
  canSend: boolean;
  readingAttachments?: boolean;
  canAbort: boolean;
  isStreaming: boolean;
  onSend: () => void;
  onAbort: () => void;
  sendLabel: string;
  stopLabel: string;
};

export function ComposerSendButton(props: ComposerSendButtonProps) {
  if (props.isStreaming) {
    return (
      <div className="composer-primary-actions">
        <button className="btn-primary composer-send-queue" type="button" onClick={props.onSend} disabled={props.readingAttachments}>
          {props.sendLabel}
        </button>
        <button className="btn-primary composer-send-stop" type="button" onClick={props.onAbort}>
          {props.stopLabel}
        </button>
      </div>
    );
  }

  if (props.canAbort) {
    return (
      <button className="btn-primary composer-send-stop" type="button" onClick={props.onAbort}>
        {props.stopLabel}
      </button>
    );
  }

  return (
    <button className="btn-primary composer-send-stop" type="button" onClick={props.onSend} disabled={!props.canSend || props.readingAttachments}>
      {props.sendLabel}
      <svg aria-hidden="true" viewBox="0 0 16 16" fill="currentColor">
        <path d="M7 1h2v2h2v2h2v2h2v2h-4V7H9v8H7V7H5v2H1V7h2V5h2V3h2z" />
      </svg>
    </button>
  );
}
