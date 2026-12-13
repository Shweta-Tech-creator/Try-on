import test from "node:test";
import assert from "node:assert/strict";
import { generateTemplateGeometryData, sampleTorsoAt } from "../src/garmentTemplates.js";
import { GARMENT_TEMPLATES, MANNEQUIN_HAIRS, POSES } from "../src/catalog.js";
import { generateMannequinHairData } from "../src/mannequinHair.js";
import { deformFigurePoint } from "../src/poseRig.js";

const TEMPLATE_KINDS = [
  "tshirt",
  "shirt",
  "hoodie",
  "jacket",
  "dress",
  "pants",
  "flared_pants",
  "jeans",
  "skirt",
  "shorts",
  "other",
];

test("All 11 parametric garment templates produce valid geometry, normals, and split-panel UVs", () => {
  for (const kind of TEMPLATE_KINDS) {
    const g = generateTemplateGeometryData(kind);
    const vertCount = g.positions.length / 3;
    assert.ok(vertCount > 100, `${kind} too few verts: ${vertCount}`);
    assert.equal(g.normals.length, g.positions.length);
    assert.equal(g.uvPhoto.length, vertCount * 2);
    assert.equal(g.uvFabric.length, vertCount * 2);
    assert.ok(g.indices.length >= 3 && g.indices.length % 3 === 0);

    // Zero NaNs & valid indices
    for (let i = 0; i < g.positions.length; i++) {
      assert.ok(Number.isFinite(g.positions[i]), `${kind} non-finite pos at ${i}`);
      assert.ok(Number.isFinite(g.normals[i]), `${kind} non-finite normal at ${i}`);
    }
    for (let i = 0; i < g.indices.length; i++) {
      assert.ok(g.indices[i] < vertCount, `${kind} out-of-range index ${g.indices[i]}`);
    }

    // Photo UVs stay strictly inside [0, 1] and NO triangle crosses the 0.5 front/back UV split!
    for (let i = 0; i < g.uvPhoto.length; i++) {
      assert.ok(g.uvPhoto[i] >= 0 && g.uvPhoto[i] <= 1, `${kind} uvPhoto out of [0,1]: ${g.uvPhoto[i]}`);
    }
    for (let i = 0; i < g.indices.length; i += 3) {
      const u0 = g.uvPhoto[g.indices[i] * 2];
      const u1 = g.uvPhoto[g.indices[i + 1] * 2];
      const u2 = g.uvPhoto[g.indices[i + 2] * 2];
      const allFront = u0 <= 0.5 && u1 <= 0.5 && u2 <= 0.5;
      const allBack = u0 >= 0.5 && u1 >= 0.5 && u2 >= 0.5;
      assert.ok(allFront || allBack, `${kind} triangle crosses front/back UV seam: ${u0}, ${u1}, ${u2}`);
    }

    // Verify outward-facing normal sanity on torso front center (+Z)
    let frontOutwardCount = 0;
    for (let i = 0; i < vertCount; i++) {
      const x = g.positions[i * 3];
      const y = g.positions[i * 3 + 1];
      const z = g.positions[i * 3 + 2];
      const nz = g.normals[i * 3 + 2];
      if (Math.abs(x) < 0.04 && y > 0.9 && y < 1.35 && z > 0.05 && nz > 0.5) {
        frontOutwardCount++;
      }
    }
    assert.ok(frontOutwardCount > 0 || kind === "skirt" || kind === "shorts", `${kind} missing outward front normals`);
  }
});

test("T-shirt torso clears visible mannequin waist/hips without clipping", () => {
  const tshirt = generateTemplateGeometryData("tshirt");
  const avatarWaist = sampleTorsoAt(0.95);
  let maxRadiusAtWaist = 0;
  for (let i = 0; i < tshirt.positions.length / 3; i++) {
    const x = tshirt.positions[i * 3];
    const y = tshirt.positions[i * 3 + 1];
    if (Math.abs(y - 0.95) < 0.03) {
      maxRadiusAtWaist = Math.max(maxRadiusAtWaist, Math.abs(x));
    }
  }
  assert.ok(maxRadiusAtWaist > avatarWaist.w + 0.008, `T-shirt width ${maxRadiusAtWaist} too tight over avatar ${avatarWaist.w}`);
});

