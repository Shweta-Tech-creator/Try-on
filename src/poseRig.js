/**
 * Non-destructive analytical 3D pose articulation engine for avatar_S.glb, avatar_L.glb,
 * parametric garment templates, and legacy GLB garments.
 *
 * All joint math runs in universal Figure Space (Three.js Y-up, front +Z, left +X, right -X)
 * and restores cached base vertex buffers cleanly when switching back to neutral poses.
 */

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

// Rotate point p around pivot c by Euler angles (rx, ry, rz) applied Z -> X -> Y
function rotateAround(px, py, pz, cx, cy, cz, rx, ry, rz) {
  let x = px - cx;
  let y = py - cy;
  let z = pz - cz;

  if (rz !== 0) {
    const c = Math.cos(rz), s = Math.sin(rz);
    const nx = x * c - y * s;
    const ny = x * s + y * c;
    x = nx; y = ny;
  }
  if (rx !== 0) {
    const c = Math.cos(rx), s = Math.sin(rx);
    const ny = y * c - z * s;
    const nz = y * s + z * c;
    y = ny; z = nz;
  }
  if (ry !== 0) {
    const c = Math.cos(ry), s = Math.sin(ry);
    const nx = x * c + z * s;
    const nz = -x * s + z * c;
    x = nx; z = nz;
  }

  return [x + cx, y + cy, z + cz];
}

function transformArmPoint(px, py, pz, side, armSpec, girth) {
  const sx = side * 0.162 * girth;
  const sy = 1.345;
  const sz = -0.012;

  // Shoulder abduction (outward in XY) and forward/back swing (around X)
  // For left (+X), abducting outward rotates -Z (or negative around Z? Wait: +X moving UP is +Z rotation!)
  // Right-hand rule around +Z: (x=+1, y=0) rotated by +theta -> (cos, sin) = upward/outward!
  // Rotated by -theta -> downward/inward. Wait: arm hangs straight DOWN (0, -1).
  // Rotating (0, -1) by +theta around +Z gives (+sin(theta), -cos(theta)) -> OUTWARD for +X side!
  const rzShoulder = side * armSpec.shoulderAbduct;
  const rxShoulder = -armSpec.shoulderSwing; // +swing moves hanging arm forward (+Z)

  // First move elbow pivot by shoulder rotation so elbow flex happens at the posed elbow
  const ex0 = side * 0.224 * girth;
  const ey0 = 1.055;
  const ez0 = -0.018;
  const [ex, ey, ez] = rotateAround(ex0, ey0, ez0, sx, sy, sz, rxShoulder, 0, rzShoulder);

  let [qx, qy, qz] = rotateAround(px, py, pz, sx, sy, sz, rxShoulder, 0, rzShoulder);

  // Forearm bend below anatomical elbow (smooth 20cm blend across elbow zone y0 in [1.15 .. 0.95])
  const elbowWeight = smoothstep(1.15, 0.95, py);
  if (elbowWeight > 0 && (armSpec.elbowBend !== 0 || armSpec.elbowIn !== 0)) {
    // Bend forearm forward (-rx) and inward toward hip (-side * rz)
    const rxElbow = -armSpec.elbowBend * elbowWeight;
    const rzElbow = -side * armSpec.elbowIn * elbowWeight;
    [qx, qy, qz] = rotateAround(qx, qy, qz, ex, ey, ez, rxElbow, 0, rzElbow);
  }
  return [qx, qy, qz];
}

function transformLegPoint(px, py, pz, side, legSpec, girth) {
  const hx = side * 0.095 * girth;
  const hy = 0.900;
  const hz = -0.012;

  const rxHip = -legSpec.hipFlex; // +hipFlex swings hanging leg forward (+Z)
  const rzHip = side * legSpec.hipAbduct;

  const kx0 = side * 0.128 * girth;
  const ky0 = 0.360;
  const kz0 = -0.020;
  const [kx, ky, kz] = rotateAround(kx0, ky0, kz0, hx, hy, hz, rxHip, 0, rzHip);

  let [qx, qy, qz] = rotateAround(px, py, pz, hx, hy, hz, rxHip, 0, rzHip);

  // Knee bends backward (+rx) below knee height
  const kneeWeight = smoothstep(0.42, 0.30, py);
  if (kneeWeight > 0 && legSpec.kneeBend !== 0) {
    const rxKnee = legSpec.kneeBend * kneeWeight;
    [qx, qy, qz] = rotateAround(qx, qy, qz, kx, ky, kz, rxKnee, 0, 0);
  }
  return [qx, qy, qz];
}

