import {
  CATEGORIES,
  CATEGORY_BY_ID,
  MANNEQUIN_SIZES,
  MANNEQUIN_FINISHES,
  MANNEQUIN_HAIRS,
  GARMENT_TEMPLATES,
  FABRIC_FINISHES,
  POSES,
  POSE_BY_ID,
  BACKGROUNDS,
  BACKGROUND_BY_ID,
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
import {
  renderBatchPoseImages,
  triggerDownload,
  downloadAllAsZip,
} from "../src/exporter.js?v=20261202x";
import {
  buildAiPrompt,
  buildIdmGarmentDescription,
  checkLocalProxyStatus,
  parsePromptDirectives,
  renderBatchAiTryOn,
} from "../src/aiTryOn.js?v=20261213a";

const $ = (id) => document.getElementById(id);
const STORAGE_KEY = "vto_saved_looks_v1";
const AI_SESSION_KEY = "vto_ai_provider_session_v1";

const state = {
  studioMode: "non-ai", // "non-ai" | "ai"

  uploadMode: "clothing", // "clothing" | "fabric"
  filename: "",
  rawImageEl: null,
  rawBuffer: null,
  rawDataUrl: "",
  processedBuffer: null,
  processedDataUrl: "",
  dominantColor: [30, 32, 38],
  atlasCanvas: null,
  reliefMaps: null,
  fabricCanvas: null,
  applyUploadedTex: true,

  category: "tshirt",
  classification: null,
  cutOverride: {
    hemStyle: "auto",
    sleeveStyle: "auto",
    neckStyle: "auto",
    fitStyle: "auto",
    bottomLength: "auto",
    cutoutAlpha: null,
  },

  // Pixel-faithful defaults: the garment texture keeps the uploaded photo's exact colours.
  // Contrast/crispness stay available as opt-in sliders.
  enhance: {
    removeBackground: true,
    removeInnerCutouts: false,
    autoCrop: true,
    autoEnhance: false,
    bgTolerance: 30,
    brightness: 0,
    contrast: 0,
    sharpen: 0,
    topCropRatio: 0,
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

  size: "S",
  mannequinFinish: "original",
  hairStyle: "female",
  top: null,
  bottom: null,
  full: null,

  activePoseId: "front_standing",
  selectedPoseIds: new Set(["front_standing", "walking", "hand_on_hip"]),

  backgroundId: "white_studio",
  customBgImage: null,
  customBgDataUrl: "",

  // AI Mode state
  ai: {
    provider: "proxy",
    model: "gemini-2.5-flash-image",
    apiKey: "",
    customEndpoint: "",
    proxyStatus: { available: false },
    modelImageDataUrl: "",
    backgroundImageDataUrl: "",
    usePoseGuide: false,
    modelDesc: "editorial fashion model, natural pose and realistic skin texture",
    backgroundDesc: "",
    styleDesc: "crisp 85mm studio fashion photography, balanced natural lighting",
    userPrompt: "",
    includeCustomPose: false,
    customPoseText: "",
    isCustomPrompt: false,
    customPromptText: "",
    fallbackGender: "auto",
    fallbackBottom: "auto",
    useAutoMask: true,
    autoCrop: false,
    useRawGarment: true,
    steps: 30,
    seed: 42,
    maskHasStrokes: false,
    brushSize: 28,
    userClearedModel: false,
  },

  generatedShots: [],
  savedShots: loadSavedLooks(),
  modalShot: null,
};

function loadSavedLooks() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function persistSavedLooks() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.savedShots.slice(0, 12)));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

