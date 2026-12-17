import { Call, Browser, Events } from '@wailsio/runtime';
import { UpdateService } from '../../bindings/github.com/kodahq-cloud/db/internal/services';

export interface UpdateProgress {
  status: 'idle' | 'downloading' | 'completed' | 'installing' | 'error';
  downloaded: number;
  total: number;
  percent: number;
  error?: string;
}

export interface UpdateInfo {
  hasUpdate: boolean;
  currentVersion: string;
  latestVersion: string;
  releaseTitle: string;
  releaseNotes: string;
  downloadId: string;
  downloadUrl: string;
  assetFileName: string;
  assetSize: number;
  checksumSha256: string;
  publishedAt: string;
  platformOS: string;
  platformArch: string;
}

export async function checkForUpdate(): Promise<UpdateInfo> {
  // 1. Try typed Go backend service binding first
  try {
    const res = await UpdateService.CheckForUpdate();
    if (res && typeof res === 'object') {
      return res as UpdateInfo;
    }
  } catch (err) {
    console.debug('Typed UpdateService.CheckForUpdate call returned:', err);
  }

  // 2. Try Go backend service by name
  const res = await Call.ByName('github.com/kodahq-cloud/db/internal/services.UpdateService.CheckForUpdate');
  if (res && typeof res === 'object') {
    return res as UpdateInfo;
  }

  throw new Error('Failed to check for updates from update service');
}

export async function openUpdateURL(url: string): Promise<void> {
  try {
    if (Browser && typeof Browser.OpenURL === 'function') {
      await Browser.OpenURL(url);
      return;
    }
  } catch (e) {
    console.warn('Browser.OpenURL fallback to backend:', e);
  }

  try {
    await UpdateService.OpenURL(url);
    return;
  } catch (e) {
    console.debug('Typed UpdateService.OpenURL fallback:', e);
  }

  try {
    await Call.ByName('github.com/kodahq-cloud/db/internal/services.UpdateService.OpenURL', url);
  } catch (e) {
    window.open(url, '_blank');
  }
}

export async function downloadAndStageUpdate(downloadUrl: string, assetFileName: string): Promise<string> {
  try {
    return await UpdateService.DownloadAndStage(downloadUrl, assetFileName);
  } catch (err) {
    console.debug('Typed UpdateService.DownloadAndStage fallback:', err);
    return await Call.ByName('github.com/kodahq-cloud/db/internal/services.UpdateService.DownloadAndStage', downloadUrl, assetFileName);
  }
}

export async function applyDownloadedUpdate(filePath?: string): Promise<void> {
  const target = filePath || '';
  try {
    return await UpdateService.ApplyUpdate(target);
  } catch (err) {
    console.debug('Typed UpdateService.ApplyUpdate fallback:', err);
    return await Call.ByName('github.com/kodahq-cloud/db/internal/services.UpdateService.ApplyUpdate', target);
  }
}

export async function cancelUpdateDownload(): Promise<void> {
  try {
    return await UpdateService.CancelDownload();
  } catch (err) {
    console.debug('Typed UpdateService.CancelDownload fallback:', err);
    return await Call.ByName('github.com/kodahq-cloud/db/internal/services.UpdateService.CancelDownload');
  }
}

export function onUpdateProgress(callback: (progress: UpdateProgress) => void): () => void {
  return Events.On('update:progress', (event: any) => {
    if (event && event.data) {
      callback(event.data as UpdateProgress);
    }
  });
}


