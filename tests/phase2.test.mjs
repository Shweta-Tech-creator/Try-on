import test from "node:test";
import assert from "node:assert/strict";
import {
  CATEGORIES,
  MANNEQUIN_SIZES,
  GARMENT_TEMPLATES,
  POSES,
  BACKGROUNDS,
} from "../src/catalog.js";
import {
  processImageBuffer,
  enhanceGarmentPixels,
  buildGarmentAtlasPixels,
  buildGarmentReliefMaps,
  extractDominantColor,
  findPeriodicPatternTile,
} from "../src/imageProcessor.js";
import { classifyUploadedImage } from "../src/classifier.js";

function makeCanvas(w, h, bg = [250, 250, 250, 255]) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = bg[0];
    data[i * 4 + 1] = bg[1];
    data[i * 4 + 2] = bg[2];
    data[i * 4 + 3] = bg[3];
  }
  return { width: w, height: h, data };
}

function fillRect(img, x0, y0, x1, y1, rgba) {
  for (let y = Math.max(0, y0); y < Math.min(img.height, y1); y++) {
    for (let x = Math.max(0, x0); x < Math.min(img.width, x1); x++) {
      const p = (y * img.width + x) * 4;
      img.data[p] = rgba[0];
      img.data[p + 1] = rgba[1];
      img.data[p + 2] = rgba[2];
      img.data[p + 3] = rgba[3] ?? 255;
    }
  }
}

test("Phase 1 catalog includes all required categories, mannequins, poses, and backgrounds", () => {
  assert.equal(CATEGORIES.length, 10);
  assert.ok(MANNEQUIN_SIZES.S && MANNEQUIN_SIZES.L);
  assert.ok(GARMENT_TEMPLATES.blue_moto_jacket);
  assert.ok(GARMENT_TEMPLATES.green_balloon_pants);
  assert.equal(POSES.length, 5);
  assert.ok(BACKGROUNDS.some((b) => b.id === "white_studio"));
  assert.ok(BACKGROUNDS.some((b) => b.id === "showroom"));
  assert.ok(BACKGROUNDS.some((b) => b.id === "custom"));
});

test("Phase 2 background removal & auto-crop preserves enclosed white chest graphic on black T-shirt", () => {
  const img = makeCanvas(200, 200, [252, 252, 252, 255]);
  // Black T-shirt body + wide short sleeves
  fillRect(img, 55, 35, 145, 165, [22, 24, 28, 255]);
  fillRect(img, 20, 35, 180, 78, [22, 24, 28, 255]);
  // Enclosed white logo inside chest (must NOT be erased!)
  fillRect(img, 88, 70, 112, 92, [252, 252, 252, 255]);

  const res = processImageBuffer(img, { mode: "clothing", removeBackground: true, autoCrop: true });
  const { processed, dominantColor } = res;

  // Tightly cropped around [20..180, 35..165] + 3% pad
  assert.ok(processed.width < 185 && processed.width >= 158, `unexpected width ${processed.width}`);
  assert.ok(processed.height < 160 && processed.height >= 128, `unexpected height ${processed.height}`);

  // Top-left corner of cropped image should be transparent
  assert.equal(processed.data[3], 0);

  // Center chest white logo pixel must remain opaque!
  const cx = Math.floor(processed.width / 2);
  const cy = Math.floor(processed.height * 0.35);
  const logoAlpha = processed.data[(cy * processed.width + cx) * 4 + 3];
  assert.ok(logoAlpha > 230, `enclosed chest logo alpha was ${logoAlpha}`);

  // Dominant color should remain dark (not washed out to bright grey!)
  assert.ok(dominantColor[0] < 45 && dominantColor[1] < 45 && dominantColor[2] < 50, `dominantColor=${dominantColor}`);

  // Classify without filename hint -> should detect tshirt by wide upper short-sleeve span
  const cls = classifyUploadedImage({
    filename: "upload_01.jpg",
    processedImage: processed,
    borderInfo: res.borderInfo,
  });
  assert.equal(cls.uploadKind, "clothing");
  assert.equal(cls.category, "tshirt");
});

test("Phase 2 removes inner pocket between bifurcated jeans legs & classifies jeans without filename", () => {
  const img = makeCanvas(200, 260, [242, 244, 247, 255]);
  // Waist & hips
  fillRect(img, 55, 25, 145, 95, [48, 76, 132, 255]);
  // Left & right denim legs with gap in the middle
  fillRect(img, 55, 95, 92, 235, [48, 76, 132, 255]);
  fillRect(img, 108, 95, 145, 235, [48, 76, 132, 255]);

  const res = processImageBuffer(img, { mode: "clothing" });
  const cls = classifyUploadedImage({
    filename: "photo.png",
    processedImage: res.processed,
    borderInfo: res.borderInfo,
  });
  assert.equal(cls.category, "jeans");
});

