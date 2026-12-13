import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  applyCustomPromptForPose,
  buildAiPrompt,
  buildIdmGarmentDescription,
  callGeminiImageApi,
  callOpenAiImageApi,
  generateSingleAiTryOn,
  parsePromptDirectives,
  renderBatchAiTryOn,
} from "../src/aiTryOn.js";
import { createZipBytes, dataUrlToUint8Array } from "../src/exporter.js";

const TINY_PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const TINY_PNG_URL = `data:image/png;base64,${TINY_PNG_B64}`;

test("buildAiPrompt builds distinct fabric tailoring vs clothing preservation prompts with model/bg refs", () => {
  const fabricPrompt = buildAiPrompt({
    uploadKind: "fabric",
    category: "dress",
    hasGarmentImage: true,
    hasModelImage: true,
    hasBackgroundImage: true,
    hasPoseGuide: true,
    modelDesc: "editorial studio model",
    poseId: "walking",
    poseName: "Walking Pose",
  });
  assert.match(fabricPrompt, /Tailor a realistic Dress/);
  assert.match(fabricPrompt, /Fabric Reference/);
  assert.match(fabricPrompt, /Model Reference image/);
  assert.match(fabricPrompt, /Background Reference environment/);
  assert.match(fabricPrompt, /3D mannequin pose silhouette/);
  assert.match(fabricPrompt, /runway walking posture/i);

  const customPosePrompt = buildAiPrompt({
    uploadKind: "clothing",
    category: "tshirt",
    hasGarmentImage: true,
    hasModelImage: false,
    hasBackgroundImage: false,
    modelDesc: "athletic male model",
    backgroundDesc: "minimalist concrete gallery",
    customPoseText: "seated on wooden stool leaning forward",
  });
  assert.match(customPosePrompt, /exact T-shirt shown in the uploaded Garment Reference/);
  assert.match(customPosePrompt, /athletic male model/);
  assert.match(customPosePrompt, /minimalist concrete gallery/);
  assert.match(customPosePrompt, /seated on wooden stool leaning forward/);
});

test("callGeminiImageApi sends multimodal inlineData + TEXT/IMAGE responseModalities and extracts image", async () => {
  let capturedUrl = "";
  let capturedBody = null;
  const mockFetch = async (url, init) => {
    capturedUrl = url;
    capturedBody = JSON.parse(init.body);
    return {
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                { text: "Rendered lookbook shot." },
                { inlineData: { mimeType: "image/png", data: TINY_PNG_B64 } },
              ],
            },
          },
        ],
      }),
    };
  };

  const out = await callGeminiImageApi({
    apiKey: "test-key",
    model: "gemini-2.5-flash-image",
    prompt: "Test virtual try-on",
    images: [{ label: "Garment Reference:", dataUrl: TINY_PNG_URL }],
    fetchImpl: mockFetch,
  });

  assert.match(capturedUrl, /gemini-2\.5-flash-image:generateContent\?key=test-key/);
  assert.deepEqual(capturedBody.generationConfig.responseModalities, ["TEXT", "IMAGE"]);
  assert.equal(capturedBody.contents[0].parts.length, 3);
  assert.equal(out.dataUrl, TINY_PNG_URL);
  assert.equal(out.text, "Rendered lookbook shot.");
});

test("callOpenAiImageApi posts FormData when reference images are supplied and extracts b64_json", async () => {
  let capturedUrl = "";
  let capturedForm = null;
  const mockFetch = async (url, init) => {
    capturedUrl = url;
    capturedForm = init.body;
    return {
      ok: true,
      json: async () => ({ data: [{ b64_json: TINY_PNG_B64 }] }),
    };
  };

  const out = await callOpenAiImageApi({
    apiKey: "sk-test",
    prompt: "Wear this jacket in studio",
    images: [
      { label: "Garment:", dataUrl: TINY_PNG_URL },
      { label: "Model:", dataUrl: TINY_PNG_URL },
    ],
    fetchImpl: mockFetch,
  });

  assert.equal(capturedUrl, "https://api.openai.com/v1/images/edits");
  assert.ok(capturedForm instanceof FormData);
  // gpt-image-1 was shut down on 2026-10-23; the default must be a live model.
  assert.equal(capturedForm.get("model"), "gpt-image-2.6-sunburst");
  // GPT Image 2.x docs say to omit input_fidelity on edits.
  assert.equal(capturedForm.get("input_fidelity"), null);
  assert.equal(capturedForm.getAll("image[]").length, 2);
  assert.equal(out.dataUrl, TINY_PNG_URL);
});

