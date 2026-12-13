/**
 * Shared catalog, mannequin specifications, category definitions, pose presets,
 * and background definitions for the Non-AI Virtual Try-On Studio.
 */

export const ASSET_VERSION = "20261202x";

export const AVATAR_PARTS = [
  "head",
  "torso_upper",
  "hips",
  "arms",
  "hands",
  "legs",
  "feet",
];

export const CATEGORIES = [
  { id: "tshirt", label: "T-shirt", slot: "top", defaultTemplate: "tpl_tshirt" },
  { id: "shirt", label: "Shirt", slot: "top", defaultTemplate: "tpl_shirt" },
  { id: "hoodie", label: "Hoodie", slot: "top", defaultTemplate: "tpl_hoodie" },
  { id: "jacket", label: "Jacket", slot: "top", defaultTemplate: "tpl_jacket" },
  { id: "dress", label: "Dress", slot: "full", defaultTemplate: "tpl_dress" },
  { id: "pants", label: "Pants / Trousers", slot: "bottom", defaultTemplate: "tpl_flared_pants" },
  { id: "jeans", label: "Jeans", slot: "bottom", defaultTemplate: "tpl_jeans" },
  { id: "skirt", label: "Skirt", slot: "bottom", defaultTemplate: "tpl_skirt" },
  { id: "shorts", label: "Shorts", slot: "bottom", defaultTemplate: "tpl_shorts" },
  { id: "other", label: "Other", slot: "top", defaultTemplate: "tpl_other" },
];

export const CATEGORY_BY_ID = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));

export const MANNEQUIN_SIZES = {
  S: {
    id: "S",
    name: "Size S",
    file: `../models/avatar_S.glb?v=${ASSET_VERSION}`,
    fitFileKey: "S",
    garmentScale: [1.0, 1.0, 1.0],
    girthFactor: 1.0,
    measurements: "Bust 86 · Waist 68 · Hip 94 cm · 170 cm",
  },
  L: {
    id: "L",
    name: "Size L",
    file: `../models/avatar_L.glb?v=${ASSET_VERSION}`,
    fitFileKey: "L",
    garmentScale: [1.15, 1.15, 1.0],
    girthFactor: 1.15,
    measurements: "Bust 99 · Waist 78 · Hip 108 cm · 170 cm",
  },
};

export const MANNEQUIN_FINISHES = [
  { id: "original", label: "Realistic Skin", color: null, roughness: null },
  { id: "ivory", label: "Matte Ivory", color: "#ebe6df", roughness: 0.62 },
  { id: "stone", label: "Warm Stone", color: "#cfc6bc", roughness: 0.58 },
  { id: "charcoal", label: "Studio Charcoal", color: "#3d3f45", roughness: 0.52 },
];

export const MANNEQUIN_HAIRS = [
  {
    id: "female",
    label: "Female",
    fileBySize: {
      S: `../models/avatar_S.glb?v=${ASSET_VERSION}`,
      L: `../models/avatar_L.glb?v=${ASSET_VERSION}`,
    },
    garmentScaleMult: [1.0, 1.0, 1.0],
    builtInHair: true,
    color: "#3d281c",
    sheenColor: "#63422f",
  },
  {
    id: "male",
    label: "Male",
    fileBySize: {
      S: `../models/avatar_male_S.glb?v=${ASSET_VERSION}`,
      L: `../models/avatar_male_L.glb?v=${ASSET_VERSION}`,
    },
    garmentScaleMult: [1.045, 1.12, 1.0],
    builtInHair: true,
    color: "#231b16",
    sheenColor: "#3c2e26",
  },
];

/**
 * Legacy GLB garments mirrored from models/fit.json plus newly added
 * procedural/parametric 3D templates fitted directly to avatar_S / avatar_L.
 */
