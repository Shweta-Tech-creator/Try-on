/**
 * Reusable Three.js Virtual Try-On Engine.
 * Reuses repository mannequins (avatar_S.glb, avatar_L.glb), existing garment GLBs,
 * models/fit.json fitting rules (scale, offset, hides, tuck_under_top), parametric
 * garment templates, analytical pose rig, and offscreen snapshot rendering.
 */
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

import {
  AVATAR_PARTS,
  MANNEQUIN_SIZES,
  MANNEQUIN_FINISHES,
  MANNEQUIN_HAIRS,
  GARMENT_TEMPLATES,
  FABRIC_FINISHES,
  POSE_BY_ID,
  BACKGROUND_BY_ID,
} from "./catalog.js?v=20261209a";
import {
  createParametricGarmentGroup,
  setParametricUvMode,
  prepareGlbForCustomTexture,
  createWeaveNormalTexture,
  resolveAvatarHides,
  shouldTuckBottomUnderTop,
} from "./garmentTemplates.js?v=20261213a";
import { createMannequinHairGroup } from "./mannequinHair.js?v=20261202x";
import { applyPoseToObjectTree } from "./poseRig.js?v=20261207e";

function profileCacheSig(profile) {
  if (!profile) return "default";
  const hy = typeof profile.hemY === "number" ? profile.hemY.toFixed(3) : "";
  return [
    profile.hemStyle || "auto",
    hy,
    profile.hemShape || "auto",
    profile.sleeveStyle || "auto",
    profile.neckStyle || "auto",
    profile.fitStyle || "auto",
    profile.bottomLength || "auto",
    profile.cutoutAlpha ? "cut1" : "cut0",
  ].join("|");
}

