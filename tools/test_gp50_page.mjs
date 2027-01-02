// Node 22+. Offline protocol tests, no third-party libraries or hardware required.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {inflate, inspect, LAB, V105, V110} from '../docs/gp50/container.mjs';
import {parseStatus, probe, rehearse, rehearseReturn} from '../docs/gp50/protocol.mjs';
import {recoveryCheck} from '../docs/gp50/recovery.mjs';
const root = new URL('../',import.meta.url);
const raw = await inflate(readFileSync(new URL('docs/gp50/brk50.fixture.gz',root)), 'gzip', 105452);
const hex = s => Uint8Array.from(Buffer.from(s,'hex'));
const stock = hex('f00d050001000000040101030000010000f7');
const loader = hex('f00d020001000000040101030000010001f7');

test('BRK50 matches the Python validator and captured transport including all data frames',async()=>{
  const image=await inspect(raw);
  assert.equal(image.hash,LAB);
  assert.deepEqual(image.sections.map(s=>[s.id,s.len]),[[0x63,47220],[0x62,58144]]);
  const wire=await rehearse(image);
  assert.equal(wire.frames,5554);
  // Do not touch the CLI hardware path. Capture what the real Python writer sends to FakePedal.
  const script=`
from hashlib import sha256
import sys, tempfile
from pathlib import Path
sys.path.insert(0,'tools')
from test_gp50_flash import CapturedLoader, FakeLink, flash
flash.Timing.settle=flash.Timing.begin_settle=0
loader=CapturedLoader()
with tempfile.TemporaryDirectory() as tmp:
    path=Path(tmp)/'example.bin'
    path.write_bytes(sys.stdin.buffer.read())
    pair=flash.candidate(path)
    assert flash.run_session(FakeLink(loader),pair,lambda _:None)
    assert loader.written == dict(pair)
    print(sha256(b''.join(loader.frames)).hexdigest())
`;
  assert.equal(execFileSync('python3',['-c',script],{cwd:root,input:raw,encoding:'utf8'}).trim(),wire.hash);
});
test('wrong model, broken CRC, bad addresses, truncation, unrecognised hash and broken ZIP stop', async()=>{
  for (const pos of [0, 16, 60, 64, 68, 74, 189, raw.length-1, 29]) {
    const blob=raw.slice(); blob[pos]^=1;
    await assert.rejects(inspect(blob));
  }
  await assert.rejects(inspect(raw.subarray(0,100)));
  await assert.rejects(inspect(hex('504b0304')));
  await assert.rejects(inspect(readFileSync(new URL('docs/flasher/firmware/GP-5_tremolo.bin',root))),/модель/);
  await assert.rejects(rehearse({hash:V110}));
  const lab=await inspect(raw);
  await assert.rejects(rehearseReturn(lab,lab));
  await assert.rejects(rehearseReturn({hash:V110},lab));
  await assert.rejects(rehearseReturn({...lab,hash:V110},lab),/отличается/);
});
test('reply requires exact length, valid nibbles, command, index and CRC',()=>{
  assert.equal(parseStatus(stock),'stock');
  assert.equal(parseStatus(loader),'loader');
  for (let i=0;i<stock.length;i++) {
    const corrupt=stock.slice(); corrupt[i]^=1;
    assert.equal(parseStatus(corrupt),null);
  }
  const invalid=loader.slice(); invalid[7]+=16;
  assert.equal(parseStatus(invalid),null);
  assert.equal(parseStatus(new Uint8Array([...loader,0xf7])),null);
});
function fixture(name='GP-50',answer=stock) {
  const port=()=>Object.assign(new EventTarget(),{name,state:'connected',
    async open(){this.used=true;},async close(){this.closed=true;}});
  const input=port(), output=port(), sent=[];
  output.send=bytes=>{
    sent.push(Buffer.from(bytes).toString('hex'));
    if(answer) input.dispatchEvent(Object.assign(new Event('midimessage'),{data:answer}));
  };
  const access=Object.assign(new EventTarget(),{
    inputs:new Map([['in',input]]),outputs:new Map([['out',output]])});
  return {access,input,output,sent};
}
test('stock and loader receive exactly one status query, ports close on timeout',async()=>{
  for(const [answer,mode] of [[stock,'stock'],[loader,'loader'],[null,null]]) {
    const t=fixture('GP-50:GP-50 MIDI 1 16:0',answer);
    if(mode) assert.deepEqual(await probe(t.access),{mode});
    else await assert.rejects(probe(t.access,5));
    assert.deepEqual(t.sent,['f0050900010000000201020300f7']);
    assert.ok(t.input.closed&&t.output.closed);
  }
});
test('never confirm an Open FW trial, never probe ambiguous ports, GP-5 or Bluetooth',async()=>{
  for (const name of ['GP-5','GP-500','GP-50 Bluetooth','BLE GP-50','OTHERGP-50','GP-50 Open FW']) {
    const t=fixture(name);
    if (name.endsWith('Open FW')) assert.equal((await probe(t.access)).mode,'open-port');
    else await assert.rejects(probe(t.access));
    assert.equal(t.sent.length,0); assert.equal(t.input.used,undefined);
  }
  const t=fixture();
  t.access.inputs.set('two',fixture().input);
  await assert.rejects(probe(t.access));
  assert.equal(t.sent.length,0);
  const renamed=fixture();
  renamed.input.manufacturer='GP-50 Open';
  assert.equal((await probe(renamed.access)).mode,'open-port');
  assert.equal(renamed.sent.length,0);
  const race=fixture();
  race.output.open=async()=>{race.input.state='disconnected';};
  await assert.rejects(probe(race.access)); assert.equal(race.sent.length,0);
});
for (const [env,hash] of [['GP50_105',V105],['GP50_110',V110]]) {
  if (process.env[env]) test('official local file '+env,async()=>{
    const image=await inspect(new Uint8Array(readFileSync(process.env[env])));
    assert.equal(image.hash,hash);
    assert.equal(image.sections.length,5);
    if(hash===V105) assert.equal((await rehearse(image)).frames,76049);
    else {
      const result=await rehearseReturn(image,await inspect(raw));
      assert.equal(result.forward.frames,5554);
      assert.equal(result.restore.frames,77670);
      assert.equal(result.restore.bytes,3727948);
      assert.deepEqual(result.restore.plan.map(p=>p.packets),[2550,75113]);
      assert.equal(result.simulationOnly,true);
      assert.equal(result.physicalRestoreVerified,false);
      assert.equal(result.hardwareWrite,false);
      assert.equal(image.compressed,true);
      image.sections[3].data[100]^=1;
      await assert.rejects(rehearse(image),/отличается/);
    }
  });
}

