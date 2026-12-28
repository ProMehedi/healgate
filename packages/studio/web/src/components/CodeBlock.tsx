import { Check, Copy } from 'lucide-react';
import { Highlight, themes } from 'prism-react-renderer';
import { useState } from 'react';
import type { ResolvedTheme } from '../theme';

interface CodeBlockProps {
  code: string;
  language?: 'tsx' | 'typescript' | 'javascript' | 'bash' | 'json';
  theme: ResolvedTheme;
  maxHeightClass?: string;
}

export function CodeBlock({
  code,
  language = 'typescript',
  theme,
  maxHeightClass = 'max-h-[480px]',
}: CodeBlockProps) {
  const [copied, setCopied] = useState(false);
  const prismTheme = theme === 'dark' ? themes.oneDark : themes.github;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API may be blocked in restricted contexts
    }
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={handleCopy}
        aria-label={copied ? 'Copied spec code' : 'Copy spec code'}
        className="absolute top-3 right-3 z-10 inline-flex items-center gap-1 rounded-md border px-2 py-1 font-mono text-[0.6875rem] font-medium transition"
        style={{
          background: 'var(--hg-surface)',
          borderColor: 'var(--hg-border-strong)',
          color: copied ? 'var(--hg-pass)' : 'var(--hg-text-2)',
        }}
      >
        {copied ? (
          <>
            <Check aria-hidden="true" className="h-3 w-3" />
            Copied
          </>
        ) : (
          <>
            <Copy aria-hidden="true" className="h-3 w-3" />
            Copy
          </>
        )}
      </button>

      <Highlight theme={prismTheme} code={code.replace(/\n$/, '')} language={language}>
        {({ className, style, tokens, getLineProps, getTokenProps }) => (
          <pre
            className={`${className} ${maxHeightClass} overflow-auto py-4 pr-20 pl-0 font-mono text-[0.78rem] leading-[1.65]`}
            style={{
              ...style,
              backgroundColor: 'var(--hg-code-surface)',
              margin: 0,
            }}
          >
            <code>
              {(() => {
                let lineNum = 0;
                return tokens.map((line) => {
                  lineNum += 1;
                  const currentLine = lineNum;
                  const lineKey = `l-${currentLine}-${line
                    .map((t) => t.content)
                    .join('')
                    .slice(0, 16)}`;
                  const lineProps = getLineProps({ line });
                  let col = 0;
                  return (
                    <div
                      key={lineKey}
                      {...lineProps}
                      className={`${lineProps.className ?? ''} table-row`}
                    >
                      <span
                        aria-hidden="true"
                        className="table-cell select-none pr-4 pl-4 text-right tabular-nums opacity-40"
                        style={{ color: 'var(--hg-muted)', inlineSize: '3rem' }}
                      >
                        {currentLine}
                      </span>
                      <span className="table-cell whitespace-pre">
                        {line.map((token) => {
                          col += token.content.length;
                          const tokenKey = `t-${currentLine}-${col}-${token.types[0] ?? 'p'}`;
                          return <span key={tokenKey} {...getTokenProps({ token })} />;
                        })}
                      </span>
                    </div>
                  );
                });
              })()}
            </code>
          </pre>
        )}
      </Highlight>
    </div>
  );
}
