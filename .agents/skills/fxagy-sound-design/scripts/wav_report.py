#!/usr/bin/env python3
"""Return a small objective QA report for a PCM or 32-bit-float RIFF WAV."""

import argparse
import json
import math
import struct
from pathlib import Path


def wav_layout(stream, length):
    sig, size, wave = struct.unpack("<4sI4s", stream.read(12))
    if (sig, wave) != (b"RIFF", b"WAVE") or size + 8 > length:
        raise ValueError("Not a complete RIFF WAV")
    fmt = data = None
    end = size + 8
    while stream.tell() + 8 <= end:
        chunk, count = struct.unpack("<4sI", stream.read(8))
        start = stream.tell()
        if start + count > end:
            raise ValueError("Truncated WAV chunk")
        if chunk == b"fmt " and fmt is None and count >= 16:
            head = stream.read(min(count, 40))
            tag, channels, rate, _, align, bits = struct.unpack_from("<HHIIHH", head)
            if tag == 0xFFFE and len(head) == 40:  # WAVE_FORMAT_EXTENSIBLE
                tag = struct.unpack_from("<I", head, 24)[0]
            fmt = tag, channels, rate, align, bits
        if chunk == b"data" and data is None:
            data = start, count
        stream.seek(start + count + (count & 1))
    if fmt is None or data is None:
        raise ValueError("Missing WAV format or audio data")
    tag, channels, rate, align, bits = fmt
    supported = tag == 1 and bits in (8, 16, 24, 32) or tag == 3 and bits == 32
    if not supported or not 1 <= channels <= 8 or rate <= 0 or align != channels * (bits // 8):
        raise ValueError("Unsupported WAV format")
    if not data[1] or data[1] % align:
        raise ValueError("Empty or misaligned WAV data")
    return fmt, data


def channel_values(chunk, tag, bits):
    if tag == 3:
        yield from (item[0] for item in struct.iter_unpack("<f", chunk))
    elif bits == 8:
        yield from ((byte - 128) / 128 for byte in chunk)
    elif bits == 24:
        for idx in range(0, len(chunk), 3):
            yield int.from_bytes(chunk[idx:idx + 3], "little", signed=True) / 8388608
    else:
        fmt = "<h" if bits == 16 else "<i"
        scale = 1 << (bits - 1)
        yield from (item[0] / scale for item in struct.iter_unpack(fmt, chunk))


def db(gain):
    return round(20 * math.log10(gain), 2) if gain > 0 else None


def report(path, threshold_db):
    with path.open("rb") as stream:
        (tag, channels, rate, align, bits), (offset, count) = wav_layout(stream, path.stat().st_size)
        stream.seek(offset)
        frames = count // align
        block_size = max(1, round(rate * 0.01))
        sums = [0.0] * channels
        squares = [0.0] * channels
        peaks = [0.0] * channels
        if tag == 1:
            clip_level = 1 - 1 / (1 << (bits - 1))
        else:
            clip_level = 1.0
        threshold_energy = 10 ** (threshold_db / 10)
        at_limit = 0
        first = last = None
        end_peak = 0.0
        for start in range(0, frames, block_size):
            n = min(block_size, frames - start)
            chunk = stream.read(n * align)
            if len(chunk) != n * align:
                raise ValueError("Audio data changed during read")
            energy = [0.0] * channels
            block_peak = 0.0
            for idx, value in enumerate(channel_values(chunk, tag, bits)):
                if not math.isfinite(value):
                    raise ValueError("Non-finite audio sample")
                c = idx % channels
                abs_value = abs(value)
                energy[c] += value * value
                sums[c] += value
                peaks[c] = max(peaks[c], abs_value)
                block_peak = max(block_peak, abs_value)
                at_limit += abs_value >= clip_level
            for c in range(channels):
                squares[c] += energy[c]
            if max(energy) / n >= threshold_energy:
                if first is None:
                    first = start
                last = start + n
            end_peak = block_peak
        left_minus_right = (
            round(10 * math.log10(squares[0] / squares[1]), 2)
            if channels == 2 and min(squares) > 0 else None
        )
        return {
            "seconds": round(frames / rate, 4),
            "rate": rate,
            "channels": channels,
            "encoding": "float32" if tag == 3 else f"pcm{bits}",
            "peak_dbfs_by_channel": [db(value) for value in peaks],
            "rms_dbfs_by_channel": [db(math.sqrt(value / frames)) for value in squares],
            "dc_by_channel": [round(value / frames, 6) for value in sums],
            "samples_at_full_scale": at_limit,
            "threshold_dbfs": threshold_db,
            "first_active_seconds": None if first is None else round(first / rate, 3),
            "last_active_seconds": None if last is None else round(last / rate, 3),
            "final_block_peak_dbfs": db(end_peak),
            "left_minus_right_rms_db": left_minus_right,
        }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("wav", type=Path)
    parser.add_argument("--threshold", type=float, default=-45, help="dBFS RMS for first/last active 10 ms block")
    args = parser.parse_args()
    if not -120 <= args.threshold < 0:
        parser.error("threshold must be from -120 to below 0 dBFS")
    try:
        result = report(args.wav, args.threshold)
    except (OSError, ValueError, struct.error) as error:
        parser.exit(1, f"WAV check failed: {error}\n")
    print(json.dumps(result, separators=(",", ":"), allow_nan=False))


if __name__ == "__main__":
    main()
