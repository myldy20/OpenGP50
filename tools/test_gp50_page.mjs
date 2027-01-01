// Node 22+. Offline protocol tests, no third-party libraries or hardware required.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {inflate, inspect, LAB, V105, V110} from '../docs/gp50/container.mjs';
import {parseStatus, probe, rehearse} from '../docs/gp50/protocol.mjs';
const root = new URL('../',import.meta.url);
const raw = await inflate(readFileSync(new URL('docs/gp50/brk50.fixture.gz',root)), 'gzip', 105036);
const hex = s => Uint8Array.from(Buffer.from(s,'hex'));
const stock = hex('f00d050001000000040101030000010000f7');
const loader = hex('f00d020001000000040101030000010001f7');

test('BRK50 matches the Python validator and captured transport including all data frames',async()=>{
  const image=await inspect(raw);
  assert.equal(image.hash,LAB);
  assert.deepEqual(image.sections.map(s=>[s.id,s.len]),[[0x63,47220],[0x62,57728]]);
  const wire=await rehearse(image);
  assert.equal(wire.frames,5532);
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
    else await assert.rejects(rehearse(image));
  });
}