test("T-shirt and Dress shoulder caps clear avatar.arms upper shoulder dome (y=1.429 at |x|=0.15)", () => {
  for (const kind of ["tshirt", "dress"]) {
    const g = generateTemplateGeometryData(kind);
    let maxShoulderY15 = 0;
    let maxOuterShoulderX = 0;
    for (let i = 0; i < g.positions.length / 3; i++) {
      const x = Math.abs(g.positions[i * 3]);
      const y = g.positions[i * 3 + 1];
      if (x >= 0.12 && x <= 0.18 && y > maxShoulderY15) {
        maxShoulderY15 = y;
      }
      if (y >= 1.375 && y <= 1.42 && x > maxOuterShoulderX) {
        maxOuterShoulderX = x;
      }
    }
    assert.ok(maxShoulderY15 > 1.430, `${kind} shoulder dome maxY=${maxShoulderY15.toFixed(4)} below avatar arm cap 1.429`);
    assert.ok(maxOuterShoulderX > 0.215, `${kind} outer shoulder X=${maxOuterShoulderX.toFixed(4)} clips ARM[0] edge 0.209`);

    // Verify relaxed shoulder cap envelops avatar.arms shoulder dome cleanly around y=1.40..1.42
    let maxCap408X = 0;
    let maxCap420X = 0;
    for (let i = 0; i < g.positions.length / 3; i++) {
      const x = Math.abs(g.positions[i * 3]);
      const y = g.positions[i * 3 + 1];
      if (y >= 1.404 && y <= 1.414) maxCap408X = Math.max(maxCap408X, x);
      if (y >= 1.416 && y <= 1.425) maxCap420X = Math.max(maxCap420X, x);
    }
    assert.ok(maxCap408X > 0.206, `${kind} shoulder cap at y=1.408 (${maxCap408X.toFixed(4)}) clips arm dome (0.199)`);
    assert.ok(maxCap420X > 0.180, `${kind} shoulder cap at y=1.420 (${maxCap420X.toFixed(4)}) too narrow for upper shoulder`);
  }
});

test("Smart Fit UVs isolate sleeves and collar cleanly into fabric half [0.50..1.0] while projecting torso front", () => {
  const shirt = generateTemplateGeometryData("shirt");
  let torsoFrontCount = 0;
  let sleeveCount = 0;
  let collarCount = 0;
  for (let i = 0; i < shirt.regions.length; i++) {
    const u = shirt.uvSmart[i * 2];
    if (shirt.regions[i] === 1) {
      sleeveCount++;
      assert.ok(u >= 0.50 && u <= 1.0, `sleeve uvSmart u=${u} leaked into photo border`);
    } else if (shirt.regions[i] === 2) {
      collarCount++;
      assert.ok(u >= 0.50 && u <= 1.0, `collar uvSmart u=${u} leaked into photo border`);
    } else if (u < 0.50) {
      torsoFrontCount++;
    }
  }
  assert.ok(torsoFrontCount > 100 && sleeveCount > 100 && collarCount > 40);
});

