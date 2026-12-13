# Virtual Try-On

A dual-mode browser Virtual Clothing & Fabric Try-On application supporting **Non-AI 3D Virtual Try-On** (with Three.js r170 on the existing `S` and `L` mannequins plus 10 fitted parametric garment templates) and **AI-Based Virtual Try-On** (multimodal image generation across multiple postures via local proxy or direct provider API), while preserving the original Shopify-style store mockup.

![Every look on the S (top) and L (bottom) mannequins](docs/looks-front-S-L.png)

## What's in here

| Path | What it is |
|---|---|
| `index.html` | Landing page linking to the Dual-Mode Try-On Studio and Store Mockup |
| `fitting-room/` | Dual-mode studio UI (`Non-AI 3D Try-On` and `AI Virtual Try-On`): upload clothing or fabric, auto-detect category, remove background & enhance PNG, select mannequins/templates/postures/backgrounds, generate & download multi-pose images |
| `store-mockup/` | Original capsule try-on inside a Shopify-style product page (`S`/`L` mannequins, colour chips, "Complete the look") |
| `src/` | Modular ES modules: `catalog.js`, `imageProcessor.js`, `classifier.js`, `garmentTemplates.js`, `poseRig.js`, `backgrounds.js`, `exporter.js`, `tryOnEngine.js`, `aiTryOn.js` |
| `server.py` | Optional zero-dependency Python HTTP + `/api/ai-tryon` proxy server for keeping AI API keys server-side |
| `models/` | Web-ready GLB mannequins (`avatar_S.glb`, `avatar_L.glb`), original capsule garments, and `fit.json` |
| `blender/` | Blender 5.x scripts that built the mannequins, optimised the garments and rendered the checks |
| `tests/` | Automated Node.js test suites (`node --test tests/*.test.mjs`) |

## Run it locally

### Option 1: Non-AI Mode & Direct Browser AI Mode (plain HTTP server)

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000. In **AI Virtual Try-On** mode, choose **Google Gemini Image API** or **OpenAI Image Edits API** (or a custom REST endpoint) in the AI Provider panel and enter your API key (stored in `sessionStorage` only).

### Option 2: With Local AI Proxy (`server.py`, keeps API keys server-side)

```bash
GEMINI_API_KEY=your_key python3 server.py
# or: OPENAI_API_KEY=your_key python3 server.py
```

Then open http://localhost:8000 and use **Local Server Proxy (`/api/ai-tryon`)** in AI mode.

## Run tests

```bash
node --test tests/*.test.mjs
```