test("Phase 2 classifies dress vs skirt vs filename overrides accurately", () => {
  const img = makeCanvas(180, 260, [255, 255, 255, 255]);
  // Continuous dress bodice + flared skirt without center leg split
  fillRect(img, 64, 20, 116, 100, [160, 42, 58, 255]);
  fillRect(img, 42, 100, 138, 240, [160, 42, 58, 255]);

  const res = processImageBuffer(img, { mode: "clothing" });
  const cls = classifyUploadedImage({
    filename: "summer_item.jpg",
    processedImage: res.processed,
    borderInfo: res.borderInfo,
  });
  assert.equal(cls.category, "dress");

  const fnHoodie = classifyUploadedImage({
    filename: "black-oversized-hoodie.png",
    processedImage: res.processed,
    borderInfo: res.borderInfo,
  });
  assert.equal(fnHoodie.category, "hoodie");
  assert.equal(fnHoodie.confidence, "high");

  // Flared shorter skirt without filename hint
  const skirtImg = makeCanvas(180, 180, [255, 255, 255, 255]);
  for (let y = 20; y <= 145; y++) {
    const t = (y - 20) / 125;
    const hw = Math.round(28 + t * 32);
    fillRect(skirtImg, 90 - hw, y, 90 + hw, y + 1, [40, 42, 48, 255]);
  }
  const skirtRes = processImageBuffer(skirtImg, { mode: "clothing" });
  const skirtCls = classifyUploadedImage({
    filename: "img_883.jpg",
    processedImage: skirtRes.processed,
    borderInfo: skirtRes.borderInfo,
  });
  assert.equal(skirtCls.category, "skirt");
});

test("Phase 2 fabric swatch detection & hue-preserving enhancement & atlas synthesis", () => {
  // Edge-to-edge tartan/plaid fabric swatch (no white border)
  const fabric = makeCanvas(128, 128, [180, 40, 45, 255]);
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 128; x++) {
      const p = (y * 128 + x) * 4;
      const stripeX = (x % 32) < 8;
      const stripeY = (y % 32) < 8;
      fabric.data[p] = stripeX ? 30 : 185;
      fabric.data[p + 1] = stripeY ? 120 : 48;
      fabric.data[p + 2] = (stripeX ^ stripeY) ? 140 : 42;
      fabric.data[p + 3] = 255;
    }
  }

  const res = processImageBuffer(fabric, { mode: "fabric" });
  assert.equal(res.borderInfo.likelyFabric, true);
  assert.equal(res.processed.width, 128);
  assert.equal(res.processed.height, 128);

  const cls = classifyUploadedImage({
    filename: "swatch_01.jpg",
    processedImage: res.processed,
    borderInfo: res.borderInfo,
  });
  assert.equal(cls.uploadKind, "fabric");

  // Hue preservation check on coral cloth
  const coral = makeCanvas(64, 64, [200, 90, 60, 255]);
  const enh = enhanceGarmentPixels(coral, { autoEnhance: true, brightness: 10, contrast: 15, sharpen: 20 });
  const r = enh.data[0], g = enh.data[1], b = enh.data[2];
  assert.ok(r > g && g > b, `Hue order broken: ${r}, ${g}, ${b}`);
  const origRatio = 200 / 90;
  const newRatio = r / Math.max(1, g);
  assert.ok(Math.abs(origRatio - newRatio) < 0.25, `Color ratio shifted: ${origRatio} -> ${newRatio}`);

  // Garment front/back atlas must be 2*W x H and fully opaque
  const atlas = buildGarmentAtlasPixels(res.processed, { dominantColor: extractDominantColor(res.processed) });
  assert.equal(atlas.width, 256);
  assert.equal(atlas.height, 128);
  for (let i = 3; i < atlas.data.length; i += 4) {
    assert.equal(atlas.data[i], 255);
  }
});

