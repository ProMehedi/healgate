interface DiffBlockProps {
  diff: string;
}

export function DiffBlock({ diff }: DiffBlockProps) {
  const lines = diff.split('\n').map((text, idx) => ({
    id: `d-${idx}-${text.slice(0, 12)}`,
    text,
  }));

  return (
    <pre className="max-h-72 overflow-auto rounded-xl border border-zinc-800 bg-zinc-950 p-3 font-mono text-xs leading-relaxed">
      {lines.map((line) => {
        let cls = 'text-zinc-400';
        if (line.text.startsWith('+') && !line.text.startsWith('+++')) {
          cls = 'bg-emerald-500/10 text-emerald-300';
        } else if (line.text.startsWith('-') && !line.text.startsWith('---')) {
          cls = 'bg-rose-500/10 text-rose-300';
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