export const GARMENT_TEMPLATES = {
  // --- Existing repository GLB garments ---
  blue_moto_jacket: {
    id: "blue_moto_jacket",
    source: "glb",
    category: "jacket",
    slot: "top",
    name: "Cropped Moto Jacket · Black",
    subtitle: "Existing 3D GLB",
    img: `../store-mockup/img/moto-jacket-royal-blue.webp`,
    file: `../models/blue_moto_jacket.glb?v=${ASSET_VERSION}`,
    scale: [1.08, 1.08, 1.08],
    offset: [0, 0, 0.82],
    hides: ["torso_upper", "arms"],
    supportsCustomTexture: true,
    note: "Existing Tripo GLB mesh (uses runtime UV projection for custom textures)",
  },
  burgundy_peplum_jacket: {
    id: "burgundy_peplum_jacket",
    source: "glb",
    category: "jacket",
    slot: "top",
    name: "Peplum Jacket · Deep Olive",
    subtitle: "Existing 3D GLB",
    img: `../store-mockup/img/peplum-jacket-burgundy.webp`,
    file: `../models/burgundy_peplum_jacket.glb?v=${ASSET_VERSION}`,
    scale: [1.10, 1.10, 1.08],
    offset: [0, 0, 0.82],
    hides: ["torso_upper", "arms"],
    supportsCustomTexture: true,
    note: "Existing Tripo GLB mesh (uses runtime UV projection for custom textures)",
  },
  beige_peplum_jacket: {
    id: "beige_peplum_jacket",
    source: "glb",
    category: "jacket",
    slot: "top",
    name: "Peplum Jacket · Camel",
    subtitle: "Existing 3D GLB",
    img: `../store-mockup/img/peplum-jacket-sand.webp`,
    file: `../models/beige_peplum_jacket.glb?v=${ASSET_VERSION}`,
    scale: [1.10, 1.10, 1.08],
    offset: [0, 0, 0.82],
    hides: ["torso_upper", "arms"],
    supportsCustomTexture: true,
    note: "Existing Tripo GLB mesh (uses runtime UV projection for custom textures)",
  },
  green_balloon_pants: {
    id: "green_balloon_pants",
    source: "glb",
    category: "pants",
    slot: "bottom",
    name: "Balloon Trousers",
    subtitle: "Existing 3D GLB",
    img: "../store-mockup/img/balloon-trousers-olive.webp",
    file: `../models/green_balloon_pants.glb?v=${ASSET_VERSION}`,
    scale: [1.06, 1.06, 1.0],
    offset: [0, 0, 0.03],
    hides: ["hips", "legs"],
    tuck: { z0: 0.72, z1: 0.93, scale: 0.72 },
    supportsCustomTexture: true,
    hiddenInStudioDropdown: true,
    note: "Existing Tripo GLB mesh with waist tucking under tops",
  },

  // --- Parametric fitted 3D garment templates ---
  tpl_tshirt: {
    id: "tpl_tshirt",
    source: "parametric",
    templateKind: "tshirt",
    category: "tshirt",
    slot: "top",
    name: "Classic Crew T-Shirt",
    subtitle: "Parametric 3D Template",
    hides: ["torso_upper"],
    supportsCustomTexture: true,
    defaultColor: "#26282e",
    defaultFinish: "cotton",
  },
  tpl_shirt: {
    id: "tpl_shirt",
    source: "parametric",
    templateKind: "shirt",
    category: "shirt",
    slot: "top",
    name: "Tailored Button Shirt",
    subtitle: "Parametric 3D Template",
    hides: ["torso_upper", "arms"],
    supportsCustomTexture: true,
    defaultColor: "#e8edf3",
    defaultFinish: "poplin",
  },
  tpl_hoodie: {
    id: "tpl_hoodie",
    source: "parametric",
    templateKind: "hoodie",
    category: "hoodie",
    slot: "top",
    name: "Pullover Hoodie",
    subtitle: "Parametric 3D Template",
    hides: ["torso_upper", "arms"],
    supportsCustomTexture: true,
    defaultColor: "#464d59",
    defaultFinish: "fleece",
  },
  tpl_jacket: {
    id: "tpl_jacket",
    source: "parametric",
    templateKind: "jacket",
    category: "jacket",
    slot: "top",
    name: "Structured Studio Jacket",
    subtitle: "Parametric 3D Template",
    hides: ["torso_upper", "arms"],
    supportsCustomTexture: true,
    defaultColor: "#2f3542",
    defaultFinish: "twill",
  },
  tpl_dress: {
    id: "tpl_dress",
    source: "parametric",
    templateKind: "dress",
    category: "dress",
    slot: "full",
    name: "A-Line Midi Dress",
    subtitle: "Parametric 3D Template",
    hides: ["torso_upper", "hips"],
    supportsCustomTexture: true,
    defaultColor: "#8b3a4a",
    defaultFinish: "crepe",
  },
  tpl_flared_pants: {
    id: "tpl_flared_pants",
    source: "parametric",
    templateKind: "flared_pants",
    category: "pants",
    slot: "bottom",
    name: "Tailored Flared Pants",
    subtitle: "Parametric 3D Template",
    hides: ["hips", "legs"],
    tuck: { z0: 0.855, z1: 0.955, scale: 0.76 },
    supportsCustomTexture: true,
    defaultColor: "#343944",
    defaultFinish: "twill",
  },
  tpl_pants: {
    id: "tpl_pants",
    source: "parametric",
    templateKind: "pants",
    category: "pants",
    slot: "bottom",
    name: "Tailored Straight Trousers",
    subtitle: "Parametric 3D Template",
    hides: ["hips", "legs"],
    tuck: { z0: 0.855, z1: 0.955, scale: 0.76 },
    supportsCustomTexture: true,
    defaultColor: "#1b1d23",
    defaultFinish: "twill",
  },
  tpl_jeans: {
    id: "tpl_jeans",
    source: "parametric",
    templateKind: "jeans",
    category: "jeans",
    slot: "bottom",
    name: "Slim Straight Jeans",
    subtitle: "Parametric 3D Template",
    hides: ["hips", "legs"],
    tuck: { z0: 0.855, z1: 0.955, scale: 0.76 },
    supportsCustomTexture: true,
    defaultColor: "#2d456b",
    defaultFinish: "denim",
  },
  tpl_skirt: {
    id: "tpl_skirt",
    source: "parametric",
    templateKind: "skirt",
    category: "skirt",
    slot: "bottom",
    name: "High-Waist A-Line Skirt",
    subtitle: "Parametric 3D Template",
    hides: ["hips"],
    tuck: { z0: 0.865, z1: 0.955, scale: 0.77 },
    supportsCustomTexture: true,
    defaultColor: "#2b2b30",
    defaultFinish: "crepe",
  },
  tpl_shorts: {
    id: "tpl_shorts",
    source: "parametric",
    templateKind: "shorts",
    category: "shorts",
    slot: "bottom",
    name: "Tailored Bermuda Shorts",
    subtitle: "Parametric 3D Template",
    hides: ["hips"],
    tuck: { z0: 0.878, z1: 0.960, scale: 0.78 },
    supportsCustomTexture: true,
    defaultColor: "#b89f80",
    defaultFinish: "cotton",
  },
  tpl_other: {
    id: "tpl_other",
    source: "parametric",
    templateKind: "other",
    category: "other",
    slot: "top",
    name: "Relaxed Boxy Top",
    subtitle: "Parametric 3D Template",
    hides: ["torso_upper"],
    supportsCustomTexture: true,
    defaultColor: "#636874",
    defaultFinish: "cotton",
  },
};

