import type { ReactNode } from 'react';

/** Barra de busca e filtros. Os campos são controlados pela página. */
export function Toolbar({ children, label }: { children: ReactNode; label: string }) {
  return (
    <form className="toolbar" role="search" aria-label={label} onSubmit={(e) => e.preventDefault()}>
      {children}
    </form>
  );
}

export function SortControl({
  sort,
  dir,
  options,
  onSort,
}: {
  sort: string;
  dir: 'asc' | 'desc';
  options: Record<string, string>;
  onSort: (sort: string, dir: 'asc' | 'desc') => void;
}) {
  return (
    <div className="toolbar__sort">
      <label htmlFor="ordenacao">Ordenar por</label>
      <select id="ordenacao" value={sort} onChange={(e) => onSort(e.target.value, dir)}>
        {Object.entries(options).map(([value, label]) => (
          <option key={value} value={value}>{label}</option>
        ))}
      </select>
      <button
        type="button"
        className="btn btn--ghost btn--small"
        onClick={() => onSort(sort, dir === 'asc' ? 'desc' : 'asc')}
        aria-label={dir === 'asc' ? 'Ordem crescente, mudar para decrescente' : 'Ordem decrescente, mudar para crescente'}
      >
        {dir === 'asc' ? '↑ Crescente' : '↓ Decrescente'}
      </button>
    </div>
  );
}