test("buildAiPrompt puts the user's prompt first and demotes studio defaults below it", () => {
  const userPrompt = "a tall man walking on a beach at sunset, wearing white linen shorts";
  const prompt = buildAiPrompt({
    uploadKind: "clothing",
    category: "shirt",
    hasGarmentImage: true,
    modelDesc: "editorial fashion model, natural pose and realistic skin texture",
    backgroundId: "white_studio",
    styleDesc: "crisp 85mm studio fashion photography",
    userPrompt,
    poseId: "front_standing",
  });
  const lines = prompt.split("\n");
  const idx = (re) => lines.findIndex((l) => re.test(l));

  const userIdx = idx(/^USER REQUEST \(highest priority/);
  const garmentIdx = idx(/^GARMENT FIDELITY:/);
  const defaultsIdx = idx(/^DEFAULTS — apply each line below only where the USER REQUEST does not already specify it:/);
  const modelIdx = idx(/^MODEL:/);
  const bgIdx = idx(/^BACKGROUND & LIGHTING:/);
  const poseIdx = idx(/^POSTURE:/);

  assert.ok(userIdx === 1, `USER REQUEST should be the 2nd line, got ${userIdx}`);
  assert.ok(lines[userIdx].includes(userPrompt));
  assert.ok(garmentIdx > userIdx);
  // Every studio default sits under the DEFAULTS header so it cannot contradict the user
  assert.ok(defaultsIdx > garmentIdx);
  for (const [name, i] of [["MODEL", modelIdx], ["BACKGROUND", bgIdx], ["POSTURE", poseIdx]]) {
    assert.ok(i > defaultsIdx, `${name} default must come after the DEFAULTS header`);
  }
  assert.doesNotMatch(prompt, /ADDITIONAL USER DIRECTION/);
  assert.doesNotMatch(prompt, /studio photography quality/);

  // Garment must be reproduced 1:1 unless the user explicitly asks to change it
  assert.match(prompt, /exact Shirt shown in the uploaded Garment Reference/);
  assert.match(prompt, /Unless the USER REQUEST explicitly asks to change the garment itself, reproduce it 1:1/);
  assert.match(prompt, /no hue, saturation or brightness shift/);
  assert.match(prompt, /logo and text with the same placement, scale, orientation and spelling/);
  assert.match(prompt, /transfer only the garment itself/);
});

test("buildAiPrompt without a user prompt has no USER REQUEST or DEFAULTS header", () => {
  const prompt = buildAiPrompt({ uploadKind: "clothing", category: "tshirt", hasGarmentImage: true });
  assert.doesNotMatch(prompt, /USER REQUEST/);
  assert.doesNotMatch(prompt, /^DEFAULTS/m);
  assert.match(prompt, /^GARMENT FIDELITY: Dress the model in the exact T-shirt.* Reproduce it 1:1/m);
  assert.match(prompt, /^MODEL: /m);
  assert.match(prompt, /^POSTURE: /m);
});

test("multi-pose custom prompt still swaps the POSTURE line of a user-prompted build", () => {
  const built = buildAiPrompt({
    category: "hoodie",
    userPrompt: "woman in a snowy park",
    poseId: "front_standing",
  });
  const swapped = applyCustomPromptForPose(built, { id: "walking", name: "Walking Pose" }, 3);
  assert.match(swapped, /^POSTURE: dynamic full-body fashion runway walking posture/m);
  assert.doesNotMatch(swapped, /front-facing standing studio posture/);
  assert.match(swapped, /^USER REQUEST .*woman in a snowy park/m);
});

test("renderBatchAiTryOn generates multiple pose outputs compatible with ZIP packaging", async () => {
  const seenPrompts = [];
  const mockFetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    seenPrompts.push(body.prompt);
    return {
      ok: true,
      json: async () => ({
        imageDataUrl: TINY_PNG_URL,
        mimeType: "image/png",
      }),
    };
  };

  const shots = await renderBatchAiTryOn({
    poses: [
      { id: "front_standing", name: "Front Standing" },
      { id: "walking", name: "Walking Pose" },
      { id: "custom_pose", name: "Custom Posture", customText: "hands in pockets" },
    ],
    promptParams: {
      uploadKind: "clothing",
      category: "hoodie",
      modelDesc: "studio model",
      backgroundId: "white_studio",
      styleDesc: "editorial",
      userPrompt: "",
    },
    providerConfig: { provider: "proxy", model: "gemini-2.5-flash-image" },
    garmentDataUrl: TINY_PNG_URL,
    labelSlug: "ai_hoodie",
    fetchImpl: mockFetch,
  });

  assert.equal(shots.length, 3);
  assert.equal(seenPrompts.length, 3);
  assert.match(seenPrompts[2], /hands in pockets/);

  const zipBytes = createZipBytes(
    shots.map((s) => ({ name: s.filename, data: dataUrlToUint8Array(s.dataUrl) }))
  );
  // ZIP PK\x03\x04 magic signature
  assert.equal(zipBytes[0], 0x50);
  assert.equal(zipBytes[1], 0x4b);
  assert.equal(zipBytes[2], 0x03);
  assert.equal(zipBytes[3], 0x04);
});

