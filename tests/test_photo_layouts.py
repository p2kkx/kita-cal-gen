import json
import os
import re
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from PIL import Image  # noqa: E402
from tests.helpers import ROOT, default_project, pdfinfo, write_tmp  # noqa: E402
from tests.test_scenes import raster  # noqa: E402
import render_core  # noqa: E402

AREA_W, AREA_H = 297.0, 210.0  # mm: the artwork half of a page


class FrameColour(unittest.TestCase):
    def test_editor_knows_the_same_main_season_per_month(self):
        with open(os.path.join(ROOT, "src", "photos", "layout.js"), encoding="utf-8") as f:
            js = json.loads(re.search(r"MONTH_SEASON = (\[.*?\]);", f.read()).group(1))
        self.assertEqual(js, [render_core.season_spans(2027, m)[1] for m in range(1, 13)])

    def test_cover_and_month_colours(self):
        old = render_core.SCENES
        try:
            render_core.SCENES = {**old, "scope": "month", "cover_frame_color": "#112233", "bg_months": {"10": {"frame_color": "#445566"}}}
            self.assertEqual(render_core.frame_color_for(), render_core.hexc("#112233"))
            self.assertEqual(render_core.frame_color_for(10, "autumn"), render_core.hexc("#445566"))
            render_core.SCENES = {**old, "scope": "year", "bg_year": {"frame_color": "#778899"}}
            self.assertEqual(render_core.frame_color_for(), render_core.hexc("#778899"))
        finally:
            render_core.SCENES = old


class Layout(unittest.TestCase):
    def test_every_count_fits_the_band_without_overlap(self):
        for framed in (True, False):
            for n in range(1, 13):
                with self.subTest(n=n, framed=framed):
                    boxes = render_core.photo_layout(n, framed, AREA_W, AREA_H)
                    self.assertEqual(len(boxes), n)
                    for b in boxes:
                        self.assertGreaterEqual(b["x"], 0)
                        self.assertLessEqual(b["x"] + b["w"], AREA_W)
                        self.assertGreaterEqual(b["y"], 7 - 0.01)               # clear of the season stripe
                        self.assertLessEqual(b["y"] + b["h"], AREA_H - 20 + 0.01)  # 20 mm clear of the binding
                    for i, a in enumerate(boxes):
                        for b in boxes[i + 1:]:
                            apart = a["x"] + a["w"] <= b["x"] + 0.01 or b["x"] + b["w"] <= a["x"] + 0.01 or a["y"] + a["h"] <= b["y"] + 0.01 or b["y"] + b["h"] <= a["y"] + 0.01
                            self.assertTrue(apart, f"photos overlap for n={n}")

    def test_photos_are_3_to_2_and_shrink_with_more_photos(self):
        widths = [render_core.photo_layout(n, True, AREA_W, AREA_H)[0]["pw"] for n in range(1, 9)]
        for n in range(1, 9):
            b = render_core.photo_layout(n, True, AREA_W, AREA_H)[0]
            self.assertAlmostEqual(b["pw"] / b["ph"], 1.5, places=6)
        self.assertEqual(widths, sorted(widths, reverse=True))

    def test_four_framed_photos_keep_the_classic_layout(self):
        self.assertEqual(render_core.photo_layout(4, True, AREA_W, AREA_H)[0]["pw"], 105)

    def test_js_width_table_matches_the_python_layout(self):
        src = open(os.path.join(ROOT, "src", "photos", "sync.js"), encoding="utf-8").read()
        table = json.loads(re.search(r"PHOTO_WIDTH_MM = (\{.*?\});", src, re.S).group(1))
        for mode, framed in (("framed", True), ("plain", False)):
            for n in range(1, 13):
                self.assertAlmostEqual(table[mode][str(n)], render_core.photo_layout(n, framed, AREA_W, AREA_H)[0]["pw"], delta=0.1, msg=f"{mode} {n}")


class CustomLayout(unittest.TestCase):
    CUSTOM = [{"cx": 80, "cy": 100, "pw": 90, "rot": 3}, {"cx": 200, "cy": 90, "pw": 110, "rot": -4}]

    def test_custom_positions_replace_the_automatic_layout(self):
        boxes = render_core.photo_layout(2, True, AREA_W, AREA_H, self.CUSTOM)
        self.assertEqual(len(boxes), 2)
        for b, c in zip(boxes, self.CUSTOM):
            self.assertAlmostEqual(b["x"] + b["w"] / 2, c["cx"])
            self.assertAlmostEqual(b["y"] + b["h"] / 2, c["cy"])
            self.assertAlmostEqual(b["pw"], c["pw"])
            self.assertAlmostEqual(b["pw"] / b["ph"], 1.5)
            self.assertEqual(b["rot"], c["rot"])
            self.assertGreater(b["w"], b["pw"])  # the white frame is added around the photo

    def test_unframed_custom_boxes_are_the_photos_themselves(self):
        b = render_core.photo_layout(2, False, AREA_W, AREA_H, self.CUSTOM)[0]
        self.assertAlmostEqual(b["w"], 90)
        self.assertEqual(b["rot"], 3)  # the tilt is kept, the photo is rotated as a whole

    def test_a_custom_layout_for_another_photo_count_is_ignored(self):
        self.assertEqual(render_core.photo_layout(3, True, AREA_W, AREA_H, self.CUSTOM), render_core.photo_layout(3, True, AREA_W, AREA_H))

    def test_portrait_photos_are_2_to_3(self):
        b = render_core.photo_layout(1, True, AREA_W, AREA_H, [{"cx": 100, "cy": 100, "pw": 70, "rot": 0, "portrait": True}])[0]
        self.assertAlmostEqual(b["ph"] / b["pw"], 1.5)
        self.assertAlmostEqual(b["h"], b["ph"] + 5.5 + 10)

    def test_photos_may_stick_out_over_the_page_edge(self):
        b = render_core.photo_layout(1, True, AREA_W, AREA_H, [{"cx": 5, "cy": 205, "pw": 90, "rot": 0}])[0]
        self.assertLess(b["x"], 0)
        self.assertGreater(b["y"] + b["h"], AREA_H)

    def test_draw_order_follows_z(self):
        order = render_core.draw_order([{"z": 2}, {"z": 0}, {"z": 1}])
        self.assertEqual(order, [1, 2, 0])
        self.assertEqual(render_core.draw_order([{}, {}, {}]), [0, 1, 2])
        self.assertEqual(render_core.draw_order(None, 3), [0, 1, 2])

    def test_garbage_values_do_not_crash_the_layout(self):
        bad = [{"cx": "x", "cy": None, "pw": -5, "rot": 999}, {"cx": 1}]
        self.assertEqual(render_core.photo_layout(2, True, AREA_W, AREA_H, bad), render_core.photo_layout(2, True, AREA_W, AREA_H))


