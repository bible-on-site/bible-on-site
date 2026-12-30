"""Supplement Mishnah Berurah 1–186 from the Hebrew Wikisource contributors (CC BY-SA 4.0)."""

import hashlib
import json
import re
from urllib.parse import urlencode

from urllib3 import HTTPSConnectionPool

from .build_references import _words

# https://he.wikisource.org/wiki/משנה_ברורה
# Each revision links to the article and its contributor history via
# https://he.wikisource.org/w/index.php?oldid=REVISION. Order is by siman.
_REVISIONS = (
    2847688, 1016343, 1016344, 1016346, 1438563, 1016351, 1016353, 1016354, 1438564, 2765122,
    2765123, 1016365, 1016366, 1016368, 1016358, 1102253, 1016370, 1016372, 1016373, 1016375,
    1016377, 1016379, 1016381, 1016383, 2765124, 1016387, 1016389, 1016391, 1016393, 1016395,
    1438568, 2879904, 1016401, 1016403, 1016404, 2963854, 1016408, 1016410, 1016412, 1016415,
    1438569, 1016419, 2902709, 1438570, 1438571, 1016427, 1438572, 1438573, 1438574, 1016434,
    1016436, 1016438, 2866728, 1016442, 1016444, 1016446, 1016448, 1016450, 1016451, 1016453,
    1016455, 1016457, 1016459, 1016461, 1016463, 1405626, 1016466, 1016467, 1016469, 1016473,
    1016475, 1016477, 1016479, 1016482, 1016484, 1438575, 1438576, 1438577, 1016492, 1438579,
    1438580, 1438581, 1438582, 1438583, 1438584, 1438585, 1438586, 1438587, 1438588, 1016519,
    3016453, 1281222, 1016525, 2843432, 1438589, 1438590, 1438591, 1438592, 1438593, 1438594,
    1438595, 1438596, 1438597, 1438598, 1438599, 2765129, 2765130, 2765131, 2765132, 2765134,
    2765135, 2765136, 2765137, 2765138, 2765133, 1016555, 2765139, 2765140, 1438611, 2765141,
    2765142, 2765143, 2765144, 2765145, 2765146, 2765147, 2765148, 1016587, 2765149, 2765150,
    1438621, 2765151, 2765152, 2765153, 2765154, 1438626, 1438627, 2765155, 2765156, 1438630,
    2765157, 1438632, 2765158, 2765159, 1438635, 2765160, 2765161, 1438638, 1438639, 1438640,
    2765162, 1438642, 2765163, 1438643, 1438644, 2765164, 2765165, 1438647, 1016646, 1016648,
    2765166, 1438649, 2765167, 1438651, 2765168, 1438653, 2765169, 1016665, 1016667, 2765170,
    2765171, 1438655, 2765172, 2765173, 2765174, 2765175, 2765176, 1438661, 2765177, 2765178,
    1438664, 2765179, 2765180, 2765181, 2765182, 2765183,
)
# SHA-256 of each decimal revision ID and its UTF-8 wikitext, each terminated by NUL.
_SHA256 = "dcaa3fd44945d9190d99b98c73a7468624edcef6a9c226eb31579834600854ac"
_COUNT = 4412
_LICENSE = "https://creativecommons.org/licenses/by-sa/4.0/deed.he"
_MAX_BYTES = 4 * 1024 * 1024
_AGENT = "BibleOnSite/1.0 (https://github.com/bible-on-site/bible-on-site)"
_VALUES = dict(zip("אבגדהוזחטיכלמנסעפצקרשת", (*range(1, 10), *range(10, 100, 10), *range(100, 500, 100)), strict=True))
# Most entries use a numbered template. Some use bold or plain parenthesized numbers.
_MARKER = re.compile(r"\{\{משע\|מב\|([א-ת]{1,3})\|([^{}]*)\}\}|^(?:''')?\(([א-ת]{1,3})\)\s+", re.MULTILINE)


