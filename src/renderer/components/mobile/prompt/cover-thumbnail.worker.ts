/**
 * 在后台线程里把附图缩成封面缩略图：解码、缩放、编码都不占主线程，
 * 生成期间滚动和切换页面不掉帧 (#512)。用法见 usePromptCovers.ts。
 */
import {
  SMALL_IMAGE_BYTES,
  THUMBNAIL_QUALITY,
  thumbnailSize,
  thumbnailType,
  type ThumbnailRequest,
  type ThumbnailResponse
} from './cover-thumbnail'

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<ThumbnailRequest>) => void) | null
  postMessage: (message: ThumbnailResponse) => void
}

// 照片的 EXIF 方向要和 <img> 显示的一致；不认识 from-image 的旧引擎退回默认
const decode = async (blob: Blob, options: ImageBitmapOptions = {}) => {
  try {
    return await createImageBitmap(blob, { ...options, imageOrientation: 'from-image' })
  } catch {
    return createImageBitmap(blob, options)
  }
}

const encode = async (id: number, blob: Blob, bitmap: ImageBitmap, size: { width: number; height: number }) => {
  const canvas = new OffscreenCanvas(size.width, size.height)
  const context = canvas.getContext('2d')
  if (!context) throw new Error('OffscreenCanvas 2d context is unavailable')
  context.imageSmoothingQuality = 'high'
  context.drawImage(bitmap, 0, 0, size.width, size.height)
  bitmap.close()
  const thumbnail = await canvas.convertToBlob({ type: thumbnailType(blob), quality: THUMBNAIL_QUALITY })
  scope.postMessage({ id, width: size.width, height: size.height, thumbnail })
}

scope.onmessage = async ({ data: { id, blob, target } }) => {
  try {
    // 小文件先完整解码看尺寸，本来就够小的直接用原图
    if (blob.size <= SMALL_IMAGE_BYTES) {
      const bitmap = await decode(blob)
      const size = thumbnailSize(bitmap.width, bitmap.height, target)
      if (size) {
        await encode(id, blob, bitmap, size)
        return
      }
      scope.postMessage({ id, width: bitmap.width, height: bitmap.height })
      bitmap.close()
      return
    }

    // 大文件让解码器直接按卡片宽度出图：WebKit 会降采样解码，比解出整张原图再缩快一倍。
    // 很宽的图按宽度缩完高度不够，再按最矮高度出一次
    let bitmap = await decode(blob, { resizeWidth: Math.round(target.width), resizeQuality: 'high' })
    if (bitmap.height < target.minHeight) {
      bitmap.close()
      bitmap = await decode(blob, { resizeHeight: Math.round(target.minHeight), resizeQuality: 'high' })
    }
    // 不认识 resize 参数的引擎会给出原图大小，这里再缩一次
    await encode(id, blob, bitmap, thumbnailSize(bitmap.width, bitmap.height, target) ?? { width: bitmap.width, height: bitmap.height })
  } catch (error) {
    scope.postMessage({ id, error: error instanceof Error ? error.message : String(error) })
  }
}
