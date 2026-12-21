// Each output texel summarizes a nonoverlapping part of the exact source
// rectangle. The CPU reads the maxima, not a full RGBA copy of the depth range.
const tile = 8

export function depthReductionSize(width: number, height: number): [number, number] {
  return [Math.ceil(width / tile), Math.ceil(height / tile)]
}

export const DEPTH_REDUCTION_FRAGMENT = `
precision highp float;
uniform highp sampler2D sourceDepth;
uniform vec2 addressedTexel, extent;
out vec4 outputDepth;
void main() {
  ivec2 first = ivec2(gl_FragCoord.xy) * ${tile};
  ivec2 end = min(first + ivec2(${tile}), ivec2(extent));
  ivec2 origin = ivec2(addressedTexel);
  float maximum = 0.0;
  for (int y = first.y; y < end.y; ++y) {
    for (int x = first.x; x < end.x; ++x) {
      maximum = max(maximum, texelFetch(sourceDepth, origin + ivec2(x, y), 0).r);
    }
  }
  float u = floor(maximum * 65535.0);
  outputDepth = vec4(floor(u / 256.0), mod(u, 256.0), 173.0, 97.0) / 255.0;
}`
