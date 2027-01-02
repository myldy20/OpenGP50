#!/usr/bin/env python3
"""
htfw.py - unpack / repack Valeton (HotOne) HTFW firmware images.

Format (reverse-engineered from Valeton Suite's 5868USB.dylib, deviceStartUpdate):

  0x00  Header, fixed 0x38 (56) bytes:
          0x00  u32   magic 'HTFW' (0x57465448 little-endian)
          0x04  u16   unknown
          0x06  u16   unknown
          0x08  u32   total file size (bytes)
          0x0C  16    product name, NUL-padded (e.g. "GP-5")
          0x1C  4     version: 'V'(0x56) + major + minor + patch bytes
                       (e.g. 56 01 00 06 = "V1.0.6"). THIS is the version the
                       Valeton Suite displays for the file — not the ASCII
                       "V106"/"V1.0.6" strings inside the sections. Header is
                       not CRC-covered, so patch it freely.
          0x20  u8    unknown
          0x21  u8    compression flag (1 => payload LZO-compressed)
          0x22  u8    section count
          0x23  u8    unknown
          0x24  u32   total payload length (file size - 0x38 - table)
          0x28  16    unknown / reserved
  0x38  Section table: `count` entries of 16 bytes, with payload immediately after the last entry. Each entry:
          +0x00 u16   CRC-16/MODBUS of the section data, stored BYTE-SWAPPED
          +0x02 u8    pad/unknown (0 in observed images)
          +0x03 u8    section type tag
          +0x04 u32   flash/load address
          +0x08 u32   data offset (relative to payload base)
          +0x0C u32   data length
  payload_base = 0x38 + count*16
        Section payloads, concatenated in table order.

Integrity: each section's u16 is crc16_modbus(data) with its two bytes swapped.
No cryptographic signature is present. This tool recomputes CRCs and the size
fields on pack, so edited section data produces a valid image the desktop
updater will accept. (On-device bootloader acceptance is a separate question.)

Compression: only read_section and the offline GP-50 V1.1.0 tests decode the
exact known compressed image. Packing and editing still require uncompressed data.
"""
import argparse
from hashlib import sha256
import json
import struct
import sys
import zipfile
from pathlib import Path

MAGIC = 0x57465448  # 'HTFW'
HEADER_LEN = 0x38
ENTRY_LEN = 0x10


def crc16_modbus(data: bytes) -> int:
    crc = 0xFFFF
    for x in data:
        crc ^= x
        for _ in range(8):
            crc = (crc >> 1) ^ 0xA001 if crc & 1 else crc >> 1
    return crc


def stored_crc(data: bytes) -> int:
    """CRC-16/MODBUS stored byte-swapped, as the firmware stores it."""
    c = crc16_modbus(data)
    return ((c & 0xFF) << 8) | (c >> 8)


def parse(blob: bytes):
    if len(blob) < HEADER_LEN:
        raise ValueError("file smaller than header")
    magic = struct.unpack_from("<I", blob, 0)[0]
    if magic != MAGIC:
        raise ValueError(f"bad magic 0x{magic:08x} (expected HTFW)")
    size_field = struct.unpack_from("<I", blob, 0x08)[0]
    product = blob[0x0C:0x1C].split(b"\x00")[0].decode("ascii", "replace")
    comp_flag = blob[0x21]
    count = blob[0x22]

    if len(blob) < HEADER_LEN + count * ENTRY_LEN:
        raise ValueError("truncated section table")
    entries = []
    o = HEADER_LEN
    for _ in range(count):
        crc, pad, typ = struct.unpack_from("<HBB", blob, o)
        flash, doff, dlen = struct.unpack_from("<III", blob, o + 4)
        entries.append(dict(crc=crc, pad=pad, type=typ, flash=flash, doff=doff, dlen=dlen))
        o += ENTRY_LEN

    # No sentinel word: the count byte @0x22 defines the table; payload follows
    # immediately at payload_base. (Section 0's data may itself begin with 0xFF.)
    payload_base = HEADER_LEN + count * ENTRY_LEN
    return dict(
        size_field=size_field, product=product, comp_flag=comp_flag, count=count,
        entries=entries, payload_base=payload_base,
        header=blob[:HEADER_LEN],
    )


def read_blob(path):
    """Bounded local input for the emulator, without extracting ZIP paths."""
    if path.stat().st_size > 8 * 1024 * 1024:
        raise ValueError("firmware file exceeds 8 MiB")
    if zipfile.is_zipfile(path):
        with zipfile.ZipFile(path) as archive:
            members = [m for m in archive.infolist() if m.filename.lower().endswith(".bin")]
            if len(members) != 1 or not 0 < members[0].file_size <= 4 * 1024 * 1024 or members[0].flag_bits & 1:
                raise ValueError("expected one firmware .bin in the ZIP")
            return archive.read(members[0])
    return path.read_bytes()


