import { blurKernel, type ReadableOutput } from './layer-effects.ts'

export function pixelEdges({ x, y, width, height }: ReadableOutput['bounds']) {
  return [x, y, x + width, y + height]
}

/** Renderer-specific coordinate and native-source reads; the color kernel is shared. */
export function layerEffectShader(nativeSource: string) {
  return /* glsl */ `
precision highp float;
uniform vec4 uInput;
uniform vec4 uOutput;
uniform vec4 uEmissionClip;
uniform float uGain;
uniform float uFootprint;
uniform float uMode;
bool fgInside(vec2 p, vec4 r) {
  return all(greaterThanEqual(p, r.xy)) && all(lessThan(p, r.zw));
}
vec3 fgDecode(vec3 c) {
  return mix(c/12.92, pow((c+0.055)/1.055, vec3(2.4)), step(vec3(0.04045), c));
}
vec3 fgEncode(vec3 c) {
  c=max(c, 0.0);
  return mix(c*12.92, 1.055*pow(c,vec3(1.0/2.4))-0.055, step(vec3(0.0031308),c));
}
vec4 fgToLinear(vec4 p) {
  return p.a > 0.0 ? vec4(fgDecode(p.rgb/p.a)*p.a, p.a) : vec4(0.0);
}
vec4 fgToDisplay(vec4 p) {
  return p.a > 0.0 ? vec4(fgEncode(clamp(p.rgb,0.0,p.a)/p.a)*p.a,p.a) : vec4(0.0);
}
${nativeSource}
float fgWeight(int i) {
  return i == 0 ? ${blurKernel[2]} : (i == -1 || i == 1) ? ${blurKernel[1]} : ${blurKernel[0]};
}
float fgOffset(int i) {
  if (i==0) return 0.0;
  return sign(float(i))*(i==-1 || i==1 ? floor(0.5*uFootprint) : uFootprint);
}
float fgGain(float radiance) {
  if (!(radiance > 0.0) || !(uGain > 0.0)) return 0.0;
  // Test saturation before multiplication, including HDR sources and the
  // largest representable strong gains. Transparent zero remains exact.
  if (radiance >= 1.0/uGain) return 1.0;
  return min(radiance*uGain,1.0);
}
void main() {
  vec2 p = fgPixel();
  if (!fgInside(p,uOutput)) { gl_FragColor=vec4(0.0); return; }
  vec4 color=fgInside(p,uInput)?fgColor(p):vec4(0.0);
  if (uMode==0.0) { gl_FragColor=color; return; }
  vec4 sum=vec4(0.0);
  for (int y=-2; y<=2; ++y) {
    for (int x=-2; x<=2; ++x) {
      vec2 q=p+vec2(fgOffset(x),fgOffset(y));
      vec4 sampleColor=vec4(0.0);
      if (uMode==2.0) {
        if (fgInside(q,uEmissionClip)) sampleColor=fgEmission(q);
      } else if (fgInside(q,uInput)) sampleColor=fgToLinear(fgColor(q));
      sum+=sampleColor*(fgWeight(x)*fgWeight(y));
    }
  }
  if (uMode==2.0) {
    vec4 base=fgToLinear(color);
    vec3 glow=vec3(fgGain(sum.r),fgGain(sum.g),fgGain(sum.b));
    float coverage=clamp(max(max(glow.r,glow.g),glow.b),0.0,1.0);
    sum=vec4(base.rgb+glow,base.a+coverage*(1.0-base.a));
  }
  gl_FragColor=fgToDisplay(sum);
}
`
}
