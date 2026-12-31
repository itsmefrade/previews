"""Run the upscaler in ONNX Runtime and save its result for jellyfin/check.sh.

uv run --no-project --python 3.12 --with onnxruntime --with onnx --with numpy \\
  scripts/upscaler-reference.py free/public/steel.webp 61 35 test/fixtures/upscaler.bin [fp32]
Output: int32 width and height, RGB bytes, then twice the size in FP16 RGB. Needs FFmpeg.
Add fp32 to compare without FP16 rounding inside the network."""
import struct, subprocess, sys
import numpy as np, onnx, onnxruntime

image, width, height, target = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), sys.argv[4]
model = onnx.load("models/2x-live-action-span-fp16.onnx")
kind = np.float16
if sys.argv[5:] == ["fp32"]:
    kind = np.float32
    for node in model.graph.node:
        if node.op_type == "Constant":
            value = node.attribute[0].t
            value.CopyFrom(onnx.numpy_helper.from_array(onnx.numpy_helper.to_array(value).astype(kind)))
for port, scale in (model.graph.input[0], 1), (model.graph.output[0], 2):
    port.type.tensor_type.elem_type = onnx.helper.np_dtype_to_tensor_dtype(np.dtype(kind))
    shape = port.type.tensor_type.shape.dim
    shape[2].dim_value, shape[3].dim_value = height * scale, width * scale
rgb = subprocess.run(["ffmpeg", "-v", "error", "-i", image, "-vf", f"scale={width}:{height}:flags=area,format=rgb24", "-frames:v", "1",
    "-f", "rawvideo", "pipe:1"], check=True, stdout=subprocess.PIPE).stdout
pixels = np.frombuffer(rgb, np.uint8).reshape(height, width, 3).transpose(2, 0, 1)[None]
session = onnxruntime.InferenceSession(model.SerializeToString(), providers=["CPUExecutionProvider"])
result = session.run(None, {"input": (pixels / np.float32(255)).astype(kind)})[0]
with open(target, "wb") as out:
    out.write(struct.pack("<2i", width, height) + rgb + result[0].transpose(1, 2, 0).astype("<f2").tobytes())
