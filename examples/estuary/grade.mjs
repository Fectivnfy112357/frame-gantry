export const optics = [
  'format=gbrp,split=2[base][high]',
  "[high]curves=all='0/0 0.44/0 0.64/0.12 0.85/0.67 1/1',scale=480:270:flags=area,format=gbrp,split=2[near][wide]",
  '[near]gblur=sigma=2.2:steps=2[soft]',
  '[wide]gblur=sigma=10:steps=3[halo]',
  '[soft][halo]blend=all_mode=average,scale=1920:1080:flags=bilinear,format=gbrp[mist]',
  "[base]scale=1920:1080:flags=lanczos+accurate_rnd,format=gbrp,curves=all='0/0.009 0.1/0.077 0.25/0.22 0.56/0.59 0.86/0.91 1/1'[picture]",
  '[picture][mist]blend=all_mode=screen:all_opacity=0.69'
].join(';')
export const film = optics + ',scale=1920:1080:out_color_matrix=bt709:flags=accurate_rnd+full_chroma_int,format=yuv420p'