test("Phase 2 Smart Torso atlas skips wooden hanger top and aligns chest interior", () => {
  const img = makeCanvas(160, 200, [245, 240, 232, 255]); // beige room backdrop
  // Narrow brown wooden hanger bar at top (y=12..24, x=60..100)
  fillRect(img, 60, 12, 100, 26, [175, 118, 68, 255]);
  // Navy shirt body & sleeves (y=36..185, x=28..132)
  fillRect(img, 28, 36, 132, 185, [18, 24, 42, 255]);
  // Crisp white center tee placket inside navy shirt (x=72..88, y=42..180)
  fillRect(img, 72, 42, 88, 180, [246, 246, 248, 255]);

  const res = processImageBuffer(img, { mode: "clothing", removeBackground: true, autoCrop: true });
  const atlas = buildGarmentAtlasPixels(res.processed, {
    dominantColor: res.dominantColor,
    mappingStyle: "smart",
  });

  // Top center pixel of the smart front atlas should NOT be brown hanger (r > g + 30); should be shirt/tee!
  const topMidIdx = (2 * atlas.width + Math.floor(res.processed.width * 0.5)) * 4;
  const r = atlas.data[topMidIdx];
  const g = atlas.data[topMidIdx + 1];
  const b = atlas.data[topMidIdx + 2];
  assert.ok(!(r > 130 && g < 130 && b < 90), `Brown hanger leaked into smart atlas top: rgb(${r},${g},${b})`);
});

test("Phase 2 background removal preserves light-blue pastel shirt highlights against sunlit beige wall", () => {
  const img = makeCanvas(120, 150, [236, 224, 202, 255]); // sunlit cream-beige wall
  fillRect(img, 0, 90, 120, 150, [202, 194, 178, 255]); // shaded lower wall gradient
  // Pastel blue shirt with soft sunlit shoulder/chest highlight
  fillRect(img, 24, 24, 96, 134, [158, 186, 214, 255]);
  fillRect(img, 36, 30, 84, 120, [182, 198, 216, 255]);

  const res = processImageBuffer(img, { mode: "clothing", removeBackground: true, autoCrop: false });
  let opaqueShirt = 0;
  let totalShirt = 0;
  for (let y = 26; y <= 130; y++) {
    for (let x = 26; x <= 94; x++) {
      totalShirt++;
      if (res.processed.data[(y * 120 + x) * 4 + 3] > 230) opaqueShirt++;
    }
  }
  assert.ok(opaqueShirt / totalShirt > 0.95, `Light-blue shirt highlights over-stripped: ${(opaqueShirt / totalShirt).toFixed(3)}`);

  // Dark inner neck label inside top V-arch must be suppressed when mapping onto light-blue chest
  const collarTagImg = makeCanvas(160, 200, [238, 226, 204, 255]);
  fillRect(collarTagImg, 25, 22, 135, 185, [150, 176, 206, 255]);
  fillRect(collarTagImg, 70, 24, 90, 36, [25, 28, 34, 255]); // dark brand tag inside collar V
  const tagRes = processImageBuffer(collarTagImg, { mode: "clothing", removeBackground: true, autoCrop: true });
  const tagAtlas = buildGarmentAtlasPixels(tagRes.processed, { dominantColor: tagRes.dominantColor, mappingStyle: "smart" });
  const checkIdx = (Math.floor(tagRes.processed.height * 0.06) * tagAtlas.width + Math.floor(tagRes.processed.width * 0.5)) * 4;
  assert.ok(tagAtlas.data[checkIdx + 2] > 140, `Dark neck tag leaked into smart upper chest: rgb(${tagAtlas.data[checkIdx]},${tagAtlas.data[checkIdx + 1]},${tagAtlas.data[checkIdx + 2]})`);
});

test("Phase 2 classifies hanging long-sleeve button-down shirt as shirt (not skirt)", () => {
  const img = makeCanvas(220, 280, [255, 255, 255, 255]);
  // Narrow collar top + sloped shoulders + torso + slightly flared hanging long sleeves
  fillRect(img, 90, 20, 130, 42, [130, 158, 198, 255]); // collar
  fillRect(img, 58, 42, 162, 68, [130, 158, 198, 255]); // upper shoulders
  fillRect(img, 64, 68, 156, 240, [130, 158, 198, 255]); // shirt torso
  // Left & right hanging long sleeves flaring outward toward cuffs with subtle sleeve-torso gaps
  fillRect(img, 24, 68, 54, 245, [130, 158, 198, 255]);
  fillRect(img, 166, 68, 196, 245, [130, 158, 198, 255]);

  const res = processImageBuffer(img, { mode: "clothing", removeBackground: true, autoCrop: true });
  const cls = classifyUploadedImage({
    filename: "upload_9981.jpg",
    processedImage: res.processed,
    borderInfo: res.borderInfo,
  });
  assert.equal(cls.uploadKind, "clothing");
  assert.equal(cls.category, "shirt");
});

