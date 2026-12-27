'use client';

import { useEffect, useState, type FormEvent } from 'react';

type Gateway = { id: string; name: string };
type McpServer = { id: string; name: string; slug: string; endpointUrl: string | null; transport: string; status: string; hasCredential?: boolean };
type Tool = { id: string; name: string; description: string | null; enabled: boolean; inputSchema: Record<string, unknown> };
type SchemaVersion = { id: string; version: number; schema: Record<string, unknown>; isActive: boolean; createdAt: string };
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
  const [toolId, setToolId] = useState('');
  const [versions, setVersions] = useState<SchemaVersion[]>([]);
  const [serverName, setServerName] = useState('CRM MCP');
  const [serverSlug, setServerSlug] = useState('crm');
  const [endpoint, setEndpoint] = useState('https://mcp.example.com/mcp');
  const [transport, setTransport] = useState<'streamable-http' | 'sse'>('streamable-http');
  const [toolName, setToolName] = useState('search_contacts');
  const [description, setDescription] = useState('Search contacts');
  const [bearerToken, setBearerToken] = useState('');
  const [schema, setSchema] = useState('{\n  "type": "object",\n  "properties": { "query": { "type": "string" } }\n}');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function refreshServers(id = gatewayId) {
    if (!id || !token) { setServers([]); setServerId(''); return; }
    const result = await call<{ servers: McpServer[] }>(`/v1/gateways/${id}/servers`, token);
    setServers(result.servers);
    setServerId((current) => result.servers.some((server) => server.id === current) ? current : result.servers[0]?.id ?? '');
  }
  async function refreshTools(id = serverId) {
    if (!gatewayId || !id || !token) { setTools([]); setToolId(''); return; }
    const result = await call<{ tools: Tool[] }>(`/v1/gateways/${gatewayId}/servers/${id}/tools`, token);
    setTools(result.tools);
    setToolId((current) => result.tools.some((tool) => tool.id === current) ? current : result.tools[0]?.id ?? '');
  }
  async function refreshVersions(id = toolId) {
    if (!gatewayId || !serverId || !id || !token) { setVersions([]); return; }
    setVersions((await call<{ versions: SchemaVersion[] }>(`/v1/gateways/${gatewayId}/servers/${serverId}/tools/${id}/schemas`, token)).versions);
  }
  useEffect(() => { setGatewayId((current) => gateways.some((item) => item.id === current) ? current : gateways[0]?.id ?? ''); }, [gateways]);
  useEffect(() => { setServerId(''); setTools([]); setToolId(''); setVersions([]); if (gatewayId) refreshServers(gatewayId).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Unable to load servers')); }, [gatewayId, token]);
  useEffect(() => { setToolId(''); setVersions([]); if (serverId) refreshTools(serverId).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Unable to load tools')); else setTools([]); }, [serverId, gatewayId, token]);
  useEffect(() => { if (toolId) refreshVersions(toolId).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Unable to load schema versions')); else setVersions([]); }, [toolId, serverId, gatewayId, token]);
  useEffect(() => { const selected = tools.find((tool) => tool.id === toolId); if (selected) setSchema(JSON.stringify(selected.inputSchema, null, 2)); }, [toolId, tools]);
  useEffect(() => { const selected = tools.find((tool) => tool.id === toolId); if (selected) setSchema(JSON.stringify(selected.inputSchema, null, 2)); }, [toolId, tools]);
  useEffect(() => { const selected = tools.find((tool) => tool.id === toolId); if (selected) setSchema(JSON.stringify(selected.inputSchema, null, 2)); }, [toolId, tools]);

  async function createServer(event: FormEvent) {
    event.preventDefault(); setError(''); setBusy(true);
    try { await call(`/v1/gateways/${gatewayId}/servers`, token, { method: 'POST', body: JSON.stringify({ name: serverName, slug: serverSlug, endpointUrl: endpoint, transport }) }); await refreshServers(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to register server'); }
    finally { setBusy(false); }
  }
  async function createTool(event: FormEvent) {
    event.preventDefault(); setError(''); setBusy(true);
    try { const inputSchema = JSON.parse(schema) as Record<string, unknown>; await call(`/v1/gateways/${gatewayId}/servers/${serverId}/tools`, token, { method: 'POST', body: JSON.stringify({ name: toolName, description, inputSchema }) }); await refreshTools(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to register tool; check the JSON schema'); }
    finally { setBusy(false); }
  }
  async function saveCredential(event: FormEvent) {
    event.preventDefault(); setError(''); setBusy(true);
    try {
      await call(`/v1/gateways/${gatewayId}/servers/${serverId}/credentials`, token, { method: 'PUT', body: JSON.stringify({ type: 'bearer', token: bearerToken }) });
      setBearerToken(''); await refreshServers();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to save upstream credential'); }
    finally { setBusy(false); }
  }
  async function removeCredential() {
    if (!window.confirm('Remove the stored upstream bearer credential?')) return;
    setError(''); setBusy(true);
    try { await call(`/v1/gateways/${gatewayId}/servers/${serverId}/credentials`, token, { method: 'DELETE' }); await refreshServers(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to remove upstream credential'); }
    finally { setBusy(false); }
  }
  async function deleteServer(server: McpServer) {
    if (!window.confirm(`Delete ${server.name} and its registered tools?`)) return;
    setError(''); setBusy(true);
    try { await call(`/v1/gateways/${gatewayId}/servers/${server.id}`, token, { method: 'DELETE' }); await refreshServers(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to delete server'); }
    finally { setBusy(false); }
  }
  async function deleteTool(tool: Tool) {
    if (!window.confirm(`Delete tool ${tool.name}? Its schema history will also be removed.`)) return;
    setError(''); setBusy(true);
    try { await call(`/v1/gateways/${gatewayId}/servers/${serverId}/tools/${tool.id}`, token, { method: 'DELETE' }); await refreshTools(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to delete tool'); }
    finally { setBusy(false); }
  }
  async function publishSchema(event: FormEvent) {
    event.preventDefault(); setError(''); setBusy(true);
    try { const nextSchema = JSON.parse(schema) as Record<string, unknown>; await call(`/v1/gateways/${gatewayId}/servers/${serverId}/tools/${toolId}/schemas`, token, { method: 'POST', body: JSON.stringify({ schema: nextSchema }) }); await refreshVersions(); await refreshTools(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to publish schema version'); }
    finally { setBusy(false); }
  }

  const selectedTool = tools.find((tool) => tool.id === toolId);
  return <section className="panel registry-panel">
    <div className="panel-head"><div><p className="eyebrow">MCP REGISTRY</p><h2>Servers and tools</h2></div><span className="count">{servers.length} servers · {tools.length} tools</span></div>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="registry-selectors"><label>Gateway<select value={gatewayId} onChange={(event) => setGatewayId(event.target.value)}><option value="">Choose a gateway</option>{gateways.map((gateway) => <option key={gateway.id} value={gateway.id}>{gateway.name}</option>)}</select></label><label>Server<select value={serverId} onChange={(event) => setServerId(event.target.value)}><option value="">Choose a server</option>{servers.map((server) => <option key={server.id} value={server.id}>{server.name}</option>)}</select></label></div>
    <div className="registry-columns">
      <div><h3>Register an MCP server</h3><form className="form" onSubmit={createServer}><label>Name<input value={serverName} onChange={(event) => setServerName(event.target.value)} required /></label><label>Slug<input value={serverSlug} onChange={(event) => setServerSlug(event.target.value)} pattern="[a-z0-9]+(?:-[a-z0-9]+)*" required /></label><label>Transport<select value={transport} onChange={(event) => setTransport(event.target.value as 'streamable-http' | 'sse')}><option value="streamable-http">Streamable HTTP</option><option value="sse">Server-Sent Events (legacy)</option></select></label><label>HTTPS endpoint<input type="url" value={endpoint} onChange={(event) => setEndpoint(event.target.value)} required /></label><button className="button primary" disabled={busy || !token || !gatewayId}>Register server</button></form></div>
      <div><h3>Register a tool</h3><form className="form" onSubmit={createTool}><label>Tool name<input value={toolName} onChange={(event) => setToolName(event.target.value)} required /></label><label>Description<input value={description} onChange={(event) => setDescription(event.target.value)} /></label><label>JSON input schema<textarea rows={6} value={schema} onChange={(event) => setSchema(event.target.value)} required /></label><button className="button primary" disabled={busy || !token || !serverId}>Register tool</button></form></div>
    </div>
    <div className="items"><h3>Registered servers</h3>{servers.map((server) => <div className="item" key={server.id}><div><b>{server.name}</b><code>{server.slug} · {server.transport}</code><small>{server.endpointUrl ?? 'No endpoint'}</small></div><div className="item-actions"><span className="tag">{server.status}</span><button className="button danger" disabled={busy} onClick={() => void deleteServer(server)}>Delete</button></div></div>)}{servers.length === 0 && <p className="muted">Register a server under a gateway to catalogue its tools.</p>}</div>
    <div className="items"><h3>Registered tools</h3>{tools.map((tool) => <div className="item" key={tool.id}><div><b>{tool.name}</b><small>{tool.description ?? 'No description'}</small></div><div className="item-actions"><span className="tag">{tool.enabled ? 'Enabled' : 'Disabled'}</span><button className="button danger" disabled={busy} onClick={() => void deleteTool(tool)}>Delete</button></div></div>)}{serverId && tools.length === 0 && <p className="muted">No tools registered on this server.</p>}</div>
    {serverId && <div className="schema-history"><div className="panel-head"><div><p className="eyebrow">UPSTREAM AUTHENTICATION</p><h3>Server bearer credential</h3></div><span className="tag">{servers.find((server) => server.id === serverId)?.hasCredential ? 'Configured' : 'Not configured'}</span></div><form className="form credential-form" onSubmit={saveCredential}><label>Bearer token<input type="password" value={bearerToken} onChange={(event) => setBearerToken(event.target.value)} autoComplete="new-password" placeholder="Enter upstream bearer token" required maxLength={4096} /></label><div className="item-actions"><button className="button primary" disabled={busy || !token || !bearerToken.trim()}>Save encrypted credential</button>{servers.find((server) => server.id === serverId)?.hasCredential && <button type="button" className="button danger" disabled={busy} onClick={() => void removeCredential()}>Remove credential</button>}</div><small className="muted">The token is encrypted before storage and is never returned by the API. Configure the same encryption key on the API and MCP gateway services.</small></form></div>}
    {selectedTool && <div className="schema-history"><div className="panel-head"><div><p className="eyebrow">VERSION CONTROL</p><h3>{selectedTool.name} · input schema</h3></div><span className="count">{versions.length} versions</span></div><form className="form" onSubmit={publishSchema}><label>Publish a new schema version<textarea rows={7} value={schema} onChange={(event) => setSchema(event.target.value)} required /></label><button className="button primary" disabled={busy || !token}>Publish schema version</button></form><div className="items">{versions.map((version) => <details className="version" key={version.id}><summary><b>Version {version.version}</b><span className="tag">{version.isActive ? 'Active' : 'Archived'}</span><small>{new Date(version.createdAt).toLocaleString()}</small></summary><pre>{JSON.stringify(version.schema, null, 2)}</pre></details>)}{versions.length === 0 && <p className="muted">No schema history available.</p>}</div></div>}
  </section>;
}
