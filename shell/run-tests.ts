import { Glob } from 'bun';

const suffix = Bun.argv[2] ?? 'test';
// leaves out the submodules in engines/native/vendor, whose tests belong to their own projects
const paths = (await Array.fromAsync(new Glob(`{contract,engines,host,release,shell}/**/*.${suffix}.ts`).scan()))
    .filter(path => !path.startsWith('engines/native/vendor/'))
    .sort();
// runs these files one after the other because the engines' tests build their fixtures into shared folders, and each in
// its own process because a file's browser and rows then free their memory before the next file starts
const runs = paths.filter(path => suffix !== 'test' || !path.startsWith('shell/')).map(path => [`./${path}`]);
if (suffix === 'test') {
    // only runs 2 of the shell's files at once because 4 browsers run out of memory on a machine with 7 GB
    runs.push(['--parallel=2', './shell/']);
}

const failedRuns = runs.filter(run => {
    return Bun.spawnSync([process.execPath, 'test', ...run], { stdout: 'inherit', stderr: 'inherit' }).exitCode !== 0;
});
if (failedRuns.length > 0) {
    console.error(`${failedRuns.map(run => run.at(-1)).join(', ')} failed`);
    process.exit(1);
}
