'use client'

import { PHOTO_TYPES } from '@/lib/submissions/rules'

/** Long edge after shrinking: plenty for a teacher to see the evidence, small enough for 3G. */
const MAX_EDGE = 1600
const JPEG_QUALITY = 0.8

/**
 * Re-encodes a picked photo as a JPEG no larger than MAX_EDGE on its long side. Phone camera photos
 * are often 3–8 MB; this usually brings them under 500 KB, so five fit in one upload and in the
 * pupil's data allowance. The original is returned when the browser cannot decode it (the upload
 * checks then reject it if it is not a supported type) or when shrinking would not make it smaller.
 */
export async function shrinkPhoto(file: File): Promise<File> {
  let bitmap: ImageBitmap
  try {
    // Applies the camera's EXIF rotation, so portrait photos stay upright.
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    return file
  }

  try {
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height))
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) return file
    // JPEG has no transparency; white is what a transparent PNG would look like on the page.
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, width, height)
    context.drawImage(bitmap, 0, 0, width, height)

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY),
    )
    const originalAccepted = (PHOTO_TYPES as readonly string[]).includes(file.type)
    if (!blob || (originalAccepted && blob.size >= file.size)) return file
    const name = `${file.name.replace(/\.[^.]+$/, '') || 'photo'}.jpg`
    return new File([blob], name, { type: 'image/jpeg', lastModified: file.lastModified })
  } finally {
    bitmap.close()
  }
}
