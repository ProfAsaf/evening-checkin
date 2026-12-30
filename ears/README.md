# What the phone uses to understand speech

These files run on the phone, so live answers need no speech service. The phone keeps a copy after the first download.

| File | From | License |
|---|---|---|
| `encoder.onnx`, `decoder.onnx` | [Moonshine base](https://huggingface.co/onnx-community/moonshine-base-ONNX) by Useful Sensors (`encoder_model_quantized.onnx`, `decoder_model_merged_quantized.onnx`) | MIT |
| `words.json` | the word pieces from the same model's `tokenizer.json` | MIT |
| `run.js`, `run.wasm` | [onnxruntime-web](https://www.npmjs.com/package/onnxruntime-web) 1.31.1 by Microsoft (`ort.wasm.bundle.min.mjs`, `ort-wasm-simd-threaded.wasm`) | MIT |

If one of these files changes, update its size in `ears.js` and raise the number in `STORE` there and in `sw.js`.
