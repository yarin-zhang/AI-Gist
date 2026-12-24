import {
  createBackupDataChecksum,
  createBackupPayload,
  parseBackupPayload,
  type BackupPayload,
  type BackupType
} from '@shared/backup-integrity';
import {
  createCloudSyncSemanticChecksum,
  createCloudSyncSemanticSignature,
  type CloudSyncDataSet
} from '@shared/cloud-sync-engine';
import { normalizeForChecksum, stableSerialize } from '@shared/data-checksum';
import { PlatformDetector } from '@shared/platform';
import type { ExportResult } from '@shared/types/data-management';
import { DatabaseServiceManager } from './database-manager.service';
import i18n from '../../i18n';

const WEB_BACKUPS_KEY = 'ai-gist:web:local-backups';
const WEB_BACKUP_DB_NAME = 'ai-gist-local-backups';
const WEB_BACKUP_STORE_NAME = 'backups';
const LOCAL_BACKUP_DIRECTORY = 'backups';
const BACKUP_IO_CHUNK_SIZE = 256 * 1024;
const BACKUP_METADATA_READ_SIZE = 16 * 1024;

export interface LocalBackupInfo {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  size: number;
  backupType?: BackupType;
  trigger?: string;
  dataChecksum?: string;
  /** 备份里的提示词数量。移动端的大备份不随列表读正文，靠它显示数量。 */
  promptCount?: number;
  payload?: BackupPayload | Record<string, any>;
}

export interface LocalBackupRepository {
  list(): Promise<LocalBackupInfo[]>;
  read?(backup: LocalBackupInfo): Promise<LocalBackupInfo['payload']>;
  write(payload: BackupPayload): Promise<LocalBackupInfo>;
  delete(backup: LocalBackupInfo): Promise<void>;
  openDirectory?(): Promise<void>;
}

export interface LocalBackupCreateOptions {
  description?: string;
  backupType?: BackupType;
  trigger?: string;
  deviceId?: string;
  data?: any;
  retention?: number;
  /** 数据没变时能否复用最近一份备份；'manual' 表示只复用不会被保留策略清理的手动备份 */
  reuse?: 'any' | 'manual';
}

export interface LocalBackupCreateResult {
  action: 'created' | 'unchanged';
  backup: LocalBackupInfo;
  deletedCount: number;
}

/**
 * 恢复本机备份没有完成，而且本机数据没有被改动（在替换之前就停下了，或者整体替换失败后已回滚）。
 * message 只给日志看，界面显示自己的提示语。
 */
export class LocalBackupRestoreError extends Error {
  readonly localDataUnchanged = true;

  constructor(message: string) {
    super(message);
    this.name = 'LocalBackupRestoreError';
  }
}

/** 恢复失败时能否告诉用户「本机数据没有变化」 */
export const isLocalDataUnchangedAfterFailedRestore = (error: unknown): boolean =>
  !!error && typeof error === 'object' && (error as { localDataUnchanged?: unknown }).localDataUnchanged === true;

export interface LocalBackupServiceDeps {
  database?: { exportAllDataForBackup(): Promise<ExportResult> };
  repository?: LocalBackupRepository;
  now?: () => Date;
  createId?: () => string;
}

const LOCAL_BACKUP_DESCRIPTION_FALLBACKS: Record<BackupType, string> = {
  automatic: '自动本地备份',
  manual: '手动本地备份'
};

/**
 * 备份版本列表标题必须跟随当前界面语言显示，不能在创建备份时把某一种语言的文案
 * 写死存进备份文件（否则切换语言后，已创建的备份标题不会跟着变）。这里只生成
 * 一个与语言无关的默认描述；备份创建时间由界面用 formatDateTime 单独格式化展示。
 * i18n 尚未初始化时（例如纯 Node 单测）回退到中文原文，避免抛错。
 */
