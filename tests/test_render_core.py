import os
import sys
import unittest
from datetime import date

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from tests.helpers import IMG_ROOT, default_project, pdfinfo, write_tmp  # noqa: E402
from tests.test_scenes import raster  # noqa: E402
import render_core  # noqa: E402


def page_of(project, page="03"):
    return raster(write_tmp(render_core.render_pdf(project, [page], IMG_ROOT)), 1)


class RenderCore(unittest.TestCase):
    def test_single_page_matches_cli(self):
        pdf = render_core.render_pdf(default_project(), ["cover", "03"], IMG_ROOT)
        info = pdfinfo(write_tmp(pdf), "-box")
        self.assertIn("Pages:           2", info)
        self.assertIn("858.898 x 1207.56", info)  # (297 + 6) x (420 + 6) mm in points
        self.assertRegex(info, r"TrimBox:\s+8\.50\s+8\.50\s+850\.39\s+1199\.06")  # 3 mm bleed on a 297 x 420 mm page

    def test_leap_year_february_renders_and_rules_resolve(self):
        project = default_project(2028)
        pdf = render_core.render_pdf(project, ["02"], IMG_ROOT)
        self.assertIn("Pages:           1", pdfinfo(write_tmp(pdf)))
        ev = render_core.events_for(2028, project["holidays"], project["closing_days"])
        self.assertIn(("Weiberfastnacht", "other"), ev[date(2028, 2, 24)])  # Easter 2028-04-16 minus 52 days

    def test_closing_range_across_year_boundary(self):
        project = default_project()
        ev26 = render_core.events_for(2026, project["holidays"], project["closing_days"])
        ev27 = render_core.events_for(2027, project["holidays"], project["closing_days"])
        self.assertIn(("Kitaferien", "kita"), ev26[date(2026, 12, 24)])
        self.assertIn(("Kitaferien", "kita"), ev27[date(2027, 1, 6)])

    def test_missing_photos_fall_back_to_scene(self):
        pdf = render_core.render_pdf(default_project(), ["05"], "/nonexistent")
        self.assertIn("Pages:           1", pdfinfo(write_tmp(pdf)))


class PrintSettings(unittest.TestCase):
    def render(self, **printing):
        project = default_project()
        project["print"] = printing
        return render_core.render_pdf(project, ["03"], IMG_ROOT)

    def test_bleed_changes_page_size(self):
        self.assertIn("870.236 x 1218.9", pdfinfo(write_tmp(self.render(bleed_mm=5))))  # (297 + 10) x (420 + 10) mm

    def test_binding_clearance_moves_the_photos(self):
        from tests.test_scenes import raster
        self.assertNotEqual(raster(write_tmp(self.render()), 1), raster(write_tmp(self.render(binding_mm=35)), 1))

    def test_jpeg_quality_changes_size(self):
        self.assertLess(len(self.render(jpeg_quality=30)), len(self.render(jpeg_quality=95)))

    def test_settings_do_not_leak_into_the_next_render(self):
        self.render(bleed_mm=9)
        self.assertIn("858.898 x 1207.56", pdfinfo(write_tmp(render_core.render_pdf(default_project(), ["03"], IMG_ROOT))))


class Speed(unittest.TestCase):
    """Rendering time is dominated by image encoding: ASCII85 (pure Python) must be off, previews must use small images."""

    @classmethod
    def setUpClass(cls):
        import tempfile
        from PIL import Image
        cls.root = tempfile.mkdtemp()
        os.makedirs(os.path.join(cls.root, "03_maerz"))
        for i in range(1, 5):
            Image.effect_noise((2400, 1600), 60).convert("RGB").save(os.path.join(cls.root, "03_maerz", f"{i}_a.jpg"), quality=90)

    def test_images_are_not_ascii85_encoded(self):
        pdf = render_core.render_pdf(default_project(), ["03"], self.root)
        self.assertNotIn(b"ASCII85Decode", pdf)

    def test_preview_uses_smaller_images_than_the_final_render(self):
        full = render_core.render_pdf(default_project(), ["03"], self.root)
        preview = render_core.render_pdf(default_project(), ["03"], self.root, preview=True)
        self.assertIn("Pages:           1", pdfinfo(write_tmp(preview)))
        self.assertLess(len(preview), len(full) / 2)

    def test_preview_flag_does_not_leak_into_the_next_render(self):
        a = render_core.render_pdf(default_project(), ["03"], self.root)
        render_core.render_pdf(default_project(), ["03"], self.root, preview=True)
        self.assertEqual(len(render_core.render_pdf(default_project(), ["03"], self.root)), len(a))


class Colors(unittest.TestCase):
    def raster_with(self, colors):
        from tests.test_scenes import raster
        project = default_project()
        if colors:
            project["colors"] = colors
        return raster(write_tmp(render_core.render_pdf(project, ["03"], IMG_ROOT)), 1)

    def test_weekday_colours_change_the_page(self):
        default = render_core.DEFAULT_COLORS
        changed = {**default, "weekdays": ["#00FF00"] + default["weekdays"][1:]}
        self.assertNotEqual(self.raster_with(None), self.raster_with(changed))

    def test_bubble_colours_change_the_page(self):
        default = render_core.DEFAULT_COLORS
        self.assertNotEqual(self.raster_with(None), self.raster_with({**default, "bubbles": {**default["bubbles"], "holiday": "#00FF00"}}))

    def test_colours_do_not_leak_into_the_next_render(self):
        base = self.raster_with(None)
        self.raster_with({**render_core.DEFAULT_COLORS, "weekdays": ["#00FF00"] * 7})
        self.assertEqual(self.raster_with(None), base)


