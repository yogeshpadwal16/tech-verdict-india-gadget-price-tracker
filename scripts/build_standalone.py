#!/usr/bin/env python3
"""Build a self-contained index.html (CSS/JS/data/images inlined).

GitHub connector pushes are text-only, so the published Pages root is this
single file; the repo also carries the full source (index.html is replaced by
this build on publish, app.js/styles.css/data/ stay as source of truth).
Daily-refresh workflow rebuilds it after data changes.
"""
import base64
import json
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parents[1]


def data_uri(path: pathlib.Path) -> str:
    mime = {".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg"}[path.suffix]
    return f"data:{mime};base64," + base64.b64encode(path.read_bytes()).decode()


def main() -> None:
    src = ROOT / "index.src.html"
    html = (src if src.exists() else ROOT / "index.html").read_text(encoding="utf-8")
    css = (ROOT / "styles.css").read_text(encoding="utf-8")
    js = (ROOT / "app.js").read_text(encoding="utf-8")
    data = json.loads((ROOT / "data/products.json").read_text(encoding="utf-8"))
    images = {}
    # In CI the binary image files are not in the repo (text-only publish);
    # recover inlined images from the currently published index.html.
    published = ROOT / "index.html"
    if published.exists():
        m = re.search(r"window\.__IMAGES__=(\{.*?\});</script>", published.read_text(encoding="utf-8"), re.S)
        if m:
            try: images = json.loads(m.group(1))
            except Exception: images = {}
    for p in data["products"]:
        if p.get("image"):
            f = ROOT / p["image"]
            if f.exists():
                images[p["id"]] = data_uri(f)
    logo_file = ROOT / "assets/logo-web.png"
    if logo_file.exists():
        logo = data_uri(logo_file)
    else:
        m = re.search(r'href="(data:image/png;base64,[^"]+)"', published.read_text(encoding="utf-8")) if published.exists() else None
        logo = m.group(1) if m else "assets/logo-web.png"
    html = html.replace('<link rel="stylesheet" href="styles.css">',
                        "<style>\n" + css + "\n</style>")
    html = html.replace('href="assets/logo-web.png"', f'href="{logo}"')
    html = html.replace('src="assets/logo-web.png"', f'src="{logo}"')
    payload = ("<script>window.__PRODUCTS__="
               + json.dumps(data, ensure_ascii=False).replace("</", "<\\/")
               + ";window.__IMAGES__="
               + json.dumps(images).replace("</", "<\\/")
               + ";</script>\n")
    html = re.sub(r'<script src="app\.js"[^>]*></script>',
                  lambda m: payload + "<script>\n" + js.replace("</script", "<\\/script") + "\n</script>",
                  html)
    out = ROOT / "dist" / "index.html"
    out.parent.mkdir(exist_ok=True)
    out.write_text(html, encoding="utf-8")
    print(f"built {out} {out.stat().st_size/1e6:.2f} MB, {len(images)} images inlined")


if __name__ == "__main__":
    main()
