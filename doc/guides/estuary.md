# 渲染《霓虹港》赛博朋克城市飞越

[返回文档目录](../README.md)

[霓虹港客户端](../../examples/estuary/make-film.sh)用一个连续镜头从楼顶俯冲至雨后街道，穿过高架，再拉升飞出环形船坞。影片长 22 秒，航线约 3.33 公里。城区覆盖 6.25 × 8 公里，含港池。3,120 个主建筑地块中有 2,340 个地标地块和 780 个普通地块。这个比例按地块计数，画面里的可见面积会随视角变化。

## 先看三张原帧

按[客户端 API 调用手册](../reference/client-api.md#可直接运行的客户端)安装工作区依赖。在可运行硬件 WebGL 的图形会话下，从仓库根执行以下命令。示例使用 Bash、Python 3、NumPy 和 Pillow，要求图形设备支持 4 倍 MSAA。

```bash
bash examples/estuary/make-film.sh preview
```

脚本每次新建一个 `out/estuary-*` 工作目录，生成贴图后按整片时钟取帧。打开终端最后打印的预览目录，查看 `0.png` 的天际线、`548.png` 的街面倒影和 `1317.png` 的港口。这三张 2048 × 1152 的图还没有经过成片调色与缩放。

灯牌使用 Noto Sans CJK Black 和 DejaVu Sans Bold。[贴图脚本](../../examples/estuary/surfaces.py)默认读取 Linux 系统字体。字体安装在其他位置时，用 `ESTUARY_CJK_FONT` 和 `ESTUARY_LATIN_FONT` 指定文件。字体集合可用 `ESTUARY_CJK_INDEX` 选择字形，默认 TTC 取索引 2，单字体文件取 0。

## 生成影片和航线图

完整渲染还需要 FFmpeg、ffprobe 和支持硬链接的本地文件系统。原帧、捕获档案和编码结果需要数 GB 磁盘空间。

```bash
bash examples/estuary/make-film.sh film
```

脚本按绝对帧号分四段捕获，相邻两段重叠 8 帧。[分段合并脚本](../../examples/estuary/assemble.py)核对输入、运行记录和重叠区像素。同一通道的 8 位色值相差超过 1 时停止。这个判据只用于本例。

成功后在工作目录的 `assembly-*/release/` 中查看以下文件。

| 文件 | 查看内容 |
|---|---|
| `Neon-Estuary.mp4` | 1920 × 1080、60 fps、双声道影片 |
| `flight.html` | 本地播放影片并同步显示城区、速度和高度。点击曲线或场景名跳转。移动时保留同目录的影片和 `skyline.png` |
| `media.json`、`review.json` | 摄影机位置核对、音视频探测、地块统计、时间戳和相邻帧差 |

## 从哪里修改

| 目标 | 客户端实现 |
|---|---|
| 调整建筑密度和地标外形 | [地块分配](../../examples/estuary/src/districts.mjs)与[塔楼生成](../../examples/estuary/src/towers.ts)控制布局、建筑轮廓、灯带和巨幕 |
| 修改近景模型 | [街道和交通](../../examples/estuary/src/blocks.ts)用 `ctx.scene3d.geom.solid` 生成带倒角的剖面，按街区批量实例化重复构件 |
| 修改湿路、港池和灯光 | [组件入口](../../examples/estuary/src/index.ts)登记平面反射和抗锯齿，[自定义着色器](../../examples/estuary/src/light.ts)采样当前机位的反射和表面纹理 |
| 修改飞行节奏和声音 | [航线](../../examples/estuary/src/flight.mjs)生成机位与目标点，[装配脚本](../../examples/estuary/render.mjs)提交相机轨道，[声音脚本](../../examples/estuary/sound.py)按轨迹计算过桥时刻 |
| 修改交付物 | [调色](../../examples/estuary/grade.mjs)、[封装](../../examples/estuary/deliver.mjs)、[航线图](../../examples/estuary/chart.mjs)和[成片检查](../../examples/estuary/check_film.py)共用这次装配的结果 |
