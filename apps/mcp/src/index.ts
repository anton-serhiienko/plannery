import { env } from 'cloudflare:workers';
import { createApp } from './app';
import { parseConfig } from './config';

const app = createApp(parseConfig(env as unknown as Record<string, unknown>));

export default {
  fetch(request): Promise<Response> {
    return app.fetch(request);
  },
} satisfies ExportedHandler<Env>;
