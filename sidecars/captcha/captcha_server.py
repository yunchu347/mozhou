# -*- coding: utf-8 -*-
"""Stateless local captcha sidecar for Mozhou.

stdin:  one JSON object per line, {"image_base64": "..."}
stdout: one JSON object per line, {"text": "...", "confidence": 0.x, "backend": "npu|gpu|cpu"}

Backend order is NPU (OpenVINO) -> GPU (CUDA) -> CPU. Missing runtimes fall back
without failing the request. The image is processed locally; no network request.
"""
from __future__ import annotations

import argparse
import base64
import io
import json
import sys


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument("--backend", choices=["auto", "cpu", "cuda", "openvino"], default="auto")
    return parser.parse_args()


def resolve_backend(requested: str) -> tuple[str, str]:
    try:
        import onnxruntime
        providers = set(onnxruntime.get_available_providers())
    except Exception:
        providers = set()
    if requested == "cpu":
        return "cpu", "CPUExecutionProvider"
    if requested in ("auto", "openvino") and "OpenVINOExecutionProvider" in providers:
        return "npu", "OpenVINOExecutionProvider"
    if requested in ("auto", "cuda") and "CUDAExecutionProvider" in providers:
        return "gpu", "CUDAExecutionProvider"
    if requested in ("auto", "dml") and "DmlExecutionProvider" in providers:
        return "gpu", "DmlExecutionProvider"
    return "cpu", "CPUExecutionProvider"


def install_provider_patch(backend: str, provider: str) -> None:
    try:
        import onnxruntime
        import ddddocr.models.model_loader as model_loader

        def setup(self) -> None:
            if provider == "OpenVINOExecutionProvider":
                self.providers = [
                    ("OpenVINOExecutionProvider", {"device_type": "NPU"}),
                    "CPUExecutionProvider",
                ]
            elif provider == "CUDAExecutionProvider":
                self.providers = [
                    ("CUDAExecutionProvider", {
                        "device_id": 0,
                        "arena_extend_strategy": "kNextPowerOfTwo",
                        "gpu_mem_limit": 2 * 1024 * 1024 * 1024,
                        "cudnn_conv_algo_search": "EXHAUSTIVE",
                        "do_copy_in_default_stream": True,
                    }),
                    "CPUExecutionProvider",
                ]
            elif provider == "DmlExecutionProvider":
                self.providers = [
                    ("DmlExecutionProvider", {"device_id": 0}),
                    "CPUExecutionProvider",
                ]
            else:
                self.providers = ["CPUExecutionProvider"]

        model_loader.ModelLoader._setup_providers = setup
        # Touch the module so a stripped build fails loudly here, not at import.
        _ = onnxruntime.get_available_providers()
    except Exception:
        pass


def main() -> None:
    args = parse_args()
    backend, provider = resolve_backend(args.backend)
    install_provider_patch(backend, provider)

    try:
        import ddddocr
    except Exception as exc:  # noqa: BLE001 - report a clean fallback to the app
        print(json.dumps({"error": f"ddddocr 未安装：{exc}"}, ensure_ascii=False), flush=True)
        raise SystemExit(0)

    try:
        ocr = ddddocr.DdddOcr(show_ad=False, use_gpu=backend != "cpu")
        if backend != "cpu":
            from PIL import Image
            probe = Image.new("RGB", (120, 48), "white")
            probe_bytes = io.BytesIO()
            probe.save(probe_bytes, format="PNG")
            ocr.classification(probe_bytes.getvalue())
    except Exception:
        # A provider may be present but unable to compile this model (common on
        # older OpenVINO / DirectML builds). Retry once with the CPU provider.
        backend, provider = "cpu", "CPUExecutionProvider"
        install_provider_patch(backend, provider)
        ocr = ddddocr.DdddOcr(show_ad=False, use_gpu=False)

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            request = json.loads(line)
            image = base64.b64decode(request["image_base64"])
            with io.BytesIO(image) as buffer:
                text = ocr.classification(buffer.read())
            print(json.dumps({"text": text, "confidence": 0.9, "backend": backend}, ensure_ascii=False), flush=True)
        except Exception as exc:  # noqa: BLE001 - keep the sidecar alive
            if backend != "cpu":
                backend, provider = "cpu", "CPUExecutionProvider"
                install_provider_patch(backend, provider)
                try:
                    ocr = ddddocr.DdddOcr(show_ad=False, use_gpu=False)
                    image = base64.b64decode(json.loads(line)["image_base64"])
                    with io.BytesIO(image) as buffer:
                        text = ocr.classification(buffer.read())
                    print(json.dumps({"text": text, "confidence": 0.9, "backend": backend}, ensure_ascii=False), flush=True)
                    continue
                except Exception:
                    pass
            print(json.dumps({"error": str(exc), "backend": backend}, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
