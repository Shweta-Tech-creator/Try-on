/**
 * Non-AI client-side image processing pipeline for clothing photos and fabric swatches.
 * Operates purely on pixel buffers (ImageData-compatible { width, height, data })
 * with optional HTMLCanvasElement helpers for browser UI integration.
 */

function colorDist(r1, g1, b1, r2, g2, b2) {
  // Perceptually weighted Euclidean distance in sRGB (approx redmean metric)
  const rMean = (r1 + r2) * 0.5;
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  const wr = 2 + rMean / 256;
  const wg = 4;
  const wb = 2 + (255 - rMean) / 256;
  return Math.sqrt((wr * dr * dr + wg * dg * dg + wb * db * db) / 9);
}

function clampByte(v) {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

function medianOfSorted(arr) {
  if (arr.length === 0) return 0;
  const mid = arr.length >> 1;
  return arr.length & 1 ? arr[mid] : Math.round((arr[mid - 1] + arr[mid]) * 0.5);
}

/**
 * Samples border pixels (4px frame) to estimate studio background color and uniformity.
 */
export function analyzeBorderBackground(img) {
  const { width, height, data } = img;
  const ring = Math.max(2, Math.min(6, Math.floor(Math.min(width, height) * 0.02)));
  const rs = [];
  const gs = [];
  const bs = [];

  for (let y = 0; y < height; y++) {
    const isTopBottom = y < ring || y >= height - ring;
    for (let x = 0; x < width; x++) {
      if (!isTopBottom && x >= ring && x < width - ring) continue;
      const idx = (y * width + x) * 4;
      if (data[idx + 3] < 200) continue;
      rs.push(data[idx]);
      gs.push(data[idx + 1]);
      bs.push(data[idx + 2]);
    }
  }

  // If image already has significant transparency around border
  const totalBorderSlots = width * height - Math.max(0, width - 2 * ring) * Math.max(0, height - 2 * ring);
  const preTransparentRatio = totalBorderSlots > 0 ? 1 - rs.length / totalBorderSlots : 0;

  if (rs.length === 0) {
    return {
      bg: [255, 255, 255],
      spread: 0,
      hasAlphaAlready: true,
      preTransparentRatio: 1,
      likelyFabric: false,
    };
  }

  rs.sort((a, b) => a - b);
  gs.sort((a, b) => a - b);
  bs.sort((a, b) => a - b);
  const bg = [medianOfSorted(rs), medianOfSorted(gs), medianOfSorted(bs)];

  let distSum = 0;
  let uniformCount = 0;
  const step = Math.max(1, Math.floor(rs.length / 600));
  let sampled = 0;
  for (let y = 0; y < height; y++) {
    const isTopBottom = y < ring || y >= height - ring;
    for (let x = 0; x < width; x += step) {
      if (!isTopBottom && x >= ring && x < width - ring) continue;
      const idx = (y * width + x) * 4;
      if (data[idx + 3] < 200) continue;
      const d = colorDist(data[idx], data[idx + 1], data[idx + 2], bg[0], bg[1], bg[2]);
      distSum += d;
      if (d <= 22) uniformCount++;
      sampled++;
    }
  }

  const spread = sampled > 0 ? distSum / sampled : 0;
  const uniformRatio = sampled > 0 ? uniformCount / sampled : 0;
  const likelyFabric = preTransparentRatio < 0.15 && (spread > 26 || uniformRatio < 0.45);

  return {
    bg,
    spread,
    uniformRatio,
    hasAlphaAlready: preTransparentRatio > 0.25,
    preTransparentRatio,
    likelyFabric,
  };
}

/**
 * Edge-connected BFS flood-fill background segmentation with optional enclosed cutout
 * cleanup, anti-aliased edge feathering, and background spill decontamination.
 */
export function removeBackgroundPixels(img, options = {}) {
  const { width, height, data } = img;
  const tol = options.bgTolerance ?? 30;
  const removeInnerCutouts = options.removeInnerCutouts ?? false;
  const decontaminate = options.decontaminateEdges ?? true;

  const borderInfo = analyzeBorderBackground(img);
  const out = new Uint8ClampedArray(data);
  const n = width * height;

  // If PNG already has clean transparency, preserve and softly refine alpha
  if (borderInfo.hasAlphaAlready && !options.forceRecompute) {
    return { width, height, data: out, borderInfo, removedRatio: borderInfo.preTransparentRatio };
  }

  const [bgR, bgG, bgB] = borderInfo.bg;
  // Also gather corner palette colors so split studio/room backdrops (e.g. beige curtain + grey wall) remove cleanly
  const samplePatch = (sx, sy) => {
    let r = 0, g = 0, b = 0, c = 0;
    for (let dy = 0; dy < 3; dy++) {
      for (let dx = 0; dx < 3; dx++) {
        const px = Math.min(width - 1, Math.max(0, sx + dx));
        const py = Math.min(height - 1, Math.max(0, sy + dy));
        const p = (py * width + px) * 4;
        if (data[p + 3] >= 200) { r += data[p]; g += data[p + 1]; b += data[p + 2]; c++; }
      }
    }
    return c > 0 ? [r / c, g / c, b / c] : [bgR, bgG, bgB];
  };
  const bgMax = Math.max(bgR, bgG, bgB);
  const bgRefs = [[bgR, bgG, bgB]];
  for (const [cx, cy] of [[2, 2], [width - 5, 2]]) {
    const patch = samplePatch(cx, cy);
    // Avoid polluting a bright studio wall palette with dark corner shadows/props
    if (bgMax < 110 || Math.max(...patch) > 110) {
      bgRefs.push(patch);
    }
  }
  const minBgMatch = (r, g, b) => {
    const pxRg = r - g;
    const pxBy = b - (r + g) * 0.5;
    let bestD = Infinity;
    let bestChroma = Infinity;
    for (let k = 0; k < bgRefs.length; k++) {
      const [rr, rg, rb] = bgRefs[k];
      const d = colorDist(r, g, b, rr, rg, rb);
      if (d < bestD) bestD = d;
      const bgRg = rr - rg;
      const bgBy = rb - (rr + rg) * 0.5;
      const chroma = Math.hypot(pxRg - bgRg, pxBy - bgBy);
      if (chroma < bestChroma) bestChroma = chroma;
    }
    return { d: bestD, chroma: bestChroma };
  };
  // Adaptive tolerance floor for very slight studio gradients; tighten on crisp uniform white studio backdrops
  // so cream/white horizontal knit stripes touching edges aren't eroded inward.
  const studioWhite = borderInfo.spread < 7.5 && bgMax > 220;
  const effTol = studioWhite
    ? (tol <= 38 ? Math.max(8, Math.min(tol, Math.round(tol * 0.46 + borderInfo.spread * 0.5))) : Math.max(12, tol - 18))
    : Math.max(8, tol + Math.min(10, borderInfo.spread * 0.35));
  const maxBgChroma = studioWhite ? Math.max(14, effTol * 0.85) : Math.max(24, tol * 0.92);

  // State: 0 = unvisited, 1 = background, 2 = rejected boundary
  const state = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;

  const trySeed = (idx) => {
    if (state[idx] !== 0) return;
    const p = idx * 4;
    if (data[p + 3] < 16) {
      state[idx] = 1;
      queue[tail++] = idx;
      return;
    }
    const { d, chroma } = minBgMatch(data[p], data[p + 1], data[p + 2]);
    if (d <= effTol * 1.15 && chroma <= maxBgChroma * 1.15) {
      state[idx] = 1;
      queue[tail++] = idx;
    }
  };

  for (let x = 0; x < width; x++) {
    trySeed(x);
    trySeed((height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    trySeed(y * width);
    trySeed(y * width + (width - 1));
  }

  const dx4 = [1, -1, 0, 0];
  const dy4 = [0, 0, 1, -1];

  while (head < tail) {
    const cur = queue[head++];
    const cx = cur % width;
    const cy = (cur / width) | 0;
    const cp = cur * 4;
    const cr = data[cp];
    const cg = data[cp + 1];
    const cb = data[cp + 2];

    for (let k = 0; k < 4; k++) {
      const nx = cx + dx4[k];
      const ny = cy + dy4[k];
      if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
      const nIdx = ny * width + nx;
      if (state[nIdx] !== 0) continue;
      const np = nIdx * 4;
      if (data[np + 3] < 16) {
        state[nIdx] = 1;
        queue[tail++] = nIdx;
        continue;
      }
      const nr = data[np];
      const ng = data[np + 1];
      const nb = data[np + 2];
      const { d: dBg, chroma } = minBgMatch(nr, ng, nb);
      const dStep = colorDist(nr, ng, nb, cr, cg, cb);
      const maxC = Math.max(nr, ng, nb);
      const minC = Math.min(nr, ng, nb);
      const chromaOk = chroma <= maxBgChroma;
      const isNeutralWallShade = !studioWhite && chromaOk && maxC > 135 && (maxC - minC) < 28;

      if (
        (chromaOk && dBg <= effTol && (dStep <= effTol * 0.85 || dBg <= effTol * 0.6)) ||
        (isNeutralWallShade && dStep <= Math.max(11, effTol * 0.40) && dBg <= effTol * 1.65)
      ) {
        state[nIdx] = 1;
        queue[tail++] = nIdx;
      } else {
        state[nIdx] = 2;
      }
    }
  }

  // Keep primary central garment component and remove isolated corner props (plants, vases, hooks)
  {
    const seenFg = new Uint8Array(n);
    const fgQueue = new Int32Array(n);
    const comps = [];
    for (let i = 0; i < n; i++) {
      if (state[i] === 1 || seenFg[i] || data[i * 4 + 3] < 16) continue;
      let fHead = 0, fTail = 0;
      fgQueue[fTail++] = i;
      seenFg[i] = 1;
      let minX = width, maxX = -1, minY = height, maxY = -1;
      while (fHead < fTail) {
        const cur = fgQueue[fHead++];
        const cx = cur % width;
        const cy = (cur / width) | 0;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;
        for (let k = 0; k < 4; k++) {
          const nx = cx + dx4[k];
          const ny = cy + dy4[k];
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
          const nIdx = ny * width + nx;
          if (seenFg[nIdx] || state[nIdx] === 1 || data[nIdx * 4 + 3] < 16) continue;
          seenFg[nIdx] = 1;
          fgQueue[fTail++] = nIdx;
        }
      }
      comps.push({ pixels: fgQueue.slice(0, fTail), count: fTail, minX, maxX, minY, maxY });
    }
    if (comps.length > 1) {
      comps.sort((a, b) => b.count - a.count);
      const main = comps[0];
      for (let c = 1; c < comps.length; c++) {
        const comp = comps[c];
        const isCornerProp =
          comp.maxX < width * 0.24 ||
          comp.minX > width * 0.76 ||
          comp.maxY < height * 0.16;
        const tooSmall = comp.count < main.count * 0.08 || (isCornerProp && comp.count < main.count * 0.35);
        if (tooSmall) {
          for (let j = 0; j < comp.pixels.length; j++) {
            state[comp.pixels[j]] = 1;
          }
        }
      }
    }
  }

  // Restore thin horizontal white/pale garment stripes eroded inward at left/right outer silhouette edges
  // (only closes vertical gaps bounded both above AND below within a narrow stripe height inside torso walls)
  {
    const maxStripeGap = Math.max(10, Math.round(height * 0.048));
    for (let x = 1; x < width - 1; x++) {
      let y = 0;
      while (y < height) {
        if (state[y * width + x] !== 1) {
          y++;
          continue;
        }
        const gapStart = y;
        while (y < height && state[y * width + x] === 1) y++;
        const gapEnd = y - 1;
        const gapLen = gapEnd - gapStart + 1;
        if (gapStart > 0 && y < height && gapLen <= maxStripeGap) {
          for (let gy = gapStart; gy <= gapEnd; gy++) {
            state[gy * width + x] = 0;
          }
        }
      }
    }
  }

  // Conservative cleanup of enclosed background pockets (underarms, neck, leg gap).
  // Even when `removeInnerCutouts` is false (default for clothes with bright front prints),
  // strictly prune clear studio-backdrop pockets trapped inside the upper neck loop (< 24% height).
  {
    const neckOnlyMode = !removeInnerCutouts;
    const innerTol = neckOnlyMode ? Math.min(15, effTol * 0.48) : Math.min(20, effTol * 0.62);
    const seen = new Uint8Array(n);
    const compQueue = new Int32Array(n);
    const yLimit = neckOnlyMode ? Math.floor(height * 0.24) : height;
    const xMinBound = Math.floor(width * 0.22);
    const xMaxBound = Math.ceil(width * 0.78);
    for (let y = 0; y < yLimit; y++) {
      for (let x = neckOnlyMode ? xMinBound : 0; x < (neckOnlyMode ? xMaxBound : width); x++) {
        const i = y * width + x;
        if (state[i] === 1 || seen[i]) continue;
        const p = i * 4;
        if (colorDist(data[p], data[p + 1], data[p + 2], bgR, bgG, bgB) > innerTol) continue;

        let cHead = 0;
        let cTail = 0;
        compQueue[cTail++] = i;
        seen[i] = 1;
        let touchesBg = false;
        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let cMinX = x;
        let cMaxX = x;
        let cMaxY = y;

        while (cHead < cTail) {
          const cur = compQueue[cHead++];
          const cx = cur % width;
          const cy = (cur / width) | 0;
          if (cx < cMinX) cMinX = cx;
          if (cx > cMaxX) cMaxX = cx;
          if (cy > cMaxY) cMaxY = cy;
          const cp = cur * 4;
          rSum += data[cp];
          gSum += data[cp + 1];
          bSum += data[cp + 2];

          for (let k = 0; k < 4; k++) {
            const nx = cx + dx4[k];
            const ny = cy + dy4[k];
            if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
            const nIdx = ny * width + nx;
            if (state[nIdx] === 1) {
              touchesBg = true;
              continue;
            }
            if (seen[nIdx]) continue;
            const np = nIdx * 4;
            if (colorDist(data[np], data[np + 1], data[np + 2], bgR, bgG, bgB) <= innerTol) {
              seen[nIdx] = 1;
              compQueue[cTail++] = nIdx;
            }
          }
        }

        const inNeckPocketBox =
          !neckOnlyMode ||
          (cMinX > width * 0.23 && cMaxX < width * 0.77 && cMaxY < height * 0.24 && cTail < n * 0.12);
        // Only remove enclosed pocket if it doesn't leak from outer border and is sizable
        // and very close to the background color
        if (!touchesBg && inNeckPocketBox && cTail >= 16 && cTail < n * 0.25) {
          const mr = rSum / cTail;
          const mg = gSum / cTail;
          const mb = bSum / cTail;
          if (colorDist(mr, mg, mb, bgR, bgG, bgB) <= innerTol * 0.85) {
            for (let j = 0; j < cTail; j++) state[compQueue[j]] = 1;
          }
        }
      }
    }
  }

  // Compute alpha + 1px anti-aliased edge feathering + spill decontamination
  let removedCount = 0;
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    if (state[i] === 1) {
      out[p + 3] = 0;
      removedCount++;
      continue;
    }

    // Check if adjacent to removed background -> soften boundary fringe
    const x = i % width;
    const y = (i / width) | 0;
    let bgNeighbors = 0;
    for (let k = 0; k < 4; k++) {
      const nx = x + dx4[k];
      const ny = y + dy4[k];
      if (nx >= 0 && nx < width && ny >= 0 && ny < height && state[ny * width + nx] === 1) {
        bgNeighbors++;
      }
    }
    if (bgNeighbors > 0) {
      const d = colorDist(out[p], out[p + 1], out[p + 2], bgR, bgG, bgB);
      const t = Math.min(1, Math.max(0.18, (d - effTol * 0.55) / Math.max(8, effTol * 0.85)));
      const a = t * (1 - bgNeighbors * 0.12);
      out[p + 3] = clampByte(Math.round(out[p + 3] * a));

      if (decontaminate && a > 0.12 && a < 0.92) {
        const inv = 1 / Math.max(0.35, a);
        out[p] = clampByte((out[p] - (1 - a) * bgR) * inv);
        out[p + 1] = clampByte((out[p + 1] - (1 - a) * bgG) * inv);
        out[p + 2] = clampByte((out[p + 2] - (1 - a) * bgB) * inv);
      }
    }
  }

  return {
    width,
    height,
    data: out,
    borderInfo,
    removedRatio: n > 0 ? removedCount / n : 0,
  };
}

/**
 * Tightly crops transparent padding around the foreground garment while keeping aspect ratio clean.
 * Also supports trimming narrow top hanger hooks (when autoTrimHanger is enabled) or manual topCropRatio.
 */
export function cropToForegroundPixels(img, paddingRatio = 0.03, options = {}) {
  const { width, height, data } = img;
  const manualTopCrop = options.topCropRatio ?? 0;
  const autoTrimHanger = options.autoTrimHanger ?? true;

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  const rowMin = new Int32Array(height).fill(width);
  const rowMax = new Int32Array(height).fill(-1);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > 20) {
        if (x < rowMin[y]) rowMin[y] = x;
        if (x > rowMax[y]) rowMax[y] = x;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return {
      width,
      height,
      data: new Uint8ClampedArray(data),
      cropBox: { x: 0, y: 0, width, height },
    };
  }

  // Detect narrow top hanger hook/stem (top 14% of bounding box having width < 22% of full garment width)
  const fullSpanX = maxX - minX + 1;
  const fullSpanY = maxY - minY + 1;
  if (autoTrimHanger && fullSpanY > 40) {
    let trimmedTop = minY;
    const scanLimit = minY + Math.floor(fullSpanY * 0.14);
    for (let y = minY; y < scanLimit; y++) {
      const span = rowMax[y] >= rowMin[y] ? rowMax[y] - rowMin[y] + 1 : 0;
      if (span < fullSpanX * 0.22) {
        trimmedTop = y + 1;
      } else {
        break;
      }
    }
    if (trimmedTop > minY && trimmedTop < maxY - 20) {
      minY = trimmedTop;
    }
  }

  if (manualTopCrop > 0 && manualTopCrop < 0.4) {
    minY = Math.min(maxY - 16, minY + Math.round((maxY - minY) * manualTopCrop));
  }

  // Recompute minX/maxX strictly inside [minY..maxY]
  minX = width;
  maxX = -1;
  for (let y = minY; y <= maxY; y++) {
    if (rowMin[y] < minX) minX = rowMin[y];
    if (rowMax[y] > maxX) maxX = rowMax[y];
  }

  const fgW = maxX - minX + 1;
  const fgH = maxY - minY + 1;
  const pad = Math.round(Math.max(fgW, fgH) * paddingRatio);

  const sx = Math.max(0, minX - pad);
  const sy = Math.max(0, minY - pad);
  const ex = Math.min(width - 1, maxX + pad);
  const ey = Math.min(height - 1, maxY + pad);
  const cw = ex - sx + 1;
  const ch = ey - sy + 1;

  const cropped = new Uint8ClampedArray(cw * ch * 4);
  for (let y = 0; y < ch; y++) {
    const srcRowStart = ((sy + y) * width + sx) * 4;
    const dstRowStart = y * cw * 4;
    cropped.set(data.subarray(srcRowStart, srcRowStart + cw * 4), dstRowStart);
  }

  return {
    width: cw,
    height: ch,
    data: cropped,
    cropBox: { x: sx, y: sy, width: cw, height: ch },
  };
}

/**
 * Enhances brightness, contrast, and crispness in luminance space ONLY so
 * original garment hue, saturation balance, and prints/patterns remain faithful.
 */
export function enhanceGarmentPixels(img, options = {}) {
  const { width, height, data } = img;
  const autoEnhance = options.autoEnhance ?? true;
  const brightness = options.brightness ?? 0; // -50..50
  const contrast = options.contrast ?? 0;     // -50..50
  const sharpen = options.sharpen ?? 20;      // 0..100

  const n = width * height;
  const lum = new Float32Array(n);
  const hist = new Uint32Array(256);
  let fgCount = 0;

  for (let i = 0; i < n; i++) {
    const p = i * 4;
    const yVal = 0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2];
    lum[i] = yVal;
    if (data[p + 3] >= 96) {
      hist[clampByte(Math.round(yVal))]++;
      fgCount++;
    }
  }

  let p02 = 0;
  let p50 = 128;
  let p98 = 255;
  if (fgCount > 32) {
    let acc = 0;
    let got02 = false;
    let got50 = false;
    for (let b = 0; b < 256; b++) {
      acc += hist[b];
      const frac = acc / fgCount;
      if (!got02 && frac >= 0.02) { p02 = b; got02 = true; }
      if (!got50 && frac >= 0.50) { p50 = b; got50 = true; }
      if (frac >= 0.98) { p98 = b; break; }
    }
  }

  // Gentle auto-levels anchored so dark garments stay dark and light garments stay clean
  let autoLo = p02;
  let autoHi = p98;
  let autoWeight = 0;
  if (autoEnhance && fgCount > 32 && p98 - p02 > 18) {
    // Preserve authentic shop garment tones: ultra-gentle normalization without shifting hue/brightness
    const darkAnchor = p98 - p02 > 45 ? p02 : (p50 < 75 ? Math.max(0, p02 - 4) : Math.max(4, p02 - 8));
    const lightAnchor = p50 < 75 ? Math.max(p98 + 8, 120) : (p50 > 185 ? Math.max(p98, 246) : Math.min(242, p98 + 10));
    autoLo = p02 * 0.70 + darkAnchor * 0.30;
    autoHi = p98 * 0.70 + lightAnchor * 0.30;
    autoWeight = (p98 - p02) < 95 ? 0.03 : 0.05;
  }

  const lumEnhanced = new Float32Array(n);
  const brightShift = brightness * 1.4;
  const contrastFactor = Math.pow((contrast + 100) / 100, 1.45);
  const span = Math.max(12, p98 - p02);

  for (let i = 0; i < n; i++) {
    let y = lum[i];
    if (autoWeight > 0) {
      const stretched = autoLo + ((y - p02) / span) * (autoHi - autoLo);
      y = y * (1 - autoWeight) + stretched * autoWeight;
    }
    y = (y - p50) * contrastFactor + p50 + brightShift;
    lumEnhanced[i] = Math.max(0, Math.min(255, y));
  }

  // Optional luminance unsharp mask
  const sharpAmt = Math.max(0, Math.min(1, sharpen / 100)) * 0.65;
  const out = new Uint8ClampedArray(data);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const p = i * 4;
      if (out[p + 3] === 0) continue;

      let targetY = lumEnhanced[i];
      if (sharpAmt > 0 && x > 0 && x < width - 1 && y > 0 && y < height - 1) {
        const blur =
          (lumEnhanced[i - width - 1] + 2 * lumEnhanced[i - width] + lumEnhanced[i - width + 1] +
           2 * lumEnhanced[i - 1] + 4 * lumEnhanced[i] + 2 * lumEnhanced[i + 1] +
           lumEnhanced[i + width - 1] + 2 * lumEnhanced[i + width] + lumEnhanced[i + width + 1]) / 16;
        targetY = Math.max(0, Math.min(255, targetY + (targetY - blur) * sharpAmt));
      }

      const origY = lum[i];
      if (origY < 1.5) {
        const d = targetY - origY;
        out[p] = clampByte(out[p] + d);
        out[p + 1] = clampByte(out[p + 1] + d);
        out[p + 2] = clampByte(out[p + 2] + d);
      } else {
        // Luminance-ratio scaling preserves original RGB hue ratios
        const ratio = Math.min(2.2, Math.max(0.2, targetY / origY));
        const maxC = Math.max(out[p], out[p + 1], out[p + 2]);
        const safeRatio = maxC * ratio > 255 ? Math.min(ratio, 255 / maxC) : ratio;
        const residual = targetY - origY * safeRatio;
        out[p] = clampByte(Math.round(out[p] * safeRatio + residual * 0.35));
        out[p + 1] = clampByte(Math.round(out[p + 1] * safeRatio + residual * 0.35));
        out[p + 2] = clampByte(Math.round(out[p + 2] * safeRatio + residual * 0.35));
      }
    }
  }

  return { width, height, data: out };
}

