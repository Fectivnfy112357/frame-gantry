# 渲染黄昏天桥

[返回文档目录](../../doc/README.md)

[天桥客户端](render.mjs)用同一台透视相机观察双拱天桥、六条机动车道、行人和玻璃幕墙。桥梁、车流、建筑、植被、材质和全景光照都在代码中生成。示例读取真实浏览器中的引擎画布，输出 PNG，适合比较三维成像与跳帧取样。

## 最终渲染

![黄昏的双拱天桥、玻璃幕墙与远处街区](skybridge.png)

[查看原尺寸 PNG](skybridge.png)。这是第 0 帧，1920 × 1080，每像素 512 个样本，6 次反弹，启用空间降噪。可直接查看，无需安装依赖。

从仓库根运行 `node --test "examples/skybridge/tests/*.test.mjs"` 可检查两侧主拱与四个梯口的净空、两侧铺装的朝向与砖缝、后排塔楼的窗面与檐口进深，以及跳帧前后驾驶员和座椅是否被多层玻璃遮挡。这些测试检查几何和材质。车窗内的明暗、幕墙反射和远景层次需另看渲染图。

## 从同一个机位看三种输出

按[客户端手册](../../doc/reference/client-api.md#可直接运行的客户端)安装工作区依赖，确认 Chromium 可用。从仓库根目录依次执行以下命令。默认输出 640 × 360 像素。

```bash
node examples/skybridge/render.mjs --mode clay
node examples/skybridge/render.mjs --mode raster
node examples/skybridge/render.mjs --mode trace --samples 8 --bounces 4
```

要使用上方成图的参数，运行 `node examples/skybridge/render.mjs --mode trace --width 1920 --height 1080 --samples 512 --bounces 6 --frames 0`。

每次运行都会创建独立的 `out/skybridge-模式-随机后缀/`。终端打印图形设备和 PNG 的完整路径。目录内的 `input.json` 保存装配、主题、采样参数和请求顺序，`components/` 保存可重编的源文件和本次生成的 `shot.mjs`。输出序号从 0 开始，单帧默认写入 `0-frame-0.png`。

| 模式 | 可以检查什么 |
|---|---|
| `clay` | 用中性白和灰色粗糙材质检查桥面净空、楼梯落点和车体比例。玻璃、桥牌和连接件分配不同灰度，玻璃在这里也变为不透明白模 |
| `raster` | 恢复原有材质，用方向光阴影快速查看构图、路面细节与车辆位置 |
| `trace` | 编译时开启 `pathTracing`，用 [renderGraph](../../doc/rendering/compositing.md) 的 `pathTrace` 通道采样。比较桥下和车辆接地处的阴影、玻璃栏板后方的景物与幕墙反射 |

白模和光栅都有独立的主光与环境光强度，白模还改变入射角以突出轮廓。两者每帧共用一张 2048 × 2048 的方向光阴影图，通过宿主[空间采样与遮蔽](../../doc/rendering/camera-sampling.md#空间光源和遮蔽)用八个子视图平滑吊索并计算接触遮蔽。两张 RGBA16F 暂存图共占每像素 16 字节，示例单独为它们预留 256 MiB 上限。追踪模式沿用原有灯光和路径积分，不启用上述光栅阴影或遮蔽采样。

## 调整样本和绝对帧

```bash
node examples/skybridge/render.mjs --mode trace --width 800 --height 450 --samples 20 --bounces 4
node examples/skybridge/render.mjs --mode trace --width 800 --height 450 --samples 20 --bounces 4 --raw
node examples/skybridge/render.mjs --mode raster --frames 0,24,0
```

- `--width`、`--height` 分别指定画布宽高。相机保持垂直视角，建议按 16∶9 同比调整。
- `--samples` 是每像素路径样本数，`--bounces` 控制反弹次数，均为正整数，仅在追踪时生效。默认启用空间降噪。`--raw` 只关闭降噪，仍执行远景薄雾和宿主色调映射。对比时注意窄吊索和车窗边缘，低采样可能产生亮点，较强降噪会抹平暗部细节。
- `--frames` 按请求顺序读取绝对帧，范围为 0 到 95，帧率为 24。上述第三条命令依次写入 `0-frame-0.png`、`1-frame-24.png`、`2-frame-0.png`。同一环境下比较首尾两张，再观察中间一张的车流位移。可以将模式改为 `trace` 复查追踪时的跳帧行为。

路径追踪需要 WebGL 2、浮点颜色附件和浮点混合。分辨率、样本数及反弹次数都会影响耗时。优先单独运行较小画面，确认设备与可用资源。若报 `E_RENDER_GRAPH`，检查错误中的设备能力、材质或资源预算。若出现 `WebGL frame unavailable`，核对错误码、上下文是否失效和实际画布尺寸。图像预算不包含全部 BVH 构建与驱动内存。示例在追踪失败时退出，不会用光栅结果代替。

## 复用场景部件

[挂载入口](src/index.ts)构建独立场景，向引擎提交通道、资源上限和镜头。光追采用针孔相机，便于同时观察桥上行人和远楼窗框。渲染图先处理高光扩散和压缩，再根据首表面距离和视线仰角计算沿途的薄雾。玻璃仍计入首表面深度，天空使用全景图自身的颜色。

| 文件 | 造型与运动 |
|---|---|
| [桥梁和行人](src/bridge.mjs) | 用 `geom.sweep` 沿拱肋路径拉伸截面，按弧长排布管节和后拱嵌灯。拱脚落在路侧独立承座上，东南角楼梯经过平台后转向广场，四个梯口留出踏步和扶手空间。行人按局部肩胯坐标调整步幅与背包 |
| [街区](src/district.mjs)和[树冠](src/foliage.mjs) | 用[参数曲面](../../doc/guides/world.md#用参数曲面和骨架控制同一张网格)生成连续绿篱、分枝、花簇和叶片。沿街复用不同疏密的枝梢几何，顶点色表达枝叶的明暗变化 |
| [人行道](src/streetscape.mjs) | 两侧分别用一张参数网格铺设深浅不同的石砖，砖缝露出下层砂浆。盲道凸条、缘石、雨水篦子和护栏沿车道布置 |
| [幕墙和书廊](src/frontage.mjs) | 幕墙采用不同镀层，窗内布置隔墙、百叶、桌面和照明。后排塔楼有外挑的石材檐口和窗套。画外楼宇也参与反射。圆形书廊的书架、栏杆、桌灯与支撑独立建模 |
| [远街与天际线](src/skyline.mjs) | 沿主街纵深排布不同层数和朝向的住宅。窗扇、阳台、遮阳檐、机房和水箱构成实际几何，按楼栋位置派生随机序列，独立控制各户灯光和窗色。远处路口的六辆车保持等灯姿态 |
| [车流](src/traffic.mjs)与[车辆部件](src/coachwork.mjs) | 公交驾驶台、座椅、扶手和顶灯位于车体内，侧窗和车门共用单片玻璃。轿车用截面建模，另设窗框、门缝、灯组和车牌。每次绘制按项目秒读取 `geom.route`，用返回的位置、切向和弧长同步车身与车轮。行人保持固定姿态 |
| [道路和车漆](src/transport.mjs) | 复用[风化材质](../../doc/rendering/assets.md#烘焙可平铺的风化材质)的 `weathering.bands` 和 `wet`，让车辙沿车道延展，低洼处覆盖水膜 |
| [装配与照明](src/workshop.mjs) | 按几何原型分组后交给引擎实例化。`curtainWall` 统一定义玻璃镀膜和透射。[environment.sky](../../doc/rendering/assets.md#烘焙线性天空全景图) 生成天空、环境照明和反射共用的线性全景图，日盘直射单独交给方向灯 |

用同一机位检查主楼圆角处的倒影。光栅模式仅从全景图取环境反射，光追还能命中画外楼体，局部透过镀膜看到室内。车流会改变世界变换，因而不能沿用同一份静态加速结构。切换机位前保持车辆位置不变，才有机会复用几何。
