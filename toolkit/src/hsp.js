'use strict';

const crypto = require('node:crypto');
const { HSP, COUNTERPARTY_ALLOWLIST, SAMPLE_PRICES_USD } = require('./config');

/**
 * HSP (HashKey Settlement Platform) — the Payment Mandate rail.
 *
 * The payments track requires agent-to-agent payments to run through HSP:
 * the Payment Agent takes the receiving agent's terms, creates a Payment
 * Mandate, completes the wallet signature, and HSP's Gateway verifies and
 * executes the on-chain payment. HSP's agent rail is an MCP server
 * (Streamable HTTP); the QA endpoint is the sandbox and needs NO
 * credentials. Mechanics pinned in HSP-AND-MAINNET.md from a working
 * integration (AgentSettle, Mumbai edition).
 *
 * One payment runs:
 *   get_chain_config → create_order → get_order (human confirms merchant,
 *   payee, payer) → prepare_payment (returns EIP-712 data for an EIP-3009
 *   TransferWithAuthorization) → CLIENT VERIFIES → human approves → payer
 *   signs LOCALLY (the key never leaves this process) → second approval →
 *   finalize_payment → submit_payment (the Gateway broadcasts; the payer
 *   pays no gas) → query_payment polled to payment-safe / payment-finalized
 *   / payment-failed.
 *
 * A Payment Mandate = a single-use signed EIP-3009 authorization bound to
 * an HSP order: payer, payee, token, exact amount, short validity window.
 *
 * The verification step is a hard guardrail layer, in the same spirit as
 * guardrails.js: before anything is signed, the prepared authorization
 * must match the chain config (chain + token), the confirmed order (payee
 * + exact amount, at most price + 10%), the payer, and a validity window
 * of at most 1 hour that has not expired. Any mismatch REFUSES the payment
 * — the signer is never invoked. The toolkit's spend cap and counterparty
 * allowlist are checked before the order is even created, and three human
 * approval gates (confirm-order, sign, submit) pause the flow exactly
 * where the reference integration pauses: approval is never implicit.
 *
 * Zero dependencies: the MCP transport is plain fetch (Node ≥ 18), and
 * the local EIP-712 signer below is a compact self-contained Keccak-256 +
 * secp256k1 implementation (RFC 6979 deterministic signatures), so the
 * signing key — read from an environment variable only — never leaves the
 * process and no key material is ever sent to the HSP server.
 */

/* ------------------------------------------------------------------ */
/* Keccak-256 (Ethereum's hash — NOT FIPS SHA3-256)                    */
/* ------------------------------------------------------------------ */

const MASK64 = (1n << 64n) - 1n;

const KECCAK_RC = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];

// Rotation offsets r[x][y] for the rho step.
const KECCAK_ROT = [
  [0, 36, 3, 41, 18],
  [1, 44, 10, 45, 2],
  [62, 6, 43, 15, 61],
  [28, 55, 25, 21, 56],
  [27, 20, 39, 8, 14],
];

function rotl64(v, n) {
  if (n === 0) return v;
  const s = BigInt(n);
  return ((v << s) | (v >> (64n - s))) & MASK64;
}

function keccakF1600(A) {
  for (let round = 0; round < 24; round++) {
    // theta
    const C = new Array(5);
    const D = new Array(5);
    for (let x = 0; x < 5; x++) C[x] = A[x] ^ A[x + 5] ^ A[x + 10] ^ A[x + 15] ^ A[x + 20];
    for (let x = 0; x < 5; x++) D[x] = C[(x + 4) % 5] ^ rotl64(C[(x + 1) % 5], 1);
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) A[x + 5 * y] ^= D[x];
    }
    // rho + pi
    const B = new Array(25);
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) {
        B[y + 5 * ((2 * x + 3 * y) % 5)] = rotl64(A[x + 5 * y], KECCAK_ROT[x][y]);
      }
    }
    // chi
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) {
        A[x + 5 * y] =
          B[x + 5 * y] ^ ((~B[((x + 1) % 5) + 5 * y] & MASK64) & B[((x + 2) % 5) + 5 * y]);
      }
    }
    // iota
    A[0] ^= KECCAK_RC[round];
  }
}

/** Keccak-256 of a Buffer/Uint8Array/string → Buffer(32). */
function keccak256(data) {
  const input = Buffer.isBuffer(data) ? data : Buffer.from(data);
  const rate = 136; // 1088-bit rate for a 256-bit output
  const state = new Array(25).fill(0n);
  const padLen = rate - (input.length % rate);
  const buf = Buffer.alloc(input.length + padLen, 0);
  input.copy(buf);
  buf[input.length] = 0x01; // Keccak pad10*1 (0x01 … 0x80), not SHA3's 0x06
  buf[buf.length - 1] |= 0x80;
  for (let off = 0; off < buf.length; off += rate) {
    for (let i = 0; i < rate / 8; i++) {
      let lane = 0n;
      for (let j = 7; j >= 0; j--) lane = (lane << 8n) | BigInt(buf[off + i * 8 + j]);
      state[i] ^= lane;
    }
    keccakF1600(state);
  }
  const out = Buffer.alloc(32);
  for (let i = 0; i < 4; i++) {
    let lane = state[i];
    for (let j = 0; j < 8; j++) {
      out[i * 8 + j] = Number(lane & 0xffn);
      lane >>= 8n;
    }
  }
  return out;
}

function keccak256Hex(data) {
  return `0x${keccak256(data).toString('hex')}`;
}

/* ------------------------------------------------------------------ */
/* secp256k1 (BigInt point math; RFC 6979 deterministic ECDSA)         */
/* ------------------------------------------------------------------ */

