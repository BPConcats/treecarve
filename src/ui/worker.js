import { generate } from '../core/job.js';
self.onmessage = ({ data }) => {
  try {
    const result = generate(data, (step) => self.postMessage({ step }));
    self.postMessage({ result });
  } catch (e) {
    self.postMessage({ error: e.message });
  }
};
