import { expect, test } from 'bun:test';
import { waitAtMost } from './waiting';

const signal = new AbortController().signal;
const pending = new Promise<never>(() => {});

test('waitAtMost waits until the promise or the time ends and rejects with the error of the promise', async () => {
    await waitAtMost(Promise.resolve(), 60000, signal);
    await waitAtMost(pending, 1, signal);
    await expect(waitAtMost(Promise.reject(new Error('failed')), 60000, signal)).rejects.toThrow('failed');
});

test('waitAtMost throws once the signal aborts and handles the error that the promise rejects with later', async () => {
    const controller = new AbortController();
    const { promise, reject } = Promise.withResolvers<void>();
    const waited = waitAtMost(promise, 60000, controller.signal);
    controller.abort();
    await expect(waited).rejects.toThrow('aborted');
    await expect(waitAtMost(promise, 60000, controller.signal)).rejects.toThrow('aborted');

    // fails the test as an unhandled error without a handler
    reject(new Error('late'));
    await Bun.sleep(1);
});