export const FABRIC_FINISHES = {
  cotton: { label: "Matte Cotton", roughness: 0.90, metalness: 0.01, sheen: 0.26, weaveStrength: 0.36 },
  poplin: { label: "Crisp Poplin", roughness: 0.68, metalness: 0.02, sheen: 0.20, weaveStrength: 0.15 },
  denim: { label: "Twill / Denim", roughness: 0.82, metalness: 0.02, sheen: 0.10, weaveStrength: 0.45 },
  fleece: { label: "Soft Fleece", roughness: 0.92, metalness: 0.0, sheen: 0.30, weaveStrength: 0.35 },
  twill: { label: "Structured Twill", roughness: 0.75, metalness: 0.04, sheen: 0.12, weaveStrength: 0.35 },
  crepe: { label: "Draped Crepe", roughness: 0.62, metalness: 0.02, sheen: 0.35, weaveStrength: 0.20 },
  satin: { label: "Satin Sheen", roughness: 0.32, metalness: 0.06, sheen: 0.60, weaveStrength: 0.08 },
  leather: { label: "Smooth Leather", roughness: 0.38, metalness: 0.08, sheen: 0.10, weaveStrength: 0.12 },
};

export const POSES = [
  {
    id: "front_standing",
    name: "Front Standing",
    shortLabel: "Front",
    description: "Clean symmetrical studio front view",
    camera: { azimuth: 0.0, polarOffset: 0.0, distanceFactor: 1.0 },
    articulation: {
      mode: "neutral",
      torsoYaw: 0,
      pelvisShiftX: 0,
      leftLeg: { hipFlex: 0, hipAbduct: 0, kneeBend: 0 },
      rightLeg: { hipFlex: 0, hipAbduct: 0, kneeBend: 0 },
      leftArm: { shoulderAbduct: 0, shoulderSwing: 0, elbowBend: 0, elbowIn: 0 },
      rightArm: { shoulderAbduct: 0, shoulderSwing: 0, elbowBend: 0, elbowIn: 0 },
    },
  },
  {
    id: "side_view",
    name: "Side View",
    shortLabel: "Side",
    description: "90° profile silhouette view",
    camera: { azimuth: Math.PI / 2, polarOffset: 0.0, distanceFactor: 1.0 },
    articulation: {
      mode: "neutral",
      torsoYaw: 0,
      pelvisShiftX: 0,
      leftLeg: { hipFlex: 0, hipAbduct: 0, kneeBend: 0 },
      rightLeg: { hipFlex: 0, hipAbduct: 0, kneeBend: 0 },
      leftArm: { shoulderAbduct: 0, shoulderSwing: 0, elbowBend: 0, elbowIn: 0 },
      rightArm: { shoulderAbduct: 0, shoulderSwing: 0, elbowBend: 0, elbowIn: 0 },
    },
  },
  {
    id: "back_view",
    name: "Back View",
    shortLabel: "Back",
    description: "Full rear construction view",
    camera: { azimuth: Math.PI, polarOffset: 0.0, distanceFactor: 1.0 },
    articulation: {
      mode: "neutral",
      torsoYaw: 0,
      pelvisShiftX: 0,
      leftLeg: { hipFlex: 0, hipAbduct: 0, kneeBend: 0 },
      rightLeg: { hipFlex: 0, hipAbduct: 0, kneeBend: 0 },
      leftArm: { shoulderAbduct: 0, shoulderSwing: 0, elbowBend: 0, elbowIn: 0 },
      rightArm: { shoulderAbduct: 0, shoulderSwing: 0, elbowBend: 0, elbowIn: 0 },
    },
  },
  {
    id: "walking",
    name: "Walking Pose",
    shortLabel: "Walking",
    description: "Dynamic runway stride with natural arm swing",
    camera: { azimuth: 0.42, polarOffset: -0.02, distanceFactor: 1.04 },
    articulation: {
      mode: "walking",
      torsoYaw: -0.06,
      pelvisShiftX: 0.008,
      leftLeg: { hipFlex: 0.24, hipAbduct: -0.02, kneeBend: 0.16 },
      rightLeg: { hipFlex: -0.21, hipAbduct: 0.02, kneeBend: 0.26 },
      leftArm: { shoulderAbduct: 0.04, shoulderSwing: -0.24, elbowBend: 0.18, elbowIn: 0.05 },
      rightArm: { shoulderAbduct: 0.04, shoulderSwing: 0.26, elbowBend: 0.24, elbowIn: 0.08 },
    },
  },
  {
    id: "hand_on_hip",
    name: "Hand-on-Hip Pose",
    shortLabel: "Hand on Hip",
    description: "Editorial lookbook pose with right hand on waist",
    camera: { azimuth: 0.26, polarOffset: 0.0, distanceFactor: 1.02 },
    articulation: {
      mode: "hand_on_hip",
      torsoYaw: 0.07,
      pelvisShiftX: -0.014,
      leftLeg: { hipFlex: 0.04, hipAbduct: 0.05, kneeBend: 0.05 },
      rightLeg: { hipFlex: -0.06, hipAbduct: -0.04, kneeBend: 0.10 },
      leftArm: { shoulderAbduct: 0.05, shoulderSwing: 0.03, elbowBend: 0.10, elbowIn: 0.02 },
      // Wearer's right (-X) arm abducts cleanly and bends inward to rest beside hip crest without jutting forward
      rightArm: { shoulderAbduct: 0.54, shoulderSwing: -0.15, elbowBend: 0.32, elbowIn: 1.00 },
    },
  },
];

