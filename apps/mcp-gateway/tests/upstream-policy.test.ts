import { describe, expect, it } from 'vitest';
import { getAllowedUpstreamUrl } from '../src/upstream-policy';

describe('MCP upstream egress policy', () => {
  const allowed = new Set(['mcp.example.com']);

  it('allows HTTPS on the exact operator-allowlisted hostname', () => {
    expect(getAllowedUpstreamUrl('https://mcp.example.com/mcp', allowed)?.href).toBe('https://mcp.example.com/mcp');
  });

  it('rejects unlisted hosts, cleartext HTTP, credentials, and nonstandard ports', () => {
    expect(getAllowedUpstreamUrl('https://other.example.com/mcp', allowed)).toBeUndefined();
    expect(getAllowedUpstreamUrl('http://mcp.example.com/mcp', allowed)).toBeUndefined();
    expect(getAllowedUpstreamUrl('https://user:pass@mcp.example.com/mcp', allowed)).toBeUndefined();
    expect(getAllowedUpstreamUrl('https://mcp.example.com:8443/mcp', allowed)).toBeUndefined();
  });

  it('rejects local and malformed endpoints even if mistakenly allowlisted', () => {
    expect(getAllowedUpstreamUrl('https://service.local/mcp', new Set(['service.local']))).toBeUndefined();
    expect(getAllowedUpstreamUrl('https://127.0.0.1/mcp', new Set(['127.0.0.1']))).toBeUndefined();
    expect(getAllowedUpstreamUrl('not a URL', allowed)).toBeUndefined();
  });
});
