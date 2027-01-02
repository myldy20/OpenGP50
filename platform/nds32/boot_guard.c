/* Boot-attempt guard: a freshly flashed app runs on trial until confirmed by the policy in main.c.
 * A trial start that hangs after watchdog setup is ended by the hardware watchdog (fed from the tick only
 * while the main loop keeps passing, hal/tick.c); after BOOT_TRIALS unconfirmed starts the app hands over to the
 * factory loader's update mode at start-up instead, so a bad app never needs the buttons.
 *
 * The record is a 256-byte page of the app image itself (.bootrec, all FF as built): every flash starts a new trial
 * and the record is never erased. Word 0 loses one bit per trial start, word 1 is cleared on confirmation. Flash
 * keeps it through power loss; a cut program leaves one bit undecided, so at most one trial more or less. */
#include "../board/board.h"
#if BOARD_BOOT_GUARD
#include "boot_guard.h"
#include "hal/flash.h"

#ifndef GP5_BUILD_SHA
#define GP5_BUILD_SHA "unknown"
#define GP5_BUILD_TIME 0
#endif
const struct gp5_ident gp5_ident __attribute__((used)) = { "GP5IDNT", GP5_BUILD_TIME, BOARD_USB_PRODUCT, GP5_BUILD_SHA };
/* In assembly: as a C constant GCC folds even volatile reads of it to FF. */
__asm__(".pushsection .bootrec,\"a\"\n.balign 256\n.global gp5_bootrec\ngp5_bootrec: .fill 64, 4, 0xffffffff\n.popsection");

#ifndef BOOTREC_WORD
#define BOOTREC_WORD(i) (((volatile const uint32_t *)gp5_bootrec)[i])
#define BOOTREC_ADDR(i) ((uint32_t)&gp5_bootrec[i])
#endif

int boot_trial;

unsigned boot_guard_tries(void)
{
    uint32_t w = BOOTREC_WORD(0);
    unsigned n = 0;
    while (n < 32 && !(w & (1u << n))) n++;
    return n;
}

int boot_guard_start(void)
{
    unsigned n = boot_guard_tries();
    uint32_t w;

    boot_trial = 0;
    if (BOOTREC_WORD(1) == 0 && n && n <= BOOT_TRIALS && BOOTREC_WORD(0) == (0xFFFFFFFFu << n)) return 0;
    if (BOOTREC_WORD(1) != 0xFFFFFFFFu) return 1;   /* torn confirmation */
    if (n >= BOOT_TRIALS) return 1;
    if (BOOTREC_WORD(0) != (0xFFFFFFFFu << n)) return 1;
    w = BOOTREC_WORD(0) & ~(1u << n);
    if (gp5_flash_program(BOOTREC_ADDR(0), &w, 4) || BOOTREC_WORD(0) != w) return 1;
    boot_trial = 1;
    return 0;
}

int boot_guard_confirm(void)
{
    uint32_t zero = 0;
    if (!boot_trial || gp5_flash_program(BOOTREC_ADDR(1), &zero, 4) || BOOTREC_WORD(1) != 0) return 0;
    boot_trial = 0;
    return 1;
}
#endif
