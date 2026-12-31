import React, { useState, useEffect } from 'react';
import { Dialog } from '../../../../../core/ui';
import { Dialogs } from '@wailsio/runtime';
import { LuUpload as Upload, LuFileText as FileText, LuCircleCheck as CheckCircle2, LuCircleAlert as AlertCircle, LuLoaderCircle as Loader2, LuX as X, LuArrowRight as ArrowRight, LuTable as Table } from 'react-icons/lu';
import * as ExportService from '../../../bindings/github.com/kodahq-cloud/db/internal/services/exportservice';
import * as SchemaService from '../../../bindings/github.com/kodahq-cloud/db/internal/services/schemaservice';
import { ImportRequest, ColumnMapping } from '../../../bindings/github.com/kodahq-cloud/db/internal/services/models';
import { useConnectionStore } from '../../stores/useConnectionStore';

export interface ImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  connectionId: string;
  database: string;
  schema: string;
  table: string;
  onImportComplete?: () => void;
}

export const ImportModal: React.FC<ImportModalProps> = ({
  isOpen,
  onClose,
  connectionId,
  database,
  schema,
  table,
  onImportComplete,
}) => {
  const [filePath, setFilePath] = useState<string>('');
  const [delimiter, setDelimiter] = useState<string>(',');
  const [hasHeader, setHasHeader] = useState<boolean>(true);
  const [useNativeCopy, setUseNativeCopy] = useState<boolean>(true);
  const [onConflictDoNothing, setOnConflictDoNothing] = useState<boolean>(false);
  const [overridingSystemValue, setOverridingSystemValue] = useState<boolean>(false);

  const [step, setStep] = useState<'select' | 'mapping' | 'done'>('select');
  const [previewColumns, setPreviewColumns] = useState<string[]>([]);
  const [previewRows, setPreviewRows] = useState<string[][]>([]);
  const [tableColumns, setTableColumns] = useState<string[]>([]);
  const [mappings, setMappings] = useState<Record<string, string>>({}); // fileCol -> tableCol

  React.useEffect(() => {
    if (isOpen) {
      setStep('select');
      setFilePath('');
      setPreviewColumns([]);
      setPreviewRows([]);
      setMappings({});
    }
  }, [isOpen, table]);

  const connections = useConnectionStore((s) => s.connections);
  const activeDriver = connections.find((c) => c.id === connectionId)?.driver || '';
  const isSchemaless = activeDriver === 'qdrant' || activeDriver === 'mongodb' || activeDriver === 'elasticsearch';

  const [loading, setLoading] = useState<boolean>(false);
  const [importing, setImporting] = useState<boolean>(false);
  const [result, setResult] = useState<{ rows: number; ms: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && connectionId && table) {
      SchemaService.GetTableStructure(connectionId, database, schema, table)
        .then((struct) => {
          if (struct && struct.columns) {
            setTableColumns(struct.columns.map((c) => c.name));
          }
        })
        .catch((err) => console.warn('Failed to fetch table structure:', err));
    }
  }, [isOpen, connectionId, database, schema, table]);

  if (!isOpen) return null;

  const handleBrowseFile = async () => {
    try {
      const rawChosen = await Dialogs.OpenFile({
        Title: `Select File to Import into ${table}`,
        CanChooseFiles: true,
        AllowsMultipleSelection: false,
        Filters: [
          { DisplayName: 'Supported Files (*.csv, *.tsv, *.txt, *.json, *.jsonl)', Pattern: '*.csv;*.tsv;*.txt;*.json;*.jsonl;*.ndjson' },
          { DisplayName: 'Delimited Files (*.csv, *.tsv, *.txt)', Pattern: '*.csv;*.tsv;*.txt' },
          { DisplayName: 'JSON / JSONL Files (*.json, *.jsonl, *.ndjson)', Pattern: '*.json;*.jsonl;*.ndjson' },
          { DisplayName: 'All Files (*.*)', Pattern: '*.*' },
        ],
      });
      const chosen = Array.isArray(rawChosen) ? rawChosen[0] : rawChosen;
      if (chosen && typeof chosen === 'string' && chosen.trim()) {
        const trimmed = chosen.trim();
        setFilePath(trimmed);
        if (trimmed.toLowerCase().endsWith('.tsv')) {
          setDelimiter('\t');
        }
      }
    } catch (e: any) {
      console.warn('OpenFile dialog error:', e);
    }
  };

  const handlePreviewFile = async () => {
    if (!filePath.trim()) {
      setError('Please choose a file to import.');
      return;
    }
    setError(null);
    setLoading(true);

    try {
      const preview = await ExportService.PreviewImportFile(filePath.trim(), delimiter, hasHeader);
      if (preview) {
        const cols = preview.columns || [];
        const safeRows: string[][] = (preview.rows || []).map((r) => r || []);
        setPreviewColumns(cols);
        setPreviewRows(safeRows);

        // Auto map matching column names (case-insensitive); for schemaless engines, auto-map new payload fields 1:1
        const initialMap: Record<string, string> = {};
        cols.forEach((fCol) => {
          const matched = tableColumns.find(
            (tCol) => tCol.toLowerCase() === fCol.toLowerCase()
          );
          if (matched) {
            initialMap[fCol] = matched;
          } else {
            initialMap[fCol] = isSchemaless ? fCol : '';
          }
        });
        setMappings(initialMap);
        setStep('mapping');
      }
    } catch (e: any) {
      setError(e?.message || String(e) || 'Failed to preview file');
    } finally {
      setLoading(false);
    }
  };

  const handleExecuteImport = async () => {
    setError(null);
    setImporting(true);

    try {
      const mappingList: ColumnMapping[] = Object.entries(mappings)
        .filter(([_, tCol]) => tCol !== '')
        .map(([fCol, tCol]) => ({
          fileColumn: fCol,
          tableColumn: tCol,
        }));

      if (mappingList.length === 0) {
        throw new Error('Please map at least one file column to a table column.');
      }

      const lowerPath = filePath.trim().toLowerCase();
      const fmt =
        lowerPath.endsWith('.jsonl') || lowerPath.endsWith('.ndjson')
          ? 'jsonl'
          : lowerPath.endsWith('.json')
          ? 'json'
          : 'csv';
      const req: ImportRequest = {
        connectionId,
        database,
        schema,
        table,
        filePath: filePath.trim(),
        format: fmt,
        delimiter,
        hasHeader,
        mappings: mappingList,
        ...(activeDriver === 'postgres'
          ? {
              useNativeCopy: useNativeCopy && !onConflictDoNothing,
              onConflict: onConflictDoNothing ? 'do_nothing' : '',
              overridingSystemValue,
            }
          : {}),
      } as ImportRequest;

      const res = await ExportService.ImportFileToTable(req);
      if (res) {
        setResult({
          rows: res.rowsImported,
          ms: res.elapsedMs,
        });
        setStep('done');
        if (onImportComplete) {
          onImportComplete();
        }
      }
    } catch (e: any) {
      setError(e?.message || String(e) || 'Import failed');
    } finally {
      setImporting(false);
    }
  };

  return (
    <Dialog open={isOpen} onClose={onClose} closeOnBackdrop={false} overlayClassName="z-50 bg-black/60 backdrop-blur-xs" className="w-full max-w-2xl rounded-xl border border-border bg-surface shadow-2xl text-foreground max-h-[85vh]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border px-5 py-4 bg-elevated">
          <div className="flex items-center gap-2.5">
            <div className="flex size-8 items-center justify-center rounded-lg bg-success/10 text-success">
              <Upload className="size-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-foreground">
                Import Data Wizard — {table}
              </h2>
              <p className="text-xs text-muted-foreground">
                Target: <span className="text-primary">{database}</span> / <span className="text-warning">{schema || 'public'}</span>
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-muted-foreground hover:bg-elevated hover:text-foreground transition-colors"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          {step === 'select' && (
            <div className="space-y-4">
              <div>
                <label className="block font-medium text-foreground mb-1.5">Source File</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="/path/to/data.csv"
                    value={filePath}
                    onChange={(e) => setFilePath(e.target.value)}
                    className="flex-1 rounded-lg border border-border bg-elevated px-3 py-2 text-foreground outline-hidden focus:border-primary"
                  />
                  <button
                    type="button"
                    onClick={handleBrowseFile}
                    className="rounded-lg border border-border bg-elevated px-3 py-2 text-foreground hover:bg-hover transition-colors"
                  >
                    Browse...
                  </button>
                </div>
              </div>

              {(() => {
                const lp = filePath.trim().toLowerCase();
                return lp.endsWith('.json') || lp.endsWith('.jsonl') || lp.endsWith('.ndjson');
              })() ? (
                <div className="flex items-center gap-2 rounded-lg border border-primary/30 bg-primary-hover/10 p-3 text-primary">
                  <FileText className="size-4 shrink-0" />
                  <div>
                    <span className="font-semibold">
                      {filePath.trim().toLowerCase().endsWith('.jsonl') || filePath.trim().toLowerCase().endsWith('.ndjson')
                        ? 'JSONL Format Detected'
                        : 'JSON Format Detected'}
                    </span>
                    <p className="text-label opacity-80 mt-0.5">
                      Column keys will be automatically extracted from the JSON object fields.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-4 rounded-lg border border-border bg-elevated/50 p-3">
                  <div>
                    <label className="block text-muted-foreground mb-1">Delimiter</label>
                    <select
                      value={delimiter}
                      onChange={(e) => setDelimiter(e.target.value)}
                      className="w-full rounded border border-border bg-surface px-2 py-1.5 text-foreground outline-hidden focus:border-primary"
                    >
                      <option value=",">Comma (,)</option>
                      <option value=";">Semicolon (;)</option>
                      <option value="&#9;">Tab (\t)</option>
                    </select>
                  </div>
                  <div className="flex items-center pt-5">
                    <label className="flex items-center gap-2 cursor-pointer text-foreground">
                      <input
                        type="checkbox"
                        checked={hasHeader}
                        onChange={(e) => setHasHeader(e.target.checked)}
                        className="rounded border-border bg-surface text-accent-blue focus:ring-0"
                      />
                      <span>First row is header</span>
                    </label>
                  </div>
                </div>
              )}

              {activeDriver === 'postgres' && (
                <div className="rounded-lg border border-border bg-elevated/50 p-3 space-y-2">
                  <div className="text-label font-semibold text-accent-cyan-soft uppercase tracking-wider">
                    PostgreSQL Import Options
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer text-foreground">
                    <input
                      type="checkbox"
                      checked={useNativeCopy && !onConflictDoNothing}
                      disabled={onConflictDoNothing}
                      onChange={(e) => setUseNativeCopy(e.target.checked)}
                      className="rounded border-border bg-surface text-accent-cyan focus:ring-0"
                    />
                    <span>Use native COPY FROM STDIN (fastest, disabled if ON CONFLICT is active)</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer text-foreground">
                    <input
                      type="checkbox"
                      checked={onConflictDoNothing}
                      onChange={(e) => setOnConflictDoNothing(e.target.checked)}
                      className="rounded border-border bg-surface text-accent-cyan focus:ring-0"
                    />
                    <span>ON CONFLICT DO NOTHING (skip duplicate rows)</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer text-foreground">
                    <input
                      type="checkbox"
                      checked={overridingSystemValue}
                      onChange={(e) => setOverridingSystemValue(e.target.checked)}
                      className="rounded border-border bg-surface text-accent-cyan focus:ring-0"
                    />
                    <span>OVERRIDING SYSTEM VALUE (for GENERATED ALWAYS AS IDENTITY)</span>
                  </label>
                </div>
              )}
            </div>
          )}

          {step === 'mapping' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="font-medium text-foreground">Map File Columns to Table Columns</span>
                <button
                  type="button"
                  onClick={() => setStep('select')}
                  className="text-primary hover:underline text-label"
                >
                  &larr; Choose different file
                </button>
              </div>

              {/* Mapping table */}
              <div className="rounded-lg border border-border overflow-hidden">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-elevated text-muted-foreground border-b border-border">
                    <tr>
                      <th className="py-2 px-3">File Column</th>
                      <th className="py-2 px-3 w-8 text-center">&rarr;</th>
                      <th className="py-2 px-3">Destination Column ({table})</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {previewColumns.map((fCol) => (
                      <tr key={fCol} className="hover:bg-elevated/50">
                        <td className="py-2 px-3 font-mono text-foreground">{fCol}</td>
                        <td className="py-2 px-3 text-center text-muted-foreground">
                          <ArrowRight className="size-3.5 mx-auto" />
                        </td>
                        <td className="py-2 px-3">
                          <select
                            value={mappings[fCol] || ''}
                            onChange={(e) =>
                              setMappings((prev) => ({ ...prev, [fCol]: e.target.value }))
                            }
                            className="w-full rounded border border-border bg-surface px-2 py-1 text-foreground outline-hidden focus:border-primary"
                          >
                            <option value="">[ Do not import / Skip ]</option>
                            {isSchemaless && !tableColumns.some((tCol) => tCol.toLowerCase() === fCol.toLowerCase()) && (
                              <option value={fCol}>+ New field: {fCol}</option>
                            )}
                            {tableColumns.map((tCol) => (
                              <option key={tCol} value={tCol}>
                                {tCol}
                              </option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Data Preview */}
              {previewRows.length > 0 && (
                <div>
                  <label className="block font-medium text-muted-foreground mb-1.5">
                    Data Preview (First {previewRows.length} rows)
                  </label>
                  <div className="rounded-lg border border-border overflow-x-auto max-h-36">
                    <table className="w-full text-left text-label border-collapse font-mono">
                      <thead className="bg-elevated text-muted-foreground border-b border-border">
                        <tr>
                          {previewColumns.map((col, idx) => (
                            <th key={idx} className="py-1.5 px-2.5 whitespace-nowrap">
                              {col}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {previewRows.map((r, rIdx) => (
                          <tr key={rIdx} className="hover:bg-elevated/30">
                            {r.map((c, cIdx) => (
                              <td key={cIdx} className="py-1 px-2.5 whitespace-nowrap text-foreground">
                                {c}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {activeDriver === 'postgres' && (
                <div className="rounded-lg border border-border bg-elevated/50 p-3 space-y-2">
                  <div className="text-label font-semibold text-accent-cyan-soft uppercase tracking-wider">
                    PostgreSQL Import Options
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer text-foreground">
                    <input
                      type="checkbox"
                      checked={useNativeCopy && !onConflictDoNothing}
                      disabled={onConflictDoNothing}
                      onChange={(e) => setUseNativeCopy(e.target.checked)}
                      className="rounded border-border bg-surface text-accent-cyan focus:ring-0"
                    />
                    <span>Use native COPY FROM STDIN (fastest, disabled if ON CONFLICT is active)</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer text-foreground">
                    <input
                      type="checkbox"
                      checked={onConflictDoNothing}
                      onChange={(e) => setOnConflictDoNothing(e.target.checked)}
                      className="rounded border-border bg-surface text-accent-cyan focus:ring-0"
                    />
                    <span>ON CONFLICT DO NOTHING (skip duplicate rows)</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer text-foreground">
                    <input
                      type="checkbox"
                      checked={overridingSystemValue}
                      onChange={(e) => setOverridingSystemValue(e.target.checked)}
                      className="rounded border-border bg-surface text-accent-cyan focus:ring-0"
                    />
                    <span>OVERRIDING SYSTEM VALUE (for GENERATED ALWAYS AS IDENTITY)</span>
                  </label>
                </div>
              )}
            </div>
          )}

          {step === 'done' && result && (
            <div className="flex flex-col items-center justify-center py-6 text-center space-y-3">
              <div className="flex size-12 items-center justify-center rounded-full bg-success/10 text-success">
                <CheckCircle2 className="size-6" />
              </div>
              <h3 className="text-sm font-semibold text-foreground">Import Completed Successfully!</h3>
              <p className="text-xs text-muted-foreground max-w-sm">
                Successfully inserted <span className="font-semibold text-success">{result.rows.toLocaleString()}</span> rows into <code className="text-foreground bg-elevated px-1.5 py-0.5 rounded">{table}</code> in {result.ms}ms.
              </p>
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2.5 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-destructive">
              <AlertCircle className="size-4 shrink-0 mt-0.5" />
              <div className="break-all">
                <p className="font-medium">Error</p>
                <p className="text-label opacity-80 mt-0.5">{error}</p>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2.5 border-t border-border bg-elevated px-5 py-3">
          {step === 'select' && (
            <>
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg px-4 py-1.5 font-medium text-muted-foreground hover:bg-elevated hover:text-foreground transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={loading || !filePath.trim()}
                onClick={handlePreviewFile}
                className="flex items-center gap-1.5 rounded-lg bg-primary px-4 py-1.5 font-medium text-white hover:bg-primary-hover disabled:opacity-50 transition-colors shadow-sm"
              >
                {loading ? (
                  <>
                    <Loader2 className="size-3.5 animate-spin" />
                    <span>Inspecting...</span>
                  </>
                ) : (
                  <>
                    <span>Next: Map Columns</span>
                    <ArrowRight className="size-3.5" />
                  </>
                )}
              </button>
            </>
          )}

          {step === 'mapping' && (
            <>
              <button
                type="button"
                disabled={importing}
                onClick={() => setStep('select')}
                className="rounded-lg px-4 py-1.5 font-medium text-muted-foreground hover:bg-elevated hover:text-foreground transition-colors"
              >
                Back
              </button>
              <button
                type="button"
                disabled={importing}
                onClick={handleExecuteImport}
                className="flex items-center gap-1.5 rounded-lg bg-accent-emerald-strong px-4 py-1.5 font-medium text-white hover:bg-success disabled:opacity-50 transition-colors shadow-sm"
              >
                {importing ? (
                  <>
                    <Loader2 className="size-3.5 animate-spin" />
                    <span>Importing Rows...</span>
                  </>
                ) : (
                  <>
                    <Upload className="size-3.5" />
                    <span>Start Batch Import</span>
                  </>
                )}
              </button>
            </>
          )}

          {step === 'done' && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg bg-primary px-4 py-1.5 font-medium text-white hover:bg-primary-hover transition-colors"
            >
              Done
            </button>
          )}
        </div>
      </Dialog>
  );
};

