/* BRK50. Same parameter table and fw_process as the ARM build.
 * No USB, updater or access to a physical device. 64 frames each call. */
#include <stdint.h>
#include <stddef.h>
#define GP50_BOARD 1
#define GP5_BLOCK 64u
#define GP5_SAMPLE_RATE 44100u
#define GP5_CODE_RAM
#define GP5_LARGE
#define GP5_HAS_PARAMS
#include "gp5_params.h"
int32_t gp5_param_values[GP5_NPARAMS];
#include "../dsp/firmware.h"
#ifdef __wasm__
void *memset(void *d,int c,size_t n) {
    for(size_t i=0;i<n;i++) ((uint8_t*)d)[i]=(uint8_t)c;
    return d;
}
void *memcpy(void *d,const void *s,size_t n) {
    for(size_t i=0;i<n;i++) ((uint8_t*)d)[i]=((const uint8_t*)s)[i];
    return d;
}
#endif
static float samples[192];
static int32_t mono[64], left[64], right[64];
float *area(void){return samples;}
void reset_audio(void) {
    memset(&br,0,sizeof(br));
    for(unsigned i=0;i<GP5_NPARAMS;i++) gp5_param_values[i]=gp5_param_table[i].def;
    fw_init();
}
void set_param(unsigned i,int v) {
    if (i>=GP5_NPARAMS) return;
    const gp5_param_desc_t *d=&gp5_param_table[i];
    int val=v>d->max?d->max:v<d->min?d->min:v;
    gp5_param_values[i]=val; fw_param(i,val);
}
void process64(void) {
    for(unsigned i=0;i<64;i++) mono[i]=to_s32(samples[i]);
    fw_process(mono,left,right);
    for(unsigned i=0;i<64;i++) {
        samples[64+i]=(float)left[i]*(1.f/2147483648.f);
        samples[128+i]=(float)right[i]*(1.f/2147483648.f);
    }
}