test("Phase 2 preserves striped pattern onto Smart sleeves/back and derives photo normal relief", () => {
  // Striped Oxford shirt on white studio backdrop
  const shirt = makeCanvas(140, 180, [252, 252, 252, 255]);
  for (let y = 18; y < 164; y++) {
    for (let x = 22; x < 118; x++) {
      const isStripe = (x % 10) < 4;
      const p = (y * 140 + x) * 4;
      shirt.data[p] = isStripe ? 42 : 210;
      shirt.data[p + 1] = isStripe ? 74 : 220;
      shirt.data[p + 2] = isStripe ? 128 : 234;
      shirt.data[p + 3] = 255;
    }
  }
  const res = processImageBuffer(shirt, { mode: "clothing", removeBackground: true, autoCrop: true });
  const atlas = buildGarmentAtlasPixels(res.processed, { dominantColor: res.dominantColor, mappingStyle: "smart" });
  const halfW = atlas.width / 2;

  // Back/sleeve right half must carry genuine stripe contrast rather than solid monochrome flattening
  let minBackR = 255, maxBackR = 0;
  for (let x = halfW + 10; x < atlas.width - 10; x++) {
    const p = (Math.floor(atlas.height * 0.5) * atlas.width + x) * 4;
    minBackR = Math.min(minBackR, atlas.data[p]);
    maxBackR = Math.max(maxBackR, atlas.data[p]);
  }
  assert.ok(maxBackR - minBackR > 60, `Striped pattern flattened on Smart sleeve/back half: range ${minBackR}..${maxBackR}`);

  const relief = buildGarmentReliefMaps(atlas);
  assert.equal(relief.width, atlas.width);
  assert.equal(relief.height, atlas.height);
  let nonNeutralNormals = 0;
  for (let i = 0; i < relief.normalData.length; i += 4) {
    if (Math.abs(relief.normalData[i] - 128) > 8) nonNeutralNormals++;
  }
  assert.ok(nonNeutralNormals > 50, `Expected non-neutral photo-derived tangent normals, got ${nonNeutralNormals}`);
});

test("Phase 2 detects crop tops, sleeveless V-necks, bifurcated jeans, and preserves cutout alpha on straps", () => {
  // 1) Cropped short-sleeve tee (no filename hint)
  const cropTee = makeCanvas(200, 160, [252, 252, 252, 255]);
  fillRect(cropTee, 55, 22, 145, 92, [215, 72, 95, 255]); // wide short torso (width 90, height 70 -> ratio 0.78)
  fillRect(cropTee, 22, 22, 178, 56, [215, 72, 95, 255]); // short sleeves
  const cropRes = processImageBuffer(cropTee, { mode: "clothing", removeBackground: true, autoCrop: true });
  const cropCls = classifyUploadedImage({
    filename: "upload_901.jpg",
    processedImage: cropRes.processed,
    borderInfo: cropRes.borderInfo,
  });
  assert.equal(cropCls.category, "tshirt");
  assert.equal(cropCls.profile.hemStyle, "crop");
  assert.ok(cropCls.profile.hemY >= 1.05 && cropCls.profile.hemY <= 1.18, `unexpected hemY=${cropCls.profile.hemY}`);
  assert.equal(cropCls.profile.sleeveStyle, "short");

  // 2) Sleeveless deep V-neck crop tank (transparent V notch in center upper chest, no protruding sleeves)
  const vTank = makeCanvas(160, 160, [252, 252, 252, 255]);
  for (let y = 26; y <= 98; y++) {
    fillRect(vTank, 44, y, 116, y + 1, [30, 32, 38, 255]);
    if (y < 52) {
      const halfV = Math.round(((52 - y) / 26) * 20);
      fillRect(vTank, 80 - halfV, y, 80 + halfV, y + 1, [252, 252, 252, 255]);
    }
  }
  const tankRes = processImageBuffer(vTank, { mode: "clothing", removeBackground: true, autoCrop: true });
  const tankCls = classifyUploadedImage({
    filename: "top_02.png",
    processedImage: tankRes.processed,
    borderInfo: tankRes.borderInfo,
  });
  assert.equal(tankCls.profile.sleeveStyle, "sleeveless");
  assert.equal(tankCls.profile.neckStyle, "vneck");
  assert.equal(tankCls.profile.hemStyle, "crop");

  // Cutout alpha option keeps V-opening transparent in front half of atlas
  const cutAtlas = buildGarmentAtlasPixels(tankRes.processed, {
    dominantColor: tankRes.dominantColor,
    mappingStyle: "smart",
    cutoutAlpha: true,
    neckStyle: "vneck",
  });
  const frontCenterTopAlpha = cutAtlas.data[(3 * cutAtlas.width + Math.floor(tankRes.processed.width * 0.5)) * 4 + 3];
  assert.equal(frontCenterTopAlpha, 0, `Expected transparent V-neck notch in cutout atlas, got ${frontCenterTopAlpha}`);
});

