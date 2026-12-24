"""Campus defense navigation, in [x, height, z] campus coordinates.

Control points follow the minimap roads, with grid-cleared bends around trees
and buildings. The final arch steps are shared. No pathfinding in the tick.
"""

# Ground-grid bends followed by the actual steps through the middle arch.
ROAD = [
    (-77.2, 0.08, 291.96),
    (-89.87, 0.08, 217.95),
    (-92.87, 0.08, 178.95),
    (-90.87, 0.08, 176.95),
    (-100.87, 0.08, 120.95),
    (-105.87, 0.08, -10.05),
    (-106.87, 0.08, -168.05),
    (-102.87, 0.06, -174.05),
    (-101.87, 0.06, -189.05),
    (-100.3, 0.06, -193.3),
    (-102.2, 2.15, -197.7),
    (-106.64, 2.18, -211.4),
]
EAST = [
    (-34.96, 0.08, -205.64),
    (-78.87, 0.08, -191.05),
    (-81.87, 0.08, -191.05),
    (-99.87, 0.06, -193.05),
    *ROAD[-3:],
]
WEST = [
    (-180.88, 0.08, 160.12),
    (-178.87, 0.08, 151.95),
    (-178.87, 0.08, 149.95),
    (-182.87, 0.08, 136.95),
    (-181.87, 0.08, -100.05),
    (-178.87, 0.08, -109.05),
    (-120.87, 0.08, -174.05),
    (-107.87, 0.06, -178.05),
    (-104.87, 0.06, -184.05),
    (-104.87, 0.06, -190.05),
    *ROAD[-3:],
]

# South gate along the running track, then the eastern boulevard.
TRACK = [
    ROAD[0],
    (-12.87, 0.08, 283.95),
    (-12.87, 0.08, 58.95),
    (-17.87, 0.08, 28.95),
    (-26.87, 0.08, 19.95),
    (-66.87, 0.08, 14.95),
    (-66.87, 0.08, -112.05),
    (-86.87, 0.08, -171.05),
    (-100.87, 0.06, -173.05),
    (-104.87, 0.06, -183.05),
    (-101.87, 0.06, -191.05),
    *ROAD[-3:],
]

# East gate around the south side of the roundabout instead of the short approach.
ROUNDABOUT = [
    EAST[0],
    (-51.87, 0.08, -197.05),
    (-54.87, 0.08, -195.05),
    (-57.87, 0.08, -181.05),
    (-76.87, 0.08, -176.05),
    (-86.87, 0.08, -172.05),
    (-95.87, 0.06, -171.05),
    (-102.87, 0.06, -176.05),
    *TRACK[-5:],
]

# West gate through the teaching blocks and residential cut-through to the central road.
INNER = [
    WEST[0],
    (-158.87, 0.08, 159.95),
    (-156.87, 0.08, 126.95),
    (-157.87, 0.08, 115.95),
    (-155.87, 0.08, 101.95),
    (-152.87, 0.08, 55.95),
    (-149.87, 0.08, 43.95),
    (-132.87, 0.08, 23.95),
    (-131.87, 0.08, 16.95),
    (-132.87, 0.08, -28.05),
    (-131.87, 0.08, -29.05),
    (-108.87, 0.08, -29.05),
    (-106.87, 0.08, -167.05),
    (-103.87, 0.06, -171.05),
    (-102.87, 0.06, -176.05),
    *TRACK[-4:],
]

# Route IDs modulo three are the gate IDs. The first three entries of each plan
# are its main approaches. Additional entries mean split formations at that gate.
ROADS = (ROAD, EAST, WEST, TRACK, ROUNDABOUT, INNER)
_PLANS = (
    (0, 1, 2),
    (3, 1, 5),
    (0, 4, 2, 3),
    (3, 4, 5, 2),
    (0, 1, 2, 3, 4, 5),
    (3, 4, 2),
    (0, 1, 5, 4),
    (3, 4, 5, 0),
    (0, 1, 2, 4, 5),
    (3, 4, 5, 0, 1, 2),
)


def active_routes(wave: int) -> tuple[int, ...]:
    return _PLANS[(max(wave, 1) - 1) % len(_PLANS)]


def choose_lane(wave: int, index: int, boss: bool, base_lane: int) -> int:
    plan = active_routes(wave)
    primary = plan[base_lane]
    other = (primary + 3) % 6
    # West uses odd spawn indices and east every third late spawn. Alternate
    # their groups instead of assigning the entire flank to the same branch.
    group = index // (1, 3, 2)[base_lane]
    if not boss and other in plan and group % 2:
        return other
    return primary
