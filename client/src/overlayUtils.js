/** Gom các dòng OCR gần nhau thành vùng (bubble / UI box) */
export function clusterLinesIntoRegions(lines, scaleFactor = 1) {
  if (lines.length === 0) return []

  const sorted = [...lines].sort((a, b) => {
    const dy = a.bbox.y0 - b.bbox.y0
    if (Math.abs(dy) > 8) return dy
    return a.bbox.x0 - b.bbox.x0
  })

  const groups = []
  let current = { lines: [sorted[0]], bbox: { ...sorted[0].bbox } }

  for (let i = 1; i < sorted.length; i++) {
    const line = sorted[i]
    const gap = line.bbox.y0 - current.bbox.y1
    const overlap = Math.min(current.bbox.x1, line.bbox.x1) - Math.max(current.bbox.x0, line.bbox.x0)
    const height = current.bbox.y1 - current.bbox.y0

    if (gap < height * 1.2 && overlap > 0) {
      current.lines.push(line)
      current.bbox = mergeBbox(current.bbox, line.bbox)
    } else {
      groups.push(current)
      current = { lines: [line], bbox: { ...line.bbox } }
    }
  }
  groups.push(current)

  return groups.map((group, index) => ({
    id: index,
    text: group.lines.map((l) => l.text).join('\n'),
    bbox: scaleBbox(group.bbox, 1 / scaleFactor),
    confidence: Math.min(...group.lines.map((l) => l.confidence)),
  }))
}

/** Gom nhiều dòng thành khối đoạn văn — tooltip / mô tả game UI */
export function clusterLinesIntoParagraphs(lines, scaleFactor = 1) {
  if (lines.length === 0) return []

  const sorted = [...lines].sort((a, b) => a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0)
  const groups = []
  let current = { lines: [sorted[0]], bbox: { ...sorted[0].bbox } }

  for (let i = 1; i < sorted.length; i++) {
    const line = sorted[i]
    const currentCy = (current.bbox.y0 + current.bbox.y1) / 2
    const lineCy = (line.bbox.y0 + line.bbox.y1) / 2
    const sameRow = Math.abs(lineCy - currentCy) < 14

    if (sameRow) {
      groups.push(current)
      current = { lines: [line], bbox: { ...line.bbox } }
      continue
    }

    const gap = line.bbox.y0 - current.bbox.y1
    const overlap = Math.min(current.bbox.x1, line.bbox.x1) - Math.max(current.bbox.x0, line.bbox.x0)
    const height = Math.max(current.bbox.y1 - current.bbox.y0, line.bbox.y1 - line.bbox.y0)
    const minW = Math.min(current.bbox.x1 - current.bbox.x0, line.bbox.x1 - line.bbox.x0)
    const overlapRatio = minW > 0 ? overlap / minW : 0

    if (gap < height * 2.8 && overlapRatio > 0.25) {
      current.lines.push(line)
      current.bbox = mergeBbox(current.bbox, line.bbox)
    } else {
      groups.push(current)
      current = { lines: [line], bbox: { ...line.bbox } }
    }
  }
  groups.push(current)

  return groups.map((group, index) => ({
    id: index,
    text: group.lines.map((l) => l.text).join(' '),
    bbox: scaleBbox(group.bbox, 1 / scaleFactor),
    confidence: Math.min(...group.lines.map((l) => l.confidence)),
  }))
}

function buildLineCell(lines) {
  return {
    lines,
    text: lines.map((line) => line.text).join(' '),
    bbox: lines.reduce((acc, line) => mergeBbox(acc, line.bbox), { ...lines[0].bbox }),
    confidence: Math.min(...lines.map((line) => line.confidence)),
  }
}

function shouldMergePanelCells(upper, lower, maxVerticalGap) {
  const xOverlap =
    Math.min(upper.bbox.x1, lower.bbox.x1) - Math.max(upper.bbox.x0, lower.bbox.x0)
  const minW = Math.min(upper.bbox.x1 - upper.bbox.x0, lower.bbox.x1 - lower.bbox.x0)
  if (minW <= 0 || xOverlap / minW < 0.45) return false

  const yGap = lower.bbox.y0 - upper.bbox.y1
  return yGap >= -4 && yGap <= maxVerticalGap
}

