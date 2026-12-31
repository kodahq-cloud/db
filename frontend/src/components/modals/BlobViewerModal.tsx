import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from '../../../../../core/ui';
import {
  LuX as X,
  LuDownload as Download,
  LuUpload as Upload,
  LuCopy as Copy,
  LuCheck as Check,
  LuFileCode2 as FileCode2,
  LuImage as ImageIcon,
  LuPencil as Pencil,
  LuBan as Ban,
} from 'react-icons/lu';

const BLOB_TYPE_RE = /\b(blob|tinyblob|mediumblob|longblob|bytea|binary|varbinary|image|raw|long raw)\b/i;

export function isBlobColumnType(dataType?: string, rawType?: string): boolean {
  const combined = `${dataType || ''} ${rawType || ''}`.trim();
  return combined.length > 0 && BLOB_TYPE_RE.test(combined);
}

export function isHexBlobValue(val: any, dataType?: string, rawType?: string): boolean {
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  if (/^0x[0-9a-fA-F]*$/i.test(trimmed) && (trimmed.length - 2) % 2 === 0) {
    return isBlobColumnType(dataType, rawType) || trimmed.length > 18;
  }
  if (/^\\x[0-9a-fA-F]*$/i.test(trimmed) && (trimmed.length - 2) % 2 === 0) {
    return isBlobColumnType(dataType, rawType) || trimmed.length > 18;
  }
  return false;
}

export function hexByteLength(hexStr: string): number {
  const cleaned = hexStr.trim().replace(/^(0x|\\x)/i, '');
  return Math.floor(cleaned.length / 2);
}

export function formatBlobSize(byteLength: number): string {
  if (byteLength < 1024) return `${byteLength} B`;
  if (byteLength < 1024 * 1024) return `${(byteLength / 1024).toFixed(1)} KB`;
  return `${(byteLength / (1024 * 1024)).toFixed(2)} MB`;
}

function parseValueToBytes(val: any): { bytes: Uint8Array | null; prefix: '0x' | '\\x' } {
  if (val === null || val === undefined) {
    return { bytes: null, prefix: '0x' };
  }
  const str = String(val).trim();
  const prefix: '0x' | '\\x' = str.startsWith('\\x') || str.startsWith('\\X') ? '\\x' : '0x';
  const hex = str.replace(/^(0x|\\x)/i, '').replace(/\s+/g, '');
  if (hex.length === 0) {
    return { bytes: new Uint8Array(0), prefix };
  }
  if (/^[0-9a-fA-F]+$/.test(hex) && hex.length % 2 === 0) {
    const out = new Uint8Array(hex.length / 2);
    for (let i = 0; i < hex.length; i += 2) {
      out[i / 2] = parseInt(hex.slice(i, i + 2), 16);
    }
    return { bytes: out, prefix };
  }
  // Fallback: encode UTF-8 text as bytes
  return { bytes: new TextEncoder().encode(String(val)), prefix: '0x' };
}

function bytesToHex(bytes: Uint8Array, prefix: '0x' | '\\x' = '0x'): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i++) {
    parts.push(bytes[i].toString(16).padStart(2, '0'));
  }
  return `${prefix}${parts.join('')}`;
}

function detectImageType(bytes: Uint8Array | null): { mime: string; ext: string; label: string } | null {
  if (!bytes || bytes.length < 4) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return { mime: 'image/png', ext: 'png', label: 'PNG' };
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg', label: 'JPEG' };
  }
  // GIF: GIF87a / GIF89a
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return { mime: 'image/gif', ext: 'gif', label: 'GIF' };
  }
  // BMP: BM
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return { mime: 'image/bmp', ext: 'bmp', label: 'BMP' };
  }
  // WebP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { mime: 'image/webp', ext: 'webp', label: 'WebP' };
  }
  return null;
}

interface HexDumpRow {
  offset: string;
  hexLeft: string;
  hexRight: string;
  ascii: string;
}

