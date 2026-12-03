import React, { useMemo, useState } from 'react';
import { Activity, MessageSquare, Scissors, Volume2 } from 'lucide-react';

const FORMAT_MODES = [
  {
    id: '9:16',
    label: '9:16',
    mode: 'Vertical Shorts / Reels / TikTok',
    durationLabel: '48:20',
    durationSec: 2900,
    imageSrc: '/screens/workbench-gotaga.webp',
    imageAlt: 'Gotaga and Zack Nani seated in live studio conversation ready for tracked 9:16 framing',
    ticks: ['00:00', '16:00', '32:00', '48:20'],
    clips: [
      {
        id: 'v-1',
        range: '06:14 - 06:58',
        startSec: 374,
        endSec: 418,
        score: 94,
        audio: 92,
        chat: 90,
        stitch: 96,
        focalX: 0.24,
        framingNote: 'Gotaga close-up',
        title: 'Gotaga breaks down Twitch tournament pressure',
        caption: 'Setup line pulled 11s earlier before the crowd laugh erupted',
      },
      {
        id: 'v-2',
        range: '21:10 - 21:54',
        startSec: 1270,
        endSec: 1314,
        score: 89,
        audio: 87,
        chat: 86,
        stitch: 92,
        focalX: 0.78,
        framingNote: 'Host reaction',
        title: 'Zack reacts to tournament roster bet live',
        caption: 'MediaPipe speaker lock stays smooth across rapid cross-talk',
      },
      {
        id: 'v-3',
        range: '39:02 - 39:46',
        startSec: 2342,
        endSec: 2386,
        score: 85,
        audio: 83,
        chat: 81,
        stitch: 89,
        focalX: 0.5,
        framingNote: 'Center jersey trophy',
        title: 'Team trophy moment tracked cleanly between pauses',
        caption: 'Word-synced captions pinned to safe vertical zone',
      },
    ],
    seriesSeed: { base: 0.24, peaks: [0.13, 0.45, 0.81], chatScale: 0.84 },
  },
  {
    id: '1:1',
    label: '1:1',
    mode: 'Square social feed framing',
    durationLabel: '48:20',
    durationSec: 2900,
    imageSrc: '/screens/workbench-gotaga.webp',
    imageAlt: 'Gotaga and Zack Nani two-shot framed inside a balanced 1:1 square aperture',
    ticks: ['00:00', '16:00', '32:00', '48:20'],
    clips: [
      {
        id: 'sq-1',
        range: '06:14 - 06:58',
        startSec: 374,
        endSec: 418,
        score: 91,
        audio: 89,
        chat: 87,
        stitch: 94,
        focalX: 0.36,
        framingNote: 'Guest + desk square',
        title: 'Co-host question kept intact ahead of Gotaga punchline',
        caption: 'Square safe zone keeps microphone rig and guest gestures clear',
      },
      {
        id: 'sq-2',
        range: '18:40 - 19:22',
        startSec: 1120,
        endSec: 1162,
        score: 88,
        audio: 85,
        chat: 86,
        stitch: 91,
        focalX: 0.64,
        framingNote: 'Reaction square',
        title: 'Live chat consensus burst aligned to 4s stream delay',
        caption: 'Trimmed cleanly around vocal silence threshold',
      },
      {
        id: 'sq-3',
        range: '41:12 - 41:56',
        startSec: 2472,
        endSec: 2516,
        score: 84,
        audio: 82,
        chat: 80,
        stitch: 88,
        focalX: 0.5,
        framingNote: 'Balanced studio frame',
        title: 'Dual host sign-off with Gentle Mates trophy prop',
        caption: 'Exported ready for X, LinkedIn, and Square embeds',
      },
    ],
    seriesSeed: { base: 0.22, peaks: [0.14, 0.41, 0.85], chatScale: 0.8 },
  },
  {
    id: '16:9',
    label: '16:9',
    mode: 'Full widescreen highlight clip',
    durationLabel: '48:20',
    durationSec: 2900,
    imageSrc: '/screens/workbench-gotaga.webp',
    imageAlt: 'Full 16:9 widescreen studio capture of Gotaga and Zack Nani',
    ticks: ['00:00', '16:00', '32:00', '48:20'],
    clips: [
      {
        id: 'w-1',
        range: '06:14 - 06:58',
        startSec: 374,
        endSec: 418,
        score: 93,
        audio: 91,
        chat: 90,
        stitch: 95,
        focalX: 0.5,
        framingNote: 'Full studio two-shot',
        title: 'Unedited wide conversation cut with instant peak intro',
        caption: 'Zero crop loss while trimming dead air across long dialogue',
      },
      {
        id: 'w-2',
        range: '25:15 - 26:04',
        startSec: 1515,
        endSec: 1564,
        score: 88,
        audio: 86,
        chat: 85,
        stitch: 90,
        focalX: 0.5,
        framingNote: 'Wide table reaction',
        title: 'Full debate arc kept together across three speaker turns',
        caption: 'Narrative topic lock keeps story arc cohesive for YouTube',
      },
      {
        id: 'w-3',
        range: '36:50 - 37:38',
        startSec: 2210,
        endSec: 2258,
        score: 84,
        audio: 80,
        chat: 82,
        stitch: 87,
        focalX: 0.5,
        framingNote: 'Clean exit point',
        title: 'Chapter ending snapped automatically on applause drop',
        caption: 'Exported in H.264 MP4 with lossless audio track',
      },
    ],
    seriesSeed: { base: 0.21, peaks: [0.15, 0.53, 0.77], chatScale: 0.82 },
  },
];

