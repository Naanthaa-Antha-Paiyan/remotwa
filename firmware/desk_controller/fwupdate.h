// Pure helpers for the Bluetooth firmware update (checked by the on-board self-test). Protocol: docs/ble-protocol.md.
#pragma once
#include <stdint.h>
#include <stddef.h>

namespace FwUpdate {
const uint32_t kMaxImage = 0x140000;                 // size of one app partition (OTA slot) with the default partition table
const uint32_t kMinImage = 256;                      // smaller cannot be an app image

/** CRC-32 (IEEE 802.3, the same as zlib/PNG). Start with 0xFFFFFFFF, feed data, finish with ^ 0xFFFFFFFF. */
inline uint32_t crcStep(uint32_t c, const uint8_t* p, size_t n) {
  while (n--) { c ^= *p++; for (int k = 0; k < 8; k++) c = (c >> 1) ^ (0xEDB88320u & (0u - (c & 1u))); }
  return c;
}
inline uint32_t crc32(const uint8_t* p, size_t n) { return crcStep(0xFFFFFFFFu, p, n) ^ 0xFFFFFFFFu; }
inline int percent(uint32_t got, uint32_t total) { return total ? (int)((uint64_t)got * 100 / total) : 0; }
}  // namespace FwUpdate
