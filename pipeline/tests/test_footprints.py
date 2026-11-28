from shapely.geometry import LineString, Polygon

from ambi.footprints import merge_parts


def test_merge_parts_buffers_lines_and_closes_a_collapsed_span():
    d = 0.001  # ~111 m of latitude
    north, south = LineString([(30, 50 + 2 * d), (30, 50 + d)]), LineString([(30, 50 + 0.4 * d), (30, 50)])
    poly = merge_parts([north, south], width_m=20, gap_m=80)  # ~67 m gap between the parts
    assert isinstance(poly, Polygon)
    assert poly.contains(LineString([(30, 50 + 0.05 * d), (30, 50 + 1.95 * d)]))  # the gap is deck now
    width_deg = poly.bounds[2] - poly.bounds[0]
    assert 15 < width_deg * 111_320 * 0.643 < 25  # ~20 m at lat 50 (cos 50 = 0.643)
