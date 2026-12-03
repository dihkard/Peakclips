import React, { useState } from 'react';
import { ArrowDown, ArrowRight, Check, ChevronDown, Github, MoveRight, Cpu, KeyRound, Send, Server, HardDrive, Repeat } from 'lucide-react';
import PricingSection from './PricingSection';

// The honest hosted-vs-self-hosted trade-off. The software is identical and open
// source either way, so the plans have to earn their price on hardware, keys and
// setup rather than on features. Timings are measured on our own pipeline: an
// 8-minute input takes ~50s on the server GPU and 5-8 min on CPU.
// The landing page carries its own shorter version of this (Landing.jsx "Two ways
// to use Peakclips"); this detailed table is only for the standalone #/pricing.
const HOSTED_VS_SELF = [
  {
    icon: Cpu,
    label: 'Speed',
    hosted: 'An 8-minute video is clipped in about 50 seconds on our NVIDIA GPU.',
    self: '5 to 8 minutes for the same video on a typical CPU, unless you own a CUDA GPU.',
  },
  {
    icon: KeyRound,
    label: 'API keys',
    hosted: 'The Gemini key is included. Nothing to create, paste or top up.',
    self: 'You create and pay for your own Gemini key, plus ElevenLabs and fal.ai for dubbing and AI Shorts.',
  },
  {
    icon: Send,
    label: 'Auto-posting',
    hosted: 'Paid plans: connect TikTok, Instagram, YouTube, Facebook, LinkedIn, Threads and Bluesky once and every clip posts or schedules straight from the app.',
    self: 'You register your own Upload-Post account and wire up the credentials.',
  },
  {
    icon: Repeat,
    label: 'Autopilot',
    hosted: 'Paid plans: each new video on your YouTube channel is clipped on its own and the best clips are scheduled to your socials, one a day.',
    self: 'Not included: it needs an always-on server watching your channel.',
  },
  {
    icon: Server,
    label: 'Setup',
    hosted: 'Sign in and paste a link. Nothing to install.',
    self: 'Docker, 8GB+ RAM and a few GB of model downloads on the first run.',
  },
  {
    icon: HardDrive,
    label: 'Storage',
    hosted: 'Clips are hosted for you and re-open in any browser.',
    self: 'Your own disk and your own backups.',
  },
];

// Billing / value questions reused verbatim from Landing.jsx faqs, minus the
// two that called the product free with no limits: this page is where every
// cancelled checkout lands, right under the paid plans.
const FAQS = [
  {
    question: "Is Peakclips really free? What's the catch?",
    answer: "Self-hosted Peakclips is 100% free and MIT-licensed: run it locally with Docker or Python + Vite, bring your own Gemini, Groq, OpenRouter, or local Ollama model routing, and render with no watermarks and no usage limits. What it uses is your own hardware (around 5 to 8 minutes for an 8-minute video on CPU, or faster on CUDA GPU). Both local self-hosting and free-tier routing stay accessible without recurring fees."
  },
  {
    question: "Can Peakclips generate YouTube thumbnails and titles for free?",
    answer: "Yes. Peakclips includes AI title generation with an interactive refinement flow, thumbnail workflows, and timestamped YouTube descriptions. Self-hosted, everything runs on your own Ollama, Groq, OpenRouter, or Gemini key."
  },
  {
    question: "How much does optional external UGC generation cost?",
    answer: "Peakclips core clipping and Studio editing are free and MIT-licensed. Optional external video/voice generation integrations (such as fal.ai or ElevenLabs) use your own configured API keys on a pay-per-use basis directly with those providers."
  },
  {
    question: "Can Peakclips schedule and publish my clips to social networks?",
    answer: "Yes. Connect YouTube Shorts or TikTok inside Studio, draft localized titles and hooks in place, and organize your weekly publishing queue directly from the scheduler."
  },
  {
    question: "I only want to post videos I already have. Do I need Peakclips?",
    answer: "No. Peakclips is designed for finding high-scoring highlights in long streams, podcasts, and VODs, reframing them cleanly to 9:16, 1:1, or 16:9, and captioning them automatically."
  },
  {
    question: "Does API and MCP access cost extra?",
    answer: "No. Peakclips exposes its local REST API and built-in MCP server (/mcp) with zero extra fees so Claude, Cursor, ChatGPT, or n8n workflows can automate clipping locally."
  },
  {
    question: "What are the system requirements to run Peakclips?",
    answer: "Peakclips runs on any system with Python 3.11+ and Node 18+ (or Docker). An 8GB+ RAM machine and multi-core CPU work smoothly, with optional NVIDIA CUDA acceleration for faster YOLOv8/Whisper/FFmpeg pipelines across Linux, macOS, and Windows."
  }
];

