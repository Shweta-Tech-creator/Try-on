/**
 * Lightweight 3D WebGL stage + image-processing bridge for the Flutter Mobile App.
 * Reuses the exact Non-AI Three.js fitting, segmentation, atlas, and batch renderer modules.
 */
import {
  CATEGORY_BY_ID,
  POSE_BY_ID,
  loadFitConfig,
} from "../src/catalog.js?v=20261209a";
import {
  processImageBuffer,
  buildGarmentAtlasPixels,
  buildGarmentReliefMaps,
  imageElementToBuffer,
  bufferToCanvas,
  bufferToPngDataUrl,
} from "../src/imageProcessor.js?v=20261213a";
import { classifyUploadedImage } from "../src/classifier.js?v=20261213a";
import { drawBackgroundToCanvas } from "../src/backgrounds.js?v=20261202x";
import { TryOnEngine } from "../src/tryOnEngine.js?v=20261213a";
import { renderBatchPoseImages } from "../src/exporter.js?v=20261202x";

const stageWrap = document.getElementById("stageWrap");
const stageBgCanvas = document.getElementById("stageBgCanvas");
const stageStatus = document.getElementById("stageStatus");

function emitToFlutter(payload) {
  const json = JSON.stringify(payload);
  try {
    if (window.FlutterChannel && typeof window.FlutterChannel.postMessage === "function") {
      window.FlutterChannel.postMessage(json);
    } else if (window.parent && window.parent !== window) {
      window.parent.postMessage(json, "*");
    }
  } catch (err) {
    console.warn("Bridge emit warning:", err);
  }
}

const mobileState = {
  uploadMode: "clothing",
  filename: "product.jpg",
  originalDataUrl: "",
  rawBuffer: null,
  processedBuffer: null,
  processedDataUrl: "",
  dominantColor: [30, 32, 38],
  atlasCanvas: null,
  reliefMaps: null,
  fabricCanvas: null,
  category: "tshirt",
  classification: null,
  size: "S",
  hairStyle: "female",
  mannequinFinish: "original",
  top: null,
  bottom: null,
  full: null,
  poseId: "front_standing",
  backgroundId: "white_studio",
  customBgImage: null,
  enhance: {
    removeBackground: true,
    removeInnerCutouts: false,
    autoCrop: true,
    autoEnhance: false, // pixel-faithful: keep the uploaded photo's exact colours
    bgTolerance: 30,
    brightness: 0,
    contrast: 0,
    sharpen: 0,
    topCropRatio: 0,
  },
  cutOverride: {
    hemStyle: "auto",
    sleeveStyle: "auto",
    neckStyle: "auto",
    fitStyle: "auto",
    bottomLength: "auto",
    cutoutAlpha: null,
  },
  texMap: {
    mappingStyle: "smart",
    finish: "cotton",
    texZoom: 1.0,
    texOffsetX: 0,
    texOffsetY: 0,
    mirrorBack: false,
    tileScale: 2.6,
    fabricRotation: 0,
  },
};

const engine = new TryOnEngine(document.getElementById("stage3dHost"), {
  onSpinChange: (on) => emitToFlutter({ type: "spinChanged", spin: Boolean(on) }),
  onStatusChange: (msg, isErr) => {
    stageStatus.hidden = !msg;
    stageStatus.textContent = msg || "";
    stageStatus.style.color = isErr ? "#b22b3f" : "#16171b";
  },
});

function renderStageBackground() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(300, Math.round(stageWrap.clientWidth * dpr));
  const h = Math.max(400, Math.round(stageWrap.clientHeight * dpr));
  if (stageBgCanvas.width !== w || stageBgCanvas.height !== h) {
    stageBgCanvas.width = w;
    stageBgCanvas.height = h;
  }
  const ctx = stageBgCanvas.getContext("2d");
  drawBackgroundToCanvas(ctx, w, h, mobileState.backgroundId, mobileState.customBgImage);
}
new ResizeObserver(renderStageBackground).observe(stageWrap);

function rgbToHex([r, g, b]) {
  return "#" + [r, g, b].map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, "0")).join("");
}

