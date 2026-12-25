import { join } from 'node:path';
import { buildFixture } from './fixture/build';

let fixtureBuild: Promise<string> | undefined;

/** Reads a module of the fixture, like `shapes.wasm`, and builds the fixture first when its source changed. */
export async function readFixture(name: string): Promise<File> {
    fixtureBuild ??= buildFixture();
    const folder = await fixtureBuild;

    return new File([await Bun.file(join(folder, name)).bytes()], name);
}
