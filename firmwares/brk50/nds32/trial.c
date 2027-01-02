/* BRK50 Lab 04, MIT. Target only. The simulator has no boot record. */
#ifdef BRK50_TRIAL
#include "../brk50_trial.h"
#include "boot_guard.h"
#include "dsp_link.h"
#include "hal/tick.h"
#include "hal/wdg.h"

enum brk50_state brk50_status;
static uint32_t last, blocks, late, since;
static unsigned good, released, holding;

static void disarm(enum brk50_state why)
{
    brk50_status = why;
    released = holding = 0;
}

/* A valid status receipt is required at the end of the hold as well.
 * No USB packet calls this function or supplies the physical key mask. */
void brk50_poll(unsigned ready, unsigned pressed)
{
    uint32_t now = gp5_ms();
    if (!boot_trial || brk50_status == RECORD_ERROR) return;
    if (now >= BRK50_TRIAL_MS) { disarm(EXPIRED); return; }
    pressed &= BRK50_KEYS;
    if (!ready || now - last > 600u) {
        good = 0;
        disarm(CHECK_DSP);
        if (!ready) return;
    }
    if (pressed != BRK50_SAVE && holding) disarm(SAVE_READY);
    if (pressed && pressed != BRK50_SAVE) released = 0;
    if (now - last < 250u) return;

    static const uint8_t len[2] = {4,0};
    uint32_t r[7];  /* allow one excess word so a truncated longer frame cannot pass */
    unsigned n = dsp_link_query(BRK50_HEALTH,len,sizeof len,(uint8_t *)r,sizeof r,30);
    last = now = gp5_ms();
    if (now >= BRK50_TRIAL_MS) { disarm(EXPIRED); return; }
    if (n != BRK50_BYTES || r[0] != (BRK50_HEALTH | (BRK50_BYTES << 16)) ||
        r[1] != BRK50_TAG || !r[2] || r[4] || r[5] > 3u) {
        good = 0;
        disarm(CHECK_DSP);
        return;
    }
    /* 44.1 kHz / 64 = ~172 blocks per poll. A stalled, restarted or
     * overloaded DSP must establish a fresh series before another press. */
    if (!good || r[2] - blocks < 80u || r[2] - blocks > 500u || r[3] != late) {
        good = 0;
        disarm(CHECK_DSP);
    }
    blocks = r[2]; late = r[3];
    if (++good < 4u || now < 5000u) return;
    if (r[5] != 3u) { disarm((r[5] & 1u) ? PLAY_TWIN : PLAY_DRY); return; }
    if (!pressed) released = 1;
    if (!released || pressed != BRK50_SAVE) { brk50_status = SAVE_READY; return; }
    if (!holding) { since = now; holding = 1; brk50_status = HOLDING; }
    if (now - since < BRK50_HOLD_MS) return;
    if (!boot_guard_confirm()) { disarm(RECORD_ERROR); return; }
    gp5_wdg_disable();
    gp5_wdg_until = 0;
    brk50_status = SAVED;
}
#endif
