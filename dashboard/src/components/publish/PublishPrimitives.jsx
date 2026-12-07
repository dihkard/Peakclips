import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

export function CopyButton({ value, label = 'Copy' }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = () => {
    if (!value) return;
    navigator.clipboard?.writeText(String(value));
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };
  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={label}
      className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-muted hover:text-ink transition-[background-color,color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass/60"
    >
      {copied ? <Check size={12} className="text-emerald-400" aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
      <span>{copied ? 'Copied' : label}</span>
    </button>
  );
}


export function ToggleRow({ id, title, description, checked, onChange }) {
  return (
    <div className="flex items-start justify-between gap-4 py-3.5 border-b border-white/[0.06] last:border-b-0">
      <label htmlFor={id} className="cursor-pointer min-w-0 flex-1">
        <div className="text-sm font-medium text-ink">{title}</div>
        {description && <p className="text-xs text-muted mt-0.5 leading-relaxed">{description}</p>}
      </label>
      <label htmlFor={id} className="relative inline-flex items-center cursor-pointer shrink-0 mt-0.5">
        <input
          id={id}
          type="checkbox"
          className="sr-only peer"
          checked={Boolean(checked)}
          onChange={(e) => onChange(e.target.checked)}
        />
        <div className="w-9 h-5 bg-white/[0.14] rounded-full peer peer-checked:bg-brass transition-[background-color] duration-150 after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-transform after:duration-150 peer-checked:after:translate-x-4" />
      </label>
    </div>
  );
}
