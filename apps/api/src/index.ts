import { Hono } from 'hono';
const app = new Hono();
app.get('/health', (c) => c.json({ status: 'ok', service: 'api' }));
export default { port: Number(process.env.API_PORT ?? 4000), fetch: app.fetch };
