# KPTraders Tile Try-On AI Dataset & Training Kit

Is folder mein 4 subfolders aur ek Google Colab training notebook hai:

1. **`walls/`** — Sirf raw wall / room ki photos (bina tiles lagaye).
2. **`tiles/`** — Sirf clean **cropped** tile swatches (dhyan dein: `odisha-tiles-web/public/tiles/` ki images mein abhi logo/header text hai, unhe pehle crop karein).
3. **`masks/`** — Exact range selection mask (`.png`, **black = wall unchanged**, **white = jahan tile lagega**, jaise lower 50% wall).
4. **`applied/`** — Final target image jahan wahi wall par wahi tile exact masked range mein apply hua ho.

## Paired Naming Rule
Har training sample ka filename sab folders mein match hona chahiye:
- `walls/001.jpg`
- `tiles/001.jpg`
- `masks/001.png`
- `applied/001.jpg`

## Model Kaise Train Karein (Google Colab Free T4 GPU)
1. [train_tile_inpaint_colab.ipynb](./train_tile_inpaint_colab.ipynb) ko **Google Colab** mein open/upload karein.
2. Menu se `Runtime -> Change runtime type -> T4 GPU` choose karein.
3. Cells ko top-to-bottom run karein (agar abhi real pairs nahi hain to Cell 3 clean tile swatches se demo paired dataset bhi bana deta hai).
4. Training complete hone par `kptraders_tile_lora/` folder save ho jayega — usse Hugging Face Space ya backend server par deploy karke website (`server.mjs`) se connect kiya ja sakta hai.
