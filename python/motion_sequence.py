"""Bounded, composable movement plans; no hardware imports or generated code."""
import math
import uuid


def number(value, name):
    if type(value) not in (int, float) or not math.isfinite(value) or value <= 0:
        raise ValueError(f'{name} must be finite and positive')
    return float(value)


def validate_steps(steps, repeat=1, turn_rate=90.0, speed=.18):
    if not isinstance(steps, list) or not 1 <= len(steps) <= 32:
        raise ValueError('Plan requires 1-32 steps')
    if type(repeat) is not int or not 1 <= repeat <= 5:
        raise ValueError('Repeat must be an integer 1-5')
    rate, velocity = number(turn_rate, 'turn rate'), number(speed, 'speed')
    result = []
    for item in steps:
        if not isinstance(item, dict) or set(item) - {'action', 'seconds', 'degrees', 'distance_m'}:
            raise ValueError('Unknown movement fields')
        action = item.get('action')
        if action not in ('forward', 'backward', 'left', 'right', 'wait'):
            raise ValueError('Unsupported movement action')
        values = [k for k in ('seconds', 'degrees', 'distance_m') if k in item]
        if len(values) > 1:
            raise ValueError('Specify only one of seconds/degrees/distance_m')
        normalized = {'action': action}
        if not values:
            if action not in ('left', 'right'):
                raise ValueError('Duration or distance is required')
            normalized.update(degrees=90.0, estimated=True, default_turn=True)
            duration = 90 / rate
        elif values[0] == 'degrees':
            degrees = number(item['degrees'], 'degrees')
            if action not in ('left', 'right') or degrees > 180:
                raise ValueError('Turns accept 0 < degrees <= 180')
            duration = degrees / rate
            normalized.update(degrees=degrees, estimated=True)
        elif values[0] == 'distance_m':
            distance = number(item['distance_m'], 'distance_m')
            if action not in ('forward', 'backward'):
                raise ValueError('Only linear movement accepts distance')
            duration = distance / velocity
            normalized.update(distance_m=distance, estimated=True)
        else:
            duration = number(item['seconds'], 'seconds')
        if not .05 <= duration <= 10:
            raise ValueError('Each step must last 0.05-10 seconds')
        normalized['seconds'] = duration
        result.append(normalized)
    result *= repeat
    if len(result) > 64 or sum(s['seconds'] for s in result) > 60:
        raise ValueError('Expanded plan limit: 64 steps and 60 seconds')
    return [dict(s) for s in result]


class MotionSequence:
    def __init__(self, steps):
        self.id = str(uuid.uuid4())
        self.steps = steps
        self.index = 0
        self.deadline = None
        self.last_tick = None
        self.started_at = None
        self.state = 'running'
        self.reason = ''

    def cancel(self, reason='', state='stopped'):
        self.state, self.reason, self.deadline = state, reason, None
        return 'S'

    def tick(self, now):
        if self.state != 'running':
            return 'S'
        if self.started_at is None:
            self.started_at = now
        if now - self.started_at >= 60:
            return self.cancel('Plan reached its 60-second wall-clock limit', 'error')
        if self.last_tick is not None and now - self.last_tick > .5:
            return self.cancel('Control loop delayed; plan canceled', 'error')
        self.last_tick = now
        if self.deadline is not None and now >= self.deadline:
            self.index += 1
            self.deadline = None
            if self.index >= len(self.steps):
                self.state = 'completed'
            return 'S'  # Explicit stop between every pair of movements.
        if self.index >= len(self.steps):
            self.state = 'completed'
            return 'S'
        if self.deadline is None:
            self.deadline = now + self.steps[self.index]['seconds']
        return {'forward': 'F', 'backward': 'B', 'left': 'L', 'right': 'R', 'wait': 'S'}[self.steps[self.index]['action']]

    def snapshot(self):
        return {'id': self.id, 'state': self.state, 'step_index': self.index,
                'steps': self.steps, 'reason': self.reason,
                'total_seconds': sum(s['seconds'] for s in self.steps)}
