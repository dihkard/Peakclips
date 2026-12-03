import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  RefreshCw,
  Sliders,
  Trash2,
  Wifi,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../lib/api';

const PRESETS = [
  { id: 'auto', label: 'Auto fallback', desc: 'Routes across configured providers' },
  { id: 'free', label: 'Free tier first', desc: 'Prioritizes OpenRouter free and Groq' },
  { id: 'fast', label: 'Low latency', desc: 'Prioritizes Groq and Gemini Flash' },
  { id: 'pro', label: 'Pro quality', desc: 'Prioritizes Gemini, Claude, and OpenAI' },
  { id: 'local', label: 'Local only', desc: 'Routes strictly to Ollama or LM Studio' },
];

const PROVIDER_LINKS = {
  openrouter: { url: 'https://openrouter.ai/keys', hint: 'Includes free models and auto free router' },
  groq: { url: 'https://console.groq.com/keys', hint: 'Fast free and paid Llama and Qwen inference' },
  gemini: { url: 'https://aistudio.google.com/app/apikey', hint: 'Multimodal video, vision, and fast JSON selection' },
  openai: { url: 'https://platform.openai.com/api-keys', hint: 'GPT-5 and GPT-4.1 mini with vision' },
  claude: { url: 'https://console.anthropic.com/', hint: 'Claude Haiku and Sonnet structured tool calling' },
  local: { url: '', hint: 'Ollama (http://localhost:11434/v1) or LM Studio' },
};

