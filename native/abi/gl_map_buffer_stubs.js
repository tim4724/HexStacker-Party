// The two GLES3 entry points Filament links that WebGL2 does not have. It asks
// for mappings emscripten cannot give anyway, copes with the null and falls back
// to glBufferSubData. -sFULL_ES3 would supply both too, but its client-side-array
// emulation costs a blocking round trip to the GPU process per draw.
addToLibrary({
  glMapBufferRange: () => 0,
  glUnmapBuffer: () => 1,
});
