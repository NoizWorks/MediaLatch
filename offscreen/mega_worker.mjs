import { createClient } from './mega_client.mjs';
let ack;
self.onmessage = event => {
  const m = event.data;
  if (m?.action === 'ack') { const r = ack; ack = null; m.ok ? r?.resolve() : r?.reject(Error('CLOUD_UPLOAD_FAILED')); return; }
  if (!['login', 'capacity', 'upload', 'reconcile', 'logout'].includes(m?.action)) return;
  const hooks = { save: receipt => new Promise((resolve, reject) => { ack = { resolve, reject }; self.postMessage({ event: 'save', receipt }); }), progress: sent => self.postMessage({ event: 'progress', sent }) };
  createClient().execute(m.action, m.input, hooks).then(result => self.postMessage({ event: 'done', result }), e => self.postMessage({ event: 'error', code: e.message }));
};
