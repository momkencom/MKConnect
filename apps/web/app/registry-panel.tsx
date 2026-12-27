'use client';

import { useEffect, useState, type FormEvent } from 'react';

type Gateway = { id: string; name: string };
type McpServer = { id: string; name: string; slug: string; endpointUrl: string | null; transport: string; status: string };
type Tool = { id: string; name: string; description: string | null; enabled: boolean };
const API = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000').replace(/\/$/, '');

async function call<T>(path: string, token: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (options.body) headers.set('Content-Type', 'application/json');
  const response = await fetch(`${API}${path}`, { ...options, headers, credentials: 'include' });
  const data = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(data.error ?? `Request failed (${response.status})`);
  return data;
}

export function RegistryPanel({ token, gateways }: { token: string; gateways: Gateway[] }) {
  const [gatewayId, setGatewayId] = useState('');
  const [servers, setServers] = useState<McpServer[]>([]);
  const [serverId, setServerId] = useState('');
  const [tools, setTools] = useState<Tool[]>([]);
  const [serverName, setServerName] = useState('CRM MCP');
  const [serverSlug, setServerSlug] = useState('crm');
  const [endpoint, setEndpoint] = useState('https://mcp.example.com/mcp');
  const [toolName, setToolName] = useState('search_contacts');
  const [description, setDescription] = useState('Search contacts');
  const [schema, setSchema] = useState('{\n  "type": "object",\n  "properties": { "query": { "type": "string" } }\n}');
  const [error, setError] = useState('');

  async function refreshServers(id = gatewayId) {
    if (!id || !token) { setServers([]); setServerId(''); return; }
    const result = await call<{ servers: McpServer[] }>(`/v1/gateways/${id}/servers`, token);
    setServers(result.servers);
    setServerId((current) => result.servers.some((server) => server.id === current) ? current : result.servers[0]?.id ?? '');
  }
  async function refreshTools(id = serverId) {
    if (!gatewayId || !id || !token) { setTools([]); return; }
    setTools((await call<{ tools: Tool[] }>(`/v1/gateways/${gatewayId}/servers/${id}/tools`, token)).tools);
  }
  useEffect(() => { setGatewayId((current) => gateways.some((item) => item.id === current) ? current : gateways[0]?.id ?? ''); }, [gateways]);
  useEffect(() => { setServerId(''); setTools([]); if (gatewayId) refreshServers(gatewayId).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Unable to load servers')); }, [gatewayId, token]);
  useEffect(() => { if (serverId) refreshTools(serverId).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Unable to load tools')); else setTools([]); }, [serverId, gatewayId, token]);

  async function createServer(event: FormEvent) {
    event.preventDefault(); setError('');
    try {
      await call(`/v1/gateways/${gatewayId}/servers`, token, { method: 'POST', body: JSON.stringify({ name: serverName, slug: serverSlug, endpointUrl: endpoint, transport: 'streamable-http' }) });
      await refreshServers();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to register server'); }
  }
  async function createTool(event: FormEvent) {
    event.preventDefault(); setError('');
    try {
      const inputSchema = JSON.parse(schema) as Record<string, unknown>;
      await call(`/v1/gateways/${gatewayId}/servers/${serverId}/tools`, token, { method: 'POST', body: JSON.stringify({ name: toolName, description, inputSchema }) });
      await refreshTools();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to register tool'); }
  }

  return <section className="panel registry-panel">
    <div className="panel-head"><div><p className="eyebrow">MCP REGISTRY</p><h2>Servers and tools</h2></div><span className="count">{servers.length} servers · {tools.length} tools</span></div>
    {error && <p className="error">{error}</p>}
    <div className="registry-selectors"><label>Gateway<select value={gatewayId} onChange={(event) => setGatewayId(event.target.value)}><option value="">Choose a gateway</option>{gateways.map((gateway) => <option key={gateway.id} value={gateway.id}>{gateway.name}</option>)}</select></label><label>Server<select value={serverId} onChange={(event) => setServerId(event.target.value)}><option value="">Choose a server</option>{servers.map((server) => <option key={server.id} value={server.id}>{server.name}</option>)}</select></label></div>
    <div className="registry-columns">
      <div><h3>Register an MCP server</h3><form className="form" onSubmit={createServer}><label>Name<input value={serverName} onChange={(event) => setServerName(event.target.value)} required /></label><label>Slug<input value={serverSlug} onChange={(event) => setServerSlug(event.target.value)} pattern="[a-z0-9]+(?:-[a-z0-9]+)*" required /></label><label>HTTPS endpoint<input type="url" value={endpoint} onChange={(event) => setEndpoint(event.target.value)} required /></label><button className="button primary" disabled={!token || !gatewayId}>Register server</button></form></div>
      <div><h3>Register a tool</h3><form className="form" onSubmit={createTool}><label>Tool name<input value={toolName} onChange={(event) => setToolName(event.target.value)} required /></label><label>Description<input value={description} onChange={(event) => setDescription(event.target.value)} /></label><label>JSON input schema<textarea rows={6} value={schema} onChange={(event) => setSchema(event.target.value)} required /></label><button className="button primary" disabled={!token || !serverId}>Register tool</button></form></div>
    </div>
    <div className="items">{servers.map((server) => <div className="item" key={server.id}><div><b>{server.name}</b><code>{server.slug} · {server.transport}</code><small>{server.endpointUrl ?? 'No endpoint'}</small></div><span className="tag">{server.status}</span></div>)}{servers.length === 0 && <p className="muted">Register a server under a gateway to catalogue its tools.</p>}</div>
    <div className="items">{tools.map((tool) => <div className="item" key={tool.id}><div><b>{tool.name}</b><small>{tool.description ?? 'No description'}</small></div><span className="tag">{tool.enabled ? 'Enabled' : 'Disabled'}</span></div>)}</div>
  </section>;
}
