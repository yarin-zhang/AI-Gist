/**
 * 提示词首页封面缩略图的尺寸规则，主线程和 cover-thumbnail.worker.ts 共用。
 */

export interface ThumbnailTarget {
  /** 卡片宽度对应的像素宽 */
  width: number
  /** 卡片最矮高度对应的像素高：很宽的图按高度裁切，这一边也不能糊 */
  minHeight: number
}

export interface ThumbnailRequest {
  id: number
  blob: Blob
  target: ThumbnailTarget
}

export interface ThumbnailResponse {
  id: number
  /** 缩略图（或原图）的宽高，只用来定卡片里图片的比例 */
  width?: number
  height?: number
  /** 没有它表示原图已经够小，直接用原图 */
  thumbnail?: Blob
  error?: string
}

export const THUMBNAIL_QUALITY = 0.85

// 小于这个大小的文件多半只有一两百万像素：先完整解码看尺寸，够小就直接用原图。
// 更大的文件让解码器直接按卡片尺寸出图，不解出整张原图
export const SMALL_IMAGE_BYTES = 400 * 1024

// 缩小不到这个比例就不值得再编码一次
const MIN_USEFUL_SCALE = 0.8

export const thumbnailSize = (width: number, height: number, target: ThumbnailTarget) => {
  const scale = Math.min(1, Math.max(target.width / width, target.minHeight / height))
  if (scale > MIN_USEFUL_SCALE) return null
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

// JPEG 照片仍出 JPEG；其他格式可能带透明背景，只有 PNG 留得住
export const thumbnailType = (blob: Blob) => (blob.type === 'image/jpeg' ? 'image/jpeg' : 'image/png')
