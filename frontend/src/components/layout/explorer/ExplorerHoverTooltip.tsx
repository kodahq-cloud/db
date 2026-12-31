import React from 'react';
import { LuDatabase as Database, LuEye as Eye, LuFolder as Folder, LuTable as Table } from 'react-icons/lu';

export interface HoveredExplorerItem {
  kind: 'folder' | 'connection' | 'database' | 'schema' | 'table' | 'view' | 'trigger';
  title: string;
  badge: string;
  subtitle?: string;
  colorTag?: string;
  x: number;
  y: number;
}

export const ExplorerHoverTooltip: React.FC<{ item: HoveredExplorerItem }> = ({ item }) => (
  <div
    className="fixed z-50 pointer-events-none rounded-lg border border-border-strong bg-surface/95 backdrop-blur-md shadow-2xl px-3 py-2 text-xs font-sans min-w-[180px] max-w-[340px] animate-in fade-in zoom-in-95 duration-100"
    style={{ top: item.y, left: item.x }}
  >
    <div className="flex items-start justify-between gap-2">
      <div className="flex items-start gap-1.5 min-w-0">
        {item.kind === 'folder' && (
          <Folder
            className="size-3.5 shrink-0 mt-0.5"
            style={{ color: item.colorTag || '#3b82f6' }}
          />
        )}
        {item.kind === 'connection' && (
          <span
            className="size-2.5 rounded-full shrink-0 mt-1"
            style={{ backgroundColor: item.colorTag || '#71717a' }}
          />
        )}
        {item.kind === 'database' && (
          <Database className="size-3.5 text-primary shrink-0 mt-0.5" />
        )}
        {item.kind === 'table' && (
          <Table className="size-3.5 text-success shrink-0 mt-0.5" />
        )}
        {item.kind === 'view' && (
          <Eye className="size-3.5 text-accent-purple shrink-0 mt-0.5" />
        )}
        <span className="font-mono font-semibold text-foreground break-all leading-snug text-xs">
          {item.title}
        </span>
      </div>
      <span
        className={`px-1.5 py-0.5 rounded text-3xs font-mono font-semibold shrink-0 border ${
          item.kind === 'table'
            ? 'bg-accent-emerald-deep/40 border-accent-emerald-deep/40 text-success'
            : item.kind === 'view'
            ? 'bg-accent-purple-deep/40 border-accent-purple-deep/40 text-accent-purple-soft'
            : item.kind === 'database' || item.kind === 'folder'
            ? 'bg-accent-blue-deep/40 border-accent-blue-deep/40 text-primary-hover'
            : 'bg-elevated/60 border-border text-foreground'
        }`}
      >
        {item.badge}
      </span>
    </div>
    {item.subtitle && (
      <div className="mt-1 pt-1 border-t border-border text-2xs font-mono text-muted-foreground break-all">
        {item.subtitle}
      </div>
    )}
  </div>
);
