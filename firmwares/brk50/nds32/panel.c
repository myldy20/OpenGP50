/* BRK50 application, MIT. No direct register or flash access. */
#include "gp5_firmware.h"
#include "gp5_params.h"
#include "fonts/sans_12.h"
#include "fonts/sans_16.h"
#include "fonts/sans_20.h"
#ifdef BRK50_TRIAL
#include "boot_guard.h"
#include "../brk50_trial.h"
static const char *const hints[] = {
    "DSP CHECK","PLAY BYP","A + TWIN","SAVE 2s","HOLD SAVE","BOOT OK","BOOT ERR","RESTART"
};
static unsigned remaining;
#endif

#if !defined(GP50_BOARD) || !GP50_BOARD || GP5_SCREEN_W != 160 || GP5_SCREEN_H != 128
#error BRK50 targets the GP-50.
#endif
enum { AMP, EQ, POWER, CHOP, TIME, OUTPUT, PAGES };
typedef struct { const char *title; unsigned char id[3],step[3]; } bank_t;
static const bank_t bank[PAGES]={
    {"AMP",    {GP5_P_AMP, GP5_P_GAIN, GP5_P_CAB}, {1,2,1}},
    {"EQ",     {GP5_P_BASS,GP5_P_MID,GP5_P_HIGH}, {2,2,2}},
    {"POWER",  {GP5_P_BRITE,GP5_P_MASTER,GP5_P_SENS},{2,2,2}},
    {"SLICE",  {GP5_P_FX,GP5_P_BPM,GP5_P_MIX},{1,1,2}},
    {"SPACE",  {GP5_P_ROOM,GP5_P_DECAY,GP5_P_REGEN},{2,2,2}},
    {"OUT",    {GP5_P_ROUTE,GP5_P_EXP,GP5_P_LEVEL},{1,1,2}},
};
static unsigned page,slot,redraw,strip;
static unsigned held_save, skip_save, global_down, dirty, tap_valid;
static uint32_t tapped, message_at;
static const char *message;
static unsigned saved_page;
static void invalidate(void) { redraw=1; }
static void leds(void) {
    unsigned live=gp5_param(GP5_P_ON);
    gp5_led(live?GP5_LED_ON:GP5_LED_BYPASS);
    gp50_ring_led(0,live?2u:1u);
    gp50_ring_led(1,gp5_param(GP5_P_HOLD)?3u:4u);
}
static void toast(const char *s) {message=s; message_at=gp5_ms(); invalidate();}
static void setv(unsigned id,int v) {
    if (!gp5_param_set(id,v)) return;
    if (gp5_param_table[id].flags&GP5_P_PRESET) dirty=1;
    if(id==GP5_P_ON || id==GP5_P_HOLD) leds();
    invalidate();
}
void fw_param_changed(unsigned id) {
    if (id==GP5_P_ON || id==GP5_P_HOLD) leds();
    if (gp5_param_table[id].flags&GP5_P_PRESET) dirty=1;
    invalidate();
}
static void factory(unsigned n) {
    for (unsigned k=0;k<GP5_NPARAMS;k++)
        if (gp5_param_table[k].flags & GP5_P_PRESET) setv(k,gp5_param_table[k].def);
    if (n==1 || n==2) {
        setv(GP5_P_AMP,0);setv(GP5_P_CAB,0);
        setv(GP5_P_FX,n==1?2:1);
        setv(GP5_P_ROOM,n==1?10:40);setv(GP5_P_MIX,n==1?78:48);
        setv(GP5_P_DECAY,n==1?29:70);
        setv(GP5_P_BPM,n==1?150:105);
        setv(GP5_P_GRID,n==1?1:0);
    } else if (n==3) {
        setv(GP5_P_AMP,6); setv(GP5_P_CAB,2);setv(GP5_P_GAIN,54);
        setv(GP5_P_ROOM,8);setv(GP5_P_MASTER,44);
    }
}
static void recall(unsigned n,int original) {
    slot=n%4;setv(GP5_P_SLOT,(int)slot); setv(GP5_P_HOLD,0);
    if(original || !gp5_preset_load(slot)) factory(slot);
    page=gp5_param(GP5_P_AMP)?AMP:CHOP;
    dirty=original!=0; message=0; invalidate(); leds();
    gp5_log("BRK50 P%u amp=%d fx=%d",slot+1,(int)gp5_param(GP5_P_AMP),(int)gp5_param(GP5_P_FX));
}
void fw_init(void) {
    slot=(unsigned)gp5_param(GP5_P_SLOT);
    page=gp5_param(GP5_P_AMP)?AMP:CHOP;
    setv(GP5_P_ON,0); setv(GP5_P_HOLD,0); leds();invalidate();
}
void fw_foot_down(void) {
    setv(GP5_P_ON,!gp5_param(GP5_P_ON));
    if(!gp5_param(GP5_P_ON))setv(GP5_P_HOLD,0);
}
void fw_para_turn(int d) {
    page=(unsigned)(((int)page+d%PAGES+PAGES)%PAGES);
    message=0; invalidate();
}
void fw_para_click(void) { recall((slot+1u)%4u,0); }
void fw_para_hold(void) {
    setv(GP5_P_GRID,(gp5_param(GP5_P_GRID)+1)%3);page=CHOP;
    toast(gp5_param(GP5_P_GRID)==0?"GRID 1/8":gp5_param(GP5_P_GRID)==1?"GRID 1/16":"GRID 1/32");
}
void fw_gp50_encoder_turn(unsigned encoder,int detents) {
    if (encoder>=3) return;
    const bank_t *p=&bank[page];
    unsigned id=p->id[encoder];
    int v=gp5_param(id);
    detents=detents< -300?-300:detents>300?300:detents;
    setv(id,v+detents*p->step[encoder]);
}
void fw_gp50_expression(unsigned v) {
    int dest=gp5_param(GP5_P_EXP);
    if(dest) setv(dest==1?GP5_P_MIX:GP5_P_ROOM,(int)((v*100u+127u)/255u));
}
void fw_gp50_button(unsigned button,int down) {
    if(button==GP50_BUTTON_FS2) {setv(GP5_P_HOLD,down && gp5_param(GP5_P_ON));return;}
    if(button==GP50_BUTTON_GLOBAL) {
        global_down=down;
        if(down) {if(held_save)skip_save=1; saved_page=page; page=page==OUTPUT?0:OUTPUT;invalidate();}
        return;
    }
    if(button==GP50_BUTTON_SAVE) {
#ifdef BRK50_TRIAL
        /* The trial uses the physical switch. Never save a preset on release. */
        if (down && !boot_trial) toast("RAM ONLY");
        return;
#else
        if(down) {held_save=1;skip_save=global_down;}
        else if(held_save) {
            if (!skip_save) {
                if (gp5_preset_save(slot)) { dirty=0;toast("SAVED"); }
                else toast("SAVE ERR");
            }
            held_save=0;
        }
#endif
    }
    if(!down)return;
    if(button==GP50_BUTTON_EXIT) {
        if(global_down) {recall(slot,1); toast("FACTORY");}
        else {page=page==OUTPUT?saved_page:0; message=0;setv(GP5_P_HOLD,0);invalidate();}
    }
    if(button==GP50_BUTTON_DRUM) {
        uint32_t now=gp5_ms(),diff=now-tapped;
        if(tap_valid && diff>=250 && diff<=1000) setv(GP5_P_BPM,(int)((60000u+diff/2u)/diff));
        tapped=now;tap_valid=1;page=CHOP;invalidate();
    }
}
void fw_midi(const uint8_t *m,unsigned n) {
    if(n>=2u && (m[0]&240)==192 && m[1]<4) recall(m[1],0);
    if(n>=3u && (m[0]&240)==176 && m[1]>=20 && m[1]<=40 && m[2]<128) {
        unsigned id=m[1]-20;
        const gp5_param_desc_t *d=&gp5_param_table[id];
        setv(id,d->min+(m[2]*(d->max-d->min)+63)/127);
    }
}
void fw_tick(void) {
#ifdef BRK50_TRIAL
    static unsigned old;
    uint32_t ms=gp5_ms();
    unsigned seconds=ms<BRK50_TRIAL_MS?(BRK50_TRIAL_MS-ms+999u)/1000u:0;
    if (old!=brk50_status) {
        old=brk50_status;
        if(old==SAVED) toast("BOOT OK");
        invalidate();
    }
    if (boot_trial && seconds!=remaining) { remaining=seconds; invalidate(); }
#endif
    if (message && gp5_ms()-message_at>=1250u) {message=0; invalidate();}
}
/* Paint at most 16 scan lines per main-loop call. Multi-row updates
 * finish before a newer request starts, even with a moving EXP pedal. */
