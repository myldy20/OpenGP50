/* BRK50, MIT. Audio for the GP-50 configuration of OpenGP50 only. */
#if !defined(GP50_BOARD) || !GP50_BOARD || GP5_SAMPLE_RATE != 44100 || GP5_BLOCK != 64
#error BRK50 requires the GP-50 target at 44100 Hz with 64-sample blocks.
#endif
#include "../vendor/frost/effects/amp_heads/amp_heads.c"
#include "speaker.h"

enum { OFF, ECHO, BREAK, REV, HALF };
#define TAPE_N 32768u
#define MASK (TAPE_N-1u)
#define B_PARAM(k) ((unsigned)gp5_param(GP5_P_##k))
static int16_t tape[TAPE_N] GP5_LARGE;
static float tank[4][1867] GP5_LARGE;
static const unsigned lens[4] = { 1087, 1283, 1559, 1867 };
static float src64[64], post64[64];
static struct {
    FrostAmpHead head;
    unsigned amp, cab, fx, route, pos, span, valid, index, anchor, span0;
    unsigned trig, step, active, manual, quiet, tap, old_tap, rp[4], age;
    float sos[6][2], filt[4], fb, level, mix, space, engaged, vol, echo_lp, decay, xf;
    float gain[7];
    unsigned primed;
} br;

static inline float clip1(float x) { return x>0.99995f ? 0.99995f : x< -0.99995f ? -0.99995f : x; }
static inline int32_t to_s32(float x) { return (int32_t)(clip1(x)*2147483648.f); }
static inline float read_ring(unsigned pos) { return (float)tape[pos & MASK]*(1.f/32768.f); }
static inline float limit_step(float a,float b,float d)
{ return a < b - d ? a + d : a > b + d ? a - d : b; }
static void clear_fx(void)
{
    br.pos=br.valid=br.index=br.active=br.manual=br.trig=br.quiet=br.step=br.age=0;
    br.vol=br.echo_lp=0; br.tap=0; br.xf=1;
    for (unsigned i=0;i<4;i++) { br.rp[i]=0; br.filt[i]=0; }
}
static void fw_init(void)
{
    br.amp=br.cab=br.fx=br.route=99;
    br.level=0; br.engaged=0; br.primed=0;
    clear_fx();
}
static void fw_param(uint32_t id, int32_t value) { (void)id; (void)value; }
#if defined(GP5_FIRMWARE) && defined(__arm__)
#include "../brk50_trial.h"
/* Signal evidence is digital, before the final output gain. Nothing here
 * can establish that the analog path is audible. Require a separate SAVE. */
static unsigned played, evidence[2];
static inline void observe(unsigned on,const int32_t *in,const int32_t *out) {
    if ((played & (1u << on)) || !ST[24] || B_PARAM(ROUTE) || B_PARAM(HOLD) ||
        (on && (!(played & 1u) || B_PARAM(AMP)!=2 || br.engaged<1.f))) return;
    /* Several blocks with live input and left output, not just a nonzero ADC bit. */
    for (unsigned i=0;i<64;i+=4) {
        if ((in[i] > 2097152 || in[i] < -2097152) && (out[i] > 131072 || out[i] < -131072)) {
            if (++evidence[on] >= 8u) played |= 1u << on;
            break;
        }
    }
}
static int fw_command(uint32_t cmd,const uint8_t *p,uint32_t n) {
    if (cmd!=BRK50_HEALTH || n!=4 || p[2]!=4 || p[3]) return 0;
    uint32_t err=gp50_codec_nacks | ((ST[3] || ST[8]) ? 0x10000u : 0) |
                 ((!ST[24] || !B_PARAM(LEVEL) || dsp_quiet) ? 0x20000u : 0);
    uint32_t r[6]={cmd | (BRK50_BYTES<<16),BRK50_TAG,ST[13],ST[31],err,played};
    gp5_reply((const uint8_t *)r,sizeof r);
    return 1;
}
#else
#define observe(on,in,out) ((void)0)
static int fw_command(uint32_t cmd,const uint8_t *p,uint32_t n)
{ (void)cmd; (void)p; (void)n; return 0; }
#endif

