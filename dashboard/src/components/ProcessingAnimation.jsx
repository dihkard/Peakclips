import React, { useEffect, useState, useRef } from 'react';
import { Check } from 'lucide-react';
import { getApiUrl } from '../config';
import { apiFetch } from '../lib/api';

const formatTimecode = (seconds) => {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
};

const ProcessingAnimation = ({ media, isComplete, syncedTime, isSyncedPlaying, syncTrigger }) => {
  const [videoSrc, setVideoSrc] = useState(null);
  const [isYouTube, setIsYouTube] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const videoRef = useRef(null);
  const iframeRef = useRef(null);

  useEffect(() => {
    setElapsedSec(0);
  }, [media]);

  useEffect(() => {
    if (!media || isComplete) return undefined;
    const id = setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(id);
  }, [media, isComplete]);

  useEffect(() => {
    if (!media) return;

    if (media.type === 'file') {
      const url = URL.createObjectURL(media.payload);
      setIsYouTube(false);
      setVideoSrc(url);
      return () => URL.revokeObjectURL(url);
    } else if (media.type === 'server') {
      // Uploaded source served from the backend (survives a page reload).
      // The payload is the plain /api/source/<job> path, because that is what
      // gets persisted; the signed URL is minted here, at render, so a stored
      // session never carries a token that has since expired. A <video> tag
      // cannot send the bearer header itself, hence the round trip.
      setIsYouTube(false);
      let cancelled = false;
      const jobId = media.payload.split('/').pop();
      (async () => {
        try {
          const res = await apiFetch(`/api/source-url/${jobId}`);
          const { url } = await res.json();
          if (!cancelled && url) setVideoSrc(getApiUrl(url));
        } catch (e) {
          // Self-host, or a backend without the endpoint: the open path still
          // works there, and losing the preview is worse than an unsigned URL.
          if (!cancelled) setVideoSrc(getApiUrl(media.payload));
        }
      })();
      return () => { cancelled = true; };
    } else if (media.type === 'url') {
      setIsYouTube(true);
      const videoId = getYouTubeId(media.payload);
      setVideoSrc(videoId);
    }
  }, [media]);

  // Handle Sync Playback for Local Video
  useEffect(() => {
    if (!isYouTube && videoRef.current) {
      if (isSyncedPlaying) {
        // Sync Mode: Seek to time and Play. A non-finite time (a clip with no
        // start yet) would throw and take the whole tree down — skip the seek.
        if (Number.isFinite(syncedTime)) videoRef.current.currentTime = syncedTime;
        videoRef.current.play().catch(e => console.log("Auto-play prevented", e));
        videoRef.current.loop = false;
        videoRef.current.muted = true; // Keep muted to avoid double audio with clip
      } else {
        // Stop Sync: Pause. Once analysis is complete, resume the ambient loop.
        videoRef.current.pause();

        if (isComplete) {
             videoRef.current.loop = true;
             videoRef.current.play().catch(e => console.log("Ambient play prevented", e));
        }
      }
    }
  }, [syncedTime, isSyncedPlaying, isYouTube, isComplete, syncTrigger]);

  // Handle Sync Playback for YouTube (Basic Iframe Control via PostMessage)
  useEffect(() => {
    if (isYouTube && iframeRef.current && videoSrc) {
        const iframeWindow = iframeRef.current.contentWindow;
        if (isSyncedPlaying) {
             // Seek and Play
             iframeWindow.postMessage(JSON.stringify({ event: 'command', func: 'seekTo', args: [syncedTime, true] }), '*');
             iframeWindow.postMessage(JSON.stringify({ event: 'command', func: 'playVideo', args: [] }), '*');
        } else {
             // Pause
             iframeWindow.postMessage(JSON.stringify({ event: 'command', func: 'pauseVideo', args: [] }), '*');
        }
    }
  }, [syncedTime, isSyncedPlaying, isYouTube, videoSrc, syncTrigger]);


  const getYouTubeId = (url) => {
    const regExp = /^.*(youtu.be\/|v\/|u\/\w\/|embed\/|watch\?v=|&v=)([^#&?]*).*/;
    const match = url.match(regExp);
    return (match && match[2].length === 11) ? match[2] : null;
  };

  const containerClasses = `relative w-full aspect-[2/1] sm:aspect-video rounded-[12px] overflow-hidden bg-[#09090b] border mb-4 sm:mb-6 group animate-fade transition-[border-color,filter] duration-300
    ${isComplete && !isSyncedPlaying ? 'grayscale brightness-75 border-white/[0.08]' : ''}
    ${isSyncedPlaying ? 'border-white/[0.28]' : 'border-white/[0.08]'}`;

  const getVideoOpacityClass = () => {
    if (isSyncedPlaying) return 'opacity-100';
    if (isComplete) return 'opacity-35';
    return 'opacity-45 grayscale group-hover:grayscale-0';
  };

  return (
    <div className={containerClasses}>
      {/* Video Layer */}
      <div className={`absolute inset-0 transition-opacity duration-500 ${getVideoOpacityClass()}`}>
        {isYouTube && videoSrc ? (
            <iframe
            ref={iframeRef}
            className={`w-full h-full ${isSyncedPlaying ? '' : 'pointer-events-none scale-110'}`}
            // Add enablejsapi=1 for postMessage control
            src={`https://www.youtube.com/embed/${videoSrc}?autoplay=1&mute=1&controls=0&loop=1&playlist=${videoSrc}&modestbranding=1&showinfo=0&rel=0&enablejsapi=1`}
            title="Processing video"
            frameBorder="0"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
          />
        ) : videoSrc ? (
          <video
            ref={videoRef}
            src={videoSrc}
            className="w-full h-full object-cover"
            autoPlay
            muted
            loop
            playsInline
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center bg-[#09090b]">
             <div className="w-8 h-8 border-2 border-white/10 border-t-[#ededed] rounded-full animate-spin" />
          </div>
        )}
      </div>

      {/* Minimal clean static hairline */}
      {!isSyncedPlaying && !isComplete && (
        <div className="absolute inset-x-0 top-1/2 h-px bg-white/[0.10] z-20 pointer-events-none" />
      )}

      {/* Calm stage status & timecode readout */}
      {!isSyncedPlaying && (
        <div className="absolute top-3 left-3 right-3 z-30 flex items-center justify-between gap-2 pointer-events-none">
          <div className="flex items-center gap-2 px-2.5 py-1 rounded-[6px] bg-[#09090b]/85 border border-white/[0.12] min-w-0">
            {isComplete ? (
              <Check size={16} strokeWidth={1.5} className="shrink-0 text-[#4cc38a]" />
            ) : (
              <span className="w-1.5 h-1.5 rounded-full bg-[#c98a3b] animate-pulse shrink-0" />
            )}
            <span className="text-xs font-medium text-[#ededed] truncate">
              {isComplete ? 'Analysis complete' : 'Analyzing media'}
            </span>
          </div>
          <span className="timecode-chip shrink-0">
            {formatTimecode(elapsedSec)}
          </span>
        </div>
      )}

      {/* Synced Playback Indicator */}
      {isSyncedPlaying && (
        <div className="absolute top-3 right-3 z-30 flex items-center gap-2 px-2.5 py-1 rounded-[6px] bg-[#09090b]/90 border border-white/[0.12] text-xs text-[#ededed] pointer-events-none">
          <span className="w-1.5 h-1.5 rounded-full bg-[#c98a3b] animate-pulse shrink-0" />
          <span>Synced</span>
          {Number.isFinite(syncedTime) && (
            <span className="font-mono tabular-nums text-[#a1a1aa]">{formatTimecode(syncedTime)}</span>
          )}
        </div>
      )}
    </div>
  );
};

export default ProcessingAnimation;
