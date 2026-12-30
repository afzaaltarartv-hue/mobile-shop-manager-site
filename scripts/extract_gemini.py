#!/usr/bin/env python3
"""Download a public Gemini share page and extract its code artifacts.

Used once to import the shared Flex Printing Shop HTML app into the project.
The extracted files are written to gemini-import/ for review.
"""
import json
import os
import re
import urllib.request

URL = "https://gemini.google.com/share/f6c00b9f4821788dd04791f7882e1018?skid=f4af7f18-5418-42ed-9735-f3cb926327fa"
OUT_DIR = "gemini-import"
UA = (
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
)


def fetch(url: str) -> str:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": UA,
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "en-GB,en;q=0.9,ur;q=0.8",
        },
    )
    with urllib.request.urlopen(req, timeout=120) as resp:
        return resp.read().decode("utf-8", "replace")


def walk(obj, artifacts, queries, titles, seen):
    if isinstance(obj, dict):
        chip = obj.get("immersiveEntryChip")
        if isinstance(chip, dict) and chip.get("title"):
            titles.append([str(chip.get("artifactId", "")), str(chip.get("title"))])
        req = obj.get("request")
        if isinstance(req, dict):
            q = req.get("query")
            if isinstance(q, dict) and isinstance(q.get("text"), str):
                queries.append(q["text"])
        art = obj.get("codeImmersiveArtifact")
        if isinstance(art, dict) and isinstance(art.get("code"), str):
            art_id = str(obj.get("artifactId") or art.get("artifactId") or f"artifact-{len(artifacts) + 1}")
            key = (art_id, art["code"])
            if key not in seen:
                seen.add(key)
                artifacts.append({"id": art_id, "code": art["code"]})
        for value in obj.values():
            walk(value, artifacts, queries, titles, seen)
    elif isinstance(obj, list):
        for value in obj:
            walk(value, artifacts, queries, titles, seen)
    elif isinstance(obj, str):
        if "codeImmersiveArtifact" in obj or '"request"' in obj or "sharedConversation" in obj:
            s = obj.strip()
            if s.startswith("{") or s.startswith("["):
                try:
                    walk(json.loads(s), artifacts, queries, titles, seen)
                except Exception:
                    pass


def strip_fences(code: str):
    body = code
    fenced = False
    m = re.match(r"\s*```[A-Za-z0-9_+-]*\r?\n", body)
    if m:
        fenced = True
        body = body[m.end():]
    if fenced and body.rstrip().endswith("```"):
        body = body.rstrip()[:-3]
    return body, fenced


def main() -> None:
    html = fetch(URL)
    print("downloaded", len(html), "characters")
    os.makedirs(OUT_DIR, exist_ok=True)

    artifacts = []
    queries = []
    titles = []
    seen = set()
    decoder = json.JSONDecoder()

    parsed = False
    for anchor in ('{"events"', '[{"data"', '{"data"'):
        pos = html.find(anchor)
        while pos != -1 and not parsed:
            try:
                obj, end = decoder.raw_decode(html, pos)
                walk(obj, artifacts, queries, titles, seen)
                parsed = True
                print("parsed embedded JSON at", pos, "through", end)
            except Exception as exc:
                print("anchor", anchor, "at", pos, "failed:", type(exc).__name__)
                pos = html.find(anchor, pos + 1)

    if not artifacts:
        raw = html
        for _ in range(2):
            for candidate in (raw, raw[raw.find("{"):] if "{" in raw else raw):
                try:
                    walk(json.loads(candidate), artifacts, queries, titles, seen)
                    break
                except Exception:
                    pass
            raw = raw.replace("\\n", "\n").replace('\\"', '"')

    lines = [f"page characters: {len(html)}", f"titles: {titles}", f"queries ({len(queries)}):"]
    for i, q in enumerate(queries, 1):
        lines.append(f"  {i}. {q[:400]}")
    lines.append(f"artifacts ({len(artifacts)}):")

    meta = []
    for i, art in enumerate(artifacts, 1):
        body, fenced = strip_fences(art["code"])
        name = re.sub(r"[^A-Za-z0-9_.-]+", "_", art["id"]).strip("_") or f"artifact-{i}"
        if not name.lower().endswith(".html"):
            name += ".html"
        path = os.path.join(OUT_DIR, f"{i:02d}-{name}")
        with open(path, "w", encoding="utf-8") as f:
            f.write(body)
        meta.append({
            "index": i,
            "id": art["id"],
            "path": path,
            "characters": len(body),
            "lines": body.count("\n") + 1,
            "fenced": fenced,
        })
        lines.append(f"  #{i} {path} chars={len(body)} lines={body.count(chr(10)) + 1} fenced={fenced}")
        lines.append("    start: " + repr(body[:120]))
        lines.append("    end:   " + repr(body[-80:]))

    with open(os.path.join(OUT_DIR, "summary.txt"), "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    with open(os.path.join(OUT_DIR, "summary.json"), "w", encoding="utf-8") as f:
        json.dump({"queries": queries, "titles": titles, "artifacts": meta}, f, ensure_ascii=False, indent=2)
    print("\n".join(lines))
    if not artifacts:
        raise SystemExit("no code artifacts found")


if __name__ == "__main__":
    main()
