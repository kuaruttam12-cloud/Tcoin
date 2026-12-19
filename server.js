'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');
const C = require('./chain');

const PORT = Number(process.env.PORT || 3000);
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'tcoin-chain.json');
const PEERS = (process.env.PEERS || '').split(',').map(s => s.trim().replace(/\/$/, '')).filter(Boolean);
let chain = loadChain();
let mempool = [];
let peers = new Set(PEERS);
let busy = false;

function loadChain() {
  try {
    const data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    if (C.validateChain(data).ok) return data;
  } catch {}
  return [C.genesisBlock()];
}
function saveChain() {
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(chain));
  fs.renameSync(tmp, DATA_FILE);
}
function stateNow() { const v = C.validateChain(chain); if (!v.ok) throw new Error('Local chain invalid: ' + v.error); return v.state; }
function pendingState() {
  const s = C.cloneState(stateNow());
  for (const tx of mempool) { try { C.applyTransfer(s, tx); } catch {} }
  return s;
}
function json(res, status, obj) { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-allow-headers': 'content-type' }); res.end(JSON.stringify(obj)); }
function readBody(req) { return new Promise((resolve, reject) => { let raw=''; req.on('data',d=>{raw+=d;if(raw.length>1_000_000) req.destroy();}); req.on('end',()=>{try{resolve(raw?JSON.parse(raw):{});}catch{reject(new Error('Invalid JSON'));}}); req.on('error',reject); }); }
async function syncPeers() {
  for (const peer of [...peers]) {
    try {
      const response = await fetch(peer + '/chain', { signal: AbortSignal.timeout(8000) });
      if (!response.ok) continue;
      const remote = await response.json();
      if (Array.isArray(remote.chain) && remote.chain.length > chain.length) {
        const check = C.validateChain(remote.chain);
        if (check.ok) { chain = remote.chain; mempool = []; saveChain(); }
      }
    } catch {}
  }
}
function status() {
  const s = stateNow();
  return { name:'TCOIN', symbol:'TCO', network:'public-testnet', height:chain.length-1, blocks:chain.length, difficulty:C.DIFFICULTY, reward:C.BLOCK_REWARD, maxSupply:C.MAX_SUPPLY, issued:s.issued, remaining:C.MAX_SUPPLY-s.issued, mempool:mempool.length, peers:[...peers] };
}
const server = http.createServer(async (req,res) => {
  if (req.method === 'OPTIONS') return json(res,204,{});
  const u = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (req.method === 'GET' && u.pathname === '/') { res.writeHead(200, {'content-type':'text/html; charset=utf-8'}); return res.end(fs.readFileSync(path.join(__dirname,'wallet.html'))); }
    if (req.method === 'GET' && u.pathname === '/health') return json(res,200,{ok:true,name:'TCOIN node'});
    if (req.method === 'GET' && u.pathname === '/status') return json(res,200,status());
    if (req.method === 'GET' && u.pathname === '/chain') return json(res,200,{chain});
    if (req.method === 'GET' && u.pathname === '/mempool') return json(res,200,{transactions:mempool});
    if (req.method === 'GET' && u.pathname === '/balance') { const address=u.searchParams.get('address'); if(!address) return json(res,400,{error:'address required'}); const s=pendingState(); return json(res,200,{address,balance:C.balance(s,address),nonce:s.nonces[address]||0}); }
    if (req.method === 'GET' && u.pathname === '/peers') return json(res,200,{peers:[...peers]});
    if (req.method === 'POST' && u.pathname === '/tx') {
      const tx=await readBody(req); const s=pendingState(); C.applyTransfer(s,tx);
      if(mempool.length>=2000) return json(res,429,{error:'Mempool full'});
      if(mempool.some(t=>t.from===tx.from && t.nonce===tx.nonce)) return json(res,409,{error:'Duplicate nonce'});
      mempool.push(tx); return json(res,202,{accepted:true,txid:C.sha256(C.stable(tx))});
    }
    if (req.method === 'POST' && u.pathname === '/mine') {
      if(busy) return json(res,409,{error:'Mining already in progress'});
      const body=await readBody(req); busy=true;
      try {
        const before=C.validateChain(chain); if(!before.ok) throw new Error(before.error);
        const valid=[]; const s=C.cloneState(before.state);
        for(const tx of mempool){try{C.applyTransfer(s,tx);valid.push(tx);}catch{}}
        const block=C.mineBlock({chain,state:before.state,transactions:valid,miner:body.miner});
        const candidate=[...chain,block]; const check=C.validateChain(candidate); if(!check.ok) throw new Error(check.error);
        chain=candidate; mempool=mempool.filter(t=>!valid.includes(t)); saveChain();
        return json(res,201,{mined:true,block,height:block.index,hash:block.hash,reward:block.transactions[0].amount});
      } finally { busy=false; }
    }
    if (req.method === 'POST' && u.pathname === '/peer') {
      const body=await readBody(req); let p;
      try { p=new URL(body.url); } catch { return json(res,400,{error:'Invalid peer URL'}); }
      if(!['https:','http:'].includes(p.protocol) || p.username || p.password) return json(res,400,{error:'Peer must be an HTTP(S) URL'});
      const peer=p.origin.replace(/\/$/,''); if(peer===`http://${req.headers.host}`) return json(res,400,{error:'Cannot add this node as its own peer'});
      peers.add(peer); syncPeers(); return json(res,200,{added:peer});
    }
    return json(res,404,{error:'Not found'});
  } catch(e) { return json(res,400,{error:e.message || 'Request failed'}); }
});
server.listen(PORT,'0.0.0.0',()=>console.log(`TCOIN node listening on ${PORT}; height=${chain.length-1}`));
setInterval(syncPeers,20000).unref();
