import { serveEngine } from '#contract/serve';
import { createWorkerStarter } from '../shared/part-worker';
import { createLuaHandlers } from './handlers';

serveEngine(self, createLuaHandlers(createWorkerStarter(new URL('part-worker.js', import.meta.url))));
