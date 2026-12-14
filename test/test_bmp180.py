import struct
import sys
import unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'python'))
from bmp180 import BMP180, compensate, cdiv
COEFFICIENTS = (408, -72, -14383, 32741, 32757, 23153, 6190, 4, -32768, -8711, 2868)
class Bus:
    def __init__(self, chip=0x55): self.chip, self.command, self.writes = chip, 0, []
    def read_byte_data(self, address, register): return self.chip if register == 0xD0 else 0
    def write_byte_data(self, address, register, value): self.command=value;self.writes.append((address, register, value))
    def read_i2c_block_data(self, address, register, size):
        if register == 0xAA: return list(struct.pack('>hhhHHHhhhhh', *COEFFICIENTS))
        return list((27898).to_bytes(2, 'big') if self.command == 0x2E else (23843 << 8).to_bytes(3, 'big'))
class BmpTests(unittest.TestCase):
    def test_bosch_published_compensation_vector(self):
        self.assertEqual(compensate(COEFFICIENTS, 27898, 23843, 0), (15.0, 69964))
        self.assertEqual(cdiv(-7, 3), -2)
    def test_driver_reads_calibration_and_converts_without_reset_or_other_devices(self):
        bus = Bus()
        data = BMP180(bus, oss=0, sleep=lambda _: None).read()
        self.assertEqual(data['temperature_c'], 15)
        self.assertEqual(data['pressure_pa'], 69964)
        self.assertEqual(bus.writes, [(0x77, 0xF4, 0x2E), (0x77, 0xF4, 0x34)])
    def test_wrong_chip_and_corrupt_calibration_fail_closed(self):
        with self.assertRaises(ValueError): BMP180(Bus(0x58))
        bus = Bus();bus.read_i2c_block_data = lambda *args: [0]*22
        with self.assertRaises(ValueError): BMP180(bus)
        with self.assertRaises(ValueError): compensate((0,)*11, 27898, 23843, 0)
    def test_out_of_range_and_invalid_oversampling(self):
        with self.assertRaises(ValueError): BMP180(Bus(), oss=4)
        with self.assertRaises(ValueError): compensate(COEFFICIENTS, 27898, 0, 0)
if __name__ == '__main__': unittest.main()