function getEffectiveProfile() {
  const det = mobileState.uploadMode === "clothing" ? (mobileState.classification?.profile || {}) : {};
  const ov = mobileState.cutOverride;
  return {
    hemStyle: ov.hemStyle !== "auto" ? ov.hemStyle : (det.hemStyle || "regular"),
    hemY: ov.hemStyle !== "auto" ? null : (det.hemY ?? null),
    hemShape: det.hemShape || "auto",
    sleeveStyle: ov.sleeveStyle !== "auto" ? ov.sleeveStyle : (det.sleeveStyle || "auto"),
    neckStyle: ov.neckStyle !== "auto" ? ov.neckStyle : (det.neckStyle || "auto"),
    neckDepth: det.neckDepth ?? 0.085,
    neckWidth: det.neckWidth ?? 0.34,
    fitStyle: ov.fitStyle !== "auto" ? ov.fitStyle : (det.fitStyle || "auto"),
    bottomLength: ov.bottomLength !== "auto" ? ov.bottomLength : (det.bottomLength || "auto"),
    cutoutAlpha: ov.cutoutAlpha !== null ? Boolean(ov.cutoutAlpha) : Boolean(det.cutoutAlpha),
    cutSummary: det.cutSummary || "standard cut",
  };
}

function assignCategoryTemplate(categoryId) {
  mobileState.category = categoryId;
  const cat = CATEGORY_BY_ID[categoryId];
  const tplId = cat?.defaultTemplate || "tpl_tshirt";
  if (cat?.slot === "full") {
    mobileState.full = tplId;
    mobileState.top = null;
    mobileState.bottom = null;
  } else if (cat?.slot === "top") {
    mobileState.top = tplId;
    mobileState.full = null;
    if (!mobileState.bottom) mobileState.bottom = "tpl_pants";
  } else if (cat?.slot === "bottom") {
    mobileState.bottom = tplId;
    mobileState.top = null;
    mobileState.full = null;
  }
}

function activeSlot() {
  return CATEGORY_BY_ID[mobileState.category]?.slot || "top";
}

function syncEngine() {
  const hasTex = Boolean(mobileState.rawBuffer);
  const effProfile = getEffectiveProfile();
  const customTex = hasTex
    ? {
        enabled: true,
        kind: mobileState.uploadMode,
        targetSlot: activeSlot(),
        canvas: mobileState.uploadMode === "fabric" ? mobileState.fabricCanvas : mobileState.atlasCanvas,
        reliefMaps: mobileState.reliefMaps,
        dominantColor: mobileState.dominantColor,
        cutoutAlpha: mobileState.uploadMode === "clothing" && effProfile.cutoutAlpha,
        ...mobileState.texMap,
      }
    : null;

  engine.updateScene({
    size: mobileState.size,
    mannequinFinish: mobileState.mannequinFinish,
    hairStyle: mobileState.hairStyle,
    top: mobileState.top,
    bottom: mobileState.bottom,
    full: mobileState.full,
    poseId: mobileState.poseId,
    backgroundId: mobileState.backgroundId,
    customTexture: customTex,
    garmentProfile: effProfile,
    profileTargetSlot: activeSlot(),
  });
  renderStageBackground();
}

