import { stageRuntime } from './runtimePlugins/stage';

const [input, output] = process.argv.slice(2);
if (!input || !output) throw new Error('Expected a recipe directory and an empty output directory');
const channel = stageRuntime(input, output);
console.log('Runtime plugin catalog staged', channel.catalogs[0]?.sha256);
