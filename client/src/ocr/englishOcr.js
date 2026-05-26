import {
  OCR_BLOCKS_OUTPUT,
  OCR_SCALE,
  collectLines,
  collectWords,
  hasMeaningfulChars,
  letterRatio,
  looksLikeNoise,
  preprocessImageForOcr,
} from './shared.js'

const MIN_LINE_CONFIDENCE = 55
const MIN_OVERLAY_LINE_CONFIDENCE = 40
const MIN_WORD_CONFIDENCE = 48
const MIN_OVERLAY_WORD_CONFIDENCE = 28

function enhanceGrayscalePixels(data, { invert = false, binarize = false } = {}) {
  for (let i = 0; i < data.length; i += 4) {
    let gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
    if (invert) gray = 255 - gray
    const boosted = Math.max(0, Math.min(255, (gray - 128) * 1.5 + 128))
    const value = binarize ? (boosted > 145 ? 255 : 0) : boosted
    data[i] = data[i + 1] = data[i + 2] = value
  }
}

/** Overlay/game UI: đảo màu giúp Tesseract đọc chữ sáng trên nền tối */
export function preprocessImageForOverlayOcr(dataUrl, scale = OCR_SCALE) {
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
      enhanceGrayscalePixels(imageData.data, { invert: true, binarize: true })

      ctx.putImageData(imageData, 0, 0)
      resolve(canvas.toDataURL('image/png'))
    }
    img.onerror = reject
    img.src = dataUrl
  })
}

