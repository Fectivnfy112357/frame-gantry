# -*- coding: utf-8 -*-
"""管线自检用的最小场景：一个立方体 + 一盏灯 + 一段动画（设计 §7.6）。

只用来回答一个问题：「这台机器上的 Blender 能把场景导成非空 .glb 吗」。
它不参与任何组件资产；产物写到临时目录，不提交进仓库。
"""


def build(api):
    bpy = api["bpy"]
    bpy.ops.wm.read_factory_settings(use_empty=True)

    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, 0.0, 0.0))
    cube = bpy.context.active_object
    cube.name = "fg-selfcheck-cube"

    scene = bpy.context.scene
    scene.frame_start = 1
    scene.frame_end = 12

    # 一段最小动画：绕 Z 轴转 180 度，两帧关键帧
    cube.rotation_euler[2] = 0.0
    cube.keyframe_insert(data_path="rotation_euler", frame=1)
    cube.rotation_euler[2] = 3.14159265358979
    cube.keyframe_insert(data_path="rotation_euler", frame=12)

    bpy.ops.object.light_add(type="SUN", location=(3.0, -3.0, 5.0))

    # 声明产物结构：由 JS 侧自检脚本逐项比对（不是 Blender 自己说「成功了」）
    return {"meshes": 1, "animations": 1}