export const POSE_BY_ID = Object.fromEntries(POSES.map((p) => [p.id, p]));

export const BACKGROUNDS = [
  { id: "white_studio", name: "White Studio", swatch: "#f8f9fb", lightIntensity: 1.25, shadowOpacity: 0.16 },
  { id: "grey_studio", name: "Grey Studio", swatch: "#cfd3db", lightIntensity: 1.3, shadowOpacity: 0.22 },
  { id: "fashion_studio", name: "Fashion Studio", swatch: "#e7ddd3", lightIntensity: 1.35, shadowOpacity: 0.24 },
  { id: "outdoor", name: "Outdoor", swatch: "#cfe1ec", lightIntensity: 1.45, shadowOpacity: 0.26 },
  { id: "showroom", name: "Showroom", swatch: "#ddd7cf", lightIntensity: 1.25, shadowOpacity: 0.22 },
  { id: "custom", name: "Custom Image", swatch: "#eceff5", lightIntensity: 1.3, shadowOpacity: 0.20 },
];

export const BACKGROUND_BY_ID = Object.fromEntries(BACKGROUNDS.map((b) => [b.id, b]));

/**
 * Loads models/fit.json and synchronizes any matching existing GLB specs so
 * models/fit.json stays the single source of truth for legacy assets.
 */
