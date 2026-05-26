export const OCR_SCALE = 2
export const OCR_SCALE_MANGA = 3
export const OCR_BLOCKS_OUTPUT = { blocks: true }

const IMAGE_BLOCK_TYPES = new Set([9, 10, 11])
const SKIP_BLOCK_TYPES = new Set([12, 13, 14])

export function getImageSize(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve({ width: img.width, height: img.height })
    img.onerror = reject
    img.src = dataUrl
  })
}

function enhanceGrayscalePixels(data, { invert = false, binarize = false } = {}) {
  for (let i = 0; i < data.length; i += 4) {
    let gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
    if (invert) gray = 255 - gray
    const boosted = Math.max(0, Math.min(255, (gray - 128) * 1.5 + 128))
    const value = binarize ? (boosted > 145 ? 255 : 0) : boosted
    data[i] = data[i + 1] = data[i + 2] = value
  }
}

/** Tiền xử lý cơ bản: phóng to + tăng tương phản */
export function preprocessImageForOcr(dataUrl, scale = OCR_SCALE) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = img.width * scale
      canvas.height = img.height * scale
      const ctx = canvas.getContext('2d')

      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)

      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height)
      enhanceGrayscalePixels(imageData.data)

      ctx.putImageData(imageData, 0, 0)
      resolve(canvas.toDataURL('image/png'))
    }
    img.onerror = reject
    img.src = dataUrl
  })
}

function isSkippableOcrBlock(block) {
  const raw = block.blocktype ?? block.blockType
  if (typeof raw === 'number') {
    return IMAGE_BLOCK_TYPES.has(raw) || SKIP_BLOCK_TYPES.has(raw)
  }
  const blockType = String(raw ?? '').toLowerCase()
  return blockType.includes('image') || blockType.includes('picture')
}

export function scaleBbox(bbox, factor) {
  return {
    x0: Math.round(bbox.x0 * factor),
    y0: Math.round(bbox.y0 * factor),
    x1: Math.round(bbox.x1 * factor),
    y1: Math.round(bbox.y1 * factor),
  }
}

export function collectLines(page) {
  const lines = []
  if (!page?.blocks) return lines

  for (const block of page.blocks) {
    if (isSkippableOcrBlock(block)) continue

    for (const para of block.paragraphs ?? []) {
      for (const line of para.lines ?? []) {
        if (line.text?.trim()) lines.push(line)
      }
    }
  }

  return lines
}

export function collectWords(page) {
  const words = []
  if (!page?.blocks) return words

  for (const block of page.blocks) {
    if (isSkippableOcrBlock(block)) continue

    for (const para of block.paragraphs ?? []) {
      for (const line of para.lines ?? []) {
        for (const word of line.words ?? []) {
          if (word.text?.trim()) words.push(word)
        }
      }
    }
  }

  return words
}

export function collectParagraphs(page) {
  const paragraphs = []
  if (!page?.blocks) return paragraphs

  for (const block of page.blocks) {
    if (isSkippableOcrBlock(block)) continue

    for (const para of block.paragraphs ?? []) {
      const lines = (para.lines ?? []).filter((line) => line.text?.trim())
      if (lines.length === 0) continue

      paragraphs.push({
        lines,
        bbox: para.bbox,
        confidence: para.confidence ?? Math.min(...lines.map((line) => line.confidence)),
      })
    }
  }

  return paragraphs
}

export function hasMeaningfulChars(text) {
  return /[\p{L}\p{N}]/u.test(text)
}

export function letterRatio(text) {
  const compact = text.replace(/\s/g, '')
  if (!compact) return 0
  const meaningful = compact.match(/[\p{L}\p{N}]/gu) ?? []
  return meaningful.length / compact.length
}

export function looksLikeNoise(text, confidence) {
  const trimmed = text.trim()
  if (!trimmed) return true
  if (!hasMeaningfulChars(trimmed)) return true
  if (letterRatio(trimmed) < 0.35) return true

  if (trimmed.length <= 2 && confidence < 72) {
    if (!/^[\p{L}\p{N}]{1,2}$/u.test(trimmed)) return true
  }

  if (trimmed.length <= 4 && /^[\W_]+$/u.test(trimmed.replace(/\s/g, ''))) return true
  if (/^(.)\1{2,}$/.test(trimmed.replace(/\s/g, ''))) return true

  return false
}

export function createOcrLogger(onProgress) {
  return (m) => {
    if (m.status === 'recognizing text' && onProgress) {
      onProgress(Math.round(m.progress * 100))
    }
  }
}