function loadAiSessionPrefs() {
  try {
    const raw = sessionStorage.getItem(AI_SESSION_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (saved.provider) state.ai.provider = saved.provider;
    // gpt-image-1 was shut down by OpenAI on 2026-10-23; migrate saved sessions to its replacement.
    if (saved.model) state.ai.model = saved.model === "gpt-image-1" ? "gpt-image-2.6-sunburst" : saved.model;
    if (saved.apiKey) state.ai.apiKey = saved.apiKey;
    if (saved.customEndpoint) state.ai.customEndpoint = saved.customEndpoint;
  } catch {}
}

function saveAiSessionPrefs() {
  try {
    sessionStorage.setItem(
      AI_SESSION_KEY,
      JSON.stringify({
        provider: state.ai.provider,
        model: state.ai.model,
        apiKey: state.ai.apiKey,
        customEndpoint: state.ai.customEndpoint,
      })
    );
  } catch {}
}

function rgbToHex([r, g, b]) {
  return "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("");
}

// ---------------- Initialize Three.js Studio Engine ----------------
const stageBgCanvas = $("stageBgCanvas");
const stageWrap = $("stageWrap");
const engine = new TryOnEngine($("stage3dHost"), {
  onSpinChange: (on) => {
    $("turntableBtn").setAttribute("aria-pressed", String(on));
  },
  onStatusChange: (msg, isErr) => {
    const el = $("stageStatus");
    el.hidden = !msg;
    el.textContent = msg;
    el.classList.toggle("err", Boolean(isErr));
  },
});

function renderStageBackground() {
  const w = Math.max(300, stageWrap.clientWidth * Math.min(window.devicePixelRatio || 1, 2));
  const h = Math.max(400, stageWrap.clientHeight * Math.min(window.devicePixelRatio || 1, 2));
  if (stageBgCanvas.width !== w || stageBgCanvas.height !== h) {
    stageBgCanvas.width = w;
    stageBgCanvas.height = h;
  }
  const ctx = stageBgCanvas.getContext("2d");
  drawBackgroundToCanvas(ctx, w, h, state.backgroundId, state.customBgImage);
}
new ResizeObserver(renderStageBackground).observe(stageWrap);

// ---------------- Populate Static Dropdowns ----------------
function initSelectors() {
  const catOpts = CATEGORIES.map((c) => `<option value="${c.id}">${c.label}</option>`).join("");
  $("categorySelect").innerHTML = catOpts;
  $("fabricGarmentSelect").innerHTML = catOpts;

  $("fabricFinishSelect").innerHTML = Object.entries(FABRIC_FINISHES)
    .map(([id, f]) => `<option value="${id}">${f.label}</option>`)
    .join("");
}

// ---------------- Studio Mode Switcher (Non-AI vs AI) ----------------
function setStudioMode(mode) {
  state.studioMode = mode === "ai" ? "ai" : "non-ai";
  const isAi = state.studioMode === "ai";

  $("studioModeNonAiBtn").setAttribute("aria-pressed", String(!isAi));
  $("studioModeAiBtn").setAttribute("aria-pressed", String(isAi));
  $("studioModeBadge").textContent = isAi
    ? "AI Prompt · Image Generation"
    : "Non-AI Model · 3D Mannequin";

  document.querySelectorAll("[data-mode-only]").forEach((el) => {
    el.hidden = el.getAttribute("data-mode-only") !== state.studioMode;
  });

  $("bgStepNum").textContent = "4";
  $("poseStepNum").textContent = "5";
  $("nonAiStageStepNum").textContent = "6";
  $("aiStageStepNum").textContent = "7";
  $("genStepNum").textContent = isAi ? "8" : "7";
  $("savedStepNum").textContent = isAi ? "9" : "8";

  if (!isAi) {
    engine.resizeToContainer();
    renderStageBackground();
  } else if (!state.ai.modelImageDataUrl && !state.ai.userClearedModel && state.ai.proxyStatus?.available && usesIdmVtonProvider()) {
    loadIdmSampleModel("00034_00.jpg", true);
  }
  renderUI();
}

function resetCutOverrides() {
  Object.assign(state.cutOverride, {
    hemStyle: "auto",
    sleeveStyle: "auto",
    neckStyle: "auto",
    fitStyle: "auto",
    bottomLength: "auto",
    cutoutAlpha: null,
  });
}

function getEffectiveGarmentProfile() {
  const det = state.uploadMode === "clothing" ? (state.classification?.profile || {}) : {};
  const ov = state.cutOverride;
  const hemStyle = ov.hemStyle !== "auto" ? ov.hemStyle : (det.hemStyle || "regular");
  const hemY = ov.hemStyle !== "auto" ? null : (det.hemY ?? null);
  const sleeveStyle = ov.sleeveStyle !== "auto" ? ov.sleeveStyle : (det.sleeveStyle || "auto");
  const neckStyle = ov.neckStyle !== "auto" ? ov.neckStyle : (det.neckStyle || "auto");
  const fitStyle = ov.fitStyle !== "auto" ? ov.fitStyle : (det.fitStyle || "auto");
  const bottomLength = ov.bottomLength !== "auto" ? ov.bottomLength : (det.bottomLength || "auto");
  const cutoutAlpha = ov.cutoutAlpha !== null ? Boolean(ov.cutoutAlpha) : Boolean(det.cutoutAlpha);

  const summaryParts = [];
  if (hemStyle !== "regular") summaryParts.push(hemStyle.replace("_", " "));
  if (sleeveStyle !== "auto" && sleeveStyle !== "none") summaryParts.push(sleeveStyle.replace("_", "/"));
  if (neckStyle !== "auto" && neckStyle !== "none") summaryParts.push(neckStyle);
  if (bottomLength !== "auto" && ["skirt", "shorts", "dress"].includes(state.category)) summaryParts.push(bottomLength);
  return {
    hemStyle,
    hemY,
    hemShape: det.hemShape || "auto",
    sleeveStyle,
    neckStyle,
    neckDepth: det.neckDepth ?? 0.085,
    neckWidth: det.neckWidth ?? 0.34,
    fitStyle,
    bottomLength,
    cutoutAlpha,
    cutSummary: summaryParts.join(" · ") || det.cutSummary || "standard cut",
  };
}

// ---------------- Image Upload & Non-AI Processing ----------------
function rebuildTextureAndSync(runClassify = false) {
  if (!state.rawBuffer) return;

  const result = processImageBuffer(state.rawBuffer, {
    mode: state.uploadMode,
    ...state.enhance,
  });

  state.processedBuffer = result.processed;
  state.dominantColor = result.dominantColor;
  state.processedDataUrl = bufferToPngDataUrl(result.processed);

  if (runClassify) {
    resetCutOverrides();
    const cls = classifyUploadedImage({
      filename: state.filename,
      processedImage: result.processed,
      borderInfo: result.borderInfo,
      // In Clothing Photo mode an edge-to-edge garment must still get its real cut
      // (sleeve length, neckline, hem) instead of a generic long-sleeve fallback.
      preferClothing: state.uploadMode === "clothing",
    });
    state.classification = cls;

    // Only auto-switch to Fabric mode on explicit fabric filename keywords,
    // NEVER discard Clothing Item mode when a room/lifestyle backdrop has uneven borders.
    if (cls.uploadKind === "fabric" && cls.method === "filename keyword" && state.uploadMode === "clothing") {
      selectCategory(state.category, true);
      setUploadMode("fabric", true);
      renderClassificationBox();
      return;
    }

    if (state.uploadMode === "clothing") {
      const resolvedCategory = cls.uploadKind === "fabric" ? "shirt" : cls.category;
      selectCategory(resolvedCategory, true);
      if (CATEGORY_BY_ID[resolvedCategory]?.slot === "top" && !state.bottom) {
        state.bottom = "tpl_pants";
      }
    }
    renderClassificationBox();
  }

  const effProfile = getEffectiveGarmentProfile();
  if (state.uploadMode === "clothing") {
    const atlas = buildGarmentAtlasPixels(result.processed, {
      dominantColor: result.dominantColor,
      mirrorBack: state.texMap.mirrorBack,
      mappingStyle: state.texMap.mappingStyle,
      cutoutAlpha: effProfile.cutoutAlpha,
      category: state.category,
      neckStyle: effProfile.neckStyle,
    });
    state.atlasCanvas = bufferToCanvas(atlas);
    state.reliefMaps = buildGarmentReliefMaps(atlas);
    state.fabricCanvas = null;
  } else {
    state.fabricCanvas = bufferToCanvas(result.processed);
    state.reliefMaps = buildGarmentReliefMaps(result.processed, { strength: 1.6 });
    state.atlasCanvas = null;
  }

  $("uploadPreviewWrap").hidden = false;
  $("procPreviewImg").src = state.processedDataUrl;
  $("procDims").textContent = `${result.processed.width}×${result.processed.height}`;
  const hex = rgbToHex(result.dominantColor);
  $("domColorDot").style.background = hex;
  $("domColorHex").textContent = hex.toUpperCase();

  syncEngine();
}

function selectCategory(categoryId, autoAssignTemplate = true) {
  state.category = categoryId;
  $("categorySelect").value = categoryId;
  $("fabricGarmentSelect").value = categoryId;

  if (autoAssignTemplate) {
    const cat = CATEGORY_BY_ID[categoryId];
    const tplId = cat?.defaultTemplate || "tpl_tshirt";
    equipTemplate(tplId);
    if (cat?.slot === "top" && !state.bottom) {
      state.bottom = "tpl_pants";
    } else if (cat?.slot === "bottom") {
      state.top = null;
    }
  }
  renderUI();
}

function equipTemplate(templateId) {
  const spec = GARMENT_TEMPLATES[templateId];
  if (!spec) return;
  if (spec.slot === "full") {
    state.full = spec.id;
    state.top = null;
    state.bottom = null;
  } else if (spec.slot === "top") {
    state.top = spec.id;
    state.full = null;
  } else if (spec.slot === "bottom") {
    state.bottom = spec.id;
    state.full = null;
  }
  if (spec.defaultFinish && !state.rawBuffer) {
    state.texMap.finish = spec.defaultFinish;
  }
}

function setUploadMode(mode, reprocess = true) {
  state.uploadMode = mode;
  $("modeClothingBtn").setAttribute("aria-pressed", String(mode === "clothing"));
  $("modeFabricBtn").setAttribute("aria-pressed", String(mode === "fabric"));
  $("clothingCategoryPanel").hidden = mode !== "clothing";
  $("fabricTargetPanel").hidden = mode !== "fabric";
  $("photoMapStyleWrap").hidden = mode !== "clothing";
  $("photoMapSliders").hidden = mode !== "clothing";
  $("cutoutAlphaWrap").hidden = mode !== "clothing";
  $("mirrorBackWrap").hidden = mode !== "clothing";
  $("fabricMapSliders").hidden = mode !== "fabric";

  state.enhance.removeBackground = mode === "clothing";
  state.enhance.autoCrop = mode === "clothing";
  $("optRemoveBg").checked = state.enhance.removeBackground;
  $("optAutoCrop").checked = state.enhance.autoCrop;

  if (reprocess && state.rawBuffer) {
    rebuildTextureAndSync(false);
  }
  renderUI();
}

function resetUploadedGarmentControls() {
  state.enhance.topCropRatio = 0;
  $("topCropSlider").value = 0;
  $("topCropVal").textContent = "0%";

  state.texMap.texZoom = 1.0;
  state.texMap.texOffsetX = 0;
  state.texMap.texOffsetY = 0;
  state.texMap.mirrorBack = false;
  $("texZoomSlider").value = 1.0;
  $("texZoomVal").textContent = "1.00×";
  $("texYSlider").value = 0;
  $("texYVal").textContent = "0.00";
  $("mirrorBackChk").checked = false;

  if (state.generatedShots.length > 0) {
    state.generatedShots = [];
    renderGeneratedGallery();
    renderAiBoard();
  }
  if (state.ai.maskHasStrokes) {
    clearIdmMask();
  }
}

function loadSourceImage(imgEl, filename) {
  resetUploadedGarmentControls();
  state.rawImageEl = imgEl;
  state.filename = filename;
  state.rawBuffer = imageElementToBuffer(imgEl, 840);
  try {
    const rw = imgEl.naturalWidth || imgEl.width || 768;
    const rh = imgEl.naturalHeight || imgEl.height || 1024;
    // Untouched original photo for the AI providers (no background removal / enhancement),
    // kept at high resolution so prints, logos and fabric texture survive the transfer.
    const maxSide = 1536;
    const s = Math.min(1, maxSide / Math.max(rw, rh));
    const rc = document.createElement("canvas");
    rc.width = Math.max(1, Math.round(rw * s));
    rc.height = Math.max(1, Math.round(rh * s));
    const rctx = rc.getContext("2d");
    rctx.fillStyle = "#ffffff";
    rctx.fillRect(0, 0, rc.width, rc.height);
    rctx.drawImage(imgEl, 0, 0, rc.width, rc.height);
    state.rawDataUrl = rc.toDataURL("image/jpeg", 0.95);
  } catch {
    state.rawDataUrl = "";
  }
  state.applyUploadedTex = true;
  $("origPreviewImg").src = imgEl.src;
  $("origDims").textContent = `${imgEl.naturalWidth || imgEl.width}×${imgEl.naturalHeight || imgEl.height}`;
  // Uploading a new garment or fabric swatch replaces any previously worn items on the mannequin
  // so old jackets, tops, or pants never overlap with the newly uploaded garment.
  state.top = null;
  state.bottom = null;
  state.full = null;
  if (state.uploadMode === "fabric") {
    selectCategory(state.category, true);
  }
  rebuildTextureAndSync(true);
}

function readImageFileAsDataUrl(file, onLoad) {
  if (!file || !file.type.startsWith("image/")) return;
  const reader = new FileReader();
  reader.onload = () => onLoad(reader.result);
  reader.readAsDataURL(file);
}

function handleUploadedFile(file) {
  readImageFileAsDataUrl(file, (dataUrl) => {
    const img = new Image();
    img.onload = () => loadSourceImage(img, file.name);
    img.src = dataUrl;
  });
}

// ---------------- Sample Generators for Instant Testing ----------------
function loadSampleCanvas(kind) {
  const c = document.createElement("canvas");
  const ctx = c.getContext("2d");

  if (kind === "tee") {
    c.width = 480; c.height = 520;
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
    ctx.font = "700 22px Figtree, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("ATELIER", 240, 204);
    loadCanvasAsUpload(c, "black-graphic-tshirt.png", "clothing");
  } else if (kind === "jeans") {
    c.width = 420; c.height = 580;
    ctx.fillStyle = "#f3f4f6";
    ctx.fillRect(0, 0, c.width, c.height);
    const grad = ctx.createLinearGradient(0, 40, 0, 540);
    grad.addColorStop(0, "#2f4e7e");
    grad.addColorStop(0.5, "#42689f");
    grad.addColorStop(1, "#2a456d");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(118, 42); ctx.lineTo(302, 42);
    ctx.lineTo(318, 175); ctx.lineTo(298, 540); ctx.lineTo(222, 540);
    ctx.lineTo(210, 215); ctx.lineTo(198, 540); ctx.lineTo(122, 540);
    ctx.lineTo(102, 175); ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "#c99746";
    ctx.lineWidth = 2.5;
    ctx.strokeRect(122, 46, 176, 22);
    loadCanvasAsUpload(c, "indigo-denim-jeans.png", "clothing");
  } else if (kind === "fabric") {
    c.width = 360; c.height = 360;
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
    loadCanvasAsUpload(c, "tartan-fabric-swatch.png", "fabric");
  } else if (kind === "moto") {
    const img = new Image();
    img.onload = () => {
      setUploadMode("clothing", false);
      loadSourceImage(img, "moto-jacket-royal-blue.webp");
    };
    img.src = "../store-mockup/img/moto-jacket-royal-blue.webp";
  }
}

function loadCanvasAsUpload(canvas, filename, preferredMode) {
  setUploadMode(preferredMode, false);
  const img = new Image();
  img.onload = () => loadSourceImage(img, filename);
  img.src = canvas.toDataURL("image/png");
}

// ---------------- Sync Three.js Engine ----------------
function activeTargetSlot() {
  const cat = CATEGORY_BY_ID[state.category];
  return cat ? cat.slot : "top";
}

function syncEngine() {
  const hasTex = Boolean(state.rawBuffer && state.applyUploadedTex);
  const effProfile = getEffectiveGarmentProfile();
  const customTex = hasTex
    ? {
        enabled: true,
        kind: state.uploadMode,
        targetSlot: activeTargetSlot(),
        canvas: state.uploadMode === "fabric" ? state.fabricCanvas : state.atlasCanvas,
        reliefMaps: state.reliefMaps,
        dominantColor: state.dominantColor,
        cutoutAlpha: state.uploadMode === "clothing" && effProfile.cutoutAlpha,
        ...state.texMap,
      }
    : null;

  engine.updateScene({
    size: state.size,
    mannequinFinish: state.mannequinFinish,
    hairStyle: state.hairStyle,
    top: state.top,
    bottom: state.bottom,
    full: state.full,
    poseId: state.activePoseId,
    backgroundId: state.backgroundId,
    customTexture: customTex,
    garmentProfile: effProfile,
    profileTargetSlot: activeTargetSlot(),
  });
  renderStageBackground();
  renderUI();
}

// ---------------- AI Mode Helpers ----------------
function getEffectiveAiBackgroundUrl() {
  if (state.ai.backgroundImageDataUrl) return state.ai.backgroundImageDataUrl;
  if (state.backgroundId === "custom" && state.customBgDataUrl) return state.customBgDataUrl;
  return "";
}

function getSelectedAiPoses() {
  const selected = POSES.filter((p) => state.selectedPoseIds.has(p.id)).map((p) => ({
    id: p.id,
    name: p.name,
  }));
  if (state.ai.includeCustomPose && state.ai.customPoseText.trim()) {
    selected.push({
      id: "custom_pose",
      name: "Custom Posture",
      customText: state.ai.customPoseText.trim(),
    });
  }
  return selected;
}

function getAiPromptParams() {
  return {
    uploadKind: state.uploadMode,
    category: state.category,
    profile: getEffectiveGarmentProfile(),
    modelDesc: state.ai.modelDesc,
    backgroundDesc: state.ai.backgroundDesc,
    backgroundId: state.backgroundId,
    styleDesc: state.ai.styleDesc,
    userPrompt: state.ai.userPrompt,
  };
}

async function loadIdmSampleModel(sampleFile, silent = false) {
  if (!sampleFile) return;
  try {
    const res = await fetch(`/api/idm-sample?file=${encodeURIComponent(sampleFile)}`);
    const data = await res.json();
    if (!res.ok || !data.dataUrl) {
      throw new Error(data.error || "Failed to load IDM-VTON sample model");
    }
    state.ai.modelImageDataUrl = data.dataUrl;
    state.ai.userClearedModel = false;
    clearIdmMask();
    if (!silent) {
      setAiAlert(`Loaded real human studio model (${sampleFile}).`, "info");
    }
    renderAiBoard();
  } catch (err) {
    if (!silent) {
      setAiAlert(`Sample human load failed: ${err.message}. You can upload any photo in Step 4 instead.`, "error");
    }
  }
}

function usesIdmVtonProvider() {
  const p = state.ai.provider;
  const ps = state.ai.proxyStatus;
  if (p === "idm_vton" || p === "idm_vton_replicate") return true;
  return p === "proxy" && Boolean(ps.available && (ps.hf || ps.replicate) && !ps.gemini && !ps.openai);
}

// Offscreen binary mask (768x1024, white strokes on black) + visual overlay (384x512)
const idmMaskCanvas = document.createElement("canvas");
idmMaskCanvas.width = 768;
idmMaskCanvas.height = 1024;
const idmMaskCtx = idmMaskCanvas.getContext("2d");

const idmTintCanvas = document.createElement("canvas");
idmTintCanvas.width = 384;
idmTintCanvas.height = 512;
const idmTintCtx = idmTintCanvas.getContext("2d");

let cachedBrushBgUrl = "";
let cachedBrushBgImg = null;

function clearIdmMask() {
  idmMaskCtx.fillStyle = "#000000";
  idmMaskCtx.fillRect(0, 0, idmMaskCanvas.width, idmMaskCanvas.height);
  idmTintCtx.clearRect(0, 0, idmTintCanvas.width, idmTintCanvas.height);
  state.ai.maskHasStrokes = false;
  redrawBrushCanvas();
}
clearIdmMask();

function redrawBrushCanvas() {
  const canvas = $("aiBrushCanvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;
  ctx.fillStyle = "#eceae5";
  ctx.fillRect(0, 0, w, h);

  const dUrl = state.ai.modelImageDataUrl;
  if (dUrl) {
    if (cachedBrushBgUrl !== dUrl) {
      cachedBrushBgUrl = dUrl;
      const img = new Image();
      img.onload = () => {
        cachedBrushBgImg = img;
        redrawBrushCanvas();
      };
      img.src = dUrl;
      return;
    }
    if (cachedBrushBgImg) {
      const iw = cachedBrushBgImg.naturalWidth || cachedBrushBgImg.width;
      const ih = cachedBrushBgImg.naturalHeight || cachedBrushBgImg.height;
      const sc = Math.min(w / iw, h / ih);
      const dw = Math.round(iw * sc);
      const dh = Math.round(ih * sc);
      ctx.drawImage(cachedBrushBgImg, Math.round((w - dw) * 0.5), Math.round((h - dh) * 0.5), dw, dh);
    }
  } else {
    ctx.fillStyle = "#6c707a";
    ctx.font = "13px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("Upload or choose a Model Photo above", w * 0.5, h * 0.46);
    ctx.fillText("then paint garment region here", w * 0.5, h * 0.52);
  }

  ctx.save();
  ctx.globalAlpha = 0.48;
  ctx.drawImage(idmTintCanvas, 0, 0, w, h);
  ctx.restore();
}

function paintIdmBrush(clientX, clientY) {
  const canvas = $("aiBrushCanvas");
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const x = ((clientX - rect.left) / rect.width) * canvas.width;
  const y = ((clientY - rect.top) / rect.height) * canvas.height;
  const r = state.ai.brushSize * 0.5;

  idmTintCtx.fillStyle = "#e11d48";
  idmTintCtx.beginPath();
  idmTintCtx.arc(x, y, r, 0, Math.PI * 2);
  idmTintCtx.fill();

  idmMaskCtx.fillStyle = "#ffffff";
  idmMaskCtx.beginPath();
  idmMaskCtx.arc(x * 2, y * 2, r * 2, 0, Math.PI * 2);
  idmMaskCtx.fill();

  state.ai.maskHasStrokes = true;
  redrawBrushCanvas();
}

async function compositeDataUrlOnSolidBg(dataUrl, bgColor = "#ffffff", padFrac = 0.05) {
  if (!dataUrl) return "";
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const iw = img.naturalWidth || img.width;
      const ih = img.naturalHeight || img.height;
      if (!iw || !ih) {
        resolve(dataUrl);
        return;
      }
      const cw = padFrac > 0 ? 768 : Math.min(iw, 1280);
      const ch = padFrac > 0 ? 1024 : Math.round((cw / iw) * ih);
      const c = document.createElement("canvas");
      c.width = cw;
      c.height = ch;
      const ctx = c.getContext("2d");
      ctx.fillStyle = bgColor;
      ctx.fillRect(0, 0, cw, ch);
      if (padFrac > 0) {
        const maxW = cw * (1 - padFrac * 2);
        const maxH = ch * (1 - padFrac * 2);
        const scale = Math.min(maxW / iw, maxH / ih);
        const dw = Math.round(iw * scale);
        const dh = Math.round(ih * scale);
        const dx = Math.round((cw - dw) * 0.5);
        const dy = Math.round((ch - dh) * 0.5);
        ctx.drawImage(img, dx, dy, dw, dh);
      } else {
        ctx.drawImage(img, 0, 0, cw, ch);
      }
      resolve(c.toDataURL("image/jpeg", 0.94));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

function dataUrlToImage(dataUrl) {
  return new Promise((resolve) => {
    if (!dataUrl) {
      resolve(null);
      return;
    }
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

function resolveAiFallbackTarget() {
  const customText = state.ai.isCustomPrompt
    ? ($("aiLivePromptPreview")?.value ?? state.ai.customPromptText ?? "")
    : "";
  // Put custom Card 9 text last so explicit edits there override Card 5 cues cleanly
  const combined = [state.ai.modelDesc, state.ai.backgroundDesc, state.ai.userPrompt, customText]
    .filter(Boolean)
    .join(" ");
  const directives = parsePromptDirectives(combined, {
    category: state.category,
    uploadKind: state.uploadMode,
  });
  const garmentDirectives = state.ai.isCustomPrompt
    ? parsePromptDirectives(customText, { category: state.category, uploadKind: state.uploadMode })
    : directives;
  const gender = state.ai.fallbackGender !== "auto" ? state.ai.fallbackGender : directives.gender || state.hairStyle || "female";
  const bottom =
    state.ai.fallbackBottom !== "auto"
      ? state.ai.fallbackBottom
      : directives.bottom ||
        (["jeans", "pants", "skirt", "shorts"].includes(state.category) ? state.bottom : "tpl_jeans");
  const hasCustomBg = Boolean(getEffectiveAiBackgroundUrl());
  const backgroundId = hasCustomBg ? "custom" : directives.backgroundId || state.backgroundId || "white_studio";
  const isTopCategory = ["shirt", "tshirt", "hoodie", "jacket", "other"].includes(state.category);
  const focusUpper = isTopCategory && state.ai.fallbackBottom === "auto" && !directives.fullBody;
  return {
    gender,
    bottom,
    bottomLabel: GARMENT_TEMPLATES[bottom]?.name || bottom,
    backgroundId,
    focusUpper,
    idmGarmentDes: state.ai.isCustomPrompt
      ? garmentDirectives.idmGarmentDes
      : buildIdmGarmentDescription(getAiPromptParams()),
  };
}

function updateAiPromptNote() {
  const isIdmMode = usesIdmVtonProvider();
  if (!isIdmMode) {
    $("aiPromptNote").textContent =
      "Full multimodal prompt sent directly to your selected AI model along with your uploaded reference images.";
    return;
  }
  if (state.ai.modelImageDataUrl) {
    const garmentDes = resolveAiFallbackTarget().idmGarmentDes;
    $("aiPromptNote").textContent =
      `IDM-VTON transfers Step 1 onto your uploaded Step 4 human photo · Garment prompt sent: "${garmentDes}".`;
    return;
  }
  const target = resolveAiFallbackTarget();
  const genderLabel = target.gender === "male" ? "Male 3D Model" : "Female 3D Model";
  const framingLabel = target.focusUpper ? "Upper 3:4 Portrait" : "Full-Body 3:4";
  const bgLabel = target.backgroundId === "custom" ? "Custom Background" : BACKGROUND_BY_ID[target.backgroundId]?.name || target.backgroundId;
  $("aiPromptNote").textContent =
    `Parsed Target → ${genderLabel} · ${target.bottomLabel} · ${framingLabel} · ${bgLabel} · IDM garment prompt: "${target.idmGarmentDes}"`;
}

function renderOpaquePoseSnapshot(
  poseId,
  width = 768,
  height = 1024,
  focusUpper = false,
  overrideBgId = null,
  overrideBgImg = null
) {
  const hiW = 1152;
  const hiH = 1536;
  const glCanvas = engine.renderPoseSnapshot(poseId, hiW, hiH);
  const comp = document.createElement("canvas");
  comp.width = width;
  comp.height = height;
  const ctx = comp.getContext("2d");
  const bgImg = overrideBgImg || state.customBgImage;
  const rawBgId = overrideBgId || state.backgroundId;
  const bgId =
    rawBgId && rawBgId !== "custom"
      ? rawBgId
      : bgImg
        ? "custom"
        : "white_studio";
  drawBackgroundToCanvas(ctx, width, height, bgId, bgImg);
  if (focusUpper) {
    // Upper 3:4 portrait framing (head to upper knee) gives IDM-VTON crisp torso & arm detail
    const sh = Math.round(hiH * 0.73);
    const sw = Math.round(sh * 0.75);
    const sx = Math.round((hiW - sw) * 0.5);
    const sy = Math.round(hiH * 0.045);
    ctx.drawImage(glCanvas, sx, sy, sw, sh, 0, 0, width, height);
  } else {
    ctx.drawImage(glCanvas, 0, 0, hiW, hiH, 0, 0, width, height);
  }
  return comp.toDataURL("image/jpeg", 0.94);
}

/**
 * Garment image sent to every AI provider. The original upload is the ground truth for
 * colour, print and construction, so it is preferred over the heuristic cut-out (which can
 * clip garment edges or leave halos). "Raw Garment Photo" off falls back to the cut-out.
 */
function aiGarmentSourceUrl() {
  return state.ai.useRawGarment && state.rawDataUrl ? state.rawDataUrl : state.processedDataUrl;
}

function isAiProviderConfigured() {
  const p = state.ai.provider;
  const ps = state.ai.proxyStatus;
  if (p === "proxy") {
    return Boolean(ps.available && (ps.gemini || ps.openai || ps.hf || ps.replicate || ps.custom));
  }
  if (p === "idm_vton") {
    return Boolean(state.ai.apiKey.trim()) || Boolean(ps.available && (ps.hf || ps.replicate));
  }
  if (p === "idm_vton_replicate") {
    return Boolean(state.ai.apiKey.trim()) || Boolean(ps.available && ps.replicate);
  }
  if (p === "gemini" || p === "openai") return Boolean(state.ai.apiKey.trim());
  if (p === "custom") return Boolean(state.ai.customEndpoint.trim());
  return false;
}

function renderAiBoard() {
  const p = state.ai.provider;
  const ps = state.ai.proxyStatus;
  $("aiProviderSelect").value = p;
  $("aiApiKeyWrap").hidden = !(p === "gemini" || p === "openai" || p === "idm_vton" || p === "idm_vton_replicate");
  $("aiEndpointWrap").hidden = p !== "custom";
  $("aiModelIdWrap").hidden = p === "custom";
  $("aiApiKeyInput").placeholder =
    p === "idm_vton_replicate"
      ? "Paste Replicate token (r8_...)"
      : p === "idm_vton"
        ? "Paste Hugging Face (hf_...) or Replicate (r8_...) token"
        : "Paste Gemini or OpenAI API key";
  $("aiApiKeyHint").textContent =
    p === "idm_vton" && ps.available && ps.hf
      ? "Optional (Server HF_TOKEN active)"
      : p === "idm_vton_replicate" && ps.available && ps.replicate
        ? "Optional (Server REPLICATE_API_TOKEN active)"
        : "Stored in sessionStorage only";

  const statusBadge = $("aiProviderStatus");
  if (p === "proxy") {
    if (ps.available && (ps.gemini || ps.openai || ps.hf || ps.replicate || ps.custom)) {
      const names = [ps.gemini && "Gemini", ps.openai && "OpenAI", ps.replicate && "Replicate IDM-VTON", ps.hf && "HF IDM-VTON", ps.custom && "Custom"].filter(Boolean);
      statusBadge.textContent = `Proxy Ready (${names.join("/")})`;
      statusBadge.className = "detect-badge high";
    } else if (ps.available) {
      statusBadge.textContent = "No Server Env Keys";
      statusBadge.className = "detect-badge low";
    } else {
      statusBadge.textContent = "Server Proxy Offline";
      statusBadge.className = "detect-badge low";
    }
  } else if (p === "idm_vton") {
    const hasClientTok = Boolean(state.ai.apiKey.trim());
    const hasServerTok = Boolean(ps.available && ps.hf);
    const ok = hasClientTok || hasServerTok;
    statusBadge.textContent = hasClientTok ? "Token Ready" : hasServerTok ? "IDM-VTON Ready (Server HF)" : "HF Token Needed";
    statusBadge.className = `detect-badge ${ok ? "high" : "low"}`;
  } else if (p === "idm_vton_replicate") {
    const hasClientTok = Boolean(state.ai.apiKey.trim());
    const hasServerTok = Boolean(ps.available && ps.replicate);
    const ok = hasClientTok || hasServerTok;
    statusBadge.textContent = hasClientTok ? "Replicate Key Ready" : hasServerTok ? "Replicate Ready" : "Replicate Key Needed";
    statusBadge.className = `detect-badge ${ok ? "high" : "low"}`;
  } else if (p === "gemini" || p === "openai") {
    const ok = Boolean(state.ai.apiKey.trim());
    statusBadge.textContent = ok ? "Key Ready" : "API Key Needed";
    statusBadge.className = `detect-badge ${ok ? "high" : "low"}`;
  } else {
    const ok = Boolean(state.ai.customEndpoint.trim());
    statusBadge.textContent = ok ? "Endpoint Set" : "URL Needed";
    statusBadge.className = `detect-badge ${ok ? "high" : "low"}`;
  }

  // Reference thumbnails
  const isIdmMode = usesIdmVtonProvider();
  $("aiBoardGrid").classList.toggle("idm-4col", isIdmMode);
  $("aiMaskedSlotBox").hidden = !isIdmMode;
  $("aiOutputSlotBox").hidden = !isIdmMode;
  $("aiQuickHumanActions").hidden = !isIdmMode;
  $("aiBgSlotBox").hidden = isIdmMode;

  const gUrl = aiGarmentSourceUrl();
  const catLabel = CATEGORY_BY_ID[state.category]?.label || state.category;
  $("aiSlotGarmentLabel").textContent =
    state.uploadMode === "fabric" ? `Fabric → ${catLabel}` : `Garment (${catLabel})`;
  $("aiSlotGarmentPrev").innerHTML = gUrl
    ? `<img src="${gUrl}" alt="Garment or fabric reference">`
    : `Upload clothing in Step 1 or click Upload`;

  const latestAiShot = state.generatedShots.find((s) => s.mode === "ai") || null;
  if (latestAiShot?.maskedDataUrl) {
    $("aiSlotMaskedPrev").innerHTML = `<img src="${latestAiShot.maskedDataUrl}" alt="Masked human image output" style="cursor:pointer;">`;
    $("aiSlotMaskedPrev").querySelector("img")?.addEventListener("click", () => {
      openModal(latestAiShot);
      if (!state.modalShowingMask && $("modalToggleMaskBtn")) $("modalToggleMaskBtn").click();
    });
  } else {
    $("aiSlotMaskedPrev").textContent = isIdmMode
      ? "Auto-mask preview appears here after running Try-On"
      : "Mask preview unavailable";
  }

  if (latestAiShot?.dataUrl) {
    $("aiSlotOutputPrev").innerHTML = `<img src="${latestAiShot.dataUrl}" alt="IDM-VTON Try-On output" style="cursor:pointer;">`;
    $("aiSlotOutputPrev").querySelector("img")?.addEventListener("click", () => openModal(latestAiShot));
    $("aiQuickDownloadOutBtn").hidden = false;
  } else {
    $("aiSlotOutputPrev").textContent = "Click Generate below to transfer cloth onto Human Model";
    $("aiQuickDownloadOutBtn").hidden = true;
  }

  $("aiIdmControls").hidden = !isIdmMode;
  $("aiBrushMaskWrap").hidden = !isIdmMode || state.ai.useAutoMask;
  $("aiIdmAutoMaskChk").checked = state.ai.useAutoMask;
  $("aiIdmAutoCropChk").checked = state.ai.autoCrop;
  $("aiIdmUseRawGarmentChk").checked = state.ai.useRawGarment;
  $("aiIdmStepsSlider").value = state.ai.steps;
  $("aiIdmStepsVal").textContent = String(state.ai.steps);
  $("aiIdmSeedInput").value = state.ai.seed;
  if (!state.ai.useAutoMask) redrawBrushCanvas();
  $("aiSlotModelPrev").innerHTML = state.ai.modelImageDataUrl
    ? `<img src="${state.ai.modelImageDataUrl}" alt="Custom model reference">`
    : isIdmMode
      ? `3D Mannequin Studio Snapshot (upload real human photo in Step 4 for best realism)`
      : `Generated from prompt`;
  $("aiModelThumbBox").innerHTML = state.ai.modelImageDataUrl
    ? `<img src="${state.ai.modelImageDataUrl}" alt="Model preview">`
    : isIdmMode
      ? `No human photo uploaded — uses 3D mannequin studio snapshot`
      : `No model uploaded (AI generates model from prompt)`;
  $("aiClearModelBtn").hidden = !state.ai.modelImageDataUrl;

  const bgUrl = getEffectiveAiBackgroundUrl();
  const bgPresetName = BACKGROUND_BY_ID[state.backgroundId]?.name || "Studio";
  $("aiSlotBgPrev").innerHTML = bgUrl
    ? `<img src="${bgUrl}" alt="Background reference">`
    : `${bgPresetName} preset / prompt`;
  $("aiBgThumbBox").innerHTML = state.ai.backgroundImageDataUrl
    ? `<img src="${state.ai.backgroundImageDataUrl}" alt="Background preview">`
    : `Uses prompt or selected studio background`;
  $("aiClearBgBtn").hidden = !state.ai.backgroundImageDataUrl;

  $("aiFallbackOptions").hidden = Boolean(state.ai.modelImageDataUrl);
  $("aiFallbackGenderSelect").value = state.ai.fallbackGender;
  $("aiFallbackBottomSelect").value = state.ai.fallbackBottom;

  // Live editable prompt (synced automatically unless user edits directly)
  const activePose = POSE_BY_ID[state.activePoseId] || POSES[0];

  if (!state.ai.isCustomPrompt) {
    const autoPrompt = isIdmMode
      ? buildIdmGarmentDescription(getAiPromptParams())
      : buildAiPrompt({
          ...getAiPromptParams(),
          hasGarmentImage: Boolean(gUrl),
          hasModelImage: Boolean(state.ai.modelImageDataUrl),
          hasBackgroundImage: Boolean(bgUrl),
          hasPoseGuide: state.ai.usePoseGuide,
          poseId: activePose.id,
          poseName: activePose.name,
          customPoseText: state.ai.includeCustomPose ? state.ai.customPoseText : "",
        });
    if (document.activeElement !== $("aiLivePromptPreview")) {
      $("aiLivePromptPreview").value = autoPrompt;
    }
  }
  $("aiPromptModeBadge").hidden = !state.ai.isCustomPrompt;
  $("aiResetPromptBtn").hidden = !state.ai.isCustomPrompt;
  updateAiPromptNote();

  const aiPoses = getSelectedAiPoses();
  const singlePhotoRun = isIdmMode && Boolean(state.ai.modelImageDataUrl);
  $("aiSelectedPosesSummary").textContent = singlePhotoRun
    ? "1 human photo run (saves GPU quota)"
    : `${aiPoses.length} posture${aiPoses.length === 1 ? "" : "s"} selected`;
  $("aiStageSubtitle").textContent = singlePhotoRun
    ? `1 photo · ${isAiProviderConfigured() ? "provider ready" : "setup required"}`
    : `${aiPoses.length} poses · ${isAiProviderConfigured() ? "provider ready" : "setup required"}`;
  $("aiGenerateBtn").textContent = singlePhotoRun
    ? "Convert with AI Prompt (1)"
    : aiPoses.length === 1
      ? "Convert with AI Prompt (1)"
      : `Convert with AI Prompt (${aiPoses.length})`;
  $("aiGenerateBtn").disabled = !singlePhotoRun && aiPoses.length === 0;
}

function setAiAlert(msg, kind = "info") {
  const el = $("aiFeedbackAlert");
  if (!msg) {
    el.hidden = true;
    el.textContent = "";
    return;
  }
  el.hidden = false;
  el.className = `alert-box ${kind === "error" ? "" : "info"}`;
  el.textContent = msg;
}

// ---------------- Render Dynamic UI Sections ----------------
function renderClassificationBox() {
  const cls = state.classification;
  if (!cls) return;
  const badge = $("detectBadge");
  badge.textContent = `${cls.confidence} confidence`;
  badge.className = `detect-badge ${cls.confidence}`;
  const label = CATEGORY_BY_ID[cls.category]?.label || cls.category;
  if (cls.uploadKind === "fabric" && state.uploadMode === "clothing") {
    $("detectReasonText").textContent =
      "Uneven/lifestyle background detected — kept in Clothing Item mode. Adjust BG Tolerance below if needed, or switch to Fabric Swatch if this is textile yardage.";
    return;
  }
  const cutSummary = cls.profile?.cutSummary;
  const cutTag = cutSummary && cutSummary !== "standard cut" ? ` (${cutSummary})` : "";
  $("detectReasonText").textContent =
    cls.uploadKind === "fabric"
      ? `${cls.reason}`
      : `Detected: ${label}${cutTag} — ${cls.reason}`;
}

function renderUI() {
  // Size cards
  $("sizeCards").replaceChildren(
    ...Object.values(MANNEQUIN_SIZES).map((s) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "choice-card";
      btn.setAttribute("aria-pressed", String(state.size === s.id));
      btn.innerHTML = `<b>${s.name}</b><span>${s.measurements}</span>`;
      btn.addEventListener("click", () => {
        state.size = s.id;
        syncEngine();
      });
      return btn;
    })
  );

  // Mannequin hair style (Female / Male / No Hair)
  $("mannequinHairs").replaceChildren(
    ...MANNEQUIN_HAIRS.map((h) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "pill-btn";
      btn.setAttribute("aria-pressed", String(state.hairStyle === h.id));
      btn.textContent = h.label;
      btn.addEventListener("click", () => {
        state.hairStyle = h.id;
        syncEngine();
      });
      return btn;
    })
  );

  // Mannequin finishes
  $("mannequinFinishes").replaceChildren(
    ...MANNEQUIN_FINISHES.map((f) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "pill-btn";
      btn.setAttribute("aria-pressed", String(state.mannequinFinish === f.id));
      btn.textContent = f.label;
      btn.addEventListener("click", () => {
        state.mannequinFinish = f.id;
        syncEngine();
      });
      return btn;
    })
  );

  const hasUpload = Boolean(state.rawBuffer);
  $("texMappingControls").hidden = !hasUpload;
  const effProf = getEffectiveGarmentProfile();
  $("hemStyleSelect").value = state.cutOverride.hemStyle;
  $("sleeveStyleSelect").value = state.cutOverride.sleeveStyle;
  $("neckStyleSelect").value = state.cutOverride.neckStyle;
  $("fitStyleSelect").value = state.cutOverride.fitStyle;
  $("bottomLengthSelect").value = state.cutOverride.bottomLength;
  const isLengthAdjustable = ["skirt", "shorts", "dress"].includes(state.category) || Boolean(state.full);
  const hasUpperActive = !["pants", "jeans", "skirt", "shorts"].includes(state.category);
  $("upperCutFields").hidden = !hasUpperActive;
  $("bottomLengthWrap").hidden = !isLengthAdjustable;
  $("detectedCutBadge").textContent = effProf.cutSummary || "standard cut";
  if (hasUpload) {
    $("fabricFinishSelect").value = state.texMap.finish;
    $("cutoutAlphaChk").checked = Boolean(effProf.cutoutAlpha);
  }

  // Poses
  $("poseList").replaceChildren(
    ...POSES.map((pose) => {
      const row = document.createElement("div");
      const isActive = state.activePoseId === pose.id;
      row.className = `pose-row${isActive ? " active-pose" : ""}`;

      const chk = document.createElement("input");
      chk.type = "checkbox";
      chk.checked = state.selectedPoseIds.has(pose.id);
      chk.setAttribute("aria-label", `Select ${pose.name} for batch export`);
      chk.addEventListener("change", () => {
        if (chk.checked) state.selectedPoseIds.add(pose.id);
        else state.selectedPoseIds.delete(pose.id);
        updateGenerateButton();
        renderAiBoard();
      });

      const info = document.createElement("div");
      info.className = "pose-info";
      info.innerHTML = `<b>${pose.name}</b><span>${pose.description}</span>`;
      info.addEventListener("click", () => previewPose(pose.id));

      const previewBtn = document.createElement("button");
      previewBtn.type = "button";
      previewBtn.className = "chip-sm";
      previewBtn.textContent = isActive ? "Active" : "Preview";
      previewBtn.addEventListener("click", () => previewPose(pose.id));

      row.append(chk, info, previewBtn);
      return row;
    })
  );

  const poseMap = {
    quickFrontBtn: "front_standing",
    quickSideBtn: "side_view",
    quickBackBtn: "back_view",
    quickWalkBtn: "walking",
    quickHipBtn: "hand_on_hip",
  };
  for (const [btnId, pid] of Object.entries(poseMap)) {
    $(btnId).setAttribute("aria-pressed", String(state.activePoseId === pid));
  }
  $("poseBadge").textContent = `Pose: ${POSE_BY_ID[state.activePoseId]?.name || "Front Standing"}`;

  // Backgrounds
  $("bgGrid").replaceChildren(
    ...BACKGROUNDS.map((bg) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "bg-card";
      btn.setAttribute("aria-pressed", String(state.backgroundId === bg.id));
      let swatchStyle = `background:${bg.swatch}`;
      if (bg.id === "outdoor") swatchStyle = "background:linear-gradient(#9dc3df 58%, #cfc9be 58%)";
      if (bg.id === "showroom") swatchStyle = "background:linear-gradient(#ebe7e0 62%, #bfb9b0 62%)";
      if (bg.id === "fashion_studio") swatchStyle = "background:linear-gradient(135deg, #f3ece4, #cbbca9)";
      if (bg.id === "custom" && state.customBgImage) {
        swatchStyle = `background:url(${state.customBgImage.src}) center/cover no-repeat`;
      }
      btn.innerHTML = `<div class="bg-swatch" style="${swatchStyle}"></div><span>${bg.name}</span>`;
      btn.addEventListener("click", () => {
        if (bg.id === "custom" && !state.customBgImage) {
          $("customBgInput").click();
          return;
        }
        state.backgroundId = bg.id;
        syncEngine();
      });
      return btn;
    })
  );

  const worn = [state.full, state.top, state.bottom]
    .filter(Boolean)
    .map((k) => GARMENT_TEMPLATES[k]?.name)
    .filter(Boolean);
  $("liveCaption").textContent = `Size ${state.size} · ${worn.length ? worn.join(" + ") : "Mannequin Only"}`;
  updateGenerateButton();
  renderAiBoard();
}

function previewPose(poseId) {
  state.activePoseId = poseId;
  engine.setPose(poseId, { frameCamera: true });
  renderUI();
}

function updateGenerateButton() {
  const n = state.selectedPoseIds.size;
  const btn = $("generateBtn");
  btn.textContent = n === 1 ? "Convert to Wearing Image (1)" : `Convert to Wearing Images (${n})`;
  btn.disabled = n === 0;
}

// ---------------- Generated Gallery & Saved Looks ----------------
function renderGeneratedGallery() {
  const shots = state.generatedShots;
  $("genCountLabel").textContent = `${shots.length} generated`;
  $("downloadZipBtn").hidden = shots.length < 2;

  if (shots.length === 0) {
    $("generatedContainer").innerHTML = `<div class="empty-state">Select poses and click <b>Generate</b> to render multi-pose studio shots.</div>`;
    return;
  }

  const grid = document.createElement("div");
  grid.className = "gallery-grid";
  for (const shot of shots) {
    const card = document.createElement("article");
    card.className = "shot-card";
    const modeLabel = shot.mode === "ai" ? "AI Generated" : `3D · Size ${state.size}`;
    const maskBtnHtml = shot.maskedDataUrl
      ? `<button type="button" class="chip-sm act-mask">View Mask</button>`
      : "";
    card.innerHTML = `
      <div class="shot-img-wrap"><img src="${shot.dataUrl}" alt="${shot.poseName}"></div>
      <div class="shot-body">
        <b>${shot.poseName}</b>
        <span>${shot.width}×${shot.height} · ${modeLabel}</span>
        <div class="shot-actions">
          <button type="button" class="chip-sm act-prev">Preview</button>
          ${maskBtnHtml}
          <button type="button" class="chip-sm act-save">Save</button>
          <button type="button" class="chip-sm act-dl">Download</button>
        </div>
      </div>
    `;
    const imgEl = card.querySelector(".shot-img-wrap img");
    const maskBtn = card.querySelector(".act-mask");
    if (maskBtn) {
      let showingMask = false;
      maskBtn.addEventListener("click", () => {
        showingMask = !showingMask;
        imgEl.src = showingMask ? shot.maskedDataUrl : shot.dataUrl;
        maskBtn.textContent = showingMask ? "View Result" : "View Mask";
      });
    }
    card.querySelector(".shot-img-wrap").addEventListener("click", () => openModal(shot));
    card.querySelector(".act-prev").addEventListener("click", () => openModal(shot));
    card.querySelector(".act-dl").addEventListener("click", () => triggerDownload(shot.dataUrl, shot.filename));
    card.querySelector(".act-save").addEventListener("click", () => {
      if (!state.savedShots.some((s) => s.id === shot.id)) {
        state.savedShots.unshift({
          id: shot.id,
          mode: shot.mode || "non-ai",
          poseName: shot.poseName,
          filename: shot.filename,
          dataUrl: shot.dataUrl,
          prompt: shot.prompt || "",
          size: shot.mode === "ai" ? "AI" : state.size,
        });
        persistSavedLooks();
        renderSavedLooks();
      }
    });
    grid.appendChild(card);
  }
  $("generatedContainer").replaceChildren(grid);
}

function renderSavedLooks() {
  const list = state.savedShots;
  $("clearSavedBtn").hidden = list.length === 0;
  if (list.length === 0) {
    $("savedContainer").innerHTML = `<div class="empty-state">Save favorite generated shots here for comparison or quick download.</div>`;
    return;
  }
  const grid = document.createElement("div");
  grid.className = "gallery-grid";
  for (const shot of list) {
    const card = document.createElement("article");
    card.className = "shot-card";
    const sub = shot.mode === "ai" ? "Saved · AI Mode" : `Saved · Size ${shot.size || "S"}`;
    card.innerHTML = `
      <div class="shot-img-wrap"><img src="${shot.dataUrl}" alt="${shot.poseName}"></div>
      <div class="shot-body">
        <b>${shot.poseName}</b>
        <span>${sub}</span>
        <div class="shot-actions">
          <button type="button" class="chip-sm act-dl">Download</button>
          <button type="button" class="chip-sm act-rm">Remove</button>
        </div>
      </div>
    `;
    card.querySelector(".shot-img-wrap").addEventListener("click", () => openModal(shot));
    card.querySelector(".act-dl").addEventListener("click", () => triggerDownload(shot.dataUrl, shot.filename));
    card.querySelector(".act-rm").addEventListener("click", () => {
      state.savedShots = state.savedShots.filter((x) => x.id !== shot.id);
      persistSavedLooks();
      renderSavedLooks();
    });
    grid.appendChild(card);
  }
  $("savedContainer").replaceChildren(grid);
}

function openModal(shot) {
  state.modalShot = shot;
  state.modalShowingMask = false;
  $("modalTitle").textContent = `${shot.poseName} · ${shot.filename}`;
  $("modalImg").src = shot.dataUrl;
  const maskToggleBtn = $("modalToggleMaskBtn");
  maskToggleBtn.hidden = !shot.maskedDataUrl;
  maskToggleBtn.textContent = "View Mask";
  const promptEl = $("modalPromptNote");
  if (shot.prompt) {
    promptEl.hidden = false;
    promptEl.textContent = `Prompt:\n${shot.prompt}`;
  } else {
    promptEl.hidden = true;
    promptEl.textContent = "";
  }
  $("previewModal").hidden = false;
}

// ---------------- Event Bindings ----------------
function wireEvents() {
  $("studioModeNonAiBtn").addEventListener("click", () => setStudioMode("non-ai"));
  $("studioModeAiBtn").addEventListener("click", () => setStudioMode("ai"));

  $("modeClothingBtn").addEventListener("click", () => setUploadMode("clothing"));
  $("modeFabricBtn").addEventListener("click", () => setUploadMode("fabric"));

  $("uploadInput").addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    handleUploadedFile(file);
  });

  const dz = $("uploadDropzone");
  dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("dragover"); });
  dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
  dz.addEventListener("drop", (e) => {
    e.preventDefault();
    dz.classList.remove("dragover");
    handleUploadedFile(e.dataTransfer?.files?.[0]);
  });

  $("sampleTeeBtn").addEventListener("click", () => loadSampleCanvas("tee"));
  $("sampleJeansBtn").addEventListener("click", () => loadSampleCanvas("jeans"));
  $("sampleFabricBtn").addEventListener("click", () => loadSampleCanvas("fabric"));
  $("sampleMotoBtn").addEventListener("click", () => loadSampleCanvas("moto"));

  $("downloadPngBtn").addEventListener("click", () => {
    if (!state.processedDataUrl) return;
    const base = (state.filename || "garment").replace(/\.[^.]+$/, "");
    triggerDownload(state.processedDataUrl, `${base}_transparent.png`);
  });

  $("categorySelect").addEventListener("change", (e) => {
    const nextCat = e.target.value;
    if (state.rawBuffer && state.uploadMode === "clothing") {
      state.top = null;
      state.bottom = null;
      state.full = null;
    }
    selectCategory(nextCat, true);
    if (state.rawBuffer) rebuildTextureAndSync(false);
    else syncEngine();
  });
  $("fabricGarmentSelect").addEventListener("change", (e) => {
    selectCategory(e.target.value, true);
    syncEngine();
  });

  const bindEnhanceCheck = (id, key) => {
    $(id).addEventListener("change", (e) => {
      state.enhance[key] = e.target.checked;
      rebuildTextureAndSync(false);
    });
  };
  bindEnhanceCheck("optRemoveBg", "removeBackground");
  bindEnhanceCheck("optInnerCutouts", "removeInnerCutouts");
  bindEnhanceCheck("optAutoCrop", "autoCrop");
  bindEnhanceCheck("optAutoEnhance", "autoEnhance");

  const bindEnhanceSlider = (sliderId, labelId, key) => {
    $(sliderId).addEventListener("input", (e) => {
      const val = Number(e.target.value);
      $(labelId).textContent = String(val);
      state.enhance[key] = val;
      rebuildTextureAndSync(false);
    });
  };
  bindEnhanceSlider("bgTolSlider", "bgTolVal", "bgTolerance");
  bindEnhanceSlider("brightSlider", "brightVal", "brightness");
  bindEnhanceSlider("contrastSlider", "contrastVal", "contrast");
  bindEnhanceSlider("sharpenSlider", "sharpenVal", "sharpen");

  $("topCropSlider").addEventListener("input", (e) => {
    const pct = Number(e.target.value);
    $("topCropVal").textContent = `${pct}%`;
    state.enhance.topCropRatio = pct / 100;
    rebuildTextureAndSync(false);
  });

  $("resetEnhanceBtn").addEventListener("click", () => {
    Object.assign(state.enhance, {
      removeBackground: state.uploadMode === "clothing",
      removeInnerCutouts: false,
      autoCrop: state.uploadMode === "clothing",
      autoEnhance: false,
      bgTolerance: 30,
      brightness: 0,
      contrast: 0,
      sharpen: 0,
      topCropRatio: 0,
    });
    $("optRemoveBg").checked = state.enhance.removeBackground;
    $("optInnerCutouts").checked = false;
    $("optAutoCrop").checked = state.enhance.autoCrop;
    $("optAutoEnhance").checked = false;
    $("bgTolSlider").value = 30; $("bgTolVal").textContent = "30";
    $("brightSlider").value = 0; $("brightVal").textContent = "0";
    $("contrastSlider").value = 0; $("contrastVal").textContent = "0";
    $("sharpenSlider").value = 0; $("sharpenVal").textContent = "0";
    $("topCropSlider").value = 0; $("topCropVal").textContent = "0%";
    rebuildTextureAndSync(false);
  });

  $("photoMappingStyleSelect").addEventListener("change", (e) => {
    state.texMap.mappingStyle = e.target.value;
    rebuildTextureAndSync(false);
  });

  $("fabricFinishSelect").addEventListener("change", (e) => {
    state.texMap.finish = e.target.value;
    syncEngine();
  });

  $("texZoomSlider").addEventListener("input", (e) => {
    const v = Number(e.target.value);
    state.texMap.texZoom = v;
    $("texZoomVal").textContent = `${v.toFixed(2)}×`;
    syncEngine();
  });

  $("texYSlider").addEventListener("input", (e) => {
    const v = Number(e.target.value);
    state.texMap.texOffsetY = v;
    $("texYVal").textContent = v.toFixed(2);
    syncEngine();
  });

  $("mirrorBackChk").addEventListener("change", (e) => {
    state.texMap.mirrorBack = e.target.checked;
    rebuildTextureAndSync(false);
  });

  $("cutoutAlphaChk").addEventListener("change", (e) => {
    state.cutOverride.cutoutAlpha = e.target.checked;
    rebuildTextureAndSync(false);
  });

  const bindCutSelect = (id, key, needsAtlasRebuild = false) => {
    $(id).addEventListener("change", (e) => {
      state.cutOverride[key] = e.target.value;
      if (needsAtlasRebuild && state.rawBuffer) rebuildTextureAndSync(false);
      else syncEngine();
    });
  };
  bindCutSelect("hemStyleSelect", "hemStyle", false);
  bindCutSelect("sleeveStyleSelect", "sleeveStyle", false);
  bindCutSelect("neckStyleSelect", "neckStyle", true);
  bindCutSelect("fitStyleSelect", "fitStyle", false);
  bindCutSelect("bottomLengthSelect", "bottomLength", false);

  $("resetCutBtn").addEventListener("click", () => {
    resetCutOverrides();
    if (state.rawBuffer) rebuildTextureAndSync(false);
    else syncEngine();
  });

  $("fabricScaleSlider").addEventListener("input", (e) => {
    const v = Number(e.target.value);
    state.texMap.tileScale = v;
    $("fabricScaleVal").textContent = `${v.toFixed(1)}×`;
    syncEngine();
  });

  $("fabricRotSlider").addEventListener("input", (e) => {
    const v = Number(e.target.value);
    state.texMap.fabricRotation = v;
    $("fabricRotVal").textContent = `${v}°`;
    syncEngine();
  });

  // Pose quick buttons & presets
  $("quickFrontBtn").addEventListener("click", () => previewPose("front_standing"));
  $("quickSideBtn").addEventListener("click", () => previewPose("side_view"));
  $("quickBackBtn").addEventListener("click", () => previewPose("back_view"));
  $("quickWalkBtn").addEventListener("click", () => previewPose("walking"));
  $("quickHipBtn").addEventListener("click", () => previewPose("hand_on_hip"));
  $("turntableBtn").addEventListener("click", () => engine.setSpin(!engine.getSpin()));

  $("posePreset1Btn").addEventListener("click", () => {
    state.selectedPoseIds = new Set([state.activePoseId || "front_standing"]);
    renderUI();
  });
  $("posePreset3Btn").addEventListener("click", () => {
    state.selectedPoseIds = new Set(["front_standing", "walking", "hand_on_hip"]);
    renderUI();
  });
  $("posePresetAllBtn").addEventListener("click", () => {
    state.selectedPoseIds = new Set(POSES.map((p) => p.id));
    renderUI();
  });

  $("customBgInput").addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    readImageFileAsDataUrl(file, (dataUrl) => {
      const img = new Image();
      img.onload = () => {
        state.customBgImage = img;
        state.customBgDataUrl = dataUrl;
        state.backgroundId = "custom";
        syncEngine();
      };
      img.src = dataUrl;
    });
  });

  // AI Mode reference uploads & prompt controls
  $("switchToAiIdmBtn")?.addEventListener("click", () => setStudioMode("ai"));
  $("aiQuickHumanUploadBtn")?.addEventListener("click", () => $("aiModelInput").click());
  $("aiQuickGarmentUploadBtn")?.addEventListener("click", () => $("uploadInput").click());
  $("aiQuickDownloadOutBtn")?.addEventListener("click", () => {
    const latestAiShot = state.generatedShots.find((s) => s.mode === "ai");
    if (latestAiShot) triggerDownload(latestAiShot.dataUrl, latestAiShot.filename);
  });

  $("aiModelInput").addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    readImageFileAsDataUrl(file, (dataUrl) => {
      state.ai.modelImageDataUrl = dataUrl;
      state.ai.userClearedModel = false;
      const tmp = new Image();
      tmp.onload = () => {
        const aspect = (tmp.naturalWidth || 3) / Math.max(1, tmp.naturalHeight || 4);
        if (aspect < 0.65 || aspect > 0.85) {
          state.ai.autoCrop = true;
        }
        clearIdmMask();
        renderAiBoard();
      };
      tmp.src = dataUrl;
    });
  });
  $("aiClearModelBtn").addEventListener("click", () => {
    state.ai.modelImageDataUrl = "";
    state.ai.userClearedModel = true;
    $("aiModelInput").value = "";
    clearIdmMask();
    renderAiBoard();
  });

  document.querySelectorAll(".idm-human-sample").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const sampleFile = btn.getAttribute("data-sample");
      if (!sampleFile) return;
      const origText = btn.textContent;
      btn.textContent = "Loading…";
      btn.disabled = true;
      await loadIdmSampleModel(sampleFile, false);
      btn.textContent = origText;
      btn.disabled = false;
    });
  });

  // IDM-VTON Mask Brush & Pipeline Controls
  const brushCanvas = $("aiBrushCanvas");
  let isDrawingMask = false;
  brushCanvas.addEventListener("pointerdown", (e) => {
    isDrawingMask = true;
    brushCanvas.setPointerCapture?.(e.pointerId);
    paintIdmBrush(e.clientX, e.clientY);
  });
  brushCanvas.addEventListener("pointermove", (e) => {
    if (isDrawingMask) paintIdmBrush(e.clientX, e.clientY);
  });
  const stopDrawing = () => { isDrawingMask = false; };
  brushCanvas.addEventListener("pointerup", stopDrawing);
  brushCanvas.addEventListener("pointercancel", stopDrawing);
  $("aiClearMaskBtn").addEventListener("click", () => clearIdmMask());
  $("aiBrushSizeSlider").addEventListener("input", (e) => {
    state.ai.brushSize = Number(e.target.value);
    $("aiBrushSizeVal").textContent = `${state.ai.brushSize} px`;
  });

  $("aiIdmAutoMaskChk").addEventListener("change", (e) => {
    state.ai.useAutoMask = e.target.checked;
    renderAiBoard();
  });
  $("aiIdmAutoCropChk").addEventListener("change", (e) => {
    state.ai.autoCrop = e.target.checked;
  });
  $("aiIdmUseRawGarmentChk").addEventListener("change", (e) => {
    state.ai.useRawGarment = e.target.checked;
    renderAiBoard();
  });
  $("aiIdmStepsSlider").addEventListener("input", (e) => {
    state.ai.steps = Number(e.target.value);
    $("aiIdmStepsVal").textContent = String(state.ai.steps);
  });
  $("aiIdmSeedInput").addEventListener("input", (e) => {
    const val = parseInt(e.target.value, 10);
    state.ai.seed = Number.isFinite(val) ? val : 42;
  });
  $("aiIdmRandSeedBtn").addEventListener("click", () => {
    state.ai.seed = Math.floor(Math.random() * 100000);
    $("aiIdmSeedInput").value = String(state.ai.seed);
  });

  $("aiBgInput").addEventListener("change", (e) => {
    readImageFileAsDataUrl(e.target.files?.[0], (dataUrl) => {
      state.ai.backgroundImageDataUrl = dataUrl;
      renderAiBoard();
    });
  });
  $("aiClearBgBtn").addEventListener("click", () => {
    state.ai.backgroundImageDataUrl = "";
    $("aiBgInput").value = "";
    renderAiBoard();
  });

  $("aiUsePoseGuideChk").addEventListener("change", (e) => {
    state.ai.usePoseGuide = e.target.checked;
    renderAiBoard();
  });

  $("aiModelDescInput").value = state.ai.modelDesc;
  $("aiStyleDescInput").value = state.ai.styleDesc;

  $("aiModelDescInput").addEventListener("input", (e) => { state.ai.modelDesc = e.target.value; renderAiBoard(); });
  $("aiBgDescInput").addEventListener("input", (e) => { state.ai.backgroundDesc = e.target.value; renderAiBoard(); });
  $("aiStyleDescInput").addEventListener("input", (e) => { state.ai.styleDesc = e.target.value; renderAiBoard(); });
  $("aiUserPromptInput").addEventListener("input", (e) => { state.ai.userPrompt = e.target.value; renderAiBoard(); });

  $("aiCustomPoseChk").addEventListener("change", (e) => { state.ai.includeCustomPose = e.target.checked; renderAiBoard(); });
  $("aiCustomPoseInput").addEventListener("input", (e) => { state.ai.customPoseText = e.target.value; renderAiBoard(); });

  const applyPromptPreset = (m, b, s, u = "") => {
    state.ai.modelDesc = m;
    state.ai.backgroundDesc = b;
    state.ai.styleDesc = s;
    if (u) {
      state.ai.userPrompt = u;
      $("aiUserPromptInput").value = u;
    }
    $("aiModelDescInput").value = m;
    $("aiBgDescInput").value = b;
    $("aiStyleDescInput").value = s;
    renderAiBoard();
  };
  $("aiQuickWomanBtn")?.addEventListener("click", () => {
    const prompt = "Enhance this garment cleanly and have a young woman wear it on the selected background and posture.";
    applyPromptPreset(
      "young woman fashion model, natural pose and realistic skin texture",
      state.ai.backgroundDesc || "clean studio backdrop",
      state.ai.styleDesc,
      prompt
    );
  });
  $("aiQuickManBtn")?.addEventListener("click", () => {
    const prompt = "Enhance this garment cleanly and have a young man wear it on the selected background and posture.";
    applyPromptPreset(
      "young man fashion model, natural pose and realistic skin texture",
      state.ai.backgroundDesc || "clean studio backdrop",
      state.ai.styleDesc,
      prompt
    );
  });
  $("aiPresetStudioBtn").addEventListener("click", () =>
    applyPromptPreset(
      "editorial fashion model, neutral expression, natural hair and makeup",
      "seamless bright studio backdrop with soft grounded shadow",
      "clean e-commerce lookbook lighting, sharp fabric texture, 85mm lens",
      "Enhance product color and texture cleanly, worn in a bright minimalist studio."
    )
  );
  $("aiPresetStreetBtn").addEventListener("click", () =>
    applyPromptPreset(
      "stylish young adult fashion model, effortless relaxed expression",
      "sunlit European cobblestone street with soft architectural depth of field",
      "natural golden-hour daylight, candid editorial street style photography",
      "Enhance garment and show it worn outdoors on a sunlit city street."
    )
  );
  $("aiPresetLuxuryBtn").addEventListener("click", () =>
    applyPromptPreset(
      "high-fashion runway model, poised architectural posture, sleek hair",
      "warm minimalist gallery showroom with travertine plaster walls and dramatic window light",
      "luxury campaign photography, rich tonal contrast, natural garment drape",
      "Enhance garment and style in a warm architectural editorial showroom."
    )
  );

  $("aiProviderSelect").addEventListener("change", (e) => {
    const p = e.target.value;
    state.ai.provider = p;
    if (p === "gemini") state.ai.model = "gemini-2.5-flash-image";
    if (p === "openai") state.ai.model = "gpt-image-2.6-sunburst";
    if (p === "idm_vton") state.ai.model = "yisol/IDM-VTON";
    if (p === "idm_vton_replicate") state.ai.model = "cuuupid/idm-vton";
    $("aiModelIdInput").value = state.ai.model;
    saveAiSessionPrefs();
    setAiAlert("");
    renderAiBoard();
  });
  $("aiModelIdInput").addEventListener("input", (e) => {
    state.ai.model = e.target.value.trim();
    saveAiSessionPrefs();
  });
  $("aiApiKeyInput").addEventListener("input", (e) => {
    state.ai.apiKey = e.target.value.trim();
    saveAiSessionPrefs();
    setAiAlert("");
    renderAiBoard();
  });
  $("aiEndpointInput").addEventListener("input", (e) => {
    state.ai.customEndpoint = e.target.value.trim();
    saveAiSessionPrefs();
    setAiAlert("");
    renderAiBoard();
  });

  $("aiFallbackGenderSelect").addEventListener("change", (e) => {
    state.ai.fallbackGender = e.target.value;
    updateAiPromptNote();
  });
  $("aiFallbackBottomSelect").addEventListener("change", (e) => {
    state.ai.fallbackBottom = e.target.value;
    updateAiPromptNote();
  });

  $("aiLivePromptPreview").addEventListener("input", (e) => {
    state.ai.isCustomPrompt = true;
    state.ai.customPromptText = e.target.value;
    $("aiPromptModeBadge").hidden = false;
    $("aiResetPromptBtn").hidden = false;
    updateAiPromptNote();
  });
  $("aiResetPromptBtn").addEventListener("click", () => {
    state.ai.isCustomPrompt = false;
    state.ai.customPromptText = "";
    renderAiBoard();
  });

  // Non-AI Batch Generate
  $("generateBtn").addEventListener("click", async () => {
    const poses = POSES.filter((p) => state.selectedPoseIds.has(p.id));
    if (poses.length === 0) return;

    const [w, h] = $("exportResSelect").value.split("x").map(Number);
    const format = $("exportFmtSelect").value;
    const btn = $("generateBtn");
    btn.disabled = true;

    try {
      const shots = await renderBatchPoseImages({
        engine,
        poses,
        backgroundId: state.backgroundId,
        customBackgroundImage: state.customBgImage,
        width: w,
        height: h,
        format,
        labelSlug: `${state.category}_size-${state.size}`,
        onProgress: (idx, total) => {
          btn.textContent = `Rendering ${idx + 1}/${total}…`;
        },
      });
      state.generatedShots = shots.map((s) => ({ ...s, mode: "non-ai" }));
      renderGeneratedGallery();
    } finally {
      updateGenerateButton();
    }
  });

  // AI Batch Generate
  $("aiGenerateBtn").addEventListener("click", async () => {
    const usesIdmVton = usesIdmVtonProvider();
    let poses = getSelectedAiPoses();
    if (usesIdmVton && state.ai.modelImageDataUrl) {
      const activePose = POSE_BY_ID[state.activePoseId] || POSES[0];
      poses = [{ id: activePose.id, name: "Human Photo Try-On" }];
    }
    if (poses.length === 0) return;

    if (!isAiProviderConfigured()) {
      if ($("aiEngineDetails")) $("aiEngineDetails").open = true;
      setAiAlert(
        "AI provider is not configured yet. Launch with `HF_TOKEN`, `REPLICATE_API_TOKEN`, `GEMINI_API_KEY`, or `OPENAI_API_KEY`, or open Step 6 (AI Engine & Keys) to paste your key.",
        "error"
      );
      return;
    }

    const garmentSourceUrl = aiGarmentSourceUrl();
    if (usesIdmVton && !garmentSourceUrl) {
      setAiAlert("IDM-VTON needs a clothing photo first — upload one or click a sample shirt in Step 1.", "error");
      return;
    }

    if (usesIdmVton && !state.ai.useAutoMask && !state.ai.maskHasStrokes) {
      setAiAlert("Manual Mask mode is selected — paint over the clothing area on the human photo in Step 4, or re-check Use Auto-Mask.", "error");
      return;
    }

    const idmHints = [];
    if (usesIdmVton) {
      if (state.ai.provider !== "idm_vton_replicate" && ["pants", "jeans", "skirt", "shorts"].includes(state.category)) {
        idmHints.push("HF Space yisol/IDM-VTON specializes in upper-body tops/dresses (use Replicate cuuupid/idm-vton for lower_body)");
      }
      if (!state.ai.modelImageDataUrl && poses.some((p) => p.id === "back_view" || p.id === "side_view")) {
        idmHints.push("front/walking/hand-on-hip postures transfer cleanest with IDM-VTON");
      }
    }

    setAiAlert(
      usesIdmVton
        ? `Running IDM-VTON pipeline (${state.ai.steps} steps, seed ${state.ai.seed})${idmHints.length ? ` — Note: ${idmHints.join("; ")}.` : "…"}`
        : "Generating photorealistic try-on images via AI provider…",
      "info"
    );
    const btn = $("aiGenerateBtn");
    btn.disabled = true;

    const prevPose = engine.getCurrentPoseId();
    const prevCam = engine.getCameraState();
    const prevSpin = engine.getSpin();

    const needsPoseFallback = usesIdmVton && !state.ai.modelImageDataUrl;
    const targetSpec = resolveAiFallbackTarget();
    try {
      const effectiveGarmentUrl =
        usesIdmVton && garmentSourceUrl
          ? await compositeDataUrlOnSolidBg(garmentSourceUrl, "#ffffff", 0.04)
          : garmentSourceUrl;
      const effectiveModelUrl =
        usesIdmVton && state.ai.modelImageDataUrl
          ? await compositeDataUrlOnSolidBg(state.ai.modelImageDataUrl, "#ffffff", 0)
          : state.ai.modelImageDataUrl;
      const effectiveBgUrl = getEffectiveAiBackgroundUrl();
      const customBgImg = effectiveBgUrl ? await dataUrlToImage(effectiveBgUrl) : null;
      const maskDataUrl = !state.ai.useAutoMask && state.ai.maskHasStrokes ? idmMaskCanvas.toDataURL("image/png") : "";

      if (needsPoseFallback) {
        // Adapt 3D mannequin gender (Male/Female), bottoms (Shorts/Jeans/etc.), and backdrop from prompt / Card 4
        await engine.updateScene({
          size: state.size,
          mannequinFinish: state.mannequinFinish === "charcoal" ? "original" : state.mannequinFinish,
          hairStyle: targetSpec.gender,
          top: "tpl_tshirt",
          bottom: targetSpec.bottom,
          full: null,
          poseId: state.activePoseId,
          backgroundId: targetSpec.backgroundId,
          customTexture: null,
        });
      }

      const customPrompt = state.ai.isCustomPrompt
        ? ($("aiLivePromptPreview").value || state.ai.customPromptText || "").trim()
        : "";
      const shots = await renderBatchAiTryOn({
        poses,
        promptParams: getAiPromptParams(),
        providerConfig: {
          provider: state.ai.provider,
          apiKey: state.ai.apiKey,
          model: state.ai.model,
          customEndpoint: state.ai.customEndpoint,
        },
        customPrompt,
        garmentDataUrl: effectiveGarmentUrl,
        modelDataUrl: effectiveModelUrl,
        backgroundDataUrl: effectiveBgUrl,
        maskDataUrl,
        idmOptions: {
          useAutoMask: state.ai.useAutoMask,
          autoCrop: state.ai.autoCrop,
          steps: state.ai.steps,
          seed: state.ai.seed,
        },
        getPoseGuideDataUrl:
          state.ai.usePoseGuide || needsPoseFallback
            ? (poseId) =>
                renderOpaquePoseSnapshot(
                  poseId,
                  768,
                  1024,
                  needsPoseFallback && targetSpec.focusUpper,
                  needsPoseFallback ? targetSpec.backgroundId : state.backgroundId,
                  customBgImg
                )
            : null,
        labelSlug: `ai_${state.category}`,
        onProgress: (idx, total, pose) => {
          btn.textContent = `Generating ${idx + 1}/${total} (${pose.name})…`;
        },
      });
      state.generatedShots = shots;
      renderGeneratedGallery();
      setAiAlert(`Generated ${shots.length} AI try-on image(s) successfully.`, "info");
    } catch (err) {
      setAiAlert(`AI generation failed: ${err.message}`, "error");
    } finally {
      if (state.ai.usePoseGuide || needsPoseFallback) {
        await syncEngine();
        engine.setPose(prevPose, { frameCamera: false });
        engine.resizeToContainer();
        engine.setCameraState(prevCam);
        engine.setSpin(prevSpin);
      }
      renderAiBoard();
    }
  });

  $("downloadZipBtn").addEventListener("click", () => {
    if (state.generatedShots.length > 0) {
      downloadAllAsZip(state.generatedShots, `tryon_${state.studioMode}_${state.category}.zip`);
    }
  });

  $("clearSavedBtn").addEventListener("click", () => {
    state.savedShots = [];
    persistSavedLooks();
    renderSavedLooks();
  });

  $("modalCloseBtn").addEventListener("click", () => { $("previewModal").hidden = true; });
  $("previewModal").addEventListener("click", (e) => {
    if (e.target === $("previewModal")) $("previewModal").hidden = true;
  });
  $("modalToggleMaskBtn").addEventListener("click", () => {
    if (!state.modalShot?.maskedDataUrl) return;
    state.modalShowingMask = !state.modalShowingMask;
    $("modalImg").src = state.modalShowingMask ? state.modalShot.maskedDataUrl : state.modalShot.dataUrl;
    $("modalToggleMaskBtn").textContent = state.modalShowingMask ? "View Result" : "View Mask";
  });
  $("modalDownloadBtn").addEventListener("click", () => {
    if (state.modalShot) {
      const url = state.modalShowingMask && state.modalShot.maskedDataUrl ? state.modalShot.maskedDataUrl : state.modalShot.dataUrl;
      triggerDownload(url, state.modalShot.filename);
    }
  });

  $("resetStudioBtn").addEventListener("click", () => {
    Object.assign(state, {
      rawImageEl: null,
      rawBuffer: null,
      rawDataUrl: "",
      processedBuffer: null,
      processedDataUrl: "",
      atlasCanvas: null,
      reliefMaps: null,
      fabricCanvas: null,
      applyUploadedTex: true,
      category: "tshirt",
      classification: null,
      size: "S",
      mannequinFinish: "original",
      hairStyle: "female",
      top: null,
      bottom: null,
      full: null,
      activePoseId: "front_standing",
      backgroundId: "white_studio",
    });
    resetCutOverrides();
    $("uploadPreviewWrap").hidden = true;
    $("uploadInput").value = "";
    $("categorySelect").value = "tshirt";
    state.ai.isCustomPrompt = false;
    state.ai.customPromptText = "";
    clearIdmMask();
    $("detectBadge").textContent = "Ready";
    $("detectBadge").className = "detect-badge low";
    $("detectReasonText").textContent = "Upload a clothing photo or fabric swatch to apply directly onto the mannequin.";
    syncEngine();
  });
}