export async function loadFitConfig(fitUrl = "../models/fit.json") {
  try {
    const bustUrl = `${fitUrl}${fitUrl.includes("?") ? "&" : "?"}v=${ASSET_VERSION}`;
    const res = await fetch(bustUrl, { cache: "no-store" });
    if (!res.ok) return null;
    const fit = await res.json();
    if (fit.avatars) {
      for (const [k, v] of Object.entries(fit.avatars)) {
        if (MANNEQUIN_SIZES[k]) {
          MANNEQUIN_SIZES[k].file = `../models/${v.file}?v=${ASSET_VERSION}`;
          MANNEQUIN_SIZES[k].garmentScale = v.garment_scale.slice();
        }
      }
    }
    if (fit.garments) {
      for (const [k, v] of Object.entries(fit.garments)) {
        if (GARMENT_TEMPLATES[k]) {
          GARMENT_TEMPLATES[k].file = `../models/${v.file}?v=${ASSET_VERSION}`;
          GARMENT_TEMPLATES[k].slot = v.slot;
          GARMENT_TEMPLATES[k].scale = v.scale.slice();
          GARMENT_TEMPLATES[k].offset = v.offset.slice();
          GARMENT_TEMPLATES[k].hides = v.hides.slice();
          if (v.tuck_under_top) {
            GARMENT_TEMPLATES[k].tuck = { ...v.tuck_under_top };
          }
        }
      }
    }
    return fit;
  } catch {
    return null;
  }
}

export function getTemplatesForCategory(categoryId) {
  const exact = Object.values(GARMENT_TEMPLATES).filter((t) => t.category === categoryId);
  if (exact.length > 0) return exact;
  return [GARMENT_TEMPLATES.tpl_other];
}
