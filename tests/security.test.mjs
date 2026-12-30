import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { parseLessonQuestions, validMedia, validImageDimensions } from '../src/input-security.js';
import { createMultiplayer, normalizeRoomCode, generateRoomCode, safePosition, createLimiter } from '../src/multiplayer.js';

test('lesson input has bounded, plain text question/choice data', () => {
  const literal = '<img src=x onerror=alert(1)>';
  const q = {prompt:literal,choices:['<script>','plain'],answer:1};
  assert.deepEqual(parseLessonQuestions(JSON.stringify([q])), [[literal,'plain','<script>']]);
  for (const change of [{prompt:' '},{prompt:'a'.repeat(401)},{choices:['x','a'.repeat(201)]},{choices:['\u0000','ok']},{answer:3}]) {
    assert.deepEqual(parseLessonQuestions(JSON.stringify([{...q,...change}])), []);
  }
  assert.throws(()=>parseLessonQuestions(JSON.stringify(Array(501).fill(q))), /500/);
  assert.throws(()=>parseLessonQuestions('{}'), /array/);
});
test('local media allows bounded raster images/audio; rejects SVG and HTML', () => {
  const media=(type,size=1024)=>({type,size,name:'sample'});
  assert.ok(validMedia(media('image/png'),'image',10000));
  assert.ok(!validMedia(media('image/svg+xml'),'image',10000));
  assert.ok(!validMedia(media('text/html'),'image',10000));
  assert.ok(!validMedia(media('image/png',10001),'image',10000));
  assert.ok(!validMedia(media('audio/mpeg',0),'audio',10000));
  assert.ok(validMedia(media('audio/mpeg'),'audio',10000));
  assert.ok(validImageDimensions(4000,4000));
  assert.ok(!validImageDimensions(100000,100000));
});
test('room code and peer position reject malformed input', () => {
  assert.equal(normalizeRoomCode(' ab12cd '),'AB12CD');
  assert.equal(normalizeRoomCode('AB-12CD'),'');
  assert.equal(normalizeRoomCode('AB12CDmore'),'');
  assert.equal(normalizeRoomCode({toString:()=> 'AB12CD'}),'');
  assert.equal(generateRoomCode(()=>Uint8Array.from([255,252,0,1,2,3,4,5])),'ABCDEF');
  const pos={type:'position',x:2,y:3,z:-45,score:999,unknown:'ignore'};
  assert.deepEqual(safePosition(pos),{x:2,y:3,z:-45});
  for (const v of [{...pos,x:1e100},{...pos,y:NaN},{...pos,z:Infinity},{...pos,x:'2'},{...pos,y:-1},{type:'hello'}])assert.equal(safePosition(v),null);
});
test('sliding window limits attempts and replenishes', () => {
  let t=0;const allow=createLimiter(2,1000,()=>t);
  assert.ok(allow());assert.ok(allow());assert.ok(!allow());t=999;assert.ok(!allow());t=1000;assert.ok(allow());
});
class FakeConn{
  listeners={};open=false;sent=[];
  on(name,fn){this.listeners[name]=fn;}
  emit(name,arg){if(name==='open')this.open=true;this.listeners[name]?.(arg);}
  send(message){this.sent.push(message);}
  close(){this.open=false;this.emit('close');}
}
class FakePeer{
  static instance;
  listeners={};destroyed=false;
  constructor(...args){this.args=args;FakePeer.instance=this;}
  on(name,fn){this.listeners[name]=fn;}
  emit(name,arg){this.listeners[name]?.(arg);}
  connect(){this.connection=new FakeConn();return this.connection;}
  destroy(){this.destroyed=true;}
}
test('host must approve, ignores unsolicited packets and rate-limits remote updates',async()=>{
  let now=0;const packets=[],requests=[];
  const mp=createMultiplayer(v=>{if(v)packets.push(v);},()=>{},{load:async()=>FakePeer,now:()=>now,onJoinRequest:x=>requests.push(x)});
  const creating=mp.create();await Promise.resolve();const peer=FakePeer.instance;
  assert.equal(peer.args[1].debug,0);assert.equal(peer.args[1].secure,true);
  peer.emit('open');await creating;
  const c=new FakeConn();peer.emit('connection',c);c.emit('open');
  assert.equal(requests.at(-1),true);assert.equal(mp.connected,false);
  c.emit('data',{type:'position',x:0,y:0,z:0});assert.equal(packets.length,0);
  assert.equal(mp.approve(),true);assert.equal(mp.connected,true);assert.deepEqual(c.sent[0],{type:'accepted'});
  for(let i=0;i<50;i++)c.emit('data',{type:'position',x:1,y:2,z:3});
  assert.equal(packets.length,29);now=1000;c.emit('data',{type:'position',x:1,y:2,z:3});assert.equal(packets.length,30);
  mp.close();
});
test('joiner is not connected until its host accepts',async()=>{
  const mp=createMultiplayer(()=>{},()=>{},{load:async()=>FakePeer});
  const joining=mp.join('ABCDEF');await Promise.resolve();FakePeer.instance.emit('open');await joining;
  const c=FakePeer.instance.connection;c.emit('open');assert.equal(mp.connected,false);
  c.emit('data',{type:'accepted'});assert.equal(mp.connected,true);mp.close();
});
test('CSP pins inline scripts, excludes dangerous script allowances and matches nginx', () => {
  const config=JSON.parse(readFileSync('vercel.json','utf8'));
  const rules=Object.fromEntries(config.headers[0].headers.map(h=>[h.key,h.value]));
  const csp=rules['Content-Security-Policy'];
  const script=csp.match(/script-src ([^;]+)/)[1];
  assert.ok(!/unsafe-inline|unsafe-eval|https:|\*/.test(script));
  const html=readFileSync('index.html','utf8');
  for(const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)){
    if(/\bsrc\s*=/.test(match[1]))continue;
    const hash=createHash('sha256').update(match[2]).digest('base64');
    assert.ok(script.includes("'sha256-"+hash+"'"),'Missing inline script hash');
  }
  assert.ok(csp.includes("frame-ancestors 'none'"));assert.ok(csp.includes("object-src 'none'"));
  assert.equal(rules['X-Content-Type-Options'],'nosniff');
  assert.ok(readFileSync('nginx.conf','utf8').includes(csp));
  assert.equal(config.outputDirectory,'dist');
  assert.deepEqual(config.headers.map(rule=>rule.source),['/','/:path*']);
  assert.deepEqual(config.headers[0].headers,config.headers[1].headers);
  assert.equal(rules['Access-Control-Allow-Origin'],'https://readrush-game.vercel.app');
  assert.equal(rules['Access-Control-Allow-Credentials'],undefined);
});
test('public directory contains only browser assets and excludes private/config files', () => {
  assert.ok(existsSync('dist/index.html'));
  for(const name of ['.git','.env','.github','tests','docs','scripts','security','Dockerfile','nginx.conf','vercel.json']) assert.ok(!existsSync('dist/'+name),name);
  assert.ok(existsSync('dist/vendor/peerjs/peerjs.min.js'));
  assert.ok(existsSync('dist/vendor/three/three.module.js'));
  assert.deepEqual(readdirSync('dist').sort(),['LICENSE','assets','data','index.html','robots.txt','sitemap.xml','src','vendor']);
});