const SEC_P = (1n << 256n) - (1n << 32n) - 977n;
const SEC_N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const SEC_G = {
  x: 0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n,
  y: 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n,
};

function mod(a, m = SEC_P) {
  const r = a % m;
  return r >= 0n ? r : r + m;
}

function modInv(a, m = SEC_P) {
  // Extended Euclidean algorithm.
  let [oldR, r] = [mod(a, m), m];
  let [oldS, s] = [1n, 0n];
  while (r !== 0n) {
    const q = oldR / r;
    [oldR, r] = [r, oldR - q * r];
    [oldS, s] = [s, oldS - q * s];
  }
  return mod(oldS, m);
}

function pointAdd(p, q) {
  if (p === null) return q;
  if (q === null) return p;
  if (p.x === q.x) {
    if (mod(p.y + q.y) === 0n) return null; // point at infinity
    // point doubling
    const l = mod(3n * p.x * p.x * modInv(2n * p.y));
    const x = mod(l * l - 2n * p.x);
    return { x, y: mod(l * (p.x - x) - p.y) };
  }
  const l = mod((q.y - p.y) * modInv(q.x - p.x));
  const x = mod(l * l - p.x - q.x);
  return { x, y: mod(l * (p.x - x) - p.y) };
}

function pointMul(k, point = SEC_G) {
  let result = null;
  let addend = point;
  let scalar = mod(k, SEC_N);
  while (scalar > 0n) {
    if (scalar & 1n) result = pointAdd(result, addend);
    addend = pointAdd(addend, addend);
    scalar >>= 1n;
  }
  return result;
}

function bigIntTo32Bytes(n) {
  const hex = n.toString(16).padStart(64, '0');
  if (hex.length > 64) throw new Error('Integer does not fit in 32 bytes.');
  return Buffer.from(hex, 'hex');
}

function bufferToBigInt(buf) {
  return buf.length === 0 ? 0n : BigInt(`0x${Buffer.from(buf).toString('hex')}`);
}

function publicKeyPoint(privKey) {
  return pointMul(privKey);
}

function pointToAddress(point) {
  const pub = Buffer.concat([bigIntTo32Bytes(point.x), bigIntTo32Bytes(point.y)]);
  const hash = keccak256(pub);
  const addr = hash.subarray(12).toString('hex');
  // EIP-55 checksum casing.
  const hashHex = keccak256(Buffer.from(addr, 'utf8')).toString('hex');
  let out = '0x';
  for (let i = 0; i < 40; i++) {
    out += parseInt(hashHex[i], 16) >= 8 ? addr[i].toUpperCase() : addr[i];
  }
  return out;
}

function privateKeyToAddress(privKey) {
  return pointToAddress(publicKeyPoint(privKey));
}

function hmacSha256(key, ...parts) {
  const h = crypto.createHmac('sha256', key);
  for (const p of parts) h.update(p);
  return h.digest();
}

/** RFC 6979 deterministic nonce generation (HMAC-SHA256). */
function deterministicK(privKey, msgHash) {
  const x = bigIntTo32Bytes(privKey);
  // bits2octets: reduce the hash modulo the curve order.
  const h1 = bigIntTo32Bytes(mod(bufferToBigInt(msgHash), SEC_N));
  let v = Buffer.alloc(32, 0x01);
  let k = Buffer.alloc(32, 0x00);
  k = hmacSha256(k, v, Buffer.from([0x00]), x, h1);
  v = hmacSha256(k, v);
  k = hmacSha256(k, v, Buffer.from([0x01]), x, h1);
  v = hmacSha256(k, v);
  for (;;) {
    v = hmacSha256(k, v);
    const candidate = bufferToBigInt(v);
    if (candidate >= 1n && candidate < SEC_N) return candidate;
    k = hmacSha256(k, v, Buffer.from([0x00]));
    v = hmacSha256(k, v);
  }
}

/**
 * Sign a 32-byte digest. Returns { r, s, v } with v ∈ {27, 28} and s in
 * the lower half of the curve order (EIP-2), recovery id folded into v.
 */
function signDigest(privKey, msgHash) {
  const z = mod(bufferToBigInt(msgHash), SEC_N);
  const k = deterministicK(privKey, msgHash);
  const R = pointMul(k);
  const r = mod(R.x, SEC_N);
  if (r === 0n) throw new Error('ECDSA produced r = 0 (astronomically unlikely).');
  let s = mod(modInv(k, SEC_N) * (z + r * privKey), SEC_N);
  if (s === 0n) throw new Error('ECDSA produced s = 0 (astronomically unlikely).');
  let recId = (R.y & 1n) === 1n ? 1 : 0;
  if (R.x >= SEC_N) recId |= 2;
  if (s > SEC_N / 2n) {
    s = SEC_N - s;
    recId ^= 1;
  }
  return { r, s, v: 27 + recId };
}

function signatureToHex({ r, s, v }) {
  return `0x${Buffer.concat([bigIntTo32Bytes(r), bigIntTo32Bytes(s), Buffer.from([v])]).toString('hex')}`;
}

