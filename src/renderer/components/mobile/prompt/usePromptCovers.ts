import { shallowReactive, watch } from 'vue'
import type { Prompt } from '@shared/types'
import {
  THUMBNAIL_QUALITY,
  thumbnailSize,
  thumbnailType,
  type ThumbnailResponse,
  type ThumbnailTarget
} from './cover-thumbnail'

type CoverSource = Pick<Prompt, 'id' | 'imageBlobs'>

export interface PromptCover {
  url: string
  /** 图片宽高，只取比例：写到 <img> 上让卡片在图片加载前就定好高度；0 表示不知道 */
  width: number
  height: number
}

// 双列卡片最矮 96px（见 mobile-v5.css 的 .m-wf > img）
const CARD_MIN_HEIGHT = 96
const MAX_THUMB_WIDTH = 1200
// 一条记录一张小图，几百条也只占几十 MB；超过就先回收最早生成的
const MAX_CACHED_COVERS = 400

const firstImage = (prompt: Pick<Prompt, 'imageBlobs'>) =>
  prompt.imageBlobs?.find(item => item instanceof Blob && item.size > 0)

// 每次从 IndexedDB 读出来都是新的 Blob 实例，不能拿实例当键，否则每次刷新都要重新生成
const keyOf = (prompt: CoverSource, blob: Blob) => `${prompt.id ?? ''}:${blob.size}:${blob.type}`

const covers = shallowReactive(new Map<string, PromptCover>())
const queued = new Set<string>()
const queue: { key: string; blob: Blob }[] = []
let draining = false

const remember = (key: string, cover: PromptCover) => {
  covers.set(key, cover)
  if (covers.size <= MAX_CACHED_COVERS) return
  const [oldestKey, oldest] = covers.entries().next().value!
  covers.delete(oldestKey)
  queued.delete(oldestKey)
  URL.revokeObjectURL(oldest.url)
}

// 双列卡片约占半屏宽，按屏幕像素密度取，最多 3 倍
const currentTarget = (): ThumbnailTarget => {
  const ratio = Math.min(window.devicePixelRatio || 1, 3)
  return {
    width: Math.min((window.innerWidth / 2) * ratio, MAX_THUMB_WIDTH),
    minHeight: CARD_MIN_HEIGHT * ratio
  }
}

// ---------- 后台线程 ----------
// iOS 16.4 以前没有 OffscreenCanvas，或者 Worker 起不来时，退回主线程

let worker: Worker | null | undefined
let workerRequestId = 0

const getWorker = (): Worker | null => {
  if (worker !== undefined) return worker
  try {
    worker = typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined' && typeof createImageBitmap !== 'undefined'
      ? new Worker(new URL('./cover-thumbnail.worker.ts', import.meta.url), { type: 'module' })
      : null
  } catch {
    worker = null
  }
  return worker
}

// 一张原图在慢手机上也就一两秒；超过这个时间没回音，当作 Worker 不可用
const WORKER_TIMEOUT = 10_000

const thumbnailInWorker = (target: Worker, blob: Blob) => new Promise<ThumbnailResponse>((resolve, reject) => {
  const id = ++workerRequestId
  const timer = setTimeout(() => {
    cleanup()
    reject(new Error('cover thumbnail worker timed out'))
  }, WORKER_TIMEOUT)
  const cleanup = () => {
    clearTimeout(timer)
    target.removeEventListener('message', onMessage)
    target.removeEventListener('error', onError)
  }
  const onMessage = (event: MessageEvent<ThumbnailResponse>) => {
    if (event.data.id !== id) return
    cleanup()
    resolve(event.data)
  }
  const onError = (event: ErrorEvent) => {
    cleanup()
    reject(new Error(event.message || 'cover thumbnail worker failed'))
  }
  target.addEventListener('message', onMessage)
  target.addEventListener('error', onError)
  target.postMessage({ id, blob, target: currentTarget() })
})

