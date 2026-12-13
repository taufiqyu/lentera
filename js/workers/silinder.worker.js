import { init, runTask } from '../compute/silinder.js';

self.onmessage = function (e) {
  const m = e.data;
  try {
    if (m.type === 'init') {
      init(m.cfg, m.lum);
      self.postMessage({ type: 'ready' });
    } else if (m.type === 'task') {
      const r = runTask(m.task);
      self.postMessage({ type: 'result', id: m.id, item: r.item }, r.transfer);
    }
  } catch (err) {
    self.postMessage({ type: 'error', message: String((err && err.message) || err) });
  }
};
