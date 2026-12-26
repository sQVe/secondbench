"""Coordinates in millimetres. Board Y points down, STEP Y points up."""

from math import cos, radians, sin


def placement_angle(angle, back):
    # The extra half turn and local X reflection preserve KiCad's rear Y mirror.
    return angle + 180 if back else angle


def model_axes(angle, back):
    c, s = cos(radians(angle)), sin(radians(angle))
    direction = -1 if back else 1
    return ((direction * c, -direction * s), (-s, -c))


def model_origin(x, y, angle, back, offset):
    (a, b), (c, d) = model_axes(placement_angle(angle, back), back)
    u, v, z = offset
    return x + a * u + c * v, y + b * u + d * v, z


def local(x, y, angle):
    c, s = cos(radians(angle)), sin(radians(angle))
    return dict(x=round(c * x - s * y, 5), y=round(s * x + c * y, 5))
