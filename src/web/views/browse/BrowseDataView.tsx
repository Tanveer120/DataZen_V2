import { AppShell } from "../layouts/AppShell.js";
import { Badge, EmptyState, SurfacePanel } from "../components/Primitives.js";
import { esc } from "../html.js";
import { formatCellValue } from "../../../server/domain/dates/dateFormat.js";
import type { DataSourceColumnRow, DataSourceRow } from "../../../server/repositories/dataSourceRepo.js";

export function BrowseDataView(props: {
  sources: DataSourceRow[];
  selected?: DataSourceRow | null;
  columns?: DataSourceColumnRow[];
  sampleColumns?: string[];
  sampleRows?: Record<string, unknown>[];
  sampleRequested?: boolean;
  canSample?: boolean;
  canCreate?: boolean;
  csrfToken?: string;
  username?: string;
}) {
  return AppShell({
    title: "Browse Data",
    csrfToken: props.csrfToken,
    username: props.username,
    children: (
      <div class="space-y-4">
        <div class="flex items-center justify-between">
          <div>
            <h1 class="text-xl font-bold text-[var(--ink-900)]">Browse Data</h1>
            <p class="text-sm text-[var(--ink-500)]">
              Explore DBA-approved tables &amp; views, inspect schemas, and preview sample rows.
            </p>
          </div>
          {props.canCreate ? (
            <a
              href="/reports/new"
              class="px-3 py-1.5 rounded-lg dz-btn-primary text-xs font-medium"
            >
              + New Report
            </a>
          ) : null}
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-4 gap-4">
          <SurfacePanel title="Approved Data Sources">
            {props.sources.length === 0 ? (
              <EmptyState title="No data sources" description="Ask an admin to register a table or view." />
            ) : (
              <ul class="space-y-1 text-xs">
                {props.sources.map((s) => (
                  <li>
                    <a
                      href={`/browse/${esc(s.sourceId)}`}
                      class={`block px-2.5 py-2 rounded border ${
                        props.selected?.sourceId === s.sourceId
                          ? "border-[var(--accent-600)] bg-[var(--surface-sunken)] font-semibold"
                          : "border-transparent hover:bg-[var(--surface-sunken)]"
                      }`}
                    >
                      <div>{esc(s.displayName)}</div>
                      <div class="font-mono text-[var(--ink-500)]">
                        {esc(s.oracleOwner)}.{esc(s.oracleName)}
                      </div>
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </SurfacePanel>

          <div class="lg:col-span-3 space-y-4">
            {!props.selected ? (
              <SurfacePanel>
                <EmptyState
                  title="Select a data source"
                  description="Choose any table or view on the left to inspect its columns and preview 20 sample rows."
                />
              </SurfacePanel>
            ) : (
              <>
                <SurfacePanel title={`Schema: ${props.selected.displayName} (${props.selected.oracleOwner}.${props.selected.oracleName})`}>
                  <table class="w-full text-xs text-left border-collapse">
                    <thead>
                      <tr class="border-b border-[var(--border)] text-[var(--ink-500)] uppercase">
                        <th class="py-1.5 pr-3">Column</th>
                        <th class="py-1.5 pr-3">Oracle Type</th>
                        <th class="py-1.5 pr-3">DataZen Type</th>
                        <th class="py-1.5">Nullable</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(props.columns ?? []).map((c) => (
                        <tr class="border-b border-[var(--border)]">
                          <td class="py-1.5 pr-3 font-mono font-medium">{esc(c.columnName)}</td>
                          <td class="py-1.5 pr-3 font-mono text-[var(--ink-500)]">{esc(c.oracleDataType)}</td>
                          <td class="py-1.5 pr-3">
                            <Badge tone="neutral">{esc(c.dataxDataType)}</Badge>
                          </td>
                          <td class="py-1.5">{c.isNullable ? "Yes" : "No"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </SurfacePanel>

                <SurfacePanel title="Sample Preview (First 20 Rows)">
                  {!props.sampleRequested && (!props.sampleRows || props.sampleRows.length === 0) ? (
                    <div class="flex items-center justify-between gap-4 py-2 text-xs text-[var(--ink-600)]">
                      <span>Sample data is not queried automatically. Request a 20-row sample preview (audited).</span>
                      {props.canSample ? (
                        <a
                          href={`/browse/${esc(props.selected.sourceId)}?sample=1`}
                          class="px-3 py-1.5 rounded-lg dz-btn-primary text-xs font-medium shrink-0"
                        >
                          Load 20 Sample Rows
                        </a>
                      ) : null}
                    </div>
                  ) : !props.sampleRows || props.sampleRows.length === 0 ? (
                    <EmptyState title="Empty table" description="No rows returned." />
                  ) : (
                    <div class="overflow-x-auto max-h-96 border border-[var(--border)] rounded">
                      <table class="w-full text-xs text-left border-collapse">
                        <thead class="bg-[var(--surface-sunken)] sticky top-0">
                          <tr>
                            {(props.sampleColumns ?? []).map((col) => (
                              <th class="px-2.5 py-1.5 border-b border-[var(--border)] font-mono">{esc(col)}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {props.sampleRows.map((row) => (
                            <tr class="border-b border-[var(--border)]">
                              {(props.sampleColumns ?? []).map((col) => (
                                <td class="px-2.5 py-1 font-mono">
                                  {esc(formatCellValue(row[col]))}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </SurfacePanel>
              </>
            )}
          </div>
        </div>
      </div>
    ),
  });
}
