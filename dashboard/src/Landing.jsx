import React from 'react';
import {
  ArrowRight,
  BrainCircuit,
  Calendar,
  Check,
  ChevronDown,
  Clock,
  Film,
  Flame,
  Github,
  Link2,
  Radio,
  Sliders,
  Sparkles,
  TrendingUp,
  Upload,
  Volume2,
} from 'lucide-react';
import PeakclipsLogo from './components/PeakclipsLogo';
import PricingSection from './components/PricingSection';
import SiteNav from './components/SiteNav';
import SignalHeroPreview from './components/landing/SignalHeroPreview';
import VanteRibbonHero from './components/landing/VanteRibbonHero';
import { REPO_URL } from '../seo/nav.js';
import { useAuth } from './contexts/AuthContext';
import './landing.css';

const DEMOS = [
  {
    id: 'streamers',
    tab: 'Famous creators & IRL',
    sourceVideo: '/demo/stream-split-source.mp4',
    sourcePoster: '/screens/stream-split-source.webp',
    sourceLabel: 'Markiplier Studio Webcam · 16:9',
    verticalVideo: '/demo/stream-split-vertical.mp4',
    verticalPoster: '/screens/stream-split-vertical.webp',
    verticalLabel: 'Peakclips 9:16 Tracked',
    clips: [
      { n: 1, src: '/demo/stream-clip-1.mp4', poster: '/screens/stream-clip-1.webp', score: 96, timecode: '00:06 - 00:11', title: 'MrBeast walks through packed fan crowd cleanly framed 9:16' },
      { n: 2, src: '/demo/stream-clip-2.mp4', poster: '/screens/stream-clip-2.webp', score: 95, timecode: '00:00 - 00:04', title: 'IShowSpeed IRL Singapore street energy locked on rider' },
      { n: 3, src: '/demo/stream-clip-3.mp4', poster: '/screens/stream-clip-3.webp', score: 92, timecode: '00:29 - 00:34', title: 'Zack Nani studio monologue punchline centered on host' },
      { n: 4, src: '/demo/stream-clip-4.mp4', poster: '/screens/stream-clip-4.webp', score: 91, timecode: '00:16 - 00:20', title: 'PewDiePie podcast laugh detected by peak voice cadence' },
      { n: 5, src: '/demo/stream-clip-5.mp4', poster: '/screens/stream-clip-5.webp', score: 89, timecode: '00:30 - 00:35', title: 'TwitchCon IRL creator meetup stabilized in vertical frame' },
      { n: 6, src: '/demo/stream-clip-6.mp4', poster: '/screens/stream-clip-6.webp', score: 87, timecode: '02:22 - 02:27', title: 'Gotaga × Zack Nani reaction spike framed without overlays' },
    ],
  },
  {
    id: 'esports',
    tab: 'Esports icons & majors',
    sourceVideo: '/demo/stream-active-source.mp4',
    sourcePoster: '/screens/stream-active-source.webp',
    sourceLabel: 'TSM dupreeh · ESL One Cologne 16:9',
    verticalVideo: '/demo/stream-active-vertical.mp4',
    verticalPoster: '/screens/stream-active-vertical.webp',
    verticalLabel: 'Peakclips 9:16 Tracked',
    clips: [
      { n: 1, src: '/demo/esports-clip-1.mp4', poster: '/screens/esports-clip-1.webp', score: 95, timecode: '00:18 - 00:54', title: 'Fnatic Flusha DreamHack Major stage celebration' },
      { n: 2, src: '/demo/esports-clip-2.mp4', poster: '/screens/esports-clip-2.webp', score: 91, timecode: '01:44 - 02:26', title: 'TSM dupreeh ESL Cologne backstage breakdown' },
      { n: 3, src: '/demo/esports-clip-3.mp4', poster: '/screens/esports-clip-3.webp', score: 90, timecode: '04:10 - 04:55', title: 'BLG Esports trophy lift tracked across main stage' },
      { n: 4, src: '/demo/esports-clip-4.mp4', poster: '/screens/esports-clip-4.webp', score: 88, timecode: '08:30 - 09:14', title: 'BLG Knight post-match reflection pinned in frame' },
      { n: 5, src: '/demo/esports-clip-5.mp4', poster: '/screens/esports-clip-5.webp', score: 86, timecode: '12:18 - 13:02', title: 'PACAF championship desk reaction on match point' },
      { n: 6, src: '/demo/esports-clip-6.mp4', poster: '/screens/esports-clip-6.webp', score: 84, timecode: '16:40 - 17:22', title: 'Tekken 7 EVO fighting stage climax locked center' },
    ],
  },
];

const PUBLISH_WEEK = [
  { day: 'Mon', activeDay: false, slots: [{ poster: '/screens/pub-mon.webp', creator: 'MrBeast', platform: 'YT', time: '9:00 AM', status: 'published', draft: 'When thousands of fans swarmed the Beastland pop-up arrival' }] },
  { day: 'Tue', activeDay: false, slots: [{ poster: '/screens/pub-tue.webp', creator: 'IShowSpeed', platform: 'YT', time: '6:00 PM', status: 'published', draft: 'Shutting down Singapore traffic on a custom pink motorbike' }] },
  { day: 'Wed', activeDay: true, slots: [{ poster: '/screens/pub-wed.webp', creator: 'Markiplier', platform: 'YT', time: '12:30 PM', status: 'scheduled', draft: 'Why studio pacing makes or breaks a high-tension gaming cut' }] },
  {
    day: 'Thu',
    activeDay: false,
    slots: [
      { poster: '/screens/pub-thu-1.webp', creator: 'PewDiePie', platform: 'YT', time: '6:00 PM', status: 'scheduled', draft: 'Unfiltered studio story cut automatically around table laughter' },
      { poster: '/screens/pub-thu-2.webp', creator: 'Zack Nani Studio', platform: 'TT', time: '8:00 PM', status: 'scheduled', draft: 'Camp discipline vs viral fame in ninety seconds' },
    ],
  },
  { day: 'Fri', activeDay: false, slots: [{ poster: '/screens/pub-fri.webp', creator: 'TwitchCon IRL', platform: 'YT', time: '9:00 AM', status: 'scheduled', draft: 'Convention floor IRL energy cut directly from peak chat spikes' }] },
  { day: 'Sat', activeDay: false, slots: [{ poster: null, creator: 'Instagram Reels', platform: 'IG', time: 'Soon', status: 'soon', draft: 'Instagram Reels direct auto-publish unlocks in next release' }] },
  { day: 'Sun', activeDay: false, slots: [{ poster: '/screens/pub-sun.webp', creator: 'BLG Esports', platform: 'YT', time: '5:30 PM', status: 'scheduled', draft: 'When BLG ON & Knight raised the trophy under arena lights' }] },
];

