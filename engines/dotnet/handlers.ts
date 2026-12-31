import type { Document } from '#contract/document';
import type { Description, Listing, StringUse } from '#contract/engine';
import { ok, unwrap } from '#contract/reply';
import { defaultMemberOrder } from '#contract/rows';
import type { EngineHandlers } from '#contract/serve';
import { readInt32s, readReply, readVoidReply } from '../shared/dotnet/replies';
import { loadExportsOnce, setMemberOrder } from '../shared/dotnet/runtime';
import { hasCliHeader } from '../shared/pe';
import { createRefusals, refuseEngineErrors } from '../shared/refusals';
import manifest from './manifest.json' with { type: 'json' };
import type { DotnetExports, DotnetRuntime } from './runtime';

// the views whose documents the engine writes
const views = manifest.views.map(view => view.id);
// the largest file that the engine opens, because the decompiler keeps the whole file in wasm memory and its type
// system takes a few times the file's size there
const maxFileBytes = 256 * 1024 * 1024;
const refusals = createRefusals('.NET');

// the listing as the C# export writes it, with the values in base64
type ListingReply = Omit<Listing, 'values'> & { values: string };

// the document as the C# export writes it, with the tokens in base64
type DocumentReply = Omit<Document, 'tokens'> & { tokens: string };

type Settings = Record<keyof typeof manifest.settings.properties, boolean>;

const defaultSettings = Object.fromEntries(
    Object.entries(manifest.settings.properties).map(([name, setting]) => [name, setting.default]),
) as Settings;

/**
 * Returns the .NET engine's handlers, which load the runtime with the first call that needs it, because `claims` then
 * only reads the file's headers. The handlers start with an empty runtime and the default settings because `dotnet.js`
 * loads once in a process.
 */
export function createDotnetHandlers(loadRuntime: () => Promise<DotnetRuntime>): EngineHandlers {
    const loadExports = loadExportsOnce(loadRuntime, '.NET');
    let settings = defaultSettings;
    // the settings that the runtime got last
    let usedSettings: Settings | undefined;
    setMemberOrder(defaultMemberOrder);

    // gives the runtime changed settings right before the next call because `configure` doesn't load the runtime
    async function useExports(): Promise<DotnetExports> {
        const exports = await loadExports();
        if (usedSettings !== settings) {
            usedSettings = settings;
            exports.Configure(
                settings.asyncAwait,
                settings.yieldReturn,
                settings.anonymousMethods,
                settings.queryExpressions,
                settings.alwaysUseBraces,
                settings.alwaysQualifyMemberReferences,
                settings.alwaysShowEnumMemberValues,
            );
        }

        return exports;
    }

    // cancels the export's call once the signal aborts, which the call sees at its next check, and throws the abort's
    // error for a call that stopped after the abort
    async function callExport(signal: AbortSignal, call: (exports: DotnetExports) => Promise<string>): Promise<string> {
        const exports = await useExports();
        signal.throwIfAborted();

        const cancel = () => exports.Cancel();
        signal.addEventListener('abort', cancel);
        try {
            return await call(exports);
        } catch (error) {
            signal.throwIfAborted();
            throw error;
        } finally {
            signal.removeEventListener('abort', cancel);
        }
    }

    return refuseEngineErrors({
        async claims(_, file) {
            return ok(await hasCliHeader(file));
        },
        async open(fileId, name, file) {
            if (file.size > maxFileBytes) {
                return refusals.largeFile(name, maxFileBytes);
            }

            return readVoidReply((await useExports()).Open(fileId, name, await file.bytes()));
        },
        async close(fileId) {
            return readVoidReply((await useExports()).Close(fileId));
        },
        provide() {
            return refusals.otherFile();
        },
        configure({ memberOrder, ...values }) {
            if (memberOrder) {
                setMemberOrder(memberOrder);
            }

            settings = { ...settings, ...values };

            return ok(undefined);
        },
        async list(fileId, signal) {
            const listing = unwrap(readReply<ListingReply>(await callExport(signal, exports => exports.List(fileId))));

            return ok({ ...listing, values: readInt32s(listing.values) });
        },
        async read(fileId, key, view, signal) {
            if (!views.includes(view)) {
                return refusals.view(view);
            }

            const reply = await callExport(signal, exports => (view === 'il' ? exports.ReadIl(fileId, key) : exports.ReadCSharp(fileId, key)));
            const document = unwrap(readReply<DocumentReply>(reply));

            return ok({ ...document, tokens: readInt32s(document.tokens) });
        },
        async describe(target, view) {
            if (!views.includes(view)) {
                return refusals.view(view);
            }

            return readReply<Description | null>((await useExports()).Describe(target, view));
        },
        async resolve(target) {
            return readReply<string | null>((await useExports()).Resolve(target));
        },
        // leaves the places of the uses to the page, which finds them in the users' documents, because the engine would
        // decompile each user for them in a call that can't be canceled
        async findReferences(target, view, signal) {
            if (!views.includes(view)) {
                return refusals.view(view);
            }

            const users = unwrap(readReply<string[]>(await callExport(signal, exports => exports.FindUsers(target))));

            return ok(users.map(user => ({ user, ranges: null })));
        },
        async listStrings(fileId, signal) {
            return readReply<StringUse[]>(await callExport(signal, exports => exports.ListStrings(fileId)));
        },
    });
}