/** Recover the signer address of a digest signature (r, s, v with v ∈ {27, 28}). */
function recoverAddress(msgHash, signatureHex) {
  const sig = Buffer.from(signatureHex.replace(/^0x/, ''), 'hex');
  if (sig.length !== 65) throw new Error('Signature must be 65 bytes.');
  const r = bufferToBigInt(sig.subarray(0, 32));
  const s = bufferToBigInt(sig.subarray(32, 64));
  const recId = sig[64] - 27;
  if (recId < 0 || recId > 3) throw new Error('Signature recovery id out of range.');
  const x = r + BigInt(recId >> 1) * SEC_N;
  if (x >= SEC_P) throw new Error('Signature recovery x out of range.');
  // y from x: y² = x³ + 7 (mod p); p ≡ 3 (mod 4) so y = (x³+7)^((p+1)/4).
  const ySq = mod(x * x * x + 7n);
  let y = modPow(ySq, (SEC_P + 1n) / 4n);
  if ((y & 1n) !== BigInt(recId & 1)) y = SEC_P - y;
  const R = { x, y };
  const z = mod(bufferToBigInt(msgHash), SEC_N);
  // Q = r⁻¹ (s·R − z·G)
  const rInv = modInv(r, SEC_N);
  const sR = pointMul(s, R);
  const zG = pointMul(z);
  const negZG = zG === null ? null : { x: zG.x, y: mod(-zG.y) };
  const Q = pointMul(rInv, pointAdd(sR, negZG));
  if (Q === null) throw new Error('Recovered point at infinity.');
  return pointToAddress(Q);
}

function modPow(base, exp, m = SEC_P) {
  let result = 1n;
  let b = mod(base, m);
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % m;
    b = (b * b) % m;
    e >>= 1n;
  }
  return result;
}

/* ------------------------------------------------------------------ */
/* EIP-712 typed-data hashing                                          */
/* ------------------------------------------------------------------ */

function encodeType(primaryType, types) {
  const deps = new Set();
  const collect = (t) => {
    for (const field of types[t] || []) {
      const base = field.type.replace(/\[.*\]$/, '');
      if (types[base] && base !== primaryType && !deps.has(base)) {
        deps.add(base);
        collect(base);
      }
    }
  };
  collect(primaryType);
  const encodeOne = (t) => `${t}(${types[t].map((f) => `${f.type} ${f.name}`).join(',')})`;
  return encodeOne(primaryType) + [...deps].sort().map(encodeOne).join('');
}

function encodeEip712Value(type, value, types) {
  if (types[type]) return hashStruct(type, value, types);
  if (type === 'string') return keccak256(Buffer.from(String(value), 'utf8'));
  if (type === 'bytes') {
    const b = typeof value === 'string' ? Buffer.from(value.replace(/^0x/, ''), 'hex') : Buffer.from(value);
    return keccak256(b);
  }
  if (type === 'address') {
    const hex = String(value).replace(/^0x/, '').toLowerCase().padStart(64, '0');
    return Buffer.from(hex, 'hex');
  }
  if (type === 'bool') return bigIntTo32Bytes(value ? 1n : 0n);
  if (/^u?int\d*$/.test(type)) return bigIntTo32Bytes(BigInt(value));
  if (/^bytes\d+$/.test(type)) {
    const b = Buffer.from(String(value).replace(/^0x/, ''), 'hex');
    const out = Buffer.alloc(32, 0);
    b.copy(out);
    return out;
  }
  throw new Error(`Unsupported EIP-712 value type: ${type}`);
}

function hashStruct(primaryType, data, types) {
  const fields = types[primaryType];
  if (!fields) throw new Error(`Unknown EIP-712 struct type: ${primaryType}`);
  const parts = [keccak256(Buffer.from(encodeType(primaryType, types), 'utf8'))];
  for (const field of fields) {
    parts.push(encodeEip712Value(field.type, data[field.name], types));
  }
  return keccak256(Buffer.concat(parts));
}

const DOMAIN_FIELD_ORDER = ['name', 'version', 'chainId', 'verifyingContract', 'salt'];

function domainSeparator(domain) {
  const fields = DOMAIN_FIELD_ORDER.filter((k) => domain[k] !== undefined).map((k) => ({
    name: k,
    type: k === 'chainId' ? 'uint256' : k === 'verifyingContract' ? 'address' : k === 'salt' ? 'bytes32' : 'string',
  }));
  return hashStruct('EIP712Domain', domain, { EIP712Domain: fields });
}

/** EIP-712 digest: keccak256(0x1901 ‖ domainSeparator ‖ hashStruct(message)). */
function hashTypedData({ domain, types, primaryType, message }) {
  return keccak256(
    Buffer.concat([
      Buffer.from([0x19, 0x01]),
      domainSeparator(domain),
      hashStruct(primaryType, message, types),
    ])
  );
}

function recoverTypedDataSigner(typedData, signatureHex) {
  return recoverAddress(hashTypedData(typedData), signatureHex);
}

/* ------------------------------------------------------------------ */
/* Local signer — the key comes from an environment variable only      */
/* ------------------------------------------------------------------ */

const EIP3009_TYPES = {
  TransferWithAuthorization: [
    { name: 'from', type: 'address' },
    { name: 'to', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'validAfter', type: 'uint256' },
    { name: 'validBefore', type: 'uint256' },
    { name: 'nonce', type: 'bytes32' },
  ],
};

/**
 * Build a signer from a private key held in an environment variable.
 * The key is read once, kept in memory, and never sent anywhere: signing
 * happens locally (signTypedData above), and only the resulting signature
 * ever leaves the process — after the submit approval gate.
 *
 * @param {string} envVar - name of the env var holding the 0x-prefixed key
 * @param {object} env - environment to read from (defaults to process.env)
 * @returns {{address: string, signTypedData: function}}
 */
function signerFromEnv(envVar = 'HSP_PAYER_PRIVATE_KEY', env = process.env) {
  const raw = env[envVar];
  if (!raw) {
    throw new Error(
      `No signing key available: environment variable ${envVar} is not set. ` +
        'The HSP payer key must come from the environment — it is never stored in this repo.'
    );
  }
  const hex = String(raw).trim().replace(/^0x/, '');
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error(`Environment variable ${envVar} does not hold a 32-byte hex private key.`);
  }
  const privKey = BigInt(`0x${hex}`);
  if (privKey === 0n || privKey >= SEC_N) throw new Error('Signing key is out of range for secp256k1.');
  const address = privateKeyToAddress(privKey);
  return {
    address,
    async signTypedData(typedData) {
      const digest = hashTypedData(typedData);
      return signatureToHex(signDigest(privKey, digest));
    },
  };
}