function formatClock(sec, includeHours) {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  if (includeHours || h > 0) return `${pad(h)}:${pad(m)}:${pad(rem)}`;
  return `${pad(m)}:${pad(rem)}`;
}

function buildScenarioSeries(mode) {
  const count = 72;
  const bins = [];
  const { base, peaks, chatScale } = mode.seriesSeed;
  for (let i = 0; i < count; i++) {
    const u = i / (count - 1);
    const t = u * mode.durationSec;

    let burst = 0;
    peaks.forEach((p, idx) => {
      const dist = (u - p) / 0.048;
      const amp = idx === 1 ? 0.64 : idx === 0 ? 0.56 : 0.46;
      burst += Math.exp(-(dist * dist)) * amp;
    });

    const audio = Math.min(
      0.96,
      Math.max(
        0.1,
        base +
          Math.sin(u * 19 + mode.durationSec * 0.01) * 0.09 +
          Math.cos(u * 41) * 0.05 +
          burst * 0.65
      )
    );
    const chat = Math.min(
      0.98,
      Math.max(0.08, base * 0.65 + Math.sin(u * 13 + 1.4) * 0.06 + burst * 0.88 * chatScale)
    );
    const fused = Math.min(0.98, Math.max(0.12, audio * 0.44 + chat * 0.56));
    bins.push({ u, t, audio, chat, fused });
  }
  return bins;
}

function toPolyline(bins, key, width, height) {
  return bins
    .map((b, idx) => {
      const x = ((idx / (bins.length - 1)) * width).toFixed(1);
      const y = (height - 8 - b[key] * (height - 16)).toFixed(1);
      return `${x},${y}`;
    })
    .join(' ');
}

function computeCropBounds(ratioId, focalX) {
  if (ratioId === '16:9') return { left: 0.03, right: 0.97 };
  const widthFrac = ratioId === '9:16' ? 0.316 : 0.562;
  const half = widthFrac / 2;
  const cx = Math.min(0.96 - half, Math.max(0.04 + half, focalX));
  return { left: cx - half, right: cx + half };
}