export function getDefaultLocalBackupDescription(backupType: BackupType = 'manual'): string {
  const key = backupType === 'automatic' ? 'dataManagement.backupTypeAutomatic' : 'dataManagement.backupTypeManual';
  try {
    const translated = (i18n.global.t as (key: string) => string)(key);
    return translated === key ? LOCAL_BACKUP_DESCRIPTION_FALLBACKS[backupType] : translated;
  } catch {
    return LOCAL_BACKUP_DESCRIPTION_FALLBACKS[backupType];
  }
}

/**
 * 恢复备份、清空数据库前自动创建的保护性备份，列表里按 trigger 显示成单独的类型。
 * cloudOverwrite 是恢复备份后选「覆盖云端」时，先把云端原来的数据存一份在本机。
 */
export type LocalSafetyBackupReason = 'restore' | 'clear' | 'import' | 'cloudOverwrite';
export const LOCAL_SAFETY_BACKUP_TRIGGERS: Record<LocalSafetyBackupReason, string> = {
  restore: 'pre-restore',
  clear: 'pre-clear',
  import: 'pre-import',
  cloudOverwrite: 'pre-restore-cloud-overwrite'
};

export class LocalBackupService {
  private readonly database: NonNullable<LocalBackupServiceDeps['database']>;
  private readonly repository: LocalBackupRepository;
  private readonly now: () => Date;
  private readonly createId: () => string;

  constructor(deps: LocalBackupServiceDeps = {}) {
    this.database = deps.database || DatabaseServiceManager.getInstance();
    this.repository = deps.repository || createLocalBackupRepository();
    this.now = deps.now || (() => new Date());
    this.createId = deps.createId || createLocalBackupId;
  }

  async list(): Promise<LocalBackupInfo[]> {
    return sortLocalBackups(await this.repository.list());
  }

  async create(options: LocalBackupCreateOptions = {}): Promise<LocalBackupCreateResult> {
    const data = options.data ?? await this.exportBackupData();
    const dataChecksum = createLocalBackupSemanticChecksum(data);
    const backups = await this.list();
    const latest = backups[0];
    const reusable = latest && (options.reuse !== 'manual' || latest.backupType !== 'automatic');

    const unchanged = reusable && await this.backupMatches(latest, data, dataChecksum).catch(error => {
      console.warn('无法复用上一份本地备份:', error);
      return false;
    });
    if (unchanged) {
      const deletedCount = options.retention === undefined
        ? 0
        : await this.pruneAutomatic(options.retention, backups);
      return { action: 'unchanged', backup: latest, deletedCount };
    }

    const id = this.createId();
    const createdAt = this.now().toISOString();
    const name = `backup-${createdAt.split('T')[0]}-${id.slice(0, 8)}`;
    const payload = createBackupPayload({
      id,
      name,
      description: options.description || getDefaultLocalBackupDescription(options.backupType || 'manual'),
      createdAt,
      data,
      backupType: options.backupType || 'manual',
      trigger: options.trigger,
      deviceId: options.deviceId,
      dataChecksum
    });
    const writtenBackup = await this.repository.write(payload);
    let backup: LocalBackupInfo | undefined;
    try {
      backup = this.repository.read ? writtenBackup : (await this.repository.list()).find(item => item.id === payload.id);
      if (!backup || !await this.backupMatches(backup, data, dataChecksum)) {
        throw new Error('本地备份写入后校验失败');
      }
    } catch (error) {
      try {
        await this.repository.delete(backup || writtenBackup);
      } catch (cleanupError) {
        console.warn('清理校验失败的本地备份失败:', cleanupError);
      }
      throw error instanceof Error ? error : new Error(String(error));
    }
    const deletedCount = options.retention === undefined
      ? 0
      : await this.pruneAutomatic(options.retention, [backup, ...backups]);
    return { action: 'created', backup, deletedCount };
  }