const TRUST_CARDS = [
  {
    eyebrow: 'open source',
    body: (
      <>
        The full source code is public on{' '}
        <a
          href="https://github.com/dihkard/Peakclips"
          target="_blank"
          rel="noopener noreferrer"
          className="text-ink underline decoration-1 underline-offset-2 hover:text-brass transition-colors"
        >
          GitHub
        </a>
        , released under MIT so you control your runtime, models, and exports locally.
      </>
    ),
  },
  {
    eyebrow: 'no watermark on paid plans · no per-clip credits',
    body: (
      <>
        Paid plans export clean clips, with no watermark. Plans meter minutes of input video per billing
        period, never per-clip credits.
      </>
    ),
  },
  {
    eyebrow: 'cancel anytime',
    body: (
      <>
        Start on the free plan — your first video free up to 60 minutes, then 20 minutes a month, no credit card. Billing for paid
        plans runs on Stripe — cancel anytime from your account.
      </>
    ),
  },
];

const FAQItem = ({ question, answer, isOpen, onClick }) => (
  <div>
    <button
      onClick={onClick}
      className="w-full flex items-center justify-between px-1 py-5 text-left"
    >
      <span className="text-ink font-medium pr-4">{question}</span>
      <ChevronDown
        size={18}
        className={`text-muted flex-shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`}
      />
    </button>
    {isOpen && (
      <div className="px-1 pb-6">
        <p className="text-muted text-sm leading-relaxed">{answer}</p>
      </div>
    )}
  </div>
);

const DemoFigure = ({ src, label, className = '', children }) => (
  <figure className={`border border-rule rounded-card overflow-hidden bg-paper2 ${className}`}>
    <div className="relative">
      <video
        src={src}
        autoPlay
        muted
        loop
        playsInline
        preload="metadata"
        className="block w-full h-auto"
      />
      {children}
    </div>
    <figcaption className="readout px-3 py-2 border-t border-rule">{label}</figcaption>
  </figure>
);

