import React, { useState, useEffect } from 'react';
import { Film, Download, Copy, Check, Loader2, Play, User } from 'lucide-react';
import { getApiUrl } from '../config';
import SegmentedControl from './ui/SegmentedControl';
import Modal from './ui/Modal';

export default function UGCGallery({ sectionOrd }) {
  const [tab, setTab] = useState('videos');
  const [videos, setVideos] = useState([]);
  const [avatars, setAvatars] = useState([]);
  const [loadingVideos, setLoadingVideos] = useState(true);
  const [loadingAvatars, setLoadingAvatars] = useState(true);
  const [copied, setCopied] = useState('');
  const [selected, setSelected] = useState(null);

  useEffect(() => {
    setLoadingVideos(true);
    fetch(getApiUrl('/api/saasshorts/gallery?limit=100'))
      .then((r) => (r.ok ? r.json() : { videos: [] }))
      .then((d) => setVideos(d.videos || []))
      .catch(() => {})
      .finally(() => setLoadingVideos(false));

    setLoadingAvatars(true);
    fetch(getApiUrl('/api/saasshorts/actor-gallery'))
      .then((r) => (r.ok ? r.json() : { images: [] }))
      .then((d) => setAvatars(d.images || []))
      .catch(() => {})
      .finally(() => setLoadingAvatars(false));
  }, []);

  const handleCopy = (text, id) => {
    navigator.clipboard.writeText(text);
    setCopied(id);
    setTimeout(() => setCopied(''), 2000);
  };

  const loading = (tab === 'videos' && loadingVideos) || (tab === 'avatars' && loadingAvatars);

  return (
    <div className="max-w-5xl mx-auto px-6 sm:px-8 py-6 sm:py-8 space-y-6">
      <div>
        <p className="eyebrow mb-2">{sectionOrd || '06'} · UGC gallery</p>
        <h1 className="font-display text-2xl sm:text-3xl text-ink">UGC gallery</h1>
        <p className="readout mt-2">
          {loadingVideos
            ? 'Loading videos'
            : `${videos.length} ${videos.length === 1 ? 'video' : 'videos'}`}
          {!loadingAvatars
            ? ` · ${avatars.length} ${avatars.length === 1 ? 'avatar' : 'avatars'}`
            : ''}
        </p>
      </div>

      <div className="max-w-xs w-full">
        <SegmentedControl
          size="sm"
          value={tab}
          onChange={setTab}
          options={[
            {
              value: 'videos',
              label: loadingVideos ? 'Videos' : `Videos (${videos.length})`,
              icon: <Film size={16} strokeWidth={1.5} />,
            },
            {
              value: 'avatars',
              label: loadingAvatars ? 'Avatars' : `Avatars (${avatars.length})`,
              icon: <User size={16} strokeWidth={1.5} />,
            },
          ]}
        />
      </div>

      {loading ? (
        <div className="flex items-center justify-center h-64">
          <Loader2 size={18} strokeWidth={1.5} className="animate-spin text-brass" />
          <span className="ml-2 text-sm text-muted">Loading gallery</span>
        </div>
      ) : tab === 'videos' ? (
        videos.length === 0 ? (
          <div className="card p-10 text-center space-y-3">
            <div className="w-10 h-10 rounded-card bg-raised border border-rule flex items-center justify-center mx-auto">
              <Film size={18} strokeWidth={1.5} className="text-muted" />
            </div>
            <p className="text-sm text-muted">No videos yet — generate one from AI Shorts</p>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
            {videos.map((video) => (
              <VideoCard
                key={video.video_id}
                video={video}
                copied={copied}
                onCopy={handleCopy}
                onOpen={() => setSelected(video)}
              />
            ))}
          </div>
        )
      ) : avatars.length === 0 ? (
        <div className="card p-10 text-center space-y-3">
          <div className="w-10 h-10 rounded-card bg-raised border border-rule flex items-center justify-center mx-auto">
            <User size={18} strokeWidth={1.5} className="text-muted" />
          </div>
          <p className="text-sm text-muted">No avatars yet — generate actors from AI Shorts</p>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
          {avatars.map((avatar, i) => (
            <AvatarCard key={avatar.key || i} avatar={avatar} copied={copied} onCopy={handleCopy} />
          ))}
        </div>
      )}

      {selected && (
        <Modal
          isOpen
          onClose={() => setSelected(null)}
          size="sm"
          eyebrow={selected.video_mode === 'lowcost' ? 'Low cost' : 'Premium'}
          title={selected.title || 'Untitled'}
        >
          <video
            src={selected.video_url}
            poster={selected.actor_url}
            controls
            autoPlay
            playsInline
            className="w-full rounded-input bg-black aspect-[9/16] object-contain max-h-[60vh]"
          />
          <p className="readout mt-3">
            {selected.duration?.toFixed(0)}s
            {selected.cost_estimate?.total != null ? ` · $${selected.cost_estimate.total.toFixed(2)}` : ''}
          </p>
          {selected.caption && (
            <p className="text-sm text-muted mt-2 leading-relaxed">{selected.caption}</p>
          )}
          <a
            href={selected.video_url}
            download
            className="btn-ghost w-full mt-4 justify-center text-sm"
          >
            <Download size={16} strokeWidth={1.5} /> Download
          </a>
        </Modal>
      )}
    </div>
  );
}