  /**
   * 覆盖或清空本机数据前先把当前数据存一份本地备份（手动类型，不会被自动备份的保留策略清理）。
   * 数据和最近一份手动备份相同时直接复用那一份；最近一份是自动备份时仍然另存，
   * 否则它之后被保留策略轮换掉，覆盖前的数据就没有备份了。
   */
  async createSafetyBackup(reason: LocalSafetyBackupReason): Promise<LocalBackupCreateResult> {
    return this.create({
      backupType: 'manual',
      trigger: LOCAL_SAFETY_BACKUP_TRIGGERS[reason],
      reuse: 'manual'
    });
  }

  async restore(backupId: string): Promise<boolean> {
    const backup = (await this.list()).find(item => item.id === backupId);
    let payload: LocalBackupInfo['payload'];
    try {
      payload = backup && await this.readBackup(backup);
    } catch (error) {
      console.warn('读取待恢复的本地备份失败:', error);
    }
    if (!payload) throw new LocalBackupRestoreError('备份不存在或内容不可读');
    const { dataRestoreService } = await import('./data-restore.service');
    const result = await dataRestoreService.restore(payload, {
      source: 'local-file',
      backupId
    });
    if (!result.success) {
      // 底层原因（哪张表、哪条记录写不进去）只进日志；错误本身带恢复服务写好的说明
      console.warn('恢复本地备份没有完成:', result.error || result.message);
      // 恢复服务的失败都发生在替换之前，或者是原子替换失败后回滚，本机数据没有变化
      throw new LocalBackupRestoreError(result.message || result.error || '恢复失败');
    }
    return true;
  }

  async delete(backupId: string): Promise<void> {
    const backup = (await this.list()).find(item => item.id === backupId);
    if (!backup) throw new Error('备份不存在');
    await this.repository.delete(backup);
  }

  async pruneAutomatic(retention: number, backups?: LocalBackupInfo[]): Promise<number> {
    if (!Number.isFinite(retention)) return 0;
    const limit = Math.max(1, Math.round(retention));
    const automatic = (backups || await this.list())
      .filter(backup => backup.backupType === 'automatic')
      .sort(compareLocalBackupsDescending);
    const deleted = automatic.slice(limit);
    for (const backup of deleted) await this.repository.delete(backup);
    return deleted.length;
  }

  async openDirectory(): Promise<void> {
    if (!this.repository.openDirectory) {
      throw new Error('当前平台的备份保存在应用本地存储中，没有可打开的系统目录');
    }
    await this.repository.openDirectory();
  }

  private async exportBackupData(): Promise<any> {
    const result = await this.database.exportAllDataForBackup();
    if (!result.success || !result.data) {
      throw new Error(result.error || result.message || '导出本地数据失败');
    }
    return result.data;
  }

  private async backupMatches(
    backup: LocalBackupInfo,
    data: any,
    semanticChecksum: string
  ): Promise<boolean> {
    if (backup.dataChecksum && backup.dataChecksum !== semanticChecksum) return false;
    const payload = await this.readBackup(backup);
    if (!payload) return false;
    const parsed = parseBackupPayload(payload);
    const storedSemanticChecksum = backup.dataChecksum || parsed.payload.dataChecksum;
    if (storedSemanticChecksum && storedSemanticChecksum !== semanticChecksum) return false;
    if (!storedSemanticChecksum && parsed.checksum !== createBackupDataChecksum(data)) return false;
    return createLocalBackupSemanticSignature(parsed.data) === createLocalBackupSemanticSignature(data);
  }

  private async readBackup(backup: LocalBackupInfo): Promise<LocalBackupInfo['payload']> {
    return backup.payload ?? await this.repository.read?.(backup);
  }
}

