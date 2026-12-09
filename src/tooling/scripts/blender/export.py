#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""FrameGantry Blender 无头导出（设计 §7.3）。

一份场景脚本 -> 一个 .glb。批量构建与清单登记都在 build-assets.mjs 里，
本脚本不扫组件、不写 manifest、不做「没装 Blender 就用别的办法」的回退。

调用方式（由 build-assets.mjs / verify-pipeline.mjs 拼）：

    blender -b --factory-startup --python export.py -- \
        --scene scenes/minimal.py --out /tmp/x.glb --lock blender.lock.json [--report /tmp/x.json]

退出码（fail-closed：任何一条不成立都不留半成品）：
  0 成功（.glb 存在且非空）
  1 导出过程抛异常 / 产物为空
  2 参数或场景脚本错误
  3 不在 Blender 里跑（import bpy 失败）
  4 导出算子不可用（裁剪版或插件被禁用）
"""

import argparse
import importlib.util
import json
import os
import sys
import traceback


def die(code, message):
    sys.stderr.write("[blender-export] " + message + "\n")
    sys.exit(code)


def load_scene(path):
    if not os.path.isfile(path):
        die(2, "E_BLENDER_SCENE_MISSING: " + path)
    spec = importlib.util.spec_from_file_location("fg_scene", path)
    module = importlib.util.module_from_spec(spec)
    try:
        spec.loader.exec_module(module)
    except Exception:
        die(2, "E_BLENDER_SCENE_IMPORT_FAILED:\n" + traceback.format_exc())
    if not hasattr(module, "build"):
        die(2, "E_BLENDER_SCENE_NO_BUILD: scene script must define build(api): " + path)
    return module


def main():
    parser = argparse.ArgumentParser(add_help=True)
    parser.add_argument("--scene", required=False)
    parser.add_argument("--out", required=False)
    parser.add_argument("--lock", required=False)
    parser.add_argument("--report", required=False)
    parser.add_argument("--check-exporter", action="store_true")
    args = parser.parse_args()

    # 这一步必须在 import bpy 之后才能判：不在 Blender 里跑时 bpy 根本不存在
    try:
        import bpy  # noqa: F401
    except Exception:
        die(3, "E_BLENDER_MODULE_MISSING: run this script inside Blender (blender -b --python export.py -- ...)")

    exporter = getattr(bpy.ops.export_scene, "gltf", None)
    if exporter is None:
        die(4, "E_BLENDER_EXPORTER_MISSING: io_scene_gltf2 is not available in this build")

    if args.check_exporter:
        print(
            json.dumps(
                {
                    "ok": True,
                    "blender": bpy.app.version_string,
                    "exporter": "io_scene_gltf2",
                    "exporterVersion": getattr(bpy.app, "version_string", "unknown"),
                }
            )
        )
        sys.exit(0)

    if not args.scene or not args.out:
        die(2, "E_BLENDER_ARGS: --scene and --out are required")

    params = {}
    if args.lock:
        try:
            with open(args.lock, "r", encoding="utf-8") as fh:
                params = ((json.load(fh).get("blender") or {}).get("exportParams")) or {}
        except Exception:
            die(2, "E_BLENDER_LOCK_UNREADABLE: " + args.lock)

    module = load_scene(args.scene)
    try:
        declared = module.build({"bpy": bpy, "exportParams": params, "blenderVersion": bpy.app.version_string}) or {}
    except Exception:
        die(1, "E_BLENDER_SCENE_BUILD_FAILED:\n" + traceback.format_exc())

    out = os.path.abspath(args.out)
    parent = os.path.dirname(out)
    if parent:
        os.makedirs(parent, exist_ok=True)

    # 导出参数显式枚举，不依赖版本默认值（设计 §7.2）
    kwargs = {
        "filepath": out,
        "export_format": params.get("format", "GLB"),
        "export_apply": bool(params.get("applyModifiers", True)),
        "export_animations": bool(params.get("exportAnimations", True)),
        "export_yup": bool(params.get("exportYUp", True)),
        "export_image_format": "AUTO" if params.get("embedTextures", True) else "NONE",
    }
    step = params.get("samplingRate")
    if isinstance(step, int) and step > 0:
        kwargs["export_frame_step"] = step

    try:
        exporter(**kwargs)
    except Exception:
        die(1, "E_BLENDER_EXPORT_FAILED:\n" + traceback.format_exc())

    if not os.path.isfile(out) or os.path.getsize(out) == 0:
        die(1, "E_BLENDER_EXPORT_EMPTY: " + out)

    size = os.path.getsize(out)
    if args.report:
        with open(args.report, "w", encoding="utf-8") as fh:
            json.dump(
                {"bytes": size, "declared": declared, "blender": bpy.app.version_string},
                fh,
                indent=2,
            )
    print(json.dumps({"ok": True, "out": out, "bytes": size, "declared": declared}))
    sys.exit(0)


if __name__ == "__main__":
    main()
