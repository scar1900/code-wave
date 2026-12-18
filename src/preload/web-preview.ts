import { ipcRenderer } from "electron";
import { IPC_CHANNELS } from "@shared/contracts/ipc";

type PickerState = {
  enabled: boolean;
  clickListener: ((event: MouseEvent) => void) | null;
  cursorStyle: HTMLStyleElement | null;
};

const previewIdArg = process.argv.find((arg) => arg.startsWith("--code-wave-preview-id="));
const previewId = previewIdArg?.slice("--code-wave-preview-id=".length) ?? "";

const state: PickerState = {
  enabled: false,
  clickListener: null,
  cursorStyle: null,
};

function removePicker(): void {
  if (state.clickListener) {
    document.removeEventListener("click", state.clickListener, true);
    state.clickListener = null;
  }
  state.cursorStyle?.remove();
  state.cursorStyle = null;
  state.enabled = false;
}

function enablePicker(): void {
  if (state.enabled || previewId.length === 0) return;
  const clickListener = (event: MouseEvent): void => {
    event.preventDefault();
    event.stopPropagation();
    ipcRenderer.send(IPC_CHANNELS.webPreviewElementClick, {
      previewId,
      x: event.clientX,
      y: event.clientY,
    });
  };
  const cursorStyle = document.createElement("style");
  cursorStyle.textContent = "* { cursor: crosshair !important; }";
  document.documentElement.appendChild(cursorStyle);
  document.addEventListener("click", clickListener, true);
  state.clickListener = clickListener;
  state.cursorStyle = cursorStyle;
  state.enabled = true;
}

ipcRenderer.on(IPC_CHANNELS.webPreviewSetPicker, (_event, payload: unknown) => {
  const enabled =
    payload !== null &&
    typeof payload === "object" &&
    "enabled" in payload &&
    payload.enabled === true;
  if (enabled) {
    enablePicker();
  } else {
    removePicker();
  }
});

window.addEventListener("pagehide", removePicker, { once: true });
