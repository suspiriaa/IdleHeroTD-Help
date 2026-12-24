"""Scene positions from local transforms: the transform chain of a node up to the scene root."""

from collections.abc import Sequence
from typing import NamedTuple

Vector3 = tuple[float, float, float]
Quaternion = tuple[float, float, float, float]


class NodeTransform(NamedTuple):
    """Local transform of one scene node (rotation is a quaternion x, y, z, w)."""

    position: Vector3
    rotation: Quaternion
    scale: Vector3


def rotate(rotation: Quaternion, vector: Vector3) -> Vector3:
    """The vector turned by the quaternion: v + 2w(q x v) + 2 q x (q x v)."""
    qx, qy, qz, qw = rotation
    vx, vy, vz = vector
    tx = qy * vz - qz * vy
    ty = qz * vx - qx * vz
    tz = qx * vy - qy * vx
    return (
        vx + 2.0 * (qw * tx + qy * tz - qz * ty),
        vy + 2.0 * (qw * ty + qz * tx - qx * tz),
        vz + 2.0 * (qw * tz + qx * ty - qy * tx),
    )


def world_position(chain: Sequence[NodeTransform]) -> Vector3:
    """Scene position of a node from its transform chain: the node first, the scene root last."""
    if not chain:
        raise ValueError("a transform chain needs at least the node itself")
    position = chain[0].position
    for ancestor in chain[1:]:
        scaled = (
            position[0] * ancestor.scale[0],
            position[1] * ancestor.scale[1],
            position[2] * ancestor.scale[2],
        )
        turned = rotate(ancestor.rotation, scaled)
        position = (
            turned[0] + ancestor.position[0],
            turned[1] + ancestor.position[1],
            turned[2] + ancestor.position[2],
        )
    return position
