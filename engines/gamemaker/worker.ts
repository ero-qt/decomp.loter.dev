import { serveEngine } from '#contract/serve';
import { createGameMakerHandlers } from './handlers';
import { type GameMakerRuntime, loadRuntime } from './runtime';

// points at the runtime's files beside the worker, which the worker loads with the first game
const dotnetUrl = new URL('./_framework/dotnet.js', import.meta.url).href;
let runtime: GameMakerRuntime | undefined;

async function loadSiteRuntime(): Promise<GameMakerRuntime> {
    runtime = await loadRuntime(dotnetUrl);

    return runtime;
}

serveEngine(self, createGameMakerHandlers(loadSiteRuntime), () => runtime?.readMemoryBytes() ?? 0);
