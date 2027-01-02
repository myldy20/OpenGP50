/* Host test of the same policy as the NDS32 build. No device IO. */
#include <assert.h>
#include <string.h>
#define BRK50_TRIAL 1
#include "../nds32/trial.c"

int boot_trial = 1;
volatile uint32_t gp5_wdg_until = 10000;
static unsigned ms, disabled, writes, can_write, size, step, latency;
static uint32_t reply[7];
uint32_t gp5_ms(void) { return ms; }
void gp5_wdg_disable(void) { disabled++; }
int boot_guard_confirm(void) {
    writes++;
    if (can_write) boot_trial = 0;
    return can_write;
}
unsigned dsp_link_query(uint16_t cmd,const uint8_t *args,unsigned count,uint8_t *p,unsigned max,unsigned timeout) {
    assert(cmd==BRK50_HEALTH && count==2 && args[0]==4 && !args[1] && timeout<=30);
    assert(size<=max);
    ms+=latency;
    reply[2]+=step;
    memcpy(p,reply,size);
    return size;
}
static void poll(unsigned n,unsigned key) {
    while (n--) { ms+=250; brk50_poll(1,key); }
}
static void fresh(void) {
    last=blocks=late=since=good=released=holding=writes=disabled=latency=0;
    boot_trial=can_write=1;
    size=BRK50_BYTES; step=172; ms=5000; brk50_status=CHECK_DSP;
    gp5_wdg_until=10000;
    memcpy(reply,(uint32_t[]){0x187f11,0x344b5242,0,0,0,3},24);
}
static void still_trial(void) {
    assert(!writes && boot_trial && gp5_wdg_until && !disabled);
}
int main(void) {
    fresh();
    reply[5]=0;
    poll(5,0); assert(brk50_status==PLAY_DRY);
    reply[5]=1;
    poll(15,BRK50_SAVE); assert(brk50_status==PLAY_TWIN);
    reply[5]=3;
    poll(12,BRK50_SAVE); still_trial();  /* held across readiness */
    poll(2,0); assert(brk50_status==SAVE_READY);
    poll(8,BRK50_SAVE); still_trial();
    poll(1,BRK50_SAVE); assert(!boot_trial && writes==1 && disabled==1 && !gp5_wdg_until);
    poll(10,BRK50_SAVE); assert(writes==1);
    for (int fault=0;fault<15;fault++) {
        fresh(); poll(5,0); poll(8,BRK50_SAVE);
        switch(fault) {
        case 0: size=0; break;
        case 1: size=23; break;
        case 2: size=25; break;
        case 3: reply[0]^=1; break;
        case 4: reply[1]^=1; break;
        case 5: step=0; break;
        case 6: reply[3]++; break;
        case 7: reply[4]=1; break;
        case 8: reply[4]=0x20000; break;
        case 9: ms+=700; break;
        case 10: brk50_poll(0,BRK50_SAVE); break;
        case 11: brk50_poll(1,BRK50_SAVE | (1u<<12)); break;
        case 12: brk50_poll(1,0); break;
        case 13: ms=BRK50_TRIAL_MS-260; latency=15; break;
        case 14: reply[5]=2; break;
        }
        poll(12,BRK50_SAVE); still_trial();
    }
    fresh(); can_write=0;
    poll(6,0); poll(12,BRK50_SAVE);
    assert(brk50_status==RECORD_ERROR && writes==1 && boot_trial && !disabled && gp5_wdg_until);
    return 0;
}
