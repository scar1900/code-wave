import type { ReactNode } from "react";

export type ToolIconProps = {
  /** Render size in px (default 14). */
  size?: number;
  className?: string;
};

function IconBase({
  size = 14,
  className,
  children,
}: ToolIconProps & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={className}
    >
      {children}
    </svg>
  );
}

/** 技能调用：闪电 / 火花。 */
export function SkillIcon(props: ToolIconProps) {
  return (
    <IconBase {...props}>
      <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
    </IconBase>
  );
}

/** MCP 调用：插头。 */
export function McpIcon(props: ToolIconProps) {
  return (
    <IconBase {...props}>
      <path d="M12 22v-5" />
      <path d="M9 8V2" />
      <path d="M15 8V2" />
      <path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z" />
    </IconBase>
  );
}

/** 终端：`>_`。 */
export function BashIcon(props: ToolIconProps) {
  return (
    <IconBase {...props}>
      <polyline points="4 17 10 11 4 5" />
      <line x1="12" x2="20" y1="19" y2="19" />
    </IconBase>
  );
}

/** 通知铃铛。 */
export function BellIcon(props: ToolIconProps) {
  return (
    <IconBase {...props}>
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </IconBase>
  );
}

/** 默认小圆点。 */
export function DotIcon(props: ToolIconProps) {
  return (
    <IconBase {...props}>
      <circle cx="12" cy="12" r="3" fill="currentColor" stroke="none" />
    </IconBase>
  );
}

/** 成功：对勾。 */
export function StatusSuccessIcon(props: ToolIconProps) {
  return (
    <IconBase {...props}>
      <path d="M20 6 9 17l-5-5" />
    </IconBase>
  );
}

/** 失败：叉。 */
export function StatusErrorIcon(props: ToolIconProps) {
  return (
    <IconBase {...props}>
      <path d="M18 6 6 18M6 6l12 12" />
    </IconBase>
  );
}