import {backupPresets,checkBank,matchBank} from '../docs/gp50/backup.mjs';
import {withStockReader} from '../docs/gp50/protocol.mjs';

// Build the complete request/reply pairs independently with the Python wire
// codec. Duplicate names deliberately force verification of the entire preset.
const bankWire=JSON.parse(execFileSync('python3',['-c',`
import sys, json, struct
sys.path.insert(0,'tools')
from gp5_proto import build_sysex as frame
pairs={}
def add(key, data):
    query=b'\\x12'+bytes([key]) if isinstance(key,int) else key
    answer=query[:2]+data
    parts=[answer[i:i+19] for i in range(0,len(answer),19)]
    pairs[frame(1,0,query).hex()]=[frame(len(parts),i,p).hex() for i,p in enumerate(parts)]
add(0x10,bytes.fromhex('01010400000101010202040024000000'))
add(0x43,bytes([71,0]))
add(0x45,b'\\x01')
for code,count in [(0x20,20),(0x24,80)]:
    add(code,bytes(count)+b''.join(struct.pack('16s',b'private asset') for _ in range(count)))
names=[b'../same name' if i!=99 else b'last' for i in range(100)]
add(0x40,b''.join(struct.pack('<I16s',i,n) for i,n in enumerate(names)))
for i,n in enumerate(names):
    add(struct.pack('<BBI',0x12,0x4f,i),struct.pack('<I16s',0xffffffff,n)+bytes([i])*511)
print(json.dumps(pairs))
`],{cwd:root,encoding:'utf8'}));

