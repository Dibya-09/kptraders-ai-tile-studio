 // Analyzes your 3 PDFs, extracts pure tile/room images (removing logos & borders),
// detects real brands & categories, and writes src/data/generatedCatalogue.js (NO prices)
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as mupdf from 'mupdf';

const PDF_SOURCES = [
  {
    pdfPath: 'public/catalogues/kothari-18x12.pdf',
    folder: 'kothari',
    fallbackBrand: 'LEXO+ (Kothari)',
    defaultCategory: 'wall',
    defaultSize: '300 × 450 mm (18×12 in)',
    defaultFinish: 'High Glossy',
    defaultThickness: '8.5 mm',
    isSquareProduct: false,
  },
  {
    pdfPath: 'public/catalogues/2x2-dc.pdf',
    folder: '2x2-dc',
    fallbackBrand: 'Shreeji Artica',
    defaultCategory: 'floor',
    defaultSize: '600 × 600 mm (2×2 Double Charge)',
    defaultFinish: 'Double Charge Gloss',
    defaultThickness: '9.5 mm',
    isSquareProduct: true,
  },
  {
    pdfPath: 'public/catalogues/sekol.pdf',
    folder: 'sekol',
    fallbackBrand: 'SEKOL Ceramics',
    defaultCategory: 'wall',
    defaultSize: '300 × 450 mm / Concept Series',
    defaultFinish: 'Glossy / Satin',
    defaultThickness: '8.5 mm',
    isSquareProduct: false,
  },
];

// Detect real brand printed on the PDF page
function detectBrand(textUpper, fallbackBrand) {
  if (textUpper.includes('SHREEJI') || textUpper.includes('ARTICA')) return 'Shreeji Artica';
  if (textUpper.includes('LEXO') || textUpper.includes('KOTHARI')) return 'LEXO+ (Kothari)';
  if (textUpper.includes('SEKOL')) return 'SEKOL Ceramics';
  return fallbackBrand;
}

// Segment properly by room & application type
function detectCategory(textUpper, fallbackCategory) {
  if (textUpper.includes('KITCHEN') || textUpper.includes('CUISINE') || textUpper.includes('CHEF')) {
    return 'kitchen';
  }
  if (
    textUpper.includes('TEMPLE') ||
    textUpper.includes('POOJA') ||
    textUpper.includes('PUJA') ||
    textUpper.includes('SWASTIK') ||
    textUpper.includes('SHREE') ||
    textUpper.includes('GANESH')
  ) {
    return 'temple';
  }
  if (textUpper.includes('ELEVATION') || textUpper.includes('EL-') || textUpper.includes('CLADDING')) {
    return 'elevation';
  }
  if (
    textUpper.includes('BATHROOM') ||
    textUpper.includes('FISH') ||
    textUpper.includes('DOLPHIN') ||
    textUpper.includes('AQUA')
  ) {
    return 'bathroom';
  }
  if (textUpper.includes('PARKING') || textUpper.includes('OUTDOOR') || textUpper.includes('HEAVY')) {
    return 'parking';
  }
  if (
    textUpper.includes('MARBLE') ||
    textUpper.includes('ONYX') ||
    textUpper.includes('STATUARIO') ||
    textUpper.includes('CARRARA')
  ) {
    return 'marble';
  }
  if (
    textUpper.includes('DOUBLE CHARGE') ||
    textUpper.includes('600X600') ||
    textUpper.includes('600 X 600') ||
    textUpper.includes('2X2') ||
    textUpper.includes('FLOOR')
  ) {
    return 'floor';
  }
  return fallbackCategory;
}

function detectFinish(textUpper, fallbackFinish) {
  if (textUpper.includes('GLOSSY-MATT') || textUpper.includes('PUNCH')) return 'Glossy-Matt Punch';
  if (textUpper.includes('DOUBLE CHARGE')) return 'Double Charge Gloss';
  if (textUpper.includes('MATT') || textUpper.includes('MATTE')) return 'Natural Matte';
  if (textUpper.includes('MIRROR')) return 'Mirror Polish';
  if (textUpper.includes('3D')) return '3D Carved Finish';
  if (textUpper.includes('GLOSSY')) return 'High Glossy';
  return fallbackFinish;
}

