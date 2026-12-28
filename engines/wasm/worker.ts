import { serveEngine } from '#contract/serve';
import { createWasmHandlers } from './handlers';

serveEngine(self, createWasmHandlers());
