interface FogOverlayProps {
  visibilityMeters: number | null;
  active: boolean;
}

/**
 * Dynamic CSS fog overlay: drifting translucent mist layers that thicken and shift
 * toward slate-grey smoothly as fog_visibility_m drops from 900m down to 80m,
 * then clear smoothly on Clear Morning, while preserving WCAG 2.2 AA text contrast.
 */
export function FogOverlay({ visibilityMeters, active }: FogOverlayProps) {
  const density = (() => {
    if (!active) return 0;
    if (visibilityMeters === null) return 0.3;
    const clamped = Math.max(80, Math.min(900, visibilityMeters));
    return (900 - clamped) / (900 - 80);
  })();

  // Interpolate RGB from pale neutral mist (224, 226, 228) to slate-grey (142, 154, 166)
  const r = Math.round(224 - density * 82);
  const g = Math.round(226 - density * 72);
  const b = Math.round(228 - density * 62);

  const layer1Opacity = Number((density * 0.28).toFixed(3));
  const layer2Opacity = Number((density * 0.24).toFixed(3));
  const slateVeilOpacity = Number((density * 0.14).toFixed(3));

  return (
    <div
      aria-hidden="true"
      data-testid="dynamic-fog-overlay"
      data-fog-density={density.toFixed(2)}
      className="pointer-events-none absolute inset-0 z-0 overflow-hidden transition-opacity duration-700 ease-out"
      style={{ opacity: active ? 1 : 0 }}
    >
      {/* Atmospheric slate-grey thickening veil */}
      <div
        className="absolute inset-0 transition-all duration-700 ease-out"
        style={{
          backgroundColor: `rgb(${r}, ${g}, ${b})`,
          opacity: slateVeilOpacity,
        }}
      />

      {/* Drifting Mist Layer 1 */}
      <div
        className="animate-fog-slow absolute -inset-x-24 -top-12 bottom-0 transition-all duration-700 ease-out"
        style={{
          opacity: layer1Opacity,
          background: `radial-gradient(65% 48% at 22% 24%, rgba(${r}, ${g}, ${b}, 0.85) 0%, rgba(${r}, ${g}, ${b}, 0) 72%),
                       radial-gradient(60% 45% at 78% 68%, rgba(${r}, ${g}, ${b}, 0.78) 0%, rgba(${r}, ${g}, ${b}, 0) 74%)`,
          filter: `blur(${Math.round(24 + density * 20)}px)`,
        }}
      />

      {/* Drifting Mist Layer 2 */}
      <div
        className="animate-fog-reverse absolute -inset-x-24 top-0 -bottom-12 transition-all duration-700 ease-out"
        style={{
          opacity: layer2Opacity,
          background: `radial-gradient(58% 42% at 68% 22%, rgba(${r - 12}, ${g - 10}, ${b - 6}, 0.82) 0%, rgba(${r}, ${g}, ${b}, 0) 70%),
                       radial-gradient(70% 50% at 32% 82%, rgba(${r - 10}, ${g - 8}, ${b - 4}, 0.85) 0%, rgba(${r}, ${g}, ${b}, 0) 75%)`,
          filter: `blur(${Math.round(28 + density * 22)}px)`,
        }}
      />
    </div>
  );
}
