import { useId } from 'react';

/**
 * Unified luxury brand mark for Peakclips — Split Apex Prism:
 * Two interlocking 60-deg architectural blades cleaved by an irradiation-calibrated
 * precision cut slice, housed inside an obsidian studio tile with champagne brass trim.
 */
export default function PeakclipsLogo({
  size = 32,
  className = '',
  showWordmark = false,
  variant = 'tile',
}) {
  const uid = useId().replace(/:/g, '');
  const tileGradId = `pk-tile-${uid}`;
  const brassGradId = `pk-brass-${uid}`;

  const leftWing =
    'M 27.0 202.6 L 121.0 39.8 C 123.1 36.1 128.0 36.1 130.1 39.8 ' +
    'L 158.6 89.2 L 93.1 202.6 C 91.7 205.1 89.0 206.6 86.0 206.6 ' +
    'L 30.2 206.6 C 27.0 206.6 25.3 204.2 27.0 202.6 Z';

  const rightPeak =
    'M 122.0 202.6 L 171.6 116.7 C 173.7 113.0 178.5 113.0 180.6 116.7 ' +
    'L 229.0 200.6 C 230.9 203.8 228.6 206.6 224.8 206.6 L 125.2 206.6 ' +
    'C 122.0 206.6 120.3 204.2 122.0 202.6 Z';

  const tileOutline =
    'M 60 4 L 196 4 A 56 56 0 0 1 252 60 L 252 196 A 56 56 0 0 1 196 252 ' +
    'L 60 252 A 56 56 0 0 1 4 196 L 4 60 A 56 56 0 0 1 60 4 Z';

  const bezelRing =
    'M 60 4 L 196 4 A 56 56 0 0 1 252 60 L 252 196 A 56 56 0 0 1 196 252 ' +
    'L 60 252 A 56 56 0 0 1 4 196 L 4 60 A 56 56 0 0 1 60 4 Z ' +
    'M 60 9 A 51 51 0 0 0 9 60 L 9 196 A 51 51 0 0 0 60 247 ' +
    'L 196 247 A 51 51 0 0 0 247 196 L 247 60 A 51 51 0 0 0 196 9 Z';

  return (
    <span className={`inline-flex items-center gap-2.5 select-none ${className}`}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 256 256"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <defs>
          <linearGradient id={tileGradId} x1="0" y1="0" x2="256" y2="256" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#1E1E22" />
            <stop offset="100%" stopColor="#0B0B0D" />
          </linearGradient>
          <linearGradient id={brassGradId} x1="120" y1="112" x2="230" y2="210" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#F5CA80" />
            <stop offset="55%" stopColor="#D9963F" />
            <stop offset="100%" stopColor="#A8661C" />
          </linearGradient>
        </defs>

        {variant === 'symbol' ? (
          <g>
            <path d={leftWing} fill="#F4F1EA" />
            <path d={rightPeak} fill={`url(#${brassGradId})`} />
          </g>
        ) : (
          <g>
            <path d={tileOutline} fill={`url(#${tileGradId})`} />
            <path d={bezelRing} fill="#D9963F" fillOpacity="0.26" fillRule="evenodd" />
            <g transform="translate(41 44) scale(0.68)">
              <path d={leftWing} fill="#F4F1EA" />
              <path d={rightPeak} fill={`url(#${brassGradId})`} />
            </g>
          </g>
        )}
      </svg>

      {showWordmark && (
        <span className="font-medium tracking-[-0.02em] text-ink text-[16px] leading-none">
          Peakclips
        </span>
      )}
    </span>
  );
}
