import React, { useEffect, useState } from 'react';
import {
  Check,
  Loader2,
  Plus,
  Save,
  Trash2,
  UserCheck,
  Users,
} from 'lucide-react';
import { apiFetch } from '../lib/api';

const EMPTY_FORM = {
  name: '',
  channel_handle: '',
  platform: 'twitch',
  niche: 'gaming',
  language: 'auto',
  tone_style: 'fast-paced, punchy highlights',
  focus_rules: '',
  keywords: '',
  negative_rules: '',
  default_min_duration: 18,
  default_max_duration: 55,
  chat_lag_seconds: 4.0,
};

const STARTER_ARCHETYPES = [
  {
    id: 'twitch-variety',
    label: 'Twitch Variety Streamer',
    values: {
      name: 'Twitch Variety Streamer',
      channel_handle: '',
      platform: 'twitch',
      niche: 'variety gaming & live commentary',
      language: 'auto',
      tone_style: 'energetic reactions, comedic timing, chat callbacks',
      focus_rules:
        'Prioritize unscripted laughs, close clutches, sudden fails, and moments where live chat velocity surges.',
      keywords: 'clutch, no way, clip it, wait what, chat',
      negative_rules: 'Lobby queues, BRB screens, sponsor reads',
      default_min_duration: 18,
      default_max_duration: 50,
      chat_lag_seconds: 4.5,
    },
  },
  {
    id: 'deep-podcast',
    label: 'Deep Podcast',
    values: {
      name: 'Deep Podcast',
      channel_handle: '',
      platform: 'podcast',
      niche: 'long-form interviews & discussions',
      language: 'auto',
      tone_style: 'thoughtful, complete setup and argument payoff',
      focus_rules:
        'Preserve the host question setup together with the full insight, personal story, or debate turning point.',
      keywords: 'honestly, the real reason, counterintuitive, here is why',
      negative_rules: 'Housekeeping intros, ad reads, off-mic crosstalk',
      default_min_duration: 30,
      default_max_duration: 75,
      chat_lag_seconds: 2.0,
    },
  },
  {
    id: 'founder-demo',
    label: 'Founder Product Demo',
    values: {
      name: 'Founder Product Demo',
      channel_handle: '',
      platform: 'youtube',
      niche: 'product launches & technical walkthroughs',
      language: 'en',
      tone_style: 'concise, concrete workflow proof',
      focus_rules:
        'Capture live feature reveals, latency comparisons, before-and-after demos, and clear customer pain-point explanations.',
      keywords: 'watch what happens, latency, workflow, shipped, zero config',
      negative_rules: 'Screen-share setup, slide transitions, filler greetings',
      default_min_duration: 20,
      default_max_duration: 55,
      chat_lag_seconds: 1.5,
    },
  },
];

