import React, { useEffect, useState, useRef } from 'react';
import { Dialog } from '../../../../../core/ui';
import { useWorkbenchStore } from '../../stores/useWorkbenchStore';
import { useConnectionStore } from '../../stores/useConnectionStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { SchemaService } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';
import {
  LuSearch as Search,
  LuTable as Table,
  LuDatabase as Database,
  LuTerminal as Terminal,
  LuFileCode as FileCode,
  LuSettings as SettingsIcon,
  LuFilter as Filter,
  LuCheck as Check,
  LuChevronUp as ChevronUp,
  LuArrowDownUp as ArrowDownUp,
  LuBookOpen as BookOpen,
} from 'react-icons/lu';
import { DbDriverIcon } from '../common/DbDriverIcon';
import { getDriverCapabilities, getDefaultDatabase, getDefaultSchema } from '../../utils/driverCapabilities';

interface SearchResultItem {
  id: string;
  kind: 'table' | 'view' | 'console' | 'connection';
  title: string;
  subtitle: string;
  badge: string;
  connectionId?: string;
  database?: string;
  schema?: string;
  table?: string;
  consoleData?: any;
}

const computeMatchScore = (titleRaw: string, rawQuery: string): number => {
  const q = rawQuery.trim().toLowerCase();
  const t = (titleRaw || '').trim().toLowerCase();
  if (!q || !t) return 0;

  // 1. Exact match (highest priority)
  if (t === q) {
    return titleRaw.trim() === rawQuery.trim() ? 10010 : 10000;
  }

  const lenDiff = Math.max(0, t.length - q.length);

  // 2. Prefix match (starts with query, e.g. "rnd_worksheet_share" for "rnd_worksheet")
  if (t.startsWith(q)) {
    const nextChar = t[q.length];
    const isWordBoundary = nextChar === '_' || nextChar === '-' || nextChar === '.' || nextChar === ' ';
    return 8000 + (isWordBoundary ? 200 : 0) - Math.min(500, lenDiff);
  }

  // 3. Contiguous substring match
  const idx = t.indexOf(q);
  if (idx !== -1) {
    const prevChar = idx > 0 ? t[idx - 1] : '';
    const isBoundaryStart = prevChar === '_' || prevChar === '-' || prevChar === '.' || prevChar === ' ';
    const isSuffix = idx + q.length === t.length;

    if (isBoundaryStart) {
      return 6000 + (isSuffix ? 200 : 0) - Math.min(300, idx * 5) - Math.min(500, lenDiff);
    }
    return 4000 + (isSuffix ? 100 : 0) - Math.min(300, idx * 5) - Math.min(500, lenDiff);
  }

  // 4. Token / segment match (e.g. when only some words match or matched via column metadata)
  const qTokens = q.split(/[_.\-\s]+/).filter(Boolean);
  const tTokens = t.split(/[_.\-\s]+/).filter(Boolean);

  if (qTokens.length > 0 && tTokens.length > 0) {
    let exactTokenMatches = 0;
    let partialTokenMatches = 0;
    for (const qt of qTokens) {
      if (tTokens.includes(qt)) {
        exactTokenMatches++;
      } else if (t.includes(qt)) {
        partialTokenMatches++;
      }
    }

    if (exactTokenMatches + partialTokenMatches === qTokens.length) {
      return 3000 + exactTokenMatches * 50 - Math.min(500, Math.abs(t.length - q.length));
    }

    if (exactTokenMatches > 0 || partialTokenMatches > 0) {
      const ratio = (exactTokenMatches + partialTokenMatches * 0.5) / qTokens.length;
      return 1000 + Math.round(ratio * 500) - Math.min(300, Math.abs(t.length - q.length) * 2);
    }
  }

  // 5. Fallback (matched only via column metadata in backend cache)
  return 100 - Math.min(90, Math.abs(t.length - q.length));
};

