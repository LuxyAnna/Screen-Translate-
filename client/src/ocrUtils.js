import { isMangaOverlayLang, resolveOverlayOcrLang } from './langUtils.js'
import {
  OCR_BLOCKS_OUTPUT,
  createOcrLogger,
  getImageSize,
  preprocessImageForOcr,
} from './ocr/shared.js'
import { extractTextFromOcrData, runEnglishOverlayOcr } from './ocr/englishOcr.js'
import { runMangaOverlayOcr } from './ocr/mangaOcr.js'

export { getImageSize, preprocessImageForOcr } from './ocr/shared.js'
export { fixOcrText, extractTextFromOcrData, preprocessImageForOverlayOcr } from './ocr/englishOcr.js'
export { cleanMangaOcrText, preprocessImageForMangaOcr } from './ocr/mangaOcr.js'

/** OCR theo vùng — route manga vs English/game */
export async function recognizeTextRegions(imageDataUrl, lang, onProgress) {
  const { width, height } = await getImageSize(imageDataUrl)
  const { createWorker, PSM } = await import('tesseract.js')
  const workerLang = resolveOverlayOcrLang(lang)

  const worker = await createWorker(workerLang, 1, {
    logger: createOcrLogger(onProgress),
  })

  try {
    const regions = isMangaOverlayLang(lang)
      ? await runMangaOverlayOcr(worker, PSM, imageDataUrl, lang, width, height)
      : await runEnglishOverlayOcr(worker, PSM, imageDataUrl, lang, width)

    return { regions, width, height }
  } finally {
    await worker.terminate()
  }
}

/** OCR văn bản liền mạch (document mode) */
export async function recognizeText(imageDataUrl, lang, onProgress) {
  const { createWorker, PSM } = await import('tesseract.js')
  const workerLang = resolveOverlayOcrLang(lang)
  const processed = await preprocessImageForOcr(imageDataUrl)

  const worker = await createWorker(workerLang, 1, {
    logger: createOcrLogger(onProgress),
  })

  try {
    await worker.setParameters({
      tessedit_pageseg_mode: PSM.AUTO,
      preserve_interword_spaces: '1',
    })

    const { data } = await worker.recognize(processed, {}, OCR_BLOCKS_OUTPUT)
    return extractTextFromOcrData(data, lang)
  } finally {
    await worker.terminate()
  }
}