test("Phase 2 preserves horizontal white stripes on studio backdrop and classifies sleeveless scoop tank cleanly", () => {
  // Sleeveless cream/yellow striped waist tank on crisp #ffffff studio background with dark interior neck label
  const tank = makeCanvas(200, 240, [255, 255, 255, 255]);
  for (let y = 24; y <= 200; y++) {
    const isStripeWhite = ((y - 24) % 16) < 6;
    const col = isStripeWhite ? [246, 245, 242, 255] : [230, 198, 108, 255];
    const xL = y < 74 ? 50 - Math.round(((y - 24) / 50) * 18) : 32 + Math.round(((y - 74) / 126) * 8);
    const xR = 200 - xL;
    fillRect(tank, xL, y, xR, y + 1, col);
  }
  // U-scoop neck opening at top center + dark label below inside rim
  fillRect(tank, 76, 24, 124, 46, [255, 255, 255, 255]);
  fillRect(tank, 88, 50, 112, 60, [34, 34, 38, 255]);

  const res = processImageBuffer(tank, { mode: "clothing", removeBackground: true, autoCrop: true });
  const cls = classifyUploadedImage({
    filename: "upload_tank.jpg",
    processedImage: res.processed,
    borderInfo: res.borderInfo,
  });

  // White stripes along outer torso walls must NOT be eroded into transparent gaps
  const midY = Math.floor(res.processed.height * 0.62);
  let rowOpaque = 0;
  for (let x = Math.floor(res.processed.width * 0.12); x <= Math.floor(res.processed.width * 0.88); x++) {
    if (res.processed.data[(midY * res.processed.width + x) * 4 + 3] > 200) rowOpaque++;
  }
  const innerSpan = Math.floor(res.processed.width * 0.88) - Math.floor(res.processed.width * 0.12) + 1;
  assert.ok(rowOpaque / innerSpan > 0.92, `White horizontal stripe eroded at row ${midY}: solid=${rowOpaque}/${innerSpan}`);

  // Must classify as tshirt (tank) with sleeveless + scoop + waist cut (never shirt long-sleeve)
  assert.equal(cls.category, "tshirt");
  assert.equal(cls.profile.sleeveStyle, "sleeveless");
  assert.equal(cls.profile.neckStyle, "scoop");
  assert.equal(cls.profile.hemStyle, "waist");

  // Dark inside-neck brand label must be cleanly bridged without dark smear
  const atlas = buildGarmentAtlasPixels(res.processed, {
    dominantColor: res.dominantColor,
    mappingStyle: "smart",
    category: cls.category,
    neckStyle: cls.profile.neckStyle,
    cutoutAlpha: cls.profile.cutoutAlpha,
  });
  let minLumInTagRow = 255;
  const tagY = Math.floor(res.processed.height * 0.16);
  for (let x = Math.floor(res.processed.width * 0.42); x <= Math.floor(res.processed.width * 0.58); x++) {
    const p = (tagY * atlas.width + x) * 4;
    const l = 0.2126 * atlas.data[p] + 0.7152 * atlas.data[p + 1] + 0.0722 * atlas.data[p + 2];
    if (l < minLumInTagRow) minLumInTagRow = l;
  }
  assert.ok(minLumInTagRow > 140, `Inside-neck brand label leaked onto chest atlas: lum=${minLumInTagRow}`);

  // Horizontal stripe continuity: back half at each row y tracks front stripe hue without bullseye vertical swirl mismatch
  const halfW = res.processed.width;
  const checkRows = [Math.floor(atlas.height * 0.40), Math.floor(atlas.height * 0.65)];
  const sampleBandB = (yRow, x0, x1) => {
    let sum = 0;
    for (let x = x0; x <= x1; x++) sum += atlas.data[(yRow * atlas.width + x) * 4 + 2];
    return sum / Math.max(1, x1 - x0 + 1);
  };
  for (const rY of checkRows) {
    const frontBlue = sampleBandB(rY, Math.floor(halfW * 0.16), Math.floor(halfW * 0.28));
    const backBlue = sampleBandB(rY, halfW + Math.floor(halfW * 0.16), halfW + Math.floor(halfW * 0.28));
    assert.ok(Math.abs(frontBlue - backBlue) < 30, `Back stripe row ${rY} drifted from front (${frontBlue.toFixed(1)} vs ${backBlue.toFixed(1)})`);
  }
});