// ---------- 主线程 ----------
// decode() 在后台解码，缩放和编码在主线程，只给不支持后台线程的旧系统用

const thumbnailOnMainThread = async (blob: Blob): Promise<PromptCover> => {
  const source = URL.createObjectURL(blob)
  const image = new Image()
  image.src = source
  try {
    await image.decode()
  } catch {
    // 解码失败时交给 <img> 自己加载，结果和原来一样
    return { url: source, width: 0, height: 0 }
  }

  const width = image.naturalWidth
  const height = image.naturalHeight
  const size = thumbnailSize(width, height, currentTarget())
  const context = size ? document.createElement('canvas').getContext('2d') : null
  if (!size || !context) return { url: source, width, height }

  context.canvas.width = size.width
  context.canvas.height = size.height
  context.imageSmoothingQuality = 'high'
  context.drawImage(image, 0, 0, size.width, size.height)
  const thumbnail = await new Promise<Blob | null>(resolve =>
    context.canvas.toBlob(resolve, thumbnailType(blob), THUMBNAIL_QUALITY)
  )
  if (!thumbnail) return { url: source, width, height }
  URL.revokeObjectURL(source)
  return { url: URL.createObjectURL(thumbnail), width, height }
}

/**
 * 按卡片的显示尺寸缩出一张小图。附图通常是手机原图（上千万像素），卡片只有半屏宽，
 * 直接显示原图每张都要解码几十 MB，切回页面、滚动时一解码就卡，内存也会被挤爆 (#512)。
 * 本来就够小的图直接用原图。
 */
const createCover = async (blob: Blob): Promise<PromptCover> => {
  const target = getWorker()
  if (target) {
    try {
      const result = await thumbnailInWorker(target, blob)
      if (!result.error) {
        return {
          url: URL.createObjectURL(result.thumbnail ?? blob),
          width: result.width ?? 0,
          height: result.height ?? 0
        }
      }
    } catch {
      // Worker 本身出错（比如脚本加载失败），以后都走主线程
      target.terminate()
      worker = null
    }
  }
  return thumbnailOnMainThread(blob)
}

// 一次只处理一张：同时解码几张原图，内存峰值会叠起来
const drain = async () => {
  if (draining) return
  draining = true
  try {
    for (let next = queue.shift(); next; next = queue.shift()) {
      try {
        remember(next.key, await createCover(next.blob))
      } catch (error) {
        console.warn('生成封面缩略图失败:', error)
        remember(next.key, { url: URL.createObjectURL(next.blob), width: 0, height: 0 })
      }
    }
  } finally {
    draining = false
  }
}

const request = (prompt: CoverSource) => {
  const blob = firstImage(prompt)
  if (!blob) return
  const key = keyOf(prompt, blob)
  if (covers.has(key) || queued.has(key)) return
  queued.add(key)
  queue.push({ key, blob })
  void drain()
}

/** 已经生成好的封面；还没有时排进队列，返回 null */
export const promptCoverOf = (prompt: CoverSource): PromptCover | null => {
  const blob = firstImage(prompt)
  if (!blob) return null
  const cover = covers.get(keyOf(prompt, blob))
  if (!cover) request(prompt)
  return cover ?? null
}

/**
 * 提示词首页的封面图：取第一张附图，生成缩略图后给出 object URL。
 * 缩略图在模块里缓存，列表刷新、页面重建都直接复用，图片不会重新加载、重新解码。
 * 按列表顺序生成，靠前的先出来。图片本身交给 PromptCoverImage.vue 显示；列表只用
 * hasCover 决定版式，没生成好之前卡片也先按有图的版式占好位置，不会先显示成文字卡片
 * 再跳成图片卡片。
 */
export function usePromptCovers(prompts: () => CoverSource[]) {
  watch(prompts, list => list.forEach(request), { immediate: true })

  const hasCover = (prompt: CoverSource): boolean => !!firstImage(prompt)

  return { hasCover, coverOf: promptCoverOf }
}