test("server.py handles /api/ai-status, /api/ai-tryon 503 when unconfigured, and multipart encoding", () => {
  const out = execFileSync(
    "python3",
    [
      "-B",
      "-c",
      `
import io, json, server

class FakeHandler(server.StudioHandler):
    def __init__(self, path, method="GET", body=b""):
        self.path = path
        self.command = method
        self.request_version = "HTTP/1.1"
        self.headers = {"Content-Length": str(len(body))}
        self.rfile = io.BytesIO(body)
        self.wfile = io.BytesIO()
        self.status_code = None
    def send_response(self, code, message=None):
        self.status_code = code
    def send_header(self, k, v):
        pass
    def end_headers(self):
        pass

h1 = FakeHandler("/api/ai-status", "GET")
h1.do_GET()
assert h1.status_code == 200
status_json = json.loads(h1.wfile.getvalue().decode("utf-8"))
assert "gemini" in status_json and "openai" in status_json

payload = json.dumps({"provider": "proxy", "prompt": "test"}).encode("utf-8")
h2 = FakeHandler("/api/ai-tryon", "POST", payload)
h2.do_POST()
assert h2.status_code == 503
err_json = json.loads(h2.wfile.getvalue().decode("utf-8"))
assert "GEMINI_API_KEY" in err_json["error"]

mime, b64 = server.split_data_url("data:image/png;base64,QUJD")
assert mime == "image/png" and b64 == "QUJD"
boundary, mp = server.encode_multipart({"model": "gpt-image-1"}, [("image", "a.png", "image/png", b"PNG")])
assert boundary.encode() in mp and b"gpt-image-1" in mp

# Proxy sends the browser's default Gemini ID even when the server routes to OpenAI
import os
os.environ.pop("OPENAI_IMAGE_MODEL", None)
os.environ.pop("GEMINI_IMAGE_MODEL", None)
oa = ("gpt-image", "chatgpt-image", "dall-e")
assert server.pick_model({"model": "gemini-2.5-flash-image"}, oa, "OPENAI_IMAGE_MODEL", "gpt-image-2.6-sunburst") == "gpt-image-2.6-sunburst"
assert server.pick_model({"model": "gpt-image-2.6-flare"}, oa, "OPENAI_IMAGE_MODEL", "gpt-image-2.6-sunburst") == "gpt-image-2.6-flare"
assert server.pick_model({}, oa, "OPENAI_IMAGE_MODEL", "gpt-image-2.6-sunburst") == "gpt-image-2.6-sunburst"
assert server.pick_model({"model": "gpt-image-2.6-flare"}, ("gemini",), "GEMINI_IMAGE_MODEL", "gemini-2.5-flash-image") == "gemini-2.5-flash-image"
assert server.pick_model({"model": "gemini-3-pro-image"}, ("gemini",), "GEMINI_IMAGE_MODEL", "gemini-2.5-flash-image") == "gemini-3-pro-image"
print("OK")
`,
    ],
    { encoding: "utf-8" }
  ).trim();
assert.equal(out, "OK");
});

