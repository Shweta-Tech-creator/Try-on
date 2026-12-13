#!/usr/bin/env python3
"""Optional zero-dependency local web server & AI Try-On proxy for Virtual Try-On.

Drop-in replacement for `python3 -m http.server 8000` that also serves:
  - GET  /api/ai-status : reports configured server-side AI providers
  - POST /api/ai-tryon  : forwards multimodal AI try-on requests to Gemini, OpenAI,
                          or an upstream custom REST service using env credentials.

Environment variables (set whichever provider you want to use server-side):
  GEMINI_API_KEY       - Google Gemini API key (default model: gemini-2.5-flash-image)
  OPENAI_API_KEY       - OpenAI API key (default model: gpt-image-2.6-sunburst; gpt-image-1 was shut down 2026-10-23)
  AI_CUSTOM_ENDPOINT   - Optional custom HTTP endpoint accepting JSON try-on payloads
  PORT                 - Port to listen on (default: 8000)

Usage:
  GEMINI_API_KEY=your_key python3 server.py
"""

from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import base64
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid


def split_data_url(data_url: str):
    m = re.match(r"^data:([^;]+);base64,(.+)$", data_url or "", re.IGNORECASE | re.DOTALL)
    if not m:
        raise ValueError("Invalid base64 image data URL")
    return m.group(1), m.group(2)


def pick_model(body: dict, prefixes: tuple, env_name: str, default: str) -> str:
    """Uses the client's model ID only if it belongs to this provider.

    The browser's "Local Server Proxy" sends whatever is in its Model ID box (default
    gemini-2.5-flash-image) even when the server routes to OpenAI, so a foreign ID must
    fall back to the server default instead of being forwarded and rejected.
    """
    requested = (body.get("model") or "").strip()
    if requested and requested.lower().startswith(prefixes):
        return requested
    return os.environ.get(env_name, default)


def call_gemini(body: dict, api_key: str):
    model = pick_model(body, ("gemini",), "GEMINI_IMAGE_MODEL", "gemini-2.5-flash-image")
    parts = [{"text": body["prompt"]}]
    refs = [
        ("Garment / Fabric Reference:", body.get("garmentImageDataUrl")),
        ("Model Reference:", body.get("modelImageDataUrl")),
        ("Background Scene Reference:", body.get("backgroundImageDataUrl")),
        ("3D Posture Guide:", body.get("poseGuideDataUrl")),
    ]
    for label, durl in refs:
        if durl:
            mime, b64 = split_data_url(durl)
            parts.append({"text": label})
            parts.append({"inlineData": {"mimeType": mime, "data": b64}})

    url = f"https://generativelanguage.googleapis.com/v1beta/models/{urllib.parse.quote(model)}:generateContent?key={urllib.parse.quote(api_key)}"
    req = urllib.request.Request(
        url,
        data=json.dumps({
            "contents": [{"parts": parts}],
            "generationConfig": {"responseModalities": ["TEXT", "IMAGE"]},
        }).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=120) as resp:
        payload = json.loads(resp.read().decode("utf-8"))

    text_note = ""
    for part in payload.get("candidates", [{}])[0].get("content", {}).get("parts", []):
        if "text" in part:
            text_note += part["text"]
        inline = part.get("inlineData") or part.get("inline_data")
        if inline and inline.get("data"):
            mime = inline.get("mimeType") or inline.get("mime_type") or "image/png"
            return {
                "imageDataUrl": f"data:{mime};base64,{inline['data']}",
                "mimeType": mime,
                "text": text_note.strip(),
            }
    raise RuntimeError(text_note or "Gemini returned no image output")