class Render(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.root = tempfile.mkdtemp()
        os.makedirs(os.path.join(cls.root, "03_maerz"))
        for i in range(1, 13):
            Image.new("RGB", (900, 600), (30 * i, 90, 200 - 20 * i)).save(os.path.join(cls.root, "03_maerz", f"{i}_a.jpg"))

    def render(self, n, framed):
        project = default_project()
        project["photo_frame"] = framed
        root = tempfile.mkdtemp()
        os.makedirs(os.path.join(root, "03_maerz"))
        for i in range(1, n + 1):
            os.link(os.path.join(self.root, "03_maerz", f"{i}_a.jpg"), os.path.join(root, "03_maerz", f"{i}_a.jpg"))
        return write_tmp(render_core.render_pdf(project, ["03"], root))

    def test_every_count_renders_with_and_without_frame(self):
        for framed in (True, False):
            for n in range(1, 13):
                with self.subTest(n=n, framed=framed):
                    self.assertIn("Pages:           1", pdfinfo(self.render(n, framed)))

    def test_more_photos_change_the_page_and_frames_change_the_look(self):
        self.assertNotEqual(raster(self.render(7, True), 1), raster(self.render(8, True), 1))
        self.assertNotEqual(raster(self.render(5, True), 1), raster(self.render(5, False), 1))

    def test_custom_layout_changes_the_page_and_only_for_its_month(self):
        def render(layouts, page="03"):
            project = default_project()
            project["layouts"] = layouts
            root = tempfile.mkdtemp()
            os.makedirs(os.path.join(root, "03_maerz"))
            for i in (1, 2):
                os.link(os.path.join(self.root, "03_maerz", f"{i}_a.jpg"), os.path.join(root, "03_maerz", f"{i}_a.jpg"))
            return write_tmp(render_core.render_pdf(project, [page], root))
        custom = {"03": [{"cx": 80, "cy": 100, "pw": 90, "rot": 3}, {"cx": 200, "cy": 90, "pw": 110, "rot": -4}]}
        self.assertNotEqual(raster(render({}), 1), raster(render(custom), 1))
        self.assertEqual(raster(render({}, "05"), 1), raster(render(custom, "05"), 1))  # May has no layout of its own

    def test_tilted_portrait_photo_leaves_no_white_corners_outside_the_frame(self):
        # the upright bitmap of a tall tilted photo is much wider than its frame; nothing of it may show outside the frame
        import math
        from PIL import ImageChops
        root = tempfile.mkdtemp()
        os.makedirs(os.path.join(root, "03_maerz"))
        Image.new("RGB", (600, 900), (20, 20, 160)).save(os.path.join(root, "03_maerz", "1_a.jpg"))
        project = default_project()
        cx, cy, pw, rot = 148, 100, 70, 12
        import subprocess
        def png(pdf):
            out = tempfile.mktemp()
            subprocess.run(["pdftoppm", "-r", "40", "-png", "-singlefile", pdf, out], check=True)
            return Image.open(out + ".png").convert("RGB")
        project["layouts"] = {"03": [{"cx": cx, "cy": cy, "pw": pw, "rot": rot, "portrait": True}]}
        im = png(write_tmp(render_core.render_pdf(project, ["03"], root)))
        project["layouts"] = {"03": [{"cx": -500, "cy": 100, "pw": 10, "rot": 0}]}  # same page (a photo hides the drawn scene) with the photo far outside
        bare = png(write_tmp(render_core.render_pdf(project, ["03"], root)))
        diff = ImageChops.difference(im, bare)
        s = im.size[0] / (297 + 2 * 3)                        # px per mm, the page includes 3 mm bleed
        fw, fh, a = pw + 8, pw * 1.5 + 15.5, math.radians(rot)
        checked = 0
        for px in range(0, im.size[0], 2):
            for py in range(0, int(150 * s), 2):
                x, y = px / s - 3 - cx, (210 + 3) - py / s - cy   # mm from the frame centre, y up
                u, v = x * math.cos(a) + y * math.sin(a), -x * math.sin(a) + y * math.cos(a)  # into the tilted frame's own axes
                if abs(u) > fw / 2 + 4.5 or abs(v) > fh / 2 + 4.5:                            # clearly outside frame and shadow
                    checked += 1
                    self.assertEqual(diff.getpixel((px, py)), (0, 0, 0), f"photo leaks outside the frame at {px},{py}")
        self.assertGreater(checked, 1000)

    def test_nine_photos_in_a_folder_only_show_eight(self):
        self.assertEqual(len(render_core.images_in(self.root, "03_maerz", 8)), 8)


if __name__ == "__main__":
    unittest.main()