class ElectronLocalBackupRepository implements LocalBackupRepository {
  async list(): Promise<LocalBackupInfo[]> {
    const directory = await this.getDirectory();
    await window.electronAPI.fs.ensureDir(directory);
    const files = (await window.electronAPI.fs.readdir(directory)).filter(file => file.endsWith('.json'));
    const backups: LocalBackupInfo[] = [];
    for (const file of files) {
      const filePath = `${directory}/${file}`;
      try {
        const content = await window.electronAPI.fs.readFile(filePath);
        const stats = await window.electronAPI.fs.stat(filePath);
        backups.push(toLocalBackupInfo(JSON.parse(content), stats.size));
      } catch (error) {
        console.warn(`读取本地备份失败: ${file}`, error);
      }
    }
    return sortLocalBackups(backups);
  }

  async write(payload: BackupPayload): Promise<LocalBackupInfo> {
    const directory = await this.getDirectory();
    await window.electronAPI.fs.ensureDir(directory);
    const filePath = `${directory}/${payload.name}.json`;
    const content = JSON.stringify(payload, null, 2);
    const result = await window.electronAPI.fs.writeFile(filePath, content);
    if (!result.success) throw new Error('本地备份写入失败');
    const stats = await window.electronAPI.fs.stat(filePath);
    return toLocalBackupInfo(payload, stats.size);
  }

  async delete(backup: LocalBackupInfo): Promise<void> {
    const directory = await this.getDirectory();
    const result = await window.electronAPI.fs.unlink(`${directory}/${backup.name}.json`);
    if (!result.success) throw new Error('删除本地备份失败');
  }

  async openDirectory(): Promise<void> {
    const directory = await this.getDirectory();
    await window.electronAPI.fs.ensureDir(directory);
    const result = await window.electronAPI.shell.openPath(directory);
    if (!result.success) throw new Error(result.error || '无法打开备份目录');
  }

  private async getDirectory(): Promise<string> {
    const userDataPath = await window.electronAPI.app.getPath('userData');
    return `${userDataPath}/${LOCAL_BACKUP_DIRECTORY}`;
  }
}

class CapacitorLocalBackupRepository implements LocalBackupRepository {
  async list(): Promise<LocalBackupInfo[]> {
    const { Filesystem, Directory } = await import('@capacitor/filesystem');
    try {
      await Filesystem.mkdir({ path: LOCAL_BACKUP_DIRECTORY, directory: Directory.Data, recursive: true });
    } catch {
      // Directory already exists.
    }
    let entries: Awaited<ReturnType<typeof Filesystem.readdir>>['files'];
    try {
      entries = (await Filesystem.readdir({ path: LOCAL_BACKUP_DIRECTORY, directory: Directory.Data })).files;
    } catch {
      return [];
    }
    const backups: LocalBackupInfo[] = [];
    for (const entry of entries) {
      if (entry.type !== 'file' || entry.size <= 0 || !entry.name.endsWith('.json')) continue;
      try {
        backups.push(entry.size <= BACKUP_IO_CHUNK_SIZE
          ? await this.readSmallBackup(entry.name, entry.size)
          : await this.readMetadata(entry.name, entry.size));
      } catch (error) {
        console.warn(`读取移动端本地备份元数据失败: ${entry.name}`, error);
      }
    }
    return sortLocalBackups(backups);
  }

