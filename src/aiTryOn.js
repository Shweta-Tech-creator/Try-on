/**
 * AI-Based Virtual Try-On client module.
 * Supports:
 *  - Local Server Proxy (/api/ai-tryon via server.py)
 *  - Google Gemini Image Generation / Editing REST API
 *  - OpenAI Image Edits / Generations REST API (gpt-image-2.6-sunburst; gpt-image-1 was shut down on 2026-10-23)
 *  - Custom user-hosted REST endpoint
 */
import { CATEGORY_BY_ID, BACKGROUND_BY_ID } from "./catalog.js?v=20261209a";

export const AI_PROVIDERS = [
  { id: "proxy", name: "Local Server Proxy (/api/ai-tryon)", needsClientKey: false },
  { id: "idm_vton", name: "IDM-VTON (Hugging Face Space)", needsClientKey: false, defaultModel: "yisol/IDM-VTON" },
  { id: "idm_vton_replicate", name: "IDM-VTON (Replicate cuuupid/idm-vton)", needsClientKey: false, defaultModel: "cuuupid/idm-vton" },
  { id: "gemini", name: "Google Gemini Image API", needsClientKey: true, defaultModel: "gemini-2.5-flash-image" },
  { id: "openai", name: "OpenAI Image Edits API", needsClientKey: true, defaultModel: "gpt-image-2.6-sunburst" },
  { id: "custom", name: "Custom AI Endpoint (URL)", needsClientKey: false },
];

export const AI_POSE_INSTRUCTIONS = {
  front_standing: "full-body front-facing standing studio posture, relaxed shoulders, weight evenly balanced, looking directly at camera",
  side_view: "full-body 90-degree side profile standing posture showing garment silhouette and side drape",
  back_view: "full-body rear back-facing posture showing the back construction, seams, and fit of the garment",
  walking: "dynamic full-body fashion runway walking posture mid-stride with natural arm swing and natural cloth movement",
  hand_on_hip: "editorial lookbook three-quarter standing posture with one hand resting naturally on the hip",
};

const IDM_GARMENT_DESCRIPTIONS = {
  tshirt: "short sleeve crew neck t-shirt",
  shirt: "long sleeve button-down shirt",
  hoodie: "long sleeve pullover hoodie",
  jacket: "tailored outerwear jacket",
  dress: "full-length dress",
  pants: "tailored long trousers pants",
  jeans: "denim jeans",
  skirt: "skirt",
  shorts: "casual shorts",
  other: "clothing garment",
};

/**
 * Builds a concise garment-only description for IDM-VTON CLIP conditioning
 * without camera/lighting boilerplate that confuses garment extraction.
 */
export function buildIdmGarmentDescription({ uploadKind = "clothing", category = "tshirt", userPrompt = "", profile = null } = {}) {
  let base = IDM_GARMENT_DESCRIPTIONS[category] || CATEGORY_BY_ID[category]?.label || category || "clothing garment";
  if (uploadKind === "clothing" && profile && ["tshirt", "shirt", "hoodie", "jacket", "dress", "other"].includes(category)) {
    const sleeve = profile.sleeveStyle || "auto";
    const neck = profile.neckStyle || "auto";
    const hem = profile.hemStyle || "regular";
    const cropPrefix = hem === "crop" || hem === "micro_crop" ? "cropped " : "";
    if (category === "dress") {
      const nText = ["vneck", "scoop", "square", "halter", "strapless"].includes(neck) ? `${neck.replace("vneck", "v-neck")} ` : "";
      const sText = sleeve === "sleeveless" && neck !== "strapless" ? "sleeveless " : sleeve === "long" ? "long sleeve " : "";
      const lenText = profile.bottomLength && profile.bottomLength !== "auto" ? `${profile.bottomLength} ` : "";
      base = `${sText}${nText}${lenText}dress`.trim();
    } else if (sleeve === "sleeveless" || neck === "strapless") {
      if (neck === "strapless") base = `${cropPrefix}strapless tube top`;
      else if (neck === "halter") base = `${cropPrefix}halter neck tank top`;
      else if (neck === "vneck") base = `${cropPrefix}sleeveless v-neck tank top`;
      else if (neck === "square") base = `${cropPrefix}sleeveless square neck tank top`;
      else if (neck === "scoop") base = `${cropPrefix}sleeveless scoop neck tank top`;
      else base = `${cropPrefix}sleeveless ${category === "shirt" ? "blouse top" : "tank top"}`;
    } else if (cropPrefix) {
      const sText = sleeve === "long" ? "long sleeve " : sleeve === "short" ? "short sleeve " : "";
      base = `${cropPrefix}${sText}${category === "shirt" ? "shirt" : "top"}`.trim();
    }
  }
  const itemPhrase = uploadKind === "fabric" ? `${base} made of patterned fabric` : base;
  const custom = userPrompt?.trim();
  return custom ? `${itemPhrase}, ${custom}` : itemPhrase;
}

