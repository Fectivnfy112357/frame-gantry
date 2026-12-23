# 渲染《霓虹港》赛博朋克城市飞越

[返回文档目录](../../doc/README.md)

[霓虹港客户端](make-film.mjs)用一个连续镜头从楼顶俯冲至雨后街道，穿过高架，再拉升飞出环形船坞。影片长 22 秒，航线约 3.33 公里。城区覆盖 6.25 × 8 公里，含港池。3,120 个主建筑地块中有 2,340 个地标地块和 780 个普通地块。这个比例按地块计数，画面里的可见面积会随视角变化。

## 查看成片

[《霓虹港》1080p60 完整视频](Neon-Estuary-hybrid.mp4) · [进城原帧](estuary.png)

成片使用 Git LFS 保存。克隆后如视频显示为指针文件，在仓库根目录运行 `git lfs pull --include="examples/estuary/Neon-Estuary-hybrid.mp4"`。

按[客户端 API 调用手册](../../doc/reference/client-api.md#可直接运行的客户端)配置工作区、Chromium、Python 3、NumPy 和 Pillow。[贴图脚本](surfaces.py)使用中英文字体，必要时通过 `ESTUARY_CJK_FONT` 和 `ESTUARY_LATIN_FONT` 指定字体文件。

## 用混合光追输出 1080p 影片

在支持 WebGL 2 的独立显卡上运行。完整影片还需要 ffprobe 和支持 `h264_nvenc`、`-stats_enc_pre` 的 FFmpeg，以及可用的 NVIDIA 硬件编码器。本机回环端口用于把帧从浏览器送入编码器。

```bash
node examples/estuary/make-film.mjs --frames 0,548,1090
node examples/estuary/make-film.mjs
```

第一条命令生成用于检查画面的 PNG。第二条命令从头生成全部 1,320 帧、22 秒立体声和 `Neon-Estuary-hybrid.mp4`。查看本次工作目录中的 `hybrid-review.json` 核对帧数、时间戳、相邻帧差、画幅和声音。可用 PowerShell 的 `Measure-Command { node examples/estuary/make-film.mjs }` 测量包含生成纹理、编译、音轨、渲染、封装与核验的耗时。

[混合拍摄](hybrid.mjs)沿用原航线，以 1920 × 1080 和 60 fps 直接取帧。[帧传输](hybrid-stream.mjs)将 RGBA 按序送到本机编码器，不保存整套 PNG。每帧记录实际机位，封装后由[成片检查](check_hybrid.py)逐帧解码。该模式使用连续画布读回和独立检查，不产生分段捕获的运行凭据或续渲记录。

主画面使用光栅化，[射线反射](../../doc/rendering/compositing.md#给光栅场景添加射线反射)在湿路、港池、玻璃和车漆上查询静态街区。车辆和列车仍按航线时钟移动，但不进入静态反射索引。[灯光和接触阴影](src/vehicle-light.mjs)随车辆移动。此模式近似玻璃透射和间接照明，每条反射射线只取最近一次命中。