/**
 * Computes the dominant base garment color from interior foreground pixels using a 3D quantized histogram.
 * Focuses on the inner 70% bounding region to ignore residual outer wall/border pixels.
 */
export function extractDominantColor(img) {
  const { width, height, data } = img;
  const bins = new Uint32Array(512); // 8 x 8 x 8
  const rSum = new Float64Array(512);
  const gSum = new Float64Array(512);
  const bSum = new Float64Array(512);

  const x0 = Math.floor(width * 0.15);
  const x1 = Math.ceil(width * 0.85);
  const y0 = Math.floor(height * 0.15);
  const y1 = Math.ceil(height * 0.88);
  const stepY = Math.max(1, Math.floor((y1 - y0) / 140));
  const stepX = Math.max(1, Math.floor((x1 - x0) / 140));

  for (let y = y0; y < y1; y += stepY) {
    for (let x = x0; x < x1; x += stepX) {
      const p = (y * width + x) * 4;
      if (data[p + 3] < 200) continue;
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      const bi = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
      bins[bi]++;
      rSum[bi] += r;
      gSum[bi] += g;
      bSum[bi] += b;
    }
  }

  let bestBin = 0;
  let bestCount = 0;
  for (let i = 0; i < 512; i++) {
    if (bins[i] > bestCount) {
      bestCount = bins[i];
      bestBin = i;
    }
  }

  if (bestCount === 0) return [180, 180, 185];
  return [
    Math.round(rSum[bestBin] / bestCount),
    Math.round(gSum[bestBin] / bestCount),
    Math.round(bSum[bestBin] / bestCount),
  ];
}

/**
 * Finds the 2D repeat lattice of a periodic print (checks, stripes, dots, geometric/hexagonal
 * prints) inside a clean chest/flank window of the front panel, using normalized luminance
 * autocorrelation over all shifts. Two shortest non-collinear correlation peaks give the lattice
 * vectors a and b, so oblique lattices (hexagons, bricks, half-drop repeats) and slightly rotated
 * flat-lay photos are handled — the back, sleeves and collar can then be tiled with the exact
 * print instead of mirror-stitched strips.
 *
 * Returns { ox, oy, ax, ay, bx, by, score } (cell origin + lattice vectors, in pixels) or null
 * when the window is not convincingly periodic (solid fabric, random prints, heavy wrinkles).
 */