function quickBank(t,intercept=()=>{},clean=false) {
  // Fast synthetic transport. No production timeouts or pacing are disabled on the page.
  const timer=globalThis.setTimeout;
  t.mock.method(globalThis,'setTimeout',(fn,ms,...args)=>timer(fn,ms===120 ? 0 : ms===2600 ? 100 : ms,...args));
  const f=fixture();
  const send=f.output.send;
  f.output.send=bytes=>{
    if (!f.sent.length) return send(bytes);
    const key=Buffer.from(bytes).toString('hex');
    f.sent.push(key);
    assert.ok(Object.hasOwn(bankWire,key),'Only exact, single-frame read requests are permitted');
    const frames=bankWire[key].map(raw=>hex(clean && raw==='f0070a000100000003010204050001f7' ?
      'f0070d000100000003010204050000f7' : raw));
    intercept(f,frames);
    for (const data of frames) f.input.dispatchEvent(Object.assign(new Event('midimessage'),{data}));
  };
  return f;
}

test('stock 1.1.0 bank: two full passes, names, globals, valid ZIP and 100 exact .prst files', async t=>{
  const f=quickBank(t);
  const history=[];
  const zip=await backupPresets(f.access,{progress:state=>history.push(state)});
  assert.equal(f.sent[0],'f0050900010000000201020300f7');
  assert.equal(f.sent.length,213);
  assert.deepEqual(f.sent.slice(7,107),f.sent.slice(107,207).reverse());
  assert.equal(new Set(f.sent.slice(7,107)).size,100);
  assert.ok(f.input.closed && f.output.closed);
  const done=history.at(-1);
  assert.deepEqual([done.mode,done.stage,done.firmware,done.read,done.verified,done.unsaved],
                   ['stock','ready','1.1.0',100,100,true]);
  assert.doesNotMatch(JSON.stringify(history),/private asset|same name/);
  const checker=`
import io, hashlib, sys, zipfile, json
sys.path.insert(0,'tools')
from gp5_proto import crc8
z=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()))
assert z.testzip() is None and len(z.namelist())==len(set(z.namelist()))==102
meta=json.loads(z.read('Backup.json'))
assert len(meta['presets'])==100 and meta['activeSlot']==71 and meta['unsavedEditsExcluded']
assert len(meta['irSlots'])==20 and len(meta['snapToneSlots'])==80
assert not meta['assetAudioIncluded'] and meta['snapToneSlots'][79]['name']=='private asset'
assert z.read('globals.bin')==bytes.fromhex('121001010400000101010202040024000000')
for slot,p in enumerate(meta['presets']):
    assert slot==p['slot'] and p['file'].startswith(f'Presets/{slot:02}_')
    assert p['file'].count('/')==1 and '..' not in p['file'] and p['file'].endswith('.prst')
    data=z.read(p['file'])
    assert len(data)==552 and data[:20]==b'GP-50'+bytes(13)+bytes([1,0])
    assert data[20]==crc8(data[21:]) and data[21:25]==bytes([255])*4
    assert data[25:41].rstrip(bytes([0])).decode()==p['name']
    assert data[41:]==bytes([slot])*511 and hashlib.sha256(data).hexdigest()==p['sha256']
`;
  execFileSync('python3',['-c',checker],{cwd:root,input:zip});
});

