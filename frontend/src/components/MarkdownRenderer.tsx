import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

interface MarkdownRendererProps {
  content: string;
  onSelectCitation?: (citationIndex: number) => void;
}

function renderWithCitations(
  children: React.ReactNode,
  onSelectCitation?: (citationIndex: number) => void,
): React.ReactNode {
  return React.Children.map(children, (child) => {
    if (typeof child === 'string') {
      const parts = child.split(/(\[\d+\])/g);
      return parts.map((part, idx) => {
        const match = /^\[(\d+)\]$/.exec(part);
        if (match) {
          const num = Number(match[1]);
          return (
            <button
              key={`cit-${idx}-${num}`}
              type="button"
              onClick={() => onSelectCitation?.(num)}
              title={`View source [${num}]`}
              className="mx-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded-md bg-indigo-500/15 px-1.5 text-[11px] font-semibold text-indigo-600 ring-1 ring-indigo-500/30 transition hover:bg-indigo-600 hover:text-white dark:bg-indigo-500/20 dark:text-indigo-300 dark:ring-indigo-400/30 dark:hover:bg-indigo-500/40 cursor-pointer align-baseline"
            >
              {num}
            </button>
          );
        }
        return part;
      });
    }
    if (React.isValidElement<{ children?: React.ReactNode }>(child) && child.props?.children) {
      return React.cloneElement(child, {
        children: renderWithCitations(child.props.children, onSelectCitation),
      });
    }
    return child;
  });
}

export function MarkdownRenderer({ content, onSelectCitation }: MarkdownRendererProps) {
  return (
    <div className="prose prose-sm max-w-none leading-relaxed text-slate-800 dark:prose-invert dark:text-slate-200 prose-headings:font-semibold prose-a:text-indigo-600 dark:prose-a:text-cyan-400 prose-code:rounded prose-code:bg-slate-100 prose-code:px-1.5 prose-code:py-0.5 prose-code:text-indigo-700 dark:prose-code:bg-white/5 dark:prose-code:text-cyan-300 prose-pre:border prose-pre:border-slate-200 prose-pre:bg-slate-900 prose-pre:text-slate-100 dark:prose-pre:border-white/10 dark:prose-pre:bg-[#0b0e14]">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          p: ({ children }) => <p className="mb-3 last:mb-0">{renderWithCitations(children, onSelectCitation)}</p>,
          li: ({ children }) => <li className="my-1">{renderWithCitations(children, onSelectCitation)}</li>,
          td: ({ children }) => (
            <td className="border border-slate-200 px-2.5 py-1.5 dark:border-white/10">
              {renderWithCitations(children, onSelectCitation)}
            </td>
          ),
          th: ({ children }) => (
            <th className="border border-slate-200 bg-slate-100 px-2.5 py-1.5 text-left font-medium dark:border-white/10 dark:bg-white/5">
              {children}
            </th>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