function buildHexDumpRows(bytes: Uint8Array, maxBytes: number): HexDumpRow[] {
  const limit = Math.min(bytes.length, maxBytes);
  const rows: HexDumpRow[] = [];
  for (let i = 0; i < limit; i += 16) {
    const offset = i.toString(16).padStart(8, '0');
    const leftHex: string[] = [];
    const rightHex: string[] = [];
    let ascii = '';
    for (let j = 0; j < 16; j++) {
      if (i + j < limit) {
        const b = bytes[i + j];
        const h = b.toString(16).padStart(2, '0');
        if (j < 8) leftHex.push(h);
        else rightHex.push(h);
        ascii += b >= 32 && b <= 126 ? String.fromCharCode(b) : '.';
      } else {
        if (j < 8) leftHex.push('  ');
        else rightHex.push('  ');
        ascii += ' ';
      }
    }
    rows.push({
      offset,
      hexLeft: leftHex.join(' '),
      hexRight: rightHex.join(' '),
      ascii,
    });
  }
  return rows;
}

export interface BlobViewerModalProps {
  isOpen: boolean;
  columnName: string;
  columnType?: string;
  value: any;
  isEditable: boolean;
  onClose: () => void;
  onSave: (newValue: string | null) => void;
}

const DEFAULT_HEX_PREVIEW_LIMIT = 32 * 1024; // 32 KB