test('backup rejects non-stock mode, ambiguous devices, and non-whitelisted messages',async()=>{
  for (const [name,answer,count] of [['GP-50',loader,1],['GP-50 Open FW',stock,0],['GP-5',stock,0]]) {
    const f=fixture(name,answer);
    await assert.rejects(backupPresets(f.access));
    assert.equal(f.sent.length,count);
  }
  for (const args of [[0x60],[0x6f],[0x4f,-1],[0x4f,100],[0x4f,1.1],[0x4f],[0x10,1]]) {
    const f=fixture();
    await assert.rejects(withStockReader(f.access,read=>read(...args)));
    assert.equal(f.sent.length,1);
  }
  const ambiguous=fixture();
  ambiguous.access.outputs.set('extra',fixture().output);
  await assert.rejects(backupPresets(ambiguous.access));
  assert.equal(ambiguous.sent.length,0);
});
for (const [label,fault,reason] of [
  ['bad CRC',(_f,r)=>{r[0][1]^=1;},/Повреждён/],
  ['lost packet',(_f,r)=>r.splice(1,1),/последовательность/],
  ['short response',(_f,r)=>r.pop(),/ответа/],
  ['unplug',f=>{f.input.state='disconnected';f.access.dispatchEvent(new Event('statechange'));},/портов/]
]) test('no archive on '+label,async t=>{
  const f=quickBank(t,(port,replies)=>{if(port.sent.length===5) fault(port,replies);});
  await assert.rejects(backupPresets(f.access),reason);
  assert.equal(f.sent.length,5);
  assert.ok(f.input.closed && f.output.closed);
});
test('same name, different body on second pass must stop the backup',async t=>{
  const f=quickBank(t,(port,replies)=>{
    if (port.sent.length===109) replies.splice(0,replies.length,...bankWire[port.sent[7]].map(hex));
  });
  await assert.rejects(backupPresets(f.access),/копии слота 98 различаются/);
  assert.equal(f.sent.length,109);
});
test('cancel from the progress UI stops any further MIDI traffic',async t=>{
  const f=quickBank(t), controller=new AbortController();
  await assert.rejects(backupPresets(f.access,{signal:controller.signal,progress:s=>{
    if (s.read===1) controller.abort();
  }}),{name:'AbortError'});
  assert.equal(f.sent.length,8);
  assert.ok(f.input.closed && f.output.closed);
});

const routeWire=JSON.parse(execFileSync('python3',['-c',`
import json,sys
sys.path.insert(0,'tools')
from gp5_proto import build_sysex as f
def request(selector):
    return f(1,0,bytes([0x12,selector])).hex()
def packet(body):
    return f(1,0,bytes.fromhex(body)).hex()
print(json.dumps(dict(read=[request(i) for i in [0x30,0x10,0x45,0x40,0x20,0x24]],
                      clean=packet("124500"),other=packet("12100101040005000101"),
                      changed=f(18,0,bytes.fromhex("122001")+bytes(16)).hex())))
`],{cwd:root,encoding:'utf8'}));

// Each click sees newly enumerated ports. Only whitelisted read requests have replies.
function routeDevice(fault) {
  const f=fixture();
  f.output.send=bytes=>{
    const request=Buffer.from(bytes).toString('hex');
    const index=f.sent.length;
    f.sent.push(request);
    assert.equal(request,routeWire.read[index]);
    if (fault==='unplug' && index===3) {
      f.input.state='disconnected';
      f.access.dispatchEvent(new Event('statechange'));
      return;
    }
    const answers=index===0 ? [stock] : bankWire[request].map(hex);
    if (index===2 && fault!=='edits') answers[0]=hex(routeWire.clean);
    if (index===1 && fault==='version') answers[0]=hex(routeWire.other);
    if (index===4 && fault==='changed') answers[0]=hex(routeWire.changed);
    for (const data of answers) f.input.dispatchEvent(Object.assign(new Event('midimessage'),{data}));
  };
  return f;
}

for (const changed of [false,true]) test('recovery: stock, loader, stock, catalog changed='+changed,async t=>{
  const {check,report}=recoveryCheck();
  const timer=globalThis.setTimeout;
  t.mock.method(globalThis,'setTimeout',(fn,ms,...args)=>timer(fn,ms===120 ? 0 : ms,...args));
  const first=routeDevice();
  const pending=check(first.access);
  await assert.rejects(check(first.access),/выполняется/);
  await pending;
  assert.equal(report.stage,'loader');
  const wrong=fixture();
  await assert.rejects(check(wrong.access),/обычная/);
  assert.equal(report.stage,'loader');
  const mid=fixture('GP-50',loader);
  await check(mid.access);
  assert.equal(report.stage,'after');
  const again=fixture('GP-50',loader);
  await assert.rejects(check(again.access),/загрузчик/);
  const last=routeDevice(changed?'changed':undefined);
  await check(last.access);
  for (const port of [first,wrong,mid,again,last]) {
    assert.ok(port.input.closed && port.output.closed);
    assert.deepEqual(port.sent,port===first || port===last ? routeWire.read : routeWire.read.slice(0,1));
  }
  assert.deepEqual([report.before.firmware,report.loader.mode,report.after.firmware],['1.1.0','loader','1.1.0']);
  assert.equal(report.stage,changed?'changed':'done');
  assert.deepEqual(report.catalogMatch,{presets:true,ir:!changed,snapTone:true});
  assert.equal(report.physicalRestoreVerified,false);
  assert.equal(report.identityVerified,false);
  assert.doesNotMatch(JSON.stringify(report),/private asset|same name|lists|last/);
  await assert.rejects(check(last.access),/завершена/);
});

