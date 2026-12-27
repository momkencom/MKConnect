import { z } from 'zod';

export const idSchema = z.uuid();
export const emailSchema = z.email().max(320);
export const apiKeyScopeSchema = z.string().min(1).max(128);
export const createApiKeySchema = z.object({ name: z.string().trim().min(1).max(100), scopes: z.array(apiKeyScopeSchema).default([]), expiresAt: z.iso.datetime().optional() });
export const createGatewaySchema = z.object({ name: z.string().trim().min(1).max(120), slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(80) });
export const createMcpServerSchema = z.object({
  name: z.string().trim().min(1).max(120),
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(80),
  endpointUrl: z.string().url().optional(),
  transport: z.enum(['streamable-http', 'sse']).default('streamable-http'),
}).superRefine((input, context) => {
  if (!input.endpointUrl) {
    context.addIssue({ code: 'custom', path: ['endpointUrl'], message: 'An HTTPS endpoint URL is required for HTTP-based MCP servers' });
  }
  if (input.endpointUrl) {
    const endpoint = new URL(input.endpointUrl);
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || (endpoint.port && endpoint.port !== '443')) {
      context.addIssue({ code: 'custom', path: ['endpointUrl'], message: 'Only credential-free HTTPS endpoints on port 443 are supported' });
    }
  }
});
export const createToolSchema = z.object({ name: z.string().trim().min(1).max(128), description: z.string().max(2000).optional(), inputSchema: z.record(z.string(), z.unknown()).default({}) });
export const createToolSchemaVersionSchema = z.object({ schema: z.record(z.string(), z.unknown()) });
export type CreateApiKeyInput = z.infer<typeof createApiKeySchema>;
export type CreateGatewayInput = z.infer<typeof createGatewaySchema>;
export type CreateMcpServerInput = z.infer<typeof createMcpServerSchema>;
export type CreateToolInput = z.infer<typeof createToolSchema>;
export type CreateToolSchemaVersionInput = z.infer<typeof createToolSchemaVersionSchema>;
