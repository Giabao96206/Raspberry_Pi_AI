/*
 * Whisplay robot motor receiver on hardware UART with a command watchdog.
 *
 * Protocol (9600 baud):
 *   F = forward, B = backward, L = rotate left, R = rotate right, S = stop
 *
 * The Raspberry Pi repeats the active command every ~250 ms. If no byte is
 * received for WATCHDOG_MS, the Arduino stops both motors automatically.
 * Adjust the L298N pin mapping below to match the vehicle before uploading.
 */

const int LEFT_IN1 = 5;
const int LEFT_IN2 = 6;
const int RIGHT_IN1 = 9;
const int RIGHT_IN2 = 10;
// Hai motor trên xe hiện đang đấu ngược cực so với chiều tiến logic.
// Giữ protocol F/B/L/R đúng nghĩa và đảo tại lớp chân điều khiển này.
// Nếu sau này chỉ một bên quay ngược, đổi riêng cờ bên đó thành true/false.
const bool LEFT_MOTOR_REVERSED = true;
const bool RIGHT_MOTOR_REVERSED = true;
const unsigned long WATCHDOG_MS = 600;

unsigned long lastCommandAt = 0;
char activeCommand = 'S';

void stopMotors() {
  digitalWrite(LEFT_IN1, LOW);
  digitalWrite(LEFT_IN2, LOW);
  digitalWrite(RIGHT_IN1, LOW);
  digitalWrite(RIGHT_IN2, LOW);
  activeCommand = 'S';
}

void setMotor(bool leftForward, bool rightForward) {
  const bool leftOutputForward = leftForward ^ LEFT_MOTOR_REVERSED;
  const bool rightOutputForward = rightForward ^ RIGHT_MOTOR_REVERSED;

  digitalWrite(LEFT_IN1, leftOutputForward ? HIGH : LOW);
  digitalWrite(LEFT_IN2, leftOutputForward ? LOW : HIGH);
  digitalWrite(RIGHT_IN1, rightOutputForward ? HIGH : LOW);
  digitalWrite(RIGHT_IN2, rightOutputForward ? LOW : HIGH);
}

void applyCommand(char command) {
  switch (command) {
    case 'F':
      setMotor(true, true);
      break;
    case 'B':
      setMotor(false, false);
      break;
    case 'L':
      setMotor(false, true);
      break;
    case 'R':
      setMotor(true, false);
      break;
    default:
      stopMotors();
      command = 'S';
      break;
  }
  activeCommand = command;
}

void setup() {
  pinMode(LEFT_IN1, OUTPUT);
  pinMode(LEFT_IN2, OUTPUT);
  pinMode(RIGHT_IN1, OUTPUT);
  pinMode(RIGHT_IN2, OUTPUT);
  stopMotors();
  Serial.begin(9600);
  lastCommandAt = millis();
}

void loop() {
  while (Serial.available() > 0) {
    char command = Serial.read();
    if (command >= 'a' && command <= 'z') command -= 32;
    if (command == 'F' || command == 'B' || command == 'L' ||
        command == 'R' || command == 'S') {
      applyCommand(command);
      lastCommandAt = millis();
    }
  }

  if (activeCommand != 'S' && millis() - lastCommandAt > WATCHDOG_MS) {
    stopMotors();
  }
}
