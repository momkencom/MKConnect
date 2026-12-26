/** MCP gateway bootstrap. Transport and authentication wiring are added in the gateway implementation phase. */
export const service = 'mcp-gateway';
export const port = Number(process.env.MCP_GATEWAY_PORT ?? 4100);
