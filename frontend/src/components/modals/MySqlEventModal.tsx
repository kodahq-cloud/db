import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Clock,
  X,
  Plus,
  RefreshCw,
  Power,
  PowerOff,
  Pencil,
  Trash2,
  Terminal,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  Play,
} from 'lucide-react';
import { QueryService } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';
import { quoteMySqlString, quoteSqlIdentifier } from '../../utils/sqlIdentifier';
import { alertError, alertSuccess, confirmDialog } from '../../stores/useAlertStore';

export interface MySqlEventModalProps {
  isOpen: boolean;
  onClose: () => void;
  connectionId: string;
  database: string;
  driver?: string;
  isReadOnly?: boolean;
  initialEventName?: string;
  initialTab?: 'list' | 'form';
  onChanged?: () => void;
  onOpenInConsole?: (sql: string, title?: string) => void;
}

interface EventRow {
  name: string;
  status: string;
  eventType: string;
  intervalValue: string;
  intervalField: string;
  executeAt: string;
  starts: string;
  ends: string;
  onCompletion: string;
  comment: string;
  definer: string;
  lastExecuted: string;
  definition: string;
}

const INTERVAL_FIELDS = [
  'SECOND',
  'MINUTE',
  'HOUR',
  'DAY',
  'WEEK',
  'MONTH',
  'QUARTER',
  'YEAR',
] as const;