export function findPeriodicPatternTile(rgba, width, height, options = {}) {
  const rx0 = Math.max(0, Math.round(width * (options.x0Frac ?? 0.08)));
  const rx1 = Math.min(width, Math.round(width * (options.x1Frac ?? 0.44)));
  const ry0 = Math.max(0, Math.round(height * (options.y0Frac ?? 0.2)));
  const ry1 = Math.min(height, Math.round(height * (options.y1Frac ?? 0.66)));
  const rw = rx1 - rx0;
  const rh = ry1 - ry0;
  const minPeriod = Math.max(4, options.minPeriod ?? 5);
  if (rw < minPeriod * 3 || rh < minPeriod * 3) return null;

  const raw = new Float32Array(rw * rh);
  for (let y = 0; y < rh; y++) {
    for (let x = 0; x < rw; x++) {
      const p = ((ry0 + y) * width + rx0 + x) * 4;
      raw[y * rw + x] = 0.2126 * rgba[p] + 0.7152 * rgba[p + 1] + 0.0722 * rgba[p + 2];
    }
  }
  // Light separable box blur: real flat-lay prints are slightly wavy, and 1-3px print lines
  // would otherwise lose all correlation from sub-pixel misalignment.
  const R = Math.max(1, Math.round(Math.min(rw, rh) / 45));
  const tmp = new Float32Array(raw.length);
  const lum = new Float32Array(raw.length);
  for (let y = 0; y < rh; y++) {
    for (let x = 0; x < rw; x++) {
      let s = 0, n = 0;
      for (let k = -R; k <= R; k++) {
        const xx = x + k;
        if (xx >= 0 && xx < rw) { s += raw[y * rw + xx]; n++; }
      }
      tmp[y * rw + x] = s / n;
    }
  }
  let mean = 0;
  for (let y = 0; y < rh; y++) {
    for (let x = 0; x < rw; x++) {
      let s = 0, n = 0;
      for (let k = -R; k <= R; k++) {
        const yy = y + k;
        if (yy >= 0 && yy < rh) { s += tmp[yy * rw + x]; n++; }
      }
      lum[y * rw + x] = s / n;
      mean += s / n;
    }
  }
  mean /= lum.length;
  let variance = 0;
  for (let i = 0; i < lum.length; i++) {
    lum[i] -= mean;
    variance += lum[i] * lum[i];
  }
  variance /= lum.length;
  if (variance < 16) return null; // effectively solid fabric

  // Normalized correlation of rect [x0,x0+w)x[y0,y0+h) with its copy shifted by (dx, dy)
  const corrRect = (x0, y0, w, h, dx, dy, step = 1) => {
    let sab = 0, saa = 0, sbb = 0, sa = 0, sb = 0, n = 0;
    const ya = Math.max(y0, -dy), yb = Math.min(y0 + h, rh - dy);
    const xa = Math.max(x0, -dx), xb = Math.min(x0 + w, rw - dx);
    for (let y = ya; y < yb; y += step) {
      const r1 = y * rw, r2 = (y + dy) * rw + dx;
      for (let x = xa; x < xb; x += step) {
        const a = lum[r1 + x];
        const c = lum[r2 + x];
        sab += a * c; saa += a * a; sbb += c * c; sa += a; sb += c; n++;
      }
    }
    if (n < 24) return -1;
    const cov = sab / n - (sa / n) * (sb / n);
    const va = saa / n - (sa / n) ** 2;
    const vb = sbb / n - (sb / n) ** 2;
    return va > 1e-6 && vb > 1e-6 ? cov / Math.sqrt(va * vb) : 0;
  };

  const minRepeat = Math.max(minPeriod, 4 * R + 2);

  // Autocorrelation over the half-plane of shifts (dy >= 0); coarse stride keeps it fast.
  const maxDx = Math.floor(rw * 0.5);
  const maxDy = Math.floor(rh * 0.5);
  const gw = 2 * maxDx + 1;
  const ac = new Float32Array(gw * (maxDy + 1)).fill(-1);
  // The blurred signal tolerates sparse sampling; keeps the full shift search ~100ms.
  const step = rw * rh > 40000 ? 4 : rw * rh > 12000 ? 3 : rw * rh > 5000 ? 2 : 1;
  for (let dy = 0; dy <= maxDy; dy++) {
    for (let dx = -maxDx; dx <= maxDx; dx++) {
      if (dy === 0 && dx <= 0) continue;
      ac[dy * gw + dx + maxDx] = corrRect(0, 0, rw, rh, dx, dy, step);
    }
  }
  const acAt = (dx, dy) => {
    if (dy < 0) { dx = -dx; dy = -dy; }
    if (dy === 0 && dx < 0) dx = -dx;
    if (dx === 0 && dy === 0) return 1;
    if (Math.abs(dx) > maxDx || dy > maxDy) return -1;
    return ac[dy * gw + dx + maxDx];
  };

  // Prominent local maxima: a genuine repeat must sit well above the correlation half-way
  // back towards the origin (rules out the blur's near-zero-shift plateau).
  const peaks = [];
  for (let dy = 0; dy <= maxDy; dy++) {
    for (let dx = -maxDx; dx <= maxDx; dx++) {
      if (dy === 0 && dx <= 0) continue; // half-plane only: (-dx,-dy) is the same repeat
      // Repeats shorter than a few blur radii "match" in any smooth or blurred-noise image
      if (dx * dx + dy * dy < minRepeat * minRepeat) continue;
      const v = acAt(dx, dy);
      if (v < 0.2) continue;
      let isMax = true;
      for (let ny = -1; ny <= 1 && isMax; ny++) {
        for (let nx = -1; nx <= 1; nx++) {
          if ((nx || ny) && acAt(dx + nx, dy + ny) > v) { isMax = false; break; }
        }
      }
      if (!isMax) continue;
      const half = acAt(Math.round(dx / 2), Math.round(dy / 2));
      if (v - half < 0.12) continue;
      peaks.push({ dx, dy, v, len: Math.hypot(dx, dy) });
    }
  }
  if (peaks.length < 2) return null;
  peaks.sort((p, q) => p.len - q.len);

  // Score each candidate lattice by how well tiling its single cell reproduces the whole sample
  // window (correlation between the real print and the tiled reconstruction). Half-periods
  // that only match locally because of a print's line symmetry reconstruct poorly and lose.
  let best = null;
  const limit = Math.min(peaks.length, 8);
  for (let i = 0; i < limit; i++) {
    for (let j = i + 1; j < limit; j++) {
      const a = peaks[i], b = peaks[j];
      const cross = a.dx * b.dy - a.dy * b.dx;
      if (Math.abs(cross) < 0.35 * a.len * b.len) continue; // (nearly) collinear
      const minX = Math.min(0, a.dx, b.dx, a.dx + b.dx), maxX = Math.max(0, a.dx, b.dx, a.dx + b.dx);
      const minY = Math.min(0, a.dy, b.dy, a.dy + b.dy), maxY = Math.max(0, a.dy, b.dy, a.dy + b.dy);
      const cellW = maxX - minX, cellH = maxY - minY;
      if (cellW > rw - 2 || cellH > rh - 2) continue;
      const lox = Math.floor((rw - cellW) / 2) - minX;
      const loy = Math.floor((rh - cellH) / 2) - minY;
      const cand = { ox: lox, oy: loy, ax: a.dx, ay: a.dy, bx: b.dx, by: b.dy };
      let sab = 0, saa = 0, sbb = 0, sa = 0, sb = 0, n = 0;
      for (let y = 0; y < rh; y += 2) {
        for (let x = 0; x < rw; x += 2) {
          const [sx, sy] = latticeSourcePixel(cand, x, y);
          if (sx < 0 || sy < 0 || sx >= rw || sy >= rh) continue;
          // Pixels inside the source cell map onto themselves: they prove nothing
          if (Math.abs(sx - x) + Math.abs(sy - y) < minRepeat) continue;
          const va = lum[y * rw + x];
          const vb = lum[sy * rw + sx];
          sab += va * vb; saa += va * va; sbb += vb * vb; sa += va; sb += vb; n++;
        }
      }
      if (n < 32) continue;
      const cov = sab / n - (sa / n) * (sb / n);
      const vA = saa / n - (sa / n) ** 2;
      const vB = sbb / n - (sb / n) ** 2;
      const score = vA > 1e-6 && vB > 1e-6 ? cov / Math.sqrt(vA * vB) : 0;
      if (!best || score > best.score) {
        best = { ox: rx0 + lox, oy: ry0 + loy, ax: a.dx, ay: a.dy, bx: b.dx, by: b.dy, score };
      }
    }
  }
  // Random blob/noise prints peak around 0.5; genuine flat-lay repeats score 0.65+
  if (!best || best.score < (options.minScore ?? 0.55)) return null;
  return best;
}

/**
 * Maps any atlas pixel into the lattice cell found by findPeriodicPatternTile, phase-locked to
 * the front panel (the pixel keeps its position modulo the lattice), and returns the source
 * pixel coordinates to copy from.
 */
export function latticeSourcePixel(tile, x, y) {
  const { ox, oy, ax, ay, bx, by } = tile;
  const det = ax * by - ay * bx;
  const dx = x - ox, dy = y - oy;
  const s = (dx * by - dy * bx) / det;
  const t = (ax * dy - ay * dx) / det;
  const fs = Math.floor(s), ft = Math.floor(t);
  return [
    Math.round(x - fs * ax - ft * bx),
    Math.round(y - fs * ay - ft * by),
  ];
}

/**
 * Builds a clean front-plus-back garment texture atlas from a processed transparent garment PNG.
 * When mappingStyle === "smart", aligns the front half row-by-row to the garment's clean
 * torso span (skipping narrow top hanger hooks/bars and wall triangles outside sloped shoulders),
 * while filling sleeves/collar/back with the extracted dominant garment fabric tone.
 */
