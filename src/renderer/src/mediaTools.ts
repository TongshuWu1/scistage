// Editor-only helpers for project files. Nothing here is used by the exported player.

/** Address of a file in the project's assets folder. Served by the main process, and only from that folder. */
export const assetUrl = (src: string): string => `asset://local/${src}`

/**
 * A PNG of one frame of a video in the asset store, at the video's own size.
 * The frame is read from a separate, hidden copy of the video, so the one on the slide is not disturbed.
 */
export function captureVideoFrame(src: string, time: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video')
    const timer = setTimeout(() => fail('The video took too long to load.'), 15000)
    const fail = (message: string): void => {
      clearTimeout(timer)
      v.removeAttribute('src')
      reject(new Error(message))
    }
    v.crossOrigin = 'anonymous'
    v.muted = true
    v.preload = 'auto'
    v.addEventListener('error', () => fail('The video could not be read.'))
    v.addEventListener('loadedmetadata', () => {
      v.currentTime = Math.max(0, Math.min(time, Number.isFinite(v.duration) ? v.duration : time))
    })
    v.addEventListener('seeked', () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = v.videoWidth
        canvas.height = v.videoHeight
        canvas.getContext('2d')!.drawImage(v, 0, 0)
        canvas.toBlob((blob) => {
          if (!blob) return fail('The frame could not be saved.')
          void blob.arrayBuffer().then((b) => {
            clearTimeout(timer)
            v.removeAttribute('src')
            resolve(new Uint8Array(b))
          })
        }, 'image/png')
      } catch (err) {
        fail((err as Error).message)
      }
    })
    v.src = assetUrl(src)
  })
}

/** Natural pixel size of an image or video in the asset store. Falls back to 16:9 if it cannot be read. */
export function measureMedia(kind: 'image' | 'video', src: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const fallback = { width: 1280, height: 720 }
    const timer = setTimeout(() => resolve(fallback), 8000)
    const done = (width: number, height: number): void => {
      clearTimeout(timer)
      resolve(width > 0 && height > 0 ? { width, height } : fallback)
    }
    if (kind === 'image') {
      const img = new Image()
      img.onload = () => done(img.naturalWidth, img.naturalHeight)
      img.onerror = () => done(0, 0)
      img.src = assetUrl(src)
    } else {
      const v = document.createElement('video')
      v.preload = 'metadata'
      v.onloadedmetadata = () => done(v.videoWidth, v.videoHeight)
      v.onerror = () => done(0, 0)
      v.src = assetUrl(src)
    }
  })
}