// ---------------- Boot ----------------
(async function boot() {
  loadAiSessionPrefs();
  initSelectors();
  wireEvents();

  $("aiApiKeyInput").value = state.ai.apiKey;
  $("aiModelIdInput").value = state.ai.model;
  $("aiEndpointInput").value = state.ai.customEndpoint;

  await loadFitConfig("../models/fit.json");
  state.ai.proxyStatus = await checkLocalProxyStatus();
  if (
    !sessionStorage.getItem(AI_SESSION_KEY) &&
    state.ai.proxyStatus.available &&
    !state.ai.proxyStatus.gemini &&
    !state.ai.proxyStatus.openai
  ) {
    if (state.ai.proxyStatus.replicate) {
      state.ai.provider = "idm_vton_replicate";
      state.ai.model = "cuuupid/idm-vton";
      $("aiModelIdInput").value = state.ai.model;
    } else if (state.ai.proxyStatus.hf) {
      state.ai.provider = "idm_vton";
      state.ai.model = "yisol/IDM-VTON";
      $("aiModelIdInput").value = state.ai.model;
    }
  }

  $("categorySelect").value = state.category;
  $("fabricGarmentSelect").value = state.category;
  renderSavedLooks();
  setStudioMode("non-ai");
  syncEngine();
})();
