"""离线导出 PPTX 或合并旧版导出目录。仅需 Python 3.9+ 标准库。"""
import json
import posixpath
import re
import sys
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZipFile

NS = {"a": "http://schemas.openxmlformats.org/drawingml/2006/main",
      "p": "http://schemas.openxmlformats.org/presentationml/2006/main",
      "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships"}


def old_files(folder):
    files = {}
    for file in folder.glob("第*页.txt"):
        match = re.fullmatch(r"第(\d+)页", file.stem)
        if match:
            number = int(match[1])
            if number in files:
                raise ValueError(f"第{number}页有重复文件，请先核对")
            files[number] = file
    if not files:
        raise ValueError("目录内没有第01页.txt 等旧版文件")
    overview = folder / "00_模板总览.txt"
    header = {"pages": max(files)}
    if overview.exists():
        header = json.loads(next(line for line in overview.read_text("utf-8-sig").splitlines()
                                 if line.strip().startswith("{")))
    if set(files) != set(range(1, header["pages"] + 1)):
        raise ValueError(f"页码不连续或与总览不符，现有页码 {sorted(files)}")
    pages = []
    for i in sorted(files):
        page = json.loads(files[i].read_text("utf-8-sig"))
        if page.get("page") != i:
            raise ValueError(f"文件名与内容页码不符 {files[i]}")
        pages.append(page)
    return header, pages


def compact(node):
    # Preserve layout, run formatting and tables, omit image data and relationship targets.
    tag = node.tag.split("}")[-1]
    if tag in ("extLst", "nvPr", "hlinkClick", "hlinkHover", "oleObj"):
        return None
    if tag == "t":
        return node.text or ""
    attrs = {k.split("}")[-1]: v for k, v in node.attrib.items()
             if k not in ("id", "descr", "title") and "relationships" not in k}
    children = [child for n in node if (child := compact(n)) is not None]
    if not attrs and not children and tag in ("rPr", "pPr", "lstStyle", "endParaRPr"):
        return None
    return [tag, *([attrs] if attrs else []), *children]


def pptx(file):
    with ZipFile(file) as z:
        def xml(name):
            return ET.fromstring(z.read(name))
        pres = xml("ppt/presentation.xml")
        size = pres.find("p:sldSz", NS)
        ids = pres.findall("p:sldIdLst/p:sldId", NS)
        links = {r.get("Id"): r.get("Target") for r in xml("ppt/_rels/presentation.xml.rels")}
        pages = []
        for i, entry in enumerate(ids, 1):
            target = links[entry.get("{"+NS["r"]+"}id")]
            path = posixpath.normpath(posixpath.join("ppt", target)).lstrip("/")
            slide = xml(path)
            pages.append({"page": i, "hidden": slide.get("show") == "0",
                          "layout": compact(slide.find("p:cSld", NS))})
        return {"width": round(int(size.get("cx")) / 12700, 2),
                "height": round(int(size.get("cy")) / 12700, 2),
                "unit": "pt", "pages": len(ids), "shapeUnit": "EMU", "fontUnit": "0.01pt"}, pages


def main():
    raw = sys.argv[1] if len(sys.argv)>1 else input("拖入 PPTX 文件或旧版导出文件夹，按回车：")
    path = Path(raw.strip().strip('"')).expanduser().resolve()
    header, pages = old_files(path) if path.is_dir() else pptx(path)
    dump = lambda data: json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    chunks = []
    for page in pages:
        text = dump(page)
        # Bound each block, even when a single table spans many thousands of characters.
        for offset in range(0, len(text), 5500):
            chunks.append((page["page"], offset//5500+1, text[offset:offset+5500]))
    dest = path.with_name(path.stem + "_全部.txt")
    index = 1
    while dest.exists():
        index += 1
        dest = path.with_name(f"{path.stem}_全部_{index}.txt")
    with dest.open("x", encoding="utf-8-sig") as out:
        print("=== PPT模板基本信息 ===", dump(header), sep="\n", file=out)
        for n, (page, part, text) in enumerate(chunks, 1):
            print(f"=== 第{n:03d}/{len(chunks):03d}段 · 第{page}页 · 片{part} ===", file=out)
            print(text, file=out)
        print("=== 导出结束 ===", file=out)
    print(f"已导出 {len(pages)} 页，共 {len(chunks)} 段。文件：{dest}")
    print("请先核对脱敏，再复制全部内容或按连续段发送。")


if __name__ == "__main__":
    main()