test("Phase 2 opens ghost-mannequin neck cavities cleanly and maps button camisole straps uniformly", () => {
  // 1) Ghost-mannequin striped tank with opaque top back collar + enclosed neutral label pocket above front rim
  const ghost = makeCanvas(200, 240, [255, 255, 255, 255]);
  for (let y = 24; y <= 210; y++) {
    const isWhite = ((y - 24) % 16) < 6;
    const col = isWhite ? [246, 245, 242, 255] : [232, 198, 108, 255];
    const xL = y < 74 ? 50 - Math.round(((y - 24) / 50) * 18) : 32 + Math.round(((y - 74) / 136) * 8);
    fillRect(ghost, xL, y, 200 - xL, y + 1, col);
  }
  // Back collar bridge at y=24..34 enclosing neutral white label pocket y=34..50 with dark brand text + yellow front collar y=50..56
  fillRect(ghost, 62, 24, 138, 34, [230, 198, 118, 255]);
  fillRect(ghost, 68, 34, 132, 49, [215, 214, 214, 255]);
  fillRect(ghost, 88, 38, 112, 45, [48, 46, 50, 255]);
  fillRect(ghost, 62, 49, 138, 57, [232, 198, 108, 255]);

  const gRes = processImageBuffer(ghost, { mode: "clothing", removeBackground: true, autoCrop: true });
  const gCls = classifyUploadedImage({ filename: "ribbed_tank.jpg", processedImage: gRes.processed, borderInfo: gRes.borderInfo });
  assert.equal(gCls.profile.cutoutAlpha, true);
  const gAtlas = buildGarmentAtlasPixels(gRes.processed, {
    dominantColor: gRes.dominantColor,
    mappingStyle: "smart",
    category: gCls.category,
    neckStyle: gCls.profile.neckStyle,
    cutoutAlpha: gCls.profile.cutoutAlpha,
  });
  const gCenterX = Math.floor(gRes.processed.width * 0.5);
  const cavityTopA = gAtlas.data[(Math.floor(gAtlas.height * 0.06) * gAtlas.width + gCenterX) * 4 + 3];
  const frontCollarA = gAtlas.data[(Math.floor(gAtlas.height * 0.16) * gAtlas.width + gCenterX) * 4 + 3];
  assert.equal(cavityTopA, 0, `Enclosed ghost-mannequin label pocket must carve transparent (got ${cavityTopA})`);
  assert.equal(frontCollarA, 255, `Curved front collar rim must remain solid opaque (got ${frontCollarA})`);

  // 2) Ruffled button camisole with narrow straps (~12% wide) stays unstretched over shoulders with clean chest buttons
  const cami = makeCanvas(200, 240, [255, 255, 255, 255]);
  fillRect(cami, 56, 20, 68, 70, [232, 230, 228, 255]);   // left strap
  fillRect(cami, 132, 20, 144, 70, [232, 230, 228, 255]); // right strap
  fillRect(cami, 46, 70, 154, 210, [232, 230, 228, 255]); // camisole body
  // Gold front center buttons down sternum
  for (const by of [92, 120, 148, 176]) {
    fillRect(cami, 97, by - 3, 103, by + 3, [186, 150, 76, 255]);
  }
  const cRes = processImageBuffer(cami, { mode: "clothing", removeBackground: true, autoCrop: true });
  const cCls = classifyUploadedImage({ filename: "camisole.png", processedImage: cRes.processed, borderInfo: cRes.borderInfo });
  assert.equal(cCls.profile.cutoutAlpha, true);
  const cAtlas = buildGarmentAtlasPixels(cRes.processed, {
    dominantColor: cRes.dominantColor,
    mappingStyle: "smart",
    category: cCls.category,
    neckStyle: cCls.profile.neckStyle,
    cutoutAlpha: cCls.profile.cutoutAlpha,
  });
  const cHalfW = cRes.processed.width;
  const topOuterEdgeA = cAtlas.data[(Math.floor(cAtlas.height * 0.08) * cAtlas.width + Math.floor(cHalfW * 0.04)) * 4 + 3];
  const topStrapA = cAtlas.data[(Math.floor(cAtlas.height * 0.08) * cAtlas.width + Math.floor(cHalfW * 0.16)) * 4 + 3];
  const topCenterA = cAtlas.data[(Math.floor(cAtlas.height * 0.08) * cAtlas.width + Math.floor(cHalfW * 0.50)) * 4 + 3];
  let goldButtons = 0;
  const midBtnX = Math.floor(cHalfW * 0.50);
  for (let by = Math.floor(cAtlas.height * 0.30); by <= Math.floor(cAtlas.height * 0.85); by++) {
    const bp = (by * cAtlas.width + midBtnX) * 4;
    if (cAtlas.data[bp + 3] > 200 && cAtlas.data[bp] - cAtlas.data[bp + 2] > 40) goldButtons++;
  }
  assert.equal(topOuterEdgeA, 0, "Uniform mapping keeps outer shoulder armhole air transparent");
  assert.equal(topStrapA, 255, "Uniform mapping preserves camisole strap at natural shoulder fraction");
  assert.equal(topCenterA, 0, "Uniform mapping keeps open chest neckline between straps transparent");
  assert.ok(goldButtons >= 12, `Center chest buttons must stay intact down sternum, got ${goldButtons}px`);
});