/**
 * Computes deformed Figure-Space coordinates for a single vertex given its Figure-Space
 * position, role/category, and pose articulation spec.
 */
export function deformFigurePoint(fx, fy, fz, articulation, context = {}) {
  if (!articulation || articulation.mode === "neutral") {
    return [fx, fy, fz];
  }

  const girth = context.girthFactor ?? 1.0;
  const partName = context.partName || "";
  const category = context.category || "";
  const isLegacyGlb = context.isLegacyGlb ?? false;

  let x = fx;
  let y = fy;
  let z = fz;

  // 1. Subtle torso twist / contrapposto shift above pelvis
  const waistFactor = smoothstep(0.84, 1.25, fy);
  if (articulation.torsoYaw && waistFactor > 0) {
    [x, y, z] = rotateAround(x, y, z, 0, 1.0, 0, 0, articulation.torsoYaw * waistFactor, 0);
  }
  if (articulation.pelvisShiftX) {
    const hipCurve = Math.sin(clamp((fy - 0.15) / 1.25, 0, 1) * Math.PI);
    x += articulation.pelvisShiftX * hipCurve * 0.65;
  }

  // 2. Skirt / Dress stride drape (smoothly accommodates striding thighs/knees below tucked waist band)
  if (category === "skirt" || category === "dress") {
    const startY = category === "skirt" ? 0.85 : 0.96;
    const hemDrop = smoothstep(startY, 0.50, fy);
    if (hemDrop > 0) {
      const lFlex = articulation.leftLeg.hipFlex || 0;
      const rFlex = articulation.rightLeg.hipFlex || 0;
      const maxStride = Math.max(Math.abs(lFlex), Math.abs(rFlex));
      if (maxStride > 0.01) {
        const zFwd = smoothstep(-0.02, 0.18, fz);
        const zBack = smoothstep(-0.02, 0.18, -fz);
        const xLeft = smoothstep(-0.08, 0.16, fx);
        const xRight = smoothstep(-0.08, 0.16, -fx);
        const fwdPush = Math.max(0, lFlex) * xLeft + Math.max(0, rFlex) * xRight;
        const backPush = Math.max(0, -lFlex) * xLeft + Math.max(0, -rFlex) * xRight;
        z += hemDrop * (zFwd * fwdPush * 0.18 - zBack * backPush * 0.16);
      }
    }
    if (category === "skirt") return [x, y, z];
  }

  // 3. Arm articulation (for avatar arms/hands/torso_upper socket and upper-body garments with sleeves)
  const isAvatarArmPart = partName === "arms" || partName === "hands" || partName === "torso_upper";
  const sleeveStyle = context.sleeveStyle || "";
  const isSleevelessTop = !isAvatarArmPart && sleeveStyle === "sleeveless";
  const canMoveArms =
    isAvatarArmPart ||
    (!isSleevelessTop && ["tshirt", "shirt", "hoodie", "jacket", "dress", "other"].includes(category));

  if (canMoveArms && fy < 1.43 && fy > 0.60) {
    const side = x >= 0 ? 1 : -1;
    const absX = Math.abs(x);
    const armSpec = side > 0 ? articulation.leftArm : articulation.rightArm;
    const hasArmRot =
      armSpec &&
      (armSpec.shoulderAbduct || armSpec.shoulderSwing || armSpec.elbowBend || armSpec.elbowIn);

    if (hasArmRot) {
      let wArm = 0;
      if (partName === "hands") {
        wArm = 1.0;
      } else if (isAvatarArmPart) {
        const armW = context.armWeight ?? -1;
        if (armW >= 0) {
          // Use A-pose segment arm blend exported by avatar converter so inner biceps & under-sleeve folds
          // articulate cleanly without standing-silhouette overlap or torn armpit skin webs.
          wArm = armW * smoothstep(1.445, 1.360, fy);
        } else {
          // Unified C1 spatial field fallback when no per-vertex _arm_w attribute is provided.
          const pitBlend = smoothstep(1.09, 1.25, fy);
          const waistPad = smoothstep(1.07, 1.00, fy);
          const xLo = (0.148 + (0.120 - 0.148) * pitBlend + 0.022 * waistPad) * girth;
          const xHi = (0.168 + (0.176 - 0.168) * pitBlend + 0.008 * waistPad) * girth;
          wArm = smoothstep(xLo, xHi, Math.abs(fx)) * smoothstep(1.445, 1.360, fy);
        }
      } else {
        // Guard: short/cap-sleeve tops have NO sleeves below y=1.18 (never grab waist/hip hem!)
        // Long & 3/4 sleeves articulate cleanly down the arms.
        const isShortSleeve = sleeveStyle
          ? ["cap", "short"].includes(sleeveStyle)
          : ["tshirt", "dress", "other"].includes(category);
        const regionId = context.regionId ?? -1;
        if ((isShortSleeve && fy < 1.17) || (regionId === 0 && fy < 1.22)) {
          wArm = 0;
        } else if (regionId === 1) {
          // Track avatar arms 1:1 along sleeve and inner armpit so poses never shear sleeves past upper-arm skin;
          // for short sleeves ending near the chest wall (y ~ 1.21), feather medial cuff vertices near |x|<0.17
          const armCore = smoothstep(0.115 * girth, 0.168 * girth, absX);
          wArm = armCore * smoothstep(1.445, 1.360, fy);
          const cuffReach = isShortSleeve ? smoothstep(0.132 * girth, 0.174 * girth, absX) : 1.0;
          wArm = Math.max(wArm, smoothstep(1.30, 1.24, fy) * cuffReach);
          if (fy < 1.24) wArm = cuffReach;
        } else {
          const minSleeveX = (fy < 1.20 ? 0.175 + 0.060 * smoothstep(1.14, 0.90, fy) : 0.115) * girth;
          const radialOut = smoothstep(minSleeveX, minSleeveX + 0.050 * girth, absX);
          const dropShoulder = smoothstep(1.445, 1.360, fy);
          const shortCapMask = isShortSleeve ? smoothstep(1.16, 1.21, fy) : 1.0;
          wArm = radialOut * dropShoulder * shortCapMask;
          if (isLegacyGlb) {
            wArm *= smoothstep(1.34, 1.22, fy);
          }
        }
      }

      if (wArm > 0.001) {
        // Pose-driven garment tension: inner-elbow compression ripples when bent on long sleeves
        if (!isAvatarArmPart && category !== "avatar" && category !== "tshirt" && category !== "dress" && category !== "other") {
          const bendAmt = Math.max(0, armSpec.elbowBend || 0);
          if (bendAmt > 0.12 && y >= 1.03 && y <= 1.22) {
            const bendEnv = Math.exp(-Math.pow((y - 1.115) / 0.055, 2));
            const fold = 0.0022 * Math.min(1.0, bendAmt) * bendEnv * (0.5 + 0.5 * Math.cos(y * 92.0 + side * x * 18.0));
            z += fold;
            x += fold * 0.55 * side;
          }
        }
        const [ax, ay, az] = transformArmPoint(x, y, z, side, armSpec, girth);
        x = x + (ax - x) * wArm;
        y = y + (ay - y) * wArm;
        z = z + (az - z) * wArm;
      }
    }
  }

  // 4. Leg & foot articulation (include `hips` so mannequin shorts cuffs move seamlessly with striding thighs)
  const canMoveLegs =
    partName === "legs" ||
    partName === "feet" ||
    partName === "hips" ||
    ["pants", "jeans", "shorts"].includes(category);

  if (canMoveLegs && fy < 0.94) {
    const side = x >= 0 ? 1 : -1;
    const legSpec = side > 0 ? articulation.leftLeg : articulation.rightLeg;
    const hasLegRot = legSpec && (legSpec.hipFlex || legSpec.hipAbduct || legSpec.kneeBend);

    if (hasLegRot) {
      let wLeg = 0;
      if (partName === "feet") {
        wLeg = 1.0;
      } else {
        const yWeight = smoothstep(0.91, 0.75, fy);
        // Keep central x=0 crotch/fork seam smooth without any sudden vertical jump across thighs
        const seamPad = isLegacyGlb ? 0.095 * girth : 0.042 * girth;
        const xWeight = smoothstep(0.0, seamPad, Math.abs(x));
        const ankleRigid = !isLegacyGlb ? smoothstep(0.22, 0.11, fy) : 0;
        wLeg = yWeight * Math.max(ankleRigid, xWeight);
      }

      if (wLeg > 0.001) {
        // Subtle stride knee compression folds on fitted trousers & jeans during walking poses
        if (!isLegacyGlb && category !== "avatar" && !["legs", "feet", "hips"].includes(partName)) {
          const kBend = Math.max(0, legSpec.kneeBend || 0);
          if (kBend > 0.08 && y >= 0.34 && y <= 0.54) {
            const kEnv = Math.exp(-Math.pow((y - 0.43) / 0.055, 2));
            const kFold = 0.0020 * Math.min(1.0, kBend) * kEnv * (0.5 + 0.5 * Math.sin(y * 86.0 + side * 0.7));
            z -= kFold * 0.45;
            x += side * kFold * 0.65;
          }
        }
        const [lx, ly, lz] = transformLegPoint(x, y, z, side, legSpec, girth);
        x = x + (lx - x) * wLeg;
        y = y + (ly - y) * wLeg;
        z = z + (lz - z) * wLeg;
      }
    }
  }

  return [x, y, z];
}