test("generateSingleAiTryOn posts idm_vton payload and server.py reports hf status", async () => {
  let postedBody = null;
  const mockFetch = async (_url, init) => {
    postedBody = JSON.parse(init.body);
    return {
      ok: true,
      json: async () => ({ imageDataUrl: TINY_PNG_URL, mimeType: "image/png", text: "IDM-VTON" }),
    };
  };
  const res = await generateSingleAiTryOn({
    provider: "idm_vton",
    model: "yisol/IDM-VTON",
    garmentDes: "Blue velvet wrap top",
    prompt: "Wear blue top",
    garmentDataUrl: TINY_PNG_URL,
    modelDataUrl: TINY_PNG_URL,
    fetchImpl: mockFetch,
  });
  assert.equal(postedBody.provider, "idm_vton");
  assert.equal(postedBody.garmentDes, "Blue velvet wrap top");
  assert.equal(res.dataUrl, TINY_PNG_URL);

  const out = execFileSync(
    "python3",
    [
      "-B",
      "-c",
      `
import io, json, os, server
class FakeHandler(server.StudioHandler):
    def __init__(self, path, method="GET", body=b""):
        self.path = path
        self.command = method
        self.request_version = "HTTP/1.1"
        self.headers = {"Content-Length": str(len(body))}
        self.rfile = io.BytesIO(body)
        self.wfile = io.BytesIO()
        self.status_code = None
    def send_response(self, code, message=None):
        self.status_code = code
    def send_header(self, k, v):
        pass
    def end_headers(self):
        pass

h1 = FakeHandler("/api/ai-status", "GET")
h1.do_GET()
sj = json.loads(h1.wfile.getvalue().decode("utf-8"))
assert "hf" in sj

os.environ.pop("HF_TOKEN", None)
h2 = FakeHandler("/api/ai-tryon", "POST", json.dumps({"provider": "idm_vton"}).encode("utf-8"))
h2.do_POST()
assert h2.status_code == 400
print("OK")
`,
    ],
    { encoding: "utf-8" }
  ).trim();
  assert.equal(out, "OK");
});

test("buildIdmGarmentDescription strips photography boilerplate and preserves category semantics", async () => {
  const shirtDes = buildIdmGarmentDescription({
    uploadKind: "clothing",
    category: "shirt",
    userPrompt: "powder blue oxford cotton",
  });
  assert.equal(shirtDes, "long sleeve button-down shirt, powder blue oxford cotton");

  let capturedDes = "";
  const shots = await renderBatchAiTryOn({
    poses: [{ id: "front_standing", name: "Front Standing" }],
    promptParams: {
      uploadKind: "clothing",
      category: "shirt",
      modelDesc: "editorial model",
      backgroundId: "white_studio",
      styleDesc: "crisp 85mm studio fashion photography, balanced natural lighting",
      userPrompt: "",
    },
    providerConfig: { provider: "idm_vton", model: "yisol/IDM-VTON" },
    garmentDataUrl: TINY_PNG_URL,
    modelDataUrl: TINY_PNG_URL,
    fetchImpl: async (_url, init) => {
      capturedDes = JSON.parse(init.body).garmentDes;
      return { ok: true, json: async () => ({ imageDataUrl: TINY_PNG_URL, mimeType: "image/png" }) };
    },
  });
  assert.equal(shots.length, 1);
  assert.equal(capturedDes, "long sleeve button-down shirt");
});

