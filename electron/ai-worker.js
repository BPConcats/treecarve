// Runs the models off the main thread, so a carve in progress keeps streaming.
import { parentPort, workerData } from 'node:worker_threads';
import { createAnalyzer } from '../src/core/ai.js';

let analyzer;
parentPort.on('message', async (image) => {
  try {
    analyzer ??= await createAnalyzer(workerData.folder);
    const result = await analyzer(image, (step) => parentPort.postMessage({ step }));
    parentPort.postMessage({ result });
  } catch (e) {
    parentPort.postMessage({ error: e.message });
  }
});