function AvatarCard({ avatar, copied, onCopy }) {
  return (
    <div className="group card overflow-hidden transition-[border-color] duration-short ease-out hover:border-rule2">
      <div className="aspect-[3/4] bg-black">
        <img src={avatar.url} alt="Avatar" loading="lazy" decoding="async" className="w-full h-full object-cover" />
      </div>
      <div className="p-2.5 space-y-2">
        {avatar.description ? (
          <div className="flex items-start justify-between gap-2">
            <p className="text-micro text-muted line-clamp-2 min-w-0 flex-1">{avatar.description}</p>
            <button
              type="button"
              onClick={() => onCopy(avatar.description, `avatar-${avatar.key}`)}
              className="p-1 rounded-tag text-muted hover:text-ink transition-colors duration-short ease-out shrink-0"
              aria-label="Copy prompt"
              title="Copy prompt"
            >
              {copied === `avatar-${avatar.key}` ? (
                <Check size={16} strokeWidth={1.5} className="text-ok" />
              ) : (
                <Copy size={16} strokeWidth={1.5} />
              )}
            </button>
          </div>
        ) : (
          <p className="text-micro text-muted">No description</p>
        )}
        <a
          href={avatar.url}
          download
          className="flex items-center justify-center gap-1.5 w-full h-8 px-2.5 rounded-input bg-raised border border-rule text-xs font-medium text-ink2 hover:text-ink hover:border-rule2 transition-[background-color,border-color,color] duration-short ease-out"
        >
          <Download size={16} strokeWidth={1.5} /> Download
        </a>
      </div>
    </div>
  );
}

function VideoCard({ video, copied, onCopy, onOpen }) {
  const mode = video.video_mode;
  const caption = video.caption || '';
  const hashtags = (video.hashtags || []).join(' ');

  return (
    <div className="group card overflow-hidden transition-[border-color] duration-short ease-out hover:border-rule2">
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Play ${video.title || 'video'}`}
        className="relative aspect-[9/16] w-full p-0 border-0 bg-black overflow-hidden cursor-pointer block"
      >
        {video.actor_url ? (
          <img
            src={video.actor_url}
            alt=""
            loading="lazy"
            decoding="async"
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="w-full h-full bg-paper3" />
        )}
        <div className="absolute inset-0 flex items-center justify-center bg-black/20 group-hover:bg-black/30 transition-[background-color] duration-short ease-out">
          <span className="w-9 h-9 rounded-input bg-black/70 border border-white/[0.14] flex items-center justify-center">
            <Play size={16} strokeWidth={1.5} className="text-ink" />
          </span>
        </div>
        <div className="absolute top-2 right-2">
          <span className={`${mode === 'lowcost' ? 'badge-ok' : 'badge-brass'} bg-black/75`}>
            {mode === 'lowcost' ? 'Low cost' : 'Premium'}
          </span>
        </div>
      </button>

      <div className="p-2.5 space-y-2">
        <div>
          <h3 className="text-xs font-medium text-ink truncate">{video.title || 'Untitled'}</h3>
          <p className="readout mt-0.5">
            {video.duration?.toFixed(0)}s · ${video.cost_estimate?.total?.toFixed(2) || '?'}
          </p>
        </div>
        {caption && (
          <div className="flex items-start justify-between gap-2">
            <p className="text-micro text-muted line-clamp-2 min-w-0 flex-1">{caption}</p>
            <button
              type="button"
              onClick={() => onCopy(`${caption}\n${hashtags}`, `caption-${video.video_id}`)}
              className="p-1 rounded-tag text-muted hover:text-ink transition-colors duration-short ease-out shrink-0"
              aria-label="Copy caption"
              title="Copy caption"
            >
              {copied === `caption-${video.video_id}` ? (
                <Check size={16} strokeWidth={1.5} className="text-ok" />
              ) : (
                <Copy size={16} strokeWidth={1.5} />
              )}
            </button>
          </div>
        )}
        <a
          href={video.video_url}
          download
          className="flex items-center justify-center gap-1.5 w-full h-8 px-2.5 rounded-input bg-raised border border-rule text-xs font-medium text-ink2 hover:text-ink hover:border-rule2 transition-[background-color,border-color,color] duration-short ease-out"
        >
          <Download size={16} strokeWidth={1.5} /> Download
        </a>
      </div>
    </div>
  );
}