/* ------------------------------------------------------------------ */
/* MCP transports (Streamable HTTP) — injectable for tests             */
/* ------------------------------------------------------------------ */

/**
 * The transport interface is a single method:
 *   callTool(name, arguments) → Promise<parsed tool result>
 * Tests inject a mock implementing the same interface; production uses
 * HttpMcpTransport below. The HSP QA server needs no credentials, so the
 * HTTP transport sends no auth headers.
 */
class HttpMcpTransport {
  constructor(url = HSP.mcpUrl, { fetchImpl = globalThis.fetch, headers = {} } = {}) {
    if (typeof fetchImpl !== 'function') {
      throw new Error('HttpMcpTransport needs a fetch implementation (Node ≥ 18 provides one).');
    }
    this.url = url;
    this.fetchImpl = fetchImpl;
    this.headers = headers;
    this.sessionId = null;
    this.nextId = 1;
    this.initialized = false;
  }

  async _post(payload) {
    const headers = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...this.headers,
    };
    if (this.sessionId) headers['mcp-session-id'] = this.sessionId;
    const res = await this.fetchImpl(this.url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    const session = res.headers.get('mcp-session-id');
    if (session) this.sessionId = session;
    const text = await res.text();
    if (!res.ok) throw new Error(`HSP MCP HTTP ${res.status}: ${text.slice(0, 200)}`);
    if (!text.trim()) return null; // notification acknowledgement
    // Streamable HTTP answers either plain JSON or an SSE stream of
    // `data:` lines carrying JSON-RPC messages; take the response for
    // our request id.
    if (text.trimStart().startsWith('{')) return JSON.parse(text);
    let found = null;
    for (const line of text.split('\n')) {
      const t = line.trim();
      if (t.startsWith('data:')) {
        try {
          const msg = JSON.parse(t.slice(5));
          if (msg && msg.id === payload.id) found = msg;
        } catch {
          /* ignore non-JSON stream lines */
        }
      }
    }
    if (found) return found;
    throw new Error('HSP MCP: no JSON-RPC response found in the stream.');
  }

  async _rpc(method, params) {
    const id = this.nextId++;
    const msg = await this._post({ jsonrpc: '2.0', id, method, params });
    if (msg && msg.error) {
      throw new Error(`HSP MCP ${method} error: ${msg.error.message || JSON.stringify(msg.error)}`);
    }
    return msg ? msg.result : null;
  }

  async ensureInitialized() {
    if (this.initialized) return;
    await this._rpc('initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'relicagent-toolkit', version: '0.1.0' },
    });
    // notifications/initialized has no id and expects no response body.
    await this._post({ jsonrpc: '2.0', method: 'notifications/initialized' }).catch(() => null);
    this.initialized = true;
  }

  async callTool(name, args = {}) {
    await this.ensureInitialized();
    const result = await this._rpc('tools/call', { name, arguments: args });
    if (!result) throw new Error(`HSP MCP tool ${name} returned no result.`);
    if (result.isError) {
      const text = (result.content || []).map((c) => c.text || '').join(' ');
      throw new Error(`HSP MCP tool ${name} failed: ${text || 'unknown error'}`);
    }
    // Tool results arrive as content parts; the HSP tools answer with a
    // JSON document in a text part.
    const textPart = (result.content || []).find((c) => c.type === 'text' && typeof c.text === 'string');
    if (textPart) {
      try {
        return JSON.parse(textPart.text);
      } catch {
        return { text: textPart.text };
      }
    }
    if (result.structuredContent) return result.structuredContent;
    return result;
  }
}

/* ------------------------------------------------------------------ */
/* Response normalization — accept the field-name variants an MCP      */
/* server may use (camelCase / snake_case) and produce one shape.      */
/* ------------------------------------------------------------------ */

function pick(obj, ...keys) {
  for (const k of keys) {
    if (obj && obj[k] !== undefined && obj[k] !== null) return obj[k];
  }
  return undefined;
}

function asAddress(v) {
  return typeof v === 'string' ? v : undefined;
}

function normalizeChainConfig(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('get_chain_config returned no config object.');
  const token = pick(raw, 'token', 'tokenAddress', 'token_address', 'usdc', 'usdcAddress', 'settlementToken');
  const chainId = pick(raw, 'chainId', 'chain_id');
  if (!token || chainId === undefined) {
    throw new Error('get_chain_config response is missing the token address or chain id.');
  }
  return {
    network: pick(raw, 'network') || HSP.network,
    chainId: Number(chainId),
    token: asAddress(token),
    tokenSymbol: pick(raw, 'tokenSymbol', 'token_symbol', 'symbol') || 'USDC',
    tokenDecimals: Number(pick(raw, 'tokenDecimals', 'token_decimals', 'decimals') ?? 6),
    raw,
  };
}

function normalizeOrder(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('create_order returned no order object.');
  const orderId = pick(raw, 'orderId', 'order_id', 'id');
  if (orderId === undefined) throw new Error('create_order response is missing the order id.');
  return {
    orderId: String(orderId),
    payTo: asAddress(pick(raw, 'payTo', 'pay_to', 'payee')),
    merchantName: pick(raw, 'merchantName', 'merchant_name', 'merchant'),
    amountRaw: String(pick(raw, 'tokenTotalRaw', 'token_total_raw', 'amountRaw', 'amount', 'total') ?? ''),
    token: asAddress(pick(raw, 'token', 'tokenAddress', 'token_address')),
    status: pick(raw, 'status') || 'created',
    raw,
  };
}