export const BlobViewerModal: React.FC<BlobViewerModalProps> = ({
  isOpen,
  columnName,
  columnType,
  value,
  isEditable,
  onClose,
  onSave,
}) => {
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [prefix, setPrefix] = useState<'0x' | '\\x'>('0x');
  const [activeTab, setActiveTab] = useState<'hex' | 'preview' | 'edit'>('hex');
  const [hexInput, setHexInput] = useState('');
  const [hexError, setHexError] = useState<string | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showAllHex, setShowAllHex] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const parsed = parseValueToBytes(value);
    setBytes(parsed.bytes);
    setPrefix(parsed.prefix);
    setHexInput(parsed.bytes ? bytesToHex(parsed.bytes, parsed.prefix) : '');
    setHexError(null);
    setIsDirty(false);
    setShowAllHex(false);
    const img = detectImageType(parsed.bytes);
    setActiveTab(img ? 'preview' : 'hex');
  }, [isOpen, value]);

  const detectedImage = useMemo(() => detectImageType(bytes), [bytes]);

  const imageUrl = useMemo(() => {
    if (!isOpen || !bytes || !detectedImage) return null;
    const copy = new Uint8Array(bytes.length);
    copy.set(bytes);
    return URL.createObjectURL(new Blob([copy], { type: detectedImage.mime }));
  }, [isOpen, bytes, detectedImage]);

  useEffect(() => {
    return () => {
      if (imageUrl) URL.revokeObjectURL(imageUrl);
    };
  }, [imageUrl]);

  const hexDumpRows = useMemo(() => {
    if (!bytes || bytes.length === 0) return [];
    const limit = showAllHex ? bytes.length : DEFAULT_HEX_PREVIEW_LIMIT;
    return buildHexDumpRows(bytes, limit);
  }, [bytes, showAllHex]);

  if (!isOpen) return null;

  const handleCopyHex = async () => {
    if (!bytes) return;
    const text = bytesToHex(bytes, prefix);
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleExport = () => {
    if (!bytes) return;
    const copy = new Uint8Array(bytes.length);
    copy.set(bytes);
    const mime = detectedImage?.mime || 'application/octet-stream';
    const ext = detectedImage?.ext || 'bin';
    const blob = new Blob([copy], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${columnName || 'blob'}.${ext}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const buf = await file.arrayBuffer();
    const nextBytes = new Uint8Array(buf);
    setBytes(nextBytes);
    setHexInput(bytesToHex(nextBytes, prefix));
    setHexError(null);
    setIsDirty(true);
    const img = detectImageType(nextBytes);
    if (img) {
      setActiveTab('preview');
    } else if (activeTab === 'preview') {
      setActiveTab('hex');
    }
  };

  const handleHexInputChange = (raw: string) => {
    setHexInput(raw);
    const cleaned = raw.trim().replace(/^(0x|\\x)/i, '').replace(/\s+/g, '');
    if (cleaned.length === 0) {
      setBytes(new Uint8Array(0));
      setHexError(null);
      setIsDirty(true);
      return;
    }
    if (!/^[0-9a-fA-F]+$/.test(cleaned)) {
      setHexError('Hex string must contain only 0-9 and A-F characters.');
      return;
    }
    if (cleaned.length % 2 !== 0) {
      setHexError('Hex string must have an even number of digits.');
      return;
    }
    const out = new Uint8Array(cleaned.length / 2);
    for (let i = 0; i < cleaned.length; i += 2) {
      out[i / 2] = parseInt(cleaned.slice(i, i + 2), 16);
    }
    setBytes(out);
    setHexError(null);
    setIsDirty(true);
  };

  const handleSetNull = () => {
    setBytes(null);
    setHexInput('');
    setHexError(null);
    setIsDirty(true);
    setActiveTab('hex');
  };

  const handleApply = () => {
    if (hexError) return;
    if (bytes === null) {
      onSave(null);
    } else {
      onSave(bytesToHex(bytes, prefix));
    }
    onClose();
  };

  return (
    <Dialog
      open={isOpen}
      onClose={onClose}
      overlayClassName="z-50 bg-black/70 backdrop-blur-xs"
      className="w-full max-w-4xl max-h-[85vh] rounded-xl border-border bg-surface text-foreground shadow-2xl"
    >
      {/* Header */}
      <DialogHeader className="px-4 py-3 border-border bg-surface">
        <div className="flex items-center gap-2.5 min-w-0">
          <FileCode2 className="size-4 text-accent-cyan shrink-0" />
          <DialogTitle className="font-semibold text-sm text-foreground truncate">
            BLOB Inspector — {columnName}
          </DialogTitle>
          {columnType && (
            <span className="px-1.5 py-0.5 rounded bg-elevated text-muted-foreground text-label font-mono">
              {columnType}
            </span>
          )}
          <span className="px-2 py-0.5 rounded bg-accent-cyan/15 text-accent-cyan-soft border border-accent-cyan/30 text-label font-mono">
            {bytes === null ? 'NULL' : `${formatBlobSize(bytes.length)} (${bytes.length.toLocaleString()} bytes)`}
          </span>
          {detectedImage && (
            <span className="px-2 py-0.5 rounded bg-success/15 text-success border border-success/30 text-label font-mono">
              {detectedImage.label}
            </span>
          )}
        </div>
        <Button variant="ghost" size="icon" onClick={onClose} className="size-7 text-muted-foreground hover:text-white hover:bg-elevated" title="Close">
          <X className="size-4" />
        </Button>
      </DialogHeader>

        {/* Toolbar */}
        <div className="flex items-center justify-between px-4 py-2 border-b border-border bg-background shrink-0 gap-2 flex-wrap">
          <div className="flex items-center gap-1 bg-elevated p-0.5 rounded-lg border border-border">
            <button
              type="button"
              onClick={() => setActiveTab('hex')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                activeTab === 'hex'
                  ? 'bg-primary text-white'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              Hex Dump
            </button>
            {detectedImage && (
              <button
                type="button"
                onClick={() => setActiveTab('preview')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  activeTab === 'preview'
                    ? 'bg-primary text-white'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <ImageIcon className="size-3.5" />
                <span>Image Preview</span>
              </button>
            )}
            {isEditable && (
              <button
                type="button"
                onClick={() => {
                  setHexInput(bytes ? bytesToHex(bytes, prefix) : '');
                  setHexError(null);
                  setActiveTab('edit');
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  activeTab === 'edit'
                    ? 'bg-primary text-white'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Pencil className="size-3.5" />
                <span>Edit Hex</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              onChange={handleImportFile}
              className="hidden"
            />
            {isEditable && (
              <>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-elevated hover:bg-hover text-foreground border border-border-strong text-xs transition-colors cursor-pointer"
                >
                  <Upload className="size-3.5 text-accent-cyan" />
                  <span>Import from file…</span>
                </button>
                <button
                  type="button"
                  onClick={handleSetNull}
                  disabled={bytes === null}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-elevated hover:bg-accent-rose-deep/60 text-foreground hover:text-destructive border border-border-strong disabled:opacity-40 disabled:pointer-events-none text-xs transition-colors cursor-pointer"
                >
                  <Ban className="size-3.5 text-destructive" />
                  <span>Set NULL</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={handleExport}
              disabled={!bytes || bytes.length === 0}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-elevated hover:bg-hover text-foreground border border-border-strong disabled:opacity-40 disabled:pointer-events-none text-xs transition-colors cursor-pointer"
            >
              <Download className="size-3.5 text-success" />
              <span>Export to file…</span>
            </button>
            <button
              type="button"
              onClick={handleCopyHex}
              disabled={!bytes}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-elevated hover:bg-hover text-foreground border border-border-strong disabled:opacity-40 disabled:pointer-events-none text-xs transition-colors cursor-pointer"
            >
              {copied ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5 text-muted-foreground" />}
              <span>{copied ? 'Copied' : 'Copy Hex'}</span>
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-auto p-4 bg-surface-alt">
          {activeTab === 'preview' && imageUrl && detectedImage ? (
            <div className="flex flex-col items-center justify-center min-h-[260px] gap-3">
              <div className="p-3 rounded-lg border border-border bg-surface max-w-full overflow-auto">
                <img
                  src={imageUrl}
                  alt={columnName}
                  className="max-w-full max-h-[52vh] object-contain rounded"
                />
              </div>
              <div className="text-xs text-muted-foreground font-mono">
                {detectedImage.mime} · {formatBlobSize(bytes?.length ?? 0)}
              </div>
            </div>
          ) : activeTab === 'edit' && isEditable ? (
            <div className="flex flex-col gap-2 h-full">
              <div className="text-xs text-muted-foreground">
                Enter hexadecimal bytes (optional <code className="text-accent-cyan-soft">0x</code> prefix, whitespace ignored):
              </div>
              <textarea
                value={hexInput}
                onChange={(e) => handleHexInputChange(e.target.value)}
                spellCheck={false}
                placeholder="0x89504e47..."
                className="w-full min-h-[260px] flex-1 p-3 rounded-lg bg-surface border border-border-strong focus:border-primary focus:outline-hidden font-mono text-xs text-foreground resize-y"
              />
              {hexError && (
                <div className="text-xs text-destructive font-medium">{hexError}</div>
              )}
            </div>
          ) : bytes === null ? (
            <div className="py-16 text-center text-muted-foreground italic text-sm">
              NULL (no binary data)
            </div>
          ) : bytes.length === 0 ? (
            <div className="py-16 text-center text-muted-foreground italic text-sm">
              Empty BLOB (0 bytes)
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <div className="rounded-lg border border-border bg-surface overflow-x-auto">
                <div className="min-w-[660px] font-mono text-xs leading-5 p-3 select-text">
                  <div className="flex items-center gap-4 pb-1.5 mb-1.5 border-b border-border text-muted-foreground text-label">
                    <span className="w-20 shrink-0">Offset</span>
                    <span className="w-[388px] shrink-0">00 01 02 03 04 05 06 07  08 09 0A 0B 0C 0D 0E 0F</span>
                    <span>ASCII</span>
                  </div>
                  {hexDumpRows.map((row) => (
                    <div key={row.offset} className="flex items-center gap-4 hover:bg-hover px-1 rounded">
                      <span className="w-20 shrink-0 text-accent-cyan/80">{row.offset}</span>
                      <span className="w-[388px] shrink-0 text-foreground whitespace-pre">
                        {row.hexLeft}  {row.hexRight}
                      </span>
                      <span className="text-accent-amber-soft/90 whitespace-pre">{row.ascii}</span>
                    </div>
                  ))}
                </div>
              </div>
              {!showAllHex && bytes.length > DEFAULT_HEX_PREVIEW_LIMIT && (
                <div className="flex items-center justify-between px-2 py-1.5 rounded bg-surface border border-border text-xs text-muted-foreground">
                  <span>
                    Showing first {formatBlobSize(DEFAULT_HEX_PREVIEW_LIMIT)} of {formatBlobSize(bytes.length)}.
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowAllHex(true)}
                    className="px-2.5 py-1 rounded bg-primary/20 hover:bg-primary text-primary-hover hover:text-white border border-primary/30 transition-colors cursor-pointer"
                  >
                    Show all ({bytes.length.toLocaleString()} bytes)
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <DialogFooter className="justify-between px-4 py-3 border-border bg-surface">
          <div className="text-xs text-muted-foreground">
            {isEditable
              ? isDirty
                ? 'Unsaved changes — click Apply to stage cell update.'
                : 'Double-click or import a file to replace BLOB contents.'
              : 'Read-only view'}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={onClose} className="bg-elevated hover:bg-hover text-foreground">
              {isEditable ? 'Cancel' : 'Close'}
            </Button>
            {isEditable && (
              <Button onClick={handleApply} disabled={!isDirty || !!hexError} className="bg-primary hover:bg-primary-hover text-white">
                Apply
              </Button>
            )}
          </div>
        </DialogFooter>
    </Dialog>
  );
};
