"""Pack the ONNX weights for the Jellyfin plugin. Standard library only.

python3 scripts/upscaler-weights.py models/2x-live-action-span-fp16.onnx weights.bin
Output: "SPAN", convolution count, then per convolution four int32 sizes
(outputs, inputs, height, width), FP16 weights and FP16 biases. Little-endian."""
import struct, sys

def fields(data):
    at = 0
    def varint():
        nonlocal at
        value = shift = 0
        while True:
            byte = data[at]
            at += 1
            value |= (byte & 127) << shift
            shift += 7
            if byte < 128:
                return value
    while at < len(data):
        key = varint()
        if key & 7 == 0:
            yield key >> 3, varint()
        else:
            size = varint() if key & 7 == 2 else {1: 8, 5: 4}[key & 7]
            yield key >> 3, data[at:at+size]
            at += size

def every(data, number):
    return [value for key, value in fields(data) if key == number]

graph = every(open(sys.argv[1], "rb").read(), 7)[0]
constants, layers, order = {}, [], []
for node in every(graph, 1):
    op = every(node, 4)[0].decode()
    if op == "Constant":
        tensor = every(every(node, 5)[0], 5)[0]
        if every(tensor, 2) != [10]:
            sys.exit("Expected FP16 constants")
        constants[every(node, 2)[0]] = every(tensor, 1), every(tensor, 9)[0]
        continue
    order.append(op)
    if op == "Conv":
        layers.append([constants[name] for name in every(node, 1)[1:]])

# The plugin hardcodes this network. Reject any other graph.
silu, gate = ["Conv", "Sigmoid", "Mul"], ["Conv", "Sigmoid", "Sub", "Add", "Mul"]
shapes = [[48, 3, 3, 3]] + [[48, 48, 3, 3]] * 19 + [[48, 192, 1, 1], [12, 48, 3, 3]]
if order != ["Conv"] + (silu * 2 + gate) * 6 + ["Conv", "Concat", "Conv", "Conv", "DepthToSpace", "Clip"] or [w[0] for w, _ in layers] != shapes:
    sys.exit("Unexpected network")
with open(sys.argv[2], "wb") as out:
    out.write(b"SPAN" + struct.pack("<i", len(layers)))
    for (shape, weights), (_, bias) in layers:
        if len(weights) != 2 * shape[0] * shape[1] * shape[2] * shape[3] or len(bias) != 2 * shape[0]:
            sys.exit("Unexpected tensor size")
        out.write(struct.pack("<4i", *shape) + weights + bias)
