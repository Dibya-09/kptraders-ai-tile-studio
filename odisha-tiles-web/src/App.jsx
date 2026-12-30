import { useState } from 'react';
import { CATEGORIES, TILES, makeSampleTileImage } from './data/tilesData';
import RangeTileStudio from './components/RangeTileStudio';

const ITEMS_PER_PAGE = 6;

// Business Details — KPTraders
const BUSINESS_NAME = 'KPTraders';
const OWNER_NAME = 'Ranjit Baral';
// Replace with Ranjit Baral's real 10-digit WhatsApp number (keep 91 at front for India)
const SHOP_WHATSAPP = '919876543210';

const FALLBACK_TILE_IMG = makeSampleTileImage('#efebe4', '#b8b0a4', 'Tile Preview');

const ODISHA_DISTRICTS = [
  'Khordha (Bhubaneswar)',
  'Cuttack',
  'Puri',
  'Sundargarh (Rourkela)',
  'Sambalpur',
  'Ganjam (Berhampur)',
  'Balasore',
  'Angul',
  'Jharsuguda',
  'Other Odisha District',
];

const ROOM_SURFACE_DEFS = [
  { key: 'frontWall', label: 'Front Wall', defaultPlain: false },
  { key: 'backWall', label: 'Back Wall', defaultPlain: false },
  { key: 'leftWall', label: 'Left Wall', defaultPlain: false },
  { key: 'rightWall', label: 'Right Wall', defaultPlain: false },
  { key: 'floor', label: 'Floor', defaultPlain: false },
  { key: 'ceiling', label: 'Ceiling', defaultPlain: true },
];

async function compressImageFile(file, maxSize = 1024) {
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read uploaded image.'));
    reader.readAsDataURL(file);
  });

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const compressed = canvas.toDataURL('image/jpeg', 0.85);
      resolve({
        previewUrl: compressed,
        base64: compressed.split(',')[1],
        mimeType: 'image/jpeg',
      });
    };
    img.onerror = () =>
      resolve({
        previewUrl: dataUrl,
        base64: dataUrl.split(',')[1],
        mimeType: file.type || 'image/jpeg',
      });
    img.src = dataUrl;
  });
}

function createInitialRoomSurfaces() {
  const defaultWall = TILES.find((t) => t.category === 'wall' || t.category === 'bathroom') || TILES[0];
  const defaultFloor = TILES.find((t) => t.isSquareSwatch) || TILES[0];
  const obj = {};
  for (const def of ROOM_SURFACE_DEFS) {
    obj[def.key] = {
      photo: null,
      tileId: def.key === 'floor' ? defaultFloor?.id : defaultWall?.id,
      plain: def.defaultPlain,
      generatedUrl: '',
      status: 'idle',
      error: '',
    };
  }
  return obj;
}

