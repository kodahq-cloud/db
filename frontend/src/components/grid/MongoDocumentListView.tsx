import React, { useState } from 'react';
import {
  LuChevronDown as ChevronDown,
  LuChevronRight as ChevronRight,
  LuCopy as Copy,
  LuPenLine as Edit3,
  LuCopyPlus as CopyPlus,
  LuTrash2 as Trash2,
  LuCheck as Check,
  LuBraces as Braces,
} from 'react-icons/lu';
import { ColumnMeta } from '../../types/domain';

interface MongoDocumentListViewProps {
  columns: ColumnMeta[];
  rows: any[][];
  onEditDocument: (rowIndex: number, doc: Record<string, any>) => void;
  onCloneDocument: (rowIndex: number, doc: Record<string, any>) => void;
  onDeleteDocument: (rowIndex: number, doc: Record<string, any>) => void;
  isReadOnly?: boolean;
}

function rowToDoc(columns: ColumnMeta[], row: any[]): Record<string, any> {
  const doc: Record<string, any> = {};
  columns.forEach((col, idx) => {
    const val = row[idx];
    if (val === undefined) return;
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (
        (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
        (trimmed.startsWith('[') && trimmed.endsWith(']'))
      ) {
        try {
          doc[col.name] = JSON.parse(trimmed);
          return;
        } catch {}
      }
    }
    doc[col.name] = val;
  });
  return doc;
}

const JsonNode: React.FC<{
  keyName?: string;
  value: any;
  depth?: number;
  bsonTypeHint?: string;
}> = ({ keyName, value, depth = 0, bsonTypeHint }) => {
  const [expanded, setExpanded] = useState(depth < 2);

  const isObj = value !== null && typeof value === 'object' && !Array.isArray(value);
  const isArr = Array.isArray(value);

  const renderPrimitive = (v: any) => {
    if (v === null || v === undefined) {
      return <span className="text-muted-foreground italic">null</span>;
    }
    if (typeof v === 'boolean') {
      return <span className="text-warning">{String(v)}</span>;
    }
    if (typeof v === 'number') {
      return <span className="text-accent-sky">{String(v)}</span>;
    }
    const str = String(v);
    if (bsonTypeHint === 'objectId' || (keyName === '_id' && /^[a-fA-F0-9]{24}$/.test(str))) {
      return (
        <span className="text-success">
          ObjectId(<span className="text-success">"{str}"</span>)
        </span>
      );
    }
    if (bsonTypeHint === 'date') {
      return (
        <span className="text-accent-purple">
          ISODate(<span className="text-accent-purple-soft">"{str}"</span>)
        </span>
      );
    }
    if (bsonTypeHint === 'decimal') {
      return (
        <span className="text-accent-cyan">
          NumberDecimal(<span className="text-accent-cyan-soft">"{str}"</span>)
        </span>
      );
    }
    return <span className="text-warning">"{str}"</span>;
  };

  if (!isObj && !isArr) {
    return (
      <div className="flex items-start gap-1.5 leading-5 font-mono text-xs">
        {keyName !== undefined && (
          <span className="text-muted-foreground shrink-0">
            <span className="text-accent-indigo-soft">"{keyName}"</span>:
          </span>
        )}
        <span className="break-all">{renderPrimitive(value)}</span>
      </div>
    );
  }

  const entries: [string, any][] = isArr
    ? value.map((v: any, i: number) => [String(i), v] as [string, any])
    : Object.entries(value);
  const openChar = isArr ? '[' : '{';
  const closeChar = isArr ? ']' : '}';

  return (
    <div className="font-mono text-xs leading-5">
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => setExpanded((p) => !p)}
          className="text-muted-foreground hover:text-foreground cursor-pointer p-0.5 -ml-1 rounded"
        >
          {expanded ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
        </button>
        {keyName !== undefined && (
          <span className="text-accent-indigo-soft">
            "{keyName}"<span className="text-muted-foreground">:</span>
          </span>
        )}
        <span className="text-muted-foreground">{openChar}</span>
        {!expanded && (
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="text-muted-foreground hover:text-foreground text-label px-1 rounded bg-elevated/60 cursor-pointer"
          >
            {isArr ? `${entries.length} items` : `${entries.length} fields`}
          </button>
        )}
        {!expanded && <span className="text-muted-foreground">{closeChar}</span>}
      </div>
      {expanded && (
        <div className="pl-4 border-l border-border/80 ml-1.5 space-y-0.5">
          {entries.map(([k, v]: [string, any]) => (
            <JsonNode key={k} keyName={isArr ? undefined : k} value={v} depth={depth + 1} />
          ))}
          <div className="text-muted-foreground -ml-3">{closeChar}</div>
        </div>
      )}
    </div>
  );
};

export const MongoDocumentListView: React.FC<MongoDocumentListViewProps> = ({
  columns,
  rows,
  onEditDocument,
  onCloneDocument,
  onDeleteDocument,
  isReadOnly,
}) => {
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  if (rows.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-muted-foreground py-12 gap-2">
        <Braces className="size-8 opacity-40" />
        <p className="text-xs">No documents matched the current query.</p>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto p-3 space-y-2.5 bg-surface-alt">
      {rows.map((row, rIdx) => {
        const doc = rowToDoc(columns, row);
        const idDisplay = doc._id !== undefined ? String(doc._id) : `Row #${rIdx + 1}`;
        return (
          <div
            key={rIdx}
            className="rounded-lg border border-border bg-surface hover:border-success/40 transition-colors group"
          >
            <div className="flex items-center justify-between px-3 py-1.5 border-b border-border bg-surface rounded-t-lg">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-2xs font-mono px-1.5 py-0.5 rounded bg-success/10 text-success border border-success/20">
                  #{rIdx + 1}
                </span>
                <span className="text-label font-mono text-foreground truncate">
                  _id: <span className="text-success">{idDisplay}</span>
                </span>
              </div>
              <div className="flex items-center gap-1 opacity-80 group-hover:opacity-100 transition-opacity">
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(JSON.stringify(doc, null, 2));
                    setCopiedIdx(rIdx);
                    setTimeout(() => setCopiedIdx(null), 1500);
                  }}
                  className="p-1 rounded hover:bg-hover text-muted-foreground hover:text-foreground cursor-pointer"
                  title="Copy JSON"
                >
                  {copiedIdx === rIdx ? (
                    <Check className="size-3.5 text-success" />
                  ) : (
                    <Copy className="size-3.5" />
                  )}
                </button>
                {!isReadOnly && (
                  <>
                    <button
                      type="button"
                      onClick={() => onEditDocument(rIdx, doc)}
                      className="p-1 rounded hover:bg-hover text-muted-foreground hover:text-primary cursor-pointer"
                      title="Edit Document JSON"
                    >
                      <Edit3 className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onCloneDocument(rIdx, doc)}
                      className="p-1 rounded hover:bg-hover text-muted-foreground hover:text-success cursor-pointer"
                      title="Clone Document"
                    >
                      <CopyPlus className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteDocument(rIdx, doc)}
                      className="p-1 rounded hover:bg-destructive/20 text-muted-foreground hover:text-destructive cursor-pointer"
                      title="Delete Document"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </>
                )}
              </div>
            </div>
            <div className="p-3 overflow-x-auto space-y-0.5">
              {Object.entries(doc).map(([k, v]) => {
                const colMeta = columns.find((c) => c.name === k);
                return (
                  <JsonNode
                    key={k}
                    keyName={k}
                    value={v}
                    depth={0}
                    bsonTypeHint={colMeta?.dataType}
                  />
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
};