/* Four mutually coupled, prime-length delays with a unitary reflection
 * matrix. Old memory stays inaudible after reset until each line wraps. */
static inline void room_step(float x, float *l, float *r)
{
    float v[4], sum=0;
    for (unsigned j=0;j<4;j++) {
        float a=br.age>=lens[j]?tank[j][br.rp[j]]:0;
        br.filt[j]+=.39f*(a-br.filt[j]); v[j]=br.filt[j]; sum+=v[j];
    }
    for (unsigned j=0;j<4;j++) {
        float s=j&1u?-x:x;
        tank[j][br.rp[j]]=.38f*s + br.decay*(v[j]-.5f*sum);
        if (++br.rp[j]>=lens[j]) br.rp[j]=0;
    }
    if (br.age<1867u) ++br.age;
    *l=.65f*(v[0]-v[2]+v[3]); *r=.65f*(v[1]+v[2]-v[3]);
}
static inline float cab_step(float x, unsigned cab)
{
    if (!cab) return x;
    for (unsigned j=0;j<6;j++) {
        const float *c=speaker[cab-1][j]; float *s=br.sos[j];
        float y=x*c[0]+s[0];
        s[0]=x*c[1]-c[3]*y+s[1]; s[1]=x*c[2]-c[4]*y; x=y;
    }
    return x;
}
static inline void push_sample(float x)
{
    tape[br.pos]=(int16_t)(clip1(x)*32768.f);
    br.pos=(br.pos+1u)&MASK;
    if (br.valid<TAPE_N) ++br.valid;
}
static inline float echo_step(float x, unsigned hold)
{
    float w=br.valid>=br.tap ? read_ring(br.pos-br.tap) : 0;
    if (br.xf<1) {
        float old=br.valid>=br.old_tap?read_ring(br.pos-br.old_tap):0;
        w=old+br.xf*(w-old); br.xf+=1.f/1024;
    }
    br.echo_lp+=.34f*(w-br.echo_lp);
    push_sample(hold?w:x+br.fb*br.echo_lp);
    return w;
}
static inline void capture_slice(unsigned span, unsigned stop)
{
    br.anchor=stop; br.span0=span; br.span=span; br.index=br.step=0;
    br.active=1; br.vol=1;
}
/* Input detector listens to the uncompressed guitar. A quiet gap triggers a
 * four-step fill using the sound right BEFORE the gap. A new pick kills it.
 * Manual capture (FS B) loops while held. All grains have edge tapers. */