/** Nhóm dòng theo hàng ngang */
export function groupOverlayLinesIntoRows(lines, rowThreshold = 18) {
  const sorted = [...lines].sort((a, b) => a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0)
  const rows = []

  for (const line of sorted) {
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

/** Tách panel game (Attributes, tooltip) thành từng khối label/value riêng */
export function clusterLinesIntoPanelBlocks(lines, scaleFactor = 1) {
  if (lines.length === 0) return []

  const rowThreshold = 18
  const minColumnGap = Math.max(36, 20 * scaleFactor)
  const maxVerticalGap = Math.max(20, 11 * scaleFactor)
  const cells = []

  for (const row of groupOverlayLinesIntoRows(lines, rowThreshold)) {
    const sorted = [...row.lines].sort((a, b) => a.bbox.x0 - b.bbox.x0)
    let chunk = [sorted[0]]

    for (let i = 1; i < sorted.length; i++) {
      const gap = sorted[i].bbox.x0 - chunk[chunk.length - 1].bbox.x1
      if (gap > minColumnGap) {
        cells.push(buildLineCell(chunk))
        chunk = [sorted[i]]
      } else {
        chunk.push(sorted[i])
      }
    }
    cells.push(buildLineCell(chunk))
  }

  cells.sort((a, b) => a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0)
  const merged = []

  for (const cell of cells) {
    let attached = false
    for (const group of merged) {
      if (shouldMergePanelCells(group, cell, maxVerticalGap)) {
        group.lines.push(...cell.lines)
        group.text = group.lines.map((line) => line.text).join(' ')
        group.bbox = mergeBbox(group.bbox, cell.bbox)
        group.confidence = Math.min(group.confidence, cell.confidence)
        attached = true
        break
      }
    }
    if (!attached) merged.push({ ...cell, lines: [...cell.lines] })
  }

  return merged.map((group, index) => ({
    id: index,
    text: group.text,
    bbox: scaleBbox(group.bbox, 1 / scaleFactor),
    confidence: group.confidence,
  }))
}

function mergeBbox(a, b) {
  return {
    x0: Math.min(a.x0, b.x0),
    y0: Math.min(a.y0, b.y0),
    x1: Math.max(a.x1, b.x1),
    y1: Math.max(a.y1, b.y1),
  }
}

function scaleBbox(bbox, factor) {
  return {
    x0: Math.round(bbox.x0 * factor),
    y0: Math.round(bbox.y0 * factor),
    x1: Math.round(bbox.x1 * factor),
    y1: Math.round(bbox.y1 * factor),
  }
}

export {
  clusterMangaLinesIntoBubbles,
  dedupeMangaRegions,
  mergeNearbyMangaRegions,
} from './ocr/overlayManga.js'

function buildWordRegion(words, scaleFactor) {
  const bbox = words.reduce(
    (acc, w) => mergeBbox(acc, w.bbox),
    { ...words[0].bbox },
  )
  return {
    text: words.map((w) => w.text).join(' '),
    bbox,
    confidence: Math.min(...words.map((w) => w.confidence)),
    scaleFactor,
  }
}

function mergeRegion(a, b, scaleFactor) {
  return {
    text: `${a.text} ${b.text}`.replace(/\s+/g, ' ').trim(),
    bbox: mergeBbox(a.bbox, b.bbox),
    confidence: Math.min(a.confidence, b.confidence),
    scaleFactor,
  }
}

function clusterWordsIntoLines(words, yThreshold = 16) {
  const sorted = [...words].sort((a, b) => {
    const cyA = (a.bbox.y0 + a.bbox.y1) / 2
    const cyB = (b.bbox.y0 + b.bbox.y1) / 2
    if (Math.abs(cyA - cyB) > yThreshold) return cyA - cyB
    return a.bbox.x0 - b.bbox.x0
  })

  const lines = []
  let current = [sorted[0]]

  for (let i = 1; i < sorted.length; i++) {
    const word = sorted[i]
    const lineCy = current.reduce((sum, item) => sum + (item.bbox.y0 + item.bbox.y1) / 2, 0) / current.length
    const cy = (word.bbox.y0 + word.bbox.y1) / 2
    if (Math.abs(cy - lineCy) <= yThreshold) {
      current.push(word)
    } else {
      lines.push(current)
      current = [word]
    }
  }
  lines.push(current)

  return lines
}

function splitLineIntoGroups(lineWords, scaleFactor) {
  const byX = [...lineWords].sort((a, b) => a.bbox.x0 - b.bbox.x0)
  if (byX.length === 0) return []

  // Khoảng cách giữa các cột game UI >> khoảng cách giữa các từ trong cùng nhãn
  const columnGap = Math.max(60, 34 * scaleFactor)
  const groups = []
  let group = [byX[0]]

  for (let i = 1; i < byX.length; i++) {
    const gap = byX[i].bbox.x0 - group[group.length - 1].bbox.x1
    if (gap > columnGap) {
      groups.push(buildWordRegion(group, scaleFactor))
      group = [byX[i]]
    } else {
      group.push(byX[i])
    }
  }
  groups.push(buildWordRegion(group, scaleFactor))

  return groups
}

function shouldStackRegions(upper, lower) {
  const xOverlap =
    Math.min(upper.bbox.x1, lower.bbox.x1) - Math.max(upper.bbox.x0, lower.bbox.x0)
  const upperW = upper.bbox.x1 - upper.bbox.x0
  const lowerW = lower.bbox.x1 - lower.bbox.x0
  const minW = Math.min(upperW, lowerW)
  const yGap = lower.bbox.y0 - upper.bbox.y1

  if (yGap < -6 || yGap > 52) return false
  if (minW <= 0) return false
  if (xOverlap / minW >= 0.42) return true
  return false
}

function mergeVerticallyStackedGroups(groups) {
  const sorted = [...groups].sort((a, b) => a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0)
  const merged = []
  const used = new Set()

  for (let i = 0; i < sorted.length; i++) {
    if (used.has(i)) continue

    let region = sorted[i]
    used.add(i)

    let changed = true
    while (changed) {
      changed = false
      for (let j = 0; j < sorted.length; j++) {
        if (used.has(j)) continue
        const candidate = sorted[j]
        if (candidate.bbox.y0 + 4 < region.bbox.y0) continue

        if (shouldStackRegions(region, candidate)) {
          region = mergeRegion(region, candidate, region.scaleFactor)
          used.add(j)
          changed = true
        }
      }
    }

    merged.push(region)
  }

  return merged.sort((a, b) => a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0)
}

/** Gom từng từ OCR thành vùng — phù hợp game UI / grid nhiều nhãn rời */
export function clusterWordsIntoRegions(words, scaleFactor = 1) {
  if (words.length === 0) return []

  const lineWords = clusterWordsIntoLines(words, 16)
  const columnGroups = lineWords.flatMap((line) => splitLineIntoGroups(line, scaleFactor))
  const merged = mergeVerticallyStackedGroups(columnGroups)

  return merged.map((region, index) => ({
    id: index,
    text: region.text,
    bbox: scaleBbox(region.bbox, 1 / scaleFactor),
    confidence: region.confidence,
  }))
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = reject
    img.src = src
  })
}

