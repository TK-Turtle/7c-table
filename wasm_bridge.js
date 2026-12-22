// Zero-dependency standard WebAssembly bridge for nijinana_wasm.wasm

const decoder = new TextDecoder("utf-8");
const encoder = new TextEncoder();

export class NijinanaWasm {
  constructor(instance) {
    this.exports = instance.exports;
    this.memory = instance.exports.memory;
  }

  static async load(wasmUrl = "./wasm/nijinana_wasm.wasm") {
    const resp = await fetch(wasmUrl);
    if (!resp.ok) {
      throw new Error(`Failed to fetch WASM (${resp.status}): ${wasmUrl}`);
    }
    const bytes = await resp.arrayBuffer();
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return new NijinanaWasm(instance);
  }

  _readPackedString(packedBigInt) {
    const ptr = Number(packedBigInt >> 32n);
    const len = Number(packedBigInt & 0xffffffffn);
    const slice = new Uint8Array(this.memory.buffer, ptr, len);
    return decoder.decode(slice);
  }

  _withUtf8(str, fn) {
    const bytes = encoder.encode(str);
    const ptr = this.exports.alloc(bytes.length);
    new Uint8Array(this.memory.buffer, ptr, bytes.length).set(bytes);
    try {
      return fn(ptr, bytes.length);
    } finally {
      this.exports.dealloc(ptr, bytes.length);
    }
  }

  catalogCount() {
    return this.exports.wasm_catalog_count();
  }

  initGame(seed, deck0Id, deck1Id) {
    return this.exports.wasm_init_game(BigInt(seed), deck0Id >>> 0, deck1Id >>> 0) === 1;
  }

  initCustom(seed, p0Ch, p0Cards, p1Ch, p1Cards) {
    const payload = `${p0Ch},${p0Cards.join(",")}|${p1Ch},${p1Cards.join(",")}`;
    return this._withUtf8(payload, (ptr, len) => {
      return this.exports.wasm_init_custom(BigInt(seed), ptr, len) === 1;
    });
  }

  getState(perspective = 2) {
    const packed = this.exports.wasm_get_state_json(perspective >>> 0);
    return JSON.parse(this._readPackedString(packed));
  }

  getLegalActions() {
    const packed = this.exports.wasm_get_legal_actions_json();
    return JSON.parse(this._readPackedString(packed));
  }

  step(actionIdx) {
    return this.exports.wasm_step(actionIdx >>> 0) === 1;
  }

  stepAi() {
    return this.exports.wasm_step_ai() === 1;
  }

  undo() {
    return this.exports.wasm_undo() === 1;
  }

  encodeObs(perspective = 0) {
    const packed = this.exports.wasm_encode_obs(perspective >>> 0);
    const ptr = Number(packed >> 32n);
    const len = Number(packed & 0xffffffffn);
    return new Float32Array(this.memory.buffer, ptr, len).slice();
  }

  validateDeck(channelDefId, cardDefIds) {
    const payload = `${channelDefId},${cardDefIds.join(",")}`;
    const packed = this._withUtf8(payload, (ptr, len) => {
      return this.exports.wasm_validate_deck(ptr, len);
    });
    return JSON.parse(this._readPackedString(packed));
  }
}
