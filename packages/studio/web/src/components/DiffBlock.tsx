import { Highlight, themes } from 'prism-react-renderer';
import type { ResolvedTheme } from '../theme';

interface DiffBlockProps {
  diff: string;
  theme: ResolvedTheme;
  language?: 'tsx' | 'typescript' | 'javascript';
  maxHeightClass?: string;
}

/**
 * GitHub-style unified diff renderer with real Prism syntax highlighting
 * for the underlying code tokens plus theme-adaptive +/- row tinting.
 */
export function DiffBlock({
  diff,
  theme,
  language = 'tsx',
  maxHeightClass = 'max-h-72',
}: DiffBlockProps) {
  const prismTheme = theme === 'dark' ? themes.oneDark : themes.github;
  const rawLines = diff.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');

  let seq = 0;
  const parsed = rawLines.map((raw) => {
    seq += 1;
    const isHunk = raw.startsWith('@@');
    const isHeader =
      raw.startsWith('diff --git ') ||
      raw.startsWith('index ') ||
      raw.startsWith('--- ') ||
      raw.startsWith('+++ ');
    const isAdd = !isHeader && raw.startsWith('+');
    const isDel = !isHeader && raw.startsWith('-');
    const marker = isAdd ? '+' : isDel ? '-' : raw.startsWith(' ') ? ' ' : '';
    const code = isAdd || isDel || raw.startsWith(' ') ? raw.slice(1) : raw;
    return {
      id: `d-${seq}-${raw.slice(0, 12)}`,
      raw,
      code,
      marker,
      isHunk,
      isHeader,
      isAdd,
      isDel,
    };
  });

  return (
    <div
      className={`${maxHeightClass} overflow-auto rounded-xl border font-mono text-[0.76rem] leading-[1.6]`}
      style={{
        background: 'var(--hg-code-surface)',
        borderColor: 'var(--hg-border-strong)',
      }}
    >
      <div className="min-w-max py-2">
        {parsed.map((line) => {
          if (line.isHunk) {
            return (
              <div
                key={line.id}
                className="px-3 py-1 font-mono text-[0.72rem]"
                style={{
                  background: 'var(--hg-accent-soft)',
                  color: 'var(--hg-accent-text)',
                }}
              >
                {line.raw}
              </div>
            );
          }

          if (line.isHeader) {
            return (
              <div
                key={line.id}
                className="px-3 py-0.5 font-mono text-[0.72rem] font-semibold"
                style={{ color: 'var(--hg-text-2)' }}
              >
                {line.raw}
              </div>
            );
          }

          const rowBg = line.isAdd
            ? 'var(--hg-pass-soft)'
            : line.isDel
              ? 'var(--hg-fail-soft)'
              : undefined;
          const markerColor = line.isAdd
            ? 'var(--hg-pass)'
            : line.isDel
              ? 'var(--hg-fail)'
              : 'var(--hg-muted)';
          const gutterBorder = line.isAdd
            ? '2px solid var(--hg-pass)'
            : line.isDel
              ? '2px solid var(--hg-fail)'
              : '2px solid transparent';

          return (
            <div
              key={line.id}
              className="flex whitespace-pre pr-4"
              style={{ background: rowBg, borderInlineStart: gutterBorder }}
            >
              <span
                aria-hidden="true"
                className="inline-block w-7 shrink-0 select-none text-center font-semibold"
                style={{ color: markerColor }}
              >
                {line.marker || ' '}
              </span>
              <Highlight theme={prismTheme} code={line.code || ' '} language={language}>
                {({ tokens, getTokenProps }) => {
                  const rowTokens = tokens[0] ?? [];
                  let col = 0;
                  return (
                    <span>
                      {rowTokens.map((token) => {
                        col += token.content.length;
                        return (
                          <span
                            key={`dt-${line.id}-${col}-${token.types[0] ?? 'p'}`}
                            {...getTokenProps({ token })}
                          />
                        );
                      })}
                    </span>
                  );
                }}
              </Highlight>
            </div>
          );
        })}
      </div>
    </div>
  );
}
