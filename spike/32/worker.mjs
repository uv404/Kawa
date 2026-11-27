import { parentPort, workerData } from "node:worker_threads";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
parentPort.postMessage({ hello: workerData, url: import.meta.url, esbuildResolvable: !!require.resolve("esbuild") });