test("Tucked skirt sits strictly inside Tailored Button Shirt lower hem with proper spread collar in all poses", () => {
  const shirt = generateTemplateGeometryData("shirt");
  const skirt = generateTemplateGeometryData("skirt");
  const tuck = GARMENT_TEMPLATES.tpl_skirt.tuck;

  let shirtHemMaxX = 0;
  let shirtHemMaxZ = 0;
  let shirtCollarLeafMaxZ = -Infinity;
  let shirtCollarTipMinX = Infinity;
  let shirtChestMaxZ = -Infinity;
  for (let i = 0; i < shirt.positions.length / 3; i++) {
    const x = Math.abs(shirt.positions[i * 3]);
    const y = shirt.positions[i * 3 + 1];
    const z = shirt.positions[i * 3 + 2];
    const reg = shirt.regions[i];
    if (reg === 0 && y >= 0.84 && y <= 0.90) {
      shirtHemMaxX = Math.max(shirtHemMaxX, x);
      if (x < 0.05) shirtHemMaxZ = Math.max(shirtHemMaxZ, z);
    }
    if (reg === 2 && y >= 1.38 && y <= 1.43 && x >= 0.030 && x <= 0.068 && z > 0) {
      shirtCollarLeafMaxZ = Math.max(shirtCollarLeafMaxZ, z);
      if (y < 1.405) shirtCollarTipMinX = Math.min(shirtCollarTipMinX, x);
    }
    if (reg === 0 && y >= 1.415 && y <= 1.435 && x >= 0.030 && x <= 0.068 && z > 0) {
      shirtChestMaxZ = Math.max(shirtChestMaxZ, z);
    }
  }

  let skirtTuckedMaxX = 0;
  let skirtTuckedMaxZ = 0;
  for (let i = 0; i < skirt.positions.length / 3; i++) {
    const x = skirt.positions[i * 3];
    const y = skirt.positions[i * 3 + 1];
    const z = skirt.positions[i * 3 + 2];
    if (y >= 0.84 && y <= 0.93) {
      let u = Math.min(1, Math.max(0, (y - tuck.z0) / (tuck.z1 - tuck.z0)));
      u = u * u * (3 - 2 * u);
      const k = 1 + (tuck.scale - 1) * u;
      skirtTuckedMaxX = Math.max(skirtTuckedMaxX, Math.abs(x * k));
      skirtTuckedMaxZ = Math.max(skirtTuckedMaxZ, z * k);
    }
  }

  assert.ok(skirtTuckedMaxX < shirtHemMaxX - 0.015, `Tucked skirt X (${skirtTuckedMaxX.toFixed(4)}) pokes past shirt hem (${shirtHemMaxX.toFixed(4)})`);
  assert.ok(skirtTuckedMaxZ < shirtHemMaxZ - 0.015, `Tucked skirt Z (${skirtTuckedMaxZ.toFixed(4)}) pokes past shirt front hem (${shirtHemMaxZ.toFixed(4)})`);
  assert.ok(shirtCollarLeafMaxZ > shirtChestMaxZ, `Shirt collar leaf (${shirtCollarLeafMaxZ.toFixed(4)}) must sit cleanly outside shirt chest (${shirtChestMaxZ.toFixed(4)})`);
  assert.ok(shirtCollarTipMinX < 0.060, `Shirt collar points splayed too wide (${shirtCollarTipMinX.toFixed(4)}); expected tailored chest framing`);

  // Verify no bottom pokes out of tops across Walking & Hand-on-Hip poses
  const tops = ["tpl_tshirt", "tpl_shirt", "tpl_hoodie", "tpl_jacket"];
  const bots = ["tpl_skirt", "tpl_flared_pants", "tpl_pants", "tpl_jeans", "tpl_shorts"];
  const dataCache = Object.fromEntries([...tops, ...bots].map((k) => [k, generateTemplateGeometryData(GARMENT_TEMPLATES[k].templateKind)]));
  for (const pose of POSES) {
    if (pose.id === "side_view" || pose.id === "back_view") continue;
    for (const tid of tops) {
      for (const bid of bots) {
        const tSpec = GARMENT_TEMPLATES[tid];
        const bSpec = GARMENT_TEMPLATES[bid];
        const tPts = [];
        for (let i = 0; i < dataCache[tid].regions.length; i++) {
          if (dataCache[tid].regions[i] !== 0) continue;
          tPts.push(deformFigurePoint(dataCache[tid].positions[i * 3], dataCache[tid].positions[i * 3 + 1], dataCache[tid].positions[i * 3 + 2], pose.articulation, { category: tSpec.category }));
        }
        const bPts = [];
        for (let i = 0; i < dataCache[bid].positions.length / 3; i++) {
          let lx = dataCache[bid].positions[i * 3], ly = dataCache[bid].positions[i * 3 + 1], lz = dataCache[bid].positions[i * 3 + 2];
          if (bSpec.tuck) {
            let u = Math.min(1, Math.max(0, (ly - bSpec.tuck.z0) / (bSpec.tuck.z1 - bSpec.tuck.z0)));
            u = u * u * (3 - 2 * u);
            const k = 1 + (bSpec.tuck.scale - 1) * u;
            lx *= k; lz *= k;
          }
          bPts.push(deformFigurePoint(lx, ly, lz, pose.articulation, { category: bSpec.category }));
        }
        for (const yc of [0.85, 0.89, 0.94, 0.99]) {
          for (let deg = 0; deg < 360; deg += 30) {
            const a = (deg * Math.PI) / 180;
            let tr = 0, br = 0;
            for (const [x, y, z] of tPts) {
              if (Math.abs(y - yc) > 0.022) continue;
              const ang = Math.atan2(x, z + 0.01);
              if (Math.abs(Math.atan2(Math.sin(ang - a), Math.cos(ang - a))) < 0.25) tr = Math.max(tr, Math.hypot(x, z + 0.01));
            }
            for (const [x, y, z] of bPts) {
              if (Math.abs(y - yc) > 0.022) continue;
              const ang = Math.atan2(x, z + 0.01);
              if (Math.abs(Math.atan2(Math.sin(ang - a), Math.cos(ang - a))) < 0.25) br = Math.max(br, Math.hypot(x, z + 0.01));
            }
            if (tr > 0 && br > 0) {
              assert.ok(tr - br > 0.004, `${pose.id} ${tid}+${bid} clips at y=${yc}: gap=${(tr - br).toFixed(4)}`);
            }
          }
        }
      }
    }
  }
});

