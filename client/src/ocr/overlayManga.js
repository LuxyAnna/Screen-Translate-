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

function bboxOverlapRatio(a, b) {
  const xOverlap = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)
  const yOverlap = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0)
  if (xOverlap <= 0 || yOverlap <= 0) return 0
  const overlapArea = xOverlap * yOverlap
  const areaA = (a.x1 - a.x0) * (a.y1 - a.y0)
  const areaB = (b.x1 - b.x0) * (b.y1 - b.y0)
  return overlapArea / Math.min(areaA, areaB)
}

/** Gom các cột chữ dọc trong cùng khung thoại manga */
export function clusterMangaLinesIntoBubbles(lines, scaleFactor = 1) {
  if (lines.length === 0) return []

  const sorted = [...lines].sort((a, b) => a.bbox.y0 - b.bbox.y0 || b.bbox.x0 - a.bbox.x0)
  const groups = []

  for (const line of sorted) {
    let matched = false
    for (const group of groups) {
      const yOverlap =
        Math.min(group.bbox.y1, line.bbox.y1) - Math.max(group.bbox.y0, line.bbox.y0)
      const minH = Math.min(group.bbox.y1 - group.bbox.y0, line.bbox.y1 - line.bbox.y0)
      const xGap = Math.max(group.bbox.x0, line.bbox.x0) - Math.min(group.bbox.x1, line.bbox.x1)

      if (yOverlap > minH * 0.4 && xGap < 90) {
        group.lines.push(line)
        group.bbox = mergeBbox(group.bbox, line.bbox)
        group.confidence = Math.min(group.confidence, line.confidence)
        matched = true
        break
      }
    }

    if (!matched) {
      groups.push({
        lines: [line],
        bbox: { ...line.bbox },
        confidence: line.confidence,
      })
    }
  }

  return groups.map((group, index) => ({
    id: index,
    text: group.lines
      .sort((a, b) => b.bbox.x0 - a.bbox.x0)
      .map((line) => line.text)
      .join(''),
    bbox: scaleBbox(group.bbox, 1 / scaleFactor),
    confidence: group.confidence,
  }))
}

/** Gộp khung thoại manga bị OCR tách thành nhiều paragraph */
export function mergeNearbyMangaRegions(regions) {
  if (regions.length === 0) return []

  const sorted = [...regions].sort((a, b) => a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0)
  const merged = [sorted[0]]

  for (let i = 1; i < sorted.length; i++) {
    const region = sorted[i]
    const last = merged[merged.length - 1]
    const yOverlap =
      Math.min(last.bbox.y1, region.bbox.y1) - Math.max(last.bbox.y0, region.bbox.y0)
    const minH = Math.min(last.bbox.y1 - last.bbox.y0, region.bbox.y1 - region.bbox.y0)
    const xGap = Math.max(last.bbox.x0, region.bbox.x0) - Math.min(last.bbox.x1, region.bbox.x1)

    if (yOverlap > minH * 0.45 && xGap < 50) {
      last.text = `${last.text}${region.text}`
      last.bbox = mergeBbox(last.bbox, region.bbox)
      last.confidence = Math.min(last.confidence, region.confidence)
    } else {
      merged.push({ ...region })
    }
  }

  return merged.map((region, index) => ({ ...region, id: index }))
}

export function dedupeMangaRegions(regions) {
  const kept = []

  for (const region of regions) {
    const dup = kept.findIndex((existing) => bboxOverlapRatio(existing.bbox, region.bbox) > 0.45)
    if (dup >= 0) {
      if (region.confidence > kept[dup].confidence || region.text.length > kept[dup].text.length) {
        kept[dup] = region
      }
    } else {
      kept.push(region)
    }
  }

  return kept
}