// Detect cover / index / thank-you pages so they are excluded from the catalogue
function isCoverOrNonProductPage(textUpper, pageNum, imageCount) {
  if (
    textUpper.includes('ALL RANGE OF TILES') ||
    textUpper.includes('DISTRIBUTORS') ||
    textUpper.includes('THANK YOU') ||
    textUpper.includes('INDEX')
  ) {
    return true;
  }
  if (pageNum === 1 && imageCount === 0) return true;
  return false;
}

function extractTitle(text, categoryLabel, brand, pageNum) {
  const matches = text.match(
    /\b(?:EL-\d+|3D_\d+|MIRROR_\d+|SUPER\s+BLACK|[A-Z]-\d+|G\d{3}|\d{4,5}(?:-[A-Z0-9-]+)?)\b/gi
  );
  if (matches && matches.length > 0) {
    const unique = [...new Set(matches.map((m) => m.replace(/\.jpg$/i, '').trim()))];
    return `Series ${unique.slice(0, 3).join(' / ')}`;
  }
  for (const line of text.split(/\r?\n/)) {
    const clean = line.replace(/\s+/g, ' ').trim();
    if (
      clean.length >= 4 &&
      clean.length <= 34 &&
      !clean.toLowerCase().includes('www.') &&
      !clean.toUpperCase().includes('COLLECTION')
    ) {
      return clean.replace(/\.jpg$/i, '');
    }
  }
  return `${brand} ${categoryLabel} #${String(pageNum).padStart(2, '0')}`;
}

// Safely convert any embedded MuPDF Image (CMYK/Gray/RGBA) into an sRGB JPEG buffer
function imageToRgbJpegBuffer(image) {
  const rawPix = image.toPixmap();
  let rgbPix = rawPix;
  try {
    rgbPix = rawPix.convertToColorSpace(mupdf.ColorSpace.DeviceRGB, false);
  } catch {
    rgbPix = rawPix;
  }
  const jpg = Buffer.from(rgbPix.asJPEG(88));
  if (rgbPix !== rawPix) rgbPix.destroy();
  rawPix.destroy();
  return jpg;
}

fs.mkdirSync('src/data', { recursive: true });
const allTiles = [];