export default function ContextProfilesTab() {
  const [profiles, setProfiles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editingId, setEditingId] = useState(null);
  const [activeArchetype, setActiveArchetype] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');

  const loadProfiles = async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/profiles');
      if (res.ok) {
        const data = await res.json();
        setProfiles(data.profiles || []);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadProfiles();
  }, []);

  const handleSelectEdit = (prof) => {
    setEditingId(prof.id);
    setActiveArchetype(null);
    setNotice('');
    setForm({
      name: prof.name || '',
      channel_handle: prof.channel_handle || '',
      platform: prof.platform || 'general',
      niche: prof.niche || '',
      language: prof.language || 'auto',
      tone_style: prof.tone_style || '',
      focus_rules: prof.focus_rules || '',
      keywords: Array.isArray(prof.keywords) ? prof.keywords.join(', ') : '',
      negative_rules: prof.negative_rules || '',
      default_min_duration: prof.default_min_duration ?? 18,
      default_max_duration: prof.default_max_duration ?? 55,
      chat_lag_seconds: prof.chat_lag_seconds ?? 4.0,
    });
  };

  const handleNew = () => {
    setEditingId(null);
    setActiveArchetype(null);
    setForm(EMPTY_FORM);
    setNotice('');
  };

  const handleApplyArchetype = (arch) => {
    setEditingId(null);
    setActiveArchetype(arch.id);
    setForm({ ...arch.values });
    setNotice('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    setSaving(true);
    setNotice('');
    try {
      const payload = {
        ...form,
        default_min_duration: Number(form.default_min_duration) || 15,
        default_max_duration: Number(form.default_max_duration) || 60,
        chat_lag_seconds: Number(form.chat_lag_seconds) || 4.0,
      };
      const url = editingId ? `/api/profiles/${editingId}` : '/api/profiles';
      const method = editingId ? 'PUT' : 'POST';
      const res = await apiFetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(await res.text());
      await loadProfiles();
      if (!editingId) {
        setForm(EMPTY_FORM);
        setActiveArchetype(null);
      }
      setNotice(editingId ? 'Creator profile updated' : 'Creator profile created');
    } catch (err) {
      setNotice(`Error: ${err.message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id) => {
    const res = await apiFetch(`/api/profiles/${id}`, { method: 'DELETE' });
    if (res.ok) {
      if (editingId === id) handleNew();
      await loadProfiles();
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-6 sm:px-8 py-6 sm:py-8 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-[28px] leading-[1.15] tracking-[-0.02em] font-medium text-[#ededed]">
            Creator profiles
          </h1>
          <p className="text-sm text-[#a1a1aa]">
            Teach Peakclips your channel voice, inside jokes, chat lag, and what moments to prioritize or skip
          </p>
        </div>
        {editingId !== null && (
          <button
            type="button"
            onClick={handleNew}
            className="inline-flex items-center gap-2 h-9 px-3 rounded-[8px] bg-[#18181b] border border-white/[0.08] text-xs font-medium text-[#ededed] hover:border-white/[0.18] transition-[background-color,border-color,color] duration-150"
          >
            <Plus size={16} strokeWidth={1.5} className="text-[#a1a1aa]" />
            New profile
          </button>
        )}
      </div>

      {!loading && profiles.length === 0 && (
        <div className="rounded-[12px] bg-[#111113] border border-white/[0.08] px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Users size={16} strokeWidth={1.5} className="text-[#9898a1] shrink-0" />
            <span className="text-sm font-medium text-[#ededed]">No creator profiles yet</span>
          </div>
          <p className="text-xs text-[#9898a1]">
            Choose a starter archetype or customize fields below to reuse channel rules across VOD and live runs
          </p>
        </div>
      )}

      <div className={loading || profiles.length > 0 ? 'grid grid-cols-1 lg:grid-cols-12 gap-6' : 'space-y-4'}>
        {/* Saved Profiles List */}
        {(loading || profiles.length > 0) && (
          <div className="lg:col-span-5 space-y-3">
            {loading ? (
              <div className="rounded-[12px] bg-[#111113] border border-white/[0.08] p-5 text-xs text-[#9898a1] flex items-center gap-2">
                <Loader2 size={16} strokeWidth={1.5} className="animate-spin text-[#ededed]" />
                Loading profiles
              </div>
            ) : (
              profiles.map((p) => {
                const active = editingId === p.id;
                return (
                  <div
                    key={p.id}
                    onClick={() => handleSelectEdit(p)}
                    className={`rounded-[12px] p-4 border cursor-pointer transition-[background-color,border-color] duration-150 ${
                      active
                        ? 'bg-[#18181b] border-white/[0.24]'
                        : 'bg-[#111113] border-white/[0.08] hover:border-white/[0.16]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2">
                          <UserCheck size={16} strokeWidth={1.5} className="text-[#a1a1aa] shrink-0" />
                          <span className="text-sm font-medium text-[#ededed] truncate">
                            {p.name}
                          </span>
                          <span className="font-mono text-xs bg-[#09090b] border border-white/[0.08] px-2 py-1 rounded-[6px] text-[#a1a1aa]">
                            {p.platform}
                          </span>
                        </div>
                        <div className="text-xs text-[#9898a1] truncate tabular-nums">
                          {p.channel_handle || p.niche || 'General profile'} · lag{' '}
                          {p.chat_lag_seconds}s
                        </div>
                        {Array.isArray(p.keywords) && p.keywords.length > 0 && (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {p.keywords.slice(0, 6).map((kw) => (
                              <span
                                key={kw}
                                className="text-xs font-mono px-2 py-1 rounded-[6px] bg-[#09090b] border border-white/[0.08] text-[#a1a1aa]"
                              >
                                {kw}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDelete(p.id);
                        }}
                        className="h-8 w-8 rounded-[8px] flex items-center justify-center text-[#9898a1] hover:text-[#e5484d] transition-colors duration-150 shrink-0"
                        aria-label="Delete profile"
                      >
                        <Trash2 size={16} strokeWidth={1.5} />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* Profile Form */}
        <div className={loading || profiles.length > 0 ? 'lg:col-span-7 space-y-3' : 'space-y-3'}>
          {/* Starter Archetype Chips */}
          <div className="rounded-[12px] bg-[#111113] border border-white/[0.08] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[#a1a1aa]">Starter archetypes</span>
              <span className="text-xs text-[#9898a1]">Pre-fill defaults into draft</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {STARTER_ARCHETYPES.map((arch) => {
                const isSelected = activeArchetype === arch.id && !editingId;
                return (
                  <button
                    key={arch.id}
                    type="button"
                    onClick={() => handleApplyArchetype(arch)}
                    className={`h-9 px-3 rounded-[8px] text-xs font-medium border transition-[background-color,border-color,color] duration-150 ${
                      isSelected
                        ? 'bg-[#18181b] border-white/[0.24] text-[#ededed] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                        : 'bg-[#09090b] border-white/[0.08] text-[#a1a1aa] hover:text-[#ededed] hover:border-white/[0.16]'
                    }`}
                  >
                    {arch.label}
                  </button>
                );
              })}
            </div>
          </div>

          <form
            onSubmit={handleSubmit}
            className="rounded-[12px] bg-[#111113] border border-white/[0.08] p-5 space-y-4"
          >
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-medium text-[#ededed]">
                {editingId ? 'Edit creator profile' : 'Create creator profile'}
              </h2>
              {notice && (
                <span className="text-xs text-[#4cc38a] inline-flex items-center gap-2">
                  <Check size={16} strokeWidth={1.5} />
                  {notice}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-[#a1a1aa] mb-2">
                  Profile or channel name
                </label>
                <input
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="Evening Stream Highlights"
                  className="input-field h-10 rounded-[8px] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-[#a1a1aa] mb-2">
                  Handle or channel slug
                </label>
                <input
                  type="text"
                  value={form.channel_handle}
                  onChange={(e) => setForm({ ...form, channel_handle: e.target.value })}
                  placeholder="@channelname"
                  className="input-field h-10 rounded-[8px] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-[#a1a1aa] mb-2">Platform</label>
                <select
                  value={form.platform}
                  onChange={(e) => setForm({ ...form, platform: e.target.value })}
                  className="input-field h-10 rounded-[8px] text-sm"
                >
                  <option value="twitch">Twitch</option>
                  <option value="youtube">YouTube</option>
                  <option value="kick">Kick</option>
                  <option value="podcast">Podcast / Studio</option>
                  <option value="general">General</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-[#a1a1aa] mb-2">Content niche</label>
                <input
                  type="text"
                  value={form.niche}
                  onChange={(e) => setForm({ ...form, niche: e.target.value })}
                  placeholder="gaming, irl, debate, tech podcast"
                  className="input-field h-10 rounded-[8px] text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-[#a1a1aa] mb-2">Primary language</label>
                <input
                  type="text"
                  value={form.language}
                  onChange={(e) => setForm({ ...form, language: e.target.value })}
                  placeholder="auto, ar, en"
                  className="input-field h-10 rounded-[8px] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-[#a1a1aa] mb-2 tabular-nums">
                  Stream-to-chat lag ({form.chat_lag_seconds}s)
                </label>
                <div className="h-10 flex items-center">
                  <input
                    type="range"
                    min="0"
                    max="15"
                    step="0.5"
                    value={form.chat_lag_seconds}
                    onChange={(e) =>
                      setForm({ ...form, chat_lag_seconds: parseFloat(e.target.value) })
                    }
                    className="w-full accent-[#ededed]"
                  />
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs text-[#a1a1aa] mb-2">
                Focus rules (what to prioritize)
              </label>
              <textarea
                rows={2}
                value={form.focus_rules}
                onChange={(e) => setForm({ ...form, focus_rules: e.target.value })}
                placeholder="Prioritize plot twists, 1v3 clutches, and complete stories with setup and payoff"
                className="input-field rounded-[8px] text-sm"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-[#a1a1aa] mb-2">
                  Keywords and inside jokes
                </label>
                <input
                  type="text"
                  value={form.keywords}
                  onChange={(e) => setForm({ ...form, keywords: e.target.value })}
                  placeholder="clutch, plot twist, inside joke"
                  className="input-field h-10 rounded-[8px] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-[#a1a1aa] mb-2">
                  Negative rules (avoid)
                </label>
                <input
                  type="text"
                  value={form.negative_rules}
                  onChange={(e) => setForm({ ...form, negative_rules: e.target.value })}
                  placeholder="Sponsor reads, AFK lobby waits"
                  className="input-field h-10 rounded-[8px] text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-[#a1a1aa] mb-2">
                  Default min clip (s)
                </label>
                <input
                  type="number"
                  min="8"
                  max="90"
                  value={form.default_min_duration}
                  onChange={(e) =>
                    setForm({ ...form, default_min_duration: e.target.value })
                  }
                  className="input-field h-10 rounded-[8px] text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs text-[#a1a1aa] mb-2">
                  Default max clip (s)
                </label>
                <input
                  type="number"
                  min="15"
                  max="180"
                  value={form.default_max_duration}
                  onChange={(e) =>
                    setForm({ ...form, default_max_duration: e.target.value })
                  }
                  className="input-field h-10 rounded-[8px] text-sm tabular-nums"
                />
              </div>
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center justify-center gap-2 h-10 px-4 rounded-[8px] bg-[#f4f4f5] text-[#09090b] hover:bg-white text-sm font-medium transition-[background-color,color] duration-150 disabled:opacity-45 disabled:cursor-not-allowed"
              >
                {saving ? (
                  <Loader2 size={16} strokeWidth={1.5} className="animate-spin" />
                ) : (
                  <Save size={16} strokeWidth={1.5} />
                )}
                {editingId ? 'Save changes' : 'Create profile'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
