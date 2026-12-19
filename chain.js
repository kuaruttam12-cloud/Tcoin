'use strict';
const crypto = require('node:crypto');

const COIN = 'TCO';
const MAX_SUPPLY = 1_000_000;
const BLOCK_REWARD = 10;
const DIFFICULTY = 3; // leading hexadecimal zeroes; intentionally low for a testnet
const MAX_TX_PER_BLOCK = 500;
const ZERO_HASH = '0'.repeat(64);

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}
function stable(value) {
  if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + stable(value[k])).join(',') + '}';
  return JSON.stringify(value);
}
function blockPayload(b) {
  return { index: b.index, timestamp: b.timestamp, previousHash: b.previousHash, nonce: b.nonce, transactions: b.transactions };
}
function hashBlock(b) { return sha256(stable(blockPayload(b))); }
function addressFromPublicKey(publicKey) {
  const raw = Buffer.from(publicKey, 'base64');
  if (raw.length !== 65 || raw[0] !== 4) throw new Error('Invalid P-256 public key');
  return 'TCO' + sha256(raw).slice(0, 40);
}
function transferPayload(tx) {
  return { type: 'transfer', from: tx.from, to: tx.to, amount: tx.amount, fee: tx.fee, nonce: tx.nonce, publicKey: tx.publicKey };
}
function verifyTransfer(tx) {
  try {
    if (!tx || tx.type !== 'transfer' || typeof tx.from !== 'string' || typeof tx.to !== 'string') return false;
    if (!Number.isSafeInteger(tx.amount) || tx.amount <= 0 || tx.amount > MAX_SUPPLY) return false;
    if (tx.fee !== 0 || !Number.isSafeInteger(tx.nonce) || tx.nonce < 1) return false;
    if (addressFromPublicKey(tx.publicKey) !== tx.from) return false;
    const raw = Buffer.from(tx.publicKey, 'base64');
    const x = raw.subarray(1, 33).toString('base64url');
    const y = raw.subarray(33, 65).toString('base64url');
    const key = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x, y }, format: 'jwk' });
    const sig = Buffer.from(tx.signature, 'base64');
    return crypto.verify('sha256', Buffer.from(stable(transferPayload(tx))), { key, dsaEncoding: 'ieee-p1363' }, sig);
  } catch { return false; }
}
function genesisBlock() {
  const b = { index: 0, timestamp: 0, previousHash: ZERO_HASH, nonce: 0, transactions: [], hash: '' };
  b.hash = hashBlock(b);
  return b;
}
function emptyState() { return { balances: Object.create(null), nonces: Object.create(null), issued: 0 }; }
function cloneState(s) { return { balances: { ...s.balances }, nonces: { ...s.nonces }, issued: s.issued }; }
function balance(s, address) { return s.balances[address] || 0; }
function applyTransfer(s, tx) {
  if (!verifyTransfer(tx)) throw new Error('Invalid transaction signature or format');
  if (tx.nonce !== (s.nonces[tx.from] || 0) + 1) throw new Error('Incorrect account nonce');
  if (balance(s, tx.from) < tx.amount + tx.fee) throw new Error('Insufficient balance');
  s.balances[tx.from] = balance(s, tx.from) - tx.amount - tx.fee;
  s.balances[tx.to] = balance(s, tx.to) + tx.amount;
  s.nonces[tx.from] = tx.nonce;
}
function validateChain(chain) {
  if (!Array.isArray(chain) || chain.length < 1 || chain.length > 100000) return { ok: false, error: 'Invalid chain length' };
  const g = genesisBlock();
  if (stable(chain[0]) !== stable(g)) return { ok: false, error: 'Genesis mismatch' };
  const state = emptyState();
  for (let i = 1; i < chain.length; i++) {
    const b = chain[i], prev = chain[i - 1];
    if (!b || b.index !== i || b.previousHash !== prev.hash || !Number.isSafeInteger(b.timestamp) || b.timestamp < prev.timestamp || !Number.isSafeInteger(b.nonce) || !Array.isArray(b.transactions) || b.transactions.length > MAX_TX_PER_BLOCK + 1) return { ok: false, error: `Invalid block structure at ${i}` };
    if (b.hash !== hashBlock(b) || !b.hash.startsWith('0'.repeat(DIFFICULTY))) return { ok: false, error: `Invalid proof of work at ${i}` };
    const reward = b.transactions[0];
    const expectedReward = Math.min(BLOCK_REWARD, MAX_SUPPLY - state.issued);
    if (!reward || reward.type !== 'reward' || reward.blockIndex !== i || !/^TCO[0-9a-f]{40}$/.test(reward.to) || reward.amount !== expectedReward) return { ok: false, error: `Invalid block reward at ${i}` };
    state.balances[reward.to] = balance(state, reward.to) + reward.amount;
    state.issued += reward.amount;
    for (const tx of b.transactions.slice(1)) {
      try { applyTransfer(state, tx); } catch (e) { return { ok: false, error: `Invalid transaction in block ${i}: ${e.message}` }; }
    }
  }
  return { ok: true, state };
}
function createSignedTransfer({ privateJwk, publicKey, to, amount, nonce }) {
  const tx = { type: 'transfer', from: addressFromPublicKey(publicKey), to, amount, fee: 0, nonce, publicKey };
  const key = crypto.createPrivateKey({ key: privateJwk, format: 'jwk' });
  tx.signature = crypto.sign('sha256', Buffer.from(stable(transferPayload(tx))), { key, dsaEncoding: 'ieee-p1363' }).toString('base64');
  return tx;
}
function createWallet() {
  const pair = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pub = pair.publicKey.export({ format: 'der', type: 'spki' });
  // SPKI P-256 public key is 91 bytes; final 65 bytes are the uncompressed point.
  const raw = pub.subarray(pub.length - 65);
  return {
    address: 'TCO' + sha256(raw).slice(0, 40),
    publicKey: raw.toString('base64'),
    privateJwk: pair.privateKey.export({ format: 'jwk' })
  };
}
function mineBlock({ chain, state, transactions, miner }) {
  if (!/^TCO[0-9a-f]{40}$/.test(miner)) throw new Error('Invalid miner address');
  const rewardAmount = Math.min(BLOCK_REWARD, MAX_SUPPLY - state.issued);
  if (rewardAmount <= 0) throw new Error('Maximum supply reached');
  const index = chain.length;
  const txs = [{ type: 'reward', to: miner, amount: rewardAmount, blockIndex: index }, ...transactions.slice(0, MAX_TX_PER_BLOCK)];
  const b = { index, timestamp: Math.max(Date.now(), chain[chain.length - 1].timestamp), previousHash: chain[chain.length - 1].hash, nonce: 0, transactions: txs, hash: '' };
  do { b.hash = hashBlock(b); if (b.hash.startsWith('0'.repeat(DIFFICULTY))) break; b.nonce++; } while (b.nonce < 20_000_000);
  if (!b.hash.startsWith('0'.repeat(DIFFICULTY))) throw new Error('Mining limit reached');
  return b;
}
module.exports = { COIN, MAX_SUPPLY, BLOCK_REWARD, DIFFICULTY, ZERO_HASH, sha256, stable, addressFromPublicKey, verifyTransfer, genesisBlock, emptyState, cloneState, balance, applyTransfer, validateChain, createSignedTransfer, createWallet, mineBlock };
