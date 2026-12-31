import React, { useState, useEffect, useRef } from 'react';
import { Button, Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input } from '../../../../../core/ui';
import { LuX as X, LuSearch as Search, LuCheck as Check, LuDatabase as Database, LuLock as Lock } from 'react-icons/lu';
import { DbDriverIcon } from '../common/DbDriverIcon';
import { useAuthStore } from '../../stores/useAuthStore';
import { isFreeDriver, isUserProActive } from '../../utils/plan';

export type DriverType = 'sqlite' | 'postgres' | 'mysql' | 'mariadb' | 'redis' | 'vault' | 'mssql' | 'mongodb' | 'clickhouse' | 'oracle' | 'qdrant' | 'elasticsearch';

export type DriverCategory =
  | 'Relational'
  | 'Document'
  | 'Key-Value'
  | 'Column-Oriented'
  | 'Vector'
  | 'Search';

export type DriverTag =
  | 'SQL'
  | 'OLAP'
  | 'Document'
  | 'Key-Value'
  | 'Vector'
  | 'Search';

export interface DriverOption {
  id: DriverType;
  name: string;
  category: DriverCategory;
  tag: DriverTag;
  group: 'Relational (SQL)' | 'Analytical & Columnar (OLAP)' | 'NoSQL & Search Engines';
  description: string;
}

export const DRIVER_OPTIONS: DriverOption[] = [
  {
    id: 'sqlite',
    name: 'SQLite',
    category: 'Relational',
    tag: 'SQL',
    group: 'Relational (SQL)',
    description: 'Lightweight local file-based database',
  },
  {
    id: 'postgres',
    name: 'PostgreSQL',
    category: 'Relational',
    tag: 'SQL',
    group: 'Relational (SQL)',
    description: 'Advanced open-source relational database',
  },
  {
    id: 'mysql',
    name: 'MySQL',
    category: 'Relational',
    tag: 'SQL',
    group: 'Relational (SQL)',
    description: 'Fast, reliable and widely used relational database',
  },
  {
    id: 'mariadb',
    name: 'MariaDB',
    category: 'Relational',
    tag: 'SQL',
    group: 'Relational (SQL)',
    description: 'Community-developed fork of MySQL',
  },
  {
    id: 'mssql',
    name: 'SQL Server',
    category: 'Relational',
    tag: 'SQL',
    group: 'Relational (SQL)',
    description: 'Microsoft enterprise relational database',
  },
  {
    id: 'oracle',
    name: 'Oracle',
    category: 'Relational',
    tag: 'SQL',
    group: 'Relational (SQL)',
    description: 'Enterprise multi-model relational database',
  },
  {
    id: 'clickhouse',
    name: 'ClickHouse',
    category: 'Column-Oriented',
    tag: 'OLAP',
    group: 'Analytical & Columnar (OLAP)',
    description: 'Blazing-fast column-oriented analytical database',
  },
  {
    id: 'mongodb',
    name: 'MongoDB',
    category: 'Document',
    tag: 'Document',
    group: 'NoSQL & Search Engines',
    description: 'High-performance document-oriented NoSQL database',
  },
  {
    id: 'redis',
    name: 'Redis',
    category: 'Key-Value',
    tag: 'Key-Value',
    group: 'NoSQL & Search Engines',
    description: 'Ultra-fast in-memory data store and cache',
  },
  {
    id: 'vault',
    name: 'Koda Vault',
    category: 'Key-Value',
    tag: 'Key-Value',
    group: 'NoSQL & Search Engines',
    description: 'Internal encrypted key-value store (AES-256-GCM, E2E synced)',
  },
  {
    id: 'qdrant',
    name: 'Qdrant',
    category: 'Vector',
    tag: 'Vector',
    group: 'NoSQL & Search Engines',
    description: 'High-performance vector similarity search engine',
  },
  {
    id: 'elasticsearch',
    name: 'Elasticsearch',
    category: 'Search',
    tag: 'Search',
    group: 'NoSQL & Search Engines',
    description: 'Distributed full-text search, analytics, and kNN vector engine',
  },
];

