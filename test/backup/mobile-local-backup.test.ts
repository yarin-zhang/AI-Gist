import { afterEach, expect, it, vi } from 'vitest'
import { Filesystem } from '@capacitor/filesystem'
import { PlatformDetector } from '@shared/platform'
import { createBackupPayload } from '@shared/backup-integrity'
import { LocalBackupService } from '~/lib/services/local-backup.service'
import { AutomaticBackupService } from '~/lib/services/automatic-backup.service'
import { dataRestoreService } from '~/lib/services/data-restore.service'

vi.mock('@capacitor/filesystem', () => ({
  Directory: { Data: 'DATA' },
  Encoding: { UTF8: 'utf8' },
  Filesystem: { mkdir: vi.fn(), readdir: vi.fn(), readFile: vi.fn() }
}))

afterEach(() => vi.restoreAllMocks())

it('starts and lists large legacy backups with bounded reads, then restores only the selected file', async () => {
  vi.spyOn(PlatformDetector, 'isElectron').mockReturnValue(false)
  vi.spyOn(PlatformDetector, 'isMobile').mockReturnValue(true)
  const payload = createBackupPayload({
    id: 'old', name: 'backup-old', createdAt: '2026-11-21T00:00:00.000Z',
    backupType: 'automatic', trigger: 'startup', data: { body: '你好🙂'.repeat(120_000) }
  })
  const bytes = Buffer.from(JSON.stringify(payload, null, 2))
  vi.mocked(Filesystem.readdir).mockResolvedValue({ files: ['backup-old.json', 'backup-two.json'].map(name => ({
    name, type: 'file', size: bytes.length, mtime: 0, uri: name
  })) })
  vi.mocked(Filesystem.readFile).mockImplementation(async ({ path, offset, length }) => {
    if (offset === undefined || !length || length > 256 * 1024) throw new Error('Unbounded bridge read')
    const file = path.endsWith('backup-old.json') ? bytes : Buffer.from(bytes.toString().replace('backup-old', 'backup-two').replace('"old"', '"two"'))
    return { data: file.subarray(offset, offset + length).toString('base64') }
  })
  const service = new LocalBackupService()
  const automatic = new AutomaticBackupService({
    backupService: service,
    settings: {
      getBooleanValue: vi.fn().mockResolvedValue(false), getNumberValue: vi.fn().mockResolvedValue(5),
      setBooleanValue: vi.fn(), setNumberValue: vi.fn()
    }
  })
  await automatic.startFromSettings()
  expect(automatic.getStatus().lastBackupAt).toBe(payload.createdAt)
  expect(Filesystem.readFile).toHaveBeenCalledTimes(4)
  expect(vi.mocked(Filesystem.readFile).mock.calls.every(([options]) => options.length === 16 * 1024)).toBe(true)

  vi.mocked(Filesystem.readFile).mockClear()
  const restore = vi.spyOn(dataRestoreService, 'restore').mockResolvedValue({ success: true, message: '' })
  await expect(service.restore(payload.id)).resolves.toBe(true)
  expect(restore).toHaveBeenCalledWith(payload, { source: 'local-file', backupId: payload.id })
  const bodyReads = vi.mocked(Filesystem.readFile).mock.calls.filter(([options]) => options.length !== 16 * 1024)
  expect(bodyReads.length).toBeGreaterThan(1)
  expect(bodyReads.every(([options]) => options.path === 'backups/backup-old.json')).toBe(true)
})

