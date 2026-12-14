import { useId } from 'react';

export interface BarItem {
  label: string;
  value: number;
}

/**
 * Gráfico de barras horizontais em HTML/CSS (sem biblioteca). Acessível: o título é o nome do grupo,
 * cada linha traz rótulo e valor em texto, e a barra é decorativa (aria-hidden). Assim o gráfico
 * não depende de cor nem de leitura visual da largura.
 */
export function BarList({
  title,
  items,
  format,
  emptyLabel = 'Sem dados no período.',
}: {
  title: string;
  items: BarItem[];
  format: (value: number) => string;
  emptyLabel?: string;
}) {
  const id = useId();
  const max = Math.max(0, ...items.map((i) => i.value));
  return (
    <section className="chart-card" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`} className="chart-card__title">{title}</h3>
      {items.length === 0 || max === 0 ? (
        <p className="chart-card__empty">{emptyLabel}</p>
      ) : (
        <ul className="bar-list">
          {items.map((item) => {
            const pct = max > 0 ? Math.round((item.value / max) * 100) : 0;
            return (
              <li key={item.label} className="bar-list__row">
                <div className="bar-list__head">
                  <span className="bar-list__label">{item.label}</span>
                  <span className="bar-list__value">{format(item.value)}</span>
                </div>
                <div className="bar-list__track" aria-hidden="true">
                  <div className="bar-list__fill" style={{ width: `${pct}%` }} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function KpiTile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="kpi">
      <span className="kpi__label">{label}</span>
      <strong className="kpi__value">{value}</strong>
      {hint ? <span className="kpi__hint">{hint}</span> : null}
    </div>
  );
}

/** Aviso para indicador sem acesso ao módulo de origem. Não mostra dados. */
export function NoAccessCard({ title, module }: { title: string; module: string }) {
  return (
    <section className="chart-card chart-card--muted" aria-label={title}>
      <h3 className="chart-card__title">{title}</h3>
      <p className="chart-card__empty">Sem permissão para ver {module} nesta conta.</p>
    </section>
  );
}