export const getDriverTagStyle = (tag: DriverTag): string => {
  switch (tag) {
    case 'SQL':
      return 'bg-primary-hover/15 text-primary-hover border-primary/30';
    case 'OLAP':
      return 'bg-warning/15 text-warning border-warning/30';
    case 'Document':
      return 'bg-success/15 text-success border-success/30';
    case 'Key-Value':
      return 'bg-destructive/15 text-destructive border-destructive/30';
    case 'Vector':
      return 'bg-accent-purple/15 text-accent-purple-soft border-accent-purple/30';
    case 'Search':
      return 'bg-accent-cyan/15 text-accent-cyan-soft border-accent-cyan/30';
    default:
      return 'bg-elevated/80 text-muted-foreground border-neutral-tint/50';
  }
};

export const getDriverOption = (id: string): DriverOption => {
  return (
    DRIVER_OPTIONS.find((d) => d.id === id) || {
      id: (id as DriverType) || 'sqlite',
      name: id.toUpperCase(),
      category: 'Relational',
      tag: 'SQL',
      group: 'Relational (SQL)',
      description: 'Database driver',
    }
  );
};

interface DriverPickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedDriver: DriverType;
  onSelectDriver: (driver: DriverType) => void;
}

export const DriverPickerModal: React.FC<DriverPickerModalProps> = ({
  isOpen,
  onClose,
  selectedDriver,
  onSelectDriver,
}) => {
  const user = useAuthStore((s) => s.user);
  const openPlanModal = useAuthStore((s) => s.openPlanModal);
  const isPro = isUserProActive(user);

  const [search, setSearch] = useState('');
  const [activeGroup, setActiveGroup] = useState<'All' | DriverOption['group']>('All');
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setSearch('');
      setActiveGroup('All');
      setTimeout(() => {
        searchInputRef.current?.focus();
      }, 50);
    }
  }, [isOpen]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isOpen) return;
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const filtered = DRIVER_OPTIONS.filter((d) => {
    if (activeGroup !== 'All' && d.group !== activeGroup) return false;
    const q = search.toLowerCase().trim();
    if (!q) return true;
    const isNoSqlMatch =
      (q === 'nosql' || q === 'non sql' || q === 'non-sql') && d.tag !== 'SQL';
    return (
      isNoSqlMatch ||
      d.name.toLowerCase().includes(q) ||
      d.description.toLowerCase().includes(q) ||
      d.tag.toLowerCase().includes(q) ||
      d.category.toLowerCase().includes(q) ||
      d.group.toLowerCase().includes(q) ||
      d.id.toLowerCase().includes(q)
    );
  });

  const GROUPS: DriverOption['group'][] = [
    'Relational (SQL)',
    'Analytical & Columnar (OLAP)',
    'NoSQL & Search Engines',
  ];

  return (
    <Dialog
      open={isOpen}
      onClose={onClose}
      closeOnEscape={false}
      overlayClassName="z-60 bg-black/70 backdrop-blur-xs animate-in fade-in duration-150"
      className="w-full max-w-2xl rounded-xl bg-surface border-border shadow-2xl text-xs text-foreground max-h-none"
    >
      {/* Header */}
      <DialogHeader className="border-border px-5 py-3.5 bg-background">
        <div className="flex items-center gap-2.5">
          <div className="p-1.5 rounded-lg bg-primary-hover/10 border border-primary/30 text-primary">
            <Database className="size-4" />
          </div>
          <div>
            <DialogTitle className="font-semibold text-sm text-foreground">Select Database Driver</DialogTitle>
            <DialogDescription className="text-label text-muted-foreground">
              Choose the database engine you want to connect with
            </DialogDescription>
          </div>
        </div>
        <Button
          variant="ghost"
          size="icon"
          onClick={onClose}
          className="size-7 text-muted-foreground hover:text-white hover:bg-white/10"
          title="Close"
        >
          <X className="size-4" />
        </Button>
      </DialogHeader>

      {/* Search Bar & Category Filter Pills */}
      <div className="px-5 pt-4 pb-2 space-y-2.5">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground pointer-events-none z-10" />
          <Input
            ref={searchInputRef}
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter drivers (e.g. postgres, olap, vector, document, key-value)..."
            className="h-9 pl-9 pr-8 bg-background border-border text-foreground placeholder-neutral-tint focus:border-primary"
          />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground p-0.5 rounded cursor-pointer"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(['All', ...GROUPS] as const).map((grp) => {
              const isActive = activeGroup === grp;
              const count =
                grp === 'All'
                  ? DRIVER_OPTIONS.length
                  : DRIVER_OPTIONS.filter((d) => d.group === grp).length;
              return (
                <button
                  key={grp}
                  type="button"
                  onClick={() => setActiveGroup(grp)}
                  className={`px-2.5 py-1 rounded-md text-label font-medium border transition-colors cursor-pointer flex items-center gap-1.5 ${
                    isActive
                      ? 'bg-primary-hover/15 border-primary/50 text-primary-hover'
                      : 'bg-background border-border text-muted-foreground hover:text-foreground hover:border-border-strong'
                  }`}
                >
                  <span>{grp}</span>
                  <span
                    className={`text-3xs font-mono px-1 rounded ${
                      isActive ? 'bg-primary-hover/25 text-accent-blue-soft' : 'bg-elevated text-muted-foreground'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Driver Grid Grouped by Category */}
        <div className="p-5 pt-2 max-h-[62vh] overflow-y-auto space-y-4">
          {filtered.length === 0 ? (
            <div className="py-12 text-center text-muted-foreground">
              <Database className="size-8 mx-auto mb-2 opacity-30" />
              <p>No drivers match &quot;{search}&quot;</p>
            </div>
          ) : (
            GROUPS.map((grp) => {
              const groupDrivers = filtered.filter((d) => d.group === grp);
              if (groupDrivers.length === 0) return null;
              return (
                <div key={grp} className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
                      {grp}
                    </span>
                    <span className="text-2xs text-muted-foreground/75 font-mono">
                      {groupDrivers.length} {groupDrivers.length === 1 ? 'engine' : 'engines'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                    {groupDrivers.map((d) => {
                      const isSelected = selectedDriver === d.id;
                      const isLocked = !isPro && !isFreeDriver(d.id);
                      return (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => {
                            if (isLocked) {
                              onClose();
                              openPlanModal(
                                `${d.name} connections require Koda Pro. Free tier supports MySQL, MariaDB, and SQLite.`
                              );
                              return;
                            }
                            onSelectDriver(d.id);
                            onClose();
                          }}
                          className={`group relative flex flex-col items-center justify-between p-3 rounded-xl border text-center transition-all cursor-pointer min-h-[104px] ${
                            isLocked
                              ? 'border-border bg-background/70 opacity-75 hover:opacity-100 hover:border-warning/40'
                              : isSelected
                                ? 'border-primary bg-primary-hover/15 shadow-sm shadow-accent-blue/20 ring-1 ring-accent-blue/60'
                                : 'border-border bg-background hover:bg-hover hover:border-border-strong hover:shadow-md'
                          }`}
                        >
                          {/* Selected or Pro Lock Badge */}
                          {isLocked ? (
                            <div
                              className="absolute top-2 right-2 flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-warning/15 border border-warning/30 text-3xs font-bold text-warning"
                              title="Requires Koda Pro"
                            >
                              <Lock className="size-2.5" />
                              <span>PRO</span>
                            </div>
                          ) : (
                            isSelected && (
                              <div className="absolute top-2 right-2 flex items-center justify-center size-4 rounded-full bg-primary-hover text-white">
                                <Check className="size-2.5 stroke-[3]" />
                              </div>
                            )
                          )}

                          {/* Logo */}
                          <div className="size-9 flex items-center justify-center my-0.5 group-hover:scale-110 transition-transform">
                            <DbDriverIcon driver={d.id} className="size-7" />
                          </div>

                          {/* Name & Specific Tag */}
                          <div className="w-full mt-1">
                            <div className="font-semibold text-xs text-foreground group-hover:text-white truncate">
                              {d.name}
                            </div>
                            <div className="flex items-center justify-center gap-1 mt-1">
                              <span
                                className={`text-3xs font-mono font-medium px-1.5 py-0.2 rounded border ${getDriverTagStyle(
                                  d.tag
                                )}`}
                              >
                                {d.tag}
                              </span>
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <DialogFooter className="justify-between border-border px-5 py-3 bg-background text-muted-foreground text-label">
          <span>{DRIVER_OPTIONS.length} database engines supported</span>
          <Button variant="outline" onClick={onClose} className="border-border hover:bg-hover text-muted-foreground hover:text-foreground">
            Cancel
          </Button>
        </DialogFooter>
    </Dialog>
  );
};

