import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { ArrowRight, RotateCcw } from 'lucide-react';

const WORK_CLIPS = [
  { title: 'MrBeast · 96/100', src: '/demo/ribbon-1.mp4', poster: '/screens/ribbon-1.webp' },
  { title: 'IShowSpeed IRL · 95/100', src: '/demo/ribbon-2.mp4', poster: '/screens/ribbon-2.webp' },
  { title: 'Markiplier Studio · 93/100', src: '/demo/ribbon-3.mp4', poster: '/screens/ribbon-3.webp' },
  { title: 'PewDiePie Podcast · 92/100', src: '/demo/ribbon-4.mp4', poster: '/screens/ribbon-4.webp' },
  { title: 'TwitchCon IRL · 90/100', src: '/demo/ribbon-5.mp4', poster: '/screens/ribbon-5.webp' },
  { title: 'Zack Nani Studio · 91/100', src: '/demo/ribbon-6.mp4', poster: '/screens/ribbon-6.webp' },
  { title: 'BLG Esports · 94/100', src: '/demo/ribbon-7.mp4', poster: '/screens/ribbon-7.webp' },
  { title: 'Fnatic Flusha · 89/100', src: '/demo/ribbon-8.mp4', poster: '/screens/ribbon-8.webp' },
];

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const mix = (a, b, t) => a + (b - a) * t;
const ease = (t) => t * t * (3 - 2 * t);
const out = (t) => 1 - (1 - t) ** 3;
const span = (p, a, b) => clamp((p - a) / (b - a));

const VS = `precision mediump float;
attribute vec3 position;
attribute vec2 uv;
uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
varying vec2 vUv;
void main(){
  vUv=uv;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);
}`;

const FS = `precision mediump float;
uniform sampler2D map;
uniform sampler2D posterMap;
uniform vec2 cover;
uniform float aspect,ready,posterReady,radius;
varying vec2 vUv;
void main(){
  vec2 q=(abs(vUv-0.5)-0.5)*vec2(aspect,1.0)+radius;
  float d=length(max(q,0.0))+min(max(q.x,q.y),0.0)-radius;
  float px=0.01;
  float a=1.0-smoothstep(-px,px,d);
  if(a<0.01)discard;
  vec2 uv=vUv;
  if(!gl_FrontFacing)uv.x=1.0-uv.x;
  vec2 su=(uv-0.5)*cover+0.5;
  vec3 baseCol=mix(vec3(0.075),texture2D(posterMap,su).rgb,posterReady);
  vec3 c=mix(baseCol,texture2D(map,su).rgb,ready);
  float edge=smoothstep(-0.016-px,-0.012,d);
  gl_FragColor=vec4(mix(c,vec3(1.0),edge*0.1),a);
}`;

const PROBE_VS =
  'attribute vec2 aUv;varying vec2 v;void main(){v=aUv;gl_Position=vec4(aUv,0.,1.);}';
const PROBE_FS =
  'precision mediump float;varying vec2 v;void main(){gl_FragColor=vec4(v,0.,1.);}';

function verifyWebGLShader(gl) {
  if (!gl) return false;
  const vert = gl.createShader(gl.VERTEX_SHADER);
  const frag = gl.createShader(gl.FRAGMENT_SHADER);
  if (!vert || !frag) return false;
  gl.shaderSource(vert, PROBE_VS);
  gl.compileShader(vert);
  gl.shaderSource(frag, PROBE_FS);
  gl.compileShader(frag);
  const ok =
    gl.getShaderParameter(vert, gl.COMPILE_STATUS) &&
    gl.getShaderParameter(frag, gl.COMPILE_STATUS);
  gl.deleteShader(vert);
  gl.deleteShader(frag);
  return Boolean(ok);
}

