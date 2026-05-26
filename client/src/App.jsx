import { useState } from 'react'
import { recognizeText, recognizeTextRegions } from './ocrUtils'
import { renderTranslatedOverlay } from './overlayUtils'
import { OCR_TO_TRANSLATE, isMangaOverlayLang } from './langUtils'
import { splitIntoSegments, translateBySegments } from './segments'
import './App.css'

const LANGUAGES = [
  { code: 'vi', label: 'Tiếng Việt' },
  { code: 'en', label: 'English' },
  { code: 'ja', label: '日本語' },
  { code: 'ko', label: '한국어' },
  { code: 'zh-CN', label: '中文' },
]

const OCR_LANGUAGES = [
  { code: 'eng', label: 'English ' },
  { code: 'jpn', label: '日本語' },
  { code: 'eng+jpn+kor+chi_sim', label: 'Đa ngôn ngữ' },
  { code: 'kor', label: '한국어' },
  { code: 'chi_sim', label: '中文 (giản thể)' },
  { code: 'vie', label: 'Tiếng Việt' },
]

const TRANSLATE_MODES = [
  { id: 'document', label: 'Văn bản liền mạch' },
  { id: 'overlay', label: 'Truyện / Game (dán lên ảnh)' },
]

const isElectron = typeof window.electronAPI !== 'undefined'

async function translateText(text, target, source) {
  let res
  try {
    res = await fetch('/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, target, source }),
    })
  } catch {
    throw new Error(
      'Không kết nối được API dịch (port 3001). Chạy lại: npm run start trong thư mục client.',
    )
  }

  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'Dịch thất bại')
  return data
}

async function translateRegionsSequential(regions, target, source) {
  const results = []
  for (const region of regions) {
    results.push(await translateText(region.text, target, source))
    if (regions.length > 1) {
      await new Promise((resolve) => setTimeout(resolve, 350))
    }
  }
  return results
}

