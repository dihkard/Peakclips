import { useState, useEffect } from 'react';
import { Globe, Sparkles, Download, Copy, Check, ChevronRight, ChevronLeft, Loader2, AlertCircle, Volume2, User, Film, Terminal, ChevronDown, RefreshCw, Share2, Calendar, Upload } from 'lucide-react';
import { getApiUrl } from '../config';
import { apiFetch, QuotaError, openQuotaWall } from '../lib/api';
import { SOCIAL_PLATFORMS, defaultPlatformFlags, flagsFromList } from '../lib/socialPlatforms';
import StepIndicator from './ui/StepIndicator';
import SegmentedControl from './ui/SegmentedControl';
import StarBanner from './StarBanner';

const STYLE_OPTIONS = [
  { id: 'ugc', label: 'UGC Natural', desc: 'Authentic, talking to camera' },
  { id: 'educational', label: 'Educational', desc: 'Clear explanations' },
  { id: 'shock', label: 'Shock/Discovery', desc: 'Surprising opener' },
  { id: 'story', label: 'Storytelling', desc: 'Mini narrative arc' },
  { id: 'comparison', label: 'Before/After', desc: 'Comparison style' },
];

const STEPS = ['Setup', 'Analysis', 'Configure', 'Generate', 'Result'];

const CACHE_KEY = 'saasshorts_cache';
const CACHE_MAX_AGE = 24 * 60 * 60 * 1000; // 24 hours

function loadCache() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const cache = JSON.parse(raw);
    if (Date.now() - cache.timestamp > CACHE_MAX_AGE) {
      localStorage.removeItem(CACHE_KEY);
      return null;
    }
    return cache;
  } catch { return null; }
}

function saveCache(url, analysis, webResearch, scripts) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({
      url, analysis, webResearch, scripts, timestamp: Date.now(),
    }));
  } catch { /* localStorage full */ }
}