test('recovery cannot advance on unsaved edits, wrong version, disconnect, ambiguous ports or open FW',async t=>{
  const {check,report}=recoveryCheck();
  const timer=globalThis.setTimeout;
  t.mock.method(globalThis,'setTimeout',(fn,ms,...args)=>timer(fn,ms===120 ? 0 : ms,...args));
  const ambiguous=fixture();
  ambiguous.access.inputs.set('extra',fixture().input);
  for (const [dev,n,re] of [
    [routeDevice('edits'),3,/несохранённые/],[routeDevice('version'),2,/1\.0\.5/],
    [routeDevice('unplug'),4,/портов/],[ambiguous,0,/одна/],
    [fixture('GP-50 Open FW'),0,/Open FW/],[fixture('GP-50',loader),1,/загрузчик/]
  ]) {
    await assert.rejects(check(dev.access),re);
    assert.equal(dev.sent.length,n);
    assert.equal(report.stage,'before');
    assert.ok(!report.before);
  }
});

import {bindLoader,loaderFilter,check04a,LAB04A} from '../docs/gp50/bench.mjs';
import {digest} from '../docs/gp50/container.mjs';

test('post-restore check compares all saved bytes and asset lists on 1.1.0 without writes',async t=>{
  const f=quickBank(t);
  const zip=await backupPresets(f.access);
  const bank=await checkBank(zip);
  f.sent.length=0;
  await assert.rejects(matchBank(f.access,bank,()=>{}),/правки/);
  const clean=quickBank(t,undefined,true);
  let matched=0;
  assert.deepEqual(await matchBank(clean.access,bank,n=>matched=n),{presets:[],ir:[],snapTone:[]});
  assert.equal(matched,100);
  assert.equal(clean.sent.length,109);
  bank.bodies[2][52]^=1; bank.bodies[88][53]^=1;
  bank.irSlots[19].flag^=1; bank.snapToneSlots[9].name='different'; clean.sent.length=0;
  const diff=await matchBank(clean.access,bank,()=>{});
  assert.deepEqual(diff,{presets:[2,88],ir:[19],snapTone:[9]});
  assert.doesNotMatch(JSON.stringify(diff),/different|private|same name/);
  const boot=fixture('GP-50',loader);
  await assert.rejects(matchBank(boot.access,bank,()=>{}),/обычном/);
  assert.equal(boot.sent.length,1);
  const ctl=new AbortController();clean.sent.length=0;
  await assert.rejects(matchBank(clean.access,bank,()=>ctl.abort(),ctl.signal),/abort/i);
  assert.equal(clean.sent.length,6);
  for(const i of [0,240,2000,zip.length-1]) {
    const bad=zip.slice();bad[i]^=1;
    await assert.rejects(checkBank(bad));
  }
  await assert.rejects(checkBank(zip.slice(0,-1)));
});