/**
 * Applies a user-edited prompt override cleanly across one or multiple target postures.
 */
export function applyCustomPromptForPose(customPrompt = "", pose = {}, totalPoses = 1) {
  const clean = (customPrompt || "").trim();
  if (!clean) return "";
  if (totalPoses <= 1) return clean;
  const poseText = pose.customText?.trim()
    ? pose.customText.trim()
    : AI_POSE_INSTRUCTIONS[pose.id] || pose.name || pose.id || "";
  if (!poseText) return clean;
  if (/^POSTURE:\s.*$/m.test(clean)) {
    return clean.replace(/^POSTURE:\s.*$/m, `POSTURE: ${poseText}.`);
  }
  return `${clean}\nPOSTURE: ${poseText}.`;
}

/**
 * Extracts structured studio directives (model gender, bottom outfit, studio backdrop,
 * full-body framing, and clean garment-only IDM-VTON text) from a freeform prompt.
 */
export function parsePromptDirectives(promptText = "", { category = "tshirt", uploadKind = "clothing" } = {}) {
  const raw = (promptText || "").trim();
  const text = raw.replace(/^GARMENT DESCRIPTION:\s*/i, "");

  // 1. Detect requested model gender (last explicit cue wins)
  let gender = null;
  const genderRe = /\b(female|woman|women|girl|lady|ladies|feminine|male|man|men|boy|boys|guy|gentleman|menswear|mens)\b/gi;
  let gm;
  while ((gm = genderRe.exec(text)) !== null) {
    const tok = gm[1].toLowerCase();
    gender = /^(female|woman|women|girl|lady|ladies|feminine)$/.test(tok) ? "female" : "male";
  }

  // 2. Detect requested bottom outfit without mistaking "short sleeve" for "shorts"
  const safeText = text.replace(/\bshort[\s-]*sleeved?\b/gi, " ");
  let bottom = null;
  if (
    /\b(shorts|short[\s-]+type|short[\s-]+pants?|half[\s-]+pants?|bermuda|cargo\s+shorts|denim\s+shorts)\b/i.test(safeText) ||
    /\bpants?\b[^.,;]{0,20}\bshort\b/i.test(safeText) ||
    /\bshort\b\s+(?:bottoms?|pants?|trousers?)\b/i.test(safeText)
  ) {
    bottom = "tpl_shorts";
  } else if (/\bskirts?\b/i.test(safeText)) {
    bottom = "tpl_skirt";
  } else if (/\bflared\b/i.test(safeText)) {
    bottom = "tpl_flared_pants";
  } else if (/\b(trousers?|chinos?|slacks?|formal\s+pants?)\b/i.test(safeText)) {
    bottom = "tpl_pants";
  } else if (/\b(jeans|denim\s+pants?)\b/i.test(safeText)) {
    bottom = "tpl_jeans";
  }

  // 3. Detect requested studio/background preset
  let backgroundId = null;
  if (/\b(outdoor|outside|street|park|daylight|sunlit|city)\b/i.test(text)) {
    backgroundId = "outdoor";
  } else if (/\b(grey|gray)\s*(?:studio|backdrop|background)?\b/i.test(text)) {
    backgroundId = "grey_studio";
  } else if (/\b(showroom|gallery|interior|room)\b/i.test(text)) {
    backgroundId = "showroom";
  } else if (/\b(fashion\s+studio|editorial\s+studio|beige|warm\s+studio)\b/i.test(text)) {
    backgroundId = "fashion_studio";
  } else if (/\b(white\s+studio|clean\s+white)\b/i.test(text)) {
    backgroundId = "white_studio";
  }

  const isTopCategory = ["shirt", "tshirt", "hoodie", "jacket", "other"].includes(category);
  const fullBody =
    !isTopCategory ||
    Boolean(bottom) ||
    /\b(full[\s-]*body|head[\s-]*to[\s-]*toe|full\s+length|with\s+pants?|bottom)\b/i.test(safeText);

  // 4. Clean garment-only phrase for IDM-VTON's CLIP text encoder
  let cleaned = text;
  if (isTopCategory) {
    cleaned = cleaned
      .replace(/\b(?:and\s+)?(?:i\s+want(?:\s+the)?|wearing|paired\s+with|with)\s+(?:a\s+|the\s+)?(?:pants?|trousers?|jeans|shorts?|short[\s-]+type|skirt|bottoms?)[^,.]*/gi, "")
      .replace(/\b(?:the\s+)?pant(?:s)?\s+like\s+short[\s-]*(?:type)?\b/gi, "");
  }
  cleaned = cleaned
    .replace(/\b(?:give\s+me|make\s+it|put\s+on|dressed\s+on|for|on)\s+(?:a\s+)?(?:female|male|woman|women|man|men|boy|girl|guy|editorial)(?:\s+fashion)?(?:\s+model)?\b/gi, "")
    .replace(/\b(?:in\s+)?(?:a\s+|an\s+)?(?:different|multiple|various|another|all)\s+pos(?:es?|tures?)\b/gi, "")
    .replace(/\b(?:in\s+|with\s+)?(?:an?\s+)?(?:outdoor|street|grey\s+studio|gray\s+studio|showroom|fashion\s+studio|white\s+studio)\s*(?:background|backdrop)?\b/gi, "")
    .replace(/\b(?:and|with|in|on|for)\s*$/gi, "")
    .replace(/^[\s,.;:-]+|[\s,.;:-]+$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();

  if (!cleaned) {
    cleaned = buildIdmGarmentDescription({ uploadKind, category });
  }

  return {
    gender,
    bottom,
    backgroundId,
    fullBody,
    idmGarmentDes: cleaned,
  };
}

export function splitDataUrl(dataUrl) {
  const match = /^data:([^;]+);base64,(.+)$/i.exec(dataUrl || "");
  if (!match) {
    throw new Error("Expected a base64 data URL image.");
  }
  return { mimeType: match[1], base64: match[2] };
}

export function dataUrlToBlob(dataUrl) {
  const { mimeType, base64 } = splitDataUrl(dataUrl);
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mimeType });
}