/** Sửa lỗi OCR phổ biến: I/|/1 và dấu nháy trong từ viết tắt */
export function fixOcrText(text) {
  let result = text

  result = result.replace(/\|(?=')/g, 'I')
  result = result.replace(/\|(?=[a-z])/gi, 'I')
  result = result.replace(/\b1(?=')/g, 'I')
  result = result.replace(/\b1(?=[a-z])/gi, 'I')
  result = result.replace(/(?<=\s)\|(?=\s)/g, 'I')

  const contractions = [
    [/\bIll\b/g, "I'll"],
    [/\bItll\b/g, "It'll"],
    [/\bIm\b/g, "I'm"],
    [/\bIve\b/g, "I've"],
    [/\bId\b/g, "I'd"],
    [/\bYoull\b/g, "You'll"],
    [/\bYoure\b/g, "You're"],
    [/\bYouve\b/g, "You've"],
    [/\bYoud\b/g, "You'd"],
    [/\bTheyll\b/g, "They'll"],
    [/\bTheyre\b/g, "They're"],
    [/\bTheyve\b/g, "They've"],
    [/\bTheyd\b/g, "They'd"],
    [/\bHes\b/g, "He's"],
    [/\bShes\b/g, "She's"],
    [/\bCant\b/g, "Can't"],
    [/\bDont\b/g, "Don't"],
    [/\bWont\b/g, "Won't"],
    [/\bIsnt\b/g, "Isn't"],
    [/\bArent\b/g, "Aren't"],
    [/\bWasnt\b/g, "Wasn't"],
    [/\bWerent\b/g, "Weren't"],
    [/\bDidnt\b/g, "Didn't"],
    [/\bDoesnt\b/g, "Doesn't"],
    [/\bHasnt\b/g, "Hasn't"],
    [/\bHavent\b/g, "Haven't"],
    [/\bHadnt\b/g, "Hadn't"],
    [/\bWouldnt\b/g, "Wouldn't"],
    [/\bCouldnt\b/g, "Couldn't"],
    [/\bShouldnt\b/g, "Shouldn't"],
    [/\bThats\b/g, "That's"],
    [/\bWhats\b/g, "What's"],
    [/\bWheres\b/g, "Where's"],
    [/\bTheres\b/g, "There's"],
    [/\bHeres\b/g, "Here's"],
  ]

  for (const [pattern, replacement] of contractions) {
    result = result.replace(pattern, replacement)
  }

  return result
}

function isLikelyTextLine(line) {
  const text = line.text?.trim() ?? ''
  if (!text) return false
  if (line.confidence < MIN_LINE_CONFIDENCE) return false
  return !looksLikeNoise(text, line.confidence)
}

function isLikelyOverlayLine(line) {
  const text = line.text?.trim() ?? ''
  if (!text) return false
  if (line.confidence < MIN_OVERLAY_LINE_CONFIDENCE) return false
  return !looksLikeNoise(text, line.confidence)
}

function groupLinesIntoRows(lines, rowThreshold = 22) {
  const rows = []

  for (const line of lines) {
    const cy = (line.bbox.y0 + line.bbox.y1) / 2
    let row = rows.find((entry) => Math.abs(entry.cy - cy) < rowThreshold)
    if (!row) {
      row = { cy, lines: [] }
      rows.push(row)
    }
    row.lines.push(line)
  }

  return rows
}

function isGridLikeLayout(lines, imageWidth, scaleFactor = OCR_SCALE) {
  if (lines.length < 2) return false

  const scaledWidth = imageWidth * scaleFactor
  const rowThreshold = 22
  const minColumnGap = Math.max(48, 26 * scaleFactor)
  const rows = []

  for (const line of lines) {
    const cy = (line.bbox.y0 + line.bbox.y1) / 2
    let row = rows.find((entry) => Math.abs(entry.cy - cy) < rowThreshold)
    if (!row) {
      row = { cy, lines: [] }
      rows.push(row)
    }
    row.lines.push(line)
  }

  for (const row of rows) {
    if (row.lines.length < 2) continue
    const sorted = [...row.lines].sort((a, b) => a.bbox.x0 - b.bbox.x0)
    for (let i = 1; i < sorted.length; i++) {
      const gap = sorted[i].bbox.x0 - sorted[i - 1].bbox.x1
      if (gap > minColumnGap) return true
    }
  }

  const widths = lines.map((line) => line.bbox.x1 - line.bbox.x0)
  const avgWidth = widths.reduce((sum, value) => sum + value, 0) / widths.length
  if (lines.length >= 4 && rows.length >= 2 && avgWidth < scaledWidth * 0.36) return true

  return false
}

function isInventoryGridLayout(lines, imageWidth, scaleFactor = OCR_SCALE) {
  if (!isGridLikeLayout(lines, imageWidth, scaleFactor)) return false

  const rows = groupLinesIntoRows(lines)
  const scaledWidth = imageWidth * scaleFactor
  const widths = lines.map((line) => line.bbox.x1 - line.bbox.x0)
  const avgWidth = widths.reduce((sum, value) => sum + value, 0) / widths.length
  const denseRows = rows.filter((row) => row.lines.length >= 3).length

  if (denseRows >= 2 && avgWidth < scaledWidth * 0.28) return true
  return rows.length >= 2 && avgWidth < scaledWidth * 0.3 && rows.every((row) => row.lines.length >= 2)
}

function isPanelLikeLayout(lines, imageWidth, scaleFactor = OCR_SCALE) {
  if (lines.length < 3) return false
  if (isInventoryGridLayout(lines, imageWidth, scaleFactor)) return false

  const rows = groupLinesIntoRows(lines)
  const heights = lines.map((line) => line.bbox.y1 - line.bbox.y0)
  const maxH = Math.max(...heights)
  const minColumnGap = Math.max(36, 20 * scaleFactor)

  const hasMultiColumnRows = rows.some((row) => {
    const sorted = [...row.lines].sort((a, b) => a.bbox.x0 - b.bbox.x0)
    for (let i = 1; i < sorted.length; i++) {
      const gap = sorted[i].bbox.x0 - sorted[i - 1].bbox.x1
      if (gap > minColumnGap) return true
    }
    return false
  })

  if (hasMultiColumnRows && rows.length >= 2) return true
  if (maxH > 34 && lines.length >= 4) return true

  return false
}

function countOverlappingLinePairs(lines) {
  let count = 0
  const sorted = [...lines].sort((a, b) => a.bbox.y0 - b.bbox.y0)

  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      const overlap =
        Math.min(sorted[i].bbox.x1, sorted[j].bbox.x1) - Math.max(sorted[i].bbox.x0, sorted[j].bbox.x0)
      const minW = Math.min(
        sorted[i].bbox.x1 - sorted[i].bbox.x0,
        sorted[j].bbox.x1 - sorted[j].bbox.x0,
      )
      if (minW > 0 && overlap / minW > 0.35) count++
    }
  }

  return count
}

function isParagraphLikeLayout(lines, imageWidth, scaleFactor = OCR_SCALE) {
  if (lines.length < 2) return false
  if (isGridLikeLayout(lines, imageWidth, scaleFactor)) return false
  if (isPanelLikeLayout(lines, imageWidth, scaleFactor)) return false

  const scaledWidth = imageWidth * scaleFactor
  const widths = lines.map((line) => line.bbox.x1 - line.bbox.x0)
  const maxWidth = Math.max(...widths)

  if (maxWidth > scaledWidth * 0.45) return true

  const overlapPairs = countOverlappingLinePairs(lines)
  return overlapPairs >= 2 && lines.length >= 3
}

function filterLineWords(line) {
  const words = (line.words ?? []).filter((word) => {
    const text = word.text?.trim() ?? ''
    if (!text) return false
    if (word.confidence < MIN_WORD_CONFIDENCE) return false
    return !looksLikeNoise(text, word.confidence)
  })

  if (words.length === 0) return ''
  return words.map((w) => w.text).join(' ').trim()
}

/** Lọc dòng/cụm OCR không phải văn bản (icon, nhiễu, confidence thấp) */
export function extractTextFromOcrData(data, lang) {
  const lines = collectLines(data)

  const kept = lines
    .filter(isLikelyTextLine)
    .map((line) => filterLineWords(line) || line.text.trim())
    .filter(Boolean)

  let text = kept.join('\n').trim()

  if (!text && data.text?.trim()) {
    text = data.text
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !looksLikeNoise(l, MIN_LINE_CONFIDENCE))
      .join('\n')
      .trim()
  }

  if (lang === 'eng') {
    text = fixOcrText(text)
  }

  return text
}

function overlayWordMinConfidence(text, confidence) {
  if (confidence >= MIN_OVERLAY_WORD_CONFIDENCE) return true
  if (confidence >= 18 && /[\p{L}]{4,}/u.test(text)) return true
  return false
}

function dedupeOverlayWords(words) {
  const kept = []

  for (const word of words) {
    const cx = (word.bbox.x0 + word.bbox.x1) / 2
    const cy = (word.bbox.y0 + word.bbox.y1) / 2
    const dupIndex = kept.findIndex((existing) => {
      const ex = (existing.bbox.x0 + existing.bbox.x1) / 2
      const ey = (existing.bbox.y0 + existing.bbox.y1) / 2
      const close = Math.abs(cx - ex) < 28 && Math.abs(cy - ey) < 18
      if (!close) return false
      const a = existing.text.toLowerCase()
      const b = word.text.toLowerCase()
      return a === b || a.includes(b) || b.includes(a)
    })

    if (dupIndex >= 0) {
      if (word.confidence > kept[dupIndex].confidence) kept[dupIndex] = word
    } else {
      kept.push(word)
    }
  }

  return kept
}

function isLikelyOverlayWord(word) {
  const text = word.text?.trim() ?? ''
  if (!text) return false
  if (!overlayWordMinConfidence(text, word.confidence)) return false
  if (/^[\*#§=.+\-|_\\/@]{1,}$/.test(text)) return false
  if (/^\d{1,2}$/.test(text)) return false
  if (text.length === 1 && word.confidence < 80) return false
  if (/^[a-z]{1,2}$/i.test(text) && word.confidence < 50) return false
  return hasMeaningfulChars(text) && !looksLikeNoise(text, word.confidence)
}

function collectOverlayWords(data, lang) {
  return dedupeOverlayWords(
    collectWords(data)
      .filter(isLikelyOverlayWord)
      .map((word) => {
        let text = word.text.trim()
        if (lang === 'eng') text = fixOcrText(text)
        return { text, bbox: word.bbox, confidence: word.confidence }
      }),
  )
}

function isLikelyParagraphRegion(region) {
  const text = region.text.trim()
  const compact = text.replace(/\s/g, '')
  if (compact.length < 3) return false
  if (looksLikeNoise(text, region.confidence)) return false
  if (letterRatio(text) < 0.32) return false
  if (region.confidence < 24) return false

  const width = region.bbox.x1 - region.bbox.x0
  const height = region.bbox.y1 - region.bbox.y0
  if (width < 10 && height < 8) return false

  return true
}

function isLikelyOverlayRegion(region) {
  const text = region.text.trim()
  const compact = text.replace(/\s/g, '')
  if (compact.length < 2) return false

  const width = region.bbox.x1 - region.bbox.x0
  const height = region.bbox.y1 - region.bbox.y0
  if (width < 20 || height < 8) return false
  if (looksLikeNoise(text, region.confidence)) return false
  if (letterRatio(text) < 0.45) return false

  const wordCount = text.split(/\s+/).filter(Boolean).length
  if (region.confidence < 32) return false
  if (wordCount === 1 && region.confidence < 55) return false
  if (wordCount === 1 && compact.length <= 3 && region.confidence < 65) return false

  return true
}

function scoreOverlayRegions(regions) {
  if (regions.length === 0) return 0
  const textLength = regions.reduce((sum, region) => sum + region.text.replace(/\s/g, '').length, 0)
  const avgLen = textLength / regions.length
  if (regions.length >= 4 && avgLen < 80) return regions.length * 2000 + textLength
  if (regions.length >= 3 && avgLen < 140) return regions.length * 1500 + textLength
  return regions.length * 800 + textLength
}

function isNearExistingWord(words, word) {
  const cx = (word.bbox.x0 + word.bbox.x1) / 2
  const cy = (word.bbox.y0 + word.bbox.y1) / 2
  return words.some((existing) => {
    const ex = (existing.bbox.x0 + existing.bbox.x1) / 2
    const ey = (existing.bbox.y0 + existing.bbox.y1) / 2
    return Math.abs(cx - ex) < 30 && Math.abs(cy - ey) < 20
  })
}

function mapOverlayWord(word, lang) {
  let text = word.text.trim()
  if (lang === 'eng') text = fixOcrText(text)
  return { text, bbox: word.bbox, confidence: word.confidence }
}

function mergeOverlayWordPasses(autoData, sparseData, lang) {
  const words = collectOverlayWords(autoData, lang)

  for (const word of collectWords(sparseData)) {
    if (!isLikelyOverlayWord(word)) continue

    const mapped = mapOverlayWord(word, lang)
    const near = isNearExistingWord(words, word)

    if (near) {
      const dupIndex = words.findIndex((existing) => {
        const ex = (existing.bbox.x0 + existing.bbox.x1) / 2
        const ey = (existing.bbox.y0 + existing.bbox.y1) / 2
        const cx = (word.bbox.x0 + word.bbox.x1) / 2
        const cy = (word.bbox.y0 + word.bbox.y1) / 2
        return Math.abs(cx - ex) < 30 && Math.abs(cy - ey) < 20
      })
      if (dupIndex >= 0 && mapped.confidence > words[dupIndex].confidence) {
        words[dupIndex] = mapped
      }
      continue
    }

    if (mapped.confidence >= 48 || mapped.text.length >= 5) {
      words.push(mapped)
    }
  }

  return dedupeOverlayWords(words)
}

function mapOverlayLine(line, lang) {
  let text = line.text.trim()
  if (lang === 'eng') text = fixOcrText(text)
  return { text, bbox: line.bbox, confidence: line.confidence }
}

async function buildRegionsFromPage(data, lang, wordItems = null, imageWidth = 0) {
  const {
    clusterLinesIntoRegions,
    clusterLinesIntoParagraphs,
    clusterLinesIntoPanelBlocks,
    clusterWordsIntoRegions,
  } = await import('../overlayUtils.js')

  const lineItems = collectLines(data)
    .filter(isLikelyOverlayLine)
    .map((line) => mapOverlayLine(line, lang))
    .filter((line) => line.text)

  const resolvedWordItems = wordItems ?? collectOverlayWords(data, lang)
  const inventoryGrid = imageWidth > 0 && isInventoryGridLayout(lineItems, imageWidth)
  const panelLike = imageWidth > 0 && isPanelLikeLayout(lineItems, imageWidth)
  const paragraphLike = imageWidth > 0 && isParagraphLikeLayout(lineItems, imageWidth)

  const wordRegions = clusterWordsIntoRegions(resolvedWordItems, OCR_SCALE)
    .filter((region) => region.text.replace(/\s/g, '').length >= 2)
    .filter(isLikelyOverlayRegion)

  if (panelLike) {
    const panelRegions = clusterLinesIntoPanelBlocks(lineItems, OCR_SCALE)
      .filter((region) => region.text.replace(/\s/g, '').length >= 2)
      .filter(isLikelyParagraphRegion)

    if (panelRegions.length >= 2) return panelRegions
  }

  if (inventoryGrid && wordRegions.length >= 2) return wordRegions

  if (paragraphLike && lineItems.length >= 2) {
    const paragraphRegions = clusterLinesIntoParagraphs(lineItems, OCR_SCALE)
      .filter((region) => region.text.replace(/\s/g, '').length >= 3)
      .filter(isLikelyParagraphRegion)

    if (paragraphRegions.length > 0) return paragraphRegions
  }

  const lineRegions = clusterLinesIntoRegions(lineItems, OCR_SCALE)
    .filter((region) => region.text.replace(/\s/g, '').length >= 2)
    .filter(isLikelyParagraphRegion)

  if (wordRegions.length > 0) return wordRegions
  return lineRegions.length > 0 ? lineRegions : wordRegions
}

/** OCR overlay cho game UI / tiếng Anh */
export async function runEnglishOverlayOcr(worker, PSM, imageDataUrl, lang, width) {
  const attempts = [
    () => preprocessImageForOcr(imageDataUrl, OCR_SCALE),
    () => preprocessImageForOverlayOcr(imageDataUrl, OCR_SCALE),
  ]

  let bestRegions = []

  for (const preprocess of attempts) {
    const processed = await preprocess()

    await worker.setParameters({
      tessedit_pageseg_mode: PSM.AUTO,
      preserve_interword_spaces: '1',
    })
    const { data: autoData } = await worker.recognize(processed, {}, OCR_BLOCKS_OUTPUT)

    await worker.setParameters({
      tessedit_pageseg_mode: PSM.SPARSE_TEXT,
      preserve_interword_spaces: '1',
    })
    const { data: sparseData } = await worker.recognize(processed, {}, OCR_BLOCKS_OUTPUT)

    const mergedWords = mergeOverlayWordPasses(autoData, sparseData, lang)
    const regions = await buildRegionsFromPage(autoData, lang, mergedWords, width)

    if (scoreOverlayRegions(regions) > scoreOverlayRegions(bestRegions)) {
      bestRegions = regions
    }
  }

  return bestRegions
}
