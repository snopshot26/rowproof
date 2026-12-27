"""Draw the RowProof README animation with Pillow, Lato and Fira Code."""
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

PAPER = "#fbf8f2"
BLUE = "#3846da"
RED = "#ec684e"
INK = "#19223e"
RULE = "#d9d7d4"
GRAY = "#555969"
OUT = Path(__file__).resolve().parents[1] / "assets" / "rowproof.gif"


@lru_cache(None)
def font(size, face):
    filename = "FiraCode-Bold.ttf" if face == "Mono" else f"Lato-{face}.ttf"
    return ImageFont.truetype(filename, size)


def frame(stage, progress=1):
    img = Image.new("RGB", (1000, 510), PAPER)
    draw = ImageDraw.Draw(img)

    def label(x, y, text, size, color=INK, face="Heavy", anchor="lm"):
        draw.text((x, y), text, font=font(size, face), fill=color, anchor=anchor)

    # Staggered rows echo the filtered list.
    for i, color in enumerate([INK, BLUE, INK]):
        x = 46 + (14 if i == 1 else 0)
        draw.rectangle((x, 34 + 22*i, x + 58, 47 + 22*i), color)
    label(141, 59, "RowProof", 78, face="Black")
    label(954, 66, "SnopShot", 32, BLUE, "Mono", "rm")
    draw.rectangle((46, 118, 954, 120), INK)

    filtered = stage > 0
    edited = stage >= 2
    wrong = stage == 3
    saved = stage in (3, 5) and progress == 1
    target = "A001" if wrong else "B006"
    accent = RED if wrong else BLUE
    sample = ["A001", "B006", "B007"]
    visible = ["B006", "B007", "B008"] if filtered else sample
    for x, title, rows in [(46, "B rows only" if filtered else "Table view", visible),
                           (606, "Stored rows", sample)]:
        left = x == 46
        label(x, 161, title, 34, BLUE if left and filtered else INK, "Black")
        if left and filtered:
            draw.polygon([(244, 150), (272, 150), (261, 163), (261, 174),
                          (255, 171), (255, 163)], BLUE)
        for i, row in enumerate(rows):
            y = 229 + 65*i
            active = row == "B006" and filtered if left else saved and row == target
            changed = active and (not left or edited)
            color = INK
            if active:
                background = BLUE if left else accent
                if left and not edited:
                    background = "#e1e4fe"
                elif background == BLUE:
                    color = "#ffffff"
                draw.rounded_rectangle((x, y-29, x+348, y+29), 8, background)
            else:
                draw.line((x, y+32, x+348, y+32), RULE, 2)
            label(x+16, y-1, row, 34, color, "Mono")
            label(x+138, y-1, "Reviewed" if changed else "Pending", 33,
                  color if active else GRAY, "Heavy" if active else "Bold")

    if stage in (3, 5):
        # The same input travels to a different backing row on the second run.
        end_y = 229 if wrong else 294
        path = [(411, 229), (500, 229), (500, end_y), (587, end_y)]
        distance = progress * (176 + end_y - 229)
        for (x, y), (u, v) in zip(path, path[1:]):
            length = u-x + v-y
            if not length:
                continue
            ratio = min(1, distance / length)
            tip = (round(x + ratio*(u-x)), round(y + ratio*(v-y)))
            draw.line([(x, y), tip], accent, 8)
            distance -= length
            if distance <= 0:
                break
        a, b = tip
        if saved:
            draw.polygon([(a+5, b), (a-19, b-16), (a-19, b+16)], accent)
        else:
            draw.ellipse((a-9, b-9, a+9, b+9), accent)

    captions = [
        "Which row will the edit change?",
        "Filter to B rows. B006 is now first.",
        "Edit B006 from Pending to Reviewed.",
        "Visible index saves the wrong row",
        "Retry the same edit with a stable ID.",
        "Stable ID saves the intended row",
    ]
    draw.rectangle((0, 414, 999, 509), INK)
    if stage in (3, 5):
        draw.rounded_rectangle((46, 432, 197, 491), 9, accent)
        label(121, 460, target, 39, INK if wrong else "white", "Mono", "mm")
        label(225, 460, captions[stage], 39, PAPER)
    else:
        label(46, 460, captions[stage], 40, PAPER)
    return img.quantize(colors=96, dither=Image.Dither.NONE)


def render():
    frames, durations = [], []
    for stage, hold in enumerate([1250, 1550, 1650, 2550, 1550, 2750]):
        if stage in (3, 5):
            for step in range(1, 8):
                frames.append(frame(stage, step/8))
                durations.append(70)
        frames.append(frame(stage))
        durations.append(hold)
    OUT.parent.mkdir(exist_ok=True)
    frames[0].save(OUT, save_all=True, append_images=frames[1:], duration=durations,
                   loop=0, disposal=1, optimize=True)
    print(f"{OUT.name}: {len(frames)} frames, {OUT.stat().st_size} bytes")


if __name__ == "__main__":
    render()