test("Flared pants stay contoured at knee and flare widely at cuff without leg overlap", () => {
  const g = generateTemplateGeometryData("flared_pants");
  let kneeMinX = Infinity, kneeMaxX = 0;
  let cuffMinX = Infinity, cuffMaxX = 0;
  for (let i = 0; i < g.positions.length / 3; i++) {
    const x = Math.abs(g.positions[i * 3]);
    const y = g.positions[i * 3 + 1];
    if (y >= 0.43 && y <= 0.49) {
      kneeMinX = Math.min(kneeMinX, x);
      kneeMaxX = Math.max(kneeMaxX, x);
    }
    if (y >= 0.05 && y <= 0.09) {
      cuffMinX = Math.min(cuffMinX, x);
      cuffMaxX = Math.max(cuffMaxX, x);
    }
  }
  const kneeWidth = kneeMaxX - kneeMinX;
  const cuffWidth = cuffMaxX - cuffMinX;
  assert.ok(cuffWidth > kneeWidth + 0.08, `Flared cuff width (${cuffWidth.toFixed(4)}) should exceed knee (${kneeWidth.toFixed(4)})`);
  assert.ok(cuffMinX > 0.025, `Flared cuffs should clear center seam (minX=${cuffMinX.toFixed(4)})`);
});

test("Female and Male mannequin hair options build valid 3D meshes clear of collars", () => {
  assert.ok(MANNEQUIN_HAIRS.some((h) => h.id === "female"));
  assert.ok(MANNEQUIN_HAIRS.some((h) => h.id === "male"));
  for (const styleId of ["female", "male"]) {
    const h = generateMannequinHairData(styleId);
    const vCount = h.positions.length / 3;
    assert.ok(vCount > 400, `${styleId} hair vertex count too small: ${vCount}`);
    assert.equal(h.normals.length, h.positions.length);
    let minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < h.positions.length; i += 3) {
      assert.ok(Number.isFinite(h.positions[i]) && Number.isFinite(h.normals[i]));
      minY = Math.min(minY, h.positions[i + 1]);
      maxY = Math.max(maxY, h.positions[i + 1]);
    }
    assert.ok(minY > 1.465, `${styleId} hair bottom minY=${minY.toFixed(4)} dips into garment collars (1.458)`);
    assert.ok(maxY > 1.745 && maxY < 1.80, `${styleId} hair crown height unexpected: ${maxY.toFixed(4)}`);
    for (let i = 0; i < h.indices.length; i++) {
      assert.ok(h.indices[i] < vCount, `${styleId} index out of range`);
    }
  }
});

test("Tailored garments carry fold AO cavity shading, stitching attributes, and pose crease deformation", () => {
  for (const kind of ["shirt", "jacket", "jeans", "shorts", "skirt"]) {
    const g = generateTemplateGeometryData(kind, { bodyStyle: "male" });
    assert.equal(g.stitchCoords.length, (g.positions.length / 3) * 4, `${kind} missing aStitch attribute`);
    let hasAoShadow = false;
    for (let i = 0; i < g.colors.length; i += 3) {
      if (g.colors[i] < 0.985) {
        hasAoShadow = true;
        break;
      }
    }
    assert.ok(hasAoShadow, `${kind} should encode fold ambient occlusion shadows in vertex colors`);
  }

  // Hand-on-hip arm bend produces slight forearm cloth compression fold without breaking wrist/neutral guarantees
  const hipPose = POSES.find((p) => p.id === "hand_on_hip").articulation;
  const pA = deformFigurePoint(-0.24, 1.115, 0.02, hipPose, { category: "shirt", partName: "tpl_shirt", regionId: 1 });
  const pB = deformFigurePoint(-0.24, 1.115, 0.02, hipPose, { category: "avatar", partName: "arms" });
  assert.ok(Math.hypot(pA[0] - pB[0], pA[1] - pB[1], pA[2] - pB[2]) > 0.0002, "Expected pose-driven sleeve fold offset vs rigid skin");
});

