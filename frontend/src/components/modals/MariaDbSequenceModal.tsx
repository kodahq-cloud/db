import React, { useEffect, useMemo, useState } from 'react';
import { Hash, X, Play, Terminal, Loader2, RotateCcw } from 'lucide-react';
import { QueryService } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';
import { quoteSqlIdentifier } from '../../utils/sqlIdentifier';
import { alertError, alertSuccess } from '../../stores/useAlertStore';

export interface MariaDbSequenceModalProps {
  isOpen: boolean;
  onClose: () => void;
  connectionId: string;
  database: string;
  mode: 'create' | 'alter';
  sequenceName?: string;
  onChanged?: () => void;
  onOpenInConsole?: (sql: string) => void;
}

export const MariaDbSequenceModal: React.FC<MariaDbSequenceModalProps> = ({
  isOpen,
  onClose,
  connectionId,
  database,
  mode,
  sequenceName: initialSequenceName = '',
  onChanged,
  onOpenInConsole,
}) => {
  const [name, setName] = useState('');
  const [ifNotExists, setIfNotExists] = useState(true);
  const [startWith, setStartWith] = useState('1');
  const [restartEnabled, setRestartEnabled] = useState(false);
  const [restartWith, setRestartWith] = useState('1');
  const [incrementBy, setIncrementBy] = useState('1');
  const [hasMinValue, setHasMinValue] = useState(false);
  const [minValue, setMinValue] = useState('1');
  const [hasMaxValue, setHasMaxValue] = useState(false);
  const [maxValue, setMaxValue] = useState('9223372036854775806');
  const [useCache, setUseCache] = useState(true);
  const [cacheSize, setCacheSize] = useState('1000');
  const [cycle, setCycle] = useState(false);
  const [engine, setEngine] = useState('');

  const [isLoadingMeta, setIsLoadingMeta] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [currentNextVal, setCurrentNextVal] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setCurrentNextVal(null);

    if (mode === 'create') {
      setName('');
      setIfNotExists(true);
      setStartWith('1');
      setRestartEnabled(false);
      setRestartWith('1');
      setIncrementBy('1');
      setHasMinValue(false);
      setMinValue('1');
      setHasMaxValue(false);
      setMaxValue('9223372036854775806');
      setUseCache(true);
      setCacheSize('1000');
      setCycle(false);
      setEngine('');
      return;
    }

    setName(initialSequenceName);
    setRestartEnabled(false);
    setRestartWith('1');

    if (!connectionId || !database || !initialSequenceName) return;

    let cancelled = false;
    setIsLoadingMeta(true);
    const qDb = quoteSqlIdentifier('mariadb', database);
    const qSeq = quoteSqlIdentifier('mariadb', initialSequenceName);
    QueryService.ExecuteQuery({
      executionId: `seq-inspect-${Date.now()}`,
      skipHistory: true,
      connectionId,
      database,
      schema: database,
      sql: `SELECT next_not_cached_value, minimum_value, maximum_value, start_value, increment, cache_size, cycle_option FROM ${qDb}.${qSeq};`,
      limit: 1,
      offset: 0,
    } as any)
      .then((res: any) => {
        if (cancelled) return;
        const row = res?.rows?.[0];
        if (!row) return;
        const cols = (res?.columns || []).map((c: any) => String(c.name || '').toLowerCase());
        const getCol = (colName: string) => {
          const idx = cols.indexOf(colName);
          return idx >= 0 ? row[idx] : undefined;
        };
        const nextVal = getCol('next_not_cached_value');
        const minVal = getCol('minimum_value');
        const maxVal = getCol('maximum_value');
        const startVal = getCol('start_value');
        const inc = getCol('increment');
        const cache = getCol('cache_size');
        const cyc = getCol('cycle_option');

        if (nextVal !== undefined && nextVal !== null) setCurrentNextVal(String(nextVal));
        if (startVal !== undefined && startVal !== null) {
          setStartWith(String(startVal));
          setRestartWith(String(startVal));
        }
        if (inc !== undefined && inc !== null) setIncrementBy(String(inc));
        if (minVal !== undefined && minVal !== null) {
          setHasMinValue(true);
          setMinValue(String(minVal));
        }
        if (maxVal !== undefined && maxVal !== null) {
          setHasMaxValue(true);
          setMaxValue(String(maxVal));
        }
        if (cache !== undefined && cache !== null) {
          const cNum = Number(cache);
          if (cNum <= 0) {
            setUseCache(false);
          } else {
            setUseCache(true);
            setCacheSize(String(cNum));
          }
        }
        if (cyc !== undefined && cyc !== null) {
          setCycle(Number(cyc) === 1 || String(cyc).toLowerCase() === 'true');
        }
      })
      .catch(() => {
        // Fallback silently if sequence table cannot be queried directly
      })
      .finally(() => {
        if (!cancelled) setIsLoadingMeta(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, mode, connectionId, database, initialSequenceName]);

  const generatedSql = useMemo(() => {
    const cleanName = name.trim() || 'seq_name';
    const qTarget = database
      ? `${quoteSqlIdentifier('mariadb', database)}.${quoteSqlIdentifier('mariadb', cleanName)}`
      : quoteSqlIdentifier('mariadb', cleanName);

    const clauses: string[] = [];

    if (mode === 'create') {
      const startNum = startWith.trim();
      if (startNum !== '') clauses.push(`START WITH ${startNum}`);
    } else if (restartEnabled) {
      const restartNum = restartWith.trim();
      clauses.push(restartNum !== '' ? `RESTART WITH ${restartNum}` : 'RESTART');
    }

    const incNum = incrementBy.trim();
    if (incNum !== '') clauses.push(`INCREMENT BY ${incNum}`);

    if (hasMinValue && minValue.trim() !== '') {
      clauses.push(`MINVALUE ${minValue.trim()}`);
    } else {
      clauses.push('NOMINVALUE');
    }

    if (hasMaxValue && maxValue.trim() !== '') {
      clauses.push(`MAXVALUE ${maxValue.trim()}`);
    } else {
      clauses.push('NOMAXVALUE');
    }

    if (useCache && cacheSize.trim() !== '') {
      clauses.push(`CACHE ${cacheSize.trim()}`);
    } else {
      clauses.push('NOCACHE');
    }

    clauses.push(cycle ? 'CYCLE' : 'NOCYCLE');

    if (mode === 'create' && engine) {
      clauses.push(`ENGINE=${engine}`);
    }

    const header =
      mode === 'create'
        ? `CREATE SEQUENCE ${ifNotExists ? 'IF NOT EXISTS ' : ''}${qTarget}`
        : `ALTER SEQUENCE ${qTarget}`;

    return `${header}\n  ${clauses.join('\n  ')};`;
  }, [
    name,
    database,
    mode,
    ifNotExists,
    startWith,
    restartEnabled,
    restartWith,
    incrementBy,
    hasMinValue,
    minValue,
    hasMaxValue,
    maxValue,
    useCache,
    cacheSize,
    cycle,
    engine,
  ]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setErrorMsg('Sequence name is required.');
      return;
    }

    setIsSubmitting(true);
    setErrorMsg(null);
    try {
      await QueryService.ExecuteQuery({
        executionId: `seq-${mode}-${Date.now()}`,
        connectionId,
        database,
        schema: database,
        sql: generatedSql,
        limit: 10,
        offset: 0,
      } as any);

      alertSuccess(
        mode === 'create'
          ? `Sequence "${name.trim()}" created.`
          : `Sequence "${name.trim()}" updated.`,
        mode === 'create' ? 'Sequence Created' : 'Sequence Updated'
      );
      onChanged?.();
      onClose();
    } catch (err: any) {
      const msg = err?.message || String(err);
      setErrorMsg(msg);
      alertError(msg, mode === 'create' ? 'Create Sequence Failed' : 'Alter Sequence Failed');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-xs p-4 animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-2xl border border-[var(--koda-border-strong)] bg-[var(--koda-bg)] shadow-2xl animate-in zoom-in-95 duration-150 flex flex-col overflow-hidden text-[var(--koda-text)] max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 px-6 py-4 border-b border-[var(--koda-border)] bg-[#16171f]">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border bg-indigo-500/15 border-indigo-500/30 text-indigo-400">
              <Hash className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-[var(--koda-text)]">
                {mode === 'create' ? 'Create MariaDB Sequence' : `Alter Sequence: ${name}`}
              </h3>
              <p className="text-[11px] text-[var(--koda-text-muted)] font-mono">
                Database: {database}
                {currentNextVal !== null ? ` • Next uncached: ${currentNextVal}` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-[var(--koda-text-muted)] hover:text-[var(--koda-text)] hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto">
          {isLoadingMeta && (
            <div className="flex items-center gap-2 text-xs text-[var(--koda-text-muted)] bg-[var(--koda-surface)] border border-[var(--koda-border)] rounded-lg px-3 py-2">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-400" />
              <span>Loading current sequence definition...</span>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-300 font-mono break-all">
              {errorMsg}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[var(--koda-text)] uppercase tracking-wider mb-1.5">
                Sequence Name <span className="text-rose-400">*</span>
              </label>
              <input
                type="text"
                required
                autoFocus={mode === 'create'}
                disabled={mode === 'alter'}
                placeholder="e.g. order_id_seq"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-lg bg-[var(--koda-surface-alt)] border border-[var(--koda-border-strong)] px-3 py-2 text-xs font-mono text-[var(--koda-text)] placeholder-zinc-500 focus:border-indigo-500 focus:outline-none disabled:opacity-60"
              />
            </div>

            {mode === 'create' ? (
              <div>
                <label className="block text-xs font-semibold text-[var(--koda-text)] uppercase tracking-wider mb-1.5">
                  Start With
                </label>
                <input
                  type="number"
                  value={startWith}
                  onChange={(e) => setStartWith(e.target.value)}
                  className="w-full rounded-lg bg-[var(--koda-surface-alt)] border border-[var(--koda-border-strong)] px-3 py-2 text-xs font-mono text-[var(--koda-text)] focus:border-indigo-500 focus:outline-none"
                />
              </div>
            ) : (
              <div>
                <label className="flex items-center gap-2 text-xs font-semibold text-[var(--koda-text)] uppercase tracking-wider mb-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={restartEnabled}
                    onChange={(e) => setRestartEnabled(e.target.checked)}
                    className="rounded border-[var(--koda-border-strong)] bg-[var(--koda-surface-alt)] text-indigo-500"
                  />
                  <span className="flex items-center gap-1">
                    <RotateCcw className="h-3 w-3 text-amber-400" />
                    Restart With
                  </span>
                </label>
                <input
                  type="number"
                  disabled={!restartEnabled}
                  value={restartWith}
                  onChange={(e) => setRestartWith(e.target.value)}
                  className="w-full rounded-lg bg-[var(--koda-surface-alt)] border border-[var(--koda-border-strong)] px-3 py-2 text-xs font-mono text-[var(--koda-text)] focus:border-indigo-500 focus:outline-none disabled:opacity-50"
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[var(--koda-text)] uppercase tracking-wider mb-1.5">
                Increment By
              </label>
              <input
                type="number"
                value={incrementBy}
                onChange={(e) => setIncrementBy(e.target.value)}
                className="w-full rounded-lg bg-[var(--koda-surface-alt)] border border-[var(--koda-border-strong)] px-3 py-2 text-xs font-mono text-[var(--koda-text)] focus:border-indigo-500 focus:outline-none"
              />
            </div>

            {mode === 'create' ? (
              <div>
                <label className="block text-xs font-semibold text-[var(--koda-text)] uppercase tracking-wider mb-1.5">
                  Storage Engine
                </label>
                <select
                  value={engine}
                  onChange={(e) => setEngine(e.target.value)}
                  className="w-full rounded-lg bg-[var(--koda-surface-alt)] border border-[var(--koda-border-strong)] px-3 py-2 text-xs font-mono text-[var(--koda-text)] focus:border-indigo-500 focus:outline-none"
                >
                  <option value="">Default</option>
                  <option value="InnoDB">InnoDB</option>
                  <option value="MyISAM">MyISAM</option>
                  <option value="Aria">Aria</option>
                </select>
              </div>
            ) : (
              <div className="flex items-end pb-2">
                <label className="flex items-center gap-2 text-xs text-[var(--koda-text)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cycle}
                    onChange={(e) => setCycle(e.target.checked)}
                    className="rounded border-[var(--koda-border-strong)] bg-[var(--koda-surface-alt)] text-indigo-500"
                  />
                  <span>CYCLE (wrap around when reaching limit)</span>
                </label>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="flex items-center gap-2 text-xs font-semibold text-[var(--koda-text)] uppercase tracking-wider mb-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={hasMinValue}
                  onChange={(e) => setHasMinValue(e.target.checked)}
                  className="rounded border-[var(--koda-border-strong)] bg-[var(--koda-surface-alt)] text-indigo-500"
                />
                <span>MINVALUE (otherwise NOMINVALUE)</span>
              </label>
              <input
                type="number"
                disabled={!hasMinValue}
                value={minValue}
                onChange={(e) => setMinValue(e.target.value)}
                className="w-full rounded-lg bg-[var(--koda-surface-alt)] border border-[var(--koda-border-strong)] px-3 py-2 text-xs font-mono text-[var(--koda-text)] focus:border-indigo-500 focus:outline-none disabled:opacity-50"
              />
            </div>

            <div>
              <label className="flex items-center gap-2 text-xs font-semibold text-[var(--koda-text)] uppercase tracking-wider mb-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={hasMaxValue}
                  onChange={(e) => setHasMaxValue(e.target.checked)}
                  className="rounded border-[var(--koda-border-strong)] bg-[var(--koda-surface-alt)] text-indigo-500"
                />
                <span>MAXVALUE (otherwise NOMAXVALUE)</span>
              </label>
              <input
                type="number"
                disabled={!hasMaxValue}
                value={maxValue}
                onChange={(e) => setMaxValue(e.target.value)}
                className="w-full rounded-lg bg-[var(--koda-surface-alt)] border border-[var(--koda-border-strong)] px-3 py-2 text-xs font-mono text-[var(--koda-text)] focus:border-indigo-500 focus:outline-none disabled:opacity-50"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
            <div>
              <label className="flex items-center gap-2 text-xs font-semibold text-[var(--koda-text)] uppercase tracking-wider mb-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={useCache}
                  onChange={(e) => setUseCache(e.target.checked)}
                  className="rounded border-[var(--koda-border-strong)] bg-[var(--koda-surface-alt)] text-indigo-500"
                />
                <span>CACHE (otherwise NOCACHE)</span>
              </label>
              <input
                type="number"
                min={1}
                disabled={!useCache}
                value={cacheSize}
                onChange={(e) => setCacheSize(e.target.value)}
                className="w-full rounded-lg bg-[var(--koda-surface-alt)] border border-[var(--koda-border-strong)] px-3 py-2 text-xs font-mono text-[var(--koda-text)] focus:border-indigo-500 focus:outline-none disabled:opacity-50"
              />
            </div>

            {mode === 'create' && (
              <div className="space-y-2 pt-4">
                <label className="flex items-center gap-2 text-xs text-[var(--koda-text)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cycle}
                    onChange={(e) => setCycle(e.target.checked)}
                    className="rounded border-[var(--koda-border-strong)] bg-[var(--koda-surface-alt)] text-indigo-500"
                  />
                  <span>CYCLE</span>
                </label>
                <label className="flex items-center gap-2 text-xs text-[var(--koda-text)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ifNotExists}
                    onChange={(e) => setIfNotExists(e.target.checked)}
                    className="rounded border-[var(--koda-border-strong)] bg-[var(--koda-surface-alt)] text-indigo-500"
                  />
                  <span>IF NOT EXISTS</span>
                </label>
              </div>
            )}
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-semibold text-[var(--koda-text)] uppercase tracking-wider">
                SQL Preview
              </span>
              {onOpenInConsole && (
                <button
                  type="button"
                  onClick={() => {
                    onOpenInConsole(generatedSql);
                    onClose();
                  }}
                  className="flex items-center gap-1 text-[11px] text-indigo-400 hover:text-indigo-300 cursor-pointer"
                >
                  <Terminal className="h-3 w-3" />
                  <span>Open in Console</span>
                </button>
              )}
            </div>
            <pre className="rounded-lg bg-[#0d0e12] border border-[var(--koda-border)] p-3 text-[11px] font-mono text-emerald-300 overflow-x-auto whitespace-pre-wrap">
              {generatedSql}
            </pre>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--koda-border)]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-xs font-medium text-[var(--koda-text-muted)] hover:text-[var(--koda-text)] hover:bg-[#1e2028] transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white transition-colors disabled:opacity-50 cursor-pointer"
            >
              {isSubmitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              <span>
                {isSubmitting
                  ? 'Executing...'
                  : mode === 'create'
                  ? 'Create Sequence'
                  : 'Apply Changes'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
