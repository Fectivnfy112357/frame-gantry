# 渲染 VEYRA PULSE 01 音箱宣传片

[返回文档目录](../README.md)

从 [客户端入口](../../examples/veyra/direct.mjs) 查看装配、镜头和渲染配置。

本例从外部客户端调用 FrameGantry，生成 30 秒、10 个镜头、24 fps 的音箱宣传片和 48 kHz 双声道原声。黑色、银色样机共享一套几何模板。品牌与音箱均为创意概念，未验证量产可行性、声学性能或商标可用性。画面由本地代码生成，无外部成品模型、生成视频或素材图。

## 复现

从已安装工作区依赖的仓库根目录运行。渲染使用 Node 26、HyperFrames 的浏览器及硬件 WebGL、FFmpeg 8 与 ffprobe。系统字体为 Liberation Sans 和 Noto Sans CJK SC。配乐和检查使用 Python 3 和 NumPy。批处理脚本需要 Bash、awk、GNU time。请在同一文件系统内运行，准备足够空间保存源帧、子样本、运行档案与编码结果。

```bash
# 在独立输出目录内生成配乐和画面
mkdir -p out
work=$(mktemp -d out/veyra-XXXXXX)
cp -R examples/veyra/. "$work/"
cd "$work"
python3 sound.py

# 低分辨率查看分镜
node --experimental-strip-types direct.mjs boards 960

# 生成主序列，自动补拍旋钮特写并输出两个版本
node --experimental-strip-types direct.mjs film 3200 film > master.log 2>&1
main=$(awk '/^ROOT /{print $2}' master.log)
bash publish-local.sh "$main"
```

主序列按镜头边界切成七段，旋钮采样分三段。主序列进程中断后，在原输入未改动的前提下可用 `node --experimental-strip-types direct.mjs film 3200 film "$(basename "$main")"` 重编并请求续渲。引擎会验证各段的完成记录，未通过的段重新生成。重拍旋钮特写时同样可用 `node shutter.mjs 3200 samples-xxxxxx`，将示例目录名替换成该次中断的 samples 目录名。两个捕获任务已经完成时，可用 `bash publish-local.sh "$main" "$motion"` 跳过捕获，第二个参数传入已写入 plans.json 和 receipt.json 的 samples 目录。每个渲染目录的 `input.json`、`receipt.json` 与 `picture/` 分别保存输入、运行编号和引擎档案。保留原目录供 `queryWorld` 回查。只改配乐时，用 `python3 sound.py` 重建 pulse.wav，然后以 edit.log 中的 ROOT 路径运行 deliver.mjs 和 check.py。旋钮特写中侧面铭牌不在构图内，客户端会剔除其透明绘制，以满足不透明曝光的要求。可用下面的命令在低分辨率验证运行时逐样本曝光路径，覆盖绝对帧 72、73、74。

```bash
node --experimental-strip-types direct.mjs focus 640 testExposure
```

## 建模和绘制

| 模块 | 分工 |
|---|---|
| src/parts.ts | 用 `scene3d.geom.solid` 的 revolve、fillets、extrude、edge、array 生成几何和阵列。引擎保留静态模板，运动物体复用几何。活动网格不作静态面回查。外壳采用客户端补充的周向切线，供 `scene3d.finish` 的拉丝与清漆使用。 |
| src/index.ts | 指定产品剖面、零件装配和相对行程。每台音箱包括 128 道旋钮滚花、180 根散热筋、21 圈独立铜环、32 个磁路槽饰及 12 组支架和紧固件。铜环表现绕线外观，未模拟连续螺旋线。 |
| stage.mjs | 程序生成柔光箱 HDR 环境，交给 `ctx.environment`。定义材质令牌、`shotEffects.lamps` 的 studio 主补轮廓光及 sweep 扫光卡。纯声场镜头关闭实体照明。 |
| src/studio.ts | 保留铭牌和状态灯叠印、网孔及其发光、旋钮面刻度、振膜纹理和环形灯的局部 GLSL。网孔为程序明暗近似。 |
| src/field.ts、src/type.ts | 声场曲线与背景、接触阴影近似、品牌矢量图形及文字节奏。 |
| src/score.mjs、direct.mjs | 时间线、构图、运动和镜头意图。World 的一个升降源驱动各层联动，机位、视角、滚转以及四段焦点由引擎求值。振膜运动按节拍编排。 |
| sound.py | 合成原创音乐、提示音、机械声及环境声，输出 pulse.wav。 |

## 曝光和交付

1. `direct.mjs` 编译并捕获整片 720 帧主序列。分镜时段依次为 0、3、6、9、12、14.5、17、20.5、23.5、26.5 秒。
2. `shutter.mjs` 编译包含 `shotEffects.cuts` 的完整时间线，读取 `exposureScale`，由 `exposureCapturePlan` 在第 72 至 143 帧间生成五次采样。每帧曝光宽度为 0.645 帧，首尾在镜头边界裁切。客户端将 360 个采样时刻编成一条单独的引擎捕获序列，避免每个样本重启浏览器。样本重新求值产品姿态、镜头和焦点。此批量方式有自己的运行编号，未使用单次原生曝光的选帧凭据。
3. `expose.mjs` 校验帧窗和权重，用 FFmpeg 解包不透明帧，按引擎的 `decodeSrgbV1`、`accumulatePremultiplied`、`encodeSrgbV1` 分行合成 72 帧，硬链接其余 648 帧。所有图像均来自本次渲染。
4. `deliver.mjs` 通过引擎后期包的音样边界、封装参数和媒体检测接口输出 1920×1080 与 3200×1800 H.264/AAC 文件。两版直接读取原尺寸帧。
5. `check.py` 解码两条流，逐帧核对时间戳、相邻画面及逐秒左右声道的相关偏移。`audit.mjs` 交叉核对运行日志中的机位、焦点、实灯和反射卡，以及交付文件与两份运行编号，生成 capture-report.json。
