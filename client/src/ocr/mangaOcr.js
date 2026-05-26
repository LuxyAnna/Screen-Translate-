import {
  OCR_BLOCKS_OUTPUT,
  OCR_SCALE_MANGA,
  collectLines,
  collectParagraphs,
  hasMeaningfulChars,
  looksLikeNoise,
  preprocessImageForOcr,
  scaleBbox,
} from './shared.js'
import {
  clusterMangaLinesIntoBubbles,
  dedupeMangaRegions,
  mergeNearbyMangaRegions,
} from './overlayManga.js'

function cjkRatio(text) {
  const compact = text.replace(/\s/g, '')
  if (!compact) return 0
  const cjk = compact.match(/[\u3040-\u30ff\u4e00-\u9fff\u3400-\u4dbf]/gu) ?? []
  return cjk.length / compact.length
}

function countCjkChars(text) {
  return (text.match(/[\u3040-\u30ff\u4e00-\u9fff\u3400-\u4dbf]/gu) ?? []).length
}

function getAdaptiveMangaScale(width, height) {
  const minDim = Math.min(width, height)
  if (minDim < 280) return 6
  if (minDim < 420) return 5
  if (minDim < 650) return 4
  return OCR_SCALE_MANGA
}

function enhanceMangaPixels(data) {
  for (let i = 0; i < data.length; i += 4) {
    const gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
    const boosted = Math.max(0, Math.min(255, (gray - 128) * 1.65 + 128))
    const value = boosted > 172 ? 255 : 0
    data[i] = data[i + 1] = data[i + 2] = value
  }
}

/** Tiền xử lý manga: phóng to + nhị phân hóa chữ đen/nền trắng */
export function preprocessImageForMangaOcr(dataUrl, scale) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = img.width * scale
      canvas.height = img.height * scale
      const ctx = canvas.getContext('2d')

      ctx.imageSmoothingEnabled = false
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)

      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height)
      enhanceMangaPixels(imageData.data)

      ctx.putImageData(imageData, 0, 0)
      resolve(canvas.toDataURL('image/png'))
    }
    img.onerror = reject
    img.src = dataUrl
  })
}

export function cleanMangaOcrText(text) {
  return text
    .replace(/\s+[\d０-９]{1,2}\s*$/u, '')
    .replace(/^[\s"'「『(\[]+|[\s"'」』)\]]+$/gu, '')
    .replace(/\s{2,}/g, '')
    .trim()
}

function isMostlyLatinGarbage(text) {
  const compact = text.replace(/\s/g, '')
  if (!compact) return true
  const latin = compact.match(/[A-Za-z]/g) ?? []
  const cjk = countCjkChars(compact)
  return latin.length >= 3 && cjk === 0
}

function joinMangaParagraphText(lines, lang) {
  const parts = lines.map((line) => line.text.trim()).filter(Boolean)
  const joined = lang === 'jpn' || lang === 'jpn_vert' ? parts.join('') : parts.join(' ')
  return cleanMangaOcrText(joined)
}

function isLikelyMangaParagraph(region, strict = true) {
  const text = region.text.replace(/\s/g, '')
  if (text.length < 2) return false
  if (region.confidence < (strict ? 30 : 22)) return false
  if (!hasMeaningfulChars(text)) return false
  if (isMostlyLatinGarbage(region.text)) return false
  if (/^[\]()[\]|\-–—…\\.·]+$/.test(text)) return false
  if (countCjkChars(text) < (strict ? 2 : 1)) return false
  if (cjkRatio(region.text) < (strict ? 0.35 : 0.2)) return false

  const width = region.bbox.x1 - region.bbox.x0
  const height = region.bbox.y1 - region.bbox.y0
  if (width < 4 && height < 8) return false

  return true
}

function isLikelyMangaLine(line, strict = true) {
  const text = line.text?.trim() ?? ''
  if (text.length < 2) return false
  if (line.confidence < (strict ? 38 : 26)) return false
  if (countCjkChars(text) < (strict ? 2 : 1)) return false
  if (cjkRatio(text) < (strict ? 0.35 : 0.2)) return false
  if (isMostlyLatinGarbage(text)) return false
  return !looksLikeNoise(text, line.confidence)
}

function mapMangaLine(line, lang, scaleFactor) {
  let text = line.text.trim()
  if (lang === 'jpn' || lang === 'jpn_vert') text = cleanMangaOcrText(text)
  return {
    text,
    bbox: scaleBbox(line.bbox, 1 / scaleFactor),
    confidence: line.confidence,
  }
}

function mapMangaParagraph(para, lang, scaleFactor) {
  return {
    text: joinMangaParagraphText(para.lines, lang),
    bbox: scaleBbox(para.bbox, 1 / scaleFactor),
    confidence: para.confidence,
  }
}

function buildMangaRegionsFromPage(autoData, sparseData, lang, scaleFactor, { strict = true } = {}) {
  const filterPara = (region) => isLikelyMangaParagraph(region, strict)
  const filterLine = (line) => isLikelyMangaLine(line, strict)

  const paragraphRegions = collectParagraphs(autoData)
    .map((para) => mapMangaParagraph(para, lang, scaleFactor))
    .filter((region) => region.text.replace(/\s/g, '').length >= 2)
    .filter(filterPara)

  const autoLineRegions = clusterMangaLinesIntoBubbles(
    collectLines(autoData)
      .filter(filterLine)
      .map((line) => mapMangaLine(line, lang, scaleFactor)),
    1,
  )

  const sparseLineRegions =
    paragraphRegions.length >= 2
      ? []
      : clusterMangaLinesIntoBubbles(
          collectLines(sparseData)
            .filter(filterLine)
            .filter((line) => line.confidence >= (strict ? 48 : 32))
            .map((line) => mapMangaLine(line, lang, scaleFactor)),
          1,
        )

  const combined = dedupeMangaRegions([
    ...paragraphRegions,
    ...autoLineRegions,
    ...sparseLineRegions,
  ])

  return mergeNearbyMangaRegions(combined)
}

/** OCR overlay cho manga / truyện Nhật */
export async function runMangaOverlayOcr(worker, PSM, imageDataUrl, lang, width, height) {
  const mangaScale = getAdaptiveMangaScale(width, height)
  const attempts = [
    () => preprocessImageForMangaOcr(imageDataUrl, mangaScale),
    () => preprocessImageForOcr(imageDataUrl, mangaScale),
  ]

  for (let i = 0; i < attempts.length; i++) {
    const strict = i === 0
    const processed = await attempts[i]()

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

    const regions = buildMangaRegionsFromPage(autoData, sparseData, lang, mangaScale, { strict })
    if (regions.length > 0) return regions
  }

  return []
}