const PUBLISH_CHANNELS = [
  { name: 'YouTube Shorts', status: 'Live', live: true },
  { name: 'TikTok', status: 'Live', live: true },
  { name: 'Instagram Reels', status: 'Coming soon', live: false },
];

const PUBLISH_PILLARS = [
  { icon: Calendar, title: 'Schedule or publish clips', desc: 'Line up a week of clips in one sitting so every ranked highlight lands on schedule.' },
  { icon: Sparkles, title: 'Draft clip titles and captions locally', desc: 'AI writes hooks and titles from transcripts inside Studio before anything goes live.' },
  { icon: TrendingUp, title: 'Tune creator clip profiles from replays', desc: 'Engagement signals feed back into creator profiles to sharpen future clip selection.' },
];

const SIGNAL_LAYERS = [
  {
    index: '01',
    icon: Volume2,
    title: 'Audio burst and clip radar',
    desc: 'Measures RMS bursts, vocal inflection spikes, and quiet-to-climax pauses.',
  },
  {
    index: '02',
    icon: Flame,
    title: 'Chat velocity radar',
    desc: 'Scores Twitch, YouTube Live, and Kick Z-score velocity with stream lag alignment.',
  },
  {
    index: '03',
    icon: BrainCircuit,
    title: 'Narrative context stitching',
    desc: 'Maps episode topics and pulls earlier setup lines before payoffs start mid-thought.',
  },
  {
    index: '04',
    icon: Radio,
    title: 'Live OBS ring buffer clip',
    desc: 'Buffers live HLS and OBS RTMP feeds to clip peaks or trigger 30/60/90s saves.',
  },
];

const ENGINE_MATRIX = [
  {
    layer: 'Free cloud routing',
    targets: 'OpenRouter (:free) · Groq · Gemini Flash',
    role: 'Zero-cost transcript and moment scoring',
    mode: 'Auto fallback',
  },
  {
    layer: 'Local workstation',
    targets: 'Ollama · LM Studio (:11434)',
    role: 'Offline scoring with zero outbound traffic',
    mode: 'Offline first',
  },
  {
    layer: 'Frontier reasoning',
    targets: 'OpenAI GPT · Anthropic Claude',
    role: 'Narrative stitching on multi-hour VODs',
    mode: 'User key',
  },
  {
    layer: 'Live broadcast ingest',
    targets: 'Twitch · YouTube Live · Kick · OBS RTMP / HLS',
    role: 'Real-time signal detection and buffer capture',
    mode: 'Low-latency HLS',
  },
  {
    layer: 'Framing and captions',
    targets: 'faster-whisper · MediaPipe · YOLOv8 · FFmpeg',
    role: 'Word-level captions and stabilized 9:16 crops',
    mode: 'Local GPU / CPU',
  },
];

const FORMAT_GROUPS = [
  {
    icon: Film,
    heading: 'Peakclips VOD inputs',
    items: ['YouTube URLs', 'Twitch & Kick VODs', 'Local MP4, MKV, MOV', 'Chat logs (.json / .csv)'],
  },
  {
    icon: Radio,
    heading: 'Peakclips live feeds',
    items: ['Twitch & Kick channels', 'YouTube Live feeds', 'OBS Studio RTMP push', 'Direct .m3u8 streams'],
  },
  {
    icon: Sliders,
    heading: 'Vertical clip exports',
    items: ['9:16, 1:1, and 16:9 crops', '17 word-level captions', '30+ language voice dubs', 'Direct social publish'],
  },
];

const FAQS = [
  {
    q: 'Which AI models work locally in Peakclips?',
    a: 'Connect free OpenRouter (:free) endpoints, Groq, Google Gemini, OpenAI, Anthropic Claude, or a local Ollama / LM Studio server with automatic fallback routing when a provider throttles.',
  },
  {
    q: 'How does the Chat Explosion Radar align with video clips?',
    a: 'Viewer chat reactions typically arrive three to five seconds after on-stream action. Peakclips compensates for that lag per creator profile before scoring Z-score velocity bursts and emote consensus.',
  },
  {
    q: 'Can I clip directly from a live stream or OBS?',
    a: 'Yes. Open Live Studio to connect Twitch, YouTube Live, Kick, direct HLS URLs, or push from OBS via RTMP to trigger automatic peak clips or instant 30s, 60s, and 90s ring-buffer captures.',
  },
  {
    q: 'What editing tools are included inside Peakclips Studio?',
    a: 'Word-level captions across 17 styles, face-tracked reframing, AI hook overlays, the timeline editor, ElevenLabs voice dubbing, and YouTube metadata tools are all built directly into Peakclips Studio.',
  },
];

