import React, { useEffect, useRef } from 'react';

const CHARS = ' .:|+048';
const CELL = 9;
const FPS = 8;

const TONES = [
  'rgba(113, 113, 122, 0.28)',
  'rgba(161, 161, 170, 0.36)',
  'rgba(212, 212, 216, 0.44)',
  'rgba(237, 237, 237, 0.56)',
  'rgba(201, 138, 59, 0.68)',
];

function buildToneAtlases(cell, chars, font) {
  return TONES.map((color) => {
    const atlas = document.createElement('canvas');
    atlas.width = cell * chars.length;
    atlas.height = cell;
    const pen = atlas.getContext('2d');
    if (!pen) return atlas;
    pen.font = `500 ${cell + 1}px ${font}`;
    pen.textAlign = 'center';
    pen.textBaseline = 'middle';
    pen.fillStyle = color;
    for (let i = 0; i < chars.length; i++) {
      pen.fillText(chars[i], i * cell + cell / 2, cell / 2);
    }
    return atlas;
  });
}

function sampleSignalField(columns, rows) {
  const sample = document.createElement('canvas');
  sample.width = columns;
  sample.height = rows;
  const ctx = sample.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [];

  const img = ctx.createImageData(columns, rows);
  const data = img.data;
  const cy = rows * 0.5;

  for (let y = 0; y < rows; y++) {
    const ny = (y - cy) / Math.max(1, rows * 0.5);
    for (let x = 0; x < columns; x++) {
      const nx = x / Math.max(1, columns - 1);
      // Gentle radial envelope so outer perimeter around the workbench card stays textured.
      const edgeFadeX = Math.pow(Math.max(0, Math.sin(nx * Math.PI)), 0.35);
      const edgeFadeY = Math.max(0, 1 - Math.pow(Math.abs(ny), 2.4));

      const primaryWave =
        Math.sin(nx * 10.5) * 0.24 +
        Math.sin(nx * 23.0 + 1.1) * 0.14 +
        Math.cos(nx * 5.2 - 0.6) * 0.18;
      const distPrimary = Math.abs(ny - primaryWave * 0.72);
      const bandPrimary = Math.exp(-(distPrimary * distPrimary) * 5.2);

      const chatCrest =
        Math.exp(-Math.pow((nx - 0.18) / 0.1, 2)) * 0.85 +
        Math.exp(-Math.pow((nx - 0.52) / 0.12, 2)) * 1.0 +
        Math.exp(-Math.pow((nx - 0.84) / 0.09, 2)) * 0.8;

      const ambientGrid = 0.18;
      const intensity = Math.min(
        1,
        (ambientGrid + bandPrimary * 0.62 + chatCrest * 0.36) *
          edgeFadeX *
          edgeFadeY
      );

      const idx = (y * columns + x) * 4;
      const v = Math.round(intensity * 255);
      const warmBoost = chatCrest > 0.45 && bandPrimary > 0.32 ? 32 : 0;
      data[idx] = Math.min(255, v + warmBoost);
      data[idx + 1] = v;
      data[idx + 2] = Math.max(0, v - warmBoost);
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const pixels = ctx.getImageData(0, 0, columns, rows).data;
  const cells = [];

  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      const i = (y * columns + x) * 4;
      const r = pixels[i];
      const g = pixels[i + 1];
      const b = pixels[i + 2];
      const light = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      if (light < 0.08) continue;

      const isCrest = r - b > 18 && light > 0.48;
      const toneIndex = isCrest ? 4 : Math.min(3, Math.floor(light * 4));
      cells.push({
        x,
        y,
        light,
        toneIndex,
        seed: (x * 73 + y * 139) * 0.017,
      });
    }
  }

  return cells;
}

export default function TimecodeField({ className = '' }) {
  const hostRef = useRef(null);
  const canvasRef = useRef(null);

  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return undefined;

    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    const font = '"JetBrains Mono", ui-monospace, monospace';
    const atlases = buildToneAtlases(CELL, CHARS, font);
    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let cells = [];
    let columns = 0;
    let rows = 0;
    let visible = true;
    let frameId = 0;
    let initRaf = 0;
    let lastDraw = 0;
    let step = 0;

    const drawAll = (currentStep) => {
      ctx.clearRect(0, 0, columns * CELL, rows * CELL);
      for (let i = 0; i < cells.length; i++) {
        const c = cells[i];
        const jitter = Math.sin(c.seed * 999 + currentStep) > 0.92 ? 1 : 0;
        const pick = Math.min(
          CHARS.length - 1,
          Math.floor(c.light * CHARS.length) + jitter
        );
        if (pick <= 0) continue;
        ctx.drawImage(
          atlases[c.toneIndex],
          pick * CELL,
          0,
          CELL,
          CELL,
          c.x * CELL,
          c.y * CELL,
          CELL,
          CELL
        );
      }
    };

    const drawDelta = (currentStep) => {
      for (let i = 0; i < cells.length; i++) {
        const c = cells[i];
        const sNow = Math.sin(c.seed * 999 + currentStep) > 0.92 ? 1 : 0;
        const sPrev = Math.sin(c.seed * 999 + (currentStep - 1)) > 0.92 ? 1 : 0;
        if (sNow === sPrev) continue;

        const pick = Math.min(
          CHARS.length - 1,
          Math.floor(c.light * CHARS.length) + sNow
        );
        ctx.clearRect(c.x * CELL, c.y * CELL, CELL, CELL);
        if (pick <= 0) continue;
        ctx.drawImage(
          atlases[c.toneIndex],
          pick * CELL,
          0,
          CELL,
          CELL,
          c.x * CELL,
          c.y * CELL,
          CELL,
          CELL
        );
      }
    };

    const setup = () => {
      const style = window.getComputedStyle(host);
      if (style.display === 'none') {
        cells = [];
        columns = 0;
        rows = 0;
        return;
      }
      const rect = host.getBoundingClientRect();
      const width = Math.floor(host.clientWidth || rect.width);
      const height = Math.floor(host.clientHeight || rect.height);
      if (width < 16 || height < 16) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      columns = Math.floor(width / CELL);
      rows = Math.floor(height / CELL);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      cells = sampleSignalField(columns, rows);
      step = 0;
      drawAll(0);
    };

    setup();
    initRaf = requestAnimationFrame(setup);

    let resizeTimer = null;
    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            clearTimeout(resizeTimer);
            resizeTimer = setTimeout(setup, 120);
          })
        : null;
    if (ro) ro.observe(host);

    const io =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            ([entry]) => {
              visible = Boolean(entry?.isIntersecting);
            },
            { threshold: 0.01 }
          )
        : null;
    if (io) io.observe(host);

    if (!reducedMotion) {
      const tick = (now) => {
        frameId = requestAnimationFrame(tick);
        if (!visible || document.hidden || cells.length === 0 || now - lastDraw < 1000 / FPS) return;
        lastDraw = now;
        step += 1;
        drawDelta(step);
      };
      frameId = requestAnimationFrame(tick);
    }

    return () => {
      cancelAnimationFrame(initRaf);
      cancelAnimationFrame(frameId);
      clearTimeout(resizeTimer);
      if (ro) ro.disconnect();
      if (io) io.disconnect();
    };
  }, []);

  return (
    <div
      ref={hostRef}
      aria-hidden="true"
      className={`pointer-events-none select-none overflow-hidden landing-timecode-mask ${className}`}
    >
      <canvas ref={canvasRef} className="block w-full h-full" />
    </div>
  );
}
