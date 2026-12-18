import type { ReactNode } from "react";

export function StatusBar({ leading }: { leading?: ReactNode }) {

  return (
    <header className="topbar">
      <div className="topbar-leading">{leading}</div>
    </header>
  );
}
