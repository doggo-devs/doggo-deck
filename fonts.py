# /// script
# requires-python = ">=3.10"
# dependencies = ["fonttools==4.69.1", "brotli==1.2.1"]
# ///
"""Subset the deck's web fonts and rename the copies, including CFF and variable PostScript names."""

import sys
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont


def cut(path, family, chars):
    font = TTFont(path, recalcTimestamp=False)
    opts = subset.Options()
    opts.name_IDs = [0, 1, 2, 3, 4, 5, 6, 13, 14, 16, 17]
    opts.layout_features = ["*"]
    job = subset.Subsetter(opts)
    job.populate(text=chars)
    job.subset(font)

    names = font["name"]
    style = names.getBestSubFamilyName()
    prefix = family + ("Ext" if "-ext-" in path.name else "")
    ps = f"{prefix}-{style}"
    full = f"{family} {style}"
    rename = {1: full if style == "Medium" else family, 3: ps, 4: full, 6: ps, 16: family}
    if "fvar" in font:
        for instance in font["fvar"].instances:
            if instance.postscriptNameID != 0xFFFF:
                rename[instance.postscriptNameID] = f"{prefix}-{names.getDebugName(instance.subfamilyNameID)}"
    for record in names.names:
        if record.nameID in rename:
            record.string = rename[record.nameID].encode(record.getEncoding())
    if "CFF " in font:
        cff = font["CFF "].cff
        top = cff[0]
        cff.fontNames[0] = ps
        top.FullName, top.FamilyName = full, family
        for i, fd in enumerate(top.FDArray):
            fd.FontName = f"{ps}-{i}"
    font.flavor = "woff2"
    font.save(path.with_suffix(".subset.woff2"))


chars = sys.stdin.buffer.read().decode("utf-8")
for arg in sys.argv[1:]:
    file, family = arg.split("=")
    cut(Path(file), family, chars)