test("Phase 2 detects flush hanging long-sleeve button-down shirts with wood hangers and isolates clean chest front", () => {
  const sw = 200;
  const sh = 250;
  const hangingShirt = makeCanvas(sw, sh, [240, 224, 200, 255]); // studio wall
  fillRect(hangingShirt, 66, 18, 134, 28, [142, 88, 42, 255]);    // brown wood coat hanger
  fillRect(hangingShirt, 82, 22, 118, 46, [120, 152, 194, 255]);  // pointed collar apex
  fillRect(hangingShirt, 58, 46, 142, 68, [120, 152, 194, 255]);  // sloped shoulders
  fillRect(hangingShirt, 30, 68, 170, 220, [120, 152, 194, 255]); // flush hanging sleeves + torso
  fillRect(hangingShirt, 56, 74, 64, 214, [74, 98, 136, 255]);    // left dark sleeve crease shadow
  fillRect(hangingShirt, 136, 74, 144, 214, [74, 98, 136, 255]);  // right dark sleeve crease shadow
  fillRect(hangingShirt, 98, 46, 102, 216, [145, 172, 208, 255]); // front button placket

  const sRes = processImageBuffer(hangingShirt, { mode: "clothing", removeBackground: true, autoCrop: true });
  const sCls = classifyUploadedImage({ filename: "sku_4092.jpg", processedImage: sRes.processed, borderInfo: sRes.borderInfo });
  assert.equal(sCls.category, "shirt");
  assert.equal(sCls.profile.sleeveStyle, "long");
  assert.equal(sCls.profile.neckStyle, "collar");
  assert.equal(sCls.profile.hemStyle, "regular");
  assert.equal(sCls.profile.cutoutAlpha, false);

  const sAtlas = buildGarmentAtlasPixels(sRes.processed, {
    dominantColor: sRes.dominantColor,
    mappingStyle: "smart",
    category: sCls.category,
    neckStyle: sCls.profile.neckStyle,
    cutoutAlpha: sCls.profile.cutoutAlpha,
  });
  const chestSideIdx = (Math.floor(sAtlas.height * 0.55) * sAtlas.width + Math.floor(sRes.processed.width * 0.08)) * 4;
  const shoulderTopIdx = (Math.floor(sAtlas.height * 0.04) * sAtlas.width + Math.floor(sRes.processed.width * 0.45)) * 4;
  assert.ok(sAtlas.data[chestSideIdx] >= 100 && sAtlas.data[chestSideIdx + 2] >= 170, `Hanging sleeve dark shadow smeared onto front chest edges: rgb(${sAtlas.data[chestSideIdx]},${sAtlas.data[chestSideIdx + 1]},${sAtlas.data[chestSideIdx + 2]})`);
  assert.ok(sAtlas.data[shoulderTopIdx + 2] >= 150 && sAtlas.data[shoulderTopIdx] < 160, `Wooden hanger or beige wall leaked onto collar/shoulder top: rgb(${sAtlas.data[shoulderTopIdx]},${sAtlas.data[shoulderTopIdx + 1]},${sAtlas.data[shoulderTopIdx + 2]})`);
});

// Half-drop dot lattice a=(24,0), b=(12,20): an oblique repeat like hexagon/brick prints
function halfDropLum(x, y) {
  const j = Math.round(y / 20);
  const yy = y - j * 20;
  const xs = x - j * 12;
  const xx = xs - Math.round(xs / 24) * 24;
  const d2 = xx * xx + yy * yy;
  return d2 < 36 ? 1 : d2 < 64 ? 0.5 : 0;
}
function paintHalfDrop(img, x0, y0, x1, y1) {
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const p = (y * img.width + x) * 4;
      const t = halfDropLum(x, y);
      img.data[p] = 30 + t * 170;
      img.data[p + 1] = 45 + t * 170;
      img.data[p + 2] = 90 + t * 150;
      img.data[p + 3] = 255;
    }
  }
}

