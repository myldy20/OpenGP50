/* Compile the fixed 160x128 GP-50 boot panel into 16-bit RLE for OpenGP50.
 * Run with node tools/boot.mjs. No fonts, bitmaps or third-party marks. */
import {writeFileSync} from "node:fs";
const pixels=new Uint16Array(160*128), colors=[0x0b1019,0xf5f6f3,0x62f5c5,0xffbb56,0x30404b].map(c=>((c&248)<<8)|((c&0xfc00)>>>5)|(c>>>19));
function rect(x,y,w,h,c){for(let i=y;i<y+h;i++)pixels.fill(colors[c],160*i+x,160*i+x+w);}
const glyphs={B:[30,17,17,30,17,17,30],R:[30,17,17,30,20,18,17],K:[17,18,20,24,20,18,17],5:[31,16,16,30,1,1,30],0:[14,17,19,21,25,17,14],A:[14,17,17,31,17,17,17],L:[16,16,16,16,16,16,31]};
function print(s,x,y,d,c){for(let a of s){glyphs[a].forEach((v,j)=>{for(let k=0;k<5;k++)if(v&(16>>k))rect(x+k*d,y+j*d,d,d,c)});x+=6*d;}}
rect(0,0,160,128,0);print("BRK",22,29,4,1);print("50",94,29,4,2);
for(let i=0;i<16;i++) rect(17+i*8,66,6,(i%4==0)?5:2,i%4?4:2);
print("LAB",63,84,2,3);
const pairs=[]; for(let v of pixels){if(pairs.length&&pairs.at(-1)[1]==v)pairs.at(-1)[0]++;else pairs.push([1,v]);}
writeFileSync(new URL("../nds32/firmware_logo.h",import.meta.url),
"/* BRK50 lab panel. Source: tools/boot.mjs */\n#include <stdint.h>\nstatic const struct { uint16_t count, colour; } boot_logo[] = {\n"+pairs.map(([n,v])=>"    {"+n+",0x"+v.toString(16)+"},").join("\n")+"\n};\n#define BOOT_LOGO_RUNS "+pairs.length+"u\n#define BOOT_LOGO_H 128u\n");