/**
 * Builds an explicit, realistic virtual try-on prompt combining garment/fabric semantics,
 * optional uploaded model & background references, user styling text, and target posture.
 *
 * Priority order (what the image model is told):
 *  1. The user's own prompt — placed first and declared as overriding every default.
 *  2. Garment fidelity — the uploaded garment must be reproduced 1:1 unless the user
 *     explicitly asks to change the garment itself.
 *  3. Hard references (uploaded person photo, background photo, pose guide).
 *  4. Studio defaults (model look, backdrop, posture, camera) — only used where the
 *     user's prompt is silent, so they never contradict it.
 */
export function buildAiPrompt({
  uploadKind = "clothing",
  category = "tshirt",
  hasGarmentImage = true,
  hasModelImage = false,
  hasBackgroundImage = false,
  hasPoseGuide = false,
  modelDesc = "",
  backgroundDesc = "",
  backgroundId = "white_studio",
  styleDesc = "",
  userPrompt = "",
  poseId = "front_standing",
  poseName = "Front Standing",
  customPoseText = "",
}) {
  const catLabel = CATEGORY_BY_ID[category]?.label || category;
  const bgName = BACKGROUND_BY_ID[backgroundId]?.name || "Studio backdrop";
  const poseText = customPoseText?.trim()
    ? customPoseText.trim()
    : AI_POSE_INSTRUCTIONS[poseId] || poseName;

  const userText = (userPrompt || "").trim();
  const hasUserText = Boolean(userText);
  // The user may deliberately ask for a garment change ("make it red"); otherwise it is copied 1:1.
  const reproduce = hasUserText
    ? "Unless the USER REQUEST explicitly asks to change the garment itself, reproduce"
    : "Reproduce";

  const lines = [
    "Create a photorealistic, high-resolution fashion photograph of a real person wearing the garment from the reference image.",
  ];

  if (hasUserText) {
    lines.push(
      `USER REQUEST (highest priority — follow it exactly; it overrides every default listed further below): ${userText}`
    );
  }

  if (hasGarmentImage) {
    if (uploadKind === "fabric") {
      lines.push(
        `GARMENT & FABRIC: Tailor a realistic ${catLabel} worn by the model, made entirely from the fabric shown in the uploaded Fabric Reference image. ${reproduce} the fabric exactly: the same colors and shade (no hue, saturation or brightness shift), the same pattern or print with the same scale, repeat and orientation, and the same weave texture and sheen. Do not recolor, restyle or simplify the fabric. Cut and sew it with natural seams, folds and drape.`
      );
    } else {
      lines.push(
        `GARMENT FIDELITY: Dress the model in the exact ${catLabel} shown in the uploaded Garment Reference image. ${reproduce} it 1:1, as if photographing the same physical item: identical colors and shade (no hue, saturation or brightness shift); identical print, pattern, graphic, logo and text with the same placement, scale, orientation and spelling; identical fabric texture and sheen; identical construction — collar/neckline, sleeve length, cuffs, buttons, zips, pockets, seams, hem length and silhouette. Do not redesign, recolor, simplify, mirror or add anything to the garment. The reference photo may also show a hanger, mannequin, person, tag or background: transfer only the garment itself. Let it drape on the body with realistic folds, tension and shadows.`
      );
    }
  } else {
    lines.push(`GARMENT: Dress the model in a tailored ${catLabel} matching the description${hasUserText ? " in the USER REQUEST" : ""}.`);
  }

  if (hasModelImage) {
    lines.push(
      `MODEL REFERENCE (IDM-VTON Concept): Replace only the target garment region on the person shown in the uploaded Model Reference image while preserving their exact identity, face, hair, hands, lower garments, shoes, and unmasked body proportions unchanged.${modelDesc ? ` Additional appearance guidance: ${modelDesc}.` : ""}`
    );
  }
  if (hasBackgroundImage) {
    lines.push(
      `BACKGROUND: Place the model naturally inside the uploaded Background Reference environment with matching ambient lighting and realistic floor shadows.${backgroundDesc ? ` Scene notes: ${backgroundDesc}.` : ""}`
    );
  }
  if (hasPoseGuide) {
    lines.push("Use the included 3D mannequin pose silhouette image strictly as a body posture and framing guide.");
  }

  // Studio defaults: never allowed to contradict the user's own prompt.
  if (hasUserText) {
    lines.push("DEFAULTS — apply each line below only where the USER REQUEST does not already specify it:");
  }
  if (!hasModelImage) {
    const modelClause = modelDesc.trim() || "adult fashion studio model with natural proportions and realistic skin texture";
    lines.push(`MODEL: ${modelClause}.`);
  }
  if (!hasBackgroundImage) {
    const bgClause = backgroundDesc.trim() || `${bgName} photography backdrop with clean editorial studio lighting and soft grounded shadows`;
    lines.push(`BACKGROUND & LIGHTING: ${bgClause}.`);
  }
  lines.push(`POSTURE: ${poseText}.`);
  if (styleDesc.trim()) {
    lines.push(`STYLING & CAMERA: ${styleDesc.trim()}.`);
  }
  lines.push("Ensure natural anatomy and hands, clean garment edges, no watermarks or added text, and crisp professional photo quality.");

  return lines.join("\n");
}

