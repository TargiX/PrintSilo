# Native 3MF previews

PrintSilo uses a universal Node-API module on macOS. The preview worker reads
the ZIP directory in memory and uses Node's zlib to inflate only the required
XML parts. For large models the worker passes canonical mesh bodies directly
to Rust as byte views. Object transforms, part selection and slicer metadata
still use the regular loader. Unsupported tags or attribute order fall back
to the general parser. The JavaScript implementation also runs without a
native module.

Rust groups faces by filament in stable order, clusters vertices in dense
or sparse grids, removes duplicate faces and computes normals. Compaction
retains every referenced vertex, the six axis extrema and the farthest point
from the box center. The original vertex density still controls edge display.

The desktop viewer and card preview can share one payload of up to 32 MiB.
The main process checks the source file or outer ZIP on every open. Closing
the viewer releases model objects immediately. The renderer, lighting and
payload can be reused for 15 seconds. A new cache version is required when
the serialized geometry or its interpretation changes.

## Build on macOS

Use Node 24, the Xcode command line tools, and stable Rust with both macOS
targets. The build reads `node_api.h` from the Node installation. If your
headers are elsewhere, set `NODE_HEADERS` to the directory containing that
file. No Rust packages or toolchain are required at runtime.

```sh
rustup target add aarch64-apple-darwin x86_64-apple-darwin
npm run build:3mf-native
PRINTVENTORY_3MF_ENGINE=rust npm run test:3mf
PRINTVENTORY_3MF_ENGINE=js npm run test:3mf
```

The macOS `beforePack` hook builds both slices, verifies them with `lipo`,
and places the module in `Contents/Resources/printsilo_3mf.node`. This lets
workers load it directly beside `app.asar`. An unsuccessful native build
stops packaging. Other platforms skip the hook.

## Verify behavior

Leave `PRINTVENTORY_3MF_ENGINE` unset for normal operation. The default
uses the native module when available. Set it to `js` to measure JavaScript
alone or to `rust` to report native load and execution errors directly.
Unsupported mesh formats still use the general parser in either mode.

Set `PRINTVENTORY_3MF_DIAGNOSTICS=1` to log operation counts for each worker.
Test with a new file path in an isolated profile. A cached preview needs no
worker and will produce no counters. When comparing implementations, check
the same geometry, normals, material assignments and transforms before
comparing timings. Measure cached opens separately.

Run `npx playwright test tests/preview-performance.spec.js --workers=1`
to exercise reopens, ZIP changes, cancellation, WebGL restoration and idle
cleanup in isolated desktop profiles.