function normalizePrepared(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('prepare_payment returned no data.');
  const message = pick(raw, 'message', 'value', 'authorization', 'transferAuthorization');
  if (!message || typeof message !== 'object') {
    throw new Error('prepare_payment response is missing the authorization message.');
  }
  const domain = pick(raw, 'domain', 'eip712Domain', 'eip712_domain');
  if (!domain || typeof domain !== 'object') {
    throw new Error('prepare_payment response is missing the EIP-712 domain.');
  }
  const types = pick(raw, 'types') || EIP3009_TYPES;
  const primaryType = pick(raw, 'primaryType', 'primary_type') || 'TransferWithAuthorization';
  const chainId = Number(pick(raw, 'chainId', 'chain_id') ?? domain.chainId);
  return {
    orderId: pick(raw, 'orderId', 'order_id') !== undefined ? String(pick(raw, 'orderId', 'order_id')) : undefined,
    chainId,
    token: asAddress(pick(raw, 'token', 'tokenAddress', 'token_address')) || asAddress(domain.verifyingContract),
    typedData: { domain, types, primaryType, message },
    message: {
      from: asAddress(pick(message, 'from')),
      to: asAddress(pick(message, 'to')),
      value: String(pick(message, 'value') ?? ''),
      validAfter: Number(pick(message, 'validAfter', 'valid_after') ?? 0),
      validBefore: Number(pick(message, 'validBefore', 'valid_before') ?? 0),
      nonce: pick(message, 'nonce'),
    },
    raw,
  };
}

function normalizePayment(raw) {
  if (!raw || typeof raw !== 'object') return { status: 'unknown', raw };
  return {
    orderId: pick(raw, 'orderId', 'order_id') !== undefined ? String(pick(raw, 'orderId', 'order_id')) : undefined,
    paymentId: pick(raw, 'paymentId', 'payment_id') !== undefined ? String(pick(raw, 'paymentId', 'payment_id')) : undefined,
    status: pick(raw, 'status', 'paymentStatus', 'payment_status') || 'unknown',
    txHash: pick(raw, 'txHash', 'tx_hash', 'transactionHash', 'hash'),
    attributionVerified: pick(raw, 'attributionVerified', 'attribution_verified'),
    raw,
  };
}

/* ------------------------------------------------------------------ */
/* HspClient — the six mandate tools over an injectable transport      */
/* ------------------------------------------------------------------ */

class HspClient {
  constructor(transport, { network = HSP.network } = {}) {
    if (!transport || typeof transport.callTool !== 'function') {
      throw new Error('HspClient needs a transport with a callTool(name, args) method.');
    }
    this.transport = transport;
    this.network = network;
  }

  async getChainConfig(network = this.network) {
    return normalizeChainConfig(await this.transport.callTool('get_chain_config', { network }));
  }

  async createOrder({ payTo, amountRaw, description } = {}) {
    const args = { network: this.network, payTo, pay_to: payTo, amount: String(amountRaw), amountRaw: String(amountRaw) };
    if (description) args.description = description;
    return normalizeOrder(await this.transport.callTool('create_order', args));
  }

  async getOrder(orderId) {
    return normalizeOrder(await this.transport.callTool('get_order', { orderId, order_id: orderId }));
  }

  async preparePayment(orderId) {
    return normalizePrepared(await this.transport.callTool('prepare_payment', { orderId, order_id: orderId }));
  }

  async finalizePayment({ orderId, signature, authorization }) {
    return normalizePayment(
      await this.transport.callTool('finalize_payment', {
        orderId,
        order_id: orderId,
        signature,
        authorization,
      })
    );
  }

  async submitPayment({ orderId, paymentId }) {
    const args = { orderId, order_id: orderId };
    if (paymentId) {
      args.paymentId = paymentId;
      args.payment_id = paymentId;
    }
    return normalizePayment(await this.transport.callTool('submit_payment', args));
  }

  async queryPayment({ orderId, paymentId }) {
    const args = { orderId, order_id: orderId };
    if (paymentId) {
      args.paymentId = paymentId;
      args.payment_id = paymentId;
    }
    return normalizePayment(await this.transport.callTool('query_payment', args));
  }
}

/* ------------------------------------------------------------------ */
/* Pre-signing verification — the hard guardrail layer                 */
/* ------------------------------------------------------------------ */

/** Thrown when a payment is REFUSED by a guardrail check. A refusal is
 *  terminal: nothing is signed, nothing is submitted. */
class HspRefusal extends Error {
  constructor(reason, stage) {
    super(reason);
    this.name = 'HspRefusal';
    this.stage = stage;
  }
}

function sameAddress(a, b) {
  return typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
}

/**
 * Verify the prepared EIP-3009 authorization against everything the human
 * confirmed, BEFORE signing. Every check comes from the reference
 * integration's client-side verification list. Throws HspRefusal on the
 * first mismatch; returns true when the authorization is exactly what was
 * confirmed.
 */