const baseVertexCache = new WeakMap();

/**
 * Restores base (optionally tucked) geometry positions and applies pose articulation
 * non-destructively across a Three.js Object3D tree.
 */
export function applyPoseToObjectTree(root, articulation, options = {}) {
  const {
    girthFactor = 1.0,
    category = "",
    isLegacyGlb = false,
    tuck = null,
    tuckOn = false,
  } = options;

  root.updateMatrixWorld(true);
  const sx = root.scale.x || 1;
  const sy = root.scale.y || 1;
  const sz = root.scale.z || 1;
  const tx = root.position.x || 0;
  const ty = root.position.y || 0;
  const tz = root.position.z || 0;

  root.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry?.attributes?.position) return;
    const geo = obj.geometry;
    const pos = geo.attributes.position;

    if (!baseVertexCache.has(geo)) {
      baseVertexCache.set(geo, new Float32Array(pos.array));
    }
    const base = baseVertexCache.get(geo);
    const regions = geo.userData?.regions || null;
    const armWeights = geo.attributes._arm_w?.array || geo.attributes._ARM_W?.array || null;
    const sleeveStyle = geo.userData?.profile?.sleeveStyle || options.sleeveStyle || "";
    const out = pos.array;
    const rawName = obj.name || "";
    const partName = /^(arms|feet|hands|head|hips|legs|torso_upper)(_\d+)?$/.test(rawName)
      ? rawName.replace(/_\d+$/, "")
      : (obj.parent?.name && /^(arms|feet|hands|head|hips|legs|torso_upper)$/.test(obj.parent.name)
          ? obj.parent.name
          : rawName);

    for (let i = 0; i < base.length; i += 3) {
      let lx = base[i];
      let ly = base[i + 1];
      let lz = base[i + 2];

      // Apply existing fit.json tuck_under_top before pose articulation
      if (tuck && tuckOn) {
        let u = clamp((ly - tuck.z0) / (tuck.z1 - tuck.z0), 0, 1);
        u = u * u * (3 - 2 * u);
        const k = 1 + (tuck.scale - 1) * u;
        lx *= k;
        lz *= k;
      }

      if (!articulation || articulation.mode === "neutral") {
        out[i] = lx;
        out[i + 1] = ly;
        out[i + 2] = lz;
        continue;
      }

      // Local -> Figure Space
      const fx = lx * sx + tx;
      const fy = ly * sy + ty;
      const fz = lz * sz + tz;

      const [dfx, dfy, dfz] = deformFigurePoint(fx, fy, fz, articulation, {
        girthFactor,
        partName,
        category,
        isLegacyGlb,
        sleeveStyle,
        regionId: regions ? regions[i / 3] : -1,
        armWeight: armWeights ? armWeights[i / 3] : -1,
      });

      // Figure Space -> Local
      out[i] = (dfx - tx) / sx;
      out[i + 1] = (dfy - ty) / sy;
      out[i + 2] = (dfz - tz) / sz;
    }

    pos.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
  });
}
