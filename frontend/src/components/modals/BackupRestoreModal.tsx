import React, { useEffect, useRef, useState } from 'react';
import { Dialog } from '../../../../../core/ui';
import { LuCircleCheck as CheckCircle2, LuTriangleAlert as AlertTriangle, LuDownload as Download, LuUpload as Upload, LuRefreshCw as RefreshCw, LuSearch as Search, LuTable as Table, LuX as X, LuTerminal as Terminal, LuCopy as Copy, LuTrash2 as Trash2, LuChevronDown as ChevronDown, LuChevronRight as ChevronRight } from 'react-icons/lu';
import { Events } from '@wailsio/runtime';
import { ConnectionConfig, resolveConnectionEnv } from '../../types/domain';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { SchemaService, BackupToolStatus } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';
import { alertSuccess, alertError } from '../../stores/useAlertStore';

export interface BackupRestoreModalState {
  isOpen: boolean;
  mode: 'backup' | 'restore';
  connection: ConnectionConfig | null;
  database: string;
  filePath: string;
  isProcessing: boolean;
  dumpMode: 'full' | 'schema_only' | 'data_only';
  format?: 'plain' | 'custom' | 'tar' | 'directory';
  schema?: string;
  availableSchemas?: string[];
  includeRoutines: boolean;
  includeTriggers: boolean;
  includeEvents: boolean;
  singleTransaction: boolean;
  tableSelection: 'all' | 'include' | 'exclude';
  selectedTables: string[];
  availableTables: string[];
  tableSearch: string;
  isLoadingTables: boolean;
  toolPath: string;
  consoleLogs: string[];
  backupProgress: {
    percent: number;
    currentTable?: string;
    tablesDone: number;
    totalTables: number;
    bytesWritten: number;
    totalBytes?: number;
    message?: string;
  } | null;
}

export interface BackupRestoreModalProps {
  state: BackupRestoreModalState;
  setState: React.Dispatch<React.SetStateAction<BackupRestoreModalState>>;
  getBackupCliTool: (drv?: string) => string;
  getRestoreCliTool: (drv?: string, filePath?: string) => string;
  onSubmit: (e: React.FormEvent) => void;
  onCancelProcessing?: () => void;
  onBrowseBackupFile: () => void;
  onBrowseRestoreFile: () => void;
  onBrowseBackupToolPath: () => void;
}