GP50_110_BIN = "0e14f2b0293be233db3da8dc3573bf9135dddc575992055570842433dadae836"
GP50_110_LAYOUT = ((0x63, 0x200000, 48440), (0x67, 0x240000, 357352), (0x66, 0x280000, 278500),
                   (0x62, 0, 1427136), (0x65, 0x190000, 184320))


def gp50_110_sections(blob):
    """Emulation only. Never use a decompressed container as a flash candidate."""
    if len(blob) != 1425393 or sha256(blob).hexdigest() != GP50_110_BIN:
        raise ValueError("expected the official GP-50 V1.1.0 BIN or its ZIP")
    h = parse(blob)
    base = h["payload_base"]
    size = sum(length for _, _, length in GP50_110_LAYOUT)
    if (h["product"] != "GP-50" or h["size_field"] != len(blob) or h["comp_flag"] != 1 or
            h["count"] != len(GP50_110_LAYOUT) or blob[28:32] != b"V\x01\x01\x00" or
            blob[36:40] != struct.pack("<I", size) or blob[base:base + 4] != blob[36:40]):
        raise ValueError("bad GP-50 V1.1.0 header")
    import lzokay  # Optional, required only with the pinned compressed release.
    payload = lzokay.decompress(blob[base + 4:], size)
    if len(payload) != size:
        raise ValueError("bad GP-50 V1.1.0 decompressed length")
    cursor, sections = 0, {}
    for e, (kind, address, length) in zip(h["entries"], GP50_110_LAYOUT):
        part = payload[cursor:cursor + length]
        if ((e["type"], e["flash"], e["dlen"], e["doff"], e["pad"]) != (kind, address, length, cursor, 0)
                or stored_crc(part) != e["crc"]):
            raise ValueError(f"invalid GP-50 V1.1.0 layout or CRC for 0x{kind:02x}")
        sections[kind] = part
        cursor += length
    return sections


def read_section(path, kind):
    """Read a checksummed section for an offline stock simulator."""
    blob = read_blob(Path(path))
    header = parse(blob)
    if header["comp_flag"]:
        parts = gp50_110_sections(blob)
        if kind not in parts:
            raise ValueError(f"missing section 0x{kind:02x}")
        return header["product"], parts[kind]
    if header["size_field"] != len(blob):
        raise ValueError("expected a complete, uncompressed HTFW image")
    entries = [entry for entry in header["entries"] if entry["type"] == kind]
    if len(entries) != 1:
        raise ValueError(f"expected one 0x{kind:02x} section")
    entry = entries[0]
    start = header["payload_base"] + entry["doff"]
    section = blob[start:start + entry["dlen"]]
    if len(section) != entry["dlen"] or stored_crc(section) != entry["crc"]:
        raise ValueError(f"invalid length or CRC in 0x{kind:02x} section")
    return header["product"], section


def cmd_info(args):
    blob = Path(args.image).read_bytes()
    h = parse(blob)
    print(f"product        : {h['product']}")
    print(f"size field     : {h['size_field']} (0x{h['size_field']:x})  file: {len(blob)} (0x{len(blob):x})"
          + ("  OK" if h['size_field'] == len(blob) else "  MISMATCH"))
    print(f"compression    : {h['comp_flag']}" + ("  (LZO payload)" if h['comp_flag'] else "  (none)"))
    print(f"sections       : {h['count']}   payload base: 0x{h['payload_base']:x}")
    print("idx type   flashAddr   dataOff    dataLen    crc(stored) crc(calc)  ok")
    cursor = 0
    for i, e in enumerate(h['entries']):
        s = h['payload_base'] + e['doff']
        data = blob[s:s + e['dlen']]
        calc = stored_crc(data)
        chain = "" if e['doff'] == cursor else f"  <-OFFSET GAP (expected 0x{cursor:x})"
        print(f"{i:3d} 0x{e['type']:02x}  0x{e['flash']:08x} 0x{e['doff']:08x} 0x{e['dlen']:08x} "
              f"0x{e['crc']:04x}      0x{calc:04x}     {'OK' if calc == e['crc'] else 'BAD'}{chain}")
        cursor = e['doff'] + e['dlen']
    end = h['payload_base'] + cursor
    print(f"payload end    : 0x{end:x}" + ("  == EOF OK" if end == len(blob) else f"  != EOF 0x{len(blob):x}"))


