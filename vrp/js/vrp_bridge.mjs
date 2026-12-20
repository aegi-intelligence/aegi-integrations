/**
 * First Contact VRP — Pont JavaScript universel (ESM, zéro dépendance).
 *
 * Conçu pour s'interfacer proprement avec les interfaces JavaScript existantes d'AEGI
 * (Node.js, Edge / Workers, passerelles HTTP/MCP/A2A JS) sans coupler la logique commerciale
 * au code réseau ni modifier la production.
 *
 * Deux transports pris en charge derrière une API unique :
 * 1. `WasmVrpBridge` : exécution directe du module WebAssembly `vrp_wasm.wasm`.
 * 2. `CliVrpBridge`  : exécution via le binaire autonome Rust `--json-rpc` (tests locaux).
 */

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8");

export class WasmVrpBridge {
  constructor(wasmInstance, tenantConfigJson) {
    this.exports = wasmInstance.exports;
    this.tenantConfigJson =
      typeof tenantConfigJson === "string"
        ? tenantConfigJson
        : JSON.stringify(tenantConfigJson);
  }

  /**
   * Charge le module WASM quel que soit le runtime :
   * - Cloudflare Workers : `WebAssembly.Module` (ou namespace `{ default: WebAssembly.Module }`)
   * - Node.js 26 ESM WASM : namespace déjà instancié `{ vrp_alloc, vrp_dispatch_json, memory, ... }`
   * - Buffer brut : `Uint8Array` / `ArrayBuffer`
   */
  static async fromBytes(wasmInput, tenantConfigJson) {
    if (wasmInput && typeof wasmInput.vrp_dispatch_json === "function" && wasmInput.memory) {
      return new WasmVrpBridge({ exports: wasmInput }, tenantConfigJson);
    }
    const target = wasmInput && wasmInput.default ? wasmInput.default : wasmInput;
    const instantiated = await WebAssembly.instantiate(target, {});
    const instance =
      instantiated instanceof WebAssembly.Instance ? instantiated : instantiated.instance;
    return new WasmVrpBridge(instance, tenantConfigJson);
  }

  /**
   * Actualise à chaud la configuration/catalogue sans recharger le module WASM.
   */
  updateTenantConfig(newTenantConfigJson) {
    this.tenantConfigJson =
      typeof newTenantConfigJson === "string"
        ? newTenantConfigJson
        : JSON.stringify(newTenantConfigJson);
  }

  /**
   * Dispatche une requête sur l'un des protocoles implémentés (http, mcp, a2a, x402, mpp).
   */
  dispatch(protocol, payload, headers = {}) {
    const reqJson = JSON.stringify({ protocol, headers, payload });
    const cfgBytes = textEncoder.encode(this.tenantConfigJson);
    const reqBytes = textEncoder.encode(reqJson);

    const cfgPtr = this.exports.vrp_alloc(cfgBytes.length);
    const reqPtr = this.exports.vrp_alloc(reqBytes.length);

    try {
      const mem = new Uint8Array(this.exports.memory.buffer);
      mem.set(cfgBytes, cfgPtr);
      mem.set(reqBytes, reqPtr);

      const outPtr = this.exports.vrp_dispatch_json(
        cfgPtr,
        cfgBytes.length,
        reqPtr,
        reqBytes.length
      );
      const outLen = this.exports.vrp_last_output_len();

      try {
        const freshMem = new Uint8Array(this.exports.memory.buffer, outPtr, outLen);
        const decoded = textDecoder.decode(freshMem);
        return JSON.parse(decoded);
      } finally {
        this.exports.vrp_dealloc(outPtr, outLen);
      }
    } finally {
      this.exports.vrp_dealloc(cfgPtr, cfgBytes.length);
      this.exports.vrp_dealloc(reqPtr, reqBytes.length);
    }
  }
}

/**
 * Adaptateur non invasif permettant de raccorder le noyau Rust/WASM à une interface
 * JavaScript existante (ex. gestionnaire HTTP, serveur MCP JS ou routeur A2A d'AEGI).
 */
export function createJsProtocolHandler(bridge, defaultProtocol = "http") {
  return async function handleIncomingAgentRequest(incoming) {
    const protocol = incoming?.protocol || defaultProtocol;
    const headers = incoming?.headers || {};
    const payload = incoming?.payload ?? incoming?.body ?? {};
    return bridge.dispatch(protocol, payload, headers);
  };
}
