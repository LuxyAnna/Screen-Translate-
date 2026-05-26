import { detectSourceLanguage, normalizeLangCode } from './langUtils.js'

const CACHE_MAX = 200
const cache = new Map()

function cacheKey(text, from, to) {
  return `${from}|${to}|${text}`
}

function getCache(key) {
  const entry = cache.get(key)
  if (!entry) return null
  if (Date.now() - entry.time > 60 * 60 * 1000) {
    cache.delete(key)
    return null
  }
  return entry.value
}

function setCache(key, value) {
  if (cache.size >= CACHE_MAX) {
    cache.delete(cache.get(cache.keys().next().value))
  }
  cache.set(key, { value, time: Date.now() })
}

function resolveSource(text, source) {
  if (source && source !== 'auto') return normalizeLangCode(source)
  return detectSourceLanguage(text) ?? 'auto'
}

function toMyMemoryCode(code) {
  if (code === 'zh-TW') return 'zh-TW'
  if (code === 'zh-CN' || code === 'zh') return 'zh-CN'
  return code
}

function splitText(text, maxLen) {
  if (text.length <= maxLen) return [text]

  const chunks = []
  let rest = text

  while (rest.length > maxLen) {
    let cut = rest.lastIndexOf('\n', maxLen)
    if (cut < maxLen * 0.5) cut = rest.lastIndexOf(' ', maxLen)
    if (cut < maxLen * 0.5) cut = maxLen
    chunks.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }

  if (rest) chunks.push(rest)
  return chunks.filter(Boolean)
}

async function fetchJson(url, options = {}) {
  const res = await fetch(url, { ...options, signal: AbortSignal.timeout(15000) })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

async function translateMyMemoryChunk(text, from, to) {
  const src = toMyMemoryCode(from)
  const tgt = toMyMemoryCode(to)
  const url =
    'https://api.mymemory.translated.net/get?' +
    new URLSearchParams({ q: text, langpair: `${src}|${tgt}` })

  const data = await fetchJson(url)
  if (data.responseStatus !== 200) {
    throw new Error(data.responseDetails || 'MyMemory failed')
  }

  return data.responseData.translatedText
}

async function translateMyMemory(text, from, to) {
  const src = from === 'auto' ? (detectSourceLanguage(text) ?? 'en') : from
  const chunks = splitText(text, 400)
  const parts = []

  for (const chunk of chunks) {
    parts.push(await translateMyMemoryChunk(chunk, src, to))
    if (chunks.length > 1) await new Promise((r) => setTimeout(r, 300))
  }

  return {
    text: parts.join('\n'),
    detectedLanguage: src,
    provider: 'mymemory',
  }
}

async function translateLibreTranslate(text, from, to) {
  const apiKey = process.env.LIBRETRANSLATE_API_KEY
  const baseUrl = process.env.LIBRETRANSLATE_URL ?? 'https://libretranslate.com'
  if (!apiKey) throw new Error('No LibreTranslate API key')

  const body = {
    q: text,
    source: from === 'auto' ? 'auto' : from,
    target: to,
    format: 'text',
    api_key: apiKey,
  }

  const res = await fetch(`${baseUrl}/translate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  })

  if (!res.ok) throw new Error(`LibreTranslate HTTP ${res.status}`)
  const data = await res.json()
  if (!data.translatedText) throw new Error('LibreTranslate empty response')

  return {
    text: data.translatedText,
    detectedLanguage: data.detectedLanguage?.language ?? from,
    provider: 'libretranslate',
  }
}

async function translateGoogle(text, from, to) {
  const { translate } = await import('@vitalets/google-translate-api')
  const toNorm = normalizeLangCode(to)
  let fromNorm = from === 'auto' ? undefined : normalizeLangCode(from)

  let result = await translate(text, { to: toNorm, from: fromNorm })

  const detected = result.raw?.src
  const hasCjk = /[\u4e00-\u9fff\u3040-\u309f\u30a0-\u30ff\uac00-\ud7af]/.test(text)
  const unchanged = result.text.trim() === text.trim()

  if (!fromNorm && hasCjk && (detected === 'en' || unchanged)) {
    const guessed = detectSourceLanguage(text)
    if (guessed && guessed !== detected) {
      result = await translate(text, { to: toNorm, from: guessed })
    }
  }

  return {
    text: result.text,
    detectedLanguage: result.raw?.src ?? null,
    provider: 'google',
  }
}

function isRateLimitError(err) {
  const msg = err?.message ?? ''
  return msg.includes('Too Many Requests') || msg.includes('429')
}

export async function translateText(text, target, source = 'auto') {
  const to = normalizeLangCode(target)
  const from = resolveSource(text, source)
  const key = cacheKey(text, from, to)

  const cached = getCache(key)
  if (cached) return cached

  const providers = [() => translateMyMemory(text, from, to)]

  if (process.env.LIBRETRANSLATE_API_KEY) {
    providers.push(() => translateLibreTranslate(text, from, to))
  }

  if (process.env.ENABLE_GOOGLE_TRANSLATE === 'true') {
    providers.push(() => translateGoogle(text, from, to))
  }

  const errors = []

  for (const provider of providers) {
    try {
      const result = await provider()
      if (result.text?.trim()) {
        setCache(key, result)
        return result
      }
    } catch (err) {
      errors.push(err.message)
      if (isRateLimitError(err)) {
        console.warn('Translate rate limited, trying next provider...')
      } else {
        console.warn('Translate provider failed:', err.message)
      }
    }
  }

  throw new Error(
    errors.includes('MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS FOR TODAY.')
      ? 'Hết quota dịch miễn phí hôm nay. Thử lại ngày mai hoặc cấu hình LIBRETRANSLATE_API_KEY.'
      : 'Dịch thất bại. Thử lại sau vài phút.',
  )
}
