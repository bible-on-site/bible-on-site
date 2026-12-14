"""Native home and reader checks for an installed Android build."""

import argparse
from collections import Counter
import io
import json
import os
from pathlib import Path
import re
import subprocess  # nosec B404: validated Android SDK executable, argv only.
import sys
from threading import Event
import time
import unittest

from defusedxml import ElementTree
from PIL import Image, ImageChops


# Shared palette sampled on device (AppButtonStyles.cs, HomePage.xaml).
WHITE = (255, 255, 255)
PRIMARY_BLUE = (21, 82, 172)  # #1552AC - filled primary action
TILE_BLUE = (40, 102, 231)  # #2866E7 - alternating home tile
SECONDARY_DARK = (36, 60, 93)  # #243C5D - secondary surface in dark mode
COOLDOWN_MS = 1800  # ReaderChromeIdleState.CooldownMilliseconds


def find(items, selector):
    return next((n for n in items if (
        n.get("resource-id", "").endswith("/" + selector)
        or n.get("text") == selector
    ) and len(bounds(n)) == 4 and bounds(n)[2] > bounds(n)[0]
        and bounds(n)[3] > bounds(n)[1]), None)


def bounds(node):
    return list(map(int, re.findall(r"-?\d+", node.get("bounds", ""))))


def source(items):
    value = find(items, "PerekSource")
    return value.get("text", "") if value is not None else ""


def dominant(image, rect, inset=6):
    """Most common pixel inside a node's bounds, away from rounded edges."""
    x1, y1, x2, y2 = rect
    region = image.crop((x1 + inset, y1 + inset, x2 - inset, y2 - inset))
    return Counter(region.get_flattened_data()).most_common(1)[0][0]


def is_color(rgb, target, tolerance=24):
    return all(abs(channel - expected) <= tolerance
               for channel, expected in zip(rgb, target))


def count_pixels(image, rect, predicate):
    x1, y1, x2, y2 = rect
    return sum(1 for pixel in image.crop((x1, y1, x2, y2)).get_flattened_data()
               if predicate(pixel))


def title_ink(image, rect):
    """Isolate the painted blue text without the separate button outline."""
    crop = image.crop(rect)
    mask = Image.frombytes("L", crop.size, bytes(
        255 if is_color(pixel, PRIMARY_BLUE) else 0 for pixel in crop.get_flattened_data()))
    ink = mask.getbbox()
    if ink is None:
        raise AssertionError("No visible chapter title text inside its native bounds")
    return mask.crop(ink), ink


def title_ink_difference(reference, actual):
    """Compare one line, or each complete RTL fragment of a wrapped title."""
    ink_rows = [y for y in range(actual.height) if actual.crop((0, y, actual.width, y + 1)).getbbox()]
    starts = [row for i, row in enumerate(ink_rows) if i == 0 or row > ink_rows[i - 1] + 1]

    def difference(expected, observed):
        normalized = observed.resize(expected.size, Image.Resampling.NEAREST)
        mismatched = sum(ImageChops.difference(expected, normalized).histogram()[1:])
        return mismatched / (expected.width * expected.height)

    if len(starts) == 1:
        return difference(reference, actual), 1
    if len(starts) != 2:
        raise AssertionError(f"Expected one or two painted title lines, got {len(starts)}")

    top = actual.crop((0, 0, actual.width, starts[1]))
    bottom = actual.crop((0, starts[1], actual.width, actual.height))
    top, bottom = top.crop(top.getbbox()), bottom.crop(bottom.getbbox())
    # The first logical line appears on the right of the unwrapped Hebrew
    # reference. Try glyph gaps as wrap points and require both segments.
    errors = []
    for x in range(1, reference.width - 1):
        if reference.crop((x, 0, x + 1, reference.height)).getbbox():
            continue
        left = reference.crop((0, 0, x, reference.height))
        right = reference.crop((x, 0, reference.width, reference.height))
        errors.append(max(difference(right.crop(right.getbbox()), top),
                          difference(left.crop(left.getbbox()), bottom)))
    return min(errors, default=1), 2


