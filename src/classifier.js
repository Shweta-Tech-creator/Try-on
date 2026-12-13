/**
 * Non-AI deterministic garment & fabric classifier.
 * Combines explicit filename keyword matching with classical silhouette shape
 * descriptors (aspect ratio, sleeve width, center-bottom leg bifurcation, color hue).
 * Always surfaces transparent reasoning and honest confidence levels so the user
 * can confirm or override via the manual category dropdown.
 */

const FILENAME_RULES = [
  { category: "tshirt", patterns: ["t-shirt", "tshirt", "t_shirt", "tee", "crewneck", "polo"] },
  { category: "hoodie", patterns: ["hoodie", "sweatshirt", "pullover", "fleece"] },
  { category: "jacket", patterns: ["jacket", "moto", "blazer", "coat", "outerwear", "denim_jacket", "parka", "bomber", "cardigan", "bolero", "shrug", "vest"] },
  { category: "shirt", patterns: ["shirt", "blouse", "oxford", "button", "flannel", "tunic", "kurti", "kurta"] },
  { category: "jeans", patterns: ["jeans", "jean", "denim"] },
  { category: "pants", patterns: ["pants", "pant", "trouser", "trousers", "chino", "slacks", "jogger", "legging"] },
  { category: "shorts", patterns: ["shorts", "short", "bermuda", "hotpants"] },
  { category: "skirt", patterns: ["skirt", "miniskirt", "maxi_skirt", "pleated"] },
  { category: "dress", patterns: ["dress", "gown", "sundress", "maxi", "midi", "frock", "jumpsuit"] },
  { category: "tshirt", patterns: ["crop_top", "crop top", "croptop", "cropped", "crop", "tank_top", "tank", "camisole", "cami", "bralette", "bandeau", "tube_top", "tube", "halter", "corset", "bodysuit", "top"] },
];

const FABRIC_KEYWORDS = [
  "fabric", "textile", "swatch", "pattern", "cloth", "weave", "plaid",
  "tartan", "floral", "stripe", "striped", "linen", "silk", "cotton", "texture",
];

function matchFilename(filename = "") {
  const clean = filename.toLowerCase().replace(/[^a-z0-9]+/g, " ");
  const padded = ` ${clean} `;

  // Check fabric words first
  for (const kw of FABRIC_KEYWORDS) {
    if (padded.includes(` ${kw} `)) {
      return { isFabricCue: true, keyword: kw };
    }
  }

  // Check longer/more specific patterns first (e.g. t-shirt before shirt!)
  for (const rule of FILENAME_RULES) {
    for (const pat of rule.patterns) {
      const normalizedPat = pat.replace(/[^a-z0-9]+/g, " ").trim();
      if (padded.includes(` ${normalizedPat} `)) {
        return { category: rule.category, keyword: pat };
      }
    }
  }

  return null;
}

/**
 * Measures classical foreground silhouette geometry on a cropped transparent PNG buffer.
 */
export function extractSilhouetteFeatures(img) {
  const { width, height, data } = img;
  if (width < 4 || height < 4) {
    return {
      aspect: 1,
      apexWidthRatio: 1,
      topWidthRatio: 1,
      upperWidthRatio: 1,
      midWidthRatio: 1,
      lowerWidthRatio: 1,
      legGapRatio: 0,
      sideSleeveGapRatio: 0,
      shoulderFlareRatio: 1,
      denimRatio: 0,
    };
  }

  const rowMin = new Int32Array(height).fill(width);
  const rowMax = new Int32Array(height).fill(-1);
  let fgPixels = 0;
  let denimPixels = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      if (data[p + 3] <= 96) continue;
      if (x < rowMin[y]) rowMin[y] = x;
      if (x > rowMax[y]) rowMax[y] = x;
      fgPixels++;

      const r = data[p], g = data[p + 1], b = data[p + 2];
      // Indigo/blue denim heuristic: blue dominates red & moderate saturation
      if (b > r + 14 && b >= g && b > 45 && b < 210) {
        denimPixels++;
      }
    }
  }

  const bandSpan = (y0Frac, y1Frac) => {
    const y0 = Math.max(0, Math.floor(height * y0Frac));
    const y1 = Math.min(height - 1, Math.floor(height * y1Frac));
    let sum = 0;
    let cnt = 0;
    for (let y = y0; y <= y1; y++) {
      if (rowMax[y] >= rowMin[y]) {
        sum += (rowMax[y] - rowMin[y] + 1) / width;
        cnt++;
      }
    }
    return cnt > 0 ? sum / cnt : 0;
  };

  // Check lower-center vertical gap (distinguishes pants/jeans/shorts from skirts/dresses)
  const centerX0 = Math.floor(width * 0.44);
  const centerX1 = Math.ceil(width * 0.56);
  const lowerY0 = Math.floor(height * 0.62);
  const lowerY1 = Math.floor(height * 0.94);
  let centerEmptyRows = 0;
  let lowerActiveRows = 0;

  for (let y = lowerY0; y <= lowerY1; y++) {
    if (rowMax[y] - rowMin[y] < width * 0.15) continue;
    lowerActiveRows++;
    let centerFg = 0;
    for (let x = centerX0; x <= centerX1; x++) {
      if (data[(y * width + x) * 4 + 3] > 96) centerFg++;
    }
    if (centerFg <= (centerX1 - centerX0 + 1) * 0.18) {
      centerEmptyRows++;
    }
  }

  // Check side gaps between hanging sleeves and central torso (ignore small border notches < 6% width)
  const midY0 = Math.floor(height * 0.45);
  const midY1 = Math.floor(height * 0.88);
  const gapMinPx = Math.max(2, Math.floor(width * 0.025));
  const minRunPx = Math.max(4, Math.floor(width * 0.06));
  let sleeveGapRows = 0;
  let midActiveRows = 0;
  let soliditySum = 0;
  let solidityCnt = 0;

  for (let y = midY0; y <= midY1; y++) {
    const span = rowMax[y] - rowMin[y] + 1;
    if (span < width * 0.30) continue;
    let rowFg = 0;
    for (let x = rowMin[y]; x <= rowMax[y]; x++) {
      if (data[(y * width + x) * 4 + 3] > 96) rowFg++;
    }
    soliditySum += rowFg / span;
    solidityCnt++;

    let centerFg = 0;
    for (let x = centerX0; x <= centerX1; x++) {
      if (data[(y * width + x) * 4 + 3] > 96) centerFg++;
    }
    if (centerFg < (centerX1 - centerX0 + 1) * 0.25) continue;
    midActiveRows++;

    // Count substantial separated foreground blocks across row
    const segments = [];
    let segStart = -1;
    for (let x = rowMin[y]; x <= rowMax[y] + 1; x++) {
      const fg = x <= rowMax[y] && data[(y * width + x) * 4 + 3] > 96;
      if (fg && segStart < 0) segStart = x;
      if (!fg && segStart >= 0) {
        if (x - segStart >= minRunPx) {
          segments.push([segStart, x - 1]);
        }
        segStart = -1;
      }
    }
    let bigRuns = 0;
    for (let s = 0; s < segments.length; s++) {
      if (s === 0 || segments[s][0] - segments[s - 1][1] - 1 >= gapMinPx) {
        bigRuns++;
      }
    }
    if (bigRuns >= 2) sleeveGapRows++;
  }

  const apexWidthRatio = bandSpan(0.02, 0.08);
  const topWidthRatio = bandSpan(0.04, 0.16);
  const upperWidthRatio = bandSpan(0.18, 0.36);
  const midWidthRatio = bandSpan(0.45, 0.58);
  const lowerWidthRatio = bandSpan(0.75, 0.92);
  const sideSleeveGapRatio = midActiveRows > 0 ? sleeveGapRows / midActiveRows : 0;
  const midRowSolidity = solidityCnt > 0 ? soliditySum / solidityCnt : 1;
  const shoulderFlareRatio = apexWidthRatio > 0.05 ? upperWidthRatio / apexWidthRatio : 1;

  return {
    aspect: height / width,
    apexWidthRatio,
    topWidthRatio,
    upperWidthRatio,
    midWidthRatio,
    lowerWidthRatio,
    legGapRatio: lowerActiveRows > 0 ? centerEmptyRows / lowerActiveRows : 0,
    sideSleeveGapRatio,
    midRowSolidity,
    shoulderFlareRatio,
    denimRatio: fgPixels > 0 ? denimPixels / fgPixels : 0,
  };
}

