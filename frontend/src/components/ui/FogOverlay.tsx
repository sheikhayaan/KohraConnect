interface FogOverlayProps {
  visibilityMeters: number | null;
  active: boolean;
}

/**
 * GPU-light multi-layered CSS fog overlay using soft radial-gradient sheets
 * (transform + opacity only, no expensive filter blur) that thickens and shifts
 * toward atmospheric slate-grey as fog_visibility_m drops from 900m to 80m.
 */
export function FogOverlay({ visibilityMeters, active }: FogOverlayProps) {
  const density = (() => {
    if (!active) return 0;
    if (visibilityMeters === null) return 0.45;
    const clamped = Math.max(80, Math.min(900, visibilityMeters));
    return (900 - clamped) / (900 - 80);
  })();

  // Interpolate mist RGB from cool midnight mist (164, 182, 202) to dense slate-grey (148, 163, 184)
  const r = Math.round(164 - density * 16);
  const g = Math.round(182 - density * 19);
  const b = Math.round(202 - density * 18);

  const layer1Opacity = Number((0.06 + density * 0.34).toFixed(3));
  const layer2Opacity = Number((0.04 + density * 0.30).toFixed(3));
  const edgeBankOpacity = Number((density * 0.26).toFixed(3));

  return (
    <div
      aria-hidden="true"
      data-testid="dynamic-fog-overlay"
      data-fog-density={density.toFixed(2)}
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden transition-opacity duration-700 ease-out"
      style={{ opacity: active ? 1 : 0 }}
    >
      {/* Edge & bottom rolling slate-grey fog bank */}
      <div
        className="absolute inset-0 transition-opacity duration-700 ease-out"
        style={{
          opacity: edgeBankOpacity,
          background: `linear-gradient(180deg, rgba(${r}, ${g}, ${b}, 0.10) 0%, rgba(${r}, ${g}, ${b}, 0.04) 45%, rgba(${r}, ${g}, ${b}, 0.55) 100%)`,
        }}
      />

      {/* Drifting Soft Mist Sheet 1 */}
      <div
        className="animate-fog-slow absolute -inset-x-28 -top-12 bottom-0 transition-opacity duration-700 ease-out"
        style={{
          opacity: layer1Opacity,
          background: `radial-gradient(58% 46% at 18% 22%, rgba(${r}, ${g}, ${b}, 0.42) 0%, rgba(${r}, ${g}, ${b}, 0.16) 42%, rgba(${r}, ${g}, ${b}, 0) 76%),
                       radial-gradient(62% 48% at 84% 74%, rgba(${r}, ${g}, ${b}, 0.48) 0%, rgba(${r}, ${g}, ${b}, 0.18) 44%, rgba(${r}, ${g}, ${b}, 0) 78%)`,
        }}
      />

      {/* Drifting Soft Mist Sheet 2 */}
      <div
        className="animate-fog-reverse absolute -inset-x-28 top-0 -bottom-12 transition-opacity duration-700 ease-out"
        style={{
          opacity: layer2Opacity,
          background: `radial-gradient(54% 42% at 74% 20%, rgba(${r}, ${g}, ${b}, 0.36) 0%, rgba(${r}, ${g}, ${b}, 0.12) 40%, rgba(${r}, ${g}, ${b}, 0) 74%),
                       radial-gradient(72% 52% at 28% 88%, rgba(${r}, ${g}, ${b}, 0.52) 0%, rgba(${r}, ${g}, ${b}, 0.20) 45%, rgba(${r}, ${g}, ${b}, 0) 78%)`,
        }}
      />
    </div>
  );
}
