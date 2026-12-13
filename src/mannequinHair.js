/**
 * Procedural 3D sculpted Female & Male mannequin hair generator fitted to avatar_S / avatar_L.
 * Coordinates are Three.js Y-up (front +Z, wearer left +X).
 * Geometry buffers build in pure JS typed arrays for deterministic testing and zero GLB cache delay.
 */

// Exact cranial rings from models/avatar_S.glb (z >= 1.500 uses uniform 1.0x head scale for S and L)
const AVATAR_HEAD = [
  [1.500, 0.049, 0.050, -0.012, 2.0],
  [1.525, 0.050, 0.054, -0.008, 2.0],
  [1.545, 0.058, 0.070,  0.008, 2.0],
  [1.570, 0.068, 0.086,  0.008, 2.0],
  [1.610, 0.076, 0.095,  0.000, 2.0],
  [1.650, 0.079, 0.098, -0.004, 2.0],
  [1.690, 0.074, 0.092, -0.008, 2.0],
  [1.720, 0.058, 0.075, -0.010, 2.0],
  [1.738, 0.030, 0.042, -0.010, 2.0],
  [1.745, 0.002, 0.002, -0.010, 2.0],
];

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(e0, e1, v) {
  const t = clamp((v - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

function sampleHeadAt(y) {
  if (y <= AVATAR_HEAD[0][0]) {
    const [, w, d, cz] = AVATAR_HEAD[0];
    return { w, d, cz };
  }
  for (let i = 0; i < AVATAR_HEAD.length - 1; i++) {
    const a = AVATAR_HEAD[i];
    const b = AVATAR_HEAD[i + 1];
    if (y >= a[0] && y <= b[0]) {
      const f = (y - a[0]) / Math.max(1e-6, b[0] - a[0]);
      return {
        w: lerp(a[1], b[1], f),
        d: lerp(a[2], b[2], f),
        cz: lerp(a[3], b[3], f),
      };
    }
  }
  const [, w, d, cz] = AVATAR_HEAD[AVATAR_HEAD.length - 1];
  return { w, d, cz };
}

class HairMeshBuilder {
  constructor() {
    this.pos = [];
    this.uv = [];
    this.idx = [];
  }

  addGrid(rows, closed = false, flipWinding = false) {
    const nr = rows.length;
    if (nr < 2) return;
    const nc = rows[0].length;
    const base = this.pos.length / 3;
    for (let r = 0; r < nr; r++) {
      for (let c = 0; c < nc; c++) {
        const pt = rows[r][c];
        this.pos.push(pt.x, pt.y, pt.z);
        this.uv.push(pt.u, pt.v);
      }
    }
    const span = closed ? nc : nc - 1;
    for (let r = 0; r < nr - 1; r++) {
      for (let c = 0; c < span; c++) {
        const c2 = (c + 1) % nc;
        const a = base + r * nc + c;
        const b = base + r * nc + c2;
        const d = base + (r + 1) * nc + c;
        const e = base + (r + 1) * nc + c2;
        if (flipWinding) {
          this.idx.push(a, e, b, a, d, e);
        } else {
          this.idx.push(a, b, e, a, e, d);
        }
      }
    }
  }

  build() {
    const positions = new Float32Array(this.pos);
    const uvs = new Float32Array(this.uv);
    const indices = new Uint32Array(this.idx);
    const vertCount = positions.length / 3;
    const normals = new Float32Array(positions.length);

    for (let i = 0; i < indices.length; i += 3) {
      const ia = indices[i] * 3;
      const ib = indices[i + 1] * 3;
      const ic = indices[i + 2] * 3;
      const abx = positions[ib] - positions[ia];
      const aby = positions[ib + 1] - positions[ia + 1];
      const abz = positions[ib + 2] - positions[ia + 2];
      const acx = positions[ic] - positions[ia];
      const acy = positions[ic + 1] - positions[ia + 1];
      const acz = positions[ic + 2] - positions[ia + 2];
      const nx = aby * acz - abz * acy;
      const ny = abz * acx - abx * acz;
      const nz = abx * acy - aby * acx;
      normals[ia] += nx; normals[ia + 1] += ny; normals[ia + 2] += nz;
      normals[ib] += nx; normals[ib + 1] += ny; normals[ib + 2] += nz;
      normals[ic] += nx; normals[ic + 1] += ny; normals[ic + 2] += nz;
    }
    for (let i = 0; i < vertCount; i++) {
      const p = i * 3;
      const len = Math.hypot(normals[p], normals[p + 1], normals[p + 2]) || 1;
      normals[p] /= len;
      normals[p + 1] /= len;
      normals[p + 2] /= len;
    }
    return { positions, normals, uvs, indices };
  }
}

/**
 * Generates sculpted Female Hair:
 * - Soft middle-parted crown dome with brushed strand waves
 * - Face-framing side curtain sweeping cleanly down past cheekbones to a layered collarbone-skimming bob (y >= 1.484, clear of collars/hoods)
 * - Solid double-sided shell with stitched hairline rim and bob cuff return
 */
function buildFemaleHair(b) {
  const cols = 64;
  const rows = 28;
  const outerRows = [];
  const innerRows = [];
  const crownBase = sampleHeadAt(1.675);

  for (let r = 0; r <= rows; r++) {
    const f = r / rows; // 0 = bottom bob hem -> 1 = crown apex
    const outerRow = [];
    const innerRow = [];

    const domeFrac = clamp((f - 0.66) / 0.34, 0, 1);
    const domeSin = Math.sin(0.5 * Math.PI * domeFrac);
    const domeCos = Math.cos(0.5 * Math.PI * domeFrac);

    for (let j = 0; j <= cols; j++) {
      const uFrac = j / cols;
      const yBaseHead = f < 0.66 ? lerp(1.488, 1.694, f / 0.66) : 1.694 + 0.066 * domeSin;
      const faceClear = 1 - smoothstep(0.40, 0.70, f);
      const thetaStart = lerp(0.30 * Math.PI, 0.42 * Math.PI, smoothstep(1.50, 1.62, yBaseHead)) * faceClear;
      const t = lerp(thetaStart, 2 * Math.PI - thetaStart, uFrac);

      const sinT = Math.sin(t);
      const cosT = Math.cos(t);

      const hemCurve = (1 - smoothstep(0.0, 0.25, f)) * (cosT > 0 ? 0.014 * Math.pow(cosT, 1.2) : -0.008 * Math.pow(-cosT, 1.2));
      const partDip = smoothstep(0.68, 0.96, f) * (1 - domeFrac * 0.5) * 0.004 * Math.exp(-Math.pow(Math.abs(sinT) / 0.14, 2)) * (cosT > -0.15 ? 1 : 0.3);
      const y = yBaseHead + hemCurve - partDip;

      // Blend from lower head contour smoothly into clean spherical-ellipsoid crown dome (no double-taper!)
      const hSkirt = sampleHeadAt(clamp(y, 1.605, 1.675));
      const tipTuck = (1 - smoothstep(0.0, 0.16, f)) * 0.007;
      const skirtEase = lerp(0.012, 0.020, smoothstep(0.0, 0.45, f)) - tipTuck;
      const sideFullness = 0.006 * Math.pow(Math.abs(sinT), 1.4) * (1 - domeFrac * 0.6);
      const backFullness = 0.008 * Math.max(0, -cosT) * smoothstep(0.08, 0.55, f);
      const wave =
        (0.0018 * Math.cos(14 * t + 1.4 * Math.sin(y * 14)) +
         0.0010 * Math.cos(24 * t)) *
        smoothstep(0.02, 0.35, f) *
        (1 - domeFrac);

      const baseW = f < 0.66 ? lerp(hSkirt.w * 0.96, crownBase.w, smoothstep(0.0, 0.66, f)) : crownBase.w;
      const baseD = f < 0.66 ? lerp(hSkirt.d * 0.93, crownBase.d, smoothstep(0.0, 0.66, f)) : crownBase.d;
      const domeScale = f < 0.66 ? 1.0 : Math.max(0.001, domeCos);
      const easeCap = f < 0.66 ? skirtEase : lerp(0.020, 0.015, domeFrac);

      const wOut = (baseW + easeCap + sideFullness + wave) * domeScale;
      const dOut = (baseD + easeCap + backFullness + wave) * domeScale;
      const czOut = lerp(-0.002, -0.009, smoothstep(0.35, 1.0, f));

      const thick = lerp(0.006, 0.009, smoothstep(0.1, 0.7, f)) * domeScale;
      const wIn = Math.max(0.0005, wOut - thick);
      const dIn = Math.max(0.0005, dOut - thick);

      outerRow.push({ x: wOut * sinT, y, z: czOut + dOut * cosT, u: uFrac * 3.0, v: f * 2.5 });
      innerRow.push({
        x: wIn * sinT,
        y: Math.min(1.752, y - (domeFrac > 0.5 ? 0.005 * domeFrac : 0)),
        z: czOut + dIn * cosT,
        u: uFrac * 3.0,
        v: f * 2.5,
      });
    }
    outerRows.push(outerRow);
    innerRows.push(innerRow);
  }

  b.addGrid(outerRows, false, false);
  b.addGrid(innerRows, false, true);
  b.addGrid([innerRows[0], outerRows[0]], false, false);
  const edgeL = outerRows.map((oR, r) => [oR[0], innerRows[r][0]]);
  const edgeR = outerRows.map((oR, r) => [innerRows[r][cols], oR[cols]]);
  b.addGrid(edgeL, false, false);
  b.addGrid(edgeR, false, false);
}

/**
 * Generates sculpted Male Hair:
 * - Clean masculine forehead hairline & neat tapered sideburns in front of ears
 * - Smoothly rounded textured short crop / front brush lift + clean cropped nape fade
 */
function buildMaleHair(b) {
  const cols = 64;
  const rows = 22;
  const outerRows = [];
  const innerRows = [];
  const crownBase = sampleHeadAt(1.678);

  function maleBotY(t) {
    const sinA = Math.abs(Math.sin(t));
    const cosT = Math.cos(t);
    const frontY = 1.666 + smoothstep(0.35, 0.80, sinA) * 0.006;
    const sideburn = Math.exp(-Math.pow((cosT - 0.28) / 0.14, 2));
    const earArch = Math.exp(-Math.pow((cosT + 0.05) / 0.20, 2));
    const templeY = 1.634 - 0.020 * sideburn + 0.018 * earArch;
    const backT = clamp((-cosT - 0.24) / 0.76, 0, 1);
    const napeY = lerp(1.628, 1.564, smoothstep(0, 1, backT));
    const toFront = smoothstep(0.26, 0.46, cosT);
    const toBack = smoothstep(-0.22, -0.38, cosT);
    return lerp(lerp(templeY, frontY, toFront), napeY, toBack);
  }

  for (let r = 0; r <= rows; r++) {
    const f = r / rows; // 0 = 360 hairline -> 1 = rounded crown apex
    const domeFrac = clamp((f - 0.50) / 0.50, 0, 1);
    const domeSin = Math.sin(0.5 * Math.PI * domeFrac);
    const domeCos = Math.cos(0.5 * Math.PI * domeFrac);

    const outerRow = [];
    const innerRow = [];

    for (let j = 0; j < cols; j++) {
      const uFrac = j / cols;
      const t = 2 * Math.PI * uFrac;
      const sinT = Math.sin(t);
      const cosT = Math.cos(t);

      const yb = maleBotY(t);
      const y = f < 0.50 ? lerp(yb, 1.694, f / 0.50) : 1.694 + 0.068 * domeSin;
      const skull = sampleHeadAt(clamp(y, 1.545, 1.685));

      const fadeThick = lerp(0.007, 0.014, smoothstep(0.0, 0.55, f));
      const frontQuiff = 0.014 * Math.max(0, cosT + 0.10 * sinT) * smoothstep(0.15, 0.70, f) * (1 - Math.pow(domeFrac, 1.5));
      const brushRidge =
        (0.0015 * Math.cos(20 * (t - 0.22)) + 0.0008 * Math.cos(34 * t)) *
        smoothstep(0.08, 0.45, f) *
        (1 - domeFrac);

      const baseW = f < 0.50 ? skull.w : crownBase.w;
      const baseD = f < 0.50 ? skull.d : crownBase.d;
      const domeScale = f < 0.50 ? 1.0 : Math.max(0.001, domeCos);

      const wOut = (baseW + 0.003 + fadeThick + brushRidge) * domeScale;
      const dOut = (baseD + 0.002 + fadeThick + frontQuiff + brushRidge) * domeScale;
      const czOut = lerp(skull.cz, -0.009, smoothstep(0.35, 1.0, f));

      const wIn = Math.max(0.0005, (baseW - 0.001) * domeScale);
      const dIn = Math.max(0.0005, (baseD - 0.001) * domeScale);

      outerRow.push({
        x: wOut * sinT,
        y: y + 0.006 * Math.max(0, cosT) * smoothstep(0.25, 0.78, f) * (1 - domeFrac),
        z: czOut + dOut * cosT,
        u: uFrac * 3.5,
        v: f * 2.0,
      });
      innerRow.push({
        x: wIn * sinT,
        y: Math.min(y - 0.001, 1.742),
        z: lerp(skull.cz, -0.010, smoothstep(0.35, 1.0, f)) + dIn * cosT,
        u: uFrac * 3.5,
        v: f * 2.0,
      });
    }
    outerRows.push(outerRow);
    innerRows.push(innerRow);
  }

  b.addGrid(outerRows, true, false);
  b.addGrid(innerRows, true, true);
  b.addGrid([innerRows[0], outerRows[0]], true, false);
}

/**
 * Generates raw typed arrays for a sculpted mannequin hair style ("female" | "male").
 */
export function generateMannequinHairData(styleId) {
  const b = new HairMeshBuilder();
  if (styleId === "female") {
    buildFemaleHair(b);
  } else if (styleId === "male") {
    buildMaleHair(b);
  } else {
    throw new Error(`Unsupported mannequin hair style: ${styleId}`);
  }
  return b.build();
}

/**
 * Generates a subtle silky vertical hair-strand DataTexture normal map for realistic studio highlights.
 */
function createHairStrandNormalTexture(THREE, size = 128) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const p = (y * size + x) * 4;
      const strand =
        Math.sin((2 * Math.PI * x) / 4.0) * 0.55 +
        Math.sin((2 * Math.PI * (x * 2 + y * 0.15)) / 5.0) * 0.30 +
        Math.sin((2 * Math.PI * x) / 9.0) * 0.20;
      const gx = strand * 0.22;
      const gy = Math.cos((2 * Math.PI * y) / 16.0) * 0.03;
      data[p] = clamp(Math.round((0.5 + gx) * 255), 0, 255);
      data[p + 1] = clamp(Math.round((0.5 + gy) * 255), 0, 255);
      data[p + 2] = 248;
      data[p + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 2);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Builds a Three.js Group containing sculpted hair meshes tagged `userData.isMannequinHair = true`.
 */
export function createMannequinHairGroup(THREE, spec) {
  const data = generateMannequinHairData(spec.id);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(data.positions, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(data.normals, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(data.uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(data.indices, 1));
  geo.computeBoundingSphere();

  const strandNormal = createHairStrandNormalTexture(THREE);
  const mat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(spec.color || "#3d281c"),
    roughness: spec.id === "female" ? 0.42 : 0.48,
    metalness: 0.04,
    sheen: spec.id === "female" ? 0.48 : 0.25,
    sheenColor: new THREE.Color(spec.sheenColor || "#5c3f2e"),
    sheenRoughness: 0.55,
    clearcoat: spec.id === "female" ? 0.14 : 0.06,
    clearcoatRoughness: 0.5,
    normalMap: strandNormal,
    normalScale: new THREE.Vector2(0.32, 0.32),
    side: THREE.DoubleSide,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = `mannequin_hair_${spec.id}`;
  mesh.userData.isMannequinHair = true;
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  const group = new THREE.Group();
  group.name = `hair_${spec.id}_group`;
  group.userData.isMannequinHair = true;
  group.add(mesh);
  return group;
}