  /** 一次有界读取就能读完的小备份照旧整份解析，列表信息和以前完全一致。 */
  private async readSmallBackup(fileName: string, size: number): Promise<LocalBackupInfo> {
    const bytes = await this.readBytes(`${LOCAL_BACKUP_DIRECTORY}/${fileName}`, 0, size);
    const backup = toLocalBackupInfo(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)), size);
    if (backup.name !== fileName.slice(0, -'.json'.length)) throw new Error('备份文件元数据无效');
    return backup;
  }

  private async readMetadata(
    fileName: string,
    size: number,
    path = `${LOCAL_BACKUP_DIRECTORY}/${fileName}`
  ): Promise<LocalBackupInfo> {
    const decoder = new TextDecoder();
    const head = decoder.decode(await this.readBytes(path, 0, Math.min(size, BACKUP_METADATA_READ_SIZE)));
    // Backups are pretty-printed. Only the envelope uses exactly two spaces of indentation.
    const dataStart = head.indexOf('\n  "data":');
    if (dataStart < 0) throw new Error('备份文件缺少数据头');
    const header = JSON.parse(`${head.slice(0, dataStart).replace(/,\s*$/, '')}\n}`);
    const metadata = { ...header };
    // Older versions serialized metadata after data; inspect only the end of the file.
    if (!header.checksum) {
      const offset = Math.max(0, size - BACKUP_METADATA_READ_SIZE);
      const tail = offset === 0 && size <= BACKUP_METADATA_READ_SIZE
        ? head
        : decoder.decode(await this.readBytes(path, offset, size - offset));
      const checksumStart = tail.lastIndexOf('\n  "checksum":');
      if (checksumStart >= 0) Object.assign(metadata, JSON.parse(`{${tail.slice(checksumStart)}`));
    }
    const name = fileName.slice(0, -'.json'.length);
    if (metadata.name !== name || typeof metadata.id !== 'string' || !metadata.id ||
      typeof metadata.createdAt !== 'string' || !Number.isFinite(Date.parse(metadata.createdAt))) {
      throw new Error('备份文件元数据无效');
    }
    const backupType = metadata.backupType === 'automatic' || metadata.backupType === 'manual'
      ? metadata.backupType
      : undefined;
    return {
      id: metadata.id,
      name,
      description: typeof metadata.description === 'string' && metadata.description || getDefaultLocalBackupDescription(backupType),
      createdAt: metadata.createdAt,
      size,
      backupType,
      trigger: typeof metadata.trigger === 'string' ? metadata.trigger : undefined,
      dataChecksum: typeof metadata.dataChecksum === 'string' ? metadata.dataChecksum : undefined,
      promptCount: Number.isInteger(metadata.promptCount) && metadata.promptCount >= 0 ? metadata.promptCount : undefined
    };
  }

  async read(backup: LocalBackupInfo): Promise<BackupPayload> {
    const path = `${LOCAL_BACKUP_DIRECTORY}/${backup.name}.json`;
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const chunks: string[] = [];
    for (let offset = 0; offset < backup.size; offset += BACKUP_IO_CHUNK_SIZE) {
      chunks.push(decoder.decode(await this.readBytes(path, offset, Math.min(BACKUP_IO_CHUNK_SIZE, backup.size - offset)), { stream: true }));
    }
    chunks.push(decoder.decode());
    const payload = JSON.parse(chunks.join(''));
    if (payload?.id !== backup.id || payload.name !== backup.name) throw new Error('备份文件已变更');
    return payload;
  }

  private async readBytes(path: string, offset: number, length: number): Promise<Uint8Array> {
    const { Filesystem, Directory } = await import('@capacitor/filesystem');
    // Base64 on the bridge avoids splitting a UTF-8 character at a byte boundary.
    const { data } = await Filesystem.readFile({ path, directory: Directory.Data, offset, length });
    if (typeof data !== 'string') throw new Error('备份文件不可读');
    const bytes = Uint8Array.from(atob(data), character => character.charCodeAt(0));
    if (bytes.length !== length) throw new Error('备份文件长度已变更');
    return bytes;
  }

  async write(payload: BackupPayload): Promise<LocalBackupInfo> {
    const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem');
    await Filesystem.mkdir({ path: LOCAL_BACKUP_DIRECTORY, directory: Directory.Data, recursive: true }).catch(() => undefined);
    const { data, ...metadata } = payload;
    // 元数据全部写在 data 前面，列表只读文件头就够；promptCount 只是给列表用的冗余信息。
    const content = JSON.stringify({ ...metadata, promptCount: countPrompts(data), data }, null, 2);
    const path = `${LOCAL_BACKUP_DIRECTORY}/${payload.name}.json`;
    const temporaryPath = `${path}.tmp`;
    const options = { path: temporaryPath, directory: Directory.Data, encoding: Encoding.UTF8 };
    try {
      for (let start = 0; start < content.length;) {
        let end = Math.min(start + BACKUP_IO_CHUNK_SIZE, content.length);
        const lastCodeUnit = content.charCodeAt(end - 1);
        if (lastCodeUnit >= 0xD800 && lastCodeUnit <= 0xDBFF) end -= 1;
        const chunk = { ...options, data: content.slice(start, end) };
        if (start === 0) await Filesystem.writeFile(chunk);
        else await Filesystem.appendFile(chunk);
        start = end;
      }
      const { size } = await Filesystem.stat({ path: temporaryPath, directory: Directory.Data });
      const backup = await this.readMetadata(`${payload.name}.json`, size, temporaryPath);
      await Filesystem.rename({ from: temporaryPath, to: path, directory: Directory.Data });
      return backup;
    } catch (error) {
      await Filesystem.deleteFile({ path: temporaryPath, directory: Directory.Data }).catch(() => undefined);
      throw error;
    }
  }

  async delete(backup: LocalBackupInfo): Promise<void> {
    const { Filesystem, Directory } = await import('@capacitor/filesystem');
    await Filesystem.deleteFile({
      path: `${LOCAL_BACKUP_DIRECTORY}/${backup.name}.json`,
      directory: Directory.Data
    });
  }
}

