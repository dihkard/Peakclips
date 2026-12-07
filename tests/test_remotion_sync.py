"""Contract test ensuring Docker Remotion worker and Studio dashboard share identical compositions."""

from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REMOTION_SRC = ROOT / "remotion" / "src"
DASHBOARD_SRC = ROOT / "dashboard" / "src" / "remotion"
REMOTION_FONTS = ROOT / "remotion" / "public" / "fonts"
DASHBOARD_FONTS = ROOT / "dashboard" / "public" / "fonts"


def test_remotion_compositions_and_lib_match_dashboard():
    shared_subdirs = ("compositions", "lib")
    checked = 0
    for sub in shared_subdirs:
        rem_dir = REMOTION_SRC / sub
        dash_dir = DASHBOARD_SRC / sub
        assert rem_dir.is_dir(), f"Missing {rem_dir}"
        assert dash_dir.is_dir(), f"Missing {dash_dir}"

        rem_files = {p.name for p in rem_dir.iterdir() if p.is_file()}
        dash_files = {p.name for p in dash_dir.iterdir() if p.is_file()}
        assert rem_files == dash_files, f"File mismatch in {sub}: remotion={rem_files} dashboard={dash_files}"

        for name in sorted(rem_files):
            rem_bytes = (rem_dir / name).read_bytes().replace(b"\r\n", b"\n")
            dash_bytes = (dash_dir / name).read_bytes().replace(b"\r\n", b"\n")
            assert rem_bytes == dash_bytes, (
                f"Drift detected between remotion/src/{sub}/{name} and dashboard/src/remotion/{sub}/{name}"
            )
            checked += 1
    assert checked >= 7


def test_shared_ttf_fonts_exist_in_both_projects():
    for font_name in ("Anton-Regular.ttf", "Montserrat-ExtraBold.ttf"):
        rem_font = REMOTION_FONTS / font_name
        dash_font = DASHBOARD_FONTS / font_name
        assert rem_font.is_file(), f"Missing {rem_font}"
        assert dash_font.is_file(), f"Missing {dash_font}"
        assert rem_font.read_bytes() == dash_font.read_bytes(), f"Font mismatch for {font_name}"
