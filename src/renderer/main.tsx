import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./app/App";
import { I18nProvider } from "./i18n/I18nProvider";
import {
  MAC_TITLEBAR_HEIGHT,
  MAC_TRAFFIC_LIGHTS_GAP,
  MAC_TRAFFIC_LIGHTS_WIDTH,
  MAC_TRAFFIC_LIGHTS_X,
} from "@shared/constants/macos-titlebar";

function applyMacTitlebarShell() {
  if (window.codeWavePlatform !== "darwin") return;

  const root = document.documentElement;
  root.dataset.platform = "darwin";
  root.style.setProperty("--mac-titlebar-height", `${MAC_TITLEBAR_HEIGHT}px`);
  root.style.setProperty("--mac-traffic-lights-x", `${MAC_TRAFFIC_LIGHTS_X}px`);
  root.style.setProperty("--mac-traffic-lights-width", `${MAC_TRAFFIC_LIGHTS_WIDTH}px`);
  root.style.setProperty("--mac-traffic-lights-gap", `${MAC_TRAFFIC_LIGHTS_GAP}px`);
}

// Prevent FOUC: apply theme before first React render
const savedMode = localStorage.getItem("codewave-theme-mode");
const prefersDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
const resolvedInitialTheme =
  savedMode === "light" || savedMode === "dark"
    ? savedMode
    : prefersDark
      ? "dark"
      : "light";
document.documentElement.dataset.theme = resolvedInitialTheme;
applyMacTitlebarShell();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <I18nProvider>
      <App />
    </I18nProvider>
  </React.StrictMode>,
);