for (const cfg of PDF_SOURCES) {
  if (!fs.existsSync(cfg.pdfPath)) {
    console.log(`[SKIP] Not found: ${cfg.pdfPath}`);
    continue;
  }

  const outDir = path.join('public', 'tiles', cfg.folder);
  fs.mkdirSync(outDir, { recursive: true });

  const pdfBuffer = fs.readFileSync(cfg.pdfPath);
  const doc = mupdf.Document.openDocument(pdfBuffer, 'application/pdf');
  const totalPages = doc.countPages();
  console.log(`Analyzing ${cfg.pdfPath} (${totalPages} pages)...`);

  for (let i = 0; i < totalPages; i++) {
    const pageNum = i + 1;
    const padded = String(pageNum).padStart(2, '0');
    const page = doc.loadPage(i);

    const stext = page.toStructuredText('preserve-images');
    const text = stext.asText() || '';
    const textUpper = text.toUpperCase();

    // Collect clean embedded tile/scene images (skip small logos & thin banners)
    const extracted = [];
    stext.walk({
      onImageBlock(bbox, _matrix, image) {
        try {
          const w = Math.abs(bbox[2] - bbox[0]);
          const h = Math.abs(bbox[3] - bbox[1]);
          const ratio = w / Math.max(1, h);
          // Filter out small brand logos / wide thin footer banners like "Shreeji Artica"
          if (w >= 95 && h >= 95 && ratio >= 0.45 && ratio <= 2.15) {
            const jpgBuffer = imageToRgbJpegBuffer(image);
            extracted.push({ area: w * h, ratio, w, h, jpgBuffer });
          }
        } catch {
          // Ignore unreadable inline decorative objects
        }
      },
    });

    if (isCoverOrNonProductPage(textUpper, pageNum, extracted.length)) {
      console.log(`  - Skipping cover/non-tile page ${pageNum}`);
      stext.destroy();
      page.destroy();
      continue;
    }

    // Sort extracted visuals largest-first
    extracted.sort((a, b) => b.area - a.area);

    let mainImageUrl = '';
    let swatchImageUrl = '';

    if (cfg.isSquareProduct && extracted.length > 0) {
      // For 2x2 Double Charge: prefer the pure square tile texture (ratio closest to 1.0)
      const bestSquare =
        extracted.find((img) => img.ratio >= 0.78 && img.ratio <= 1.28) || extracted[0];
      const cleanName = `tile-p${padded}.jpg`;
      fs.writeFileSync(path.join(outDir, cleanName), bestSquare.jpgBuffer);
      mainImageUrl = `/tiles/${cfg.folder}/${cleanName}`;
      swatchImageUrl = mainImageUrl;
    } else if (extracted.length > 0) {
      // For Wall/Kitchen/Temple/Elevation concept pages:
      // Largest clean embedded graphic = main display, squarest smaller swatch = 3D/Room texture
      const mainFile = `main-p${padded}.jpg`;
      fs.writeFileSync(path.join(outDir, mainFile), extracted[0].jpgBuffer);
      mainImageUrl = `/tiles/${cfg.folder}/${mainFile}`;

      const swatchCandidate = extracted.slice(1).find((img) => img.w >= 100 && img.h >= 100);
      if (swatchCandidate) {
        const swatchFile = `swatch-p${padded}.jpg`;
        fs.writeFileSync(path.join(outDir, swatchFile), swatchCandidate.jpgBuffer);
        swatchImageUrl = `/tiles/${cfg.folder}/${swatchFile}`;
      } else {
        swatchImageUrl = mainImageUrl;
      }
    } else {
      // Fallback only if page has vector artwork with no embedded bitmap
      const matrix = mupdf.Matrix.scale(1.5, 1.5);
      const pixmap = page.toPixmap(matrix, mupdf.ColorSpace.DeviceRGB, false);
      const fallbackFile = `clean-p${padded}.jpg`;
      fs.writeFileSync(path.join(outDir, fallbackFile), Buffer.from(pixmap.asJPEG(86)));
      pixmap.destroy();
      mainImageUrl = `/tiles/${cfg.folder}/${fallbackFile}`;
      swatchImageUrl = mainImageUrl;
    }

    stext.destroy();
    page.destroy();

    const brand = detectBrand(textUpper, cfg.fallbackBrand);
    const category = detectCategory(textUpper, cfg.defaultCategory);
    const finish = detectFinish(textUpper, cfg.defaultFinish);
    const categoryNames = {
      wall: 'Wall',
      bathroom: 'Bathroom',
      kitchen: 'Kitchen',
      temple: 'Temple',
      elevation: 'Elevation',
      floor: '2×2 Floor',
      parking: 'Parking',
      marble: 'Marble',
    };

    allTiles.push({
      id: `${cfg.folder}-p${padded}`,
      category,
      brand,
      name: extractTitle(text, categoryNames[category] || 'Concept', brand, pageNum),
      size: cfg.defaultSize,
      finish,
      thickness: cfg.defaultThickness,
      imageUrl: mainImageUrl,
      swatchUrl: swatchImageUrl,
      isSquareSwatch: cfg.isSquareProduct,
    });
  }

  doc.destroy();
}

const jsContent =
  `// Auto-generated from your 3 catalogues (brand & category segmented, no prices)\n` +
  `export const PDF_TILES = ${JSON.stringify(allTiles, null, 2)};\n`;

fs.writeFileSync('src/data/generatedCatalogue.js', jsContent, 'utf-8');
console.log(`\nDone! Extracted ${allTiles.length} clean tile designs (covers removed, logos stripped).`);