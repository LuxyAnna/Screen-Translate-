/** Map mã ngôn ngữ OCR (Tesseract) → Google Translate */
export const OCR_TO_TRANSLATE = {
  eng: 'en',
  jpn: 'ja',
  jpn_vert: 'ja',
  kor: 'ko',
  chi_sim: 'zh-CN',
  vie: 'vi',
  'eng+jpn+kor+chi_sim': 'auto',
}

/** Chuyển sang gói OCR dọc cho manga/truyện Nhật */
export const VERTICAL_OCR_LANG_MAP = {
  jpn: 'jpn_vert',
}

export function resolveOverlayOcrLang(lang) {
  return VERTICAL_OCR_LANG_MAP[lang] ?? lang
}

export function isMangaOverlayLang(lang) {
  return lang === 'jpn' || lang === 'jpn_vert'
}
