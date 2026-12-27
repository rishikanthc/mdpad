// SPDX-License-Identifier: GPL-3.0-or-later
// Adapted from TinyASR’s web integration; see THIRD_PARTY_NOTICES.md.
// Device-rate audio -> mono 16 kHz, in 40 ms packets. Flush before stopping so
// the last syllable reaches recognition. No audible connection to the output.
class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.offset = 0;
    this.previous = 0;
    this.filtered = 0;
    this.samples = [];
    this.stopped = false;
    this.port.onmessage = () => {
      this.stopped = true;
      this.flush();
      this.port.postMessage({ stopped: true });
    };
  }
  flush() {
    if (!this.samples.length) return;
    const pcm = Float32Array.from(this.samples);
    this.samples = [];
    this.port.postMessage({ pcm }, [pcm.buffer]);
  }
  process(inputs) {
    if (this.stopped) return false;
    const input = inputs[0]?.[0];
    if (!input) return true;
    const filtered = new Float32Array(input.length);
    for (let j = 0; j < input.length; j++) {
      filtered[j] = this.ratio >= 2 ? ((j ? input[j - 1] : this.previous) + input[j] + input[Math.min(j + 1, input.length - 1)]) / 3 : input[j];
    }
    let t = this.offset;
    while (t < input.length - 1) {
      const i = Math.floor(t), f = t - i;
      const a = i < 0 ? this.filtered : filtered[i];
      this.samples.push(a + (filtered[i + 1] - a) * f);
      t += this.ratio;
    }
    this.offset = t - input.length;
    this.previous = input[input.length - 1];
    this.filtered = filtered[filtered.length - 1];
    if (this.samples.length >= 640) this.flush();
    return true;
  }
}
registerProcessor('mdpad-capture', Capture);