function rebuildTextures(runClassify = false) {
  if (!mobileState.rawBuffer) return;
  const res = processImageBuffer(mobileState.rawBuffer, {
    mode: mobileState.uploadMode,
    ...mobileState.enhance,
  });
  mobileState.processedBuffer = res.processed;
  mobileState.dominantColor = res.dominantColor;
  mobileState.processedDataUrl = bufferToPngDataUrl(res.processed);

  if (runClassify) {
    mobileState.cutOverride = {
      hemStyle: "auto",
      sleeveStyle: "auto",
      neckStyle: "auto",
      fitStyle: "auto",
      bottomLength: "auto",
      cutoutAlpha: null,
    };
    const cls = classifyUploadedImage({
      filename: mobileState.filename,
      processedImage: res.processed,
      borderInfo: res.borderInfo,
      preferClothing: mobileState.uploadMode === "clothing",
    });
    mobileState.classification = cls;
    if (mobileState.uploadMode === "clothing") {
      const resolvedCategory = cls.uploadKind === "fabric" ? "shirt" : cls.category;
      mobileState.bottom = null;
      assignCategoryTemplate(resolvedCategory);
    } else {
      assignCategoryTemplate(mobileState.category);
    }
  }

  const effProfile = getEffectiveProfile();
  if (mobileState.uploadMode === "clothing") {
    const atlas = buildGarmentAtlasPixels(res.processed, {
      dominantColor: res.dominantColor,
      mirrorBack: mobileState.texMap.mirrorBack,
      mappingStyle: mobileState.texMap.mappingStyle,
      cutoutAlpha: effProfile.cutoutAlpha,
      category: mobileState.category,
      neckStyle: effProfile.neckStyle,
    });
    mobileState.atlasCanvas = bufferToCanvas(atlas);
    mobileState.reliefMaps = buildGarmentReliefMaps(atlas);
    mobileState.fabricCanvas = null;
  } else {
    mobileState.fabricCanvas = bufferToCanvas(res.processed);
    mobileState.reliefMaps = buildGarmentReliefMaps(res.processed, { strength: 1.6 });
    mobileState.atlasCanvas = null;
  }

  syncEngine();
  emitToFlutter({
    type: "uploadProcessed",
    filename: mobileState.filename,
    originalDataUrl: mobileState.originalDataUrl,
    processedDataUrl: mobileState.processedDataUrl,
    dominantHex: rgbToHex(mobileState.dominantColor).toUpperCase(),
    category: mobileState.category,
    uploadMode: mobileState.uploadMode,
    confidence: mobileState.classification?.confidence || "medium",
    reason: mobileState.classification?.reason || "Ready on mannequin.",
    cutSummary: effProfile.cutSummary,
    dims: `${res.processed.width}×${res.processed.height}`,
  });
}

function loadImageUrl(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = url;
  });
}