function createContactShadowTexture(THREE, size = 256) {
  const data = new Uint8Array(size * size * 4);
  const half = size * 0.5;
  for (let y = 0; y < size; y++) {
    const dy = (y - half) / half;
    for (let x = 0; x < size; x++) {
      const dx = (x - half) / half;
      const d = Math.hypot(dx * 0.85, dy * 1.15);
      const a = Math.max(0, Math.min(1, 1 - d));
      const falloff = Math.pow(a, 2.2) * 72;
      const p = (y * size + x) * 4;
      data[p] = 18;
      data[p + 1] = 20;
      data[p + 2] = 28;
      data[p + 3] = Math.round(falloff);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

export class TryOnEngine {
  constructor(stageEl, options = {}) {
    this.stageEl = stageEl;
    this.onSpinChange = options.onSpinChange || (() => {});
    this.onStatusChange = options.onStatusChange || (() => {});

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = "block";
    this.renderer.domElement.style.width = "100%";
    this.renderer.domElement.style.height = "100%";
    this.stageEl.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.16;
    pmrem.dispose();

    // Soft flat e-commerce studio fill preserves true garment hues without plastic specular glare
    this.bounceLight = new THREE.HemisphereLight(0xfcfdff, 0xf0ede8, 0.74);
    this.scene.add(this.bounceLight);

    this.keyLight = new THREE.DirectionalLight(0xfffefa, 0.88);
    this.keyLight.position.set(1.25, 2.85, 2.55);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.radius = 3.2;
    Object.assign(this.keyLight.shadow.camera, {
      left: -0.85,
      right: 0.85,
      top: 1.95,
      bottom: -0.05,
      near: 0.5,
      far: 7.5,
    });
    this.keyLight.shadow.bias = -0.0002;
    this.keyLight.shadow.normalBias = 0.012;
    this.scene.add(this.keyLight);

    this.fillLight = new THREE.DirectionalLight(0xf7f9ff, 0.72);
    this.fillLight.position.set(-2.2, 1.85, 2.05);
    this.scene.add(this.fillLight);

    this.rimLight = new THREE.DirectionalLight(0xf6f8ff, 0.46);
    this.rimLight.position.set(-0.95, 2.25, -2.55);
    this.scene.add(this.rimLight);

    this.contactShadowTex = createContactShadowTexture(THREE, 256);
    this.contactDisc = new THREE.Mesh(
      new THREE.PlaneGeometry(0.95, 0.85),
      new THREE.MeshBasicMaterial({
        map: this.contactShadowTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.88,
      })
    );
    this.contactDisc.rotation.x = -Math.PI / 2;
    this.contactDisc.position.y = 0.001;
    this.scene.add(this.contactDisc);

    this.shadowMat = new THREE.ShadowMaterial({ color: 0x161820, opacity: 0.22 });
    this.floor = new THREE.Mesh(new THREE.CircleGeometry(1.15, 48), this.shadowMat);
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.receiveShadow = true;
    this.scene.add(this.floor);

    this.figure = new THREE.Group();
    this.scene.add(this.figure);

    this.camera = new THREE.PerspectiveCamera(27, 0.72, 0.05, 50);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    Object.assign(this.controls, {
      enableDamping: true,
      enablePan: false,
      minDistance: 1.35,
      maxDistance: 6.5,
      minPolarAngle: 0.3,
      maxPolarAngle: 1.75,
      autoRotateSpeed: 1.5,
    });

    this.controls.addEventListener("start", () => {
      this._userAdjustedCamera = true;
      if (this.spin) {
        this.setSpin(false);
      }
    });

    this.loader = new GLTFLoader();
    this.glbCache = new Map();
    this.parametricCache = new Map();
    this.hairCache = new Map();
    this.avatarOrigMaterials = new WeakMap();
    this.hipsCleanMatCache = new Map();
    this.torsoCollarWindowUniform = { value: 0.0 };
    this.weaveNormal = createWeaveNormalTexture(THREE, 256);
    this._userAdjustedCamera = false;
    this._lastCamArgs = [0.28, 1.0, 0];

    this.spin = false;
    this.currentPoseId = "front_standing";
    this.activeState = {
      size: "S",
      mannequinFinish: "original",
      hairStyle: "female",
      top: null,
      bottom: null,
      full: null,
      poseId: "front_standing",
      backgroundId: "white_studio",
      customTexture: null, // { kind: 'clothing'|'fabric', targetSlot: 'top'|'bottom'|'full', canvas, dominantColor, finish, tileScale, mirrorBack, texOffsetX, texOffsetY, texZoom }
    };

    this.currentAvatar = null;
    this.currentHair = null;
    this.currentGarments = []; // [{ spec, root }]
    this.activeTextures = [];
    this.dressTicket = 0;

    this._resizeObserver = new ResizeObserver(() => this.resizeToContainer());
    this._resizeObserver.observe(this.stageEl);
    this.resizeToContainer();
    this.frameCamera(0.28, 1.0);

    this.renderer.setAnimationLoop(() => {
      this.controls.autoRotate = this.spin;
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
    });
  }

  getCanvas() {
    return this.renderer.domElement;
  }

  getCurrentPoseId() {
    return this.currentPoseId;
  }

  getSpin() {
    return this.spin;
  }

  getCameraState() {
    return {
      position: this.camera.position.toArray(),
      target: this.controls.target.toArray(),
    };
  }

  setCameraState(camState) {
    if (!camState) return;
    this.camera.position.fromArray(camState.position);
    this.controls.target.fromArray(camState.target);
    this.controls.update();
  }

  setSpin(on) {
    this.spin = Boolean(on);
    this.controls.autoRotate = this.spin;
    this.onSpinChange(this.spin);
  }

  resizeToContainer() {
    const w = this.stageEl.clientWidth;
    const h = this.stageEl.clientHeight;
    if (!w || !h) return;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (!this._userAdjustedCamera && this._lastCamArgs) {
      this.frameCamera(...this._lastCamArgs);
    }
  }

  frameCamera(azimuth = 0.25, distanceFactor = 1.0, polarOffset = 0) {
    this._lastCamArgs = [azimuth, distanceFactor, polarOffset];
    this._userAdjustedCamera = false;
    const aspect = this.camera.aspect || 0.72;
    const baseDist = aspect < 0.7 ? 5.25 : aspect < 0.9 ? 4.85 : 4.68;
    const d = baseDist * distanceFactor;
    const y = 1.11 + polarOffset * 0.9;
    this.camera.position.set(Math.sin(azimuth) * d, y, Math.cos(azimuth) * d);
    this.controls.target.set(0, 0.99, 0);
    this.controls.update();
  }

  loadGlb(file) {
    if (!this.glbCache.has(file)) {
      const p = this.loader.loadAsync(file).then((gltf) => {
        gltf.scene.traverse((o) => {
          if (o.isMesh) {
            o.castShadow = true;
            o.receiveShadow = true;
          }
        });
        return gltf.scene;
      });
      p.catch(() => this.glbCache.delete(file));
      this.glbCache.set(file, p);
    }
    return this.glbCache.get(file);
  }

  getParametricTemplate(spec, bodyStyle = "female", garmentProfile = null) {
    const key = `${spec.id}::${bodyStyle}::${profileCacheSig(garmentProfile)}`;
    if (!this.parametricCache.has(key)) {
      if (this.parametricCache.size >= 24) {
        const firstKey = this.parametricCache.keys().next().value;
        const oldGrp = this.parametricCache.get(firstKey);
        this.parametricCache.delete(firstKey);
        oldGrp?.traverse?.((o) => {
          if (o.isMesh) {
            o.geometry?.dispose?.();
            o.material?.dispose?.();
          }
        });
      }
      this.parametricCache.set(key, createParametricGarmentGroup(THREE, spec, { bodyStyle, profile: garmentProfile || {} }));
    }
    return this.parametricCache.get(key);
  }

  getActiveMannequinStyle(styleId = this.activeState.hairStyle) {
    return MANNEQUIN_HAIRS.find((h) => h.id === (styleId || "female")) || MANNEQUIN_HAIRS[0];
  }

  getMannequinHair(styleId) {
    const spec = this.getActiveMannequinStyle(styleId);
    if (!spec || spec.builtInHair || !spec.color) return null;
    if (!this.hairCache.has(spec.id)) {
      this.hairCache.set(spec.id, createMannequinHairGroup(THREE, spec));
    }
    return this.hairCache.get(spec.id);
  }

  /**
   * Builds a cached per-avatar material for `hips` (replacing baked black shorts with a clean
   * studio base) or female `torso_upper` (removing baked grey sports-bra straps above/beside
   * open necklines cleanly while keeping authentic photogrammetry skin shading intact).
   */
  getCleanMannequinPartMaterial(orig, kind = "hips") {
    if (!orig?.map?.image) return orig;
    const cacheKey = `${orig.uuid}::${kind}`;
    if (this.hipsCleanMatCache.has(cacheKey)) {
      return this.hipsCleanMatCache.get(cacheKey);
    }
    try {
      const img = orig.map.image;
      const srcW = img.width || img.naturalWidth || 0;
      const srcH = img.height || img.naturalHeight || 0;
      if (!srcW || !srcH) return orig;
      const size = Math.min(1024, Math.max(srcW, srcH));
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0, size, size);
      const imgData = ctx.getImageData(0, 0, size, size);
      const d = imgData.data;
      // Measure true upper-thigh/torso skin tone so erased shorts & bra match legs seamlessly
      let skR = 0, skG = 0, skB = 0, skCnt = 0;
      for (let i = 0; i < d.length; i += 64) {
        const rr = d[i], gg = d[i + 1], bb = d[i + 2];
        const mx = rr > gg ? (rr > bb ? rr : bb) : (gg > bb ? gg : bb);
        const mn = rr < gg ? (rr < bb ? rr : bb) : (gg < bb ? gg : bb);
        const ll = 0.299 * rr + 0.587 * gg + 0.114 * bb;
        if (mx - mn >= 28 && rr - bb >= 38 && ll >= 166 && ll <= 232) {
          skR += rr; skG += gg; skB += bb; skCnt++;
        }
      }
      const baseSkR = skCnt > 20 ? skR / skCnt : 231;
      const baseSkG = skCnt > 20 ? skG / skCnt : 180;
      const baseSkB = skCnt > 20 ? skB / skCnt : 149;
      const isTorso = kind === "torso";
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i];
        const g = d[i + 1];
        const b = d[i + 2];
        const maxC = r > g ? (r > b ? r : b) : (g > b ? g : b);
        const minC = r < g ? (r < b ? r : b) : (g < b ? g : b);
        const chroma = maxC - minC;
        const luma = 0.299 * r + 0.587 * g + 0.114 * b;
        if (!isTorso && chroma <= 42 && (r - b) <= 38 && luma <= 198) {
          const wL = luma <= 172 ? 1.0 : (198 - luma) / 26;
          const wC = chroma <= 32 ? 1.0 : (42 - chroma) / 10;
          const wWarm = (r - b) <= 30 ? 1.0 : (38 - (r - b)) / 8;
          const w = Math.max(0, Math.min(1, wL * wC * wWarm));
          const shade = Math.max(0.98, Math.min(1.04, 1.00 + (luma - 95) / 520));
          const tr = Math.min(255, Math.round(baseSkR * shade));
          const tg = Math.min(255, Math.round(baseSkG * shade));
          const tb = Math.min(255, Math.round(baseSkB * shade));
          d[i] = Math.round(r * (1 - w) + tr * w);
          d[i + 1] = Math.round(g * (1 - w) + tg * w);
          d[i + 2] = Math.round(b * (1 - w) + tb * w);
        } else if (isTorso && chroma <= 36 && (r - b) <= 35 && luma >= 12 && luma <= 216) {
          const wC = chroma <= 28 ? 1.0 : (36 - chroma) / 8;
          const wWarm = (r - b) <= 28 ? 1.0 : (35 - (r - b)) / 7;
          const w = Math.max(0, Math.min(1, wC * wWarm));
          const shade = Math.max(0.98, Math.min(1.03, 1.00 + (luma - 140) / 600));
          const tr = Math.min(255, Math.round(baseSkR * shade));
          const tg = Math.min(255, Math.round(baseSkG * shade));
          const tb = Math.min(255, Math.round(baseSkB * shade));
          d[i] = Math.round(r * (1 - w) + tr * w);
          d[i + 1] = Math.round(g * (1 - w) + tg * w);
          d[i + 2] = Math.round(b * (1 - w) + tb * w);
        }
      }
      ctx.putImageData(imgData, 0, 0);

      const cleanTex = new THREE.CanvasTexture(canvas);
      cleanTex.flipY = orig.map.flipY;
      cleanTex.colorSpace = orig.map.colorSpace;
      cleanTex.wrapS = orig.map.wrapS;
      cleanTex.wrapT = orig.map.wrapT;
      cleanTex.anisotropy = orig.map.anisotropy || 1;
      cleanTex.needsUpdate = true;

      const mat = orig.clone();
      mat.map = cleanTex;
      mat.roughness = 0.58;
      mat.envMapIntensity = 0.44;
      mat.needsUpdate = true;
      this.hipsCleanMatCache.set(cacheKey, mat);
      return mat;
    } catch {
      return orig;
    }
  }

  applyTorsoVWindowHook(mat) {
    if (!mat || mat.userData?.vWinHooked) return mat;
    mat.userData = mat.userData || {};
    mat.userData.vWinHooked = true;
    const key = `torso_vwin_${mat.map ? "tex" : "solid"}_v1`;
    mat.customProgramCacheKey = () => key;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uCollarWindow = this.torsoCollarWindowUniform;
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vTorsoLocalPos;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvTorsoLocalPos = position;");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nuniform float uCollarWindow;\nvarying vec3 vTorsoLocalPos;")
        .replace(
          "#include <map_fragment>",
          `#include <map_fragment>
          if (uCollarWindow > 0.5 && (vTorsoLocalPos.y < 1.356 || abs(vTorsoLocalPos.x) > 0.056 || vTorsoLocalPos.z < 0.015)) discard;`
        );
    };
    mat.needsUpdate = true;
    return mat;
  }

  applyMannequinFinish(avatar, finishId) {
    const finish = MANNEQUIN_FINISHES.find((f) => f.id === finishId) || MANNEQUIN_FINISHES[0];
    avatar.traverse((obj) => {
      if (!obj.isMesh || obj.userData.isMannequinHair || /sneaker/i.test(obj.material?.name || "")) return;
      if (!this.avatarOrigMaterials.has(obj)) {
        obj.material.envMapIntensity = 0.44;
        if (typeof obj.material.roughness === "number" && obj.material.roughness < 0.54) {
          obj.material.roughness = 0.56;
        }
        this.avatarOrigMaterials.set(obj, obj.material);
      }
      const orig = this.avatarOrigMaterials.get(obj);
      if (finish.id === "original" || !finish.color) {
        if (obj.name === "hips") {
          obj.material = this.getCleanMannequinPartMaterial(orig, "hips");
        } else if (obj.name === "torso_upper") {
          const baseMat = this.activeState.hairStyle !== "male"
            ? this.getCleanMannequinPartMaterial(orig, "torso")
            : (obj.userData.vWinOrigMat || (obj.userData.vWinOrigMat = orig.clone()));
          obj.material = this.applyTorsoVWindowHook(baseMat);
        } else if (obj.name === "head" && this.activeState.hairStyle !== "male") {
          if (!obj.userData.cleanNeckMat) {
            const headMat = orig.clone();
            headMat.customProgramCacheKey = () => "clean_head_neck_v2";
            headMat.onBeforeCompile = (shader) => {
              shader.vertexShader = shader.vertexShader
                .replace("#include <common>", "#include <common>\nvarying float vBraWorldY;")
                .replace("#include <begin_vertex>", "#include <begin_vertex>\nvBraWorldY = position.y;");
              shader.fragmentShader = shader.fragmentShader
                .replace("#include <common>", "#include <common>\nvarying float vBraWorldY;")
                .replace(
                  "#include <map_fragment>",
                  `#include <map_fragment>
                  if (vBraWorldY < 1.468) {
                    float ch = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b)) - min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b));
                    float rb = diffuseColor.r - diffuseColor.b;
                    float l = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
                    if (ch < 0.145 && rb < 0.138 && l > 0.06 && l < 0.86) {
                      float wc = clamp((0.145 - ch) / 0.032, 0.0, 1.0);
                      float wrb = clamp((0.138 - rb) / 0.028, 0.0, 1.0);
                      float wy = clamp((1.468 - vBraWorldY) / 0.008, 0.0, 1.0);
                      float sh = clamp(0.95 + (l - 0.35) * 0.22, 0.88, 1.05);
                      vec3 skinT = vec3(0.805, 0.460, 0.308) * sh;
                      diffuseColor.rgb = mix(diffuseColor.rgb, skinT, wc * wrb * wy);
                    }
                  }`
                );
            };
            headMat.needsUpdate = true;
            obj.userData.cleanNeckMat = headMat;
          }
          obj.material = obj.userData.cleanNeckMat;
        } else {
          obj.material = orig;
        }
      } else {
        if (!obj.userData.customMat) {
          obj.userData.customMat = orig.clone();
          obj.userData.customMat.map = null;
          obj.userData.customMat.roughnessMap = null;
          obj.userData.customMat.metalnessMap = null;
        }
        obj.userData.customMat.color.set(finish.color);
        obj.userData.customMat.roughness = finish.roughness;
        obj.userData.customMat.envMapIntensity = 0.64;
        obj.userData.customMat.needsUpdate = true;
        obj.material = obj.name === "torso_upper"
          ? this.applyTorsoVWindowHook(obj.userData.customMat)
          : obj.userData.customMat;
      }
    });
  }

  clearActiveTextures() {
    for (const t of this.activeTextures) t.dispose();
    this.activeTextures.length = 0;
  }

  applyTextureToGarment(spec, root, customTex) {
    const isTarget =
      customTex &&
      customTex.enabled &&
      customTex.canvas &&
      (customTex.targetSlot === spec.slot || (!customTex.targetSlot && spec.slot !== "bottom"));

    if (!isTarget) {
      if (spec.source === "glb") {
        prepareGlbForCustomTexture(root, "original");
      } else {
        setParametricUvMode(root, "photo");
        this.weaveNormal.repeat.set(6, 6);
        const finishSpec = FABRIC_FINISHES[spec.defaultFinish || "cotton"] || FABRIC_FINISHES.cotton;
        const baseTint = new THREE.Color(spec.defaultColor || "#464a54").lerp(new THREE.Color(0xcfd4dc), 0.32);
        root.traverse((obj) => {
          if (!obj.isMesh) return;
          this.applyBackfaceCavityShadow(obj.material, Boolean(obj.geometry?.attributes?.aStitch));
          obj.material.map = null;
          obj.material.roughnessMap = null;
          obj.material.alphaTest = 0.0;
          obj.material.transparent = false;
          obj.material.normalMap = this.weaveNormal;
          const ws = finishSpec.weaveStrength * 0.90;
          obj.material.normalScale.set(ws, ws);
          obj.material.color.set(spec.defaultColor || "#464a54");
          obj.material.roughness = finishSpec.roughness;
          obj.material.metalness = finishSpec.metalness;
          obj.material.sheen = finishSpec.sheen;
          if ("sheenColor" in obj.material) obj.material.sheenColor.copy(baseTint);
          if ("sheenRoughness" in obj.material) obj.material.sheenRoughness = 0.88;
          obj.material.envMapIntensity = finishSpec.roughness > 0.72 ? 0.28 : 0.58;
          obj.material.needsUpdate = true;
        });
      }
      return;
    }

    const mode = customTex.kind === "fabric" ? "fabric" : "photo";
    this.weaveNormal.repeat.set(mode === "fabric" ? 4 : 6, mode === "fabric" ? 4 : 6);
    const tileScale = customTex.tileScale ?? 2.6;
    const finishSpec = FABRIC_FINISHES[customTex.finish || "cotton"] || FABRIC_FINISHES.cotton;

    const tex = new THREE.CanvasTexture(customTex.canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    // Max anisotropic filtering keeps prints, logos and stripes sharp where the cloth
    // turns away from the camera (torso sides, sleeves) instead of blurring at 4x.
    tex.anisotropy = Math.max(4, this.renderer?.capabilities?.getMaxAnisotropy?.() || 4);
    if (mode === "fabric") {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.rotation = ((customTex.fabricRotation || 0) * Math.PI) / 180;
    } else {
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
    }
    tex.needsUpdate = true;
    this.activeTextures.push(tex);

    const uvOpts = {
      tileScale,
      texZoom: customTex.texZoom ?? 1.0,
      texOffsetX: customTex.texOffsetX ?? 0,
      texOffsetY: customTex.texOffsetY ?? 0,
    };
    if (spec.source === "glb") {
      prepareGlbForCustomTexture(root, mode, uvOpts);
    } else {
      const paramMode =
        mode === "fabric"
          ? "fabric"
          : customTex.mappingStyle === "full"
            ? "photo"
            : "smart";
      setParametricUvMode(root, paramMode, uvOpts);
    }

    const domArr = customTex.dominantColor || [70, 74, 84];
    const domTint = new THREE.Color(domArr[0] / 255, domArr[1] / 255, domArr[2] / 255).lerp(
      new THREE.Color(0xd2d6de),
      finishSpec.sheen > 0.25 ? 0.55 : 0.30
    );

    const isPhotoUpload = mode !== "fabric";
    let photoNormalTex = null;
    let photoRoughTex = null;
    if (isPhotoUpload && customTex.reliefMaps?.normalData && customTex.reliefMaps?.width && customTex.reliefMaps?.height) {
      const { width: rw, height: rh, normalData, roughnessData } = customTex.reliefMaps;
      photoNormalTex = new THREE.DataTexture(normalData, rw, rh, THREE.RGBAFormat);
      photoNormalTex.colorSpace = THREE.NoColorSpace;
      photoNormalTex.flipY = true;
      photoNormalTex.wrapS = THREE.ClampToEdgeWrapping;
      photoNormalTex.wrapT = THREE.ClampToEdgeWrapping;
      photoNormalTex.generateMipmaps = true;
      photoNormalTex.minFilter = THREE.LinearMipmapLinearFilter;
      photoNormalTex.magFilter = THREE.LinearFilter;
      photoNormalTex.needsUpdate = true;
      this.activeTextures.push(photoNormalTex);

      if (roughnessData) {
        photoRoughTex = new THREE.DataTexture(roughnessData, rw, rh, THREE.RGBAFormat);
        photoRoughTex.colorSpace = THREE.NoColorSpace;
        photoRoughTex.flipY = true;
        photoRoughTex.wrapS = THREE.ClampToEdgeWrapping;
        photoRoughTex.wrapT = THREE.ClampToEdgeWrapping;
        photoRoughTex.generateMipmaps = true;
        photoRoughTex.minFilter = THREE.LinearMipmapLinearFilter;
        photoRoughTex.magFilter = THREE.LinearFilter;
        photoRoughTex.needsUpdate = true;
        this.activeTextures.push(photoRoughTex);
      }
    }

    root.traverse((obj) => {
      if (!obj.isMesh) return;
      if (spec.source === "glb") {
        if (!obj.userData.customGlbMat) {
          obj.userData.customGlbMat = new THREE.MeshPhysicalMaterial({
            color: 0xffffff,
            side: THREE.DoubleSide,
          });
        }
        obj.material = obj.userData.customGlbMat;
      }
      this.applyBackfaceCavityShadow(obj.material, Boolean(obj.geometry?.attributes?.aStitch));
      obj.material.map = tex;
      obj.material.alphaTest = customTex.cutoutAlpha ? 0.65 : 0.0;
      obj.material.transparent = false;
      // Preserve exact uploaded garment RGB values without artificial darkening or specular washout
      obj.material.color.setHex(0xffffff);
      obj.material.normalMap = photoNormalTex || this.weaveNormal;
      const ws = isPhotoUpload
        ? (photoNormalTex ? 0.04 + finishSpec.weaveStrength * 0.08 : finishSpec.weaveStrength * 0.12)
        : finishSpec.weaveStrength * 0.90;
      obj.material.normalScale.set(ws, ws);
      obj.material.roughnessMap = isPhotoUpload ? null : (photoRoughTex || null);
      obj.material.roughness = isPhotoUpload ? Math.max(0.96, finishSpec.roughness * 1.12) : finishSpec.roughness;
      obj.material.metalness = isPhotoUpload ? 0.0 : finishSpec.metalness;
      obj.material.sheen = isPhotoUpload ? Math.min(finishSpec.sheen, 0.02) : finishSpec.sheen;
      if ("sheenColor" in obj.material) obj.material.sheenColor.copy(domTint);
      if ("sheenRoughness" in obj.material) obj.material.sheenRoughness = 0.94;
      obj.material.envMapIntensity = isPhotoUpload ? 0.04 : (finishSpec.roughness > 0.72 ? 0.22 : 0.42);
      obj.material.needsUpdate = true;
    });
  }

  /**
   * Adds dark recessed cavity shadows on inner backfaces plus crisp object-space
   * isotropic cotton slub, collar vertical ribbing, and twin-needle coverstitching
   * along collars, armhole seams, sleeve cuffs, and bottom hems.
   */
  applyBackfaceCavityShadow(mat, hasStitch = false) {
    if (!mat) return;
    const prevMode = mat.userData?.clothShaderMode || "";
    const targetMode = hasStitch ? "detail_v3" : "cavity_v2";
    if (prevMode === targetMode) return;
    mat.userData = mat.userData || {};
    mat.userData.clothShaderMode = targetMode;
    mat.customProgramCacheKey = () => `cloth_${targetMode}`;
    mat.onBeforeCompile = (shader) => {
      if (hasStitch) {
        shader.vertexShader = shader.vertexShader
          .replace(
            "#include <common>",
            "#include <common>\nattribute vec4 aStitch;\nvarying vec4 vStitch;\nvarying vec3 vClothPos;"
          )
          .replace(
            "#include <begin_vertex>",
            "#include <begin_vertex>\nvStitch = aStitch;\nvClothPos = position;"
          );
        shader.fragmentShader = shader.fragmentShader
          .replace(
            "#include <common>",
            "#include <common>\nvarying vec4 vStitch;\nvarying vec3 vClothPos;"
          )
          .replace(
            "#include <normal_fragment_maps>",
            `#include <normal_fragment_maps>
            {
              float slubA = sin(vClothPos.x * 410.0 + sin(vClothPos.y * 185.0)) * cos(vClothPos.y * 395.0 + cos(vClothPos.z * 205.0));
              float slubB = cos((vClothPos.x + vClothPos.z) * 670.0 - vClothPos.y * 510.0);
              vec3 weavePerturb = vec3(slubA * 0.016 + slubB * 0.010, slubB * 0.014 - slubA * 0.010, 0.0);
              float ribBand = (vStitch.x > 1.5 && vStitch.x < 2.5 && vStitch.w > 0.5) ? 1.0 : 0.0;
              weavePerturb.x += ribBand * sin(vStitch.z * 6.28318 * 140.0) * 0.048;
              normal = normalize(normal + weavePerturb);
            }`
          )
          .replace(
            "#include <opaque_fragment>",
            `float stitchShade = 1.0;
            if (!gl_FrontFacing) {
              outgoingLight *= 0.86;
            } else {
              float dashCollar = 0.55 + 0.45 * sin(vStitch.z * 6.28318 * 240.0);
              if (vStitch.x > 1.5 && vStitch.x < 2.5) {
                float seamLine = exp(-pow(vStitch.y / 0.14, 2.0));
                float stitchRow = exp(-pow((vStitch.y - 0.36) / 0.055, 2.0)) * step(0.45, dashCollar);
                float ribDim = vStitch.w > 0.5 ? (0.985 + 0.015 * sin(vStitch.z * 6.28318 * 140.0)) : 1.0;
                stitchShade *= (1.0 - seamLine * 0.055 - stitchRow * 0.045) * ribDim;
              } else if (vStitch.x > 0.5 && vStitch.x < 1.5) {
                float armSeam = exp(-pow(vStitch.z / 0.18, 2.0));
                float dashCuff = 0.55 + 0.45 * sin(vStitch.w * 6.28318 * 240.0);
                float cuffA = exp(-pow((vStitch.y - 1.25) / 0.045, 2.0));
                float cuffB = exp(-pow((vStitch.y - 1.48) / 0.045, 2.0));
                float cuffStitches = (cuffA + cuffB) * step(0.45, dashCuff);
                stitchShade *= (1.0 - armSeam * 0.048 - cuffStitches * 0.045);
              } else if (vStitch.x < 0.5) {
                float dashHem = 0.55 + 0.45 * sin(vStitch.z * 6.28318 * 240.0);
                float hemA = exp(-pow((vStitch.y - 1.45) / 0.05, 2.0));
                float hemB = exp(-pow((vStitch.y - 1.70) / 0.05, 2.0));
                float hemStitches = (hemA + hemB) * step(0.45, dashHem);
                float foldValley = clamp(1.0 - max(0.0, -vStitch.w) * 0.045, 0.96, 1.0);
                stitchShade *= (1.0 - hemStitches * 0.045) * foldValley;
              }
              outgoingLight *= stitchShade;
            }
            #include <opaque_fragment>`
          );
      } else {
        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <opaque_fragment>",
          "if (!gl_FrontFacing) { outgoingLight *= 0.72; }\n#include <opaque_fragment>"
        );
      }
    };
  }

  applyCurrentPose(options = {}) {
    const pose = POSE_BY_ID[this.currentPoseId] || POSE_BY_ID.front_standing;
    const sizeSpec = MANNEQUIN_SIZES[this.activeState.size] || MANNEQUIN_SIZES.S;
    const styleSpec = this.getActiveMannequinStyle();
    const girth = sizeSpec.girthFactor * (styleSpec?.garmentScaleMult?.[0] || 1);
    const tuckUnderTop = shouldTuckBottomUnderTop(this.currentGarments);

    if (this.currentAvatar) {
      applyPoseToObjectTree(this.currentAvatar, pose.articulation, {
        girthFactor: girth,
        category: "avatar",
        isLegacyGlb: false,
      });
    }
    if (this.currentHair) {
      applyPoseToObjectTree(this.currentHair, pose.articulation, {
        girthFactor: girth,
        category: "hair",
        isLegacyGlb: false,
      });
    }

    for (const { spec, root } of this.currentGarments) {
      applyPoseToObjectTree(root, pose.articulation, {
        girthFactor: girth,
        category: spec.category,
        isLegacyGlb: spec.source === "glb",
        tuck: spec.tuck || null,
        tuckOn: Boolean(spec.tuck && tuckUnderTop),
      });
    }

    if (options.frameCamera) {
      this.setSpin(false);
      this.frameCamera(
        pose.camera.azimuth,
        pose.camera.distanceFactor ?? 1.0,
        pose.camera.polarOffset ?? 0
      );
    }
  }

  setPose(poseId, options = { frameCamera: true }) {
    if (!POSE_BY_ID[poseId]) return;
    this.currentPoseId = poseId;
    this.activeState.poseId = poseId;
    this.applyCurrentPose(options);
  }

  updateBackgroundLighting(bgId) {
    const bg = BACKGROUND_BY_ID[bgId] || BACKGROUND_BY_ID.white_studio;
    this.keyLight.intensity = bg.lightIntensity * 0.88;
    this.shadowMat.opacity = bg.shadowOpacity;
    this.activeState.backgroundId = bgId;
  }

  async updateScene(nextState) {
    Object.assign(this.activeState, nextState);
    this.updateBackgroundLighting(this.activeState.backgroundId);
    const ticket = ++this.dressTicket;

    const sizeSpec = MANNEQUIN_SIZES[this.activeState.size] || MANNEQUIN_SIZES.S;
    const styleSpec = this.getActiveMannequinStyle();
    const avatarFile = styleSpec?.fileBySize?.[sizeSpec.id] || sizeSpec.file;
    const gMult = styleSpec?.garmentScaleMult || [1, 1, 1];
    const wornKeys = [];
    if (this.activeState.full) {
      wornKeys.push(this.activeState.full);
      const customFullUpload = Boolean(this.activeState.customTexture?.enabled && this.activeState.customTexture.targetSlot === "full");
      if (!customFullUpload && this.activeState.top && GARMENT_TEMPLATES[this.activeState.top]?.category === "jacket") {
        wornKeys.push(this.activeState.top);
      }
    } else {
      if (this.activeState.top) wornKeys.push(this.activeState.top);
      if (this.activeState.bottom) wornKeys.push(this.activeState.bottom);
    }

    const wornSpecs = wornKeys.map((k) => GARMENT_TEMPLATES[k]).filter(Boolean);
    const glbNeeds = [avatarFile, ...wornSpecs.filter((s) => s.source === "glb").map((s) => s.file)];

    if (glbNeeds.some((f) => !this.glbCache.has(f))) {
      this.onStatusChange("Loading 3D assets…", false);
    }

    let loadedMap = new Map();
    try {
      const uniqueFiles = [...new Set(glbNeeds)];
      const results = await Promise.allSettled(uniqueFiles.map((f) => this.loadGlb(f)));
      uniqueFiles.forEach((f, i) => {
        if (results[i].status === "fulfilled") loadedMap.set(f, results[i].value);
      });
      if (!loadedMap.has(avatarFile)) {
        throw new Error(`Missing avatar GLB: ${avatarFile}`);
      }
    } catch {
      if (ticket === this.dressTicket) {
        this.onStatusChange("Failed to load 3D model. Serve over HTTP and retry.", true);
      }
      return;
    }
    if (ticket !== this.dressTicket) return;

    this.figure.clear();
    this.clearActiveTextures();

    const avatar = loadedMap.get(avatarFile);
    this.applyMannequinFinish(avatar, this.activeState.mannequinFinish);
    const resolvedSpecs = [];
    for (const spec of wornSpecs) {
      if (spec.source === "glb" && !loadedMap.has(spec.file)) {
        const fb = GARMENT_TEMPLATES[`tpl_${spec.category}`] || GARMENT_TEMPLATES.tpl_other;
        if (fb) resolvedSpecs.push({ orig: spec, resolved: fb, isFallback: true });
      } else {
        resolvedSpecs.push({ orig: spec, resolved: spec, isFallback: false });
      }
    }
    const activeProf = this.activeState.garmentProfile || null;
    const profSlot = this.activeState.profileTargetSlot || this.activeState.customTexture?.targetSlot || null;
    const cutoutActive = Boolean(this.activeState.customTexture?.enabled && this.activeState.customTexture?.cutoutAlpha);
    const hiddenParts = resolveAvatarHides(resolvedSpecs, activeProf, cutoutActive, profSlot);
    const hasOpenCollarShirt = resolvedSpecs.some((item) => {
      const s = item.resolved || item;
      const effNeck = (s.slot === profSlot || s.slot === "full") && activeProf?.neckStyle && activeProf.neckStyle !== "auto"
        ? activeProf.neckStyle
        : "collar";
      return s.templateKind === "shirt" && effNeck === "collar";
    });
    const isCutoutExposed = Boolean(cutoutActive) || (activeProf && !["crew", "collar", "hoodie", "none", "auto"].includes(activeProf.neckStyle));
    this.torsoCollarWindowUniform.value = hasOpenCollarShirt && !hiddenParts.has("torso_upper") && !isCutoutExposed ? 1.0 : 0.0;
    for (const part of AVATAR_PARTS) {
      const o = avatar.getObjectByName(part);
      if (o) o.visible = !hiddenParts.has(part);
    }
    this.figure.add(avatar);
    this.currentAvatar = avatar;

    const hairGroup = this.getMannequinHair(this.activeState.hairStyle || "female");
    if (hairGroup) {
      this.figure.add(hairGroup);
    }
    this.currentHair = hairGroup;

    this.currentGarments = [];
    const gScale = [
      sizeSpec.garmentScale[0] * gMult[0],
      sizeSpec.garmentScale[1] * gMult[1],
      sizeSpec.garmentScale[2] * gMult[2],
    ];

    for (const { resolved: resolvedSpec, isFallback } of resolvedSpecs) {
      let root;
      if (resolvedSpec.source === "glb") {
        root = loadedMap.get(resolvedSpec.file);
        const s = resolvedSpec.scale.map((v, j) => v * gScale[j]);
        root.scale.set(s[0], s[2], s[1]); // Blender Z-up -> Three Y-up
        root.position.set(resolvedSpec.offset[0], resolvedSpec.offset[2], -resolvedSpec.offset[1]);
      } else {
        const useProfile = activeProf && (!profSlot || resolvedSpec.slot === profSlot || resolvedSpec.slot === "full")
          ? activeProf
          : null;
        root = this.getParametricTemplate(resolvedSpec, styleSpec?.id || "female", useProfile);
        root.scale.set(gScale[0], 1.0, gScale[1]);
        root.position.set(0, 0, 0);
      }

      this.applyTextureToGarment(resolvedSpec, root, this.activeState.customTexture);
      this.figure.add(root);
      this.currentGarments.push({ spec: resolvedSpec, root });
    }

    if (this.activeState.poseId && POSE_BY_ID[this.activeState.poseId]) {
      this.currentPoseId = this.activeState.poseId;
    }
    this.applyCurrentPose({ frameCamera: false });
    this.onStatusChange("", false);

    // Warm cache for the alternate mannequin size and existing GLBs
    this._preloadRemaining();
  }

  async _preloadRemaining() {
    if (this._preloading) return;
    this._preloading = true;
    const styleSpec = this.getActiveMannequinStyle();
    const files = [
      styleSpec?.fileBySize?.L || MANNEQUIN_SIZES.L.file,
      ...Object.values(GARMENT_TEMPLATES)
        .filter((g) => g.source === "glb")
        .map((g) => g.file),
    ];
    for (const f of [...new Set(files)]) {
      try {
        await this.loadGlb(f);
      } catch {}
    }
  }

  /**
   * Renders a specific pose synchronously to an offscreen-sized WebGL canvas for export.
   */
  renderPoseSnapshot(poseId, width = 1080, height = 1440) {
    const pose = POSE_BY_ID[poseId] || POSE_BY_ID.front_standing;
    this.currentPoseId = pose.id;
    this.applyCurrentPose({ frameCamera: false });

    this.renderer.setPixelRatio(1);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();

    const prevAz = pose.camera.azimuth;
    const d = 4.75 * (pose.camera.distanceFactor ?? 1.0);
    const y = 1.11 + (pose.camera.polarOffset ?? 0) * 0.9;
    this.camera.position.set(Math.sin(prevAz) * d, y, Math.cos(prevAz) * d);
    this.camera.lookAt(0, 0.99, 0);
    this.camera.updateMatrixWorld(true);

    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement;
  }

  dispose() {
    this._resizeObserver.disconnect();
    this.clearActiveTextures();
    for (const mat of this.hipsCleanMatCache.values()) {
      mat.map?.dispose?.();
      mat.dispose?.();
    }
    this.hipsCleanMatCache.clear();
    this.weaveNormal.dispose();
    this.contactShadowTex?.dispose();
    this.renderer.dispose();
  }
}
