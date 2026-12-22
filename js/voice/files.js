// The natural voices. What they are, where they come from and how their files are kept on this device.
// The model is Supertonic 2 by Supertone, under the OpenRAIL-M licence. See assets/voices/LICENCES.md.
// Every file is pinned to one exact version and checked piece by piece, so a changed or broken download is never used.
const REV = '75e6727618a02f323c720cba9478152d4bc16ca4';
const HF = `https://huggingface.co/Supertone/supertonic-2/resolve/${REV}/`;
const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';

export const RUNTIME = ORT + 'ort.wasm.bundle.min.mjs';
export const CACHE = 'margin-voice-v1';
export const LIBS_CACHE = 'margin-libs-v1';
export const PART = 16 * 1024 * 1024;
export const partKey = (id, n) => new URL(`/voice/${REV}/${id}/${n}`, self.location.origin).href;
export const READY_KEY = new URL(`/voice/${REV}/ready`, self.location.origin).href;

export const VOICES = [
  { id: 'M5', name: 'Arthur', about: 'Warm and calm, made for stories' },
  { id: 'F5', name: 'Elsa', about: 'Gentle and soft' },
  { id: 'F1', name: 'Nora', about: 'Composed, a little low' },
  { id: 'M2', name: 'Hugo', about: 'Deep and steady' },
  { id: 'M4', name: 'Finn', about: 'Light and friendly' },
  { id: 'F3', name: 'Vera', about: 'Even and clear' },
  { id: 'M3', name: 'Victor', about: 'Low and plain' },
  { id: 'F2', name: 'Ivy', about: 'Bright' },
  { id: 'M1', name: 'Theo', about: 'Lively' },
  { id: 'F4', name: 'June', about: 'Crisp, the highest of them' }
];

// size is in bytes. parts are the first 32 letters of the SHA-256 of every 16 MB piece.
export const FILES = [
  { id: 'vector_estimator.onnx', url: HF + 'onnx/vector_estimator.onnx', size: 132471364, parts: ['0f1e571f843014fad323f5c63975607e', 'a1078dde73bb16e00b89fb424b72a270', 'd140ecf7076c2b6856a9198fd81ba216', '78fec65fdbb8e262eb3fd32a25338327', 'a47153d7be1aef85395049c5203fcd58', '63a2595d93a1d829256f5ea1402868e4', 'bd370123b1e827b26723d24b0a559e64', '5833f63a42491165558801ca8828cb11'] },
  { id: 'vocoder.onnx', url: HF + 'onnx/vocoder.onnx', size: 101405066, parts: ['9b1d695d06865ad3edc4b0b98732dd36', '3f31d0fc19494b4ddaa1cf66b7e21589', 'b6f88505b5d7977302d22c993496fa3f', '52f88b86070ef948f510ff0689078d89', '4e7e391c0d81fb2398a83d7858332de4', '6a26f597532b8d92f2af6203416a7bbb', 'f53079558b8054afba22bf24e439aebd'] },
  { id: 'text_encoder.onnx', url: HF + 'onnx/text_encoder.onnx', size: 27431318, parts: ['adf7f38c216c1ca963c759cc9103ed82', 'd34c9b493dee39a5f70a20a638eaa33d'] },
  { id: 'duration_predictor.onnx', url: HF + 'onnx/duration_predictor.onnx', size: 1521526, parts: ['6d556b3691165c364be91dc0bd894656'] },
  { id: 'tts.json', url: HF + 'onnx/tts.json', size: 8699, parts: ['ee531d9af9b80438a2ed703e22155ee6'] },
  { id: 'unicode_indexer.json', url: HF + 'onnx/unicode_indexer.json', size: 262196, parts: ['b7662a73a0703f43b97c0f2e089f8e83'] },
  { id: 'F1.json', url: HF + 'voice_styles/F1.json', size: 420050, parts: ['6106950ebeb8a5da29ea22075f605db6'] },
  { id: 'F2.json', url: HF + 'voice_styles/F2.json', size: 420293, parts: ['8b97feb16d79ac0447136796708feac5'] },
  { id: 'F3.json', url: HF + 'voice_styles/F3.json', size: 419887, parts: ['7eda5bccb4e6eb7f228fa182462d5fcf'] },
  { id: 'F4.json', url: HF + 'voice_styles/F4.json', size: 419642, parts: ['e056fc2bee393edc8bff761eb28f33fb'] },
  { id: 'F5.json', url: HF + 'voice_styles/F5.json', size: 419709, parts: ['ce7645ad7e3c13cca04e0d62bf890ef9'] },
  { id: 'M1.json', url: HF + 'voice_styles/M1.json', size: 420510, parts: ['a04c823cbda6dd1c7de131ec68fea83b'] },
  { id: 'M2.json', url: HF + 'voice_styles/M2.json', size: 420285, parts: ['7ddd07bf873a3fd67d09ef4e8293b486'] },
  { id: 'M3.json', url: HF + 'voice_styles/M3.json', size: 420005, parts: ['e8e77a56459e4dc8cdfeb88e6f778dc9'] },
  { id: 'M4.json', url: HF + 'voice_styles/M4.json', size: 419957, parts: ['95322725e4d25d9ed4e7dcccbf0f3726'] },
  { id: 'M5.json', url: HF + 'voice_styles/M5.json', size: 419619, parts: ['be52f82327da63ff18481ce2dd8060c7'] },
  { id: 'ort.wasm', url: ORT + 'ort-wasm-simd-threaded.wasm', size: 14848852, parts: ['4b884c203b0fa48d057be3332c65513f'] }
];
export const TOTAL = FILES.reduce((s, f) => s + f.size, 0);
