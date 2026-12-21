# Zstandard for TV sprites

Both TV apps use the Zstandard library linked by the pinned Filament SDK.
The TV asset bake uses the encoder built into Node. The browser paints
the sheet locally.

[Filament’s Zstandard source](https://github.com/tim4724/filament/tree/096c3411a81ee0f7c2cd87cedb63865e425da7ad/third_party/zstd)
is BSD-3-Clause licensed. When updating the SDK, check its LICENSE against
the copy here and the notices on both TV license screens.
