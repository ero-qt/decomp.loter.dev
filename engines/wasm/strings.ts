import type { StringUse } from '#contract/engine';
import { capStrings } from '../shared/limits';
import type { WasmModule } from './module';

// the fewest characters of a text that the engine lists, because shorter runs of printable bytes are mostly numbers
const minLength = 4;
// splits at control characters and at the replacement character of bytes that aren't UTF-8
const separators = /[\u0000-\u001f\u007f-\u009f�]+/;

/** Lists the UTF-8 texts of at least 4 characters in the module's data segments, without users. */
export function listStrings({ entries }: WasmModule): StringUse[] {
    const decoder = new TextDecoder();
    const texts = entries.data.flatMap(segment => decoder.decode(segment.data).split(separators));

    return capStrings(texts.filter(text => [...text].length >= minLength).map(text => ({ text, user: null })));
}
