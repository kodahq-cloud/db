import React from 'react';
import { Button, Dialog, DialogFooter, DialogHeader, DialogTitle, Input, Label } from '../../../../../core/ui';
import { LuPencil as Pencil, LuX as X } from 'react-icons/lu';
import { ConnectionConfig, resolveConnectionEnv } from '../../types/domain';

interface RenameTabModalProps {
  isOpen: boolean;
  title: string;
  connection?: ConnectionConfig;
  onChangeTitle: (title: string) => void;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export const RenameTabModal: React.FC<RenameTabModalProps> = ({
  isOpen,
  title,
  connection,
  onChangeTitle,
  onClose,
  onSubmit,
}) => {
  if (!isOpen) return null;

  const env = resolveConnectionEnv(connection);
  const headerClass =
    env === 'prod'
      ? 'bg-accent-rose-deep/75 border-accent-rose-deep/70'
      : env === 'dev'
      ? 'bg-accent-emerald-deep/75 border-accent-emerald-deep/70'
      : 'bg-background border-border';

  return (
    <Dialog
      open={isOpen}
      onClose={onClose}
      overlayClassName="z-50"
      className="w-80 rounded-lg bg-surface border-border text-xs text-foreground shadow-2xl animate-in fade-in zoom-in-95 duration-100"
    >
      <DialogHeader className={`px-4 py-2.5 border-b ${headerClass}`}>
        <DialogTitle className="font-semibold text-sm text-foreground flex items-center gap-1.5">
          <Pencil className="size-4 text-primary" />
          Rename Tab / Console
        </DialogTitle>
        <Button variant="ghost" size="icon" onClick={onClose} className="size-6 text-muted-foreground hover:text-white">
          <X className="size-4" />
        </Button>
      </DialogHeader>
      <form onSubmit={onSubmit} className="p-4">
        <Label className="block text-label text-muted-foreground mb-1.5 font-medium">New Name:</Label>
        <Input
          type="text"
          value={title}
          onChange={(e) => onChangeTitle(e.target.value)}
          className="bg-surface-alt border-border text-foreground focus:border-primary"
          autoFocus
          onFocus={(e) => e.target.select()}
        />
        <DialogFooter className="p-0 mt-4 bg-transparent border-0">
          <Button variant="outline" onClick={onClose} className="border-border hover:bg-elevated text-foreground">
            Cancel
          </Button>
          <Button type="submit" className="bg-primary hover:bg-primary-hover text-white font-medium shadow-sm">
            Save
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
};

