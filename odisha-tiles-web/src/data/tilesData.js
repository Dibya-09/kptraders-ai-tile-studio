 import { PDF_TILES } from './generatedCatalogue';

// Fallback SVG so no tile card ever shows a broken image
export function makeSampleTileImage(bgHex, veinHex, label) {
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="600" height="450" viewBox="0 0 600 450">
      <rect width="600" height="450" fill="${bgHex}" />
      <path d="M0 130 Q 150 65 310 135 T 600 115" fill="none" stroke="${veinHex}" stroke-width="5" opacity="0.55" />
      <text x="24" y="420" font-family="sans-serif" font-size="20" fill="#1f1d1b" opacity="0.55">${label}</text>
    </svg>
  `;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

// Proper tile segments analyzed from your stock
 export const CATEGORIES = [
  { id: 'all', label: 'All Designs' },
  { id: 'wall', label: 'Wall Tiles' },
  { id: 'bathroom', label: 'Bathroom Concepts' },
  { id: 'kitchen', label: 'Kitchen Concepts' },
  { id: 'temple', label: 'Temple & Puja' },
  { id: 'elevation', label: 'Front Elevation' },
  { id: 'floor', label: '2×2 Floor (600×600)' },
  { id: 'parking', label: 'Parking & Outdoor' },
  { id: 'marble', label: 'Marble & Slabs' },
];

const STARTER_TILES = [
  {
    id: 'starter-1',
    category: 'wall',
    brand: 'LEXO+ (Kothari)',
    name: 'Wall Concept 10016',
    size: '300 × 450 mm',
    finish: 'High Glossy',
    thickness: '8.5 mm',
    imageUrl: makeSampleTileImage('#f3f1ec', '#b8b1a6', 'Wall Tile'),
    swatchUrl: makeSampleTileImage('#f3f1ec', '#b8b1a6', 'Wall Tile'),
  },
];

export const TILES = PDF_TILES && PDF_TILES.length > 0 ? PDF_TILES : STARTER_TILES;