export default function SaaShortsTab({ geminiApiKey, geminiConfigured = false, elevenLabsKey, elevenLabsConfigured = false, falKey, falConfigured = false, uploadPostKey, uploadPostConfigured = false, uploadUserId, managed = false, sectionOrd }) {
  // Managed (hosted plan): Gemini (script) + Upload-Post run server-side via the
  // bearer token — no BYOK Gemini key needed. fal.ai + ElevenLabs stay BYOK.
  const geminiHeader = geminiApiKey ? { 'X-Gemini-Key': geminiApiKey } : {};
  const needsGeminiKey = !geminiApiKey && !geminiConfigured && !managed;
  const hasElevenLabs = Boolean(elevenLabsKey) || elevenLabsConfigured;
  const hasFal = Boolean(falKey) || falConfigured;
  const hasUploadPost = Boolean(uploadPostKey) || uploadPostConfigured;
  // Wizard state
  const [step, setStep] = useState(() => {
    const cache = loadCache();
    return cache ? 1 : 0;
  });

  // Step 0: URL input
  const [url, setUrl] = useState(() => loadCache()?.url || '');
  const [videoMode, setVideoMode] = useState('lowcost'); // "lowcost" or "premium"
  const [description, setDescription] = useState('');
  const [style, setStyle] = useState('ugc');
  const [language, setLanguage] = useState('en');
  const [actorGender, setActorGender] = useState('female');
  const [numScripts, setNumScripts] = useState(3);
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState('');
  const [fromCache, setFromCache] = useState(() => !!loadCache());

  // Step 1: Analysis results
  const [analysis, setAnalysis] = useState(() => loadCache()?.analysis || null);
  const [webResearch, setWebResearch] = useState(() => loadCache()?.webResearch || null);
  const [scripts, setScripts] = useState(() => loadCache()?.scripts || []);
  const [selectedScript, setSelectedScript] = useState(0);

  // Step 2: Configure
  const [shareToGallery, setShareToGallery] = useState(false);
  const [voices, setVoices] = useState([]);
  const [selectedVoice, setSelectedVoice] = useState('21m00Tcm4TlvDq8ikWAM');
  const [actorDescription, setActorDescription] = useState('');
  const [editedNarration, setEditedNarration] = useState('');
  const [actorOptions, setActorOptions] = useState([]);
  const [selectedActor, setSelectedActor] = useState(null);
  const [generatingActors, setGeneratingActors] = useState(false);
  const [actorGallery, setActorGallery] = useState([]);
  const [loadingGallery, setLoadingGallery] = useState(false);
  const [uploadedActorPreview, setUploadedActorPreview] = useState(null); // {localPreview, serverUrl}

  // Step 3: Generate
  const [generating, setGenerating] = useState(false);
  const [jobId, setJobId] = useState(null);
  const [genLogs, setGenLogs] = useState([]);
  const [genStatus, setGenStatus] = useState('idle');
  const [genResult, setGenResult] = useState(null);

  // Publish
  const [publishing, setPublishing] = useState(false);
  const [publishResult, setPublishResult] = useState(null);
  const [publishPlatforms, setPublishPlatforms] = useState(defaultPlatformFlags);
  const [isScheduling, setIsScheduling] = useState(false);
  const [scheduleDate, setScheduleDate] = useState('');

  // UI
  const [copied, setCopied] = useState('');
  const [logsExpanded, setLogsExpanded] = useState(true);

  // Pre-fill from cache on mount (once: later cache changes must not
  // overwrite what the user typed).
  useEffect(() => {
    if (fromCache && scripts.length > 0 && !actorDescription) {
      setActorDescription(scripts[0].actor_description || '');
      setEditedNarration(scripts[0].full_narration || '');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Fetch actor gallery on mount
  useEffect(() => {
    setLoadingGallery(true);
    apiFetch('/api/saasshorts/actor-gallery')
      .then(res => res.ok ? res.json() : { images: [] })
      .then(data => setActorGallery(data.images || []))
      .catch(() => {})
      .finally(() => setLoadingGallery(false));
  }, []);

  // Fetch voices on mount
  useEffect(() => {
    if (hasElevenLabs) {
      fetchVoices();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasElevenLabs]);

  // Reset selected voice when actor gender changes
  useEffect(() => {
    const genderDefaults = {
      'en-female': '21m00Tcm4TlvDq8ikWAM',  // Rachel
      'en-male': '29vD33N1CtxCmqQRPOHJ',    // Drew
      'es-female': 'EXAVITQu4vr4xnSDxMaL',  // Bella
      'es-male': 'ErXwobaYiN019PkySvjV',     // Antoni
    };
    // If we have fetched voices, pick the first matching one; otherwise use hardcoded default
    const matchingVoice = voices.find(v => (v.labels?.gender || '').toLowerCase() === actorGender);
    if (matchingVoice) {
      setSelectedVoice(matchingVoice.voice_id);
    } else {
      setSelectedVoice(genderDefaults[`${language}-${actorGender}`] || genderDefaults['en-female']);
    }
    // Re-pick only when the gender/language choice changes, not on every voices refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actorGender, language]);

  // Poll generation status
  useEffect(() => {
    let interval;
    if (jobId && genStatus === 'processing') {
      interval = setInterval(async () => {
        try {
          const res = await apiFetch(`/api/saasshorts/status/${jobId}`);
          if (res.status === 404) {
            // Job lost (server restart) — treat as failed so Retry appears
            setGenStatus('failed');
            setGenerating(false);
            setGenLogs((prev) => [...prev, 'Job lost after server restart. Click Retry to resume from cached assets.']);
            clearInterval(interval);
            return;
          }
          if (!res.ok) return;
          const data = await res.json();
          if (data.logs) setGenLogs(data.logs);
          if (data.status === 'completed') {
            setGenStatus('completed');
            setGenResult(data.result);
            setGenerating(false);
            setStep(4);
            clearInterval(interval);
          } else if (data.status === 'failed') {
            setGenStatus('failed');
            setGenerating(false);
            clearInterval(interval);
          }
        } catch (e) {
          console.error('Poll error:', e);
        }
      }, 2000);
    }
    return () => clearInterval(interval);
  }, [jobId, genStatus]);

  const fetchVoices = async () => {
    try {
      const res = await fetch(getApiUrl('/api/saasshorts/voices'), {
        headers: elevenLabsKey ? { 'X-ElevenLabs-Key': elevenLabsKey } : {},
      });
      if (res.ok) {
        const data = await res.json();
        setVoices(data.voices || []);
      }
    } catch (e) {
      console.error('Voices fetch error:', e);
    }
  };

  const handleAnalyze = async () => {
    if (!url.trim() && !description.trim()) return;
    if (needsGeminiKey) {
      setAnalyzeError('Gemini API key required. Set it in Settings.');
      return;
    }

    setAnalyzing(true);
    setAnalyzeError('');

    try {
      const res = await apiFetch('/api/saasshorts/analyze', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...geminiHeader,
        },
        body: JSON.stringify({
          url: url.trim() || undefined,
          description: description.trim() || undefined,
          num_scripts: numScripts,
          style,
          language,
          actor_gender: actorGender,
        }),
      });

      if (!res.ok) {
        let msg = 'Analysis failed';
        try { const err = await res.json(); msg = err.detail || msg; } catch { msg = await res.text() || msg; }
        throw new Error(msg);
      }

      const data = await res.json();
      setAnalysis(data.analysis);
      setWebResearch(data.web_research || null);
      setScripts(data.scripts);
      setSelectedScript(0);
      setFromCache(false);

      // Cache results
      saveCache(url.trim(), data.analysis, data.web_research, data.scripts);

      // Pre-fill actor description and narration from first script
      if (data.scripts.length > 0) {
        setActorDescription(data.scripts[0].actor_description || '');
        setEditedNarration(data.scripts[0].full_narration || '');
      }

      setStep(1);
    } catch (e) {
      setAnalyzeError(e.message);
    } finally {
      setAnalyzing(false);
    }
  };

  const handleSelectScript = (idx) => {
    setSelectedScript(idx);
    if (scripts[idx]) {
      setActorDescription(scripts[idx].actor_description || '');
      setEditedNarration(scripts[idx].full_narration || '');
    }
  };

  const handleGenerate = async () => {
    if (!hasFal) {
      alert('fal.ai API key required. Set it in Settings.');
      return;
    }
    if (!hasElevenLabs) {
      alert('ElevenLabs API key required. Set it in Settings.');
      return;
    }

    setGenerating(true);
    setGenLogs(['Starting video generation...']);
    setGenStatus('processing');
    setGenResult(null);
    setStep(3);

    try {
      // Update script with edited narration
      const scriptToSend = { ...scripts[selectedScript] };
      scriptToSend._product_name = analysis?.product_name || analysis?.name || '';
      scriptToSend._product_url = url;
      if (editedNarration !== scriptToSend.full_narration) {
        scriptToSend.full_narration = editedNarration;
      }

      const headers = { 'Content-Type': 'application/json' };
      if (falKey) headers['X-Fal-Key'] = falKey;
      if (elevenLabsKey) headers['X-ElevenLabs-Key'] = elevenLabsKey;
      const res = await apiFetch('/api/saasshorts/generate', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          script: scriptToSend,
          voice_id: selectedVoice,
          actor_description: actorDescription || undefined,
          selected_actor_url: selectedActor || undefined,
          video_mode: videoMode,
          share_to_gallery: shareToGallery,
        }),
      });

      if (!res.ok) {
        let msg = 'Generation failed';
        try { const err = await res.json(); msg = err.detail || msg; } catch { msg = await res.text() || msg; }
        throw new Error(msg);
      }

      const data = await res.json();
      setJobId(data.job_id);
    } catch (e) {
      setGenStatus('failed');
      setGenLogs((prev) => [...prev, `Error: ${e.message}`]);
      setGenerating(false);
    }
  };

  const handleRetry = async () => {
    if (!jobId) return;
    setGenerating(true);
    setGenLogs(['Retrying from cached assets...']);
    setGenStatus('processing');
    setGenResult(null);

    try {
      const scriptToSend = { ...scripts[selectedScript] };
      scriptToSend._product_name = analysis?.product_name || analysis?.name || '';
      scriptToSend._product_url = url;
      if (editedNarration !== scriptToSend.full_narration) {
        scriptToSend.full_narration = editedNarration;
      }

      const headers = { 'Content-Type': 'application/json' };
      if (falKey) headers['X-Fal-Key'] = falKey;
      if (elevenLabsKey) headers['X-ElevenLabs-Key'] = elevenLabsKey;
      const res = await apiFetch('/api/saasshorts/generate', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          script: scriptToSend,
          voice_id: selectedVoice,
          actor_description: actorDescription || undefined,
          retry_job_id: jobId,
          video_mode: videoMode,
          share_to_gallery: shareToGallery,
        }),
      });

      if (!res.ok) {
        let msg = 'Retry failed';
        try { const err = await res.json(); msg = err.detail || msg; } catch { msg = await res.text() || msg; }
        throw new Error(msg);
      }

      const data = await res.json();
      setJobId(data.job_id);
    } catch (e) {
      setGenStatus('failed');
      setGenLogs((prev) => [...prev, `Retry error: ${e.message}`]);
      setGenerating(false);
    }
  };

  const handleCopy = (text, label) => {
    navigator.clipboard.writeText(text);
    setCopied(label);
    setTimeout(() => setCopied(''), 2000);
  };

  const handleReset = () => {
    setStep(0);
    setUrl('');
    setAnalyzeError('');
    setAnalysis(null);
    setWebResearch(null);
    setScripts([]);
    setFromCache(false);
    localStorage.removeItem(CACHE_KEY);
    setSelectedScript(0);
    setJobId(null);
    setGenLogs([]);
    setGenStatus('idle');
    setGenResult(null);
    setGenerating(false);
    setActorDescription('');
    setEditedNarration('');
  };

  // ─── Render Steps ─────────────────────────────────────────────────

  return (
    <div className="h-full overflow-y-auto custom-scrollbar">
      <div className="max-w-5xl mx-auto px-6 sm:px-8 py-6 sm:py-8">
        {/* Header */}
        <div className="flex items-end justify-between mb-2 gap-3">
          <div>
            <p className="eyebrow mb-2">{sectionOrd || '05'} · AI Shorts</p>
            <h1 className="font-display text-2xl sm:text-3xl text-ink">AI Shorts</h1>
          </div>
          {step > 0 && (
            <button type="button" onClick={handleReset} className="btn-quiet text-xs">
              <RefreshCw size={16} strokeWidth={1.5} /> Start over
            </button>
          )}
        </div>
        <p className="text-sm text-muted mb-6">
          Generate UGC videos for any product or business
        </p>

        {/* Progress Steps */}
        <div className="mb-8">
          <StepIndicator steps={STEPS} current={step} />
        </div>

        {/* ── Step 0: URL Input ────────────────────────────────── */}
        {step === 0 && (
          <div className="animate-fade space-y-6">
            <div className="card p-5 sm:p-6 space-y-6">
              {/* Video Mode Selector */}
              <div>
                <label className="eyebrow block mb-3">Video mode</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setVideoMode('lowcost')}
                    className={`card card-hover p-4 text-left ${
                      videoMode === 'lowcost' ? 'border-brass bg-raised' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1.5 gap-2">
                      <span className={`text-sm font-medium ${videoMode === 'lowcost' ? 'text-ink' : 'text-ink2'}`}>Low cost</span>
                      <span className="badge-ok">Recommended</span>
                    </div>
                    <p className="readout mb-1.5">~$0.80 / video</p>
                    <p className="text-xs text-muted leading-relaxed">Hailuo 2.3 img2video + VEED Lipsync for movement and lip-sync</p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setVideoMode('premium')}
                    className={`card card-hover p-4 text-left ${
                      videoMode === 'premium' ? 'border-brass bg-raised' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1.5 gap-2">
                      <span className={`text-sm font-medium ${videoMode === 'premium' ? 'text-ink' : 'text-ink2'}`}>Premium</span>
                      <span className="badge-brass">Best quality</span>
                    </div>
                    <p className="readout mb-1.5">~$2.00 / video</p>
                    <p className="text-xs text-muted leading-relaxed">Kling Avatar v2 Standard with integrated movement</p>
                  </button>
                </div>
              </div>

              <div>
                <label className="eyebrow block mb-2">Website URL (optional)</label>
                <div className="flex gap-3">
                  <div className="relative flex-1">
                    <Globe size={16} strokeWidth={1.5} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                    <input
                      type="url"
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                      placeholder="https://your-website.com"
                      className="input-field pl-10"
                      onKeyDown={(e) => e.key === 'Enter' && handleAnalyze()}
                    />
                  </div>
                </div>
                <p className="text-xs text-muted mt-1.5">If provided, we&apos;ll scrape and research your site automatically</p>
              </div>

              <div>
                <label className="eyebrow block mb-2">
                  {url.trim() ? 'Extra context (optional)' : 'Describe your product or business (required if no URL)'}
                </label>
                <textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  rows={2}
                  className="input-field resize-none text-sm"
                  placeholder="e.g. artisan pizzeria in Madrid, productivity coach, sportswear store, meditation app"
                />
              </div>

              <div>
                <label className="eyebrow block mb-3">Language</label>
                <div className="mb-6">
                  <SegmentedControl
                    options={[
                      {
                        value: 'en',
                        label: 'English',
                        icon: (
                          <span className="inline-flex items-center gap-1.5 font-mono text-xs leading-4">
                            <Globe size={16} strokeWidth={1.5} />
                            <span>EN</span>
                          </span>
                        ),
                      },
                      {
                        value: 'es',
                        label: 'Español',
                        icon: (
                          <span className="inline-flex items-center gap-1.5 font-mono text-xs leading-4">
                            <Globe size={16} strokeWidth={1.5} />
                            <span>ES</span>
                          </span>
                        ),
                      },
                    ]}
                    value={language}
                    onChange={setLanguage}
                  />
                </div>

                <label className="eyebrow block mb-3">Actor</label>
                <div className="mb-6">
                  <SegmentedControl
                    options={[
                      { value: 'female', label: 'Woman', icon: <User size={16} strokeWidth={1.5} /> },
                      { value: 'male', label: 'Man', icon: <User size={16} strokeWidth={1.5} /> },
                    ]}
                    value={actorGender}
                    onChange={setActorGender}
                  />
                </div>

                <label className="eyebrow block mb-3">Video style</label>
                <SegmentedControl
                  options={STYLE_OPTIONS.map((s) => ({ value: s.id, label: s.label, hint: s.desc }))}
                  value={style}
                  onChange={setStyle}
                  columns={5}
                />
              </div>

              <div>
                <label className="eyebrow block mb-3">Number of scripts</label>
                <SegmentedControl
                  options={[1, 2, 3, 5].map((n) => ({ value: n, label: String(n) }))}
                  value={numScripts}
                  onChange={setNumScripts}
                  size="sm"
                />
              </div>

              {analyzeError && (
                <div className="flex items-center gap-2 text-sm text-danger bg-danger/10 border border-danger/25 rounded-input p-3">
                  <AlertCircle size={16} strokeWidth={1.5} className="shrink-0" />
                  <span>{analyzeError}</span>
                </div>
              )}

              <button
                type="button"
                onClick={handleAnalyze}
                disabled={analyzing || (!url.trim() && !description.trim())}
                className="btn-primary w-full"
              >
                {analyzing ? (
                  <>
                    <Loader2 size={16} strokeWidth={1.5} className="animate-spin" />
                    {url.trim() ? 'Scraping, researching web, and generating scripts (45-90s)' : 'Generating scripts (20-40s)'}
                  </>
                ) : (
                  <>
                    <Sparkles size={16} strokeWidth={1.5} className="hidden sm:block" />
                    {url.trim() ? 'Research & generate scripts' : 'Generate scripts'}
                  </>
                )}
              </button>
            </div>

            {/* Info cards */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="card p-5">
                <h3 className="eyebrow">Deep research</h3>
                <p className="text-xs text-muted mt-2 leading-relaxed">Analyzes your product via URL scraping and web research, or generates directly from your brief</p>
              </div>
              <div className="card p-5">
                <h3 className="eyebrow">Pain-point scripts</h3>
                <p className="text-xs text-muted mt-2 leading-relaxed">Builds hook-problem-solution scripts targeting your audience&apos;s real pain points</p>
              </div>
              <div className="card p-5">
                <h3 className="eyebrow">AI actor videos</h3>
                <p className="text-xs text-muted mt-2 leading-relaxed">Generates realistic talking-head actors with lip-sync, b-roll, and synced subtitles from ~$0.50/video</p>
              </div>
            </div>
          </div>
        )}

        {/* ── Step 1: Analysis Results ─────────────────────────── */}
        {step === 1 && analysis && (
          <div className="animate-fade space-y-6">
            {/* Analysis Summary */}
            <div className="card p-6">
              <div className="flex items-center justify-between mb-4 gap-3">
                <h2 className="text-lg font-medium text-ink truncate">
                  {analysis.product_name || 'Analysis'}
                </h2>
                <div className="flex items-center gap-2 shrink-0">
                  {fromCache && (
                    <span className="badge-warn">
                      Cached
                      <button
                        type="button"
                        onClick={() => { setStep(0); setFromCache(false); }}
                        className="hover:text-ink transition-colors duration-short ease-out"
                        aria-label="Re-analyze"
                        title="Re-analyze"
                      >
                        <RefreshCw size={12} strokeWidth={1.5} />
                      </button>
                    </span>
                  )}
                  <span className="readout">{analysis.industry}</span>
                </div>
              </div>
              <p className="text-sm text-ink2 mb-5">{analysis.one_liner}</p>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div>
                  <h3 className="eyebrow mb-3">Pain points</h3>
                  <div className="space-y-2">
                    {(analysis.pain_points || []).map((pp, i) => (
                      <div key={i} className="flex items-start gap-2.5 text-sm">
                        <span className="mt-2 flex gap-0.5 shrink-0" title={pp.intensity}>
                          {[0, 1, 2].map((d) => (
                            <span
                              key={d}
                              className={`w-1 h-1 rounded-full ${
                                d < (pp.intensity === 'high' ? 3 : pp.intensity === 'medium' ? 2 : 1)
                                  ? 'bg-brass'
                                  : 'bg-[color:var(--color-rule-2)]'
                              }`}
                            />
                          ))}
                        </span>
                        <div>
                          <span className="text-ink2">{pp.pain}</span>
                          {pp.source && pp.source !== 'website' && (
                            <span className="ml-1.5 readout">{pp.source}</span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
                <div>
                  <h3 className="eyebrow mb-3">Emotional hooks</h3>
                  <div className="divide-y divide-rule border-y border-rule">
                    {(analysis.emotional_hooks || []).map((h, i) => (
                      <div key={i} className="text-sm text-ink2 py-2">
                        {h}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* Web Research Results */}
            {webResearch && (
              <div className="card p-6">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="eyebrow">Web research</h3>
                  {webResearch.grounding_sources && (
                    <span className="readout">
                      {webResearch.grounding_sources.length} sources
                    </span>
                  )}
                </div>

                {/* Real user reviews */}
                {webResearch.real_reviews && webResearch.real_reviews.length > 0 && (
                  <div className="mb-4">
                    <h4 className="eyebrow mb-2">Real user reviews</h4>
                    <div className="space-y-2">
                      {webResearch.real_reviews.slice(0, 5).map((review, i) => (
                        <div key={i} className="text-xs bg-paper rounded-input p-2.5 border border-rule">
                          <p className="text-ink2">&quot;{review.quote}&quot;</p>
                          <div className="flex items-center gap-2 mt-1.5">
                            <span className="text-muted">{review.source}</span>
                            <span className={`readout ${
                              review.sentiment === 'positive' ? 'text-ok' :
                              review.sentiment === 'negative' ? 'text-danger' :
                              ''
                            }`}>{review.sentiment}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Competitors */}
                {webResearch.competitors && webResearch.competitors.length > 0 && (
                  <div className="mb-4">
                    <h4 className="eyebrow mb-2">Competitors</h4>
                    <div className="flex flex-wrap gap-2">
                      {webResearch.competitors.map((c, i) => (
                        <span key={i} className="text-xs bg-paper3 border border-rule px-2.5 py-1 rounded-tag text-ink2" title={c.comparison}>
                          {c.name}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Sources */}
                {webResearch.grounding_sources && webResearch.grounding_sources.length > 0 && (
                  <div>
                    <h4 className="eyebrow mb-2">Sources</h4>
                    <div className="flex flex-wrap gap-x-3 gap-y-1.5">
                      {webResearch.grounding_sources.slice(0, 8).map((src, i) => (
                        <a
                          key={i}
                          href={src.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs text-muted underline underline-offset-2 hover:text-brass transition-colors duration-short ease-out truncate max-w-[200px]"
                          title={src.title}
                        >
                          {src.title || (() => { try { return new URL(src.url).hostname; } catch { return src.url; } })()}
                        </a>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Scripts */}
            <div>
              <div className="flex items-center justify-between mb-4">
                <h2 className="font-display text-xl text-ink">Generated scripts</h2>
                <span className="readout">{scripts.length} {scripts.length === 1 ? 'script' : 'scripts'}</span>
              </div>

              <div className="grid grid-cols-1 gap-4">
                {scripts.map((script, i) => (
                  <div
                    key={i}
                    role="button"
                    tabIndex={0}
                    onClick={() => handleSelectScript(i)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleSelectScript(i);
                      }
                    }}
                    className={`card card-hover p-5 cursor-pointer ${
                      selectedScript === i ? 'border-brass' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between mb-3">
                      <div className="flex items-center gap-3">
                        <span className={`w-7 h-7 rounded-input border flex items-center justify-center font-mono text-micro tabular-nums ${
                          selectedScript === i ? 'border-brass text-brass' : 'border-rule text-muted'
                        }`}>
                          {String(i + 1).padStart(2, '0')}
                        </span>
                        <div>
                          <h3 className="text-sm font-medium text-ink">{script.title}</h3>
                          <span className="readout">{script.duration_seconds}s &middot; {script.style} &middot; {script.target_platform}</span>
                        </div>
                      </div>
                      {selectedScript === i && (
                        <span className="badge-brass">Selected</span>
                      )}
                    </div>

                    {/* Segments preview */}
                    <div className="flex gap-1 mb-1.5">
                      {(script.segments || []).map((seg, j) => (
                        <div
                          key={j}
                          className={`h-1 rounded-full ${
                            seg.type === 'hook' ? 'bg-brass' :
                            seg.type === 'problem' ? 'bg-brass/55' :
                            seg.type === 'solution' ? 'bg-brass/30' :
                            'bg-brass/20'
                          }`}
                          style={{ flex: (seg.end - seg.start) }}
                          title={`${seg.type}: ${seg.start}s-${seg.end}s`}
                        />
                      ))}
                    </div>
                    <p className="readout mb-3">Hook &middot; Problem &middot; Solution</p>

                    <div className="space-y-2">
                      {(script.segments || []).map((seg, j) => (
                        <div key={j} className="flex gap-3 text-xs">
                          <span className="readout shrink-0 w-16 pt-px">
                            {seg.type}
                          </span>
                          <span className="text-ink2 leading-relaxed">{seg.narration}</span>
                        </div>
                      ))}
                    </div>

                    {/* Hook text & hashtags */}
                    <div className="mt-3 pt-3 border-t border-rule flex items-center gap-3 flex-wrap">
                      <span className="readout">Hook</span>
                      <span className="text-xs text-ink2">&quot;{script.hook_text}&quot;</span>
                      {(script.hashtags || []).slice(0, 4).map((tag, j) => (
                        <span key={j} className="readout">{tag}</span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex justify-between">
              <button type="button" onClick={() => setStep(0)} className="btn-ghost text-sm">
                <ChevronLeft size={16} strokeWidth={1.5} /> Back
              </button>
              <button type="button" onClick={() => setStep(2)} className="btn-primary px-6 text-sm">
                Configure video <ChevronRight size={16} strokeWidth={1.5} />
              </button>
            </div>
          </div>
        )}

        {/* ── Step 2: Configure ────────────────────────────────── */}
        {step === 2 && scripts[selectedScript] && (
          <div className="animate-fade space-y-6">
            <div className="card p-6 space-y-5">
              <h2 className="font-display text-xl text-ink">Configure video</h2>
              <p className="text-sm text-muted">
                Script: <strong className="text-ink2 font-medium">{scripts[selectedScript].title}</strong>
              </p>

              {/* Voice Selection */}
              <div>
                <label className="eyebrow block mb-2">
                  Voice ({language === 'es' ? 'Spanish' : 'English'})
                </label>
                {(() => {
                  // Filter voices by language/accent
                  const filtered = voices.length > 0
                    ? voices.filter((v) => {
                        const gender = (v.labels?.gender || '').toLowerCase();
                        // Only show voices that match the selected gender
                        return gender === actorGender;
                      })
                      .sort((a, b) => {
                        const aAccent = (a.labels?.accent || '').toLowerCase();
                        const bAccent = (b.labels?.accent || '').toLowerCase();
                        if (language === 'es') {
                          // Spanish/latin accents first, then everything else
                          const aScore = (aAccent.includes('spanish') || aAccent.includes('latin')) ? 0 : 1;
                          const bScore = (bAccent.includes('spanish') || bAccent.includes('latin')) ? 0 : 1;
                          return aScore - bScore;
                        }
                        // English: american/british first
                        const aScore = (aAccent.includes('american') || aAccent.includes('british')) ? 0 : 1;
                        const bScore = (bAccent.includes('american') || bAccent.includes('british')) ? 0 : 1;
                        return aScore - bScore;
                      })
                    : [];

                  if (filtered.length > 0) {
                    return (
                      <div className="space-y-1.5 max-h-48 overflow-y-auto custom-scrollbar">
                        {filtered.map((v) => (
                          <div
                            key={v.voice_id}
                            role="button"
                            tabIndex={0}
                            onClick={() => setSelectedVoice(v.voice_id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setSelectedVoice(v.voice_id);
                              }
                            }}
                            className={`w-full flex items-center gap-3 p-2.5 rounded-input border text-left cursor-pointer transition-[background-color,border-color] duration-short ease-out ${
                              selectedVoice === v.voice_id
                                ? 'border-brass bg-paper3'
                                : 'border-rule bg-paper hover:bg-paper3'
                            }`}
                          >
                            <div className="flex-1 min-w-0">
                              <div className={`text-sm truncate ${selectedVoice === v.voice_id ? 'text-ink' : 'text-ink2'}`}>{v.name}</div>
                              <div className="readout mt-0.5">
                                {v.labels?.accent || ''} {v.labels?.gender || ''} {v.category ? `· ${v.category}` : ''}
                              </div>
                            </div>
                            {v.preview_url && (
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); new Audio(v.preview_url).play(); }}
                                className="shrink-0 w-7 h-7 rounded-tag bg-paper3 text-muted hover:text-brass flex items-center justify-center transition-colors duration-short ease-out"
                                aria-label={`Preview ${v.name}`}
                                title="Preview voice"
                              >
                                <Volume2 size={16} strokeWidth={1.5} />
                              </button>
                            )}
                            {selectedVoice === v.voice_id && <Check size={16} strokeWidth={1.5} className="text-brass shrink-0" />}
                          </div>
                        ))}
                      </div>
                    );
                  }

                  // Fallback defaults by gender + language
                  const defaults = {
                    'en-female': [
                      { id: '21m00Tcm4TlvDq8ikWAM', name: 'Rachel (calm)' },
                      { id: 'EXAVITQu4vr4xnSDxMaL', name: 'Bella (soft)' },
                    ],
                    'en-male': [
                      { id: '29vD33N1CtxCmqQRPOHJ', name: 'Drew (confident)' },
                      { id: 'TxGEqnHWrfWFTfGW9XjX', name: 'Josh (deep)' },
                      { id: 'yoZ06aMxZJJ28mfd3POQ', name: 'Sam (raspy)' },
                    ],
                    'es-female': [
                      { id: 'EXAVITQu4vr4xnSDxMaL', name: 'Bella (suave)' },
                      { id: '21m00Tcm4TlvDq8ikWAM', name: 'Rachel (calmada)' },
                    ],
                    'es-male': [
                      { id: 'ErXwobaYiN019PkySvjV', name: 'Antoni (cálido)' },
                      { id: '29vD33N1CtxCmqQRPOHJ', name: 'Drew (confiado)' },
                    ],
                  };
                  const key = `${language}-${actorGender}`;
                  const opts = defaults[key] || defaults['en-female'];
                  return (
                    <select value={selectedVoice} onChange={(e) => setSelectedVoice(e.target.value)} className="input-field">
                      {opts.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                    </select>
                  );
                })()}
                <p className="text-xs text-muted mt-1.5">
                  {actorGender === 'female' ? 'Female' : 'Male'} voices &middot; Multilingual model speaks your selected language &middot; Click speaker to preview
                </p>
              </div>

              {/* Actor Selection: Gallery + Generate New */}
              <div>
                <label className="eyebrow block mb-2">
                  AI actor
                </label>

                {/* Existing Gallery from S3 */}
                {actorGallery.length > 0 && (
                  <div className="mb-4">
                    <p className="text-xs text-muted mb-2">Previously generated actors (click to select)</p>
                    <div className="grid grid-cols-4 sm:grid-cols-6 gap-2 max-h-48 overflow-y-auto pr-1">
                      {actorGallery.map((img, i) => (
                        <button
                          type="button"
                          key={img.url}
                          onClick={() => setSelectedActor(img.url)}
                          className={`relative rounded-input overflow-hidden border transition-colors duration-short ease-out aspect-[3/4] ${
                            selectedActor === img.url ? 'border-brass ring-1 ring-inset ring-brass' : 'border-rule hover:border-rule2'
                          }`}
                        >
                          <img src={img.url} alt={`Actor ${i + 1}`} className="w-full h-full object-cover" />
                          {selectedActor === img.url && (
                            <div className="absolute top-1.5 right-1.5 w-5 h-5 bg-brass rounded-tag flex items-center justify-center">
                              <Check size={12} strokeWidth={1.5} className="text-brassink" />
                            </div>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {loadingGallery && (
                  <p className="text-xs text-muted mb-3 flex items-center gap-1.5">
                    <Loader2 size={16} strokeWidth={1.5} className="animate-spin" /> Loading actor gallery
                  </p>
                )}

                {/* Upload Custom Actor */}
                <div className="mb-4">
                  <div className="flex items-center gap-3">
                    <label className="flex-1 flex items-center justify-center gap-2 text-sm text-muted px-4 py-3 rounded-input border border-dashed border-rule2 hover:border-brass hover:text-ink2 transition-[border-color,color] duration-short ease-out cursor-pointer">
                      <Upload size={16} strokeWidth={1.5} />
                      <span>Upload your own photo</span>
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          // Show instant preview
                          const localPreview = URL.createObjectURL(file);
                          setUploadedActorPreview({ localPreview, serverUrl: null });
                          setSelectedActor(null);

                          const formData = new FormData();
                          formData.append('file', file);
                          try {
                            const res = await apiFetch('/api/saasshorts/actor-upload', {
                              method: 'POST',
                              body: formData,
                            });
                            if (res.ok) {
                              const data = await res.json();
                              if (data.url) {
                                setUploadedActorPreview({ localPreview, serverUrl: data.url });
                                setSelectedActor(data.url);
                              }
                            }
                          } catch (err) { console.error('Upload failed:', err); }
                          e.target.value = '';
                        }}
                      />
                    </label>
                    {uploadedActorPreview && (
                      <button
                        type="button"
                        onClick={() => {
                          if (uploadedActorPreview.serverUrl) {
                            setSelectedActor(uploadedActorPreview.serverUrl);
                          }
                        }}
                        className={`relative w-16 h-20 rounded-input overflow-hidden border transition-colors duration-short ease-out flex-shrink-0 ${
                          selectedActor === uploadedActorPreview.serverUrl
                            ? 'border-brass ring-1 ring-inset ring-brass'
                            : 'border-rule hover:border-rule2'
                        }`}
                      >
                        <img src={uploadedActorPreview.localPreview} alt="Uploaded" className="w-full h-full object-cover" />
                        {selectedActor === uploadedActorPreview.serverUrl && (
                          <div className="absolute top-1 right-1 w-4 h-4 bg-brass rounded-tag flex items-center justify-center">
                            <Check size={10} strokeWidth={1.5} className="text-brassink" />
                          </div>
                        )}
                        {!uploadedActorPreview.serverUrl && (
                          <div className="absolute inset-0 bg-black/70 flex items-center justify-center">
                            <Loader2 size={16} strokeWidth={1.5} className="animate-spin text-ink" />
                          </div>
                        )}
                      </button>
                    )}
                  </div>
                </div>

                {/* Generate New Actors */}
                <p className="text-xs text-muted mb-2">{actorGallery.length > 0 ? 'Or generate new actors' : 'Or describe your actor'}</p>
                <textarea
                  value={actorDescription}
                  onChange={(e) => { setActorDescription(e.target.value); setActorOptions([]); }}
                  rows={2}
                  className="input-field resize-none text-sm"
                  placeholder="e.g. A young woman in her late 20s, dark hair, casual outfit"
                />

                <button
                  type="button"
                  onClick={async () => {
                    if (!hasFal || !actorDescription) return;
                    setGeneratingActors(true);
                    setActorOptions([]);
                    setSelectedActor(null);
                    try {
                      const actorHeaders = { 'Content-Type': 'application/json' };
                      if (falKey) actorHeaders['X-Fal-Key'] = falKey;
                      const res = await apiFetch('/api/saasshorts/actor-options', {
                        method: 'POST',
                        headers: actorHeaders,
                        body: JSON.stringify({ actor_description: actorDescription, num_options: 3 }),
                      });
                      if (res.ok) {
                        const data = await res.json();
                        setActorOptions(data.images || []);
                        // Refresh gallery to include newly uploaded actors
                        const galRes = await apiFetch('/api/saasshorts/actor-gallery');
                        if (galRes.ok) {
                          const galData = await galRes.json();
                          setActorGallery(galData.images || []);
                        }
                      }
                    } catch (e) { console.error(e); }
                    finally { setGeneratingActors(false); }
                  }}
                  disabled={generatingActors || !hasFal || !actorDescription}
                  className="btn-ghost mt-2 w-full text-sm"
                >
                  {generatingActors ? (
                    <><Loader2 size={16} strokeWidth={1.5} className="animate-spin" /> Generating 3 actors</>
                  ) : (
                    <><User size={16} strokeWidth={1.5} /> {actorOptions.length > 0 ? 'Regenerate actors' : 'Generate 3 new actors'} <span className="readout">~$0.06</span></>
                  )}
                </button>

                {/* Newly Generated Actor Options */}
                {actorOptions.length > 0 && (
                  <div className="mt-3">
                    <p className="text-xs text-muted mb-2">New actors (select one)</p>
                    <div className="grid grid-cols-3 gap-3">
                      {actorOptions.map((imgUrl, i) => (
                        <button
                          type="button"
                          key={imgUrl}
                          onClick={() => setSelectedActor(imgUrl)}
                          className={`relative rounded-card overflow-hidden border transition-colors duration-short ease-out aspect-[9/16] ${
                            selectedActor === imgUrl ? 'border-brass ring-1 ring-inset ring-brass' : 'border-rule hover:border-rule2'
                          }`}
                        >
                          <img src={imgUrl} alt={`New ${i + 1}`} className="w-full h-full object-cover" />
                          {selectedActor === imgUrl && (
                            <div className="absolute top-2 right-2 w-6 h-6 bg-brass rounded-tag flex items-center justify-center">
                              <Check size={14} strokeWidth={1.5} className="text-brassink" />
                            </div>
                          )}
                          <span className="absolute bottom-1.5 left-1.5 readout bg-black/75 text-ink2 px-2 py-0.5 rounded-tag">
                            New {i + 1}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {!selectedActor && (actorOptions.length > 0 || actorGallery.length > 0) && (
                  <p className="text-xs text-warn mt-2 flex items-center gap-1.5">
                    <AlertCircle size={16} strokeWidth={1.5} /> Select an actor to continue
                  </p>
                )}
              </div>

              {/* Narration Edit */}
              <div>
                <label className="eyebrow block mb-2">
                  Narration script
                </label>
                <textarea
                  value={editedNarration}
                  onChange={(e) => setEditedNarration(e.target.value)}
                  rows={5}
                  className="input-field resize-none font-mono text-xs"
                />
                <p className="readout mt-1.5">{editedNarration.length} chars &middot; ~{Math.round(editedNarration.split(' ').length / 2.5)}s speech</p>
              </div>

              {/* Cost Estimate */}
              <div className="card p-4">
                <div className="flex items-center justify-between mb-3">
                  <span className="eyebrow">Estimated cost</span>
                  <span className="readout text-ink">~${videoMode === 'lowcost' ? '0.65' : '2.50'}</span>
                </div>
                <div className="space-y-1">
                  {(videoMode === 'lowcost'
                    ? [
                        ['Flux image', '$0.05'],
                        ['ElevenLabs voice', '$0.10'],
                        ['Hailuo 2.3 img2video', '$0.19'],
                        ['VEED Lipsync', '$0.20'],
                        ['Flux b-roll', '$0.10'],
                      ]
                    : [
                        ['Flux image', '$0.05'],
                        ['ElevenLabs voice', '$0.10'],
                        ['Kling avatar', '$1.69'],
                        ['Kling b-roll', '$0.70'],
                      ]
                  ).map(([item, cost]) => (
                    <div key={item} className="flex items-center justify-between readout">
                      <span>{item}</span>
                      <span>{cost}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Missing keys warning */}
              {(!hasFal || !hasElevenLabs) && (
                <div className="p-3 bg-warn/10 border border-warn/25 rounded-input flex items-center gap-2 text-sm text-warn">
                  <AlertCircle size={16} strokeWidth={1.5} className="shrink-0" />
                  <span>
                    {!hasFal && 'fal.ai API key missing. '}
                    {!hasElevenLabs && 'ElevenLabs API key missing. '}
                    Set them in Settings
                  </span>
                </div>
              )}

              <label className="flex items-start gap-2 text-sm text-ink cursor-pointer">
                <input
                  type="checkbox"
                  checked={shareToGallery}
                  onChange={(e) => setShareToGallery(e.target.checked)}
                  className="mt-0.5 accent-brass"
                />
                <span>
                  Share this video in the public gallery
                  <span className="block text-xs text-muted">
                    Your video, product name and script will be visible at peakclips.app/gallery
                  </span>
                </span>
              </label>
            </div>

            <div className="flex justify-between">
              <button type="button" onClick={() => setStep(1)} className="btn-ghost text-sm">
                <ChevronLeft size={16} strokeWidth={1.5} /> Back
              </button>
              <button
                type="button"
                onClick={handleGenerate}
                disabled={!hasFal || !hasElevenLabs || !selectedActor || generating}
                className="btn-primary px-6 text-sm"
              >
                {generating ? (
                  <><Loader2 size={16} strokeWidth={1.5} className="animate-spin" /> Generating</>
                ) : !selectedActor ? (
                  <><User size={16} strokeWidth={1.5} /> Select an actor first</>
                ) : (
                  <><Film size={16} strokeWidth={1.5} /> Generate video (~${videoMode === 'lowcost' ? '0.65' : '2.00'})</>
                )}
              </button>
            </div>
          </div>
        )}

        {/* ── Step 3: Generation Progress ──────────────────────── */}
        {step === 3 && (
          <div className="animate-fade space-y-6">
            <div className="card p-6">
              <div className="flex items-center justify-between mb-5">
                <h2 className="font-display text-xl text-ink">Video generation</h2>
                <span className={
                  genStatus === 'processing' ? 'badge-brass' :
                  genStatus === 'completed' ? 'badge-ok' :
                  'badge-danger'
                }>
                  {genStatus === 'processing' ? 'Processing' :
                   genStatus === 'completed' ? 'Completed' :
                   genStatus === 'failed' ? 'Failed' : 'Idle'}
                </span>
              </div>

              {/* Progress steps */}
              <div className="border-y border-rule divide-y divide-rule mb-4">
                {[
                  'Generating actor image + voiceover',
                  'Creating talking head video (2-5 min)',
                  'Generating b-roll clips',
                  'Compositing final video',
                ].map((label, i) => {
                  const logStr = genLogs.join(' ').toLowerCase();
                  const stepDone =
                    i === 0 ? logStr.includes('[2/6]') || logStr.includes('[3/6]') :
                    i === 1 ? logStr.includes('[3/6]') && (logStr.includes('[4/6]') || logStr.includes('talking head ready')) :
                    i === 2 ? logStr.includes('[5/6]') || logStr.includes('[6/6]') :
                    genStatus === 'completed';
                  const stepActive =
                    i === 0 ? logStr.includes('[1/6]') && !stepDone :
                    i === 1 ? (logStr.includes('[3/6]') && !logStr.includes('[4/6]')) :
                    i === 2 ? (logStr.includes('[4/6]') && !logStr.includes('[5/6]') && !logStr.includes('[6/6]')) :
                    logStr.includes('[6/6]') && genStatus !== 'completed';

                  return (
                    <div key={i} className="flex items-center gap-3 py-2.5 text-sm">
                      <span className="font-mono text-micro text-muted w-5 shrink-0 tabular-nums">{String(i + 1).padStart(2, '0')}</span>
                      {stepDone ? (
                        <Check size={16} strokeWidth={1.5} className="text-ok shrink-0" />
                      ) : stepActive ? (
                        <Loader2 size={16} strokeWidth={1.5} className="text-brass animate-spin shrink-0" />
                      ) : (
                        <span className="w-4 h-4 rounded-full border border-rule shrink-0" />
                      )}
                      <span className={stepDone ? 'text-ink2' : stepActive ? 'text-ink' : 'text-muted'}>
                        {label}
                      </span>
                    </div>
                  );
                })}
              </div>

              {/* Logs Terminal */}
              <div className="bg-paper rounded-card border border-rule overflow-hidden">
                <div className="px-4 py-2 border-b border-rule flex items-center justify-between">
                  <span className="readout flex items-center gap-2">
                    <Terminal size={16} strokeWidth={1.5} /> Generation logs
                  </span>
                  <button
                    type="button"
                    onClick={() => setLogsExpanded(!logsExpanded)}
                    className="text-muted hover:text-ink transition-colors duration-short ease-out"
                    aria-label={logsExpanded ? 'Collapse logs' : 'Expand logs'}
                  >
                    <ChevronDown size={16} strokeWidth={1.5} className={logsExpanded ? '' : 'rotate-180'} />
                  </button>
                </div>
                {logsExpanded && (
                  <div className="p-4 max-h-64 overflow-y-auto font-mono text-xs space-y-1 custom-scrollbar">
                    {genLogs.map((log, i) => (
                      <div key={i} className={`${log.toLowerCase().includes('error') ? 'text-danger' : log.includes('✅') ? 'text-ok' : 'text-muted'}`}>
                        {log}
                      </div>
                    ))}
                    {genStatus === 'processing' && (
                      <div className="text-brass">_</div>
                    )}
                  </div>
                )}
              </div>

              {/* Retry button when failed */}
              {genStatus === 'failed' && (
                <div className="mt-4 p-4 bg-danger/10 border border-danger/25 rounded-card space-y-3">
                  <div className="flex items-center gap-2">
                    <AlertCircle size={16} strokeWidth={1.5} className="text-danger shrink-0" />
                    <span className="text-sm text-danger">Generation failed. You can retry or go back to change settings.</span>
                  </div>
                  <div className="flex gap-3">
                    <button
                      type="button"
                      onClick={() => { setStep(2); setGenStatus('idle'); setGenerating(false); }}
                      className="btn-quiet text-sm"
                    >
                      <ChevronLeft size={16} strokeWidth={1.5} /> Change voice or settings
                    </button>
                    <button
                      type="button"
                      onClick={handleRetry}
                      disabled={generating}
                      className="btn-ghost text-sm"
                    >
                      <RefreshCw size={16} strokeWidth={1.5} /> Retry
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── Step 4: Results ──────────────────────────────────── */}
        {step === 4 && genResult && (
          <div className="animate-fade space-y-6">
            <div className="card p-6">
              <h2 className="font-display text-xl text-ink mb-4">
                Your short is ready
              </h2>

              <div className="mb-4">
                <StarBanner message="Happy with your short?" />
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Video Player */}
                <div className="card aspect-[9/16] max-h-[500px] bg-black overflow-hidden relative">
                  <video
                    src={getApiUrl(genResult.video_url)}
                    controls
                    className="w-full h-full object-contain"
                    autoPlay
                  />
                </div>

                {/* Details */}
                <div className="space-y-4">
                  <div>
                    <h3 className="text-sm font-medium text-ink mb-1">{genResult.script?.title}</h3>
                    <p className="readout">{genResult.duration?.toFixed(1)}s &middot; 9:16 vertical</p>
                  </div>

                  {/* Cost breakdown */}
                  {genResult.cost_estimate && (
                    <div className="card p-4">
                      <div className="eyebrow mb-2">Cost breakdown</div>
                      <div className="space-y-1">
                        {Object.entries(genResult.cost_estimate).filter(([k]) => k !== 'total').map(([k, v]) => (
                          <div key={k} className="flex justify-between readout">
                            <span>{k.replace(/_/g, ' ')}</span>
                            <span>${v}</span>
                          </div>
                        ))}
                        <div className="flex justify-between readout text-ink border-t border-rule pt-1.5 mt-1.5">
                          <span>Total</span>
                          <span>${genResult.cost_estimate.total}</span>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Caption */}
                  {genResult.script?.caption && (
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="eyebrow">Caption</span>
                        <button
                          type="button"
                          onClick={() => handleCopy(genResult.script.caption, 'caption')}
                          className="text-xs text-muted hover:text-brass flex items-center gap-1 transition-colors duration-short ease-out"
                        >
                          {copied === 'caption' ? <Check size={14} strokeWidth={1.5} className="text-ok" /> : <Copy size={14} strokeWidth={1.5} />}
                          {copied === 'caption' ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                      <p className="text-xs text-ink2 bg-paper border border-rule rounded-input p-2.5">{genResult.script.caption}</p>
                    </div>
                  )}

                  {/* Hashtags */}
                  {genResult.script?.hashtags && (
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="eyebrow">Hashtags</span>
                        <button
                          type="button"
                          onClick={() => handleCopy(genResult.script.hashtags.join(' '), 'hashtags')}
                          className="text-xs text-muted hover:text-brass flex items-center gap-1 transition-colors duration-short ease-out"
                        >
                          {copied === 'hashtags' ? <Check size={14} strokeWidth={1.5} className="text-ok" /> : <Copy size={14} strokeWidth={1.5} />}
                          {copied === 'hashtags' ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {genResult.script.hashtags.map((tag, i) => (
                          <span key={i} className="readout bg-paper3 border border-rule px-2 py-0.5 rounded-tag">{tag}</span>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Actions */}
                  <div className="flex gap-3 pt-2">
                    <a
                      href={getApiUrl(genResult.video_url)}
                      download
                      className="btn-primary text-sm"
                    >
                      <Download size={16} strokeWidth={1.5} /> Download
                    </a>
                    <button
                      type="button"
                      onClick={handleReset}
                      className="btn-ghost text-sm"
                    >
                      <RefreshCw size={16} strokeWidth={1.5} /> New video
                    </button>
                  </div>

                  {/* Publish to Social Media */}
                  <div className="card p-4 space-y-3 mt-2">
                    <h3 className="eyebrow">Publish to social media</h3>

                    {!hasUploadPost ? (
                      <p className="text-xs text-muted">Set your Upload-Post API key in Settings to enable publishing</p>
                    ) : (
                      <>
                        {/* Platform toggles */}
                        <SegmentedControl
                          multi
                          size="sm"
                          options={SOCIAL_PLATFORMS.map(({ value, label }) => ({ value, label }))}
                          value={Object.keys(publishPlatforms).filter((k) => publishPlatforms[k])}
                          onChange={(arr) => setPublishPlatforms(flagsFromList(arr))}
                        />

                        {/* Same notice as ResultCard: TikTok lands as a draft,
                            and finding nothing live reads as a failed post. */}
                        {publishPlatforms.tiktok && (
                          <p className="mt-2 text-xs text-muted leading-relaxed">
                            TikTok arrives as a <b className="text-ink2 font-medium">draft</b> and you&apos;ll get a
                            notification in the app — finishing it there lets you add trending sounds
                            and hashtags, which reaches more people than posting from an API.
                          </p>
                        )}

                        {/* Schedule toggle */}
                        <div className="flex items-center gap-3">
                          <label className="flex items-center gap-2 text-xs text-muted cursor-pointer">
                            <input
                              type="checkbox"
                              checked={isScheduling}
                              onChange={(e) => setIsScheduling(e.target.checked)}
                              className="w-3.5 h-3.5 rounded accent-brass"
                            />
                            <Calendar size={16} strokeWidth={1.5} /> Schedule
                          </label>
                          {isScheduling && (
                            <input
                              type="datetime-local"
                              value={scheduleDate}
                              onChange={(e) => setScheduleDate(e.target.value)}
                              className="input-field text-xs py-1 px-2 w-auto"
                            />
                          )}
                        </div>

                        {/* Publish button */}
                        <button
                          type="button"
                          onClick={async () => {
                            const selected = Object.keys(publishPlatforms).filter(k => publishPlatforms[k]);
                            if (selected.length === 0) { setPublishResult({ ok: false, msg: 'Select at least one platform' }); return; }
                            if (isScheduling && !scheduleDate) { setPublishResult({ ok: false, msg: 'Select a date' }); return; }

                            setPublishing(true);
                            setPublishResult(null);
                            try {
                              const payload = {
                                job_id: jobId,
                                api_key: uploadPostKey,
                                user_id: uploadUserId,
                                platforms: selected,
                                title: genResult.script?.title,
                                description: genResult.script?.caption || genResult.script?.full_narration,
                              };
                              if (isScheduling && scheduleDate) {
                                payload.scheduled_date = new Date(scheduleDate).toISOString();
                                payload.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
                              }
                              const res = await apiFetch('/api/saasshorts/post', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify(payload),
                              });
                              if (!res.ok) {
                                const err = await res.json().catch(() => ({ detail: 'Failed' }));
                                throw new Error(err.detail || 'Failed');
                              }
                              setPublishResult({ ok: true, msg: isScheduling ? 'Scheduled' : 'Published' });
                            } catch (e) {
                              if (e instanceof QuotaError) { openQuotaWall(e, 'saasshorts_post'); return; }
                              setPublishResult({ ok: false, msg: e.message });
                            } finally {
                              setPublishing(false);
                            }
                          }}
                          disabled={publishing}
                          className="btn-primary w-full text-sm"
                        >
                          {publishing ? (
                            <><Loader2 size={16} strokeWidth={1.5} className="animate-spin" /> {isScheduling ? 'Scheduling' : 'Publishing'}</>
                          ) : (
                            <><Share2 size={16} strokeWidth={1.5} /> {isScheduling ? 'Schedule post' : 'Publish now'}</>
                          )}
                        </button>

                        {publishResult && (
                          <p className={`text-xs ${publishResult.ok ? 'text-ok' : 'text-danger'}`}>
                            {publishResult.msg}
                          </p>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