test("editable customPrompt overrides both prompt and IDM-VTON garmentDes cleanly", async () => {
  const single = applyCustomPromptForPose("Put this linen shirt on a surfer at dusk", { id: "walking", name: "Walking Pose" }, 1);
  assert.equal(single, "Put this linen shirt on a surfer at dusk");

  const multiReplaced = applyCustomPromptForPose(
    "Studio fashion shot\nPOSTURE: front facing\nClean background",
    { id: "hand_on_hip", name: "Hand-on-Hip Pose" },
    2
  );
  assert.match(multiReplaced, /three-quarter standing posture with one hand resting naturally on the hip/);
  assert.doesNotMatch(multiReplaced, /POSTURE: front facing/);

  const capturedBodies = [];
  await renderBatchAiTryOn({
    poses: [
      { id: "front_standing", name: "Front Standing" },
      { id: "walking", name: "Walking Pose" },
    ],
    promptParams: { category: "shirt", uploadKind: "clothing" },
    providerConfig: { provider: "idm_vton", model: "yisol/IDM-VTON" },
    customPrompt: "oversized striped poplin shirt with rolled sleeves",
    garmentDataUrl: TINY_PNG_URL,
    modelDataUrl: TINY_PNG_URL,
    fetchImpl: async (_url, init) => {
      capturedBodies.push(JSON.parse(init.body));
      return { ok: true, json: async () => ({ imageDataUrl: TINY_PNG_URL, mimeType: "image/png" }) };
    },
  });
  assert.equal(capturedBodies.length, 2);
  assert.equal(capturedBodies[0].garmentDes, "oversized striped poplin shirt with rolled sleeves");
  assert.match(capturedBodies[0].prompt, /^oversized striped poplin shirt with rolled sleeves/);
  assert.match(capturedBodies[1].prompt, /runway walking posture/);

  const htmlPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../fitting-room/index.html");
  const html = fs.readFileSync(htmlPath, "utf-8");
  assert.match(html, /<textarea[^>]+id="aiLivePromptPreview"/);
  assert.match(html, /id="aiResetPromptBtn"/);
  assert.match(html, /id="aiFallbackGenderSelect"/);
  assert.match(html, /id="aiFallbackBottomSelect"/);
});

test("parsePromptDirectives extracts male/female model, shorts/bottoms, backdrop, and clean IDM garment text", () => {
  const maleShorts = parsePromptDirectives(
    "long sleeve button-down shirt give me male model in different pose and i want the pant like short type",
    { category: "shirt", uploadKind: "clothing" }
  );
  assert.equal(maleShorts.gender, "male");
  assert.equal(maleShorts.bottom, "tpl_shorts");
  assert.equal(maleShorts.fullBody, true);
  assert.equal(maleShorts.idmGarmentDes, "long sleeve button-down shirt");

  const shortSleeve = parsePromptDirectives("short sleeve cotton crew neck t-shirt", {
    category: "tshirt",
    uploadKind: "clothing",
  });
  assert.equal(shortSleeve.bottom, null);
  assert.equal(shortSleeve.gender, null);
  assert.equal(shortSleeve.idmGarmentDes, "short sleeve cotton crew neck t-shirt");

  const femaleOutdoor = parsePromptDirectives("blue silk shirt for female model with pleated skirt outdoor daylight", {
    category: "shirt",
    uploadKind: "clothing",
  });
  assert.equal(femaleOutdoor.gender, "female");
  assert.equal(femaleOutdoor.bottom, "tpl_skirt");
  assert.equal(femaleOutdoor.backgroundId, "outdoor");
  assert.equal(femaleOutdoor.fullBody, true);
});

