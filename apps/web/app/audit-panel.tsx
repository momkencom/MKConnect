'use client';

import { useEffect, useState } from 'react';

type AuditEvent = { id: string; action: string; resourceType: string; resourceId: string | null; metadata: Record<string, unknown>; createdAt: string };
const API = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000').replace(/\/$/, '');

export function AuditPanel({ token }: { token: string }) {
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  async function refresh() {
    if (!token) { setEvents([]); return; }
    setLoading(true); setError('');
    try {
      const response = await fetch(`${API}/v1/audit-logs?limit=50`, { headers: { Authorization: `Bearer ${token}` }, credentials: 'include' });
      const result = await response.json() as { events?: AuditEvent[]; error?: string };
      if (!response.ok) throw new Error(result.error ?? `Request failed (${response.status})`);
      setEvents(result.events ?? []);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to load audit events'); }
    finally { setLoading(false); }
  }
  useEffect(() => { void refresh(); }, [token]);
  return <section className="panel audit-panel"><div className="panel-head"><div><p className="eyebrow">GOVERNANCE</p><h2>Audit activity</h2></div><button className="button quiet" onClick={() => void refresh()} disabled={!token || loading}>{loading ? 'Refreshing…' : 'Refresh'}</button></div>
    {error && <p className="error" role="alert">{error}</p>}
    {!token && <p className="muted">Enter a bearer API key with the audit:read scope to inspect workspace activity.</p>}
    {token && !error && events.length === 0 && !loading && <p className="muted">No audit events recorded yet.</p>}
    <div className="items">{events.map((event) => <article className="audit-event" key={event.id}><div><b>{event.action}</b><small>{event.resourceType}{event.resourceId ? ` · ${event.resourceId}` : ''}</small></div><time dateTime={event.createdAt}>{new Date(event.createdAt).toLocaleString()}</time></article>)}</div>
  </section>;
}