#define W 160
#define H 16
static uint16_t pixels[W*H];
static void rect(int x,int y,int w,int h,uint32_t c) {
    int top=y-(int)strip, end=top+h;
    if(top<0)top=0;
    if(end>H)end=H;
    if(top>=end)return;
    uint16_t col=gp5_color(c);
    for(int i=top;i<end;i++) for(int j=x;j<x+w;j++) pixels[i*W+j]=col;
}
static void label(int x,int y,const gp5_font_t *font,const char *s,uint32_t c) {
    int dy=y-(int)strip;
    if(dy<H && dy+font->h>0) gp5_draw_text(pixels,W,H,x,dy,font,s,c);
}
#define SMALL (&gp5_font_sans_12)
#define MAIN (&gp5_font_sans_16)
#define BIG (&gp5_font_sans_20)
#define WHITE 0xf5f6f3u
#define FAINT 0x99abbbu
#define MINT 0x62f5c5u
#define GOLD 0xffbb56u
static void value(unsigned id,char *t) {
    const gp5_param_desc_t *d=&gp5_param_table[id];
    unsigned v=(unsigned)gp5_param(id);
    if (d->choices) {
        const char *p=d->choices;
        for (unsigned i=0;i<v && *p;i++) {while (*p && *p!='|')p++; if(*p)p++;}
        for (unsigned i=0; i<11 && *p && *p!='|';i++)*t++=*p++;
    } else {
        if(v>=100)*t++='0'+v/100;
        if(v>=10)*t++='0'+(v/10)%10;
        *t++='0'+v%10;
    }
    *t=0;
}
int fw_draw(int force) {
    if (force) {redraw=1;strip=0;}
    if (!strip) {if(!redraw)return 0;redraw=0;}
    unsigned on=gp5_param(GP5_P_ON),wet=gp5_param(GP5_P_ROUTE), hold=gp5_param(GP5_P_HOLD);
    uint32_t accent=wet?GOLD:MINT;
    char tmp[14], num[4]={'P',(char)('1'+slot),dirty?'*':' ',0};
    rect(0,0,160,128,0x0b1019);
    label(5,2,SMALL,"BRK50",WHITE);
    label(51,2,SMALL,num,accent);
    label(86,2,SMALL,wet?"WET":"MAIN",accent);
    label(129,2,SMALL,on?"ON":wet?"MUT":"BYP",on?MINT:FAINT);
    for(unsigned j=0;j<PAGES;j++) rect(5+25*j,20,23,2,j==page?accent:0x30404b);
    for(int row=0;row<3;row++) {
        int y=25+row*25;
        unsigned id=bank[page].id[row];
        const gp5_param_desc_t *d=&gp5_param_table[id];value(id,tmp);
        rect(5,y+1,150,23,0x17212d);
        int width=(int)(150*(gp5_param(id)-d->min)/(d->max-d->min));
        rect(5,y+23,width,1,accent);
        label(10,y+1,MAIN,d->name,FAINT);
        label(149-gp5_text_width(MAIN,tmp),y+1,MAIN,tmp,WHITE);
    }
#ifdef BRK50_TRIAL
    if (boot_trial) {
        char time[4]={'0'+remaining/10,'0'+remaining%10,'s',0};
        char trial[4]={'T','0'+boot_guard_tries(),0};
        label(6,103,SMALL,trial,GOLD);
        label(34,103,SMALL,hints[brk50_status],WHITE);
        label(125,103,SMALL,time,GOLD);
    } else
#endif
    {
    label(6,103,SMALL,message?message:bank[page].title,accent);
    value(GP5_P_GRID,tmp);
    label(80,103,SMALL,tmp,FAINT);
    label(117,103,SMALL,hold?"HELD":"B hold",hold?GOLD:WHITE);
    }
    strip+=H;
    gp5_blit(0,strip-H,W,H,pixels);
    if(strip==128)strip=0;
    return strip||redraw;
}
