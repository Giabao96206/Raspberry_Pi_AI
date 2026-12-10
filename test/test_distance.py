
import time
import board
import busio

import adafruit_vl53l0x
import bmp180


# ==========================================
# 1. KHỞI TẠO GIAO TIẾP I2C
# ==========================================

i2c = busio.I2C(board.SCL, board.SDA)


# ==========================================
# 2. KHỞI TẠO CẢM BIẾN VL53L0X
# ==========================================

vl53 = adafruit_vl53l0x.VL53L0X(i2c)


# ==========================================
# 3. KHỞI TẠO CẢM BIẾN BMP180
# ==========================================

bmp = bmp180.BMP180(i2c)

# Áp suất tiêu chuẩn tại mực nước biển (hPa)
bmp.sea_level_pressure = 1013.25


# ==========================================
# 4. CHƯƠNG TRÌNH ĐO
# ==========================================

print("\n========================================")
print("       RASPBERRY PI SENSOR SYSTEM")
print("========================================")
print(" VL53L0X : Distance Sensor")
print(" BMP180  : Environmental Sensor")
print("----------------------------------------")
print("Đang đo dữ liệu... Nhấn Ctrl+C để dừng.\n")


try:
    while True:

        # ----- VL53L0X -----
        distance_mm = vl53.range
        distance_cm = distance_mm / 10.0


        # ----- BMP180 -----
        temperature = bmp.temperature
        pressure = bmp.pressure
        altitude = bmp.altitude


        # ----- HIỂN THỊ KẾT QUẢ -----
        print("========================================")
        print("           SENSOR DATA")
        print("========================================")

        print(f"[VL53L0X] Khoảng cách : {distance_cm:.1f} cm")

        print("----------------------------------------")

        print(f"[BMP180]  Nhiệt độ    : {temperature:.2f} °C")
        print(f"[BMP180]  Áp suất     : {pressure:.2f} hPa")
        print(f"[BMP180]  Độ cao      : {altitude:.2f} m")

        print("========================================\n")

        time.sleep(0.5)


except KeyboardInterrupt:
    print("\nĐã dừng chương trình.")

except Exception as e:
    print(f"\nLỗi cảm biến: {e}")

finally:
    print("Kết thúc chương trình.")
