const LABELS: Record<string, string> = {
  active: 'Ativo',
  inactive: 'Inativo',
  suspended: 'Suspenso',
  closed: 'Encerrado',
  accepted: 'Aceito',
  open: 'Em aberto',
  won: 'Ganha',
  lost: 'Perdida',
};

export function StatusBadge({ status }: { status: string }) {
  return <span className={`badge badge--${status}`}>{LABELS[status] ?? status}</span>;
}
