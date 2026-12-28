import React, { useState } from 'react';
import { Dialogs } from '@wailsio/runtime';
import { Download, FileText, CheckCircle2, AlertCircle, Loader2, X } from 'lucide-react';
import * as ExportService from '../../../bindings/github.com/kodahq-cloud/db/internal/services/exportservice';
import { ExportRequest } from '../../../bindings/github.com/kodahq-cloud/db/internal/services/models';
import { useConnectionStore } from '../../stores/useConnectionStore';

export interface ExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  connectionId: string;
  database?: string;
  schema?: string;
  table?: string;
  sql?: string;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  isOpen,
  onClose,
  connectionId,
  database = '',
  schema = '',
  table = '',
  sql = '',
}) => {
  const connections = useConnectionStore((s) => s.connections);
  const activeDriver = connections.find((c) => c.id === connectionId)?.driver || '';
  const isQdrant = activeDriver === 'qdrant';
  const isElasticsearch = activeDriver === 'elasticsearch';
  const isMongo = activeDriver === 'mongodb';
  const isJsonFirst = isQdrant || isElasticsearch || isMongo;

  const [format, setFormat] = useState<'csv' | 'xlsx' | 'json' | 'jsonl' | 'ejson' | 'es_bulk' | 'markdown' | 'sql_insert'>(
    isJsonFirst ? 'jsonl' : 'csv'
  );

  React.useEffect(() => {
    if (isOpen) {
      setFormat((prev) => {
        if (isJsonFirst && (prev === 'sql_insert' || prev === 'csv')) return 'jsonl';
        if (!isJsonFirst && prev === 'jsonl') return 'csv';
        return prev;
      });
    }
  }, [isOpen, isJsonFirst]);
  const [delimiter, setDelimiter] = useState<string>(',');
  const [includeHeader, setIncludeHeader] = useState<boolean>(true);
  const [useNativeCopy, setUseNativeCopy] = useState<boolean>(true);
  const [ejsonMode, setEjsonMode] = useState<'canonical' | 'relaxed'>('canonical');
  const [filePath, setFilePath] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [result, setResult] = useState<{ rows: number; size: number; ms: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  React.useEffect(() => {
    if (isOpen) {
      setFilePath('');
      setResult(null);
      setError(null);
    }
  }, [isOpen, table]);

  if (!isOpen) return null;

  const getFileExt = (fmt: string) =>
    fmt === 'sql_insert' ? 'sql' : fmt === 'markdown' ? 'md' : fmt === 'es_bulk' ? 'ndjson' : fmt === 'ejson' ? 'ejson.json' : fmt;

  const defaultFileName = table
    ? `${table}_export.${getFileExt(format)}`
    : `export_${Date.now()}.${getFileExt(format)}`;

  const handleBrowseSaveFile = async () => {
    try {
      const ext = getFileExt(format);
      const pattern = `*.${ext}`;
      const chosen = await Dialogs.SaveFile({
        Title: 'Choose Export Destination',
        Filename: defaultFileName,
        CanCreateDirectories: true,
        Filters: [
          {
            DisplayName: `${format.toUpperCase()} Files (${pattern})`,
            Pattern: pattern,
          },
          {
            DisplayName: 'All Files (*.*)',
            Pattern: '*.*',
          },
        ],
      });
      if (chosen && typeof chosen === 'string') {
        setFilePath(chosen.trim());
      }
    } catch (e: any) {
      console.warn('SaveFile dialog error:', e);
    }
  };

  const handleExport = async () => {
    if (!filePath.trim()) {
      setError('Please choose a destination file path.');
      return;
    }
    setError(null);
    setResult(null);
    setLoading(true);

    try {
      const resolvedFormat =
        format === 'ejson' ? (ejsonMode === 'relaxed' ? 'ejson_relaxed' : 'ejson_canonical') : format;
      const req: ExportRequest = {
        connectionId,
        database,
        schema,
        table,
        sql,
        format: resolvedFormat,
        filePath: filePath.trim(),
        delimiter,
        includeHeader,
        ...(activeDriver === 'postgres' && format === 'csv' ? { useNativeCopy } : {}),
      } as ExportRequest;

      const res = await ExportService.ExportToFile(req);
      if (res) {
        setResult({
          rows: res.rowsExported,
          size: res.fileSize,
          ms: res.elapsedMs,
        });
      }
    } catch (e: any) {
      setError(e?.message || String(e) || 'Export failed');
    } finally {
      setLoading(false);
    }
  };

  const formatFileSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
      <div className="w-full max-w-lg rounded-xl border border-[var(--koda-border)] bg-[var(--koda-surface)] shadow-2xl flex flex-col overflow-hidden text-[var(--koda-text)]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--koda-border)] px-5 py-4 bg-[#1e2029]">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--koda-accent-hover)]/10 text-[var(--koda-accent)]">
              <Download className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-[var(--koda-text)]">
                Export Data {table ? `— ${table}` : sql ? '— Query Result' : ''}
              </h2>
              <p className="text-xs text-[var(--koda-text-muted)]">Export {isMongo ? 'collection' : 'table'} or query results to local disk</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-[var(--koda-text-muted)] hover:bg-[var(--koda-elevated)] hover:text-[var(--koda-text)] transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Content */}
        <div className="p-5 space-y-4 text-xs">
          {/* Format selection */}
          <div>
            <label className="block font-medium text-[var(--koda-text)] mb-1.5">Export Format</label>
            <div className="grid grid-cols-3 gap-2">
              {[
                { id: 'csv', label: 'CSV', desc: 'Delimited text' },
                { id: 'xlsx', label: 'Excel (.xlsx)', desc: 'Spreadsheet workbook' },
                { id: 'json', label: 'JSON', desc: 'Array of records' },
                {
                  id: 'jsonl',
                  label: 'JSONL',
                  desc: isQdrant
                    ? 'Qdrant Points (.jsonl)'
                    : isElasticsearch
                    ? 'Elasticsearch Documents (.jsonl)'
                    : isMongo
                    ? 'MongoDB Documents (.jsonl)'
                    : 'JSON Lines (.jsonl)',
                },
                ...(isMongo ? [{ id: 'ejson', label: 'Extended JSON', desc: 'Lossless MongoDB EJSON' }] : []),
                { id: 'markdown', label: 'Markdown', desc: 'GitHub .md table' },
                ...(isElasticsearch ? [{ id: 'es_bulk', label: 'ES Bulk NDJSON', desc: 'POST /_bulk format' }] : []),
                ...(!isJsonFirst ? [{ id: 'sql_insert', label: 'SQL INSERT', desc: 'DML batch script' }] : []),
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    setFormat(f.id as any);
                    if (filePath) {
                      const base = filePath.replace(/\.[^/.]+$/, '');
                      setFilePath(`${base}.${getFileExt(f.id)}`);
                    }
                  }}
                  className={`flex flex-col items-center justify-center rounded-lg border p-3 text-center transition-colors ${
                    format === f.id
                      ? 'border-[var(--koda-accent)] bg-[var(--koda-accent-hover)]/10 text-[var(--koda-accent)] font-medium'
                      : 'border-[var(--koda-border)] bg-[var(--koda-elevated)] text-[var(--koda-text-muted)] hover:border-zinc-600'
                  }`}
                >
                  <span className="text-sm font-semibold">{f.label}</span>
                  <span className="text-[10px] opacity-75">{f.desc}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Format-specific options */}
          {format === 'ejson' && isMongo && (
            <div className="rounded-lg border border-[var(--koda-border)] bg-[var(--koda-elevated)]/50 p-3 space-y-2">
              <div className="text-[var(--koda-text)] font-medium">Extended JSON v2 Mode</div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setEjsonMode('canonical')}
                  className={`rounded-md border px-2.5 py-2 text-left transition-colors cursor-pointer ${
                    ejsonMode === 'canonical'
                      ? 'border-emerald-500 bg-emerald-500/10 text-emerald-300'
                      : 'border-[#2a2d3a] bg-[var(--koda-surface)] text-[var(--koda-text-muted)] hover:border-zinc-600'
                  }`}
                >
                  <div className="font-semibold text-[11px]">Canonical EJSON v2</div>
                  <div className="text-[10px] opacity-80">Lossless types ($numberInt, $numberLong, $date)</div>
                </button>
                <button
                  type="button"
                  onClick={() => setEjsonMode('relaxed')}
                  className={`rounded-md border px-2.5 py-2 text-left transition-colors cursor-pointer ${
                    ejsonMode === 'relaxed'
                      ? 'border-emerald-500 bg-emerald-500/10 text-emerald-300'
                      : 'border-[#2a2d3a] bg-[var(--koda-surface)] text-[var(--koda-text-muted)] hover:border-zinc-600'
                  }`}
                >
                  <div className="font-semibold text-[11px]">Relaxed EJSON v2</div>
                  <div className="text-[10px] opacity-80">Human-readable numbers &amp; ISO-8601 dates</div>
                </button>
              </div>
            </div>
          )}

          {format === 'sql_insert' && (activeDriver === 'mysql' || activeDriver === 'mariadb') && (
            <div className="rounded-lg border border-amber-800/40 bg-amber-950/20 px-3 py-2 text-[11px] text-amber-300">
              Note: SQL INSERT exports use {activeDriver === 'mariadb' ? 'MariaDB' : 'MySQL'} quoting and hex literals (<code className="font-mono">0x...</code>). Review flavor-specific syntax (such as MariaDB <code className="font-mono">UUID</code>/sequences or MySQL 8 defaults) before importing into a different flavor.
            </div>
          )}

          {format === 'csv' && (
            <div className="grid grid-cols-2 gap-3 rounded-lg border border-[var(--koda-border)] bg-[var(--koda-elevated)]/50 p-3">
              <div>
                <label className="block text-[var(--koda-text-muted)] mb-1">Delimiter</label>
                <select
                  value={delimiter}
                  onChange={(e) => setDelimiter(e.target.value)}
                  className="w-full rounded border border-[var(--koda-border)] bg-[var(--koda-surface)] px-2 py-1.5 text-[var(--koda-text)] outline-none focus:border-[var(--koda-accent)]"
                >
                  <option value=",">Comma (,)</option>
                  <option value=";">Semicolon (;)</option>
                  <option value="&#9;">Tab (\t)</option>
                </select>
              </div>
              <div className="flex items-center pt-5">
                <label className="flex items-center gap-2 cursor-pointer text-[var(--koda-text)]">
                  <input
                    type="checkbox"
                    checked={includeHeader}
                    onChange={(e) => setIncludeHeader(e.target.checked)}
                    className="rounded border-[var(--koda-border)] bg-[var(--koda-surface)] text-blue-500 focus:ring-0"
                  />
                  <span>Include Header Row</span>
                </label>
              </div>
              {activeDriver === 'postgres' && (
                <div className="col-span-2 pt-1 border-t border-[var(--koda-border)]">
                  <label className="flex items-center gap-2 cursor-pointer text-cyan-300">
                    <input
                      type="checkbox"
                      checked={useNativeCopy}
                      onChange={(e) => setUseNativeCopy(e.target.checked)}
                      className="rounded border-[var(--koda-border)] bg-[var(--koda-surface)] text-cyan-500 focus:ring-0"
                    />
                    <span>Use PostgreSQL native COPY TO STDOUT (fast streaming)</span>
                  </label>
                </div>
              )}
            </div>
          )}

          {/* Destination file path */}
          <div>
            <label className="block font-medium text-[var(--koda-text)] mb-1.5">Destination File</label>
            <div className="flex gap-2">
              <input
                type="text"
                placeholder="/path/to/destination/file"
                value={filePath}
                onChange={(e) => setFilePath(e.target.value)}
                className="flex-1 rounded-lg border border-[var(--koda-border)] bg-[var(--koda-elevated)] px-3 py-2 text-[var(--koda-text)] outline-none focus:border-[var(--koda-accent)]"
              />
              <button
                type="button"
                onClick={handleBrowseSaveFile}
                className="rounded-lg border border-[var(--koda-border)] bg-[var(--koda-elevated)] px-3 py-2 text-[var(--koda-text)] hover:bg-[#2c2f3a] transition-colors"
              >
                Browse...
              </button>
            </div>
          </div>

          {/* Result or Error */}
          {result && (
            <div className="flex items-start gap-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-emerald-400">
              <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-medium">Export completed successfully!</p>
                <p className="text-[11px] opacity-80 mt-0.5">
                  Exported {result.rows.toLocaleString()} rows ({formatFileSize(result.size)}) in {result.ms}ms.
                </p>
              </div>
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2.5 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-rose-400">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <div className="break-all">
                <p className="font-medium">Export failed</p>
                <p className="text-[11px] opacity-80 mt-0.5">{error}</p>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2.5 border-t border-[var(--koda-border)] bg-[#1e2029] px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-4 py-1.5 font-medium text-[var(--koda-text-muted)] hover:bg-[var(--koda-elevated)] hover:text-[var(--koda-text)] transition-colors"
          >
            Close
          </button>
          <button
            type="button"
            disabled={loading || !filePath.trim()}
            onClick={handleExport}
            className="flex items-center gap-1.5 rounded-lg bg-[var(--koda-accent)] px-4 py-1.5 font-medium text-white hover:bg-[var(--koda-accent-hover)] disabled:opacity-50 transition-colors shadow-sm"
          >
            {loading ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Exporting...</span>
              </>
            ) : (
              <>
                <Download className="h-3.5 w-3.5" />
                <span>Export Now</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};