static inline float slice_step(float raw,float x,unsigned fx,unsigned hold,float threshold,unsigned span)
{
    float mag=raw<0?-raw:raw;
    if (mag>threshold) { br.quiet=0; br.trig=1; }
    else if (br.quiet<1200u) ++br.quiet;
    if (!br.active && hold && br.valid>=256u)
        capture_slice(br.valid<span?br.valid:span,br.pos);
    if (!br.active && !hold && fx>=BREAK && br.trig && br.quiet>=882u) {
        br.trig=0;
        if (br.valid>882u+256u) {
            unsigned len=br.valid-882u;
            capture_slice(len<span?len:span,(br.pos-882u)&MASK);
        }
    }
    if (hold) br.trig=0; /* release must not start a second automatic fill */
    if (br.active && !hold && (br.manual || mag>threshold || br.vol<1))
        br.vol=limit_step(br.vol,0,.0125f);
    br.manual=hold;
    if (!br.active || br.vol<=0) {
        br.active=0; push_sample(x); return 0;
    }
    unsigned i=br.index, n=br.span;
    unsigned rev=fx==REV || (fx==BREAK && (br.step&3u)==2u);
    unsigned half=fx==HALF || (fx==BREAK && (br.step&3u)==3u);
    unsigned j=rev?n-1-i:half?i/2:i;
    unsigned k=br.anchor-n+j;
    float y=read_ring(k);
    if (half && (i&1u)) y=.5f*(y+read_ring(k+1));
    float window=(float)(i<n-1-i?i:n-1-i)*(1.f/88.f);
    y*=br.vol*(window<1?window:1);
    if (++br.index>=n) {
        br.index=0; br.step=(br.step+1)&3u;
        if (!br.step && !hold) br.active=0;
        if (fx==BREAK) br.span=(br.step==1||br.step==2)?br.span0/2:br.span0;
    }
    return y;
}
static GP5_CODE_RAM void fw_process(const int32_t *in,int32_t *out_left,int32_t *out_right)
{
    unsigned amp=B_PARAM(AMP),cab=B_PARAM(CAB),fx=B_PARAM(FX),wet=B_PARAM(ROUTE);
    unsigned hold=B_PARAM(HOLD),on=B_PARAM(ON);
    unsigned n=2646000u/(B_PARAM(BPM)*(2u<<B_PARAM(GRID)));
    float level=(float)B_PARAM(LEVEL)*.01f, mix=(float)B_PARAM(MIX)*.01f;
    float space=(float)B_PARAM(ROOM)*.01f, sense=(float)(100-B_PARAM(SENS))*.01f;
    float threshold=.0009f+.075f*sense*sense;
    if (br.amp!=amp || br.cab!=cab || br.fx!=fx || br.route!=wet) {
        if (amp && amp!=br.amp) frost_amphead_reset(&br.head,amp-1u);
        for(unsigned j=0;j<6;j++) br.sos[j][0]=br.sos[j][1]=0;
        br.amp=amp; br.cab=cab; br.fx=fx; br.route=wet;
        clear_fx();
    }
    if(!on && br.engaged==0) {
        if (br.primed) { clear_fx(); br.primed=0; br.amp=99; }
        for(unsigned i=0;i<64;i++) {
            br.level=limit_step(br.level,level,1.f/256.f);
            out_left[i]=out_right[i]=wet?0:to_s32((float)in[i]*(1.f/2147483648.f)*br.level);
        }
        observe(0,in,out_left);
        return;
    }
    unsigned tap=(n*3u)/2u; if (tap>MASK) tap=MASK;
    if (tap!=br.tap) { br.old_tap=br.tap; br.xf=br.tap?0:1; br.tap=tap; }
    br.fb=.01f*B_PARAM(REGEN); br.decay=.44f+.0051f*B_PARAM(DECAY);
    for(unsigned i=0;i<64;i++) src64[i]=(float)in[i]*(1.f/2147483648.f);
    if (amp) {
        float p[7]={B_PARAM(GAIN),B_PARAM(BASS),B_PARAM(MID),B_PARAM(HIGH),B_PARAM(BRITE),B_PARAM(MASTER),45.f};
        for(unsigned i=0;i<7;i++) br.gain[i]=br.primed?br.gain[i]+.2f*(p[i]-br.gain[i]):p[i];
        frost_amphead_block(&br.head,src64,post64,64,br.gain,0);
    }
    br.primed=1;
    for(unsigned i=0;i<64;i++) {
        br.level=limit_step(br.level,level,1.f/256.f);
        br.mix=limit_step(br.mix,mix,1.f/320.f);
        br.space=limit_step(br.space,space,1.f/320.f);
        br.engaged=limit_step(br.engaged,on?1.f:0.f,1.f/192.f);
        float a=cab_step(amp?post64[i]:src64[i],cab);
        float s=fx==ECHO?echo_step(a,hold):slice_step(src64[i],a,fx,hold,threshold,n);
        float echo=s*br.mix, l,r;
        room_step(a+.67f*echo,&l,&r);
        float base=wet?0:src64[i];
        float sum=base+br.engaged*((wet?0:a)-base+echo);
        float room=br.engaged*br.space;
        out_left[i]=to_s32(br.level*(sum+room*l));
        out_right[i]=to_s32(br.level*(sum+room*r));
    }
    if(on) observe(1,in,out_left);
}