test("Adaptive crop, sleeveless, V-neck, strapless, mini skirt cuts expose skin cleanly without untuck glitches", async () => {
  const { resolveAvatarHides, shouldTuckBottomUnderTop } = await import("../src/garmentTemplates.js");

  // Crop strapless top ends at midriff (~1.10m), maxY ~1.34m, no sleeve vertices
  const strapless = generateTemplateGeometryData("tshirt", {
    bodyStyle: "female",
    profile: { hemStyle: "crop", sleeveStyle: "sleeveless", neckStyle: "strapless", fitStyle: "fitted" },
  });
  let minY = Infinity, maxY = -Infinity, sleeveVerts = 0;
  for (let i = 0; i < strapless.positions.length / 3; i++) {
    const y = strapless.positions[i * 3 + 1];
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (strapless.regions[i] === 1) sleeveVerts++;
  }
  assert.ok(minY >= 1.095 && minY <= 1.115, `Crop hem should sit at midriff (~1.105), got ${minY}`);
  assert.ok(maxY <= 1.355, `Strapless top should stop at chest without collar/straps, got ${maxY}`);
  assert.equal(sleeveVerts, 0, "Sleeveless top must produce zero sleeve geometry");

  // Mini skirt ends above knee (~0.72) vs regular (~0.56)
  const miniSkirt = generateTemplateGeometryData("skirt", {
    bodyStyle: "female",
    profile: { bottomLength: "mini" },
  });
  assert.ok(miniSkirt.bounds.minY >= 0.71, `Mini skirt minY expected >= 0.71, got ${miniSkirt.bounds.minY}`);

  // Hides & untuck rules for crop tops: torso_upper & arms remain visible and bottom waistbands stay untucked
  const hiddenCrop = resolveAvatarHides(
    [{ resolved: GARMENT_TEMPLATES.tpl_tshirt }, { resolved: GARMENT_TEMPLATES.tpl_jeans }],
    { hemStyle: "crop", hemY: 1.105, sleeveStyle: "sleeveless", neckStyle: "strapless" },
    false,
    "top"
  );
  assert.equal(hiddenCrop.has("torso_upper"), false, "torso_upper must remain visible under crop/strapless tops");
  assert.equal(hiddenCrop.has("arms"), false, "arms must remain visible under sleeveless/short tops");
  assert.equal(hiddenCrop.has("legs"), true, "legs remain hidden under wearing jeans");

  const tuckUnderCrop = shouldTuckBottomUnderTop([
    {
      spec: GARMENT_TEMPLATES.tpl_tshirt,
      root: { traverse(fn) { fn({ isMesh: true, geometry: { userData: { profile: strapless.profile } } }); } },
    },
  ]);
  assert.equal(tuckUnderCrop, false, "Pants/skirts worn under a crop top must NOT tuck inward into belly");

  // Sleeveless scoop tank straps sit over anatomical shoulders without armpit wing flare, collapsed back, or dark hem facing
  const scoopTank = generateTemplateGeometryData("tshirt", {
    bodyStyle: "female",
    profile: { hemStyle: "waist", sleeveStyle: "sleeveless", neckStyle: "scoop", neckDepth: 0.09, neckWidth: 0.24 },
  });
  let maxNeckY = -Infinity;
  let maxBackY = -Infinity;
  let maxAbsX = 0;
  let midCollarLowCount = 0;
  let minShadeAll = Infinity;
  for (let i = 0; i < scoopTank.positions.length / 3; i++) {
    const x = scoopTank.positions[i * 3];
    const y = scoopTank.positions[i * 3 + 1];
    const z = scoopTank.positions[i * 3 + 2];
    if (y > maxNeckY) maxNeckY = y;
    if (z < -0.02 && y > maxBackY) maxBackY = y;
    if (y >= 1.24 && Math.abs(x) > maxAbsX) maxAbsX = Math.abs(x);
    if (z > 0.03 && Math.abs(x) >= 0.045 && Math.abs(x) <= 0.085 && y >= 1.28 && y <= 1.38) {
      midCollarLowCount++;
    }
    if (scoopTank.colors[i * 3] < minShadeAll) {
      minShadeAll = scoopTank.colors[i * 3];
    }
  }
  assert.ok(maxNeckY >= 1.430 && maxNeckY <= 1.448, `Scoop tank straps must sit on shoulder crest (1.430..1.448), got ${maxNeckY}`);
  assert.ok(maxBackY >= 1.39, `Sleeveless back neckline must cover upper back (>= 1.39), got ${maxBackY}`);
  assert.ok(maxAbsX <= 0.160, `Sleeveless armhole must stay inside upper-arm crease (<= 0.160), got ${maxAbsX}`);
  assert.ok(midCollarLowCount > 0, "Wide U-scoop neckline must open smoothly across collarbone (|x| ~ 0.045..0.085m)");
  assert.ok(minShadeAll >= 0.72, `Hem and collar inner facings must not turn charcoal-dark, got shade ${minShadeAll}`);

  // Cutout carrier shell keeps upper collarbone height intact and aligns back torso UVs symmetrically with front
  const cutoutCarrier = generateTemplateGeometryData("tshirt", {
    bodyStyle: "female",
    profile: { hemStyle: "waist", sleeveStyle: "sleeveless", neckStyle: "scoop", neckDepth: 0.06, neckWidth: 0.42, cutoutAlpha: true },
  });
  let carrierFrontTopY = -Infinity;
  let maxUvBackErr = 0;
  let frontTorsoUvCnt = 0;
  let backTorsoUvCnt = 0;
  for (let i = 0; i < cutoutCarrier.positions.length / 3; i++) {
    const y = cutoutCarrier.positions[i * 3 + 1];
    const z = cutoutCarrier.positions[i * 3 + 2];
    const reg = cutoutCarrier.regions[i];
    const uS = cutoutCarrier.uvSmart[i * 2];
    const isFrontV = cutoutCarrier.uvPhoto[i * 2] < 0.5;
    if (z > 0.03 && y > carrierFrontTopY) carrierFrontTopY = y;
    if (reg === 0 && isFrontV) {
      frontTorsoUvCnt++;
      if (uS < 0.014 || uS > 0.486) maxUvBackErr++;
    } else if (reg === 0 && !isFrontV) {
      backTorsoUvCnt++;
      if (uS < 0.514 || uS > 0.986) maxUvBackErr++;
    }
  }
  assert.ok(carrierFrontTopY >= 1.385, `Cutout carrier mesh must reach collarbone height (>= 1.385) so alpha carves exact photo trim, got ${carrierFrontTopY}`);
  assert.ok(frontTorsoUvCnt > 100 && backTorsoUvCnt > 100 && maxUvBackErr === 0, `Symmetric torso uvSmart bounds failed: front=${frontTorsoUvCnt}, back=${backTorsoUvCnt}, oob=${maxUvBackErr}`);
});

test("Smart sleeve UVs unroll around the arm instead of smearing one texel column", () => {
  for (const kind of ["tshirt", "shirt"]) {
    const g = generateTemplateGeometryData(kind, { profile: { sleeveStyle: "short" } });
    let uMin = Infinity;
    let uMax = -Infinity;
    let cnt = 0;
    for (let i = 0; i < g.regions.length; i++) {
      const x = g.positions[i * 3];
      const y = g.positions[i * 3 + 1];
      if (g.regions[i] !== 1 || x <= 0 || y < 1.26 || y > 1.3) continue;
      const u = g.uvSmart[i * 2];
      assert.ok(u >= 0.5 && u <= 1.0, `${kind} sleeve u=${u} left the back swatch`);
      uMin = Math.min(uMin, u);
      uMax = Math.max(uMax, u);
      cnt++;
    }
    assert.ok(cnt > 50, `${kind}: expected sleeve vertices in band, got ${cnt}`);
    // Planar X/Y projection squeezed a whole sleeve ring into ~0.09 of u
    assert.ok(uMax - uMin > 0.25, `${kind}: sleeve ring spans only ${(uMax - uMin).toFixed(3)} of u`);
  }
});
