/** Map mã ngôn ngữ OCR (Tesseract) → Google Translate */
export const OCR_TO_TRANSLATE = {
  eng: 'en',
  jpn: 'ja',
  kor: 'ko',
  chi_sim: 'zh-CN',
  vie: 'vi',
  'eng+jpn+kor+chi_sim': 'auto',
}

/** Đoán ngôn ngữ nguồn từ ký tự trong văn bản */
export function detectSourceLanguage(text) {
  if (/[\u3040-\u309f\u30a0-\u30ff]/.test(text)) return 'ja'
  if (/[\uac00-\ud7af]/.test(text)) return 'ko'
  if (/[\u4e00-\u9fff]/.test(text)) return 'zh-CN'
  if (/[a-zA-Z]/.test(text)) return 'en'
  return null
}

export function normalizeLangCode(code) {
  const map = {
    'zh-cn': 'zh-CN',
    'zh-tw': 'zh-TW',
    ja: 'ja',
    ko: 'ko',
    vi: 'vi',
    en: 'en',
  }
  return map[code?.toLowerCase()] ?? code
}