export const MySqlEventModal: React.FC<MySqlEventModalProps> = ({
  isOpen,
  onClose,
  connectionId,
  database,
  driver = 'mysql',
  isReadOnly = false,
  initialEventName,
  initialTab = 'list',
  onChanged,
  onOpenInConsole,
}) => {
  const qDriver = driver === 'mariadb' ? 'mariadb' : 'mysql';

  const [activeTab, setActiveTab] = useState<'list' | 'form'>(initialTab);
  const [formMode, setFormMode] = useState<'create' | 'alter'>('create');

  const [schedulerStatus, setSchedulerStatus] = useState<string>('UNKNOWN');
  const [togglingScheduler, setTogglingScheduler] = useState(false);

  const [events, setEvents] = useState<EventRow[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busyEvent, setBusyEvent] = useState<string | null>(null);

  // Form state
  const [eventName, setEventName] = useState('');
  const [ifNotExists, setIfNotExists] = useState(true);
  const [scheduleType, setScheduleType] = useState<'RECURRING' | 'ONE TIME'>('RECURRING');
  const [intervalValue, setIntervalValue] = useState('1');
  const [intervalField, setIntervalField] = useState<string>('DAY');
  const [executeAt, setExecuteAt] = useState('CURRENT_TIMESTAMP + INTERVAL 1 HOUR');
  const [starts, setStarts] = useState('');
  const [ends, setEnds] = useState('');
  const [onCompletion, setOnCompletion] = useState<'PRESERVE' | 'NOT PRESERVE'>('PRESERVE');
  const [eventStatus, setEventStatus] = useState<'ENABLE' | 'DISABLE' | 'DISABLE ON SLAVE'>('ENABLE');
  const [comment, setComment] = useState('');
  const [definition, setDefinition] = useState('BEGIN\n  -- SQL statements here\n  DO 1;\nEND');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const loadEventsAndScheduler = useCallback(async () => {
    if (!connectionId || !database) return;
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const [schedRes, evRes] = await Promise.all([
        QueryService.ExecuteQuery({
          executionId: `ev-sched-${Date.now()}`,
          skipHistory: true,
          connectionId,
          database,
          schema: database,
          sql: 'SELECT @@GLOBAL.event_scheduler AS event_scheduler;',
          limit: 1,
          offset: 0,
        } as any).catch(() => null),
        QueryService.ExecuteQuery({
          executionId: `ev-list-${Date.now()}`,
          skipHistory: true,
          connectionId,
          database,
          schema: database,
          sql: `SELECT EVENT_NAME, STATUS, EVENT_TYPE, COALESCE(INTERVAL_VALUE, '') AS INTERVAL_VALUE, COALESCE(INTERVAL_FIELD, '') AS INTERVAL_FIELD, COALESCE(CAST(EXECUTE_AT AS CHAR), '') AS EXECUTE_AT, COALESCE(CAST(STARTS AS CHAR), '') AS STARTS, COALESCE(CAST(ENDS AS CHAR), '') AS ENDS, COALESCE(ON_COMPLETION, 'NOT PRESERVE') AS ON_COMPLETION, COALESCE(EVENT_COMMENT, '') AS EVENT_COMMENT, COALESCE(DEFINER, '') AS DEFINER, COALESCE(CAST(LAST_EXECUTED AS CHAR), '') AS LAST_EXECUTED, COALESCE(EVENT_DEFINITION, '') AS EVENT_DEFINITION FROM information_schema.EVENTS WHERE EVENT_SCHEMA = ${quoteMySqlString(database)} ORDER BY EVENT_NAME;`,
          limit: 500,
          offset: 0,
        } as any),
      ]);

      const schedVal = schedRes?.rows?.[0]?.[0];
      setSchedulerStatus(schedVal ? String(schedVal).toUpperCase() : 'UNKNOWN');

      const cols = (evRes?.columns || []).map((c: any) => String(c.name || '').toUpperCase());
      const colIdx = (name: string) => cols.indexOf(name);
      const parsed: EventRow[] = (evRes?.rows || [])
        .filter((row): row is any[] => Array.isArray(row))
        .map((row) => {
        const get = (name: string) => {
          const i = colIdx(name);
          return i >= 0 && row[i] !== null && row[i] !== undefined ? String(row[i]) : '';
        };
        return {
          name: get('EVENT_NAME'),
          status: get('STATUS') || 'ENABLED',
          eventType: get('EVENT_TYPE') || 'RECURRING',
          intervalValue: get('INTERVAL_VALUE'),
          intervalField: get('INTERVAL_FIELD'),
          executeAt: get('EXECUTE_AT'),
          starts: get('STARTS'),
          ends: get('ENDS'),
          onCompletion: get('ON_COMPLETION') || 'NOT PRESERVE',
          comment: get('EVENT_COMMENT'),
          definer: get('DEFINER'),
          lastExecuted: get('LAST_EXECUTED'),
          definition: get('EVENT_DEFINITION'),
        };
      });
      setEvents(parsed);
      return parsed;
    } catch (err: any) {
      setErrorMsg(err?.message || String(err));
      return [];
    } finally {
      setIsLoading(false);
    }
  }, [connectionId, database]);

  const startCreate = useCallback(() => {
    setFormMode('create');
    setEventName('');
    setIfNotExists(true);
    setScheduleType('RECURRING');
    setIntervalValue('1');
    setIntervalField('DAY');
    setExecuteAt('CURRENT_TIMESTAMP + INTERVAL 1 HOUR');
    setStarts('');
    setEnds('');
    setOnCompletion('PRESERVE');
    setEventStatus('ENABLE');
    setComment('');
    setDefinition('BEGIN\n  -- SQL statements here\n  DO 1;\nEND');
    setActiveTab('form');
  }, []);

  const startEdit = useCallback((ev: EventRow) => {
    setFormMode('alter');
    setEventName(ev.name);
    setScheduleType(ev.eventType === 'ONE TIME' ? 'ONE TIME' : 'RECURRING');
    setIntervalValue(ev.intervalValue || '1');
    setIntervalField(ev.intervalField || 'DAY');
    setExecuteAt(ev.executeAt ? quoteMySqlString(ev.executeAt) : 'CURRENT_TIMESTAMP + INTERVAL 1 HOUR');
    setStarts(ev.starts || '');
    setEnds(ev.ends || '');
    setOnCompletion(ev.onCompletion === 'PRESERVE' ? 'PRESERVE' : 'NOT PRESERVE');
    if (ev.status === 'DISABLED') setEventStatus('DISABLE');
    else if (ev.status === 'SLAVESIDE_DISABLED') setEventStatus('DISABLE ON SLAVE');
    else setEventStatus('ENABLE');
    setComment(ev.comment || '');
    setDefinition(ev.definition || 'DO 1');
    setActiveTab('form');
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setActiveTab(initialTab);
    if (initialTab === 'form' && !initialEventName) {
      startCreate();
    }
    loadEventsAndScheduler().then((loaded) => {
      if (initialEventName && loaded && loaded.length > 0) {
        const match = loaded.find((e) => e.name === initialEventName);
        if (match) startEdit(match);
      }
    });
  }, [isOpen, initialTab, initialEventName, loadEventsAndScheduler, startCreate, startEdit]);

  const handleToggleScheduler = async () => {
    if (isReadOnly) return;
    const nextVal = schedulerStatus === 'ON' ? 'OFF' : 'ON';
    setTogglingScheduler(true);
    try {
      await QueryService.ExecuteQuery({
        executionId: `ev-sched-set-${Date.now()}`,
        connectionId,
        database,
        schema: database,
        sql: `SET GLOBAL event_scheduler = ${nextVal};`,
        limit: 1,
        offset: 0,
      } as any);
      setSchedulerStatus(nextVal);
      alertSuccess(`Global event_scheduler set to ${nextVal}.`, 'Event Scheduler Updated');
    } catch (err: any) {
      alertError(err?.message || String(err), 'Failed to Update Event Scheduler');
    } finally {
      setTogglingScheduler(false);
    }
  };

  const handleToggleEventStatus = async (ev: EventRow) => {
    if (isReadOnly) return;
    const nextAction = ev.status === 'ENABLED' ? 'DISABLE' : 'ENABLE';
    const qTarget = `${quoteSqlIdentifier(qDriver, database)}.${quoteSqlIdentifier(qDriver, ev.name)}`;
    setBusyEvent(ev.name);
    try {
      await QueryService.ExecuteQuery({
        executionId: `ev-toggle-${Date.now()}`,
        connectionId,
        database,
        schema: database,
        sql: `ALTER EVENT ${qTarget} ${nextAction};`,
        limit: 10,
        offset: 0,
      } as any);
      alertSuccess(
        `Event "${ev.name}" ${nextAction === 'ENABLE' ? 'enabled' : 'disabled'}.`,
        'Event Updated'
      );
      await loadEventsAndScheduler();
      onChanged?.();
    } catch (err: any) {
      alertError(err?.message || String(err), 'Toggle Event Failed');
    } finally {
      setBusyEvent(null);
    }
  };

  const handleDropEvent = async (ev: EventRow) => {
    if (isReadOnly) return;
    const ok = await confirmDialog({
      title: 'Drop Scheduled Event',
      message: `Are you sure you want to DROP event "${ev.name}"? This action cannot be undone.`,
      confirmLabel: 'Drop Event',
      isDanger: true,
    });
    if (!ok) return;

    const qTarget = `${quoteSqlIdentifier(qDriver, database)}.${quoteSqlIdentifier(qDriver, ev.name)}`;
    setBusyEvent(ev.name);
    try {
      await QueryService.ExecuteQuery({
        executionId: `ev-drop-${Date.now()}`,
        connectionId,
        database,
        schema: database,
        sql: `DROP EVENT ${qTarget};`,
        limit: 10,
        offset: 0,
      } as any);
      alertSuccess(`Event "${ev.name}" dropped.`, 'Event Dropped');
      await loadEventsAndScheduler();
      onChanged?.();
    } catch (err: any) {
      alertError(err?.message || String(err), 'Drop Event Failed');
    } finally {
      setBusyEvent(null);
    }
  };

  const generatedSql = useMemo(() => {
    const cleanName = eventName.trim() || 'ev_name';
    const qTarget = `${quoteSqlIdentifier(qDriver, database)}.${quoteSqlIdentifier(qDriver, cleanName)}`;
    const lines: string[] = [];

    if (formMode === 'create') {
      lines.push(`CREATE EVENT ${ifNotExists ? 'IF NOT EXISTS ' : ''}${qTarget}`);
    } else {
      lines.push(`ALTER EVENT ${qTarget}`);
    }

    if (scheduleType === 'ONE TIME') {
      lines.push(`  ON SCHEDULE AT ${executeAt.trim() || 'CURRENT_TIMESTAMP + INTERVAL 1 HOUR'}`);
    } else {
      let sched = `  ON SCHEDULE EVERY ${intervalValue.trim() || '1'} ${intervalField}`;
      if (starts.trim()) {
        const s = starts.trim();
        sched += ` STARTS ${s.startsWith("'") || s.toUpperCase().includes('CURRENT_TIMESTAMP') ? s : quoteMySqlString(s)}`;
      }
      if (ends.trim()) {
        const e = ends.trim();
        sched += ` ENDS ${e.startsWith("'") || e.toUpperCase().includes('CURRENT_TIMESTAMP') ? e : quoteMySqlString(e)}`;
      }
      lines.push(sched);
    }

    lines.push(`  ON COMPLETION ${onCompletion}`);
    lines.push(`  ${eventStatus}`);

    if (comment.trim()) {
      lines.push(`  COMMENT ${quoteMySqlString(comment.trim())}`);
    }

    const body = definition.trim() || 'DO 1';
    lines.push(`  DO ${body.replace(/;+$/, '')};`);

    return lines.join('\n');
  }, [
    qDriver,
    database,
    eventName,
    formMode,
    ifNotExists,
    scheduleType,
    executeAt,
    intervalValue,
    intervalField,
    starts,
    ends,
    onCompletion,
    eventStatus,
    comment,
    definition,
  ]);

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!eventName.trim()) {
      setErrorMsg('Event name is required.');
      return;
    }
    setIsSubmitting(true);
    setErrorMsg(null);
    try {
      await QueryService.ExecuteQuery({
        executionId: `ev-${formMode}-${Date.now()}`,
        connectionId,
        database,
        schema: database,
        sql: generatedSql,
        limit: 10,
        offset: 0,
      } as any);
      alertSuccess(
        formMode === 'create'
          ? `Event "${eventName.trim()}" created.`
          : `Event "${eventName.trim()}" updated.`,
        formMode === 'create' ? 'Event Created' : 'Event Updated'
      );
      await loadEventsAndScheduler();
      onChanged?.();
      setActiveTab('list');
    } catch (err: any) {
      const msg = err?.message || String(err);
      setErrorMsg(msg);
      alertError(msg, formMode === 'create' ? 'Create Event Failed' : 'Alter Event Failed');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  const isSchedulerOff = schedulerStatus === 'OFF' || schedulerStatus === 'DISABLED';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-xs p-4 animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl rounded-2xl border border-[var(--koda-border-strong)] bg-[var(--koda-bg)] shadow-2xl animate-in zoom-in-95 duration-150 flex flex-col overflow-hidden text-[var(--koda-text)] max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-6 py-4 border-b border-[var(--koda-border)] bg-[#16171f]">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border bg-cyan-500/15 border-cyan-500/30 text-cyan-400">
              <Clock className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-[var(--koda-text)]">
                Scheduled Events — {database}
              </h3>
              <p className="text-[11px] text-[var(--koda-text-muted)] font-mono">
                {driver.toUpperCase()} Event Scheduler ({events.length} event{events.length === 1 ? '' : 's'})
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => loadEventsAndScheduler()}
              disabled={isLoading}
              title="Refresh events"
              className="p-1.5 rounded-lg text-[var(--koda-text-muted)] hover:text-[var(--koda-text)] hover:bg-white/10 transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-[var(--koda-text-muted)] hover:text-[var(--koda-text)] hover:bg-white/10 transition-colors cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Global @@event_scheduler Banner */}
        <div
          className={`flex flex-wrap items-center justify-between gap-3 px-6 py-2.5 border-b text-xs ${
            isSchedulerOff
              ? 'bg-amber-950/35 border-amber-700/40 text-amber-200'
              : schedulerStatus === 'ON'
              ? 'bg-emerald-950/25 border-[var(--koda-border)] text-emerald-200'
              : 'bg-[var(--koda-surface)] border-[var(--koda-border)] text-[var(--koda-text)]'
          }`}
        >
          <div className="flex items-center gap-2">
            {isSchedulerOff ? (
              <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
            ) : (
              <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
            )}
            <span className="font-mono text-[11px]">
              @@GLOBAL.event_scheduler ={' '}
              <strong
                className={
                  isSchedulerOff
                    ? 'text-amber-300'
                    : schedulerStatus === 'ON'
                    ? 'text-emerald-300'
                    : 'text-[var(--koda-text)]'
                }
              >
                {schedulerStatus}
              </strong>
            </span>
            {isSchedulerOff && (
              <span className="text-[11px] text-amber-300/90">
                (Enabled events will not run while the global scheduler is {schedulerStatus})
              </span>
            )}
          </div>

          {!isReadOnly && schedulerStatus !== 'UNKNOWN' && schedulerStatus !== 'DISABLED' && (
            <button
              type="button"
              disabled={togglingScheduler}
              onClick={handleToggleScheduler}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                schedulerStatus === 'ON'
                  ? 'bg-zinc-800 hover:bg-zinc-700 text-[var(--koda-text)] border border-zinc-700'
                  : 'bg-emerald-600 hover:bg-emerald-500 text-white'
              }`}
            >
              {togglingScheduler
                ? 'Updating...'
                : schedulerStatus === 'ON'
                ? 'Turn OFF (SET GLOBAL)'
                : 'Turn ON (SET GLOBAL)'}
            </button>
          )}
        </div>

        {/* Tabs */}
        <div className="flex items-center justify-between px-6 pt-3 border-b border-[var(--koda-border)] bg-[var(--koda-bg)]">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setActiveTab('list')}
              className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
                activeTab === 'list'
                  ? 'border-cyan-400 text-cyan-300'
                  : 'border-transparent text-[var(--koda-text-muted)] hover:text-[var(--koda-text)]'
              }`}
            >
              Events ({events.length})
            </button>
            {!isReadOnly && (
              <button
                type="button"
                onClick={() => {
                  if (activeTab !== 'form') startCreate();
                }}
                className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
                  activeTab === 'form'
                    ? 'border-cyan-400 text-cyan-300'
                    : 'border-transparent text-[var(--koda-text-muted)] hover:text-[var(--koda-text)]'
                }`}
              >
                {formMode === 'alter' && activeTab === 'form'
                  ? `Edit Event: ${eventName}`
                  : 'Create Event'}
              </button>
            )}
          </div>

          {activeTab === 'list' && !isReadOnly && (
            <button
              type="button"
              onClick={startCreate}
              className="mb-1.5 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 text-white transition-colors cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New Event</span>
            </button>
          )}
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto flex-1 space-y-4">
          {errorMsg && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-300 font-mono break-all">
              {errorMsg}
            </div>
          )}

          {activeTab === 'list' ? (
            isLoading && events.length === 0 ? (
              <div className="flex items-center justify-center py-12 text-xs text-[var(--koda-text-muted)] gap-2">
                <Loader2 className="h-4 w-4 animate-spin text-cyan-400" />
                <span>Loading scheduled events...</span>
              </div>
            ) : events.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--koda-border-strong)] py-12 text-center space-y-2">
                <Clock className="h-8 w-8 text-zinc-600 mx-auto" />
                <p className="text-xs text-[var(--koda-text-muted)]">
                  No scheduled events found in <span className="font-mono text-[var(--koda-text)]">{database}</span>.
                </p>
                {!isReadOnly && (
                  <button
                    type="button"
                    onClick={startCreate}
                    className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-cyan-600 hover:bg-cyan-500 text-white cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Create First Event</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                {events.map((ev) => {
                  const isEnabled = ev.status === 'ENABLED';
                  const scheduleSummary =
                    ev.eventType === 'ONE TIME'
                      ? `AT ${ev.executeAt || '—'}`
                      : `EVERY ${ev.intervalValue} ${ev.intervalField}`;
                  const isBusy = busyEvent === ev.name;

                  return (
                    <div
                      key={ev.name}
                      className="rounded-xl border border-[var(--koda-border)] bg-[var(--koda-surface)] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-xs font-semibold text-[var(--koda-text)] truncate">
                            {ev.name}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold border ${
                              isEnabled
                                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                                : ev.status === 'SLAVESIDE_DISABLED'
                                ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                                : 'bg-zinc-700/40 text-[var(--koda-text-muted)] border-zinc-600/40'
                            }`}
                          >
                            {ev.status}
                          </span>
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-cyan-500/10 text-cyan-300 border border-cyan-500/20">
                            {scheduleSummary}
                          </span>
                        </div>

                        <div className="text-[11px] text-[var(--koda-text-muted)] flex flex-wrap gap-x-3 gap-y-0.5">
                          <span>On completion: {ev.onCompletion}</span>
                          {ev.lastExecuted && <span>Last run: {ev.lastExecuted}</span>}
                          {ev.comment && <span className="text-zinc-500">• {ev.comment}</span>}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {!isReadOnly && (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleToggleEventStatus(ev)}
                              title={isEnabled ? 'Disable event' : 'Enable event'}
                              className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer disabled:opacity-50 ${
                                isEnabled
                                  ? 'border-amber-500/30 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
                                  : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                              }`}
                            >
                              {isEnabled ? (
                                <>
                                  <PowerOff className="h-3 w-3" />
                                  <span>Disable</span>
                                </>
                              ) : (
                                <>
                                  <Power className="h-3 w-3" />
                                  <span>Enable</span>
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => startEdit(ev)}
                              title="Edit / Alter event"
                              className="p-1.5 rounded-lg border border-[var(--koda-border-strong)] bg-[var(--koda-surface-alt)] text-[var(--koda-text)] hover:text-white hover:border-cyan-500/50 transition-colors cursor-pointer disabled:opacity-50"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleDropEvent(ev)}
                              title="Drop event"
                              className="p-1.5 rounded-lg border border-[var(--koda-border-strong)] bg-[var(--koda-surface-alt)] text-rose-400 hover:text-white hover:bg-rose-600 transition-colors cursor-pointer disabled:opacity-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          ) : (
            <form onSubmit={handleSubmitForm} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-[var(--koda-text)] uppercase tracking-wider mb-1.5">
                    Event Name <span className="text-rose-400">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    disabled={formMode === 'alter'}
                    placeholder="e.g. ev_cleanup_logs"
                    value={eventName}
                    onChange={(e) => setEventName(e.target.value)}
                    className="w-full rounded-lg bg-[var(--koda-surface-alt)] border border-[var(--koda-border-strong)] px-3 py-2 text-xs font-mono text-[var(--koda-text)] placeholder-zinc-500 focus:border-cyan-500 focus:outline-none disabled:opacity-60"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--koda-text)] uppercase tracking-wider mb-1.5">
                    Schedule Type
                  </label>
                  <select
                    value={scheduleType}
                    onChange={(e) => setScheduleType(e.target.value as 'RECURRING' | 'ONE TIME')}
                    className="w-full rounded-lg bg-[var(--koda-surface-alt)] border border-[var(--koda-border-strong)] px-3 py-2 text-xs font-mono text-[var(--koda-text)] focus:border-cyan-500 focus:outline-none"
                  >
                    <option value="RECURRING">RECURRING (EVERY ...)</option>
                    <option value="ONE TIME">ONE TIME (AT ...)</option>
                  </select>
                </div>
              </div>

              {scheduleType === 'RECURRING' ? (
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[var(--koda-text)] uppercase tracking-wider mb-1.5">
                      Every
                    </label>
                    <input
                      type="text"
                      value={intervalValue}
                      onChange={(e) => setIntervalValue(e.target.value)}
                      placeholder="1"
                      className="w-full rounded-lg bg-[var(--koda-surface-alt)] border border-[var(--koda-border-strong)] px-3 py-2 text-xs font-mono text-[var(--koda-text)] focus:border-cyan-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[var(--koda-text)] uppercase tracking-wider mb-1.5">
                      Unit
                    </label>
                    <select
                      value={intervalField}
                      onChange={(e) => setIntervalField(e.target.value)}
                      className="w-full rounded-lg bg-[var(--koda-surface-alt)] border border-[var(--koda-border-strong)] px-3 py-2 text-xs font-mono text-[var(--koda-text)] focus:border-cyan-500 focus:outline-none"
                    >
                      {INTERVAL_FIELDS.map((f) => (
                        <option key={f} value={f}>
                          {f}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[var(--koda-text)] uppercase tracking-wider mb-1.5">
                      Starts (Optional)
                    </label>
                    <input
                      type="text"
                      value={starts}
                      onChange={(e) => setStarts(e.target.value)}
                      placeholder="CURRENT_TIMESTAMP"
                      className="w-full rounded-lg bg-[var(--koda-surface-alt)] border border-[var(--koda-border-strong)] px-3 py-2 text-xs font-mono text-[var(--koda-text)] placeholder-zinc-600 focus:border-cyan-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[var(--koda-text)] uppercase tracking-wider mb-1.5">
                      Ends (Optional)
                    </label>
                    <input
                      type="text"
                      value={ends}
                      onChange={(e) => setEnds(e.target.value)}
                      placeholder="YYYY-MM-DD HH:MM:SS"
                      className="w-full rounded-lg bg-[var(--koda-surface-alt)] border border-[var(--koda-border-strong)] px-3 py-2 text-xs font-mono text-[var(--koda-text)] placeholder-zinc-600 focus:border-cyan-500 focus:outline-none"
                    />
                  </div>
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-semibold text-[var(--koda-text)] uppercase tracking-wider mb-1.5">
                    Execute At (Expression or Timestamp)
                  </label>
                  <input
                    type="text"
                    value={executeAt}
                    onChange={(e) => setExecuteAt(e.target.value)}
                    placeholder="CURRENT_TIMESTAMP + INTERVAL 1 HOUR"
                    className="w-full rounded-lg bg-[var(--koda-surface-alt)] border border-[var(--koda-border-strong)] px-3 py-2 text-xs font-mono text-[var(--koda-text)] focus:border-cyan-500 focus:outline-none"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-[var(--koda-text)] uppercase tracking-wider mb-1.5">
                    Status
                  </label>
                  <select
                    value={eventStatus}
                    onChange={(e) =>
                      setEventStatus(e.target.value as 'ENABLE' | 'DISABLE' | 'DISABLE ON SLAVE')
                    }
                    className="w-full rounded-lg bg-[var(--koda-surface-alt)] border border-[var(--koda-border-strong)] px-3 py-2 text-xs font-mono text-[var(--koda-text)] focus:border-cyan-500 focus:outline-none"
                  >
                    <option value="ENABLE">ENABLE</option>
                    <option value="DISABLE">DISABLE</option>
                    <option value="DISABLE ON SLAVE">DISABLE ON SLAVE</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--koda-text)] uppercase tracking-wider mb-1.5">
                    On Completion
                  </label>
                  <select
                    value={onCompletion}
                    onChange={(e) => setOnCompletion(e.target.value as 'PRESERVE' | 'NOT PRESERVE')}
                    className="w-full rounded-lg bg-[var(--koda-surface-alt)] border border-[var(--koda-border-strong)] px-3 py-2 text-xs font-mono text-[var(--koda-text)] focus:border-cyan-500 focus:outline-none"
                  >
                    <option value="PRESERVE">PRESERVE</option>
                    <option value="NOT PRESERVE">NOT PRESERVE</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--koda-text)] uppercase tracking-wider mb-1.5">
                    Comment (Optional)
                  </label>
                  <input
                    type="text"
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    placeholder="Event description"
                    className="w-full rounded-lg bg-[var(--koda-surface-alt)] border border-[var(--koda-border-strong)] px-3 py-2 text-xs font-mono text-[var(--koda-text)] placeholder-zinc-600 focus:border-cyan-500 focus:outline-none"
                  />
                </div>
              </div>

              {formMode === 'create' && (
                <label className="flex items-center gap-2 text-xs text-[var(--koda-text)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ifNotExists}
                    onChange={(e) => setIfNotExists(e.target.checked)}
                    className="rounded border-[var(--koda-border-strong)] bg-[var(--koda-surface-alt)] text-cyan-500"
                  />
                  <span>IF NOT EXISTS</span>
                </label>
              )}

              <div>
                <label className="block text-xs font-semibold text-[var(--koda-text)] uppercase tracking-wider mb-1.5">
                  DO Body (SQL Statement or BEGIN ... END) <span className="text-rose-400">*</span>
                </label>
                <textarea
                  rows={4}
                  required
                  value={definition}
                  onChange={(e) => setDefinition(e.target.value)}
                  className="w-full rounded-lg bg-[var(--koda-surface-alt)] border border-[var(--koda-border-strong)] px-3 py-2 text-xs font-mono text-[var(--koda-text)] focus:border-cyan-500 focus:outline-none"
                />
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
                        onOpenInConsole(generatedSql, `${eventName.trim() || 'event'}.sql`);
                        onClose();
                      }}
                      className="flex items-center gap-1 text-[11px] text-cyan-400 hover:text-cyan-300 cursor-pointer"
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
                  onClick={() => setActiveTab('list')}
                  className="px-4 py-2 rounded-lg text-xs font-medium text-[var(--koda-text-muted)] hover:text-[var(--koda-text)] hover:bg-[#1e2028] transition-colors cursor-pointer"
                >
                  Back to List
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 text-white transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {isSubmitting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {isSubmitting
                      ? 'Executing...'
                      : formMode === 'create'
                      ? 'Create Event'
                      : 'Apply Changes'}
                  </span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
