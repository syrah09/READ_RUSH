// Two-player PeerJS rooms. A room code is an invitation, not an account identity.
const PREFIX = 'road-rush-room-';
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const ATTEMPT_WINDOW = 30000;

export function normalizeRoomCode(value) {
  if (typeof value !== 'string') return '';
  const code = value.trim().toUpperCase();
  return /^[A-Z0-9]{6}$/.test(code) ? code : '';
}
export function generateRoomCode(random = bytes => crypto.getRandomValues(bytes)) {
  let code = '';
  // Rejection sampling avoids modulo bias (252 is a multiple of 36).
  while (code.length < 6) {
    for (const byte of random(new Uint8Array(8))) {
      if (byte < 252 && code.length < 6) code += ALPHABET[byte % 36];
    }
  }
  return code;
}
export function safePosition(data) {
  if (!data || typeof data !== 'object' || data.type !== 'position') return null;
  const {x,y,z} = data;
  if (![x,y,z].every(Number.isFinite) || Math.abs(x)>8 || y<0 || y>15 || Math.abs(z)>1e8) return null;
  return {x,y,z};
}
export function createLimiter(limit, windowMs, now = () => performance.now()) {
  let timestamps = [];
  return () => {
    const time = now();
    timestamps = timestamps.filter(t => time - t < windowMs);
    if (timestamps.length >= limit) return false;
    timestamps.push(time);
    return true;
  };
}
let peerScript;
function loadPeer() {
  if (typeof window.Peer === 'function') return Promise.resolve(window.Peer);
  if (!peerScript) peerScript = new Promise((resolve,reject) => {
    const script = document.createElement('script');
    script.src = new URL('../vendor/peerjs/peerjs.min.js', import.meta.url).href;
    script.onload = () => typeof window.Peer === 'function' ? resolve(window.Peer) : reject(Error('PeerJS unavailable'));
    script.onerror = () => { script.remove(); reject(Error('PeerJS unavailable')); };
    document.head.append(script);
  }).catch(error => {peerScript=null; throw error;});
  return peerScript;
}
export function createMultiplayer(onRemote,onStatus,{load=loadPeer,now=()=>performance.now(),onJoinRequest=()=>{}}={}) {
  let peer=null,conn=null,room='',active=false,hosting=false,generation=0,timeout=null,pending=false,cancelOpen=null;
  const attempt=createLimiter(4,ATTEMPT_WINDOW,now);
  const incoming=createLimiter(4,ATTEMPT_WINDOW,now);
  const status=message=>onStatus(message);
  const clear=()=>{clearTimeout(timeout);timeout=null;};
  const hideRequest=()=>{pending=false;onJoinRequest(false);};
  function reset(){
    generation++;clear();cancelOpen?.();cancelOpen=null;hideRequest();
    const c=conn,p=peer;conn=null;peer=null;active=false;hosting=false;
    c?.close();p?.destroy();onRemote(null);
  }
  function fail(message){reset();status(message);}
  function activate(){clear();hideRequest();active=true;status('Connected · 2/2 players · Room '+room);}
  function wire(c,g,host){
    if(g!==generation||conn||(host&&!incoming())){c.close();return;}
    conn=c;
    const receive=createLimiter(30,1000,now);
    clear();
    timeout=setTimeout(()=>{
      if(g!==generation||conn!==c||active)return;
      if(host){hideRequest();conn=null;c.close();status('Join request expired. Room '+room+' is still open.');}
      else fail('Room approval timed out. Ask the host to accept your request.');
    },20000);
    c.on('open',()=>{
      if(g!==generation||conn!==c)return;
      if(host){pending=true;onJoinRequest(true);status('A player is requesting to join. Accept only the friend you expect.');}
      else status('Waiting for the host to approve your request…');
    });
    c.on('data',data=>{
      if(g!==generation||conn!==c||!receive()||!data||typeof data!=='object')return;
      if(!host&&!active&&data.type==='accepted'&&c.open){activate();return;}
      if(!host&&!active&&data.type==='rejected'){fail('The host declined your request.');return;}
      if(!active)return;
      const position=safePosition(data);
      if(position)onRemote(position);
    });
    c.on('close',()=>{
      if(g!==generation||conn!==c)return;
      clear();hideRequest();active=false;conn=null;onRemote(null);
      status(host?'Player disconnected. Room '+room+' is still open.':'Friend disconnected. Create or join a room again.');
    });
    c.on('error',()=>{if(g===generation&&conn===c)fail('Connection error. Try again.');});
  }
  async function open(id,g){
    const Peer=await load();if(g!==generation)return null;
    const options={debug:0,secure:true};
    const p=id?new Peer(id,options):new Peer(options);peer=p;
    return new Promise((resolve,reject)=>{
      cancelOpen=()=>resolve(null);
      timeout=setTimeout(()=>{cancelOpen=null;reject(Error('Signaling timeout'));},15000);
      p.on('open',()=>{if(g===generation){clear();cancelOpen=null;resolve(p);}});
      p.on('error',e=>{cancelOpen=null;reject(e);if(g===generation)fail(e.type==='peer-unavailable'?'Room not found. Ask the host to keep their tab open and create a fresh code.':'Room connection failed. Try again.');});
      p.on('disconnected',()=>{if(g===generation){status('Signaling disconnected · reconnecting');try{p.reconnect();}catch{fail('Signaling disconnected. Try again.');}}});
    });
  }
  return {
    async create(){
      if(hosting&&peer&&!peer.destroyed){status('Room '+room+' already open. Share the code privately with a friend.');return room;}
      if(active){status('Leave the current room first.');return null;}
      if(!attempt()){status('Too many room attempts. Wait 30 seconds.');return null;}
      reset();hosting=true;const g=generation;room=generateRoomCode();status('Creating room…');
      try{
        const p=await open(PREFIX+room,g);if(!p||g!==generation)return null;
        p.on('connection',c=>wire(c,g,true));status('Room '+room+' ready · share privately');return room;
      }catch{if(g===generation)fail('Cannot create room. Try again.');return null;}
    },
    async join(input){
      const code=normalizeRoomCode(input);if(!code){status('Enter a 6-character room code.');return;}
      if(hosting&&code===room){status('You are the host. Join from another browser or device.');return;}
      if(active){status('Already connected. Leave before joining another room.');return;}
      if(!attempt()){status('Too many room attempts. Wait 30 seconds.');return;}
      reset();const g=generation;room=code;status('Joining room…');
      try{
        const p=await open(null,g);if(!p||g!==generation)return;
        wire(p.connect(PREFIX+room,{reliable:true}),g,false);
      }catch{if(g===generation)fail('Cannot join. Try again.');}
    },
    approve(){
      if(!hosting||!pending||!conn?.open)return false;
      try{conn.send({type:'accepted'});activate();return true;}catch{fail('Connection error. Try again.');return false;}
    },
    reject(){
      if(!hosting||!pending||!conn)return;
      const c=conn;clear();hideRequest();conn=null;
      try{if(c.open)c.send({type:'rejected'});}catch{}
      c.close();status('Join request declined. Room '+room+' is still open.');
    },
    send(position){
      const safe=safePosition({type:'position',x:position?.x,y:position?.y,z:position?.z});
      if(active&&conn?.open&&safe)try{conn.send({type:'position',...safe});}catch{fail('Sending failed. Rejoin the room.');}
    },
    get room(){return room;},get connected(){return active;},close(){reset();room='';status('Multiplayer disconnected.');}
  };
}