function verifyPreparedPayment({
  prepared,
  chainConfig,
  order,
  payer,
  payee,
  nowSeconds,
  maxValiditySeconds = HSP.maxValiditySeconds,
  maxPriceTolerancePct = HSP.maxPriceTolerancePct,
}) {
  const fail = (reason) => {
    throw new HspRefusal(reason, 'verify');
  };
  const msg = prepared.message;

  if (prepared.chainId !== chainConfig.chainId) {
    fail(
      `Prepared authorization is for chain ${prepared.chainId}, but the HSP chain config says ${chainConfig.chainId}. Refusing to sign.`
    );
  }
  if (!sameAddress(prepared.token, chainConfig.token)) {
    fail(
      `Prepared authorization uses token ${prepared.token}, but the HSP chain config token is ${chainConfig.token}. Refusing to sign.`
    );
  }
  if (!sameAddress(msg.from, payer)) {
    fail(`Prepared authorization pays from ${msg.from}, not the confirmed payer ${payer}. Refusing to sign.`);
  }
  const expectedPayee = order.payTo || payee;
  if (!sameAddress(msg.to, expectedPayee)) {
    fail(`Prepared authorization pays ${msg.to}, not the confirmed payee ${expectedPayee}. Refusing to sign.`);
  }
  if (payee && order.payTo && !sameAddress(order.payTo, payee)) {
    fail(`The HSP order names payee ${order.payTo}, not the requested payee ${payee}. Refusing to sign.`);
  }

  // Amount: exactly the order amount — and never above price + tolerance.
  let value;
  let orderAmount;
  try {
    value = BigInt(msg.value);
    orderAmount = BigInt(order.amountRaw);
  } catch {
    fail('Prepared authorization or order carries a non-integer amount. Refusing to sign.');
  }
  if (value !== orderAmount) {
    fail(
      `Prepared authorization amount ${msg.value} does not equal the order amount ${order.amountRaw}. Refusing to sign.`
    );
  }
  const maxAllowed = (orderAmount * BigInt(100 + maxPriceTolerancePct)) / 100n;
  if (value > maxAllowed) {
    fail(
      `Prepared authorization amount ${msg.value} exceeds the quoted price + ${maxPriceTolerancePct}%. Refusing to sign.`
    );
  }

  // Validity window: sane, at most maxValiditySeconds, and not expired.
  const { validAfter, validBefore } = msg;
  if (!(validBefore > validAfter)) {
    fail(`Prepared authorization has an invalid validity window (${validAfter} → ${validBefore}). Refusing to sign.`);
  }
  if (validBefore - validAfter > maxValiditySeconds) {
    fail(
      `Prepared authorization validity window is ${validBefore - validAfter}s, above the ${maxValiditySeconds}s maximum. Refusing to sign.`
    );
  }
  if (validBefore <= nowSeconds) {
    fail(`Prepared authorization expired at ${validBefore} (now ${nowSeconds}). Refusing to sign.`);
  }
  if (validAfter > nowSeconds + 300) {
    fail(`Prepared authorization is not valid until ${validAfter} (now ${nowSeconds}). Refusing to sign.`);
  }
  return true;
}

/* ------------------------------------------------------------------ */
/* The mandate flow                                                    */
/* ------------------------------------------------------------------ */

const HSP_APPROVAL_STAGES = ['confirm-order', 'sign', 'submit'];
const HSP_TERMINAL_STATUSES = ['payment-safe', 'payment-finalized', 'payment-failed'];

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Convert a human-unit amount (e.g. "250" or 250.5) to raw token units
 * using the decimals reported by the chain config — decimals are never
 * hardcoded.
 */
function toRawUnits(amount, decimals) {
  const s = String(amount);
  if (!/^\d+(\.\d+)?$/.test(s)) throw new Error(`Amount "${s}" is not a plain decimal number.`);
  const [whole, frac = ''] = s.split('.');
  const fracPadded = (frac + '0'.repeat(decimals)).slice(0, decimals);
  if (frac.length > decimals && /[^0]/.test(frac.slice(decimals))) {
    throw new Error(`Amount "${s}" has more precision than the token's ${decimals} decimals.`);
  }
  return (BigInt(whole) * 10n ** BigInt(decimals) + BigInt(fracPadded || '0')).toString();
}

/**
 * Run one HSP Payment Mandate end to end.
 *
 * @param {object} options
 * @param {HspClient} [options.client] - or pass `transport` to build one
 * @param {object} [options.transport] - any { callTool } transport (tests)
 * @param {string} [options.network] - HSP network name (default hashkey-testnet)
 * @param {object} options.signer - { address, signTypedData } local signer
 * @param {string} options.payee - receiving agent address (the mandate's payee)
 * @param {string} [options.amountRaw] - exact raw token amount, or…
 * @param {string|number} [options.amount] - human-unit amount (converted
 *   with the chain config's decimals, fetched at runtime)
 * @param {number} [options.amountUsd] - USD value for the spend-cap check
 * @param {object} [options.policy] - { spendCapUsd, enforceAllowlist }
 * @param {Iterable<string>} [options.approvals] - approved stage names
 *   ('confirm-order', 'sign', 'submit'); a missing stage pauses the flow
 * @param {object} [options.audit] - AuditLog (or compatible) — every
 *   mandate step, refusal and approval wait is recorded
 * @param {function} [options.sleep] - polling sleep (injectable for tests)
 * @param {number} [options.pollIntervalMs] / [options.pollMaxAttempts]
 * @param {number|function} [options.nowSeconds] - clock override (tests)
 * @param {string} [options.description] - order description/purpose
 *
 * Resolves to { status, receipt?, order, chainConfig, prepared? } where
 * status is a terminal payment status, or 'awaiting-approval' with the
 * stage it paused at. Guardrail failures throw HspRefusal.
 */