def encode_multipart(fields: dict, files: list):
    boundary = f"----VTOBoundary{uuid.uuid4().hex}"
    chunks = []
    for k, v in fields.items():
        chunks.append(f"--{boundary}\r\n".encode("utf-8"))
        chunks.append(f'Content-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode("utf-8"))
    for field_name, filename, mime, raw_bytes in files:
        chunks.append(f"--{boundary}\r\n".encode("utf-8"))
        chunks.append(
            f'Content-Disposition: form-data; name="{field_name}"; filename="{filename}"\r\n'
            f"Content-Type: {mime}\r\n\r\n".encode("utf-8")
        )
        chunks.append(raw_bytes)
        chunks.append(b"\r\n")
    chunks.append(f"--{boundary}--\r\n".encode("utf-8"))
    return boundary, b"".join(chunks)


def call_openai(body: dict, api_key: str):
    model = pick_model(body, ("gpt-image", "chatgpt-image", "dall-e"), "OPENAI_IMAGE_MODEL", "gpt-image-2.6-sunburst")
    size = body.get("size") or "1024x1536"
    refs = [
        body.get("garmentImageDataUrl"),
        body.get("modelImageDataUrl"),
        body.get("backgroundImageDataUrl"),
        body.get("poseGuideDataUrl"),
    ]
    valid_refs = [r for r in refs if r]

    if valid_refs:
        files = []
        field_name = "image[]" if len(valid_refs) > 1 else "image"
        for i, durl in enumerate(valid_refs):
            mime, b64 = split_data_url(durl)
            ext = "jpg" if "jpeg" in mime else "png"
            files.append((field_name, f"ref_{i}.{ext}", mime, base64.b64decode(b64)))
        boundary, data = encode_multipart(
            {"model": model, "prompt": body["prompt"], "size": size},
            files,
        )
        req = urllib.request.Request(
            "https://api.openai.com/v1/images/edits",
            data=data,
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": f"multipart/form-data; boundary={boundary}",
            },
            method="POST",
        )
    else:
        req = urllib.request.Request(
            "https://api.openai.com/v1/images/generations",
            data=json.dumps({"model": model, "prompt": body["prompt"], "size": size}).encode("utf-8"),
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
            },
            method="POST",
        )

    with urllib.request.urlopen(req, timeout=120) as resp:
        payload = json.loads(resp.read().decode("utf-8"))
    item = (payload.get("data") or [{}])[0]
    if "b64_json" in item:
        return {
            "imageDataUrl": f"data:image/png;base64,{item['b64_json']}",
            "mimeType": "image/png",
            "text": "",
        }
    if "url" in item:
        return {"imageDataUrl": item["url"], "mimeType": "image/png", "text": ""}
    raise RuntimeError("OpenAI returned no image data")


def upload_gradio_file(space_url: str, data_url: str, stem: str, hf_token: str = "") -> str:
    """Uploads a base64 image data URL to a Gradio Space /upload endpoint and returns its temp path."""
    mime, b64 = split_data_url(data_url)
    ext = "jpg" if "jpeg" in mime else ("webp" if "webp" in mime else "png")
    filename = stem if "." in stem else f"{stem}.{ext}"
    raw_bytes = base64.b64decode(b64)
    boundary, payload = encode_multipart({}, [("files", filename, mime, raw_bytes)])
    headers = {
        "Content-Type": f"multipart/form-data; boundary={boundary}",
        "User-Agent": "Mozilla/5.0",
    }
    if hf_token:
        headers["Authorization"] = f"Bearer {hf_token}"
    req = urllib.request.Request(f"{space_url}/upload", data=payload, headers=headers, method="POST")
    with urllib.request.urlopen(req, timeout=45) as resp:
        uploaded = json.loads(resp.read().decode("utf-8"))
    if not uploaded or not isinstance(uploaded, list):
        raise RuntimeError("IDM-VTON Space upload returned no file path")
    return uploaded[0]