def cmd_unpack(args):
    blob = Path(args.image).read_bytes()
    h = parse(blob)
    if h['comp_flag']:
        sys.exit("error: compressed image (LZO) - unpack of compressed payloads is not supported yet")
    outdir = Path(args.outdir)
    outdir.mkdir(parents=True, exist_ok=True)
    manifest = dict(
        product=h['product'],
        header_hex=h['header'].hex(),
        comp_flag=h['comp_flag'],
        sections=[],
    )
    cursor = 0
    for i, e in enumerate(h['entries']):
        if e['doff'] != cursor:
            sys.exit(f"error: section {i} offset 0x{e['doff']:x} not contiguous (expected 0x{cursor:x})")
        s = h['payload_base'] + e['doff']
        data = blob[s:s + e['dlen']]
        if stored_crc(data) != e['crc']:
            sys.exit(f"error: section {i} CRC mismatch in source image")
        name = f"section_{i:02d}_type_0x{e['type']:02x}.bin"
        (outdir / name).write_bytes(data)
        manifest['sections'].append(dict(
            file=name, type=e['type'], flash=e['flash'], pad=e['pad']))
        cursor = e['doff'] + e['dlen']
    (outdir / "manifest.json").write_text(json.dumps(manifest, indent=2))
    print(f"unpacked {len(h['entries'])} sections to {outdir}/ (+ manifest.json)")


def pack_uncompressed(header, sections):
    """Build an HTFW container from (type, flash address, pad, payload) records in order."""
    header = bytearray(header)
    if len(header) != HEADER_LEN:
        raise ValueError("header must be 0x38 bytes")
    if header[0x21]:
        raise ValueError("compressed images are unsupported")
    table, payload = bytearray(), bytearray()
    for typ, flash, pad, data in sections:
        table += struct.pack("<HBBIII", stored_crc(data), pad, typ, flash, len(payload), len(data))
        payload += data
    header[0x22] = len(table) // ENTRY_LEN
    struct.pack_into("<I", header, 0x08, HEADER_LEN + len(table) + len(payload))
    struct.pack_into("<I", header, 0x24, len(payload))
    return bytes(header + table + payload)


def cmd_pack(args):
    srcdir = Path(args.indir)
    manifest = json.loads((srcdir / "manifest.json").read_text())
    if manifest.get("comp_flag"):
        sys.exit("error: manifest marks a compressed image - repack of compressed payloads is not supported yet")
    sections = manifest["sections"]
    out = pack_uncompressed(bytes.fromhex(manifest["header_hex"]),
        ((s["type"], s["flash"], s.get("pad", 0), (srcdir / s["file"]).read_bytes()) for s in sections))
    Path(args.out).write_bytes(out)
    print(f"packed {len(sections)} sections -> {args.out} ({len(out)} bytes, {len(out):#x})")


def cmd_replace_section(args):
    """Validate source, replace one payload, rebuild table and lengths."""
    blob = Path(args.image).read_bytes()
    h = parse(blob)
    if h['comp_flag']:
        raise ValueError('compressed images are unsupported')
    if h['size_field'] != len(blob):
        raise ValueError('source size field mismatch')
    if not 0 <= args.index < h['count']:
        raise ValueError('section index out of range')
    target = h['entries'][args.index]
    if target['type'] != 0x62 or target['flash'] != 0:
        raise ValueError('replacement target must be app type 0x62 at flash address 0')
    replacement = Path(args.app).read_bytes()
    if not replacement:
        raise ValueError('replacement app is empty')
    payload, table = bytearray(), bytearray()
    cursor = 0
    for i, e in enumerate(h['entries']):
        start = h['payload_base'] + e['doff']
        data = blob[start:start + e['dlen']]
        if e['doff'] != cursor or len(data) != e['dlen'] or stored_crc(data) != e['crc']:
            raise ValueError(f'invalid source section {i}: offset, length or CRC')
        cursor += e['dlen']
        if i == args.index:
            data = replacement
        table += struct.pack('<HBBIII', stored_crc(data), e['pad'], e['type'],
                             e['flash'], len(payload), len(data))
        payload += data
    if h['payload_base'] + cursor != len(blob):
        raise ValueError('source has trailing or missing payload bytes')
    header = bytearray(h['header'])
    header[0x22] = h['count']
    struct.pack_into('<I', header, 8, HEADER_LEN + len(table) + len(payload))
    struct.pack_into('<I', header, 0x24, len(payload))
    Path(args.out).write_bytes(header + table + payload)
    print(f'replaced section {args.index} -> {args.out} ({len(replacement)} app bytes)')


def main():
    ap = argparse.ArgumentParser(description="Unpack/repack Valeton HTFW firmware images")
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("info", help="print header + section table with CRC check")
    p.add_argument("image"); p.set_defaults(func=cmd_info)
    p = sub.add_parser("unpack", help="split image into sections + manifest.json")
    p.add_argument("image"); p.add_argument("outdir"); p.set_defaults(func=cmd_unpack)
    p = sub.add_parser("pack", help="rebuild an image from a section dir + manifest.json")
    p.add_argument("indir"); p.add_argument("out"); p.set_defaults(func=cmd_pack)
    p = sub.add_parser("replace-section", help="replace app section (default index 3), preserving other payloads")
    p.add_argument("image"); p.add_argument("app"); p.add_argument("out")
    p.add_argument("--index", type=int, default=3)
    p.set_defaults(func=cmd_replace_section)
    args = ap.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
