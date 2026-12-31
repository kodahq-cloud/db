import React, { useState } from 'react';
import { Dialog } from '../../../../../core/ui';
import { LuX as X, LuCopyPlus as CopyPlus, LuLoaderCircle as Loader2 } from 'react-icons/lu';
import { QueryService } from '../../../bindings/github.com/kodahq-cloud/db/internal/services';
import { alertError, alertSuccess } from '../../stores/useAlertStore';

interface MongoCloneCollectionModalProps {
  isOpen: boolean;
  onClose: () => void;
  connectionId: string;
  database: string;
  collectionName: string;
  onSuccess?: () => void;
}

export const MongoCloneCollectionModal: React.FC<MongoCloneCollectionModalProps> = ({
  isOpen,
  onClose,
  connectionId,
  database,
  collectionName,
  onSuccess,
}) => {
  const [mode, setMode] = useState<'clone' | 'rename'>('clone');
  const [targetName, setTargetName] = useState(`${collectionName}_copy`);
  const [filterText, setFilterText] = useState('{}');
  const [isRunning, setIsRunning] = useState(false);

  if (!isOpen) return null;

  const handleRun = async () => {
    const target = targetName.trim();
    if (!target) {
      alertError('Target collection name is required.', 'Validation Error');
      return;
    }
    setIsRunning(true);
    try {
      const collRef = `db.getCollection(${JSON.stringify(collectionName)})`;
      let mql = '';
      if (mode === 'rename') {
        mql = `${collRef}.renameCollection(${JSON.stringify(target)});`;
      } else {
        const filterObj = filterText.trim() || '{}';
        mql = `${collRef}.aggregate([{ "$match": ${filterObj} }, { "$out": ${JSON.stringify(target)} }]);`;
      }
      await QueryService.ExecuteQuery({
        executionId: 'mongo-clone-' + Date.now(),
        connectionId,
        database,
        schema: database,
        sql: mql,
        limit: 10,
        offset: 0,
        skipHistory: true,
      } as any);
      alertSuccess(
        mode === 'rename'
          ? `Renamed "${collectionName}" to "${target}".`
          : `Cloned "${collectionName}" into "${target}".`,
        'Operation Complete'
      );
      onSuccess?.();
      onClose();
    } catch (err: any) {
      alertError(err?.message || String(err), 'Operation Failed');
    } finally {
      setIsRunning(false);
    }
  };

  return (
    <Dialog open={isOpen} onClose={onClose} closeOnBackdrop={false} overlayClassName="z-50 bg-black/70 backdrop-blur-xs" className="w-full max-w-md rounded-xl border border-border bg-surface shadow-2xl">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <div className="flex items-center gap-2">
            <CopyPlus className="size-4 text-success" />
            <h3 className="text-sm font-semibold text-foreground">
              Clone / Rename Collection — {collectionName}
            </h3>
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded hover:bg-hover text-muted-foreground hover:text-white cursor-pointer">
            <X className="size-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 text-xs">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                setMode('clone');
                setTargetName(`${collectionName}_copy`);
              }}
              className={`px-3 py-1.5 rounded-md font-medium border cursor-pointer ${
                mode === 'clone'
                  ? 'bg-success/20 border-accent-emerald/50 text-success'
                  : 'bg-elevated border-border text-muted-foreground'
              }`}
            >
              Clone ($out)
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('rename');
                setTargetName(`${collectionName}_renamed`);
              }}
              className={`px-3 py-1.5 rounded-md font-medium border cursor-pointer ${
                mode === 'rename'
                  ? 'bg-primary-hover/20 border-primary/50 text-primary-hover'
                  : 'bg-elevated border-border text-muted-foreground'
              }`}
            >
              Rename Collection
            </button>
          </div>

          <div>
            <label className="block text-muted-foreground mb-1">
              {mode === 'rename' ? 'New Collection Name' : 'Target Collection Name'}
            </label>
            <input
              type="text"
              value={targetName}
              onChange={(e) => setTargetName(e.target.value)}
              className="w-full rounded-md border border-border bg-surface-alt px-3 py-1.5 font-mono text-foreground outline-hidden"
            />
          </div>

          {mode === 'clone' && (
            <div>
              <label className="block text-muted-foreground mb-1">Optional $match Filter</label>
              <textarea
                rows={3}
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                className="w-full rounded-md border border-border bg-surface-alt p-2.5 font-mono text-foreground outline-hidden"
              />
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 px-4 py-3 border-t border-border">
          <button type="button" onClick={onClose} className="px-3 py-1.5 rounded-md text-xs bg-elevated hover:bg-hover text-foreground cursor-pointer">
            Cancel
          </button>
          <button
            type="button"
            onClick={handleRun}
            disabled={isRunning}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-medium bg-accent-emerald-strong hover:bg-success text-white cursor-pointer"
          >
            {isRunning && <Loader2 className="size-3.5 animate-spin" />}
            {mode === 'rename' ? 'Rename' : 'Clone Collection'}
          </button>
        </div>
      </Dialog>
  );
};