function App() {
  const [image, setImage] = useState(null)
  const [overlayImage, setOverlayImage] = useState(null)
  const [imageSize, setImageSize] = useState(null)
  const [segmentPairs, setSegmentPairs] = useState([])
  const [detectedLang, setDetectedLang] = useState('')
  const [targetLang, setTargetLang] = useState('vi')
  const [ocrLang, setOcrLang] = useState('eng')
  const [translateMode, setTranslateMode] = useState('document')
  const [status, setStatus] = useState('idle')
  const [error, setError] = useState('')
  const [highlightedIndex, setHighlightedIndex] = useState(null)
  const [imagePreviewOpen, setImagePreviewOpen] = useState(false)
  const [showOverlay, setShowOverlay] = useState(true)

  async function runDocumentTranslation(text) {
    const sourceLang = OCR_TO_TRANSLATE[ocrLang] ?? 'auto'
    const segments = splitIntoSegments(text)
    const { pairs, detectedLanguage } = await translateBySegments(
      segments,
      targetLang,
      sourceLang,
      translateText,
    )
    setSegmentPairs(pairs)
    setDetectedLang(detectedLanguage ?? '')
    setOverlayImage(null)
    setImageSize(null)
  }

  async function runOverlayTranslation(capturedImage) {
    const sourceLang = isMangaOverlayLang(ocrLang) ? 'ja' : (OCR_TO_TRANSLATE[ocrLang] ?? 'auto')
    const { regions, width, height } = await recognizeTextRegions(
      capturedImage,
      ocrLang,
      (pct) => setStatus(`ocr:${pct}`),
    )

    if (regions.length === 0) {
      throw new Error('Không tìm thấy vùng chữ trong ảnh.')
    }

    setStatus('translating')
    const translations = await translateRegionsSequential(regions, targetLang, sourceLang)

    const withTranslation = regions.map((r, i) => ({
      ...r,
      translated: translations[i].translated,
    }))

    setSegmentPairs(
      withTranslation.map((r) => ({
        original: r.text,
        translated: r.translated,
        bbox: r.bbox,
        id: r.id,
      })),
    )
    setDetectedLang(translations[0]?.detectedLanguage ?? '')
    setImageSize({ width, height })
    setOverlayImage(await renderTranslatedOverlay(capturedImage, withTranslation))
    setShowOverlay(true)
  }

  async function handleCapture() {
    if (!isElectron) {
      setError('Chức năng chụp màn hình chỉ hoạt động trong Electron. Chạy: npm run start')
      return
    }

    setError('')
    setStatus('capturing')
    setImage(null)
    setOverlayImage(null)
    setImageSize(null)
    setSegmentPairs([])
    setDetectedLang('')
    setHighlightedIndex(null)
    setImagePreviewOpen(false)

    const result = await window.electronAPI.startCapture()

    if (!result.success) {
      setStatus('idle')
      if (result.error !== 'cancelled') setError(result.error)
      return
    }

    setImage(result.image)
    setStatus('ocr')

    try {
      if (translateMode === 'overlay') {
        await runOverlayTranslation(result.image)
      } else {
        const text = await recognizeText(result.image, ocrLang, (pct) => {
          setStatus(`ocr:${pct}`)
        })

        if (!text) {
          setStatus('idle')
          setError('Không tìm thấy chữ trong vùng đã chọn.')
          return
        }

        setStatus('translating')
        await runDocumentTranslation(text)
      }
      setStatus('done')
    } catch (err) {
      setStatus('idle')
      setError(err.message)
    }
  }

  async function handleRetranslate() {
    if (!image || segmentPairs.length === 0) return
    setError('')
    setStatus('translating')
    setHighlightedIndex(null)
    try {
      if (translateMode === 'overlay') {
        await runOverlayTranslation(image)
      } else {
        const fullText = segmentPairs.map((p) => p.original).join('\n')
        await runDocumentTranslation(fullText)
      }
      setStatus('done')
    } catch (err) {
      setError(err.message)
      setStatus('done')
    }
  }

  const statusLabel = {
    idle: '',
    capturing: 'Đang chụp màn hình...',
    ocr: 'Đang nhận dạng chữ (OCR)...',
    translating: 'Đang dịch...',
    done: '',
  }

  const ocrProgress = status.startsWith('ocr:') ? status.slice(4) : null
  const busy = ['capturing', 'ocr', 'translating'].includes(status) || ocrProgress
  const targetLabel = LANGUAGES.find((l) => l.code === targetLang)?.label ?? targetLang
  const hasResult = segmentPairs.length > 0 || image
  const isOverlayMode = translateMode === 'overlay'
  const displayImage = isOverlayMode && showOverlay && overlayImage ? overlayImage : image

  return (
    <main className="app">
      <header className="header">
        <h1>Screen Translate</h1>
      </header>

      <div className="toolbar">
        <label className="lang-select">
          Chế độ
          <select
            value={translateMode}
            onChange={(e) => setTranslateMode(e.target.value)}
            disabled={busy}
          >
            {TRANSLATE_MODES.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </label>

        <label className="lang-select">
          Ngôn ngữ OCR
          <select
            value={ocrLang}
            onChange={(e) => setOcrLang(e.target.value)}
            disabled={busy}
          >
            {OCR_LANGUAGES.map((lang) => (
              <option key={lang.code} value={lang.code}>
                {lang.label}
              </option>
            ))}
          </select>
        </label>

        <label className="lang-select">
          Dịch sang
          <select
            value={targetLang}
            onChange={(e) => setTargetLang(e.target.value)}
            disabled={busy}
          >
            {LANGUAGES.map((lang) => (
              <option key={lang.code} value={lang.code}>
                {lang.label}
              </option>
            ))}
          </select>
        </label>

        <button className="capture-btn" onClick={handleCapture} disabled={busy}>
          {busy ? 'Đang xử lý...' : 'Chụp ảnh màn hình'}
        </button>
      </div>

      {!isElectron && (
        <p className="warning">
          Đang chạy trên trình duyệt. Dùng <code>npm run start</code> trong thư mục client để bật Electron.
        </p>
      )}

      {(statusLabel[status] || ocrProgress) && (
        <p className="status">
          {ocrProgress ? `Đang nhận dạng chữ... ${ocrProgress}%` : statusLabel[status]}
        </p>
      )}

      {error && <p className="error">{error}</p>}

      {!hasResult && !busy && (
        <div className="empty-state">
          <div className="empty-state-icon">⬚</div>
          <p>Chưa có nội dung</p>
          <span>Bấm "Chụp vùng màn hình" và kéo chọn vùng cần dịch</span>
        </div>
      )}

      {hasResult && isOverlayMode && displayImage && (
        <section className="overlay-section">
          <div className="overlay-toolbar">
            <span className="panel-label">Ảnh {showOverlay ? 'đã dịch' : 'gốc'}</span>
            <span className="panel-header-spacer" />
            {overlayImage && (
              <button
                type="button"
                className="toggle-btn"
                onClick={() => setShowOverlay((v) => !v)}
              >
                {showOverlay ? 'Xem ảnh gốc' : 'Xem ảnh dịch'}
              </button>
            )}
            {segmentPairs.length > 0 && (
              <button
                className="retranslate-btn"
                onClick={handleRetranslate}
                disabled={busy}
              >
                Dịch lại
              </button>
            )}
          </div>

          <div
            className="overlay-viewport"
            onMouseLeave={() => setHighlightedIndex(null)}
          >
            <div className="overlay-stage">
              <img
                src={displayImage}
                alt="Capture"
                className="overlay-main-img"
                onLoad={(e) => {
                  const { naturalWidth, naturalHeight } = e.currentTarget
                  if (naturalWidth > 0 && naturalHeight > 0) {
                    setImageSize({ width: naturalWidth, height: naturalHeight })
                  }
                }}
              />
              {imageSize &&
                segmentPairs.map((pair, i) =>
                  pair.bbox ? (
                    <div
                      key={i}
                      className={`region-hotspot ${highlightedIndex === i ? 'region-hotspot-active' : ''}`}
                      style={{
                        left: `${(pair.bbox.x0 / imageSize.width) * 100}%`,
                        top: `${(pair.bbox.y0 / imageSize.height) * 100}%`,
                        width: `${((pair.bbox.x1 - pair.bbox.x0) / imageSize.width) * 100}%`,
                        height: `${((pair.bbox.y1 - pair.bbox.y0) / imageSize.height) * 100}%`,
                      }}
                      onMouseEnter={() => setHighlightedIndex(i)}
                    />
                  ) : null,
                )}
            </div>
          </div>

          {segmentPairs.length > 0 && (
            <div className="region-list">
              {segmentPairs.map((pair, i) => (
                <div
                  key={i}
                  className={`region-item ${highlightedIndex === i ? 'region-item-active' : ''}`}
                  onMouseEnter={() => setHighlightedIndex(i)}
                >
                  <span className="region-num">#{i + 1}</span>
                  <div className="region-texts">
                    <p className="region-original">{pair.original}</p>
                    <p className="region-translated">{pair.translated}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {hasResult && !isOverlayMode && (
        <>
          <section
            className="compare-section"
            onMouseLeave={() => setHighlightedIndex(null)}
          >
            <div className="compare-grid">
              <div className="compare-panel original">
                <div className="panel-header">
                  <span className="panel-label">Văn bản gốc</span>
                  {detectedLang && <span className="tag">{detectedLang}</span>}
                </div>
                <div className="panel-body">
                  {segmentPairs.length > 0 ? (
                    <div className="segments">
                      {segmentPairs.map((pair, i) => (
                        <div
                          key={i}
                          className={`segment segment-original ${
                            highlightedIndex === i ? 'segment-hover' : ''
                          }`}
                          onMouseEnter={() => setHighlightedIndex(i)}
                        >
                          {pair.original}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="panel-placeholder">
                      {busy ? 'Đang nhận dạng chữ...' : '—'}
                    </p>
                  )}
                </div>
              </div>

              <div className="compare-divider" aria-hidden="true" />

              <div className="compare-panel translated">
                <div className="panel-header">
                  <span className="panel-label">Bản dịch</span>
                  <span className="tag">{targetLabel}</span>
                  <span className="panel-header-spacer" />
                  {segmentPairs.length > 0 && (
                    <button
                      className="retranslate-btn"
                      onClick={handleRetranslate}
                      disabled={busy}
                    >
                      Dịch lại
                    </button>
                  )}
                </div>
                <div className="panel-body">
                  {segmentPairs.length > 0 ? (
                    <div className="segments">
                      {segmentPairs.map((pair, i) => (
                        <div
                          key={i}
                          className={`segment segment-translated ${
                            highlightedIndex === i ? 'segment-active' : ''
                          } ${highlightedIndex !== null && highlightedIndex !== i ? 'segment-dimmed' : ''}`}
                        >
                          {pair.translated}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="panel-placeholder">
                      {status === 'translating' ? 'Đang dịch...' : '—'}
                    </p>
                  )}
                </div>
              </div>
            </div>
          </section>

          {image && !busy && (
            <>
              <button
                type="button"
                className="image-thumb"
                onClick={() => setImagePreviewOpen(true)}
                title="Xem ảnh gốc"
              >
                <img src={image} alt="Thumbnail ảnh chụp" />
                <span className="image-thumb-badge">Ảnh gốc</span>
              </button>

              {imagePreviewOpen && (
                <div
                  className="image-modal"
                  onClick={() => setImagePreviewOpen(false)}
                  role="dialog"
                  aria-modal="true"
                  aria-label="Xem ảnh gốc"
                >
                  <div
                    className="image-modal-content"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      className="image-modal-close"
                      onClick={() => setImagePreviewOpen(false)}
                      aria-label="Đóng"
                    >
                      ×
                    </button>
                    <img src={image} alt="Ảnh chụp gốc" />
                  </div>
                </div>
              )}
            </>
          )}
        </>
      )}
    </main>
  )
}

export default App