/**
 * Checks whether the local server.py AI proxy is available and which keys exist server-side.
 */
export async function checkLocalProxyStatus(fetchImpl = fetch) {
  try {
    const res = await fetchImpl("/api/ai-status", { method: "GET" });
    if (!res.ok) return { available: false };
    const data = await res.json();
    return { available: true, ...data };
  } catch {
    return { available: false };
  }
}

/**
 * Generates a single image via Google Gemini generateContent REST API.
 */
export async function callGeminiImageApi({
  apiKey,
  model = "gemini-2.5-flash-image",
  prompt,
  images = [],
  fetchImpl = fetch,
}) {
  if (!apiKey) throw new Error("Gemini API key is required.");
  const parts = [{ text: prompt }];
  for (const img of images) {
    if (!img?.dataUrl) continue;
    const { mimeType, base64 } = splitDataUrl(img.dataUrl);
    if (img.label) parts.push({ text: img.label });
    parts.push({ inlineData: { mimeType, data: base64 } });
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetchImpl(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts }],
      generationConfig: {
        responseModalities: ["TEXT", "IMAGE"],
      },
    }),
  });

  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload?.error?.message || `Gemini API failed with HTTP ${res.status}`);
  }

  const respParts = payload?.candidates?.[0]?.content?.parts || [];
  let textNote = "";
  for (const p of respParts) {
    if (p.text) textNote += p.text;
    const inline = p.inlineData || p.inline_data;
    if (inline?.data) {
      const mime = inline.mimeType || inline.mime_type || "image/png";
      return {
        dataUrl: `data:${mime};base64,${inline.data}`,
        mimeType: mime,
        text: textNote.trim(),
      };
    }
  }
  throw new Error(textNote || "Gemini API returned no image output.");
}