interface WebBackupRecord {
  id: string;
  name: string;
  createdAt: string;
  size: number;
  content: string;
}

class WebLocalBackupRepository implements LocalBackupRepository {
  private fallback = new LocalStorageBackupRepository();

  async list(): Promise<LocalBackupInfo[]> {
    if (typeof indexedDB === 'undefined') return this.fallback.list();
    const records = await this.getAllRecords();
    if (records.length === 0) await this.importLegacyBackups();
    const nextRecords = records.length === 0 ? await this.getAllRecords() : records;
    return sortLocalBackups(nextRecords.map(record => toLocalBackupInfo(JSON.parse(record.content), record.size)));
  }

  async write(payload: BackupPayload): Promise<LocalBackupInfo> {
    if (typeof indexedDB === 'undefined') return this.fallback.write(payload);
    const content = JSON.stringify(payload);
    const record: WebBackupRecord = {
      id: payload.id,
      name: payload.name,
      createdAt: payload.createdAt,
      size: new Blob([content]).size,
      content
    };
    await this.withStore('readwrite', store => store.put(record));
    return toLocalBackupInfo(payload, record.size);
  }

  async delete(backup: LocalBackupInfo): Promise<void> {
    if (typeof indexedDB === 'undefined') return this.fallback.delete(backup);
    await this.withStore('readwrite', store => store.delete(backup.id));
  }

  private async importLegacyBackups(): Promise<void> {
    const legacy = await this.fallback.list();
    for (const backup of legacy) {
      if (!backup.payload) continue;
      const parsed = parseBackupPayload(backup.payload).payload;
      await this.write(parsed as BackupPayload);
    }
    if (legacy.length > 0) this.fallback.clear();
  }

  private async getAllRecords(): Promise<WebBackupRecord[]> {
    return await this.withStore<WebBackupRecord[]>('readonly', store => store.getAll());
  }

  private async withStore<T = void>(
    mode: IDBTransactionMode,
    operation: (store: IDBObjectStore) => IDBRequest | void
  ): Promise<T> {
    const database = await openWebBackupDatabase();
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(WEB_BACKUP_STORE_NAME, mode);
      const request = operation(transaction.objectStore(WEB_BACKUP_STORE_NAME));
      transaction.oncomplete = () => resolve((request as IDBRequest<T> | undefined)?.result as T);
      transaction.onerror = () => reject(transaction.error || new Error('浏览器本地备份事务失败'));
      transaction.onabort = () => reject(transaction.error || new Error('浏览器本地备份事务已取消'));
    });
  }
}

