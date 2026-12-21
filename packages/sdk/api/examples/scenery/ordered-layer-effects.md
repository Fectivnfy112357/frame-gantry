# Ordered layer effects

`ordered-layer-effects.json` is a 12-second contact sheet in time. It uses the same shape, crop boundary, and emitter placement on four authored outputs: vector, raster, Pixi texture, and a native Three scene. Each backend gets three one-second views: crop then blur, blur then crop, and emitter-only glow. Look just inside the left crop edge to compare the first two. In the third, only the narrow green emitter should cast a halo. The equally bright red shape is not a glow source.

Open the assembly from the scenery example root, which includes its three local components. In the raster route Pixi only presents the signed raster result; the separate Pixi route asks its texture to run the chain. None of the inputs are derived from screenshots.
