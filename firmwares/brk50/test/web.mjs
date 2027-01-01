/* Offline smoke test. No browser or audio device. */
import {readFileSync} from 'node:fs';
import {strict as assert} from 'node:assert';
const page=readFileSync(process.argv[2]||'docs/gp50/lab.html','utf8');
const script=page.match(/<script>([\s\S]*?)<\/script>/)[1];new Function(script);
const binary=Buffer.from(script.match(/atob\('([a-zA-Z0-9+/=]+)'\)/)[1],'base64');
if(process.argv[3]) assert.deepEqual(binary,readFileSync(process.argv[3]));
const wasm=new WebAssembly.Instance(new WebAssembly.Module(binary)).exports;
const data=new Float32Array(wasm.memory.buffer,wasm.area(),192);
const presets=new Function(script.slice(script.indexOf('const defaults='),script.indexOf('let val=defaults'))+'\nreturn presets.map(p=>Object.assign(defaults.slice(),p[2]))')();
let ticks=0;
for(const preset of presets){
    wasm.reset_audio();
    preset.forEach((v,i)=>wasm.set_param(i,v));
    let peak=0,side=0,tail=0;
    for(let b=0;b<620;b++){
        for(let i=0;i<64;i++)data[i]=b<144?.09*Math.sin((i+b*64)*Math.PI*2*110/44100):0;
        wasm.process64();ticks++;
        for(let i=0;i<64;i++){
            let x=data[64+i],y=data[128+i];
            assert(Number.isFinite(x+y)&&Math.max(Math.abs(x),Math.abs(y))<1);
            peak=Math.max(peak,Math.abs(x)); side=Math.max(side,Math.abs(x-y));
            if(b>164)tail=Math.max(tail,Math.abs(x));
        }
    }
    assert(peak>.01&&side>1e-6&&tail>1e-5);
    console.log('head='+preset[3], 'effect='+preset[9], 'peak='+peak.toFixed(4),'tail='+tail.toFixed(4));
    wasm.set_param(2,1);wasm.set_param(0,0);data.subarray(0,64).fill(.125);
    for(let i=0;i<12;i++)wasm.process64();
    assert(data.subarray(64).every(x=>x===0));
}
console.log('PASS: embedded WASM, four scenes, stereo room, tails, wet bypass. Blocks:',ticks);
