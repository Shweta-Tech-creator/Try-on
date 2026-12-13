/**
 * Multi-pose batch product image generator & zero-dependency ZIP archive exporter.
 */
import { drawBackgroundToCanvas } from "./backgrounds.js?v=20261202x";

// Precompute CRC-32 lookup table
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Packages an array of { name: string, data: Uint8Array } into a valid uncompressed
 * standard ZIP archive (STORE method 0) with zero external dependencies.
 */
export function createZipBytes(files) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const data = file.data;
    const crc = crc32(data);

    // Local file header (30 bytes + name)
    const lh = new ArrayBuffer(30 + nameBytes.length);
    const lv = new DataView(lh);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0, true);  // flags
    lv.setUint16(8, 0, true);  // compression: STORE
    lv.setUint16(10, 0, true); // mod time
    lv.setUint16(12, 0x5421, true); // mod date
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    new Uint8Array(lh, 30).set(nameBytes);

    localParts.push(new Uint8Array(lh), data);

    // Central directory header (46 bytes + name)
    const ch = new ArrayBuffer(46 + nameBytes.length);
    const cv = new DataView(ch);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5421, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    new Uint8Array(ch, 46).set(nameBytes);

    centralParts.push(new Uint8Array(ch));
    offset += 30 + nameBytes.length + data.length;
  }

  let cdSize = 0;
  for (const c of centralParts) cdSize += c.length;

  // End of central directory (22 bytes)
  const eocd = new ArrayBuffer(22);
  const ev = new DataView(eocd);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const total = offset + cdSize + 22;
  const zip = new Uint8Array(total);
  let ptr = 0;
  for (const part of localParts) {
    zip.set(part, ptr);
    ptr += part.length;
  }
  for (const part of centralParts) {
    zip.set(part, ptr);
    ptr += part.length;
  }
  zip.set(new Uint8Array(eocd), ptr);
  return zip;
}

/**
 * Composites background + 3D WebGL frame into an exported product image Blob/DataURL.
 */
export async function renderBatchPoseImages({
  engine,
  poses,
  backgroundId,
  customBackgroundImage,
  width = 1080,
  height = 1440,
  format = "image/png",
  quality = 0.94,
  labelSlug = "look",
  onProgress = null,
}) {
  const results = [];
  const ext = format === "image/jpeg" ? "jpg" : "png";
  const comp = document.createElement("canvas");
  comp.width = width;
  comp.height = height;
  const ctx = comp.getContext("2d");

  const prevPose = engine.getCurrentPoseId();
  const prevSpin = engine.getSpin();
  const prevCam = engine.getCameraState();
  engine.setSpin(false);

  try {
    for (let i = 0; i < poses.length; i++) {
      const pose = poses[i];
      if (onProgress) onProgress(i, poses.length, pose);

      const glCanvas = engine.renderPoseSnapshot(pose.id, width, height);
      drawBackgroundToCanvas(ctx, width, height, backgroundId, customBackgroundImage);
      ctx.drawImage(glCanvas, 0, 0, width, height);

      const dataUrl = comp.toDataURL(format, quality);
      const blob = await new Promise((resolve) => comp.toBlob(resolve, format, quality));
      const filename = `${labelSlug}_${pose.id}.${ext}`.replace(/[^a-z0-9_.-]+/gi, "-");

      results.push({
        id: `${Date.now()}_${i}_${pose.id}`,
        poseId: pose.id,
        poseName: pose.name,
        backgroundId,
        width,
        height,
        filename,
        dataUrl,
        blob,
      });
    }
  } finally {
    engine.setPose(prevPose, { frameCamera: false });
    engine.resizeToContainer();
    engine.setCameraState(prevCam);
    engine.setSpin(prevSpin);
  }

  return results;
}

export function triggerDownload(url, filename) {
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export function dataUrlToUint8Array(dataUrl) {
  const comma = dataUrl.indexOf(",");
  const base64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export async function downloadAllAsZip(items, zipName = "virtual-tryon-looks.zip") {
  const entries = [];
  for (const item of items) {
    if (item.blob) {
      const ab = await item.blob.arrayBuffer();
      entries.push({ name: item.filename, data: new Uint8Array(ab) });
    } else if (item.dataUrl) {
      entries.push({ name: item.filename, data: dataUrlToUint8Array(item.dataUrl) });
    }
  }
  const zipBytes = createZipBytes(entries);
  const blob = new Blob([zipBytes], { type: "application/zip" });
  const url = URL.createObjectURL(blob);
  triggerDownload(url, zipName);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
