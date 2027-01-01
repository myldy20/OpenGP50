/* BRK50 adaptation. These voices are statically linked, with no overlays. */
#pragma once
#define FROST_XCODE
#define FROST_XRODATA
#define FROST_NOINLINE __attribute__((noinline))
#define FROST_COLD __attribute__((noinline))
#define FROST_OVL_SECTION(tag) GP5_CODE_RAM
#define FROST_OVL(tag)
