// render/host.h without a GPU: it keeps what it is given, and the checks read it.
#pragma once

#include <string>
#include <vector>

#include "host.h"

namespace hex::host {

struct Recording {
  bool decline = false;                     // present() says no, as Filament may
  std::vector<Vertex> batches[BATCHES];     // as set
  std::vector<Vertex> onSurface[BATCHES];   // as presented last
  std::string cacheDir;
  int presented = 0, declined = 0, textures = 0, uploads = 0, sets = 0;
};
extern Recording recording;

}  // namespace hex::host
