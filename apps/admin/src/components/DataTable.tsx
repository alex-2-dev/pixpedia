import { useMemo, useState, type ReactNode } from 'react';

export interface Column<T> {
  key: string;
  label: string;
  /** Valeur utilisée pour le tri et l'export CSV. */
  value?: (row: T) => string | number | null | undefined;
  render?: (row: T) => ReactNode;
  sortable?: boolean;
  /** Masquée sur petit écran. */
  wide?: boolean;
}

const BOM = String.fromCharCode(0xfeff);

/** Échappement CSV (séparateur `;`, lu tel quel par Excel en français). */
const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function toCsv<T>(columns: Column<T>[], rows: T[]): string {
  const head = columns.map((c) => csvCell(c.label)).join(';');
  const body = rows.map((r) =>
    columns
      .map((c) => csvCell(c.value ? c.value(r) : (r as Record<string, unknown>)[c.key]))
      .join(';'),
  );
  return `${BOM}${[head, ...body].join('\r\n')}`;
}

export function downloadCsv(name: string, csv: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

/**
 * Tableau du dashboard : tri par colonne, filtre texte, pagination et export CSV des lignes
 * filtrées. Pour les grandes listes, la pagination serveur passe par `page`/`onPage`/`total`.
 */
function valueOf<T>(c: Column<T>, r: T) {
  return c.value ? c.value(r) : ((r as Record<string, unknown>)[c.key] as string | number | null);
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  pageSize = 50,
  filterPlaceholder = 'Filtrer',
  csvName,
  empty = 'Rien à afficher.',
  server,
  testId,
}: {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string | number;
  pageSize?: number;
  filterPlaceholder?: string;
  csvName?: string;
  empty?: string;
  server?: { page: number; total: number; onPage: (page: number) => void };
  testId?: string;
}) {
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(1);

  const shown = useMemo(() => {
    const f = filter.trim().toLowerCase();
    let list = f
      ? rows.filter((r) =>
          columns.some((c) =>
            String(valueOf(c, r) ?? '')
              .toLowerCase()
              .includes(f),
          ),
        )
      : rows;
    if (sort) {
      const col = columns.find((c) => c.key === sort.key)!;
      list = [...list].sort((a, b) => {
        const x = valueOf(col, a);
        const y = valueOf(col, b);
        if (x === y) return 0;
        if (x === null || x === undefined) return 1;
        if (y === null || y === undefined) return -1;
        return (x < y ? -1 : 1) * sort.dir;
      });
    }
    return list;
  }, [rows, filter, sort, columns]);

  const pages = server
    ? Math.max(1, Math.ceil(server.total / pageSize))
    : Math.max(1, Math.ceil(shown.length / pageSize));
  const current = server ? server.page : Math.min(page, pages);
  const visible = server ? shown : shown.slice((current - 1) * pageSize, current * pageSize);
  const goto = (p: number) => (server ? server.onPage(p) : setPage(p));

  return (
    <div className="data-table" data-testid={testId}>
      <div className="data-table-tools">
        <input
          className="input"
          type="search"
          placeholder={filterPlaceholder}
          aria-label={filterPlaceholder}
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setPage(1);
          }}
        />
        <span className="muted small">
          {server ? server.total : shown.length} ligne
          {(server ? server.total : shown.length) > 1 ? 's' : ''}
        </span>
        {csvName && (
          <button
            type="button"
            className="btn btn-ghost btn-small"
            onClick={() => downloadCsv(csvName, toCsv(columns, shown))}
          >
            Export CSV
          </button>
        )}
      </div>
      <div className="data-table-scroll">
        <table>
          <thead>
            <tr>
              {columns.map((c) => (
                <th
                  key={c.key}
                  className={c.wide ? 'wide' : undefined}
                  aria-sort={
                    sort?.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined
                  }
                >
                  {c.sortable ? (
                    <button
                      type="button"
                      className="th-sort"
                      onClick={() =>
                        setSort((s) =>
                          s?.key === c.key
                            ? { key: c.key, dir: s.dir === 1 ? -1 : 1 }
                            : { key: c.key, dir: 1 },
                        )
                      }
                    >
                      {c.label}
                      {sort?.key === c.key ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}
                    </button>
                  ) : (
                    c.label
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => (
              <tr key={rowKey(r)}>
                {columns.map((c) => (
                  <td key={c.key} className={c.wide ? 'wide' : undefined}>
                    {c.render ? c.render(r) : String(valueOf(c, r) ?? '—')}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {!visible.length && <p className="muted">{empty}</p>}
      </div>
      {pages > 1 && (
        <nav className="pager" aria-label="Pages">
          <button
            type="button"
            className="btn btn-ghost btn-small"
            disabled={current <= 1}
            onClick={() => goto(current - 1)}
          >
            ‹
          </button>
          <span className="px-label">
            {current} / {pages}
          </span>
          <button
            type="button"
            className="btn btn-ghost btn-small"
            disabled={current >= pages}
            onClick={() => goto(current + 1)}
          >
            ›
          </button>
        </nav>
      )}
    </div>
  );
}