test("server.py surfaces detailed ZeroGPU error from Gradio /queue/data instead of null", () => {
  const out = execFileSync(
    "python3",
    [
      "-B",
      "-c",
      `
import io, json, server

class FakeResp(io.BytesIO):
    def __init__(self, data: bytes, headers=None):
        super().__init__(data)
        self.headers = headers or {}
    def __enter__(self): return self
    def __exit__(self, *a): pass

def fake_urlopen(req, timeout=30):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    if url.endswith("/upload"):
        return FakeResp(b'["/tmp/img.png"]')
    if url.endswith("/config"):
        return FakeResp(json.dumps({"dependencies": [{"id": 2, "api_name": "tryon", "targets": [[25, "click"]]}]}).encode())
    if url.endswith("/queue/join"):
        return FakeResp(b'{"event_id":"ev1"}')
    if "/queue/data" in url:
        sse = b'data: {"msg":"process_completed","output":{"error":"You have exceeded your free ZeroGPU quota"},"success":false}\\n\\n'
        return FakeResp(sse)
    raise AssertionError("Unexpected URL: " + url)

orig = server.urllib.request.urlopen
server.urllib.request.urlopen = fake_urlopen
try:
    try:
        server.call_idm_vton_space({
            "garmentImageDataUrl": "data:image/png;base64,QUJD",
            "modelImageDataUrl": "data:image/png;base64,QUJD",
            "garmentDes": "shirt",
        }, "hf_test")
        raise AssertionError("Expected RuntimeError")
    except RuntimeError as e:
        assert "exceeded your free ZeroGPU quota" in str(e), str(e)
        print("OK")
finally:
    server.urllib.request.urlopen = orig
`,
    ],
    { encoding: "utf-8" }
  ).trim();
  assert.equal(out, "OK");
});

