import { existsSync } from 'node:fs';
import { configFromEnv, describeLLM } from './config/env';
import { llmGate } from './ai/llm/gate';
import { GameServer } from './GameServer';
import { createHttpServer } from './http';
import { Store } from './store/Store';

// secrets live in the environment or in .env.local next to the server, never in the client build
for (const file of ['.env.local', '.env']) if (existsSync(file)) process.loadEnvFile(file);

const config = configFromEnv(process.env);
llmGate.limit = config.llmConcurrency;
function openStore(): Store {
  try {
    return new Store(config.database);
  } catch (e) {
    console.error(`[server] cannot open the database ${config.database} (user id ${process.getuid?.()} must be able to write to its folder): ${(e as Error).message}`);
    process.exit(1);
  }
}
const store = openStore();
const game = new GameServer({ store, llm: config.llm, maxMatches: config.maxMatches });
const { http, stop: disconnect } = createHttpServer(game, config);

let last = performance.now();
const clock = setInterval(() => {
  const now = performance.now();
  game.update((now - last) / 1000);
  last = now;
}, 50);

http.on('error', e => {
  console.error(`[server] ${e.message}`);
  process.exit(1);
});
http.listen(config.port, config.host, () => {
  console.log(`[server] http://localhost:${config.port}`);
  console.log(`[server] ${describeLLM(config.llm)}`);
});

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  console.log('[server] stopping');
  clearInterval(clock);
  await disconnect();
  store.close();
  process.exit(0);
}
// a stray failed promise must not end everybody's match
process.on('unhandledRejection', e => console.error('[server] unhandled rejection', e));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
