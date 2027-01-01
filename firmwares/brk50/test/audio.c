/* Offline assertions on the same fw_process() used on the pedal. */
#include <assert.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include "../web/bridge.c"
static double phase;
static float run(unsigned blocks, float drive) {
    float pk=0;
    while (blocks--) {
        for(int i=0;i<64;i++) {
            samples[i]=drive*(float)sin(phase);
            phase+=6.283185307179586*114.0/44100;
        }
        process64();
        for(int j=64;j<192;j++) {
            assert(isfinite(samples[j]) && fabsf(samples[j])<1);
            if(fabsf(samples[j])>pk)pk=fabsf(samples[j]);
        }
    }
    return pk;
}
static void clean(void) {
    reset_audio();
    set_param(GP5_P_ON,1);
    set_param(GP5_P_LEVEL,100);
    set_param(GP5_P_ROOM,0);
    set_param(GP5_P_AMP,0);
    set_param(GP5_P_CAB,0);
}
int main(void) {
    reset_audio();
    assert(!gp5_param(GP5_P_ON));
    set_param(GP5_P_LEVEL,100);
    run(18,.125f);
    for(int i=0;i<64;i++) assert(fabsf(samples[i]-samples[64+i])<1e-7f);
    set_param(GP5_P_ROUTE,1);
    assert(run(20,.1f)==0);
    puts("PASS startup bypass, unity dry, wet bypass = silence");
    for(int amp=1;amp<=7;amp++){
        for(int cab=0;cab<=2;cab++){
            clean();
            set_param(GP5_P_AMP,amp);set_param(GP5_P_CAB,cab);
            float pk=run(150,.08f);
            assert(pk>.0001f);assert(pk<.99f);
            printf("amp=%d cab=%d peak=%.4f\n",amp,cab,pk);
        }
    }
    for(int f=2;f<=4;f++){
        clean();set_param(GP5_P_ROUTE,1);set_param(GP5_P_FX,f);
        assert(run(112,.12f)==0);
        assert(run(180,0)>.03f);
        run(330,0);
        assert(run(60,0)==0);
        assert(run(115,.12f)==0);
        set_param(GP5_P_HOLD,1);
        assert(run(420,0)>.03f);
        assert(run(90,0)>.03f);
        set_param(GP5_P_HOLD,0);run(5,0);
        assert(run(160,0)==0);
    }
    puts("PASS 3 slicers, silent gaps, hold, release, no stuck repeat");
    clean();set_param(GP5_P_ROUTE,1);set_param(GP5_P_FX,1);set_param(GP5_P_REGEN,0);
    run(8,0);samples[0]=.2f;process64();int first=-1;
    for(int k=1;k<136;k++) {run(1,0);for(int j=0;j<64;j++) if(samples[64+j]!=0 && first<0) first=k*64+j;}
    assert(first==8268);printf("PASS dotted sixteenth at 120 BPM, first sample %d\n",first);
    clean();set_param(GP5_P_ROUTE,1);set_param(GP5_P_ROOM,80);
    run(9,0);samples[0]=.2f;process64();assert(run(8,0)==0);
    assert(run(80,0)>.001f);assert(run(150,0)>.00001f);
    set_param(GP5_P_ON,0);run(8,0);assert(run(20,.1f)==0);
    puts("PASS isolated reverb and wet mute");
    srand(42);
    for(int i=0;i<3000;i++) {
        unsigned p=rand()%GP5_NPARAMS;
        set_param(p,(rand()%370)-60);if(i%5==0)set_param(GP5_P_ON,1);
        run(4,.93f);
        for(int j=0;j<4;j++)assert(isfinite(br.filt[j]));
    }
    puts("PASS random parameter changes (12,000 blocks), finite and bounded");
    return 0;
}