export function buildGarmentAtlasPixels(img, options = {}) {
  const { width, height, data } = img;
  const dominant = options.dominantColor || extractDominantColor(img);
  const mirrorBack = options.mirrorBack ?? false;
  const mappingStyle = options.mappingStyle || "smart";
  const cutoutAlpha = Boolean(options.cutoutAlpha);
  const category = options.category || "";
  const neckStyle = options.neckStyle || "";
  const isBifurcatedBottom = ["pants", "jeans", "shorts"].includes(category);
  const isFlaredBottom = ["skirt", "dress"].includes(category);
  const preserveOpenNeck = cutoutAlpha || ["vneck", "scoop", "square", "strapless", "halter"].includes(neckStyle);

  const front = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const p = i * 4;
    const a = data[p + 3] / 255;
    front[p] = Math.round(data[p] * a + dominant[0] * (1 - a));
    front[p + 1] = Math.round(data[p + 1] * a + dominant[1] * (1 - a));
    front[p + 2] = Math.round(data[p + 2] * a + dominant[2] * (1 - a));
    front[p + 3] = 255;
  }

  // Dilate boundary pixels outward slightly to avoid any alpha halo seam
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) {
    mask[i] = data[i * 4 + 3] > 210 ? 1 : 0;
  }
  const dilated = new Uint8ClampedArray(front);
  for (let pass = 0; pass < 4; pass++) {
    const nextMask = mask.slice();
    const nextBuf = dilated.slice();
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const i = y * width + x;
        if (mask[i]) continue;
        let r = 0, g = 0, b = 0, cnt = 0;
        for (const nIdx of [i - 1, i + 1, i - width, i + width]) {
          if (mask[nIdx]) {
            const np = nIdx * 4;
            r += dilated[np];
            g += dilated[np + 1];
            b += dilated[np + 2];
            cnt++;
          }
        }
        if (cnt > 0) {
          const p = i * 4;
          nextBuf[p] = Math.round((r / cnt) * 0.75 + dominant[0] * 0.25);
          nextBuf[p + 1] = Math.round((g / cnt) * 0.75 + dominant[1] * 0.25);
          nextBuf[p + 2] = Math.round((b / cnt) * 0.75 + dominant[2] * 0.25);
          nextMask[i] = 1;
        }
      }
    }
    mask.set(nextMask);
    dilated.set(nextBuf);
  }

  // In "smart" mode, row-normalize the front half so upper shoulder wall triangles & top hangers
  // are excluded and the torso panel spans cleanly across [0..width)
  let smartFront = dilated;
  const frontAlpha = new Uint8ClampedArray(width * height).fill(255);
  if (cutoutAlpha) {
    for (let i = 0; i < width * height; i++) {
      frontAlpha[i] = data[i * 4 + 3] > 96 ? 255 : 0;
    }
  }
  if (mappingStyle === "smart") {
    const rowLeft = new Int32Array(height).fill(width);
    const rowRight = new Int32Array(height).fill(-1);
    let maxSpan = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (data[(y * width + x) * 4 + 3] > 180) {
          if (x < rowLeft[y]) rowLeft[y] = x;
          if (x > rowRight[y]) rowRight[y] = x;
        }
      }
      const sp = rowRight[y] - rowLeft[y] + 1;
      if (sp > maxSpan) maxSpan = sp;
    }

    // Find true garment shoulder top below any narrow top hanger hook/bar
    let topY = 0;
    const minShoulderSpan = Math.max(8, Math.floor(maxSpan * (cutoutAlpha ? 0.28 : 0.48)));
    for (let y = 0; y < Math.floor(height * 0.32); y++) {
      const sp = rowRight[y] - rowLeft[y] + 1;
      if (sp >= minShoulderSpan) {
        // Avoid triggering topY on a solid brown wooden hanger bar when cutoutAlpha is used
        if (cutoutAlpha && sp < maxSpan * 0.56) {
          let woodCount = 0;
          for (let kx = rowLeft[y]; kx <= rowRight[y]; kx += 2) {
            const kp = (y * width + kx) * 4;
            if (data[kp + 3] > 180 && data[kp] > data[kp + 1] + 8 && data[kp + 1] > data[kp + 2] + 4 && data[kp] - data[kp + 2] > 18) {
              woodCount++;
            }
          }
          if (woodCount * 2 > sp * 0.45) continue;
        }
        topY = y;
        break;
      }
    }

    // Compute longest contiguous foreground run center X in upper-mid torso so thin edge artifacts
    // (wall frames, plants) never pull stableCx off center.
    const midSpans = [];
    const midCenters = [];
    for (let y = Math.floor(height * 0.25); y <= Math.floor(height * 0.70); y++) {
      let bestLen = 0;
      let bestStart = 0;
      let curStart = -1;
      for (let x = 0; x <= width; x++) {
        const opaque = x < width && data[(y * width + x) * 4 + 3] > 180;
        if (opaque && curStart < 0) curStart = x;
        if (!opaque && curStart >= 0) {
          const len = x - curStart;
          if (len > bestLen) {
            bestLen = len;
            bestStart = curStart;
          }
          curStart = -1;
        }
      }
      if (bestLen > minShoulderSpan * 0.65) {
        midSpans.push(bestLen);
        midCenters.push(bestStart + bestLen * 0.5);
      }
    }
    midSpans.sort((a, b) => a - b);
    midCenters.sort((a, b) => a - b);
    const bodySpan = isBifurcatedBottom || isFlaredBottom
      ? Math.max(16, Math.round(maxSpan * 0.85))
      : midSpans.length > 0
        ? midSpans[midSpans.length >> 1]
        : Math.max(16, Math.round(maxSpan * 0.6));
    const stableCx = midCenters.length > 0 && !isBifurcatedBottom ? midCenters[midCenters.length >> 1] : width * 0.5;

    // Measure clean interior torso half-width scanning outward from center until hitting sleeve gaps/edges
    const halfSamples = [];
    const icx = Math.min(width - 1, Math.max(0, Math.round(stableCx)));
    for (let y = Math.floor(height * 0.48); y <= Math.floor(height * 0.84); y += Math.max(1, Math.floor(height / 80))) {
      if (data[(y * width + icx) * 4 + 3] <= 180) continue;
      let lx = icx;
      while (lx > 0 && data[(y * width + (lx - 1)) * 4 + 3] > 180) lx--;
      let rx = icx;
      while (rx < width - 1 && data[(y * width + (rx + 1)) * 4 + 3] > 180) rx++;
      halfSamples.push(Math.min(icx - lx, rx - icx));
    }
    halfSamples.sort((a, b) => a - b);
    let cleanTorsoReach = halfSamples.length > 0 ? halfSamples[Math.floor(halfSamples.length * 0.35)] : bodySpan * 0.34;
    let noOutstretchedSleeves = !isBifurcatedBottom && !isFlaredBottom && maxSpan <= Math.max(24, cleanTorsoReach * 2 * 1.24);

    // If long/short sleeves hang flush beside the torso (solid pixels across whole width with a vertical
    // shadow fold at ~22..34% from center), detect those symmetric seam valleys so sleeves map to 3D arms
    // rather than smearing dark arm-gap shadows down the sides of the chest.
    if (!cutoutAlpha && !isBifurcatedBottom && !isFlaredBottom && noOutstretchedSleeves && maxSpan > 48) {
      const collarTestY = Math.min(height - 1, topY + Math.round((height - topY) * 0.05));
      const collarW = rowRight[collarTestY] >= rowLeft[collarTestY] ? rowRight[collarTestY] - rowLeft[collarTestY] + 1 : maxSpan;
      if (collarW < maxSpan * 0.58) {
        const yF0 = Math.floor(topY + (height - topY) * 0.25);
        const yF1 = Math.floor(topY + (height - topY) * 0.86);
        const yStep = Math.max(1, Math.floor((yF1 - yF0) / 24));
        const colLumStats = (cx) => {
          const vals = [];
          for (let yy = yF0; yy <= yF1; yy += yStep) {
            const p = (yy * width + cx) * 4;
            if (data[p + 3] > 200) {
              vals.push(0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2]);
            }
          }
          if (vals.length < 4) return null;
          vals.sort((a, b) => a - b);
          const sum = vals.reduce((acc, v) => acc + v, 0);
          return {
            mean: sum / vals.length,
            p25: vals[Math.floor(vals.length * 0.22)],
          };
        };
        let chestL = 0, chestCnt = 0;
        for (const df of [0.09, 0.13]) {
          const dPx = Math.round(df * maxSpan);
          for (const cx of [Math.max(0, icx - dPx), Math.min(width - 1, icx + dPx)]) {
            const st = colLumStats(cx);
            if (st) { chestL += st.mean; chestCnt++; }
          }
        }
        const meanChestLum = chestCnt > 0 ? chestL / chestCnt : 0;
        if (meanChestLum > 45) {
          let bestMinL = Infinity, bestOffL = 0;
          let bestMinR = Infinity, bestOffR = 0;
          const d0 = Math.max(6, Math.floor(maxSpan * 0.14));
          const d1 = Math.floor(maxSpan * 0.35);
          for (let d = d0; d <= d1; d++) {
            const lx = icx - d;
            const rx = icx + d;
            if (lx >= 0) {
              const st = colLumStats(lx);
              if (st && st.p25 < bestMinL) { bestMinL = st.p25; bestOffL = d; }
            }
            if (rx < width) {
              const st = colLumStats(rx);
              if (st && st.p25 < bestMinR) { bestMinR = st.p25; bestOffR = d; }
            }
          }
          if (
            (bestMinL < meanChestLum * 0.88 && bestMinR < meanChestLum * 0.88 && bestOffL > 0 && bestOffR > 0) ||
            Math.min(bestMinL, bestMinR) < meanChestLum * 0.72
          ) {
            // Walk inward from dark sleeve-fold trough past shadow borders (handles one-sided lighting too)
            let clearOffL = bestMinL < meanChestLum * 0.88 ? bestOffL : d1;
            if (bestMinL < meanChestLum * 0.88) {
              while (clearOffL > Math.round(maxSpan * 0.15)) {
                const st = colLumStats(Math.max(0, icx - clearOffL));
                if (st && st.p25 >= meanChestLum * 0.90 && st.mean >= meanChestLum * 0.945) break;
                clearOffL--;
              }
            }
            let clearOffR = bestMinR < meanChestLum * 0.88 ? bestOffR : d1;
            if (bestMinR < meanChestLum * 0.88) {
              while (clearOffR > Math.round(maxSpan * 0.15)) {
                const st = colLumStats(Math.min(width - 1, icx + clearOffR));
                if (st && st.p25 >= meanChestLum * 0.90 && st.mean >= meanChestLum * 0.945) break;
                clearOffR--;
              }
            }
            const seamReach = Math.max(Math.round(maxSpan * 0.15), Math.min(clearOffL, clearOffR) - 4);
            cleanTorsoReach = Math.min(cleanTorsoReach, seamReach);
            noOutstretchedSleeves = false;
          }
        }
      }
    }

    const torsoHalfTake = isBifurcatedBottom
      ? Math.max(8, Math.round(maxSpan * 0.47))
      : Math.max(8, Math.round(Math.min(cleanTorsoReach * 0.96, bodySpan * 0.45)));

    // Find bottom row where foreground stays cleanly present and free of stray beige/tan wall shadows
    let botY = height - 1;
    while (botY > topY + 12 && rowRight[botY] < rowLeft[botY]) botY--;
    if (botY >= height - 6 && botY - topY > 40) {
      botY -= Math.max(4, Math.round(height * 0.040));
    }
    const checkRad = Math.max(4, torsoHalfTake);
    const minBotY = topY + Math.max(16, Math.round((botY - topY) * 0.72));
    const isCoolOrNeutralDom = (dominant[0] - dominant[2]) < 24;
    const isStrongCoolDom = (dominant[2] - dominant[0]) >= 12;
    const solidThreshold = isBifurcatedBottom ? 0.25 : cutoutAlpha ? 0.42 : 0.996;
    while (botY > minBotY) {
      let solid = 0;
      let total = 0;
      for (let x = Math.max(0, icx - checkRad); x <= Math.min(width - 1, icx + checkRad); x++) {
        total++;
        const sp = (botY * width + x) * 4;
        if (data[sp + 3] <= 218) continue;
        if (isStrongCoolDom && data[sp] > data[sp + 2] + 4) {
          continue;
        }
        if (isCoolOrNeutralDom && data[sp] > data[sp + 1] + 7 && data[sp + 1] > data[sp + 2] + 7 && data[sp] - data[sp + 2] > 18) {
          continue;
        }
        solid++;
      }
      if (total > 0 && solid / total >= solidThreshold) break;
      botY--;
    }
    // Trim 1-3px dark bottom edge drop-shadow fringe on light/bright garments
    if (botY - topY > 60) {
      const domL = 0.2126 * dominant[0] + 0.7152 * dominant[1] + 0.0722 * dominant[2];
      if (domL > 120) {
        const upRow = Math.max(topY + 1, botY - 5);
        const avgRowLum = (yy) => {
          let s = 0, c = 0;
          for (let x = Math.max(0, rowLeft[yy]); x <= Math.min(width - 1, rowRight[yy]); x += 2) {
            const sp = (yy * width + x) * 4;
            if (data[sp + 3] > 200) {
              s += 0.2126 * data[sp] + 0.7152 * data[sp + 1] + 0.0722 * data[sp + 2];
              c++;
            }
          }
          return c > 0 ? s / c : domL;
        };
        const refLum = avgRowLum(upRow);
        for (let k = 0; k < 3 && botY > minBotY + 3; k++) {
          if (avgRowLum(botY) < refLum * 0.78) botY--;
          else break;
        }
      }
    }

    // Measure representative clean upper-chest reference tone across shoulder width (independently per chest side)
    const refY0 = Math.min(botY, topY + Math.round((botY - topY) * 0.155));
    const refY1 = Math.min(botY, topY + Math.round((botY - topY) * 0.220));
    const rawColR = new Float32Array(width);
    const rawColG = new Float32Array(width);
    const rawColB = new Float32Array(width);
    const rawColValid = new Uint8Array(width);
    for (let x = 0; x < width; x++) {
      const u = x / Math.max(1, width - 1);
      const sx = Math.min(width - 1, Math.max(0, Math.round(stableCx + (u - 0.5) * 2 * torsoHalfTake)));
      let cr = 0, cg = 0, cb = 0, cnt = 0;
      if (Math.abs(u - 0.5) >= 0.12) {
        for (let sy = refY0; sy <= refY1; sy += 2) {
          const sp = (sy * width + sx) * 4;
          if (data[sp + 3] > 210) {
            cr += dilated[sp];
            cg += dilated[sp + 1];
            cb += dilated[sp + 2];
            cnt++;
          }
        }
      }
      if (cnt > 0) {
        rawColR[x] = cr / cnt;
        rawColG[x] = cg / cnt;
        rawColB[x] = cb / cnt;
        rawColValid[x] = 1;
      }
    }
    const colChestR = new Float32Array(width);
    const colChestG = new Float32Array(width);
    const colChestB = new Float32Array(width);
    const smoothRad = Math.max(8, Math.round(width * 0.10));
    const midX = Math.floor(width * 0.5);
    for (let x = 0; x < width; x++) {
      let sr = 0, sg = 0, sb = 0, wsum = 0;
      const sideMin = x < midX ? 0 : Math.floor(width * 0.54);
      const sideMax = x < midX ? Math.floor(width * 0.46) : width - 1;
      for (let kx = Math.max(sideMin, x - smoothRad); kx <= Math.min(sideMax, x + smoothRad); kx++) {
        if (!rawColValid[kx]) continue;
        const w = 1 - Math.abs(kx - x) / (smoothRad + 1);
        sr += rawColR[kx] * w;
        sg += rawColG[kx] * w;
        sb += rawColB[kx] * w;
        wsum += w;
      }
      if (wsum > 0) {
        colChestR[x] = sr / wsum;
        colChestG[x] = sg / wsum;
        colChestB[x] = sb / wsum;
      } else {
        colChestR[x] = dominant[0];
        colChestG[x] = dominant[1];
        colChestB[x] = dominant[2];
      }
    }
    const lBridge = Math.floor(width * 0.42);
    const rBridge = Math.min(width - 1, Math.ceil(width * 0.58));
    for (let x = lBridge + 1; x < rBridge; x++) {
      const f = (x - lBridge) / Math.max(1, rBridge - lBridge);
      colChestR[x] = colChestR[lBridge] * (1 - f) + colChestR[rBridge] * f;
      colChestG[x] = colChestG[lBridge] * (1 - f) + colChestG[rBridge] * f;
      colChestB[x] = colChestB[lBridge] * (1 - f) + colChestB[rBridge] * f;
    }

    smartFront = new Uint8ClampedArray(width * height * 4);
    const ySpan = Math.max(1, botY - topY);
    const uniformCutoutMap = cutoutAlpha && !isBifurcatedBottom;
    const uniformHalfTake = Math.min(width * 0.5, Math.max(torsoHalfTake, maxSpan * 0.502));
    const rowCxArr = new Float32Array(height);
    const rowHalfArr = new Float32Array(height);

    for (let y = 0; y < height; y++) {
      const sy = Math.min(botY, Math.max(topY, topY + Math.round((y / Math.max(1, height - 1)) * ySpan)));
      const rowSpan = rowRight[sy] - rowLeft[sy] + 1;
      const halfTake = isBifurcatedBottom
        ? (rowSpan > 0 ? Math.max(8, rowSpan * 0.49) : torsoHalfTake)
        : uniformCutoutMap
          ? uniformHalfTake
          : isFlaredBottom
            ? (rowSpan > 0 ? Math.max(torsoHalfTake, Math.min(maxSpan * 0.49, rowSpan * 0.47)) : torsoHalfTake)
            : noOutstretchedSleeves
              ? (rowSpan > 0 ? Math.max(torsoHalfTake, Math.min(maxSpan * 0.495, rowSpan * 0.490)) : torsoHalfTake)
              : torsoHalfTake;
      const rowCx = uniformCutoutMap
        ? stableCx
        : (isBifurcatedBottom || noOutstretchedSleeves) && rowSpan > 0
          ? (rowLeft[sy] + rowRight[sy]) * 0.5
          : stableCx;
      rowCxArr[y] = rowCx;
      rowHalfArr[y] = halfTake;

      // Locate left & right opaque boundaries along row `sy` for seamless horizontal gap bridging
      let rLeftOp = -1;
      let rRightOp = -1;
      if (!cutoutAlpha && rowSpan > 0) {
        for (let kx = Math.max(0, rowLeft[sy]); kx <= Math.min(width - 1, rowRight[sy]); kx++) {
          if (data[(sy * width + kx) * 4 + 3] >= 210) {
            if (rLeftOp < 0) rLeftOp = kx;
            rRightOp = kx;
          }
        }
      }

      for (let x = 0; x < width; x++) {
        const u = x / Math.max(1, width - 1);
        const sx = Math.min(width - 1, Math.max(0, Math.round(rowCx + (u - 0.5) * 2 * halfTake)));
        const sp = (sy * width + sx) * 4;
        const dp = (y * width + x) * 4;
        const rawAlpha = data[sp + 3];
        if (!cutoutAlpha && rawAlpha < 210 && rLeftOp >= 0) {
          // Above sloped shoulder/collar lines, sample clean chest fabric downward at the same X
          // first so narrow collar gaps never zoom or smear wooden hangers across upper shoulders.
          let downY = -1;
          if (y < height * 0.28) {
            const maxDown = Math.min(botY, sy + Math.max(12, Math.round(ySpan * 0.28)));
            const domLumScan = 0.2126 * dominant[0] + 0.7152 * dominant[1] + 0.0722 * dominant[2];
            for (let ky = sy + 1; ky <= maxDown; ky++) {
              const dpScan = (ky * width + sx) * 4;
              if (data[dpScan + 3] < 215) continue;
              const sr = dilated[dpScan], sg = dilated[dpScan + 1], sb = dilated[dpScan + 2];
              const sWood = (dominant[0] - dominant[2]) < 24 && (sr - sg) >= 12 && (sg - sb) >= 10 && (sr - sb) >= 24 && sr < 215;
              const sLum = 0.2126 * sr + 0.7152 * sg + 0.0722 * sb;
              const sDarkWell = domLumScan > 95 && sLum < domLumScan * 0.62;
              if (!sWood && !sDarkWell) {
                downY = ky;
                break;
              }
            }
          }
          if (downY >= 0) {
            const dpp = (downY * width + sx) * 4;
            smartFront[dp] = dilated[dpp];
            smartFront[dp + 1] = dilated[dpp + 1];
            smartFront[dp + 2] = dilated[dpp + 2];
          } else {
            // Bridge transparent neck cutout / armhole edge horizontally from real fabric pixels on the same row
            let lx = sx;
            while (lx > rLeftOp && data[(sy * width + lx) * 4 + 3] < 210) lx--;
            let rx = sx;
            while (rx < rRightOp && data[(sy * width + rx) * 4 + 3] < 210) rx++;
            const hasL = data[(sy * width + lx) * 4 + 3] >= 210;
            const hasR = data[(sy * width + rx) * 4 + 3] >= 210;
            if (hasL && hasR && rx > lx) {
              const blend = (sx - lx) / (rx - lx);
              const lp = (sy * width + lx) * 4;
              const rp = (sy * width + rx) * 4;
              smartFront[dp] = Math.round(dilated[lp] * (1 - blend) + dilated[rp] * blend);
              smartFront[dp + 1] = Math.round(dilated[lp + 1] * (1 - blend) + dilated[rp + 1] * blend);
              smartFront[dp + 2] = Math.round(dilated[lp + 2] * (1 - blend) + dilated[rp + 2] * blend);
            } else {
              const useX = hasL ? lx : rx;
              const up = (sy * width + useX) * 4;
              smartFront[dp] = dilated[up];
              smartFront[dp + 1] = dilated[up + 1];
              smartFront[dp + 2] = dilated[up + 2];
            }
          }
        } else {
          const a = rawAlpha / 255;
          smartFront[dp] = Math.round(dilated[sp] * a + dominant[0] * (1 - a));
          smartFront[dp + 1] = Math.round(dilated[sp + 1] * a + dominant[1] * (1 - a));
          smartFront[dp + 2] = Math.round(dilated[sp + 2] * a + dominant[2] * (1 - a));
        }
        smartFront[dp + 3] = 255;
        if (cutoutAlpha) {
          frontAlpha[y * width + x] = rawAlpha > 96 ? 255 : 0;
        }
      }
    }

    // Prune residual dark vertical sleeve-crease shadows sneaking onto outer torso side margins
    // without touching genuinely patterned high-frequency striped/plaid chest textures.
    const domLumPre = 0.2126 * dominant[0] + 0.7152 * dominant[1] + 0.0722 * dominant[2];
    if (!cutoutAlpha && !isBifurcatedBottom && domLumPre > 105) {
      let edgeSum = 0, edgeCnt = 0;
      const pX0 = Math.floor(width * 0.25), pX1 = Math.ceil(width * 0.39);
      const pY0 = Math.floor(height * 0.28), pY1 = Math.ceil(height * 0.72);
      for (let py = pY0; py < pY1 - 1; py += 2) {
        for (let px = pX0; px < pX1 - 1; px += 2) {
          const sp = (py * width + px) * 4;
          const spR = (py * width + px + 1) * 4;
          const spD = ((py + 1) * width + px) * 4;
          edgeSum += Math.abs(smartFront[sp] - smartFront[spR]) + Math.abs(smartFront[sp] - smartFront[spD]);
          edgeCnt++;
        }
      }
      const edgeAvg = edgeCnt > 12 ? edgeSum / edgeCnt : 0;
      if (edgeAvg < 14.5) {
        const yE0 = Math.floor(height * 0.06);
        const yE1 = height - 1;
        const sideCols = Math.max(6, Math.floor(width * 0.25));
        const cleanPad = Math.max(4, Math.round(width * 0.032));
        for (let y = yE0; y <= yE1; y++) {
          const refL = Math.min(width - 1, sideCols + cleanPad);
          const refR = Math.max(0, width - 1 - sideCols - cleanPad);
          const lpRef = (y * width + refL) * 4;
          const rpRef = (y * width + refR) * 4;
          const lLumRef = 0.2126 * smartFront[lpRef] + 0.7152 * smartFront[lpRef + 1] + 0.0722 * smartFront[lpRef + 2];
          const rLumRef = 0.2126 * smartFront[rpRef] + 0.7152 * smartFront[rpRef + 1] + 0.0722 * smartFront[rpRef + 2];
          let troughL = -1;
          for (let x = sideCols - 1; x >= 0; x--) {
            const dp = (y * width + x) * 4;
            const pLum = 0.2126 * smartFront[dp] + 0.7152 * smartFront[dp + 1] + 0.0722 * smartFront[dp + 2];
            if (lLumRef > 105 && pLum < lLumRef * 0.86) { troughL = x; break; }
          }
          if (troughL >= 0) {
            const cleanL = Math.min(width - 1, troughL + cleanPad);
            const clp = (y * width + cleanL) * 4;
            for (let x = 0; x <= cleanL; x++) {
              const dp = (y * width + x) * 4;
              smartFront[dp] = smartFront[clp];
              smartFront[dp + 1] = smartFront[clp + 1];
              smartFront[dp + 2] = smartFront[clp + 2];
            }
          }
          let troughR = -1;
          for (let x = width - sideCols; x < width; x++) {
            const dp = (y * width + x) * 4;
            const pLum = 0.2126 * smartFront[dp] + 0.7152 * smartFront[dp + 1] + 0.0722 * smartFront[dp + 2];
            if (rLumRef > 105 && pLum < rLumRef * 0.86) { troughR = x; break; }
          }
          if (troughR >= 0) {
            const cleanR = Math.max(0, troughR - cleanPad);
            const crp = (y * width + cleanR) * 4;
            for (let x = cleanR; x < width; x++) {
              const dp = (y * width + x) * 4;
              smartFront[dp] = smartFront[crp];
              smartFront[dp + 1] = smartFront[crp + 1];
              smartFront[dp + 2] = smartFront[crp + 2];
            }
          }
        }
      }
    }

    // Build neck-arch, inside-collar tag & wooden-hanger mask first (with same-row stripe bridging)
    const zoneH = Math.min(height, Math.max(16, Math.ceil(height * 0.24)));
    const domLum = 0.2126 * dominant[0] + 0.7152 * dominant[1] + 0.0722 * dominant[2];
    const rawMask = new Float32Array(width * zoneH);
    let archHits = 0;
    let woodHits = 0;
    let neckCutHits = 0;
    let tagHits = 0;

    for (let y = 0; y < zoneH; y++) {
      const yFrac = y / Math.max(1, height - 1);
      // Sample flanking upper-chest luminance outside label corridor for crisp tag detection
      let sideLumSum = 0;
      let sideCnt = 0;
      for (const sxu of [0.24, 0.29, 0.71, 0.76]) {
        const rx = Math.min(width - 1, Math.max(0, Math.round(sxu * (width - 1))));
        const rp = (y * width + rx) * 4;
        sideLumSum += 0.2126 * smartFront[rp] + 0.7152 * smartFront[rp + 1] + 0.0722 * smartFront[rp + 2];
        sideCnt++;
      }
      const rowFlankLum = sideCnt > 0 ? sideLumSum / sideCnt : domLum;

      for (let x = 0; x < width; x++) {
        const u = x / Math.max(1, width - 1);
        const dp = (y * width + x) * 4;
        const rr = smartFront[dp];
        const gg = smartFront[dp + 1];
        const bb = smartFront[dp + 2];
        const pxLum = 0.2126 * rr + 0.7152 * gg + 0.0722 * bb;

        const sx = Math.min(width - 1, Math.max(0, Math.round(rowCxArr[y] + (u - 0.5) * 2 * rowHalfArr[y])));
        const sy = Math.min(botY, Math.max(topY, topY + Math.round(yFrac * ySpan)));
        const srcAlpha = data[(sy * width + sx) * 4 + 3];

        const isWood =
          ((yFrac < 0.13 && u > 0.28 && u < 0.72) || (yFrac < 0.05 && u > 0.06 && u < 0.94)) &&
          isCoolOrNeutralDom &&
          rr < 215 &&
          gg < 175 &&
          (rr - gg) >= 12 &&
          (gg - bb) >= 10 &&
          (rr - bb) >= 24;
        const isDarkNeckWell =
          yFrac < 0.185 &&
          u > 0.25 &&
          u < 0.75 &&
          srcAlpha > 180 &&
          domLum > 95 &&
          pxLum < domLum * 0.78;
        const isInteriorNeckTag =
          yFrac < 0.195 &&
          u > 0.36 &&
          u < 0.64 &&
          srcAlpha > 180 &&
          ((rowFlankLum > 105 && pxLum < rowFlankLum * 0.66 && pxLum < domLum * 0.72) ||
            (domLum < 85 && pxLum > domLum + 55 && (Math.max(rr, gg, bb) - Math.min(rr, gg, bb)) < 22));
        const isNeckCutout =
          !cutoutAlpha &&
          yFrac < 0.115 &&
          u > 0.33 &&
          u < 0.67 &&
          srcAlpha < 215;
        const isTopRim = !cutoutAlpha && yFrac < 0.015;

        if (isWood) woodHits++;
        if (isNeckCutout) neckCutHits++;
        if (isInteriorNeckTag) tagHits++;
        if (isWood || isDarkNeckWell || isInteriorNeckTag) archHits++;
        if (isWood || isDarkNeckWell || isInteriorNeckTag || isNeckCutout || isTopRim) {
          rawMask[y * width + x] = 1.0;
        }
      }
    }

    if (archHits > 0 || neckCutHits > 0 || tagHits > 0) {
      const dilRad = woodHits > 6
        ? Math.max(2, Math.min(4, Math.round(Math.min(width, height) * 0.009)))
        : Math.max(2, Math.round(Math.min(width, height) * 0.008));
      const tmpMask = new Float32Array(width * zoneH);
      const softMask = new Float32Array(width * zoneH);
      for (let y = 0; y < zoneH; y++) {
        for (let x = 0; x < width; x++) {
          let best = 0;
          const x0 = Math.max(0, x - dilRad);
          const x1 = Math.min(width - 1, x + dilRad);
          for (let kx = x0; kx <= x1; kx++) {
            const v = rawMask[y * width + kx];
            if (v > 0) {
              const w = 1 - (Math.abs(kx - x) / (dilRad + 1)) * 0.55;
              if (w > best) best = w;
            }
          }
          tmpMask[y * width + x] = best;
        }
      }
      for (let y = 0; y < zoneH; y++) {
        for (let x = 0; x < width; x++) {
          let best = 0;
          const y0 = Math.max(0, y - dilRad);
          const y1 = Math.min(zoneH - 1, y + dilRad);
          for (let ky = y0; ky <= y1; ky++) {
            const v = tmpMask[ky * width + x];
            if (v > 0) {
              const w = v * (1 - (Math.abs(ky - y) / (dilRad + 1)) * 0.55);
              if (w > best) best = w;
            }
          }
          softMask[y * width + x] = Math.min(1, best);
        }
      }

      const smoothRange = (e0, e1, v) => {
        const t = Math.min(1, Math.max(0, (v - e0) / (e1 - e0)));
        return t * t * (3 - 2 * t);
      };

      const lRowRefX = Math.max(0, Math.floor(width * 0.22));
      const rRowRefX = Math.min(width - 1, Math.ceil(width * 0.78));
      const rowBridgeR = new Float32Array(zoneH);
      const rowBridgeG = new Float32Array(zoneH);
      const rowBridgeB = new Float32Array(zoneH);
      const rowBridgeR2 = new Float32Array(zoneH);
      const rowBridgeG2 = new Float32Array(zoneH);
      const rowBridgeB2 = new Float32Array(zoneH);
      const safeRowBase = Math.min(zoneH - 1, Math.floor(height * 0.175));
      for (let y = 0; y < zoneH; y++) {
        const syRef = y < Math.floor(height * 0.12) ? safeRowBase : y;
        const lp = (syRef * width + lRowRefX) * 4;
        const rp = (syRef * width + rRowRefX) * 4;
        rowBridgeR[y] = smartFront[lp];
        rowBridgeG[y] = smartFront[lp + 1];
        rowBridgeB[y] = smartFront[lp + 2];
        rowBridgeR2[y] = smartFront[rp];
        rowBridgeG2[y] = smartFront[rp + 1];
        rowBridgeB2[y] = smartFront[rp + 2];
      }

      for (let y = 0; y < zoneH; y++) {
        const yFrac = y / Math.max(1, height - 1);
        for (let x = 0; x < width; x++) {
          const u = x / Math.max(1, width - 1);
          let m = softMask[y * width + x];
          if (!cutoutAlpha && woodHits > 6 && (archHits > 12 || neckCutHits > 16) && domLum > 95) {
            const wLim = 0.23 * Math.max(0.28, 1.0 - smoothRange(0.04, 0.175, yFrac) * 0.72);
            const vArch = (1 - smoothRange(0.04, 0.175, yFrac)) * (1 - smoothRange(wLim * 0.45, wLim, Math.abs(u - 0.5)));
            m = Math.max(m, vArch);
          } else if (!cutoutAlpha && neckCutHits > 16 && domLum > 95) {
            const vArch = (1 - smoothRange(0.025, 0.105, yFrac)) * (1 - smoothRange(0.09, 0.18, Math.abs(u - 0.5)));
            m = Math.max(m, vArch);
          }
          if (m > 0.01) {
            const dp = (y * width + x) * 4;
            const w = Math.min(1, m);
            const rowF = smoothRange(0.24, 0.76, u);
            const brR = rowBridgeR[y] * (1 - rowF) + rowBridgeR2[y] * rowF;
            const brG = rowBridgeG[y] * (1 - rowF) + rowBridgeG2[y] * rowF;
            const brB = rowBridgeB[y] * (1 - rowF) + rowBridgeB2[y] * rowF;
            const bridgeDist = Math.hypot(brR - colChestR[x], brG - colChestG[x], brB - colChestB[x]);
            const useRowBridge = woodHits <= 4 && (cutoutAlpha || bridgeDist <= 24);
            const targetR = useRowBridge
              ? brR
              : domLum > 95 ? brR * 0.60 + colChestR[x] * 0.40 : dominant[0];
            const targetG = useRowBridge
              ? brG
              : domLum > 95 ? brG * 0.60 + colChestG[x] * 0.40 : dominant[1];
            const targetB = useRowBridge
              ? brB
              : domLum > 95 ? brB * 0.60 + colChestB[x] * 0.40 : dominant[2];
            const hn = (((x * 374761393 + y * 668265263) ^ 0x5bd1e995) >>> 0) % 256;
            const hDiff = (hn / 255 - 0.5) * (domLum > 95 ? 5.5 : 3.5);
            smartFront[dp] = clampByte(Math.round(smartFront[dp] * (1 - w) + (targetR + hDiff) * w));
            smartFront[dp + 1] = clampByte(Math.round(smartFront[dp + 1] * (1 - w) + (targetG + hDiff) * w));
            smartFront[dp + 2] = clampByte(Math.round(smartFront[dp + 2] * (1 - w) + (targetB + hDiff) * w));
          }
        }
      }
    }

    // For photo silhouette cutouts, also open enclosed ghost-mannequin inner neck cavities
    // (inside back collar + brand label above front collar rim) and trim protruding inside tags
    // so the wearer's real neck skin shows cleanly right down to the actual front collar trim.
    if (cutoutAlpha && (tagHits >= 3 || archHits >= 12)) {
      const scanX0 = Math.floor(width * 0.38);
      const scanX1 = Math.ceil(width * 0.62);
      // 1) Prune dark/paper interior tags sitting directly below an already-open neck sky gap
      const lookUpH = Math.max(4, Math.round(height * 0.065));
      for (let y = 1; y < zoneH; y++) {
        for (let x = scanX0; x <= scanX1; x++) {
          if (frontAlpha[y * width + x] < 128 || rawMask[y * width + x] < 0.8) continue;
          let openAbove = false;
          for (let ky = Math.max(0, y - lookUpH); ky < y; ky++) {
            if (frontAlpha[ky * width + x] < 128) {
              openAbove = true;
              break;
            }
          }
          if (openAbove) frontAlpha[y * width + x] = 0;
        }
      }

      // 2) Detect enclosed neck pocket bounded above by an opaque back collar bridge
      let topOpaqueCnt = 0;
      let topCheckCnt = 0;
      for (let y = Math.floor(height * 0.015); y <= Math.floor(height * 0.055); y++) {
        for (let x = Math.floor(width * 0.44); x <= Math.ceil(width * 0.56); x++) {
          topCheckCnt++;
          if (frontAlpha[y * width + x] > 128) topOpaqueCnt++;
        }
      }
      const enclosedTopBridge = topCheckCnt > 0 && topOpaqueCnt / topCheckCnt >= 0.72;
      if (enclosedTopBridge && tagHits >= 3) {
        let tagBotY = -1;
        for (let y = Math.floor(height * 0.04); y <= Math.floor(height * 0.165); y++) {
          let rowHits = 0;
          for (let x = scanX0; x <= scanX1; x++) {
            if (rawMask[y * width + x] >= 0.9) rowHits++;
          }
          if (rowHits >= 3) tagBotY = y;
        }
        if (tagBotY > Math.floor(height * 0.045)) {
          // Extend slightly below the dark letters onto any white/grey label card above the front collar
          let cavityBotY = tagBotY + Math.max(2, Math.round(height * 0.010));
          const maxCavY = Math.min(Math.floor(height * 0.155), tagBotY + Math.round(height * 0.032));
          const cScan0 = Math.floor(width * 0.42);
          const cScan1 = Math.ceil(width * 0.58);
          for (let y = tagBotY + 1; y <= maxCavY; y++) {
            let neutSum = 0;
            let cnt = 0;
            for (let x = cScan0; x <= cScan1; x += 2) {
              const sp = (y * width + x) * 4;
              const ch = Math.max(smartFront[sp], smartFront[sp + 1], smartFront[sp + 2]) -
                Math.min(smartFront[sp], smartFront[sp + 1], smartFront[sp + 2]);
              neutSum += ch;
              cnt++;
            }
            if (cnt > 0 && neutSum / cnt <= 14) {
              cavityBotY = y + Math.max(1, Math.round(height * 0.005));
            } else {
              break;
            }
          }
          cavityBotY = Math.min(Math.floor(height * 0.155), cavityBotY);

          const strapRow = Math.min(height - 1, Math.floor(height * 0.05));
          let outerL = -1;
          let outerR = -1;
          for (let x = 0; x < width; x++) {
            if (frontAlpha[strapRow * width + x] > 128) {
              if (outerL < 0) outerL = x;
              outerR = x;
            }
          }
          const outerLu = outerL >= 0 ? outerL / Math.max(1, width - 1) : 0.16;
          const outerRu = outerR >= 0 ? outerR / Math.max(1, width - 1) : 0.84;
          const neckLu = Math.max(0.24, Math.min(0.34, outerLu + 0.115));
          const neckRu = Math.min(0.76, Math.max(0.66, outerRu - 0.115));
          const midNeckU = (neckLu + neckRu) * 0.5;
          const halfNeckU = Math.max(0.12, (neckRu - neckLu) * 0.5);

          for (let y = 0; y <= cavityBotY; y++) {
            for (let x = 0; x < width; x++) {
              const u = x / Math.max(1, width - 1);
              const dU = Math.abs(u - midNeckU) / halfNeckU;
              if (dU >= 1.0) continue;
              const archCutY = cavityBotY * (1 - Math.pow(dU, 2.1));
              if (y <= archCutY) {
                frontAlpha[y * width + x] = 0;
              }
            }
          }
        }
      }
    }
  }

  // Inspect interior torso flanks & sleeves to detect genuine repeating fabric patterns
  let patternPatch = null;
  {
    const patW = Math.min(Math.max(18, Math.floor(width * 0.22)), 96);
    const patH = Math.min(Math.max(24, Math.floor(height * 0.30)), 128);
    const candidates = [
      [Math.floor(width * 0.14), Math.floor(height * 0.32)],
      [Math.max(0, width - patW - Math.floor(width * 0.14)), Math.floor(height * 0.32)],
      [Math.floor(width * 0.16), Math.floor(height * 0.52)],
    ];
    let bestStd = 0;
    let bestBox = null;
    for (const [cx0, cy0] of candidates) {
      if (cx0 + patW > width || cy0 + patH > height) continue;
      let sumL = 0, sumL2 = 0, sumRg = 0, sumRg2 = 0, cnt = 0;
      for (let py = cy0; py < cy0 + patH; py += 2) {
        for (let px = cx0; px < cx0 + patW; px += 2) {
          const p = (py * width + px) * 4;
          const r = smartFront[p], g = smartFront[p + 1], b = smartFront[p + 2];
          const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          const rg = r - g;
          sumL += l; sumL2 += l * l;
          sumRg += rg; sumRg2 += rg * rg;
          cnt++;
        }
      }
      if (cnt < 20) continue;
      const stdL = Math.sqrt(Math.max(0, sumL2 / cnt - (sumL / cnt) ** 2));
      const stdRg = Math.sqrt(Math.max(0, sumRg2 / cnt - (sumRg / cnt) ** 2));
      const score = stdL + stdRg * 0.85;
      if (score > bestStd) {
        bestStd = score;
        bestBox = { x0: cx0, y0: cy0, w: patW, h: patH };
      }
    }
    // Check edge texture frequency too so broad lighting gradients alone don't qualify as stripes/prints
    if (bestBox && bestStd > 11.5) {
      let edgeEnergy = 0, eCnt = 0;
      for (let py = bestBox.y0 + 1; py < bestBox.y0 + bestBox.h - 1; py += 2) {
        for (let px = bestBox.x0 + 1; px < bestBox.x0 + bestBox.w - 1; px += 2) {
          const p = (py * width + px) * 4;
          const pR = (py * width + px + 1) * 4;
          const pD = ((py + 1) * width + px) * 4;
          const dH = Math.abs(smartFront[p] - smartFront[pR]) + Math.abs(smartFront[p + 1] - smartFront[pR + 1]);
          const dV = Math.abs(smartFront[p] - smartFront[pD]) + Math.abs(smartFront[p + 1] - smartFront[pD + 1]);
          edgeEnergy += dH + dV;
          eCnt++;
        }
      }
      if (eCnt > 0 && edgeEnergy / eCnt > 9.0) {
        patternPatch = bestBox;
      }
    }
  }
  // Exact print repeat (if the pattern is periodic) for seamless back/sleeve/collar tiling
  const periodTile = patternPatch && !mirrorBack ? findPeriodicPatternTile(smartFront, width, height) : null;

  // Synthesize seamless high-pass cotton knit grain tile from the cleanest upper-chest / flank region
  // so back, sleeves, and crewneck collar inherit authentic photographed fabric color & micro-grain
  // without repeating 2D flat-lay wrinkle bands or stripes.
  const tileSize = 96;
  const grainR = new Float32Array(tileSize * tileSize);
  const grainG = new Float32Array(tileSize * tileSize);
  const grainB = new Float32Array(tileSize * tileSize);
  let sleeveBase = [dominant[0], dominant[1], dominant[2]];
  if (!patternPatch) {
    const winW = Math.min(tileSize, Math.max(12, Math.floor(width * 0.24)));
    const winH = Math.min(tileSize, Math.max(12, Math.floor(height * 0.24)));
    let bestScore = -1;
    let bestX0 = -1;
    let bestY0 = -1;
    let bestMeanR = dominant[0];
    let bestMeanG = dominant[1];
    let bestMeanB = dominant[2];
    const stepX = Math.max(4, Math.floor(winW * 0.30));
    const stepY = Math.max(4, Math.floor(winH * 0.30));

    for (let sy = Math.floor(height * 0.16); sy <= Math.max(0, Math.floor(height * 0.82) - winH); sy += stepY) {
      for (let sx = 0; sx <= width - winW; sx += stepX) {
        const uMid = (sx + winW * 0.5) / Math.max(1, width);
        const yMid = (sy + winH * 0.5) / Math.max(1, height);
        if (yMid < 0.65 && uMid > 0.32 && uMid < 0.68) continue;

        let matchCnt = 0;
        let totCnt = 0;
        let sumR = 0, sumG = 0, sumB = 0, sumL = 0, sumL2 = 0;
        for (let py = sy; py < sy + winH; py += 2) {
          for (let px = sx; px < sx + winW; px += 2) {
            const p = (py * width + px) * 4;
            const r = smartFront[p], g = smartFront[p + 1], b = smartFront[p + 2];
            const dist = Math.abs(r - dominant[0]) + Math.abs(g - dominant[1]) + Math.abs(b - dominant[2]);
            totCnt++;
            if (dist <= 66) {
              matchCnt++;
              sumR += r; sumG += g; sumB += b;
              const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
              sumL += l; sumL2 += l * l;
            }
          }
        }
        const matchFrac = totCnt > 0 ? matchCnt / totCnt : 0;
        if (matchFrac < 0.90) continue;
        const n = Math.max(1, matchCnt);
        const meanL = sumL / n;
        const stdL = Math.sqrt(Math.max(0, sumL2 / n - meanL * meanL));
        const upperBonus = yMid < 0.52 ? 0.8 : 0.0;
        // Favor smooth even fabric (low fold variance stdL ~ 1.5..5) over heavily wrinkled stripes
        const texScore = stdL >= 0.8 && stdL <= 6.5 ? 1.4 : stdL < 14 ? Math.max(0.4, 1.4 - (stdL - 6.5) * 0.12) : 0.2;
        const score = matchFrac * 10 + texScore + upperBonus;
        if (score > bestScore) {
          bestScore = score;
          bestX0 = sx;
          bestY0 = sy;
          bestMeanR = sumR / n;
          bestMeanG = sumG / n;
          bestMeanB = sumB / n;
        }
      }
    }

    let photoEnergy = 0;
    if (bestX0 >= 0) {
      sleeveBase = [
        Math.round(bestMeanR * 0.72 + dominant[0] * 0.28),
        Math.round(bestMeanG * 0.72 + dominant[1] * 0.28),
        Math.round(bestMeanB * 0.72 + dominant[2] * 0.28),
      ];
      // Sample clean window into tileSize x tileSize and subtract local 7x7 blur so
      // macro 2D wrinkle bands NEVER repeat horizontally down sleeves/back while fine cotton weave stays 100% crisp.
      const srcR = new Float32Array(tileSize * tileSize);
      const srcG = new Float32Array(tileSize * tileSize);
      const srcB = new Float32Array(tileSize * tileSize);
      for (let ty = 0; ty < tileSize; ty++) {
        const sy = bestY0 + (ty % winH);
        for (let tx = 0; tx < tileSize; tx++) {
          const sx = bestX0 + (tx % winW);
          const p = (sy * width + sx) * 4;
          const ti = ty * tileSize + tx;
          srcR[ti] = smartFront[p];
          srcG[ti] = smartFront[p + 1];
          srcB[ti] = smartFront[p + 2];
        }
      }
      const rawTileR = new Float32Array(tileSize * tileSize);
      const rawTileG = new Float32Array(tileSize * tileSize);
      const rawTileB = new Float32Array(tileSize * tileSize);
      for (let ty = 0; ty < tileSize; ty++) {
        for (let tx = 0; tx < tileSize; tx++) {
          let br = 0, bg = 0, bb = 0, cnt = 0;
          for (let dy = -3; dy <= 3; dy++) {
            const yy = Math.min(tileSize - 1, Math.max(0, ty + dy));
            for (let dx = -3; dx <= 3; dx++) {
              const xx = Math.min(tileSize - 1, Math.max(0, tx + dx));
              const si = yy * tileSize + xx;
              br += srcR[si]; bg += srcG[si]; bb += srcB[si];
              cnt++;
            }
          }
          const ti = ty * tileSize + tx;
          rawTileR[ti] = Math.max(-18, Math.min(18, (srcR[ti] - br / cnt) * 1.10));
          rawTileG[ti] = Math.max(-18, Math.min(18, (srcG[ti] - bg / cnt) * 1.10));
          rawTileB[ti] = Math.max(-18, Math.min(18, (srcB[ti] - bb / cnt) * 1.10));
        }
      }
      const halfT = tileSize >> 1;
      for (let ty = 0; ty < tileSize; ty++) {
        const wy = Math.sin((ty / tileSize) * Math.PI);
        const py = (ty + halfT) % tileSize;
        for (let tx = 0; tx < tileSize; tx++) {
          const wx = Math.sin((tx / tileSize) * Math.PI);
          const wA = wx * wy;
          const wB = 1.0 - wA;
          const px = (tx + halfT) % tileSize;
          const iA = ty * tileSize + tx;
          const iB = py * tileSize + px;
          const dr = rawTileR[iA] * wA + rawTileR[iB] * wB;
          const dg = rawTileG[iA] * wA + rawTileG[iB] * wB;
          const db = rawTileB[iA] * wA + rawTileB[iB] * wB;
          grainR[iA] = dr;
          grainG[iA] = dg;
          grainB[iA] = db;
          photoEnergy += Math.abs(dr) + Math.abs(dg) + Math.abs(db);
        }
      }
      photoEnergy /= (tileSize * tileSize * 3);
    }

    // Add subtle organic cotton knit fiber grain whenever source lacks fine micro-slub detail
    const domL = 0.2126 * dominant[0] + 0.7152 * dominant[1] + 0.0722 * dominant[2];
    const synthWeight = Math.max(0.20, Math.min(1.0, (2.2 - photoEnergy) / 2.0));
    const knitAmp = Math.max(1.8, Math.min(5.0, domL * 0.024 + 1.5)) * synthWeight;
    if (knitAmp > 0.25) {
      for (let ty = 0; ty < tileSize; ty++) {
        for (let tx = 0; tx < tileSize; tx++) {
          const slub1 = Math.sin(((tx * 2 + ty * 3) / tileSize) * Math.PI * 2 * 2) * 0.30;
          const slub2 = Math.cos(((tx * 5 - ty * 2) / tileSize) * Math.PI * 2 * 3) * 0.24;
          const hash1 = (((tx * 374761393 + ty * 668265263) ^ 0x5bd1e995) >>> 0) % 256;
          const hash2 = (((tx * 1274126177 - ty * 2971215073) ^ 0x27d4eb2d) >>> 0) % 256;
          const noise = ((hash1 / 255 - 0.5) * 0.72 + (hash2 / 255 - 0.5) * 0.52);
          const k = (slub1 + slub2 + noise) * knitAmp;
          const ti = ty * tileSize + tx;
          grainR[ti] += k;
          grainG[ti] += k * 0.99;
          grainB[ti] += k * 0.97;
        }
      }
    }
  }

  const sampleTile = (arr, x, y) => {
    const px = ((x % tileSize) + tileSize) % tileSize;
    const py = ((y % tileSize) + tileSize) % tileSize;
    return arr[py * tileSize + px];
  };

  // For cutout garments below the armpits (waist/ribs), extend solid opaque waist wrap cleanly
  // to the side seams so tapered flat-lay edges don't clip corner triangles at the hips.
  if (cutoutAlpha && !isBifurcatedBottom && !isFlaredBottom && width > 16) {
    const waistY0 = Math.floor(height * 0.48);
    const waistY1 = Math.floor(height * 0.96);
    for (let y = waistY0; y <= waistY1; y++) {
      let lOp = -1;
      let rOp = -1;
      for (let x = 0; x < width; x++) {
        if (frontAlpha[y * width + x] > 128) {
          if (lOp < 0) lOp = x;
          rOp = x;
        }
      }
      if (lOp >= 0 && rOp - lOp + 1 >= width * 0.56) {
        const edgeL = Math.min(rOp, lOp + 2);
        const edgeR = Math.max(lOp, rOp - 2);
        const lp = (y * width + edgeL) * 4;
        const rp = (y * width + edgeR) * 4;
        for (let x = 0; x < lOp; x++) {
          const dp = (y * width + x) * 4;
          smartFront[dp] = smartFront[lp];
          smartFront[dp + 1] = smartFront[lp + 1];
          smartFront[dp + 2] = smartFront[lp + 2];
          frontAlpha[y * width + x] = 255;
        }
        for (let x = rOp + 1; x < width; x++) {
          const dp = (y * width + x) * 4;
          smartFront[dp] = smartFront[rp];
          smartFront[dp + 1] = smartFront[rp + 1];
          smartFront[dp + 2] = smartFront[rp + 2];
          frontAlpha[y * width + x] = 255;
        }
      }
    }
  }

  // For cutout garments, measure top boundary per column (aligned in world +X with back UVs)
  // and scoop the center back neckline naturally rather than leaving a rectangular top wall.
  const colTopY = new Int32Array(width).fill(0);
  let backDropY = 0;
  if (cutoutAlpha) {
    for (let x = 0; x < width; x++) {
      let fy = height;
      for (let y = 0; y < Math.floor(height * 0.45); y++) {
        if (frontAlpha[y * width + x] > 128) {
          fy = y;
          break;
        }
      }
      colTopY[x] = fy;
    }
    let midCutSum = 0;
    let midCutCnt = 0;
    for (let x = Math.floor(width * 0.42); x <= Math.ceil(width * 0.58); x++) {
      midCutSum += colTopY[x];
      midCutCnt++;
    }
    const frontCenterCutY = midCutCnt > 0 ? midCutSum / midCutCnt : 0;
    if (frontCenterCutY > height * 0.035) {
      backDropY = Math.round(Math.min(height * 0.088, frontCenterCutY * 0.56));
    }

    // Dilate opaque cutout RGB 4px outward into transparent boundary pixels so bilinear WebGL
    // sampling along tank necklines & straps never creates a pale border halo.
    const dilMask = new Uint8Array(width * height);
    for (let i = 0; i < width * height; i++) {
      dilMask[i] = frontAlpha[i] > 128 ? 1 : 0;
    }
    for (let pass = 0; pass < 4; pass++) {
      const nextMask = dilMask.slice();
      const nextRgb = smartFront.slice();
      for (let y = 1; y < height - 1; y++) {
        for (let x = 1; x < width - 1; x++) {
          const i = y * width + x;
          if (dilMask[i]) continue;
          let r = 0, g = 0, b = 0, cnt = 0;
          for (const ni of [i - 1, i + 1, i - width, i + width]) {
            if (dilMask[ni]) {
              const np = ni * 4;
              r += smartFront[np]; g += smartFront[np + 1]; b += smartFront[np + 2]; cnt++;
            }
          }
          if (cnt > 0) {
            const dp = i * 4;
            nextRgb[dp] = Math.round(r / cnt);
            nextRgb[dp + 1] = Math.round(g / cnt);
            nextRgb[dp + 2] = Math.round(b / cnt);
            nextMask[i] = 1;
          }
        }
      }
      dilMask.set(nextMask);
      smartFront.set(nextRgb);
    }
  }

  // Composite [Front | Back] side by side (2*width x height)
  const outW = width * 2;
  const out = new Uint8ClampedArray(outW * height * 4);
  for (let y = 0; y < height; y++) {
    // Left half: front
    const fSrc = y * width * 4;
    const fDst = y * outW * 4;
    out.set(smartFront.subarray(fSrc, fSrc + width * 4), fDst);
    if (cutoutAlpha) {
      for (let x = 0; x < width; x++) {
        out[fDst + x * 4 + 3] = frontAlpha[y * width + x];
      }
    }

    // Minimal hem gradient so uploaded garment color matches 1:1 from chest to hem
    const yFrac = y / Math.max(1, height - 1);
    const hemFade = 1.0 - 0.016 * Math.pow(Math.max(0, (yFrac - 0.45) / 0.55), 1.35);

    // Track row opaque limits so upper back shoulder straps sample solid strap knit/stripes (not armhole voids)
    let rowSolL = Math.floor(width * 0.08);
    let rowSolR = Math.ceil(width * 0.92);
    if (cutoutAlpha) {
      let fL = -1;
      let fR = -1;
      for (let kx = 0; kx < width; kx++) {
        if (frontAlpha[y * width + kx] > 128) {
          if (fL < 0) fL = kx;
          fR = kx;
        }
      }
      if (fL >= 0) rowSolL = Math.max(rowSolL, fL + 1);
      if (fR >= 0) rowSolR = Math.min(rowSolR, fR - 1);
    }

    // Right half: back (either mirrored front, mirror-quilted pattern swatch, or real photographed cotton weave)
    for (let x = 0; x < width; x++) {
      const bDst = (y * outW + width + x) * 4;
      const u = x / Math.max(1, width - 1);
      let backA = 255;
      if (cutoutAlpha) {
        if (mirrorBack) {
          backA = frontAlpha[y * width + x];
        } else {
          const backScoopY = backDropY > 0 && Math.abs(u - 0.5) < 0.23
            ? Math.round(backDropY * (1 - Math.pow(Math.min(1, Math.abs(u - 0.5) / 0.23), 2.1)))
            : 0;
          const clearTopY = Math.max(colTopY[x], backScoopY);
          backA = y < clearTopY ? 0 : 255;
        }
      }

      if (mirrorBack) {
        const mSrc = (y * width + x) * 4;
        out[bDst] = smartFront[mSrc];
        out[bDst + 1] = smartFront[mSrc + 1];
        out[bDst + 2] = smartFront[mSrc + 2];
        out[bDst + 3] = backA;
      } else if (cutoutAlpha && frontAlpha[y * width + x] > 128 && Math.abs(u - 0.5) > 0.20) {
        // Carry exact shoulder strap, ruffle, and armhole trim pixels seamlessly onto outer back shoulders/sides
        const sSrc = (y * width + x) * 4;
        const uEdge = Math.abs(u - 0.5) * 2.0;
        const seamShade = hemFade * (1.0 - 0.020 * uEdge * uEdge);
        out[bDst] = clampByte(Math.round(smartFront[sSrc] * seamShade));
        out[bDst + 1] = clampByte(Math.round(smartFront[sSrc + 1] * seamShade));
        out[bDst + 2] = clampByte(Math.round(smartFront[sSrc + 2] * seamShade));
        out[bDst + 3] = backA;
      } else if (periodTile) {
        // Tile the exact print lattice, phase-locked to the front panel (same position modulo
        // the lattice), so checks, stripes and geometric prints continue seamlessly round the body.
        const [lsx, lsy] = latticeSourcePixel(periodTile, x, y);
        const sx = Math.min(width - 1, Math.max(0, lsx));
        const sy = Math.min(height - 1, Math.max(0, lsy));
        const tSrc = (sy * width + sx) * 4;
        const uEdge = Math.abs(u - 0.5) * 2.0;
        const seamShade = hemFade * (1.0 - 0.020 * uEdge * uEdge);
        out[bDst] = clampByte(Math.round(smartFront[tSrc] * seamShade));
        out[bDst + 1] = clampByte(Math.round(smartFront[tSrc + 1] * seamShade));
        out[bDst + 2] = clampByte(Math.round(smartFront[tSrc + 2] * seamShade));
        out[bDst + 3] = backA;
      } else if (patternPatch) {
        // Synthesize patterned/striped back cleanly from outer flank bands on the SAME row y
        // (avoids bullseye tile swirls and aligns horizontal/vertical stripes seamlessly around side seams).
        const halfLen = Math.max(1, Math.floor(width * 0.24));
        const rx = x <= width * 0.5
          ? x
          : (width - 1 - x);
        const tileStep = rx % (halfLen * 2);
        const flankOff = tileStep < halfLen ? tileStep : (halfLen * 2 - 1 - tileStep);
        const srcL = Math.min(Math.floor(width * 0.44), Math.max(0, rowSolL + (flankOff % Math.max(1, Math.floor(width * 0.20)))));
        const srcR = Math.max(Math.ceil(width * 0.56), Math.min(width - 1, rowSolR - (flankOff % Math.max(1, Math.floor(width * 0.20)))));
        const tMid = Math.min(1, Math.max(0, (u - 0.42) / 0.16));
        const spineW = tMid * tMid * (3 - 2 * tMid);
        const pL = (y * width + srcL) * 4;
        const pR = (y * width + srcR) * 4;
        const pr = smartFront[pL] * (1 - spineW) + smartFront[pR] * spineW;
        const pg = smartFront[pL + 1] * (1 - spineW) + smartFront[pR + 1] * spineW;
        const pb = smartFront[pL + 2] * (1 - spineW) + smartFront[pR + 2] * spineW;
        const uEdge = Math.abs(u - 0.5) * 2.0;
        const seamShade = hemFade * (1.0 - 0.020 * uEdge * uEdge);
        out[bDst] = clampByte(Math.round(pr * seamShade));
        out[bDst + 1] = clampByte(Math.round(pg * seamShade));
        out[bDst + 2] = clampByte(Math.round(pb * seamShade));
        out[bDst + 3] = backA;
      } else {
        const uEdge = Math.abs(x / Math.max(1, width - 1) - 0.5) * 2.0;
        const seamShade = hemFade * (1.0 - 0.025 * uEdge * uEdge);
        out[bDst] = clampByte(Math.round(sleeveBase[0] * seamShade + sampleTile(grainR, x, y)));
        out[bDst + 1] = clampByte(Math.round(sleeveBase[1] * seamShade + sampleTile(grainG, x, y)));
        out[bDst + 2] = clampByte(Math.round(sleeveBase[2] * seamShade + sampleTile(grainB, x, y)));
        out[bDst + 3] = backA;
      }
    }
  }

  return { width: outW, height, data: out, dominantColor: dominant };
}