export default function App() {
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [selectedBrand, setSelectedBrand] = useState('All Brands');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);

  const [activeTile, setActiveTile] = useState(null);
  const [tiltX, setTiltX] = useState(10);
  const [tiltY, setTiltY] = useState(-14);
  const [viewMode3D, setViewMode3D] = useState('single');
  const [groutColor, setGroutColor] = useState('#e8e2d8');
  const [dragging, setDragging] = useState(false);
  const [lastPointer, setLastPointer] = useState({ x: 0, y: 0 });

  const defaultFloorTile = TILES.find((t) => t.hasCleanSwatch) || TILES.find((t) => t.isSquareSwatch) || TILES[0];
  const [studioTab, setStudioTab] = useState('range');

  const [roomTile, setRoomTile] = useState(defaultFloorTile);
  const [surfaceTarget, setSurfaceTarget] = useState('wall');
  const [uploadedRoom, setUploadedRoom] = useState(null);
  const [aiNotes, setAiNotes] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState('');
  const [aiResultUrl, setAiResultUrl] = useState('');

  const [roomSurfaces, setRoomSurfaces] = useState(createInitialRoomSurfaces);
  const [roomType, setRoomType] = useState('modern bathroom');
  const [roomBuilding, setRoomBuilding] = useState(false);
  const [roomProgressText, setRoomProgressText] = useState('');
  const [wholeRoomAiUrl, setWholeRoomAiUrl] = useState('');
  const [wholeRoomAiError, setWholeRoomAiError] = useState('');

  const [cubePitch, setCubePitch] = useState(-8);
  const [cubeYaw, setCubeYaw] = useState(22);
  const [cubeDragging, setCubeDragging] = useState(false);
  const [cubeLastPointer, setCubeLastPointer] = useState({ x: 0, y: 0 });
  const [showFrontWall, setShowFrontWall] = useState(false);

  const [quoteTile, setQuoteTile] = useState(TILES[0]);
  const [areaSqFt, setAreaSqFt] = useState(250);
  const [boxSqFt, setBoxSqFt] = useState(12);
  const [district, setDistrict] = useState('Khordha (Bhubaneswar)');
  const [customerName, setCustomerName] = useState('');

  const brandOptions = ['All Brands', ...new Set(TILES.map((t) => t.brand))];
  const visibleCategories = CATEGORIES.filter(
    (cat) => cat.id === 'all' || TILES.some((t) => t.category === cat.id)
  );

  const filteredTiles = TILES.filter((tile) => {
    const matchesCategory =
      selectedCategory === 'all' || tile.category === selectedCategory;
    const matchesBrand =
      selectedBrand === 'All Brands' || tile.brand === selectedBrand;
    const q = searchQuery.trim().toLowerCase();
    const matchesSearch =
      !q ||
      tile.name.toLowerCase().includes(q) ||
      tile.brand.toLowerCase().includes(q) ||
      tile.finish.toLowerCase().includes(q);
    return matchesCategory && matchesBrand && matchesSearch;
  });

  const totalPages = Math.max(1, Math.ceil(filteredTiles.length / ITEMS_PER_PAGE));
  const currentTiles = filteredTiles.slice(
    (page - 1) * ITEMS_PER_PAGE,
    page * ITEMS_PER_PAGE
  );

  const boxesNeeded = Math.max(
    1,
    Math.ceil(((Number(areaSqFt) || 0) * 1.07) / boxSqFt)
  );

  const whatsappText = encodeURIComponent(
    `Namaskar ${OWNER_NAME} (${BUSINESS_NAME})!\n` +
      `Customer: ${customerName || 'Website Visitor'}\n` +
      `Delivery District: ${district}\n` +
      `Selected Design: ${quoteTile?.name} (${quoteTile?.brand}, ${quoteTile?.size})\n` +
      `Area: ${areaSqFt} sq.ft (~${boxesNeeded} boxes including 7% mason margin)\n` +
      `Please share availability and best showroom rate.`
  );
  const whatsappUrl = `https://wa.me/${SHOP_WHATSAPP}?text=${whatsappText}`;

  const roomPlanSummary = ROOM_SURFACE_DEFS.map((def) => {
    const s = roomSurfaces[def.key];
    const t = TILES.find((item) => item.id === s.tileId);
    return `${def.label}: ${s.plain ? 'Plain Paint' : `${t?.name} (${t?.brand})`}`;
  }).join('\n');

  const wholeRoomWhatsappUrl = `https://wa.me/${SHOP_WHATSAPP}?text=${encodeURIComponent(
    `Namaskar ${OWNER_NAME} (${BUSINESS_NAME})!\n` +
      `I designed a full ${roomType} on your website:\n${roomPlanSummary}\n` +
      `Please share stock availability and best Odisha showroom rates!`
  )}`;

  function changeCategory(catId) {
    setSelectedCategory(catId);
    setPage(1);
  }

  function changeBrand(brandName) {
    setSelectedBrand(brandName);
    setPage(1);
  }

  function sendToVisualizer(tile) {
    setRoomTile(tile);
    setAiResultUrl('');
    setAiError('');
    if (tile.category === 'kitchen') setSurfaceTarget('kitchen');
    else if (tile.category === 'elevation') setSurfaceTarget('elevation');
    else if (tile.category === 'floor' || tile.category === 'parking') setSurfaceTarget('floor');
    else setSurfaceTarget('wall');
    setStudioTab('range');
    setActiveTile(null);
    document.getElementById('visualizer')?.scrollIntoView({ behavior: 'smooth' });
  }

  function updateRoomSurface(key, patch) {
    setRoomSurfaces((prev) => ({
      ...prev,
      [key]: { ...prev[key], ...patch },
    }));
  }

  async function handleSurfacePhotoUpload(key, e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const processed = await compressImageFile(file);
    updateRoomSurface(key, { photo: processed, generatedUrl: '', status: 'idle', error: '' });
  }

  async function handleBuildFullRoom() {
    setRoomBuilding(true);
    setWholeRoomAiUrl('');
    setWholeRoomAiError('');

    const latestSurfaces = { ...roomSurfaces };

    const toGenerate = ROOM_SURFACE_DEFS.filter(
      (def) => latestSurfaces[def.key].photo && !latestSurfaces[def.key].plain
    );

    for (let i = 0; i < toGenerate.length; i++) {
      const def = toGenerate[i];
      const s = latestSurfaces[def.key];
      const tile = TILES.find((item) => item.id === s.tileId) || TILES[0];

      setRoomProgressText(`Generating ${def.label} (${i + 1}/${toGenerate.length})...`);
      updateRoomSurface(def.key, { status: 'loading', error: '' });

      try {
        const res = await fetch('/api/generate-room', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            roomImageBase64: s.photo.base64,
            roomMimeType: s.photo.mimeType,
            tileImageUrl: tile.swatchUrl || tile.imageUrl,
            tileName: tile.name,
            tileBrand: tile.brand,
            tileSize: tile.size,
            tileFinish: tile.finish,
            surfaceTarget: def.key,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error || 'Surface generation failed');

        latestSurfaces[def.key] = { ...s, generatedUrl: data.imageDataUrl, status: 'done', error: '' };
        updateRoomSurface(def.key, { generatedUrl: data.imageDataUrl, status: 'done', error: '' });
      } catch (err) {
        const msg = err.message.includes('Failed to fetch')
          ? 'Start backend in PowerShell first: node server.mjs'
          : err.message;
        latestSurfaces[def.key] = { ...s, status: 'error', error: msg };
        updateRoomSurface(def.key, { status: 'error', error: msg });
      }
    }

    setRoomProgressText('Composing Whole Room AI Preview...');
    try {
      const payloadSurfaces = ROOM_SURFACE_DEFS.map((def) => {
        const s = latestSurfaces[def.key];
        const tile = TILES.find((item) => item.id === s.tileId) || TILES[0];
        return {
          key: def.key,
          label: def.label,
          plain: s.plain,
          tileName: tile.name,
          tileBrand: tile.brand,
          tileFinish: tile.finish,
          tileImageUrl: tile.swatchUrl || tile.imageUrl,
          generatedDataUrl: s.generatedUrl || '',
        };
      });

      const res = await fetch('/api/build-whole-room', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ surfaces: payloadSurfaces, roomType }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Could not generate whole-room shot');
      setWholeRoomAiUrl(data.imageDataUrl);
    } catch (err) {
      setWholeRoomAiError(
        err.message.includes('Failed to fetch')
          ? 'Start backend in PowerShell first: node server.mjs'
          : err.message
      );
    } finally {
      setRoomProgressText('');
      setRoomBuilding(false);
    }
  }

  async function handleSingleUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setAiError('');
    setAiResultUrl('');
    const processed = await compressImageFile(file);
    setUploadedRoom(processed);
  }

  async function handleGenerateSingleAI() {
    if (!uploadedRoom) {
      setAiError('Please upload a clear photo of your wall or room first.');
      return;
    }
    setAiLoading(true);
    setAiError('');
    setAiResultUrl('');

    try {
      const res = await fetch('/api/generate-room', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          roomImageBase64: uploadedRoom.base64,
          roomMimeType: uploadedRoom.mimeType,
          tileImageUrl: roomTile?.swatchUrl || roomTile?.imageUrl,
          tileName: roomTile?.name,
          tileBrand: roomTile?.brand,
          tileSize: roomTile?.size,
          tileFinish: roomTile?.finish,
          surfaceTarget,
          extraNotes: aiNotes.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Could not reach AI backend server.');
      setAiResultUrl(data.imageDataUrl);
    } catch (err) {
      setAiError(
        err.message.includes('Failed to fetch')
          ? 'AI backend is not running yet. Run: node server.mjs'
          : err.message
      );
    } finally {
      setAiLoading(false);
    }
  }

  function getCubeFaceStyle(key, width, height, transform) {
    const s = roomSurfaces[key];
    const tile = TILES.find((t) => t.id === s.tileId);
    const imgUrl = s.generatedUrl || (s.plain ? '' : tile?.swatchUrl || tile?.imageUrl || '');
    const isRepeatable = Boolean(tile?.isSquareSwatch && !s.generatedUrl);

    return {
      position: 'absolute',
      left: '50%',
      top: '50%',
      width: `${width}px`,
      height: `${height}px`,
      marginLeft: `${-width / 2}px`,
      marginTop: `${-height / 2}px`,
      transform,
      backgroundColor: s.plain ? '#f2eee7' : '#332e2a',
      backgroundImage: imgUrl ? `url("${imgUrl}")` : 'none',
      backgroundSize: isRepeatable ? '68px 68px' : 'cover',
      backgroundRepeat: isRepeatable ? 'repeat' : 'no-repeat',
      backgroundPosition: 'center',
      border: '1px solid rgba(255,255,255,0.22)',
      boxShadow: 'inset 0 0 38px rgba(0,0,0,0.32)',
    };
  }

  function handlePointerDown(e) {
    setDragging(true);
    setLastPointer({ x: e.clientX, y: e.clientY });
  }
  function handlePointerMove(e) {
    if (!dragging) return;
    setTiltY((y) => Math.max(-55, Math.min(55, y + (e.clientX - lastPointer.x) * 0.5)));
    setTiltX((x) => Math.max(-45, Math.min(50, x - (e.clientY - lastPointer.y) * 0.5)));
    setLastPointer({ x: e.clientX, y: e.clientY });
  }
  function handlePointerUp() {
    setDragging(false);
  }

  function handleCubeDown(e) {
    setCubeDragging(true);
    setCubeLastPointer({ x: e.clientX, y: e.clientY });
  }
  function handleCubeMove(e) {
    if (!cubeDragging) return;
    setCubeYaw((y) => y + (e.clientX - cubeLastPointer.x) * 0.55);
    setCubePitch((x) => Math.max(-48, Math.min(48, x - (e.clientY - cubeLastPointer.y) * 0.45)));
    setCubeLastPointer({ x: e.clientX, y: e.clientY });
  }
  function handleCubeUp() {
    setCubeDragging(false);
  }

  const generatedSurfaces = ROOM_SURFACE_DEFS.filter(
    (def) =>
      roomSurfaces[def.key].generatedUrl ||
      roomSurfaces[def.key].status === 'loading' ||
      roomSurfaces[def.key].status === 'error'
  );

  return (
    <div>
      {/* ---------------- STICKY TOP NAVIGATION ---------------- */}
      <nav
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 100,
          background: 'rgba(247, 244, 238, 0.94)',
          backdropFilter: 'blur(8px)',
          borderBottom: '1px solid var(--border)',
        }}
      >
        <div
          className="container"
          style={{
            height: '64px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '1rem',
          }}
        >
          <strong style={{ fontSize: '1.15rem', color: 'var(--accent)' }}>
            {BUSINESS_NAME}
            <span style={{ fontWeight: 500, fontSize: '0.82rem', color: 'var(--text-muted)', marginLeft: '0.45rem' }}>
              Tiles & Marbles
            </span>
          </strong>
          <div style={{ display: 'flex', gap: '1.1rem', alignItems: 'center', fontSize: '0.9rem', fontWeight: 600 }}>
            <a href="#catalogue" style={{ textDecoration: 'none', color: 'var(--text-main)' }}>
              Collections
            </a>
            <a href="#visualizer" style={{ textDecoration: 'none', color: 'var(--text-main)' }}>
              Build a Room AI
            </a>
            <a
              href="#quote"
              className="btn-primary"
              style={{ textDecoration: 'none', padding: '0.45rem 0.95rem', fontSize: '0.84rem' }}
            >
              Enquire Now
            </a>
          </div>
        </div>
      </nav>

      {/* ---------------- BUSINESS INTRO & VISION HERO ---------------- */}
      <header
        style={{
          padding: '3.5rem 0',
          background: 'linear-gradient(135deg, #efe9df 0%, #f8f5ef 100%)',
          borderBottom: '1px solid var(--border)',
        }}
      >
        <div className="container">
          <p style={{ color: 'var(--accent)', fontWeight: 700, fontSize: '0.84rem', letterSpacing: '0.09em' }}>
            {BUSINESS_NAME.toUpperCase()} · ODISHA · PROP. {OWNER_NAME.toUpperCase()}
          </p>
          <h1 style={{ fontSize: 'clamp(2rem, 4vw, 3.15rem)', margin: '0.3rem 0 0.85rem' }}>
            Quality Tiles & Natural Marble for Every Home Across Odisha
          </h1>
          <p style={{ maxWidth: '650px', color: 'var(--text-muted)', marginBottom: '1.4rem' }}>
            Explore curated collections from LEXO+ (Kothari), Shreeji Artica, and SEKOL Ceramics. Upload your walls, floor, and ceiling in our Build a Room Studio to preview every surface individually and see the whole room renovated with AI!
          </p>
          <div style={{ display: 'flex', gap: '0.8rem', flexWrap: 'wrap' }}>
            <a href="#visualizer" className="btn-primary" style={{ textDecoration: 'none' }}>
              Build Your Room with AI
            </a>
            <a
              href="#catalogue"
              style={{
                textDecoration: 'none',
                padding: '0.72rem 1.25rem',
                borderRadius: '10px',
                border: '1px solid var(--border)',
                background: '#fff',
                color: 'var(--text-main)',
                fontWeight: 600,
              }}
            >
              Browse {TILES.length} Tile Designs
            </a>
          </div>
        </div>
      </header>

      {/* ---------------- SEGMENTED TILE CATALOGUE ---------------- */}
      <section id="catalogue" className="container" style={{ padding: '3rem 0' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.85rem' }}>
          <h2 style={{ margin: 0 }}>Browse by Room & Brand</h2>

          <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
            <input
              type="text"
              placeholder="Search SKU or finish (e.g. 3058, Dolphin, 3D)..."
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
              style={{ padding: '0.52rem 0.85rem', borderRadius: '8px', border: '1px solid var(--border)', minWidth: '240px', background: '#fff' }}
            />
            <select
              value={selectedBrand}
              onChange={(e) => changeBrand(e.target.value)}
              style={{ padding: '0.52rem 0.85rem', borderRadius: '8px', border: '1px solid var(--border)', background: '#fff' }}
            >
              {brandOptions.map((brand) => (
                <option key={brand} value={brand}>
                  {brand}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="pill-scroll" style={{ margin: '1.15rem 0 1.4rem' }}>
          {visibleCategories.map((cat) => (
            <button
              key={cat.id}
              onClick={() => changeCategory(cat.id)}
              style={{
                padding: '0.58rem 1.1rem',
                borderRadius: '999px',
                border: '1px solid var(--border)',
                background: selectedCategory === cat.id ? 'var(--accent)' : '#fff',
                color: selectedCategory === cat.id ? '#fff' : 'var(--text-main)',
                fontWeight: 600,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              {cat.label}
            </button>
          ))}
        </div>

        <div
          key={`${selectedCategory}-${selectedBrand}-${searchQuery}-${page}`}
          className="catalogue-page-animate"
          style={{ background: '#fff', border: '1px solid var(--border)', borderRadius: '18px', padding: '1.5rem' }}
        >
          {currentTiles.length === 0 ? (
            <p style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '2.5rem 0' }}>
              No designs matched this filter. Try “All Designs” or “All Brands”.
            </p>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '1.25rem' }}>
              {currentTiles.map((tile) => (
                <div
                  key={tile.id}
                  className="tile-card"
                  onClick={() => {
                    setTiltX(tile.isSquareSwatch ? 16 : 8);
                    setTiltY(tile.isSquareSwatch ? -18 : -12);
                    setViewMode3D(tile.isSquareSwatch ? 'grid' : 'single');
                    setActiveTile(tile);
                  }}
                >
                  <div className="tile-img-wrap" style={{ background: tile.isSquareSwatch ? '#f2ede4' : '#f5f1eb' }}>
                    <img
                      src={tile.imageUrl}
                      alt={tile.name}
                      loading="lazy"
                      onError={(e) => {
                        e.currentTarget.src = FALLBACK_TILE_IMG;
                      }}
                      style={{
                        width: '100%',
                        aspectRatio: tile.isSquareSwatch ? '1 / 1' : '4 / 3',
                        objectFit: tile.hasCleanSwatch ? 'cover' : 'contain',
                        display: 'block',
                      }}
                    />
                    <div className="gloss-sheen" />
                    <span className="tile-3d-badge">{tile.isSquareSwatch ? '3D View' : 'Inspect'}</span>
                  </div>

                  <div style={{ padding: '0.95rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                      <span style={{ fontSize: '0.75rem', color: 'var(--accent)', fontWeight: 700 }}>{tile.brand}</span>
                      <span style={{ fontSize: '0.7rem', background: '#f5efe6', color: '#6b533e', padding: '0.15rem 0.5rem', borderRadius: '6px', fontWeight: 600 }}>
                        {tile.finish}
                      </span>
                    </div>
                    <h3 style={{ margin: '0.35rem 0 0.25rem', fontSize: '1.02rem' }}>{tile.name}</h3>
                    <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>{tile.size}</div>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '1.5rem' }}>
            <button
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
              style={{ padding: '0.52rem 1rem', borderRadius: '8px', border: '1px solid var(--border)', background: '#fff', cursor: page <= 1 ? 'not-allowed' : 'pointer', opacity: page <= 1 ? 0.5 : 1 }}
            >
              Prev Page
            </button>
            <span style={{ fontSize: '0.9rem', color: 'var(--text-muted)' }}>
              Page {page} of {totalPages} ({filteredTiles.length} designs)
            </span>
            <button
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
              style={{ padding: '0.52rem 1rem', borderRadius: '8px', border: '1px solid var(--border)', background: '#fff', cursor: page >= totalPages ? 'not-allowed' : 'pointer', opacity: page >= totalPages ? 0.5 : 1 }}
            >
              Next Page
            </button>
          </div>
        </div>
      </section>

      {/* ---------------- BUILD A ROOM AI STUDIO + SINGLE WALL AI ---------------- */}
      <section id="visualizer" style={{ background: '#1c1a18', color: '#ffffff', padding: '3.4rem 0' }}>
        <div className="container">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: '1rem', marginBottom: '1.35rem' }}>
            <div>
              <p style={{ color: '#e6a07e', fontWeight: 700, fontSize: '0.78rem', margin: 0, letterSpacing: '0.08em' }}>
                FREE HUGGING FACE QWEN-IMAGE-EDIT-2511
              </p>
              <h2 style={{ margin: '0.25rem 0 0.45rem', color: '#fff' }}>
                {BUSINESS_NAME} AI Room Renovation Studio
              </h2>
              <p style={{ color: '#cfc8be', maxWidth: '660px', margin: 0 }}>
                Build an entire room (4 walls + floor + ceiling) to see every individual surface generated first and then the whole room fitted together — or quickly test a single wall photo!
              </p>
            </div>

            <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
              <button
                onClick={() => setStudioTab('range')}
                style={{
                  padding: '0.55rem 1.05rem',
                  borderRadius: '999px',
                  border: '1px solid #444',
                  background: studioTab === 'range' ? 'var(--accent)' : '#2b2724',
                  color: '#fff',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Range Try-On (Instant)
              </button>
              <button
                onClick={() => setStudioTab('build')}
                style={{
                  padding: '0.55rem 1.05rem',
                  borderRadius: '999px',
                  border: '1px solid #444',
                  background: studioTab === 'build' ? 'var(--accent)' : '#2b2724',
                  color: '#fff',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Build a Full Room
              </button>
              <button
                onClick={() => setStudioTab('single')}
                style={{
                  padding: '0.55rem 1.05rem',
                  borderRadius: '999px',
                  border: '1px solid #444',
                  background: studioTab === 'single' ? 'var(--accent)' : '#2b2724',
                  color: '#fff',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Single Wall / Photo AI
              </button>
            </div>
          </div>

          {studioTab === 'range' && (
            <RangeTileStudio
              tiles={TILES}
              selectedTileId={roomTile?.id}
              onSelectTileId={(id) => {
                const found = TILES.find((t) => t.id === id);
                if (found) setRoomTile(found);
              }}
            />
          )}

          {studioTab === 'build' && (
            <div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: '0.9rem', marginBottom: '1.25rem' }}>
                {ROOM_SURFACE_DEFS.map((def) => {
                  const s = roomSurfaces[def.key];
                  return (
                    <div
                      key={def.key}
                      style={{
                        background: '#272320',
                        border: '1px solid #3c3631',
                        borderRadius: '14px',
                        padding: '0.95rem',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '0.55rem',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <strong style={{ fontSize: '0.92rem' }}>{def.label}</strong>
                        <label style={{ fontSize: '0.74rem', color: '#cfc8be', display: 'flex', alignItems: 'center', gap: '0.3rem', cursor: 'pointer' }}>
                          <input
                            type="checkbox"
                            checked={s.plain}
                            onChange={(e) => updateRoomSurface(def.key, { plain: e.target.checked, generatedUrl: '' })}
                          />
                          Plain Paint
                        </label>
                      </div>

                      <input
                        type="file"
                        accept="image/*"
                        onChange={(e) => handleSurfacePhotoUpload(def.key, e)}
                        style={{ color: '#ddd', fontSize: '0.76rem' }}
                      />

                      {s.photo && (
                        <img
                          src={s.photo.previewUrl}
                          alt={def.label}
                          style={{ width: '100%', height: '86px', objectFit: 'cover', borderRadius: '8px' }}
                        />
                      )}

                      {!s.plain && (
                        <select
                          value={s.tileId || ''}
                          onChange={(e) => updateRoomSurface(def.key, { tileId: e.target.value, generatedUrl: '' })}
                          style={{ padding: '0.45rem 0.6rem', borderRadius: '8px', background: '#fff', color: '#1f1d1b', fontSize: '0.78rem' }}
                        >
                          {TILES.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name} ({t.brand})
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  );
                })}
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.85rem', alignItems: 'center', marginBottom: '1.6rem' }}>
                <select
                  value={roomType}
                  onChange={(e) => setRoomType(e.target.value)}
                  style={{ padding: '0.62rem 0.9rem', borderRadius: '10px', background: '#fff', color: '#1f1d1b', fontWeight: 600 }}
                >
                  <option value="modern bathroom">Room Type: Bathroom</option>
                  <option value="modern Indian kitchen">Room Type: Kitchen</option>
                  <option value="living room">Room Type: Living Room</option>
                  <option value="bedroom">Room Type: Bedroom</option>
                  <option value="puja temple room">Room Type: Temple / Puja Room</option>
                </select>

                <button
                  className="btn-primary"
                  disabled={roomBuilding}
                  onClick={handleBuildFullRoom}
                  style={{ opacity: roomBuilding ? 0.7 : 1, cursor: roomBuilding ? 'wait' : 'pointer' }}
                >
                  {roomBuilding ? roomProgressText || 'Building Room...' : 'Generate Individual Surfaces + Whole Room'}
                </button>

                <a
                  href={wholeRoomWhatsappUrl}
                  target="_blank"
                  rel="noreferrer"
                  style={{
                    textDecoration: 'none',
                    padding: '0.68rem 1.15rem',
                    borderRadius: '10px',
                    border: '1px solid #575049',
                    color: '#fff',
                    fontWeight: 600,
                    fontSize: '0.88rem',
                  }}
                >
                  Send Room Tile Plan to {OWNER_NAME}
                </a>
              </div>

              {generatedSurfaces.length > 0 && (
                <div style={{ marginBottom: '2rem' }}>
                  <h3 style={{ color: '#e6a07e', marginBottom: '0.8rem' }}>
                    Step 1: Individual Generated Surface Photos
                  </h3>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '1rem' }}>
                    {generatedSurfaces.map((def) => {
                      const s = roomSurfaces[def.key];
                      const tile = TILES.find((item) => item.id === s.tileId);
                      return (
                        <div key={def.key} style={{ background: '#272320', border: '1px solid #3c3631', borderRadius: '14px', overflow: 'hidden' }}>
                          <div style={{ padding: '0.55rem 0.85rem', fontSize: '0.78rem', fontWeight: 700, color: '#e6a07e' }}>
                            {def.label} — {tile?.name}
                          </div>
                          <div style={{ height: '210px', background: '#171513', display: 'grid', placeItems: 'center', padding: s.generatedUrl ? 0 : '1rem', textAlign: 'center' }}>
                            {s.status === 'loading' && <span style={{ color: '#e6a07e', fontSize: '0.86rem' }}>Generating {def.label}...</span>}
                            {s.status === 'error' && <span style={{ color: '#ffb4a8', fontSize: '0.8rem' }}>{s.error}</span>}
                            {s.generatedUrl && (
                              <img src={s.generatedUrl} alt={def.label} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                            )}
                          </div>
                          {s.generatedUrl && (
                            <div style={{ padding: '0.55rem 0.85rem', textAlign: 'right' }}>
                              <a
                                href={s.generatedUrl}
                                download={`kptraders-${def.key}.png`}
                                style={{ color: '#e6a07e', fontSize: '0.78rem', fontWeight: 700, textDecoration: 'none' }}
                              >
                                Download {def.label}
                              </a>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div>
                <h3 style={{ color: '#e6a07e', marginBottom: '0.8rem' }}>
                  Step 2: Whole Room Fitted View (360° 3D Box + AI Combined Photo)
                </h3>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(310px, 1fr))', gap: '1.15rem' }}>
                  <div style={{ background: '#272320', border: '1px solid #3c3631', borderRadius: '16px', overflow: 'hidden' }}>
                    <div style={{ padding: '0.65rem 0.95rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.78rem', fontWeight: 700 }}>
                      <span style={{ color: '#cfc8be' }}>DRAG TO ROTATE 3D ROOM</span>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', color: '#e6a07e', cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={showFrontWall}
                          onChange={(e) => setShowFrontWall(e.target.checked)}
                        />
                        Front Wall
                      </label>
                    </div>
                    <div
                      onPointerDown={handleCubeDown}
                      onPointerMove={handleCubeMove}
                      onPointerUp={handleCubeUp}
                      onPointerLeave={handleCubeUp}
                      style={{
                        height: '330px',
                        perspective: '680px',
                        background: '#171513',
                        display: 'grid',
                        placeItems: 'center',
                        cursor: cubeDragging ? 'grabbing' : 'grab',
                        userSelect: 'none',
                        touchAction: 'none',
                        overflow: 'hidden',
                      }}
                    >
                      <div
                        style={{
                          position: 'relative',
                          width: 0,
                          height: 0,
                          transformStyle: 'preserve-3d',
                          transform: `translateZ(-70px) rotateX(${cubePitch}deg) rotateY(${cubeYaw}deg)`,
                          transition: cubeDragging ? 'none' : 'transform 0.12s ease-out',
                        }}
                      >
                        <div style={getCubeFaceStyle('backWall', 300, 200, 'translateZ(-130px)')} />
                        {showFrontWall && <div style={getCubeFaceStyle('frontWall', 300, 200, 'translateZ(130px) rotateY(180deg)')} />}
                        <div style={getCubeFaceStyle('leftWall', 260, 200, 'translateX(-150px) rotateY(90deg)')} />
                        <div style={getCubeFaceStyle('rightWall', 260, 200, 'translateX(150px) rotateY(-90deg)')} />
                        <div style={getCubeFaceStyle('floor', 300, 260, 'translateY(100px) rotateX(90deg)')} />
                        <div style={getCubeFaceStyle('ceiling', 300, 260, 'translateY(-100px) rotateX(-90deg)')} />
                      </div>
                    </div>
                  </div>

                  <div style={{ background: '#272320', border: '1px solid #3c3631', borderRadius: '16px', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
                    <div style={{ padding: '0.65rem 0.95rem', fontSize: '0.78rem', fontWeight: 700, color: '#e6a07e' }}>
                      WHOLE ROOM — AI COMBINED PHOTO
                    </div>
                    <div style={{ flex: 1, minHeight: '330px', background: '#171513', display: 'grid', placeItems: 'center', padding: wholeRoomAiUrl ? 0 : '1.4rem', textAlign: 'center' }}>
                      {roomBuilding && roomProgressText.includes('Whole') ? (
                        <span style={{ color: '#e6a07e' }}>Creating photorealistic whole-room shot...</span>
                      ) : wholeRoomAiError ? (
                        <span style={{ color: '#ffb4a8', fontSize: '0.84rem' }}>{wholeRoomAiError}</span>
                      ) : wholeRoomAiUrl ? (
                        <img src={wholeRoomAiUrl} alt="Whole room AI result" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                      ) : (
                        <span style={{ color: '#9c948b', fontSize: '0.88rem' }}>
                          Pick tiles for your walls, floor, and ceiling, then click <strong>Generate Individual Surfaces + Whole Room</strong>!
                        </span>
                      )}
                    </div>
                    {wholeRoomAiUrl && (
                      <div style={{ padding: '0.65rem 0.95rem', textAlign: 'right' }}>
                        <a
                          href={wholeRoomAiUrl}
                          download="kptraders-whole-room-ai.png"
                          className="btn-primary"
                          style={{ textDecoration: 'none', padding: '0.45rem 0.95rem', fontSize: '0.8rem' }}
                        >
                          Download Whole Room Photo
                        </a>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {studioTab === 'single' && (
            <div>
              <div
                style={{
                  background: '#272320',
                  border: '1px solid #3c3631',
                  borderRadius: '16px',
                  padding: '1.15rem',
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
                  gap: '0.9rem',
                  marginBottom: '1.15rem',
                  alignItems: 'end',
                }}
              >
                <label style={{ fontSize: '0.78rem', color: '#d7cfc4', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                  1. Upload Wall / Room Photo
                  <input type="file" accept="image/*" onChange={handleSingleUpload} style={{ color: '#fff', fontSize: '0.82rem' }} />
                </label>

                <label style={{ fontSize: '0.78rem', color: '#d7cfc4', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                  2. Pick Tile Design
                  <select
                    value={roomTile?.id || ''}
                    onChange={(e) => {
                      setRoomTile(TILES.find((t) => t.id === e.target.value) || TILES[0]);
                      setAiResultUrl('');
                    }}
                    style={{ padding: '0.55rem 0.75rem', borderRadius: '8px', background: '#fff', color: '#1f1d1b' }}
                  >
                    {TILES.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} — {t.brand}
                      </option>
                    ))}
                  </select>
                </label>

                <label style={{ fontSize: '0.78rem', color: '#d7cfc4', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                  3. Surface
                  <select
                    value={surfaceTarget}
                    onChange={(e) => setSurfaceTarget(e.target.value)}
                    style={{ padding: '0.55rem 0.75rem', borderRadius: '8px', background: '#fff', color: '#1f1d1b' }}
                  >
                    <option value="wall">Main Wall / Bathroom Wall</option>
                    <option value="floor">Floor Surface</option>
                    <option value="both">Both Walls & Floor</option>
                    <option value="kitchen">Kitchen Backsplash</option>
                    <option value="elevation">Exterior Front Elevation</option>
                  </select>
                </label>

                <button
                  className="btn-primary"
                  disabled={aiLoading}
                  onClick={handleGenerateSingleAI}
                  style={{ height: '40px', opacity: aiLoading ? 0.7 : 1, cursor: aiLoading ? 'wait' : 'pointer' }}
                >
                  {aiLoading ? 'Generating...' : 'Generate AI Preview'}
                </button>
              </div>

              <input
                type="text"
                placeholder="Optional note (e.g. 'Place floral highlighter row in center', 'Keep switches visible')"
                value={aiNotes}
                onChange={(e) => setAiNotes(e.target.value)}
                style={{ width: '100%', padding: '0.62rem 0.9rem', borderRadius: '10px', border: '1px solid #3c3631', background: '#272320', color: '#fff', marginBottom: '1rem' }}
              />

              {aiError && (
                <div style={{ background: '#4a1f18', border: '1px solid #8f3c2e', color: '#ffd8d0', padding: '0.85rem 1rem', borderRadius: '10px', marginBottom: '1rem', fontSize: '0.88rem' }}>
                  {aiError}
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '1.1rem' }}>
                <div style={{ background: '#272320', borderRadius: '16px', border: '1px solid #3c3631', overflow: 'hidden' }}>
                  <div style={{ padding: '0.65rem 0.95rem', fontSize: '0.78rem', fontWeight: 700, color: '#cfc8be' }}>BEFORE — YOUR PHOTO</div>
                  <div style={{ height: '320px', display: 'grid', placeItems: 'center', background: '#171513', padding: uploadedRoom ? 0 : '1.5rem', textAlign: 'center' }}>
                    {uploadedRoom ? (
                      <img src={uploadedRoom.previewUrl} alt="Before" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    ) : (
                      <span style={{ color: '#9c948b', fontSize: '0.9rem' }}>Upload a photo of your wall or room above!</span>
                    )}
                  </div>
                </div>
                <div style={{ background: '#272320', borderRadius: '16px', border: '1px solid #3c3631', overflow: 'hidden' }}>
                  <div style={{ padding: '0.65rem 0.95rem', fontSize: '0.78rem', fontWeight: 700, color: '#e6a07e' }}>AFTER — AI FITTED ({roomTile?.name})</div>
                  <div style={{ height: '320px', display: 'grid', placeItems: 'center', background: '#171513', padding: aiResultUrl ? 0 : '1.5rem', textAlign: 'center' }}>
                    {aiLoading ? (
                      <span style={{ color: '#e6a07e' }}>Fitting {roomTile?.name} via Qwen-Image-Edit...</span>
                    ) : aiResultUrl ? (
                      <img src={aiResultUrl} alt="After AI" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    ) : (
                      <span style={{ color: '#9c948b', fontSize: '0.9rem' }}>Click Generate AI Preview to see your fitted wall!</span>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* ---------------- ODISHA BOX ESTIMATOR & WHATSAPP ENQUIRY ---------------- */}
      <section id="quote" className="container" style={{ padding: '3.2rem 0' }}>
        <div
          style={{
            background: '#fff',
            borderRadius: '18px',
            border: '1px solid var(--border)',
            padding: '1.75rem',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(270px, 1fr))',
            gap: '1.5rem',
          }}
        >
          <div>
            <p style={{ color: 'var(--accent)', fontWeight: 700, fontSize: '0.8rem', margin: 0 }}>
              {BUSINESS_NAME.toUpperCase()} QUANTITY HELPER
            </p>
            <h2 style={{ margin: '0.3rem 0 0.6rem' }}>Box Calculator & WhatsApp Enquiry</h2>
            <p style={{ color: 'var(--text-muted)', fontSize: '0.92rem' }}>
              Enter your wall, floor, or parking area in square feet. We add a 7% mason cutting margin and send your enquiry directly to <strong>{OWNER_NAME}</strong>.
            </p>

            <div style={{ marginTop: '1rem', padding: '1rem', borderRadius: '12px', background: '#faf5ec', border: '1px solid #eadcc5' }}>
              <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>Estimated Requirement</div>
              <div style={{ fontSize: '1.75rem', fontWeight: 800, color: 'var(--accent)' }}>{boxesNeeded} Boxes</div>
              <div style={{ fontSize: '0.85rem', marginTop: '0.25rem' }}>
                For <strong>{quoteTile?.name}</strong> ({quoteTile?.brand})
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            <input
              type="text"
              placeholder="Your Name / Builder Name"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              style={{ padding: '0.65rem', borderRadius: '8px', border: '1px solid var(--border)' }}
            />
            <select
              value={quoteTile?.id || ''}
              onChange={(e) => setQuoteTile(TILES.find((t) => t.id === e.target.value) || TILES[0])}
              style={{ padding: '0.65rem', borderRadius: '8px', border: '1px solid var(--border)', background: '#fff' }}
            >
              {TILES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} — {t.brand} ({t.size})
                </option>
              ))}
            </select>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.6rem' }}>
              <label style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                Area (sq.ft)
                <input
                  type="number"
                  min="10"
                  value={areaSqFt}
                  onChange={(e) => setAreaSqFt(e.target.value)}
                  style={{ width: '100%', padding: '0.6rem', borderRadius: '8px', border: '1px solid var(--border)', marginTop: '0.25rem' }}
                />
              </label>
              <label style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                Sq.ft per Box
                <select
                  value={boxSqFt}
                  onChange={(e) => setBoxSqFt(Number(e.target.value))}
                  style={{ width: '100%', padding: '0.6rem', borderRadius: '8px', border: '1px solid var(--border)', marginTop: '0.25rem', background: '#fff' }}
                >
                  <option value={12}>12 sq.ft (300×450 / 18×12 Wall)</option>
                  <option value={16}>16 sq.ft (600×600 / 2×2 Floor)</option>
                  <option value={9}>9 sq.ft (300×600 Wall)</option>
                  <option value={10}>10 sq.ft (Parking Tiles)</option>
                </select>
              </label>
            </div>
            <select
              value={district}
              onChange={(e) => setDistrict(e.target.value)}
              style={{ padding: '0.65rem', borderRadius: '8px', border: '1px solid var(--border)', background: '#fff' }}
            >
              {ODISHA_DISTRICTS.map((d) => (
                <option key={d} value={d}>
                  Delivery District: {d}
                </option>
              ))}
            </select>
            <a href={whatsappUrl} target="_blank" rel="noreferrer" className="btn-primary" style={{ textDecoration: 'none', textAlign: 'center', marginTop: '0.25rem' }}>
              Enquire With {BUSINESS_NAME} on WhatsApp
            </a>
          </div>
        </div>
      </section>

      {/* ---------------- BRANDED FOOTER ---------------- */}
      <footer style={{ background: '#1c1a18', color: '#cfc8be', padding: '2rem 0', textAlign: 'center', fontSize: '0.88rem' }}>
        <div className="container">
          <strong style={{ color: '#fff', fontSize: '1rem' }}>{BUSINESS_NAME} — Tiles & Marbles</strong>
          <div style={{ marginTop: '0.3rem' }}>Proprietor: {OWNER_NAME} · Serving Homes & Builders Across Odisha</div>
        </div>
      </footer>

      {/* ---------------- 3D TILE & CONCEPT INSPECTOR POPUP ---------------- */}
      {activeTile && (
        <div
          onClick={() => setActiveTile(null)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.68)', display: 'grid', placeItems: 'center', padding: '1rem', zIndex: 999 }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ background: '#fff', borderRadius: '18px', padding: '1.5rem', width: 'min(840px, 100%)', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '1.5rem' }}
          >
            <div style={{ background: '#1c1917', borderRadius: '14px', padding: '1.1rem', color: '#fff' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.6rem' }}>
                <span style={{ fontSize: '0.74rem', color: '#d7b89c', fontWeight: 700 }}>DRAG TO ROTATE IN 3D</span>
                <div style={{ display: 'flex', gap: '0.35rem' }}>
                  <button
                    onClick={() => setViewMode3D('single')}
                    style={{ padding: '0.25rem 0.65rem', borderRadius: '6px', border: '1px solid #444', background: viewMode3D === 'single' ? 'var(--accent)' : '#2c2825', color: '#fff', fontSize: '0.75rem', cursor: 'pointer' }}
                  >
                    {activeTile.isSquareSwatch ? '1 Tile' : 'Concept View'}
                  </button>
                  {activeTile.isSquareSwatch && (
                    <button
                      onClick={() => setViewMode3D('grid')}
                      style={{ padding: '0.25rem 0.65rem', borderRadius: '6px', border: '1px solid #444', background: viewMode3D === 'grid' ? 'var(--accent)' : '#2c2825', color: '#fff', fontSize: '0.75rem', cursor: 'pointer' }}
                    >
                      3×3 Laid
                    </button>
                  )}
                </div>
              </div>

              <div
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerLeave={handlePointerUp}
                style={{ height: '265px', display: 'grid', placeItems: 'center', perspective: '950px', cursor: dragging ? 'grabbing' : 'grab', userSelect: 'none', touchAction: 'none' }}
              >
                <div
                  style={{
                    width: activeTile.isSquareSwatch ? '190px' : '220px',
                    height: activeTile.isSquareSwatch ? '190px' : '245px',
                    borderRadius: '8px',
                    overflow: 'hidden',
                    position: 'relative',
                    backgroundColor: activeTile.isSquareSwatch ? groutColor : '#2a2623',
                    padding: viewMode3D === 'grid' && activeTile.isSquareSwatch ? '3px' : '0px',
                    display: 'grid',
                    gridTemplateColumns: viewMode3D === 'grid' && activeTile.isSquareSwatch ? 'repeat(3, 1fr)' : '1fr',
                    gap: viewMode3D === 'grid' && activeTile.isSquareSwatch ? '3px' : '0px',
                    transform: `rotateX(${tiltX}deg) rotateY(${tiltY}deg)`,
                    transition: dragging ? 'none' : 'transform 0.12s ease-out',
                    boxShadow: '0 22px 42px rgba(0,0,0,0.6), 4px 6px 0px #8b8278',
                  }}
                >
                  {(viewMode3D === 'grid' && activeTile.isSquareSwatch ? [1, 2, 3, 4, 5, 6, 7, 8, 9] : [1]).map((cell) => (
                    <div
                      key={cell}
                      style={{
                        backgroundImage: `url("${activeTile.isSquareSwatch ? activeTile.swatchUrl || activeTile.imageUrl : activeTile.imageUrl}")`,
                        backgroundSize: activeTile.isSquareSwatch ? 'cover' : 'contain',
                        backgroundRepeat: 'no-repeat',
                        backgroundPosition: 'center',
                        borderRadius: viewMode3D === 'grid' ? '2px' : '6px',
                      }}
                    />
                  ))}
                  <div style={{ position: 'absolute', inset: 0, background: `linear-gradient(${115 + tiltY}deg, rgba(255,255,255,0.22) 0%, rgba(255,255,255,0) 55%)`, pointerEvents: 'none' }} />
                </div>
              </div>

              <div style={{ display: 'grid', gap: '0.35rem', fontSize: '0.78rem', marginTop: '0.4rem' }}>
                <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.6rem' }}>
                  <span>Tilt:</span>
                  <input type="range" min="-45" max="50" value={tiltX} onChange={(e) => setTiltX(Number(e.target.value))} style={{ flex: 1 }} />
                </label>
                <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.6rem' }}>
                  <span>Rotate:</span>
                  <input type="range" min="-55" max="55" value={tiltY} onChange={(e) => setTiltY(Number(e.target.value))} style={{ flex: 1 }} />
                </label>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '0.6rem' }}>
                {activeTile.isSquareSwatch ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.75rem' }}>
                    <span>Grout:</span>
                    {['#f3ede2', '#b8b2a8', '#33302c'].map((c) => (
                      <button
                        key={c}
                        onClick={() => setGroutColor(c)}
                        style={{ width: '18px', height: '18px', borderRadius: '50%', background: c, border: groutColor === c ? '2px solid #fff' : '1px solid #666', cursor: 'pointer' }}
                      />
                    ))}
                  </div>
                ) : (
                  <span style={{ fontSize: '0.72rem', color: '#cfc8be' }}>Complete room concept preview</span>
                )}
                <button
                  onClick={() => {
                    setTiltX(activeTile.isSquareSwatch ? 16 : 8);
                    setTiltY(activeTile.isSquareSwatch ? -18 : -12);
                  }}
                  style={{ background: 'transparent', border: 'none', color: '#d7b89c', fontSize: '0.75rem', cursor: 'pointer' }}
                >
                  Reset Angle
                </button>
              </div>
            </div>

            <div>
              <small style={{ color: 'var(--accent)', fontWeight: 700 }}>{activeTile.brand}</small>
              <h2 style={{ margin: '0.25rem 0 0.75rem' }}>{activeTile.name}</h2>
              <p><strong>Size:</strong> {activeTile.size}</p>
              <p><strong>Finish:</strong> {activeTile.finish}</p>
              <p><strong>Thickness:</strong> {activeTile.thickness}</p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem', marginTop: '1.1rem' }}>
                <button className="btn-primary" onClick={() => sendToVisualizer(activeTile)}>
                  Try in AI Visualizer
                </button>
                <button
                  onClick={() => {
                    setQuoteTile(activeTile);
                    setActiveTile(null);
                    document.getElementById('quote')?.scrollIntoView({ behavior: 'smooth' });
                  }}
                  style={{ padding: '0.65rem 1rem', borderRadius: '10px', border: '1px solid var(--border)', background: '#fff', cursor: 'pointer' }}
                >
                  Estimate Boxes & Enquire
                </button>
                <button
                  onClick={() => setActiveTile(null)}
                  style={{ padding: '0.65rem 1rem', borderRadius: '10px', border: '1px solid var(--border)', background: '#fff', cursor: 'pointer' }}
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}