"""Bounded retries for transient bus errors; never invent or cache a measurement."""
import errno
import time


def retry_i2c(operation, attempts=3, pause=0.02):
    for attempt in range(attempts):
        try:
            return operation()
        except (OSError, ValueError) as error:
            transient = (isinstance(error, OSError) and error.errno in
                         (errno.EIO, errno.EREMOTEIO, errno.ETIMEDOUT))
            # Blinka translates an address NACK into ValueError during init.
            transient |= isinstance(error, ValueError) and str(error).startswith('No I2C device at address:')
            if not transient or attempt + 1 == attempts:
                raise
            time.sleep(pause)
