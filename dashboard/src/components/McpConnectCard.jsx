import React, { useState, useCallback } from 'react';
import { Plug, Copy, Check } from 'lucide-react';
import { getApiUrl } from '../config';

// "Connect an agent": the one place that tells a person how to drive
// Peakclips from Claude, ChatGPT, Cursor or n8n. Cloud accounts connect by
// URL (claude.ai and ChatGPT run the OAuth flow themselves; CLI clients take
// an API key); a self-hosted install has no auth, so every snippet is the
// local URL and nothing else.

const CLOUD_MCP_URL = 'https://mcp.peakclips.app/mcp';

// The self-hosted dashboard proxies /api and /videos to the backend but not
// /mcp (neither the Vite dev proxy nor nginx.conf), so an MCP client must
// talk to the API container itself: VITE_API_URL when it is set, otherwise
// the backend's default port on the same host.
function localMcpUrl() {
  const u = getApiUrl('/mcp');
  if (u.startsWith('http')) return u;
  try { return `${window.location.protocol}//${window.location.hostname}:8000/mcp`; } catch { return 'http://localhost:8000/mcp'; }
}

function buildClients({ cloud, url }) {
  const key = cloud ? 'osk_YOUR_KEY' : null;
  const header = key ? ` \\\n  --header "Authorization: Bearer ${key}"` : '';
  const desktopArgs = key
    ? `["-y", "mcp-remote", "${url}", "--header", "Authorization: Bearer ${key}"]`
    : `["-y", "mcp-remote", "${url}"]`;
  const cursorHeaders = key ? `,\n      "headers": { "Authorization": "Bearer ${key}" }` : '';
  return [
    cloud && {
      id: 'claude-ai', label: 'Claude (claude.ai)', kind: 'steps',
      steps: [
        'Open claude.ai → Settings → Connectors → Add custom connector.',
        `Paste this URL and save: ${url}`,
        'Click Connect: you will land on Peakclips to approve the access, then the tools appear in every chat.',
      ],
      snippet: url,
    },
    cloud && {
      id: 'chatgpt', label: 'ChatGPT', kind: 'steps',
      steps: [
        'Open ChatGPT → Settings → Connectors → Create (developer mode).',
        `Name it Peakclips, paste this MCP server URL, choose OAuth: ${url}`,
        'Approve the access on Peakclips when asked. Done: ask ChatGPT to clip a video.',
      ],
      snippet: url,
    },
    {
      id: 'claude-code', label: 'Claude Code', kind: 'code', lang: 'bash',
      snippet: `claude mcp add --transport http peakclips ${url}${header}`,
      note: cloud ? 'Create a key below and paste it in place of osk_YOUR_KEY.' : 'No key needed on a self-hosted install.',
    },
    {
      id: 'claude-desktop', label: 'Claude Desktop', kind: 'code', lang: 'json',
      snippet: `{\n  "mcpServers": {\n    "peakclips": {\n      "command": "npx",\n      "args": ${desktopArgs}\n    }\n  }\n}`,
      note: 'Settings → Developer → Edit config (claude_desktop_config.json), then restart Claude.',
    },
    {
      id: 'cursor', label: 'Cursor', kind: 'code', lang: 'json',
      snippet: `{\n  "mcpServers": {\n    "peakclips": {\n      "url": "${url}"${cursorHeaders}\n    }\n  }\n}`,
      note: 'Settings → MCP → Add new global MCP server (.cursor/mcp.json).',
    },
    {
      id: 'n8n', label: 'n8n', kind: 'steps',
      steps: [
        'Add an "MCP Client Tool" node to your AI Agent.',
        `Endpoint: ${url}  ·  Transport: HTTP Streamable.`,
        cloud ? 'Authentication: Bearer, with a key from below.' : 'Authentication: none.',
      ],
      snippet: url,
    },
    {
      id: 'curl', label: 'curl', kind: 'code', lang: 'bash',
      snippet: `curl -X POST ${url} \\\n  -H "Content-Type: application/json"${key ? ` \\\n  -H "Authorization: Bearer ${key}"` : ''} \\\n  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`,
      note: 'Plain JSON-RPC over HTTP: the same endpoint every client above talks to.',
    },
  ].filter(Boolean);
}

