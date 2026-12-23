# 渲染《霓虹港》赛博朋克城市飞越

[返回文档目录](../../doc/README.md)

[霓虹港客户端](make-film.mjs)用一个连续镜头从楼顶俯冲至雨后街道，穿过高架，再拉升飞出环形船坞。影片长 22 秒，航线约 3.33 公里。城区覆盖 6.25 × 8 公里，含港池。3,120 个主建筑地块中有 2,340 个地标地块和 780 个普通地块。这个比例按地块计数，画面里的可见面积会随视角变化。

## 查看进城镜头

![进城航线上的玻璃幕墙、跨楼高架和远处船坞](estuary.png)

[查看第 0 帧原图](estuary.png)。该图使用 1920 × 1080 像素，每像素 192 个样本，最多 5 次反弹，启用空间降噪。这是引擎画布输出，未经过影片调色。

## 先看三张原帧

按[客户端 API 调用手册](../../doc/reference/client-api.md#可直接运行的客户端)安装工作区依赖。在可运行硬件 WebGL 的图形会话下，从仓库根执行以下命令。示例使用 Python 3、NumPy 和 Pillow，需要能运行 WebGL 2 浮点渲染的 Chromium。

```bash
node examples/estuary/make-film.mjs preview
```

脚本每次新建一个 `out/estuary-*` 工作目录，生成贴图后按整片时钟取帧。打开终端最后打印的预览目录，查看 `0.png` 的天际线、`548.png` 的街面倒影和 `1317.png` 的港口。默认每张 960 × 540 像素，每像素 24 个样本，最多 4 次反弹，适合检查构图。低采样下玻璃和湿路可能有噪点。

复现上图并查看街面、穿环镜头时，运行以下命令。

```bash
node examples/estuary/make-film.mjs preview --width 1920 --samples 192 --bounces 5 --frames 0,548,1090
```

宽度须为 16 的正整数倍，高度按 16:9 计算。绝对帧号范围为 0 到 1319，可乱序或重复。按 `--frames 548,549,548` 取样时，第三张图保存为 `548-2.png`，可与第一张逐像素比较。预览会检查实际采纳的相机位置、光追参数和画布尺寸。

灯牌使用 Noto Sans CJK Black 和 DejaVu Sans Bold。[贴图脚本](surfaces.py)在 Linux 上读取上述字体，Windows 上查找微软雅黑或黑体与 Arial，macOS 上查找苹方与 Arial。字体安装在其他位置时，用 `ESTUARY_CJK_FONT` 和 `ESTUARY_LATIN_FONT` 指定文件。字体集合可用 `ESTUARY_CJK_INDEX` 选择字形，默认 NotoSansCJK 的 TTC 取索引 2，其他文件取 0。

## 用混合光追输出 1080p 影片

在支持 WebGL 2 的独立显卡上运行。完整影片还需要 ffprobe 和支持 `h264_nvenc`、`-stats_enc_pre` 的 FFmpeg，以及可用的 NVIDIA 硬件编码器。本机回环端口用于把帧从浏览器送入编码器。

```bash
node examples/estuary/make-film.mjs hybrid --frames 0,548,1090
node examples/estuary/make-film.mjs hybrid
```

第一条命令生成用于检查画面的 PNG。第二条命令从头生成全部 1,320 帧、22 秒立体声和 `Neon-Estuary-hybrid.mp4`。查看本次工作目录中的 `hybrid-review.json` 核对帧数、时间戳、相邻帧差、画幅和声音。可用 PowerShell 的 `Measure-Command { node examples/estuary/make-film.mjs hybrid }` 测量包含生成纹理、编译、音轨、渲染、封装与核验的耗时。

[混合拍摄](hybrid.mjs)沿用原航线，以 1920 × 1080 和 60 fps 直接取帧。[帧传输](hybrid-stream.mjs)将 RGBA 按序送到本机编码器，不保存整套 PNG。每帧记录实际机位，封装后由[成片检查](check_hybrid.py)逐帧解码。该模式使用连续画布读回和独立检查，不产生下方正式分段捕获的运行凭据或续渲记录。

主画面使用光栅化，[射线反射](../../doc/rendering/compositing.md#给光栅场景添加射线反射)在湿路、港池、玻璃和车漆上查询静态街区。车辆和列车仍按航线时钟移动，但不进入静态反射索引。[灯光和接触阴影](src/vehicle-light.mjs)随车辆移动。此模式近似玻璃透射和间接照明，雨后高光与多次反弹的全路径追踪画面会有差别。

## 快速预览完整航线

在具备上述预览环境、FFmpeg 和 ffprobe 的电脑上，从仓库根运行以下命令。

```bash
node examples/estuary/make-film.mjs draft
```

在工作目录中打开 `Neon-Estuary-draft.mp4`。影片保留完整 22 秒和立体声。每隔 4 个原始帧取一次机位，共 330 帧，按 15 fps 编码。预览采用 960 × 540、每像素 8 个样本、最多 4 次反弹，调色前抑制孤立亮点。快速飞行时运动较跳跃，玻璃和湿路仍有噪点。

[快速影片脚本](draft.mjs)默认交错分配给 3 个浏览器，场景准备可以和其他帧的光追重叠。每个浏览器都需要一份场景与显存。资源有限时可在命令末尾加 `--workers 1` 或 `--workers 2`。输出按原始帧号确定顺序，保留原声轨时钟。脚本检查机位、光追参数、解码帧数、帧率、时长、画幅和音轨。正式影片的分段校验另由下方命令执行。

## 生成影片和航线图

完整渲染还需要 FFmpeg、ffprobe 和支持硬链接的本地文件系统。原帧、捕获档案和编码结果需要数 GB 磁盘空间。

```bash
node examples/estuary/make-film.mjs film
```

正式捕获按 2048 × 1152 像素、每像素 24 个样本、最多 4 次反弹逐帧积分。脚本按绝对帧号分四段捕获，相邻两段重叠 8 帧。[分段合并脚本](assemble.py)核对输入、每段光追参数、运行记录和重叠区像素。同一通道的 8 位色值相差超过 1 时停止。这个判据只用于本例。

成功后在工作目录的 `assembly-*/release/` 中查看以下文件。

| 文件 | 查看内容 |
|---|---|
| `Neon-Estuary.mp4` | 1920 × 1080、60 fps、双声道影片 |
| `flight.html` | 本地播放影片并同步显示城区、速度和高度。点击曲线或场景名跳转。移动时保留同目录的影片和 `skyline.png` |
| `media.json`、`review.json` | 摄影机位置核对、音视频探测、地块统计、时间戳和相邻帧差 |

## 从哪里修改

| 目标 | 客户端实现 |
|---|---|
| 调整建筑密度和地标外形 | [地块分配](src/districts.mjs)与[塔楼生成](src/towers.ts)控制布局、建筑轮廓、灯带和巨幕 |
| 修改近景模型 | [办公楼](src/offices.mjs)分开布置外层玻璃、楼板和室内灯光。[街道和交通](src/blocks.ts)与[高架](src/viaduct.mjs)共用 `ctx.scene3d.geom.solid` 剖面和 `ctx.scene3d.structure` 实例 |
| 调整表面反射 | [材质](src/materials.mjs)定义玻璃、金属、车漆和灯牌。[滨水区](src/waterfront.mjs)用 `weatheredSurface` 生成湿路，用参数曲面模拟港池波浪 |
| 修改天空与光追 | [组件入口](src/index.ts)挂载场景。[环境光和渲染图](src/light.ts)用 `environment.sky` 照明，`renderGraph` 的 `pathTrace` 通道计算反射，按首表面深度添加远雾 |
| 修改飞行节奏和声音 | [航线](src/flight.mjs)生成机位与目标点，[装配脚本](render.mjs)提交相机轨道，[声音脚本](sound.py)按轨迹计算过桥时刻 |
| 修改交付物 | [调色](grade.mjs)、[封装](deliver.mjs)、[航线图](chart.mjs)和[成片检查](check_film.py)共用这次装配的结果 |