it('still parses small backups in full so the list keeps the prompt count', async () => {
  vi.spyOn(PlatformDetector, 'isElectron').mockReturnValue(false)
  vi.spyOn(PlatformDetector, 'isMobile').mockReturnValue(true)
  const payload = createBackupPayload({
    id: 'small', name: 'backup-small', createdAt: '2026-11-21T00:00:00.000Z',
    backupType: 'manual', data: { prompts: [{ title: '你好🙂' }, { title: 'b' }] }
  })
  const bytes = Buffer.from(JSON.stringify(payload, null, 2))
  vi.mocked(Filesystem.readdir).mockResolvedValue({ files: [
    { name: 'backup-small.json', type: 'file', size: bytes.length, mtime: 0, uri: '' },
    { name: 'backup-renamed.json', type: 'file', size: bytes.length, mtime: 0, uri: '' },
    { name: 'backup-small.json.tmp', type: 'file', size: bytes.length, mtime: 0, uri: '' }
  ] })
  vi.mocked(Filesystem.readFile).mockImplementation(async ({ offset, length }) =>
    ({ data: bytes.subarray(offset, offset! + length!).toString('base64') }))

  const backups = await new LocalBackupService().list()
  expect(backups).toHaveLength(1)
  expect(backups[0]).toMatchObject({ id: 'small', promptCount: 2, size: bytes.length, payload: JSON.parse(bytes.toString()) })
})

it('writes large backups in bounded chunks with the metadata and prompt count readable from the file head', async () => {
  vi.spyOn(PlatformDetector, 'isElectron').mockReturnValue(false)
  vi.spyOn(PlatformDetector, 'isMobile').mockReturnValue(true)
  const files = new Map<string, Buffer>()
  const fs = Filesystem as unknown as Record<string, ReturnType<typeof vi.fn>>
  const put = (append: boolean) => async ({ path, data }: { path: string; data: string }) => {
    expect(data.length).toBeLessThanOrEqual(256 * 1024)
    files.set(path, Buffer.concat([append ? files.get(path)! : Buffer.alloc(0), Buffer.from(data)]))
  }
  fs.mkdir = vi.fn(async () => undefined)
  fs.writeFile = vi.fn(put(false))
  fs.appendFile = vi.fn(put(true))
  fs.stat = vi.fn(async ({ path }) => ({ size: files.get(path)!.length }))
  fs.rename = vi.fn(async ({ from, to }) => { files.set(to, files.get(from)!); files.delete(from) })
  fs.deleteFile = vi.fn(async ({ path }) => { files.delete(path) })
  vi.mocked(Filesystem.readdir).mockImplementation(async () => ({ files: [...files].map(([path, file]) => ({
    name: path.slice('backups/'.length), type: 'file' as const, size: file.length, mtime: 0, uri: ''
  })) }))
  vi.mocked(Filesystem.readFile).mockImplementation(async ({ path, offset, length }) => {
    if (offset === undefined || !length || length > 256 * 1024) throw new Error('Unbounded bridge read')
    return { data: files.get(path)!.subarray(offset, offset + length).toString('base64') }
  })
  // 🙂 是代理对，正文里到处都是，分块时不能把它拆开
  const data = { prompts: Array.from({ length: 7 }, (_, index) => ({ uuid: `p${index}`, title: `t${index}`, content: 'a🙂你'.repeat(40_000 + index) })) }
  const service = new LocalBackupService({ database: { exportAllDataForBackup: vi.fn() } as never })

  const { action, backup } = await service.create({ data, backupType: 'manual' })
  expect(action).toBe('created')
  expect(fs.appendFile.mock.calls.length).toBeGreaterThan(1)
  expect([...files.keys()]).toEqual([`backups/${backup.name}.json`])
  expect(JSON.parse(files.get(`backups/${backup.name}.json`)!.toString()).data).toEqual(data)

  vi.mocked(Filesystem.readFile).mockClear()
  const [listed] = await service.list()
  expect(listed).toMatchObject({ id: backup.id, promptCount: 7, backupType: 'manual', dataChecksum: backup.dataChecksum })
  expect(listed.payload).toBeUndefined()
  expect(Filesystem.readFile).toHaveBeenCalledTimes(1)

  // 数据没变时复用上一份，不再多写一个文件
  await expect(service.create({ data, backupType: 'manual' })).resolves.toMatchObject({ action: 'unchanged' })
  expect(files.size).toBe(1)
})