async function runHspPayment(options = {}) {
  const {
    signer,
    payee,
    audit = null,
    approvals = [],
    policy = null,
    sleep = defaultSleep,
    pollIntervalMs = HSP.pollIntervalMs,
    pollMaxAttempts = HSP.pollMaxAttempts,
    description,
  } = options;
  const network = options.network || HSP.network;
  const client = options.client || new HspClient(options.transport, { network });
  const approved = new Set(approvals);
  const nowSeconds =
    typeof options.nowSeconds === 'function'
      ? options.nowSeconds()
      : options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const payer = options.payer || (signer && signer.address);
  const record = (type, detail) => {
    if (audit) audit.record(type, detail);
  };
  const refuse = (reason, stage) => {
    record('HSP_REFUSED', { stage, reason, payee });
    throw new HspRefusal(reason, stage);
  };

  if (!signer || typeof signer.signTypedData !== 'function' || !signer.address) {
    throw new Error('runHspPayment needs a local signer: { address, signTypedData }. Build one with signerFromEnv().');
  }
  if (!payee) throw new Error('runHspPayment needs a payee address.');

  // --- Guardrails that run before the server is even contacted --------
  if (policy && policy.enforceAllowlist) {
    const allowlist = new Set(COUNTERPARTY_ALLOWLIST);
    if (!allowlist.has(payee.toLowerCase())) {
      refuse(`Payee ${payee} is not on the counterparty allowlist. Refusing before creating any HSP order.`, 'preflight');
    }
  }
  if (policy && options.amountUsd !== undefined && options.amountUsd > policy.spendCapUsd) {
    refuse(
      `Spend cap exceeded: this payment is worth $${Number(options.amountUsd).toFixed(2)}, above the $${Number(policy.spendCapUsd).toFixed(2)} cap. Refusing before creating any HSP order.`,
      'preflight'
    );
  }

  // --- 1. Chain config (token + decimals are runtime facts) -----------
  const chainConfig = await client.getChainConfig(network);
  record('HSP_CHAIN_CONFIG', {
    network: chainConfig.network,
    chainId: chainConfig.chainId,
    token: chainConfig.token,
    tokenSymbol: chainConfig.tokenSymbol,
    tokenDecimals: chainConfig.tokenDecimals,
  });

  const amountRaw =
    options.amountRaw !== undefined
      ? String(options.amountRaw)
      : toRawUnits(options.amount, chainConfig.tokenDecimals);

  // --- 2. Create the one-time mandate (order) --------------------------
  const order = await client.createOrder({ payTo: payee, amountRaw, description });
  record('HSP_ORDER_CREATED', {
    orderId: order.orderId,
    payTo: order.payTo,
    merchantName: order.merchantName,
    amountRaw: order.amountRaw,
    token: order.token,
  });
  if (order.payTo && !sameAddress(order.payTo, payee)) {
    refuse(`The HSP order names payee ${order.payTo}, not the requested payee ${payee}.`, 'create-order');
  }
  if (order.amountRaw && BigInt(order.amountRaw) !== BigInt(amountRaw)) {
    refuse(`The HSP order amount ${order.amountRaw} does not match the requested amount ${amountRaw}.`, 'create-order');
  }
  if (order.token && !sameAddress(order.token, chainConfig.token)) {
    refuse(`The HSP order token ${order.token} does not match the chain config token ${chainConfig.token}.`, 'create-order');
  }

  // --- 3. Human confirms the order (merchant, payee, payer) ------------
  const confirmedOrder = await client.getOrder(order.orderId);
  if (confirmedOrder.payTo && !sameAddress(confirmedOrder.payTo, payee)) {
    refuse(`The confirmed order names payee ${confirmedOrder.payTo}, not ${payee}.`, 'confirm-order');
  }
  if (!approved.has('confirm-order')) {
    record('HSP_AWAITING_APPROVAL', {
      stage: 'confirm-order',
      orderId: order.orderId,
      merchantName: confirmedOrder.merchantName || order.merchantName,
      payTo: confirmedOrder.payTo || order.payTo,
      payer,
      amountRaw,
    });
    return { status: 'awaiting-approval', stage: 'confirm-order', order, chainConfig };
  }
  record('HSP_ORDER_CONFIRMED', {
    orderId: order.orderId,
    merchantName: confirmedOrder.merchantName || order.merchantName,
    payTo: confirmedOrder.payTo || order.payTo,
    payer,
  });

  // --- 4. Prepare + VERIFY the EIP-3009 authorization ------------------
  const prepared = await client.preparePayment(order.orderId);
  record('HSP_PAYMENT_PREPARED', { orderId: order.orderId, chainId: prepared.chainId, token: prepared.token });
  try {
    verifyPreparedPayment({
      prepared,
      chainConfig,
      order,
      payer,
      payee,
      nowSeconds,
      maxValiditySeconds: options.maxValiditySeconds ?? HSP.maxValiditySeconds,
      maxPriceTolerancePct: options.maxPriceTolerancePct ?? HSP.maxPriceTolerancePct,
    });
  } catch (e) {
    if (e instanceof HspRefusal) record('HSP_REFUSED', { stage: e.stage, reason: e.message, orderId: order.orderId });
    throw e;
  }
  record('HSP_VERIFIED', { orderId: order.orderId, amountRaw: prepared.message.value, validBefore: prepared.message.validBefore });

  // --- 5. Sign approval gate — an unapproved payment is NEVER signed ---
  if (!approved.has('sign')) {
    record('HSP_AWAITING_APPROVAL', { stage: 'sign', orderId: order.orderId });
    return { status: 'awaiting-approval', stage: 'sign', order, chainConfig, prepared };
  }

  // --- 6. Sign locally; the key never leaves this process --------------
  const signature = await signer.signTypedData(prepared.typedData);
  record('HSP_SIGNED', { orderId: order.orderId, signer: payer });

  // --- 7. Submit approval gate — the signature leaves only after this --
  if (!approved.has('submit')) {
    record('HSP_AWAITING_APPROVAL', { stage: 'submit', orderId: order.orderId });
    return { status: 'awaiting-approval', stage: 'submit', order, chainConfig, prepared, signature };
  }
  const finalized = await client.finalizePayment({
    orderId: order.orderId,
    signature,
    authorization: prepared.message,
  });
  record('HSP_FINALIZED', { orderId: order.orderId, paymentId: finalized.paymentId, status: finalized.status });
  const submitted = await client.submitPayment({
    orderId: order.orderId,
    paymentId: finalized.paymentId || prepared.paymentId,
  });
  record('HSP_SUBMITTED', { orderId: order.orderId, paymentId: submitted.paymentId, txHash: submitted.txHash });

  // --- 8. Poll to a terminal status ------------------------------------
  let payment = submitted;
  for (
    let attempt = 0;
    attempt < pollMaxAttempts && !HSP_TERMINAL_STATUSES.includes(payment.status);
    attempt++
  ) {
    await sleep(pollIntervalMs);
    payment = await client.queryPayment({ orderId: order.orderId, paymentId: payment.paymentId });
  }
  const paymentId = payment.paymentId || finalized.paymentId;
  if (payment.status === 'payment-failed') {
    record('HSP_PAYMENT_FAILED', { orderId: order.orderId, paymentId });
  } else if (HSP_TERMINAL_STATUSES.includes(payment.status)) {
    record('HSP_PAYMENT_FINALIZED', {
      orderId: order.orderId,
      paymentId,
      paymentStatus: payment.status,
      txHash: payment.txHash || submitted.txHash,
      attributionVerified: payment.attributionVerified,
    });
  } else {
    record('HSP_PAYMENT_PENDING', { orderId: order.orderId, paymentId, paymentStatus: payment.status });
  }

  const receipt = {
    label: 'HSP',
    rail: 'hsp',
    network: chainConfig.network,
    chainId: chainConfig.chainId,
    orderId: order.orderId,
    paymentId,
    paymentStatus: payment.status,
    txHash: payment.txHash || submitted.txHash || null,
    payer,
    payee,
    token: chainConfig.token,
    tokenSymbol: chainConfig.tokenSymbol,
    amountRaw,
    amountUsd: options.amountUsd,
    attributionVerified: payment.attributionVerified,
    note:
      'HSP Payment Mandate executed by the HSP Gateway on the QA rail (HashKey Chain testnet). ' +
      'The payer signed the EIP-3009 authorization locally and paid no gas.',
  };

  return { status: payment.status, receipt, order, chainConfig, prepared, payment };
}