/**
 * Generates photo-derived tangent-space normal relief and roughness modulation maps
 * directly from the uploaded garment atlas so seams, buttons, plackets, collar edges,
 * pocket flaps, and real cloth folds respond physically to 3D studio lighting.
 */
export function buildGarmentReliefMaps(atlasImg, options = {}) {
  const { width, height, data } = atlasImg;
  const n = width * height;
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    lum[i] = (0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2]) / 255;
  }

  // Separable box blur helper for multi-scale relief without O(r^2) cost
  const boxBlur = (src, rad) => {
    const tmp = new Float32Array(n);
    const dst = new Float32Array(n);
    const win = rad * 2 + 1;
    for (let y = 0; y < height; y++) {
      const rowOff = y * width;
      let acc = 0;
      for (let k = -rad; k <= rad; k++) {
        acc += src[rowOff + Math.min(width - 1, Math.max(0, k))];
      }
      for (let x = 0; x < width; x++) {
        tmp[rowOff + x] = acc / win;
        const xAdd = Math.min(width - 1, x + rad + 1);
        const xSub = Math.max(0, x - rad);
        acc += src[rowOff + xAdd] - src[rowOff + xSub];
      }
    }
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let k = -rad; k <= rad; k++) {
        acc += tmp[Math.min(height - 1, Math.max(0, k)) * width + x];
      }
      for (let y = 0; y < height; y++) {
        dst[y * width + x] = acc / win;
        const yAdd = Math.min(height - 1, y + rad + 1);
        const ySub = Math.max(0, y - rad);
        acc += tmp[yAdd * width + x] - tmp[ySub * width + x];
      }
    }
    return dst;
  };

  const broadRad = Math.max(6, Math.min(22, Math.round(height * 0.055)));
  const lDetail = boxBlur(lum, 1);
  const lFold = boxBlur(lum, 3);
  const lBroad = boxBlur(lum, broadRad);

  const relief = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    relief[i] = (lFold[i] - lBroad[i]) * 0.62 + (lDetail[i] - lFold[i]) * 0.48;
  }

  const strength = options.strength ?? 0.75;
  const normalData = new Uint8ClampedArray(n * 4);
  const roughnessData = new Uint8ClampedArray(n * 4);

  for (let y = 0; y < height; y++) {
    const ym = Math.max(0, y - 1);
    const yp = Math.min(height - 1, y + 1);
    for (let x = 0; x < width; x++) {
      const xm = Math.max(0, x - 1);
      const xp = Math.min(width - 1, x + 1);
      const i = y * width + x;
      const p = i * 4;

      const dX = relief[y * width + xp] - relief[y * width + xm];
      const dY = relief[yp * width + x] - relief[ym * width + x];
      // Damp extreme sharp graphic ink edges so logos don't look stamped in metal while folds & seams shine
      const inkStep = Math.abs(lum[y * width + xp] - lum[y * width + xm]) + Math.abs(lum[yp * width + x] - lum[ym * width + x]);
      const damp = inkStep > 0.28 ? 0.36 : 1.0;

      const gx = -dX * strength * damp;
      const gy = -dY * strength * damp;
      const len = Math.hypot(gx, gy, 1.0) || 1.0;
      const nx = gx / len;
      const ny = gy / len;
      const nz = 1.0 / len;

      normalData[p] = clampByte(Math.round((nx * 0.5 + 0.5) * 255));
      normalData[p + 1] = clampByte(Math.round((ny * 0.5 + 0.5) * 255));
      normalData[p + 2] = clampByte(Math.round((nz * 0.5 + 0.5) * 255));
      normalData[p + 3] = 255;

      // Recessed folds/seams get slightly more matte AO roughness, raised ridges/buttons catch soft specular
      const foldBias = Math.max(-0.18, Math.min(0.18, -relief[i] * 0.95));
      const roughByte = clampByte(Math.round((0.80 + foldBias) * 255));
      roughnessData[p] = roughByte;
      roughnessData[p + 1] = roughByte;
      roughnessData[p + 2] = roughByte;
      roughnessData[p + 3] = 255;
    }
  }

  return { width, height, normalData, roughnessData };
}

