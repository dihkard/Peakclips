import React, { useMemo, useRef, useState } from 'react';
import { Activity, BookOpen, Bookmark, Flame, MessageSquare, Volume2 } from 'lucide-react';

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function formatTimecode(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function valueToY(val, height) {
  const clamped = clamp(Number(val || 0), 0, 1);
  return height - clamped * (height - 16) - 8;
}

function buildPolyline(bins, key, width, height, duration) {
  if (!bins || bins.length === 0) return '';
  const maxT = Math.max(duration || 1, bins[bins.length - 1]?.t || 1);
  return bins
    .map((b, i) => {
      const t = Number.isFinite(b.t) ? b.t : i;
      const x = ((t / maxT) * width).toFixed(1);
      const y = valueToY(b[key], height).toFixed(1);
      return `${x},${y}`;
    })
    .join(' ');
}

function findNearestBin(bins, targetTime) {
  if (!bins || bins.length === 0) return null;
  let best = bins[0];
  let bestDist = Math.abs((Number.isFinite(best.t) ? best.t : 0) - targetTime);
  for (let i = 1; i < bins.length; i += 1) {
    const t = Number.isFinite(bins[i].t) ? bins[i].t : i;
    const dist = Math.abs(t - targetTime);
    if (dist < bestDist) {
      best = bins[i];
      bestDist = dist;
    }
  }
  return best;
}

export default function SignalTimeline({
  episodeContext,
  signalSummary,
  signalTimeline,
  chatBursts,
  clips = [],
  onSelectTime,
}) {
  const plotRef = useRef(null);
  const [hoverInfo, setHoverInfo] = useState(null);

  const hasContext = Boolean(episodeContext && episodeContext.topic);
  const hasTimeline = Array.isArray(signalTimeline) && signalTimeline.length > 0;

  const duration = useMemo(() => {
    return Math.max(
      1,
      signalTimeline?.[signalTimeline.length - 1]?.t || 60,
      ...(clips || []).map((c) => Number(c.end || 0))
    );
  }, [signalTimeline, clips]);

  const axisTicks = useMemo(() => {
    return [0, 0.25, 0.5, 0.75, 1].map((pct) => ({
      pct: pct * 100,
      label: formatTimecode(pct * duration),
    }));
  }, [duration]);

  if (!hasContext && !hasTimeline) return null;

  const svgW = 800;
  const svgH = 136;

  const handlePointerMove = (e) => {
    if (!plotRef.current || !hasTimeline) return;
    const rect = plotRef.current.getBoundingClientRect();
    const ratio = clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    const time = ratio * duration;
    const bin = findNearestBin(signalTimeline, time);
    const clipIdx = (clips || []).findIndex((c) => {
      const s = Math.max(0, Number(c.start || 0));
      const end = Math.max(s + 1, Number(c.end || s + 1));
      return time >= s && time <= end;
    });

    setHoverInfo({
      ratio,
      time,
      bin,
      clipIdx,
    });
  };

  const handlePlotClick = () => {
    if (!onSelectTime || !hoverInfo) return;
    onSelectTime(hoverInfo.time);
  };

  const tooltipAlignStyle =
    hoverInfo && hoverInfo.ratio > 0.65
      ? { right: `calc(${(1 - hoverInfo.ratio) * 100}% + 10px)` }
      : { left: `calc(${(hoverInfo?.ratio || 0) * 100}% + 10px)` };
  const hoveredClip =
    hoverInfo && hoverInfo.clipIdx >= 0 ? clips[hoverInfo.clipIdx] : null;
  const fusedPct = hoverInfo?.bin
    ? Math.round(clamp(Number(hoverInfo.bin.fused || 0), 0, 1) * 100)
    : 0;
  const chatScore = hoverInfo?.bin
    ? Math.round(clamp(Number(hoverInfo.bin.chat || 0), 0, 1) * 100)
    : 0;
  const audioPct = hoverInfo?.bin
    ? Math.round(clamp(Number(hoverInfo.bin.audio || 0), 0, 1) * 100)
    : 0;

  return (
    <div className="mb-6 space-y-4">
      {hasContext && (
        <div className="rounded-[12px] bg-[#111113] border border-white/[0.08] p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <BookOpen size={16} strokeWidth={1.5} className="text-[#a1a1aa] shrink-0" />
              <span className="text-xs font-medium text-[#a1a1aa]">Episode intelligence</span>
              {episodeContext.content_type && (
                <span className="font-mono text-xs px-2 py-1 rounded-[6px] bg-[#18181b] text-[#ededed] border border-white/[0.08]">
                  {episodeContext.content_type}
                </span>
              )}
            </div>
            {signalSummary && (
              <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums text-[#9898a1]">
                <span className="inline-flex items-center gap-2">
                  <Volume2 size={16} strokeWidth={1.5} className="text-[#a1a1aa]" />
                  {signalSummary.audio_peaks || 0}{' '}
                  {(signalSummary.audio_peaks || 0) === 1 ? 'audio peak' : 'audio peaks'}
                </span>
                {signalSummary.chat_total_messages > 0 && (
                  <span className="inline-flex items-center gap-2 text-[#ededed]">
                    <Flame size={16} strokeWidth={1.5} className="text-[#c98a3b]" />
                    {signalSummary.chat_bursts || 0}{' '}
                    {(signalSummary.chat_bursts || 0) === 1 ? 'chat explosion' : 'chat explosions'} · peak{' '}
                    {Math.round(signalSummary.chat_peak_explosion || 0)}/100
                  </span>
                )}
              </div>
            )}
          </div>

          <h3 className="text-base font-medium text-[#ededed]">{episodeContext.topic}</h3>
          {episodeContext.narrative_arc && (
            <p className="text-sm text-[#a1a1aa] leading-relaxed">
              {episodeContext.narrative_arc}
            </p>
          )}

          {Array.isArray(episodeContext.key_entities_and_callbacks) &&
            episodeContext.key_entities_and_callbacks.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-1">
                {episodeContext.key_entities_and_callbacks.slice(0, 8).map((cb, idx) => (
                  <span
                    key={idx}
                    className="text-xs px-2 py-1 rounded-[6px] bg-[#18181b] border border-white/[0.08] text-[#a1a1aa]"
                  >
                    {cb}
                  </span>
                ))}
              </div>
            )}
        </div>
      )}

      {hasTimeline && (
        <div className="rounded-[12px] bg-[#111113] border border-white/[0.08] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Activity size={16} strokeWidth={1.5} className="text-[#a1a1aa] shrink-0" />
              <h3 className="text-sm font-medium text-[#ededed]">Multimodal signal timeline</h3>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-xs text-[#a1a1aa]">
              <span className="inline-flex items-center gap-2 text-[#ededed]">
                <span className="w-3 h-0.5 bg-[#c98a3b] inline-block" />
                Fused heat
              </span>
              <span className="inline-flex items-center gap-2">
                <span className="w-3 h-0.5 bg-[#ededed] inline-block" />
                Chat explosion
              </span>
              <span className="inline-flex items-center gap-2 text-[#9898a1]">
                <span className="w-3 h-0.5 bg-[#71717a] inline-block" />
                Audio spike
              </span>
            </div>
          </div>

          <div className="rounded-[8px] bg-[#09090b] border border-white/[0.08] p-3 space-y-2">
            <div
              ref={plotRef}
              onMouseMove={handlePointerMove}
              onMouseLeave={() => setHoverInfo(null)}
              onClick={handlePlotClick}
              className="relative w-full h-36 cursor-crosshair select-none"
              role="presentation"
            >
              <svg
                viewBox={`0 0 ${svgW} ${svgH}`}
                className="w-full h-full block"
                preserveAspectRatio="none"
              >
                {[0.25, 0.5, 0.75].map((tick) => {
                  const y = (tick * svgH).toFixed(1);
                  return (
                    <line
                      key={tick}
                      x1={0}
                      x2={svgW}
                      y1={y}
                      y2={y}
                      stroke="rgba(255, 255, 255, 0.06)"
                      strokeWidth="1"
                      vectorEffect="non-scaling-stroke"
                    />
                  );
                })}

                {(clips || []).map((c, idx) => {
                  const s = Math.max(0, Number(c.start || 0));
                  const e = Math.max(s + 1, Number(c.end || s + 1));
                  const x = (s / duration) * svgW;
                  const w = Math.max(3, ((e - s) / duration) * svgW);
                  const isHoveredClip = hoverInfo?.clipIdx === idx;
                  return (
                    <rect
                      key={idx}
                      x={x}
                      y={0}
                      width={w}
                      height={svgH}
                      fill={isHoveredClip ? 'rgba(201, 138, 59, 0.18)' : 'rgba(255, 255, 255, 0.05)'}
                      stroke={isHoveredClip ? 'rgba(201, 138, 59, 0.55)' : 'rgba(255, 255, 255, 0.12)'}
                      strokeWidth="1"
                      vectorEffect="non-scaling-stroke"
                    />
                  );
                })}

                <polyline
                  fill="none"
                  stroke="#71717a"
                  strokeWidth="1.5"
                  vectorEffect="non-scaling-stroke"
                  points={buildPolyline(signalTimeline, 'audio', svgW, svgH, duration)}
                />

                <polyline
                  fill="none"
                  stroke="#ededed"
                  strokeOpacity="0.9"
                  strokeWidth="1.5"
                  vectorEffect="non-scaling-stroke"
                  points={buildPolyline(signalTimeline, 'chat', svgW, svgH, duration)}
                />

                <polyline
                  fill="none"
                  stroke="#c98a3b"
                  strokeWidth="2"
                  vectorEffect="non-scaling-stroke"
                  points={buildPolyline(signalTimeline, 'fused', svgW, svgH, duration)}
                />

                {(chatBursts || []).slice(0, 6).map((b, idx) => {
                  const x = (Math.min(duration, Number(b.peak_sec || 0)) / duration) * svgW;
                  return (
                    <line
                      key={`burst-line-${idx}`}
                      x1={x}
                      x2={x}
                      y1={0}
                      y2={svgH}
                      stroke="rgba(201, 138, 59, 0.45)"
                      strokeDasharray="3 3"
                      strokeWidth="1"
                      vectorEffect="non-scaling-stroke"
                    />
                  );
                })}
              </svg>

              {/* Burst marker dots rendered in HTML to remain circular at any aspect ratio */}
              <div className="pointer-events-none absolute inset-0">
                {(chatBursts || []).slice(0, 6).map((b, idx) => {
                  const pct = clamp(
                    (Math.min(duration, Number(b.peak_sec || 0)) / duration) * 100,
                    0,
                    100
                  );
                  return (
                    <span
                      key={`burst-dot-${idx}`}
                      style={{ left: `${pct}%`, top: '8px' }}
                      className="absolute -translate-x-1/2 -translate-y-1/2 w-2 h-2 rounded-full bg-[#c98a3b] border border-[#09090b]"
                    />
                  );
                })}
              </div>

              {/* Interactive hover playhead scrubber and curve dots */}
              {hoverInfo && (
                <div className="pointer-events-none absolute inset-0">
                  <div
                    style={{ left: `${hoverInfo.ratio * 100}%` }}
                    className="absolute top-0 bottom-0 w-px bg-white/45"
                  />
                  {hoverInfo.bin && (
                    <>
                      <span
                        style={{
                          left: `${hoverInfo.ratio * 100}%`,
                          top: `${(valueToY(hoverInfo.bin.audio, svgH) / svgH) * 100}%`,
                        }}
                        className="absolute -translate-x-1/2 -translate-y-1/2 w-2 h-2 rounded-full bg-[#71717a] border border-[#09090b]"
                      />
                      <span
                        style={{
                          left: `${hoverInfo.ratio * 100}%`,
                          top: `${(valueToY(hoverInfo.bin.chat, svgH) / svgH) * 100}%`,
                        }}
                        className="absolute -translate-x-1/2 -translate-y-1/2 w-2 h-2 rounded-full bg-[#ededed] border border-[#09090b]"
                      />
                      <span
                        style={{
                          left: `${hoverInfo.ratio * 100}%`,
                          top: `${(valueToY(hoverInfo.bin.fused, svgH) / svgH) * 100}%`,
                        }}
                        className="absolute -translate-x-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-[#c98a3b] border border-[#09090b]"
                      />
                    </>
                  )}

                  <div
                    style={tooltipAlignStyle}
                    className="absolute top-2 z-20 rounded-[8px] bg-[#18181b]/95 border border-white/[0.14] px-3 py-2 min-w-[200px] space-y-1"
                  >
                    <div className="flex items-center justify-between gap-3 text-xs font-mono tabular-nums">
                      <span className="text-[#ededed] font-medium">
                        {formatTimecode(hoverInfo.time)}
                      </span>
                      {hoveredClip && (
                        <span className="text-[#c98a3b]">
                          Clip {hoverInfo.clipIdx + 1} · {formatTimecode(hoveredClip.start)}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-3 gap-2 pt-1 border-t border-white/[0.08] text-xs font-mono tabular-nums">
                      <div>
                        <div className="text-[#9898a1]">Fused</div>
                        <div className="text-[#c98a3b] font-medium">{fusedPct}%</div>
                      </div>
                      <div>
                        <div className="text-[#9898a1]">Chat</div>
                        <div className="text-[#ededed]">{chatScore}/100</div>
                      </div>
                      <div>
                        <div className="text-[#9898a1]">Audio</div>
                        <div className="text-[#a1a1aa]">{audioPct}%</div>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between pt-1 border-t border-white/[0.06] text-xs font-mono tabular-nums text-[#9898a1]">
              {axisTicks.map((tk) => (
                <span key={tk.pct}>{tk.label}</span>
              ))}
            </div>
          </div>

          {Array.isArray(chatBursts) && chatBursts.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {chatBursts.slice(0, 4).map((b, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => onSelectTime && onSelectTime(b.start_sec || b.peak_sec || 0)}
                  className="text-left text-xs px-3 py-1 rounded-[8px] bg-[#18181b] border border-white/[0.08] hover:border-white/[0.18] transition-[background-color,border-color,color] duration-150 inline-flex items-center gap-2"
                >
                  <MessageSquare size={16} strokeWidth={1.5} className="text-[#a1a1aa] shrink-0" />
                  <span className="font-mono tabular-nums text-[#ededed]">
                    {formatTimecode(b.peak_sec || 0)}
                  </span>
                  <span className="text-[#c98a3b] font-mono tabular-nums">
                    {Math.round(b.explosion_score || 0)}/100
                  </span>
                  <span className="text-[#a1a1aa] truncate max-w-[160px]">
                    {b.dominant_reaction}
                  </span>
                </button>
              ))}
            </div>
          )}

          {Array.isArray(episodeContext?.chapters) && episodeContext.chapters.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {episodeContext.chapters.map((ch, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => onSelectTime && onSelectTime(ch.start_sec || 0)}
                  className="text-xs px-3 py-1 rounded-[8px] bg-[#09090b] border border-white/[0.08] text-[#a1a1aa] hover:text-[#ededed] hover:border-white/[0.18] transition-[background-color,border-color,color] duration-150 inline-flex items-center gap-2"
                  title={ch.summary}
                >
                  <Bookmark size={16} strokeWidth={1.5} className="text-[#9898a1] shrink-0" />
                  <span className="font-mono tabular-nums text-[#ededed]">
                    {formatTimecode(ch.start_sec || 0)}
                  </span>
                  <span>{ch.title}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
