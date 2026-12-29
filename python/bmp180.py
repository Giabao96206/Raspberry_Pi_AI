#!/usr/bin/env python3
"""One-shot BMP180/BMP085-compatible conversion, no motors or reset commands.
Compensation follows Bosch BST-BMP180-DS000-09 section 3.5.
"""
import fcntl
import json
import os
import struct
import time
from contextlib import contextmanager

try:
    from .i2c_retry import retry_i2c
except ImportError:
    from i2c_retry import retry_i2c



def cdiv(a, b):
    if not b:
        raise ValueError('Invalid calibration divisor')
    return (abs(a) // abs(b)) * (-1 if (a < 0) != (b < 0) else 1)


def compensate(c, ut, up, oss):
    ac1, ac2, ac3, ac4, ac5, ac6, b1, b2, mb, mc, md = c
    x1 = ((ut - ac6) * ac5) >> 15
    x2 = cdiv(mc << 11, x1 + md)
    b5 = x1 + x2
    temperature = ((b5 + 8) >> 4) / 10
    b6 = b5 - 4000
    x1 = (b2 * ((b6 * b6) >> 12)) >> 11
    x2 = (ac2 * b6) >> 11
    x3 = x1 + x2
    b3 = (((ac1 * 4 + x3) << oss) + 2) >> 2
    x1 = (ac3 * b6) >> 13
    x2 = (b1 * ((b6 * b6) >> 12)) >> 16
    x3 = (x1 + x2 + 2) >> 2
    b4 = (ac4 * (x3 + 32768)) >> 15
    b7 = (up - b3) * (50000 >> oss)
    if b4 <= 0 or b7 < 0:
        raise ValueError('Invalid pressure compensation')
    p = cdiv(b7 * 2, b4) if b7 < 0x80000000 else cdiv(b7, b4) * 2
    x1 = (p >> 8) * (p >> 8)
    x1 = (x1 * 3038) >> 16
    x2 = (-7357 * p) >> 16
    pressure = p + ((x1 + x2 + 3791) >> 4)
    if not -40 <= temperature <= 85 or not 30000 <= pressure <= 110000:
        raise ValueError('Measurement outside BMP180 operating range')
    return temperature, pressure


@contextmanager
def bus_lock(bus):
    filename = os.getenv('WHISPLAY_I2C_LOCK_PATH', f'/tmp/whisplay-i2c-{bus}.lock')
    with open(filename, 'a') as lock:
        deadline = time.monotonic() + .75
        while True:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                if time.monotonic() >= deadline:
                    raise TimeoutError('I2C bus is busy')
                time.sleep(.01)
        yield


class BMP180:
    def __init__(self, bus, address=0x77, oss=3, sleep=time.sleep):
        if address != 0x77 or type(oss) is not int or not 0 <= oss <= 3:
            raise ValueError('Invalid BMP180 configuration')
        self.bus, self.address, self.oss, self.sleep = bus, address, oss, sleep
        if bus.read_byte_data(address, 0xD0) != 0x55:
            raise ValueError('Chip ID is not BMP180/BMP085 compatible (expected 0x55)')
        raw = bytes(bus.read_i2c_block_data(address, 0xAA, 22))
        if len(raw) != 22 or raw in (b'\0'*22, b'\xff'*22):
            raise ValueError('Invalid calibration data')
        self.calibration = struct.unpack('>hhhHHHhhhhh', raw)
        if not all(self.calibration[i] not in (0, 65535) for i in (3, 4, 5)):
            raise ValueError('Invalid unsigned calibration coefficients')

    def convert(self, command, delay, length):
        self.bus.write_byte_data(self.address, 0xF4, command)
        self.sleep(delay)
        deadline = time.monotonic() + .02
        while self.bus.read_byte_data(self.address, 0xF4) & 0x20:
            if time.monotonic() >= deadline:
                raise TimeoutError('BMP180 conversion did not complete')
            self.sleep(.001)
        value = bytes(self.bus.read_i2c_block_data(self.address, 0xF6, length))
        if len(value) != length:
            raise ValueError('Truncated BMP180 conversion')
        return int.from_bytes(value, 'big')

    def read(self):
        ut = self.convert(0x2E, .005, 2)
        up = self.convert(0x34 + (self.oss << 6), (.005, .008, .014, .026)[self.oss], 3) >> (8-self.oss)
        t, p = compensate(self.calibration, ut, up, self.oss)
        return {'sensor': 'BMP180-compatible', 'chipId': '0x55', 'temperature_c': t,
                'pressure_pa': p, 'pressure_hpa': p/100, 'at': time.time(), 'oversampling': self.oss}


def main():
    if os.getenv('BMP180_ENABLED', 'true').lower() not in ('true', '1', 'yes'):
        raise ValueError('BMP180 is disabled')
    bus_number = int(os.getenv('BMP180_I2C_BUS', '1'))
    if not 0 <= bus_number <= 9:
        raise ValueError('Invalid configured I2C bus')
    oss = int(os.getenv('BMP180_OVERSAMPLING', '3'))
    from smbus2 import SMBus
    def measure():
        # Retry the entire conversion so calibration and sample cannot mix.
        with bus_lock(bus_number):
            with SMBus(bus_number) as bus:
                return BMP180(bus, oss=oss).read()
    result = retry_i2c(measure)
    print(json.dumps({'ok': True, **result}), flush=True)


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print(json.dumps({'ok': False, 'error': str(error)}), flush=True)
        raise SystemExit(1)