/**
 * Full pipeline orchestrator operating on pixel buffers.
 */
export function processImageBuffer(rawImg, options = {}) {
  const mode = options.mode || "clothing"; // "clothing" | "fabric"
  const removeBg = mode === "clothing" ? (options.removeBackground ?? true) : false;
  const autoCrop = mode === "clothing" ? (options.autoCrop ?? true) : false;

  let working = {
    width: rawImg.width,
    height: rawImg.height,
    data: new Uint8ClampedArray(rawImg.data),
  };
  let borderInfo = analyzeBorderBackground(working);
  let removedRatio = 0;

  if (removeBg) {
    const seg = removeBackgroundPixels(working, options);
    working = { width: seg.width, height: seg.height, data: seg.data };
    borderInfo = seg.borderInfo;
    removedRatio = seg.removedRatio;
  }

  let cropBox = { x: 0, y: 0, width: working.width, height: working.height };
  if (autoCrop) {
    const cropped = cropToForegroundPixels(working, options.cropPaddingRatio ?? 0.03, {
      topCropRatio: options.topCropRatio ?? 0,
      autoTrimHanger: options.autoTrimHanger ?? true,
    });
    working = { width: cropped.width, height: cropped.height, data: cropped.data };
    cropBox = cropped.cropBox;
  } else if ((options.topCropRatio ?? 0) > 0) {
    const cropped = cropToForegroundPixels(working, 0, {
      topCropRatio: options.topCropRatio,
      autoTrimHanger: false,
    });
    working = { width: cropped.width, height: cropped.height, data: cropped.data };
    cropBox = cropped.cropBox;
  }

  const enhanced = enhanceGarmentPixels(working, options);
  const dominantColor = extractDominantColor(enhanced);

  return {
    processed: enhanced,
    dominantColor,
    borderInfo,
    removedRatio,
    cropBox,
  };
}

/**
 * Browser helper: converts an HTMLImageElement / ImageBitmap into a scaled ImageData-like
 * buffer (capped at maxDim for responsive real-time processing) and exports PNG Data URLs.
 */
export function imageElementToBuffer(imgEl, maxDim = 960) {
  const natW = imgEl.naturalWidth || imgEl.width;
  const natH = imgEl.naturalHeight || imgEl.height;
  const scale = Math.min(1, maxDim / Math.max(natW, natH));
  const w = Math.max(1, Math.round(natW * scale));
  const h = Math.max(1, Math.round(natH * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(imgEl, 0, 0, w, h);
  const id = ctx.getImageData(0, 0, w, h);
  return { width: w, height: h, data: id.data };
}

export function bufferToCanvas(buf) {
  const canvas = document.createElement("canvas");
  canvas.width = buf.width;
  canvas.height = buf.height;
  const ctx = canvas.getContext("2d");
  const id = new ImageData(new Uint8ClampedArray(buf.data), buf.width, buf.height);
  ctx.putImageData(id, 0, 0);
  return canvas;
}

export function bufferToPngDataUrl(buf) {
  return bufferToCanvas(buf).toDataURL("image/png");
}
