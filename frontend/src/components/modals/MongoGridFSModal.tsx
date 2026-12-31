import React, { useState, useEffect, useCallback } from 'react';
import { Dialog } from '../../../../../core/ui';
import { LuX as X, LuFileText as FileText, LuTrash2 as Trash2, LuRefreshCw as RefreshCw, LuLoaderCircle as Loader2, LuDownload as Download, LuUpload as Upload, LuCopy as Copy } from 'react-icons/lu';
import { Call, Dialogs } from '@wailsio/runtime';
import { QueryService } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';
import { alertError, alertSuccess, confirmDialog } from '../../stores/useAlertStore';

interface MongoGridFSModalProps {
  isOpen: boolean;
  onClose: () => void;
  connectionId: string;
  database: string;
  bucketPrefix: string; // e.g. "fs" from "fs.files"
  isReadOnly?: boolean;
}

export const MongoGridFSModal: React.FC<MongoGridFSModalProps> = ({
  isOpen,
  onClose,
  connectionId,
  database,
  bucketPrefix,
  isReadOnly,
}) => {
  const [files, setFiles] = useState<Record<string, any>[]>([]);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);

  const filesColl = `${bucketPrefix}.files`;
  const chunksColl = `${bucketPrefix}.chunks`;

  const loadFiles = useCallback(async () => {
    if (!isOpen || !connectionId) return;
    setLoading(true);
    try {
      const res = await QueryService.ExecuteQuery({
        executionId: 'mongo-gridfs-' + Date.now(),
        connectionId,
        database,
        schema: database,
        sql: `db.getCollection(${JSON.stringify(filesColl)}).find({}).sort({ uploadDate: -1 }).limit(100);`,
        limit: 100,
        offset: 0,
        skipHistory: true,
      } as any);
      const cols = res?.columns || [];
      const list = (res?.rows || []).map((r: any[] | null) => {
        const obj: Record<string, any> = {};
        cols.forEach((c: any, i: number) => {
          obj[c.name] = r?.[i];
        });
        return obj;
      });
      setFiles(list);
    } catch (err: any) {
      alertError(err?.message || String(err), 'Failed to Load GridFS Files');
    } finally {
      setLoading(false);
    }
  }, [isOpen, connectionId, database, filesColl]);

  useEffect(() => {
    if (isOpen) loadFiles();
  }, [isOpen, loadFiles]);

  const handleUploadFile = async () => {
    try {
      const chosen: any = await Dialogs.OpenFile({
        Title: `Upload File to GridFS (${database}.${bucketPrefix})`,
        CanChooseFiles: true,
        AllowsMultipleSelection: false,
      });
      const picked = Array.isArray(chosen) ? chosen[0] : chosen;
      if (!picked || typeof picked !== 'string') return;
      setUploading(true);
      await Call.ByName(
        'github.com/kodahq-cloud/db/internal/services.SchemaService.MongoGridFSUpload',
        connectionId,
        database,
        bucketPrefix,
        picked
      );
      alertSuccess(`Uploaded "${picked.split(/[\\/]/).pop()}" to GridFS.`, 'GridFS Upload Complete');
      await loadFiles();
    } catch (err: any) {
      alertError(err?.message || String(err), 'GridFS Upload Failed');
    } finally {
      setUploading(false);
    }
  };

  const handleDownloadFile = async (fileDoc: Record<string, any>) => {
    try {
      const defaultName = fileDoc.filename || `${String(fileDoc._id)}.bin`;
      const dest: any = await Dialogs.SaveFile({
        Title: `Download GridFS File (${defaultName})`,
        Filename: defaultName,
        CanCreateDirectories: true,
      });
      if (!dest || typeof dest !== 'string') return;
      await Call.ByName(
        'github.com/kodahq-cloud/db/internal/services.SchemaService.MongoGridFSDownload',
        connectionId,
        database,
        bucketPrefix,
        String(fileDoc._id ?? ''),
        dest
      );
      alertSuccess(`Downloaded "${defaultName}" successfully.`, 'GridFS Download Complete');
    } catch (err: any) {
      alertError(err?.message || String(err), 'GridFS Download Failed');
    }
  };

  const handleDeleteFile = async (fileDoc: Record<string, any>) => {
    const ok = await confirmDialog({
      title: 'Delete GridFS File',
      message: `Delete "${fileDoc.filename || fileDoc._id}" and all associated chunks in "${chunksColl}"?`,
      confirmLabel: 'Delete File',
      isDanger: true,
    });
    if (!ok) return;
    try {
      const idStr = String(fileDoc._id ?? '');
      const idExpr = /^[a-fA-F0-9]{24}$/.test(idStr)
        ? `ObjectId("${idStr}")`
        : JSON.stringify(fileDoc._id);
      const mql = `
db.getCollection(${JSON.stringify(chunksColl)}).deleteMany({ files_id: ${idExpr} });
db.getCollection(${JSON.stringify(filesColl)}).deleteOne({ _id: ${idExpr} });
`;
      await QueryService.ExecuteQuery({
        executionId: 'mongo-gridfs-del-' + Date.now(),
        connectionId,
        database,
        schema: database,
        sql: mql,
        limit: 10,
        offset: 0,
        skipHistory: true,
      } as any);
      alertSuccess('GridFS file and chunks deleted.', 'Deleted');
      loadFiles();
    } catch (err: any) {
      alertError(err?.message || String(err), 'Delete GridFS File Failed');
    }
  };

  if (!isOpen) return null;

  return (
    <Dialog open={isOpen} onClose={onClose} closeOnBackdrop={false} overlayClassName="z-50 bg-black/70 backdrop-blur-xs" className="w-full max-w-4xl rounded-xl border border-border bg-surface shadow-2xl max-h-[88vh]">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <div className="flex items-center gap-2">
            <FileText className="size-4 text-success" />
            <h3 className="text-sm font-semibold text-foreground">
              GridFS Browser — {database}.{bucketPrefix} ({files.length} files)
            </h3>
          </div>
          <div className="flex items-center gap-2">
            {!isReadOnly && (
              <button
                type="button"
                onClick={handleUploadFile}
                disabled={uploading}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-accent-emerald-strong hover:bg-success disabled:opacity-50 text-xs font-medium text-white cursor-pointer"
              >
                {uploading ? <Loader2 className="size-3.5 animate-spin" /> : <Upload className="size-3.5" />}
                Upload File
              </button>
            )}
            <button type="button" onClick={loadFiles} className="p-1.5 rounded hover:bg-hover text-muted-foreground hover:text-white cursor-pointer">
              <RefreshCw className={`size-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button type="button" onClick={onClose} className="p-1 rounded hover:bg-hover text-muted-foreground hover:text-white cursor-pointer">
              <X className="size-4" />
            </button>
          </div>
        </div>

        <div className="p-4 flex-1 overflow-y-auto text-xs">
          {loading && files.length === 0 ? (
            <div className="flex items-center justify-center py-12 text-muted-foreground gap-2">
              <Loader2 className="size-4 animate-spin" /> Loading GridFS metadata...
            </div>
          ) : files.length === 0 ? (
            <div className="text-center text-muted-foreground py-12 border border-dashed border-border rounded-lg">
              No files found in {filesColl}.
            </div>
          ) : (
            <div className="rounded-lg border border-border overflow-hidden">
              <table className="w-full text-left font-mono text-label">
                <thead className="bg-surface text-muted-foreground border-b border-border">
                  <tr>
                    <th className="px-3 py-2">Filename</th>
                    <th className="px-3 py-2">Length</th>
                    <th className="px-3 py-2">Chunk Size</th>
                    <th className="px-3 py-2">Upload Date</th>
                    <th className="px-3 py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {files.map((f, i) => (
                    <tr key={i} className="hover:bg-hover">
                      <td className="px-3 py-2 text-success font-semibold">{f.filename || String(f._id)}</td>
                      <td className="px-3 py-2 text-foreground">
                        {f.length !== undefined ? `${(Number(f.length) / 1024).toFixed(1)} KB` : '—'}
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">{f.chunkSize ?? '—'}</td>
                      <td className="px-3 py-2 text-muted-foreground">{f.uploadDate ?? '—'}</td>
                      <td className="px-3 py-2 text-right space-x-1">
                        <button
                          type="button"
                          onClick={() => handleDownloadFile(f)}
                          className="p-1 rounded hover:bg-success/20 text-muted-foreground hover:text-success cursor-pointer"
                          title="Download Binary File"
                        >
                          <Download className="size-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => navigator.clipboard.writeText(JSON.stringify(f, null, 2))}
                          className="p-1 rounded hover:bg-hover text-muted-foreground hover:text-foreground cursor-pointer"
                          title="Copy File Metadata JSON"
                        >
                          <Copy className="size-3.5" />
                        </button>
                        {!isReadOnly && (
                          <button
                            type="button"
                            onClick={() => handleDeleteFile(f)}
                            className="p-1 rounded hover:bg-destructive/20 text-muted-foreground hover:text-destructive cursor-pointer"
                            title="Delete File & Chunks"
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="flex justify-end px-4 py-3 border-t border-border">
          <button type="button" onClick={onClose} className="px-3.5 py-1.5 rounded-md text-xs bg-elevated hover:bg-hover text-foreground cursor-pointer">
            Close
          </button>
        </div>
      </Dialog>
  );
};
