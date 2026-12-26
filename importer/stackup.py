"""Read only setup/stackup. KiCad 10's Python descriptor is opaque."""

import re


def layout_tokens(source):
    tokens = re.finditer(rb'"[^"\\]*+(?:\\.[^"\\]*+)*+"|;[^\n]*+|[()]|[^\s()"]++|"', source)
    for match in tokens:
        token = match[0]
        if token[:1] == b";":
            continue
        yield token


def appearance(source):
    stack = []
    result = {}
    for token in layout_tokens(source):
        if token == b"(":
            stack.append([])
        elif token == b")" and stack:
            fields = stack.pop()
            path = [level[0] if level else b"" for level in stack]
            if path == [b"kicad_pcb"] and fields == [b"setup"]:
                break
            if path == [b"kicad_pcb", b"setup"] and fields == [b"stackup"]:
                break
            if path[:3] != [b"kicad_pcb", b"setup", b"stackup"] or len(fields) != 2:
                continue
            key, raw = fields
            value = raw.strip(b'"').decode(errors="replace")
            if (
                len(path) == 3
                and key == b"copper_finish"
                and value.lower() not in ("none", "unspecified", "")
            ):
                result["metal"] = value
            if path[3:] == [b"layer"] and len(stack[-1]) == 2 and key == b"color":
                layer = stack[-1][1].strip(b'"').decode(errors="replace")
                if value.lower() not in ("none", "unspecified", ""):
                    result[layer] = value
        elif stack and len(stack[-1]) < 2:
            stack[-1].append(token)
    return result


def face_finish(stack, side):
    keys = {"mask": side + ".Mask", "silk": side + ".SilkS", "metal": "metal"}
    return {name: stack[key] for name, key in keys.items() if key in stack}
