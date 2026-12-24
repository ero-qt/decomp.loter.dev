import { serveEngine } from '#contract/serve';
import { createLuaHandlers } from './handlers';

serveEngine(self, createLuaHandlers());
