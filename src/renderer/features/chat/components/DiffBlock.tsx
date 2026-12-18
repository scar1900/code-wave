import { CodeBlock } from "./CodeBlock";
import { langFromPath } from "../tool-classifier";

export function DiffBlock(input: {
  before: string;
  after: string;
  filePath?: string;
}) {
  const language = input.filePath ? langFromPath(input.filePath) : null;
  return (
    <div className="diff-block">
      <div className="diff-block-segment diff-block-removed" data-side="before">
        <CodeBlock code={input.before} language={language} />
      </div>
      <div className="diff-block-segment diff-block-added" data-side="after">
        <CodeBlock code={input.after} language={language} />
      </div>
    </div>
  );
}
