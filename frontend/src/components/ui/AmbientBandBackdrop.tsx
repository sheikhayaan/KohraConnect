import type { RiskBand } from '../../types/contracts';

interface AmbientBandBackdropProps {
  band: RiskBand | null;
}

/**
 * Deep charcoal-slate backdrop with band-reactive radial glow cross-fading smoothly
 * between emerald (GREEN), amber (AMBER), and crimson (RED).
 */
export function AmbientBandBackdrop({ band }: AmbientBandBackdropProps) {
  return (
    <div
      aria-hidden="true"
      data-testid="ambient-band-backdrop"
      data-band={band ?? 'NONE'}
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#0b0f14]"
    >
      {/* Subtle twilight slate-sky glow on landing screen (NONE) */}
      <div
        className="absolute inset-0 transition-opacity duration-700 ease-in-out"
        style={{
          opacity: band === null ? 1 : 0,
          background:
            'radial-gradient(65% 50% at 50% 0%, rgba(56, 189, 248, 0.14) 0%, rgba(15, 21, 29, 0) 70%), radial-gradient(45% 40% at 85% 85%, rgba(16, 185, 129, 0.08) 0%, rgba(11, 15, 20, 0) 70%)',
        }}
      />

      {/* GREEN: Emerald radial aura */}
      <div
        className="absolute inset-0 transition-opacity duration-700 ease-in-out"
        style={{
          opacity: band === 'GREEN' ? 1 : 0,
          background:
            'radial-gradient(70% 52% at 28% 8%, rgba(16, 185, 129, 0.20) 0%, rgba(11, 15, 20, 0) 68%), radial-gradient(50% 45% at 82% 88%, rgba(56, 189, 248, 0.10) 0%, rgba(11, 15, 20, 0) 72%)',
        }}
      />

      {/* AMBER: Warm amber radial aura */}
      <div
        className="absolute inset-0 transition-opacity duration-700 ease-in-out"
        style={{
          opacity: band === 'AMBER' ? 1 : 0,
          background:
            'radial-gradient(72% 54% at 28% 8%, rgba(245, 158, 11, 0.22) 0%, rgba(11, 15, 20, 0) 68%), radial-gradient(52% 45% at 80% 88%, rgba(217, 119, 6, 0.12) 0%, rgba(11, 15, 20, 0) 72%)',
        }}
      />

      {/* RED: Crimson radial aura */}
      <div
        className="absolute inset-0 transition-opacity duration-700 ease-in-out"
        style={{
          opacity: band === 'RED' ? 1 : 0,
          background:
            'radial-gradient(74% 56% at 28% 8%, rgba(244, 63, 94, 0.25) 0%, rgba(11, 15, 20, 0) 70%), radial-gradient(55% 48% at 82% 88%, rgba(225, 29, 72, 0.14) 0%, rgba(11, 15, 20, 0) 74%)',
        }}
      />
    </div>
  );
}