export const SearchEverywhere: React.FC = () => {
  const { isSearchEverywhereOpen, setSearchEverywhereOpen, openTab, consoles } = useWorkbenchStore();
  const {
    connections,
    activeConnectionId,
    activeDatabase,
    treeObjects,
    treeDatabases,
    visibleDatabases,
    setActiveConnection,
  } = useConnectionStore();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResultItem[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const [selectedConnectionIds, setSelectedConnectionIds] = useState<string[]>(() => {
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        const stored = localStorage.getItem('koda_db_search_filtered_connections');
        if (stored) {
          const parsed = JSON.parse(stored);
          if (Array.isArray(parsed)) return parsed;
        }
      } catch {}
    }
    return []; // Empty means "All Connections"
  });
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const filterContainerRef = useRef<HTMLDivElement>(null);

  const validSelectedConnIds = selectedConnectionIds.filter((id) =>
    connections.some((c) => c.id === id)
  );
  const isAllSelected =
    validSelectedConnIds.length === 0 || validSelectedConnIds.length === connections.length;

  const handleToggleConnection = (connId: string) => {
    let next: string[];
    if (isAllSelected) {
      next = connections.map((c) => c.id).filter((id) => id !== connId);
    } else if (validSelectedConnIds.includes(connId)) {
      next = validSelectedConnIds.filter((id) => id !== connId);
      if (next.length === 0) {
        next = [];
      }
    } else {
      next = [...validSelectedConnIds, connId];
      if (next.length === connections.length) {
        next = [];
      }
    }
    setSelectedConnectionIds(next);
    try {
      localStorage.setItem('koda_db_search_filtered_connections', JSON.stringify(next));
    } catch {}
  };

  const handleSelectOnly = (connId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const next = [connId];
    setSelectedConnectionIds(next);
    try {
      localStorage.setItem('koda_db_search_filtered_connections', JSON.stringify(next));
    } catch {}
  };

  const handleSelectAll = () => {
    setSelectedConnectionIds([]);
    try {
      localStorage.setItem('koda_db_search_filtered_connections', JSON.stringify([]));
    } catch {}
  };

  // Close filter popover on click outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        isFilterOpen &&
        filterContainerRef.current &&
        !filterContainerRef.current.contains(e.target as Node)
      ) {
        setIsFilterOpen(false);
      }
    };
    window.addEventListener('mousedown', handleClickOutside);
    return () => window.removeEventListener('mousedown', handleClickOutside);
  }, [isFilterOpen]);

  const isDatabaseVisible = (connId?: string, databaseName?: string): boolean => {
    if (!connId) return false;
    const conn = connections.find((c) => c.id === connId);
    if (!conn) return false;

    const targetDb = databaseName || conn.databaseName || getDefaultDatabase(conn.driver);

    // 1. If explicit visibleDatabases configuration exists for this connection:
    const visibleList = visibleDatabases[connId];
    if (visibleList !== undefined) {
      if (!targetDb) return false;
      return (
        visibleList.includes(targetDb) ||
        visibleList.some((d) => d.toLowerCase() === targetDb.toLowerCase())
      );
    }

    // 2. If no filter has been set yet, check known loaded databases:
    const knownDbs = treeDatabases[connId];
    if (knownDbs && knownDbs.length > 0) {
      if (!targetDb) return false;
      return (
        knownDbs.includes(targetDb) ||
        knownDbs.some((d) => d.toLowerCase() === targetDb.toLowerCase())
      );
    }

    // 3. Fallback: if database list hasn't been fetched yet, allow the connection's default database
    if (conn.databaseName) {
      return !targetDb || targetDb.toLowerCase() === conn.databaseName.toLowerCase();
    }

    return true;
  };

  useEffect(() => {
    if (isSearchEverywhereOpen) {
      setQuery('');
      setResults([]);
      setSelectedIndex(0);
      setIsFilterOpen(false);
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [isSearchEverywhereOpen]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isSearchEverywhereOpen) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        if (isFilterOpen) {
          setIsFilterOpen(false);
          inputRef.current?.focus();
          return;
        }
        setSearchEverywhereOpen(false);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((prev) => (results.length > 0 ? (prev + 1) % results.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((prev) => (results.length > 0 ? (prev - 1 + results.length) % results.length : 0));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (results[selectedIndex]) {
          handleSelectItem(results[selectedIndex]);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isSearchEverywhereOpen, results, selectedIndex, isFilterOpen]);

  // Scroll active item into view
  useEffect(() => {
    if (listRef.current) {
      const activeEl = listRef.current.children[selectedIndex] as HTMLElement | undefined;
      activeEl?.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedIndex]);

  useEffect(() => {
    const cleanQuery = query.trim();
    if (!cleanQuery) {
      setResults([]);
      setSelectedIndex(0);
      return;
    }

    const timer = setTimeout(async () => {
      try {
        const qLower = cleanQuery.toLowerCase();
        const items: SearchResultItem[] = [];

        // 1. Search cached schema objects across connections from backend
        let backendMatches: any[] = [];
        try {
          const targetConnId =
            !isAllSelected && validSelectedConnIds.length === 1 ? validSelectedConnIds[0] : '';
          const resp = await SchemaService.SearchEverywhere(targetConnId, cleanQuery);
          backendMatches = resp || [];
        } catch (err) {
          console.error('Backend search everywhere error:', err);
        }

        // 2. Search matching tables / views from in-memory treeObjects
        const memoryMatches: any[] = [];
        Object.entries(treeObjects).forEach(([key, objs]) => {
          // Key format: "connId:db:schema"
          const parts = key.split(':');
          const connId = parts[0] || '';
          const dbName = parts[1] || '';
          const schemaName = parts[2] || '';

          if (!isAllSelected && !validSelectedConnIds.includes(connId)) {
            return;
          }

          if (!isDatabaseVisible(connId, dbName)) {
            return;
          }

          (objs || []).forEach((o: any) => {
            if (o.name && o.name.toLowerCase().includes(qLower)) {
              memoryMatches.push({
                connectionId: connId,
                databaseName: dbName,
                schemaName: schemaName,
                objectType: o.type || 'table',
                objectName: o.name,
              });
            }
          });
        });

        // Deduplicate database objects & filter visible databases & filtered connections
        const seenObjMap = new Map<string, SearchResultItem>();
        for (const item of [...backendMatches, ...memoryMatches]) {
          if (!isAllSelected && !validSelectedConnIds.includes(item.connectionId)) {
            continue;
          }

          if (!isDatabaseVisible(item.connectionId, item.databaseName)) {
            continue;
          }

          const conn = connections.find((c) => c.id === item.connectionId);
          const driver = conn?.driver;
          const caps = getDriverCapabilities(driver);
          const isMultiSchema = caps.hasSeparateSchemas;

          let effectiveSchema = item.schemaName || '';
          if (!isMultiSchema) {
            effectiveSchema = getDefaultSchema(driver, item.databaseName || '');
          } else {
            if (!effectiveSchema || effectiveSchema === 'main') {
              effectiveSchema = getDefaultSchema(driver, item.databaseName || '');
            }
          }

          // Dedup key:
          // Single-schema engines: connectionId:databaseName:objectName (unique per table)
          // Multi-schema engines: connectionId:databaseName:effectiveSchema:objectName
          const dedupKey = isMultiSchema
            ? `${item.connectionId}:${item.databaseName}:${effectiveSchema}:${item.objectName}`
            : `${item.connectionId}:${item.databaseName}:${item.objectName}`;

          if (seenObjMap.has(dedupKey)) {
            continue;
          }

          let dbPath = item.databaseName || '';
          if (isMultiSchema) {
            dbPath = item.databaseName
              ? `${item.databaseName}${effectiveSchema ? '.' + effectiveSchema : ''}`
              : effectiveSchema;
          }

          const isView = item.objectType?.toLowerCase() === 'view';

          const badgeLabel = isView ? 'VIEW' : caps.entityLabel.toUpperCase();

          const resItem: SearchResultItem = {
            id: `obj-${dedupKey}`,
            kind: isView ? 'view' : 'table',
            title: item.objectName,
            subtitle: `› ${dbPath}`,
            badge: badgeLabel,
            connectionId: item.connectionId,
            database: item.databaseName,
            schema: effectiveSchema,
            table: item.objectName,
          };

          seenObjMap.set(dedupKey, resItem);
          items.push(resItem);
        }

        // 3. Search query consoles
        const matchingConsoles = consoles.filter((c) => c.title.toLowerCase().includes(qLower));
        for (const c of matchingConsoles) {
          if (c.connectionId && !isAllSelected && !validSelectedConnIds.includes(c.connectionId)) {
            continue;
          }
          if (c.database && !isDatabaseVisible(c.connectionId, c.database)) {
            continue;
          }
          const conn = connections.find((cn) => cn.id === c.connectionId);
          if (c.connectionId && !conn) {
            continue;
          }
          items.push({
            id: `console-${c.id}`,
            kind: 'console',
            title: c.title,
            subtitle: `› Worksheet`,
            badge: 'CONSOLE',
            connectionId: c.connectionId,
            database: c.database,
            schema: c.schema,
            consoleData: c,
          });
        }

        // 4. Search connections themselves
        const matchingConns = connections.filter((c) => {
          if (!isAllSelected && !validSelectedConnIds.includes(c.id)) {
            return false;
          }
          return c.name.toLowerCase().includes(qLower);
        });
        for (const c of matchingConns) {
          items.push({
            id: `conn-${c.id}`,
            kind: 'connection',
            title: c.name,
            subtitle: `${c.driver} (${c.host || c.databaseName || 'local'})`,
            badge: 'CONNECTION',
            connectionId: c.id,
            database: c.databaseName,
          });
        }

        // 5. Sort results by closest match relevance
        items.sort((a, b) => {
          const scoreA = computeMatchScore(a.title, cleanQuery);
          const scoreB = computeMatchScore(b.title, cleanQuery);
          if (scoreA !== scoreB) {
            return scoreB - scoreA;
          }

          // Tie-breaker 1: Active connection + active database
          const aActiveDb =
            a.connectionId === activeConnectionId && a.database && a.database === activeDatabase ? 1 : 0;
          const bActiveDb =
            b.connectionId === activeConnectionId && b.database && b.database === activeDatabase ? 1 : 0;
          if (aActiveDb !== bActiveDb) {
            return bActiveDb - aActiveDb;
          }

          // Tie-breaker 2: Active connection
          const aActiveConn = a.connectionId === activeConnectionId ? 1 : 0;
          const bActiveConn = b.connectionId === activeConnectionId ? 1 : 0;
          if (aActiveConn !== bActiveConn) {
            return bActiveConn - aActiveConn;
          }

          // Tie-breaker 3: Shorter title length
          if (a.title.length !== b.title.length) {
            return a.title.length - b.title.length;
          }

          // Tie-breaker 4: Alphabetical by title, then subtitle
          const titleCmp = a.title.localeCompare(b.title);
          if (titleCmp !== 0) {
            return titleCmp;
          }
          return a.subtitle.localeCompare(b.subtitle);
        });

        setResults(items);
        setSelectedIndex(0);
      } catch (e) {
        console.error('Search everywhere failed:', e);
      }
    }, 120);

    return () => clearTimeout(timer);
  }, [
    query,
    treeObjects,
    consoles,
    connections,
    activeConnectionId,
    activeDatabase,
    visibleDatabases,
    treeDatabases,
    selectedConnectionIds,
  ]);

  const handleSelectItem = (item: SearchResultItem) => {
    setSearchEverywhereOpen(false);

    if (item.kind === 'console' && item.consoleData) {
      openTab({
        id: item.consoleData.id,
        type: 'worksheet',
        title: item.consoleData.title,
        content: item.consoleData.content,
        connectionId: item.consoleData.connectionId,
        database: item.consoleData.database,
        schema: item.consoleData.schema,
      });
      return;
    }

    if (item.kind === 'table' || item.kind === 'view') {
      const conn = connections.find((c) => c.id === item.connectionId);
      const drv = conn?.driver;
      const isMultiSchema = drv === 'postgres' || drv === 'mssql' || drv === 'oracle';
      const tabId =
        isMultiSchema && item.schema
          ? `table-${item.connectionId}-${item.database}-${item.schema}-${item.table}`
          : `table-${item.connectionId}-${item.database}-${item.table}`;
      openTab({
        id: tabId,
        type: 'table_data',
        title: item.title,
        connectionId: item.connectionId || '',
        driver: drv,
        database: item.database || '',
        schema: item.schema || '',
        table: item.table || '',
      });
      return;
    }

    if (item.kind === 'connection' && item.connectionId) {
      const conn = connections.find((c) => c.id === item.connectionId);
      if (conn) {
        const defaultDb = getDefaultDatabase(conn.driver);
        const activeDb = conn.databaseName || defaultDb;
        setActiveConnection(conn.id, activeDb, getDefaultSchema(conn.driver, activeDb));
      }
    }
  };

  if (!isSearchEverywhereOpen) return null;

  const isSettingsMatch =
    query.trim() &&
    ('settings'.includes(query.toLowerCase()) ||
      'preferences'.includes(query.toLowerCase()) ||
      'config'.includes(query.toLowerCase()) ||
      'pagination'.includes(query.toLowerCase()) ||
      'lazy'.includes(query.toLowerCase()));

  const isBackupMatch =
    query.trim() &&
    ('export'.includes(query.toLowerCase()) ||
      'import'.includes(query.toLowerCase()) ||
      'backup'.includes(query.toLowerCase()) ||
      'config'.includes(query.toLowerCase()) ||
      'setting'.includes(query.toLowerCase()) ||
      'restore'.includes(query.toLowerCase()));

  const qLowerMatch = query.trim().toLowerCase();
  const isHelpMatch =
    Boolean(qLowerMatch) &&
    [
      'help',
      'guide',
      'docs',
      'documentation',
      'manual',
      'shortcut',
      'shortcuts',
      'faq',
      'tutorial',
      'mongo',
      'mongodb',
      'redis',
      'qdrant',
      'elasticsearch',
      'elastic',
      'opensearch',
      'kibana',
      'esql',
      'knn',
      'dsl',
      'vector',
      'embedding',
    ].some((kw) => kw.includes(qLowerMatch) || qLowerMatch.includes(kw));

  const matchedHelpTab =
    qLowerMatch.includes('mongo') ||
    qLowerMatch.includes('redis') ||
    qLowerMatch.includes('qdrant') ||
    qLowerMatch.includes('elastic') ||
    qLowerMatch.includes('opensearch') ||
    qLowerMatch.includes('kibana') ||
    qLowerMatch.includes('esql') ||
    qLowerMatch.includes('knn') ||
    qLowerMatch.includes('dsl') ||
    qLowerMatch.includes('vector') ||
    qLowerMatch.includes('embedding')
      ? 'databases'
      : qLowerMatch.includes('shortcut')
      ? 'shortcuts'
      : qLowerMatch.includes('faq')
      ? 'faq'
      : 'quickstart';

  return (
    <Dialog open={isSearchEverywhereOpen} onClose={() => setSearchEverywhereOpen(false)} closeOnEscape={false} overlayClassName="z-50 items-start pt-20 bg-black/60 backdrop-blur-xs" className="w-[640px] rounded-lg bg-surface border border-border shadow-2xl text-xs">
        {/* Search Input Bar */}
        <div className="flex items-center gap-2 border-b border-border px-3.5 py-2.5 bg-background">
          <Search className="size-4 text-muted-foreground shrink-0" />
          <input
            ref={inputRef}
            type="text"
            placeholder={
              isAllSelected
                ? 'Search all connections, tables, views, consoles everywhere...'
                : `Search in ${validSelectedConnIds.length} selected ${validSelectedConnIds.length === 1 ? 'connection' : 'connections'}...`
            }
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="flex-1 bg-transparent text-sm text-foreground placeholder-neutral-tint focus:outline-hidden"
          />
          <span className="text-2xs text-muted-foreground font-mono">
            {isAllSelected
              ? `${connections.length} ${connections.length === 1 ? 'connection' : 'connections'}`
              : `${validSelectedConnIds.length}/${connections.length} connections`}
          </span>
          <kbd className="rounded bg-elevated px-1.5 py-0.5 text-2xs text-muted-foreground font-mono">
            ESC
          </kbd>
        </div>

        {/* Results List */}
        <div ref={listRef} className="max-h-96 overflow-auto p-1.5">
          {isSettingsMatch && (
            <div
              onClick={() => {
                setSearchEverywhereOpen(false);
                useSettingsStore.getState().openSettings();
              }}
              className="flex items-center justify-between rounded px-3 py-2 hover:bg-elevated cursor-pointer text-foreground hover:text-white border-b border-border mb-1"
            >
              <div className="flex items-center gap-2">
                <SettingsIcon className="size-3.5 text-muted-foreground" />
                <span className="font-semibold text-foreground">Open Settings & Preferences</span>
                <span className="text-muted-foreground text-label">Configure Lazy Load, Pagination & Batch size</span>
              </div>
              <span className="text-2xs uppercase tracking-wider text-foreground bg-elevated px-1.5 py-0.5 rounded border border-border">
                Action
              </span>
            </div>
          )}

          {isBackupMatch && (
            <div
              onClick={() => {
                setSearchEverywhereOpen(false);
                useSettingsStore.getState().openSettings('backup');
              }}
              className="flex items-center justify-between rounded px-3 py-2 hover:bg-elevated cursor-pointer text-foreground hover:text-white border-b border-border mb-1"
            >
              <div className="flex items-center gap-2">
                <ArrowDownUp className="size-3.5 text-primary" />
                <span className="font-semibold text-foreground">Import & Export Config / Settings</span>
                <span className="text-muted-foreground text-label">Backup, export, or import preferences & database connections</span>
              </div>
              <span className="text-2xs uppercase tracking-wider text-foreground bg-elevated px-1.5 py-0.5 rounded border border-border">
                Action
              </span>
            </div>
          )}

          {isHelpMatch && (
            <div
              onClick={() => {
                setSearchEverywhereOpen(false);
                useWorkbenchStore.getState().openHelpModal(matchedHelpTab);
              }}
              className="flex items-center justify-between rounded px-3 py-2 hover:bg-elevated cursor-pointer text-foreground hover:text-white border-b border-border mb-1"
            >
              <div className="flex items-center gap-2">
                <BookOpen className="size-3.5 text-primary" />
                <span className="font-semibold text-foreground">Open Help &amp; User Guide (Ctrl+H / ⌘H)</span>
                <span className="text-muted-foreground text-label">
                  Documentation, MongoDB &amp; Redis syntax, shortcuts &amp; FAQ
                </span>
              </div>
              <span className="text-2xs uppercase tracking-wider text-foreground bg-elevated px-1.5 py-0.5 rounded border border-border">
                Action
              </span>
            </div>
          )}

          {results.length === 0 ? (
            <div className="py-8 text-center text-muted-foreground text-xs">
              {query ? 'No matching symbols found across all connections' : 'Type to search tables, views, consoles, and connections...'}
            </div>
          ) : (
            results.map((item, idx) => {
              const isSelected = idx === selectedIndex;
              const conn = item.connectionId ? connections.find((c) => c.id === item.connectionId) : null;

              return (
                <div
                  key={item.id}
                  onClick={() => handleSelectItem(item)}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  className={`flex items-center justify-between rounded px-3 py-2 cursor-pointer transition-colors ${
                    isSelected ? 'bg-elevated text-white ring-1 ring-neutral-tint/60' : 'text-foreground hover:bg-hover'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1 mr-2">
                    {item.kind === 'table' && <Table className="size-3.5 text-success shrink-0" />}
                    {item.kind === 'view' && <Table className="size-3.5 text-accent-teal shrink-0" />}
                    {item.kind === 'console' && <FileCode className="size-3.5 text-warning shrink-0" />}
                    {item.kind === 'connection' && <DbDriverIcon driver={conn?.driver} className="size-3.5 shrink-0" />}

                    <span className="font-medium text-foreground truncate">{item.title}</span>

                    {conn && item.kind !== 'connection' && (
                      <span className="flex items-center gap-1 text-label text-muted-foreground font-mono shrink-0">
                        <span
                          className="size-1.5 rounded-full"
                          style={{ backgroundColor: conn.colorTag || '#71717a' }}
                        />
                        <span className="text-muted-foreground">{conn.name}</span>
                      </span>
                    )}

                    <span className="text-muted-foreground text-label font-mono truncate">
                      {item.subtitle}
                    </span>
                  </div>

                  <span className="text-3xs uppercase tracking-wider text-muted-foreground bg-surface-alt px-1.5 py-0.5 rounded border border-border shrink-0 font-mono">
                    {item.badge}
                  </span>
                </div>
              );
            })
          )}
        </div>

        {/* Footer shortcuts hint & connection filter */}
        <div className="flex items-center justify-between border-t border-border px-3 py-1.5 bg-background text-2xs text-muted-foreground font-mono">
          <div className="flex items-center gap-3">
            <span>↑↓ Navigate</span>
            <span>↵ Select</span>
            <span>ESC Close</span>
          </div>

          <div ref={filterContainerRef} className="relative">
            <button
              type="button"
              onClick={() => setIsFilterOpen((prev) => !prev)}
              className={`flex items-center gap-1.5 px-2 py-0.5 rounded cursor-pointer transition-colors border select-none ${
                !isAllSelected
                  ? 'bg-primary/20 text-primary border-primary/40 hover:bg-primary/30'
                  : 'text-muted-foreground hover:text-foreground border-transparent hover:border-border hover:bg-hover'
              }`}
              title="Filter search by specific connections"
            >
              <Filter className="size-3" />
              <span>
                {isAllSelected
                  ? 'Search Everywhere (All Connections)'
                  : `${validSelectedConnIds.length} of ${connections.length} Connections`}
              </span>
              <ChevronUp
                className={`size-2.5 transition-transform ${isFilterOpen ? 'rotate-180' : ''}`}
              />
            </button>

            {/* Filter Popover (upward dropdown) */}
            {isFilterOpen && (
              <div
                className="absolute bottom-full right-0 mb-1.5 w-72 rounded-lg bg-surface border border-border shadow-2xl p-2 z-50 text-xs font-sans text-foreground"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between pb-1.5 mb-1.5 border-b border-border px-1">
                  <div className="flex items-center gap-1.5 font-semibold text-foreground text-label">
                    <Filter className="size-3 text-primary" />
                    <span>Filter Connections</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleSelectAll}
                    className={`text-2xs px-1.5 py-0.5 rounded transition-colors ${
                      isAllSelected
                        ? 'text-muted-foreground cursor-default'
                        : 'text-primary hover:text-primary-hover hover:bg-accent-blue-deep/40 cursor-pointer font-medium'
                    }`}
                  >
                    Select All
                  </button>
                </div>

                <div className="max-h-56 overflow-y-auto space-y-0.5 pr-0.5">
                  {/* All Connections option */}
                  <div
                    onClick={handleSelectAll}
                    className={`group flex items-center justify-between px-2 py-1.5 rounded cursor-pointer transition-colors ${
                      isAllSelected
                        ? 'bg-primary/15 text-primary-hover font-medium'
                        : 'hover:bg-elevated text-foreground'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <div
                        className={`size-3.5 rounded flex items-center justify-center border transition-colors ${
                          isAllSelected
                            ? 'bg-primary border-primary text-white'
                            : 'border-border-strong bg-surface-alt'
                        }`}
                      >
                        {isAllSelected && <Check className="size-2.5 stroke-[3]" />}
                      </div>
                      <span className="truncate">All Connections</span>
                    </div>
                    <span className="text-2xs text-muted-foreground font-mono">
                      ({connections.length})
                    </span>
                  </div>

                  <div className="my-1 border-t border-border" />

                  {/* Individual connections */}
                  {connections.map((c) => {
                    const isChecked = isAllSelected || validSelectedConnIds.includes(c.id);
                    return (
                      <div
                        key={c.id}
                        onClick={() => handleToggleConnection(c.id)}
                        className={`group flex items-center justify-between px-2 py-1.5 rounded cursor-pointer transition-colors ${
                          !isAllSelected && validSelectedConnIds.includes(c.id)
                            ? 'bg-primary/15 text-primary-hover font-medium'
                            : 'hover:bg-elevated text-foreground'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0 flex-1 mr-1">
                          <div
                            className={`size-3.5 rounded flex items-center justify-center border transition-colors shrink-0 ${
                              isChecked
                                ? 'bg-primary border-primary text-white'
                                : 'border-border-strong bg-surface-alt'
                            }`}
                          >
                            {isChecked && <Check className="size-2.5 stroke-[3]" />}
                          </div>

                          <span
                            className="size-2 rounded-full shrink-0"
                            style={{ backgroundColor: c.colorTag || '#71717a' }}
                          />

                          <DbDriverIcon driver={c.driver} className="size-3 shrink-0 text-muted-foreground" />

                          <span className="truncate text-xs">{c.name}</span>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="text-2xs text-muted-foreground font-mono truncate max-w-[80px]">
                            {c.driver}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => handleSelectOnly(c.id, e)}
                            className="opacity-0 group-hover:opacity-100 px-1 py-0.2 rounded text-3xs text-muted-foreground hover:text-white hover:bg-hover transition-opacity cursor-pointer uppercase font-mono tracking-wider"
                            title={`Filter ONLY "${c.name}"`}
                          >
                            Only
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </Dialog>
  );
};
