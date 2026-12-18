/* Pool Web Worker (module worker). */
export function jalankanPool({ workerUrl, cfg, lum, tasks, onProgress }) {
  return new Promise((resolve, reject) => {
    const n = Math.max(1, Math.min(tasks.length, 4, navigator.hardwareConcurrency || 2));
    const workers = [], results = new Array(tasks.length);
    let next = 0, done = 0, selesai = false;
    function bersih() { workers.forEach(w => w.terminate()); }
    function gagal(msg) { if (selesai) return; selesai = true; bersih(); reject(new Error(msg)); }
    function beri(w) {
      if (selesai || next >= tasks.length) return;
      const id = next++;
      w.postMessage({ type: 'task', id, task: tasks[id] });
    }
    for (let i = 0; i < n; i++) {
      let w;
      try { w = new Worker(workerUrl, { type: 'module' }); } catch (e) { gagal('Web Worker tidak bisa dibuat: ' + e.message); return; }
      w.onmessage = ev => {
        const m = ev.data;
        if (m.type === 'ready') beri(w);
        else if (m.type === 'result') {
          results[m.id] = m.item; done++;
          if (onProgress) onProgress(done, tasks.length);
          if (done === tasks.length) { selesai = true; bersih(); resolve(results); }
          else beri(w);
        } else if (m.type === 'error') gagal(m.message);
      };
      w.onerror = ev => gagal((ev && ev.message) || 'Worker mengalami error');
      workers.push(w);
      w.postMessage({ type: 'init', cfg, lum });
    }
  });
}

