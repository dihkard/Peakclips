/**
 * Flat geometric brand mark for Peakclips:
 * Solid #EDEDED wave-cut peak glyph centered on a crisp #141416 tile with hairline border.
 */
export default function PeakclipsLogo({ size = 32, className = '', showWordmark = false }) {
  return (
    <span className={`inline-flex items-center gap-2.5 select-none ${className}`}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect
          x="0.5"
          y="0.5"
          width="31"
          height="31"
          rx="7"
          fill="#141416"
          stroke="rgba(255,255,255,0.12)"
          strokeWidth="1"
        />
        {/* Primary signal peak cut cleanly along the edit angle */}
        <path
          d="M7 22.5L14 9.5L17.5 16L15.8 19.1L14 15.8L10.4 22.5H7Z"
          fill="#EDEDED"
        />
        {/* Clipped right harmonic wedge */}
        <path
          d="M16.4 22.5L20.7 14.5L25 22.5H16.4Z"
          fill="#EDEDED"
        />
      </svg>

      {showWordmark && (
        <span className="font-medium tracking-[-0.02em] text-ink text-[16px] leading-none">
          Peakclips
        </span>
      )}
    </span>
  );
}
