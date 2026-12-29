import errno
import unittest
from unittest.mock import Mock, patch
from python.i2c_retry import retry_i2c


class RetryTests(unittest.TestCase):
    def test_transient_errors_retry_then_return_real_sample(self):
        operation = Mock(side_effect=[OSError(errno.EREMOTEIO, 'NACK'), OSError(errno.EIO, 'bus error'), 237])
        with patch('python.i2c_retry.time.sleep'):
            self.assertEqual(retry_i2c(operation), 237)
        self.assertEqual(operation.call_count, 3)

    def test_persistent_errors_remain_errors_after_three_attempts(self):
        operation = Mock(side_effect=OSError(errno.EREMOTEIO, 'NACK'))
        with patch('python.i2c_retry.time.sleep'):
            with self.assertRaises(OSError):
                retry_i2c(operation)
        self.assertEqual(operation.call_count, 3)

    def test_bad_chip_configuration_and_busy_lock_do_not_retry(self):
        for error in [ValueError('Chip ID is wrong'), TimeoutError('I2C bus is busy'), PermissionError(errno.EACCES, 'denied')]:
            operation = Mock(side_effect=error)
            with self.assertRaises(type(error)):
                retry_i2c(operation)
            self.assertEqual(operation.call_count, 1)

    def test_blinka_address_nack_can_recover(self):
        operation = Mock(side_effect=[ValueError('No I2C device at address: 0x29'), 'real-driver'])
        with patch('python.i2c_retry.time.sleep'):
            self.assertEqual(retry_i2c(operation), 'real-driver')
