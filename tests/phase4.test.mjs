import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { deformFigurePoint, applyPoseToObjectTree } from "../src/poseRig.js";
import { createZipBytes } from "../src/exporter.js";
import { POSE_BY_ID } from "../src/catalog.js";

test("Phase 4 neutral pose preserves exact vertex coordinates", () => {
  const [x, y, z] = deformFigurePoint(0.22, 1.15, -0.02, POSE_BY_ID.front_standing.articulation, {
    girthFactor: 1.0,
    partName: "arms",
  });
  assert.deepEqual([x, y, z], [0.22, 1.15, -0.02]);
});

test("Phase 4 walking pose strides left leg forward (+Z) and right leg backward (-Z)", () => {
  const walk = POSE_BY_ID.walking.articulation;
  const [, , lz] = deformFigurePoint(0.14, 0.25, -0.01, walk, { girthFactor: 1.0, partName: "legs" });
  const [, , rz] = deformFigurePoint(-0.14, 0.25, -0.01, walk, { girthFactor: 1.0, partName: "legs" });
  assert.ok(lz > 0.08, `left ankle should move forward (+Z), got ${lz}`);
  assert.ok(rz < -0.08, `right ankle should move backward (-Z), got ${rz}`);
});

test("Phase 4 hand-on-hip pose brings right wrist cleanly beside right hip crest", () => {
  const hipPose = POSE_BY_ID.hand_on_hip.articulation;
  const [hx, hy, hz] = deformFigurePoint(-0.262, 0.85, -0.015, hipPose, { girthFactor: 1.0, partName: "hands" });
  // Hip crest on avatar_S is around x ≈ -0.16..-0.18, y ≈ 0.90..1.05
  assert.ok(hx < -0.12 && hx > -0.32, `right hand X out of hip range: ${hx}`);
  assert.ok(hy > 0.88 && hy < 1.14, `right hand Y out of hip range: ${hy}`);
  assert.ok(Math.abs(hz) < 0.22, `right hand Z unexpectedly far: ${hz}`);
});

test("Phase 4 hand-on-hip pose leaves T-shirt hip hem undisturbed (does not grab waist with right arm)", () => {
  const hipPose = POSE_BY_ID.hand_on_hip.articulation;
  const [hx, hy, hz] = deformFigurePoint(-0.19, 0.90, 0.0, hipPose, {
    girthFactor: 1.0,
    category: "tshirt",
    partName: "tpl_tshirt",
  });
  assert.ok(Math.abs(hx - (-0.19)) < 0.02, `T-shirt hip hem X moved unexpectedly: ${hx}`);
  assert.ok(Math.abs(hy - 0.90) < 0.01, `T-shirt hip hem Y moved unexpectedly: ${hy}`);
  assert.ok(Math.abs(hz) < 0.02, `T-shirt hip hem Z moved unexpectedly: ${hz}`);
});

test("Phase 4 ZIP exporter produces a valid standard ZIP archive readable by Python zipfile", () => {
  const f1 = new TextEncoder().encode("hello front pose");
  const f2 = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
  const zipBytes = createZipBytes([
    { name: "look_front.txt", data: f1 },
    { name: "look_walking.png", data: f2 },
  ]);

  const tmpZip = path.join(os.tmpdir(), `vto_test_${Date.now()}.zip`);
  fs.writeFileSync(tmpZip, zipBytes);
  try {
    const out = execFileSync("python3", [
      "-c",
      `import zipfile, sys; z = zipfile.ZipFile(sys.argv[1]); print(z.testzip(), z.namelist(), len(z.read("look_walking.png")))`,
      tmpZip,
    ], { encoding: "utf-8" }).trim();
    assert.equal(out, "None ['look_front.txt', 'look_walking.png'] 12");
  } finally {
    fs.unlinkSync(tmpZip);
  }
});

test("Phase 4 walking pose articulates multi-primitive sneaker child meshes under feet", () => {
  const walk = POSE_BY_ID.walking.articulation;
  const posArr = new Float32Array([0.15, 0.04, 0.02, -0.15, 0.04, 0.02]);
  const mesh = {
    isMesh: true,
    name: "feet_0",
    parent: { name: "feet" },
    geometry: {
      attributes: { position: { array: posArr, needsUpdate: false } },
      computeVertexNormals() {},
      computeBoundingSphere() {},
    },
  };
  const root = {
    scale: { x: 1, y: 1, z: 1 },
    position: { x: 0, y: 0, z: 0 },
    updateMatrixWorld() {},
    traverse(fn) {
      fn(this);
      fn(mesh);
    },
  };
  applyPoseToObjectTree(root, walk, { girthFactor: 1.0, category: "avatar" });
  assert.ok(posArr[2] > 0.12, `left sneaker primitive should stride forward (+Z), got ${posArr[2]}`);
  assert.ok(posArr[5] < -0.10, `right sneaker primitive should stride backward (-Z), got ${posArr[5]}`);
});
