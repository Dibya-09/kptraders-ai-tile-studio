# KPTraders — AI Tile Catalogue & Room Renovation Studio

A full-stack proof of concept built for **KPTraders (Tiles & Marbles, Odisha)** that turns messy supplier PDF catalogues into a searchable **89-design** web showroom with an instant in-browser **Range Try-On Studio** and an optional **Hugging Face AI Polish** backend.

**Live Demo:** [kptraders-ai-tile-studio.vercel.app](https://kptraders-ai-tile-studio.vercel.app/)

## Architecture

```mermaid
flowchart TD
  PDF["Supplier PDFs<br/>(3 catalogues, 91 pages)"] --> MuPDF["prepare-catalogues.mjs<br/>(MuPDF WASM extraction)"]
  MuPDF --> Gemini["analyze-tiles.mjs<br/>(Resumable Gemini Vision, 5-tile batches + fallback)"]
  Gemini --> Crop["extract-clean-swatches.mjs, split-sekol-sets.mjs,<br/>extract-clean-rooms.mjs<br/>(243 single swatches + 75 set and room previews)"]
  Crop --> App["React 19 + Vite UI<br/>(Catalogue, 3D Inspector, Shortlist,<br/>Box Estimator, Dual WhatsApp Enquiry)"]
  App --> Canvas["RangeTileStudio.jsx<br/>(HTML5 Canvas, Full Set Mode, 4-corner perspective,<br/>bevel grout, shadow map, fixture cutout mask)"]
  Canvas --> Backend["server.mjs<br/>(Node.js proxy, path checks,<br/>multi-Space HF failover)"]
  Backend --> HF["Hugging Face Spaces<br/>(linoyts 2511-Fast to prithivMLmods fallback)"]
```

## Key Engineering Highlights

- **Resumable, fault-tolerant LLM pipeline ([analyze-tiles.mjs](odisha-tiles-web/analyze-tiles.mjs)):** Analyzes extracted tile sheets in batches of 5 with dynamic Gemini Flash model selection, `429/503/404` fallback, 45s timeouts, retries, and incremental checkpointing (`ai-progress.json`) so progress is never lost or duplicated.
- **Automated pixel-analysis cropping ([extract-clean-swatches.mjs](odisha-tiles-web/extract-clean-swatches.mjs), [split-sekol-sets.mjs](odisha-tiles-web/split-sekol-sets.mjs), [extract-clean-rooms.mjs](odisha-tiles-web/extract-clean-rooms.mjs)):** Uses MuPDF WASM to strip PDF headers, logos, SKU text, and drop shadows — producing **243 clean single tile swatches** across 60 multi-tile sets (`Light`, `Highlighter`, `Dark`, `Floor`, and elevation designs) plus **75 set/room previews** across `LEXO+ (Kothari)`, `Shreeji Artica`, and `SEKOL Ceramics`.
- **Zero-cost in-browser try-on ([RangeTileStudio.jsx](odisha-tiles-web/src/components/RangeTileStudio.jsx)):** Interactive HTML5 `<canvas>` compositor with **Full Set Wall Mode (`DK + HL + LT`)**, click/drag `%` wall coverage, seamless 4-corner perspective warping, drag-and-drop photo upload, **Before / After split slider**, showroom-bright normalized shadow blending, **per-tile micro-variation + 3D bevel grout**, auto-directional gloss sheen, **Keep Switch** cutout masking with soft shadows, and **Pixel-Locked AI Relight**.
- **Hardened AI backend proxy ([server.mjs](odisha-tiles-web/server.mjs)):** Enforces path-traversal protection (`public/tiles/` boundary check), 25MB payload caps, aspect-matched output sizing, mask-aware Space prioritization (`linoyts` 3-image masked → `prithivMLmods` fallback), and dedicated relight prompting with structured ZeroGPU quota error reporting.
- **Complete showroom UX ([App.jsx](odisha-tiles-web/src/App.jsx)):** Editorial `Cormorant Garamond` + `Manrope` typography, clickable hero room collage, **End-to-End Turnkey Services** (`Tiles & Marble`, `Safe Site Transport`, `Skilled Labour & Masons`), filterable catalogue with active filter chips, **Shortlist / Saved Tiles** drawer (`localStorage`), **shareable `#tile=<id>` links**, set-to-single-tile **3D inspector**, **mobile sticky bottom bar**, box calculator with **7% mason cutting margin**, **FAQ accordion**, and WhatsApp enquiry links.

## Project Structure

```text
KPTraders/
├── odisha-tiles-web/
│   ├── src/
│   │   ├── App.jsx                        # Catalogue, 3D inspector, full-room studio, quote calculator
│   │   ├── components/RangeTileStudio.jsx # Instant Canvas range try-on + perspective + cutout masks
│   │   └── data/generatedCatalogue.js     # AI-segmented 89-design catalogue metadata
│   ├── public/tiles/
│   │   ├── swatches/                      # 243 clean cropped single tile swatches
│   │   └── rooms/                         # 75 clean room & combined set preview photos
│   ├── server.mjs                         # Local AI backend proxy (port 8787)
│   ├── prepare-catalogues.mjs             # PDF page extraction via MuPDF
│   ├── analyze-tiles.mjs                  # Resumable Gemini Vision batch tagger
│   ├── extract-clean-swatches.mjs         # Automated swatch cropper
│   ├── split-sekol-sets.mjs               # Splits Sekol sets into clean single tiles + set previews
│   └── extract-clean-rooms.mjs            # Automated room-scene cropper
└── ai-dataset/
    ├── README.md                          # Paired dataset schema (walls / tiles / masks / applied)
    └── train_tile_inpaint_colab.ipynb     # Ready-to-run Colab T4 SD 1.5 Inpainting LoRA notebook
```

## Run Locally

```bash
cd odisha-tiles-web
npm install
npm run dev
```

Open the local Vite URL shown in the terminal (typically `http://localhost:5173`).

### Optional: Enable AI Polish Backend

In a second terminal:

```powershell
cd odisha-tiles-web
$env:HF_TOKEN="hf_your_read_token"   # optional; recommended for higher ZeroGPU quota
node server.mjs
```

### Optional: Re-run Catalogue Scripts

Raw supplier PDFs (`public/catalogues/*.pdf`) and uncropped page renders are excluded from Git to keep the repo lightweight and respect file-size limits. With PDFs placed locally in `odisha-tiles-web/public/catalogues/`:

```powershell
cd odisha-tiles-web
node prepare-catalogues.mjs
$env:GEMINI_API_KEY="your_key"
node analyze-tiles.mjs
node extract-clean-swatches.mjs
node extract-clean-rooms.mjs
```

## Current Status & Known Limitations

- **Live deployment:** Frontend is live on Vercel at [kptraders-ai-tile-studio.vercel.app](https://kptraders-ai-tile-studio.vercel.app/) with instant in-browser try-on, Full Set Wall Mode, 3D inspector, shortlist, box calculator, and dual WhatsApp enquiry.
- **Showroom details:** Both real WhatsApp & call contacts are configured in `SHOWROOM_INFO.contacts` inside `odisha-tiles-web/src/App.jsx` (`address`, `timings`, and `mapsUrl` can be customized anytime).
- **AI Polish quota:** Free Hugging Face ZeroGPU Spaces enforce daily per-account time limits; the in-browser **Range Try-On (Instant)** tab always works with zero limits.
- **Custom model training:** `ai-dataset/train_tile_inpaint_colab.ipynb` is prepared for Google Colab (T4 GPU) and has **not** been fine-tuned locally due to the 4GB VRAM constraint on the dev machine. Note that the notebook trains an inpainting LoRA (wall + mask + text prompt), not an image-reference SKU copier.
- **Gemini API image generation:** Not enabled because Gemini image generation requires paid billing (free tier is used only for vision tagging in `analyze-tiles.mjs`).
