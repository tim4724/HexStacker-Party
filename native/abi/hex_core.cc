// The bodies behind abi/hex.h. hex_surface is not here: each platform's
// hex_surface_*.cc defines it.
//
// A stub until the session lands: every call fails or answers empty, so the
// app modules link.
#include "hex.h"

namespace {
const char NOT_IMPLEMENTED[] = "hex_core.cc is a stub";
}

int32_t hex_boot(const char*) { return 0; }
int32_t hex_asset(const char*, const uint8_t*, uint32_t) { return 0; }
uint32_t hex_frame(double) { return 0; }
uint32_t hex_in(int32_t, int32_t, const uint8_t*, uint32_t, double, uint8_t*, uint32_t) { return 0; }
uint32_t hex_event(int32_t, int32_t, double) { return 0; }
const char* hex_drain(void) { return "{}"; }
void hex_text(int32_t, uint32_t, uint32_t, int32_t, const uint8_t*) {}
int32_t hex_fixture(const char*) { return 0; }
const char* hex_state(void) { return "{}"; }
const char* hex_perf(void) { return "{}"; }
const char* hex_error(void) { return NOT_IMPLEMENTED; }
