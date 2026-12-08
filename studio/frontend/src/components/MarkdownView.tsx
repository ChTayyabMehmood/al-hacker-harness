import { Check, Copy } from "lucide-react";
import { useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

function CodeBlock({ className, children }: { className?: string; children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const raw = String(children ?? "").replace(/\n$/, "");
  const isInline = !className && !raw.includes("\n");

  if (isInline) {
    return (
      <code className="rounded bg-[#1a1a1f] px-1.5 py-0.5 font-mono text-[0.86em] text-[#7d9bb5]">
        {children}
      </code>
    );
  }

  const lang = className?.replace(/^language-/, "") ?? "text";
  const handleCopy = () => {
    void navigator.clipboard?.writeText(raw);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="my-3 overflow-hidden rounded-lg border border-[#2b2b33] bg-[#16161b]">
      <div className="flex items-center justify-between border-b border-[#2b2b33] px-3 py-1.5 text-xs text-[#94908a]">
        <span className="font-mono">{lang}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-[#94908a] hover:bg-[#202027] hover:text-[#e9e5dd]"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-[#8fbf9f]" /> : <Copy className="h-3.5 w-3.5" />}
          <span>{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-xs leading-relaxed text-[#e9e5dd]">
        <code>{raw}</code>
      </pre>
    </div>
  );
}

export function MarkdownView({ content }: { content: string }) {
  return (
    <div className="prose-ink text-sm leading-relaxed text-[#e9e5dd]">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({ children }) => <h1 className="mb-2 mt-3 text-base font-semibold text-[#e9e5dd]">{children}</h1>,
          h2: ({ children }) => <h2 className="mb-2 mt-3 text-sm font-semibold text-[#e9e5dd]">{children}</h2>,
          h3: ({ children }) => <h3 className="mb-1.5 mt-2 text-sm font-medium text-[#d9a05b]">{children}</h3>,
          p: ({ children }) => <p className="mb-2 last:mb-0">{children}</p>,
          ul: ({ children }) => <ul className="mb-2 ml-4 list-disc space-y-1 text-[#e9e5dd]">{children}</ul>,
          ol: ({ children }) => <ol className="mb-2 ml-4 list-decimal space-y-1 text-[#e9e5dd]">{children}</ol>,
          blockquote: ({ children }) => (
            <blockquote className="my-2 border-l-2 border-[#8a6b42] pl-3 text-[#94908a]">{children}</blockquote>
          ),
          a: ({ href, children }) => (
            <a
              href={href}
              target="_blank"
              rel="noreferrer noopener"
              className="text-[#7d9bb5] underline decoration-[#7d9bb5]/40 hover:text-[#e9e5dd]"
            >
              {children}
            </a>
          ),
          table: ({ children }) => (
            <div className="my-2 overflow-x-auto rounded border border-[#2b2b33]">
              <table className="w-full border-collapse text-left text-xs">{children}</table>
            </div>
          ),
          th: ({ children }) => (
            <th className="border-b border-[#2b2b33] bg-[#202027] px-2.5 py-1.5 font-medium text-[#e9e5dd]">
              {children}
            </th>
          ),
          td: ({ children }) => <td className="border-b border-[#2b2b33]/60 px-2.5 py-1.5 text-[#e9e5dd]">{children}</td>,
          code: ({ className, children }) => <CodeBlock className={className}>{children}</CodeBlock>,
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
