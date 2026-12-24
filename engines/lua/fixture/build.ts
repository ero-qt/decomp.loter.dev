import { renameSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildStamped, findTool, requireTool } from '../../shared/testing';

const sourceFolder = fileURLToPath(new URL('src/', import.meta.url));
const sourceName = 'shapes.lua';
const script = fileURLToPath(import.meta.url);

// compiler's name -> what to install for it
const compilers = { 'luac5.1': 'Lua 5.1', 'luac5.4': 'Lua 5.4', luajit: 'LuaJIT' };

type Command = [compiler: keyof typeof compilers, ...args: string[]];

// output's name -> the command that compiles a source to it
const commands: Record<string, (source: string, output: string) => Command> = {
    'shapes.luac': (source, output) => ['luac5.1', '-o', output, source],
    'shapes-stripped.luac': (source, output) => ['luac5.1', '-s', '-o', output, source],
    'shapes-5.4.luac': (source, output) => ['luac5.4', '-o', output, source],
    'shapes-jit.luac': (source, output) => ['luajit', '-bg', source, output],
    'shapes-jit-stripped.luac': (source, output) => ['luajit', '-bs', source, output],
};

/** Returns the command that compiles a Lua source like the fixture's file of that name. Throws without the compiler. */
export function findCompileCommand(name: string, source: string, output: string): string[] {
    const [compiler, ...args] = commands[name](source, output);

    return [requireTool([compiler], compilers[compiler], `build the Lua fixture with ${compiler}`, 'LUA_TOOLS'), ...args];
}

// returns the versions of the 3 compilers, or `undefined` when one of them is missing
function readVersions(): string | undefined {
    const paths = Object.keys(compilers).map(name => findTool([name], 'LUA_TOOLS'));

    return paths.every(path => path !== undefined)
        ? paths.map(path => Bun.spawnSync([path, '-v']).stdout.toString().trim()).join('\n')
        : undefined;
}

// compiles in the source's folder because the compilers write the path from the command into the bytecode, and renames
// the finished file into place because a test file that reads it then never sees half a file
function compile(output: string, name: string) {
    const path = join(output, name);
    const command = findCompileCommand(name, sourceName, `${path}.part`);
    const { exitCode, stderr } = Bun.spawnSync(command, { cwd: sourceFolder });
    if (exitCode !== 0) {
        throw new Error(`${command[0]} failed for ${name}: ${stderr.toString()}`);
    }

    renameSync(`${path}.part`, path);
}

/**
 * Builds the fixture's files into the output folder from `shapes.lua` with Lua 5.1, Lua 5.4 and LuaJIT, unless the
 * stamp of their build matches the source, this script and the compilers. Keeps the files of any compilers when one of
 * the compilers is missing.
 */
export async function buildFixture(output: string): Promise<void> {
    const outputs = Object.keys(commands);

    await buildStamped({
        folder: output,
        inputs: [join(sourceFolder, sourceName), script],
        toolVersion: readVersions(),
        outputs,
        async build() {
            for (const name of outputs) {
                compile(output, name);
            }
        },
    });
}
