const SENTENCE_SPLIT = /(?<=[.!?。！？…])\s+/
const MAX_SEGMENTS = 12

/** Tách văn bản thành các đoạn theo dòng rồi theo câu */
export function splitIntoSegments(text) {
  const segments = []

  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue

    const sentences = trimmed
      .split(SENTENCE_SPLIT)
      .map((s) => s.trim())
      .filter(Boolean)

    if (sentences.length <= 1) {
      segments.push(trimmed)
    } else {
      segments.push(...sentences)
    }
  }

  return segments.length > 0 ? segments : [text.trim()]
}

/** Gộp bớt đoạn nếu quá nhiều (tránh gọi API quá nhiều lần) */
function mergeSegments(segments, max) {
  if (segments.length <= max) return segments

  const merged = []
  const size = Math.ceil(segments.length / max)

  for (let i = 0; i < segments.length; i += size) {
    merged.push(segments.slice(i, i + size).join(' '))
  }

  return merged
}

/** Dịch từng đoạn để căn chỉnh 1-1 khi hover */
export async function translateBySegments(segments, target, source, translateFn) {
  const parts = mergeSegments(segments, MAX_SEGMENTS)

  if (parts.length === 1) {
    const result = await translateFn(parts[0], target, source)
    return {
      pairs: [{ original: parts[0], translated: result.translated }],
      detectedLanguage: result.detectedLanguage ?? null,
    }
  }

  const results = await Promise.all(
    parts.map((seg) => translateFn(seg, target, source)),
  )

  return {
    pairs: parts.map((original, i) => ({
      original,
      translated: results[i].translated,
    })),
    detectedLanguage: results[0]?.detectedLanguage ?? null,
  }
}