function pedalRig(t,intercept=()=>{}) {
  const f=fixture('GP-50',loader);
  const device={...loaderFilter,productName:'GP-50'};
  const usb=Object.assign(new EventTarget(),{getDevices:async()=>[device]});
  const rig={...f,device,usb,open:job=>bindLoader(usb,device,f.access,job)};
  f.output.send=bytes=>{
    const key=Buffer.from(bytes).toString('hex');
    f.sent.push(key);
    const result=intercept(rig,f.sent.length,key);
    if(result===false)return;
    const data=result ?? (key==='f0050900010000000201020300f7'?loader:hex('f00b02000100000003010400080000f7'));
    f.input.dispatchEvent(Object.assign(new Event('midimessage'),{data}));
  };
  return rig;
}
function fastTransfer(t){
  const timer=globalThis.setTimeout;
  t.mock.method(globalThis,'setTimeout',(fn,ms,...args)=>timer(fn,[1500,10000].includes(ms)?0:50,...args));
}
test('bench rejects ambiguous USB, changed device, GP-5, stock or Open FW before entering update',async t=>{
  for (const modify of [f=>f.device.productId=0x18a, f=>f.input.name='GP-5', f=>f.output.name='GP-50 Open FW',
    f=>f.usb.getDevices=async()=>[f.device,{...f.device}], f=>f.access.inputs.set('dup',{...f.input})]) {
    const f=pedalRig(t);modify(f);
    await assert.rejects(f.open());
    assert.equal(f.sent.length,0);
  }
  const s=pedalRig(t,()=>stock);
  await assert.rejects(s.open());assert.equal(s.sent.length,1);
  const image=await inspect(raw);
  for (const modify of [f=>f.usb.getDevices=async()=>[{...f.device}], f=>f.input.state='disconnected',
    f=>f.usb.dispatchEvent(Object.assign(new Event('disconnect'),{device:f.device}))]) {
    const f=pedalRig(t),session=await f.open();modify(f);
    await assert.rejects(session.write({...image,hash:V110},'restore',()=>{}),/порты|MIDI-порт|USB-загрузчик/);
    assert.equal(f.sent.length,1);
  }
});
test('bench rehashes before sending, and rejects 1.0.5 or crossed actions',async t=>{
  const image=await inspect(raw.slice());
  for (const [value,action] of [[image,'restore'],[{...image,hash:V105},'restore'],[image,'install'],[{...image,hash:V110},'install'],[{...image,hash:V110},'restore']]) {
    const f=pedalRig(t),session=await f.open();
    await assert.rejects(session.write(value,action,()=>{}));
    assert.equal(f.sent.length,1);
  }
});
test('the recovery page does not expose the trial and rejects the old install action',async t=>{
  const html=readFileSync(new URL('docs/gp50/lab04.html',root),'utf8');
  const js=readFileSync(new URL('docs/gp50/lab04.mjs',root),'utf8');
  assert.doesNotMatch(html,/id="install"/);
  assert.doesNotMatch(js,/brk50\.fixture|['"]install['"]/);
  const f=pedalRig(t),session=await f.open();
  await assert.rejects(session.write(await inspect(raw),'install',()=>{}),/отключена/);
  assert.equal(f.sent.length,1);
  assert.ok(f.input.closed && f.output.closed);
});
test('bench stops on timeout, NAK, wrong state, malformed ACK or disconnect. No retry',{skip:!process.env.GP50_110},async t=>{
  fastTransfer(t);
  const image=await inspect(new Uint8Array(readFileSync(process.env.GP50_110)));
  for (const [n,response] of [[2,stock],[3,hex('f00b0b000100000003010400080003f7')],[4,false],[7,stock],[8,'lost'],[77671,false]]) {
    const f=pedalRig(t,(rig,i)=>{
      if(i!==n)return;
      if(response!=='lost')return response;
      rig.input.state='disconnected';rig.access.dispatchEvent(new Event('statechange'));return false;
    });
    const session=await f.open();
    await assert.rejects(session.write(image,'restore',()=>{}));
    assert.equal(f.sent.length,n);
    assert.ok(f.input.closed && f.output.closed);
    await assert.rejects(session.write(image,'restore',()=>{}));
    assert.equal(f.sent.length,n);
  }
});
test('bench restore transmits only the byte-exact approved packets',
  {skip:!process.env.GP50_110},async t=>{
    fastTransfer(t);
    const image=await inspect(new Uint8Array(readFileSync(process.env.GP50_110)));
    const f=pedalRig(t),session=await f.open();
    assert.equal(f.sent.length,1); // status only until the deliberate action
    const summary=await session.write(image,'restore',()=>{});
    assert.deepEqual(summary,await rehearse(image));
    assert.equal(await digest(Buffer.from(f.sent.slice(1).join(''),'hex')),summary.hash);
    assert.equal(f.sent.length,1+77670);
    assert.ok(f.input.closed && f.output.closed);
  });

test('04A takes just the pinned image, freshly armed boot record and exact two-section stream',async t=>{
  fastTransfer(t);
  const gzip=readFileSync(new URL('docs/gp50/brk50.fixture.gz',root));
  const {image,summary}=await check04a(gzip);
  assert.equal(image.hash,LAB04A);
  assert.equal(image.name,'BRK50 0.1.0-lab.4.1');
  assert.equal(summary.frames,5554);
  assert.deepEqual((await check04a(raw)).summary,summary);
  assert.deepEqual(image.sections.map(s=>s.id),[0x63,0x62]);
  assert.equal(await digest(image.sections[0].data),'303ed30bf539e790ec2d3723c70c2ecd1fe13d702a5351e6d19daaeacd1e9690');
  const f=pedalRig(t),session=await f.open('lab04a');
  assert.equal(f.sent.length,1);
  assert.ok(session.valid);
  const phases=[];
  const actual=await session.write(image,'lab04a',step=>{
    if(step.phase!=='data')phases.push(step.phase);
  });
  assert.deepEqual(actual,summary);
  assert.deepEqual(phases,['status','start','erase','finish','erase','finish','restart']);
  assert.equal(await digest(Buffer.from(f.sent.slice(1).join(''),'hex')),summary.hash);
  assert.equal(f.sent.length,5555);
  assert.ok(!session.valid && f.input.closed && f.output.closed);
  await assert.rejects(session.write(image,'lab04a',()=>{}));
  assert.equal(f.sent.length,5555);
});

test('04A rejects stale, wrong-direction, truncated, reordered and tampered data before starting',async t=>{
  const retired='8e3edabed8ca0a875e0c0204b3dba43d62673dc24c51e828d5d12266ede520d4';
  await assert.rejects(check04a(raw.slice(0,105132)));
  const bad=raw.slice();bad[bad.length-1]^=1;
  await assert.rejects(check04a(bad));
  const legacy=pedalRig(t);
  await assert.rejects(legacy.open('install'));
  assert.equal(legacy.sent.length,0);
  for (const [job,action,modify] of [
    ['restore','lab04a',()=>{}], ['lab04a','restore',v=>v.hash=V110], ['lab04a','install',()=>{}],
    ['lab04a','lab04a',v=>v.hash=retired], ['lab04a','lab04a',v=>v.hash=V110],
    ['lab04a','lab04a',v=>v.sections.reverse()], ['lab04a','lab04a',v=>v.sections.shift()],
    ['lab04a','lab04a',v=>v.sections.push({id:0x65})],
    ['lab04a','lab04a',v=>v.sections[1].data[0x8600]=0xf8],
    ['lab04a','lab04a',v=>v.sections[1].data[0x8604]=0],
    ['lab04a','lab04a',v=>v.sections[0].data[42]^=1],['lab04a','lab04a',v=>v.sections[1].data[140]^=1]
  ]) {
    const image=await inspect(raw.slice());
    const f=pedalRig(t),session=await f.open(job);
    modify(image);
    await assert.rejects(session.write(image,action,()=>{}));
    assert.equal(f.sent.length,1);
  }
});

test('04A stops at the first lost ACK, rejection, device change or ambiguous reboot, without retry',async t=>{
  fastTransfer(t);
  const {image}=await check04a(raw);
  const nak=hex('f00b0b000100000003010400080003f7');
  for (const [at,response] of [[2,stock],[3,nak],[4,false],[5,'lost'],[10,stock],[2492,nak],[5555,false]]) {
    const f=pedalRig(t,(rig,n)=>{
      if(n!==at)return;
      if(response!=='lost')return response;
      rig.usb.dispatchEvent(Object.assign(new Event('disconnect'),{device:rig.device}));return false;
    });
    const session=await f.open('lab04a');
    await assert.rejects(session.write(image,'lab04a',()=>{}));
    await assert.rejects(session.write(image,'lab04a',()=>{}));
    assert.equal(f.sent.length,at);
    assert.ok(!session.valid && f.input.closed && f.output.closed);
  }
});
