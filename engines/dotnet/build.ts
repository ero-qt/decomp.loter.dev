import { defineEngineBuild } from '../shared/dotnet/publish';

const { frameworkFolder, publishEngine, copyIntoSite } = defineEngineBuild(import.meta.dir, 'Decomp.Dotnet');

export { copyIntoSite as default, frameworkFolder, publishEngine };
