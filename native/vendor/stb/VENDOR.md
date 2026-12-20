# Vendored nothings/stb: stb_image.h

Upstream: https://github.com/nothings/stb

- **Version:** stb_image v2.34
- **Commit:** `21866938dc8288aec83f31bb02e655a0d3847cd7`
- **File sha256:** `dfc2aadda6295f67f677587773f25e5bf8c8ad427ed0db7c518525c91e72e020`
- **License:** MIT or public domain, at the end of the file.

Decodes the atlas pages `hex_asset` receives as PNG file bytes. The one
translation unit that defines `STB_IMAGE_IMPLEMENTATION` also defines
`STBI_ONLY_PNG`, and `STB_IMAGE_STATIC` so its symbols cannot meet a copy
inside a Filament SDK archive.

## Updating

Replace the file with the one at the new upstream commit and update the three
lines above. No local modifications.