window.MobileBridge = {
  async loadGarmentUpload(rawArg) {
    try {
      const req = typeof rawArg === "string" ? JSON.parse(rawArg) : rawArg;
      const img = await loadImageUrl(req.dataUrl);
      mobileState.filename = req.filename || "product.jpg";
      mobileState.uploadMode = req.mode === "fabric" ? "fabric" : "clothing";
      if (req.category) mobileState.category = req.category;
      if (req.enhance) Object.assign(mobileState.enhance, req.enhance);
      mobileState.enhance.removeBackground = mobileState.uploadMode === "clothing" ? (req.enhance?.removeBackground ?? true) : false;
      mobileState.enhance.autoCrop = mobileState.uploadMode === "clothing" ? (req.enhance?.autoCrop ?? true) : false;
      mobileState.rawBuffer = imageElementToBuffer(img, 840);
      mobileState.originalDataUrl = req.dataUrl && req.dataUrl.startsWith("data:")
        ? req.dataUrl
        : bufferToPngDataUrl(mobileState.rawBuffer);
      mobileState.top = null;
      mobileState.bottom = null;
      mobileState.full = null;
      rebuildTextures(true);
    } catch (err) {
      emitToFlutter({ type: "bridgeError", message: err?.message || String(err) });
    }
  },

  async loadSample(kind) {
    const c = document.createElement("canvas");
    const ctx = c.getContext("2d");
    if (kind === "tee") {
      c.width = 480;
      c.height = 520;
      ctx.fillStyle = "#f7f8fa";
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.fillStyle = "#1c1e24";
      ctx.beginPath();
      ctx.moveTo(165, 52);
      ctx.quadraticCurveTo(240, 88, 315, 52);
      ctx.lineTo(445, 118);
      ctx.lineTo(405, 225);
      ctx.lineTo(350, 200);
      ctx.lineTo(350, 470);
      ctx.lineTo(130, 470);
      ctx.lineTo(130, 200);
      ctx.lineTo(75, 225);
      ctx.lineTo(35, 118);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = "#f5f5f5";
      ctx.lineWidth = 4;
      ctx.strokeRect(182, 165, 116, 62);
      ctx.fillStyle = "#ffffff";
      ctx.font = "700 22px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("ATELIER", 240, 204);
      await this.loadGarmentUpload({
        dataUrl: c.toDataURL("image/png"),
        filename: "black-graphic-tshirt.png",
        mode: "clothing",
      });
    } else if (kind === "jeans") {
      c.width = 420;
      c.height = 580;
      ctx.fillStyle = "#f3f4f6";
      ctx.fillRect(0, 0, c.width, c.height);
      const grad = ctx.createLinearGradient(0, 40, 0, 540);
      grad.addColorStop(0, "#2f4e7e");
      grad.addColorStop(0.5, "#42689f");
      grad.addColorStop(1, "#2a456d");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(118, 42);
      ctx.lineTo(302, 42);
      ctx.lineTo(318, 175);
      ctx.lineTo(298, 540);
      ctx.lineTo(222, 540);
      ctx.lineTo(210, 215);
      ctx.lineTo(198, 540);
      ctx.lineTo(122, 540);
      ctx.lineTo(102, 175);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = "#c99746";
      ctx.lineWidth = 2.5;
      ctx.strokeRect(122, 46, 176, 22);
      await this.loadGarmentUpload({
        dataUrl: c.toDataURL("image/png"),
        filename: "indigo-denim-jeans.png",
        mode: "clothing",
      });
    } else if (kind === "fabric") {
      c.width = 360;
      c.height = 360;
      ctx.fillStyle = "#8a2232";
      ctx.fillRect(0, 0, 360, 360);
      for (let i = 0; i < 360; i += 60) {
        ctx.fillStyle = "rgba(24, 34, 62, 0.55)";
        ctx.fillRect(i, 0, 22, 360);
        ctx.fillRect(0, i, 360, 22);
        ctx.fillStyle = "rgba(245, 228, 185, 0.72)";
        ctx.fillRect(i + 28, 0, 4, 360);
        ctx.fillRect(0, i + 28, 360, 4);
      }
      await this.loadGarmentUpload({
        dataUrl: c.toDataURL("image/png"),
        filename: "tartan-fabric-swatch.png",
        mode: "fabric",
      });
    } else if (kind === "moto") {
      await this.loadGarmentUpload({
        dataUrl: "../store-mockup/img/moto-jacket-royal-blue.webp",
        filename: "moto-jacket-royal-blue.webp",
        mode: "clothing",
      });
    }
  },

  async applyState(rawArg) {
    const next = typeof rawArg === "string" ? JSON.parse(rawArg) : rawArg;
    let needsReprocess = false;
    let needsAtlasOnly = false;

    if (next.uploadMode && next.uploadMode !== mobileState.uploadMode) {
      mobileState.uploadMode = next.uploadMode;
      mobileState.enhance.removeBackground = mobileState.uploadMode === "clothing";
      mobileState.enhance.autoCrop = mobileState.uploadMode === "clothing";
      needsReprocess = true;
    }
    if (next.category && next.category !== mobileState.category) {
      mobileState.bottom = null;
      assignCategoryTemplate(next.category);
      needsAtlasOnly = true;
    }
    if (next.enhance) {
      Object.assign(mobileState.enhance, next.enhance);
      needsReprocess = true;
    }
    if (next.cutOverride) {
      Object.assign(mobileState.cutOverride, next.cutOverride);
      needsAtlasOnly = true;
    }
    if (next.texMap) {
      const prevStyle = mobileState.texMap.mappingStyle;
      const prevMirror = mobileState.texMap.mirrorBack;
      Object.assign(mobileState.texMap, next.texMap);
      if (next.texMap.mappingStyle !== prevStyle || next.texMap.mirrorBack !== prevMirror) {
        needsAtlasOnly = true;
      }
    }
    if (next.size) mobileState.size = next.size;
    if (next.hairStyle) mobileState.hairStyle = next.hairStyle;
    if (next.mannequinFinish) mobileState.mannequinFinish = next.mannequinFinish;
    if (next.backgroundId) mobileState.backgroundId = next.backgroundId;
    if (next.customBgDataUrl) {
      mobileState.customBgImage = await loadImageUrl(next.customBgDataUrl);
      mobileState.backgroundId = "custom";
    }
    if (next.poseId && next.poseId !== mobileState.poseId && POSE_BY_ID[next.poseId]) {
      mobileState.poseId = next.poseId;
      engine.setPose(next.poseId, { frameCamera: true });
    }

    if (needsReprocess && mobileState.rawBuffer) {
      rebuildTextures(false);
    } else if (needsAtlasOnly && mobileState.rawBuffer) {
      rebuildTextures(false);
    } else {
      syncEngine();
    }
  },

  setPose(poseId) {
    if (!POSE_BY_ID[poseId]) return;
    mobileState.poseId = poseId;
    engine.setPose(poseId, { frameCamera: true });
  },

  setTurntable(on) {
    engine.setSpin(Boolean(on));
  },

  resetStudio() {
    mobileState.rawBuffer = null;
    mobileState.originalDataUrl = "";
    mobileState.processedBuffer = null;
    mobileState.processedDataUrl = "";
    mobileState.atlasCanvas = null;
    mobileState.reliefMaps = null;
    mobileState.fabricCanvas = null;
    mobileState.top = null;
    mobileState.bottom = null;
    mobileState.full = null;
    mobileState.poseId = "front_standing";
    syncEngine();
    engine.setPose("front_standing", { frameCamera: true });
  },

  async renderSnapshots(rawArg) {
    const req = typeof rawArg === "string" ? JSON.parse(rawArg) : rawArg;
    const poseIds = Array.isArray(req.poseIds) && req.poseIds.length ? req.poseIds : ["front_standing"];
    const poses = poseIds.map((id) => POSE_BY_ID[id]).filter(Boolean);
    const width = req.width || 1080;
    const height = req.height || 1440;
    const format = req.format || "image/png";
    const shots = await renderBatchPoseImages({
      engine,
      poses,
      backgroundId: mobileState.backgroundId,
      customBackgroundImage: mobileState.customBgImage,
      width,
      height,
      format,
      labelSlug: `${mobileState.category}_size-${mobileState.size}`,
    });
    emitToFlutter({
      type: "snapshotsReady",
      shots: shots.map((s) => ({
        poseId: s.poseId,
        poseName: s.poseName,
        filename: s.filename,
        width: s.width,
        height: s.height,
        dataUrl: s.dataUrl,
      })),
    });
  },

  async renderAiPoseGuide(rawArg) {
    const req = typeof rawArg === "string" ? JSON.parse(rawArg) : rawArg;
    const poseId = req.poseId || "front_standing";
    const prevPose = engine.getCurrentPoseId();
    const prevCam = engine.getCameraState();
    await engine.updateScene({
      size: mobileState.size,
      mannequinFinish: mobileState.mannequinFinish === "charcoal" ? "original" : mobileState.mannequinFinish,
      hairStyle: req.gender || "female",
      top: "tpl_tshirt",
      bottom: req.bottom || "tpl_jeans",
      full: null,
      poseId,
      backgroundId: req.bgId || mobileState.backgroundId,
      customTexture: null,
    });
    const hiW = 1152;
    const hiH = 1536;
    const glCanvas = engine.renderPoseSnapshot(poseId, hiW, hiH);
    const comp = document.createElement("canvas");
    comp.width = 768;
    comp.height = 1024;
    const ctx = comp.getContext("2d");
    const bgId = req.bgId || mobileState.backgroundId || "white_studio";
    drawBackgroundToCanvas(ctx, 768, 1024, bgId === "custom" && !mobileState.customBgImage ? "white_studio" : bgId, mobileState.customBgImage);
    if (req.focusUpper) {
      const sh = Math.round(hiH * 0.73);
      const sw = Math.round(sh * 0.75);
      ctx.drawImage(glCanvas, Math.round((hiW - sw) * 0.5), Math.round(hiH * 0.045), sw, sh, 0, 0, 768, 1024);
    } else {
      ctx.drawImage(glCanvas, 0, 0, hiW, hiH, 0, 0, 768, 1024);
    }
    const dataUrl = comp.toDataURL("image/jpeg", 0.94);
    syncEngine();
    engine.setPose(prevPose, { frameCamera: false });
    engine.resizeToContainer();
    engine.setCameraState(prevCam);
    emitToFlutter({ type: "aiPoseGuideReady", poseId, dataUrl });
  },
};

(async function boot() {
  window.addEventListener("message", (event) => {
    const data = event?.data;
    if (!data || typeof data !== "object" || !data.vtoBridgeCall) return;
    const fn = window.MobileBridge?.[data.vtoBridgeCall];
    if (typeof fn === "function") {
      fn.call(window.MobileBridge, data.arg);
    }
  });
  await loadFitConfig("../models/fit.json");
  syncEngine();
  emitToFlutter({ type: "stageReady" });
})();