class DateRule(unittest.TestCase):
    def test_feb_29_rule_falls_back_to_feb_28_in_non_leap_years(self):
        rule = [{"name": "Geburtstag", "holiday": False, "fixed": "02-29"}]
        self.assertIn(("Geburtstag", "other"), render_core.events_for(2027, rule, [])[date(2027, 2, 28)])
        self.assertIn(("Geburtstag", "other"), render_core.events_for(2028, rule, [])[date(2028, 2, 29)])

    def test_switched_off_entry_is_ignored(self):
        rule = [{"name": "Neujahr", "holiday": True, "fixed": "01-01", "off": True}]
        self.assertEqual(render_core.events_for(2027, rule, []), {})

    def test_dated_entry_only_applies_to_its_year(self):
        rule = [{"name": "Fronleichnam", "holiday": True, "date": "2027-05-27"}]
        self.assertIn(("Fronleichnam", "holiday"), render_core.events_for(2027, rule, [])[date(2027, 5, 27)])
        self.assertEqual(render_core.events_for(2028, rule, []), {})


class PhotoCropExtras(unittest.TestCase):
    """Mirroring and the frame colour, applied through the same img.json-style crop channel as rotate/zoom/offset."""

    @classmethod
    def setUpClass(cls):
        import tempfile
        from PIL import Image
        cls.root = tempfile.mkdtemp()
        os.makedirs(os.path.join(cls.root, "03_maerz"))
        Image.effect_noise((2400, 1600), 60).convert("RGB").save(os.path.join(cls.root, "03_maerz", "1_a.jpg"), quality=90)

    def render_with(self, img):
        project = {**default_project(), "img": {"images": {"03_maerz/1_a.jpg": img}}}
        return raster(write_tmp(render_core.render_pdf(project, ["03"], self.root)), 1)

    def test_flip_h_and_flip_v_change_the_page_and_are_independent(self):
        plain = self.render_with({})
        looks = {plain, self.render_with({"flip_h": True}), self.render_with({"flip_v": True}), self.render_with({"flip_h": True, "flip_v": True})}
        self.assertEqual(len(looks), 4)

    def test_frame_colour_changes_the_page_and_defaults_to_white(self):
        colored = raster(write_tmp(render_core.render_pdf({**default_project(), "photo_frame_color": "#2255AA"}, ["03"], self.root)), 1)
        self.assertNotEqual(colored, self.render_with({}))

    def test_frame_colour_does_not_leak_into_the_next_render(self):
        render_core.render_pdf({**default_project(), "photo_frame_color": "#2255AA"}, ["03"], self.root)
        render_core.render_pdf(default_project(), ["03"], self.root)
        self.assertEqual(render_core.PHOTO_FRAME_COLOR, render_core.white)


class CoverMultiPhoto(unittest.TestCase):
    """The cover now arranges 1..12 photos the same way a month page does, instead of one full-bleed image."""

    @classmethod
    def setUpClass(cls):
        import tempfile
        from PIL import Image
        cls.root = tempfile.mkdtemp()
        os.makedirs(os.path.join(cls.root, "cover"))
        for name, seed in [("1_a.jpg", 10), ("2_b.jpg", 20)]:
            Image.effect_noise((2400, 1600), seed).convert("RGB").save(os.path.join(cls.root, "cover", name), quality=90)

    def render_with(self, files):
        import shutil
        d = os.path.join(self.root, "only")
        if os.path.isdir(d):
            shutil.rmtree(d)
        os.makedirs(os.path.join(d, "cover"))
        for name in files:
            shutil.copy(os.path.join(self.root, "cover", name), os.path.join(d, "cover", name))
        return raster(write_tmp(render_core.render_pdf(default_project(), ["cover"], d)), 1)

    def test_one_and_two_cover_photos_render_differently(self):
        self.assertNotEqual(self.render_with(["1_a.jpg"]), self.render_with(["1_a.jpg", "2_b.jpg"]))

    def test_no_cover_photo_falls_back_to_the_four_seasons(self):
        # a folder without a "cover" subdirectory: images_in() returns [] and the season fallback draws instead of raising
        empty = os.path.join(self.root, "empty")
        os.makedirs(empty, exist_ok=True)
        pdf = write_tmp(render_core.render_pdf(default_project(), ["cover"], empty))
        self.assertTrue(os.path.getsize(pdf) > 0)


class Fonts(unittest.TestCase):
    def test_font_sizes_change_the_page_and_do_not_leak(self):
        for page in ("cover", "03"):
            base = page_of(default_project(), page)
            for sizes in ({"title": 130}, {"title": 70}) + (({"text": 130}, {"text": 70}) if page == "03" else ()):
                self.assertNotEqual(base, page_of({**default_project(), "font_sizes": sizes}, page), (page, sizes))
            self.assertEqual(base, page_of({**default_project(), "font_sizes": {"title": 100, "text": 100}}, page))

    def test_every_font_renders_and_looks_different(self):
        looks = {page_of({**default_project(), "fonts": {"title": k, "text": k}}) for k in render_core.FONTS}
        self.assertEqual(len(looks), len(render_core.FONTS))


if __name__ == "__main__":
    unittest.main()