function wrapTextLines(ctx, text, maxWidth) {
  const lines = []
  let line = ''
  const tokens = text.includes(' ') ? text.split(/\s+/) : [...text]

  for (const word of tokens) {
    const test = line ? `${line} ${word}` : word
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line)
      line = word
    } else {
      line = test
    }
  }
  if (line) lines.push(line)
  return lines
}

function layoutOverlayLabel(ctx, text, bbox, imgWidth, imgHeight) {
  const pad = 5
  const regionW = Math.max(bbox.x1 - bbox.x0, 20)
  const regionH = Math.max(bbox.y1 - bbox.y0, 18)
  const isVerticalBubble = regionH > regionW * 1.6
  const isWideBlock = regionW > imgWidth * 0.34

  const maxW = isVerticalBubble
    ? Math.min(regionW * 1.2 + pad * 2, imgWidth * 0.42, 220)
    : isWideBlock
      ? Math.min(regionW + pad * 2, imgWidth - bbox.x0 - 2)
      : Math.min(regionW * 1.2 + pad * 2, imgWidth * 0.45, 220)
  const maxH = Math.min(
    Math.max(regionH * (isWideBlock ? 4 : 3), regionH + pad * 2),
    imgHeight - bbox.y0 - 2,
  )

  let boxW = Math.min(Math.max(regionW + pad * 2, 48), maxW)
  let fontSize = Math.min(14, Math.max(9, regionH / (isVerticalBubble ? 5 : 3.8)))
  let lines = []
  let boxH = regionH + pad * 2
  let lineHeight = fontSize * 1.28

  while (fontSize >= 8) {
    ctx.font = `600 ${fontSize}px system-ui, -apple-system, sans-serif`
    lineHeight = fontSize * 1.28
    lines = wrapTextLines(ctx, text, boxW - pad * 2)
    const neededH = lines.length * lineHeight + pad * 2
    if (neededH <= maxH) {
      boxH = Math.max(regionH + pad * 2, neededH)
      break
    }
    fontSize -= 1
  }

  const x = Math.max(0, Math.min(bbox.x0, imgWidth - boxW))
  const y = Math.max(0, bbox.y0)
  boxH = Math.min(boxH, imgHeight - y)

  return {
    x,
    y,
    w: boxW,
    h: boxH,
    lines,
    fontSize,
    lineHeight,
    pad,
    coverBbox: bbox,
  }
}

