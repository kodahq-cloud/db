import React, { useState, useEffect, useCallback } from 'react';
import { WorkspaceService } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';
import * as store$0 from '../../../bindings/github.com/kodahq-cloud/db/internal/store/models';
import { useConnectionStore } from '../../stores/useConnectionStore';
import { useWorkbenchStore } from '../../stores/useWorkbenchStore';
import { alertSuccess, alertInfo, alertError } from '../../stores/useAlertStore';
import {
  LuClock as Clock,
  LuPlay as Play,
  LuCopy as Copy,
  LuCheck as Check,
  LuSearch as Search,
  LuFilter as Filter,
  LuRefreshCw as RefreshCw,
  LuDatabase as Database,
  LuCircleArrowDown as ArrowDownCircle,
  LuFileCode as FileCode,
  LuCircleAlert as AlertCircle,
  LuCircleCheck as CheckCircle2,
  LuCircleX as XCircle,
} from 'react-icons/lu';
import { DbDriverIcon } from '../common/DbDriverIcon';

interface QueryHistoryPanelProps {
  onInsertToEditor?: (sql: string) => void;
  onExecuteQuery?: (sql: string, explicitDb?: string) => void;
}

export const QueryHistoryPanel: React.FC<QueryHistoryPanelProps> = ({
  onInsertToEditor,
  onExecuteQuery,
}) => {
  const { connections, activeConnectionId } = useConnectionStore();
  const { tabs, activeTabId } = useWorkbenchStore();

  const [history, setHistory] = useState<store$0.QueryHistoryEntry[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [filterConnId, setFilterConnId] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<'all' | 'success' | 'error' | 'cancelled'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [copiedId, setCopiedId] = useState<number | null>(null);

  const activeTab = tabs.find((t) => t.id === activeTabId);
  const currentTabConnId = activeTab?.connectionId || activeConnectionId || '';

  const loadHistory = useCallback(async () => {
    setIsLoading(true);
    try {
      // If a specific connection is selected or current active connection
      const targetConnId = filterConnId !== 'all' ? filterConnId : (currentTabConnId || connections[0]?.id || '');
      if (!targetConnId) {
        setHistory([]);
        setIsLoading(false);
        return;
      }
      const entries = await WorkspaceService.GetQueryHistory(targetConnId, 100);
      setHistory(entries || []);
    } catch (e: any) {
      console.error('Failed to load query history:', e);
    } finally {
      setIsLoading(false);
    }
  }, [filterConnId, currentTabConnId, connections]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  const handleCopySql = (id: number, sql: string) => {
    navigator.clipboard.writeText(sql).then(() => {
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    }).catch(() => {
      alertError('Failed to copy SQL to clipboard');
    });
  };

  const filteredHistory = history.filter((entry) => {
    if (filterStatus !== 'all' && entry.status !== filterStatus) {
      return false;
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const matchSql = entry.sqlText.toLowerCase().includes(q);
      const matchDb = entry.databaseName.toLowerCase().includes(q);
      const matchErr = (entry.errorMessage || '').toLowerCase().includes(q);
      return matchSql || matchDb || matchErr;
    }
    return true;
  });

  const formatTimestamp = (dateStr?: string) => {
    if (!dateStr) return '';
    try {
      const d = new Date(dateStr);
      if (isNaN(d.getTime())) return dateStr;
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    } catch {
      return dateStr;
    }
  };

  return (
    <div className="flex h-full flex-col bg-background text-foreground font-sans text-xs">
      {/* Top Filter Bar */}
      <div className="flex h-9 items-center justify-between border-b border-border px-3 bg-surface shrink-0 gap-3">
        <div className="flex items-center gap-2 flex-1 min-w-0">
          {/* Connection Filter */}
          <div className="flex items-center gap-1.5 shrink-0">
            <Database className="size-3.5 text-muted-foreground" />
            <select
              value={filterConnId}
              onChange={(e) => setFilterConnId(e.target.value)}
              className="bg-elevated text-foreground border border-border-strong rounded px-2 py-0.5 text-xs outline-hidden focus:border-primary font-mono"
            >
              <option value="all">Active Connection</option>
              {connections.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.driver.toUpperCase()})
                </option>
              ))}
            </select>
          </div>

          {/* Status Filter */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              onClick={() => setFilterStatus('all')}
              className={`px-2 py-0.5 rounded text-label font-medium transition-colors ${
                filterStatus === 'all'
                  ? 'bg-primary text-white'
                  : 'bg-elevated text-muted-foreground hover:text-foreground'
              }`}
            >
              All
            </button>
            <button
              onClick={() => setFilterStatus('success')}
              className={`px-2 py-0.5 rounded text-label font-medium transition-colors ${
                filterStatus === 'success'
                  ? 'bg-accent-emerald-strong text-white'
                  : 'bg-elevated text-muted-foreground hover:text-foreground'
              }`}
            >
              Success
            </button>
            <button
              onClick={() => setFilterStatus('error')}
              className={`px-2 py-0.5 rounded text-label font-medium transition-colors ${
                filterStatus === 'error'
                  ? 'bg-accent-rose-strong text-white'
                  : 'bg-elevated text-muted-foreground hover:text-foreground'
              }`}
            >
              Error
            </button>
          </div>

          {/* Search Box */}
          <div className="relative flex-1 max-w-xs min-w-[140px]">
            <Search className="absolute left-2 top-1.5 size-3.5 text-muted-foreground" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search history SQL..."
              className="w-full bg-elevated border border-border rounded pl-7 pr-2 py-0.5 text-xs text-foreground placeholder-neutral-tint outline-hidden focus:border-primary"
            />
          </div>
        </div>

        {/* Refresh & Count */}
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-label text-muted-foreground font-mono">
            {filteredHistory.length} {filteredHistory.length === 1 ? 'entry' : 'entries'}
          </span>
          <button
            onClick={loadHistory}
            disabled={isLoading}
            className="flex size-6 items-center justify-center rounded bg-elevated hover:bg-hover text-muted-foreground hover:text-white transition-colors cursor-pointer"
            title="Refresh History"
          >
            <RefreshCw className={`size-3 ${isLoading ? 'animate-spin text-primary' : ''}`} />
          </button>
        </div>
      </div>

      {/* History List */}
      <div className="flex-1 overflow-auto p-2 space-y-1.5">
        {filteredHistory.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-40 text-muted-foreground gap-2">
            <Clock className="size-6 stroke-[1.5] text-muted-foreground/75" />
            <p className="text-xs">No query history found</p>
          </div>
        ) : (
          filteredHistory.map((item) => {
            const isSuccess = item.status === 'success';
            const isError = item.status === 'error';
            return (
              <div
                key={item.id}
                className="group flex flex-col rounded border border-border bg-surface hover:border-border-strong transition-colors p-2 text-xs"
              >
                {/* Meta Header */}
                <div className="flex items-center justify-between gap-2 mb-1">
                  <div className="flex items-center gap-2 min-w-0">
                    {/* Status Badge */}
                    {isSuccess ? (
                      <span className="flex items-center gap-1 text-2xs font-bold text-success bg-accent-emerald-deep/40 border border-accent-emerald-deep/50 px-1.5 py-0.2 rounded font-mono">
                        <CheckCircle2 className="size-3 text-success" />
                        SUCCESS
                      </span>
                    ) : isError ? (
                      <span className="flex items-center gap-1 text-2xs font-bold text-destructive bg-accent-rose-deep/40 border border-accent-rose-deep/50 px-1.5 py-0.2 rounded font-mono">
                        <XCircle className="size-3 text-destructive" />
                        ERROR
                      </span>
                    ) : (
                      <span className="flex items-center gap-1 text-2xs font-bold text-warning bg-accent-amber-deep/40 border border-accent-amber-deep/50 px-1.5 py-0.2 rounded font-mono">
                        CANCELLED
                      </span>
                    )}

                    {/* Time */}
                    <span className="text-label text-muted-foreground font-mono">
                      {formatTimestamp(item.executedAt)}
                    </span>

                    {/* Database & Schema */}
                    {item.databaseName && item.databaseName !== 'default' && (
                      <span className="text-label text-muted-foreground font-mono bg-surface-alt px-1.5 py-0.2 rounded border border-border">
                        db: {item.databaseName}
                      </span>
                    )}

                    {/* Stats */}
                    <span className="text-label text-muted-foreground font-mono">
                      {item.durationMs}ms
                    </span>
                    {item.rowsAffected !== undefined && (
                      <span className="text-label text-muted-foreground font-mono">
                        • {item.rowsAffected} {item.rowsAffected === 1 ? 'row' : 'rows'}
                      </span>
                    )}
                  </div>

                  {/* Action Buttons */}
                  <div className="flex items-center gap-1 opacity-80 group-hover:opacity-100 transition-opacity">
                    <button
                      onClick={() => handleCopySql(item.id, item.sqlText)}
                      className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-elevated hover:bg-hover text-foreground hover:text-white transition-colors cursor-pointer text-2xs"
                      title="Copy SQL to Clipboard"
                    >
                      {copiedId === item.id ? (
                        <>
                          <Check className="size-3 text-success" />
                          <span className="text-success">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="size-3 text-muted-foreground" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>

                    {onInsertToEditor && (
                      <button
                        onClick={() => {
                          onInsertToEditor(item.sqlText);
                          alertSuccess('Inserted query into active worksheet');
                        }}
                        className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-elevated hover:bg-hover text-foreground hover:text-white transition-colors cursor-pointer text-2xs"
                        title="Insert into active worksheet"
                      >
                        <FileCode className="size-3 text-primary" />
                        <span>Insert</span>
                      </button>
                    )}

                    {onExecuteQuery && (
                      <button
                        onClick={() => onExecuteQuery(item.sqlText, item.databaseName)}
                        className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-primary/80 hover:bg-primary text-white transition-colors cursor-pointer text-2xs"
                        title="Run query again"
                      >
                        <Play className="size-3 fill-current" />
                        <span>Run</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* SQL Code Block */}
                <pre className="font-mono text-label text-foreground bg-surface-alt border border-border rounded p-2 overflow-x-auto whitespace-pre-wrap break-all leading-relaxed max-h-32">
                  {item.sqlText}
                </pre>

                {/* Error Message banner if error */}
                {isError && item.errorMessage && (
                  <div className="mt-1 flex items-start gap-1 text-label text-destructive bg-accent-rose-deep/20 border border-accent-rose-deep/40 rounded px-2 py-1 font-mono">
                    <AlertCircle className="size-3.5 text-destructive shrink-0 mt-0.5" />
                    <span>{item.errorMessage}</span>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