class LocalStorageBackupRepository implements LocalBackupRepository {
  async list(): Promise<LocalBackupInfo[]> {
    try {
      const raw = localStorage.getItem(WEB_BACKUPS_KEY);
      if (!raw) return [];
      const values = JSON.parse(raw);
      if (!Array.isArray(values)) return [];
      return values.map(value => {
        const payload = value.payload || value.data || value;
        return toLocalBackupInfo(payload, Number(value.size) || new Blob([JSON.stringify(payload)]).size);
      });
    } catch (error) {
      console.warn('读取浏览器旧版本地备份失败:', error);
      return [];
    }
  }

  async write(payload: BackupPayload): Promise<LocalBackupInfo> {
    const backup = toLocalBackupInfo(payload, new Blob([JSON.stringify(payload)]).size);
    const next = [backup, ...(await this.list())].map(item => ({ ...item, data: item.payload, payload: undefined }));
    localStorage.setItem(WEB_BACKUPS_KEY, JSON.stringify(next));
    return backup;
  }

  async delete(backup: LocalBackupInfo): Promise<void> {
    const next = (await this.list())
      .filter(item => item.id !== backup.id)
      .map(item => ({ ...item, data: item.payload, payload: undefined }));
    localStorage.setItem(WEB_BACKUPS_KEY, JSON.stringify(next));
  }

  clear(): void {
    localStorage.removeItem(WEB_BACKUPS_KEY);
  }
}

function createLocalBackupRepository(): LocalBackupRepository {
  if (PlatformDetector.isElectron()) return new ElectronLocalBackupRepository();
  if (PlatformDetector.isMobile()) return new CapacitorLocalBackupRepository();
  return new WebLocalBackupRepository();
}

function openWebBackupDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(WEB_BACKUP_DB_NAME, 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(WEB_BACKUP_STORE_NAME)) {
        database.createObjectStore(WEB_BACKUP_STORE_NAME, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('无法打开浏览器本地备份数据库'));
  });
}

function toLocalBackupInfo(input: unknown, size: number): LocalBackupInfo {
  const parsed = parseBackupPayload(input);
  const payload = parsed.payload;
  return {
    id: payload.id,
    name: payload.name,
    description: payload.description || getDefaultLocalBackupDescription(payload.backupType),
    createdAt: payload.createdAt,
    size,
    backupType: payload.backupType,
    trigger: payload.trigger,
    dataChecksum: payload.dataChecksum,
    promptCount: countPrompts(payload.data),
    payload
  };
}

function countPrompts(data: unknown): number | undefined {
  const prompts = (data as { prompts?: unknown } | null | undefined)?.prompts;
  return Array.isArray(prompts) ? prompts.length : undefined;
}

function createLocalBackupId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function compareLocalBackupsDescending(left: LocalBackupInfo, right: LocalBackupInfo): number {
  return Date.parse(right.createdAt) - Date.parse(left.createdAt) || right.id.localeCompare(left.id);
}

function sortLocalBackups(backups: LocalBackupInfo[]): LocalBackupInfo[] {
  return [...backups].sort(compareLocalBackupsDescending);
}

export function createLocalBackupSemanticChecksum(data: any): string {
  try {
    return `semantic-v1:${createCloudSyncSemanticChecksum({
      ...(data as CloudSyncDataSet),
      syncTombstones: Array.isArray(data?.syncTombstones) ? data.syncTombstones : []
    })}`;
  } catch {
    return `raw-v1:${createBackupDataChecksum(data)}`;
  }
}

export function createLocalBackupSemanticSignature(data: any): string {
  try {
    return `semantic-v1:${createCloudSyncSemanticSignature({
      ...(data as CloudSyncDataSet),
      syncTombstones: Array.isArray(data?.syncTombstones) ? data.syncTombstones : []
    })}`;
  } catch {
    return `raw-v1:${stableSerialize(normalizeForChecksum(data))}`;
  }
}

export const localBackupService = new LocalBackupService();