export default function VanteRibbonHero({ onLaunchApp }) {
  const stageRef = useRef(null);
  const canvasRef = useRef(null);
  const l1Ref = useRef(null);
  const l2Ref = useRef(null);
  const capRef = useRef(null);
  const crossRef = useRef(null);
  const ruleRef = useRef(null);
  const nameRef = useRef(null);
  const replayTriggerRef = useRef(null);
  const activeCardsRef = useRef([]);
  const progressRef = useRef(0);
  const dimsRef = useRef({ W: 1, H: 1, inView: true });

  const [reducedMotion] = useState(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches || false;
  });
  const [webglBlocked, setWebglBlocked] = useState(false);
  const [phase, setPhase] = useState(() => (reducedMotion ? 'grid' : 'ribbon'));

  useEffect(() => {
    if (reducedMotion || webglBlocked) return undefined;

    const stage = stageRef.current;
    const canvas = canvasRef.current;
    if (!stage || !canvas) return undefined;

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
      if (!verifyWebGLShader(renderer.getContext())) {
        renderer.dispose();
        setWebglBlocked(true);
        setPhase('grid');
        return undefined;
      }
    } catch {
      setWebglBlocked(true);
      setPhase('grid');
      return undefined;
    }

    renderer.setClearColor(0, 0);
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    const scene = new THREE.Scene();
    const FOV = 35;
    const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 100);

    // Exact Vante CatmullRomCurve3 ribbon rail math (arc-length parametrized)
    let path;
    let PATH_L = 1;
    const SAMPLES = 1200;
    const pathP = [];
    const pathT = [];
    const PH0 = -1.5;
    const PH1 = Math.PI * 2 + 1.35;

    function buildPath() {
      const pts = [];
      for (let i = 0; i <= 160; i++) {
        const t = i / 160;
        const ph = mix(PH0, PH1, t);
        const cs = Math.cos(ph);
        const u = 2 * t - 1;
        const depth = cs > 0 ? 7.6 + 16.4 * cs ** 0.9 : 7.6 + 2.2 * cs;
        const edge = 0.84 + 0.5 * span(0.14 - t, 0, 0.14) + 0.8 * span(t, 0.84, 1);
        pts.push(
          new THREE.Vector3(
            edge * Math.sin(ph) * depth * 0.561,
            0.5 * Math.sign(u) * Math.abs(u) ** 1.4 * depth * 0.63,
            -depth
          )
        );
      }
      path = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
      path.arcLengthDivisions = 1500;
      PATH_L = path.getLength();
      pathP.length = 0;
      pathT.length = 0;
      for (let i = 0; i <= SAMPLES; i++) {
        const u = i / SAMPLES;
        pathP.push(path.getPointAt(u));
        pathT.push(path.getTangentAt(u));
      }
    }

    const at = (s, opOut, otOut) => {
      const f = clamp(s / PATH_L) * SAMPLES;
      const i = Math.min(SAMPLES - 1, Math.floor(f));
      const k = f - i;
      opOut.lerpVectors(pathP[i], pathP[i + 1], k);
      otOut.lerpVectors(pathT[i], pathT[i + 1], k).normalize();
    };

    const CARD_W = 2.1;
    const CARD_H = 1.32;
    const GAP = 0.03;
    const STEP = CARD_W + GAP;
    const NX = 28;
    const NY = 3;

    const texLoader = new THREE.TextureLoader();
    const blankTex = new THREE.DataTexture(new Uint8Array([19, 19, 21, 255]), 1, 1, THREE.RGBAFormat);
    blankTex.needsUpdate = true;

    const cards = WORK_CLIPS.map((item, i) => {
      const v = document.createElement('video');
      Object.assign(v, {
        crossOrigin: 'anonymous',
        muted: true,
        loop: true,
        playsInline: true,
        preload: 'auto',
        src: item.src,
      });
      v.setAttribute('playsinline', '');
      const tex = new THREE.VideoTexture(v);
      tex.colorSpace = THREE.NoColorSpace;
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.generateMipmaps = false;
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;

      const geo = new THREE.PlaneGeometry(1, 1, NX, NY);
      const mat = new THREE.RawShaderMaterial({
        vertexShader: VS,
        fragmentShader: FS,
        transparent: true,
        side: THREE.DoubleSide,
        uniforms: {
          map: { value: blankTex },
          posterMap: { value: blankTex },
          cover: { value: new THREE.Vector2(1, 1) },
          aspect: { value: CARD_W / CARD_H },
          ready: { value: 0 },
          posterReady: { value: 0 },
          radius: { value: 0.018 },
        },
      });

      const posterTex = texLoader.load(item.poster, (loadedTex) => {
        loadedTex.colorSpace = THREE.NoColorSpace;
        loadedTex.minFilter = THREE.LinearFilter;
        loadedTex.magFilter = THREE.LinearFilter;
        loadedTex.generateMipmaps = false;
        loadedTex.wrapS = THREE.ClampToEdgeWrapping;
        loadedTex.wrapT = THREE.ClampToEdgeWrapping;
        if (loadedTex.image?.width && loadedTex.image?.height) {
          const pa = loadedTex.image.width / loadedTex.image.height;
          const ca = CARD_W / CARD_H;
          mat.uniforms.cover.value.set(pa > ca ? ca / pa : 1, pa > ca ? 1 : pa / ca);
        }
        mat.uniforms.posterMap.value = loadedTex;
        mat.uniforms.posterReady.value = 1;
      });

      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      scene.add(mesh);

      const c = { i, title: item.title, v, tex, posterTex, geo, mat, mesh, rect: null, onLoadedData: null };
      c.onLoadedData = () => {
        if (!v.videoWidth || !v.videoHeight) return;
        const va = v.videoWidth / v.videoHeight;
        const ca = CARD_W / CARD_H;
        mat.uniforms.cover.value.set(va > ca ? ca / va : 1, va > ca ? 1 : va / ca);
        mat.uniforms.map.value = tex;
        mat.uniforms.ready.value = 1;
      };
      v.addEventListener('loadeddata', c.onLoadedData);
      return c;
    });

    activeCardsRef.current = cards;

    // Grid & Viewport Layout
    const GZ = 8;
    let W = 1;
    let H = 1;
    let asp = 1;
    let cols = 3;
    let rows = 2;
    let tanH = 0.3153;

    function resize() {
      W = Math.max(1, canvas.clientWidth || stage.clientWidth || window.innerWidth);
      H = Math.max(1, canvas.clientHeight || stage.clientHeight || window.innerHeight);
      asp = W / H;
      dimsRef.current.W = W;
      dimsRef.current.H = H;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
      renderer.setSize(W, H, false);
      camera.aspect = asp;
      camera.fov = asp < 16 / 9 ? (Math.atan(0.561 / asp) * 360) / Math.PI : FOV;
      camera.updateProjectionMatrix();
      tanH = Math.tan((camera.fov * Math.PI) / 360);
      cols = asp < 0.9 ? 2 : 3;
      rows = asp < 0.9 ? 3 : 2;
    }

    resize();
    buildPath();

    function grid(i) {
      const vh = 2 * GZ * tanH;
      const vw = vh * asp;
      const gw = vw * (cols === 3 ? 0.74 : 0.88);
      const gap = gw * 0.017;
      const cw = (gw - gap * (cols - 1)) / cols;
      const ch = cw / (CARD_W / CARD_H);
      const gh = ch * rows + gap * 1.6 * (rows - 1);
      const c = i % cols;
      const r = Math.floor(i / cols);
      return {
        x: -gw / 2 + cw / 2 + c * (cw + gap),
        y: gh / 2 - ch / 2 - r * (ch + gap * 1.6),
        w: cw,
        h: ch,
        vw,
        vh,
        c,
        r,
      };
    }

    const op = new THREE.Vector3();
    const ot = new THREE.Vector3();
    const up = new THREE.Vector3();
    const Y = new THREE.Vector3(0, 1, 0);
    const vp = new THREE.Vector3();

    function poseRibbon(c, head) {
      const pos = c.geo.attributes.position;
      const centre = head - c.i * STEP;
      for (let iy = 0; iy <= NY; iy++) {
        for (let ix = 0; ix <= NX; ix++) {
          const k = iy * (NX + 1) + ix;
          const lu = ix / NX - 0.5;
          const lv = 0.5 - iy / NY;
          at(centre + lu * CARD_W, op, ot);
          up.copy(Y).addScaledVector(ot, -Y.dot(ot)).normalize();
          vp.copy(op).addScaledVector(up, lv * CARD_H);
          pos.setXYZ(k, vp.x, vp.y, vp.z);
        }
      }
      pos.needsUpdate = true;
    }

    function poseGrid(c, q) {
      const g = grid(c.i);
      const pos = c.geo.attributes.position;
      const dx = (g.c - (cols - 1) / 2) * 1.2;
      const dy = g.r < rows / 2 ? 1 : -1;
      const ox = dx * g.vw * 0.62 * (1 - q);
      const oy = dy * g.vh * (g.c === 1 ? 0.95 : 0.34) * (1 - q);
      const tilt = (1 - q) * 0.22 * (g.c - 1 || 0.5) * dy;
      const cs = Math.cos(tilt);
      const sn = Math.sin(tilt);
      for (let iy = 0; iy <= NY; iy++) {
        for (let ix = 0; ix <= NX; ix++) {
          const k = iy * (NX + 1) + ix;
          const x = (ix / NX - 0.5) * g.w;
          const y = (0.5 - iy / NY) * g.h;
          pos.setXYZ(
            k,
            g.x + ox + x * cs - y * sn,
            g.y + oy + x * sn + y * cs,
            -GZ - (1 - q) * 0.6 * Math.sin((ix / NX) * Math.PI)
          );
        }
      }
      pos.needsUpdate = true;
      c.rect = g;
    }

    const RIB_A = 0.14;
    const RIB_B = 0.63;
    const AUTO_DURATION_MS = 4600;
    let startTs = performance.now();
    let p = 0.08;
    let lastNow = performance.now();
    let gridReported = false;

    replayTriggerRef.current = () => {
      startTs = performance.now();
      p = 0.08;
      progressRef.current = 0.08;
      gridReported = false;
      setPhase('ribbon');
    };

    function renderFrame(pp) {
      const rise = 1 - out(span(pp, 0, 0.12));
      const run = mix(-50, 76, span(pp, 0, 0.58));
      if (l1Ref.current) l1Ref.current.style.transform = `translate3d(${run}vw,${rise * 34}vh,0)`;
      if (l2Ref.current) l2Ref.current.style.transform = `translate3d(${-run}vw,${rise * 34}vh,0)`;

      const capA = 1 - span(pp, 0.52, 0.57);
      if (capRef.current) {
        capRef.current.style.opacity = String(capA);
        capRef.current.style.transform = `translate(-50%,calc(-50% + ${rise * 34}vh))`;
      }

      const intro = 1 - span(pp, 0, 0.12);
      if (crossRef.current) crossRef.current.style.opacity = String(intro);
      if (ruleRef.current) ruleRef.current.style.transform = `scaleX(${ease(span(pp, 0.72, 0.86))})`;

      const pr = span(pp, RIB_A, RIB_B);
      const head = mix(0, PATH_L + cards.length * STEP, pr);
      for (const c of cards) {
        const s = head - c.i * STEP;
        const end = PATH_L - CARD_W;
        if (s < end) {
          c.mesh.visible = s > CARD_W;
          c.rect = null;
          if (c.mesh.visible) poseRibbon(c, head);
        } else if (c.i < cols * rows) {
          const st = mix(RIB_A, RIB_B, (end + c.i * STEP) / (PATH_L + cards.length * STEP));
          const q = out(span(pp, st, st + 0.13));
          c.mesh.visible = q > 0.001;
          if (c.mesh.visible) poseGrid(c, q);
        } else {
          c.mesh.visible = false;
          c.rect = null;
        }
      }
      renderer.render(scene, camera);
    }

    const io = new IntersectionObserver(
      (entries) => {
        const vis = entries[0]?.isIntersecting ?? true;
        dimsRef.current.inView = vis;
        if (!vis) {
          for (const c of cards) {
            if (!c.v.paused) c.v.pause();
          }
        }
      },
      { threshold: 0.05 }
    );
    io.observe(stage);

    let rafId = 0;
    let disposed = false;

    const tick = (now) => {
      if (disposed) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
      lastNow = now;

      if (dimsRef.current.inView) {
        const raw = clamp((now - startTs) / AUTO_DURATION_MS, 0, 1);
        const target = mix(0.08, 1.0, raw);
        const alpha = 1 - Math.pow(0.91, dt * 60);
        p += (target - p) * alpha;
        if (Math.abs(target - p) < 0.0002 && raw >= 1) p = 1;
        progressRef.current = p;

        if (!gridReported && p > 0.86) {
          gridReported = true;
          setPhase('grid');
        }

        for (const c of cards) {
          if (c.mesh.visible && c.v.paused) c.v.play().catch(() => {});
          else if (!c.mesh.visible && !c.v.paused) c.v.pause();
        }
        renderFrame(p);
      }

      rafId = requestAnimationFrame(tick);
    };

    window.addEventListener('resize', resize);
    rafId = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      io.disconnect();
      window.removeEventListener('resize', resize);
      for (const c of cards) {
        c.v.removeEventListener('loadeddata', c.onLoadedData);
        c.v.pause();
        c.v.src = '';
        c.tex.dispose();
        c.posterTex?.dispose();
        c.geo.dispose();
        c.mat.dispose();
      }
      blankTex.dispose();
      renderer.dispose();
      activeCardsRef.current = [];
    };
  }, [reducedMotion, webglBlocked]);

  const findHoveredCard = (clientX, clientY) => {
    const targetEl = canvasRef.current || stageRef.current;
    if (!targetEl || progressRef.current <= 0.84) return null;
    const rect = targetEl.getBoundingClientRect();
    const nx = (clientX - rect.left) / rect.width - 0.5;
    const ny = 0.5 - (clientY - rect.top) / rect.height;
    for (const c of activeCardsRef.current) {
      const g = c.rect;
      if (!g) continue;
      const x = nx * g.vw;
      const y = ny * g.vh;
      if (Math.abs(x - g.x) < g.w / 2 && Math.abs(y - g.y) < g.h / 2) return c;
    }
    return null;
  };

  const handlePointerMove = (e) => {
    const pill = nameRef.current;
    const stage = stageRef.current;
    const hit = findHoveredCard(e.clientX, e.clientY);
    if (pill) {
      pill.style.opacity = hit ? '1' : '0';
      if (hit) {
        pill.textContent = hit.title;
        pill.style.transform = `translate3d(${e.clientX + 14}px, ${e.clientY + 16}px, 0)`;
      }
    }
    if (stage) stage.style.cursor = hit ? 'pointer' : 'default';
  };

  const handlePointerLeave = () => {
    if (nameRef.current) nameRef.current.style.opacity = '0';
    if (stageRef.current) stageRef.current.style.cursor = 'default';
  };

  const handleCanvasClick = (e) => {
    const hit = findHoveredCard(e.clientX, e.clientY);
    if (hit) {
      document.getElementById('showcase')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleFallbackHover = (e, title) => {
    if (!nameRef.current) return;
    nameRef.current.textContent = title;
    nameRef.current.style.opacity = '1';
    nameRef.current.style.transform = `translate3d(${e.clientX + 14}px, ${e.clientY + 16}px, 0)`;
  };

  const replayAnimation = (e) => {
    e.stopPropagation();
    if (replayTriggerRef.current) replayTriggerRef.current();
  };

  return (
    <section
      id="top"
      ref={stageRef}
      data-anim={phase}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      onClick={handleCanvasClick}
      className="vr-stage border-b border-[rgba(244,241,234,0.14)]"
      aria-label="Peakclips 3D stream clip showcase hero"
    >
      <div className="vr-stage-header">
        <h1 className="vr-h1-visible">
          AI stream clips
          <span className="text-[#8d8b86] font-normal"> in motion</span>
        </h1>
        <span className="font-mono text-xs text-[#8d8b86]">
          9:16 · 1:1 · 16:9 · Local speaker &amp; audio framing
        </span>
      </div>

      <div ref={l1Ref} className="vr-hl vr-hl-1" aria-hidden="true">
        <span>PEAK CLIPS</span>
      </div>
      <div ref={l2Ref} className="vr-hl vr-hl-2" aria-hidden="true">
        <span>IN MOTION</span>
      </div>

      <div ref={capRef} className="vr-cap" aria-hidden="true">
        Clipping streams through audio &amp; chat context.
      </div>
      <div ref={crossRef} className="vr-cross" aria-hidden="true">
        <i className="vr-cross-mark">+</i>
      </div>
      <div ref={ruleRef} className="vr-rule" aria-hidden="true" />

      {!reducedMotion && !webglBlocked ? (
        <canvas ref={canvasRef} className="vr-gl" />
      ) : (
        <div className="vr-fallback-wrap">
          <div className="vr-fallback-grid">
            {WORK_CLIPS.slice(0, 6).map((item) => (
              <button
                key={item.title}
                type="button"
                aria-label={item.title}
                onClick={() => document.getElementById('showcase')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                onMouseMove={(e) => handleFallbackHover(e, item.title)}
                onMouseLeave={handlePointerLeave}
                className="vr-fallback-card p-0 cursor-pointer"
              >
                <img src={item.poster} alt={item.title} className="w-full h-full object-cover block" />
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="vr-bot">
        <span className="vr-bot-fact">
          YouTube · Twitch · Kick · Free local AI or cloud router
        </span>
        <div className="vr-bot-acts">
          {!reducedMotion && !webglBlocked && (
            <button type="button" onClick={replayAnimation} className="vr-bot-link">
              <RotateCcw size={13} strokeWidth={1.6} aria-hidden="true" />
              <span>Replay ribbon</span>
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onLaunchApp();
            }}
            className="landing-cta-primary !h-11 sm:!h-10 !px-5 !text-[13px]"
          >
            <span>Start clipping</span>
            <ArrowRight size={15} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div ref={nameRef} className="vr-name-pill" aria-hidden="true" />
    </section>
  );
}
