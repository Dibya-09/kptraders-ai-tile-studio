export default function IntroVision({ onExploreClick }) {
  return (
    <section style={{ padding: "48px 20px", textAlign: "center", background: "#faf8f5", color: "#1f2937", borderBottom: "1px solid #e5e7eb" }}>
      <p style={{ fontSize: "13px", fontWeight: 700, letterSpacing: "2px", color: "#b45309", textTransform: "uppercase" }}>
        Serving Homes & Builders Across Odisha
      </p>
      <h1 style={{ fontSize: "clamp(28px, 5vw, 48px)", margin: "12px 0", fontWeight: 800 }}>
        Your Father’s Shop Name — Tiles &amp; Marbles
      </h1>
      <p style={{ maxWidth: "650px", margin: "0 auto 24px", fontSize: "16px", lineHeight: 1.6, color: "#4b5563" }}>
        Our vision is simple: bring genuine, showroom-quality wall tiles, floor vitrified
        slabs, marble, and granite to every doorstep in Odisha with transparent pricing
        and smart visual previews before you buy.
      </p>
      <button
        onClick={onExploreClick}
        style={{ padding: "12px 26px", fontSize: "15px", fontWeight: 600, background: "#1f2937", color: "#fff", border: "none", borderRadius: "8px", cursor: "pointer" }}
      >
        Explore Tile Catalogue ↓
      </button>
    </section>
  );
}