/**
 * Analyses cropped foreground garment pixels + filename cues to infer
 * realistic 3D tailoring proportions (cropped/waist/regular/long hem,
 * sleeveless/cap/short/3/4/long sleeves, crew/scoop/vneck/square/strapless/halter/collar neck,
 * mini/knee/midi/maxi bottom lengths, and cutout edge preservation).
 */
export function analyzeGarmentSilhouette(img, { filename = "", category = "tshirt", features = null } = {}) {
  const clean = ` ${filename.toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
  const hasCue = (arr) => arr.some((k) => clean.includes(` ${k} `));

  const isBottom = ["pants", "jeans", "shorts", "skirt"].includes(category);
  let hemStyle = "regular";
  let hemY = null;
  let sleeveStyle = isBottom
    ? "none"
    : ["shirt", "hoodie", "jacket"].includes(category)
      ? "long"
      : "short";
  let neckStyle = isBottom
    ? "none"
    : ["shirt", "jacket"].includes(category)
      ? "collar"
      : category === "hoodie"
        ? "hoodie"
        : "crew";
  let neckDepth = 0.055;
  let neckWidth = 0.28;
  let bottomLength = "knee";
  let fitStyle = "regular";
  let cutoutAlpha = false;
  let collaredHangingShirt = false;

  const cueMicroCrop = hasCue(["micro crop", "bralette", "bandeau", "bikini", "bra top"]);
  const cueCrop = hasCue(["crop top", "crop", "cropped", "croptop", "midriff", "belly", "corset"]);
  const cueLongTop = hasCue(["tunic", "longline", "kurta", "kurti", "trench"]);

  const cueSleeveless = hasCue(["sleeveless", "tank", "camisole", "cami", "spaghetti", "bralette", "tube", "bandeau", "halter", "vest"]);
  const cueCapSleeve = hasCue(["cap sleeve"]);
  const cueShortSleeve = hasCue(["short sleeve", "t shirt", "tshirt", "tee", "polo"]);
  const cue34Sleeve = hasCue(["three quarter", "3 4"]);
  const cueLongSleeve = hasCue(["long sleeve"]);

  const cueStrapless = hasCue(["strapless", "tube", "bandeau", "off shoulder", "offshoulder"]);
  const cueHalter = hasCue(["halter"]);
  const cueVneck = hasCue(["v neck", "vneck"]);
  const cueScoop = hasCue(["scoop", "u neck"]);
  const cueSquare = hasCue(["square neck", "square"]);
  const cueCollar = hasCue(["collar", "polo", "oxford", "button", "blazer", "jacket"]);

  const cueMini = hasCue(["mini", "miniskirt", "micro", "hotpants"]);
  const cueMidi = hasCue(["midi"]);
  const cueMaxi = hasCue(["maxi", "ankle", "floor"]);
  const cueFitted = hasCue(["fitted", "slim", "tight", "bodycon", "ribbed", "corset", "crop", "tank", "cami"]);
  const cueRelaxed = hasCue(["oversized", "boxy", "relaxed", "loose", "baggy", "hoodie"]);
  const cueCutout = hasCue(["one shoulder", "asymmetric", "asymmetrical", "cutout", "tie front", "crisscross", "spaghetti", "halter"]);

  if (cueFitted) fitStyle = "fitted";
  else if (cueRelaxed) fitStyle = "relaxed";

  if (cueMicroCrop) {
    hemStyle = "micro_crop";
    hemY = 1.18;
  } else if (cueCrop) {
    hemStyle = "crop";
    hemY = 1.105;
  } else if (cueLongTop) {
    hemStyle = "long";
    hemY = 0.785;
  }

  if (cueSleeveless && !isBottom) sleeveStyle = "sleeveless";
  else if (cueCapSleeve && !isBottom) sleeveStyle = "cap";
  else if (cue34Sleeve && !isBottom) sleeveStyle = "three_quarter";
  else if (cueLongSleeve && !isBottom) sleeveStyle = "long";
  else if (cueShortSleeve && !isBottom) sleeveStyle = "short";

  if (cueStrapless && !isBottom) {
    neckStyle = "strapless";
    sleeveStyle = "sleeveless";
  } else if (cueHalter && !isBottom) {
    neckStyle = "halter";
    sleeveStyle = "sleeveless";
  } else if (cueVneck && !isBottom) {
    neckStyle = "vneck";
    neckDepth = 0.11;
  } else if (cueScoop && !isBottom) {
    neckStyle = "scoop";
    neckDepth = 0.085;
  } else if (cueSquare && !isBottom) {
    neckStyle = "square";
    neckDepth = 0.075;
  } else if (cueCollar && !isBottom) {
    neckStyle = "collar";
  }

  if (cueMini) bottomLength = "mini";
  else if (cueMidi) bottomLength = "midi";
  else if (cueMaxi) bottomLength = "maxi";

  if (cueCutout && !isBottom) cutoutAlpha = true;
  let hemShape = "straight";

  if (img && img.width >= 16 && img.height >= 16 && img.data) {
    const { width, height, data } = img;
    const rowMin = new Int32Array(height).fill(width);
    const rowMax = new Int32Array(height).fill(-1);
    const rowCount = new Int32Array(height);
    let maxSpan = 0;

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (data[(y * width + x) * 4 + 3] > 110) {
          if (x < rowMin[y]) rowMin[y] = x;
          if (x > rowMax[y]) rowMax[y] = x;
          rowCount[y]++;
        }
      }
      const sp = rowMax[y] - rowMin[y] + 1;
      if (sp > maxSpan) maxSpan = sp;
    }

    const isWoodBarRow = (y) => {
      const sp = rowMax[y] - rowMin[y] + 1;
      if (sp <= 0 || sp > maxSpan * 0.64) return false;
      let wood = 0;
      let op = 0;
      for (let x = rowMin[y]; x <= rowMax[y]; x += 2) {
        const p = (y * width + x) * 4;
        if (data[p + 3] <= 110) continue;
        op++;
        if (data[p] > data[p + 1] + 8 && data[p + 1] > data[p + 2] + 4 && data[p] - data[p + 2] > 18) wood++;
      }
      return op > 0 && wood / op > 0.42;
    };

    let topFgY = 0;
    const minTopSpan = Math.max(4, Math.floor(maxSpan * 0.24));
    for (let y = 0; y < Math.floor(height * 0.28); y++) {
      if (rowMax[y] - rowMin[y] + 1 >= minTopSpan) {
        if (y < Math.floor(height * 0.14) && isWoodBarRow(y)) continue;
        topFgY = y;
        break;
      }
    }
    let botFgY = height - 1;
    while (botFgY > topFgY + 6 && rowCount[botFgY] < Math.max(3, maxSpan * 0.10)) botFgY--;
    const garmentH = Math.max(1, botFgY - topFgY + 1);

    const midCenters = [];
    for (let y = Math.floor(topFgY + garmentH * 0.30); y <= Math.floor(topFgY + garmentH * 0.80); y++) {
      let bestLen = 0;
      let bestStart = 0;
      let curStart = -1;
      for (let x = 0; x <= width; x++) {
        const fg = x < width && data[(y * width + x) * 4 + 3] > 110;
        if (fg && curStart < 0) curStart = x;
        if (!fg && curStart >= 0) {
          const len = x - curStart;
          if (len > bestLen) {
            bestLen = len;
            bestStart = curStart;
          }
          curStart = -1;
        }
      }
      if (bestLen >= minTopSpan) {
        midCenters.push(bestStart + bestLen * 0.5);
      }
    }
    midCenters.sort((a, b) => a - b);
    const icx = Math.min(
      width - 1,
      Math.max(0, Math.round(midCenters.length > 0 ? midCenters[midCenters.length >> 1] : width * 0.5))
    );

    const coreSamples = [];
    for (let y = Math.floor(topFgY + garmentH * 0.34); y <= Math.floor(topFgY + garmentH * 0.80); y++) {
      if (data[(y * width + icx) * 4 + 3] > 110) {
        let lx = icx;
        while (lx > 0 && data[(y * width + (lx - 1)) * 4 + 3] > 110) lx--;
        let rx = icx;
        while (rx < width - 1 && data[(y * width + (rx + 1)) * 4 + 3] > 110) rx++;
        coreSamples.push(rx - lx + 1);
      } else if (rowCount[y] >= minTopSpan) {
        coreSamples.push(rowCount[y]);
      }
    }
    coreSamples.sort((a, b) => a - b);
    const coreTorsoWidth = Math.max(
      8,
      coreSamples.length > 0
        ? coreSamples[Math.floor(coreSamples.length * 0.62)]
        : Math.max(8, Math.round(maxSpan * 0.72))
    );

    let centerBotY = botFgY;
    const cRad = Math.max(3, Math.floor(coreTorsoWidth * 0.28));
    while (centerBotY > topFgY + Math.floor(garmentH * 0.35)) {
      let solid = 0;
      let tot = 0;
      for (let x = Math.max(0, icx - cRad); x <= Math.min(width - 1, icx + cRad); x++) {
        tot++;
        if (data[(centerBotY * width + x) * 4 + 3] > 110) solid++;
      }
      if (tot > 0 && solid / tot >= 0.38) break;
      centerBotY--;
    }

    const torsoH = Math.max(1, centerBotY - topFgY + 1);
    const torsoAspect = torsoH / coreTorsoWidth;
    const sideSleeveGapRatio = features?.sideSleeveGapRatio ?? 0;

    if (!isBottom) {
      const scanMaxY = Math.min(botFgY, topFgY + Math.floor(garmentH * 0.48));
      const findMinYInBand = (xLo, xHi) => {
        const lo = Math.max(0, Math.floor(xLo));
        const hi = Math.min(width - 1, Math.ceil(xHi));
        let bestY = scanMaxY;
        for (let x = lo; x <= hi; x++) {
          for (let y = topFgY; y <= scanMaxY; y++) {
            if (data[(y * width + x) * 4 + 3] > 110) {
              if (y < bestY) bestY = y;
              break;
            }
          }
        }
        return bestY;
      };

      const lStrapTop = findMinYInBand(icx - coreTorsoWidth * 0.44, icx - coreTorsoWidth * 0.16);
      const rStrapTop = findMinYInBand(icx + coreTorsoWidth * 0.16, icx + coreTorsoWidth * 0.44);
      const shoulderPeakTopY = Math.min(lStrapTop, rStrapTop);
      const asymRatio = Math.abs(lStrapTop - rStrapTop) / garmentH;

      let centerTopY = scanMaxY;
      const ncLo = Math.max(0, Math.floor(icx - coreTorsoWidth * 0.08));
      const ncHi = Math.min(width - 1, Math.ceil(icx + coreTorsoWidth * 0.08));
      for (let y = topFgY; y <= scanMaxY; y++) {
        let fg = 0;
        for (let x = ncLo; x <= ncHi; x++) {
          if (data[(y * width + x) * 4 + 3] > 110) fg++;
        }
        if (fg >= Math.max(2, (ncHi - ncLo + 1) * 0.45)) {
          centerTopY = y;
          break;
        }
      }

      const neckDropPx = Math.max(0, centerTopY - shoulderPeakTopY);
      const neckDropFrac = neckDropPx / torsoH;

      // Also inspect inside-back neck shadow/tag pocket below top collar arch on flat-lay photos
      let cavityDropPx = neckDropPx;
      {
        const flankLumSamples = [];
        for (let y = Math.floor(topFgY + garmentH * 0.24); y <= Math.floor(topFgY + garmentH * 0.45); y += 2) {
          for (const fxu of [0.24, 0.32, 0.68, 0.76]) {
            const rx = Math.min(width - 1, Math.max(0, Math.round(icx + (fxu - 0.5) * coreTorsoWidth)));
            const rp = (y * width + rx) * 4;
            if (data[rp + 3] > 180) {
              flankLumSamples.push(0.2126 * data[rp] + 0.7152 * data[rp + 1] + 0.0722 * data[rp + 2]);
            }
          }
        }
        const chestMeanLum = flankLumSamples.length > 0
          ? flankLumSamples.reduce((a, b) => a + b, 0) / flankLumSamples.length
          : 120;
        if (chestMeanLum > 95) {
          const nc0 = Math.max(0, Math.floor(icx - coreTorsoWidth * 0.14));
          const nc1 = Math.min(width - 1, Math.ceil(icx + coreTorsoWidth * 0.14));
          const maxTagScanY = Math.min(scanMaxY, shoulderPeakTopY + Math.floor(garmentH * 0.16));
          for (let y = centerTopY; y <= maxTagScanY; y++) {
            let darkPx = 0;
            let cntPx = 0;
            for (let x = nc0; x <= nc1; x++) {
              const p = (y * width + x) * 4;
              if (data[p + 3] <= 110) continue;
              cntPx++;
              const l = 0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2];
              if (l < chestMeanLum * 0.68) darkPx++;
            }
            if (cntPx > 0 && darkPx / cntPx >= 0.26) {
              cavityDropPx = Math.max(cavityDropPx, Math.min(y - shoulderPeakTopY, neckDropPx + Math.floor(garmentH * 0.045)));
            }
          }
        }
      }
      const effectiveNeckDropFrac = Math.max(neckDropFrac, cavityDropPx / torsoH);

      let topGapW = 0;
      let midGapW = 0;
      if (neckDropPx >= 4) {
        const measureCenterGapAt = (yy) => {
          const yClamped = Math.min(height - 1, Math.max(0, Math.round(yy)));
          let lx = icx;
          while (lx > Math.max(0, icx - coreTorsoWidth * 0.45) && data[(yClamped * width + lx) * 4 + 3] <= 110) lx--;
          let rx = icx;
          while (rx < Math.min(width - 1, icx + coreTorsoWidth * 0.45) && data[(yClamped * width + rx) * 4 + 3] <= 110) rx++;
          return Math.max(0, rx - lx);
        };
        topGapW = measureCenterGapAt(shoulderPeakTopY + neckDropPx * 0.25);
        midGapW = measureCenterGapAt(shoulderPeakTopY + neckDropPx * 0.70);
      }

      let maxUpperSpan = coreTorsoWidth;
      for (let y = Math.floor(topFgY + garmentH * 0.04); y <= Math.floor(topFgY + garmentH * 0.46); y++) {
        const sp = rowMax[y] - rowMin[y] + 1;
        if (sp > maxUpperSpan) maxUpperSpan = sp;
      }
      const overhangRatio = (maxUpperSpan - coreTorsoWidth) / coreTorsoWidth;

      let outerBotY = topFgY;
      const outThreshL = icx - coreTorsoWidth * 0.58;
      const outThreshR = icx + coreTorsoWidth * 0.58;
      for (let y = topFgY; y <= botFgY; y++) {
        if ((rowMin[y] <= outThreshL || rowMax[y] >= outThreshR) && rowMax[y] >= rowMin[y]) {
          outerBotY = y;
        }
      }
      const sleeveDropFrac = (outerBotY - topFgY) / Math.max(1, garmentH);

      // Detect button-down / collared shirts & jackets whose long sleeves hang flush beside the torso
      const collarBandY = Math.min(botFgY, Math.round(topFgY + garmentH * 0.055));
      const collarSpan = rowMax[collarBandY] >= rowMin[collarBandY] ? rowMax[collarBandY] - rowMin[collarBandY] + 1 : maxSpan;
      const shoulderBandY = Math.min(botFgY, Math.round(topFgY + garmentH * 0.26));
      const shoulderSpan = rowMax[shoulderBandY] >= rowMin[shoulderBandY] ? rowMax[shoulderBandY] - rowMin[shoulderBandY] + 1 : collarSpan;
      let centerCollarFg = 0;
      const ccLo = Math.max(0, Math.floor(icx - coreTorsoWidth * 0.12));
      const ccHi = Math.min(width - 1, Math.ceil(icx + coreTorsoWidth * 0.12));
      for (let x = ccLo; x <= ccHi; x++) {
        if (data[(collarBandY * width + x) * 4 + 3] > 110) centerCollarFg++;
      }
      const centerCollarCov = centerCollarFg / Math.max(1, ccHi - ccLo + 1);
      const isCollarApex =
        centerCollarCov >= 0.68 &&
        neckDropFrac < 0.06 &&
        collarSpan < coreTorsoWidth * 0.56 &&
        shoulderSpan >= collarSpan * 1.45;

      // Measure vertical internal shadow seams where flush hanging sleeves meet the torso body
      let symSleeveSeamScore = 0;
      {
        const yS0 = Math.floor(topFgY + garmentH * 0.34);
        const yS1 = Math.floor(topFgY + garmentH * 0.78);
        const yStep = Math.max(1, Math.floor((yS1 - yS0) / 28));
        let seamHits = 0;
        let seamRows = 0;
        const avgLumBand = (y, x0, x1) => {
          let sum = 0;
          let cnt = 0;
          for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(width - 1, Math.ceil(x1)); x += 2) {
            const p = (y * width + x) * 4;
            if (data[p + 3] > 180) {
              sum += 0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2];
              cnt++;
            }
          }
          return cnt > 0 ? sum / cnt : -1;
        };
        for (let y = yS0; y <= yS1; y += yStep) {
          const sp = rowMax[y] - rowMin[y] + 1;
          if (sp < maxSpan * 0.62) continue;
          const rL = rowMin[y];
          const chestL = avgLumBand(y, rL + sp * 0.34, rL + sp * 0.44);
          const chestR = avgLumBand(y, rL + sp * 0.56, rL + sp * 0.66);
          const seamL = avgLumBand(y, rL + sp * 0.17, rL + sp * 0.27);
          const seamR = avgLumBand(y, rL + sp * 0.73, rL + sp * 0.83);
          const slvL = avgLumBand(y, rL + sp * 0.05, rL + sp * 0.14);
          const slvR = avgLumBand(y, rL + sp * 0.86, rL + sp * 0.95);
          if (chestL > 35 && chestR > 35 && seamL > 0 && seamR > 0 && slvL > 0 && slvR > 0) {
            seamRows++;
            const dipL = (Math.min(chestL, slvL) - seamL) / Math.max(40, chestL);
            const dipR = (Math.min(chestR, slvR) - seamR) / Math.max(40, chestR);
            if (dipL >= 0.08 && dipR >= 0.08) seamHits++;
          }
        }
        symSleeveSeamScore = seamRows >= 5 ? seamHits / seamRows : 0;
      }
      // Measure outer sleeve column bottom extent when sleeves hang beside torso
      let cuffBotY = outerBotY;
      {
        const yCheckLo = Math.floor(topFgY + garmentH * 0.25);
        for (let y = botFgY; y >= yCheckLo; y--) {
          const sp = rowMax[y] - rowMin[y] + 1;
          if (sp >= maxSpan * 0.76) {
            cuffBotY = y;
            break;
          }
        }
      }
      const cuffDropFrac = (cuffBotY - topFgY) / Math.max(1, garmentH);
      const hasFlushHangingSleeves =
        (isCollarApex && (category === "shirt" || category === "jacket" || category === "hoodie" || asymRatio < 0.06)) ||
        (symSleeveSeamScore >= 0.32 && centerCollarCov >= 0.60 && neckDropFrac < 0.075);
      collaredHangingShirt = Boolean(hasFlushHangingSleeves && (isCollarApex || symSleeveSeamScore >= 0.32));

      if (!cueSleeveless && !cueCapSleeve && !cueShortSleeve && !cue34Sleeve && !cueLongSleeve && !cueStrapless && !cueHalter) {
        if (hasFlushHangingSleeves) {
          sleeveStyle = cuffDropFrac >= 0.72 || outerBotY >= topFgY + garmentH * 0.72 ? "long" : cuffDropFrac >= 0.56 ? "three_quarter" : "short";
        } else if (category === "jacket" || category === "hoodie") {
          if (overhangRatio < 0.16 && sideSleeveGapRatio < 0.06) {
            sleeveStyle = "sleeveless";
          } else {
            sleeveStyle = sleeveDropFrac < 0.78 && overhangRatio < 0.35 ? "three_quarter" : "long";
          }
        } else {
          if (overhangRatio < 0.28 && sideSleeveGapRatio < 0.08) {
            sleeveStyle = "sleeveless";
          } else if (sideSleeveGapRatio >= 0.09 || (overhangRatio >= 0.24 && sleeveDropFrac >= 0.68)) {
            sleeveStyle = sleeveDropFrac >= 0.84 ? "long" : "three_quarter";
          } else if (overhangRatio < 0.34 && sleeveDropFrac < 0.44) {
            sleeveStyle = "cap";
          } else {
            sleeveStyle = "short";
          }
        }
      }

      const effectiveTorsoAspect = hasFlushHangingSleeves
        ? torsoH / Math.max(8, Math.round(coreTorsoWidth * 0.64))
        : torsoAspect;
      if (category !== "dress" && !cueMicroCrop && !cueCrop && !cueLongTop) {
        if (effectiveTorsoAspect < 0.70) {
          hemStyle = "micro_crop";
          hemY = 1.18;
        } else if (effectiveTorsoAspect < 1.10) {
          hemStyle = "crop";
          const tCrop = Math.min(1, Math.max(0, (1.10 - effectiveTorsoAspect) / 0.40));
          hemY = Number((1.06 + tCrop * 0.095).toFixed(3));
        } else if (effectiveTorsoAspect < 1.36) {
          hemStyle = "waist";
          hemY = 1.008;
        } else if (effectiveTorsoAspect >= 1.74 && !hasFlushHangingSleeves) {
          hemStyle = "long";
          hemY = 0.785;
        } else {
          hemStyle = "regular";
          hemY = null;
        }
      } else if (cueCrop && effectiveTorsoAspect < 1.18) {
        const tCrop = Math.min(1, Math.max(0, (1.12 - effectiveTorsoAspect) / 0.46));
        hemY = Number((1.06 + tCrop * 0.095).toFixed(3));
      }

      if (!isBottom && centerBotY > topFgY + Math.floor(garmentH * 0.45)) {
        const edgeSideHem = (xLo, xHi) => {
          let deepest = topFgY;
          for (let x = Math.max(0, Math.floor(xLo)); x <= Math.min(width - 1, Math.ceil(xHi)); x += 2) {
            for (let y = centerBotY; y >= Math.floor(topFgY + garmentH * 0.45); y--) {
              if (data[(y * width + x) * 4 + 3] > 140) {
                if (y > deepest) deepest = y;
                break;
              }
            }
          }
          return deepest;
        };
        const lSideHem = edgeSideHem(icx - coreTorsoWidth * 0.44, icx - coreTorsoWidth * 0.30);
        const rSideHem = edgeSideHem(icx + coreTorsoWidth * 0.30, icx + coreTorsoWidth * 0.44);
        const avgSideHem = 0.5 * (lSideHem + rSideHem);
        if ((centerBotY - avgSideHem) / torsoH >= 0.032) {
          hemShape = "curved";
        }
      }

      if (!cueStrapless && !cueHalter && !cueVneck && !cueScoop && !cueSquare && !cueCollar) {
        const topEdgeY = Math.min(botFgY, topFgY + 2);
        const topEdgeToChestRatio = (rowMax[topEdgeY] - rowMin[topEdgeY] + 1) / Math.max(1, coreTorsoWidth);
        const veryTopY = Math.min(botFgY, Math.round(topFgY + garmentH * 0.025));
        let veryTopFg = 0;
        for (let x = Math.max(0, Math.floor(icx - coreTorsoWidth * 0.44)); x <= Math.min(width - 1, Math.ceil(icx + coreTorsoWidth * 0.44)); x++) {
          if (data[(veryTopY * width + x) * 4 + 3] > 110) veryTopFg++;
        }
        const veryTopCoverage = veryTopFg / Math.max(1, coreTorsoWidth * 0.88);
        const strapBandY = Math.min(botFgY, Math.round(shoulderPeakTopY + garmentH * 0.07));
        let topStrapFg = 0;
        for (let x = Math.max(0, Math.floor(icx - coreTorsoWidth * 0.48)); x <= Math.min(width - 1, Math.ceil(icx + coreTorsoWidth * 0.48)); x++) {
          if (data[(strapBandY * width + x) * 4 + 3] > 110) topStrapFg++;
        }
        const topCoverage = topStrapFg / Math.max(1, coreTorsoWidth * 0.96);
        const openNeckThresh = sleeveStyle === "sleeveless" ? 0.068 : 0.115;

        if ((isCollarApex || (hasFlushHangingSleeves && (category === "shirt" || category === "jacket"))) && (category === "shirt" || category === "jacket")) {
          neckStyle = "collar";
        } else if (sleeveStyle === "sleeveless" && effectiveNeckDropFrac < 0.045 && topEdgeToChestRatio >= 0.78 && veryTopCoverage >= 0.68 && topCoverage >= 0.74 && torsoAspect < 1.24) {
          neckStyle = "strapless";
          neckDepth = 0.12;
        } else if (sleeveStyle === "sleeveless" && effectiveNeckDropFrac < openNeckThresh && (veryTopCoverage < 0.68 || topEdgeToChestRatio < 0.78)) {
          // Sleeveless tank with distinct shoulder straps whose opaque back collar/label fills the inner loop:
          // render as a high collarbone scoop tank with over-shoulder straps rather than choking crew or strapless.
          neckStyle = "scoop";
          neckDepth = 0.056;
          neckWidth = 0.42;
        } else if (effectiveNeckDropFrac >= openNeckThresh) {
          const vRatio = topGapW > 0 ? midGapW / topGapW : 1.0;
          if (vRatio < 0.66 && neckDropFrac >= 0.10) {
            neckStyle = "vneck";
            neckDepth = Math.min(0.135, Math.max(0.068, neckDropFrac * 0.58));
          } else if (vRatio > 0.82 && midGapW > coreTorsoWidth * 0.30 && neckDropFrac >= 0.10) {
            neckStyle = "square";
            neckDepth = Math.min(0.105, Math.max(0.062, neckDropFrac * 0.54));
          } else {
            neckStyle = "scoop";
            const dropBasis = Math.max(neckDropFrac, Math.min(effectiveNeckDropFrac, neckDropFrac + 0.04));
            neckDepth = Math.min(0.108, Math.max(0.048, dropBasis * 0.52));
          }
          neckWidth = Math.min(0.62, Math.max(0.34, Math.max(topGapW, midGapW) / coreTorsoWidth));
        }
      }

      if (!cueFitted && !cueRelaxed && (hemStyle === "crop" || hemStyle === "micro_crop" || sleeveStyle === "sleeveless" || neckStyle === "strapless")) {
        fitStyle = "fitted";
      }

      if (!cueCutout) {
        const yStrap = Math.min(botFgY, Math.round(shoulderPeakTopY + garmentH * 0.08));
        let lWidth = 0;
        for (let x = Math.max(0, Math.floor(icx - coreTorsoWidth * 0.46)); x < icx; x++) {
          if (data[(yStrap * width + x) * 4 + 3] > 110) lWidth++;
        }
        const thinStrap = sleeveStyle === "sleeveless" && neckStyle !== "strapless" && lWidth > 1 && lWidth < coreTorsoWidth * 0.14;
        const sleevelessCutout = sleeveStyle === "sleeveless" && neckStyle !== "strapless";
        if (asymRatio > 0.085 || thinStrap || sleevelessCutout) {
          cutoutAlpha = true;
        }
      }

      if (category === "dress" && !cueMini && !cueMidi && !cueMaxi) {
        const dAsp = torsoH / coreTorsoWidth;
        if (dAsp < 1.76) bottomLength = "mini";
        else if (dAsp < 2.38) bottomLength = "knee";
        else if (dAsp < 2.90) bottomLength = "midi";
        else bottomLength = "maxi";
      }
    } else if (!cueMini && !cueMidi && !cueMaxi) {
      let waistWidth = 0;
      const wY0 = Math.floor(topFgY + garmentH * 0.04);
      const wY1 = Math.floor(topFgY + garmentH * 0.14);
      for (let y = wY0; y <= wY1; y++) {
        waistWidth = Math.max(waistWidth, rowMax[y] - rowMin[y] + 1);
      }
      const bAsp = garmentH / Math.max(8, waistWidth || coreTorsoWidth);
      if (category === "skirt") {
        if (bAsp < 1.06) bottomLength = "mini";
        else if (bAsp < 1.56) bottomLength = "knee";
        else if (bAsp < 2.15) bottomLength = "midi";
        else bottomLength = "maxi";
      } else if (category === "shorts") {
        bottomLength = bAsp < 0.92 ? "mini" : "knee";
      }
    }
  }

  const parts = [];
  if (hemStyle !== "regular") parts.push(hemStyle.replace("_", " "));
  if (!isBottom && sleeveStyle !== "none") {
    parts.push(sleeveStyle === "sleeveless" ? "sleeveless" : sleeveStyle.replace("_", "/") + " sleeve");
  }
  if (!isBottom && !["crew", "collar", "hoodie", "none"].includes(neckStyle)) parts.push(neckStyle);
  if (["skirt", "shorts", "dress"].includes(category)) parts.push(`${bottomLength} length`);
  const cutSummary = parts.join(" · ") || "standard cut";

  return {
    hemStyle,
    hemY,
    hemShape,
    sleeveStyle,
    neckStyle,
    neckDepth,
    neckWidth,
    bottomLength,
    fitStyle,
    cutoutAlpha,
    cutSummary,
    _collaredHangingShirt: collaredHangingShirt,
  };
}

function attachGarmentProfile(result, { filename, processedImage }) {
  if (!result || result.uploadKind !== "clothing") return result;
  let profile = analyzeGarmentSilhouette(processedImage, {
    filename,
    category: result.category,
    features: result.features || null,
  });
  let finalResult = result;
  if (
    profile._collaredHangingShirt &&
    (result.category === "tshirt" || (result.category === "dress" && (result.features?.aspect ?? 1.6) < 1.55)) &&
    result.confidence !== "high" &&
    !/t[-_ ]?shirt|\btee\b|dress|gown/i.test(filename || "")
  ) {
    finalResult = {
      ...result,
      category: "shirt",
      confidence: "medium",
      method: "collar + sleeve silhouette",
      reason: "Pointed collar apex and flush hanging sleeves indicate a tailored button-down shirt.",
    };
    profile = analyzeGarmentSilhouette(processedImage, {
      filename,
      category: "shirt",
      features: result.features || null,
    });
  }
  const { _collaredHangingShirt, ...cleanProfile } = profile;
  return { ...finalResult, profile: cleanProfile };
}

/**
 * Classifies an uploaded image into either "fabric" or one of the garment categories
 * using deterministic non-AI filename + silhouette rules.
 *
 * preferClothing: the user chose "Clothing Photo" mode. A garment photographed edge-to-edge
 * (sleeves/hem touching the frame) looks like a fabric swatch to the border heuristic; in that
 * case the silhouette is still analysed as clothing so sleeve length, neckline and hem are
 * detected instead of falling back to a generic template. Fabric filename keywords still win.
 */
export function classifyUploadedImage({ filename = "", processedImage, borderInfo, preferClothing = false }) {
  const fnMatch = matchFilename(filename);

  // 1. Fabric detection
  if (fnMatch?.isFabricCue) {
    return {
      uploadKind: "fabric",
      category: "tshirt",
      confidence: "high",
      method: "filename keyword",
      reason: `Filename contains "${fnMatch.keyword}", suggesting a fabric or pattern swatch.`,
      features: null,
    };
  }

  const edgeToEdgeGarment = Boolean(borderInfo?.likelyFabric && !fnMatch?.category && preferClothing);
  if (borderInfo?.likelyFabric && !fnMatch?.category && !preferClothing) {
    return {
      uploadKind: "fabric",
      category: "tshirt",
      confidence: "medium",
      method: "border texture analysis",
      reason: "Image fills all edges with non-uniform texture and no studio background, suggesting a fabric swatch.",
      features: null,
    };
  }

  const features = processedImage ? extractSilhouetteFeatures(processedImage) : null;
  const finish = (res) => {
    const out = attachGarmentProfile(res, { filename, processedImage });
    if (!edgeToEdgeGarment) return out;
    return {
      ...out,
      edgeToEdge: true,
      reason: `Garment fills the photo edge-to-edge; analysed as clothing (Clothing Photo mode). ${out.reason}`,
    };
  };

  // 2. Explicit filename match
  if (fnMatch?.category) {
    return finish({
      uploadKind: "clothing",
      category: fnMatch.category,
      confidence: "high",
      method: "filename + silhouette check",
      reason: `Matched filename token "${fnMatch.keyword}"${features ? ` (aspect ${features.aspect.toFixed(2)}, leg-split ${(features.legGapRatio * 100).toFixed(0)}%)` : ""}.`,
      features,
    });
  }

  // 3. Pure silhouette shape heuristics (honest low/medium confidence)
  if (!features) {
    return finish({
      uploadKind: "clothing",
      category: "tshirt",
      confidence: "low",
      method: "fallback default",
      reason: "Could not inspect silhouette pixels; defaulted to T-shirt. Please verify manually.",
      features: null,
    });
  }

  const {
    aspect,
    topWidthRatio,
    upperWidthRatio,
    midWidthRatio,
    lowerWidthRatio,
    legGapRatio,
    sideSleeveGapRatio,
    shoulderFlareRatio,
    denimRatio,
  } = features;

  // Lower garments with visible leg split between left & right legs
  if (legGapRatio >= 0.45) {
    if (aspect < 1.15) {
      return finish({
        uploadKind: "clothing",
        category: "shorts",
        confidence: "medium",
        method: "silhouette geometry",
        reason: `Compact aspect (${aspect.toFixed(2)}) with bifurcated lower legs (${(legGapRatio * 100).toFixed(0)}% center gap) resembles shorts.`,
        features,
      });
    }
    if (denimRatio > 0.35) {
      return finish({
        uploadKind: "clothing",
        category: "jeans",
        confidence: "medium",
        method: "silhouette + color",
        reason: `Tall bifurcated silhouette (aspect ${aspect.toFixed(2)}) with indigo/blue tones (${(denimRatio * 100).toFixed(0)}%) resembles jeans.`,
        features,
      });
    }
    return finish({
      uploadKind: "clothing",
      category: "pants",
      confidence: "medium",
      method: "silhouette geometry",
      reason: `Tall bifurcated lower silhouette (aspect ${aspect.toFixed(2)}, center leg gap ${(legGapRatio * 100).toFixed(0)}%) resembles pants/trousers.`,
      features,
    });
  }

  // Continuous silhouette without leg split or separated sleeves -> Dress or Skirt
  const looksLikeUpperWithSleeves = sideSleeveGapRatio >= 0.14 && aspect < 1.45;
  if (aspect >= 1.25 && legGapRatio < 0.28 && !looksLikeUpperWithSleeves) {
    const isShortFlaredSkirt =
      aspect < 1.50 &&
      sideSleeveGapRatio < 0.14 &&
      upperWidthRatio < 0.64 &&
      shoulderFlareRatio < 1.55 &&
      topWidthRatio < midWidthRatio * 0.94 &&
      lowerWidthRatio > topWidthRatio * 1.12;
    if (isShortFlaredSkirt) {
      return finish({
        uploadKind: "clothing",
        category: "skirt",
        confidence: "medium",
        method: "silhouette geometry",
        reason: `Flared waistband-to-hem silhouette without leg gap (aspect ${aspect.toFixed(2)}) resembles a skirt.`,
        features,
      });
    }
    return finish({
      uploadKind: "clothing",
      category: "dress",
      confidence: "medium",
      method: "silhouette geometry",
      reason: `Tall continuous silhouette without leg split (aspect ${aspect.toFixed(2)}) resembles a dress.`,
      features,
    });
  }

  // Skirt with moderate height (solid A-line trapezoid without sleeve gaps or wide shoulder expansion)
  if (
    aspect >= 0.85 &&
    aspect < 1.28 &&
    legGapRatio < 0.2 &&
    sideSleeveGapRatio < 0.14 &&
    upperWidthRatio < 0.64 &&
    shoulderFlareRatio < 1.55 &&
    upperWidthRatio < lowerWidthRatio * 0.88 &&
    topWidthRatio < 0.65
  ) {
    return finish({
      uploadKind: "clothing",
      category: "skirt",
      confidence: "low",
      method: "silhouette geometry",
      reason: `Flared lower silhouette without sleeves or leg gap suggests a skirt (please verify).`,
      features,
    });
  }

  // Upper-body garments: distinguish T-shirt (wide short sleeves or boxy tee) vs Shirt/Jacket/Hoodie
  if (upperWidthRatio > 0.72 && lowerWidthRatio < upperWidthRatio * 0.72 && aspect < 1.25) {
    return finish({
      uploadKind: "clothing",
      category: "tshirt",
      confidence: "medium",
      method: "silhouette geometry",
      reason: `Upper silhouette wider across short sleeves (${(upperWidthRatio * 100).toFixed(0)}%) tapering to torso hem resembles a T-shirt.`,
      features,
    });
  }

  if (
    sideSleeveGapRatio >= 0.14 ||
    ((features.midRowSolidity ?? 1) < 0.78 && aspect >= 1.02 && lowerWidthRatio > 0.72)
  ) {
    return finish({
      uploadKind: "clothing",
      category: "shirt",
      confidence: "low",
      method: "silhouette geometry",
      reason: `Full-length upper silhouette with long sleeves extending toward hem resembles a shirt/jacket/hoodie; please confirm category.`,
      features,
    });
  }

  return finish({
    uploadKind: "clothing",
    category: "tshirt",
    confidence: "low",
    method: "silhouette heuristic",
    reason: `Upper-body proportions (aspect ${aspect.toFixed(2)}) defaulted to T-shirt; non-AI heuristics cannot distinguish collars/zippers reliably, so verify category if needed.`,
    features,
  });
}
