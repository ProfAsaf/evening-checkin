/* Hands the microphone's sound to ears.js in small pieces. */
registerProcessor('mic', class extends AudioWorkletProcessor {
  constructor() { super(); this.box = new Float32Array(2048); this.n = 0; }
  process(inputs) {
    const x = inputs[0] && inputs[0][0];
    if (x) for (let i = 0; i < x.length; i++) {
      this.box[this.n++] = x[i];
      if (this.n === this.box.length) { this.port.postMessage(this.box, [this.box.buffer]); this.box = new Float32Array(2048); this.n = 0; }
    }
    return true;
  }
});
