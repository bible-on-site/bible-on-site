# Perek illustration gallery theme evidence

Captured on the API 35 tablet emulator with the same offline deterministic two-item metadata fixture and the same unavailable-image frame. The device switched `uimode` live while the reader activity remained open.

- `before-*`: merged #4412 gallery implementation. The capture APK's `reader/illustrations` sources were byte-identical to `origin/master` at `83b372376dc0b53a8415f9c07ad45a91cc120e5f`; the build carried one unrelated reader-anchor patch that does not touch gallery code.
- `after-*`: this branch at `e47eb2458b1ac1ba2acfc6fb53121de7cbe07a16`.

The crops cover the reader toolbar, reserved illustration frame, caption, position, and step controls.