test("Clothing Photo mode keeps the real cut of a garment photographed edge-to-edge", () => {
  // Short-sleeve printed tee whose sleeves and hem touch the frame: border heuristic says "fabric"
  const tee = makeCanvas(240, 240, [240, 240, 236, 255]);
  paintHalfDrop(tee, 60, 24, 180, 240);
  paintHalfDrop(tee, 0, 24, 240, 92);
  const res = processImageBuffer(tee, { mode: "clothing", removeBackground: true, autoCrop: true, autoEnhance: false, sharpen: 0 });
  assert.equal(res.borderInfo.likelyFabric, true);

  const auto = classifyUploadedImage({ filename: "upload.jpg", processedImage: res.processed, borderInfo: res.borderInfo });
  assert.equal(auto.uploadKind, "fabric", "without the hint the border heuristic still flags fabric");

  const cls = classifyUploadedImage({ filename: "upload.jpg", processedImage: res.processed, borderInfo: res.borderInfo, preferClothing: true });
  assert.equal(cls.uploadKind, "clothing");
  assert.equal(cls.category, "tshirt");
  assert.equal(cls.profile.sleeveStyle, "short", "sleeve length must come from the silhouette, not a long-sleeve fallback");
  assert.equal(cls.edgeToEdge, true);

  // Fabric filename keywords still win over the Clothing Photo hint
  const kw = classifyUploadedImage({ filename: "plaid_fabric_swatch.jpg", processedImage: res.processed, borderInfo: res.borderInfo, preferClothing: true });
  assert.equal(kw.uploadKind, "fabric");
});

test("findPeriodicPatternTile recovers an oblique (half-drop) print lattice", () => {
  const img = makeCanvas(300, 300, [0, 0, 0, 255]);
  paintHalfDrop(img, 0, 0, 300, 300);
  const tile = findPeriodicPatternTile(img.data, 300, 300);
  assert.ok(tile, "periodic print should be detected");
  assert.ok(tile.score > 0.9, `score ${tile.score}`);
  // Both vectors must be members of the true lattice {i*(24,0) + j*(12,20)} and span a cell
  const inLattice = (dx, dy) => {
    const j = dy / 20;
    const i = (dx - j * 12) / 24;
    return Math.abs(j - Math.round(j)) < 0.08 && Math.abs(i - Math.round(i)) < 0.08;
  };
  assert.ok(inLattice(tile.ax, tile.ay), `a=(${tile.ax},${tile.ay})`);
  assert.ok(inLattice(tile.bx, tile.by), `b=(${tile.bx},${tile.by})`);
  assert.ok(Math.abs(tile.ax * tile.by - tile.ay * tile.bx) >= 480 - 1);

  // Solid / random fabric must not be mistaken for a repeat
  const solid = makeCanvas(200, 200, [70, 80, 120, 255]);
  assert.equal(findPeriodicPatternTile(solid.data, 200, 200), null);
  const noise = makeCanvas(200, 200, [0, 0, 0, 255]);
  let seed = 7; // mulberry32: an LCG's lattice structure would itself create a repeat
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = 0; i < 200 * 200; i++) {
    const v = 40 + Math.floor(rnd() * 160);
    noise.data.set([v, v, v, 255], i * 4);
  }
  assert.equal(findPeriodicPatternTile(noise.data, 200, 200), null);
});

test("Smart atlas continues a periodic print onto the back instead of mirror-stitched strips", () => {
  const tee = makeCanvas(260, 300, [250, 250, 250, 255]);
  paintHalfDrop(tee, 70, 30, 190, 285);
  paintHalfDrop(tee, 20, 30, 240, 100);
  const res = processImageBuffer(tee, { mode: "clothing", removeBackground: true, autoCrop: true, autoEnhance: false, sharpen: 0 });
  const atlas = buildGarmentAtlasPixels(res.processed, { dominantColor: res.dominantColor, mappingStyle: "smart", category: "tshirt" });
  const W = atlas.width;
  const w = W / 2;
  const h = atlas.height;
  // Phase-locked tiling: the back at (x, y) shows the same print as the front at (x, y)
  let diff = 0;
  let n = 0;
  for (let y = Math.round(h * 0.3); y < Math.round(h * 0.7); y++) {
    for (let x = Math.round(w * 0.15); x < Math.round(w * 0.85); x++) {
      diff += Math.abs(atlas.data[(y * W + x) * 4] - atlas.data[(y * W + w + x) * 4]);
      n++;
    }
  }
  // Previous mirror-strip synthesis measured ~46 here
  assert.ok(diff / n < 15, `back print diverges from front: mean abs diff ${(diff / n).toFixed(1)}`);
});