export default function McpConnectCard({ cloud = true, compact = false }) {
  const url = cloud ? CLOUD_MCP_URL : localMcpUrl();
  const clients = buildClients({ cloud, url });
  const [active, setActive] = useState(clients[0].id);
  const [copied, setCopied] = useState(false);
  const current = clients.find((c) => c.id === active) || clients[0];

  const copy = useCallback(() => {
    navigator.clipboard?.writeText(current.snippet).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    }).catch(() => {});
  }, [current]);

  return (
    <div className="card rounded-[12px] p-5 sm:p-6" id="connect-agent">
      <h3 className="text-base sm:text-lg font-medium text-[#ededed] mb-1.5 flex items-center gap-2">
        <Plug size={16} strokeWidth={1.5} className="text-[#a1a1aa]" /> Connect an agent
      </h3>
      <p className="text-[#a1a1aa] text-sm mb-4 leading-relaxed">
        Let Claude, ChatGPT, Cursor or n8n clip and publish for you through the built-in MCP server:
        8 tools (process a video or upload one, check a job, list clips, add subtitles, recut, publish, quota).
        {cloud
          ? ' claude.ai and ChatGPT connect with one URL and a sign-in; CLI clients use an API key.'
          : ' This install runs without accounts, so no key is needed.'}
      </p>

      <div className="flex flex-wrap gap-1.5 mb-4" role="tablist" aria-label="MCP client">
        {clients.map((c) => (
          <button
            key={c.id}
            type="button"
            role="tab"
            aria-selected={c.id === active}
            onClick={() => { setActive(c.id); setCopied(false); }}
            className={`px-3 py-1.5 rounded-[8px] text-xs font-medium border transition-[background-color,border-color,color] duration-150 ${
              c.id === active
                ? 'bg-[#18181b] border-white/30 text-ink shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                : 'bg-transparent border-white/[0.08] text-[#9898a1] hover:text-[#ededed] hover:bg-white/[0.03]'
            }`}
          >
            {c.label}
          </button>
        ))}
      </div>

      {current.kind === 'steps' && (
        <ol className="list-decimal pl-5 space-y-1.5 text-sm text-[#a1a1aa] mb-4">
          {current.steps.map((s) => <li key={s}>{s}</li>)}
        </ol>
      )}

      <div className="rounded-[8px] border border-white/[0.08] bg-[#09090b] overflow-hidden">
        <div className="flex items-center justify-between px-3 py-1.5 border-b border-white/[0.08] bg-[#141416] rounded-t-lg">
          <span className="font-mono text-xs text-[#9898a1]">
            {current.kind === 'code' ? (current.lang || 'snippet') : 'Endpoint URL'}
          </span>
          <button
            type="button"
            onClick={copy}
            className="px-2 py-1 rounded-[6px] border border-white/[0.08] bg-[#18181b] text-xs font-medium text-[#a1a1aa] hover:text-[#ededed] hover:border-white/[0.16] inline-flex items-center gap-1.5 transition-[background-color,border-color,color] duration-150"
            aria-label="Copy snippet"
          >
            {copied ? <Check size={16} strokeWidth={1.5} className="text-[#4cc38a]" /> : <Copy size={16} strokeWidth={1.5} />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
        <pre className={`font-mono text-[#ededed] overflow-x-auto whitespace-pre p-3.5 text-xs ${compact ? '' : 'leading-relaxed'}`}>
          {current.snippet}
        </pre>
      </div>
      {current.note && <p className="text-[#9898a1] text-xs mt-2.5">{current.note.replace(/\.$/, '')}</p>}
    </div>
  );
}
