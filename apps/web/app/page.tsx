'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { RegistryPanel } from './registry-panel';
import { AuditPanel } from './audit-panel';

type User = { id: string; email: string; name: string | null };
type ApiKey = { id: string; name: string; keyPrefix: string; scopes: string[] };
type Gateway = { id: string; name: string; slug: string; status: string };
const API = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000').replace(/\/$/, '');

async function request<T>(path: string, options: RequestInit = {}, token?: string): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body) headers.set('Content-Type', 'application/json');
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const response = await fetch(`${API}${path}`, { ...options, headers, credentials: 'include' });
  const data = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(data.error ?? `Request failed (${response.status})`);
  return data;
}

export default function HomePage() {
  const [user, setUser] = useState<User | null>(null);
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [gateways, setGateways] = useState<Gateway[]>([]);
  const [keyName, setKeyName] = useState('My automation');
  const [scopes, setScopes] = useState('gateways:read,gateways:write,servers:read,servers:write,tools:read,tools:write,audit:read,mcp:connect');
  const [token, setToken] = useState('');
  const [newToken, setNewToken] = useState('');
  const [gatewayName, setGatewayName] = useState('My gateway');
  const [gatewaySlug, setGatewaySlug] = useState('my-gateway');
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function loadKeys() { setKeys((await request<{ apiKeys: ApiKey[] }>('/api-keys')).apiKeys); }
  async function loadGateways(value = token) { if (value) setGateways((await request<{ gateways: Gateway[] }>('/v1/gateways', {}, value)).gateways); }

  useEffect(() => {
    let mounted = true;
    request<{ user: User }>('/auth/me').then(async (result) => { if (mounted) { setUser(result.user); await loadKeys(); } }).catch(() => undefined).finally(() => { if (mounted) setBusy(false); });
    return () => { mounted = false; };
  }, []);
  useEffect(() => { if (token) loadGateways(token).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Unable to load gateways')); }, [token]);

  async function authenticate(event: FormEvent) {
    event.preventDefault(); setError(''); setMessage('');
    try {
      const result = await request<{ user: User }>(`/auth/${mode}`, { method: 'POST', body: JSON.stringify({ email, password, ...(mode === 'register' ? { name } : {}) }) });
      setUser(result.user); setPassword(''); await loadKeys(); setMessage(mode === 'register' ? 'Account created.' : 'Signed in.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Authentication failed'); }
  }
  async function logout() {
    await request('/auth/logout', { method: 'POST' }); setUser(null); setKeys([]); setGateways([]); setToken(''); setNewToken('');
  }
  async function createKey(event: FormEvent) {
    event.preventDefault(); setError('');
    try {
      const result = await request<{ apiKey: ApiKey & { token: string } }>('/api-keys', { method: 'POST', body: JSON.stringify({ name: keyName, scopes: scopes.split(',').map((item) => item.trim()).filter(Boolean) }) });
      setNewToken(result.apiKey.token); setToken(result.apiKey.token); await loadKeys(); setMessage('Copy the API key now. It will not be displayed again.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to create key'); }
  }
  async function revokeKey(id: string) { try { await request(`/api-keys/${id}`, { method: 'DELETE' }); await loadKeys(); } catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to revoke key'); } }
  async function createGateway(event: FormEvent) {
    event.preventDefault(); setError('');
    try { await request('/v1/gateways', { method: 'POST', body: JSON.stringify({ name: gatewayName, slug: gatewaySlug }) }, token); await loadGateways(); setMessage('Gateway created.'); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to create gateway'); }
  }
  async function deleteGateway(gateway: Gateway) {
    if (!window.confirm(`Delete gateway ${gateway.name} and all its registered resources?`)) return;
    setError('');
    try { await request(`/v1/gateways/${gateway.id}`, { method: 'DELETE' }, token); await loadGateways(); setMessage('Gateway deleted.'); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to delete gateway'); }
  }

  if (busy) return <main className="shell"><p className="muted">Loading MKConnect…</p></main>;
  return <main className="shell">
    <header className="topbar"><a className="brand" href="/">MK<span>Connect</span></a><span className="status">● Control plane</span>{user && <button className="button quiet" onClick={() => void logout()}>Sign out</button>}</header>
    <section className="hero"><div><p className="eyebrow">INTEGRATION CONTROL PLANE</p><h1>Connect services.<br/><span>Govern every tool.</span></h1><p className="muted">Manage credentials, gateways, MCP servers, and tool catalogs from one workspace.</p></div><div className="mark">MK</div></section>
    {message && <p className="notice">{message}</p>}{error && <p className="error">{error}</p>}
    {!user ? <section className="panel auth"><div className="panel-head"><div><p className="eyebrow">ACCOUNT</p><h2>{mode === 'login' ? 'Welcome back' : 'Create your workspace'}</h2></div><div><button className="tab" onClick={() => setMode('login')}>Sign in</button><button className="tab" onClick={() => setMode('register')}>Register</button></div></div><form onSubmit={authenticate} className="form">
      {mode === 'register' && <label>Name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={120}/></label>}
      <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email"/></label>
      <label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={mode === 'register' ? 12 : 1} autoComplete={mode === 'register' ? 'new-password' : 'current-password'}/></label>
      <button className="button primary">{mode === 'login' ? 'Sign in' : 'Create account'}</button></form></section> : <>
      <section className="welcome"><div><p className="eyebrow">SIGNED IN AS</p><h2>{user.name || user.email}</h2><p className="muted">{user.email}</p></div><div className="metric"><strong>{keys.length}</strong><span>Active keys</span></div><div className="metric"><strong>{gateways.length}</strong><span>Gateways</span></div></section>
      <section className="columns">
        <div className="panel"><div className="panel-head"><div><p className="eyebrow">CREDENTIALS</p><h2>API keys</h2></div><span className="count">{keys.length}</span></div>
          <form onSubmit={createKey} className="form"><label>Key name<input value={keyName} onChange={(e) => setKeyName(e.target.value)} required maxLength={100}/></label><label>Scopes <small>Comma-separated permissions</small><textarea rows={3} value={scopes} onChange={(e) => setScopes(e.target.value)}/></label><button className="button primary">Generate API key</button></form>
          {newToken && <div className="secret"><b>Copy your new key now</b><code>{newToken}</code><button className="button quiet" onClick={() => void navigator.clipboard.writeText(newToken)}>Copy key</button></div>}
          <div className="items">{keys.map((key) => <div className="item" key={key.id}><div><b>{key.name}</b><code>{key.keyPrefix}••••</code><small>{key.scopes.join(', ') || 'No scopes'}</small></div><button className="button danger" onClick={() => void revokeKey(key.id)}>Revoke</button></div>)}{!keys.length && <p className="muted">No API keys yet.</p>}</div>
        </div>
        <div className="panel"><div className="panel-head"><div><p className="eyebrow">GATEWAY REGISTRY</p><h2>Gateways</h2></div><span className="count">{gateways.length}</span></div>
          <label className="token-label">Bearer API key<input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Paste a key or generate one" autoComplete="off"/></label>
          <form onSubmit={createGateway} className="form gateway-form"><label>Gateway name<input value={gatewayName} onChange={(e) => setGatewayName(e.target.value)} required maxLength={120}/></label><label>Slug<input value={gatewaySlug} onChange={(e) => setGatewaySlug(e.target.value)} required pattern="[a-z0-9]+(?:-[a-z0-9]+)*" maxLength={80}/></label><button className="button primary" disabled={!token}>Create gateway</button></form>
          <div className="items">{gateways.map((gateway) => <div className="item" key={gateway.id}><div><b>{gateway.name}</b><code>/{gateway.slug}</code><small>{gateway.status}</small></div><div className="item-actions"><span className="tag">MCP</span><button className="button danger" onClick={() => void deleteGateway(gateway)}>Delete</button></div></div>)}{!gateways.length && <p className="muted">Use a key with gateway permissions to load your gateways.</p>}</div>
        </div>
      </section>
      <RegistryPanel token={token} gateways={gateways} />
      <AuditPanel token={token} />
    </>}
    <footer><span>MKConnect · Multi-tenant integration platform</span><span>API: {API}</span></footer>
  </main>;
}
