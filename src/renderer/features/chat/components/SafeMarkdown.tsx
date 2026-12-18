import { isValidElement, memo, type ReactNode } from "react";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import { useInspectorStore } from "@renderer/features/inspector/inspector-store";
import {
  normalizeInspectorPath,
  inspectorPathFromActivePlanFilePath,
} from "@renderer/features/inspector/inspector-paths";
import { useChatStore } from "../chat-store";
import { CodeBlock } from "./CodeBlock";
import { MermaidBlock } from "./MermaidBlock";

function allowLocalUrlTransform(value: string): string | null | undefined {
  if (
    value.startsWith("local://") ||
    value.startsWith("local:/") ||
    value.startsWith("file://")
  ) {
    return value;
  }
  return defaultUrlTransform(value);
}

function readCodeChildren(children: ReactNode): string {
  if (typeof children === "string") return children.replace(/\n$/, "");
  if (Array.isArray(children)) {
    return children.map((child) => readCodeChildren(child)).join("");
  }
  if (isValidElement<{ children?: ReactNode }>(children)) {
    return readCodeChildren(children.props.children);
  }
  return "";
}

function localPathFromHref(href: string): string | null {
  if (href.startsWith("#") || /^https?:\/\//i.test(href)) return null;

  let path: string;
  if (href.startsWith("local://") || href.startsWith("local:/")) {
    const mapped = inspectorPathFromActivePlanFilePath(href);
    if (mapped === null) return null;
    path = mapped;
  } else if (href.startsWith("file://")) {
    try {
      const url = new URL(href);
      if (url.protocol !== "file:" || url.host) return null;
      path = decodeURIComponent(url.pathname);
      path = path.replace(/^\/([A-Za-z]:\/)/, "$1");
    } catch {
      return null;
    }
  } else if (/^[A-Za-z]:[\\/]/.test(href) || href.startsWith("/")) {
    path = href;
  } else if (/^[A-Za-z][A-Za-z\d+.-]*:/.test(href)) {
    return null;
  } else {
    path = href;
  }

  // Strip query/fragment suffixes (e.g. src/foo.ts?foo=1 or src/foo.ts#L40).
  path = path.split(/[?#]/, 1)[0];

  // Strip trailing :lineNumber (e.g., src/foo.ts:40 → src/foo.ts). Markdown
  // file references commonly append a line number; the file reader would
  // otherwise look for a literal "foo.ts:40" and report "File not found".
  path = path.replace(/:\d+$/, "");

  return path || null;
}

export const SafeMarkdown = memo(
  function SafeMarkdown({ markdown, className }: { markdown: string; className?: string }) {
    return (
      <div className={className ?? "message-markdown"}>
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          urlTransform={allowLocalUrlTransform}
          components={{
            a: ({ href, children, onClick, ...props }) => {
              const filePath = href ? localPathFromHref(href) : null;
              const isHttpLink = !!href && /^https?:\/\//i.test(href);

              return (
                <a
                  {...props}
                  href={href}
                  target={filePath || isHttpLink ? undefined : "_blank"}
                  rel={filePath || isHttpLink ? undefined : "noreferrer"}
                  className="message-link"
                  onClick={(event) => {
                    onClick?.(event);
                    if (event.defaultPrevented) return;

                    if (isHttpLink && href) {
                      // Open http/https links in the web preview instead of a
                      // new browser window/tab.
                      event.preventDefault();
                      const inspector = useInspectorStore.getState();
                      inspector.openInspector();
                      inspector.openWebPreview(href);
                      return;
                    }

                    if (!filePath) return;

                    // Always prevent default for project file links so they never
                    // open a blank browser window/modal when validation fails.
                    event.preventDefault();

                    const projectPath = useChatStore.getState().projectPath;
                    if (!projectPath) return;

                    const normalized = normalizeInspectorPath(projectPath, filePath);
                    if (!normalized) return;

                    const inspector = useInspectorStore.getState();
                    inspector.openInspector();
                    if (/\.html?$/i.test(normalized)) {
                      inspector.openLocalHtmlPreview({ projectPath, filePath: normalized });
                    } else {
                      inspector.openFilePreview({ projectPath, filePath: normalized });
                    }
                  }}
                >
                  {children}
                </a>
              );
            },
            table: ({ ...props }) => (
              <div className="message-table-scroll">
                <table {...props} />
              </div>
            ),
            pre: ({ children }) => {
              const child = Array.isArray(children) ? children[0] : children;
              if (isValidElement<{ className?: string; children?: ReactNode }>(child)) {
                const className = child.props.className;
                const language = className?.replace(/^language-/, "") ?? null;
                const code = readCodeChildren(child.props.children);
                if (language === "mermaid") {
                  return <MermaidBlock code={code} />;
                }
                return <CodeBlock code={code} language={language} />;
              }
              return <pre>{children}</pre>;
            },
            code: ({ className, children, ...props }) =>
              className?.startsWith("language-") ? (
                <code className={className} {...props}>{children}</code>
              ) : (
                <code className="message-inline-code" {...props}>{children}</code>
              ),
          }}
        >
          {markdown}
        </ReactMarkdown>
      </div>
    );
  },
  (prev, next) => prev.markdown === next.markdown && prev.className === next.className,
);