export default function AIHubSettings({ savedGeminiKey, onGeminiKeyChange, onRouterUpdated }) {
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState('');

  const [preset, setPreset] = useState('auto');
  const [primaryProvider, setPrimaryProvider] = useState('');
  const [localBaseUrl, setLocalBaseUrl] = useState('');
  const [localModel, setLocalModel] = useState('');
  const [keyDrafts, setKeyDrafts] = useState({});
  const [modelDrafts, setModelDrafts] = useState({});

  const [openrouterFreeModels, setOpenrouterFreeModels] = useState([]);
  const [loadingFreeModels, setLoadingFreeModels] = useState(false);
  const [testResults, setTestResults] = useState({});
  const [testingId, setTestingId] = useState(null);
  const [savingProviderId, setSavingProviderId] = useState(null);
  const [visibleKeys, setVisibleKeys] = useState({});

  const onRouterUpdatedRef = useRef(onRouterUpdated);
  onRouterUpdatedRef.current = onRouterUpdated;

  const loadConfig = useCallback(async () => {
    try {
      const res = await apiFetch('/api/ai/config');
      if (!res.ok) return;
      const data = await res.json();
      setStatus(data);
      setPreset(data.preset || 'auto');
      setPrimaryProvider(data.provider || '');
      setLocalBaseUrl(data.localBaseUrl || '');
      const mods = {};
      for (const p of data.providers || []) {
        mods[p.id] = p.activeModel || '';
        mods[`${p.id}:vision`] = p.activeVisionModel || '';
      }
      setModelDrafts(mods);
      setLocalModel(mods.local || '');
      if (onRouterUpdatedRef.current) onRouterUpdatedRef.current(data);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  const handleSave = async (onlyProviderId = null) => {
    setSaving(true);
    if (onlyProviderId) setSavingProviderId(onlyProviderId);
    setSaveMsg('');
    try {
      const apiKeysPayload = {};
      if (onlyProviderId) {
        const draft = String(keyDrafts[onlyProviderId] || '').trim();
        if (draft) apiKeysPayload[onlyProviderId] = draft;
      } else {
        for (const [pid, rawVal] of Object.entries(keyDrafts)) {
          const val = String(rawVal || '').trim();
          if (val) apiKeysPayload[pid] = val;
        }
        if (savedGeminiKey && !apiKeysPayload.gemini) {
          const gemRow = (status?.providers || []).find((p) => p.id === 'gemini');
          if (!gemRow?.configured) {
            apiKeysPayload.gemini = savedGeminiKey;
          }
        }
      }

      if (apiKeysPayload.gemini && onGeminiKeyChange) {
        localStorage.setItem('gemini_key', apiKeysPayload.gemini);
        onGeminiKeyChange(apiKeysPayload.gemini);
      }

      const payload = {
        preset,
        provider: primaryProvider,
        models: { ...modelDrafts, local: localModel },
        local_base_url: localBaseUrl,
        local_model: localModel,
        api_keys: apiKeysPayload,
      };
      const res = await apiFetch('/api/ai/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(await res.text());
      const updated = await res.json();
      setStatus(updated);
      if (onlyProviderId) {
        setKeyDrafts((prev) => {
          const next = { ...prev };
          delete next[onlyProviderId];
          return next;
        });
      } else {
        setKeyDrafts({});
      }
      if (onRouterUpdatedRef.current) onRouterUpdatedRef.current(updated);
      const savedNames = Object.keys(apiKeysPayload);
      setSaveMsg(
        savedNames.length > 0
          ? `Saved to backend database (${savedNames.join(', ')})`
          : 'AI hub configuration saved'
      );
    } catch (err) {
      setSaveMsg(`Failed to save: ${err.message}`);
    } finally {
      setSaving(false);
      setSavingProviderId(null);
    }
  };

  const handleClearKey = async (providerId) => {
    setSavingProviderId(providerId);
    setSaveMsg('');
    try {
      const res = await apiFetch('/api/ai/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clear_api_keys: [providerId] }),
      });
      if (!res.ok) throw new Error(await res.text());
      const updated = await res.json();
      setStatus(updated);
      setKeyDrafts((prev) => {
        const next = { ...prev };
        delete next[providerId];
        return next;
      });
      if (providerId === 'gemini') {
        try { localStorage.removeItem('gemini_key'); } catch (_) { /* ignore */ }
        if (onGeminiKeyChange) onGeminiKeyChange('');
      }
      if (onRouterUpdatedRef.current) onRouterUpdatedRef.current(updated);
      setSaveMsg(`Removed stored key for ${providerId}`);
    } catch (err) {
      setSaveMsg(`Failed to clear key: ${err.message}`);
    } finally {
      setSavingProviderId(null);
    }
  };

  const handleTest = async (providerId) => {
    setTestingId(providerId);
    try {
      const draftKey = keyDrafts[providerId] || (providerId === 'gemini' ? savedGeminiKey : '');
      const res = await apiFetch('/api/ai/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: providerId,
          api_key: draftKey || '',
          model: modelDrafts[providerId] || '',
          base_url: providerId === 'local' ? localBaseUrl : '',
        }),
      });
      const result = await res.json();
      setTestResults((prev) => ({ ...prev, [providerId]: result }));
    } catch (err) {
      setTestResults((prev) => ({ ...prev, [providerId]: { ok: false, error: err.message } }));
    } finally {
      setTestingId(null);
    }
  };

  const handleRefreshOpenRouterFree = async () => {
    setLoadingFreeModels(true);
    try {
      const res = await apiFetch('/api/ai/openrouter-free-models?refresh=true');
      if (res.ok) {
        const data = await res.json();
        setOpenrouterFreeModels(data.models || []);
      }
    } finally {
      setLoadingFreeModels(false);
    }
  };

  if (loading && !status) {
    return (
      <div className="w-full rounded-[12px] bg-[#111113] border border-white/[0.08] p-6 flex items-center gap-3 text-sm text-[#9898a1]">
        <Loader2 size={16} strokeWidth={1.5} className="animate-spin text-[#ededed]" />
        Loading AI hub configuration
      </div>
    );
  }

  const providers = status?.providers || [];
  const activeChain = status?.activeChain || [];

  return (
    <div className="w-full space-y-6">
      <div className="rounded-[12px] bg-[#111113] border border-white/[0.08] p-5 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-[8px] bg-[#18181b] border border-white/[0.08] flex items-center justify-center shrink-0">
              <Sliders size={16} strokeWidth={1.5} className="text-[#a1a1aa]" />
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-medium text-[#ededed]">Multi-provider AI router</h2>
              <p className="text-xs text-[#a1a1aa]">
                Configure OpenRouter, Groq, Google Gemini, OpenAI, Anthropic Claude, or a local Ollama and LM Studio server with automatic failover
              </p>
            </div>
          </div>

          <span className="inline-flex items-center gap-2 px-3 py-1 rounded-[6px] bg-[#18181b] border border-white/[0.08] text-xs font-mono tabular-nums text-[#ededed]">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                activeChain.length > 0 ? 'bg-[#4cc38a]' : 'bg-[#c98a3b]'
              }`}
            />
            {activeChain.length > 0
              ? `Chain: ${activeChain.join(' -> ')}`
              : 'No provider active'}
          </span>
        </div>

        {/* Routing Preset Selector */}
        <div className="space-y-2">
          <p className="text-xs font-medium text-[#a1a1aa]">Routing strategy</p>
          <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-2">
            {PRESETS.map((item) => {
              const selected = preset === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setPreset(item.id)}
                  className={`h-full flex flex-col justify-start text-left p-3 rounded-[8px] border transition-[background-color,border-color,color] duration-150 ${
                    selected
                      ? 'bg-[#18181b] border-white/[0.24] text-[#ededed] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                      : 'bg-[#09090b] border-white/[0.08] text-[#a1a1aa] hover:border-white/[0.16] hover:text-[#ededed]'
                  }`}
                >
                  <div className="text-xs font-medium text-[#ededed]">{item.label}</div>
                  <div className="text-xs text-[#9898a1] leading-snug mt-1">{item.desc}</div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Primary Provider Override */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
          <div>
            <label className="block text-xs text-[#a1a1aa] mb-2">
              Preferred primary provider
            </label>
            <select
              value={primaryProvider}
              onChange={(e) => setPrimaryProvider(e.target.value)}
              className="input-field h-10 rounded-[8px] text-sm"
            >
              <option value="">Automatic (follow preset priority)</option>
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} {p.configured ? '(configured)' : '(not configured)'}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleSave(null)}
              disabled={saving}
              className="inline-flex items-center justify-center gap-2 h-10 px-4 rounded-[8px] bg-[#f4f4f5] text-[#09090b] hover:bg-white text-sm font-medium transition-[background-color,color] duration-150 disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {saving ? (
                <Loader2 size={16} strokeWidth={1.5} className="animate-spin" />
              ) : (
                <CheckCircle2 size={16} strokeWidth={1.5} />
              )}
              Save AI hub settings
            </button>
            <button
              type="button"
              onClick={handleRefreshOpenRouterFree}
              disabled={loadingFreeModels}
              className="inline-flex items-center justify-center gap-2 h-10 px-3 rounded-[8px] bg-[#18181b] border border-white/[0.08] text-xs font-medium text-[#ededed] hover:border-white/[0.16] transition-[background-color,border-color,color] duration-150 disabled:opacity-45"
              title="Query live free models catalog from OpenRouter"
            >
              {loadingFreeModels ? (
                <Loader2 size={16} strokeWidth={1.5} className="animate-spin" />
              ) : (
                <RefreshCw size={16} strokeWidth={1.5} className="text-[#a1a1aa]" />
              )}
              Fetch free models
            </button>
          </div>
        </div>

        {saveMsg && (
          <div className="text-xs px-3 py-2 rounded-[8px] bg-[#18181b] border border-white/[0.08] text-[#a1a1aa]">
            {saveMsg}
          </div>
        )}
      </div>

      {/* Individual Provider Cards */}
      <div className="grid grid-cols-1 gap-4">
        {providers.map((p) => {
          const meta = PROVIDER_LINKS[p.id] || {};
          const testRes = testResults[p.id];
          const isOpenRouter = p.id === 'openrouter';
          const modelSuggestions =
            isOpenRouter && openrouterFreeModels.length > 0
              ? openrouterFreeModels.map((m) => m.id)
              : p.freeModels;

          return (
            <div
              key={p.id}
              className="rounded-[12px] bg-[#111113] border border-white/[0.08] p-4 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-[8px] bg-[#18181b] border border-white/[0.08] flex items-center justify-center shrink-0">
                    {p.id === 'local' ? (
                      <Cpu size={16} strokeWidth={1.5} className="text-[#a1a1aa]" />
                    ) : (
                      <KeyRound size={16} strokeWidth={1.5} className="text-[#a1a1aa]" />
                    )}
                  </div>
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="text-sm font-medium text-[#ededed]">{p.name}</span>
                      {p.configured ? (
                        <span className="inline-flex items-center gap-2 text-xs font-mono tabular-nums text-[#ededed]">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#4cc38a]" />
                          Active
                          {p.maskedKey ? ` · ${p.maskedKey}` : ''}
                          {p.supportsFree ? ' · Free tier' : ''}
                        </span>
                      ) : p.supportsFree ? (
                        <span className="inline-flex items-center gap-2 text-xs font-mono text-[#a1a1aa]">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#9898a1]" />
                          Free tier
                        </span>
                      ) : null}
                    </div>
                    <p className="text-xs text-[#9898a1]">{meta.hint}</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {meta.url && (
                    <a
                      href={meta.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs text-[#a1a1aa] hover:text-[#ededed] inline-flex items-center gap-1 transition-colors duration-150 mr-1"
                    >
                      Get key
                      <ExternalLink size={16} strokeWidth={1.5} />
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => handleSave(p.id)}
                    disabled={savingProviderId === p.id || (p.id !== 'local' && !String(keyDrafts[p.id] || '').trim() && modelDrafts[p.id] === p.activeModel && modelDrafts[`${p.id}:vision`] === p.activeVisionModel)}
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[8px] bg-[#ededed] text-[#09090b] text-xs font-medium hover:bg-white transition-colors duration-150 disabled:opacity-40"
                  >
                    {savingProviderId === p.id ? (
                      <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
                    ) : (
                      <CheckCircle2 size={14} strokeWidth={1.5} />
                    )}
                    Save
                  </button>
                  {p.id !== 'local' && p.configured && (
                    <button
                      type="button"
                      onClick={() => handleClearKey(p.id)}
                      disabled={savingProviderId === p.id}
                      title={`Remove saved ${p.name} key`}
                      className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[8px] bg-[#18181b] border border-white/[0.08] text-xs text-[#a1a1aa] hover:text-[#e5484d] hover:border-white/[0.16] transition-colors duration-150 disabled:opacity-45"
                    >
                      <Trash2 size={14} strokeWidth={1.5} />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleTest(p.id)}
                    disabled={testingId === p.id}
                    className="inline-flex items-center gap-2 h-8 px-3 rounded-[8px] bg-[#18181b] border border-white/[0.08] text-xs font-medium text-[#ededed] hover:border-white/[0.16] transition-[background-color,border-color,color] duration-150 disabled:opacity-45"
                  >
                    {testingId === p.id ? (
                      <Loader2 size={16} strokeWidth={1.5} className="animate-spin" />
                    ) : (
                      <Wifi size={16} strokeWidth={1.5} className="text-[#a1a1aa]" />
                    )}
                    Test
                  </button>
                </div>
              </div>

              {p.id === 'local' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-[#a1a1aa] mb-2">
                      OpenAI-compatible base URL
                    </label>
                    <input
                      type="text"
                      value={localBaseUrl}
                      onChange={(e) => setLocalBaseUrl(e.target.value)}
                      placeholder="http://localhost:11434/v1"
                      className="input-field h-10 rounded-[8px] text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#a1a1aa] mb-2">Local model name</label>
                    <input
                      type="text"
                      value={localModel}
                      onChange={(e) => setLocalModel(e.target.value)}
                      placeholder="qwen2.5:14b or llama3.2"
                      className="input-field h-10 rounded-[8px] text-xs font-mono"
                    />
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs text-[#a1a1aa] mb-2">API key</label>
                    <div className="relative">
                      <input
                        type={visibleKeys[p.id] ? 'text' : 'password'}
                        value={keyDrafts[p.id] ?? ''}
                        onChange={(e) =>
                          setKeyDrafts((prev) => ({ ...prev, [p.id]: e.target.value }))
                        }
                        placeholder={
                          p.maskedKey
                            ? `Saved (${p.maskedKey}) — paste to replace`
                            : `Paste ${p.name} key`
                        }
                        className="input-field h-10 rounded-[8px] pr-10 text-xs font-mono"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setVisibleKeys((prev) => ({ ...prev, [p.id]: !prev[p.id] }))
                        }
                        aria-label={visibleKeys[p.id] ? 'Hide key' : 'Show key'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#9898a1] hover:text-[#ededed]"
                      >
                        {visibleKeys[p.id] ? <EyeOff size={14} strokeWidth={1.5} /> : <Eye size={14} strokeWidth={1.5} />}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs text-[#a1a1aa] mb-2">
                      Text / selection model
                    </label>
                    <input
                      list={`models-${p.id}`}
                      type="text"
                      value={modelDrafts[p.id] ?? ''}
                      onChange={(e) =>
                        setModelDrafts((prev) => ({ ...prev, [p.id]: e.target.value }))
                      }
                      placeholder={p.defaultModel}
                      className="input-field h-10 rounded-[8px] text-xs font-mono"
                    />
                    <datalist id={`models-${p.id}`}>
                      {(modelSuggestions || []).slice(0, 25).map((mid) => (
                        <option key={mid} value={mid} />
                      ))}
                    </datalist>
                  </div>
                  <div>
                    <label className="block text-xs text-[#a1a1aa] mb-2">
                      Vision / frame model
                    </label>
                    <input
                      type="text"
                      value={modelDrafts[`${p.id}:vision`] ?? ''}
                      onChange={(e) =>
                        setModelDrafts((prev) => ({
                          ...prev,
                          [`${p.id}:vision`]: e.target.value,
                        }))
                      }
                      placeholder={p.activeVisionModel || p.defaultModel}
                      className="input-field h-10 rounded-[8px] text-xs font-mono"
                    />
                  </div>
                </div>
              )}

              {testRes && (
                <div
                  className={`text-xs px-3 py-2 rounded-[8px] flex items-center gap-2 border border-white/[0.08] bg-[#18181b] font-mono tabular-nums ${
                    testRes.ok ? 'text-[#4cc38a]' : 'text-[#e5484d]'
                  }`}
                >
                  {testRes.ok ? (
                    <CheckCircle2 size={16} strokeWidth={1.5} className="shrink-0" />
                  ) : (
                    <XCircle size={16} strokeWidth={1.5} className="shrink-0" />
                  )}
                  {testRes.ok
                    ? `Connected (${testRes.model} · ${testRes.elapsed_ms}ms)`
                    : `Error: ${testRes.error}`}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
