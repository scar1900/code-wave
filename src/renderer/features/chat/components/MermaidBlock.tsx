import { useEffect, useRef, useState, useId } from "react";
import { CodeBlock } from "./CodeBlock";

let mermaidPromise: Promise<typeof import("mermaid")> | null = null;

function getMermaid() {
  if (!mermaidPromise) {
    mermaidPromise = import("mermaid").then((mod) => {
      mod.default.initialize({
        startOnLoad: false,
        securityLevel: "sandbox",
        theme: "dark",
        suppressErrorRendering: true,
      });
      return mod;
    });
  }
  return mermaidPromise;
}

export function MermaidBlock({ code }: { code: string }) {
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const uniqueId = useId();

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const { default: mermaid } = await getMermaid();
        const renderId = `mermaid-${uniqueId}-${crypto.randomUUID()}`;
        const { svg } = await mermaid.render(renderId, code);
        if (!cancelled) setSvg(svg);
      } catch (err) {
        if (!cancelled) setError(String(err));
        document
          .querySelectorAll('[id^="d"][style*="display: none"]')
          .forEach((el) => el.remove());
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [code, uniqueId]);

  if (error) {
    return <CodeBlock code={code} language="mermaid" />;
  }

  if (!svg) {
    return <div className="mermaid-loading">Rendering diagram...</div>;
  }

  return (
    <div
      className="mermaid-block"
      ref={containerRef}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
