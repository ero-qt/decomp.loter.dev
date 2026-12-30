import { CanceledError } from '#contract/reply';
import type { EventEmitter, Uri } from 'vscode';
import type { ReadDocument } from '../files/files';
import { vscode } from '../start/api';
import { symbolsViewId } from '../start/config';

/**
 * The time to wait before a document changes after its open, because the workbench drops a change of a document that it
 * still opens.
 */
export const readAgainDelayMs = 100;

// rejects at once when the signal aborts because a caller that gives up doesn't wait for the end of a read that others
// share
function untilAborted<Value>(promise: Promise<Value>, signal?: AbortSignal): Promise<Value> {
    return new Promise((resolve, reject) => {
        const abort = () => reject(new CanceledError('The read was canceled.'));
        signal?.addEventListener('abort', abort, { once: true });
        promise.then(resolve, reject).finally(() => signal?.removeEventListener('abort', abort));
    });
}

/** A running or finished read, which all callers for the same document share. */
export interface DocumentRead {
    read: Promise<ReadDocument>;
    controller: AbortController;
    /** The count of callers that wait for the read and that `forget` doesn't cancel the read for. */
    waiters: number;
    /** Whether the document closed, so nobody shows the read's text. */
    isClosed: boolean;
    /** Whether the read ended, with a document or an error. */
    isSettled: boolean;
}

/** Reads each document once for all its callers and cancels a read without a caller. */
export class DocumentReads {
    // document's URI -> the document's read
    private readonly documents = new Map<string, DocumentRead>();
    private pendingReads = 0;
    private endProgress = () => {};

    /**
     * Fires `changedDocument` with a document whose text the workbench has to ask for again. `readDocument` rejects for
     * a document without an open file.
     */
    constructor(
        private readonly changedDocument: EventEmitter<Uri>,
        private readonly readDocument: (uri: Uri, signal: AbortSignal) => Promise<ReadDocument>,
    ) {}

    /** The URIs of the documents with a read, in a copy because a fired change starts a read at once. */
    get uris(): string[] {
        return [...this.documents.keys()];
    }

    /** Returns whether a document's read still runs. */
    isRunning(uri: Uri): boolean {
        return this.documents.get(uri.toString())?.isSettled === false;
    }

    /** Starts reading a document, or returns the read that an earlier caller started. */
    start(uri: Uri): DocumentRead {
        let document = this.documents.get(uri.toString());
        if (!document) {
            const controller = new AbortController();
            const read = this.readDocument(uri, controller.signal);
            document = { read, controller, waiters: 0, isClosed: false, isSettled: false };
            this.documents.set(uri.toString(), document);
            this.followRead(read, uri, document);
        }

        return document;
    }

    // reads a document that the engine wrote in part again, because the engine writes the rest meanwhile, unless the
    // document closed or changed, with the read started before the workbench asks for the document, so the progress
    // strip runs on from read to read
    private readAgain(uri: Uri, document: DocumentRead) {
        if (this.documents.get(uri.toString()) === document && !document.isClosed) {
            this.forget(uri.toString());
            this.start(uri);
            this.changedDocument.fire(uri);
        }
    }

    // runs the Symbols view's progress strip while any read is pending, because a document's tab is empty or shows the
    // text of the read before until the document's read ends, and until the next read of a document that the engine
    // wrote in part starts
    private followRead(read: Promise<ReadDocument>, uri: Uri, document: DocumentRead) {
        if (this.pendingReads++ === 0) {
            const { promise, resolve } = Promise.withResolvers<void>();
            this.endProgress = resolve;
            void vscode.window.withProgress({ location: { viewId: symbolsViewId } }, () => promise);
        }

        const settle = () => (document.isSettled = true);
        void read.then(settle, settle);

        const end = () => {
            if (--this.pendingReads === 0) {
                this.endProgress();
            }
        };
        void read.then(({ isPartial }) => {
            if (!isPartial) {
                end();
                return;
            }

            setTimeout(() => {
                this.readAgain(uri, document);
                end();
            }, readAgainDelayMs);
        }, end);
    }

    /** Drops a document's read, so the next caller reads the document again. */
    forget(uri: string, isClosed = false) {
        const document = this.documents.get(uri);
        if (document) {
            this.documents.delete(uri);
            document.isClosed = isClosed;
            this.cancelUnwaited(uri, document);
        }
    }

    // cancels a dropped read that no caller waits for because the engine would otherwise keep writing a document that
    // nobody shows
    private cancelUnwaited(uri: string, document: DocumentRead) {
        if (document.waiters === 0 && this.documents.get(uri) !== document) {
            document.controller.abort();
        }
    }

    /**
     * Waits for a document's read until the signal aborts. Reads the document again when a dropped read got canceled,
     * because the caller still needs the document.
     */
    async wait(uri: Uri, signal?: AbortSignal): Promise<ReadDocument> {
        for (;;) {
            if (signal?.aborted) {
                throw new CanceledError('The read was canceled.');
            }

            const document = this.start(uri);
            document.waiters++;
            try {
                return await untilAborted(document.read, signal);
            } catch (error) {
                if (!(error instanceof CanceledError) || signal?.aborted) {
                    throw error;
                }
            } finally {
                document.waiters--;
                this.cancelUnwaited(uri.toString(), document);
            }
        }
    }

    /**
     * Drops a failed read and refreshes a document without a read, because the workbench keeps a document's text after
     * its tab closes.
     */
    async refresh(uri: Uri) {
        const document = this.documents.get(uri.toString());
        if (!document || !(await document.read.then(() => true, () => false))) {
            this.forget(uri.toString());
            this.changedDocument.fire(uri);
        }
    }
}