function drawOverlayLabel(ctx, layout) {
  const { x, y, w, h, lines, fontSize, lineHeight, pad, coverBbox } = layout

  ctx.save()
  if (coverBbox) {
    ctx.fillStyle = 'rgba(10, 12, 22, 0.97)'
    ctx.fillRect(
      coverBbox.x0 - 2,
      coverBbox.y0 - 2,
      coverBbox.x1 - coverBbox.x0 + 4,
      coverBbox.y1 - coverBbox.y0 + 4,
    )
  }

  ctx.fillStyle = 'rgba(10, 12, 22, 0.96)'
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)'
  ctx.lineWidth = 1.5
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)'
  ctx.shadowBlur = 6
  ctx.shadowOffsetY = 2
  roundRect(ctx, x, y, w, h, 5)
  ctx.fill()
  ctx.shadowColor = 'transparent'
  ctx.stroke()

  ctx.font = `600 ${fontSize}px system-ui, -apple-system, sans-serif`
  ctx.fillStyle = '#f5f7ff'
  ctx.textBaseline = 'top'
  let drawY = y + pad
  for (const ln of lines) {
    if (drawY + lineHeight > y + h - pad) break
    ctx.fillText(ln, x + pad, drawY, w - pad * 2)
    drawY += lineHeight
  }
  ctx.restore()
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + w - r, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + r)
  ctx.lineTo(x + w, y + h - r)
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  ctx.lineTo(x + r, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - r)
  ctx.lineTo(x, y + r)
  ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
}

/** Vẽ bản dịch lên ảnh gốc tại đúng vị trí từng vùng */
export async function renderTranslatedOverlay(imageDataUrl, regions) {
  const img = await loadImage(imageDataUrl)
  const canvas = document.createElement('canvas')
  canvas.width = img.width
  canvas.height = img.height
  const ctx = canvas.getContext('2d')

  ctx.drawImage(img, 0, 0)

  for (const region of regions) {
    if (!region.translated?.trim()) continue

    const layout = layoutOverlayLabel(ctx, region.translated, region.bbox, img.width, img.height)
    drawOverlayLabel(ctx, layout)
  }

  return canvas.toDataURL('image/png')
}
