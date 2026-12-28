import { expect, test } from 'bun:test';
import { EngineError, failed, ok, readErrorText, unwrap } from './reply';

test('unwrap returns the value of a reply, also a null', () => {
    expect(unwrap(ok(3))).toBe(3);
    expect(unwrap(ok(null))).toBeNull();
});

test('unwrap throws the error text of a failed reply as an engine error', () => {
    expect(() => unwrap(failed("a.dll isn't an assembly"))).toThrow(new EngineError("a.dll isn't an assembly"));
});

test("readErrorText returns the message of an error and of an object that isn't an error", () => {
    expect(readErrorText(new RangeError('Invalid array length'))).toBe('Invalid array length');
    expect(readErrorText(new Error(''))).toBe('');
    expect(readErrorText({ name: 'ExitStatus', message: 'Program terminated with exit(1)' })).toBe('Program terminated with exit(1)');
    expect(readErrorText({ message: 404 })).toBe('404');
});

test('readErrorText returns the text of a thrown value without a message', () => {
    expect(['out of memory', '', 404, null, undefined].map(readErrorText)).toEqual(['out of memory', '', '404', 'null', 'undefined']);
    expect(readErrorText({ toString: () => 'java.lang.Error' })).toBe('java.lang.Error');
});