function RatioStage({ mode, clip }) {
  const { left, right } = computeCropBounds(mode.id, clip.focalX);
  const leftPct = (left * 100).toFixed(2);
  const rightRemainPct = ((1 - right) * 100).toFixed(2);
  const rightOffsetPct = (right * 100).toFixed(2);
  const leftMaskShiftPct = ((1 - left) * 100).toFixed(2);

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2 px-1 font-mono text-xs tabular-nums">
        <span className="text-[#f4f1ea] whitespace-nowrap">{clip.range}</span>
        <span className="text-[#8d8b86] whitespace-nowrap">
          {mode.id} · {clip.framingNote}
        </span>
      </div>

      <div className="relative aspect-video w-full overflow-hidden rounded-[12px] border border-[rgba(244,241,234,0.14)] bg-[#0a0a0b]">
        <img
          src={mode.imageSrc}
          alt={mode.imageAlt}
          className="h-full w-full object-cover object-center brightness-95"
        />

        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-black/65 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]"
          style={{ transform: `translate3d(-${leftMaskShiftPct}%, 0, 0)` }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-black/65 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]"
          style={{ transform: `translate3d(${rightOffsetPct}%, 0, 0)` }}
        />

        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]"
          style={{ transform: `translate3d(${leftPct}%, 0, 0)` }}
        >
          <div className="absolute left-0 top-0 bottom-0 w-px bg-[#f4f1ea]/85" />
          <div className="absolute left-0 top-0 h-3 w-3 border-l-2 border-t-2 border-[#c98a3b]" />
          <div className="absolute left-0 bottom-0 h-3 w-3 border-l-2 border-b-2 border-[#c98a3b]" />
        </div>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]"
          style={{ transform: `translate3d(-${rightRemainPct}%, 0, 0)` }}
        >
          <div className="absolute right-0 top-0 bottom-0 w-px bg-[#f4f1ea]/85" />
          <div className="absolute right-0 top-0 h-3 w-3 border-r-2 border-t-2 border-[#c98a3b]" />
          <div className="absolute right-0 bottom-0 h-3 w-3 border-r-2 border-b-2 border-[#c98a3b]" />
        </div>
      </div>
    </div>
  );
}