/* ------------------------------------------------------------------ */
/* Plan runner — execute a guardrail-validated HSP plan                */
/* ------------------------------------------------------------------ */

/**
 * Execute a plan built by planner.buildPlan with rail 'hsp'.
 *
 * The plan's own guardrail verdicts are honoured first: if any HSP value
 * step is blocked, the payment is refused outright. Human approvals are
 * the plan's approved step ids (same convention as SimulatedExecutor):
 *   step 'hsp-create-order' approved → the 'confirm-order' gate
 *   step 'hsp-sign' approved         → the 'sign' gate
 *   step 'hsp-submit' approved       → the 'submit' gate
 * A missing approval pauses the flow at that gate (see runHspPayment) —
 * the payment is never signed unapproved.
 */
async function executeHspPlan(plan, deps = {}) {
  const { audit = null, approvals = [], signer } = deps;
  if (!plan || plan.rail !== 'hsp') {
    throw new Error('executeHspPlan only runs plans built with rail "hsp" (see planner buildPlan options).');
  }
  const stepByType = (type) => plan.steps.find((s) => s.type === type);
  for (const type of ['hsp-create-order', 'hsp-sign', 'hsp-submit']) {
    const step = stepByType(type);
    if (step && step.guardrail && step.guardrail.status === 'blocked') {
      if (audit) {
        audit.record('HSP_REFUSED', { stage: 'plan', planId: plan.id, stepType: type, reason: step.guardrail.reason });
      }
      return { status: 'blocked', planId: plan.id, stepType: type, reason: step.guardrail.reason };
    }
  }
  const approvedSteps = new Set(approvals);
  const stageApprovals = [];
  if (stepByType('hsp-create-order') && approvedSteps.has(stepByType('hsp-create-order').id)) stageApprovals.push('confirm-order');
  if (stepByType('hsp-sign') && approvedSteps.has(stepByType('hsp-sign').id)) stageApprovals.push('sign');
  if (stepByType('hsp-submit') && approvedSteps.has(stepByType('hsp-submit').id)) stageApprovals.push('submit');

  const { payee, amount, token, purpose } = plan.params;
  const usdRate = SAMPLE_PRICES_USD[token] ?? 1;
  return runHspPayment({
    client: deps.client,
    transport: deps.transport,
    network: deps.network || HSP.network,
    signer,
    payee,
    amount,
    amountUsd: amount * usdRate,
    policy: deps.policy || { spendCapUsd: plan.guardrails.spendCapUsd, enforceAllowlist: plan.guardrails.enforceAllowlist },
    approvals: stageApprovals,
    audit,
    sleep: deps.sleep,
    pollIntervalMs: deps.pollIntervalMs,
    pollMaxAttempts: deps.pollMaxAttempts,
    nowSeconds: deps.nowSeconds,
    description: purpose,
  });
}

module.exports = {
  // MCP + client
  HttpMcpTransport,
  HspClient,
  // flow
  runHspPayment,
  executeHspPlan,
  verifyPreparedPayment,
  HspRefusal,
  HSP_APPROVAL_STAGES,
  HSP_TERMINAL_STATUSES,
  toRawUnits,
  // signer + crypto (exported for reuse and for the offline test vectors)
  signerFromEnv,
  EIP3009_TYPES,
  keccak256,
  keccak256Hex,
  hashTypedData,
  recoverTypedDataSigner,
  recoverAddress,
  privateKeyToAddress,
};
