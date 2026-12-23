# 渲染《雪寺与鲸》竖屏短片

[返回文档目录](../README.md)

[示例客户端](../../examples/moonwake/make-film.sh)从雪后的寺檐开始，钟响后积雪滑落。镜头穿过山门，退到悬崖外，才看见托起古寺的鲸。最后一片云遮住镜头，画面回到开头。全片 15 秒，画面与声音都由代码生成，运行时无需下载素材。

## 预览三个时刻

按[客户端 API 调用手册](../reference/client-api.md#可直接运行的客户端)安装工作区依赖。在支持硬件 WebGL 2 和半浮点渲染目标的图形环境中，从仓库根目录运行以下命令。

```bash
bash examples/moonwake/make-film.sh preview
```

打开终端打印的预览目录。三张图片分别取自整片的绝对帧号，单独取帧时也沿用完整的运动和镜头轨道。

| 文件 | 观察重点 |
|---|---|
| `0.png` | 灯笼、窗格、檐口积雪和冰凌 |
| `80.png` | 受钟声震动后在灯光前散开的雪块和雪粉 |
| `330.png` | 鲸背与山脚的衔接、呼吸水汽和月下的云海 |

## 生成并核验整片

整片还需要 Python 3、NumPy、FFmpeg（含 libx264 和 AAC 编码器）和 ffprobe。为原帧和捕获归档预留数 GB 空间。

```bash
bash examples/moonwake/make-film.sh film
```

每次调用都在 `out/` 下新建独立工作目录。运行成功后，打开本次工作目录里的 `film/成片.mp4`。画幅为 1080 × 1920，30 fps，共 450 帧，声音为 48 kHz 立体声。影片第 63 至 182 帧（含两端）使用 0.52 帧宽的快门，每帧采三个时刻，其余帧采一次。引擎的 `exposureCapturePlan` 给出时刻和权重，`film/exposures.json` 保存影片帧与采样序列的对应关系。690 个采样按每段最多 75 个捕获，世界记录使用采样序号，运动、风场和镜头按对应的影片秒数求值。[曝光与封装](../../examples/moonwake/deliver.mjs)调用 `resolveExposurePixels` 对不透明采样在线性光中积分，合成 450 帧，再编码成片。

- [世界与关节核验](../../examples/moonwake/audit.mjs)将 `queryWorld` 返回的逐帧位置、源时间步、采样时刻和相机投影与轨道对照，并检查相邻尾骨接点是否重合。结果写入 `film/audit.json`。
- [成片检查](../../examples/moonwake/check_film.py)解码视频与声音，核对帧时间戳、时长、声道、峰值和逐秒电平。结果写入 `film/media.json`。引擎的编码与响度记录在 `film/master.json`。

## 从哪里修改

| 目标 | 代码与做法 |
|---|---|
| 改屋檐、斗拱和台阶 | [场景建模](../../examples/moonwake/src/world.mjs)用 `scene3d.build` 生成基本构件，`geom.parametric` 生成瓦面、雪檐与冰凌，按屋檐路径调用 `geom.sweep`，用 `geom.align` 定位梁杆、`authoring.solve.stage` 排列构件和生成台阶，再用 `geom.batch` 合批 |
| 改山体、石块和松林 | `geom.parametric` 闭合山崖，`prim.det.rng` 控制造型细节。`scene3d.buildScene` 返回的 `terrain.heightAt` 提供地表高度，`geom.scatterArea` 按坡面面积分布树木和碎岩。山门旁的近景树保留指定位置 |
| 调整尾柄发力和两侧胸鳍 | [运动轨道](../../examples/moonwake/track.mjs)声明九节脊柱、两侧胸鳍和逐样本局部旋转。[模型](../../examples/moonwake/src/world.mjs)用 `geom.skin` 自动赋权鲸身，分别固定胸鳍和尾叶的附着关节，逐帧调用 `setPose`。核验脚本另用 `solveLocalPose` 检查关节连接 |
| 调整退镜速度、取景和回环 | [装配入口](../../examples/moonwake/render.mjs)把 `motionSolve` 求得的轨道传给 `shotEffects.views`。第 420 帧由云层完全遮住镜头，此时转到开场前一秒的轨道 |
| 让呼吸水汽跟随鲸体 | [组件入口](../../examples/moonwake/src/index.ts)用 `world.motion` 登记根运动，逐帧通过 `world.read` 读取位置，用 `geom.attachAt` 把呼吸孔从局部坐标转换到世界坐标 |
| 调整积雪和雪粉 | [发射器](../../examples/moonwake/src/snow.mjs)使用 `particles`，按距钟响的时间对檐口各段错开发射。浮雪、雪块、粉雾和触地细粒共预留 34,100 个实例。浮雪和檐雪分别采样水平风 |
| 调整木纹、金属、积雪和鲸皮 | [材质设置](../../examples/moonwake/src/finishes.mjs)用 `layeredSurface` 设置粗糙度、金属度、覆盖与磨损。组件用[局部浮雕](../../examples/moonwake/src/world.vert)和[表面图案](../../examples/moonwake/src/surface.frag)定义檐雪退缩、窗格暖光与鲸腹纹路 |
| 调整云雾、月光和转场 | [组件入口](../../examples/moonwake/src/index.ts)用 `noise3d` 和 `volume` 定义起伏的云海与低雾。[画面滤色](../../examples/moonwake/src/light.frag)控制月面、呼吸水汽和遮镜的云幕 |
| 修改钟声与配乐 | [声音合成](../../examples/moonwake/score.py)从 `take.json` 读取运动轨道里的敲钟时刻，合成钟声、风雪、琴弦、鲸歌和混响。[包络求值](../../examples/moonwake/envelope.mjs)逐样本调用 `envelopeAt`，`postprocess` 用 `audioTracks` 混合七条分轨并封装音画 |

## 核对引擎和组件的分工

`renderGraph` 从月光阴影开始，把光源矩阵和深度传给实体，再按该次视图的实体深度截断半分辨率体积。合成保留实体深度。两次空间采样各自处理遮蔽、景深和浮雪遮挡，随后引擎完成泛光、渐晕、颗粒和颜色输出。云幕完全闭合时隐藏背后的实体，防止切镜时旧深度留下格栅轮廓。

造型函数、材质图案和镜头轨道由示例提供。图案的局部位移只用于外观，月光的默认深度材质使用未加浮雕的实体轮廓。关节核验对照运动轨道与观察机位，不包含图案偏移。修改通用能力时参阅[场景合成](../rendering/compositing.md#在一个组件内合成多个三维场景)、[非均匀体积与涂层](../rendering/assets.md#让体积和涂层共用三维噪声)和[逐样本景深](../rendering/camera-sampling.md#空间采样与景深)。