class NativeDevice:
    def __init__(self, args):
        """Validate the target emulator and prepare its evidence directory."""
        executable = Path(args.adb).resolve(strict=True)
        if executable.name.lower() not in ("adb", "adb.exe"):
            raise ValueError("Expected an Android SDK adb executable")
        if not re.fullmatch(r"[A-Za-z0-9_.:-]+", args.serial):
            raise ValueError("Expected an emulator serial")
        self.base = [str(executable), "-s", args.serial]
        self.artifacts = args.artifacts
        self.artifacts.mkdir(parents=True, exist_ok=True)
        self.poll_interval = Event()
        self.evidence = {}
        self.skipped = []
        self.system_anrs = set()
        self.app_start_anrs = 0
        dimensions = re.findall(r"(\d+)x(\d+)", self.adb("shell", "wm", "size").decode())
        self.width, self.height = map(int, dimensions[-1])

    def adb(self, *parts):
        return subprocess.check_output(self.base + list(map(str, parts)), timeout=40)  # nosec B603: validated SDK argv, no shell.  # nosemgrep

    def nodes(self):
        """Dump the live hierarchy; a transient bridge failure yields []."""
        try:
            response = self.adb("shell", "uiautomator", "dump", "/sdcard/home-ux.xml")
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
            # The UiAutomation bridge returns a null root / is killed while the
            # keyguard or an ANR owns the screen. Retry on the next poll.
            return []
        if b"dumped to:" not in response:
            return []
        try:
            raw = self.adb("shell", "cat", "/sdcard/home-ux.xml")
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
            return []
        (self.artifacts / "last.xml").write_bytes(raw)
        return list(ElementTree.fromstring(raw).iter("node"))

    def _anr_offender(self, items):
        """Return the offending app label/package for a visible ANR dialog."""
        if find(items, "aerr_close") is None:
            return None
        title = find(items, "alertTitle")
        text = (title.get("text") if title is not None else "") or ""
        if text:
            return text
        # Some builds leave the title empty; the window dump names the owner.
        # dumpsys is best-effort: the dialog itself is already proof of an ANR.
        try:
            windows = self.adb("shell", "dumpsys", "window").decode("utf-8", "replace")
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
            windows = ""
        match = re.search(r"Not Responding: ([\w.]+)", windows)
        if match:
            return match.group(1)
        return "Android application"

    def _is_app_anr(self, title):
        # Our label is "929 - תנ\"ך על הפרק" / package com.tanah.daily929.
        lowered = title.lower()
        return any(marker in lowered for marker in ("929", "daily929", "tanah"))

    def _raise_on_app_anr(self, items, description):
        """Abort on our app's ANR; dismiss stale system/keyboard ANRs instead.

        Emulator cold boots frequently surface System UI or IME "isn't
        responding" dialogs. Those are environment noise, not a regression in
        this app, so they are recorded, dismissed, and the poll continues.
        """
        offender = self._anr_offender(items)
        if offender is None:
            return
        if self._is_app_anr(offender):
            self.capture("application-not-responding")
            raise AssertionError(f"App ANR while {description}: {offender}")
        self.system_anrs.add(offender)
        self._dismiss_anr(items)

    def _dismiss_anr(self, items):
        dismiss = find(items, "aerr_wait")
        if dismiss is None:
            dismiss = find(items, "aerr_close")
        if dismiss is not None:
            self.tap_node(dismiss)

    def unlock(self):
        """Wake the device and dismiss the keyguard so the app can foreground."""
        self.adb("shell", "input", "keyevent", "KEYCODE_WAKEUP")
        self.adb("shell", "wm", "dismiss-keyguard")

    def settle_launch(self):
        """Wait out a slow cold start; a startup ANR is waited, not fatal.

        A first launch on a freshly booted or loaded emulator can trip a
        "failed to complete startup" ANR while ART/MAUI warm up. The process
        does finish starting, so that dialog is dismissed with "Wait" and the
        home screen is given the full budget. An app ANR during interactive
        scenarios still aborts via wait()/hold().
        """
        self.unlock()
        deadline = time.monotonic() + 120
        while time.monotonic() < deadline:
            items = self.nodes()
            if find(items, "HomeGlobalSearch") is not None:
                return
            if not items:
                # Screen off or a held keyguard blocked the accessibility dump.
                self.unlock()
                self.poll_interval.wait(0.3)
                continue
            offender = self._anr_offender(items)
            if offender is not None:
                if self._is_app_anr(offender):
                    self.app_start_anrs += 1
                else:
                    self.system_anrs.add(offender)
                self._dismiss_anr(items)
                continue
            self.poll_interval.wait(0.3)

    def wait(self, predicate, description):
        deadline = time.monotonic() + 90
        while time.monotonic() < deadline:
            items = self.nodes()
            self._raise_on_app_anr(items, f"waiting for {description}")
            if predicate(items):
                return items
            self.poll_interval.wait(0.3)
        raise AssertionError(description)

    def hold(self, predicate, description, milliseconds):
        """Keep polling while a state must remain true (e.g. no idle timer arms)."""
        deadline = time.monotonic() + milliseconds / 1000
        items = []
        while time.monotonic() < deadline:
            items = self.nodes()
            self._raise_on_app_anr(items, f"holding {description}")
            if not predicate(items):
                self.capture("hold-violation")
                raise AssertionError(f"State did not hold: {description}")
            self.poll_interval.wait(0.3)
        return items

    def screen_image(self):
        return Image.open(io.BytesIO(self.adb("exec-out", "screencap", "-p"))).convert("RGB")

    def tap_point(self, x, y):
        self.adb("shell", "input", "tap", x, y)

    def record(self, key, value):
        self.evidence[key] = value

    def skip(self, check_name, reason):
        self.skipped.append({"check": check_name, "reason": reason})
        print(f"SKIP {check_name}: {reason}", flush=True)

    def tap(self, selector):
        items = self.wait(lambda ns: find(ns, selector) is not None, selector)
        self.tap_node(find(items, selector))

    def tap_node(self, node):
        """Tap an observed stable control without waiting through its idle timeout."""
        x1, y1, x2, y2 = bounds(node)
        self.adb("shell", "input", "tap", (x1 + x2) // 2, (y1 + y2) // 2)

    def verses(self, items):
        return [n for n in items if (
            n.get("resource-id", "").endswith("/PasukText")
            and bounds(n)[2] - bounds(n)[0] > self.width / 2
        )]

    def log_count(self, needle):
        """Occurrences of an app DebugLog line in the current logcat buffer."""
        out = self.adb("shell", "logcat", "-d", "-s", "DOTNET:I")
        return out.decode("utf-8", "replace").count(needle)

    def wait_log(self, needle, count, description):
        """Block until the app logs `needle` more than `count` times."""
        deadline = time.monotonic() + 90
        while time.monotonic() < deadline:
            if self.log_count(needle) > count:
                return
            self.poll_interval.wait(0.5)
        raise AssertionError(description)

    def capture(self, name):
        self.adb("shell", "screencap", "-p", "/sdcard/home-ux.png")
        self.adb("pull", "/sdcard/home-ux.png", self.artifacts / f"{name}.png")
        (self.artifacts / f"{name}.xml").write_bytes(
            self.adb("shell", "cat", "/sdcard/home-ux.xml")
        )

    def swipe(self, x1, y1, x2, y2):
        self.adb("shell", "input", "swipe", round(x1 * self.width),
                 round(y1 * self.height), round(x2 * self.width),
                 round(y2 * self.height), 600)

    def swipe_then_tap_node(self, x1, y1, x2, y2, node):
        """Inject a drag and follow-up tap without host scheduling between them."""
        x1, y1, x2, y2 = (round(x1 * self.width), round(y1 * self.height),
                          round(x2 * self.width), round(y2 * self.height))
        left, top, right, bottom = bounds(node)
        tap_x, tap_y = (left + right) // 2, (top + bottom) // 2
        self.adb("shell", f"input swipe {x1} {y1} {x2} {y2} 600; input tap {tap_x} {tap_y}")

    def to_home(self):
        """Return to the home page wherever a cold start resumed.

        The app restores the last-open perek into the reader on relaunch, so
        the suite can start on the reader (or with a flyout/overlay) instead
        of the home page. Prefer the reader's own home action; otherwise back.
        """
        for _ in range(12):
            items = self.nodes()
            if find(items, "HomeGlobalSearch") is not None:
                return
            self._raise_on_app_anr(items, "navigating to home")
            home_button = find(items, "TopBarHomeButton")
            if home_button is not None:
                self.tap_node(home_button)
            else:
                self.back()
            self.poll_interval.wait(0.3)
        raise AssertionError("Could not navigate back to the home page")

    def home(self):
        self.to_home()
        self.wait(lambda ns: find(ns, "HomeGlobalSearch") is not None, "Home search header")
        self.scroll_to("HomeDailyPerek", upward=True)
        return self.wait(lambda ns: find(ns, "HomeDailySource") is not None
                         and find(ns, "HomeDailySource").get("text")
                         not in ("", "טוען את הפרק..."), "Expected home")

    def scroll_to(self, selector, upward=False):
        """Find a fully usable home tile in the scrollable layout."""
        for _ in range(6):
            items = self.nodes()
            node = find(items, selector)
            if node is not None:
                _, top, _, bottom = bounds(node)
                if top >= self.height * 0.24 and bottom <= self.height * 0.97:
                    return node
            start, end = (0.35, 0.85) if upward else (0.8, 0.4)
            self.swipe(0.5, start, 0.5, end)
        raise AssertionError(f"Home tile is not reachable: {selector}")

    def scroll_into_view(self, *selectors):
        """Scroll the current page until a control is inside the window."""
        for _ in range(8):
            items = self.nodes()
            for selector in selectors:
                node = find(items, selector)
                if node is not None:
                    _, top, _, bottom = bounds(node)
                    if top >= 0 and bottom <= self.height:
                        return items, node
            self.swipe(0.5, 0.8, 0.5, 0.4)
        raise AssertionError(f"Control is not reachable: {selectors}")

    def back(self):
        self.adb("shell", "input", "keyevent", 4)

    def launch(self):
        """Force-stop and cold-start the app, then wait out its launch."""
        package = "com.tanah.daily929"
        self.unlock()
        self.adb("shell", "am", "force-stop", package)
        self.adb("shell", "monkey", "-p", package,
                 "-c", "android.intent.category.LAUNCHER", 1)
        self.settle_launch()


def check_home_and_daily(device, check):
    items = device.home()
    daily_source = find(items, "HomeDailySource").get("text")
    check.assertTrue(daily_source)
    check.assertIsNotNone(find(items, "HomeGlobalSearch"), "Global search missing at top")
    check.assertIn("פסוקים", find(items, "HomeVerseCount").get("text", ""))
    device.capture("home")
    verse = "גַּל עֵינַי וְאַבִּיטָה נִפְלָאוֹת מִתּוֹרָתֶךָ"
    citation = "תהלים קיט יח"
    device.scroll_to("HomeIndex")
    device.wait(lambda ns: find(ns, verse) is not None and find(ns, citation) is not None,
                "Home verse and citation")
    device.capture("home-verse")
    device.home()
    device.tap("HomeDailyPerek")
    items = device.wait(lambda ns: source(ns) == daily_source and device.verses(ns),
                        "Daily reader")
    # First entry leaves both bars visible; loading must not arm the idle timer.
    top = find(items, "TopBarHomeButton")
    dock = find(items, "TextButton")
    check.assertIsNotNone(top, "Top bar must be visible on first entry")
    check.assertIsNotNone(dock, "Dock must be visible on first entry")
    top_bounds, dock_bounds = bounds(top), bounds(dock)
    viewport = bounds(find(items, "PasukimCollection"))
    held = device.hold(lambda ns: find(ns, "TopBarHomeButton") is not None
                       and find(ns, "TextButton") is not None,
                       "entry idle visibility", COOLDOWN_MS + 900)
    check.assertEqual(bounds(find(held, "TopBarHomeButton")), top_bounds,
                      "Top bar moved without any drag")
    check.assertEqual(bounds(find(held, "PasukimCollection")), viewport,
                      "Reading viewport resized while idle after loading")
    device.record("idle_entry", {"held_ms": COOLDOWN_MS + 900,
                                 "top_bounds": top_bounds, "dock_bounds": dock_bounds,
                                 "viewport": viewport})
    device.capture("daily-reader")
    with Image.open(device.artifacts / "daily-reader.png") as screenshot:
        image = screenshot.convert("RGB")
    status_fill = image.getpixel((4, 4))
    toolbar_fill = image.getpixel((4, (top_bounds[1] + top_bounds[3]) // 2))
    check.assertTrue(is_color(status_fill, toolbar_fill, tolerance=3),
                     f"Status area {status_fill} does not match the toolbar {toolbar_fill}")
    device.record("reader_status_area_rgb", status_fill)
    device.back()
    device.home()


def check_reader_tools_glyph(image, rect, check):
    """Check the rendered blue outlines and white centers inside the button."""
    left, top, right, bottom = rect
    inset = (right - left) // 5
    icon = image.crop((left + inset, top + inset, right - inset, bottom - inset))
    blue_by_row = [
        [x for x in range(icon.width) if is_color(icon.getpixel((x, y)), PRIMARY_BLUE, tolerance=35)]
        for y in range(icon.height)
    ]
    ring_rows = []
    for y, stroke in enumerate(blue_by_row):
        if not stroke:
            continue
        if not ring_rows or y > ring_rows[-1][-1] + 1:
            ring_rows.append([])
        ring_rows[-1].append(y)
    check.assertEqual(len(ring_rows), 3, "Reader Tools must show three separate blue rings")
    for rows in ring_rows:
        y = rows[len(rows) // 2]
        stroke = blue_by_row[y]
        check.assertGreaterEqual(len(stroke), 2, "The ring must have a blue outline on both sides")
        center = icon.getpixel(((stroke[0] + stroke[-1]) // 2, y))
        check.assertTrue(is_color(center, WHITE), f"Reader Tools ring center is {center}, expected white")


def check_index(device, check):
    device.tap("HomeIndex")
    device.wait(lambda ns: find(ns, "PerekPickerConfirm") is not None, "Index")
    device.capture("index")
    device.back()
    device.wait(lambda ns: find(ns, "PerekPickerConfirm") is None, "Dismiss index")
    device.home()
    device.tap("HomeIndex")
    for label in ("תורה", "בראשית", "א", "PerekPickerConfirm"):
        device.tap(label)
    items = device.wait(lambda ns: source(ns) == "בראשית א" and device.verses(ns),
                        "Index reader")
    menu = find(items, "ReaderMenuButton")
    home = find(items, "TopBarHomeButton")
    check.assertIsNotNone(menu, "Reader menu clipped")
    check.assertIsNotNone(home, "Home action clipped")
    menu_bounds, home_bounds = bounds(menu), bounds(home)
    check.assertIsNone(find(items, "ReaderBookmarkButton"), "Bookmark still uses a toolbar slot")
    toolbar_image = device.screen_image()
    check_reader_tools_glyph(toolbar_image, menu_bounds, check)
    check.assertTrue(is_color(dominant(toolbar_image, menu_bounds), WHITE),
                     "Reader Tools lost its white button fill")
    check.assertGreaterEqual(menu_bounds[2] - menu_bounds[0],
                             0.9 * (home_bounds[2] - home_bounds[0]),
                             "Reader Tools tap target is clipped")

    device.tap_node(menu)
    items = device.wait(lambda ns: find(ns, "ReaderToolsBookmark") is not None, "Bookmark in Reader Tools")
    bookmark = find(items, "ReaderToolsBookmark")
    original = bookmark.get("content-desc") or bookmark.get("text")
    save, remove = "שמירת סימנייה: בראשית א", "הסרת סימנייה: בראשית א"
    check.assertIn(original, (save, remove), "Bookmark action must name its state and chapter")
    updated = remove if original == save else save

    def bookmark_has_label(nodes, label):
        # The state lives in content-desc; the visible label is the generic "סימנייה".
        node = find(nodes, "ReaderToolsBookmark")
        return node is not None and (node.get("content-desc") or node.get("text")) == label

    device.capture("reader-tools-bookmark")
    device.tap_node(bookmark)
    device.wait(lambda ns: find(ns, "ReaderToolsBookmark") is None, "Reader Tools closed after bookmarking")
    device.tap("ReaderMenuButton")
    items = device.wait(lambda ns: bookmark_has_label(ns, updated), "Bookmark action changed state")
    device.tap_node(find(items, "ReaderToolsBookmark"))
    device.wait(lambda ns: find(ns, "ReaderToolsBookmark") is None, "Reader Tools closed after restoring bookmark")
    device.tap("ReaderMenuButton")
    device.wait(lambda ns: bookmark_has_label(ns, original), "Original bookmark state restored")
    device.back()


def tap_picker_item(device, text, list_id):
    for _ in range(10):
        items = device.wait(lambda ns: find(ns, list_id) is not None, list_id)
        row, column = find(items, text), find(items, list_id)
        left, top, right, bottom = bounds(column)
        if row is not None and bounds(row)[3] - bounds(row)[1] >= 12:
            device.tap_node(row)
            return
        x = (left + right) / (2 * device.width)
        y = (bottom - top) / device.height
        device.swipe(x, top / device.height + 0.8 * y, x, top / device.height + 0.2 * y)
    raise AssertionError(f"{text} is not reachable in {list_id}")


def check_narrow_reader_title(device, check):
    chapter = "דברי הימים ב כב"
    previous_size = device.adb("shell", "wm", "size").decode()
    override = re.search(r"Override size: (\d+x\d+)", previous_size)
    original_width, height = device.width, device.height
    density = int(re.findall(r"density: (\d+)", device.adb("shell", "wm", "density").decode())[-1])
    wide = max(original_width, round(500 * density / 160))
    narrow = round(320 * density / 160)

    def resize(width):
        device.adb("shell", "wm", "size", f"{width}x{height}")
        device.width = width

    def reader_frames(width, name):
        items = device.wait(lambda ns: source(ns) == chapter and device.verses(ns)
                            and (window := find(ns, "navigation_layout")) is not None
                            and bounds(window)[2] == width,
                            f"{chapter} reader at {width}px")
        ids = ["ReaderMenuButton", "PerekSource", "TopBarHomeButton"]
        for selector in ids:
            check.assertIsNotNone(find(items, selector), f"Missing narrow reader control {selector}")
        if find(items, "TopBarBackButton") is not None:
            ids.append("TopBarBackButton")
        frames = {selector: bounds(find(items, selector)) for selector in ids}
        for left, right in zip(ids, ids[1:]):
            check.assertLessEqual(frames[left][2], frames[right][0], f"{left} overlaps {right}")
        device.capture(name)
        with Image.open(device.artifacts / f"{name}.png") as image:
            check.assertEqual(image.width, width)
            ink, painted = title_ink(image, frames["PerekSource"])
        rect = frames["PerekSource"]
        check.assertGreater(painted[0], 0, "Chapter title touches its left edge")
        check.assertLess(painted[2], rect[2] - rect[0], "Chapter title touches its right edge")
        check.assertGreater(painted[1], 0, "Chapter title touches its top edge")
        bottom_clearance = rect[3] - rect[1] - painted[3]
        check.assertGreaterEqual(bottom_clearance, (density + 159) // 160,
                                 "Chapter title needs at least 1dp of bottom clearance")
        return frames, ink, bottom_clearance

    try:
        resize(wide)
        device.home()
        device.tap("HomeIndex")
        device.tap("כתובים")
        tap_picker_item(device, "דברי הימים", "PerekPickerSeferList")
        tap_picker_item(device, "ב כב", "PerekPickerPerekList")
        device.tap("PerekPickerConfirm")
        _, reference, _ = reader_frames(wide, "reader-title-wide")
        resize(narrow)
        frames, actual, clearance = reader_frames(narrow, "reader-title-narrow")
        # The full accessible label can remain even when Android cuts or
        # ellipsizes its painted text. Compare actual glyphs with the same
        # device's wide reference, allowing a proportionally smaller title.
        difference, lines = title_ink_difference(reference, actual)
        check.assertLess(difference, 0.13, f"The narrow reader title lost visible glyphs (difference {difference:.1%})")
        device.tap("PerekSource")
        device.wait(lambda ns: find(ns, "PerekSearchInput") is not None,
                    "Narrow chapter title opens search")
        device.tap("SearchNavigationButton")
        device.wait(lambda ns: source(ns) == chapter and find(ns, "PerekSearchInput") is None,
                    "Return to the same chapter from search")
        device.record("narrow_reader_title", {"width_dp": 320, "width_px": narrow,
                                              "source": chapter, "frames": frames,
                                              "wide_ink_size": reference.size,
                                              "narrow_ink_size": actual.size,
                                              "painted_lines": lines,
                                              "bottom_clearance_dp": clearance * 160 / density,
                                              "ink_difference": difference})
    finally:
        device.adb("shell", "wm", "size", override.group(1) if override else "reset")
        device.width = original_width


def open_chapter(device, group, book, chapter):
    device.home()
    device.tap("HomeIndex")
    device.tap(group)
    tap_picker_item(device, book, "PerekPickerSeferList")
    tap_picker_item(device, chapter, "PerekPickerPerekList")
    device.tap("PerekPickerConfirm")
    return device.wait(lambda ns: source(ns) == f"{book} {chapter}" and device.verses(ns),
                       f"{book} {chapter} reader")


def check_verse_selection_toolbar(device, check):
    open_chapter(device, "תורה", "בראשית", "א")
    original_width, original_height = device.width, device.height
    previous_size = device.adb("shell", "wm", "size").decode()
    override = re.search(r"Override size: (\d+x\d+)", previous_size)
    density = int(re.findall(r"density: (\d+)", device.adb("shell", "wm", "density").decode())[-1])
    scale = density / 160
    frames_by_width = {}

    try:
        for name, width in (("regular", original_width), ("320dp", round(320 * scale))):
            if width != device.width:
                height = 2 * round(original_height * width / original_width / 2)
                device.adb("shell", "wm", "size", f"{width}x{height}")
                device.width, device.height = width, height
            items = device.wait(lambda ns: source(ns) == "בראשית א" and device.verses(ns)
                                and (window := find(ns, "navigation_layout")) is not None
                                and bounds(window)[2] == width,
                                f"Genesis 1 reader at {width}px")
            verse = next(node for node in device.verses(items) if bounds(node)[3] < device.height * .75)
            left, top, right, bottom = bounds(verse)
            x, y = (left + right) // 2, (top + bottom) // 2
            device.adb("shell", "input", "swipe", x, y, x, y, 900)
            items = device.wait(lambda ns: find(ns, "SelectionCountLabel") is not None,
                                "Verse selection by long press")
            check.assertEqual(find(items, "SelectionCountLabel").get("text"), "1")

            # In RTL, Copy is physical leftmost and Back sits on the right.
            actions = ["SelectionCopyButton", "SelectionShareButton"]
            if find(items, "SelectionRecitationButton") is not None:
                actions.append("SelectionRecitationButton")
            rtl_order = [*actions, "SelectionCountLabel", "SelectionBackButton"]
            frames = {}
            for selector in rtl_order:
                node = find(items, selector)
                check.assertIsNotNone(node, f"Missing selection control {selector}")
                left, top, right, bottom = bounds(node)
                check.assertTrue(0 <= left < right <= width, f"{selector} is clipped")
                if selector != "SelectionCountLabel":
                    check.assertGreaterEqual(min(right - left, bottom - top), int(44 * scale),
                                             f"{selector} lost its 44dp touch target")
                frames[selector] = (left, top, right, bottom)
            device.capture(f"selection-toolbar-{name}")
            for left, right in zip(rtl_order, rtl_order[1:]):
                gap = frames[right][0] - frames[left][2]
                check.assertGreaterEqual(gap, round(5 * scale), f"{left} crowds {right}")
            frames_by_width[name] = {"width_dp": width / scale, "frames": frames}

            device.tap_node(find(items, "SelectionBackButton"))
            device.wait(lambda ns: find(ns, "SelectionCountLabel") is None and source(ns) == "בראשית א",
                        "Selection Back returns to the same chapter")
    finally:
        if device.width != original_width:
            device.adb("shell", "wm", "size", override.group(1) if override else "reset")
            device.width, device.height = original_width, original_height
    device.record("verse_selection_toolbar", frames_by_width)


def check_scroll_and_swipe(device, check):
    # This gesture needs room to scroll beyond both overlay boundaries.
    loaded_marker = device.log_count("[PerekLoad] stage=loaded")
    preload_marker = device.log_count("[Carousel] PreloadAdjacent")
    open_chapter(device, "תורה", "בראשית", "א")
    if device.log_count("[PerekLoad] stage=loaded") > loaded_marker:
        # Every fresh load schedules a heavy carousel preload a few seconds in;
        # the app logs when it finishes. Waiting for that real signal keeps the
        # measured drag out of the preload window on any host speed.
        device.wait_log("[Carousel] PreloadAdjacent", preload_marker,
                        "carousel preload did not finish")
    # Async inserts (dedication line, reading-time badge) rebind the collection
    # and reset its scroll position. Measuring a drag against a moving layout
    # is racy, so require a stable verse layout first.
    signature = {}

    def settled(ns):
        sig = tuple((v.get("text", "")[:24], bounds(v)) for v in device.verses(ns))
        if not sig:
            return None
        if sig == signature.get("sig"):
            signature["stable"] = signature.get("stable", 0) + 1
        else:
            signature["sig"], signature["stable"] = sig, 0
        return sig if signature["stable"] >= 3 else None

    initial = device.wait(settled, "Reading content did not settle")
    viewport = bounds(find(initial, "PasukimCollection"))
    menu = find(initial, "ReaderMenuButton")
    articles = find(initial, "ArticlesButton")
    home = find(initial, "TopBarHomeButton")
    check.assertIsNotNone(menu, "Reader menu action missing on re-entry")
    check.assertIsNotNone(home, "Reader home action missing on re-entry")
    device.swipe(0.5, 0.76, 0.5, 0.34)
    items = device.wait(
        lambda ns: find(ns, "TopBarHomeButton") is None and find(ns, "TextButton") is None and device.verses(ns),
        "Both controls did not hide after the drag cooldown")
    check.assertEqual(bounds(find(items, "PasukimCollection")), viewport,
                      "Hiding the toolbar resized the reading viewport")
    check.assertNotEqual(device.verses(items)[0].get("text", "").split(" ", 1)[0],
                         "א", "Downward scroll did not advance the text")
    device.capture("reader-toolbar-hidden")
    # The menu holds the revealed controls while UiAutomator waits for idle.
    # Coordinates came from this same fixed overlay before the drag. Opening it
    # proves the shadowless top bar stays clickable above scrolled scripture.
    device.swipe_then_tap_node(0.5, 0.50, 0.5, 0.55, menu)
    items = device.wait(
        lambda ns: find(ns, "ReaderPreferences") is not None and find(ns, "TextButton") is not None and device.verses(ns),
        "The next drag did not restore both controls")
    check.assertEqual(bounds(find(items, "PasukimCollection")), viewport,
                      "Revealing the toolbar resized the reading viewport")
    check.assertNotEqual(device.verses(items)[0].get("text", "").split(" ", 1)[0],
                         "א", "Header reveal jumped to chapter start")
    # The revealed top band stays white over the scrolled text.
    image = device.screen_image()
    home_button = bounds(find(items, "TopBarHomeButton"))
    menu_button = bounds(find(items, "ReaderMenuButton"))
    strip = [min(home_button[2], menu_button[2]),
             max(home_button[1], menu_button[1]),
             max(home_button[0], menu_button[0]),
             min(home_button[3], menu_button[3])]
    check.assertGreater(strip[2] - strip[0], 8,
                        "No measurable band between the top bar actions")
    band = dominant(image, strip)
    check.assertTrue(is_color(band, WHITE),
                     f"Top band is not white over scripture: {band}")
    device.capture("reader-toolbar-restored")
    device.back()
    # The cooldown is repeatable: the controls hide again, and an upward drag
    # reveals them without moving the viewport.
    items = device.wait(
        lambda ns: find(ns, "TopBarHomeButton") is None and find(ns, "TextButton") is None and device.verses(ns),
        "Controls did not hide again after a second idle cooldown")
    check.assertEqual(bounds(find(items, "PasukimCollection")), viewport,
                      "The second hide resized the reading viewport")
    # Pin the newly revealed chrome before taking the accessibility snapshot.
    device.swipe_then_tap_node(0.5, 0.50, 0.5, 0.44, menu)
    items = device.wait(
        lambda ns: find(ns, "ReaderPreferences") is not None and find(ns, "TopBarHomeButton") is not None
        and find(ns, "TextButton") is not None,
        "An upward drag did not reveal both controls")
    check.assertEqual(bounds(find(items, "TopBarHomeButton")), bounds(home),
                      "Revealed top bar moved from its fixed position")
    device.record("idle_cycle", {
        "hidden_viewport": viewport, "white_band_rgb": list(band),
        "repeat_hide_and_reveal": True, "top_bar_clickable_over_scroll": True})
    device.back()
    # A forward swipe changes the chapter and a reverse swipe returns to it.
    entered_source = source(initial)
    device.swipe_then_tap_node(0.2, 0.55, 0.8, 0.55, menu)
    device.wait(lambda ns: source(ns) not in (None, entered_source) and device.verses(ns),
                "Chapter swipe")
    device.back()
    device.swipe(0.8, 0.55, 0.2, 0.55)
    items = device.wait(lambda ns: source(ns) == entered_source and device.verses(ns),
                        "Reverse chapter swipe")
    check.assertEqual(source(items), entered_source)
    # The accessibility dump can outlast the idle cooldown after the swipe.
    device.swipe_then_tap_node(0.5, 0.50, 0.5, 0.44, articles)
    device.wait(lambda ns: find(ns, "TopBarHomeButton") is not None and not device.verses(ns),
                "Articles restore reader navigation")
    device.capture("articles-with-navigation")
    device.tap("ReadingTabButton")
    device.tap_node(home)
    device.home()


def check_scroll_boundaries(device, check):
    def markers(items):
        return {verse.get("text", "").partition(" ")[0] for verse in device.verses(items)}

    def bars(items, top, dock):
        return ((find(items, "TopBarHomeButton") is not None) == top
                and (find(items, "TextButton") is not None) == dock)

    items = open_chapter(device, "תורה", "בראשית", "א")
    viewport = bounds(find(items, "PasukimCollection"))
    device.swipe(0.5, 0.4, 0.5, 0.7)
    items = device.wait(lambda ns: bars(ns, True, False) and "א" in markers(ns),
                        "Only the toolbar stays visible at the start of Genesis 1")
    check.assertEqual(bounds(find(items, "PasukimCollection")), viewport)
    device.capture("reader-scroll-start")

    device.swipe(0.5, 0.76, 0.5, 0.34)
    items = device.wait(lambda ns: bars(ns, False, False) and markers(ns).isdisjoint({"א", "לא"})
                        and device.verses(ns),
                        "Both bars hide away from the Genesis 1 boundaries")
    check.assertEqual(bounds(find(items, "PasukimCollection")), viewport)
    device.capture("reader-scroll-middle")

    for _ in range(12):
        device.swipe(0.5, 0.8, 0.5, 0.25)
        if "לא" in markers(device.nodes()):
            break
    else:
        raise AssertionError("Genesis 1:31 did not enter the viewport")
    device.swipe(0.5, 0.8, 0.5, 0.25)
    items = device.wait(lambda ns: bars(ns, False, True) and "לא" in markers(ns),
                        "Only the dock stays visible at the end of Genesis 1")
    check.assertEqual(bounds(find(items, "PasukimCollection")), viewport)
    device.capture("reader-scroll-end")

    open_chapter(device, "כתובים", "אסתר", "י")
    device.swipe(0.5, 0.7, 0.5, 0.4)
    device.hold(lambda ns: bars(ns, True, True) and {"א", "ב", "ג"} <= markers(ns),
                "Both bars stay visible when all of Esther 10 fits", COOLDOWN_MS + 900)
    device.capture("reader-scroll-short-chapter")
    device.record("reader_scroll_boundaries", {"start": "top", "middle": "neither",
                                                "end": "dock", "short": "both"})
    device.home()


def check_stacked_reader_links(device, check):
    daily_source = find(device.home(), "HomeDailySource").get("text")
    device.tap("HomeDailyPerek")
    device.wait(lambda ns: source(ns) == daily_source and device.verses(ns), "Daily reader")
    device.tap("PerekSource")
    device.tap("PerekSearchInput")
    device.adb("shell", "input", "text", "1")
    device.wait(lambda ns: find(ns, "SearchResultTitle") is not None, "Reader search results")
    device.tap("SearchResultTitle")
    device.wait(lambda ns: source(ns) == "בראשית א" and device.verses(ns), "Nested search reader")
    device.adb("shell", "am", "start", "-W", "-a", "android.intent.action.VIEW", "-d",
               "https://xn--febl3a.co.il/929/2", "-p", "com.tanah.daily929")
    items = device.wait(lambda ns: source(ns) == "בראשית ב" and device.verses(ns),
                        "App link targets the visible nested reader")
    check.assertEqual(source(items), "בראשית ב")
    device.capture("nested-reader-app-link")
    device.back()
    device.wait(lambda ns: find(ns, "SearchNavigationButton") is not None,
                "Underlying reader retains search history")
    device.tap("SearchNavigationButton")
    device.wait(lambda ns: source(ns) == daily_source and device.verses(ns),
                "App link did not change the hidden daily reader")
    device.tap("TopBarHomeButton")
    device.home()


def check_destinations(device, check):
    device.tap("HomeCalendar")
    device.wait(lambda ns: find(ns, "MonthWeek") is not None, "Populated calendar")
    device.capture("calendar")
    device.back()
    device.home()
    device.tap_node(device.scroll_to("HomeAuthors"))
    device.wait(lambda ns: find(ns, "TopBarHomeButton") is not None,
                "Authors screen")
    device.capture("authors")
    device.back()
    device.home()


def check_global_search(device, check):
    device.tap("HomeGlobalSearch")
    device.wait(lambda ns: find(ns, "PerekSearchInput") is not None
                and find(ns, "PerekSearchInput").get("focused") == "true", "Focused global search")
    device.tap("SearchKindsTab")
    items = device.wait(lambda ns: find(ns, "SearchKindScreen") is not None, "Screen kind in the existing search")
    check.assertEqual(find(items, "SearchKindScreen").get("checked"), "true")
    device.capture("screen-search-kind")
    device.tap("SearchSheetDismissButton")
    device.tap("SearchBooksTab")
    items = device.wait(lambda ns: find(ns, "SearchBooksSelectAll") is not None,
                        "Book filter sheet")
    check.assertIsNotNone(find(items, "בראשית"), "Book filter lost its sefer rows")
    device.record("book_filter", {"sheet": "SearchBooksTab", "select_all": True})
    device.tap("SearchSheetDismissButton")
    device.tap("PerekSearchInput")
    device.adb("shell", "input", "text", "calendar")
    items = device.wait(lambda ns: find(ns, "לוח שנה") is not None,
                        "Navigation result for calendar")
    check.assertIsNotNone(find(items, "SearchResultTitle"))
    check.assertIsNotNone(find(items, "מסך"))
    device.capture("navigation-search")
    device.tap("לוח שנה")
    device.wait(lambda ns: find(ns, "MonthWeek") is not None,
                "Navigation search opens calendar")
    device.back()
    device.wait(lambda ns: find(ns, "PerekSearchInput") is not None, "Search history")
    device.tap("ClearSearchButton")
    device.tap("PerekSearchInput")
    device.adb("shell", "input", "text", "1")
    device.wait(lambda ns: find(ns, "SearchResultTitle") is not None,
                "Global content search returns chapter hits")
    device.capture("content-search")
    device.tap("SearchResultTitle")
    device.wait(lambda ns: source(ns) and device.verses(ns), "Content search reader")
    device.tap("TopBarHomeButton")
    device.home()


def check_screen_navigation(device, check):
    device.tap("HomeGlobalSearch")
    device.wait(lambda ns: find(ns, "PerekSearchInput") is not None, "Shared search")
    device.tap("PerekSearchInput")
    device.adb("shell", "input", "text", "index")
    device.wait(lambda ns: find(ns, 'ניווט בתנ"ך') is not None, "Bible navigation screen result")
    device.tap('ניווט בתנ"ך')
    device.wait(lambda ns: find(ns, "PerekPickerConfirm") is not None, "Bible navigation picker")
    device.capture("screen-navigation-picker")
    for label in ("תורה", "בראשית", "א", "PerekPickerConfirm"):
        device.tap(label)
    items = device.wait(lambda ns: source(ns) == "בראשית א" and device.verses(ns), "Navigation result reader")
    check.assertEqual(source(items), "בראשית א")
    device.tap("TopBarHomeButton")
    device.home()


def check_reading_options(device, check):
    device.tap("HomeDailyPerek")
    items = device.wait(lambda ns: source(ns) and device.verses(ns), "Daily reader")
    check.assertEqual(find(items, "TextButton").get("text").replace("\n", " "), 'ניווט בתנ"ך')
    check.assertEqual(find(items, "PerushimChevronButton").get("text").replace("\n", " "), "בחירת פירושים")
    check.assertEqual(find(items, "ArticlesButton").get("text").replace("\n", " "), "מאמרי הפרק")
    check.assertEqual(find(items, "ReadingTabButton").get("text").replace("\n", " "), "הפרק ומפרשיו")
    menu = find(items, "ReaderMenuButton")
    chapter = source(items)
    device.tap("TextButton")
    device.wait(lambda ns: find(ns, "PerekPickerConfirm") is not None, "Dock opens Bible navigation")
    device.tap_node(menu)
    items = device.wait(lambda ns: find(ns, "PerekPickerConfirm") is None,
                        "The picker backdrop consumes a tap over Reader Tools")
    check.assertIsNone(find(items, "ReaderPreferences"), "Reader Tools opened behind the modal picker")
    check.assertEqual(source(items), chapter, "A modal backdrop tap changed chapters")
    device.tap("TextButton")
    items = device.wait(lambda ns: find(ns, "PerekPickerConfirm") is not None, "Dock opens Bible navigation")
    device.capture("reader-navigation")
    # The picker heading band is white in the preview; the selected row is a
    # filled primary surface with readable white text.
    heading = find(items, "בחירת פרק")
    check.assertIsNotNone(heading, "Picker heading missing")
    image = device.screen_image()
    check.assertTrue(is_color(dominant(image, bounds(heading)), WHITE),
                     "Chapter picker heading band is not white")
    for label in ("תורה", "בראשית", "ג"):
        device.tap(label)
    items = device.nodes()
    selected = next((n for n in items if n.get("text") == "ג"
                     and n.get("resource-id", "").endswith("/PickerPerekItem")), None)
    check.assertIsNotNone(selected, "Selected perek row not found")
    row = bounds(selected)
    image = device.screen_image()
    check.assertTrue(is_color(dominant(image, row), PRIMARY_BLUE),
                     "Selected picker row is not the primary fill")
    check.assertGreater(
        count_pixels(image, row, lambda px: all(channel > 225 for channel in px)), 6,
        "Selected picker row text is not readable white")
    device.record("picker", {"selected_row_bounds": row,
                             "selected_row_white_text": True,
                             "white_heading": True})
    device.tap("PerekPickerConfirm")
    device.wait(lambda ns: source(ns) == "בראשית ג" and device.verses(ns),
                "Dock picker navigates to the selected chapter")
    device.capture("reader-navigation")
    items = device.nodes()
    dock = bounds(find(items, "TextButton"))
    device.tap("PerushimChevronButton")
    items = device.wait(lambda ns: find(ns, "בחרו אילו פירושים יוצגו לצד הפסוקים") is not None,
                "Commentary picker explains its rendering effect")
    sheet_node = find(items, "PerushimContentViewport")
    sheet = bounds(sheet_node)
    check.assertGreaterEqual(sheet[3], dock[3])
    # The sheet must also intercept a real tap inside the covered dock area; a
    # bounds/Z-order check alone cannot prove touch coverage. Land the tap on
    # the dock's navigation action while avoiding the sheet's own children.
    sheet_children = {id(node) for node in sheet_node.iter("node")}
    blocked = [bounds(n) for n in items
               if n.get("clickable") == "true" and id(n) in sheet_children]
    tap_at = None
    for y in range(min(sheet[3], dock[3]) - 6, max(sheet[1], dock[1]) + 6, -4):
        for x in range(dock[0] + 6, dock[2] - 6, 4):
            if not any(b[0] <= x <= b[2] and b[1] <= y <= b[3] for b in blocked):
                tap_at = (x, y)
                break
        if tap_at is not None:
            break
    check.assertIsNotNone(tap_at, "No safe tap point inside the covered dock")
    device.tap_point(*tap_at)
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        if find(device.nodes(), "PerekPickerConfirm") is not None:
            raise AssertionError(
                "A tap inside the covered dock reached the hidden navigation action")
        device.poll_interval.wait(0.3)
    items = device.nodes()
    check.assertIsNotNone(find(items, "PerushimContentViewport"),
                          "The overlap tap dismissed the commentary sheet")
    device.record("commentary_overlap", {"dock_bounds": dock, "sheet_bounds": sheet,
                                         "intercepted_tap": list(tap_at)})
    device.capture("commentary")
    device.back()
    device.tap("ArticlesButton")
    items = device.wait(lambda ns: find(ns, "TextButton") is not None and not device.verses(ns), "Articles")
    check.assertEqual(find(items, "TextButton").get("text").replace("\n", " "), 'ניווט בתנ"ך')
    check.assertEqual(find(items, "ArticlesButton").get("text").replace("\n", " "), "מאמרי הפרק")
    check.assertEqual(find(items, "ReadingTabButton").get("text").replace("\n", " "), "הפרק ומפרשיו")
    device.tap("TextButton")
    device.wait(lambda ns: find(ns, "PerekPickerConfirm") is not None, "Navigation stays available from articles")
    device.back()
    device.tap("ReadingTabButton")
    items = device.wait(device.verses, "Return to chapter text")
    check.assertEqual(find(items, "ArticlesButton").get("text").replace("\n", " "), "מאמרי הפרק")
    device.tap("TopBarHomeButton")
    device.home()


def set_home_masora(device, enabled):
    """Set the Home tile preference through its real settings switch."""
    device.tap("HomePreferences")
    device.tap_node(device.scroll_into_view("SettingsPerekRow")[1])
    _, switch = device.scroll_into_view("MasoraMenuEnabledSwitch")
    checked = switch.get("checked")
    if checked not in ("true", "false"):
        raise AssertionError("Masora preference has no readable switch state")
    previous = checked == "true"
    if previous != enabled:
        device.tap_node(switch)
        device.wait(lambda ns: find(ns, "MasoraMenuEnabledSwitch") is not None
                    and find(ns, "MasoraMenuEnabledSwitch").get("checked") == str(enabled).lower(),
                    "Masora preference updated")
    device.back()
    device.back()
    device.home()
    return previous


def check_home_tile_fills(device, check):
    """Verify tile colors and the Masora opt-in using actual native bounds."""
    expected = {
        "HomeIndex": WHITE, "HomeCalendar": TILE_BLUE, "HomeTanahpedia": TILE_BLUE,
        "HomeAuthors": WHITE, "HomeBulletin": TILE_BLUE,
        "HomeContact": TILE_BLUE, "HomeDonations": WHITE, "HomeTerms": WHITE,
    }
    fills = {}
    original = set_home_masora(device, False)
    try:
        expanded = bounds(device.scroll_to("HomeTanahpedia"))
        check.assertIsNone(find(device.nodes(), "HomeMasora"), "Masora appears while opted out")
        device.home()
        for tile, color in expected.items():
            node = device.scroll_to(tile)
            rgb = dominant(device.screen_image(), bounds(node), inset=10)
            fills[tile] = list(rgb)
            check.assertTrue(is_color(rgb, color),
                             f"{tile} fill sampled as {rgb}, expected {color}")
            if tile == "HomeTerms":
                device.capture("home-terms")
        device.home()
        set_home_masora(device, True)
        device.scroll_to("HomeMasora")
        items = device.nodes()
        masora_node = find(items, "HomeMasora")
        tanahpedia_node = find(items, "HomeTanahpedia")
        check.assertIsNotNone(masora_node, "Opted-in Masora tile is missing")
        check.assertIsNotNone(tanahpedia_node, "Tanahpedia is missing beside Masora")
        masora = bounds(masora_node)
        paired = bounds(tanahpedia_node)
        check.assertEqual(masora[1::2], paired[1::2], "Masora and Tanahpedia do not share a row")
        check.assertGreater(expanded[2] - expanded[0], paired[2] - paired[0],
                            "Tanahpedia failed to reclaim the width of the hidden Masora tile")
        image = device.screen_image()
        for tile, rect, color in (("HomeMasora", masora, WHITE), ("HomeTanahpedia", paired, TILE_BLUE)):
            rgb = dominant(image, rect, inset=10)
            fills[tile] = list(rgb)
            check.assertTrue(is_color(rgb, color), f"{tile} fill sampled as {rgb}, expected {color}")
        device.record("home_masora", {"expanded_tanahpedia": expanded, "paired_tanahpedia": paired, "masora": masora})
    finally:
        device.home()
        set_home_masora(device, original)
    device.record("home_tile_fills", fills)
    # The holiday tile keeps its Hebrew day glyph.
    device.scroll_to("HomeMoadim")
    items = device.nodes()
    check.assertIsNotNone(find(items, 'ט"ו'), "Holiday tile lost its Hebrew day glyph")
    device.scroll_to("HomeDailyPerek", upward=True)


def check_search_layout(device, check):
    """Prove the authors search pill fills the remaining top-bar width.

    A hidden trailing clear action must not reserve space.
    """
    device.tap_node(device.scroll_to("HomeAuthors"))
    items = device.wait(lambda ns: find(ns, "AuthorsSearchInput") is not None,
                        "Authors screen")
    box = bounds(find(items, "AuthorsSearchInput"))
    actions = {name: bounds(find(items, name))
               for name in ("TopBarHomeButton", "TopBarBackButton")
               if find(items, name) is not None}
    check.assertTrue(actions, "Top actions missing on the authors screen")
    check.assertTrue(any(box[1] < b[3] and box[3] > b[1] for b in actions.values()),
                     "Search input is not in the top actions row")
    right_gap = min(b[0] - box[2] for b in actions.values() if b[0] >= box[2])
    # The pill's own margin keeps it off the action row; a hidden clear action
    # would reserve an extra button-width on this side only. Bound the gap by
    # the input's own leading inset so both sides share one margin language.
    check.assertTrue(0 <= right_gap <= box[0],
                     f"Hidden clear action reserves trailing space: {right_gap}px")
    check.assertIsNone(find(items, "ClearAuthorsSearchButton"),
                       "Clear action should be hidden while the field is empty")
    device.tap("AuthorsSearchInput")
    device.adb("shell", "input", "text", "a")
    items = device.wait(lambda ns: find(ns, "ClearAuthorsSearchButton") is not None,
                        "Clear action while typing")
    shrunk = bounds(find(items, "AuthorsSearchInput"))
    # RTL: the clear action takes the start edge, so measure the width delta
    # rather than a fixed side.
    check.assertGreater((box[2] - box[0]) - (shrunk[2] - shrunk[0]), 12,
                        "Revealed clear action did not take layout space")
    device.tap_node(find(items, "ClearAuthorsSearchButton"))
    items = device.wait(lambda ns: find(ns, "ClearAuthorsSearchButton") is None
                        and find(ns, "AuthorsSearchInput") is not None,
                        "Clear action hides again")
    check.assertEqual(bounds(find(items, "AuthorsSearchInput")), box,
                      "Search input did not reclaim the cleared width")
    device.record("authors_search", {"input_bounds": box, "action_bounds": actions,
                                     "right_gap_px": right_gap})
    device.back()
    device.home()


def check_shared_button_styles(device, check):
    """Sample real pixels for the shared button styles.

    Secondary actions are white, primary actions filled blue, and dark mode
    surfaces switch to navy.
    """
    fills = {}
    device.tap("HomePreferences")
    device.tap_node(device.scroll_into_view("SettingsDisplayRow")[1])
    items, node = device.scroll_into_view("ResetPasukFontPercentButton")
    rgb = dominant(device.screen_image(), bounds(node))
    check.assertTrue(is_color(rgb, WHITE),
                     f"Reset is not a white secondary action: {rgb}")
    fills["display-options:ResetPasukFontPercentButton"] = list(rgb)
    device.capture("display-options")
    device.back()
    device.tap_node(device.scroll_into_view("SettingsPacksRow")[1])
    # The perushim action sits above the long recitation list; wait for the
    # pack page to render before scrolling, or the first swipe moves past it.
    device.wait(lambda ns: find(ns, "DownloadPerushimButton") is not None
                or find(ns, "RemovePerushimButton") is not None,
                "Perushim pack action")
    items, node = device.scroll_into_view("DownloadPerushimButton",
                                          "RemovePerushimButton")
    if node.get("resource-id", "").endswith("/DownloadPerushimButton"):
        rgb = dominant(device.screen_image(), bounds(node))
        check.assertTrue(is_color(rgb, PRIMARY_BLUE),
                         f"Download is not a filled primary action: {rgb}")
        fills["extension-packs:DownloadPerushimButton"] = list(rgb)
    else:
        device.skip("extension-packs:DownloadPerushimButton",
                    "commentary pack already installed (RemovePerushimButton shown)")
    device.capture("extension-packs")
    device.back()
    device.tap_node(device.scroll_into_view("SettingsSupportRow")[1])
    items, node = device.scroll_into_view("ExportPerushimLogsButton")
    rgb = dominant(device.screen_image(), bounds(node))
    check.assertTrue(is_color(rgb, WHITE),
                     f"Export is not a white secondary action: {rgb}")
    fills["support:ExportPerushimLogsButton"] = list(rgb)
    device.capture("support")
    # Dark mode: the same secondary action switches to the navy surface.
    device.adb("shell", "cmd", "uimode", "night", "yes")
    try:
        deadline = time.monotonic() + 30
        rgb = None
        while time.monotonic() < deadline:
            node = find(device.nodes(), "ExportPerushimLogsButton")
            if node is not None:
                rgb = dominant(device.screen_image(), bounds(node))
                if is_color(rgb, SECONDARY_DARK):
                    break
            device.poll_interval.wait(0.5)
        check.assertIsNotNone(find(device.nodes(), "ExportPerushimLogsButton"),
                              "Support screen disappeared in dark mode")
        check.assertTrue(rgb is not None and is_color(rgb, SECONDARY_DARK),
                         f"Dark export is not the navy surface: {rgb}")
        fills["support-dark:ExportPerushimLogsButton"] = list(rgb)
        device.capture("support-dark")
    finally:
        device.adb("shell", "cmd", "uimode", "night", "no")
    device.back()
    device.back()
    device.home()
    # In the reader's empty commentary state both styles appear together.
    device.tap("HomeDailyPerek")
    device.wait(lambda ns: source(ns) and device.verses(ns), "Daily reader")
    device.tap("PerushimChevronButton")
    items = device.wait(lambda ns: find(ns, "PerushimContentViewport") is not None,
                        "Commentary sheet")
    if find(items, "PerushimEmptyIcon") is not None and \
            find(items, "GoToPerushimSettingsButton") is not None:
        image = device.screen_image()
        rgb = dominant(image, bounds(find(items, "GoToPerushimSettingsButton")))
        check.assertTrue(is_color(rgb, PRIMARY_BLUE),
                         f"Download action is not filled primary: {rgb}")
        fills["commentary:GoToPerushimSettingsButton"] = list(rgb)
        rgb = dominant(image, bounds(find(items, "ExportPerushimLogsButton")))
        check.assertTrue(is_color(rgb, WHITE),
                         f"Commentary export is not a white secondary: {rgb}")
        fills["commentary:ExportPerushimLogsButton"] = list(rgb)
        device.capture("commentary-buttons")
    else:
        device.skip("commentary button fills",
                    "commentary pack installed - the empty state is not shown")
    device.record("button_fills", fills)
    device.back()
    device.tap("TopBarHomeButton")
    device.home()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sdk = os.environ.get("ANDROID_HOME") or os.environ.get("ANDROID_SDK_ROOT")
    sdk = Path(sdk or Path(os.environ.get("LOCALAPPDATA", "")) / "Android/Sdk")
    executable = "adb.exe" if os.name == "nt" else "adb"
    parser.add_argument("--adb", default=str(sdk / "platform-tools" / executable))
    parser.add_argument("--serial", required=True)
    parser.add_argument("--artifacts", required=True, type=Path)
    parser.add_argument("--checks", default=None,
                        help="Comma-separated scenario names to run (default: all)")
    args = parser.parse_args()
    sys.stdout.reconfigure(encoding="utf-8")
    device = NativeDevice(args)
    check = unittest.TestCase()
    scenarios = [check_home_and_daily, check_index, check_verse_selection_toolbar,
                 check_scroll_and_swipe, check_scroll_boundaries,
                 check_stacked_reader_links, check_destinations,
                 check_home_tile_fills, check_global_search,
                 check_search_layout, check_screen_navigation,
                 check_reading_options, check_shared_button_styles, check_narrow_reader_title]
    if args.checks:
        wanted = {name.strip() for name in args.checks.split(",") if name.strip()}
        unknown = wanted - {scenario.__name__ for scenario in scenarios}
        if unknown:
            parser.error(f"unknown checks: {sorted(unknown)}")
        scenarios = [s for s in scenarios if s.__name__ in wanted]
    checks = []
    device.launch()
    device.home()
    for scenario in scenarios:
        scenario(device, check)
        checks.append(scenario.__name__)
        print(f"PASS {scenario.__name__}", flush=True)
    result = {
        "serial": args.serial,
        "passed": checks,
        "skipped": device.skipped,
        "dismissed_system_anrs": sorted(device.system_anrs),
        "startup_anrs_waited": device.app_start_anrs,
        "evidence": device.evidence,
        "requires": [
            "an Android emulator selected by --serial with the app installed (com.tanah.daily929); no concurrent manual input",
            "commentary download-button sampling requires a fresh install without the perushim pack",
            "dark-mode sampling toggles `cmd uimode night` and restores light afterward",
            "live article counters need BibleOnSite/Resources/Raw/api-config.txt with the production API; otherwise packaged data and offline labels apply",
            "iOS is an unavailable platform on a Windows host; Android covers the native regressions",
        ],
    }
    (args.artifacts / "results.json").write_text(
        json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(result, ensure_ascii=True), flush=True)


if __name__ == "__main__":
    main()
