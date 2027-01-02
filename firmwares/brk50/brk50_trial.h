#ifndef BRK50_TRIAL_H
#define BRK50_TRIAL_H
#include <stdint.h>
/* Private UART reply. Header, build marker, complete blocks, late blocks,
 * codec/fault/mute flags, observed signal paths. All words little endian. */
#define BRK50_HEALTH 0x7F11u
#define BRK50_TAG 0x344B5242u       /* BRK4 */
#define BRK50_BYTES 24u
#define BRK50_TRIAL_MS 90000u
#define BRK50_HOLD_MS 2000u
#define BRK50_SAVE (1u << 13)
#define BRK50_KEYS (BRK50_SAVE | (1u << 12) | (3u << 14) | (3u << 6))
enum brk50_state { CHECK_DSP, PLAY_DRY, PLAY_TWIN, SAVE_READY, HOLDING, SAVED, RECORD_ERROR, EXPIRED };
extern enum brk50_state brk50_status;
void brk50_poll(unsigned ready, unsigned pressed);
#endif
