// hex_surface without a GPU, for the checks: every surface will do.
#include "hex.h"

int32_t hex_surface(const void*, uint32_t, uint32_t, float, float, float, float, float) { return 1; }