/**
 * Generates a single image via OpenAI Image Edits API (or Generations when no reference images).
 */
export async function callOpenAiImageApi({
  apiKey,
  model = "gpt-image-2.6-sunburst",
  prompt,
  images = [],
  size = "1024x1536",
  fetchImpl = fetch,
}) {
  if (!apiKey) throw new Error("OpenAI API key is required.");
  const validImages = images.filter((x) => Boolean(x?.dataUrl));
  let res;

  if (validImages.length > 0) {
    const form = new FormData();
    form.append("model", model);
    form.append("prompt", prompt);
    form.append("size", size);
    validImages.forEach((img, i) => {
      const blob = dataUrlToBlob(img.dataUrl);
      const ext = blob.type.includes("jpeg") ? "jpg" : "png";
      form.append(validImages.length > 1 ? "image[]" : "image", blob, `ref_${i}.${ext}`);
    });
    res = await fetchImpl("https://api.openai.com/v1/images/edits", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
    });
  } else {
    res = await fetchImpl("https://api.openai.com/v1/images/generations", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ model, prompt, size }),
    });
  }

  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload?.error?.message || `OpenAI API failed with HTTP ${res.status}`);
  }
  const b64 = payload?.data?.[0]?.b64_json;
  if (b64) {
    return { dataUrl: `data:image/png;base64,${b64}`, mimeType: "image/png", text: "" };
  }
  const url = payload?.data?.[0]?.url;
  if (url) {
    return { dataUrl: url, mimeType: "image/png", text: "" };
  }
  throw new Error("OpenAI API returned no image data.");
}

/**
 * Generates a single AI Virtual Try-On image using the selected provider.
 */
export async function generateSingleAiTryOn({
  provider = "proxy",
  apiKey = "",
  model = "",
  customEndpoint = "",
  prompt,
  poseId,
  poseName,
  category,
  uploadKind,
  garmentDataUrl = "",
  modelDataUrl = "",
  backgroundDataUrl = "",
  poseGuideDataUrl = "",
  maskDataUrl = "",
  useAutoMask = true,
  autoCrop = false,
  steps = 30,
  garmentDes = "",
  seed = 42,
  size = "1024x1536",
  fetchImpl = fetch,
}) {
  const images = [];
  if (garmentDataUrl) {
    images.push({
      role: "garment",
      label: uploadKind === "fabric" ? "Fabric Swatch Reference:" : "Garment Reference:",
      dataUrl: garmentDataUrl,
    });
  }
  if (modelDataUrl) {
    images.push({ role: "model", label: "Model / Person Reference:", dataUrl: modelDataUrl });
  }
  if (backgroundDataUrl) {
    images.push({ role: "background", label: "Background Scene Reference:", dataUrl: backgroundDataUrl });
  }
  if (poseGuideDataUrl) {
    images.push({ role: "pose_guide", label: "3D Posture Guide:", dataUrl: poseGuideDataUrl });
  }

  if (provider === "gemini") {
    return callGeminiImageApi({
      apiKey,
      model: model || "gemini-2.5-flash-image",
      prompt,
      images,
      fetchImpl,
    });
  }

  if (provider === "openai") {
    return callOpenAiImageApi({
      apiKey,
      model: model || "gpt-image-2.6-sunburst",
      prompt,
      images,
      size,
      fetchImpl,
    });
  }

  const endpoint = provider === "custom" ? customEndpoint : "/api/ai-tryon";
  if (!endpoint) throw new Error("Custom AI endpoint URL is required.");

  const res = await fetchImpl(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    },
    body: JSON.stringify({
      provider,
      model,
      apiKey: apiKey || undefined,
      garmentDes: garmentDes || undefined,
      useAutoMask,
      autoCrop,
      steps,
      seed,
      prompt,
      poseId,
      poseName,
      category,
      uploadKind,
      size,
      garmentImageDataUrl: garmentDataUrl || null,
      modelImageDataUrl: modelDataUrl || null,
      backgroundImageDataUrl: backgroundDataUrl || null,
      poseGuideDataUrl: poseGuideDataUrl || null,
      maskImageDataUrl: maskDataUrl || null,
    }),
  });

  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload?.error || payload?.message || `AI endpoint failed with HTTP ${res.status}`);
  }
  if (payload.imageDataUrl) {
    return {
      dataUrl: payload.imageDataUrl,
      maskedDataUrl: payload.maskedImageDataUrl || "",
      mimeType: payload.mimeType || "image/png",
      text: payload.text || "",
    };
  }
  if (payload.b64_json) {
    const mime = payload.mimeType || "image/png";
    return {
      dataUrl: `data:${mime};base64,${payload.b64_json}`,
      maskedDataUrl: payload.maskedImageDataUrl || "",
      mimeType: mime,
      text: payload.text || "",
    };
  }
  throw new Error("AI endpoint response did not contain imageDataUrl or b64_json.");
}