def _batch(client: HTTPSConnectionPool, ids: tuple[int, ...]) -> dict[int, str]:
    query = urlencode({
        "action": "query", "format": "json", "formatversion": 2, "meta": "siteinfo",
        "siprop": "rightsinfo", "prop": "revisions", "rvslots": "main",
        "rvprop": "ids|content", "revids": "|".join(map(str, ids)),
    })
    with client.request(
        "GET", f"/w/api.php?{query}", headers={"User-Agent": _AGENT}, redirect=False,
        retries=False, preload_content=False, decode_content=False,
    ) as response:
        if response.status != 200:
            raise ValueError(f"Wikisource returned HTTP {response.status}")
        body = response.read(_MAX_BYTES + 1)
    if len(body) > _MAX_BYTES:
        raise ValueError("Oversized Wikisource response")
    result = json.loads(body)["query"]
    if result["rightsinfo"]["url"] != _LICENSE:
        raise ValueError("Expected Hebrew Wikisource CC BY-SA 4.0")
    pages = {}
    for page in result["pages"]:
        for revision in page["revisions"]:
            key = revision["revid"]
            text = revision["slots"]["main"]["content"]
            if key in pages or key not in ids or not isinstance(text, str):
                raise ValueError("Unexpected Wikisource revision")
            pages[key] = text
    if len(pages) != len(ids):
        raise ValueError("Missing Wikisource revision")
    return pages


def revisions(ids: tuple[int, ...]) -> dict[int, str]:
    """Read fixed public revisions only. Each caller checks its own content digest."""
    invalid = any(not isinstance(key, int) or isinstance(key, bool) or key <= 0 for key in ids)
    if invalid or len(set(ids)) != len(ids):
        raise ValueError("Expected distinct positive Wikisource revision IDs")
    with HTTPSConnectionPool("he.wikisource.org", timeout=30) as client:
        pages = {}
        for start in range(0, len(ids), 50):
            pages.update(_batch(client, ids[start:start + 50]))
        return pages


def _entries(text: str) -> dict[int, str]:
    """Retain printed numbers even when they skip or appear out of order."""
    # The separately titled treatise after siman 36 is not part of its last paragraph.
    text = text.partition("==משנת סופרים==")[0]
    text = re.sub(r"<ref\b[^>]*>.*?</ref>|<קטע [^>]*>", "", text, flags=re.DOTALL)
    text = re.sub(r"^==.*$|\[\[קטגוריה:[^\]]*\]\]", "", text, flags=re.MULTILINE)
    text = re.sub(r"\[\[[^\[\]|]*\|([^\[\]]+)\]\]", r"\1", text)
    text = re.sub(r"\{\{(?:צ|קטן|מקור|ב)\|([^|{}]+)[^{}]*\}\}", r"\1", text)
    text = re.sub(r"\{\{(?!משע\|)[^{}]*\}\}", " ", text)
    markers = list(_MARKER.finditer(text))
    entries = {}
    for i, marker in enumerate(markers):
        number = sum(_VALUES[letter] for letter in (marker[1] or marker[3]))
        end = markers[i + 1].start() if i + 1 < len(markers) else len(text)
        words = _words((marker[2] or "") + " " + text[marker.end():end])
        if not words or number in entries:
            raise ValueError("Invalid or duplicate Mishnah Berurah entry")
        entries[number] = words
    if not entries:
        raise ValueError("Empty Mishnah Berurah siman")
    return entries


def supplement() -> dict[tuple[str, tuple[int, ...]], str]:
    """Verify the selected text before combining it with the later public-domain chapters."""
    pages = revisions(_REVISIONS)
    digest = hashlib.sha256()
    for revision in _REVISIONS:
        digest.update(f"{revision}\0{pages[revision]}\0".encode())
    if digest.hexdigest() != _SHA256:
        raise ValueError("Unexpected Mishnah Berurah Wikisource checksum")
    result = {
        ("משנה ברורה", (siman, number)): words
        for siman, revision in enumerate(_REVISIONS, 1)
        for number, words in _entries(pages[revision]).items()
    }
    if len(result) != _COUNT:
        raise ValueError("Unexpected Mishnah Berurah Wikisource count")
    return result
