const { test } = require('node:test');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const modulePromise = import(pathToFileURL(path.join(__dirname, '../offscreen/gif_decode.mjs')).href);

function fixture({ fragmented = false, edit = [], supported = true } = {}) {
  const samples = [0, 2, 1, 3].map((cts, dts) => ({ offset: 32 + dts, size: 1, duration: 1, dts, cts, is_sync: dts === 0 }));
  const entry = { type: 'avc1', boxes: [{ type: 'avcC', start: 0, size: 12 }] };
  const trak = { tkhd: { track_id: 1 }, mdia: { minf: { stbl: { stsd: { entries: [entry] } } } }, samples, edts: { elst: { entries: edit } } };
  const info = { isFragmented: fragmented, videoTracks: [{ id: 1, codec: 'avc1.42001e', timescale: 1, video: { width: 2, height: 2 } }] };
  const mp4box = { createFile: () => ({ moov: { traks: [trak], boxes: [] }, appendBuffer() { this.onReady(info); } }) };
  const state = { closed: 0, timestamps: [], configs: [], decoderClosed: false };
  class Chunk { constructor(value) { Object.assign(this, value); } }
  class Decoder {
    static async isConfigSupported(config) { state.configs.push(config); return { supported }; }
    constructor(callbacks) { this.callbacks = callbacks; this.decodeQueueSize = 0; this.state = 'configured'; this.pending = []; this.expected = 0; }
    addEventListener(_, cb) { this.ondequeue = cb; }
    configure() {}
    decode(chunk) {
      this.decodeQueueSize++;
      queueMicrotask(() => {
        this.decodeQueueSize--; this.pending.push(chunk); this.pending.sort((a, b) => a.timestamp - b.timestamp);
        while (this.pending[0]?.timestamp === this.expected * 1000000) {
          const next = this.pending.shift(); this.expected++;
          this.callbacks.output({ timestamp: next.timestamp, close() { state.closed++; } });
        }
        this.ondequeue();
      });
    }
    async flush() { await new Promise(resolve => setImmediate(resolve)); }
    close() { this.state = 'closed'; state.decoderClosed = true; }
  }
  return { blob: new Blob([new Uint8Array(64)]), dependencies: { mp4box, VideoDecoder: Decoder, EncodedVideoChunk: Chunk }, state };
}

test('sequential decoding uses all decode-order samples, samples presentation order, and closes frames', async () => {
  const { prepareGifDecoder, decodeGifFrames } = await modulePromise;
  const f = fixture(); const signal = new AbortController().signal;
  const prepared = await prepareGifDecoder(f.blob, 4, signal, f.dependencies);
  assert.equal(prepared.reason, undefined);
  await decodeGifFrames(prepared, { signal, count: 4, duration: 4, writeFrame: async frame => { f.state.timestamps.push(frame.timestamp); } });
  assert.deepEqual(f.state.timestamps, [0, 1000000, 2000000, 3000000]);
  assert.equal(f.state.closed, 4); assert.equal(f.state.decoderClosed, true);
  assert.equal(f.state.configs[0].hardwareAcceleration, 'prefer-software');
});

test('unsupported container, timeline, and decoder fall back before decoding', async () => {
  const { prepareGifDecoder } = await modulePromise;
  for (const [options, reason] of [[{ fragmented: true }, 'unsupported_container'], [{ edit: [{ media_time: -1, media_rate_integer: 1, media_rate_fraction: 0 }] }, 'unsupported_timeline'], [{ supported: false }, 'decoder_unsupported']]) {
    const f = fixture(options);
    assert.equal((await prepareGifDecoder(f.blob, 4, new AbortController().signal, f.dependencies)).reason, reason);
    assert.equal(f.state.decoderClosed, false);
  }
});

test('encoding failure closes decoder and queued frames without fallback', async () => {
  const { prepareGifDecoder, decodeGifFrames } = await modulePromise;
  const f = fixture(); const signal = new AbortController().signal;
  const prepared = await prepareGifDecoder(f.blob, 4, signal, f.dependencies);
  await assert.rejects(decodeGifFrames(prepared, { signal, count: 4, duration: 4, writeFrame: async () => { throw new Error('encode failed'); } }), /encode failed/);
  assert.equal(f.state.closed, 4); assert.equal(f.state.decoderClosed, true);
});


test('real pinned MP4Box rejects fragmented fixture before frame output', async () => {
  const fs = require('node:fs');
  const { prepareGifDecoder } = await modulePromise;
  const f = fixture();
  const blob = new Blob([fs.readFileSync(path.join(__dirname, 'fixtures/generic-media/silent-loop.mp4'))]);
  delete f.dependencies.mp4box;
  const result = await prepareGifDecoder(blob, 2.151, new AbortController().signal, f.dependencies);
  assert.equal(result.reason, 'unsupported_container');
  assert.equal(f.state.decoderClosed, false);
});

test('abort closes the decoder and all emitted frames', async () => {
  const { prepareGifDecoder, decodeGifFrames } = await modulePromise;
  const f = fixture(); const controller = new AbortController();
  const prepared = await prepareGifDecoder(f.blob, 4, controller.signal, f.dependencies);
  await assert.rejects(decodeGifFrames(prepared, { signal: controller.signal, count: 4, duration: 4, writeFrame: async () => { controller.abort(new Error('cancelled')); } }), /cancelled/);
  assert.equal(f.state.closed, 4); assert.equal(f.state.decoderClosed, true);
});