test("IDM-VTON pipeline forwards manual mask layers, autoCrop, steps, seed and extracts maskedImageDataUrl + Replicate mapping", async () => {
  let capturedPayload = null;
  const shots = await renderBatchAiTryOn({
    poses: [{ id: "front_standing", name: "Front Standing" }],
    promptParams: { category: "shirt", uploadKind: "clothing" },
    providerConfig: { provider: "idm_vton", model: "yisol/IDM-VTON" },
    garmentDataUrl: TINY_PNG_URL,
    modelDataUrl: TINY_PNG_URL,
    maskDataUrl: TINY_PNG_URL,
    idmOptions: { useAutoMask: false, autoCrop: true, steps: 34, seed: 777 },
    fetchImpl: async (_url, init) => {
      capturedPayload = JSON.parse(init.body);
      return {
        ok: true,
        json: async () => ({
          imageDataUrl: TINY_PNG_URL,
          maskedImageDataUrl: "data:image/png;base64,TUFTaw==",
          mimeType: "image/png",
        }),
      };
    },
  });
  assert.equal(capturedPayload.useAutoMask, false);
  assert.equal(capturedPayload.autoCrop, true);
  assert.equal(capturedPayload.steps, 34);
  assert.equal(capturedPayload.seed, 777);
  assert.equal(capturedPayload.maskImageDataUrl, TINY_PNG_URL);
  assert.equal(shots[0].maskedDataUrl, "data:image/png;base64,TUFTaw==");

  const out = execFileSync(
    "python3",
    [
      "-B",
      "-c",
      `
import io, json, server

assert server.map_category_for_idm_vton("shirt") == "upper_body"
assert server.map_category_for_idm_vton("jeans") == "lower_body"
assert server.map_category_for_idm_vton("dress") == "dresses"

seen_join = None
class FakeResp(io.BytesIO):
    def __init__(self, data: bytes, headers=None):
        super().__init__(data)
        self.headers = headers or {"Content-Type": "image/png"}
    def __enter__(self): return self
    def __exit__(self, *a): pass

def fake_urlopen(req, timeout=30):
    global seen_join
    url = req.full_url if hasattr(req, "full_url") else str(req)
    if url.endswith("/upload"):
        return FakeResp(b'["/tmp/uploaded.png"]')
    if url.endswith("/config"):
        return FakeResp(json.dumps({"dependencies": [{"id": 2, "api_name": "tryon", "targets": [[25, "click"]]}]}).encode())
    if url.endswith("/queue/join"):
        seen_join = json.loads(req.data.decode("utf-8"))
        return FakeResp(b'{"event_id":"ev2"}')
    if "/queue/data" in url:
        sse = b'data: {"msg":"process_completed","output":{"data":[{"path":"/tmp/out.png"},{"path":"/tmp/mask.png"}]},"success":true}\\n\\n'
        return FakeResp(sse)
    if "/file=/tmp/out.png" in url:
        return FakeResp(b"OUTBYTES")
    if "/file=/tmp/mask.png" in url:
        return FakeResp(b"MASKBYTES")
    if url.endswith("/v1/predictions"):
        return FakeResp(json.dumps({"status": "succeeded", "output": ["https://rep.test/res.png"]}).encode())
    if url == "https://rep.test/res.png":
        return FakeResp(b"REPRES")
    raise AssertionError("Unexpected URL: " + url)

orig = server.urllib.request.urlopen
server.urllib.request.urlopen = fake_urlopen
try:
    res = server.call_idm_vton_space({
        "garmentImageDataUrl": "data:image/png;base64,QUJD",
        "modelImageDataUrl": "data:image/png;base64,QUJD",
        "maskImageDataUrl": "data:image/png;base64,QUJD",
        "useAutoMask": False,
        "autoCrop": False,
        "steps": 28,
        "seed": 99,
        "garmentDes": "blue shirt",
    }, "hf_test")
    assert seen_join["data"][0]["layers"][0]["path"] == "/tmp/uploaded.png"
    assert seen_join["data"][3] is False
    assert seen_join["data"][4] is False
    assert seen_join["data"][5] == 28
    assert seen_join["data"][6] == 99
    assert "imageDataUrl" in res and res["maskedImageDataUrl"].startswith("data:image/png;base64,")

    rep = server.call_replicate_idm_vton({
        "garmentImageDataUrl": "data:image/png;base64,QUJD",
        "modelImageDataUrl": "data:image/png;base64,QUJD",
        "category": "jeans",
        "garmentDes": "indigo jeans",
    }, "r8_test")
    assert rep["imageDataUrl"].startswith("data:image/png;base64,")
    assert "lower_body" in rep["text"]

    # Large file (>200KB) uploads cleanly via /v1/files
    big_b64 = __import__("base64").b64encode(b"A" * 210_000).decode("ascii")
    called_files = False
    def fake_urlopen_big(req, timeout=30):
        global called_files
        url = req.full_url if hasattr(req, "full_url") else str(req)
        if url.endswith("/v1/files"):
            called_files = True
            return FakeResp(json.dumps({"urls": {"get": "https://api.replicate.com/v1/files/abc"}}).encode())
        return fake_urlopen(req, timeout)
    server.urllib.request.urlopen = fake_urlopen_big
    assert server.upload_replicate_file("data:image/png;base64," + big_b64, "human", "r8_test") == "https://api.replicate.com/v1/files/abc"
    assert called_files
    print("OK")
finally:
    server.urllib.request.urlopen = orig
`,
    ],
    { encoding: "utf-8" }
  ).trim();
  assert.equal(out, "OK");

  const htmlPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../fitting-room/index.html");
  const html = fs.readFileSync(htmlPath, "utf-8");
  for (const id of [
    "aiBrushCanvas",
    "aiIdmAutoMaskChk",
    "aiIdmAutoCropChk",
    "aiIdmUseRawGarmentChk",
    "aiIdmStepsSlider",
    "aiIdmSeedInput",
    "aiBoardGrid",
    "aiSlotMaskedPrev",
    "aiSlotOutputPrev",
    "aiQuickDownloadOutBtn",
    "switchToAiIdmBtn",
    "posePreset1Btn",
    "modalToggleMaskBtn",
  ]) {
    assert.match(html, new RegExp(`id="${id}"`), `Missing #${id}`);
  }

  const tankDes = buildIdmGarmentDescription({
    uploadKind: "clothing",
    category: "tshirt",
    profile: { hemStyle: "waist", sleeveStyle: "sleeveless", neckStyle: "scoop" },
  });
  assert.equal(tankDes, "sleeveless scoop neck tank top");
  const cropStraplessDes = buildIdmGarmentDescription({
    uploadKind: "clothing",
    category: "tshirt",
    profile: { hemStyle: "crop", sleeveStyle: "sleeveless", neckStyle: "strapless" },
  });
  assert.equal(cropStraplessDes, "cropped strapless tube top");
});