/**
 * Generates AI try-on images across multiple selected postures sequentially.
 */
export async function renderBatchAiTryOn({
  poses,
  promptParams,
  providerConfig,
  customPrompt = "",
  garmentDataUrl = "",
  modelDataUrl = "",
  backgroundDataUrl = "",
  maskDataUrl = "",
  idmOptions = {},
  getPoseGuideDataUrl = null,
  labelSlug = "ai-tryon",
  onProgress = null,
  fetchImpl = fetch,
}) {
  const results = [];
  const hasCustomOverride = Boolean(customPrompt && customPrompt.trim());
  const baseSeed = Number.isFinite(Number(idmOptions.seed)) ? Number(idmOptions.seed) : 42;
  const steps = Number.isFinite(Number(idmOptions.steps)) ? Number(idmOptions.steps) : 30;
  const useAutoMask = idmOptions.useAutoMask !== undefined ? Boolean(idmOptions.useAutoMask) : !maskDataUrl;
  const autoCrop = Boolean(idmOptions.autoCrop);

  for (let i = 0; i < poses.length; i++) {
    const pose = poses[i];
    if (onProgress) onProgress(i, poses.length, pose);

    const poseGuideDataUrl = getPoseGuideDataUrl ? getPoseGuideDataUrl(pose.id) : "";
    const prompt = hasCustomOverride
      ? applyCustomPromptForPose(customPrompt, pose, poses.length)
      : buildAiPrompt({
          ...promptParams,
          hasGarmentImage: Boolean(garmentDataUrl),
          hasModelImage: Boolean(modelDataUrl),
          hasBackgroundImage: Boolean(backgroundDataUrl),
          hasPoseGuide: Boolean(poseGuideDataUrl),
          poseId: pose.id,
          poseName: pose.name,
          customPoseText: pose.customText || "",
        });

    const garmentDes = hasCustomOverride
      ? parsePromptDirectives(customPrompt, promptParams).idmGarmentDes
      : buildIdmGarmentDescription(promptParams);

    const out = await generateSingleAiTryOn({
      ...providerConfig,
      prompt,
      garmentDes,
      useAutoMask,
      autoCrop,
      steps,
      seed: baseSeed + i,
      poseId: pose.id,
      poseName: pose.name,
      category: promptParams.category,
      uploadKind: promptParams.uploadKind,
      garmentDataUrl,
      modelDataUrl,
      backgroundDataUrl,
      poseGuideDataUrl,
      maskDataUrl,
      fetchImpl,
    });

    const ext = out.mimeType?.includes("jpeg") ? "jpg" : "png";
    const filename = `${labelSlug}_${pose.id}.${ext}`.replace(/[^a-z0-9_.-]+/gi, "-");

    results.push({
      id: `ai_${Date.now()}_${i}_${pose.id}`,
      mode: "ai",
      poseId: pose.id,
      poseName: pose.name,
      prompt,
      width: 1024,
      height: 1536,
      filename,
      dataUrl: out.dataUrl,
      maskedDataUrl: out.maskedDataUrl || "",
      note: out.text || "",
    });
  }
  return results;
}
