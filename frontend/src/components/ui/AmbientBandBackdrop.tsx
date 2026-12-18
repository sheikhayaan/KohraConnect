import type { RiskBand } from '../../types/contracts';

interface AmbientBandBackdropProps {
  band: RiskBand | null;
}

/**
 * Very low-contrast band-reactive paper tint that cross-fades cleanly on band change.
 * Keeps contrast high on paper surfaces without decorative gradient washes.
 */
export function AmbientBandBackdrop({ band }: AmbientBandBackdropProps) {
  return (
    <div
      aria-hidden="true"
      data-testid="ambient-band-backdrop"
      data-band={band ?? 'NONE'}
      className="pointer-events-none absolute inset-0 z-0 overflow-hidden"
    >
      {/* GREEN */}
      <div
        className="absolute inset-0 transition-opacity duration-700 ease-in-out"
        style={{
          opacity: band === 'GREEN' ? 1 : 0,
          backgroundColor: 'rgba(47, 115, 89, 0.03)',
        }}
      />
      {/* AMBER */}
      <div
        className="absolute inset-0 transition-opacity duration-700 ease-in-out"
        style={{
          opacity: band === 'AMBER' ? 1 : 0,
          backgroundColor: 'rgba(179, 116, 40, 0.045)',
        }}
      />
      {/* RED */}
      <div
        className="absolute inset-0 transition-opacity duration-700 ease-in-out"
        style={{
          opacity: band === 'RED' ? 1 : 0,
          backgroundColor: 'rgba(182, 70, 66, 0.045)',
        }}
      />
    </div>
  );
}