// Plays only while visible inside the viewport to eliminate offscreen decoder load
function ViewportVideo({ src, poster, aspectClass = 'aspect-[9/16]' }) {
  const containerRef = React.useRef(null);
  const videoRef = React.useRef(null);
  const [inView, setInView] = React.useState(false);

  React.useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return undefined;
    }
    const io = new IntersectionObserver(
      ([entry]) => {
        const visible = entry.isIntersecting;
        setInView(visible);
        const vid = videoRef.current;
        if (!vid) return;
        if (visible) {
          vid.play().catch(() => {});
        } else {
          vid.pause();
        }
      },
      { rootMargin: '120px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [src]);

  return (
    <div ref={containerRef} className={`relative ${aspectClass} w-full bg-[#0a0a0b] overflow-hidden`}>
      <img src={poster} alt="" className="absolute inset-0 w-full h-full object-cover block" />
      {inView && (
        <video
          ref={videoRef}
          key={src}
          src={src}
          poster={poster}
          autoPlay
          muted
          loop
          playsInline
          preload="metadata"
          className="absolute inset-0 w-full h-full object-cover block"
        />
      )}
    </div>
  );
}

export default function Landing({ onLaunchApp }) {
  const { billingEnabled } = useAuth();
  const [heroUrl, setHeroUrl] = React.useState(() => {
    try {
      return document.getElementById('seo-hero-url')?.value || '';
    } catch {
      return '';
    }
  });
  const [urlStatus, setUrlStatus] = React.useState('');
  const [cropDemo, setCropDemo] = React.useState(0);
  const [selectedCut, setSelectedCut] = React.useState(null);
  const [selectedScheduleDraft, setSelectedScheduleDraft] = React.useState(PUBLISH_WEEK[2].slots[0]);
  const [openFaq, setOpenFaq] = React.useState(0);

  const handleHeroSubmit = (e) => {
    e.preventDefault();
    const url = heroUrl.trim();
    if (url) {
      try {
        localStorage.setItem('os_pending_url', url);
      } catch {
        /* ignore */
      }
      setUrlStatus('Opening Peakclips Studio with queued URL.');
    } else {
      setUrlStatus('Opening Peakclips Studio.');
    }
    onLaunchApp();
  };

  const openLiveEngine = () => {
    window.location.hash = '#app?tab=live';
  };

  const activeDemo = DEMOS[cropDemo];
  const activeCut = selectedCut !== null ? activeDemo.clips[selectedCut] || null : null;

  return (
    <div id="landing" className="min-h-screen bg-[#0a0a0b] text-[#f4f1ea] flex flex-col overflow-x-clip">
      <SiteNav onLaunchApp={onLaunchApp} />

      <main>
        {/* Full-Viewport Auto-Playing Vante 3D Video Ribbon -> 3x2 WebGL Grid */}
        <VanteRibbonHero onLaunchApp={onLaunchApp} />

        {/* SupoClip-style Centered Product Intro Below Ribbon Hero */}
        <section
          id="overview"
          aria-label="Peakclips AI clip overview"
          className="scroll-mt-24 py-16 sm:py-20 px-4 sm:px-8 border-b border-[rgba(244,241,234,0.14)] bg-[#0b0b0d]"
        >
          <div className="max-w-[54rem] mx-auto flex flex-col items-center text-center">
            <span className="mb-5 inline-flex items-center gap-2 rounded-full border border-[rgba(201,138,59,0.34)] bg-[rgba(201,138,59,0.12)] px-3 py-1 text-xs font-medium text-[#e8be84]">
              <span>Weekly clip scheduler live</span>
              <span className="rounded-full bg-[#c98a3b] px-1.5 py-0.5 text-[10px] font-semibold leading-none text-[#0a0a0b]">
                New
              </span>
            </span>

            {/* Straight Overlapping Platform Icons (YouTube, Twitch, Kick, OBS/Upload) */}
            <div className="group mb-6 sm:mb-7 flex items-center justify-center" aria-hidden="true">
              <div className="relative z-[4] flex h-12 w-12 sm:h-14 sm:w-14 items-center justify-center rounded-2xl bg-[#ff0033] text-white ring-4 ring-[#0b0b0d] shadow-lg transition-transform duration-300 group-hover:-translate-y-0.5">
                <svg viewBox="0 0 24 24" className="w-6 h-6 fill-current">
                  <path d="M21.5 7.2a2.7 2.7 0 0 0-1.9-1.9C17.9 4.8 12 4.8 12 4.8s-5.9 0-7.6.5A2.7 2.7 0 0 0 2.5 7.2C2 8.9 2 12 2 12s0 3.1.5 4.8a2.7 2.7 0 0 0 1.9 1.9c1.7.5 7.6.5 7.6.5s5.9 0 7.6-.5a2.7 2.7 0 0 0 1.9-1.9c.5-1.7.5-4.8.5-4.8s0-3.1-.5-4.8zM10 15V9l5 3-5 3z" />
                </svg>
              </div>
              <div className="relative z-[3] -ml-2.5 flex h-12 w-12 sm:h-14 sm:w-14 items-center justify-center rounded-2xl bg-[#9146ff] text-white ring-4 ring-[#0b0b0d] shadow-lg transition-all duration-300 group-hover:ml-1.5">
                <svg viewBox="0 0 24 24" className="w-6 h-6 fill-current">
                  <path d="M4.2 2 2.5 6.3v13.4h4.7v2.3h2.6l2.3-2.3h3.5l4.9-4.9V2H4.2zm14.6 11.7-2.8 2.8h-4.4l-2.3 2.3v-2.3H5.7V4h13.1v9.7zM14.8 6.8h-1.9v5.4h1.9V6.8zm-5 0H7.9v5.4h1.9V6.8z" />
                </svg>
              </div>
              <div className="relative z-[2] -ml-2.5 flex h-12 w-12 sm:h-14 sm:w-14 items-center justify-center rounded-2xl bg-[#53fc18] text-[#0a0a0b] ring-4 ring-[#0b0b0d] shadow-lg transition-all duration-300 group-hover:ml-1.5">
                <svg viewBox="0 0 24 24" className="w-6 h-6 fill-current">
                  <path d="M4 3h5v6l6-6h5l-6.5 7L20 21h-5l-6-7v7H4V3z" />
                </svg>
              </div>
              <div className="relative z-[1] -ml-2.5 flex h-12 w-12 sm:h-14 sm:w-14 items-center justify-center rounded-2xl bg-[#1c1c20] text-[#f4f1ea] border border-[rgba(244,241,234,0.22)] ring-4 ring-[#0b0b0d] shadow-lg transition-all duration-300 group-hover:ml-1.5">
                <Upload size={22} strokeWidth={1.75} />
              </div>
            </div>

            <h2 className="landing-h2">
              One long stream.
              <span className="block text-[#8d8b86] font-normal mt-1">Weeks of Studio clips.</span>
            </h2>

            <p className="mt-5 max-w-[38rem] text-sm sm:text-lg text-[#b9b6af] leading-relaxed text-pretty">
              Peakclips detects voice bursts, Twitch and Kick chat velocity, and speaker context locally to crop 9:16 shorts and fill your posting queue.
            </p>

            <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
              <button type="button" onClick={onLaunchApp} className="landing-cta-primary">
                <span>Start clipping</span>
                <ArrowRight size={16} strokeWidth={1.75} />
              </button>
              <a
                href={REPO_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="landing-cta-secondary"
              >
                <Github size={16} strokeWidth={1.6} />
                <span>View Source</span>
              </a>
            </div>

            <p className="mt-3 text-xs font-mono text-[#8d8b86]">
              Peakclips MIT · Local Ollama or free API routing · No watermark
            </p>
          </div>
        </section>

        {/* Studio Quick Launch & 9:16 / 1:1 / 16:9 Signal Workbench */}
        <section id="workbench" className="scroll-mt-24 py-16 sm:py-24 px-4 sm:px-8 border-b border-[rgba(244,241,234,0.14)]">
          <div className="max-w-[74rem] mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-4 min-w-0 space-y-5">
              <h2 className="landing-h2">Context clipping for streams</h2>

              <p className="text-base text-[#b9b6af] leading-relaxed">
                Switch effortlessly between 9:16, 1:1, and 16:9 apertures while Peakclips aligns audio bursts and chat peaks locally.
              </p>

              <div className="flex flex-wrap items-center gap-3">
                <button type="button" onClick={onLaunchApp} className="landing-cta-primary">
                  <span>Start clipping</span>
                  <ArrowRight size={16} strokeWidth={1.5} />
                </button>
                <button type="button" onClick={openLiveEngine} className="landing-cta-secondary">
                  <Radio size={16} strokeWidth={1.5} />
                  <span>Start live engine</span>
                </button>
              </div>

              <form onSubmit={handleHeroSubmit} className="pt-1 space-y-2">
                <label htmlFor="landing-url-input" className="block text-xs font-mono text-[#8d8b86]">
                  Video or stream URL
                </label>
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <div className="flex-1 min-w-0 min-h-[44px] bg-[#111113] border border-[rgba(244,241,234,0.16)] rounded-full px-3 flex items-center gap-2">
                    <Link2 size={16} strokeWidth={1.5} className="text-[#8d8b86] shrink-0" />
                    <input
                      id="landing-url-input"
                      type="url"
                      value={heroUrl}
                      onChange={(e) => setHeroUrl(e.target.value)}
                      placeholder="https://twitch.tv/... or YouTube"
                      className="flex-1 min-w-0 min-h-[44px] bg-transparent border-0 text-sm text-[#f4f1ea] placeholder:text-[#8d8b86] px-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#f4f1ea] focus-visible:rounded-md"
                    />
                  </div>
                  <button type="submit" className="landing-cta-secondary shrink-0">
                    <Upload size={15} strokeWidth={1.5} />
                    <span>Launch clip</span>
                  </button>
                </div>
                <p className="font-mono text-xs text-[#8d8b86] tabular-nums">
                  Local · OpenRouter · Groq · Ollama
                </p>
                <p role="status" aria-live="polite" className="sr-only">
                  {urlStatus}
                </p>
              </form>
            </div>

            <div className="lg:col-span-8 min-w-0">
              <SignalHeroPreview />
            </div>
          </div>
        </section>

        {/* Capabilities Ledger */}
        <section id="features" className="scroll-mt-24 py-16 sm:py-24 px-4 sm:px-8 border-b border-[rgba(244,241,234,0.14)]">
          <div className="max-w-[74rem] mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-4 space-y-4">
              <h2 className="landing-h2">Audio and chat signal layers</h2>
              <p className="text-base text-[#b9b6af] leading-relaxed">
                Peakclips fuses audio peaks, chat velocity, and topic context before cutting.
              </p>
              <div className="landing-surface rounded-[12px] p-4">
                <svg
                  viewBox="0 0 340 240"
                  className="w-full h-72 block"
                  role="img"
                  aria-label="Peakclips multimodal signal fusion curves across audio, chat velocity, and narrative context"
                >
                  <rect x="8" y="8" width="324" height="224" rx="8" fill="#0a0a0b" stroke="rgba(244,241,234,0.12)" />
                  <line x1="20" y1="68" x2="320" y2="68" stroke="rgba(244,241,234,0.07)" strokeDasharray="3 3" />
                  <line x1="20" y1="124" x2="320" y2="124" stroke="rgba(244,241,234,0.07)" strokeDasharray="3 3" />
                  <line x1="20" y1="180" x2="320" y2="180" stroke="rgba(244,241,234,0.07)" strokeDasharray="3 3" />
                  <rect x="178" y="18" width="62" height="196" rx="4" fill="rgba(201,138,59,0.16)" stroke="#c98a3b" strokeWidth="1" />
                  <polyline fill="none" stroke="#8d8b86" strokeWidth="1.6" points="22,190 64,174 102,182 142,140 176,154 206,76 238,94 278,170 318,176" />
                  <polyline fill="none" stroke="#f4f1ea" strokeWidth="1.6" strokeOpacity="0.72" points="22,202 72,192 116,178 158,162 192,118 214,46 246,110 284,180 318,188" />
                  <polyline fill="none" stroke="#c98a3b" strokeWidth="2.4" points="22,196 68,182 112,174 152,146 186,120 210,36 240,86 280,174 318,182" />
                  <text x="24" y="34" fill="#c98a3b" fontSize="10" fontFamily="IBM Plex Mono, monospace">FUSED PEAK 94/100</text>
                  <text x="316" y="34" textAnchor="end" fill="#8d8b86" fontSize="10" fontFamily="IBM Plex Mono, monospace">+3.8 Z-SCORE</text>
                </svg>
              </div>
            </div>

            <div className="lg:col-span-8 divide-y divide-[rgba(244,241,234,0.14)] border-y border-[rgba(244,241,234,0.14)]">
              {SIGNAL_LAYERS.map((layer) => (
                <div
                  key={layer.index}
                  className="py-5 sm:py-6 flex flex-col sm:flex-row sm:items-start gap-4 sm:gap-6"
                >
                  <div className="flex items-center gap-4 shrink-0 sm:w-20">
                    <span className="font-mono text-xs text-[#8d8b86] tabular-nums w-5">
                      {layer.index}
                    </span>
                    <div className="w-8 h-8 rounded-[8px] bg-[#161619] border border-[rgba(244,241,234,0.14)] flex items-center justify-center shrink-0">
                      <layer.icon size={16} strokeWidth={1.5} className="text-[#b9b6af]" />
                    </div>
                  </div>
                  <div className="space-y-1 min-w-0">
                    <h3 className="text-base font-medium text-[#f4f1ea]">{layer.title}</h3>
                    <p className="text-base text-[#b9b6af] leading-relaxed">{layer.desc}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Tracked Reframing & Scored Clips Showcase (Famous Streamers & Esports Majors) */}
        <section id="showcase" className="scroll-mt-24 py-16 sm:py-24 px-4 sm:px-8 border-b border-[rgba(244,241,234,0.14)]">
          <div className="max-w-[74rem] mx-auto space-y-8">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="space-y-2 max-w-[38rem]">
                <h2 className="landing-h2">Tracked reframing and clip scoring</h2>
                <p className="text-base text-[#b9b6af]">
                  Real speaker splits and major esports stage reactions framed cleanly in 9:16 with top-scored cut triggers.
                </p>
              </div>

              <div className="flex items-center gap-1 p-1 rounded-[10px] bg-[#161619] border border-[rgba(244,241,234,0.14)]">
                {DEMOS.map((d, i) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => {
                      setCropDemo(i);
                      setSelectedCut(null);
                    }}
                    aria-pressed={cropDemo === i}
                    className={`min-h-[44px] sm:min-h-0 sm:h-8 px-3 rounded-[6px] text-xs font-medium transition-[background-color] duration-100 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                      cropDemo === i
                        ? 'bg-[#f4f1ea] text-[#0a0a0b]'
                        : 'bg-transparent text-[#c8c5be] hover:text-[#f4f1ea]'
                    }`}
                  >
                    {d.tab}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              <div className="lg:col-span-4 space-y-3 min-w-0">
                <div className="crop-frame w-full max-w-[290px] mx-auto lg:mx-0">
                  <ViewportVideo
                    src={activeCut ? activeCut.src : activeDemo.verticalVideo}
                    poster={activeCut ? activeCut.poster : activeDemo.verticalPoster}
                    aspectClass="aspect-[9/16]"
                  />
                  <span className="absolute top-3 left-3 font-mono text-xs bg-[#0a0a0b]/95 border border-[rgba(244,241,234,0.2)] text-[#f4f1ea] px-2 py-1 rounded-[6px]">
                    {activeCut ? `${activeCut.score}/100 · ${activeCut.timecode}` : activeDemo.verticalLabel}
                  </span>
                </div>
                {activeCut && (
                  <button
                    type="button"
                    onClick={() => setSelectedCut(null)}
                    className="text-xs font-mono text-[#b9b6af] hover:text-[#f4f1ea] underline underline-offset-4"
                  >
                    Reset to master {activeDemo.verticalLabel} output
                  </button>
                )}
              </div>

              <div className="lg:col-span-8 space-y-4 min-w-0">
                <div className="crop-frame crop-frame-16-9 w-full">
                  <ViewportVideo
                    src={activeDemo.sourceVideo}
                    poster={activeDemo.sourcePoster}
                    aspectClass="aspect-video"
                  />
                  <span className="absolute top-3 left-3 font-mono text-xs bg-[#0a0a0b]/90 border border-[rgba(244,241,234,0.16)] text-[#b9b6af] px-2 py-1 rounded-[6px]">
                    {activeDemo.sourceLabel}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 border-y border-[rgba(244,241,234,0.14)] divide-y sm:divide-y-0 sm:gap-px bg-[rgba(244,241,234,0.1)]">
                  {activeDemo.clips.map((c, idx) => {
                    const isPicked = selectedCut === idx;
                    return (
                      <button
                        key={`${activeDemo.id}-${c.n}`}
                        type="button"
                        onClick={() => setSelectedCut(isPicked ? null : idx)}
                        aria-pressed={isPicked}
                        className={`flex items-center gap-3 py-3 px-0 sm:px-3 text-left transition-[background-color] duration-150 ${
                          isPicked ? 'bg-[#1c1c20]' : 'bg-[#0a0a0b] hover:bg-[#111113]'
                        }`}
                      >
                        <img
                          src={c.poster}
                          alt={c.title}
                          className="w-11 aspect-[9/16] rounded-[6px] object-cover shrink-0 bg-[#111113]"
                        />
                        <div className="min-w-0 flex-1 space-y-1 pr-2 sm:pr-0">
                          <div className="flex items-center justify-between gap-2 font-mono text-xs tabular-nums">
                            <span className="text-[#8d8b86]">{c.timecode}</span>
                            <span className={c.score >= 85 ? 'text-[#c98a3b]' : 'text-[#f4f1ea]'}>
                              {c.score}/100
                            </span>
                          </div>
                          <span className="block text-xs font-medium text-[#f4f1ea] leading-snug line-clamp-2">
                            {c.title}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Weekly Auto-Publishing Section (SupoClip #publish aesthetic harmonized in Obsidian/Amber) */}
        <section id="publish" className="scroll-mt-24 py-16 sm:py-24 px-4 sm:px-8 border-b border-[rgba(244,241,234,0.14)] bg-[#0c0c0e]">
          <div className="max-w-[74rem] mx-auto space-y-12">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              <div className="lg:col-span-4 space-y-5 min-w-0">
                <span className="block text-xs font-mono uppercase tracking-wider text-[#c98a3b]">
                  Direct clip queue
                </span>

                <h2 className="landing-h2">
                  Clip it once. Post it all week.
                </h2>

                <p className="text-base text-[#b9b6af] leading-relaxed">
                  Connect YouTube or TikTok inside Studio so every high-scoring cut can be reviewed, titled locally, and published on schedule.
                </p>

                <div className="divide-y divide-[rgba(244,241,234,0.12)] rounded-2xl border border-[rgba(244,241,234,0.14)] bg-[#111113] overflow-hidden">
                  {PUBLISH_CHANNELS.map((ch) => (
                    <div key={ch.name} className="flex items-center justify-between px-4 py-3 text-sm">
                      <span className={ch.live ? 'font-medium text-[#f4f1ea]' : 'text-[#8d8b86]'}>
                        {ch.name}
                      </span>
                      {ch.live ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-[#f4f1ea] px-2.5 py-0.5 text-xs font-medium text-[#0a0a0b]">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                          {ch.status}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-[rgba(244,241,234,0.16)] px-2.5 py-0.5 text-xs text-[#8d8b86]">
                          <Clock size={12} strokeWidth={1.5} aria-hidden="true" />
                          {ch.status}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <div className="lg:col-span-8 min-w-0">
                <div
                  data-ui="scheduler"
                  className="overflow-hidden rounded-[22px] border border-[rgba(244,241,234,0.16)] bg-[#111113] shadow-[0_24px_60px_-24px_rgba(0,0,0,0.9)]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[rgba(244,241,234,0.12)] px-5 py-3.5">
                    <span className="text-sm font-medium text-[#f4f1ea]">This week</span>
                    <div className="flex items-center gap-4 text-xs text-[#b9b6af]">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-[#f4f1ea]" aria-hidden="true" />
                        Published
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-[#c98a3b]" aria-hidden="true" />
                        Scheduled
                      </span>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <div className="grid min-w-[600px] grid-cols-7 divide-x divide-[rgba(244,241,234,0.1)]">
                      {PUBLISH_WEEK.map((col) => (
                        <div
                          key={col.day}
                          className={`min-h-[248px] p-2 space-y-2 ${
                            col.activeDay ? 'bg-[rgba(244,241,234,0.04)]' : ''
                          }`}
                        >
                          <div className="flex justify-center pt-1">
                            <span
                              className={`px-2 py-0.5 rounded-full text-xs font-mono ${
                                col.activeDay
                                  ? 'bg-[#f4f1ea] font-semibold text-[#0a0a0b]'
                                  : 'text-[#8d8b86]'
                              }`}
                            >
                              {col.day}
                            </span>
                          </div>

                          {col.slots.map((slot) => {
                            const selected = selectedScheduleDraft.creator === slot.creator;
                            return (
                              <button
                                key={`${col.day}-${slot.creator}`}
                                type="button"
                                onClick={() => setSelectedScheduleDraft(slot)}
                                className={`w-full rounded-[12px] p-1.5 text-left transition-[border-color,background-color] duration-150 ${
                                  slot.status === 'soon'
                                    ? 'border border-dashed border-[rgba(244,241,234,0.24)] bg-[#0a0a0b]'
                                    : selected
                                    ? 'border border-[#c98a3b] bg-[#1c1c20]'
                                    : 'border border-[rgba(244,241,234,0.14)] bg-[#161619] hover:border-[rgba(244,241,234,0.3)]'
                                }`}
                              >
                                <div className="relative aspect-[4/5] w-full rounded-[8px] overflow-hidden bg-[#0a0a0b]">
                                  {slot.poster ? (
                                    <img
                                      src={slot.poster}
                                      alt={slot.creator}
                                      className="w-full h-full object-cover block"
                                    />
                                  ) : (
                                    <div className="w-full h-full flex items-center justify-center text-xs font-mono text-[#b9b6af]">
                                      REELS
                                    </div>
                                  )}
                                  <span className="absolute top-1.5 left-1.5 rounded-[5px] bg-[#0a0a0b] border border-[rgba(244,241,234,0.24)] px-1.5 py-0.5 text-[10px] font-mono text-[#f4f1ea]">
                                    {slot.platform}
                                  </span>
                                  {slot.status === 'published' && (
                                    <span className="absolute top-1.5 right-1.5 w-4 h-4 rounded-full bg-[#f4f1ea] text-[#0a0a0b] flex items-center justify-center">
                                      <Check size={10} strokeWidth={2.5} aria-hidden="true" />
                                    </span>
                                  )}
                                  {slot.status === 'scheduled' && (
                                    <span className="absolute top-1.5 right-1.5 w-4 h-4 rounded-full bg-[#0a0a0b] border border-[rgba(244,241,234,0.24)] flex items-center justify-center">
                                      <span className="w-2 h-2 rounded-full bg-[#c98a3b]" aria-hidden="true" />
                                    </span>
                                  )}
                                </div>
                                <span className="mt-1.5 block text-center font-mono text-[10px] text-[#b9b6af] tabular-nums">
                                  {slot.time}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="border-t border-[rgba(244,241,234,0.12)] px-4 sm:px-5 py-3 flex items-center gap-3 sm:gap-4 bg-[#161619]">
                    <img
                      src={selectedScheduleDraft.poster || '/screens/pub-mon.webp'}
                      alt={selectedScheduleDraft.creator}
                      className="w-28 sm:w-40 aspect-video rounded-[8px] object-cover border border-[rgba(244,241,234,0.16)] shrink-0 bg-[#0a0a0b]"
                    />
                    <div className="min-w-0 flex-1 space-y-1 text-xs">
                      <span className="block font-mono text-[#c98a3b]">
                        {selectedScheduleDraft.creator} · {selectedScheduleDraft.platform} · {selectedScheduleDraft.time}
                      </span>
                      <span className="block text-[#f4f1ea] leading-snug text-pretty">{selectedScheduleDraft.draft}</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-8 pt-4">
              {PUBLISH_PILLARS.map((item) => (
                <div key={item.title} className="space-y-2">
                  <item.icon size={20} strokeWidth={1.5} className="text-[#8d8b86]" aria-hidden="true" />
                  <h3 className="text-base font-medium text-[#f4f1ea]">{item.title}</h3>
                  <p className="text-sm text-[#b9b6af] leading-relaxed">{item.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* AI Router & Broadcast Ingest Specification Matrix */}
        <section id="engine" className="scroll-mt-24 py-16 sm:py-24 px-4 sm:px-8 border-b border-[rgba(244,241,234,0.14)]">
          <div className="max-w-[74rem] mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-4 space-y-4">
              <h2 className="landing-h2">AI clip routing matrix</h2>
              <p className="text-base text-[#b9b6af] leading-relaxed">
                Chain free cloud providers, local Ollama models, or live OBS feeds.
              </p>
              <div data-ui="router-diagram" className="landing-surface rounded-[12px] p-4">
                <svg
                  viewBox="0 0 340 240"
                  className="w-full h-72 block"
                  role="img"
                  aria-label="Peakclips AI routing diagram linking live ingest, free API and Ollama fallback, and clip output"
                >
                  <rect x="8" y="8" width="324" height="224" rx="8" fill="#0a0a0b" stroke="rgba(244,241,234,0.12)" />
                  <rect x="20" y="34" width="90" height="52" rx="6" fill="#161619" stroke="rgba(244,241,234,0.18)" />
                  <rect x="125" y="34" width="90" height="52" rx="6" fill="#161619" stroke="#c98a3b" />
                  <rect x="230" y="34" width="90" height="52" rx="6" fill="#161619" stroke="rgba(244,241,234,0.18)" />
                  <rect x="125" y="138" width="90" height="52" rx="6" fill="#111113" stroke="rgba(244,241,234,0.14)" strokeDasharray="3 3" />
                  <path d="M110 60 H125 M215 60 H230 M170 86 V138" stroke="rgba(244,241,234,0.45)" strokeWidth="1.5" fill="none" />
                  <circle cx="125" cy="60" r="3" fill="#c98a3b" />
                  <circle cx="230" cy="60" r="3" fill="#f4f1ea" />
                  <text x="65" y="64" textAnchor="middle" fill="#f4f1ea" fontSize="10" fontFamily="IBM Plex Mono, monospace">VOD / OBS</text>
                  <text x="170" y="64" textAnchor="middle" fill="#c98a3b" fontSize="10" fontFamily="IBM Plex Mono, monospace">AI Router</text>
                  <text x="275" y="64" textAnchor="middle" fill="#f4f1ea" fontSize="10" fontFamily="IBM Plex Mono, monospace">9:16 Cut</text>
                  <text x="170" y="168" textAnchor="middle" fill="#8d8b86" fontSize="10" fontFamily="IBM Plex Mono, monospace">Ollama Local</text>
                </svg>
              </div>
            </div>

            <div className="lg:col-span-8">
              <div className="md:hidden divide-y divide-[rgba(244,241,234,0.14)] border-y border-[rgba(244,241,234,0.14)]">
                {ENGINE_MATRIX.map((row) => (
                  <div key={row.layer} className="py-4 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-[#f4f1ea]">{row.layer}</span>
                      <span className="font-mono text-xs text-[#8d8b86]">{row.mode}</span>
                    </div>
                    <p className="font-mono text-xs text-[#b9b6af] text-pretty break-words">{row.targets}</p>
                    <p className="text-xs text-[#8d8b86] leading-relaxed">{row.role}</p>
                  </div>
                ))}
              </div>

              <div data-ui="router-matrix" className="hidden md:block landing-surface rounded-[12px] overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[rgba(244,241,234,0.14)] text-xs font-mono text-[#8d8b86]">
                        <th className="py-3 px-4 font-normal">Layer</th>
                        <th className="py-3 px-4 font-normal">Providers &amp; formats</th>
                        <th className="py-3 px-4 font-normal">Role</th>
                        <th className="py-3 px-4 font-normal text-right">Mode</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[rgba(244,241,234,0.1)] text-sm">
                      {ENGINE_MATRIX.map((row) => (
                        <tr
                          key={row.layer}
                          className="hover:bg-[#161619] transition-[background-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]"
                        >
                          <td className="py-4 px-4 font-medium text-[#f4f1ea] whitespace-nowrap">
                            {row.layer}
                          </td>
                          <td className="py-4 px-4 font-mono text-xs text-[#b9b6af] whitespace-nowrap">
                            {row.targets}
                          </td>
                          <td className="py-4 px-4 text-[#b9b6af]">{row.role}</td>
                          <td className="py-4 px-4 font-mono text-xs text-[#8d8b86] text-right whitespace-nowrap">
                            {row.mode}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Supported Inputs & Exports */}
        <section id="formats" className="scroll-mt-24 py-16 sm:py-24 px-4 sm:px-8 border-b border-[rgba(244,241,234,0.14)]">
          <div className="max-w-[74rem] mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-4 space-y-4">
              <h2 className="landing-h2">Supported VODs, live feeds, and exports</h2>
              <p className="text-base text-[#b9b6af] leading-relaxed">
                Drop a file, paste a stream link, or push directly from OBS Studio.
              </p>
              <a
                href="#showcase"
                className="inline-flex items-center gap-2 min-h-[44px] sm:min-h-0 text-sm text-[#b9b6af] hover:text-[#f4f1ea] underline underline-offset-4 transition-[color] duration-150"
              >
                <span>Compare framed exports</span>
                <ArrowRight size={16} strokeWidth={1.5} />
              </a>
              <div data-ui="export-geometry" className="landing-surface rounded-[12px] p-4">
                <svg
                  viewBox="0 0 340 220"
                  className="w-full h-72 block"
                  role="img"
                  aria-label="Peakclips export geometry across 9:16 portrait, 1:1 square, and 16:9 wide outputs"
                >
                  <rect x="8" y="8" width="324" height="204" rx="8" fill="#0a0a0b" stroke="rgba(244,241,234,0.12)" />
                  <rect x="26" y="28" width="66" height="118" rx="6" fill="#161619" stroke="#c98a3b" strokeWidth="1.5" />
                  <rect x="122" y="42" width="90" height="90" rx="6" fill="#161619" stroke="rgba(244,241,234,0.28)" strokeWidth="1.5" />
                  <rect x="234" y="56" width="84" height="50" rx="6" fill="#161619" stroke="rgba(244,241,234,0.18)" strokeWidth="1.5" />
                  <text x="59" y="92" textAnchor="middle" fill="#c98a3b" fontSize="11" fontFamily="IBM Plex Mono, monospace">9:16</text>
                  <text x="167" y="92" textAnchor="middle" fill="#f4f1ea" fontSize="11" fontFamily="IBM Plex Mono, monospace">1:1</text>
                  <text x="276" y="85" textAnchor="middle" fill="#b9b6af" fontSize="11" fontFamily="IBM Plex Mono, monospace">16:9</text>
                  <text x="170" y="184" textAnchor="middle" fill="#8d8b86" fontSize="10" fontFamily="IBM Plex Mono, monospace">FFMPEG SAFE-ZONE CROP</text>
                </svg>
              </div>
            </div>

            <div className="lg:col-span-8 grid grid-cols-1 md:grid-cols-3 gap-6">
              {FORMAT_GROUPS.map((group) => (
                <div key={group.heading} className="landing-card rounded-[12px] p-5 space-y-4">
                  <div className="flex items-center gap-3 pb-3 border-b border-[rgba(244,241,234,0.12)]">
                    <div className="w-10 h-10 rounded-[8px] bg-[#111113] border border-[rgba(244,241,234,0.14)] flex items-center justify-center shrink-0">
                      <group.icon size={20} strokeWidth={1.5} className="text-[#c98a3b]" />
                    </div>
                    <h3 className="text-sm font-medium text-[#f4f1ea]">{group.heading}</h3>
                  </div>
                  <ul className="space-y-2 text-sm text-[#b9b6af]">
                    {group.items.map((item) => (
                      <li key={item} className="leading-relaxed">
                        {item}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        </section>

        {billingEnabled && (
          <section id="pricing" className="py-16 sm:py-24 px-4 sm:px-8 border-b border-[rgba(244,241,234,0.14)]">
            <div className="max-w-[74rem] mx-auto">
              <PricingSection onRequireLogin={() => { window.location.hash = '#/pricing'; }} />
            </div>
          </section>
        )}

        {/* FAQ */}
        <section id="faq" className="scroll-mt-24 py-16 sm:py-24 px-4 sm:px-8 border-b border-[rgba(244,241,234,0.14)]">
          <div className="max-w-[74rem] mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-4 space-y-4">
              <h2 className="landing-h2">Frequently asked questions</h2>
              <p className="text-sm text-[#b9b6af] leading-relaxed">
                Model routing, chat lag compensation, live OBS buffering, and licensing.
              </p>
              <div className="landing-surface rounded-[12px] p-4">
                <svg
                  viewBox="0 0 320 112"
                  className="w-full h-28 block"
                  role="img"
                  aria-label="Peakclips local processing summary: 17 subtitle styles, zero watermarks, offline Ollama support"
                >
                  <rect x="8" y="8" width="304" height="96" rx="8" fill="#0a0a0b" stroke="rgba(244,241,234,0.12)" />
                  <text x="24" y="38" fill="#c98a3b" fontSize="11" fontFamily="IBM Plex Mono, monospace">RING BUFFER: 30s / 60s / 90s</text>
                  <text x="24" y="62" fill="#f4f1ea" fontSize="11" fontFamily="IBM Plex Mono, monospace">CAPTIONS: 17 KARAOKE PRESETS</text>
                  <text x="24" y="86" fill="#8d8b86" fontSize="11" fontFamily="IBM Plex Mono, monospace">RUNTIME: LOCAL + OLLAMA + FREE API</text>
                </svg>
              </div>
            </div>

            <div className="lg:col-span-8 divide-y divide-[rgba(244,241,234,0.14)] border-y border-[rgba(244,241,234,0.14)]">
              {FAQS.map((item, idx) => {
                const isOpen = openFaq === idx;
                return (
                  <div key={item.q}>
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setOpenFaq(isOpen ? null : idx)}
                      className="w-full flex items-center justify-between py-5 text-left gap-4 text-[#f4f1ea] hover:text-white transition-[color] duration-150"
                    >
                      <span className="text-sm sm:text-base font-medium">{item.q}</span>
                      <ChevronDown
                        size={16}
                        strokeWidth={1.5}
                        className={`text-[#8d8b86] shrink-0 transition-transform duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                          isOpen ? 'rotate-180 text-[#f4f1ea]' : ''
                        }`}
                      />
                    </button>
                    {isOpen && (
                      <p className="pb-5 text-sm text-[#b9b6af] leading-relaxed max-w-[44rem]">
                        {item.a}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Closing CTA */}
        <section className="py-20 sm:py-24 px-4 sm:px-8">
          <div className="max-w-[74rem] mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-4">
              <div className="landing-surface rounded-[12px] p-4">
                <svg
                  viewBox="0 0 320 124"
                  className="w-full h-28 block"
                  role="img"
                  aria-label="Peakclips Studio export readiness indicator showing FFmpeg vertical render pipeline"
                >
                  <rect x="8" y="8" width="304" height="108" rx="8" fill="#0a0a0b" stroke="rgba(244,241,234,0.14)" />
                  <rect x="24" y="28" width="144" height="12" rx="4" fill="#c98a3b" />
                  <rect x="24" y="52" width="212" height="10" rx="4" fill="rgba(244,241,234,0.22)" />
                  <rect x="24" y="74" width="176" height="10" rx="4" fill="rgba(244,241,234,0.14)" />
                  <text x="296" y="40" textAnchor="end" fill="#f4f1ea" fontSize="11" fontFamily="IBM Plex Mono, monospace">READY</text>
                </svg>
              </div>
            </div>
            <div className="lg:col-span-8 space-y-5">
              <div className="space-y-2 max-w-[34rem]">
                <h2 className="landing-h2">Cut long recordings in Peakclips Studio</h2>
                <p className="text-base text-[#b9b6af]">
                  Connect a free API key, local Ollama endpoint, or live stream feed inside Peakclips Studio.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button type="button" onClick={onLaunchApp} className="landing-cta-primary">
                  <span>Start clipping</span>
                  <ArrowRight size={16} strokeWidth={1.5} />
                </button>
                <a
                  href="https://github.com/dihkard/Peakclips"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="landing-cta-secondary"
                >
                  <Github size={16} strokeWidth={1.5} />
                  <span>View Source</span>
                </a>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Architectural Footer */}
      <footer className="border-t border-[rgba(244,241,234,0.14)] py-10 px-4 sm:px-8 mt-auto bg-[#0a0a0b]">
        <div className="max-w-[74rem] mx-auto space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <PeakclipsLogo size={24} showWordmark />
            <nav aria-label="Footer navigation" className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-[#b9b6af]">
              <button
                type="button"
                onClick={onLaunchApp}
                className="min-h-[44px] sm:min-h-0 inline-flex items-center hover:text-[#f4f1ea] transition-[color] duration-150"
              >
                Clip studio
              </button>
              <button
                type="button"
                onClick={openLiveEngine}
                className="min-h-[44px] sm:min-h-0 inline-flex items-center hover:text-[#f4f1ea] transition-[color] duration-150"
              >
                Live engine
              </button>
              <a href="#workbench" className="min-h-[44px] sm:min-h-0 inline-flex items-center hover:text-[#f4f1ea] transition-[color] duration-150">
                Workbench
              </a>
              <a href="#showcase" className="min-h-[44px] sm:min-h-0 inline-flex items-center hover:text-[#f4f1ea] transition-[color] duration-150">
                Examples
              </a>
              <a href="#publish" className="min-h-[44px] sm:min-h-0 inline-flex items-center hover:text-[#f4f1ea] transition-[color] duration-150">
                Publishing
              </a>
              <a href="#formats" className="min-h-[44px] sm:min-h-0 inline-flex items-center hover:text-[#f4f1ea] transition-[color] duration-150">
                Formats
              </a>
              <button
                type="button"
                onClick={() => { window.location.hash = '#legal'; }}
                className="min-h-[44px] sm:min-h-0 inline-flex items-center hover:text-[#f4f1ea] transition-[color] duration-150"
              >
                Legal
              </button>
            </nav>
          </div>
          <div className="pt-4 border-t border-[rgba(244,241,234,0.1)] text-xs text-[#8d8b86]">
            <p>
              Peakclips MIT · Built by Jozai (@dihkard) · Clips{' '}
              <a
                href="https://commons.wikimedia.org"
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#b9b6af] hover:text-[#f4f1ea] transition-[color] duration-150"
              >
                Wikimedia Commons (CC BY)
              </a>
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