def call_idm_vton_space(body: dict, hf_token: str):
    """Runs IDM-VTON via Hugging Face Space (yisol/IDM-VTON Gradio 4 REST/SSE API) using stdlib only."""
    space_model = (body.get("model") or "yisol/IDM-VTON").strip()
    if "/" in space_model and not space_model.startswith("http"):
        owner, repo = space_model.split("/", 1)
        subdomain = re.sub(r"[^a-z0-9-]+", "-", f"{owner}-{repo}".lower()).strip("-")
        space_url = f"https://{subdomain}.hf.space"
    elif space_model.startswith("http"):
        space_url = space_model.rstrip("/")
    else:
        space_url = "https://yisol-idm-vton.hf.space"

    garment_durl = body.get("garmentImageDataUrl")
    human_durl = body.get("modelImageDataUrl") or body.get("poseGuideDataUrl")
    if not garment_durl:
        raise ValueError("IDM-VTON requires a garment photo in Step 1.")
    if not human_durl:
        raise ValueError("IDM-VTON requires a person photo in Step 4 (or enable the 3D mannequin pose silhouette).")

    garm_path = upload_gradio_file(space_url, garment_durl, "garment", hf_token)
    human_path = upload_gradio_file(space_url, human_durl, "person", hf_token)

    garment_des = (body.get("garmentDes") or body.get("prompt") or body.get("category") or "clothing item").strip()
    mask_durl = body.get("maskImageDataUrl")
    use_auto_mask = bool(body.get("useAutoMask", not bool(mask_durl)))
    auto_crop = bool(body.get("autoCrop", False))
    denoise_steps = max(20, min(40, int(body.get("steps", 30))))
    seed = int(body.get("seed", 42))

    layers = []
    if not use_auto_mask and mask_durl:
        mask_path = upload_gradio_file(space_url, mask_durl, "mask", hf_token)
        layers.append({"path": mask_path, "meta": {"_type": "gradio.FileData"}})
    elif not use_auto_mask and not mask_durl:
        # Fallback safely to auto-mask if manual mask was selected with no brush strokes
        use_auto_mask = True

    input_data = [
        {
            "background": {"path": human_path, "meta": {"_type": "gradio.FileData"}},
            "layers": layers,
            "composite": None,
        },
        {
            "path": garm_path,
            "meta": {"_type": "gradio.FileData"},
        },
        garment_des,
        use_auto_mask,
        auto_crop,
        denoise_steps,
        seed,
    ]
    base_headers = {"User-Agent": "Mozilla/5.0"}
    if hf_token:
        base_headers["Authorization"] = f"Bearer {hf_token}"

    out_data = None
    # Prefer /queue/join + /queue/data because /call/tryon hides ZeroGPU quota errors as `data: null`
    fn_index, trigger_id = 2, 25
    try:
        cfg_req = urllib.request.Request(f"{space_url}/config", headers=base_headers)
        with urllib.request.urlopen(cfg_req, timeout=15) as cfg_resp:
            cfg = json.loads(cfg_resp.read().decode("utf-8"))
        for idx, dep in enumerate(cfg.get("dependencies") or []):
            if dep.get("api_name") == "tryon":
                fn_index = dep.get("id") if isinstance(dep.get("id"), int) else idx
                targets = dep.get("targets") or []
                if targets and isinstance(targets[0], list) and isinstance(targets[0][0], int):
                    trigger_id = targets[0][0]
                break
    except Exception:
        pass

    session_hash = uuid.uuid4().hex[:12]
    used_queue = False
    try:
        join_payload = {
            "data": input_data,
            "event_data": None,
            "fn_index": fn_index,
            "trigger_id": trigger_id,
            "session_hash": session_hash,
        }
        q_req = urllib.request.Request(
            f"{space_url}/queue/join",
            data=json.dumps(join_payload).encode("utf-8"),
            headers={**base_headers, "Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(q_req, timeout=30) as q_resp:
            q_ev = json.loads(q_resp.read().decode("utf-8"))
        if q_ev.get("event_id"):
            used_queue = True
            q_sse_req = urllib.request.Request(
                f"{space_url}/queue/data?session_hash={urllib.parse.quote(session_hash)}",
                headers=base_headers,
            )
            with urllib.request.urlopen(q_sse_req, timeout=180) as q_sse:
                for raw_line in q_sse:
                    line = raw_line.decode("utf-8", errors="replace").rstrip("\r\n")
                    if not line.startswith("data:"):
                        continue
                    raw_json = line[5:].strip()
                    if not raw_json:
                        continue
                    try:
                        msg = json.loads(raw_json)
                    except Exception:
                        continue
                    if msg.get("msg") in ("process_completed", "unexpected_error"):
                        output = msg.get("output") or {}
                        if not msg.get("success", False):
                            err_text = str(output.get("error") or msg.get("message") or "Inference failed / ZeroGPU quota busy").strip().strip("'\"")
                            raise RuntimeError(f"IDM-VTON Space error: {err_text}")
                        out_data = output.get("data")
                        break
    except urllib.error.HTTPError as http_err:
        if http_err.code not in (404, 405):
            raise

    if not used_queue:
        call_payload = {"data": input_data}
        req = urllib.request.Request(
            f"{space_url}/call/tryon",
            data=json.dumps(call_payload).encode("utf-8"),
            headers={**base_headers, "Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=30) as resp:
            ev = json.loads(resp.read().decode("utf-8"))
        event_id = ev.get("event_id")
        if not event_id:
            raise RuntimeError("IDM-VTON Space did not return an event_id")

        sse_req = urllib.request.Request(f"{space_url}/call/tryon/{urllib.parse.quote(event_id)}", headers=base_headers)
        last_event = ""
        with urllib.request.urlopen(sse_req, timeout=180) as sse_resp:
            for raw_line in sse_resp:
                line = raw_line.decode("utf-8", errors="replace").rstrip("\r\n")
                if line.startswith("event:"):
                    last_event = line[6:].strip()
                elif line.startswith("data:"):
                    data_str = line[5:].strip()
                    if last_event == "error":
                        detail = "Free ZeroGPU daily quota exceeded or Space failed (empty error)" if data_str in ("", "null") else data_str
                        raise RuntimeError(f"IDM-VTON Space error: {detail}")
                    if last_event == "complete":
                        out_data = json.loads(data_str)
                        break

    if not out_data or not isinstance(out_data, list):
        raise RuntimeError("IDM-VTON Space finished without image output (ZeroGPU queue may have timed out).")

    def download_gradio_item(item_obj):
        url = item_obj.get("url") if isinstance(item_obj, dict) else (item_obj if isinstance(item_obj, str) else None)
        if not url and isinstance(item_obj, dict) and item_obj.get("path"):
            url = f"{space_url}/file={item_obj['path']}"
        if url and url.startswith("/"):
            url = f"{space_url}{url}"
        if not url:
            return None, None
        ireq = urllib.request.Request(url, headers=base_headers)
        with urllib.request.urlopen(ireq, timeout=60) as iresp:
            raw_b = iresp.read()
            m_type = (iresp.headers.get("Content-Type") or "").split(";")[0].strip()
        if not m_type.startswith("image/"):
            m_type = "image/jpeg" if url.lower().endswith((".jpg", ".jpeg")) else "image/png"
        return f"data:{m_type};base64,{base64.b64encode(raw_b).decode('ascii')}", m_type

    img_data_url, mime = download_gradio_item(out_data[0])
    if not img_data_url:
        raise RuntimeError("IDM-VTON output did not contain an image URL")

    masked_data_url = ""
    if len(out_data) > 1 and out_data[1]:
        try:
            masked_data_url, _ = download_gradio_item(out_data[1])
        except Exception:
            masked_data_url = ""

    return {
        "imageDataUrl": img_data_url,
        "maskedImageDataUrl": masked_data_url or "",
        "mimeType": mime,
        "text": f"IDM-VTON ({space_model}) · {garment_des}",
    }


REPLICATE_IDM_VTON_VERSION = "0513734a452173b8173e907e3a59d19a36266e55b48528559432bd21c7d7e985"
IDM_SAMPLE_HUMAN_ALLOWLIST = {
    "00034_00.jpg",
    "00035_00.jpg",
    "00055_00.jpg",
    "00121_00.jpg",
    "01992_00.jpg",
}


def map_category_for_idm_vton(category: str) -> str:
    cat = (category or "").lower()
    if cat in ("dress",):
        return "dresses"
    if cat in ("pants", "jeans", "skirt", "shorts"):
        return "lower_body"
    return "upper_body"


def upload_replicate_file(data_url: str, stem: str, replicate_token: str) -> str:
    """Uploads images larger than Replicate's 256KB data-URI limit via /v1/files and returns its file URL."""
    mime, b64 = split_data_url(data_url)
    raw_bytes = base64.b64decode(b64)
    if len(raw_bytes) <= 200_000:
        return data_url
    ext = "jpg" if "jpeg" in mime else ("webp" if "webp" in mime else "png")
    boundary, payload = encode_multipart({}, [("content", f"{stem}.{ext}", mime, raw_bytes)])
    req = urllib.request.Request(
        "https://api.replicate.com/v1/files",
        data=payload,
        headers={
            "Authorization": f"Bearer {replicate_token}",
            "Content-Type": f"multipart/form-data; boundary={boundary}",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=45) as resp:
        uploaded = json.loads(resp.read().decode("utf-8"))
    url = (uploaded.get("urls") or {}).get("get")
    if not url:
        raise RuntimeError("Replicate /v1/files upload did not return a URL.")
    return url


def call_replicate_idm_vton(body: dict, replicate_token: str):
    """Runs official cuuupid/idm-vton on Replicate via REST API using stdlib only."""
    garment_durl = body.get("garmentImageDataUrl")
    human_durl = body.get("modelImageDataUrl") or body.get("poseGuideDataUrl")
    if not garment_durl:
        raise ValueError("IDM-VTON requires a garment photo in Step 1.")
    if not human_durl:
        raise ValueError("IDM-VTON requires a human model photo in Step 4 (or a 3D fallback snapshot).")

    garment_des = (body.get("garmentDes") or body.get("prompt") or body.get("category") or "clothing item").strip()
    idm_cat = map_category_for_idm_vton(body.get("category", "shirt"))
    auto_crop = bool(body.get("autoCrop", False))
    steps = max(20, min(40, int(body.get("steps", 30))))
    seed = int(body.get("seed", 42))
    mask_durl = body.get("maskImageDataUrl")
    use_auto_mask = bool(body.get("useAutoMask", not bool(mask_durl)))

    version = REPLICATE_IDM_VTON_VERSION
    raw_model = (body.get("model") or "").strip()
    if ":" in raw_model and len(raw_model.split(":", 1)[1]) >= 32:
        version = raw_model.split(":", 1)[1].strip()

    garm_ref = upload_replicate_file(garment_durl, "garment", replicate_token)
    human_ref = upload_replicate_file(human_durl, "human", replicate_token)

    rep_input = {
        "garm_img": garm_ref,
        "human_img": human_ref,
        "garment_des": garment_des,
        "category": idm_cat,
        "crop": auto_crop,
        "steps": steps,
        "seed": seed,
    }
    if not use_auto_mask and mask_durl:
        rep_input["mask_img"] = upload_replicate_file(mask_durl, "mask", replicate_token)

    headers = {
        "Authorization": f"Bearer {replicate_token}",
        "Content-Type": "application/json",
        "Prefer": "wait=60",
    }
    req = urllib.request.Request(
        "https://api.replicate.com/v1/predictions",
        data=json.dumps({"version": version, "input": rep_input}).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=75) as resp:
        pred = json.loads(resp.read().decode("utf-8"))

    poll_url = (pred.get("urls") or {}).get("get")
    deadline = time.time() + 120
    while pred.get("status") in ("starting", "processing") and poll_url and time.time() < deadline:
        time.sleep(2.0)
        p_req = urllib.request.Request(poll_url, headers={"Authorization": f"Bearer {replicate_token}"})
        with urllib.request.urlopen(p_req, timeout=30) as p_resp:
            pred = json.loads(p_resp.read().decode("utf-8"))

    if pred.get("status") != "succeeded":
        raise RuntimeError(f"Replicate IDM-VTON failed: {pred.get('error') or pred.get('status') or 'Unknown error'}")

    out_val = pred.get("output")
    out_url = out_val[0] if isinstance(out_val, list) and out_val else (out_val if isinstance(out_val, str) else "")
    if not out_url:
        raise RuntimeError("Replicate IDM-VTON finished without an output URL.")

    o_req = urllib.request.Request(out_url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(o_req, timeout=60) as o_resp:
        out_bytes = o_resp.read()
        mime = (o_resp.headers.get("Content-Type") or "image/png").split(";")[0].strip()
    if not mime.startswith("image/"):
        mime = "image/jpeg" if out_url.lower().endswith((".jpg", ".jpeg")) else "image/png"
    return {
        "imageDataUrl": f"data:{mime};base64,{base64.b64encode(out_bytes).decode('ascii')}",
        "maskedImageDataUrl": "",
        "mimeType": mime,
        "text": f"IDM-VTON (Replicate · {idm_cat}) · {garment_des}",
    }


class StudioHandler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".js": "application/javascript",
        ".mjs": "application/javascript",
        ".glb": "model/gltf-binary",
        ".webp": "image/webp",
    }

    def send_json(self, status: int, obj: dict):
        data = json.dumps(obj).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        path = getattr(self, "path", "").split("?")[0].lower()
        if path.endswith((".html", ".js", ".mjs", ".css", ".glb", ".webp", ".json")) or path == "/" or path.endswith("/"):
            self.send_header("Cache-Control", "no-store, must-revalidate")
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(204)
        self.end_headers()

    def do_GET(self):
        route = self.path.split("?")[0]
        if route == "/api/ai-status":
            self.send_json(200, {
                "gemini": bool(os.environ.get("GEMINI_API_KEY")),
                "openai": bool(os.environ.get("OPENAI_API_KEY")),
                "hf": bool(os.environ.get("HF_TOKEN")),
                "replicate": bool(os.environ.get("REPLICATE_API_TOKEN")),
                "custom": bool(os.environ.get("AI_CUSTOM_ENDPOINT")),
            })
            return
        if route == "/api/idm-sample":
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            fname = os.path.basename((qs.get("file") or [""])[0])
            if fname not in IDM_SAMPLE_HUMAN_ALLOWLIST:
                self.send_json(400, {"error": "Unsupported IDM-VTON sample name"})
                return
            cache_dir = "/tmp/vto_idm_samples"
            os.makedirs(cache_dir, exist_ok=True)
            cache_file = os.path.join(cache_dir, fname)
            try:
                if os.path.exists(cache_file) and os.path.getsize(cache_file) > 1000:
                    with open(cache_file, "rb") as f:
                        img_bytes = f.read()
                else:
                    src_url = f"https://huggingface.co/spaces/yisol/IDM-VTON/resolve/main/example/human/{urllib.parse.quote(fname)}"
                    hdrs = {"User-Agent": "Mozilla/5.0"}
                    if os.environ.get("HF_TOKEN"):
                        hdrs["Authorization"] = f"Bearer {os.environ['HF_TOKEN']}"
                    req = urllib.request.Request(src_url, headers=hdrs)
                    with urllib.request.urlopen(req, timeout=20) as resp:
                        img_bytes = resp.read()
                    with open(cache_file, "wb") as f:
                        f.write(img_bytes)
                self.send_json(200, {
                    "dataUrl": f"data:image/jpeg;base64,{base64.b64encode(img_bytes).decode('ascii')}",
                    "name": fname,
                })
            except Exception as exc:
                self.send_json(502, {"error": f"Could not fetch IDM-VTON sample ({fname}): {exc}"})
            return
        super().do_GET()

    def do_POST(self):
        if self.path.split("?")[0] != "/api/ai-tryon":
            self.send_json(404, {"error": "Unknown API route"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length)
            body = json.loads(raw.decode("utf-8"))

            gemini_key = os.environ.get("GEMINI_API_KEY", "")
            openai_key = os.environ.get("OPENAI_API_KEY", "")
            hf_token = os.environ.get("HF_TOKEN", "")
            replicate_token = os.environ.get("REPLICATE_API_TOKEN", "")
            custom_url = os.environ.get("AI_CUSTOM_ENDPOINT", "")

            preferred = body.get("provider", "proxy")
            req_key = (body.get("apiKey") or "").strip()
            if preferred == "idm_vton_replicate":
                tok = req_key or replicate_token
                if not tok:
                    self.send_json(400, {"error": "REPLICATE_API_TOKEN is not configured. Set REPLICATE_API_TOKEN on server.py or paste a Replicate token in Card 6."})
                    return
                res = call_replicate_idm_vton(body, tok)
            elif preferred == "idm_vton":
                tok = req_key or hf_token
                if tok.startswith("r8_"):
                    res = call_replicate_idm_vton(body, tok)
                elif not tok:
                    self.send_json(400, {"error": "HF_TOKEN is not configured. Set HF_TOKEN on server.py or enter a Hugging Face / Replicate token in AI Provider Connection."})
                    return
                else:
                    res = call_idm_vton_space(body, tok)
            elif preferred == "openai" or (preferred == "proxy" and openai_key and not gemini_key):
                if not openai_key:
                    self.send_json(400, {"error": "OPENAI_API_KEY is not set on server.py."})
                    return
                res = call_openai(body, openai_key)
            elif gemini_key:
                res = call_gemini(body, gemini_key)
            elif preferred == "proxy" and replicate_token:
                res = call_replicate_idm_vton(body, replicate_token)
            elif preferred == "proxy" and hf_token:
                res = call_idm_vton_space(body, hf_token)
            elif custom_url:
                req = urllib.request.Request(
                    custom_url,
                    data=raw,
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(req, timeout=120) as resp:
                    res = json.loads(resp.read().decode("utf-8"))
            else:
                self.send_json(503, {
                    "error": "No server AI credentials configured. Set GEMINI_API_KEY, OPENAI_API_KEY, HF_TOKEN, or AI_CUSTOM_ENDPOINT when running server.py, or choose a provider directly in AI Provider Connection."
                })
                return

            self.send_json(200, res)
        except ValueError as e:
            self.send_json(400, {"error": str(e)})
        except urllib.error.HTTPError as e:
            err_body = e.read().decode("utf-8", errors="replace")
            self.send_json(e.code, {"error": err_body or str(e)})
        except Exception as e:
            self.send_json(500, {"error": str(e)})


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else int(os.environ.get("PORT", "8000"))
    server = ThreadingHTTPServer(("", port), StudioHandler)
    print(f"Virtual Try-On Studio serving on http://localhost:{port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
