"use client";

import { Check, Copy } from "lucide-react";
import { isValidElement, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

type AssistantMarkdownProps = {
  content: string;
  copiedLabel: string;
  copyLabel: string;
};

function nodeText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join("");
  if (isValidElement(node)) {
    const props = node.props as { children?: ReactNode };
    return nodeText(props.children);
  }
  return "";
}

function safeLink(href?: string) {
  if (!href) return null;
  if (href.startsWith("/") || href.startsWith("#")) return href;
  try {
    const url = new URL(href);
    return url.protocol === "https:" || url.protocol === "http:" ? href : null;
  } catch {
    return null;
  }
}

function CodeBlock({ children, copyLabel, copiedLabel }: { children: ReactNode; copyLabel: string; copiedLabel: string }) {
  const [copied, setCopied] = useState(false);
  const firstChild = Array.isArray(children) ? children[0] : children;
  const className = isValidElement(firstChild)
    ? String((firstChild.props as { className?: string }).className || "")
    : "";
  const language = className.match(/language-([\w-]+)/)?.[1] || "text";
  const code = nodeText(children).replace(/\n$/, "");

  async function copyCode() {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  }

  return (
    <section className="code-block" dir="ltr">
      <header>
        <span>{language}</span>
        <button type="button" onClick={() => void copyCode()} aria-label={copied ? copiedLabel : copyLabel}>
          {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
          <b>{copied ? copiedLabel : copyLabel}</b>
        </button>
      </header>
      <pre>{children}</pre>
    </section>
  );
}

export function AssistantMarkdown({ content, copyLabel, copiedLabel }: AssistantMarkdownProps) {
  return (
    <div className="markdown-body" dir="auto">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => {
            const safeHref = safeLink(href);
            return safeHref ? <a href={safeHref} target="_blank" rel="noopener noreferrer">{children}</a> : <span>{children}</span>;
          },
          blockquote: ({ children }) => <blockquote dir="auto">{children}</blockquote>,
          code: ({ className, children }) => <code className={className}>{children}</code>,
          h1: ({ children }) => <h1 dir="auto">{children}</h1>,
          h2: ({ children }) => <h2 dir="auto">{children}</h2>,
          h3: ({ children }) => <h3 dir="auto">{children}</h3>,
          li: ({ children }) => <li dir="auto">{children}</li>,
          p: ({ children }) => <p dir="auto">{children}</p>,
          pre: ({ children }) => <CodeBlock copyLabel={copyLabel} copiedLabel={copiedLabel}>{children}</CodeBlock>,
          table: ({ children }) => <div className="markdown-table-wrap" dir="auto"><table>{children}</table></div>,
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
