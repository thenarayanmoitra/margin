// Web worker that holds the search index, so typing a search never stalls the page.
import * as engine from './search-engine.js';

self.onmessage = async (e) => {
  const { id, type, args } = e.data;
  try {
    const result = await engine[type](...(args || []));
    self.postMessage({ id, result });
  } catch (err) {
    self.postMessage({ id, error: String((err && err.message) || err) });
  }
};