export const BackupRestoreModal: React.FC<BackupRestoreModalProps> = ({
  state: backupRestoreModal,
  setState: setBackupRestoreModal,
  getBackupCliTool,
  getRestoreCliTool,
  onSubmit: handleConfirmBackupRestore,
  onCancelProcessing,
  onBrowseBackupFile: handleBrowseBackupFile,
  onBrowseRestoreFile: handleBrowseRestoreFile,
  onBrowseBackupToolPath: handleBrowseBackupToolPath,
}) => {
  const [toolStatus, setToolStatus] = useState<BackupToolStatus | null>(null);
  const [isDownloadingTool, setIsDownloadingTool] = useState<boolean>(false);
  const [toolDownloadProgress, setToolDownloadProgress] = useState<{
    percent: number;
    message: string;
  } | null>(null);
  const [isConsoleExpanded, setIsConsoleExpanded] = useState<boolean>(true);
  const consoleEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (backupRestoreModal.isProcessing) {
      setIsConsoleExpanded(true);
    }
  }, [backupRestoreModal.isProcessing]);

  useEffect(() => {
    if (isConsoleExpanded && consoleEndRef.current) {
      consoleEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [backupRestoreModal.consoleLogs.length, isConsoleExpanded]);

  const isBackup = backupRestoreModal.mode === 'backup';
  const drv = backupRestoreModal.connection?.driver || 'mysql';
  const activeTool = isBackup
    ? getBackupCliTool(drv)
    : getRestoreCliTool(drv, backupRestoreModal.filePath);

  const prevActiveToolRef = React.useRef(activeTool);
  useEffect(() => {
    if (prevActiveToolRef.current !== activeTool) {
      prevActiveToolRef.current = activeTool;
      const savedPath = activeTool ? (useSettingsStore.getState().backupToolPaths?.[activeTool] || '') : '';
      setBackupRestoreModal((prev) => ({
        ...prev,
        toolPath: savedPath || '',
      }));
    }
  }, [activeTool, setBackupRestoreModal]);

  useEffect(() => {
    if (!backupRestoreModal.isOpen || !drv || drv === 'clickhouse') {
      setToolStatus(null);
      return;
    }
    let cancelled = false;
    SchemaService.CheckBackupToolStatus(
      drv,
      backupRestoreModal.mode,
      backupRestoreModal.filePath || '',
      backupRestoreModal.toolPath || ''
    )
      .then((res) => {
        if (cancelled || !res) return;
        setToolStatus(res);
        if (
          res.installed &&
          res.source === 'downloaded' &&
          res.resolvedPath &&
          !backupRestoreModal.toolPath
        ) {
          setBackupRestoreModal((prev) => ({
            ...prev,
            toolPath: res.resolvedPath,
          }));
          if (activeTool) {
            useSettingsStore.getState().setBackupToolPath(activeTool, res.resolvedPath);
          }
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [
    backupRestoreModal.isOpen,
    drv,
    backupRestoreModal.mode,
    backupRestoreModal.filePath,
    backupRestoreModal.toolPath,
    activeTool,
    setBackupRestoreModal,
  ]);

  useEffect(() => {
    if (!backupRestoreModal.isOpen) return;
    const unsubscribe = Events.On('backup:tool-download', (event: any) => {
      const payload = event?.data ?? event;
      if (!payload || payload.driver !== drv) return;
      setToolDownloadProgress({
        percent: typeof payload.percent === 'number' ? payload.percent : 0,
        message: payload.message || `Downloading ${payload.toolName || activeTool}...`,
      });
    });
    return () => {
      if (typeof unsubscribe === 'function') unsubscribe();
    };
  }, [backupRestoreModal.isOpen, drv, activeTool]);

  const handleDownloadTool = async () => {
    if (!drv || isDownloadingTool) return;
    setIsDownloadingTool(true);
    setToolDownloadProgress({
      percent: 5,
      message: `Preparing download for ${activeTool}...`,
    });
    try {
      const res = await SchemaService.DownloadBackupTool(drv, backupRestoreModal.mode);
      if (res && res.installed && res.resolvedPath) {
        setToolStatus(res);
        setBackupRestoreModal((prev) => ({
          ...prev,
          toolPath: res.resolvedPath,
        }));
        if (activeTool) {
          useSettingsStore.getState().setBackupToolPath(activeTool, res.resolvedPath);
        }
        alertSuccess(
          `${res.toolName} has been downloaded and configured at ${res.resolvedPath}`,
          'Client Tool Ready'
        );
      }
    } catch (err: any) {
      alertError(err?.message || String(err), `Failed to Download ${activeTool}`);
    } finally {
      setIsDownloadingTool(false);
      setToolDownloadProgress(null);
    }
  };

  if (!backupRestoreModal.isOpen) return null;

  const brEnv = resolveConnectionEnv(backupRestoreModal.connection);
  const cliTool = activeTool || drv;

  const filteredTables = backupRestoreModal.availableTables.filter((tbl) =>
    tbl.toLowerCase().includes(backupRestoreModal.tableSearch.toLowerCase().trim())
  );

  const toggleTable = (tbl: string) => {
    setBackupRestoreModal((prev) => {
      const has = prev.selectedTables.includes(tbl);
      return {
        ...prev,
        selectedTables: has
          ? prev.selectedTables.filter((t) => t !== tbl)
          : [...prev.selectedTables, tbl],
      };
    });
  };

  const selectAllTables = () => {
    setBackupRestoreModal((prev) => ({
      ...prev,
      selectedTables: Array.from(new Set([...prev.selectedTables, ...filteredTables])),
    }));
  };

  const deselectAllTables = () => {
    setBackupRestoreModal((prev) => {
      const fSet = new Set(filteredTables);
      return {
        ...prev,
        selectedTables: prev.selectedTables.filter((t) => !fSet.has(t)),
      };
    });
  };

  return (
    <Dialog
      open={backupRestoreModal.isOpen}
      onClose={() => {
        if (!backupRestoreModal.isProcessing) {
          setBackupRestoreModal((prev) => ({ ...prev, isOpen: false }));
        }
      }}
      overlayClassName="z-50 bg-black/65 backdrop-blur-xs animate-in fade-in duration-150"
      className={`w-full ${
        isBackup ? 'max-w-2xl' : 'max-w-lg'
      } max-h-[90vh] rounded-2xl bg-background shadow-2xl animate-in zoom-in-95 duration-150 text-foreground ${
        brEnv === 'dev'
          ? 'border-accent-emerald-strong/60'
          : brEnv === 'prod'
          ? 'border-accent-rose-strong/60'
          : 'border-border-strong'
      }`}
    >
        {/* Modal Header */}
        <div
          className={`flex items-start justify-between gap-3 px-6 py-4 border-b ${
            brEnv === 'dev'
              ? 'bg-accent-emerald-deep/60 border-accent-emerald-deep/60'
              : brEnv === 'prod'
              ? 'bg-accent-rose-deep/60 border-accent-rose-deep/60'
              : 'bg-surface border-border'
          }`}
        >
          <div className="flex items-center gap-3">
            <div
              className={`flex size-10 shrink-0 items-center justify-center rounded-xl border ${
                isBackup
                  ? 'bg-success/15 border-accent-emerald/35 text-success'
                  : 'bg-warning/15 border-accent-amber/35 text-warning'
              }`}
            >
              {isBackup ? (
                <Download className="size-5" />
              ) : (
                <Upload className="size-5" />
              )}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-semibold text-foreground">
                  {isBackup ? 'Backup Database' : 'Restore Database'}
                </h3>
                <span className="px-1.5 py-0.5 rounded text-2xs font-mono font-semibold bg-elevated border border-border-strong text-foreground">
                  {cliTool}
                </span>
                {brEnv !== 'local' && (
                  <span
                    className={`px-1.5 py-0.5 rounded text-2xs font-bold uppercase font-mono border ${
                      brEnv === 'dev'
                        ? 'bg-success/20 text-success border-success/40'
                        : 'bg-destructive/20 text-destructive border-destructive/40'
                    }`}
                  >
                    {brEnv === 'dev' ? 'DEV' : 'PROD'}
                  </span>
                )}
              </div>
              <p className="text-label text-muted-foreground font-mono mt-0.5">
                Database: <span className="text-foreground font-semibold">{backupRestoreModal.database}</span> •{' '}
                {backupRestoreModal.connection?.name}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={backupRestoreModal.isProcessing}
            onClick={() =>
              setBackupRestoreModal((prev) => ({ ...prev, isOpen: false }))
            }
            className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-white/10 transition-colors cursor-pointer disabled:opacity-40"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Modal Body */}
        <form onSubmit={handleConfirmBackupRestore} className="p-6 space-y-4 overflow-y-auto flex-1 custom-scrollbar">
          <div>
            <label className="block text-xs font-semibold text-foreground uppercase tracking-wider mb-1.5">
              {drv === 'mongodb'
                ? isBackup
                  ? 'Backup Archive Location (.archive.gz / .archive)'
                  : 'MongoDB Archive File to Restore (.archive.gz / .archive)'
                : isBackup
                ? 'Backup File Location (.sql)'
                : 'SQL File to Restore (.sql)'}{' '}
              <span className="text-destructive">*</span>
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                required
                disabled={backupRestoreModal.isProcessing}
                placeholder={
                  drv === 'mongodb'
                    ? isBackup
                      ? '/path/to/backup.archive.gz'
                      : 'Select a .archive.gz or .archive file...'
                    : isBackup
                    ? '/path/to/backup.sql'
                    : 'Select a .sql file to restore...'
                }
                value={backupRestoreModal.filePath}
                onChange={(e) =>
                  setBackupRestoreModal((prev) => ({
                    ...prev,
                    filePath: e.target.value,
                  }))
                }
                className="flex-1 rounded-lg bg-surface-alt border border-border-strong px-3 py-2 text-xs font-mono text-foreground placeholder-neutral-tint focus:border-primary focus:outline-hidden transition-colors"
              />
              <button
                type="button"
                disabled={backupRestoreModal.isProcessing}
                onClick={
                  isBackup ? handleBrowseBackupFile : handleBrowseRestoreFile
                }
                className="px-3 py-2 rounded-lg bg-elevated hover:bg-hover border border-border-strong text-xs font-medium text-foreground hover:text-white transition-colors cursor-pointer shrink-0"
              >
                {isBackup ? 'Browse...' : 'Choose File...'}
              </button>
            </div>
            <p className="text-label text-muted-foreground mt-1.5">
              {drv === 'mongodb'
                ? isBackup
                  ? `Exports MongoDB database "${backupRestoreModal.database}" as a BSON archive using ${cliTool}.`
                  : `Restores the BSON archive into MongoDB database "${backupRestoreModal.database}" using ${cliTool}.`
                : isBackup
                ? `Exports database "${backupRestoreModal.database}" using ${cliTool}.`
                : `Executes the .sql file into database "${backupRestoreModal.database}" using ${cliTool}.`}
            </p>
          </div>

          {drv !== 'clickhouse' && activeTool && (() => {
            const isInstalled = Boolean(toolStatus?.installed);
            const canDownload = Boolean(toolStatus?.canDownload);
            return (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-semibold text-foreground uppercase tracking-wider">
                    Path to {activeTool}
                  </label>
                  {toolStatus && (
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-2xs font-medium border ${
                        isInstalled
                          ? (toolStatus as any).isPortable
                            ? 'bg-accent-cyan/10 border-accent-cyan/30 text-accent-cyan-soft'
                            : 'bg-success/10 border-success/30 text-success'
                          : 'bg-warning/10 border-warning/30 text-warning'
                      }`}
                    >
                      {isInstalled ? (
                        <>
                          <CheckCircle2
                            className={`size-3 ${
                              (toolStatus as any).isPortable ? 'text-accent-cyan' : 'text-success'
                            }`}
                          />
                          <span>
                            {(toolStatus as any).isPortable
                              ? 'Koda DB Portable SQL Engine'
                              : toolStatus.source === 'downloaded'
                              ? 'Downloaded (Koda DB Tools)'
                              : toolStatus.source === 'custom'
                              ? 'Custom Path Ready'
                              : 'Detected in PATH'}
                          </span>
                        </>
                      ) : (
                        <>
                          <AlertTriangle className="size-3 text-warning" />
                          <span>Not Installed</span>
                        </>
                      )}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    disabled={backupRestoreModal.isProcessing || isDownloadingTool}
                    placeholder={
                      toolStatus?.installed && toolStatus?.resolvedPath
                        ? toolStatus.resolvedPath
                        : `Auto-detect (${activeTool} in PATH)`
                    }
                    value={backupRestoreModal.toolPath}
                    onChange={(e) => {
                      const val = e.target.value;
                      setBackupRestoreModal((prev) => ({
                        ...prev,
                        toolPath: val,
                      }));
                    }}
                    className="flex-1 rounded-lg bg-surface-alt border border-border-strong px-3 py-2 text-xs font-mono text-foreground placeholder-neutral-tint focus:border-primary focus:outline-hidden transition-colors"
                  />
                  {backupRestoreModal.toolPath && (
                    <button
                      type="button"
                      disabled={backupRestoreModal.isProcessing || isDownloadingTool}
                      title="Reset to auto-detect"
                      onClick={() => {
                        setBackupRestoreModal((prev) => ({ ...prev, toolPath: '' }));
                        useSettingsStore.getState().setBackupToolPath(activeTool, '');
                      }}
                      className="p-2 rounded-lg bg-elevated hover:bg-hover border border-border-strong text-muted-foreground hover:text-foreground transition-colors cursor-pointer shrink-0 disabled:opacity-40"
                    >
                      <X className="size-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={backupRestoreModal.isProcessing || isDownloadingTool}
                    onClick={handleBrowseBackupToolPath}
                    className="px-3 py-2 rounded-lg bg-elevated hover:bg-hover border border-border-strong text-xs font-medium text-foreground hover:text-white transition-colors cursor-pointer shrink-0 disabled:opacity-40"
                  >
                    Browse...
                  </button>
                </div>

                {(toolStatus as any)?.isPortable && (
                  <p className="text-label text-accent-cyan-soft/80 bg-accent-cyan-deep/30 border border-accent-cyan/20 rounded-lg px-2.5 py-1.5">
                    Using <strong>Koda DB Portable SQL Engine</strong> (supports Schema, Data, Views, Triggers, and <code>.sql.gz</code>).{' '}
                    {drv === 'postgres'
                      ? `For binary .dump/.tar formats or Stored Routines, select a native ${activeTool} binary.`
                      : `For Stored Routines/Events, select a native ${activeTool} binary.`}
                  </p>
                )}

                {!isInstalled && canDownload && (
                  <div className="rounded-xl border border-warning/30 bg-warning/10 p-3 space-y-2">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-2 min-w-0">
                        <AlertTriangle className="size-4 text-warning shrink-0 mt-0.5" />
                        <div className="text-label text-accent-amber-soft/90 leading-relaxed">
                          <div className="font-semibold text-warning">
                            {activeTool} is not installed on this computer
                          </div>
                          <div className="text-muted-foreground mt-0.5">
                            Download the portable client tool directly into Koda DB to run{' '}
                            {isBackup ? 'backup' : 'restore'} without installing the full database server.
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={isDownloadingTool || backupRestoreModal.isProcessing}
                        onClick={handleDownloadTool}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-semibold transition-colors cursor-pointer shrink-0 disabled:opacity-50 shadow-xs"
                      >
                        {isDownloadingTool ? (
                          <>
                            <RefreshCw className="size-3.5 animate-spin" />
                            <span>Downloading...</span>
                          </>
                        ) : (
                          <>
                            <Download className="size-3.5" />
                            <span>Download {activeTool}</span>
                          </>
                        )}
                      </button>
                    </div>

                    {isDownloadingTool && toolDownloadProgress && (
                      <div className="space-y-1 pt-1">
                        <div className="flex items-center justify-between text-2xs font-mono text-foreground">
                          <span className="truncate pr-2">{toolDownloadProgress.message}</span>
                          <span className="text-primary font-bold">
                            {Math.round(toolDownloadProgress.percent)}%
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-surface overflow-hidden">
                          <div
                            className="h-full rounded-full bg-primary-hover transition-all duration-150"
                            style={{ width: `${Math.min(100, Math.max(2, toolDownloadProgress.percent))}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })()}

          {isBackup && (
            <>
              {drv !== 'mongodb' && (
              <>
              {/* Dump Content Mode */}
              <div>
                <label className="block text-xs font-semibold text-foreground uppercase tracking-wider mb-1.5">
                  Backup Content
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: 'full', label: 'Full', desc: 'Schema + Data' },
                    { id: 'schema_only', label: 'Schema Only', desc: 'Structure (DDL) only' },
                    { id: 'data_only', label: 'Data Only', desc: 'Data (INSERTs) only' },
                  ].map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      disabled={backupRestoreModal.isProcessing}
                      onClick={() =>
                        setBackupRestoreModal((prev) => ({
                          ...prev,
                          dumpMode: item.id as any,
                        }))
                      }
                      className={`px-3 py-2.5 rounded-xl border text-left cursor-pointer transition-colors ${
                        backupRestoreModal.dumpMode === item.id
                          ? 'bg-primary/20 border-primary text-accent-blue-soft shadow-xs'
                          : 'bg-surface border-border-strong text-muted-foreground hover:border-border-strong hover:text-foreground'
                      }`}
                    >
                      <div className="text-xs font-semibold">{item.label}</div>
                      <div className="text-2xs text-muted-foreground mt-0.5">{item.desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* PostgreSQL Format & Schema */}
              {drv === 'postgres' && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-foreground uppercase tracking-wider mb-1.5">
                      pg_dump Format
                    </label>
                    <select
                      value={backupRestoreModal.format || 'plain'}
                      disabled={backupRestoreModal.isProcessing}
                      onChange={(e) => {
                        const fmt = e.target.value as 'plain' | 'custom' | 'tar' | 'directory';
                        setBackupRestoreModal((prev) => {
                          let nextPath = prev.filePath;
                          if (nextPath) {
                            const base = nextPath.replace(/\.(sql\.gz|sql|dump|backup|tar)$/i, '');
                            if (fmt === 'custom') nextPath = `${base}.dump`;
                            else if (fmt === 'tar') nextPath = `${base}.tar`;
                            else if (fmt === 'plain') nextPath = `${base}.sql`;
                            else nextPath = base;
                          }
                          return { ...prev, format: fmt, filePath: nextPath };
                        });
                      }}
                      className="w-full rounded-lg bg-surface-alt border border-border-strong px-3 py-2 text-xs text-foreground focus:border-primary focus:outline-hidden"
                    >
                      <option value="plain">Plain SQL (.sql / .sql.gz)</option>
                      <option value="custom">Custom Archive (.dump)</option>
                      <option value="tar">Tar Archive (.tar)</option>
                      <option value="directory">Directory Format (-F d)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-foreground uppercase tracking-wider mb-1.5">
                      Schema Filter (-n)
                    </label>
                    <select
                      value={backupRestoreModal.schema || 'all'}
                      disabled={backupRestoreModal.isProcessing}
                      onChange={(e) =>
                        setBackupRestoreModal((prev) => ({
                          ...prev,
                          schema: e.target.value,
                        }))
                      }
                      className="w-full rounded-lg bg-surface-alt border border-border-strong px-3 py-2 text-xs text-foreground font-mono focus:border-primary focus:outline-hidden"
                    >
                      <option value="all">All Schemas</option>
                      {(backupRestoreModal.availableSchemas || ['public']).map((sch) => (
                        <option key={sch} value={sch}>
                          {sch}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {/* Stored Programs & Options (MySQL / MariaDB) */}
              {(drv === 'mysql' || drv === 'mariadb') && (
              <div>
                <label className="block text-xs font-semibold text-foreground uppercase tracking-wider mb-1.5">
                  Stored Programs & Options
                </label>
                <div className="grid grid-cols-2 gap-2 text-xs text-foreground bg-surface-alt p-3 rounded-xl border border-border-strong">
                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={backupRestoreModal.includeTriggers}
                      disabled={backupRestoreModal.isProcessing}
                      onChange={(e) =>
                        setBackupRestoreModal((prev) => ({
                          ...prev,
                          includeTriggers: e.target.checked,
                        }))
                      }
                      className="rounded border-border-strong bg-surface text-accent-blue focus:ring-0"
                    />
                    <span>Include Triggers</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={backupRestoreModal.includeRoutines}
                      disabled={backupRestoreModal.isProcessing}
                      onChange={(e) =>
                        setBackupRestoreModal((prev) => ({
                          ...prev,
                          includeRoutines: e.target.checked,
                        }))
                      }
                      className="rounded border-border-strong bg-surface text-accent-blue focus:ring-0"
                    />
                    <span>Include Routines (Procedures/Functions)</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={backupRestoreModal.includeEvents}
                      disabled={backupRestoreModal.isProcessing}
                      onChange={(e) =>
                        setBackupRestoreModal((prev) => ({
                          ...prev,
                          includeEvents: e.target.checked,
                        }))
                      }
                      className="rounded border-border-strong bg-surface text-accent-blue focus:ring-0"
                    />
                    <span>Include Events</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={backupRestoreModal.singleTransaction}
                      disabled={backupRestoreModal.isProcessing}
                      onChange={(e) =>
                        setBackupRestoreModal((prev) => ({
                          ...prev,
                          singleTransaction: e.target.checked,
                        }))
                      }
                      className="rounded border-border-strong bg-surface text-accent-blue focus:ring-0"
                    />
                    <span>Single Transaction</span>
                  </label>
                </div>
              </div>
              )}
              </>
              )}

              {/* Table Selection */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-semibold text-foreground uppercase tracking-wider">
                    {drv === 'mongodb' ? 'Collections Selection' : 'Tables Selection'}
                  </label>
                  {backupRestoreModal.tableSelection !== 'all' && (
                    <span className="text-label text-muted-foreground font-mono">
                      {backupRestoreModal.selectedTables.length} of{' '}
                      {backupRestoreModal.availableTables.length} tables selected
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-2 mb-2">
                  {[
                    { id: 'all', label: 'All Tables', desc: 'Dump entire database' },
                    { id: 'include', label: 'Include Selected', desc: 'Only dump chosen tables' },
                    { id: 'exclude', label: 'Exclude / Skip', desc: 'Skip chosen tables' },
                  ].map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      disabled={backupRestoreModal.isProcessing}
                      onClick={() =>
                        setBackupRestoreModal((prev) => ({
                          ...prev,
                          tableSelection: item.id as any,
                        }))
                      }
                      className={`px-3 py-2 rounded-xl border text-left cursor-pointer transition-colors ${
                        backupRestoreModal.tableSelection === item.id
                          ? 'bg-primary/20 border-primary text-accent-blue-soft shadow-xs'
                          : 'bg-surface border-border-strong text-muted-foreground hover:border-border-strong hover:text-foreground'
                      }`}
                    >
                      <div className="text-xs font-semibold">{item.label}</div>
                      <div className="text-2xs text-muted-foreground mt-0.5">{item.desc}</div>
                    </button>
                  ))}
                </div>

                {backupRestoreModal.tableSelection !== 'all' && (
                  <div className="rounded-xl border border-border-strong bg-surface-alt p-3 space-y-2">
                    <div className="flex items-center gap-2">
                      <div className="relative flex-1">
                        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
                        <input
                          type="text"
                          placeholder="Filter tables..."
                          value={backupRestoreModal.tableSearch}
                          onChange={(e) =>
                            setBackupRestoreModal((prev) => ({
                              ...prev,
                              tableSearch: e.target.value,
                            }))
                          }
                          className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-surface border border-border text-xs text-foreground placeholder-neutral-tint focus:outline-hidden focus:border-primary"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={selectAllTables}
                        className="px-2.5 py-1.5 rounded-lg bg-elevated hover:bg-hover border border-border-strong text-label text-foreground transition-colors cursor-pointer"
                      >
                        Select All
                      </button>
                      <button
                        type="button"
                        onClick={deselectAllTables}
                        className="px-2.5 py-1.5 rounded-lg bg-elevated hover:bg-hover border border-border-strong text-label text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                      >
                        Clear
                      </button>
                    </div>

                    <div className="max-h-44 overflow-y-auto space-y-1 pr-1 custom-scrollbar">
                      {backupRestoreModal.isLoadingTables ? (
                        <div className="py-4 text-center text-xs text-muted-foreground flex items-center justify-center gap-2">
                          <RefreshCw className="size-3.5 animate-spin" />
                          Loading tables...
                        </div>
                      ) : filteredTables.length === 0 ? (
                        <div className="py-4 text-center text-xs text-muted-foreground">
                          {backupRestoreModal.availableTables.length === 0
                            ? 'No tables found in this database.'
                            : 'No matching tables found.'}
                        </div>
                      ) : (
                        filteredTables.map((tbl) => {
                          const isSelected = backupRestoreModal.selectedTables.includes(tbl);
                          return (
                            <div
                              key={tbl}
                              onClick={() => toggleTable(tbl)}
                              className={`flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg cursor-pointer transition-colors text-xs select-none ${
                                isSelected
                                  ? 'bg-primary/15 text-accent-blue-soft'
                                  : 'hover:bg-white/5 text-foreground'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => {}}
                                className="rounded border-border-strong bg-surface text-accent-blue focus:ring-0"
                              />
                              <Table className="size-3.5 text-muted-foreground shrink-0" />
                              <span className="font-mono truncate">{tbl}</span>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          {!isBackup && brEnv === 'prod' && (
            <div className="rounded-lg bg-accent-rose-deep/40 border border-accent-rose-deep/60 px-3 py-2 text-label text-destructive">
              Warning: You are performing a <strong>Restore</strong> on a{' '}
              <strong>PRODUCTION</strong> connection. Please make sure the selected SQL file is correct.
            </div>
          )}

          {backupRestoreModal.isProcessing && (() => {
            const prog = backupRestoreModal.backupProgress;
            const pct = Math.min(100, Math.max(0, Math.round(prog?.percent ?? 0)));
            const formatBytes = (b: number) =>
              b >= 1024 * 1024
                ? `${(b / (1024 * 1024)).toFixed(1)} MB`
                : b > 0
                ? `${Math.max(1, Math.round(b / 1024))} KB`
                : '';
            const bytes = prog?.bytesWritten ?? 0;
            const totalBytes = prog?.totalBytes ?? 0;
            const sizeLabel =
              bytes > 0 && totalBytes > 0
                ? `${formatBytes(bytes)} / ${formatBytes(totalBytes)}`
                : formatBytes(bytes);
            return (
              <div
                className={`rounded-xl bg-surface-alt border p-3.5 space-y-2 ${
                  isBackup ? 'border-success/30' : 'border-warning/30'
                }`}
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="text-foreground font-medium truncate pr-2">
                    {prog?.message || (isBackup ? 'Backing up database...' : 'Restoring database...')}
                  </span>
                  <div className="flex items-center gap-2 shrink-0 font-mono">
                    {sizeLabel && (
                      <span className="text-label text-muted-foreground">{sizeLabel}</span>
                    )}
                    <span
                      className={`font-bold tabular-nums ${
                        isBackup ? 'text-success' : 'text-warning'
                      }`}
                    >
                      {pct}%
                    </span>
                  </div>
                </div>
                <div className="h-2 w-full rounded-full bg-elevated overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-150 ${
                      isBackup ? 'bg-success' : 'bg-warning'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })()}

          {(backupRestoreModal.isProcessing || backupRestoreModal.consoleLogs.length > 0) && (
            <div className="rounded-xl bg-surface-alt border border-border overflow-hidden">
              <div className="flex items-center justify-between px-3 py-1.5 bg-surface border-b border-border">
                <button
                  type="button"
                  onClick={() => setIsConsoleExpanded((v) => !v)}
                  className="flex items-center gap-1.5 text-label font-medium text-foreground hover:text-white cursor-pointer"
                >
                  {isConsoleExpanded ? (
                    <ChevronDown className="size-3.5 text-muted-foreground" />
                  ) : (
                    <ChevronRight className="size-3.5 text-muted-foreground" />
                  )}
                  <Terminal className="size-3.5 text-success" />
                  <span>Console Output</span>
                  <span className="ml-1 px-1.5 py-0.5 rounded bg-elevated text-2xs font-mono text-muted-foreground">
                    {backupRestoreModal.consoleLogs.length}
                  </span>
                </button>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const text = backupRestoreModal.consoleLogs.join('\n');
                      if (text) {
                        navigator.clipboard?.writeText(text).then(() => {
                          alertSuccess('Console output copied to clipboard.', 'Copied');
                        }).catch(() => {});
                      }
                    }}
                    disabled={backupRestoreModal.consoleLogs.length === 0}
                    title="Copy console output"
                    className="p-1 rounded hover:bg-hover text-muted-foreground hover:text-foreground disabled:opacity-30 cursor-pointer transition-colors"
                  >
                    <Copy className="size-3" />
                  </button>
                  {!backupRestoreModal.isProcessing && (
                    <button
                      type="button"
                      onClick={() =>
                        setBackupRestoreModal((prev) => ({ ...prev, consoleLogs: [] }))
                      }
                      title="Clear console"
                      className="p-1 rounded hover:bg-hover text-muted-foreground hover:text-destructive cursor-pointer transition-colors"
                    >
                      <Trash2 className="size-3" />
                    </button>
                  )}
                </div>
              </div>
              {isConsoleExpanded && (
                <div className="max-h-40 overflow-y-auto px-3 py-2 font-mono text-label leading-relaxed space-y-0.5 custom-scrollbar select-text">
                  {backupRestoreModal.consoleLogs.length === 0 ? (
                    <div className="text-muted-foreground italic">Waiting for output...</div>
                  ) : (
                    backupRestoreModal.consoleLogs.map((line, idx) => {
                      const lower = line.toLowerCase();
                      const isErr =
                        lower.startsWith('error:') ||
                        lower.includes('failed') ||
                        lower.includes('fatal');
                      const isStatus =
                        line.startsWith('[') ||
                        line.startsWith('Running ') ||
                        line.startsWith('Preparing ');
                      return (
                        <div
                          key={idx}
                          className={`break-all whitespace-pre-wrap ${
                            isErr
                              ? 'text-destructive'
                              : isStatus
                              ? 'text-accent-sky-soft'
                              : 'text-foreground'
                          }`}
                        >
                          {line}
                        </div>
                      );
                    })
                  )}
                  <div ref={consoleEndRef} />
                </div>
              )}
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-border shrink-0">
            <button
              type="button"
              disabled={backupRestoreModal.isProcessing && !onCancelProcessing}
              onClick={() => {
                if (backupRestoreModal.isProcessing) {
                  onCancelProcessing?.();
                } else {
                  setBackupRestoreModal((prev) => ({ ...prev, isOpen: false }));
                }
              }}
              className={`px-3.5 py-1.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors disabled:opacity-40 ${
                backupRestoreModal.isProcessing
                  ? 'bg-accent-rose-strong/20 hover:bg-accent-rose-strong/35 border-destructive/40 text-destructive'
                  : 'bg-elevated hover:bg-hover border-border text-foreground'
              }`}
            >
              {backupRestoreModal.isProcessing ? 'Stop' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={
                backupRestoreModal.isProcessing ||
                !backupRestoreModal.filePath.trim()
              }
              className={`flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-white text-xs font-semibold cursor-pointer transition-colors shadow-sm disabled:opacity-50 ${
                isBackup
                  ? 'bg-accent-emerald-strong hover:bg-success'
                  : 'bg-warning hover:bg-warning'
              }`}
            >
              {backupRestoreModal.isProcessing ? (
                <>
                  <RefreshCw className="size-3.5 animate-spin" />
                  <span>
                    {isBackup
                      ? `Backing up (${Math.round(backupRestoreModal.backupProgress?.percent ?? 0)}%)...`
                      : `Restoring (${Math.round(backupRestoreModal.backupProgress?.percent ?? 0)}%)...`}
                  </span>
                </>
              ) : (
                <>
                  {isBackup ? (
                    <Download className="size-3.5" />
                  ) : (
                    <Upload className="size-3.5" />
                  )}
                  <span>{isBackup ? 'Start Backup' : 'Restore Database'}</span>
                </>
              )}
            </button>
          </div>
        </form>
    </Dialog>
  );
};