export default function SignalHeroPreview() {
  const [ratioIdx, setRatioIdx] = useState(0);
  const [clipIdx, setClipIdx] = useState(0);
  const [hoverU, setHoverU] = useState(null);

  const mode = FORMAT_MODES[ratioIdx];
  const clip = mode.clips[clipIdx] || mode.clips[0];
  const bins = useMemo(() => buildScenarioSeries(mode), [mode]);

  const svgW = 720;
  const svgH = 96;
  const includeHours = mode.durationSec >= 3600;

  const activeCenterSec = (clip.startSec + clip.endSec) / 2;
  const playheadU = Math.min(1, Math.max(0, activeCenterSec / mode.durationSec));
  const inspectU = hoverU !== null ? hoverU : playheadU;
  const inspectBin =
    bins[Math.min(bins.length - 1, Math.max(0, Math.round(inspectU * (bins.length - 1))))];

  const handleRatioChange = (idx) => {
    setRatioIdx(idx);
    setClipIdx(0);
    setHoverU(null);
  };

  const handleSvgMove = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width) return;
    setHoverU(Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)));
  };

  const handleSvgClick = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width) return;
    const u = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const clickedSec = u * mode.durationSec;

    let bestIdx = 0;
    let bestDist = Infinity;
    mode.clips.forEach((c, idx) => {
      const dist = Math.abs(clickedSec - (c.startSec + c.endSec) / 2);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = idx;
      }
    });
    setClipIdx(bestIdx);
  };

  return (
    <div
      className="landing-surface rounded-[16px] p-3 text-left"
      aria-label="Interactive Peakclips output aspect ratio and signal workbench"
    >
      {/* Unified 3-Aspect Framing Switcher ONLY: 9:16 | 1:1 | 16:9 */}
      <div className="pb-3 border-b border-[rgba(244,241,234,0.12)]">
        <div
          className="grid grid-cols-3 gap-1 p-1 rounded-[10px] bg-[#161619] border border-[rgba(244,241,234,0.12)]"
          role="group"
          aria-label="Output frame aspect ratio"
        >
          {FORMAT_MODES.map((m, idx) => {
            const active = idx === ratioIdx;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => handleRatioChange(idx)}
                aria-pressed={active}
                title={m.mode}
                className={`px-3 min-h-[44px] sm:min-h-0 sm:h-9 rounded-[6px] font-mono text-sm font-medium tabular-nums inline-flex items-center justify-center transition-[background-color] duration-100 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  active ? 'bg-[#f4f1ea] text-[#0a0a0b]' : 'bg-transparent text-[#c8c5be] hover:text-[#f4f1ea]'
                }`}
              >
                {m.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Stage + Signal Telemetry Split */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3 pt-3">
        <div className="xl:col-span-7 min-w-0">
          <RatioStage mode={mode} clip={clip} />
        </div>

        <div className="xl:col-span-5 min-w-0 landing-card rounded-[12px] p-3 flex flex-col justify-between gap-3">
          <div className="space-y-2">
            <h3 className="text-base font-medium text-[#f4f1ea] leading-snug m-0">
              {clip.title}
            </h3>
            <p className="text-sm text-[#b9b6af] leading-snug">{clip.caption}</p>
            <div className="flex items-center justify-between gap-2 pt-1 font-mono text-xs tabular-nums">
              <span className="text-[#b9b6af]">Cut {clipIdx + 1} · {clip.range}</span>
              <span
                className={`font-medium shrink-0 ${
                  clip.score >= 85 ? 'text-[#c98a3b]' : 'text-[#f4f1ea]'
                }`}
              >
                {clip.score}/100
              </span>
            </div>
          </div>

          <div className="space-y-2 pt-3 border-t border-[rgba(244,241,234,0.12)]">
            {[
              { icon: Volume2, label: 'Audio energy', value: clip.audio, accent: false },
              { icon: MessageSquare, label: 'Chat velocity', value: clip.chat, accent: false },
              { icon: Scissors, label: 'Context stitch', value: clip.stitch, accent: true },
            ].map((row) => (
              <div key={row.label} className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-2 text-[#b9b6af]">
                    <row.icon size={16} strokeWidth={1.5} className="text-[#8d8b86] shrink-0" />
                    <span>{row.label}</span>
                  </span>
                  <span className="font-mono text-[#f4f1ea] tabular-nums">{row.value}%</span>
                </div>
                <div className="h-1 w-full rounded-[4px] bg-white/[0.08] overflow-hidden">
                  <div
                    className={`h-full rounded-[4px] origin-left transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                      row.accent ? 'bg-[#c98a3b]' : 'bg-[#f4f1ea]'
                    }`}
                    style={{ transform: `scaleX(${row.value / 100})` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Interactive Multimodal Waveform + Cut Brackets */}
      <div className="mt-4 landing-card rounded-[12px] p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="inline-flex items-center gap-2 text-base font-medium text-[#f4f1ea] m-0">
            <Activity size={16} strokeWidth={1.5} className="text-[#8d8b86] shrink-0" />
            <span>Clip signal timeline</span>
          </h3>

          <div className="flex flex-wrap items-center gap-3 font-mono text-xs tabular-nums">
            <span className="text-[#b9b6af]">{formatClock(inspectBin.t, includeHours)}</span>
            <span className="text-[#c98a3b]">Fused {Math.round(inspectBin.fused * 100)}%</span>
            <span className="text-[#f4f1ea]">Chat {Math.round(inspectBin.chat * 100)}%</span>
            <span className="text-[#8d8b86]">Audio {Math.round(inspectBin.audio * 100)}%</span>
          </div>
        </div>

        <div className="rounded-[8px] bg-[#0a0a0b] border border-[rgba(244,241,234,0.12)] p-2">
          <div className="flex items-center justify-between pb-1.5 font-mono text-xs text-[#8d8b86] tabular-nums">
            {mode.ticks.map((tk) => (
              <span key={tk}>{tk}</span>
            ))}
          </div>
          <svg
            viewBox={`0 0 ${svgW} ${svgH}`}
            className="w-full h-24 block cursor-crosshair select-none"
            preserveAspectRatio="none"
            onMouseMove={handleSvgMove}
            onMouseLeave={() => setHoverU(null)}
            onClick={handleSvgClick}
            role="img"
            aria-label="Interactive multimodal waveform for audio energy, chat velocity, and fused peak heat"
          >
            {[0.25, 0.5, 0.75].map((pct) => (
              <line
                key={pct}
                x1={0}
                x2={svgW}
                y1={svgH * pct}
                y2={svgH * pct}
                stroke="rgba(244, 241, 234, 0.08)"
                strokeWidth="1"
              />
            ))}

            {mode.clips.map((c, idx) => {
              const x = (c.startSec / mode.durationSec) * svgW;
              const w = Math.max(10, ((c.endSec - c.startSec) / mode.durationSec) * svgW);
              const selected = idx === clipIdx;
              return (
                <g key={c.id}>
                  <rect
                    x={x}
                    y={0}
                    width={w}
                    height={svgH}
                    fill={selected ? 'rgba(201, 138, 59, 0.16)' : 'rgba(244, 241, 234, 0.04)'}
                  />
                  <line
                    x1={x}
                    x2={x + w}
                    y1={1}
                    y2={1}
                    stroke={selected ? '#c98a3b' : 'rgba(244, 241, 234, 0.28)'}
                    strokeWidth="2"
                  />
                </g>
              );
            })}

            <polyline fill="none" stroke="#8d8b86" strokeWidth="1.4" points={toPolyline(bins, 'audio', svgW, svgH)} />
            <polyline fill="none" stroke="#f4f1ea" strokeWidth="1.6" strokeOpacity="0.88" points={toPolyline(bins, 'chat', svgW, svgH)} />
            <polyline fill="none" stroke="#c98a3b" strokeWidth="2" points={toPolyline(bins, 'fused', svgW, svgH)} />

            <line
              x1={playheadU * svgW}
              x2={playheadU * svgW}
              y1={0}
              y2={svgH}
              stroke="#c98a3b"
              strokeOpacity="0.7"
              strokeWidth="1"
              strokeDasharray="3 3"
            />

            {hoverU !== null && (
              <line
                x1={hoverU * svgW}
                x2={hoverU * svgW}
                y1={0}
                y2={svgH}
                stroke="#f4f1ea"
                strokeOpacity="0.65"
                strokeWidth="1"
              />
            )}
          </svg>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {mode.clips.map((c, idx) => {
            const active = idx === clipIdx;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => setClipIdx(idx)}
                aria-pressed={active}
                className={`px-3 py-2 rounded-[8px] border text-left space-y-1 transition-[background-color,border-color,color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  active
                    ? 'bg-[#1c1c20] border-[#c98a3b]/65 text-[#f4f1ea]'
                    : 'bg-[#111113] border-[rgba(244,241,234,0.12)] text-[#b9b6af] hover:border-[rgba(244,241,234,0.28)] hover:text-[#f4f1ea]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-[#8d8b86]">Cut {idx + 1}</span>
                  <span
                    className={`font-mono text-xs tabular-nums shrink-0 ${
                      c.score >= 85 ? 'text-[#c98a3b]' : 'text-[#8d8b86]'
                    }`}
                  >
                    {c.score}/100
                  </span>
                </div>
                <span className="block font-mono text-xs tabular-nums whitespace-nowrap">
                  {c.range}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