// Conversion-focused paywall / pricing page (#/pricing). Wraps <PricingSection/>.
export default function PricingPage({ onRequireLogin }) {
  const [openFaq, setOpenFaq] = useState(null);

  const scrollToPlans = () => {
    document.getElementById('pricing-plans')?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <div className="min-h-screen bg-paper text-ink2 animate-fade">
      {/* Header */}
      <header className="px-6 pt-20 pb-12">
        <div className="max-w-6xl mx-auto text-center">
          <p className="eyebrow mb-5">Pricing</p>
          <h1 className="font-display lowercase text-ink tracking-tight text-4xl md:text-6xl leading-[1.02] mb-5">
            start clipping in minutes.
          </h1>
          <p className="readout">first video free (up to 60 min) · then 20 min/month · no credit card</p>
        </div>
      </header>

      {/* Demo proof strip */}
      <section className="px-6 pb-16">
        <div className="max-w-4xl mx-auto">
          <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-5 md:gap-6">
            <DemoFigure src="/demo/clip-source.mp4" label="input · 16:9" />

            <MoveRight size={20} className="text-brass hidden md:block" aria-hidden="true" />
            <ArrowDown size={20} className="text-brass md:hidden justify-self-center" aria-hidden="true" />

            <DemoFigure
              src="/demo/clip-vertical.mp4"
              label="output · 9:16 · tracked"
              className="w-44 sm:w-48 justify-self-center md:justify-self-auto"
            />
          </div>
          <p className="text-center text-xs text-muted lowercase mt-4">
            real output from the clip generator — same footage, reframed by AI face tracking.
          </p>
        </div>
      </section>

      {/* Pricing grid */}
      <section id="pricing-plans" className="px-6 py-16 border-t border-rule scroll-mt-8">
        <div className="max-w-6xl mx-auto">
          <PricingSection onRequireLogin={onRequireLogin} />
        </div>
      </section>

      {/* Hosted vs self-hosted: same software, different running costs. */}
      <section className="px-6 py-16 border-t border-rule">
        <div className="max-w-5xl mx-auto">
          <div className="mb-8">
            <p className="eyebrow mb-3">Hosted or self-hosted</p>
            <h2 className="font-display text-3xl md:text-4xl lowercase text-ink tracking-tight">
              what you are actually paying for
            </h2>
            <p className="text-muted text-sm mt-3 max-w-2xl leading-relaxed">
              The software is the same and it is open source either way. What a plan buys you is the
              hardware, the API keys and the setup, so here is exactly what that means.
            </p>
          </div>

          <div className="hidden md:grid grid-cols-[9rem_1fr_1fr] gap-x-6 pb-2 mb-2 border-b border-rule">
            <span />
            <span className="eyebrow">Hosted on this site</span>
            <span className="eyebrow">Self-hosted</span>
          </div>

          <div className="divide-y divide-rule border-b border-rule">
            {HOSTED_VS_SELF.map(({ icon: Icon, label, hosted, self }) => (
              <div key={label} className="py-4 grid gap-2 md:grid-cols-[9rem_1fr_1fr] md:gap-x-6 md:items-start">
                <div className="flex items-center gap-2 text-ink2">
                  <Icon size={15} className="text-muted shrink-0" />
                  <span className="text-sm font-medium">{label}</span>
                </div>
                <div>
                  <span className="eyebrow block mb-1 md:hidden">Hosted on this site</span>
                  <p className="text-sm text-ink2 leading-relaxed">
                    <Check size={14} className="text-ok inline-block mr-1.5 -mt-0.5" />
                    {hosted}
                  </p>
                </div>
                <div>
                  <span className="eyebrow block mb-1 mt-2 md:hidden">Self-hosted</span>
                  <p className="text-sm text-muted leading-relaxed">{self}</p>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-6 flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
            <p className="text-xs text-muted leading-relaxed max-w-xl">
              Self-hosting is genuinely free and always will be. It costs you a machine, your own API
              keys and the time to keep it running.
            </p>
            <a
              href="https://github.com/dihkard/Peakclips"
              target="_blank" rel="noopener noreferrer"
              className="shrink-0 text-sm text-muted hover:text-ink transition-colors inline-flex items-center gap-1.5"
            >
              <Github size={15} /> View the source
            </a>
          </div>
        </div>
      </section>

      {/* Trust strip */}
      <section className="px-6 py-16 border-t border-rule">
        <div className="max-w-5xl mx-auto grid grid-cols-1 md:grid-cols-3 gap-4">
          {TRUST_CARDS.map((card) => (
            <div key={card.eyebrow} className="card p-6">
              <div className="flex items-center gap-2 mb-3">
                <Check size={16} className="text-ok shrink-0" />
                <span className="eyebrow">{card.eyebrow}</span>
              </div>
              <p className="text-sm text-muted leading-relaxed">{card.body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Mini FAQ */}
      <section className="px-6 py-16 border-t border-rule">
        <div className="max-w-3xl mx-auto">
          <div className="mb-10">
            <p className="eyebrow mb-3">Billing · FAQ</p>
            <h2 className="font-display text-3xl md:text-4xl lowercase text-ink tracking-tight">
              common questions
            </h2>
          </div>
          <div className="divide-y divide-rule border-y border-rule">
            {FAQS.map((faq, i) => (
              <FAQItem
                key={i}
                question={faq.question}
                answer={faq.answer}
                isOpen={openFaq === i}
                onClick={() => setOpenFaq(openFaq === i ? null : i)}
              />
            ))}
          </div>
        </div>
      </section>

      {/* Closing statement */}
      <section className="px-6 py-24 border-t border-rule">
        <div className="max-w-3xl mx-auto text-center">
          <h2 className="font-display text-4xl md:text-5xl lowercase text-ink tracking-tight mb-10">
            twenty free minutes. every month. no card until you decide.
          </h2>
          <div className="flex flex-wrap items-center justify-center gap-4">
            <button onClick={scrollToPlans} className="btn-primary whitespace-nowrap">
              start free
              <ArrowRight size={16} />
            </button>
            <a
              href="https://github.com/dihkard/Peakclips"
              target="_blank"
              rel="noopener noreferrer"
              className="btn-ghost whitespace-nowrap"
            >
              <Github size={16} />
              view source
            </a>
          </div>
        </div>
      </section>
    </div>
  );
}
