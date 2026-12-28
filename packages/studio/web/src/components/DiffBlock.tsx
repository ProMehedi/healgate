interface DiffBlockProps {
  diff: string;
}

export function DiffBlock({ diff }: DiffBlockProps) {
  const lines = diff.split('\n').map((text, idx) => ({
    id: `d-${idx}-${text.slice(0, 12)}`,
    text,
  }));

  return (
    <pre
      className="max-h-72 overflow-auto rounded-xl border p-3 font-mono text-xs leading-relaxed"
      style={{
        background: 'var(--hg-code-bg)',
        borderColor: 'var(--hg-border-strong)',
        color: '#cbd5e1',
      }}
    >
      {lines.map((line) => {
        let cls = 'text-slate-400';
        if (line.text.startsWith('+') && !line.text.startsWith('+++')) {
          cls = 'bg-emerald-500/15 text-emerald-300';
        } else if (line.text.startsWith('-') && !line.text.startsWith('---')) {
          cls = 'bg-rose-500/15 text-rose-300';
        } else if (line.text.startsWith('@@')) {
          cls = 'text-sky-300';
        }
        return (
          <div key={line.id} className={`px-1 ${cls}`}>
            {line.text || ' '}
          </div>
        );
      })}
    </pre>
  );
}
